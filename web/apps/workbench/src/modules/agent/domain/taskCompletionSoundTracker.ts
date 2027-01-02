import type { Thread } from "./models";
import { isWorkThreadVisible } from "./threadNavigation";

export interface ThreadSummaryRunningHint {
  readonly threadId: string;
  readonly currentRunState?: string;
  readonly progress?: {
    readonly state?: string;
    readonly section?: string;
  };
}

export type TaskAttention = {
  threadId: string;
  runId: string;
  title: string;
  kind: "completed" | "failed" | "waiting";
  lastActivityAt?: string;
};

export interface TaskCompletionSoundTrackerOptions {
  readonly onComplete: () => void;
  /** Brief stabilization delay before playing to absorb cwd-handoff / queued continuations. */
  readonly delayMs?: number;
  /** Minimum gap between two chimes when multiple tasks finish simultaneously. */
  readonly cooldownMs?: number;
  readonly now?: () => number;
}

const DEFAULT_STABILIZE_DELAY_MS = 300;
const DEFAULT_COOLDOWN_MS = 700;
const MAX_NOTIFIED_ENTRIES = 1000;

function isEligibleTaskThread(thread: Thread): boolean {
  if (!thread.id) return false;
  if (!isWorkThreadVisible(thread, false)) return false;
  if (thread.status === "closed") {
    return false;
  }
  return true;
}

function isTaskRunning(thread: Thread): boolean {
  if (!isEligibleTaskThread(thread)) return false;
  const progress = thread.progress;
  if (progress) {
    if (progress.state === "working") return true;
    if (
      progress.state === "waiting" ||
      progress.state === "finished" ||
      progress.state === "idle"
    ) {
      return false;
    }
    return progress.section === "working";
  }
  return (
    thread.currentRunState === "pending" ||
    thread.currentRunState === "running" ||
    thread.currentRunState === "cancel_requested"
  );
}

function hasCurrentRunFailure(thread: Thread): boolean {
  const currentRun = thread.preview?.currentRun;
  if (!currentRun?.failure) return false;
  const progressRunId = thread.progress?.runId;
  if (progressRunId && currentRun.runId && currentRun.runId !== progressRunId) {
    return false;
  }
  return true;
}

function isTaskCompleted(thread: Thread): boolean {
  if (!isEligibleTaskThread(thread)) return false;
  const runState = thread.currentRunState ?? "";
  if (
    runState === "failed" ||
    runState === "canceled" ||
    runState === "interrupted" ||
    runState === "pending" ||
    runState === "running" ||
    runState === "cancel_requested"
  ) {
    return false;
  }
  if (hasCurrentRunFailure(thread)) return false;
  const progress = thread.progress;
  if (progress) {
    return progress.state === "finished";
  }
  return runState === "completed";
}

function isAmbiguousSettling(thread: Thread): boolean {
  if (!isEligibleTaskThread(thread)) return false;
  return (
    thread.progress?.state === "finished" &&
    (thread.currentRunState === "running" || thread.currentRunState === "pending")
  );
}

function resolveCompletionRunKey(thread: Thread): string {
  return (
    thread.progress?.runId ||
    thread.activity?.latestRun?.runId ||
    thread.preview?.currentRun?.runId ||
    thread.progress?.lastActivityAt ||
    thread.createdAt ||
    "completed"
  );
}

function isSummaryHintRunning(summary: ThreadSummaryRunningHint): boolean {
  if (summary.progress?.state === "working") return true;
  if (!summary.progress?.state && summary.progress?.section === "working") return true;
  return summary.currentRunState === "running" || summary.currentRunState === "pending";
}

