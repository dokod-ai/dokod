import type { NeedsYouTasks } from "../../../shared/needsYouTasks";
import type { AssistantTaskLink, TaskExecutionStatus } from "./taskContext";

export type TaskOverflowAlertTone = "none" | "waiting" | "failed";

export interface TaskOverflowSummary {
  readonly total: number;
  readonly waitingCount: number;
  readonly failedCount: number;
  readonly alertTone: TaskOverflowAlertTone;
}

/**
 * Summarizes folded overflow tasks so those in the "Needs you" list and failed ones
 * remain visible on the collapsed `+N` trigger without expanding the menu.
 */
export function summarizeOverflowTasks(
  overflowTasks: readonly Pick<AssistantTaskLink, "threadId">[],
  needsYou: NeedsYouTasks,
  taskStatuses?: ReadonlyMap<string, TaskExecutionStatus>,
  runningThreadIds?: ReadonlySet<string>,
): TaskOverflowSummary {
  let waitingCount = 0;
  let failedCount = 0;
  for (const task of overflowTasks) {
    const status =
      taskStatuses?.get(task.threadId) ??
      (runningThreadIds?.has(task.threadId) ? "running" : undefined);
    if (status === "waiting" && needsYou.taskIds.has(task.threadId)) waitingCount += 1;
    else if (status === "failed") failedCount += 1;
  }
  const alertTone: TaskOverflowAlertTone =
    failedCount > 0 ? "failed" : waitingCount > 0 ? "waiting" : "none";
  return {
    total: overflowTasks.length,
    waitingCount,
    failedCount,
    alertTone,
  };
}
