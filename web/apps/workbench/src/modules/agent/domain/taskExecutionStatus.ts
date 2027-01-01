import type { Thread } from "./models";
import type { TaskExecutionStatus } from "./taskContext";

export type DirectoryStatus =
  | "running"
  | "completed"
  | "failed"
  | "idle"
  | "closed";

/** Thread lifecycle and the Thread's current Run state (a dokod fact: the
 * earliest unfinished Run, otherwise the latest) have different meanings. */
export function directoryStatus(thread: Pick<Thread, "status" | "currentRunState">): DirectoryStatus {
  const runState = thread.currentRunState;
  if (runState === "pending" || runState === "running" || runState === "cancel_requested")
    return "running";
  if (runState === "completed") return "completed";
  if (runState === "failed" || runState === "interrupted")
    return "failed";
  if (thread.status === "closed") return "closed";
  return "idle";
}

const ENDED_RUN_STATES = new Set(["completed", "failed", "canceled", "interrupted"]);

export function isEndedRunState(runState: string | undefined): boolean {
  return Boolean(runState && ENDED_RUN_STATES.has(runState));
}

/**
 * The latest Run has ended, however it ended, but the Server still shows the
 * Thread as working: its result waits for the Router that reports it
 * (`ResultHold`), or automatic work follows.
 */
export function isWorkingAfterRunEnded(
  thread: Pick<Thread, "status" | "currentRunState" | "progress">,
): boolean {
  return (
    thread.status !== "closed" &&
    thread.status !== "deleted" &&
    thread.progress?.state === "working" &&
    isEndedRunState(thread.currentRunState)
  );
}

export type ThreadExecutionStatusInput = Pick<
  Thread,
  "agentComputerId" | "status" | "currentRunState" | "progress"
>;

/**
 * Resolves the execution status of a task Thread for conversation footers.
 * Preserves `"closed"` (archived/wrapped-up) instead of folding it into
 * `"completed"`, even when the thread retains its last `currentRunState` or
 * `progress` snapshot from before archiving.
 */
export function resolveThreadExecutionStatus(
  thread: ThreadExecutionStatusInput,
  knownComputerIds: ReadonlySet<string> | null,
): TaskExecutionStatus | undefined {
  if (knownComputerIds && thread.agentComputerId && !knownComputerIds.has(thread.agentComputerId)) {
    return undefined;
  }
  if (thread.status === "closed") {
    return "closed";
  }
  const dirStatus = directoryStatus(thread);
  if (thread.progress) {
    if (isWorkingAfterRunEnded(thread)) return "running";
    if (dirStatus === "failed") {
      return "failed";
    }
    if (thread.currentRunState === "cancel_requested") return "stopping";
    if (thread.progress.state === "waiting") return "waiting";
    if (thread.currentRunState === "canceled") return "stopped";
    if (thread.progress.section === "working") return "running";
    if (
      thread.progress.section === "done" ||
      thread.progress.section === "needs_me"
    ) {
      return "completed";
    }
  }
  if (dirStatus === "failed") return "failed";
  if (thread.currentRunState === "cancel_requested") return "stopping";
  if (dirStatus === "running") return "running";
  if (thread.currentRunState === "canceled") return "stopped";
  if (dirStatus === "completed") return "completed";
  return undefined;
}

/**
 * Whether a resolved execution status is already settled (`completed`,
 * `stopped`, `failed`, or `closed`) and therefore must not inherit active run
 * activity from sibling tasks dispatched in the same router run.
 */
export function isSettledTaskExecutionStatus(
  status: TaskExecutionStatus | undefined,
): boolean {
  return (
    status === "completed" ||
    status === "stopped" ||
    status === "failed" ||
    status === "closed"
  );
}
