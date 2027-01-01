import type { DokodTranscriptMessage } from "../../../shared/chat/conversation";
import { normalizeMessageOrdinal, type ThreadReadWaterState } from "../../../shared/chat/threadReadPosition";
import { messageTimestampMs } from "./inlineChoiceDismissal";

export interface UnseenChoiceChannelReply {
  readonly id: string;
  readonly rawId?: string;
  readonly runId?: string;
  readonly createdAtMs?: number;
}

export interface UnseenChoicePosition {
  readonly id: string;
  /** Index in `messages` where this choice sits (or `messages.length` at the tail). */
  readonly index: number;
  /** -1 before the indexed message, 0 on the message itself, 1 after it. */
  readonly slot: -1 | 0 | 1;
}

/** How far the reader had read when the conversation's authoritative snapshot opened. */
export interface OpenedReadPosition {
  readonly firstVisit: boolean;
  readonly lastReadOrdinal: number;
  readonly readOrdinalsAbove: readonly number[];
  /** Max timestamp of loaded messages at or below `lastReadOrdinal` (0 when none are loaded). */
  readonly readThroughMs: number;
  /** Channel replies already present on a first visit; counted as read regardless of clock skew. */
  readonly initialChannelReplyIds: ReadonlySet<string>;
}

const EMPTY_IDS: ReadonlySet<string> = new Set();

function isOrdinalUnread(ordinal: number, opened: OpenedReadPosition): boolean {
  return ordinal > opened.lastReadOrdinal && !opened.readOrdinalsAbove.includes(ordinal);
}

/**
 * Captures the read boundary on opening a conversation.
 *
 * Without a stored position (first visit), settled messages and already-loaded channel replies count as read;
 * replies still streaming at open time stay outside the boundary so their choices are tracked once finished.
 */
export function captureOpenedReadPosition(
  messages: readonly DokodTranscriptMessage[],
  channelReplies: readonly UnseenChoiceChannelReply[],
  read: ThreadReadWaterState | null | undefined,
  rawMessages: readonly DokodTranscriptMessage[] = messages,
): OpenedReadPosition {
  const firstVisit = !read;
  let lastReadOrdinal = read ? read.lastReadOrdinal : 0;
  if (firstVisit) {
    let minRunningOrdinal = Infinity;
    for (const message of rawMessages) {
      if (message.status !== "running") continue;
      const ordinal = normalizeMessageOrdinal(message.ordinal);
      if (ordinal > 0 && ordinal < minRunningOrdinal) minRunningOrdinal = ordinal;
    }
    for (const message of messages) {
      if (message.status === "running") continue;
      const ordinal = normalizeMessageOrdinal(message.ordinal);
      if (ordinal > 0 && ordinal < minRunningOrdinal) {
        lastReadOrdinal = Math.max(lastReadOrdinal, ordinal);
      }
    }
  }
  let readThroughMs = 0;
  if (!firstVisit && lastReadOrdinal > 0) {
    for (const message of rawMessages) {
      const ordinal = normalizeMessageOrdinal(message.ordinal);
      if (ordinal <= 0 || ordinal > lastReadOrdinal) continue;
      const atMs = messageTimestampMs(message);
      if (atMs > 0) readThroughMs = Math.max(readThroughMs, atMs);
    }
  }
  return {
    firstVisit,
    lastReadOrdinal,
    readOrdinalsAbove: read?.readOrdinalsAbove ?? [],
    readThroughMs,
    initialChannelReplyIds:
      firstVisit && channelReplies.length > 0
        ? new Set(channelReplies.map((reply) => reply.id))
        : EMPTY_IDS,
  };
}

function resolveChannelReplyDisplayPosition(
  reply: UnseenChoiceChannelReply,
  messageCount: number,
  runLastIndex: ReadonlyMap<string, number>,
  messageTimestamps: readonly number[],
  routerReplyIndexByRawId?: ReadonlyMap<string, number>,
): { readonly index: number; readonly slot: -1 | 0 | 1 } {
  const refIndex = reply.rawId ? routerReplyIndexByRawId?.get(reply.rawId) : undefined;
  if (refIndex !== undefined) {
    return { index: refIndex, slot: 0 };
  }
  const anchorIndex = reply.runId ? runLastIndex.get(reply.runId) : undefined;
  if (anchorIndex !== undefined) {
    return { index: anchorIndex, slot: 1 };
  }
  const atMs = reply.createdAtMs && reply.createdAtMs > 0 ? reply.createdAtMs : 0;
  const nextIndex = atMs > 0 ? messageTimestamps.findIndex((ts) => ts > atMs) : -1;
  return nextIndex >= 0
    ? { index: nextIndex, slot: -1 }
    : { index: messageCount, slot: 1 };
}

