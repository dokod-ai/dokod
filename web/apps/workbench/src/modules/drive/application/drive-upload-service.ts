import { dokodRequestTimeoutMs, type DokodServerError } from "@dokod/sdk";
import { transferUploadParts } from "@dokod/sdk/transfers";
import { proxy } from "valtio/vanilla";
import type { Snapshot } from "valtio";
import { toast } from "@dokod/ui-system/components/sonner";
import type {
  DriveDropEntry,
  DriveUploadSnapshot,
  IDriveUploads,
  UploadFolderSummary,
  UploadPhase,
  UploadTask,
} from "../contract";
import { t } from "../../../i18n";
import { DriveViewError, matchesDriveFailure, failure, isAborted } from "../domain/models";
import type { DriveItem } from "../contract";
import type { DriveApi } from "../ports/drive";
import type { TransferPort, UploadApi, UploadRecord } from "../ports/upload";

const MAX_ACTIVE_UPLOADS = 2;
const MAX_ACTIVE_FOLDER_PREPS = 2;
const FILE_PROGRESS_OVERHEAD_BYTES = 4096;
const FOLDER_COMMIT_REFRESH_MS = 1500;

type FolderEntry = Extract<DriveDropEntry, { kind: "folder" }>;

interface FileBatch {
  total: number;
  completed: number;
  failed: number;
  canceled: number;
}

interface Job {
  file: File;
  uploadId: string;
  resourceId: string;
  controller: AbortController | null;
  batchId: string | null;
}

interface FolderFileJob {
  id: string;
  file: File | null;
  name: string;
  size: number;
  parentId: string;
  uploadId: string;
  resourceId: string;
  phase: UploadPhase;
  progress: number;
  error: string;
  controller: AbortController | null;
}

interface FailedFolderSubtree {
  entry: FolderEntry;
  parentId: string;
  fileCount: number;
  folderCount: number;
  weight: number;
}

interface FolderPrepRoot {
  entry: FolderEntry;
  parentId: string;
  isRoot: boolean;
}

interface FolderJob {
  id: string;
  parentId: string;
  rootCreated: boolean;
  controller: AbortController | null;
  canceled: boolean;
  creatingFolders: boolean;
  pendingPrepRoots: FolderPrepRoot[];
  totalFiles: number;
  totalFolders: number;
  totalWeight: number;
  createdFolders: number;
  failedFolders: number;
  unreachableFiles: number;
  unreachableWeight: number;
  completedFilesCount: number;
  failedChildrenCount: number;
  queuedFilesCount: number;
  settledWeight: number;
  activeChildren: Set<FolderFileJob>;
  firstError: string;
  files: FolderFileJob[];
  nextQueuedIndex: number;
  failedSubtrees: FailedFolderSubtree[];
  dirtyParents: Set<string>;
  refreshTimer: ReturnType<typeof setTimeout> | null;
  notified: boolean;
}

function fileWeight(size: number): number {
  return Math.max(0, size) + FILE_PROGRESS_OVERHEAD_BYTES;
}

function measureFolderEntry(root: FolderEntry): {
  totalFiles: number;
  totalFolders: number;
  totalWeight: number;
} {
  let totalFiles = 0;
  let totalFolders = 0;
  let totalWeight = 0;
  const stack: DriveDropEntry[] = [root];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.kind === "file") {
      totalFiles++;
      totalWeight += fileWeight(current.file.size);
    } else {
      totalFolders++;
      for (let i = current.entries.length - 1; i >= 0; i--) {
        stack.push(current.entries[i]!);
      }
    }
  }
  return { totalFiles, totalFolders, totalWeight };
}

function isTerminalPhase(phase: UploadPhase): boolean {
  return phase === "completed" || phase === "failed" || phase === "canceled";
}

function isCancelableFilePhase(phase: UploadPhase): boolean {
  return (
    phase === "queued" ||
    phase === "preparing" ||
    phase === "uploading" ||
    phase === "verifying" ||
    phase === "failed"
  );
}

function quantizeProgress(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const clamped = Math.min(100, value);
  if (clamped >= 100) return 100;
  // Cap in-flight progress at 99.5% so e.g. 99.8% never rounds up to 100% before transfer completes.
  return Math.min(99.5, Math.round(clamped * 2) / 2);
}

