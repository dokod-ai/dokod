import type { WorkspaceSnapshot } from "../contract";
import type { WorkspaceFileNode } from "../domain/workspace";
import type { WorkspacePort } from "../ports/workspacePort";
import { DokodServerError } from "@dokod/sdk";
import { errorMessage, planUpgradeRefusalOf } from "../../../shared/errors";
import { compareLocaleStrings, t } from "../../../i18n";
import type { RuntimeDirectory } from "./terminal";

/** Enough for a directory listing; deeper browsing is not part of this view. */
const pageLimit = 10;
const DIR_CACHE_LIMIT = 24;

/**
 * One directory of a Workspace. Owns `files`. Showing it reads a running
 * Workspace without starting it; only `wake` starts one.
 */
export class WorkspaceFileView {
  private generation = 0;
  private readonly cache = new Map<string, WorkspaceFileNode[]>();

  constructor(
    private readonly store: Pick<WorkspaceSnapshot, "files">,
    private readonly port: WorkspacePort,
    private readonly directory: RuntimeDirectory,
    private readonly signal: AbortSignal,
  ) {}

  private cacheKey(id: string, path: string): string {
    return `${id}\0${path}`;
  }

  private writeCache(id: string, path: string, entries: WorkspaceFileNode[]): void {
    const key = this.cacheKey(id, path);
    this.cache.delete(key);
    this.cache.set(key, entries);
    while (this.cache.size > DIR_CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private clearCacheForWorkspace(id: string): void {
    const prefix = `${id}\0`;
    for (const key of [...this.cache.keys()]) {
      if (key.startsWith(prefix)) this.cache.delete(key);
    }
  }

  /** The directory is shown for `id`. Reads it when the Workspace runs; never starts it. */
  show(id: string, path: string): void {
    if (!path) {
      this.generation += 1;
      this.reset(id, "", "error");
      this.store.files.error = t("workspaces.errors.invalidDirectory");
      return;
    }
    const files = this.store.files;
    if (
      files.computerId === id &&
      files.path === path &&
      (files.phase === "loading" || files.phase === "ready")
    )
      return;
    void this.read(id, path, true);
  }

  refresh(): void {
    const { computerId, path } = this.store.files;
    if (computerId && path) {
      this.cache.delete(this.cacheKey(computerId, path));
      void this.read(computerId, path, false);
    }
  }

  /** The user's start: wakes the Workspace and prepares the caller's view, then reads it. */
  async wake(id: string, path: string): Promise<void> {
    const files = this.store.files;
    if (this.signal.aborted || (files.computerId === id && files.path === path && files.waking))
      return;
    const generation = ++this.generation;
    this.clearCacheForWorkspace(id);
    this.reset(id, path, "loading");
    files.waking = true;
    try {
      await this.port.prepareFiles(id, this.signal);
      if (generation !== this.generation || this.signal.aborted) return;
      files.waking = false;
      this.directory.markRunning(id);
    } catch (error) {
      if (generation !== this.generation || this.signal.aborted) return;
      files.waking = false;
      this.fail(id, path, error);
      return;
    }
    await this.read(id, path, false);
  }

  forget(id: string): void {
    this.clearCacheForWorkspace(id);
    if (this.store.files.computerId !== id) return;
    this.generation += 1;
    this.reset("", "", "idle");
  }

  private async read(id: string, path: string, allowCache: boolean): Promise<void> {
    const generation = ++this.generation;
    const files = this.store.files;
    const key = this.cacheKey(id, path);
    const cached = allowCache ? this.cache.get(key) : undefined;
    if (cached) {
      // Touch LRU recency and paint cached listing immediately while revalidating in background.
      this.cache.delete(key);
      this.cache.set(key, cached);
      files.computerId = id;
      files.path = path;
      files.entries = cached;
      files.phase = "ready";
      files.error = "";
      files.waking = false;
    } else if (files.computerId !== id || files.path !== path) {
      this.reset(id, path, "loading");
    } else {
      files.phase = "loading";
      files.error = "";
    }
    try {
      const entries: WorkspaceFileNode[] = [];
      let offset = 0;
      for (let page = 0; page < pageLimit; page += 1) {
        const result = await this.port.files(id, path, offset, this.signal);
        if (generation !== this.generation || this.signal.aborted) return;
        entries.push(...result.entries);
        // Render page 1 immediately as it arrives, then append subsequent pages progressively.
        const sorted = sortEntries(entries);
        files.entries = sorted;
        files.phase = "ready";
        this.directory.markRunning(id);
        if (!result.nextOffset) {
          this.writeCache(id, path, sorted);
          break;
        }
        offset = result.nextOffset;
      }
      if (entries.length > 0 && !this.cache.has(key)) {
        this.writeCache(id, path, sortEntries(entries));
      }
    } catch (error) {
      if (generation !== this.generation || this.signal.aborted) return;
      if (error instanceof DokodServerError && error.reason === "WORKSPACE_NOT_RUNNING") {
        this.clearCacheForWorkspace(id);
      }
      this.fail(id, path, error);
    }
  }

  private fail(id: string, path: string, error: unknown): void {
    if (error instanceof DokodServerError && error.reason === "WORKSPACE_NOT_RUNNING") {
      this.reset(id, path, "stopped");
      return;
    }
    const files = this.store.files;
    files.phase = "error";
    files.error = errorMessage(error);
    files.refusal = planUpgradeRefusalOf(error);
  }

  private reset(id: string, path: string, phase: WorkspaceSnapshot["files"]["phase"]): void {
    const files = this.store.files;
    files.computerId = id;
    files.path = path;
    files.phase = phase;
    files.error = "";
    files.refusal = "";
    files.entries = [];
    files.waking = false;
  }
}

function sortEntries(entries: WorkspaceFileNode[]): WorkspaceFileNode[] {
  // Directories first; files, symlinks and special entries share one name order.
  const rank = (entry: WorkspaceFileNode) => (entry.kind === "directory" ? 0 : 1);
  return [...entries].sort(
    (left, right) => rank(left) - rank(right) || compareLocaleStrings(left.name, right.name),
  );
}
