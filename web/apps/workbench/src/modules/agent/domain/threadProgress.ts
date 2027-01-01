import { t } from "../../../i18n";
import type { ThreadProgressListSection } from "@dokod/sdk";
import type { Thread } from "./models";
import { directoryStatus, isWorkingAfterRunEnded, type DirectoryStatus } from "./taskExecutionStatus";

export { directoryStatus, type DirectoryStatus };

export const progressSections = ["working", "needs_me", "done"] as const;

type ActiveRunTimestampLike = {
  readonly runId?: string;
  readonly createdAt?: string;
  readonly startedAt?: string;
};

/**
 * Locked ordering anchor for a Thread's current continuous active lifecycle
 * (running or waiting for user input). Stays immutable while the Thread
 * remains continuously active and is released only when it leaves active state.
 */
export interface ActiveTaskOrderAnchor {
  readonly anchorTime: string;
  readonly enteredOrder: number;
}

interface InternalActiveTaskOrderAnchor extends ActiveTaskOrderAnchor {
  readonly lockedRunId: string;
  readonly precise: boolean;
  readonly fromCache: boolean;
  readonly liveEntrant: boolean;
}

export type ActiveTaskOrderAnchors = Readonly<Record<string, ActiveTaskOrderAnchor>>;

function readTimestampSubmillisecond(value: string): number {
  return Number((value.match(/\.(\d+)/)?.[1] ?? "").padEnd(9, "0").slice(3, 9));
}

function readValidTimestamp(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return Number.isFinite(Date.parse(trimmed)) ? trimmed : undefined;
}

function readRunAnchorTime(
  run: ActiveRunTimestampLike | undefined,
  progressRunId?: string,
): string | undefined {
  if (!run) return undefined;
  if (progressRunId && run.runId && run.runId !== progressRunId) {
    return undefined;
  }
  return readValidTimestamp(run.createdAt) ?? readValidTimestamp(run.startedAt);
}

function readProgressRunStartTime(
  thread: Thread | undefined,
  progressRunId: string,
): string | undefined {
  const progress = thread?.progress;
  const candidate = progress?.workStartedAt || progress?.runStartedAt;
  if (!candidate) return undefined;
  if (progressRunId && progress.runId && progress.runId !== progressRunId) {
    return undefined;
  }
  return readValidTimestamp(candidate);
}

function readPreviewRunAnchorTime(
  thread: Thread | undefined,
  progressRunId: string,
): string | undefined {
  const currentRun = thread?.preview?.currentRun;
  if (!currentRun) return undefined;
  if (progressRunId && currentRun.runId && currentRun.runId !== progressRunId) {
    return undefined;
  }
  const inputRunId = currentRun.input?.runId;
  if (currentRun.runId && inputRunId && inputRunId !== currentRun.runId) {
    return undefined;
  }
  return readValidTimestamp(currentRun.input?.createdAt);
}

function resolveAuthoritativeRunStartTime(
  thread: Thread,
  fallbackThread?: Thread,
): string | undefined {
  const progressRunId =
    thread.progress?.runId || fallbackThread?.progress?.runId || "";
  const progressRunTime =
    readProgressRunStartTime(thread, progressRunId) ??
    readProgressRunStartTime(fallbackThread, progressRunId);
  if (progressRunTime) return progressRunTime;
  const activeRunTime =
    readRunAnchorTime(
      thread.activity?.activeRun as ActiveRunTimestampLike | undefined,
      progressRunId,
    ) ??
    readRunAnchorTime(
      fallbackThread?.activity?.activeRun as ActiveRunTimestampLike | undefined,
      progressRunId,
    );
  if (activeRunTime) return activeRunTime;

  if (progressRunId) {
    const threadLatest = thread.activity?.latestRun;
    if (threadLatest?.runId === progressRunId) {
      const matched = readRunAnchorTime(
        threadLatest as ActiveRunTimestampLike,
        progressRunId,
      );
      if (matched) return matched;
    }
    const fallbackLatest = fallbackThread?.activity?.latestRun;
    if (fallbackLatest?.runId === progressRunId) {
      const matched = readRunAnchorTime(
        fallbackLatest as ActiveRunTimestampLike,
        progressRunId,
      );
      if (matched) return matched;
    }
  }

  return (
    readPreviewRunAnchorTime(thread, progressRunId) ??
    readPreviewRunAnchorTime(fallbackThread, progressRunId)
  );
}

