import type { ConversationMessage, FailureClass } from "@dokod/sdk";
import type { ChatAvatarActivity } from "./toolPresentation";

export type DokodTranscriptMessage = ConversationMessage & {
  /** Running rows have a separate Valtio store, kept outside the transcript snapshot. */
  readonly preview?: { readonly store: { current?: ConversationMessage } };
  actorUserId?: string;
  optimisticPrompt?: boolean;
  transcriptAnchorOrdinal?: number;
  clientSubmittedAtUnixMs?: number;
  bodyHydrated?: boolean;
  toolDetailLoaded?: boolean;
  /** Temporarily revealed in place after an explicit jump to an otherwise hidden item. */
  readonly revealed?: boolean;
};
export function conversationMessageText(m: ConversationMessage) {
  const input = m.input ?? m.notice?.input;
  const item = m.agentItem?.item;
  if (m.textBody?.text !== undefined) return m.textBody.text;
  return (
    input?.text ||
    m.notice?.text ||
    m.agentItem?.text ||
    item?.assistantText?.text ||
    item?.reasoning?.text ||
    item?.compaction?.summary ||
    m.notice?.detail ||
    m.notice?.title ||
    item?.notice?.detail ||
    item?.notice?.title ||
    m.displayText ||
    input?.content
      ?.map((block) => block.text || block.name)
      .filter(Boolean)
      .join("\n\n")
  );
}
/**
 * Extracts copyable prose text for a message without falling back to synthetic
 * attachment filenames, so image-only or file-only user messages hide Copy.
 */
export function copyableMessageText(m: ConversationMessage): string | undefined {
  if (m.role !== "user") {
    const text = conversationMessageText(m);
    return text && text.trim().length > 0 ? text : undefined;
  }
  if (m.textBody?.text !== undefined) {
    return m.textBody.text.trim().length > 0 ? m.textBody.text : undefined;
  }
  const input = m.input ?? m.notice?.input;
  if (input?.text && input.text.trim().length > 0) {
    return input.text;
  }
  if (Array.isArray(input?.content) && input.content.length > 0) {
    const textBlocks = input.content
      .filter(
        (block) =>
          block.type === "text" &&
          typeof block.text === "string" &&
          block.text.trim().length > 0,
      )
      .map((block) => block.text as string);
    return textBlocks.length > 0 ? textBlocks.join("\n\n") : undefined;
  }
  const fallback =
    m.notice?.text ||
    m.agentItem?.text ||
    m.notice?.detail ||
    m.notice?.title ||
    m.displayText;
  return fallback && fallback.trim().length > 0 ? fallback : undefined;
}
/** A background task's report the Agent read inside a running Run. */
export function isBackgroundReport(m: ConversationMessage) {
  return m.agentItem?.item?.notice?.kind === "NOTICE_KIND_BACKGROUND_REPORT";
}

/** The line where a Run went on by itself after dokod restarted. */
export function isRestartContinuation(m: ConversationMessage) {
  return m.agentItem?.item?.notice?.kind === "NOTICE_KIND_COMPUTER_RESTART_CONTINUED";
}

export function isCompactionMessage(m: ConversationMessage): boolean {
  return Boolean(
    m.agentItem?.item?.compaction || m.notice?.noticeKind === "compaction",
  );
}

/** Matches a user-issued `/compact` slash command (with or without instructions). */
export function isCompactSlashCommandText(text: string | undefined): boolean {
  if (!text) return false;
  return /^\/compact(?:\s|$)/.test(text.trim());
}

/**
 * Interim assistant narration marked by adapter phase (`ASSISTANT_PHASE_COMMENTARY`)
 * or backend visibility (`userVisibleAssistantResponse === false`). Full-transcript
 * views fold these rows into the Run's work block; dialogue views omit them.
 */
export function isAssistantCommentary(message: ConversationMessage): boolean {
  if (message.role !== "assistant" || message.kind !== "text") return false;
  if (message.notice || message.semantics?.memorySync) return false;
  const item = message.agentItem?.item;
  if (item?.notice || item?.compaction) return false;
  return (
    item?.assistantText?.phase === "ASSISTANT_PHASE_COMMENTARY" ||
    item?.assistantText?.userVisibleResponse === false ||
    message.semantics?.userVisibleAssistantResponse === false
  );
}

