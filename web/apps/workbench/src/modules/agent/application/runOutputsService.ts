import { DokodServerError } from "@dokod/sdk";
import { proxy, subscribe } from "valtio/vanilla";
import type { AgentWorkbenchService, RunOutputFile, RunOutputResolution, RunOutputsService as RunOutputsContract } from "../contract";
import type { DokodPort } from "../ports/dokodPort";

type RunUnpublishedEntry = {
  readonly reason: string;
  readonly retrying: boolean;
};

type RunOutputs = {
  files: Record<string, RunOutputFile>;
  unpublished?: Readonly<Record<string, RunUnpublishedEntry>>;
  delivered: boolean;
};

type WatchFailureKind = "failed" | "timed_out";

type RunOutputsState = {
  /** By Run key: published files by Workspace path, and whether delivered. */
  runs: Record<string, RunOutputs>;
  /** Terminal watch failure/timeout state per Run key so UI stops spinning and offers Retry. */
  failures: Record<string, WatchFailureKind>;
};

export interface RunOutputsWatchOptions {
  /** Backoff intervals (ms) between read-only fallback refreshes while still pending. */
  readonly backoffMs?: readonly number[];
  /** Maximum elapsed wait (ms) before stopping automatic refresh and reporting timed_out. */
  readonly timeoutMs?: number;
  /** Consecutive read errors before stopping automatic refresh and reporting failed. */
  readonly maxConsecutiveErrors?: number;
  /** Clock for timeout measurement (defaults to Date.now). */
  readonly now?: () => number;
}

const DEFAULT_WATCH_BACKOFF_MS: readonly number[] = [1500, 2500, 4000, 6000, 10_000, 15_000];
// Covers the backend's 3-minute delivery gate (deliveryWait) plus margin so
// slow cross-Mac uploads settle on the server before the client reports a
// read-watch timeout.
const DEFAULT_WATCH_TIMEOUT_MS = 190_000;
const DEFAULT_MAX_CONSECUTIVE_ERRORS = 3;

const NON_RETRYABLE_ERROR_CODES = new Set([
  "NOT_FOUND",
  "PERMISSION_DENIED",
  "UNAUTHENTICATED",
  "INVALID_ARGUMENT",
]);

function isNonRetryableReadError(error: unknown): boolean {
  return error instanceof DokodServerError && NON_RETRYABLE_ERROR_CODES.has(error.reason);
}

interface WatchedRun {
  readonly threadId: string;
  readonly runId: string;
  refs: number;
  startedAt: number;
  attempt: number;
  consecutiveErrors: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const runKey = (threadId: string, runId: string) => `${threadId}\u0000${runId}`;

function nonNegativeSizeBytes(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return /^(?:0|[1-9]\d*)$/.test(trimmed) ? trimmed : undefined;
}

/** Indexes a Run's published files by the Workspace path they came from. */
function runOutputs(outputs: Awaited<ReturnType<DokodPort["runOutputs"]>>): RunOutputs {
  const files: Record<string, RunOutputFile> = {};
  for (const f of outputs.files) {
    if (!f.workspacePath) continue;
    files[f.workspacePath] = {
      attachmentId: f.attachment.id,
      name: f.attachment.name,
      mimeType: f.attachment.mimeType,
      width: f.attachment.width,
      height: f.attachment.height,
      sizeBytes: nonNegativeSizeBytes(f.attachment.sizeBytes),
      sha256: f.attachment.sha256 || undefined,
      screenshotAttachmentId: f.attachment.screenshotAttachmentId || undefined,
      ...(f.attachment.documentHeights?.length ? { documentHeights: f.attachment.documentHeights } : {}),
    };
  }
  return { files, delivered: outputs.delivered, unpublished: outputs.unpublished };
}

function missingFileStatus(run: RunOutputs | undefined, path: string, failure?: WatchFailureKind) {
  const entry = run?.unpublished?.[path];
  if (entry?.retrying) {
    return "retrying";
  }
  switch (entry?.reason) {
    case "too_large":
      return "too_large";
    case "workspace_not_running":
      return "workspace_not_running";
    case "timed_out":
      return "publish_timed_out";
    case "file_unavailable":
      return "file_unavailable";
    case undefined:
      return run?.delivered ? "unavailable" : failure ?? "pending";
    default:
      return "unavailable";
  }
}

const MAX_SHARED_DELIVERED_RUNS = 200;
const MAX_KNOWN_ORIGINS = 2_000;

export class SharedDeliveredRunOutputs {
  private lifetime = new AbortController();
  private readonly delivered = new Map<string, RunOutputs>();
  private readonly inFlight = new Map<string, Promise<RunOutputs>>();
  /** Where published files came from, known as soon as each one is, before its Run is delivered as a whole. */
  private readonly origins = new Map<string, { readonly runId: string; readonly path: string }>();
  private readonly screenshots = new Set<string>();

