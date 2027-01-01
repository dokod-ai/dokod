import { conversationMessageText, type DokodTranscriptMessage } from "../../../shared/chat/conversation";
import { parseMessageTimestampMs } from "../../../shared/chat/messageTimestamp";
import { extractRenderableInlineChoices } from "../../../shared/chat/inlineChoices";
import { mentionPayloads, type MentionSource } from "./inputMentions";
import {
  extractMessageQuoteIdsFromInput,
  hasMessageQuoteMention,
} from "./messageQuoteMentions";

export const MAX_ACTIVE_INLINE_CHOICE_GROUPS = 10;
export const MAX_UNQUOTED_USER_MESSAGES_AFTER_CHOICES = 8;

const CHANNEL_REPLY_PREFIX = "channel-reply:";
const SETTLED_RUN_STATES = new Set(["completed", "failed", "interrupted", "canceled"]);
const ACTIVE_RUN_STATES = new Set(["pending", "running", "cancel_requested"]);
const RUNNING_WORK_DISPATCH_STATES = new Set(["pending", "running"]);
const SETTLED_TASK_STATUSES = new Set(["completed", "failed", "closed"]);

export interface ChoiceTaskLink {
  readonly threadId: string;
  readonly dispatched?: boolean;
}

export interface ChoiceChannelReplyInput {
  readonly id: string;
  /** Optional raw reply ID when `id` is prefixed (e.g. `"channel-reply:<rawId>"`). */
  readonly rawId?: string;
  readonly runId?: string;
  readonly text: string;
  readonly createdAtMs?: number;
  readonly taskLinks?: readonly ChoiceTaskLink[];
  readonly supersededTaskIds?: ReadonlySet<string>;
  readonly runningTaskIds?: ReadonlySet<string>;
}

export interface ChoicePendingInput {
  readonly id?: string;
  readonly text: string;
  readonly replyTo?: { readonly target?: { readonly messageId?: string } };
  readonly queuedInput?: {
    readonly messageQuotes?: MentionSource["messageQuotes"];
  };
}

export interface ChoiceGuidanceReceiptInput {
  readonly id?: string;
  readonly inputId?: string;
  readonly kind?: string;
  readonly state?: string;
  readonly replyTo?: { readonly target?: { readonly messageId?: string } };
  readonly messageQuotes?: MentionSource["messageQuotes"];
  readonly content?: readonly { readonly type?: string; readonly text?: string }[];
}

export type ChoiceAnswerEvidenceRecord = Readonly<Record<string, readonly string[]>>;

function receiptText(receipt: ChoiceGuidanceReceiptInput): string {
  return (receipt.content ?? [])
    .filter((block) => block.type === "text")
    .map((block) => block.text ?? "")
    .join("\n");
}

function mergeMentions(
  base: ReadonlyMap<string, string> | undefined,
  messageQuotes: MentionSource["messageQuotes"] | undefined,
): ReadonlyMap<string, string> | undefined {
  if (!messageQuotes?.length) return base;
  const local = mentionPayloads([{ messageQuotes }]);
  if (local.size === 0) return base;
  if (!base || base.size === 0) return local;
  const merged = new Map(base);
  for (const [key, value] of local) {
    merged.set(key, value);
  }
  return merged;
}

export { extractDurableChoiceAnswerEntries } from "./durableChoiceAnswers";

export interface ChoiceWorkDispatchInput {
  readonly taskThreadId: string;
  readonly sourceRunId?: string;
  readonly phase?: string;
  readonly taskThreadStatus?: string;
  readonly question?: { readonly pending?: boolean } | null;
  readonly lastRun?: {
    readonly sourceRunId?: string;
    readonly status?: string;
  } | null;
}

export interface ChoiceRunInput {
  readonly run: {
    readonly id: string;
    readonly state: string;
    readonly createdAt?: string;
  };
}

export function hasInteractiveChoices(
  text: string,
  options?: { readonly streaming?: boolean },
): boolean {
  const streaming = Boolean(options?.streaming);
  const { choices } = extractRenderableInlineChoices(text, streaming);
  return choices.length > 0 && !streaming;
}

const CANDIDATE_SLOT_BEFORE_MESSAGE = 0;
const CANDIDATE_SLOT_AT_MESSAGE = 1;
const CANDIDATE_SLOT_AFTER_MESSAGE = 2;