export function isVisibleAssistantReplyMessage(msg: DokodTranscriptMessage): boolean {
  if (msg.role !== "assistant" || msg.kind !== "text") return false;
  if (msg.notice || msg.child || msg.semantics?.memorySync || msg.revealed) return false;
  if (isAssistantCommentary(msg)) return false;
  if (msg.bodyTruncated === true) return true;
  if (msg.status === "running") return true;
  const rawText = conversationMessageText(msg);
  return Boolean(rawText && rawText.trim());
}
export interface TranscriptRun {
  id: string;
  threadId: string;
  order: string | number;
  state: string;
  recoveryState?: string;
  recoveryDeadlineUnixMs?: string;
  /** Server recorded a stop of this Run; an open Run's computer has not confirmed it yet. */
  stopRequested?: boolean;
  agentKey?: string;
  model?: string;
  /** Model the Agent reported running in this Run. */
  reportedModel?: string;
  /** Visibility scope of this Run in the conversation (`"public"` or `"reply_only"`). */
  exposure?: string;
  switchReason?: string;
  agentComputerId?: string;
  workspaceComputerId?: string;
  cwd?: string;
  createdAt?: string;
  retryAttempt?: number;
  retryAfterUnixMs?: string;
  totalElapsedMs?: number | string;
  errorClass?: FailureClass;
  errorMessage?: string;
  errorResetsAtUnixMs?: string;
}

export type ActiveRunRecoveryState = "waiting_reconnect" | "confirming";

export function isActiveRunRecoveryState(state?: string): state is ActiveRunRecoveryState {
  return state === "waiting_reconnect" || state === "confirming";
}

type RecoverableRuns = readonly { readonly run: Pick<TranscriptRun, "state" | "recoveryState"> }[];

interface CurrentRunSummary {
  readonly currentRunState?: string;
  readonly currentRunRecoveryState?: string;
}

function isOpenRunState(state?: string): boolean {
  return state === "running" || state === "pending";
}

export function isOpenRunStopRequested(
  runs: readonly { readonly run: Pick<TranscriptRun, "state" | "stopRequested"> }[],
): boolean {
  return runs.findLast(({ run }) => isOpenRunState(run.state))?.run.stopRequested === true;
}

/** Returns the active recovery state of an open Run, falling back to Thread summary fields before the Run row arrives. */
export function resolveActiveRunRecoveryState(
  runs: RecoverableRuns,
  thread?: CurrentRunSummary,
): ActiveRunRecoveryState | undefined {
  const openRun = runs.findLast(({ run }) => isOpenRunState(run.state))?.run;
  const candidate =
    openRun?.recoveryState ||
    (isOpenRunState(thread?.currentRunState) ? thread?.currentRunRecoveryState : "");
  return isActiveRunRecoveryState(candidate) ? candidate : undefined;
}

/**
 * What the page says an open Run waits for: the recovery state Server recorded,
 * or the return of the Mac its Agent runs on. Server records nothing when that
 * Mac goes away, because the Run goes on there; the computer directory tells.
 */
export function resolveRunWaitState(
  runs: RecoverableRuns,
  thread: CurrentRunSummary & { readonly agentComputerId?: string },
  computers: readonly { readonly computerId: string; readonly kind: string; readonly status: string }[],
): ActiveRunRecoveryState | undefined {
  const recorded = resolveActiveRunRecoveryState(runs, thread);
  if (recorded) return recorded;
  if (!isOpenRunState(thread.currentRunState) && !runs.some(({ run }) => isOpenRunState(run.state))) {
    return undefined;
  }
  const agentComputer = computers.find((computer) => computer.computerId === thread.agentComputerId);
  return agentComputer?.kind === "local" && agentComputer.status === "offline" ? "waiting_reconnect" : undefined;
}