/**
 * Tracks live background-task transitions from running/working to completed and
 * invokes `onComplete` at most once per `(threadId, runKey)`.
 *
 * Anti-false-trigger guarantees:
 * - Cache hydrations (`fromCache: true`) are ignored so stale cached `working`
 *   snapshots can never falsely fire when fresh network data arrives.
 * - Pre-existing completed tasks on initial load or routine refreshes are only
 *   seeded into the dedup map and never fire.
 * - Brief `finished -> working` continuation gaps (such as `thread_cwd_handoff`
 *   or immediately drained queued inputs) cancel the pending chime.
 * - A Task whose result its Router still has to report stays `working` on the
 *   Server (`ResultHold`), so it chimes when the Router speaks, not when its Run ends.
 */
export class TaskCompletionSoundTracker {
  private readonly deliveries = new Map<string, () => void>();
  private readonly listeners = new Set<(event: TaskAttention) => void>();
  private readonly waitingRuns = new Map<string, { runKey: string; activity?: string }>();
  private readonly runningThreads = new Set<string>();
  private readonly pendingRealtimeRunning = new Set<string>();
  private readonly notifiedRunByThread = new Map<string, string>();
  private readonly pendingTimers = new Map<
    string,
    { readonly runKey: string; readonly timer: ReturnType<typeof setTimeout> }
  >();
  private readonly onComplete: () => void;
  private readonly delayMs: number;
  private readonly cooldownMs: number;
  private readonly now: () => number;
  private lastPlayedAt = -Infinity;
  private disposed = false;

  constructor(options: TaskCompletionSoundTrackerOptions) {
    this.onComplete = options.onComplete;
    this.delayMs = Math.max(0, options.delayMs ?? DEFAULT_STABILIZE_DELAY_MS);
    this.cooldownMs = Math.max(0, options.cooldownMs ?? DEFAULT_COOLDOWN_MS);
    this.now = options.now ?? (() => Date.now());
  }