/** Resolves a viewport scroll anchor (message or channel reply) into the same (index, slot) space as unseen choices. */
export function resolveAnchorChoicePosition(
  anchorId: string,
  messages: readonly DokodTranscriptMessage[],
  channelReplies: readonly UnseenChoiceChannelReply[],
): { readonly index: number; readonly slot: -1 | 0 | 1 } | null {
  const msgIdx = messages.findIndex((msg) => msg.id === anchorId);
  if (msgIdx >= 0) return { index: msgIdx, slot: 0 };
  const reply = channelReplies.find((item) => item.id === anchorId);
  if (!reply) return null;
  const runLastIndex = new Map<string, number>();
  const routerReplyIndexByRawId = new Map<string, number>();
  const messageTimestamps: number[] = new Array(messages.length);
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i]!;
    messageTimestamps[i] = messageTimestampMs(message);
    if (message.runId) runLastIndex.set(message.runId, i);
    if (
      message.kind === "reference" &&
      message.reference?.refKind === "router_reply" &&
      message.reference.refId
    ) {
      routerReplyIndexByRawId.set(message.reference.refId, i);
    }
  }
  return resolveChannelReplyDisplayPosition(
    reply,
    messages.length,
    runLastIndex,
    messageTimestamps,
    routerReplyIndexByRawId,
  );
}

/**
 * Open choices from replies unread on opening or arriving since, minus those seen,
 * ordered by their actual display position in the conversation (top to bottom).
 */
export function resolveUnseenChoices(input: {
  readonly openChoiceIds: readonly string[];
  readonly opened: OpenedReadPosition;
  readonly messages: readonly DokodTranscriptMessage[];
  /** Unfiltered transcript messages (still containing `router_reply` references stripped from `messages`). */
  readonly rawMessages?: readonly DokodTranscriptMessage[];
  readonly channelReplies: readonly UnseenChoiceChannelReply[];
  readonly seenIds: ReadonlySet<string>;
}): readonly UnseenChoicePosition[] {
  const { openChoiceIds, opened, messages, channelReplies, seenIds } = input;
  const rawMessages = input.rawMessages ?? messages;
  const openWaiting = new Set<string>();
  for (const id of openChoiceIds) {
    if (!seenIds.has(id)) openWaiting.add(id);
  }
  if (openWaiting.size === 0) return [];

  const runMaxOrdinal = new Map<string, number>();
  const routerReplyOrdinalByRawId = new Map<string, number>();
  for (const message of rawMessages) {
    const ordinal = normalizeMessageOrdinal(message.ordinal);
    if (ordinal <= 0) continue;
    if (message.runId) {
      runMaxOrdinal.set(message.runId, Math.max(runMaxOrdinal.get(message.runId) ?? 0, ordinal));
    }
    if (
      message.kind === "reference" &&
      message.reference?.refKind === "router_reply" &&
      message.reference.refId
    ) {
      routerReplyOrdinalByRawId.set(message.reference.refId, ordinal);
    }
  }

  const runLastIndex = new Map<string, number>();
  const routerReplyIndexByRawId = new Map<string, number>();
  const messageTimestamps: number[] = new Array(messages.length);
  const candidates: (UnseenChoicePosition & { readonly seq: number })[] = [];

  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i]!;
    const ordinal = normalizeMessageOrdinal(message.ordinal);
    messageTimestamps[i] = messageTimestampMs(message);
    if (
      message.kind === "reference" &&
      message.reference?.refKind === "router_reply" &&
      message.reference.refId
    ) {
      routerReplyIndexByRawId.set(message.reference.refId, i);
    }
    if (message.runId) {
      runLastIndex.set(message.runId, i);
      if (ordinal > 0) {
        runMaxOrdinal.set(message.runId, Math.max(runMaxOrdinal.get(message.runId) ?? 0, ordinal));
      }
    }
    if (openWaiting.has(message.id) && isOrdinalUnread(ordinal, opened)) {
      candidates.push({ id: message.id, index: i, slot: 0, seq: i });
    }
  }

  for (let j = 0; j < channelReplies.length; j += 1) {
    const reply = channelReplies[j]!;
    if (!openWaiting.has(reply.id)) continue;

    let unread: boolean;
    const refOrdinal = reply.rawId ? routerReplyOrdinalByRawId.get(reply.rawId) : undefined;
    if (opened.firstVisit && opened.initialChannelReplyIds.has(reply.id)) {
      unread = false;
    } else if (refOrdinal !== undefined) {
      unread = isOrdinalUnread(refOrdinal, opened);
    } else if (opened.firstVisit) {
      unread = true;
    } else {
      const linkedOrdinal = reply.runId ? runMaxOrdinal.get(reply.runId) : undefined;
      if (linkedOrdinal !== undefined) {
        unread = isOrdinalUnread(linkedOrdinal, opened);
      } else if (opened.readThroughMs > 0) {
        unread = (reply.createdAtMs ?? 0) > opened.readThroughMs;
      } else {
        // No loaded message is at or below lastReadOrdinal (e.g. empty on open or page sits entirely above it).
        unread = true;
      }
    }
    if (!unread) continue;

    // Mirror ConversationMessages placement so "earliest" matches the screen top-to-bottom.
    const pos = resolveChannelReplyDisplayPosition(
      reply,
      messages.length,
      runLastIndex,
      messageTimestamps,
      routerReplyIndexByRawId,
    );
    candidates.push({ id: reply.id, index: pos.index, slot: pos.slot, seq: j });
  }

  candidates.sort((a, b) => a.index - b.index || a.slot - b.slot || a.seq - b.seq);
  return candidates.map(({ id, index, slot }) => ({ id, index, slot }));
}