interface TranscriptInput {
  thread: {
    id: string;
    agentKey: string;
  };
  runs: readonly { run: TranscriptRun }[];
  messages: readonly DokodTranscriptMessage[];
  preparingInputId?: string | null;
  startingRun?: TranscriptRun | null;
  keepProcessingIndicator?: boolean;
  /** Work goes on whose Run is not in the conversation. */
  hiddenWork?: boolean;
  /** The page shows what the open Run waits for; an explicit false holds back a "confirming" that is still brief. */
  runWaits?: boolean;
  showToolCalls?: boolean;
  showReferences?: boolean;
}
function displayOrder(
  left: DokodTranscriptMessage,
  right: DokodTranscriptMessage,
) {
  if (!!left.optimisticPrompt !== !!right.optimisticPrompt) {
    const echo = left.optimisticPrompt ? left : right;
    const saved = left.optimisticPrompt ? right : left;
    // A streamed reply may arrive before the submitted input is acknowledged.
    const beforeReply =
      echo.runId === saved.runId &&
      Number(saved.ordinal) > (echo.transcriptAnchorOrdinal ?? 0);
    return (left === echo) === beforeReply ? -1 : 1;
  }
  const a = Number(left.ordinal),
    b = Number(right.ordinal);
  if (a > 0 && b > 0 && a !== b) return a - b;
  const time = (m: DokodTranscriptMessage) =>
    Number(
      m.clientSubmittedAtUnixMs || m.occurredAtUnixMs || m.createdAtUnixMs || 0,
    );
  const t1 = time(left),
    t2 = time(right);
  return t1 && t2 ? t1 - t2 : 0;
}

function isSortedByDisplayOrder(list: readonly DokodTranscriptMessage[]): boolean {
  for (let i = 1; i < list.length; i += 1) {
    if (displayOrder(list[i - 1]!, list[i]!) > 0) return false;
  }
  return true;
}

const ACTIVE_RUN_STATES = new Set(["pending", "running", "cancel_requested"]);
const RUNNING_ACTIVITY_STATUSES = new Set(["running", "working", "waiting"]);
export function isRunningActivityStatus(status: string | undefined): boolean {
  return status !== undefined && RUNNING_ACTIVITY_STATUSES.has(status);
}

/** Matches AssistantAvatar's `isActiveAssistantWorkActivity`: true whenever the chat avatar animates. */
export function isActiveChatAvatarActivity(
  activity?: ChatAvatarActivity,
): boolean {
  return (
    activity !== undefined &&
    activity !== "idle" &&
    activity !== "done" &&
    activity !== "attention"
  );
}

/**
 * Assistant text messages whose text payload is present but still blank
 * (including streaming placeholders before the first visible token arrives).
 */
export function isBlankAssistantText(message: ConversationMessage): boolean {
  if (
    message.role !== "assistant" ||
    message.kind !== "text" ||
    message.notice ||
    message.bodyTruncated
  ) {
    return false;
  }
  const raw = conversationMessageText(message);
  if (typeof raw === "string") return !raw.trim();
  return message.textBody !== undefined || message.agentItem !== undefined;
}

