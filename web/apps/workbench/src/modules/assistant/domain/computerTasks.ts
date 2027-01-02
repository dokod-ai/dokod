import { isActiveTaskThread, type Thread } from "../../agent/contract";
import { resolveHomeTaskStatus } from "./homeTaskStatus";

type TaskPlace = Pick<Thread, "agentComputerId" | "workspaceComputerId">;

/** The computer a Task's files are on. */
export function taskWorkspaceComputerId(task: TaskPlace): string {
  return task.workspaceComputerId?.trim() || task.agentComputerId?.trim() || "";
}

/** The computers a Task uses, each once: the one with its files, then the one its Agent runs on. */
export function taskComputerIds(task: TaskPlace): string[] {
  return [...new Set([taskWorkspaceComputerId(task), task.agentComputerId?.trim() || ""])].filter(Boolean);
}

/** Whether a Task is being worked on now; one that waits keeps no computer busy. */
export function isRunningTask(task: Thread): boolean {
  if (!isActiveTaskThread(task)) return false;
  const status = resolveHomeTaskStatus(task);
  return status === "running" || status === "stopping";
}

/**
 * The Tasks that say where a Matter is now, latest first: those running, else those waiting, else all of them.
 */
export function selectMatterPlaceTasks(tasks: readonly Thread[]): readonly Thread[] {
  const running = tasks.filter(isRunningTask);
  const waiting = running.length > 0 ? [] : tasks.filter((task) => resolveHomeTaskStatus(task) === "waiting");
  const current = [running, waiting, tasks].find((list) => list.length > 0) ?? [];
  const activityMs = (task: Thread) => Date.parse(task.progress?.lastActivityAt || task.createdAt) || 0;
  return [...current].sort((a, b) => activityMs(b) - activityMs(a));
}
