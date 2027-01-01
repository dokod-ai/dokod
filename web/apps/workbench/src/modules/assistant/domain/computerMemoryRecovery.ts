import type { AssistantSnapshot } from "../contract";
import type { ThreadService } from "../../agent/contract";

type ThreadState = ThreadService["store"];

export function canStartComputerMemoryRecovery(assistant: AssistantSnapshot, thread: ThreadState): boolean {
  return !assistant.command && routerIdleForRecovery(thread);
}

export function routerIdleForRecovery(state: ThreadState): boolean {
  return state.phase === "ready" && !state.error && !state.historyFocus &&
    state.thread.status === "open" && !state.thread.readOnlyReason &&
    !state.command && !state.sendUnconfirmed && !state.switchingExecution &&
    !state.pendingInputs.length && !state.queuedInputs.length &&
    !state.runs.some(({ run }) =>
      run.state === "pending" || run.state === "running" || run.state === "cancel_requested");
}

export function computerMemoryRecovery(state: ThreadState) {
  const run = state.runs.findLast(({ run }) => run.threadId === state.thread.id)?.run;
  if (!run?.computerMemoryRecoveryRunId) return null;
  const ids = { runId: run.id, failedRunId: run.computerMemoryRecoveryRunId };
  const opening = state.messages.find(message => message.runId === run.id &&
    message.role === "user" && message.commandId === run.commandId);
  if (!opening?.input?.inputId) return null;
  const { input } = opening;
  if (input.guestSender) return null;
  if (input.inputOrigin === "im" || input.inputChannels?.length) return { kind: "channel" as const, ...ids };
  const text = input.text;
  if (input.inputOrigin || (opening.bodyTruncated && !opening.bodyHydrated) ||
      input.replyTo || input.messageQuotes?.length || input.websiteComments?.length ||
      input.content?.some(block => block.type !== "text" || (block.inputKind && block.inputKind !== "message") || block.attachmentId) ||
      !text?.trim()) return { kind: "manual" as const, ...ids };

  return { kind: "retry" as const, ...ids, text };
}