  get(key: string): RunOutputs | undefined {
    const existing = this.delivered.get(key);
    if (!existing) return undefined;
    this.delivered.delete(key);
    this.delivered.set(key, existing);
    return existing;
  }

  /** Where a published file came from, if its Run is known here. */
  published(attachmentId: string): { readonly runId: string; readonly path: string } | undefined {
    return this.origins.get(attachmentId);
  }

  /** Whether it is the picture of a published page. */
  isScreenshot(attachmentId: string): boolean {
    return this.screenshots.has(attachmentId);
  }

  private noteOrigins(runId: string, { files }: RunOutputs): void {
    for (const [path, { attachmentId, screenshotAttachmentId }] of Object.entries(files)) {
      this.origins.set(attachmentId, { runId, path });
      if (screenshotAttachmentId) this.screenshots.add(screenshotAttachmentId);
    }
    for (const known of [this.origins, this.screenshots]) {
      for (const id of known.keys()) {
        if (known.size <= MAX_KNOWN_ORIGINS) break;
        known.delete(id);
      }
    }
  }

  delete(key: string): void {
    this.delivered.delete(key);
  }

  private set(key: string, outputs: RunOutputs): void {
    this.delivered.delete(key);
    this.delivered.set(key, outputs);
    while (this.delivered.size > MAX_SHARED_DELIVERED_RUNS) {
      const oldest = this.delivered.keys().next().value;
      if (oldest === undefined) break;
      this.delivered.delete(oldest);
    }
  }

  readOrJoin(
    key: string,
    reader: (signal: AbortSignal) => Promise<RunOutputs>,
  ): Promise<RunOutputs> {
    const pending = this.inFlight.get(key);
    if (pending) return pending;
    const signal = this.lifetime.signal;
    const work = reader(signal)
      .then((outputs) => {
        if (!signal.aborted) {
          this.noteOrigins(key.slice(key.indexOf("\u0000") + 1), outputs);
          if (outputs.delivered) this.set(key, outputs);
        }
        return outputs;
      })
      .finally(() => {
        if (this.inFlight.get(key) === work) {
          this.inFlight.delete(key);
        }
      });
    this.inFlight.set(key, work);
    return work;
  }

  clear(): void {
    this.lifetime.abort();
    this.lifetime = new AbortController();
    this.delivered.clear();
    this.inFlight.clear();
    this.origins.clear();
    this.screenshots.clear();
  }
}

function awaitWithSignal<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/**
 * Watches committed Run outputs announced by realtime hints, backed by
 * bounded read-only fallback polling with exponential backoff and timeout so
 * missed hints or transient errors never leave cards spinning forever.
 * Reads only dokod persistence and never wakes a sandbox.
 */
export class RunOutputsService implements RunOutputsContract {
  readonly store = proxy<RunOutputsState>({ runs: {}, failures: {} });
  private readonly watched = new Map<string, WatchedRun>();
  /** Failed Run keys whose read error was transient: watching or resuming reads them again. */
  private readonly transientFailures = new Set<string>();
  private readonly inFlight = new Map<
    string,
    { work: Promise<RunOutputs>; dirty: boolean; force: boolean }
  >();
  private readonly port: Pick<DokodPort, "runOutputs">;
  private readonly sharedDelivered?: SharedDeliveredRunOutputs;
  private readonly onOutputsUpdated?: (
    threadId: string,
    runId: string,
    files: readonly RunOutputFile[],
  ) => void;
  private readonly onRealtimeHint?: AgentWorkbenchService["onRealtimeHint"];
  private offHint: (() => void) | null = null;
  private readonly backoffMs: readonly number[];
  private readonly timeoutMs: number;
  private readonly maxConsecutiveErrors: number;
  private readonly now: () => number;
  private lifetime = new AbortController();
  private isPaused = false;
  private disposed = false;

