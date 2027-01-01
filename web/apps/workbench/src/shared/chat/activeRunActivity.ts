import {
  conversationMessageText,
  isActiveRunRecoveryState,
  isRunningActivityStatus,
  type DokodTranscriptMessage,
  type TranscriptRun,
} from "./conversation";
import { isReplySkipToolCall, type ChatAvatarActivity } from "./toolPresentation";

/** `runSettled`: the skips finished every input of the Run, so text and reasoning after them only close it. */
export function hasTrailingCompletedReplySkip(
  messages: readonly DokodTranscriptMessage[],
  activeRunId: string,
  afterOrdinal = 0,
  runSettled = false,
): boolean {
  let seenFinishedTool = false;
  let latestFinishedToolIsReplySkip = false;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!;
    if (m.runId !== activeRunId) continue;
    if (afterOrdinal > 0 && Number(m.ordinal) <= afterOrdinal) continue;
    if (m.kind === "tool_call") {
      if (isRunningActivityStatus(m.status)) return false;
      if (!seenFinishedTool) {
        seenFinishedTool = true;
        if (m.status === "completed" && isReplySkipToolCall(m.agentItem?.item)) {
          latestFinishedToolIsReplySkip = true;
        } else {
          return false;
        }
      }
      continue;
    }
    if (seenFinishedTool) continue;
    if (
      m.role === "user" &&
      !m.child &&
      m.status !== "canceled" &&
      m.status !== "failed"
    ) {
      return false;
    }
    if (runSettled) continue;
    if (m.kind === "reasoning" && isRunningActivityStatus(m.status)) {
      return false;
    }
    if (
      m.role === "assistant" &&
      m.kind === "text" &&
      !m.child &&
      m.semantics?.userVisibleAssistantResponse === false &&
      m.status !== "failed" &&
      m.status !== "canceled" &&
      m.status !== "interrupted" &&
      Boolean((conversationMessageText(m) ?? "").trim())
    ) {
      return false;
    }
  }
  return latestFinishedToolIsReplySkip;
}

export function selectActiveRun(runs: readonly { run: TranscriptRun }[]): TranscriptRun | undefined {
  return (
    runs.findLast(({ run }) => run.state === "running" || run.state === "pending")?.run ??
    runs.findLast(({ run }) => run.state === "cancel_requested")?.run
  );
}

interface ProcessingBusyInput {
  readonly preparingInputId?: string | null;
  readonly startingRun?: TranscriptRun | null;
  readonly isTaskSummaryTransition: boolean;
  readonly suppressBareProcessing: boolean;
  readonly activeRun: TranscriptRun | undefined;
  readonly keepProcessingIndicator?: boolean;
  /** Work goes on whose Run is not in the conversation. */
  readonly hiddenWork?: boolean;
  /** The page shows what the open Run waits for; an explicit false holds back a "confirming" that is still brief. */
  readonly runWaits?: boolean;
  readonly hasActiveTool: boolean;
  /** `assistant_reply_skip` finished every input of the active Run. */
  readonly activeRunToolSettled?: boolean;
  readonly messages: readonly DokodTranscriptMessage[];
  readonly activityMessages: readonly DokodTranscriptMessage[];
  readonly runAttachments?: readonly {
    readonly id: string;
    readonly anchorRunId: string | null;
    readonly occurredAt?: number;
  }[];
}

export function resolveProcessingBusy({
  preparingInputId,
  startingRun,
  isTaskSummaryTransition,
  suppressBareProcessing,
  activeRun,
  keepProcessingIndicator,
  hiddenWork,
  runWaits,
  hasActiveTool,
  activeRunToolSettled,
  messages,
  activityMessages,
  runAttachments,
}: ProcessingBusyInput): boolean {
  if (preparingInputId || isTaskSummaryTransition || hiddenWork) return true;
  const targetRun = activeRun ?? startingRun ?? undefined;
  if (suppressBareProcessing || !targetRun) return false;
  if (targetRun.exposure === "reply_only") return false;
  const briefConfirming = runWaits === false && targetRun.recoveryState === "confirming";
  if (runWaits || (isActiveRunRecoveryState(targetRun.recoveryState) && !briefConfirming)) {
    return true;
  }
  if (targetRun.state === "pending" && Number(targetRun.retryAttempt ?? 0) > 0) {
    return true;
  }

  const latestUserIdx = messages.findLastIndex(
    (m) => m.runId === targetRun.id && m.role === "user" && !m.child,
  );
  const latestUser = messages[latestUserIdx];
  const latestUserOrdinal = latestUser ? Number(latestUser.ordinal) : 0;
  const steerTimestampMs =
    latestUser?.guidance && latestUser.guidance.outcome !== "CONVERSATION_GUIDANCE_OUTCOME_REQUEUED"
      ? Number(latestUser.occurredAtUnixMs || latestUser.createdAtUnixMs || 0)
      : 0;

  let latestCompletedReplyOrdinal: number | undefined;
  let hasNonTextRunningAssistant = false;
  for (let i = latestUserIdx + 1; i < messages.length; i += 1) {
    const m = messages[i]!;
    if (m.runId !== targetRun.id) continue;
    if (m.kind === "reference" && m.reference?.refKind === "router_reply") {
      latestCompletedReplyOrdinal = Math.max(latestCompletedReplyOrdinal ?? 0, Number(m.ordinal));
      continue;
    }
    if (m.role !== "assistant") continue;
    if (m.kind !== "text") {
      if (m.status === "running") hasNonTextRunningAssistant = true;
      continue;
    }
    if (m.notice || !(conversationMessageText(m) ?? "").trim()) continue;
    if (m.status === "running") return false;
    latestCompletedReplyOrdinal = Math.max(latestCompletedReplyOrdinal ?? 0, Number(m.ordinal));
  }

  if (keepProcessingIndicator || hasActiveTool) return true;

  const replyOrdinal = latestCompletedReplyOrdinal ?? latestUserOrdinal;
  if (hasTrailingCompletedReplySkip(activityMessages, targetRun.id, replyOrdinal, activeRunToolSettled)) {
    return false;
  }

  const hasChannelReply = runAttachments?.some(
    ({ id, anchorRunId, occurredAt = 0 }) =>
      anchorRunId === targetRun.id &&
      id.startsWith("channel-reply:") &&
      !(steerTimestampMs > 0 && occurredAt > 0 && occurredAt < steerTimestampMs),
  );
  if (latestCompletedReplyOrdinal === undefined && !hasChannelReply) {
    return !hasNonTextRunningAssistant;
  }

  return activityMessages.some(
    (m) =>
      m.runId === targetRun.id &&
      Number(m.ordinal) > replyOrdinal &&
      (m.kind === "tool_call" || (m.kind === "reasoning" && isRunningActivityStatus(m.status))),
  );
}