export class DriveUploadService implements IDriveUploads {
  declare readonly _serviceBrand: undefined;
  readonly store: Snapshot<DriveUploadSnapshot>;
  private readonly state = proxy<DriveUploadSnapshot>({
    tasks: [],
    open: false,
    notice: null,
  });
  private readonly jobs = new Map<string, Job>();
  private readonly batches = new Map<string, FileBatch>();
  private readonly folderJobs = new Map<string, FolderJob>();
  private readonly listeners = new Set<(parentId: string) => void>();
  private readonly lifetime = new AbortController();
  private readonly unfinishedSaves = new Map<string, File>();
  private active = 0;
  private activeFolderPreps = 0;
  constructor(
    private readonly api: UploadApi,
    private readonly drive: DriveApi,
    private readonly transfer: TransferPort,
  ) {
    this.store = this.state;
  }
  enqueue(files: readonly File[], parentId: string): void {
    if (this.lifetime.signal.aborted || files.length === 0) return;
    const batchId = files.length > 1 ? crypto.randomUUID() : null;
    if (batchId) {
      this.batches.set(batchId, {
        total: files.length,
        completed: 0,
        failed: 0,
        canceled: 0,
      });
    }
    for (const file of files) {
      const id = crypto.randomUUID();
      this.jobs.set(id, {
        file,
        uploadId: "",
        resourceId: "",
        controller: null,
        batchId,
      });
      this.state.tasks.push({
        id,
        kind: "file",
        name: file.name,
        parentId,
        phase: "queued",
        progress: 0,
        error: "",
      });
    }
    this.drain();
  }
  enqueueDrop(entries: readonly DriveDropEntry[], parentId: string): void {
    if (this.lifetime.signal.aborted || entries.length === 0) return;
    const looseFiles: File[] = [];
    const folders: FolderEntry[] = [];
    for (const entry of entries) {
      if (entry.kind === "file") looseFiles.push(entry.file);
      else folders.push(entry);
    }
    if (looseFiles.length > 0) {
      this.enqueue(looseFiles, parentId);
    }
    if (folders.length === 0) return;
    this.state.open = true;
    for (const entry of folders) {
      const id = crypto.randomUUID();
      const { totalFiles, totalFolders, totalWeight } = measureFolderEntry(entry);
      const summary: UploadFolderSummary = {
        totalFiles,
        completedFiles: 0,
        failedFiles: 0,
        canceledFiles: 0,
        totalFolders,
        createdFolders: 0,
        failedFolders: 0,
        currentFileName: "",
      };
      this.state.tasks.push({
        id,
        kind: "folder",
        name: entry.name,
        parentId,
        phase: "preparing",
        progress: 0,
        error: "",
        folder: summary,
      });
      const folderJob: FolderJob = {
        id,
        parentId,
        rootCreated: false,
        controller: null,
        canceled: false,
        creatingFolders: false,
        pendingPrepRoots: [{ entry, parentId, isRoot: true }],
        totalFiles,
        totalFolders,
        totalWeight,
        createdFolders: 0,
        failedFolders: 0,
        unreachableFiles: 0,
        unreachableWeight: 0,
        completedFilesCount: 0,
        failedChildrenCount: 0,
        queuedFilesCount: 0,
        settledWeight: 0,
        activeChildren: new Set(),
        firstError: "",
        files: [],
        nextQueuedIndex: 0,
        failedSubtrees: [],
        dirtyParents: new Set(),
        refreshTimer: null,
        notified: false,
      };
      this.folderJobs.set(id, folderJob);
    }
    this.drainFolderPreps();
  }
  setOpen(open: boolean): void {
    this.state.open = open;
  }
  onCommitted(listener: (parentId: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  retry(id: string): void {
    if (this.lifetime.signal.aborted) return;
    const folderJob = this.folderJobs.get(id);
    if (folderJob) {
      this.retryFolder(folderJob);
      return;
    }
    const task = this.state.tasks.find((item) => item.id === id);
    if (!task || task.phase !== "failed") return;
    task.phase = "queued";
    task.error = "";
    this.drain();
  }
  cancel(id: string): void {
    const folderJob = this.folderJobs.get(id);
    if (folderJob) {
      this.cancelFolder(folderJob);
      return;
    }
    const task = this.state.tasks.find((item) => item.id === id);
    const job = this.jobs.get(id);
    if (!task || !job || !isCancelableFilePhase(task.phase)) return;
    task.phase = "canceled";
    if (job.controller) {
      job.controller.abort();
    } else {
      const batchId = job.batchId;
      job.batchId = null;
      this.jobs.delete(id);
      if (batchId) this.recordBatchOutcome(batchId, "canceled");
    }
  }
  cancelAll(): void {
    for (const task of this.state.tasks) {
      if (!isTerminalPhase(task.phase)) {
        this.cancel(task.id);
      }
    }
  }
  dismiss(id: string): void {
    const index = this.state.tasks.findIndex((item) => item.id === id);
    if (index === -1) return;
    const task = this.state.tasks[index]!;
    if (!isTerminalPhase(task.phase)) return;
    this.state.tasks.splice(index, 1);
    this.jobs.delete(id);
    this.cleanupFolderJob(id);
    if (!this.state.tasks.length) this.state.open = false;
  }
  clearFinished(): void {
    for (let i = this.state.tasks.length - 1; i >= 0; i -= 1) {
      const task = this.state.tasks[i]!;
      if (isTerminalPhase(task.phase)) {
        this.jobs.delete(task.id);
        this.cleanupFolderJob(task.id);
        this.state.tasks.splice(i, 1);
      }
    }
    if (!this.state.tasks.length) this.state.open = false;
  }
  dispose(): void {
    this.state.notice = null;
    this.lifetime.abort();
    for (const job of this.jobs.values()) job.controller?.abort();
    for (const folderJob of this.folderJobs.values()) {
      folderJob.canceled = true;
      folderJob.pendingPrepRoots = [];
      folderJob.controller?.abort();
      for (const child of folderJob.activeChildren) child.controller?.abort();
      folderJob.activeChildren.clear();
      if (folderJob.refreshTimer !== null) {
        clearTimeout(folderJob.refreshTimer);
        folderJob.refreshTimer = null;
      }
    }
    this.jobs.clear();
    this.batches.clear();
    this.folderJobs.clear();
    this.listeners.clear();
  }
  private cleanupFolderJob(id: string): void {
    const folderJob = this.folderJobs.get(id);
    if (!folderJob) return;
    folderJob.canceled = true;
    folderJob.pendingPrepRoots = [];
    folderJob.controller?.abort();
    for (const child of folderJob.activeChildren) child.controller?.abort();
    folderJob.activeChildren.clear();
    if (folderJob.refreshTimer !== null) {
      clearTimeout(folderJob.refreshTimer);
      folderJob.refreshTimer = null;
    }
    folderJob.dirtyParents.clear();
    folderJob.files = [];
    folderJob.failedSubtrees = [];
    this.folderJobs.delete(id);
  }
  private emitCommitted(parentId: string): void {
    if (this.lifetime.signal.aborted) return;
    for (const listener of this.listeners) listener(parentId);
  }
  private scheduleFolderCommitted(job: FolderJob, parentId: string): void {
    if (this.lifetime.signal.aborted) return;
    job.dirtyParents.add(parentId);
    if (job.refreshTimer !== null) return;
    job.refreshTimer = setTimeout(() => {
      job.refreshTimer = null;
      this.flushFolderCommitted(job);
    }, FOLDER_COMMIT_REFRESH_MS);
  }
  private flushFolderCommitted(job: FolderJob): void {
    if (job.refreshTimer !== null) {
      clearTimeout(job.refreshTimer);
      job.refreshTimer = null;
    }
    if (this.lifetime.signal.aborted || job.dirtyParents.size === 0) {
      job.dirtyParents.clear();
      return;
    }
    const parents = [...job.dirtyParents];
    job.dirtyParents.clear();
    for (const parentId of parents) {
      this.emitCommitted(parentId);
    }
  }
  private update(id: string, patch: Partial<UploadTask>): void {
    if (this.lifetime.signal.aborted) return;
    const task = this.state.tasks.find((item) => item.id === id);
    if (task) Object.assign(task, patch);
  }
  private recordBatchOutcome(
    batchId: string,
    outcome: "completed" | "failed" | "canceled",
  ): void {
    const batch = this.batches.get(batchId);
    if (!batch) return;
    batch[outcome]++;
    if (batch.completed + batch.failed + batch.canceled < batch.total) return;
    this.batches.delete(batchId);
    if (this.lifetime.signal.aborted) return;
    if (batch.completed === 0 && batch.failed === 0) return;
    if (batch.failed > 0) {
      toast.error(t("drive.uploads.toastFailed"), {
        description: t("drive.uploads.toastBatchFailed", {
          failed: batch.failed,
          completed: batch.completed,
          total: batch.completed + batch.failed,
        }),
      });
    } else {
      toast.success(t("drive.uploads.toastCompleted"), {
        description: t("drive.uploads.toastBatchCompleted", {
          count: batch.completed,
        }),
      });
    }
  }
  private drainFolderPreps(): void {
    if (this.lifetime.signal.aborted) return;
    while (this.activeFolderPreps < MAX_ACTIVE_FOLDER_PREPS) {
      let started = false;
      for (const task of this.state.tasks) {
        if (task.kind !== "folder") continue;
        const job = this.folderJobs.get(task.id);
        if (
          !job ||
          job.canceled ||
          job.creatingFolders ||
          job.pendingPrepRoots.length === 0
        ) {
          continue;
        }
        const roots = job.pendingPrepRoots;
        job.pendingPrepRoots = [];
        job.creatingFolders = true;
        this.activeFolderPreps++;
        started = true;
        void this.prepareFolderTree(job, roots).finally(() => {
          this.activeFolderPreps--;
          this.drainFolderPreps();
        });
        break;
      }
      if (!started) break;
    }
  }
  private drain(): void {
    if (this.lifetime.signal.aborted) return;
    while (this.active < MAX_ACTIVE_UPLOADS) {
      let started = false;
      for (const task of this.state.tasks) {
        if (this.active >= MAX_ACTIVE_UPLOADS) break;
        if (task.kind === "file") {
          if (task.phase !== "queued") continue;
          this.active++;
          task.phase = "preparing";
          started = true;
          void this.runFileTask(task.id).finally(() => {
            this.active--;
            this.drain();
          });
          break;
        }
        const folderJob = this.folderJobs.get(task.id);
        if (!folderJob || folderJob.canceled) continue;
        while (
          folderJob.nextQueuedIndex < folderJob.files.length &&
          folderJob.files[folderJob.nextQueuedIndex]!.phase !== "queued"
        ) {
          folderJob.nextQueuedIndex++;
        }
        if (folderJob.nextQueuedIndex >= folderJob.files.length) continue;
        const child = folderJob.files[folderJob.nextQueuedIndex++]!;
        this.active++;
        folderJob.queuedFilesCount = Math.max(0, folderJob.queuedFilesCount - 1);
        child.phase = "preparing";
        folderJob.activeChildren.add(child);
        this.syncFolderTask(folderJob);
        started = true;
        void this.runFolderFile(folderJob, child).finally(() => {
          this.active--;
          this.drain();
        });
        break;
      }
      if (!started) break;
    }
  }
  private async prepareFolderTree(
    job: FolderJob,
    roots: readonly FolderPrepRoot[],
  ): Promise<void> {
    const controller = new AbortController();
    job.controller = controller;
    const abort = () => controller.abort();
    this.lifetime.signal.addEventListener("abort", abort, { once: true });
    const signal = controller.signal;
    const stack: FolderPrepRoot[] = [];
    for (let i = roots.length - 1; i >= 0; i--) {
      stack.push(roots[i]!);
    }
    try {
      while (stack.length > 0) {
        if (job.canceled || signal.aborted || this.lifetime.signal.aborted) break;
        const current = stack.pop()!;
        const deadline = AbortSignal.timeout(dokodRequestTimeoutMs);
        let folderName = current.entry.name;
        let folderId = "";
        try {
          const created = await this.drive.create(
            { kind: "folder", name: current.entry.name, parentId: current.parentId },
            AbortSignal.any([signal, deadline]),
          );
          folderName = created.name;
          folderId = created.id;
        } catch (error) {
          if (
            job.canceled ||
            signal.aborted ||
            this.lifetime.signal.aborted ||
            (isAborted(error) && !deadline.aborted)
          ) {
            break;
          }
          const reason = deadline.aborted
            ? t("drive.drop.folderCreateTimeout")
            : failure(error);
          const stats = measureFolderEntry(current.entry);
          job.failedFolders += stats.totalFolders;
          job.unreachableFiles += stats.totalFiles;
          job.unreachableWeight += stats.totalWeight;
          job.failedSubtrees.push({
            entry: current.entry,
            parentId: current.parentId,
            fileCount: stats.totalFiles,
            folderCount: stats.totalFolders,
            weight: stats.totalWeight,
          });
          if (!job.firstError) {
            job.firstError = t("drive.drop.folderUploadFailed", {
              name: current.entry.name,
              reason,
            });
          }
          // Refresh the parent even when the create reply is lost.
          this.scheduleFolderCommitted(job, current.parentId);
          this.syncFolderTask(job);
          continue;
        }
        if (job.canceled || signal.aborted || this.lifetime.signal.aborted) {
          this.scheduleFolderCommitted(job, current.parentId);
          break;
        }
        job.createdFolders++;
        if (!job.rootCreated && current.isRoot) {
          job.rootCreated = true;
          this.update(job.id, { name: folderName });
          this.emitCommitted(current.parentId);
        } else {
          this.scheduleFolderCommitted(job, current.parentId);
        }
        const childFolders: FolderEntry[] = [];
        let enqueuedFiles = false;
        for (const child of current.entry.entries) {
          if (child.kind === "file") {
            job.files.push({
              id: crypto.randomUUID(),
              file: child.file,
              name: child.file.name,
              size: child.file.size,
              parentId: folderId,
              uploadId: "",
              resourceId: "",
              phase: "queued",
              progress: 0,
              error: "",
              controller: null,
            });
            job.queuedFilesCount++;
            enqueuedFiles = true;
          } else {
            childFolders.push(child);
          }
        }
        for (let i = childFolders.length - 1; i >= 0; i--) {
          stack.push({ entry: childFolders[i]!, parentId: folderId, isRoot: false });
        }
        this.syncFolderTask(job);
        if (enqueuedFiles) this.drain();
      }
    } finally {
      this.lifetime.signal.removeEventListener("abort", abort);
      if (job.controller === controller) job.controller = null;
      job.creatingFolders = false;
      if (!this.lifetime.signal.aborted) {
        this.syncFolderTask(job);
        this.finalizeFolderIfDone(job);
      }
    }
  }
  private cancelFolder(job: FolderJob): void {
    const task = this.state.tasks.find((item) => item.id === job.id);
    if (!task || isTerminalPhase(task.phase)) return;
    job.canceled = true;
    job.pendingPrepRoots = [];
    job.controller?.abort();
    for (const child of job.files) {
      if (child.phase === "queued") {
        child.phase = "canceled";
        child.file = null;
      } else if (child.phase === "failed") {
        child.file = null;
      }
    }
    job.queuedFilesCount = 0;
    for (const child of job.activeChildren) {
      if (
        child.phase === "preparing" ||
        child.phase === "uploading" ||
        child.phase === "verifying"
      ) {
        child.phase = "canceled";
        child.controller?.abort();
      }
    }
    job.nextQueuedIndex = job.files.length;
    task.phase = "canceled";
    task.error = "";
    this.syncFolderTask(job);
    this.flushFolderCommitted(job);
    this.finalizeFolderIfDone(job);
  }
  private retryFolder(job: FolderJob): void {
    const task = this.state.tasks.find((item) => item.id === job.id);
    if (!task || task.phase !== "failed" || this.lifetime.signal.aborted) return;
    job.canceled = false;
    job.notified = false;
    job.firstError = "";
    let hasRetryFiles = false;
    for (const child of job.files) {
      if (child.phase === "failed" && child.file) {
        job.failedChildrenCount = Math.max(0, job.failedChildrenCount - 1);
        job.settledWeight = Math.max(0, job.settledWeight - fileWeight(child.size));
        child.phase = "queued";
        child.progress = 0;
        child.error = "";
        job.queuedFilesCount++;
        hasRetryFiles = true;
      }
    }
    job.nextQueuedIndex = 0;
    const retrySubtrees = job.failedSubtrees;
    job.failedSubtrees = [];
    for (const subtree of retrySubtrees) {
      job.failedFolders = Math.max(0, job.failedFolders - subtree.folderCount);
      job.unreachableFiles = Math.max(0, job.unreachableFiles - subtree.fileCount);
      job.unreachableWeight = Math.max(0, job.unreachableWeight - subtree.weight);
    }
    if (retrySubtrees.length > 0) {
      job.pendingPrepRoots.push(
        ...retrySubtrees.map(({ entry, parentId }) => ({
          entry,
          parentId,
          isRoot: !job.rootCreated && parentId === job.parentId,
        })),
      );
    }
    task.error = "";
    task.phase = retrySubtrees.length > 0 ? "preparing" : "uploading";
    this.syncFolderTask(job);
    if (retrySubtrees.length > 0) {
      this.drainFolderPreps();
    }
    if (hasRetryFiles) {
      this.drain();
    } else if (retrySubtrees.length === 0) {
      this.finalizeFolderIfDone(job);
    }
  }
  private isFolderPreparing(job: FolderJob): boolean {
    return job.creatingFolders || job.pendingPrepRoots.length > 0;
  }
  private syncFolderTask(job: FolderJob): void {
    if (this.lifetime.signal.aborted) return;
    const task = this.state.tasks.find((item) => item.id === job.id);
    if (!task || !task.folder) return;

    const completedFiles = job.completedFilesCount;
    const failedFiles = job.failedChildrenCount + job.unreachableFiles;
    const queuedFiles = job.queuedFilesCount;
    const preparingFolders = this.isFolderPreparing(job);

    let inFlightFiles = 0;
    let savingFiles = 0;
    let activeWeight = 0;
    let currentFileName = "";

    for (const child of job.activeChildren) {
      if (isTerminalPhase(child.phase)) continue;
      inFlightFiles++;
      if (child.phase === "saving") savingFiles++;
      if (!currentFileName) currentFileName = child.name;
      activeWeight +=
        fileWeight(child.size) * (Math.max(0, Math.min(100, child.progress)) / 100);
    }

    const loadedWeight = job.settledWeight + job.unreachableWeight + activeWeight;
    const canceledFiles = job.canceled
      ? Math.max(0, job.totalFiles - completedFiles - failedFiles - savingFiles)
      : 0;

    let rawProgress = 0;
    if (job.totalFiles > 0 && job.totalWeight > 0) {
      rawProgress = (loadedWeight / job.totalWeight) * 100;
    } else if (job.totalFolders > 0) {
      rawProgress =
        ((job.createdFolders + job.failedFolders) / job.totalFolders) * 100;
    } else {
      rawProgress = 100;
    }

    const nextProgress =
      !job.canceled &&
      !preparingFolders &&
      inFlightFiles === 0 &&
      queuedFiles === 0 &&
      failedFiles === 0 &&
      job.failedFolders === 0
        ? 100
        : quantizeProgress(rawProgress);

    const summary = task.folder;
    const nextCurrentFileName = job.canceled ? "" : currentFileName;
    if (summary.totalFiles !== job.totalFiles) summary.totalFiles = job.totalFiles;
    if (summary.completedFiles !== completedFiles) summary.completedFiles = completedFiles;
    if (summary.failedFiles !== failedFiles) summary.failedFiles = failedFiles;
    if (summary.canceledFiles !== canceledFiles) summary.canceledFiles = canceledFiles;
    if (summary.totalFolders !== job.totalFolders) summary.totalFolders = job.totalFolders;
    if (summary.createdFolders !== job.createdFolders) summary.createdFolders = job.createdFolders;
    if (summary.failedFolders !== job.failedFolders) summary.failedFolders = job.failedFolders;
    if (summary.currentFileName !== nextCurrentFileName) summary.currentFileName = nextCurrentFileName;
    if (task.progress !== nextProgress) task.progress = nextProgress;

    if (job.canceled) {
      if (task.phase !== "canceled") task.phase = "canceled";
      return;
    }

    let nextPhase: UploadPhase;
    if (preparingFolders && inFlightFiles === 0 && completedFiles === 0 && failedFiles === 0) {
      nextPhase = "preparing";
    } else if (preparingFolders || inFlightFiles > 0 || queuedFiles > 0) {
      nextPhase = "uploading";
    } else if (failedFiles > 0 || job.failedFolders > 0) {
      nextPhase = "failed";
      if (task.error !== job.firstError) task.error = job.firstError;
    } else {
      nextPhase = "completed";
      if (task.error !== "") task.error = "";
    }
    if (task.phase !== nextPhase) task.phase = nextPhase;
  }
  private finalizeFolderIfDone(job: FolderJob): void {
    if (
      this.lifetime.signal.aborted ||
      this.isFolderPreparing(job) ||
      job.queuedFilesCount > 0 ||
      job.activeChildren.size > 0
    ) {
      return;
    }
    this.flushFolderCommitted(job);
    const task = this.state.tasks.find((item) => item.id === job.id);
    if (!task) return;
    if (job.canceled) {
      job.notified = true;
      job.failedSubtrees = [];
      return;
    }
    if (job.notified) return;
    job.notified = true;
    const summary = task.folder;
    if (task.phase === "completed") {
      job.failedSubtrees = [];
      toast.success(t("drive.uploads.toastFolderCompleted"), {
        description:
          job.totalFiles === 0
            ? t("drive.uploads.toastFolderEmptyDetail", { name: task.name })
            : t("drive.uploads.toastFolderCompletedDetail", {
                name: task.name,
                count: job.totalFiles,
              }),
      });
    } else if (task.phase === "failed") {
      const failedCount = summary
        ? summary.failedFiles > 0
          ? summary.failedFiles
          : summary.failedFolders
        : 1;
      toast.error(t("drive.uploads.toastFolderFailed"), {
        description:
          job.totalFiles === 0
            ? task.error || t("drive.uploads.folderFailedEmpty", { failed: failedCount })
            : t("drive.uploads.toastFolderFailedDetail", {
                name: task.name,
                failed: failedCount,
                completed: summary?.completedFiles ?? 0,
                total: job.totalFiles,
              }),
      });
    }
  }
  private async runFolderFile(
    folderJob: FolderJob,
    child: FolderFileJob,
  ): Promise<void> {
    if (folderJob.canceled || this.lifetime.signal.aborted || !child.file) {
      folderJob.activeChildren.delete(child);
      if (folderJob.canceled) {
        child.phase = "canceled";
        child.file = null;
      }
      this.syncFolderTask(folderJob);
      this.finalizeFolderIfDone(folderJob);
      return;
    }
    const file = child.file;
    const controller = new AbortController();
    child.controller = controller;
    const abort = () => controller.abort();
    this.lifetime.signal.addEventListener("abort", abort, { once: true });
    const signal = controller.signal;
    try {
      await this.uploadAndSaveFile(
        file,
        child,
        signal,
        (phase, progress) => {
          if ((folderJob.canceled || signal.aborted) && phase !== "saving") return;
          child.phase = phase;
          if (progress !== undefined) child.progress = progress;
          this.syncFolderTask(folderJob);
        },
        (progress) => {
          if (folderJob.canceled || signal.aborted) return;
          child.progress = progress;
          this.syncFolderTask(folderJob);
        },
      );
      child.phase = "completed";
      child.progress = 100;
      child.error = "";
      child.file = null;
      folderJob.completedFilesCount++;
      folderJob.settledWeight += fileWeight(child.size);
      this.scheduleFolderCommitted(folderJob, child.parentId);
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      if (isAborted(error) || signal.aborted || folderJob.canceled) {
        child.phase = "canceled";
        if (child.uploadId && !child.resourceId) {
          try {
            await this.api.abort(child.uploadId, this.lifetime.signal);
          } catch {
            // Best-effort abort; upload TTL owns cleanup on failure.
          }
        }
        child.file = null;
      } else {
        if (
          matchesDriveFailure(
            error,
            "DRIVE_UPLOAD_FAILED",
            "UPLOAD_IMAGE_SIGNATURE_MISMATCH",
            "RESOURCE_DELETED",
            "RESOURCE_NOT_FOUND",
          )
        ) {
          child.resourceId = "";
          child.uploadId = "";
        }
        child.phase = "failed";
        child.error = failure(error);
        folderJob.failedChildrenCount++;
        folderJob.settledWeight += fileWeight(child.size);
        if (!folderJob.firstError) {
          folderJob.firstError = t("drive.uploads.toastErrorDetail", {
            name: child.name,
            error: child.error,
          });
        }
      }
    } finally {
      this.lifetime.signal.removeEventListener("abort", abort);
      child.controller = null;
      folderJob.activeChildren.delete(child);
      if (!this.lifetime.signal.aborted) {
        this.syncFolderTask(folderJob);
        this.finalizeFolderIfDone(folderJob);
      }
    }
  }
  private async runFileTask(id: string): Promise<void> {
    const job = this.jobs.get(id);
    const task = this.state.tasks.find((item) => item.id === id);
    if (!job || !task) return;
    const controller = new AbortController();
    job.controller = controller;
    const abort = () => controller.abort();
    this.lifetime.signal.addEventListener("abort", abort, { once: true });
    const signal = controller.signal;
    try {
      const saved = await this.uploadAndSaveFile(
        job.file,
        {
          parentId: task.parentId,
          name: task.name,
          get uploadId() {
            return job.uploadId;
          },
          set uploadId(value: string) {
            job.uploadId = value;
          },
          get resourceId() {
            return job.resourceId;
          },
          set resourceId(value: string) {
            job.resourceId = value;
          },
        },
        signal,
        (phase, progress) => {
          if (signal.aborted) return;
          if (progress === undefined) {
            if (task.phase !== phase) this.update(id, { phase });
            return;
          }
          const quantized = quantizeProgress(progress);
          if (task.phase !== phase || task.progress !== quantized) {
            this.update(id, { phase, progress: quantized });
          }
        },
        (progress) => {
          if (signal.aborted) return;
          const quantized = quantizeProgress(progress);
          if (task.progress !== quantized) {
            this.update(id, { progress: quantized });
          }
        },
      );
      signal.throwIfAborted();
      this.update(id, { phase: "completed", name: saved.name, progress: 100, error: "" });
      this.jobs.delete(id);
      this.emitCommitted(task.parentId);
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      if (isAborted(error) || signal.aborted) {
        if (job.uploadId && !job.resourceId) {
          try {
            await this.api.abort(job.uploadId, this.lifetime.signal);
          } catch {
            this.update(id, {
              error: t("drive.uploads.canceledCleanup"),
            });
          }
        }
        this.jobs.delete(id);
      } else {
        if (
          matchesDriveFailure(
            error,
            "DRIVE_UPLOAD_FAILED",
            "UPLOAD_IMAGE_SIGNATURE_MISMATCH",
            "RESOURCE_DELETED",
            "RESOURCE_NOT_FOUND",
          )
        ) {
          job.resourceId = "";
          job.uploadId = "";
        }
        this.update(id, { phase: "failed", error: failure(error) });
      }
    } finally {
      this.lifetime.signal.removeEventListener("abort", abort);
      job.controller = null;
      const batchId = job.batchId;
      job.batchId = null;
      if (!this.lifetime.signal.aborted) {
        if (batchId) {
          if (task.phase === "completed" || task.phase === "failed" || task.phase === "canceled") {
            this.recordBatchOutcome(batchId, task.phase);
          }
        } else if (task.phase === "completed") {
          toast.success(t("drive.uploads.toastCompleted"), {
            description: task.name,
          });
        } else if (task.phase === "failed") {
          toast.error(t("drive.uploads.toastFailed"), {
            description: task.error
              ? t("drive.uploads.toastErrorDetail", {
                  name: task.name,
                  error: task.error,
                })
              : task.name,
          });
        }
      }
    }
  }
  /** Saves one file into the root. An upload it leaves unfinished takes up quota, so it is canceled or used by the retry. */
  async saveFile(file: File, signal: AbortSignal): Promise<DriveItem> {
    const uploadId = await this.settleUnfinishedSaves(signal, file);
    const state = { parentId: "root", name: file.name, uploadId, resourceId: "" };
    try {
      return await this.uploadAndSaveFile(file, state, signal, () => {}, () => {});
    } catch (error) {
      if (matchesDriveFailure(error, "DRIVE_RESOURCE_IN_USE")) {
        // An earlier save of this upload went through without its response. A file since replaced or removed is saved anew.
        return (await this.savedBefore(error, signal)) ?? this.saveFile(file, signal);
      }
      if (state.uploadId) {
        this.unfinishedSaves.set(state.uploadId, file);
        await this.settleUnfinishedSaves(this.lifetime.signal);
      }
      throw error;
    }
  }

  private async savedBefore(inUse: DriveViewError | DokodServerError, signal: AbortSignal): Promise<DriveItem | null> {
    const { item_id: id, is_current_revision: current } = ("data" in inUse && inUse.data || {}) as Record<string, unknown>;
    if (typeof id !== "string" || current !== true) return null;
    const item = await this.drive.item(id, signal);
    return item.state === "active" ? item : null;
  }

  /**
   * Cancels what failed saves left behind; while offline this fails too, and the next save tries again.
   * An upload whose content already arrived cannot be canceled. Returns it when `retry` is the same file.
   */
  private async settleUnfinishedSaves(signal: AbortSignal, retry?: File): Promise<string> {
    let reusable = "";
    for (const [uploadId, file] of this.unfinishedSaves) {
      try {
        await this.api.abort(uploadId, AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(dokodRequestTimeoutMs)]));
      } catch (error) {
        if (matchesDriveFailure(error, "UPLOAD_STATE_CONFLICT")) {
          if (retry && !reusable && (await this.sameContent(file, retry, signal)) && this.unfinishedSaves.delete(uploadId)) {
            reusable = uploadId;
          }
          continue;
        }
        if (!matchesDriveFailure(error, "UPLOAD_NOT_FOUND", "NOT_FOUND")) continue;
      }
      this.unfinishedSaves.delete(uploadId);
    }
    return reusable;
  }

