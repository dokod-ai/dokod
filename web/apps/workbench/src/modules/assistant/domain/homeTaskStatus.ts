import { directoryStatus, isWorkingAfterRunEnded, type Thread } from "../../agent/contract";
import type { HomeTaskStatus } from "./homeTaskPeek";

function hasThreadFailureSignal(thread: Thread): boolean {
  const previewFailure = thread.preview?.currentRun?.failure;
  if (previewFailure) {
    if (
      Boolean(previewFailure.message?.trim()) ||
      Boolean(previewFailure.errorCode?.trim()) ||
      Boolean(
        previewFailure.errorClass &&
          previewFailure.errorClass !== "FAILURE_CLASS_UNSPECIFIED",
      )
    ) {
      return true;
    }
  }
  const latestRun = thread.activity?.latestRun;
  if (latestRun) {
    if (
      ["failed", "interrupted"].includes(latestRun.status ?? "") ||
      Boolean(latestRun.errorCode?.trim()) ||
      Boolean(
        latestRun.errorClass &&
          latestRun.errorClass !== "FAILURE_CLASS_UNSPECIFIED",
      )
    ) {
      return true;
    }
  }
  return false;
}

export function resolveHomeTaskStatus(thread: Thread): HomeTaskStatus {
  if (isWorkingAfterRunEnded(thread)) return "running";
  const progress = thread.progress;
  const dirStatus = directoryStatus(thread);
  if (progress) {
    if (
      dirStatus === "failed" ||
      ["failed", "interrupted"].includes(thread.currentRunState ?? "")
    ) {
      return "failed";
    }
    if (thread.currentRunState === "cancel_requested") {
      return "stopping";
    }
    if (progress.state === "waiting") return "waiting";
    if (thread.currentRunState === "canceled") {
      return hasThreadFailureSignal(thread) ? "failed" : "stopped";
    }
    if (
      dirStatus === "running" ||
      thread.currentRunState === "running"
    ) {
      return "running";
    }
    if (progress.section === "working") {
      return "running";
    }
    if (hasThreadFailureSignal(thread)) return "failed";
    return "done";
  }
  if (thread.currentRunState === "cancel_requested") {
    return "stopping";
  }
  if (dirStatus === "running") {
    return "running";
  }
  if (
    dirStatus === "failed" ||
    ["failed", "interrupted"].includes(thread.currentRunState ?? "") ||
    hasThreadFailureSignal(thread)
  ) {
    return "failed";
  }
  if (thread.currentRunState === "canceled") {
    return "stopped";
  }
  return "done";
}