const QUIET_BACKGROUND_NOTICE_KINDS = new Set([
  "handoff_report",
  "subtask_report",
  "subtask_question",
  "question_answer",
]);

function isBackgroundInputNotice(message: DokodTranscriptMessage): boolean {
  if (message.kind !== "notice") return false;
  const noticeKind = message.notice?.noticeKind;
  if (noticeKind && QUIET_BACKGROUND_NOTICE_KINDS.has(noticeKind)) return true;
  if (noticeKind !== "thread_input") return false;
  const blocks = message.notice?.input?.content ?? message.input?.content ?? [];
  return (
    blocks.length > 0 &&
    blocks.every((block) => Boolean(block.inputKind && QUIET_BACKGROUND_NOTICE_KINDS.has(block.inputKind)))
  );
}

export interface ThreadWorkActivityInput {
  readonly activeRun: TranscriptRun | undefined;
  readonly runningActivity?: {
    readonly activity?: ChatAvatarActivity;
    readonly hasActiveTool: boolean;
    readonly hasFinishedTool: boolean;
    readonly replySkipped?: boolean;
  };
  readonly messages: readonly DokodTranscriptMessage[];
  readonly preparingInputId?: string | null;
  readonly hasDeliveringLocalInput?: boolean;
  readonly hasPendingInteraction?: boolean;
  readonly hiddenWork?: boolean;
  readonly runAttachments?: ProcessingBusyInput["runAttachments"];
}

export function resolveThreadWorkActivity({
  activeRun,
  runningActivity,
  messages,
  preparingInputId,
  hasDeliveringLocalInput,
  hasPendingInteraction,
  hiddenWork,
  runAttachments,
}: ThreadWorkActivityInput): ChatAvatarActivity {
  if (activeRun) {
    const hasStreamingReply = messages.some(
      (m) =>
        m.runId === activeRun.id &&
        m.role === "assistant" &&
        m.kind === "text" &&
        !m.child &&
        !m.notice &&
        m.status === "running" &&
        Boolean((conversationMessageText(m) ?? "").trim()),
    );
    if (activeRun.exposure === "reply_only") {
      if (hasStreamingReply) return "responding";
    } else if (!runningActivity?.replySkipped) {
      if (hasStreamingReply) return "responding";
      const hasToolActivity = Boolean(
        runningActivity?.hasActiveTool || runningActivity?.hasFinishedTool,
      );
      let hasBackgroundInput = false;
      let hasUserInput = false;
      for (const m of messages) {
        if (m.runId !== activeRun.id || m.child) continue;
        if (isBackgroundInputNotice(m)) {
          hasBackgroundInput = true;
        } else if (m.role === "user" && m.status !== "failed" && m.status !== "canceled") {
          hasUserInput = true;
        }
      }
      const suppressBareProcessing = hasBackgroundInput && !hasUserInput && !hasToolActivity;
      const busy = resolveProcessingBusy({
        activeRun,
        isTaskSummaryTransition: false,
        suppressBareProcessing,
        hasActiveTool: Boolean(runningActivity?.hasActiveTool),
        messages,
        activityMessages: messages,
        runAttachments,
      });
      if (busy) {
        return runningActivity?.activity ?? "thinking";
      }
    }
  }
  if (Boolean(preparingInputId) || Boolean(hasDeliveringLocalInput) || hiddenWork) {
    return "thinking";
  }
  if (hasPendingInteraction) {
    return "waiting";
  }
  return "idle";
}