function projectVisibleMessage(
  message: DokodTranscriptMessage,
  showToolCalls: boolean,
  showReferences: boolean,
): DokodTranscriptMessage | undefined {
  const noticeKind = message.notice?.noticeKind;
  const itemNoticeKind = message.agentItem?.item?.notice?.kind;
  if (
    message.kind === "request_card" ||
    (!showReferences && message.kind === "reference") ||
    noticeKind === "handoff_report" ||
    noticeKind === "subtask_report" ||
    noticeKind === "subtask_question" ||
    noticeKind === "question_answer" ||
    // A request's card displays its result; the continuation only resumes
    // the Agent. A working directory change has no card and stays.
    (noticeKind === "continuation" &&
      message.notice?.continuation?.kind !== "cwd_change") ||
    // Transient transport retries/fallbacks are diagnostic noise, not user-facing transcript rows.
    noticeKind === "transport_retry" ||
    noticeKind === "transport_fallback" ||
    itemNoticeKind === "NOTICE_KIND_RETRYING" ||
    itemNoticeKind === "NOTICE_KIND_FALLBACK" ||
    (!showToolCalls && message.kind === "tool_call") ||
    isBlankAssistantText(message)
  )
    return undefined;
  const value = message.input ?? message.notice?.input;
  if (
    noticeKind === "thread_input" &&
    value?.content?.some(
      (block) =>
        block.inputKind === "handoff_report" ||
        block.inputKind === "subtask_report" ||
        block.inputKind === "subtask_question" ||
        block.inputKind === "question_answer",
    )
  ) {
    const content = value.content.filter(
      (block) =>
        block.inputKind !== "handoff_report" &&
        block.inputKind !== "subtask_report" &&
        block.inputKind !== "subtask_question" &&
        block.inputKind !== "question_answer",
    );
    if (!content.length) return undefined;
    const text = content
      .map((block) => block.text || block.name)
      .filter(Boolean)
      .join("\n\n");
    const visibleInput = { ...value, content, text };
    return {
      ...message,
      input: message.input ? visibleInput : undefined,
      notice: { ...message.notice, text, detail: text, input: visibleInput },
    };
  }
  return message;
}

/** Cache per completed-Run message projection so tail updates reuse projected rows. */
export type CompletedRunCache = WeakMap<
  DokodTranscriptMessage,
  {
    readonly showToolCalls: boolean;
    readonly showReferences: boolean;
    readonly visible: DokodTranscriptMessage | undefined;
  }
>;

export function projectDokodConversation(input: TranscriptInput, cache?: CompletedRunCache) {
  const activeRunIds = new Set<string>();
  const runsById = new Map<string, TranscriptRun>();
  for (const { run } of input.runs) {
    runsById.set(run.id, run);
    if (ACTIVE_RUN_STATES.has(run.state)) activeRunIds.add(run.id);
  }
  if (input.startingRun) {
    runsById.set(input.startingRun.id, input.startingRun);
    if (ACTIVE_RUN_STATES.has(input.startingRun.state)) activeRunIds.add(input.startingRun.id);
  }
  const sourceMessages = isSortedByDisplayOrder(input.messages)
    ? input.messages
    : [...input.messages].sort(displayOrder);
  const showToolCalls = input.showToolCalls !== false;
  const showReferences = input.showReferences === true;
  const messages: DokodTranscriptMessage[] = [];
  const activityMessages: DokodTranscriptMessage[] = [];
  for (const message of sourceMessages) {
    if (message.threadId !== input.thread.id) continue;
    if (message.child) continue;
    const run = runsById.get(message.runId);
    if (
      message.role === "assistant" &&
      message.kind === "text" &&
      !message.child &&
      message.status === "failed"
    ) {
      const text = (conversationMessageText(message) ?? "").trim();
      const runError =
        run && (run.state === "failed" || run.state === "interrupted")
          ? run.errorMessage?.trim()
          : "";
      if ((!text && !message.bodyTruncated) || (runError && text === runError))
        continue;
    }
    if (cache && run?.state === "completed") {
      const cached = cache.get(message);
      let visible: DokodTranscriptMessage | undefined;
      if (cached && cached.showToolCalls === showToolCalls && cached.showReferences === showReferences) {
        visible = cached.visible;
      } else {
        visible = projectVisibleMessage(message, showToolCalls, showReferences);
        cache.set(message, { showToolCalls, showReferences, visible });
      }
      if (visible) messages.push(visible);
      continue;
    }
    if (
      activeRunIds.size > 0 &&
      activeRunIds.has(message.runId) &&
      (message.kind === "tool_call" ||
        (message.kind === "reasoning" &&
          isRunningActivityStatus(message.status)) ||
        (isAssistantCommentary(message) &&
          message.status !== "failed" &&
          message.status !== "canceled" &&
          message.status !== "interrupted"))
    ) {
      activityMessages.push(message);
    }
    const visible = projectVisibleMessage(message, showToolCalls, showReferences);
    if (visible) messages.push(visible);
  }
  return {
    ...input,
    messages,
    activityMessages,
  };
}
export type Transcript = ReturnType<typeof projectDokodConversation>;