function compareTimestampDesc(leftTime: string, rightTime: string): number {
  const leftMs = leftTime ? Date.parse(leftTime) : Number.NaN;
  const rightMs = rightTime ? Date.parse(rightTime) : Number.NaN;
  const leftValid = Number.isFinite(leftMs);
  const rightValid = Number.isFinite(rightMs);
  if (leftValid && rightValid) {
    if (rightMs !== leftMs) return rightMs - leftMs;
    const remainder =
      readTimestampSubmillisecond(rightTime) - readTimestampSubmillisecond(leftTime);
    if (remainder !== 0) return remainder;
    return 0;
  }
  if (leftValid !== rightValid) return leftValid ? -1 : 1;
  return 0;
}

/**
 * Whether the Server lists this Thread under `section`, as ListThreadsByProgress
 * defines it. This is list membership and count membership. It is not
 * isActiveTaskThread, a display rule that also treats a stopping Run as running
 * while Server progress has not caught up.
 */
export function isInThreadList(
  thread: Thread,
  section: Exclude<ThreadProgressListSection, "closed">,
): boolean {
  if (thread.status === "closed" || thread.status === "deleted") return false;
  if (section === "pinned") return thread.pinned === true;
  const progress = thread.progress;
  if (!progress) return false;
  if (section === "active" || section === "completed") {
    return (progress.state === "waiting" || progress.state === "working") === (section === "active");
  }
  return progress.section === section;
}

/**
 * Whether a Thread belongs in the active ("In Progress") lifecycle
 * (running or waiting for user input, and neither closed nor deleted).
 */
export function isActiveTaskThread(thread: Thread): boolean {
  if (thread.status === "closed" || thread.status === "deleted") return false;
  if (thread.currentRunState === "cancel_requested" || isWorkingAfterRunEnded(thread)) return true;
  const progress = thread.progress;
  const dirStatus = directoryStatus(thread);
  if (progress) {
    if (
      dirStatus === "failed" ||
      ["failed", "interrupted", "canceled"].includes(thread.currentRunState ?? "")
    ) {
      return false;
    }
    if (progress.state === "waiting") return true;
    if (dirStatus === "running" || thread.currentRunState === "running") {
      return true;
    }
    return progress.section === "working";
  }
  return dirStatus === "running";
}

/**
 * Resolves a stable initial anchor timestamp for an active task's current run.
 *
 * Priority:
 * 1. Active run start time (`activity.activeRun.createdAt` / `startedAt`,
 *    matched to `progress.runId` when present)
 * 2. Matching `activity.latestRun` for the same `progress.runId` (covers
 *    `waiting` runs whose execution settled while awaiting user input)
 * 3. Matching `preview.currentRun.input.createdAt` for the same `progress.runId`
 *    (populated by `ListThreadsByProgress(..., includePreview: true)`)
 * 4. Optional `progress.lastActivityAt` ONLY for live transitions entering active
 *    before run/preview metadata arrives (e.g. restarting an older Thread)
 * 5. Thread creation time (`createdAt`)
 */
export function resolveActiveTaskAnchorTime(
  thread: Thread,
  fallbackThread?: Thread,
  options?: { readonly preferLastActivityFallback?: boolean },
): string {
  const authoritative = resolveAuthoritativeRunStartTime(thread, fallbackThread);
  if (authoritative) return authoritative;

  if (options?.preferLastActivityFallback) {
    const activityTime =
      readValidTimestamp(thread.progress?.lastActivityAt) ??
      readValidTimestamp(fallbackThread?.progress?.lastActivityAt);
    if (activityTime) return activityTime;
  }

  return (
    readValidTimestamp(thread.createdAt) ??
    readValidTimestamp(fallbackThread?.createdAt) ??
    ""
  );
}

const DEFAULT_ACTIVE_REENTRY_GRACE_MS = 3_000;

function isTransientFinishedGap(thread: Thread): boolean {
  return (
    thread.status !== "closed" &&
    thread.status !== "deleted" &&
    thread.progress?.section === "needs_me" &&
    thread.progress?.state === "finished" &&
    !["failed", "interrupted"].includes(thread.currentRunState ?? "")
  );
}

