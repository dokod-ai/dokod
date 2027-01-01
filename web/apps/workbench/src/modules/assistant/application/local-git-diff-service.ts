import { DokodServerError, type WorkspaceChange, type Computer } from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import {
  workspaceDirectory,
  workspaceIsRunning,
} from "../../workspaces/contract";
import type { LocalGitDiffTarget } from "../domain/local-git-diff";
import type { LocalGitDiffPort } from "../ports/local-git-diff";
import { isLocalComputer } from "../../computer-directory/contract";

export type LocalGitDiffPhase =
  | "idle"
  | "loading"
  | "waking"
  | "ready"
  | "stopped"
  | "not_repository"
  | "error";

export interface LocalGitFileDiffEntry {
  readonly status: "loading" | "ready" | "error";
  readonly diff: string;
  readonly truncated: boolean;
  readonly error: string;
}

function isWorkspaceStoppedError(error: unknown): boolean {
  return error instanceof DokodServerError && error.reason === "WORKSPACE_NOT_RUNNING";
}

function isNotRepositoryError(error: unknown): boolean {
  return (
    error instanceof DokodServerError &&
    (error.reason === "NOT_REPOSITORY" || error.reason === "NOT_FOUND")
  );
}

/**
 * Owns state for the read-only local branch Diff right-side drawer.
 * Opening and refreshing strictly observe running Workspaces without ever
 * waking or renewing a paused sandbox; `wakeAndLoad` runs only on explicit
 * user action for a paused cloud Workspace.
 */
export class LocalGitDiffService {
  declare readonly _serviceBrand: undefined;

  readonly store = proxy({
    open: false,
    target: null as LocalGitDiffTarget | null,
    computer: null as Computer | null,
    phase: "idle" as LocalGitDiffPhase,
    refreshing: false,
    error: "",
    root: "",
    queryPath: "",
    entries: [] as WorkspaceChange[],
    truncated: false,
    diffs: {} as Record<string, LocalGitFileDiffEntry | undefined>,
  });

  private readonly lifetime = new AbortController();
  private loadController: AbortController | null = null;
  private readonly diffControllers = new Map<string, AbortController>();
  private generation = 0;

  constructor(private readonly port: LocalGitDiffPort) {}

  open(target: LocalGitDiffTarget): void {
    if (this.lifetime.signal.aborted) return;
    this.abortRequests();
    this.generation += 1;
    this.store.open = true;
    this.store.target = target;
    this.store.computer = null;
    this.store.error = "";
    this.store.root = "";
    this.store.queryPath = "";
    this.store.entries = [];
    this.store.truncated = false;
    this.store.diffs = {};
    this.store.refreshing = false;

    if (!target.computerId) {
      this.store.phase = "error";
      this.store.error = t("assistant.localGitDiff.errors.missingWorkspace");
      return;
    }

    this.store.phase = "loading";
    void this.load(target, false);
  }

  refresh(): void {
    if (this.lifetime.signal.aborted || !this.store.open || !this.store.target) return;
    if (this.store.phase === "waking") return;
    const target = this.store.target;
    if (!target.computerId) {
      this.store.phase = "error";
      this.store.error = t("assistant.localGitDiff.errors.missingWorkspace");
      return;
    }
    const hasEntries = this.store.phase === "ready" && this.store.entries.length > 0;
    this.abortRequests();
    this.generation += 1;
    this.store.error = "";
    if (hasEntries) {
      this.store.refreshing = true;
    } else {
      this.store.phase = "loading";
      this.store.refreshing = false;
    }
    void this.load(target, hasEntries);
  }

  loadFileDiff(filePath: string, options?: { readonly force?: boolean }): void {
    if (this.lifetime.signal.aborted || !this.store.open || this.store.phase !== "ready") return;
    const target = this.store.target;
    if (!target?.computerId || !filePath) return;
    const queryPath = this.store.root || this.store.queryPath;
    if (!queryPath) return;

    const existing = this.store.diffs[filePath];
    if (!options?.force && (existing?.status === "loading" || existing?.status === "ready")) {
      return;
    }

    const prev = this.diffControllers.get(filePath);
    prev?.abort();
    const controller = new AbortController();
    this.diffControllers.set(filePath, controller);
    const generation = this.generation;
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);

    this.store.diffs[filePath] = {
      status: "loading",
      diff: "",
      truncated: false,
      error: "",
    };

