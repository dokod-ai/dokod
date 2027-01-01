import type { ThreadExecutionStatusInput, TaskExecutionStatus } from "../../agent/contract";
import type { AgentHandoff } from "../../handoffs/contract";

const WAITING_HANDOFF_PHASES = new Set([
  "escalated",
  "waiting_environment_variable",
]);

const ONGOING_HANDOFF_STATUSES = new Set([
  "preparing",
  "submitted",
  "steering",
  "waiting_dependencies",
]);

const FAILED_HANDOFF_STATUSES = new Set([
  "failed",
  "interrupted",
]);

export type HandoffOnlyStatusInput = Pick<
  AgentHandoff,
  "phase" | "taskThreadStatus" | "question" | "lastRun"
>;

export type HandoffExecutionStatusInput = HandoffOnlyStatusInput &
  Pick<AgentHandoff, "agentComputerId" | "updatedAt">;

export type ThreadExecutionStatusResolver = (
  thread: ThreadExecutionStatusInput,
  knownComputerIds: ReadonlySet<string> | null,
) => TaskExecutionStatus | undefined;

export function isActiveTaskExecutionStatus(
  status: TaskExecutionStatus | undefined,
): status is "running" | "stopping" | "waiting" {
  return status === "running" || status === "stopping" || status === "waiting";
}

function handoffPhaseExecutionStatus(
  handoff: HandoffOnlyStatusInput,
): TaskExecutionStatus | undefined {
  if (handoff.question?.pending || WAITING_HANDOFF_PHASES.has(handoff.phase)) {
    return "waiting";
  }
  if (ONGOING_HANDOFF_STATUSES.has(handoff.phase)) return "running";
  if (FAILED_HANDOFF_STATUSES.has(handoff.phase)) return "failed";
  if (handoff.phase === "canceled") return "stopped";
  if (handoff.phase === "completed") return "completed";
  if (handoff.lastRun) {
    if (ONGOING_HANDOFF_STATUSES.has(handoff.lastRun.status)) return "running";
    if (FAILED_HANDOFF_STATUSES.has(handoff.lastRun.status)) return "failed";
    if (handoff.lastRun.status === "canceled") return "stopped";
    if (handoff.lastRun.status === "completed") return "completed";
  }
  return undefined;
}

export function handoffOnlyExecutionStatus(
  handoff: HandoffOnlyStatusInput,
): TaskExecutionStatus | undefined {
  if (handoff.taskThreadStatus === "deleted") return undefined;
  if (handoff.taskThreadStatus === "closed") return "closed";
  return handoffPhaseExecutionStatus(handoff);
}

/**
 * Whether the Task went back to work after every one of these questions was asked.
 * `lastActivityAt` moves only when the Task's Run or state changes, so a later time
 * proves the questions are old. A snapshot from before a question (for example one
 * not reread since a reconnect) proves nothing and must not hide it.
 */
export function isWorkingSinceQuestions(
  progress: ThreadExecutionStatusInput["progress"],
  askedAt: readonly string[],
): boolean {
  if (progress?.state !== "working") return false;
  const workingSince = Date.parse(progress.lastActivityAt);
  return askedAt.every((at) => Date.parse(at) < workingSince);
}

/**
 * Reconciles a Handoff snapshot with the live Task Thread directory entry.
 * `dokod.thread.changed` and optimistic close/reopen updates mutate
 * `taskThread` immediately, whereas `handoffs` may retain an earlier snapshot
 * until `RouterHandoffs` rereads. Once `taskThread` is known, its status and
 * `Thread.progress` are authoritative except during the brief dispatch window
 * of a brand-new `runId` not yet reflected on `taskThread.progress.runId`.
 */
export function resolveHandoffExecutionStatus(
  handoff: HandoffExecutionStatusInput,
  taskThread: ThreadExecutionStatusInput | undefined,
  knownComputerIds: ReadonlySet<string> | null,
  resolveThreadStatus: ThreadExecutionStatusResolver,
  activeExhaustive = false,
  nowMs: number = Date.now(),
): TaskExecutionStatus | undefined {
  if (handoff.taskThreadStatus === "deleted") return undefined;
  if (knownComputerIds && handoff.agentComputerId && !knownComputerIds.has(handoff.agentComputerId)) {
    if (taskThread) {
      if (taskThread.status === "deleted") return undefined;
      if (taskThread.status === "closed") return "closed";
      return "completed";
    }
    if (handoff.taskThreadStatus === "closed") return "closed";
    return "completed";
  }
  const hStatus = handoffOnlyExecutionStatus(handoff);
  if (!taskThread) {
    if (hStatus === "closed") return "closed";
    if (handoff.question?.pending) return "waiting";
    if (hStatus === "running" && activeExhaustive) {
      const handoffAt = Date.parse(handoff.updatedAt || "");
      const recentDispatch =
        Number.isFinite(handoffAt) && nowMs - handoffAt < 15_000;
      if (!recentDispatch) return "completed";
    }
    return hStatus;
  }

  const sStatus = resolveThreadStatus(taskThread, knownComputerIds);
  if (!sStatus) {
    if (taskThread.status !== "closed" && hStatus === "closed") {
      return handoffPhaseExecutionStatus(handoff) ?? "completed";
    }
    if (handoff.question?.pending) return "waiting";
    return hStatus;
  }

  if (sStatus === "closed") {
    if (isActiveTaskExecutionStatus(hStatus)) {
      const handoffRunId = handoff.lastRun?.runId || "";
      const threadRunId = taskThread.progress?.runId || "";
      const handoffAt = Date.parse(handoff.updatedAt || "");
      const recentDispatch =
        Number.isFinite(handoffAt) && nowMs - handoffAt < 15_000;
      if (
        recentDispatch &&
        ((handoffRunId && handoffRunId !== threadRunId) ||
          handoff.phase === "preparing")
      ) {
        return hStatus;
      }
    }
    return "closed";
  }

  if (handoff.question?.pending) return "waiting";
  if (!hStatus || sStatus === hStatus) return sStatus;

  if (isActiveTaskExecutionStatus(sStatus)) {
    return sStatus;
  }

  if (isActiveTaskExecutionStatus(hStatus)) {
    const handoffRunId = handoff.lastRun?.runId || "";
    const threadRunId = taskThread.progress?.runId || "";
    const handoffAt = Date.parse(handoff.updatedAt || "");
    const recentDispatch =
      Number.isFinite(handoffAt) && nowMs - handoffAt < 15_000;
    if (
      recentDispatch &&
      ((handoffRunId && handoffRunId !== threadRunId) ||
        handoff.phase === "preparing")
    ) {
      return hStatus;
    }
    return sStatus;
  }

  return sStatus;
}