type CandidateSlot =
  | typeof CANDIDATE_SLOT_BEFORE_MESSAGE
  | typeof CANDIDATE_SLOT_AT_MESSAGE
  | typeof CANDIDATE_SLOT_AFTER_MESSAGE;

interface TimelinePosition {
  readonly index: number;
  readonly slot: CandidateSlot;
  readonly atMs?: number;
  readonly runId?: string;
  readonly sequence?: number;
}

interface TaskTimelineEvent {
  readonly ownerId?: string;
  readonly position: TimelinePosition;
}

interface ChoiceMessageCandidate {
  readonly id: string;
  readonly aliasIds: readonly string[];
  readonly position: TimelinePosition;
  readonly unquotedAfter: number;
  readonly reportTaskIds: readonly string[];
  readonly supersededTaskIds?: ReadonlySet<string>;
  readonly runningTaskIds?: ReadonlySet<string>;
}

export function messageTimestampMs(message: DokodTranscriptMessage): number {
  return Number(
    message.occurredAtUnixMs || message.createdAtUnixMs || message.clientSubmittedAtUnixMs || 0,
  );
}

function collectReportTaskIds(links?: readonly ChoiceTaskLink[]): readonly string[] {
  if (!links?.length) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const link of links) {
    if (link.dispatched) continue;
    const threadId = link.threadId?.trim();
    if (!threadId || seen.has(threadId)) continue;
    seen.add(threadId);
    ids.push(threadId);
  }
  return ids;
}

function buildReplyAliasIds(id: string, rawId?: string): readonly string[] {
  const aliases = [id];
  const trimmedRaw = rawId?.trim();
  if (trimmedRaw && trimmedRaw !== id) {
    aliases.push(trimmedRaw);
  }
  if (id.startsWith(CHANNEL_REPLY_PREFIX)) {
    const stripped = id.slice(CHANNEL_REPLY_PREFIX.length).trim();
    if (stripped && !aliases.includes(stripped)) {
      aliases.push(stripped);
    }
  }
  return aliases;
}

function compareTimelinePositions(
  a: TimelinePosition,
  b: TimelinePosition,
  runOrderById: ReadonlyMap<string, number>,
): number {
  if (a.runId && b.runId) {
    const orderA = runOrderById.get(a.runId);
    const orderB = runOrderById.get(b.runId);
    if (orderA !== undefined && orderB !== undefined && orderA !== orderB) {
      return orderA - orderB;
    }
  }
  if (a.index !== b.index) return a.index - b.index;
  if (a.slot !== b.slot) return a.slot - b.slot;
  if (a.atMs !== undefined && b.atMs !== undefined && a.atMs !== b.atMs) {
    return a.atMs - b.atMs;
  }
  return 0;
}

function compareChoiceCandidates(
  a: ChoiceMessageCandidate,
  b: ChoiceMessageCandidate,
  runOrderById: ReadonlyMap<string, number>,
): number {
  const base = compareTimelinePositions(a.position, b.position, runOrderById);
  if (base !== 0) return base;
  return (
    (a.position.atMs ?? Number.MAX_SAFE_INTEGER) -
      (b.position.atMs ?? Number.MAX_SAFE_INTEGER) ||
    (a.position.sequence ?? 0) - (b.position.sequence ?? 0)
  );
}

function isReportEventAfterCandidate(
  event: TaskTimelineEvent,
  candidate: ChoiceMessageCandidate,
  runOrderById: ReadonlyMap<string, number>,
): boolean {
  if (event.ownerId && event.ownerId === candidate.id) return false;
  const cmp = compareTimelinePositions(event.position, candidate.position, runOrderById);
  if (cmp !== 0) return cmp > 0;
  if (event.position.sequence !== undefined && candidate.position.sequence !== undefined) {
    return event.position.sequence > candidate.position.sequence;
  }
  return false;
}

function isDispatchEventAfterCandidate(
  event: TaskTimelineEvent,
  candidate: ChoiceMessageCandidate,
  runOrderById: ReadonlyMap<string, number>,
): boolean {
  if (event.ownerId && event.ownerId === candidate.id) return false;
  if (
    event.position.runId &&
    candidate.position.runId &&
    event.position.runId === candidate.position.runId
  ) {
    return false;
  }
  return compareTimelinePositions(event.position, candidate.position, runOrderById) > 0;
}

/**
 * Task statuses as choice dismissal reads them: a task counts as `waiting` while a
 * question of it is unanswered, even if its current turn is working, so the
 * question's options stay selectable.
 */
