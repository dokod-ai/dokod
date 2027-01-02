import { isActiveTaskThread, type Thread } from "../../agent/contract";
import { resolveHomeTaskStatus } from "./homeTaskStatus";

/** Whether a Task is being worked on now; one that waits keeps no computer busy. */
export function isRunningTask(task: Thread): boolean {
  if (!isActiveTaskThread(task)) return false;
  const status = resolveHomeTaskStatus(task);
  return status === "running" || status === "stopping";
}