  private async sameContent(left: File, right: File, signal: AbortSignal): Promise<boolean> {
    if (left.size !== right.size || left.type !== right.type) return false;
    return (await this.transfer.hash(left, signal)) === (await this.transfer.hash(right, signal));
  }

  private async uploadAndSaveFile(
    file: File,
    state: {
      parentId: string;
      name: string;
      uploadId: string;
      resourceId: string;
    },
    signal: AbortSignal,
    onPhase: (phase: UploadPhase, progress?: number) => void,
    onProgress: (progress: number) => void,
  ): Promise<DriveItem> {
    if (!state.resourceId) {
      let upload: UploadRecord | null = null;
      if (state.uploadId) {
        try {
          upload = await this.api.get(state.uploadId, signal);
        } catch (error) {
          if (!matchesDriveFailure(error, "UPLOAD_NOT_FOUND", "NOT_FOUND")) {
            throw error;
          }
        }
        if (
          !upload ||
          ["canceled", "expired", "failed"].includes(upload.status)
        ) {
          state.uploadId = "";
          upload = null;
        }
      }
      if (!upload) {
        const hash =
          file.size <= 16 * 1024 * 1024
            ? await this.transfer.hash(file, signal)
            : "";
        upload = await this.api.create(
          file.size,
          file.type || "application/octet-stream",
          hash,
          signal,
        );
        state.uploadId = upload.id;
      }
      if (upload.status === "pending") {
        signal.throwIfAborted();
        onPhase("uploading", 0);
        const uploadId = upload.id;
        const sha256 = await transferUploadParts({
          file,
          mode: upload.mode,
          partSize: upload.partSize,
          partCount: upload.partCount,
          grant: upload.grant,
          getExistingParts: (s) => this.api.parts(uploadId, s),
          getGrants: (parts, s) => this.api.grants(uploadId, parts, s),
          putPart: (grant, blob, s, loaded) => this.transfer.put(grant, blob, s, loaded),
          createHasher: () => this.transfer.createHasher(),
          signal,
          onProgress,
        });
        signal.throwIfAborted();
        upload = await this.api.complete(uploadId, sha256, signal);
      }
      let polls = 0;
      while (upload.status === "completing") {
        signal.throwIfAborted();
        onPhase("verifying", 100);
        if (++polls > 300) throw new DriveViewError("DRIVE_UPLOAD_NOT_READY");
        await this.transfer.wait(2000, signal);
        upload = await this.api.get(upload.id, signal);
      }
      if (upload.status !== "completed" || !upload.resourceId) {
        if (upload.failureCode === "UPLOAD_IMAGE_SIGNATURE_MISMATCH") {
          throw new DriveViewError("UPLOAD_IMAGE_SIGNATURE_MISMATCH");
        }
        throw new DriveViewError("DRIVE_UPLOAD_FAILED");
      }
      state.resourceId = upload.resourceId;
    }
    signal.throwIfAborted();
    onPhase("saving", 100);
    const saved = await this.drive.create(
      {
        parentId: state.parentId,
        name: state.name,
        kind: "file",
        contentSourceType: "resource",
        resourceId: state.resourceId,
      },
      signal,
    );
    return saved;
  }
}

export function uploadPhaseLabel(phase: UploadPhase): string {
  return t(`drive.uploads.phases.${phase}`);
}
