import {
  DokodRequestError,
  DokodServerError,
  MEMORY_USER_DENOISE_PATH,
  MEMORY_USER_GENERAL_PATH,
  MEMORY_USER_PROFILE_PATH,
  type MemoryEditChange,
  type MemoryEditJob,
  type MemoryEditScope,
  type MemoryFileEntry,
} from "@dokod/sdk";
import { errorMessage } from "../../../shared/errors";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import type {
  AssistantDocumentBase,
  AssistantDocumentsSnapshot,
  MemoryFileDraft,
} from "../contract";
import { documentKinds, type DocumentKind } from "../domain/documents";
import { memoryEditScopeKey } from "../domain/memoryTree";
import type { AssistantDocumentsPort, MemoryTreeFile } from "../ports/documents";

const KIND_TO_MEMORY_PATH: Record<DocumentKind, string> = {
  user: "user/profile.md",
};

function kindToPath(kind: DocumentKind): string {
  return KIND_TO_MEMORY_PATH[kind];
}

function pathToKind(path: string): DocumentKind | null {
  if (path === "user/profile.md") return "user";
  return null;
}

const ACTIVE_EDIT_POLL_INTERVAL_MS = 6_000;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type DocumentBase = Mutable<AssistantDocumentBase>;
type FileDraft = Mutable<MemoryFileDraft>;
type State = Omit<
  Mutable<AssistantDocumentsSnapshot>,
  | "drafts"
  | "fileDrafts"
  | "memoryFiles"
  | "activeEdits"
  | "lastUndoableRevision"
  | "editErrors"
  | "editErrorCodes"
  | "editNotices"
  | "editDrafts"
  | "lastSubmittedInstruction"
> & {
  drafts: Record<DocumentKind, DocumentBase>;
  memoryFiles: MemoryFileEntry[];
  fileDrafts: Record<string, FileDraft>;
  activeEdits: Record<string, MemoryEditJob>;
  lastUndoableRevision: Record<string, { revision: number; paths: string[] } | null>;
  editErrors: Record<string, string>;
  editErrorCodes: Record<string, string>;
  editNotices: Record<string, string>;
  editDrafts: Record<string, string>;
  lastSubmittedInstruction: Record<string, string>;
};

const emptyDocumentBase = (): DocumentBase => ({ base: null });

const emptyFileDraft = (): FileDraft => ({ base: null, loading: false });

function message(error: unknown): string {
  if (error instanceof DokodServerError && error.reason === "UNAUTHENTICATED") {
    return t("assistant.errors.unauthenticated");
  }
  if (error instanceof DokodRequestError) {
    return errorMessage(error, t("assistant.documents.errors.operationFailed"));
  }
  return t("assistant.errors.dokodUnavailable");
}

/** Account-owned memory documents and natural-language edits. Every operation uses dokod storage only. */
export class AssistantDocumentsService {
  declare readonly _serviceBrand: undefined;
  private readonly state = proxy<State>({
    loading: false,
    error: "",
    drafts: { user: emptyDocumentBase() },
    memoryFiles: [],
    memoryFilesLoaded: false,
    memoryFilesLoading: false,
    memoryFilesError: "",
    fileDrafts: {},
    activeEdits: {},
    lastUndoableRevision: {},
    editErrors: {},
    editErrorCodes: {},
    editNotices: {},
    editDrafts: {},
    lastSubmittedInstruction: {},
    undoingScope: "",
  });
  readonly store: AssistantDocumentsSnapshot = this.state;
  private readonly lifetime = new AbortController();
  private reading: Promise<void> | null = null;
  private readSilent = false;
  private readingFiles: Promise<void> | null = null;
  private readFilesSilent = false;
  private lastLoadedAt = 0;
  private readonly memoryScopeChangedListeners = new Set<
    (scope: MemoryEditScope, projectKey: string) => void
  >();
  private activeEditPollTimer: ReturnType<typeof setInterval> | null = null;
  private pollInFlight = false;

  constructor(
    private readonly api: AssistantDocumentsPort,
    private readonly now: () => number = Date.now,
  ) {}

  get lastRefreshedAt(): number {
    return this.lastLoadedAt;
  }