  constructor(
    port: Pick<DokodPort, "runOutputs">,
    sharedDelivered?: SharedDeliveredRunOutputs,
    onOutputsUpdated?: (
      threadId: string,
      runId: string,
      files: readonly RunOutputFile[],
    ) => void,
    onRealtimeHint?: AgentWorkbenchService["onRealtimeHint"],
    options?: RunOutputsWatchOptions,
  ) {
    this.port = port;
    this.sharedDelivered = sharedDelivered;
    this.onOutputsUpdated = onOutputsUpdated;
    this.backoffMs =
      options?.backoffMs && options.backoffMs.length > 0
        ? options.backoffMs
        : DEFAULT_WATCH_BACKOFF_MS;
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_WATCH_TIMEOUT_MS;
    this.maxConsecutiveErrors =
      options?.maxConsecutiveErrors ?? DEFAULT_MAX_CONSECUTIVE_ERRORS;
    this.now = options?.now ?? (() => Date.now());
    this.onRealtimeHint = onRealtimeHint;
  }

  private syncHintSubscription(): void {
    if (!this.onRealtimeHint) return;
    const shouldSubscribe = !this.disposed && !this.isPaused && this.watched.size > 0;
    if (shouldSubscribe && !this.offHint) {
      this.offHint = this.onRealtimeHint("dokod.thread.run.outputs.changed", {
        apply: ({ threadId, runId }) => this.outputsChanged(threadId, runId),
        reread: () => this.rereadWatched(),
      });
    } else if (!shouldSubscribe && this.offHint) {
      const release = this.offHint;
      this.offHint = null;
      release();
    }
  }

  private clearWatchTimer(entry: WatchedRun): void {
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
  }

  /** Gives a watched Run a fresh waiting window and error budget. */
  private resetWatchWindow(entry: WatchedRun): void {
    this.clearWatchTimer(entry);
    entry.startedAt = this.now();
    entry.attempt = 0;
    entry.consecutiveErrors = 0;
  }

  private clearFailure(key: string): void {
    this.transientFailures.delete(key);
    delete this.store.failures[key];
  }

  private failRead(key: string, kind: WatchFailureKind, error: unknown): void {
    if (isNonRetryableReadError(error)) this.transientFailures.delete(key);
    else this.transientFailures.add(key);
    this.store.failures[key] = kind;
  }

  private cached(key: string): RunOutputs | undefined {
    const local = this.store.runs[key];
    return local?.delivered ? local : this.sharedDelivered?.get(key) ?? local;
  }

  private save(threadId: string, runId: string, outputs: RunOutputs): number {
    const key = runKey(threadId, runId);
    const previousCount = Object.keys(this.store.runs[key]?.files ?? {}).length;
    this.clearFailure(key);
    this.store.runs[key] = outputs;
    const entry = this.watched.get(key);
    if (outputs.delivered && entry) {
      this.clearWatchTimer(entry);
    }
    const publishedFiles = Object.values(outputs.files);
    if (publishedFiles.length > previousCount) {
      this.onOutputsUpdated?.(threadId, runId, publishedFiles);
    }
    return publishedFiles.length - previousCount;
  }

  private scheduleNextPoll(key: string, entry: WatchedRun): void {
    this.clearWatchTimer(entry);
    if (this.disposed || this.isPaused || this.watched.get(key) !== entry) return;
    const elapsed = this.now() - entry.startedAt;
    const remaining = this.timeoutMs - elapsed;
    if (remaining <= 0) {
      this.store.failures[key] = "timed_out";
      return;
    }
    const baseDelay =
      this.backoffMs[Math.min(entry.attempt, this.backoffMs.length - 1)] ?? 15_000;
    entry.attempt += 1;
    const waitMs = Math.max(0, Math.min(baseDelay, remaining));
    entry.timer = setTimeout(() => {
      entry.timer = null;
      if (this.disposed || this.isPaused || this.watched.get(key) !== entry) return;
      this.refreshIfWatched(entry.threadId, entry.runId);
    }, waitMs);
  }

  private handleWatchedReadError(key: string, error: unknown): void {
    if (this.disposed) return;
    const entry = this.watched.get(key);
    if (!entry) return;
    entry.consecutiveErrors += 1;
    if (
      isNonRetryableReadError(error) ||
      entry.consecutiveErrors >= this.maxConsecutiveErrors
    ) {
      this.clearWatchTimer(entry);
      this.failRead(key, "failed", error);
      return;
    }
    if (this.now() - entry.startedAt >= this.timeoutMs) {
      this.clearWatchTimer(entry);
      this.failRead(key, "timed_out", error);
      return;
    }
    this.scheduleNextPoll(key, entry);
  }