    void (async () => {
      try {
        const result = await this.port.diff(target.computerId, queryPath, filePath, signal);
        if (signal.aborted || generation !== this.generation) return;
        this.store.diffs[filePath] = {
          status: "ready",
          diff: result.diff,
          truncated: result.truncated,
          error: "",
        };
      } catch (error) {
        if (signal.aborted || generation !== this.generation) return;
        if (isWorkspaceStoppedError(error)) {
          this.transitionStopped();
          return;
        }
        this.store.diffs[filePath] = {
          status: "error",
          diff: "",
          truncated: false,
          error: errorMessage(error, t("assistant.localGitDiff.errors.fileDiffFailed")),
        };
      } finally {
        if (this.diffControllers.get(filePath) === controller) {
          this.diffControllers.delete(filePath);
        }
      }
    })();
  }

  async wakeAndLoad(): Promise<void> {
    if (this.lifetime.signal.aborted || !this.store.open || !this.store.target) return;
    const target = this.store.target;
    const kind = this.store.computer?.kind ?? target.computerKind ?? "";
    if (!target.computerId || isLocalComputer(kind) || target.workspaceLocation === "local") {
      return;
    }
    this.abortRequests();
    const generation = ++this.generation;
    const controller = new AbortController();
    this.loadController = controller;
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);

    this.store.phase = "waking";
    this.store.refreshing = false;
    this.store.error = "";

    try {
      await this.port.prepareFiles(target.computerId, signal);
      if (signal.aborted || generation !== this.generation) return;
    } catch (error) {
      if (signal.aborted || generation !== this.generation) return;
      this.store.phase = "stopped";
      this.store.error = errorMessage(error, t("assistant.localGitDiff.errors.wakeFailed"));
      return;
    } finally {
      if (this.loadController === controller) {
        this.loadController = null;
      }
    }

    await this.load(target, false);
  }

  close(): void {
    this.abortRequests();
    this.generation += 1;
    this.store.open = false;
    this.store.refreshing = false;
  }

  dispose(): void {
    this.abortRequests();
    this.lifetime.abort();
  }

  private async load(target: LocalGitDiffTarget, keepExistingOnFailure: boolean): Promise<void> {
    const generation = this.generation;
    const controller = new AbortController();
    this.loadController = controller;
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);

    try {
      let computer: Computer | null = null;
      try {
        computer = await this.port.getComputer(target.computerId, signal);
      } catch (error) {
        if (signal.aborted || generation !== this.generation) return;
        // If workspace metadata fetch failed, surface the error without waking.
        this.applyLoadError(error, keepExistingOnFailure);
        return;
      }
      if (signal.aborted || generation !== this.generation) return;

      this.store.computer = computer;
      if (!workspaceIsRunning(computer.status)) {
        this.transitionStopped();
        return;
      }

      const candidateDir = target.repoRoot || target.cwd || ".";
      const absDir =
        workspaceDirectory(candidateDir, computer) ??
        workspaceDirectory(target.cwd || ".", computer);
      if (!absDir) {
        this.store.phase = "not_repository";
        this.store.refreshing = false;
        this.store.error = "";
        this.store.root = "";
        this.store.queryPath = "";
        this.store.entries = [];
        this.store.truncated = false;
        this.store.diffs = {};
        return;
      }

      const result = await this.port.changes(computer.computerId, absDir, signal);
      if (signal.aborted || generation !== this.generation) return;

      this.store.phase = "ready";
      this.store.refreshing = false;
      this.store.error = "";
      this.store.root = result.root;
      this.store.queryPath = result.root || absDir;
      this.store.entries = [...result.entries];
      this.store.truncated = result.truncated;
      this.store.diffs = {};

      if (result.entries.length === 1) {
        const only = result.entries[0];
        if (only) this.loadFileDiff(only.path);
      }
    } catch (error) {
      if (signal.aborted || generation !== this.generation) return;
      if (isWorkspaceStoppedError(error)) {
        this.transitionStopped();
        return;
      }
      if (isNotRepositoryError(error)) {
        this.store.phase = "not_repository";
        this.store.refreshing = false;
        this.store.error = "";
        this.store.root = "";
        this.store.queryPath = "";
        this.store.entries = [];
        this.store.truncated = false;
        this.store.diffs = {};
        return;
      }
      this.applyLoadError(error, keepExistingOnFailure);
    } finally {
      if (this.loadController === controller) {
        this.loadController = null;
      }
    }
  }

  private transitionStopped(): void {
    this.abortDiffRequests();
    this.store.phase = "stopped";
    this.store.refreshing = false;
    this.store.error = "";
    this.store.root = "";
    this.store.queryPath = "";
    this.store.entries = [];
    this.store.truncated = false;
    this.store.diffs = {};
  }

  private applyLoadError(error: unknown, keepExistingOnFailure: boolean): void {
    this.store.refreshing = false;
    this.store.error = errorMessage(error, t("assistant.localGitDiff.errors.loadFailed"));
    if (!keepExistingOnFailure) {
      this.store.phase = "error";
    }
  }

  private abortDiffRequests(): void {
    for (const controller of this.diffControllers.values()) {
      controller.abort();
    }
    this.diffControllers.clear();
  }

  private abortRequests(): void {
    this.loadController?.abort();
    this.loadController = null;
    this.abortDiffRequests();
  }
}