  onTaskAttention(listener: (event: TaskAttention) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /**
   * Records a realtime running hint for a brand-new unknown thread before its
   * detail fetch completes, so sub-second tasks are still recognized as having run.
   */
  observeSummaryHint(summary: ThreadSummaryRunningHint): void {
    if (this.disposed || !summary.threadId) return;
    if (isSummaryHintRunning(summary)) {
      this.cancelPending(summary.threadId);
      this.deliveries.delete(summary.threadId);
      this.pendingRealtimeRunning.add(summary.threadId);
    }
  }

  clearSummaryHint(threadId: string): void {
    if (!threadId) return;
    this.pendingRealtimeRunning.delete(threadId);
  }

  observeBatch(
    threads: readonly Thread[],
    options?: { readonly fromCache?: boolean },
  ): void {
    if (this.disposed || options?.fromCache === true) return;
    for (const thread of threads) {
      this.observeThread(thread);
    }
  }

  observeThread(
    thread: Thread,
    options?: { readonly fromCache?: boolean },
  ): void {
    if (this.disposed || options?.fromCache === true || !thread.id) return;
    const id = thread.id;
    // A resumed run can settle before the next working hint reaches this page.
    const waitingRun = this.waitingRuns.get(id);
    this.waitingRuns.delete(id);
    const hadPendingRunning = this.pendingRealtimeRunning.delete(id) ||
      // A wait the user set aside as done did not finish on its own.
      (!!waitingRun && waitingRun.runKey === resolveCompletionRunKey(thread) && !thread.progress?.canUnmarkDone);

    if (!isWorkThreadVisible(thread, false)) {
      this.deliveries.delete(id);
      this.cancelPending(id);
      this.runningThreads.delete(id);
      return;
    }

    if (isTaskRunning(thread)) {
      this.deliveries.delete(id);
      this.cancelPending(id);
      this.runningThreads.add(id);
      return;
    }

    if (isTaskCompleted(thread)) {
      const wasRunning = this.runningThreads.delete(id) || hadPendingRunning;
      const runKey = resolveCompletionRunKey(thread);
      if (!wasRunning) {
        if (!this.pendingTimers.has(id)) this.rememberNotified(id, runKey);
        return;
      }
      if (this.notifiedRunByThread.get(id) === runKey) {
        return;
      }
      if (this.pendingTimers.get(id)?.runKey === runKey) {
        return;
      }
      const delivery = this.prepare(thread, "completed");
      if (delivery) this.deliveries.set(id, delivery);
      this.scheduleChime(id, runKey);
      return;
    }

    if (isAmbiguousSettling(thread)) {
      if (hadPendingRunning) {
        this.runningThreads.add(id);
      }
      return;
    }

    this.cancelPending(id);
    this.deliveries.delete(id);
    const wasRunning = this.runningThreads.delete(id) || hadPendingRunning;
    if (wasRunning && isEligibleTaskThread(thread)) {
      if (thread.progress?.state === "waiting") {
        const runKey = resolveCompletionRunKey(thread);
        const activity = thread.progress.lastActivityAt;
        this.waitingRuns.set(id, { runKey, activity });
        if (waitingRun?.runKey !== runKey || waitingRun.activity !== activity) {
          this.prepare(thread, "waiting")?.();
        }
      } else if (thread.currentRunState === "failed" || hasCurrentRunFailure(thread)) this.prepare(thread, "failed")?.();
    }
  }

  private prepare(thread: Thread, kind: TaskAttention["kind"]) {
    const runId = thread.progress?.runId || thread.activity?.latestRun?.runId || thread.preview?.currentRun?.runId;
    if (!runId || !this.listeners.size || (thread.origin && thread.origin !== "task")) return;
    const event = { threadId: thread.id, runId, title: thread.title ?? "", kind,
      lastActivityAt: thread.progress?.lastActivityAt };
    // Never deliver a buffered completion to listeners added after it occurred.
    const current = [...this.listeners];
    return () => {
      for (const listener of current) {
        if (this.listeners.has(listener)) listener(event);
      }
    };
  }

  forget(threadId: string): void {
    if (!threadId) return;
    this.cancelPending(threadId);
    this.waitingRuns.delete(threadId);
    this.runningThreads.delete(threadId);
    this.pendingRealtimeRunning.delete(threadId);
    this.deliveries.delete(threadId);
    this.notifiedRunByThread.delete(threadId);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.pendingTimers.values()) {
      clearTimeout(entry.timer);
    }
    this.pendingTimers.clear();
    this.listeners.clear();
    this.waitingRuns.clear();
    this.runningThreads.clear();
    this.pendingRealtimeRunning.clear();
    this.deliveries.clear();
    this.notifiedRunByThread.clear();
  }

  private fireChimeNow(threadId: string, runKey: string): void {
    if (this.disposed) return;
    if (this.notifiedRunByThread.get(threadId) === runKey) return;
    this.rememberNotified(threadId, runKey);
    const deliver = this.deliveries.get(threadId);
    this.deliveries.delete(threadId);
    deliver?.();
    const currentTime = this.now();
    if (currentTime - this.lastPlayedAt < this.cooldownMs) return;
    this.lastPlayedAt = currentTime;
    this.onComplete();
  }

  private scheduleChime(threadId: string, runKey: string): void {
    this.cancelPending(threadId);
    const fire = () => {
      this.pendingTimers.delete(threadId);
      this.fireChimeNow(threadId, runKey);
    };
    if (this.delayMs <= 0) {
      fire();
      return;
    }
    this.pendingTimers.set(threadId, { runKey, timer: setTimeout(fire, this.delayMs) });
  }

  private cancelPending(threadId: string): void {
    const pending = this.pendingTimers.get(threadId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingTimers.delete(threadId);
  }

  private rememberNotified(threadId: string, runKey: string): void {
    if (!runKey) return;
    this.notifiedRunByThread.delete(threadId);
    this.notifiedRunByThread.set(threadId, runKey);
    while (this.notifiedRunByThread.size > MAX_NOTIFIED_ENTRIES) {
      const oldest = this.notifiedRunByThread.keys().next().value;
      if (!oldest) break;
      this.notifiedRunByThread.delete(oldest);
    }
  }
}