/**
 * Maintains locked ordering anchors across each Thread's continuous active
 * ("In Progress") lifecycle.
 *
 * Once a Thread enters active state (from disk cache, initial load, or live
 * updates), its `enteredOrder` stays locked while it remains continuously
 * active—preventing mid-run reordering from `thread_cwd_handoff` Run switches,
 * queued/steer follow-ups, transient empty `activeRun` gaps, `waiting` <->
 * `running` transitions, cache-to-network promotion, or `lastActivityAt`
 * heartbeats. Same-run cache promotion and delayed `preview`/`activity`
 * metadata may refine `anchorTime` (for elapsed-time display) without mutating
 * `enteredOrder`. Initial/backfill pages insert newly discovered tasks into
 * their chronological slot relative to already-visible anchors without swapping
 * visible tasks or letting late older pages jump ahead of live entrants.
 * A brief same-`runId` `needs_me/finished` -> `working` flicker within
 * `reentryGraceMs` restores the original locked anchor; only when the Thread
 * genuinely leaves active state does a future run re-anchor at the top.
 */
export class ActiveTaskOrderTracker {
  private readonly anchors = new Map<string, InternalActiveTaskOrderAnchor>();
  private readonly recentExited = new Map<
    string,
    { readonly anchor: InternalActiveTaskOrderAnchor; readonly exitedAtMs: number }
  >();
  private readonly inactiveSeen = new Set<string>();
  private readonly reentryGraceMs: number;
  private readonly now: () => number;
  private sequence = 0;
  private seeded = false;

  constructor(options?: {
    readonly reentryGraceMs?: number;
    readonly now?: () => number;
  }) {
    this.reentryGraceMs = Math.max(
      0,
      options?.reentryGraceMs ?? DEFAULT_ACTIVE_REENTRY_GRACE_MS,
    );
    this.now = options?.now ?? (() => Date.now());
  }

  markSeeded(): void {
    this.seeded = true;
  }

  private evictExpiredExited(): void {
    if (this.recentExited.size === 0) return;
    const cutoff = this.now() - this.reentryGraceMs;
    for (const [id, entry] of this.recentExited.entries()) {
      if (entry.exitedAtMs < cutoff) {
        this.recentExited.delete(id);
      }
    }
  }

  private canRestoreRecentExited(
    recent: { readonly anchor: InternalActiveTaskOrderAnchor; readonly exitedAtMs: number } | undefined,
    runId: string,
    fromCache: boolean,
  ): boolean {
    if (!recent || fromCache || this.reentryGraceMs <= 0) return false;
    if (this.now() - recent.exitedAtMs > this.reentryGraceMs) return false;
    // Restore only across a brief same-run transient gap. A distinct Run ID
    // (or a thread without Run IDs) represents a newly started execution that
    // must enter at the top of the ongoing list.
    return Boolean(runId && recent.anchor.lockedRunId && runId === recent.anchor.lockedRunId);
  }

