import type { DokodTranslateFn } from "../../i18n";

export function isActiveSubTaskState(state: string | undefined): boolean {
  return state === "running" || state === "waiting_input" || state === "cancel_requested";
}

export function subTaskStatusTone(
  state: string | undefined,
): "blue" | "amber" | "green" | "red" | "neutral" {
  switch (state) {
    case "running":
      return "blue";
    case "cancel_requested":
      return "neutral";
    case "waiting_input":
      return "amber";
    case "completed":
      return "green";
    case "failed":
      return "red";
    default:
      return "neutral";
  }
}

export function subTaskStatusLabel(state: string | undefined, t: DokodTranslateFn): string {
  switch (state) {
    case "running":
      return t("agent.conversation.subtask.status.running");
    case "cancel_requested":
      return t("agent.conversation.subtask.status.stopping");
    case "waiting_input":
      return t("agent.conversation.subtask.status.waitingInput");
    case "completed":
      return t("agent.conversation.subtask.status.completed");
    case "failed":
      return t("agent.conversation.subtask.status.failed");
    case "interrupted":
      return t("agent.conversation.subtask.status.interrupted");
    case "stopped":
      return t("agent.conversation.subtask.status.stopped");
    default:
      return "";
  }
}