  private read(threadId: string, runId: string): Promise<RunOutputs> {
    const key = runKey(threadId, runId);
    const pending = this.inFlight.get(key);
    if (pending) return pending.work;
    const signal = this.lifetime.signal;
    const fetch = async (requestSignal: AbortSignal) =>
      runOutputs(await this.port.runOutputs(threadId, runId, requestSignal));
    const result = this.sharedDelivered?.readOrJoin(key, fetch) ?? fetch(signal);
    const work = awaitWithSignal(result, signal)
      .then((outputs) => {
        if (signal.aborted) return outputs;
        const addedCount = this.save(threadId, runId, outputs);
        if (!outputs.delivered) {
          const entry = this.watched.get(key);
          const inFlightEntry = this.inFlight.get(key);
          if (entry && !this.isPaused) {
            entry.consecutiveErrors = 0;
            if (addedCount > 0) {
              // Active publication progress extends the waiting window.
              entry.startedAt = this.now();
              entry.attempt = 0;
            }
            if (!inFlightEntry?.dirty) {
              this.scheduleNextPoll(key, entry);
            }
          }
        }
        return outputs;
      })
      .catch((error: unknown) => {
        if (!signal.aborted) {
          this.handleWatchedReadError(key, error);
        }
        throw error;
      })
      .finally(() => {
        const entry = this.inFlight.get(key);
        if (entry?.work !== work) return;
        this.inFlight.delete(key);
        if (entry.dirty) {
          this.refreshIfWatched(threadId, runId, entry.force ? { force: true } : undefined);
        }
      });
    this.inFlight.set(key, { work, dirty: false, force: false });
    return work;
  }

  file(threadId: string, runId: string, path: string): RunOutputFile | null {
    return this.cached(runKey(threadId, runId))?.files[path] ?? null;
  }

  status(threadId: string, runId: string, path: string): RunOutputResolution["status"] {
    const key = runKey(threadId, runId);
    const run = this.cached(key);
    if (run?.files[path]) return "published";
    return missingFileStatus(run, path, this.store.failures[key]);
  }

  answered(threadId: string, runId: string): boolean {
    const key = runKey(threadId, runId);
    return this.cached(key) !== undefined || this.store.failures[key] !== undefined;
  }

  subscribe(listener: () => void): () => void {
    return subscribe(this.store, listener);
  }

  watch(threadId: string, runId: string): () => void {
    if (this.disposed) return () => {};
    const key = runKey(threadId, runId);
    let released = false;
    let entry = this.watched.get(key);
    if (entry) {
      entry.refs += 1;
      if (!this.isPaused && this.transientFailures.has(key)) {
        this.clearFailure(key);
        this.resetWatchWindow(entry);
        this.refreshIfWatched(threadId, runId);
      }
    } else {
      entry = {
        threadId,
        runId,
        refs: 1,
        startedAt: this.now(),
        attempt: 0,
        consecutiveErrors: 0,
        timer: null,
      };
      this.watched.set(key, entry);
      this.syncHintSubscription();
      const existing = this.cached(key);
      if (existing?.delivered) {
        if (!this.store.runs[key]?.delivered) this.save(threadId, runId, existing);
        // A late upload is not announced to a Run nobody watched.
        this.outputsChanged(threadId, runId);
      } else if (
        !this.isPaused &&
        (!this.store.failures[key] || this.transientFailures.has(key))
      ) {
        this.clearFailure(key);
        this.refreshIfWatched(threadId, runId);
      }
    }
    const target = entry;
    return () => {
      if (released) return;
      released = true;
      if (this.watched.get(key) !== target) return;
      target.refs -= 1;
      if (target.refs <= 0) {
        this.clearWatchTimer(target);
        this.watched.delete(key);
        this.syncHintSubscription();
      }
    };
  }

  retry(threadId: string, runId: string): void {
    if (this.disposed) return;
    const key = runKey(threadId, runId);
    this.prepareForcedRead(key);
    if (this.watched.has(key) && !this.isPaused) {
      this.refreshIfWatched(threadId, runId, { force: true });
      return;
    }
    // Nothing polls an unwatched or paused Run, so this read alone settles the card.
    const signal = this.lifetime.signal;
    void this.read(threadId, runId).catch((error: unknown) => {
      if (signal.aborted || (this.watched.has(key) && !this.isPaused)) return;
      this.failRead(key, "failed", error);
    });
  }