export function choiceTaskStatuses(
  taskStatuses: ReadonlyMap<string, string>,
  resumedTaskIds: ReadonlySet<string>,
): ReadonlyMap<string, string> {
  if (resumedTaskIds.size === 0) return taskStatuses;
  const next = new Map(taskStatuses);
  for (const id of resumedTaskIds) {
    if (next.get(id) === "running") next.set(id, "waiting");
  }
  return next;
}

export function resolveDismissedChoiceMessageIds(
  input: Parameters<typeof resolveChoiceGroups>[0],
): ReadonlySet<string> {
  return resolveChoiceGroups(input).dismissed;
}

/** Splits the replies offering choices into those still open, earliest first, and those already dismissed. */
export function resolveChoiceGroups({
  messages,
  runs = [],
  channelReplies = [],
  pendingInputs = [],
  queuedInputs = [],
  guidanceReceipts = [],
  answeredEvidence,
  mentions,
  messageTaskLinksByMessageId,
  taskStatuses,
  dispatchThreadsByRun,
  workDispatches = [],
  isRouterConversation = false,
  maxActiveGroups = MAX_ACTIVE_INLINE_CHOICE_GROUPS,
  maxUnquotedUserMessagesAfter = MAX_UNQUOTED_USER_MESSAGES_AFTER_CHOICES,
}: {
  readonly messages: readonly DokodTranscriptMessage[];
  readonly runs?: readonly ChoiceRunInput[];
  readonly channelReplies?: readonly ChoiceChannelReplyInput[];
  readonly pendingInputs?: readonly ChoicePendingInput[];
  readonly queuedInputs?: readonly ChoicePendingInput[];
  readonly guidanceReceipts?: readonly ChoiceGuidanceReceiptInput[];
  readonly answeredEvidence?: ChoiceAnswerEvidenceRecord;
  readonly mentions?: ReadonlyMap<string, string>;
  readonly messageTaskLinksByMessageId?: ReadonlyMap<
    string,
    readonly ChoiceTaskLink[] | { readonly taskLinks: readonly ChoiceTaskLink[] }
  >;
  readonly taskStatuses?: ReadonlyMap<string, string>;
  readonly dispatchThreadsByRun?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly workDispatches?: readonly ChoiceWorkDispatchInput[];
  /** Main/Router conversations disable 8/10 count-based eviction and dismiss only on explicit answer or stale linked task. */
  readonly isRouterConversation?: boolean;
  readonly maxActiveGroups?: number;
  readonly maxUnquotedUserMessagesAfter?: number;
}): { readonly open: readonly string[]; readonly dismissed: ReadonlySet<string> } {
  const answeredIds = new Set<string>();
  if (answeredEvidence) {
    for (const targetId of Object.keys(answeredEvidence)) {
      const trimmed = targetId.trim();
      if (trimmed) answeredIds.add(trimmed);
    }
  }
  const recordInputAndIsUnquoted = (
    text: string,
    replyToMessageId?: string,
    messageQuotes?: MentionSource["messageQuotes"],
  ) => {
    const combinedMentions = mergeMentions(mentions, messageQuotes);
    const quotedIds = extractMessageQuoteIdsFromInput(text, combinedMentions);
    for (const id of quotedIds) answeredIds.add(id);
    let hasStructuredQuote = false;
    for (const quote of messageQuotes ?? []) {
      const targetId = quote.messageId?.trim();
      if (!targetId) continue;
      answeredIds.add(targetId);
      hasStructuredQuote = true;
    }
    const trimmedReplyTarget = replyToMessageId?.trim();
    if (trimmedReplyTarget) answeredIds.add(trimmedReplyTarget);
    return (
      quotedIds.length === 0 &&
      !hasStructuredQuote &&
      !trimmedReplyTarget &&
      !hasMessageQuoteMention(text)
    );
  };

  const settledRunIds = new Set<string>();
  const activeRunIds = new Set<string>();
  const runOrderById = new Map<string, number>();
  const runCreatedAtMsById = new Map<string, number>();
  runs.forEach(({ run }, idx) => {
    runOrderById.set(run.id, idx);
    if (SETTLED_RUN_STATES.has(run.state)) settledRunIds.add(run.id);
    if (ACTIVE_RUN_STATES.has(run.state)) activeRunIds.add(run.id);
    const createdAtMs = parseMessageTimestampMs(run.createdAt);
    if (createdAtMs > 0) runCreatedAtMsById.set(run.id, createdAtMs);
  });

  const runLastIndex = new Map<string, number>();
  const representedInputIds = new Set<string>();
  const messageTimestamps = messages.map((message, index) => {
    if (message.runId) runLastIndex.set(message.runId, index);
    if (message.role === "user" && !message.child?.agentSessionId && message.status !== "failed") {
      const submitId = (message.input ?? message.notice?.input)?.inputId;
      if (submitId) representedInputIds.add(submitId);
    }
    return messageTimestampMs(message);
  });

  const resolveTaskLinksForMessage = (messageId: string): readonly ChoiceTaskLink[] | undefined => {
    const entry = messageTaskLinksByMessageId?.get(messageId);
    if (!entry) return undefined;
    return Array.isArray(entry) ? entry : (entry as { readonly taskLinks: readonly ChoiceTaskLink[] }).taskLinks;
  };

  const findFirstMessageIndexAfterRunOrder = (order: number): number => {
    for (let i = 0; i < messages.length; i += 1) {
      const msgRunId = messages[i]?.runId;
      if (!msgRunId) continue;
      const msgRunOrder = runOrderById.get(msgRunId);
      if (msgRunOrder !== undefined && msgRunOrder > order) return i;
    }
    return -1;
  };

  const resolveRunPosition = (runId: string): TimelinePosition | null => {
    const anchoredIdx = runLastIndex.get(runId);
    if (anchoredIdx !== undefined) {
      const atMs =
        parseMessageTimestampMs(messageTimestamps[anchoredIdx]) ||
        runCreatedAtMsById.get(runId);
      return {
        index: anchoredIdx,
        slot: CANDIDATE_SLOT_AFTER_MESSAGE,
        atMs,
        runId,
      };
    }
    const runOrder = runOrderById.get(runId);
    if (runOrder === undefined) return null;
    const atMs = runCreatedAtMsById.get(runId);
    const nextByOrder = findFirstMessageIndexAfterRunOrder(runOrder);
    if (nextByOrder >= 0) {
      return {
        index: nextByOrder,
        slot: CANDIDATE_SLOT_BEFORE_MESSAGE,
        atMs,
        runId,
      };
    }
    if (atMs !== undefined) {
      const nextByTime = messageTimestamps.findIndex((time) => time > atMs);
      return {
        index: nextByTime < 0 ? messages.length : nextByTime,
        slot: CANDIDATE_SLOT_BEFORE_MESSAGE,
        atMs,
        runId,
      };
    }
    return {
      index: messages.length,
      slot: activeRunIds.has(runId)
        ? CANDIDATE_SLOT_AFTER_MESSAGE
        : CANDIDATE_SLOT_BEFORE_MESSAGE,
      runId,
    };
  };

  let trailingUnquotedCount = 0;
  const recordPendingInput = (input: ChoicePendingInput) => {
    const alreadyRepresented = Boolean(input.id && representedInputIds.has(input.id));
    if (input.id) representedInputIds.add(input.id);
    const unquoted = recordInputAndIsUnquoted(
      input.text,
      input.replyTo?.target?.messageId,
      input.queuedInput?.messageQuotes,
    );
    if (!alreadyRepresented && unquoted) {
      trailingUnquotedCount += 1;
    }
  };
  for (const input of pendingInputs) recordPendingInput(input);
  for (const input of queuedInputs) recordPendingInput(input);
  for (const receipt of guidanceReceipts) {
    if (receipt.kind !== "steer_run" || receipt.state !== "pending") continue;
    const id = receipt.inputId?.trim();
    const alreadyRepresented = Boolean(id && representedInputIds.has(id));
    if (id) representedInputIds.add(id);
    const unquoted = recordInputAndIsUnquoted(
      receiptText(receipt),
      receipt.replyTo?.target?.messageId,
      receipt.messageQuotes,
    );
    if (!alreadyRepresented && unquoted) {
      trailingUnquotedCount += 1;
    }
  }

  const reportEventsByTaskId = new Map<string, TaskTimelineEvent[]>();
  const dispatchEventsByTaskId = new Map<string, TaskTimelineEvent[]>();
  const recordTaskEvent = (
    target: Map<string, TaskTimelineEvent[]>,
    taskId: string,
    event: TaskTimelineEvent,
  ) => {
    const trimmed = taskId.trim();
    if (!trimmed) return;
    let list = target.get(trimmed);
    if (!list) {
      list = [];
      target.set(trimmed, list);
    }
    list.push(event);
  };

  const candidates: ChoiceMessageCandidate[] = [];
  const routerReplyIndexByRawId = new Map<string, number>();
  const unquotedUserTimestamps: number[] = [];
  const unquotedAfterIndex: number[] = [];
  const unquotedFromIndex: number[] = [];
  let unquotedAfter = trailingUnquotedCount;
  let timelineSequence = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    unquotedAfterIndex[index] = unquotedAfter;
    if (
      message.kind === "reference" &&
      message.reference?.refKind === "router_reply" &&
      message.reference.refId
    ) {
      routerReplyIndexByRawId.set(message.reference.refId, index);
    }
    if (message.child?.agentSessionId) {
      unquotedFromIndex[index] = unquotedAfter;
      continue;
    }
    if (message.role === "user" && message.status !== "failed") {
      const inputRecord = message.input ?? message.notice?.input;
      if (
        recordInputAndIsUnquoted(
          conversationMessageText(message) ?? "",
          inputRecord?.replyTo?.target?.messageId,
          inputRecord?.messageQuotes,
        )
      ) {
        unquotedAfter += 1;
        const atMs = messageTimestamps[index]!;
        if (Number.isFinite(atMs) && atMs > 0) unquotedUserTimestamps.push(atMs);
      }
    } else if (message.role === "assistant" && !message.notice && message.kind === "text") {
      const position: TimelinePosition = {
        index,
        slot: CANDIDATE_SLOT_AT_MESSAGE,
        atMs: parseMessageTimestampMs(messageTimestamps[index]) || undefined,
        runId: message.runId || undefined,
      };
      const taskLinks = resolveTaskLinksForMessage(message.id);
      if (taskLinks?.length) {
        for (const link of taskLinks) {
          recordTaskEvent(
            link.dispatched ? dispatchEventsByTaskId : reportEventsByTaskId,
            link.threadId,
            { ownerId: message.id, position },
          );
        }
      }
      if (
        !message.bodyTruncated &&
        hasInteractiveChoices(conversationMessageText(message) ?? "", {
          streaming:
            message.status === "running" && !settledRunIds.has(message.runId),
        })
      ) {
        candidates.push({
          id: message.id,
          aliasIds: [message.id],
          position,
          unquotedAfter,
          reportTaskIds: collectReportTaskIds(taskLinks),
        });
      }
    }
    unquotedFromIndex[index] = unquotedAfter;
  }

  for (const reply of channelReplies) {
    const sequence = ++timelineSequence;
    const refIndex = reply.rawId ? routerReplyIndexByRawId.get(reply.rawId) : undefined;
    const anchorIndex = reply.runId ? runLastIndex.get(reply.runId) : undefined;
    const atMs = parseMessageTimestampMs(reply.createdAtMs) || undefined;
    let position: TimelinePosition;
    let replyUnquotedAfter: number;
    if (refIndex !== undefined) {
      position = {
        index: refIndex,
        slot: CANDIDATE_SLOT_AT_MESSAGE,
        atMs,
        runId: reply.runId || undefined,
        sequence,
      };
      replyUnquotedAfter = unquotedAfterIndex[refIndex]!;
    } else if (anchorIndex !== undefined) {
      position = {
        index: anchorIndex,
        slot: CANDIDATE_SLOT_AFTER_MESSAGE,
        atMs,
        runId: reply.runId || undefined,
        sequence,
      };
      replyUnquotedAfter = unquotedAfterIndex[anchorIndex]!;
    } else {
      const replyRunOrder = reply.runId ? runOrderById.get(reply.runId) : undefined;
      const nextByOrder =
        replyRunOrder !== undefined ? findFirstMessageIndexAfterRunOrder(replyRunOrder) : -1;
      const nextByTime =
        atMs === undefined ? -1 : messageTimestamps.findIndex((time) => time > atMs);
      const nextIndex = nextByOrder >= 0 ? nextByOrder : nextByTime;
      replyUnquotedAfter = trailingUnquotedCount;
      if (atMs !== undefined) {
        for (const time of unquotedUserTimestamps) {
          if (time > atMs) replyUnquotedAfter += 1;
        }
      } else if (nextIndex >= 0 && nextIndex < unquotedFromIndex.length) {
        replyUnquotedAfter = unquotedFromIndex[nextIndex]!;
      }
      position = {
        index: nextIndex < 0 ? messages.length : nextIndex,
        slot: CANDIDATE_SLOT_BEFORE_MESSAGE,
        atMs,
        runId: reply.runId || undefined,
        sequence,
      };
    }

    if (reply.taskLinks?.length) {
      for (const link of reply.taskLinks) {
        recordTaskEvent(
          link.dispatched ? dispatchEventsByTaskId : reportEventsByTaskId,
          link.threadId,
          { ownerId: reply.id, position },
        );
      }
    }

    if (!hasInteractiveChoices(reply.text)) continue;
    candidates.push({
      id: reply.id,
      aliasIds: buildReplyAliasIds(reply.id, reply.rawId),
      position,
      unquotedAfter: replyUnquotedAfter,
      reportTaskIds: collectReportTaskIds(reply.taskLinks),
      supersededTaskIds: reply.supersededTaskIds,
      runningTaskIds: reply.runningTaskIds,
    });
  }

  if (dispatchThreadsByRun) {
    for (const [runId, threadIds] of dispatchThreadsByRun) {
      const position = resolveRunPosition(runId);
      if (!position) continue;
      for (const threadId of threadIds) {
        recordTaskEvent(dispatchEventsByTaskId, threadId, { position });
      }
    }
  }

  const runningWorkDispatchTaskIds = new Set<string>();
  for (const dispatch of workDispatches) {
    const taskId = dispatch.taskThreadId?.trim();
    if (!taskId || dispatch.taskThreadStatus === "deleted") continue;
    const candidateRunIds = [dispatch.sourceRunId, dispatch.lastRun?.sourceRunId];
    for (const runId of candidateRunIds) {
      if (!runId) continue;
      const position = resolveRunPosition(runId);
      if (!position) continue;
      recordTaskEvent(dispatchEventsByTaskId, taskId, { position });
    }
    const isDispatchRunning =
      dispatch.taskThreadStatus !== "closed" &&
      !dispatch.question?.pending &&
      (RUNNING_WORK_DISPATCH_STATES.has(dispatch.phase ?? "") ||
        RUNNING_WORK_DISPATCH_STATES.has(dispatch.lastRun?.status ?? ""));
    if (isDispatchRunning) {
      runningWorkDispatchTaskIds.add(taskId);
    }
  }

  const isCandidateAnswered = (candidate: ChoiceMessageCandidate): boolean => {
    for (const alias of candidate.aliasIds) {
      if (answeredIds.has(alias)) return true;
    }
    return false;
  };

  const isCandidateTaskStale = (candidate: ChoiceMessageCandidate): boolean => {
    if (candidate.reportTaskIds.length === 0) return false;
    for (const taskId of candidate.reportTaskIds) {
      const knownStatus = taskStatuses?.get(taskId);
      if (knownStatus === "running") return true;
      if (knownStatus === undefined && runningWorkDispatchTaskIds.has(taskId)) return true;
      if (
        candidate.runningTaskIds?.has(taskId) &&
        knownStatus !== "waiting" &&
        !SETTLED_TASK_STATUSES.has(knownStatus ?? "") &&
        !(candidate.position.runId && activeRunIds.has(candidate.position.runId) && knownStatus === undefined)
      ) {
        return true;
      }
      if (candidate.supersededTaskIds?.has(taskId)) return true;
      const reportEvents = reportEventsByTaskId.get(taskId);
      if (reportEvents) {
        for (const event of reportEvents) {
          if (isReportEventAfterCandidate(event, candidate, runOrderById)) return true;
        }
      }
      const dispatchEvents = dispatchEventsByTaskId.get(taskId);
      if (dispatchEvents) {
        for (const event of dispatchEvents) {
          if (isDispatchEventAfterCandidate(event, candidate, runOrderById)) return true;
        }
      }
    }
    return false;
  };

  candidates.sort((a, b) => compareChoiceCandidates(a, b, runOrderById));
  const dismissed = new Set<string>();
  const open: string[] = [];
  const enforceCountLimits = !isRouterConversation;
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const candidate = candidates[index]!;
    if (
      isCandidateAnswered(candidate) ||
      isCandidateTaskStale(candidate) ||
      (enforceCountLimits &&
        (candidate.unquotedAfter > maxUnquotedUserMessagesAfter ||
          open.length >= maxActiveGroups))
    ) {
      dismissed.add(candidate.id);
    } else {
      open.push(candidate.id);
    }
  }
  return { open: open.reverse(), dismissed };
}