  private lockActive(
    thread: Thread,
    fallbackThread: Thread | undefined,
    options: {
      readonly preferLastActivityFallback: boolean;
      readonly fromCache: boolean;
      readonly isInitialLoad?: boolean;
    },
  ): boolean {
    this.evictExpiredExited();
    const existing = this.anchors.get(thread.id);
    const runId = thread.progress?.runId || "";
    const authoritativeTime = resolveAuthoritativeRunStartTime(thread, fallbackThread);

    if (existing) {
      this.recentExited.delete(thread.id);
      this.inactiveSeen.delete(thread.id);

      // Supersede a provisional disk-cache anchor once the first fresh network snapshot arrives.
      // Same-run cache promotion updates only metadata/anchorTime and preserves enteredOrder so
      // two already-visible tasks never swap.
      if (existing.fromCache && !options.fromCache) {
        const nextTime =
          authoritativeTime ??
          resolveActiveTaskAnchorTime(thread, fallbackThread, {
            preferLastActivityFallback: options.preferLastActivityFallback,
          });
        const runChangedOffline = Boolean(
          existing.lockedRunId && runId && existing.lockedRunId !== runId,
        );
        const nextAnchor: InternalActiveTaskOrderAnchor = {
          anchorTime: nextTime,
          enteredOrder: runChangedOffline ? ++this.sequence : existing.enteredOrder,
          lockedRunId: runId || existing.lockedRunId,
          precise: Boolean(authoritativeTime),
          fromCache: false,
          liveEntrant: runChangedOffline && options.isInitialLoad !== true,
        };
        this.anchors.set(thread.id, nextAnchor);
        return (
          nextAnchor.enteredOrder !== existing.enteredOrder ||
          nextAnchor.anchorTime !== existing.anchorTime
        );
      }

      // Refine a fallback anchorTime (for elapsed-time display) at most once when
      // authoritative run-start metadata arrives for the exact same initial Run.
      // Never mutate `enteredOrder` so two already-active tasks never swap.
      if (
        !existing.precise &&
        !options.fromCache &&
        authoritativeTime &&
        existing.lockedRunId !== "" &&
        runId === existing.lockedRunId
      ) {
        const nextAnchor: InternalActiveTaskOrderAnchor = {
          anchorTime: authoritativeTime,
          enteredOrder: existing.enteredOrder,
          lockedRunId: existing.lockedRunId,
          precise: true,
          fromCache: false,
          liveEntrant: existing.liveEntrant,
        };
        this.anchors.set(thread.id, nextAnchor);
        return nextAnchor.anchorTime !== existing.anchorTime;
      }

      return false;
    }

    const recent = this.recentExited.get(thread.id);
    this.recentExited.delete(thread.id);
    if (this.canRestoreRecentExited(recent, runId, options.fromCache)) {
      this.inactiveSeen.delete(thread.id);
      this.anchors.set(thread.id, recent!.anchor);
      return true;
    }

    this.inactiveSeen.delete(thread.id);
    const anchorTime =
      authoritativeTime ??
      resolveActiveTaskAnchorTime(thread, fallbackThread, {
        preferLastActivityFallback: options.preferLastActivityFallback,
      });
    this.anchors.set(thread.id, {
      anchorTime,
      enteredOrder: ++this.sequence,
      lockedRunId: runId,
      precise: Boolean(authoritativeTime),
      fromCache: options.fromCache,
      liveEntrant: !options.fromCache && options.isInitialLoad !== true,
    });
    return true;
  }

  private recordInactive(thread: Thread): boolean {
    this.evictExpiredExited();
    const existing = this.anchors.get(thread.id);
    this.inactiveSeen.add(thread.id);
    if (!existing) {
      if (!isTransientFinishedGap(thread)) {
        this.recentExited.delete(thread.id);
      }
      return false;
    }
    this.anchors.delete(thread.id);
    if (!existing.fromCache && this.reentryGraceMs > 0 && isTransientFinishedGap(thread)) {
      this.recentExited.set(thread.id, {
        anchor: existing,
        exitedAtMs: this.now(),
      });
    } else {
      this.recentExited.delete(thread.id);
    }
    return true;
  }

  observe(
    thread: Thread,
    fallbackThread?: Thread,
    options?: {
      readonly isInitialLoad?: boolean;
      readonly fromCache?: boolean;
    },
  ): boolean {
    if (!thread.id) return false;
    if (isActiveTaskThread(thread)) {
      const fromCache = options?.fromCache === true;
      const preferLastActivityFallback =
        !fromCache && (this.inactiveSeen.has(thread.id) || options?.isInitialLoad !== true);
      return this.lockActive(thread, fallbackThread, {
        preferLastActivityFallback,
        fromCache,
        isInitialLoad: options?.isInitialLoad,
      });
    }
    return this.recordInactive(thread);
  }