  refresh(options?: { readonly silent?: boolean }): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    const silent = options?.silent === true;
    if (this.reading) {
      if (!silent) {
        this.readSilent = false;
        this.state.error = "";
        if (!this.state.memoryFilesLoaded) this.state.memoryFilesError = "";
      }
      return this.reading;
    }
    this.readSilent = silent;
    this.state.loading = true;
    if (!this.state.memoryFilesLoaded) this.state.memoryFilesLoading = true;
    if (!silent) {
      this.state.error = "";
      if (!this.state.memoryFilesLoaded) this.state.memoryFilesError = "";
    }
    this.reading = this.readDocuments().finally(() => {
      this.reading = null;
      this.readSilent = false;
      if (!this.lifetime.signal.aborted) {
        this.state.loading = false;
        if (!this.readingFiles) this.state.memoryFilesLoading = false;
      }
    });
    return this.reading;
  }

  refreshMemoryFiles(options?: { readonly silent?: boolean }): Promise<void> {
    if (this.lifetime.signal.aborted) {
      return Promise.resolve();
    }
    if (this.reading && !this.state.memoryFilesLoaded) {
      return this.refresh(options);
    }
    const silent = options?.silent === true;
    if (this.readingFiles) {
      if (!silent) {
        this.readFilesSilent = false;
        this.state.memoryFilesError = "";
      }
      return this.readingFiles;
    }
    this.readFilesSilent = silent;
    this.state.memoryFilesLoading = true;
    if (!silent) this.state.memoryFilesError = "";
    this.readingFiles = this.readMemoryFileList().finally(() => {
      this.readingFiles = null;
      this.readFilesSilent = false;
      if (!this.lifetime.signal.aborted) this.state.memoryFilesLoading = false;
    });
    return this.readingFiles;
  }

  private async readMemoryFileList(): Promise<void> {
    try {
      const list = await this.api.listMemoryFiles(this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      this.state.memoryFiles = [...list.files];
      this.state.memoryFilesLoaded = true;
      this.state.memoryFilesError = "";
    } catch (error) {
      if (!this.lifetime.signal.aborted && !this.readFilesSilent) {
        this.state.memoryFilesError = message(error);
      }
    }
  }

  private async readDocuments(): Promise<void> {
    const paths = [...documentKinds.map(kindToPath), MEMORY_USER_GENERAL_PATH];
    const versions = new Map(paths.map(path => [path, this.state.fileDrafts[path]?.base?.sha256]));
    try {
      const { files, manifestFiles } = await this.api.readMemorySnapshot(paths, this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      for (const file of files) {
        // A read accepted after this refresh started owns the newer baseline.
        if (this.state.fileDrafts[file.path]?.base?.sha256 !== versions.get(file.path)) continue;
        this.acceptFile(file);
      }
      this.state.memoryFiles = [...manifestFiles];
      this.state.memoryFilesLoaded = true;
      this.state.memoryFilesError = "";
      this.state.error = "";
      this.lastLoadedAt = this.now();
    } catch (error) {
      if (!this.lifetime.signal.aborted && !this.readSilent) {
        const msg = message(error);
        this.state.error = msg;
        if (!this.state.memoryFilesLoaded) {
          this.state.memoryFilesError = msg;
        }
      }
    }
  }

  private readonly detailReads = new Map<string, { promise: Promise<void>; silent: boolean }>();

  async ensureMemoryFiles(paths: readonly string[], silent = false): Promise<void> {
    if (this.reading) await this.reading;
    if (this.lifetime.signal.aborted) return;
    const needsRead = (path: string) => {
      const base = this.state.fileDrafts[path]?.base;
      if (!this.state.memoryFilesLoaded) return !base;
      const entry = this.state.memoryFiles.find(file => file.path === path);
      if (!entry) {
        if (base?.sha256) this.acceptFile({ path, content: "", size: 0, sha256: "" });
        return false;
      }
      return !base || entry.sha256 !== base.sha256;
    };
    const missing = paths.filter(needsRead);
    if (!missing.length) return;
    const key = missing.join("\n");
    const pending = this.detailReads.get(key);
    if (pending) {
      await pending.promise;
      if (!silent && pending.silent) await this.ensureMemoryFiles(missing);
      return;
    }
    const read = this.loadMemoryFiles(missing, silent).finally(() => this.detailReads.delete(key));
    this.detailReads.set(key, { promise: read, silent });
    await read;
  }

  async loadMemoryFiles(paths: readonly string[], speculative = false): Promise<void> {
    if (this.lifetime.signal.aborted || paths.length === 0) return;
    const unique = [...new Set(paths.filter(Boolean))];
    const versions = new Map(unique.map(path => [path, this.state.fileDrafts[path]?.base?.sha256]));
    for (const path of unique) {
      const draft = this.ensureFileDraft(path);
      if (!draft.base) draft.loading = true;
    }
    try {
      const files = await this.api.readMemoryFiles(unique, this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      for (const file of files) {
        const draft = this.ensureFileDraft(file.path);
        draft.loading = false;
        if (draft.base?.sha256 !== versions.get(file.path)) continue;
        if (speculative && this.state.memoryFilesLoaded &&
            this.state.memoryFiles.find(entry => entry.path === file.path)?.sha256 !== file.sha256) continue;
        this.acceptFile(file);
      }
    } catch {
      if (this.lifetime.signal.aborted) return;
      for (const path of unique) this.ensureFileDraft(path).loading = false;
    }
  }

  private pathsForScope(scope: MemoryEditScope, projectKey = ""): string[] {
    switch (scope) {
      case "personal":
        return [MEMORY_USER_PROFILE_PATH, MEMORY_USER_GENERAL_PATH];
      case "denoise":
        return [MEMORY_USER_DENOISE_PATH];
      case "project": {
        const prefix = `projects/${projectKey}/`;
        const fromManifest = this.state.memoryFiles
          .map((f) => f.path)
          .filter((p) => p.startsWith(prefix));
        return fromManifest.length > 0 ? fromManifest : [`${prefix}PROJECT.md`];
      }
    }
  }

  private editErrorCopy(errorCode: string, fallback: string): string {
    switch (errorCode) {
      case "host_not_ready":
        return t("assistant.documents.edit.errors.hostNotReady");
      case "quota_exhausted":
        return t("assistant.documents.edit.errors.quotaExhausted");
      case "auth_failed":
        return t("assistant.documents.edit.errors.authFailed");
      case "sandbox_unavailable":
        return t("assistant.documents.edit.errors.sandboxUnavailable");
      case "memory_conflict":
        return t("assistant.documents.edit.errors.conflict");
      case "timeout":
        return t("assistant.documents.edit.errors.timeout");
      default:
        return fallback || t("assistant.documents.edit.errors.failed");
    }
  }

  changeEditDraft(key: string, text: string): void {
    if (text) this.state.editDrafts[key] = text;
    else delete this.state.editDrafts[key];
  }

  async submitMemoryEdit(
    scope: MemoryEditScope,
    instruction: string,
    projectKey = "",
  ): Promise<MemoryEditJob | null> {
    if (this.lifetime.signal.aborted || !this.api.startMemoryEdit) return null;
    const trimmed = instruction.trim();
    if (!trimmed) return null;
    const key = memoryEditScopeKey(scope, projectKey);
    this.state.lastSubmittedInstruction[key] = trimmed;
    this.state.editErrors[key] = "";
    this.state.editErrorCodes[key] = "";
    this.state.editNotices[key] = "";
    try {
      const job = await this.api.startMemoryEdit(
        { scope, instruction: trimmed, ...(projectKey ? { projectKey } : {}) },
        this.lifetime.signal,
      );
      if (this.lifetime.signal.aborted) return null;
      this.state.activeEdits[key] = job;
      this.syncActiveEditPolling();
      return job;
    } catch (error) {
      if (this.lifetime.signal.aborted) return null;
      if (error instanceof DokodServerError && error.reason === "FAILED_PRECONDITION") {
        this.state.editErrors[key] = t("assistant.documents.edit.errors.hostNotReady");
        this.state.editErrorCodes[key] = "host_not_ready";
      } else if (error instanceof DokodServerError && error.reason === "ALREADY_EXISTS") {
        void this.syncActiveEdits();
      } else {
        this.state.editErrors[key] = message(error);
        this.state.editErrorCodes[key] = "";
      }
      return null;
    }
  }

  async syncActiveEdits(): Promise<void> {
    if (this.lifetime.signal.aborted || !this.api.listActiveMemoryEdits) return;
    try {
      const jobs = await this.api.listActiveMemoryEdits(this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      const nextActive: Record<string, MemoryEditJob> = {};
      for (const job of jobs) {
        nextActive[memoryEditScopeKey(job.scope, job.projectKey)] = job;
      }
      // If a previously running job is no longer active, check its terminal status.
      const finishedJobs: MemoryEditJob[] = [];
      for (const [key, prev] of Object.entries(this.state.activeEdits)) {
        if (prev.status === "running" && !nextActive[key]) {
          finishedJobs.push(prev);
        }
      }
      this.state.activeEdits = nextActive;
      this.syncActiveEditPolling();
      for (const prev of finishedJobs) {
        if (!this.api.getMemoryEdit) continue;
        try {
          const latest = await this.api.getMemoryEdit(prev.id, this.lifetime.signal);
          if (!this.lifetime.signal.aborted) {
            await this.applyTerminalEditJob(latest);
          }
        } catch {
          // Ignore transient reread failure; user can refresh.
        }
      }
    } catch {
      // Best-effort restore on open/reconnect.
    }
  }

  async handleMemoryEditHint(change: MemoryEditChange): Promise<void> {
    if (this.lifetime.signal.aborted) return;
    if (this.api.getMemoryEdit) {
      try {
        const job = await this.api.getMemoryEdit(change.editId, this.lifetime.signal);
        if (!this.lifetime.signal.aborted) {
          await this.applyTerminalEditJob(job);
        }
        return;
      } catch {
        // Fall through to hint summary if HTTP read transiently fails.
      }
    }
    await this.applyTerminalEditJob({
      id: change.editId,
      scope: change.scope,
      projectKey: change.projectKey ?? "",
      status: change.status,
      errorCode: change.errorCode ?? "",
      errorMessage: "",
      resultRevision: change.revision ?? 0,
      changedPaths: [],
      createdAt: "",
      finishedAt: "",
    });
  }

  private async applyTerminalEditJob(job: MemoryEditJob): Promise<void> {
    const key = memoryEditScopeKey(job.scope, job.projectKey);
    if (this.state.activeEdits[key]?.id === job.id) {
      delete this.state.activeEdits[key];
    }
    this.syncActiveEditPolling();
    if (job.status === "completed") {
      this.state.editErrors[key] = "";
      this.state.editErrorCodes[key] = "";
      this.state.editNotices[key] = t("assistant.documents.edit.updated");
      if (job.resultRevision > 0) {
        this.state.lastUndoableRevision[key] = {
          revision: job.resultRevision,
          paths: [...job.changedPaths],
        };
      }
      await this.refreshMemoryFiles({ silent: true });
      const pathsToReload =
        job.changedPaths.length > 0
          ? [...new Set([...this.pathsForScope(job.scope, job.projectKey), ...job.changedPaths])]
          : this.pathsForScope(job.scope, job.projectKey);
      await this.loadMemoryFiles(pathsToReload);
      this.notifyMemoryScopeChanged(job.scope, job.projectKey);
      return;
    }
    if (job.status === "no_change") {
      this.state.editErrors[key] = "";
      this.state.editErrorCodes[key] = "";
      this.state.editNotices[key] = t("assistant.documents.edit.noChange");
      return;
    }
    this.state.editNotices[key] = "";
    this.state.editErrors[key] = this.editErrorCopy(job.errorCode, job.errorMessage);
    this.state.editErrorCodes[key] = job.errorCode || "";
  }

  async undoScopeEdit(scope: MemoryEditScope, projectKey = ""): Promise<boolean> {
    if (this.lifetime.signal.aborted || !this.api.revertMemoryRevision) return false;
    const key = memoryEditScopeKey(scope, projectKey);
    const undoable = this.state.lastUndoableRevision[key];
    if (!undoable || this.state.undoingScope === key) return false;
    this.state.undoingScope = key;
    this.state.editErrors[key] = "";
    this.state.editErrorCodes[key] = "";
    try {
      await this.api.revertMemoryRevision(
        undoable.revision,
        undoable.paths.length > 0 ? undoable.paths : undefined,
        this.lifetime.signal,
      );
      if (this.lifetime.signal.aborted) return false;
      this.state.lastUndoableRevision[key] = null;
      this.state.editNotices[key] = t("assistant.documents.edit.undone");
      await this.refreshMemoryFiles({ silent: true });
      const pathsToReload =
        undoable.paths.length > 0
          ? [...new Set([...this.pathsForScope(scope, projectKey), ...undoable.paths])]
          : this.pathsForScope(scope, projectKey);
      await this.loadMemoryFiles(pathsToReload);
      this.notifyMemoryScopeChanged(scope, projectKey);
      return true;
    } catch (error) {
      if (this.lifetime.signal.aborted) return false;
      if (error instanceof DokodServerError && error.reason === "MEMORY_VERSION_CONFLICT") {
        this.state.lastUndoableRevision[key] = null;
        this.state.editErrors[key] = t("assistant.documents.edit.errors.undoConflict");
        await this.loadMemoryFiles(this.pathsForScope(scope, projectKey));
      } else {
        this.state.editErrors[key] = message(error);
      }
      return false;
    } finally {
      if (!this.lifetime.signal.aborted && this.state.undoingScope === key) {
        this.state.undoingScope = "";
      }
    }
  }

  onMemoryScopeChanged(
    listener: (scope: MemoryEditScope, projectKey: string) => void,
  ): () => void {
    this.memoryScopeChangedListeners.add(listener);
    return () => {
      this.memoryScopeChangedListeners.delete(listener);
    };
  }

  private notifyMemoryScopeChanged(scope: MemoryEditScope, projectKey: string): void {
    for (const listener of this.memoryScopeChangedListeners) {
      try {
        listener(scope, projectKey);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  private hasRunningActiveEdits(): boolean {
    return Object.values(this.state.activeEdits).some((job) => job.status === "running");
  }

  private syncActiveEditPolling(): void {
    if (this.lifetime.signal.aborted || !this.hasRunningActiveEdits() || !this.api.getMemoryEdit) {
      if (this.activeEditPollTimer !== null) {
        clearInterval(this.activeEditPollTimer);
        this.activeEditPollTimer = null;
      }
      return;
    }
    if (this.activeEditPollTimer !== null) return;
    this.activeEditPollTimer = setInterval(() => {
      void this.pollActiveEditsOnce();
    }, ACTIVE_EDIT_POLL_INTERVAL_MS);
  }

  private async pollActiveEditsOnce(): Promise<void> {
    if (this.lifetime.signal.aborted || this.pollInFlight || !this.api.getMemoryEdit) return;
    if (typeof document !== "undefined" && document.hidden) return;
    const running = Object.values(this.state.activeEdits).filter((j) => j.status === "running");
    if (running.length === 0) {
      this.syncActiveEditPolling();
      return;
    }
    this.pollInFlight = true;
    try {
      for (const job of running) {
        if (this.lifetime.signal.aborted) return;
        try {
          const latest = await this.api.getMemoryEdit(job.id, this.lifetime.signal);
          if (!this.lifetime.signal.aborted && latest.status !== "running") {
            await this.applyTerminalEditJob(latest);
          }
        } catch (error) {
          if (
            error instanceof DokodServerError &&
            (error.reason === "NOT_FOUND" ||
              error.reason === "PERMISSION_DENIED" ||
              error.reason === "UNAUTHENTICATED" ||
              error.reason === "INVALID_ARGUMENT")
          ) {
            const key = memoryEditScopeKey(job.scope, job.projectKey);
            if (this.state.activeEdits[key]?.id === job.id) {
              delete this.state.activeEdits[key];
            }
          }
          // Transient read failures retry on the next tick.
        }
      }
    } finally {
      this.pollInFlight = false;
      this.syncActiveEditPolling();
    }
  }

  private ensureFileDraft(path: string): FileDraft {
    if (!this.state.fileDrafts[path]) {
      this.state.fileDrafts[path] = emptyFileDraft();
    }
    return this.state.fileDrafts[path]!;
  }

  private acceptFile(file: MemoryTreeFile): void {
    this.ensureFileDraft(file.path).base = file;

    const kind = pathToKind(file.path);
    if (kind) {
      this.state.drafts[kind].base = { kind, content: file.content, sha256: file.sha256 };
    }
  }

  dispose(): void {
    this.lifetime.abort();
    if (this.activeEditPollTimer !== null) {
      clearInterval(this.activeEditPollTimer);
      this.activeEditPollTimer = null;
    }
    this.memoryScopeChangedListeners.clear();
    this.state.drafts = { user: emptyDocumentBase() };
    this.state.memoryFiles = [];
    this.state.memoryFilesLoaded = false;
    this.state.fileDrafts = {};
    this.state.activeEdits = {};
    this.state.lastUndoableRevision = {};
    this.state.editErrors = {};
    this.state.editErrorCodes = {};
    this.state.editNotices = {};
    this.state.editDrafts = {};
    this.state.lastSubmittedInstruction = {};
    this.state.undoingScope = "";
  }
}
