import type { ThreadService } from "../../agent/contract";
import {
  CHANNEL_REPLY_PREFIX,
  QUESTION_PREFIX,
  isPersistedAttachmentTargetId,
  matchesMessageContextTarget,
  parseMessageContextTarget,
} from "../../../shared/chat/messageContextTarget";
import type { AgentHandoff, HandoffMessageLocation } from "../../handoffs/contract";
import type { RouterReply } from "../contract";
import { isVisibleAssistantReplyMessage } from "./homeTaskPeek";
import { projectDokodConversation } from "../../../shared/chat/conversation";
import { isSuppressedNativeAssistantText } from "../../../shared/chat/publishedReplySuppression";

export interface ConversationLocateTarget {
  readonly routerConversationId: string;
  readonly messageId?: string;
  readonly runId?: string;
  readonly replyId?: string;
  readonly attachmentId?: string;
  /** Only landing on `attachmentId` itself counts; its reference message is just the way there. */
  readonly attachmentOnly?: boolean;
}

const ATTACHMENT_MOUNT_TIMEOUT_MS = 2_000;

/** The card mounts a few frames after its history window or reply is committed. */
async function waitForAttachment(
  attachment: string,
  locateAttachment: ((id: string) => boolean) | undefined,
  signal: AbortSignal,
): Promise<boolean> {
  if (!locateAttachment) return false;
  const deadline = Date.now() + ATTACHMENT_MOUNT_TIMEOUT_MS;
  while (!signal.aborted) {
    if (locateAttachment(attachment)) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

export function resolveLoadedHandoffMessageLocation(
  handoffs: readonly AgentHandoff[],
  taskThreadId: string,
): HandoffMessageLocation | null {
  let best: AgentHandoff | null = null;
  let bestAt = -1;
  for (const h of handoffs) {
    const loc = h.latestMessageLocation;
    if (h.taskThreadId !== taskThreadId || !loc?.routerConversationId || !loc.messageId) continue;
    const at = Date.parse(h.updatedAt) || 0;
    if (!best || at > bestAt) {
      best = h;
      bestAt = at;
    }
  }
  return best?.latestMessageLocation ?? null;
}

export function directLocateMessageId(anchor: ConversationLocateTarget): string | undefined {
  if (anchor.messageId) return anchor.messageId;
  if (anchor.replyId) {
    return anchor.attachmentId?.startsWith(QUESTION_PREFIX)
      ? anchor.attachmentId
      : `${CHANNEL_REPLY_PREFIX}${anchor.replyId}`;
  }
  if (anchor.attachmentId && isPersistedAttachmentTargetId(anchor.attachmentId)) {
    return anchor.attachmentId;
  }
  return undefined;
}

function targetReplyId(anchor: ConversationLocateTarget): string | undefined {
  if (anchor.replyId) return anchor.replyId;
  const candidate = anchor.messageId || anchor.attachmentId;
  if (!candidate) return undefined;
  const parsed = parseMessageContextTarget(candidate);
  return parsed.kind === "reference" ? parsed.refId : undefined;
}

function targetAttachment(anchor: ConversationLocateTarget): string | undefined {
  if (anchor.attachmentId) return anchor.attachmentId;
  if (anchor.replyId) return `${CHANNEL_REPLY_PREFIX}${anchor.replyId}`;
  if (anchor.messageId && isPersistedAttachmentTargetId(anchor.messageId)) {
    return anchor.messageId;
  }
  return undefined;
}

export function needsTaskConversationReply(
  anchor: ConversationLocateTarget,
  replies: readonly RouterReply[],
  toolSettledRunIds?: readonly string[],
): boolean {
  const replyId = targetReplyId(anchor);
  if (replyId) {
    return !replies.some(reply => reply.id === replyId);
  }
  if (anchor.messageId) return false;
  return !!anchor.runId && !toolSettledRunIds?.includes(anchor.runId) &&
    !replies.some(reply => reply.runId === anchor.runId);
}

export function taskConversationMessageId(
  store: Pick<ThreadService["store"], "messages" | "conversationRuns" | "thread">,
  runId: string,
  replies: readonly RouterReply[],
  suppressedNativeReplyRunIds?: readonly string[],
  exactId?: string,
): string | undefined {
  const suppressed = new Set((suppressedNativeReplyRunIds ?? []).filter(Boolean));
  const { messages } = projectDokodConversation({
    thread: store.thread,
    runs: store.conversationRuns,
    messages: store.messages.filter(msg => !isSuppressedNativeAssistantText(msg, suppressed)),
    showReferences: true,
  });
  let assistant: string | undefined;
  let user: string | undefined;
  const replyById = new Map<string, RouterReply>();
  for (const reply of replies) replyById.set(reply.id, reply);
  for (const msg of messages) {
    if (exactId ? msg.id !== exactId : !runId || msg.runId !== runId) continue;
    if (msg.child || msg.notice ||
        msg.agentItem?.item?.compaction || msg.agentItem?.item?.notice) continue;
    if (msg.kind === "reference") {
      const refKind = msg.reference?.refKind;
      const refId = msg.reference?.refId;
      if (refKind !== "router_reply" || !refId) continue;
      const reply = replyById.get(refId);
      if (reply && reply.origin === "native_mirror") continue;
      if (exactId) return msg.id;
      assistant = msg.id;
      continue;
    }
    if (msg.kind !== "text") continue;
    if (isVisibleAssistantReplyMessage(msg)) assistant = msg.id;
    else if (msg.role === "user") user ??= msg.id;
  }
  return assistant ?? user;
}

export function revealTaskConversationTarget(input: {
  thread: Pick<ThreadService, "store" | "locateMessage" | "revealMessage">;
  anchor: ConversationLocateTarget;
  replies: readonly RouterReply[];
  toolSettledRunIds?: readonly string[];
  suppressedNativeReplyRunIds?: readonly string[];
  locateAttachment?: (id: string) => boolean;
  terms?: readonly string[];
  quote?: import("../../agent/contract").ConversationQuotePayload;
  localOnly?: boolean;
  /** Skips direct MessageContext lookup when falling back to Run-based pagination for legacy replies. */
  skipDirectLocate?: boolean;
  signal: AbortSignal;
}): boolean | Promise<boolean> {
  const { thread, anchor, replies, toolSettledRunIds, suppressedNativeReplyRunIds, locateAttachment, localOnly, skipDirectLocate, signal } = input;
  const suppressedRunIds = suppressedNativeReplyRunIds ?? toolSettledRunIds;
  const attachment = targetAttachment(anchor);
  const directMessageId = skipDirectLocate ? undefined : directLocateMessageId(anchor);

  // 1. Reply row already in the current window -> scroll & highlight once.
  if (attachment && locateAttachment && locateAttachment(attachment)) {
    return true;
  }

  // 2. Server-resolved message_id (dialogue message, kind="reference" anchor, or request_card):
  //    jump directly via MessageContext(around: true) without paginating older().
  //    For kind="reference", ThreadConversation's historyFocus effect performs the single highlight
  //    on the inline ChannelReplyRow once committed.
  if (directMessageId) {
    const parsedDirect = parseMessageContextTarget(directMessageId);
    if (attachment) {
      if (localOnly) return false;
      if (thread.store.messages.some(msg => matchesMessageContextTarget(msg, parsedDirect))) {
        return waitForAttachment(attachment, locateAttachment, signal);
      }
      return thread.locateMessage(directMessageId, undefined, signal).then(found => {
        if (signal.aborted || !found) return false;
        return anchor.attachmentOnly ? waitForAttachment(attachment, locateAttachment, signal) : true;
      });
    }
    if (!thread.store.messages.some(msg => matchesMessageContextTarget(msg, parsedDirect))) {
      if (localOnly) return false;
      return thread.locateMessage(directMessageId, input.terms, signal, input.quote).then(found => {
        if (signal.aborted || !found) return false;
        return Boolean(taskConversationMessageId(thread.store, anchor.runId ?? "", replies, suppressedRunIds, directMessageId));
      });
    }
    if (!taskConversationMessageId(thread.store, anchor.runId ?? "", replies, suppressedRunIds, directMessageId)) {
      return false;
    }
    thread.revealMessage(directMessageId, input.terms, input.quote);
    return true;
  }

  if (anchor.attachmentOnly) return false;

  // 3. Callers that carry a runId (Command Palette search / Inbox backlinks / legacy pre-reference replies).
  const runId = anchor.runId || (anchor.replyId ? replies.find(reply => reply.id === anchor.replyId)?.runId : "") || "";
  if (!runId) return false;
  const target = taskConversationMessageId(thread.store, runId, replies, suppressedRunIds);
  if (!target) return false;
  thread.revealMessage(target, input.terms);
  return true;
}

/**
 * Resolves the opening message ID of a milestone's Task round inside a Task Thread.
 *
 * `taskRunIds` is ordered oldest-first (matching `attributeTaskRuns`). When
 * `allowFallback` is false and `hasMore` is true, waits for older pages whenever
 * the oldest loaded message still belongs to `taskRunIds[0]`, so a mid-run steer
 * cannot be mistaken for the opening user prompt of that round.
 */
export function resolveTaskRoundStartMessageId(
  store: Pick<ThreadService["store"], "messages" | "conversationRuns" | "thread" | "hasMore">,
  taskRunIds: readonly string[],
  options?: { readonly allowFallback?: boolean },
): string | null {
  const orderedRunIds = taskRunIds.filter(Boolean);
  if (orderedRunIds.length === 0) return null;
  const firstRunId = orderedRunIds[0]!;
  const runSet = new Set(orderedRunIds);
  const allowFallback = Boolean(options?.allowFallback);

  let earliestRawOrdinal = Infinity;
  let earliestRawRunId = "";
  let hasAnyMessageForFirstRun = false;
  for (const msg of store.messages) {
    if (msg.runId === firstRunId) hasAnyMessageForFirstRun = true;
    const ord = Number(msg.ordinal);
    if (Number.isFinite(ord) && ord > 0) {
      if (ord < earliestRawOrdinal) {
        earliestRawOrdinal = ord;
        earliestRawRunId = msg.runId || "";
      }
    } else if (!earliestRawRunId && earliestRawOrdinal === Infinity) {
      earliestRawRunId = msg.runId || "";
    }
  }

  const firstRunMayBeClipped = Boolean(store.hasMore && earliestRawRunId === firstRunId);
  if (firstRunMayBeClipped && !allowFallback) {
    return null;
  }

  const { messages } = projectDokodConversation({
    thread: store.thread,
    runs: store.conversationRuns,
    messages: store.messages,
  });

  for (const msg of messages) {
    if (msg.child) continue;
    if (msg.runId === firstRunId && msg.role === "user") {
      return msg.id;
    }
  }

  const canFallback =
    allowFallback ||
    !store.hasMore ||
    (hasAnyMessageForFirstRun && earliestRawRunId !== firstRunId);
  if (!canFallback) return null;

  for (const msg of messages) {
    if (msg.child) continue;
    if (runSet.has(msg.runId) && msg.role === "user") {
      return msg.id;
    }
  }
  for (const msg of messages) {
    if (msg.child) continue;
    if (msg.runId === firstRunId) {
      return msg.id;
    }
  }
  for (const msg of messages) {
    if (msg.child) continue;
    if (runSet.has(msg.runId)) {
      return msg.id;
    }
  }
  return null;
}