  observeBatch(
    threads: readonly Thread[],
    options?: {
      readonly fallbackById?: ReadonlyMap<string, Thread>;
      readonly isInitialLoad?: boolean;
      readonly fromCache?: boolean;
      /** A later page: place these below every anchor, in the order read. */
      readonly append?: boolean;
    },
  ): boolean {
    this.evictExpiredExited();
    if (options?.append) return this.appendBelow(threads);
    let changed = false;
    const fromCache = options?.fromCache === true;
    const isInitialLoad = options?.isInitialLoad ?? !this.seeded;

    type PendingEntrant = {
      readonly thread: Thread;
      readonly anchorTime: string;
      readonly runId: string;
      readonly precise: boolean;
    };
    const newEntrants: PendingEntrant[] = [];
    const seenActiveIds = new Set<string>();

    // Deduplicate by keeping the last entry per Thread ID within the batch.
    const latestById = new Map<string, Thread>();
    for (const thread of threads) {
      if (!thread.id) continue;
      latestById.set(thread.id, thread);
    }

    for (const thread of latestById.values()) {
      if (!isActiveTaskThread(thread)) {
        if (this.recordInactive(thread)) {
          changed = true;
        }
        continue;
      }
      if (seenActiveIds.has(thread.id)) continue;
      seenActiveIds.add(thread.id);

      const fallbackThread = options?.fallbackById?.get(thread.id);
      const preferLastActivityFallback =
        !fromCache && (this.inactiveSeen.has(thread.id) || !isInitialLoad);
      const existing = this.anchors.get(thread.id);
      const runId = thread.progress?.runId || "";
      const authoritativeTime = resolveAuthoritativeRunStartTime(thread, fallbackThread);

      if (existing) {
        if (existing.fromCache && !fromCache) {
          this.recentExited.delete(thread.id);
          this.inactiveSeen.delete(thread.id);
          const anchorTime =
            authoritativeTime ??
            resolveActiveTaskAnchorTime(thread, fallbackThread, {
              preferLastActivityFallback,
            });
          const runChangedOffline = Boolean(
            existing.lockedRunId && runId && existing.lockedRunId !== runId,
          );
          if (runChangedOffline) {
            this.anchors.delete(thread.id);
            newEntrants.push({
              thread,
              anchorTime,
              runId,
              precise: Boolean(authoritativeTime),
            });
          } else {
            // Promote already-visible cached anchors in place: update metadata
            // and anchorTime for elapsed display without ever changing enteredOrder.
            const nextAnchor: InternalActiveTaskOrderAnchor = {
              anchorTime,
              enteredOrder: existing.enteredOrder,
              lockedRunId: runId || existing.lockedRunId,
              precise: Boolean(authoritativeTime),
              fromCache: false,
              liveEntrant: false,
            };
            this.anchors.set(thread.id, nextAnchor);
            if (nextAnchor.anchorTime !== existing.anchorTime) {
              changed = true;
            }
          }
          continue;
        }

        if (
          this.lockActive(thread, fallbackThread, {
            preferLastActivityFallback,
            fromCache,
            isInitialLoad,
          })
        ) {
          changed = true;
        }
        continue;
      }

      const recent = this.recentExited.get(thread.id);
      if (this.canRestoreRecentExited(recent, runId, fromCache)) {
        this.recentExited.delete(thread.id);
        this.inactiveSeen.delete(thread.id);
        this.anchors.set(thread.id, recent!.anchor);
        changed = true;
        continue;
      }

      this.recentExited.delete(thread.id);
      this.inactiveSeen.delete(thread.id);
      const anchorTime =
        authoritativeTime ??
        resolveActiveTaskAnchorTime(thread, fallbackThread, {
          preferLastActivityFallback,
        });
      newEntrants.push({
        thread,
        anchorTime,
        runId,
        precise: Boolean(authoritativeTime),
      });
    }

    if (newEntrants.length === 0) {
      return changed;
    }

    newEntrants.sort((left, right) => {
      // Ascending order so oldest (or missing-timestamp) entrants receive lower
      // `enteredOrder` and newest entrants receive higher `enteredOrder`,
      // matching descending `(anchorTime DESC, id DESC)` on display.
      const desc = compareTimestampDesc(left.anchorTime, right.anchorTime);
      if (desc !== 0) return -desc;
      return left.thread.id === right.thread.id ? 0 : left.thread.id < right.thread.id ? -1 : 1;
    });

    // Insert newly discovered batch entrants into their chronological slot
    // relative to existing anchors while keeping every already-visible anchor's
    // `enteredOrder` strictly immutable. This guarantees zero swaps among
    // visible tasks and ensures late initial/directory/reconnect/paginated
    // responses never push an older task ahead of a newer live task, while
    // genuinely newer tasks discovered on reconnect still insert at the top.
    this.insertChronologicalEntrants(newEntrants, {
      fromCache,
      allowLiveTop: !fromCache && !isInitialLoad,
    });
    return true;
  }