  /** Drops the settled state of a Run so an explicit user request reads it again. */
  private prepareForcedRead(key: string): void {
    this.clearFailure(key);
    this.sharedDelivered?.delete(key);
    const current = this.store.runs[key];
    if (current?.delivered) {
      this.store.runs[key] = { ...current, delivered: false };
    }
    const entry = this.watched.get(key);
    if (entry) this.resetWatchWindow(entry);
  }

  refreshIfWatched(
    threadId: string,
    runId: string,
    options?: { readonly force?: boolean },
  ): void {
    const key = runKey(threadId, runId);
    const entry = this.watched.get(key);
    if (this.isPaused || this.disposed || !entry) return;
    this.clearWatchTimer(entry);
    const existing = this.cached(key);
    if (!options?.force && existing?.delivered) {
      this.save(threadId, runId, existing);
      return;
    }
    const pending = this.inFlight.get(key);
    if (pending) {
      pending.dirty = true;
      if (options?.force) pending.force = true;
      return;
    }
    void this.read(threadId, runId).catch(() => {
      // Handled by handleWatchedReadError (backoff retry or terminal failure).
    });
  }

  /** A file that failed to upload can still arrive after its Run was delivered. */
  private outputsChanged(threadId: string, runId: string): void {
    const key = runKey(threadId, runId);
    const settled = this.cached(key);
    const mayArrive =
      settled?.delivered && Object.keys(settled.unpublished ?? {}).length > 0;
    if (mayArrive) this.sharedDelivered?.delete(key);
    this.refreshIfWatched(threadId, runId, mayArrive ? { force: true } : undefined);
  }

  private rereadWatched(): void {
    if (this.isPaused || this.disposed) return;
    for (const [key, entry] of this.watched.entries()) {
      const existing = this.cached(key);
      if (existing?.delivered) {
        if (!this.store.runs[key]?.delivered) this.save(entry.threadId, entry.runId, existing);
        // The hint of a late upload may have been missed meanwhile.
        this.outputsChanged(entry.threadId, entry.runId);
        continue;
      }
      // A permanent read error waits for an explicit retry.
      if (this.store.failures[key] === "failed" && !this.transientFailures.has(key)) continue;
      this.refreshIfWatched(entry.threadId, entry.runId);
    }
  }

  pause(): void {
    this.isPaused = true;
    this.syncHintSubscription();
    for (const entry of this.watched.values()) {
      this.clearWatchTimer(entry);
    }
  }

  resume(): void {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.syncHintSubscription();
    for (const [key, entry] of this.watched.entries()) {
      if (this.cached(key)?.delivered) continue;
      if (!this.store.failures[key] || this.transientFailures.has(key)) {
        this.clearFailure(key);
        this.resetWatchWindow(entry);
      }
    }
    this.rereadWatched();
  }

  async resolve(
    threadId: string,
    runId: string,
    path: string,
    signal: AbortSignal,
    options?: { readonly forceRefresh?: boolean },
  ): Promise<RunOutputResolution> {
    if (this.disposed) throw new DOMException("Aborted", "AbortError");
    const key = runKey(threadId, runId);
    if (options?.forceRefresh) this.prepareForcedRead(key);
    let outputs = options?.forceRefresh ? undefined : this.cached(key);
    if (!outputs?.files[path] && !outputs?.delivered) {
      signal.throwIfAborted();
      outputs = await awaitWithSignal(this.read(threadId, runId), signal);
    }
    const file = outputs.files[path];
    if (file) return { status: "published", file };
    return { status: missingFileStatus(outputs, path, this.store.failures[key]) };
  }

  /** One-shot read for scroll-ahead warming, without subscribing to this Run. */
  async prefetch(
    threadId: string,
    runId: string,
    signal: AbortSignal,
  ): Promise<readonly RunOutputFile[]> {
    if (this.disposed || signal.aborted || !threadId || !runId) return [];
    const existing = this.cached(runKey(threadId, runId));
    if (existing) return Object.values(existing.files);
    try {
      return Object.values((await awaitWithSignal(this.read(threadId, runId), signal)).files);
    } catch {
      return [];
    }
  }

  clear(): void {
    this.isPaused = false;
    this.lifetime.abort();
    this.lifetime = new AbortController();
    for (const entry of this.watched.values()) {
      this.clearWatchTimer(entry);
    }
    this.watched.clear();
    this.syncHintSubscription();
    this.inFlight.clear();
    this.store.runs = {};
    this.store.failures = {};
    this.transientFailures.clear();
  }

  dispose(): void {
    this.disposed = true;
    this.syncHintSubscription();
    this.clear();
  }
}
