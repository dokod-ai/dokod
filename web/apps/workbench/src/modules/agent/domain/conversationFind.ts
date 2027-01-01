import type { ConversationFindMatch } from "@dokod/sdk";
import {
  copyableMessageText,
  isAssistantCommentary,
  type DokodTranscriptMessage,
} from "../../../shared/chat/conversation";
import { ROUTER_REPLY_REF_KIND } from "../../../shared/chat/messageContextTarget";
import { isSuppressedNativeAssistantText } from "../../../shared/chat/publishedReplySuppression";
import { findTextMatchRanges } from "../../../shared/paintMatches";
import type { ConversationMessage } from "./models";
import { publishedReplyBodyText, type PublishedReply } from "./publishedReplies";

export type { ConversationFindMatch };
export type FindDirection = "older" | "newer";

const MARKS = /[*`]/g;

/** Whether Markdown text contains what the reader typed, as written or with its emphasis and code marks removed. */
export function textContains(text: string, query: string): boolean {
  if (!text || !query) return false;
  return (
    findTextMatchRanges(text, [query]).length > 0 ||
    findTextMatchRanges(text.replace(MARKS, ""), [query]).length > 0
  );
}

export function messageOrdinal(message: ConversationMessage): number {
  const ord = Number(message.ordinal);
  if (ord > 0) return ord;
  const anchor = (message as DokodTranscriptMessage).transcriptAnchorOrdinal;
  return anchor && anchor > 0 ? anchor : Number.MAX_SAFE_INTEGER;
}

function findableLiveText(
  message: ConversationMessage,
  repliesById: ReadonlyMap<string, PublishedReply>,
  suppressedRuns: ReadonlySet<string>,
): string | undefined {
  if (message.child || message.notice || message.semantics?.memorySync) return undefined;
  if (message.kind === "reference" && message.reference?.refKind === ROUTER_REPLY_REF_KIND) {
    const reply = message.reference.refId ? repliesById.get(message.reference.refId) : undefined;
    if (!reply || reply.origin === "native_mirror" || reply.kind === "question" || reply.question) {
      return undefined;
    }
    return publishedReplyBodyText(reply);
  }
  if (message.kind !== "text") return undefined;
  if (message.role === "user") return copyableMessageText(message);
  if (message.role !== "assistant") return undefined;
  if (isAssistantCommentary(message)) return undefined;
  if (isSuppressedNativeAssistantText(message, suppressedRuns)) return undefined;
  return copyableMessageText(message);
}

function isUnindexed(message: ConversationMessage, indexedThroughVersion: number): boolean {
  const version = Number(message.version);
  if (!Number.isFinite(version) || version <= 0) return true;
  if (version > indexedThroughVersion) return true;
  return message.status === "running" || Boolean((message as DokodTranscriptMessage).optimisticPrompt);
}

/**
 * The server's matches completed with loaded messages newer than the text index
 * watermark, oldest first by Thread ordinal and each message once.
 */
export function withLiveMatches(
  found: readonly ConversationFindMatch[],
  live: readonly ConversationMessage[],
  {
    query,
    indexedThroughVersion,
    publishedReplies = [],
    suppressedNativeReplyRunIds = [],
  }: {
    readonly query: string;
    readonly indexedThroughVersion: number;
    readonly publishedReplies?: readonly PublishedReply[];
    readonly suppressedNativeReplyRunIds?: readonly string[];
  },
): ConversationFindMatch[] {
  const repliesById = new Map(publishedReplies.map((reply) => [reply.id, reply]));
  const suppressedRuns = new Set(suppressedNativeReplyRunIds.filter(Boolean));
  const seen = new Set(found.map((match) => match.messageId));
  const added: ConversationFindMatch[] = [];
  for (const message of live) {
    if (seen.has(message.id) || !isUnindexed(message, indexedThroughVersion)) continue;
    const text = findableLiveText(message, repliesById, suppressedRuns);
    if (text && textContains(text, query)) {
      seen.add(message.id);
      added.push({ messageId: message.id, ordinal: messageOrdinal(message) });
    }
  }
  if (added.length === 0) return [...found];
  return [...found, ...added].sort((a, b) => a.ordinal - b.ordinal);
}

/**
 * Where a find starts: the closest match at or above the message the reader is looking at, or else the closest below.
 * Loaded messages are compared by their place on the page and the others by their Thread ordinal.
 */
export function closestMatch(
  matches: readonly ConversationFindMatch[],
  loaded: readonly ConversationMessage[],
  readingId: string | undefined,
): ConversationFindMatch | undefined {
  const places = new Map(loaded.map((message, index) => [message.id, index]));
  const reading = readingId === undefined ? undefined : places.get(readingId);
  if (reading === undefined) return matches.at(-1);
  const readingOrdinal = messageOrdinal(loaded[reading]!);
  return (
    matches.findLast(({ messageId, ordinal }) => {
      const place = places.get(messageId);
      return place === undefined ? ordinal <= readingOrdinal : place <= reading;
    }) ?? matches[0]
  );
}

/** The next match in a direction, going round at either end. */
export function nextMatch(
  matches: readonly ConversationFindMatch[],
  currentId: string,
  direction: FindDirection,
): ConversationFindMatch | undefined {
  if (matches.length === 0) return undefined;
  const current = matches.findIndex((match) => match.messageId === currentId);
  if (current < 0) return matches.at(-1);
  const step = direction === "older" ? -1 : 1;
  return matches[(current + step + matches.length) % matches.length];
}