  private appendBelow(threads: readonly Thread[]): boolean {
    let floor = this.sequence + 1;
    for (const anchor of this.anchors.values()) floor = Math.min(floor, anchor.enteredOrder);
    let changed = false;
    for (const thread of threads) {
      if (!thread.id || !isActiveTaskThread(thread)) continue;
      const authoritativeTime = resolveAuthoritativeRunStartTime(thread);
      this.recentExited.delete(thread.id);
      this.inactiveSeen.delete(thread.id);
      this.anchors.set(thread.id, {
        anchorTime: authoritativeTime ??
          resolveActiveTaskAnchorTime(thread, undefined, { preferLastActivityFallback: false }),
        enteredOrder: --floor,
        lockedRunId: thread.progress?.runId || "",
        precise: Boolean(authoritativeTime),
        fromCache: false,
        liveEntrant: false,
      });
      changed = true;
    }
    return changed;
  }

  private isInitialEntrantNewerOrEqual(
    entrant: { readonly thread: Thread; readonly anchorTime: string },
    existingId: string,
    existingAnchor: InternalActiveTaskOrderAnchor,
  ): boolean {
    const desc = compareTimestampDesc(entrant.anchorTime, existingAnchor.anchorTime);
    if (existingAnchor.liveEntrant) {
      // Never let a late batch/backfill task overtake an already-visible live
      // entrant that lacks a timestamp yet or ties on timestamp.
      if (!existingAnchor.anchorTime) return false;
      return desc < 0;
    }
    if (desc !== 0) return desc < 0;
    return entrant.thread.id >= existingId;
  }

  private insertChronologicalEntrants(
    entrants: readonly {
      readonly thread: Thread;
      readonly anchorTime: string;
      readonly runId: string;
      readonly precise: boolean;
    }[],
    options: { readonly fromCache: boolean; readonly allowLiveTop: boolean },
  ): void {
    const existing = [...this.anchors.entries()].sort(
      ([, left], [, right]) => left.enteredOrder - right.enteredOrder,
    );

    if (existing.length === 0) {
      for (const item of entrants) {
        this.anchors.set(item.thread.id, {
          anchorTime: item.anchorTime,
          enteredOrder: ++this.sequence,
          lockedRunId: item.runId,
          precise: item.precise,
          fromCache: options.fromCache,
          liveEntrant: options.allowLiveTop,
        });
      }
      return;
    }

    const buckets: Array<(typeof entrants)[number][]> = Array.from(
      { length: existing.length + 1 },
      () => [],
    );

    for (const item of entrants) {
      let bucketIndex = 0;
      for (let i = existing.length - 1; i >= 0; i -= 1) {
        const [existingId, existingAnchor] = existing[i]!;
        if (this.isInitialEntrantNewerOrEqual(item, existingId, existingAnchor)) {
          bucketIndex = i + 1;
          break;
        }
      }
      buckets[bucketIndex]!.push(item);
    }

    let precisionCollapsed = false;

    const bottomBucket = buckets[0]!;
    if (bottomBucket.length > 0) {
      const hi = existing[0]![1].enteredOrder;
      for (let j = 0; j < bottomBucket.length; j += 1) {
        const item = bottomBucket[j]!;
        this.anchors.set(item.thread.id, {
          anchorTime: item.anchorTime,
          enteredOrder: hi - (bottomBucket.length - j),
          lockedRunId: item.runId,
          precise: item.precise,
          fromCache: options.fromCache,
          liveEntrant: false,
        });
      }
    }

    for (let b = 1; b < existing.length; b += 1) {
      const bucket = buckets[b]!;
      if (bucket.length === 0) continue;
      const lo = existing[b - 1]![1].enteredOrder;
      const hi = existing[b]![1].enteredOrder;
      let prevOrder = lo;
      for (let j = 0; j < bucket.length; j += 1) {
        const item = bucket[j]!;
        const candidate = lo + ((hi - lo) * (j + 1)) / (bucket.length + 1);
        if (!(candidate > prevOrder && candidate < hi)) {
          precisionCollapsed = true;
        }
        prevOrder = candidate;
        this.anchors.set(item.thread.id, {
          anchorTime: item.anchorTime,
          enteredOrder: candidate,
          lockedRunId: item.runId,
          precise: item.precise,
          fromCache: options.fromCache,
          liveEntrant: false,
        });
      }
    }

    const topBucket = buckets[existing.length]!;
    for (const item of topBucket) {
      this.anchors.set(item.thread.id, {
        anchorTime: item.anchorTime,
        enteredOrder: ++this.sequence,
        lockedRunId: item.runId,
        precise: item.precise,
        fromCache: options.fromCache,
        liveEntrant: options.allowLiveTop,
      });
    }

    if (precisionCollapsed) {
      const mergedIds: string[] = [];
      for (let b = 0; b <= existing.length; b += 1) {
        for (const item of buckets[b]!) {
          mergedIds.push(item.thread.id);
        }
        if (b < existing.length) {
          mergedIds.push(existing[b]![0]);
        }
      }
      let nextOrder = 0;
      for (const id of mergedIds) {
        const current = this.anchors.get(id);
        if (!current) continue;
        nextOrder += 1;
        this.anchors.set(id, { ...current, enteredOrder: nextOrder });
      }
      this.sequence = Math.max(this.sequence, nextOrder);
    }
  }

  /** Releases a Thread's anchor when it left active state (e.g. vanished from a fresh working page). */
  release(threadId: string): boolean {
    if (!threadId) return false;
    this.inactiveSeen.add(threadId);
    this.recentExited.delete(threadId);
    return this.anchors.delete(threadId);
  }

  /** Forgets a deleted Thread completely. */
  forget(threadId: string): boolean {
    if (!threadId) return false;
    this.inactiveSeen.delete(threadId);
    this.recentExited.delete(threadId);
    return this.anchors.delete(threadId);
  }

  /** Clears all locked anchors (e.g. account/filter reset). */
  reset(): boolean {
    const had = this.anchors.size > 0;
    this.anchors.clear();
    this.recentExited.clear();
    this.inactiveSeen.clear();
    this.seeded = false;
    return had;
  }

  get(threadId: string): ActiveTaskOrderAnchor | undefined {
    const entry = this.anchors.get(threadId);
    return entry
      ? { anchorTime: entry.anchorTime, enteredOrder: entry.enteredOrder }
      : undefined;
  }

  snapshot(): Record<string, ActiveTaskOrderAnchor> {
    const out: Record<string, ActiveTaskOrderAnchor> = {};
    for (const [id, anchor] of this.anchors.entries()) {
      out[id] = { anchorTime: anchor.anchorTime, enteredOrder: anchor.enteredOrder };
    }
    return out;
  }
}

/**
 * Orders active (running / waiting / stopping) Threads stably:
 * - Anchored Threads are ordered strictly by descending locked `enteredOrder`,
 *   breaking equal `enteredOrder` ties by immutable Thread ID (never mutable
 *   `anchorTime`), so two already-ongoing tasks never swap positions on
 *   activity heartbeats, sub-state transitions, or delayed preview metadata,
 *   while newly entering tasks always insert at the top.
 * - Unanchored comparisons (e.g. cold-start fallback without a tracker) order
 *   deterministically by descending `resolveActiveTaskAnchorTime` and Thread ID.
 */
export function compareActiveTaskOrder(
  left: Thread,
  right: Thread,
  options?: { readonly anchors?: ActiveTaskOrderAnchors },
): number {
  const leftAnchor = options?.anchors?.[left.id];
  const rightAnchor = options?.anchors?.[right.id];
  const leftAnchored = leftAnchor !== undefined;
  const rightAnchored = rightAnchor !== undefined;
  if (leftAnchored !== rightAnchored) {
    return leftAnchored ? -1 : 1;
  }
  if (leftAnchor && rightAnchor) {
    if (leftAnchor.enteredOrder !== rightAnchor.enteredOrder) {
      return rightAnchor.enteredOrder - leftAnchor.enteredOrder;
    }
    return left.id === right.id ? 0 : left.id > right.id ? -1 : 1;
  }
  const leftTime = resolveActiveTaskAnchorTime(left);
  const rightTime = resolveActiveTaskAnchorTime(right);
  const timeOrder = compareTimestampDesc(leftTime, rightTime);
  if (timeOrder !== 0) return timeOrder;
  return left.id === right.id ? 0 : left.id > right.id ? -1 : 1;
}

/**
 * Freezes the relative order of tasks that remain continuously visible in an
 * "In Progress" list across renders, regardless of upstream anchor churn,
 * re-dispatch runId switches, or missing cold-start anchors:
 * - Every item whose ID was in `previousVisibleIds` strictly preserves its
 *   relative order from `previousVisibleIds` (two continuously visible tasks
 *   can never swap positions).
 * - Only newly entering items (`!prevSet.has(id)`) are inserted according to
 *   their relative rank in `nextSorted`, using a bottom-to-top scan so an older
 *   backfill task never jumps ahead of a visible task above a lower-ranked
 *   visible task, while top-ranked new/re-run tasks always insert at the top.
 * - Items absent from `nextSorted` leave the visible list naturally so a future
 *   re-run enters fresh at the top.
 */
export function stabilizeVisibleActiveTaskOrder<T>(
  previousVisibleIds: readonly string[],
  nextSorted: readonly T[],
  getId: (item: T) => string,
): T[] {
  if (nextSorted.length <= 1 || previousVisibleIds.length === 0) {
    return [...nextSorted];
  }

  const nextIndexById = new Map<string, number>();
  const nextItemById = new Map<string, T>();
  for (let i = 0; i < nextSorted.length; i += 1) {
    const item = nextSorted[i]!;
    const id = getId(item);
    nextIndexById.set(id, i);
    nextItemById.set(id, item);
  }

  const staying: Array<{ readonly item: T; readonly nextIndex: number }> = [];
  const stayingIds = new Set<string>();
  for (let i = 0; i < previousVisibleIds.length; i += 1) {
    const id = previousVisibleIds[i]!;
    if (stayingIds.has(id)) continue;
    const item = nextItemById.get(id);
    if (item === undefined) continue;
    stayingIds.add(id);
    staying.push({ item, nextIndex: nextIndexById.get(id)! });
  }

  if (staying.length === 0) {
    return [...nextSorted];
  }

  const entrants: Array<{ readonly item: T; readonly nextIndex: number }> = [];
  for (let i = 0; i < nextSorted.length; i += 1) {
    const item = nextSorted[i]!;
    const id = getId(item);
    if (!stayingIds.has(id)) {
      entrants.push({ item, nextIndex: i });
    }
  }

  if (entrants.length === 0) {
    return staying.map((entry) => entry.item);
  }

  const buckets: T[][] = Array.from({ length: staying.length + 1 }, () => []);
  for (const entrant of entrants) {
    let bucketIndex = 0;
    for (let i = staying.length - 1; i >= 0; i -= 1) {
      if (entrant.nextIndex > staying[i]!.nextIndex) {
        bucketIndex = i + 1;
        break;
      }
    }
    buckets[bucketIndex]!.push(entrant.item);
  }

  const result: T[] = [];
  for (let i = 0; i < staying.length; i += 1) {
    const bucket = buckets[i]!;
    for (let j = 0; j < bucket.length; j += 1) {
      result.push(bucket[j]!);
    }
    result.push(staying[i]!.item);
  }
  const tailBucket = buckets[staying.length]!;
  for (let j = 0; j < tailBucket.length; j += 1) {
    result.push(tailBucket[j]!);
  }
  return result;
}

export function compareProgress(left: Thread, right: Thread): number {
  const timeOrder = compareTimestampDesc(
    left.progress?.lastActivityAt ?? "",
    right.progress?.lastActivityAt ?? "",
  );
  if (timeOrder !== 0) return timeOrder;
  return left.id === right.id ? 0 : left.id > right.id ? -1 : 1;
}

export function progressTimeLabel(lastActivityAt: string): string {
  const then = Date.parse(lastActivityAt);
  if (!Number.isFinite(then)) return "";
  const minutes = Math.floor(Math.max(0, Date.now() - then) / 60_000);
  if (minutes < 1) return t("agent.tasks.time.now");
  if (minutes < 60) return t("agent.tasks.time.minutes", { count: minutes });
  if (minutes < 1440) return t("agent.tasks.time.hours", { count: Math.floor(minutes / 60) });
  return t("agent.tasks.time.days", { count: Math.floor(minutes / 1440) });
}
