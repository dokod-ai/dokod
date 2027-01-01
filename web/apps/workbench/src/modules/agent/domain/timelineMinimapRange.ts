import { conversationMessageText } from "../../../shared/chat/conversation";
import { parseMessageTimestampMs } from "../../../shared/chat/messageTimestamp";
import type { ConversationMessage } from "../contract";
import { publishedReplyBodyText, validReplyAttachmentId, type PublishedReply } from "./publishedReplies";
import { parseDokodArtifactMention } from "./runDeliverables";
import type { ConversationTaskTrace } from "./taskContext";

export interface TimelineMinimapStructureItem {
  readonly id: string;
  readonly msgIndex: number;
}

export type TimelineMinimapTickSemantic = "normal" | "media";

export interface TimelineMinimapCausalContext {
  readonly taskTrace?: Pick<ConversationTaskTrace, "byMessageId" | "taskIdsByMessageId">;
  readonly channelReplies?: readonly PublishedReply[];
  readonly unreadMessageIds?: ReadonlySet<string>;
}

export interface TimelineMinimapTickMeta {
  readonly createdAtMs: number;
  readonly hasUnread: boolean;
  readonly imageCount: number;
  readonly fileCount: number;
  readonly taskCount: number;
  readonly taskThreadId?: string;
  readonly taskTitle?: string;
  readonly semanticKind: TimelineMinimapTickSemantic;
}

export type TimelineMinimapImageSource =
  | {
      readonly key: string;
      readonly kind: "attachment";
      readonly attachmentId: string;
      readonly alt: string;
    }
  | {
      readonly key: string;
      readonly kind: "url";
      readonly url: string;
      readonly alt: string;
    };

export interface TranscriptRowRect {
  readonly top: number;
  readonly bottom: number;
  readonly height: number;
}

export interface VisibleTranscriptRowRange {
  readonly visibleStart: number | null;
  readonly visibleEnd: number | null;
  readonly currentStart: number | null;
  readonly currentEnd: number | null;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)(?:[?#]|$)/i;
const NON_IMAGE_MEDIA_EXT_RE =
  /\.(mp4|m4v|mov|webm|ogv|mp3|wav|ogg|m4a|aac|flac|opus|html?|pdf|csv|txt|md|json|zip)(?:[?#]|$)/i;
const FENCED_CODE_BLOCK_RE =
  /(^|\n)[ \t]{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]{0,3}\2[ \t]*(?=\n|$)|$)/gu;
const INLINE_CODE_SPAN_RE = /(`+)[\s\S]*?\1/gu;
const MARKDOWN_IMAGE_RE = /!\[[^\]]*\]\(([^)\s]+)\)/g;
const MARKDOWN_IMAGE_CAPTURE_RE =
  /!\[([^\]]*)\]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/gu;
const ARTIFACT_MENTION_RE = /mention:\/\/(?:artifact|drive-item)\/[^\s<>()"'`]+/gi;

function stripCodeForImageScan(markdown: string): string {
  return markdown.replace(FENCED_CODE_BLOCK_RE, "\n").replace(INLINE_CODE_SPAN_RE, " ");
}

function isImageMedia(mimeType?: string, name?: string): boolean {
  if (mimeType && mimeType.toLocaleLowerCase().startsWith("image/")) return true;
  if (name && IMAGE_EXT_RE.test(name.trim())) return true;
  return false;
}

// The same finalized message can appear in many overlapping tick windows.
// Replacements (including hydration) get a new immutable snapshot identity.
const settledMedia = new WeakMap<ConversationMessage, { images: number; files: number }>();

function messageMedia(message: ConversationMessage) {
  const cached = settledMedia.get(message);
  if (cached) return cached;
  const counts = countMessageMedia(message, conversationMessageText(message.preview?.store.current ?? message) ?? "");
  if (message.status === "completed") settledMedia.set(message, counts);
  return counts;
}

function countMessageMedia(
  message: ConversationMessage | undefined,
  rawText: string,
): { images: number; files: number } {
  let images = 0;
  let files = 0;
  const blocks = message?.input?.content ?? message?.notice?.input?.content ?? [];
  for (const block of blocks) {
    if (block.type === "image") {
      images += 1;
    } else if (block.type === "attachment" || block.attachmentId) {
      if (isImageMedia(block.mimeType, block.name)) images += 1;
      else files += 1;
    }
  }
  if (rawText) {
    for (const _ of rawText.matchAll(MARKDOWN_IMAGE_RE)) images += 1;
    const withoutMarkdownImages = rawText.replace(MARKDOWN_IMAGE_CAPTURE_RE, " ");
    for (const _ of withoutMarkdownImages.matchAll(ARTIFACT_MENTION_RE)) files += 1;
  }
  return { images, files };
}

function collectImageSourcesFromMessage(
  message: ConversationMessage | undefined,
  rawText: string,
  seen: Set<string>,
  out: TimelineMinimapImageSource[],
): void {
  const pushAttachment = (rawId: string | undefined, alt?: string) => {
    const attachmentId = validReplyAttachmentId(rawId);
    if (!attachmentId) return;
    const key = `attachment:${attachmentId}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      key,
      kind: "attachment",
      attachmentId,
      alt: (alt ?? "").trim(),
    });
  };

  const pushDirectUrl = (rawSrc: string, alt?: string) => {
    const trimmed = rawSrc.trim();
    if (!trimmed) return;
    if (/^data:image\//iu.test(trimmed)) {
      const key = `url:${trimmed}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ key, kind: "url", url: trimmed, alt: (alt ?? "").trim() });
      return;
    }
    if (trimmed.startsWith("/") && !trimmed.startsWith("//") && IMAGE_EXT_RE.test(trimmed)) {
      const key = `url:${trimmed}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ key, kind: "url", url: trimmed, alt: (alt ?? "").trim() });
      return;
    }
    try {
      const parsed = new URL(trimmed);
      if (
        !["http:", "https:", "blob:"].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password
      ) {
        return;
      }
      if (NON_IMAGE_MEDIA_EXT_RE.test(parsed.pathname)) return;
      const normalized = parsed.href;
      const key = `url:${normalized}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ key, kind: "url", url: normalized, alt: (alt ?? "").trim() });
    } catch {
      // Ignore malformed or relative non-image URLs.
    }
  };

  const blocks = message?.input?.content ?? message?.notice?.input?.content ?? [];
  for (const block of blocks) {
    if (block.type === "image") {
      pushAttachment(block.attachmentId, block.name);
    } else if (
      (block.type === "attachment" || block.attachmentId) &&
      isImageMedia(block.mimeType, block.name)
    ) {
      pushAttachment(block.attachmentId, block.name);
    }
  }

  if (!rawText || !rawText.includes("![")) return;
  const stripped = stripCodeForImageScan(rawText);
  MARKDOWN_IMAGE_CAPTURE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MARKDOWN_IMAGE_CAPTURE_RE.exec(stripped)) !== null) {
    const alt = (match[1] ?? "").trim();
    const rawSrc = (match[2] ?? match[3] ?? "").trim();
    if (!rawSrc) continue;
    const artifact = parseDokodArtifactMention(rawSrc);
    if (artifact) {
      if (artifact.renderInline) continue;
      if (artifact.mimeType && !/^image\//iu.test(artifact.mimeType.trim())) continue;
      if (!artifact.mimeType && alt && NON_IMAGE_MEDIA_EXT_RE.test(alt)) continue;
      pushAttachment(artifact.artifactId, alt);
      continue;
    }
    pushDirectUrl(rawSrc, alt);
  }
}

function isVisibleAssistantText(candidate: ConversationMessage): boolean {
  return (
    candidate.role === "assistant" &&
    candidate.kind === "text" &&
    !candidate.notice &&
    !candidate.child?.agentSessionId &&
    candidate.semantics?.userVisibleAssistantResponse !== false
  );
}

function answersAnotherPrompt(
  trace: Pick<ConversationTaskTrace, "byMessageId"> | undefined,
  messageKey: string,
  userMessageId: string,
): boolean {
  const origins = trace?.byMessageId.get(messageKey)?.originPrompts ?? [];
  const originIds = origins.flatMap((origin) => origin.messageId || []);
  return originIds.length > 0 && !originIds.includes(userMessageId);
}

interface MatchedRunArtifacts {
  readonly assistantText: string | null;
  readonly matchedMessageIds: string[];
  readonly matchedMessages: ConversationMessage[];
  readonly matchedReplies: PublishedReply[];
  readonly taskIds: Set<string>;
  readonly primaryTaskThreadId?: string;
  readonly primaryTaskTitle?: string;
}

interface IndexedAssistantMessage {
  readonly index: number;
  readonly message: ConversationMessage;
  readonly explicitOriginIds: readonly string[];
}

export interface TimelineMinimapCausalIndex {
  readonly userRunIds: ReadonlySet<string>;
  readonly assistantByOriginUserId: ReadonlyMap<string, readonly IndexedAssistantMessage[]>;
  readonly assistantByRunId: ReadonlyMap<string, readonly IndexedAssistantMessage[]>;
  readonly repliesByOriginUserId: ReadonlyMap<string, readonly PublishedReply[]>;
  readonly repliesByRunId: ReadonlyMap<string, readonly PublishedReply[]>;
}

/**
 * Precomputes O(N + R) causal lookup tables shared across all visible TimelineMinimap ticks
 * and hover preview cards so rendering 25 ticks never repeats 25 × N full transcript scans.
 */
export function buildTimelineMinimapCausalIndex(
  messages: readonly ConversationMessage[],
  threadId: string,
  causal?: TimelineMinimapCausalContext,
): TimelineMinimapCausalIndex {
  const trace = causal?.taskTrace;
  const userRunIds = new Set<string>();
  const assistantByOriginUserId = new Map<string, IndexedAssistantMessage[]>();
  const assistantByRunId = new Map<string, IndexedAssistantMessage[]>();
  const repliesByOriginUserId = new Map<string, PublishedReply[]>();
  const repliesByRunId = new Map<string, PublishedReply[]>();

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message) continue;
    if (isTimelineMinimapUserPrompt(message, threadId)) {
      if (message.runId) userRunIds.add(message.runId);
      continue;
    }
    if (!isVisibleAssistantText(message)) continue;
    const origins = trace?.byMessageId.get(message.id)?.originPrompts;
    const explicitOriginIds: string[] = [];
    if (origins) {
      for (const origin of origins) {
        if (origin.messageId) explicitOriginIds.push(origin.messageId);
      }
    }
    const entry: IndexedAssistantMessage = { index, message, explicitOriginIds };
    if (explicitOriginIds.length > 0) {
      for (const uid of explicitOriginIds) {
        let list = assistantByOriginUserId.get(uid);
        if (!list) {
          list = [];
          assistantByOriginUserId.set(uid, list);
        }
        list.push(entry);
      }
    } else if (message.runId) {
      let list = assistantByRunId.get(message.runId);
      if (!list) {
        list = [];
        assistantByRunId.set(message.runId, list);
      }
      list.push(entry);
    }
  }

  for (const reply of causal?.channelReplies ?? []) {
    const replyKey = `channel-reply:${reply.id}`;
    const origins = trace?.byMessageId.get(replyKey)?.originPrompts;
    const explicitOriginIds: string[] = [];
    if (origins) {
      for (const origin of origins) {
        if (origin.messageId) explicitOriginIds.push(origin.messageId);
      }
    }
    if (explicitOriginIds.length > 0) {
      for (const uid of explicitOriginIds) {
        let list = repliesByOriginUserId.get(uid);
        if (!list) {
          list = [];
          repliesByOriginUserId.set(uid, list);
        }
        list.push(reply);
      }
    } else if (reply.runId) {
      let list = repliesByRunId.get(reply.runId);
      if (!list) {
        list = [];
        repliesByRunId.set(reply.runId, list);
      }
      list.push(reply);
    }
  }

  return {
    userRunIds,
    assistantByOriginUserId,
    assistantByRunId,
    repliesByOriginUserId,
    repliesByRunId,
  };
}

function resolveCausalRunArtifacts(
  messages: readonly ConversationMessage[],
  userIndex: number,
  threadId: string,
  causal?: TimelineMinimapCausalContext,
  index: TimelineMinimapCausalIndex = buildTimelineMinimapCausalIndex(messages, threadId, causal),
): MatchedRunArtifacts {
  const userMessage = messages[userIndex];
  const userId = userMessage?.id ?? "";
  const userRunId = userMessage?.runId || "";
  const trace = causal?.taskTrace;
  const matchedMessages: ConversationMessage[] = [];
  const matchedReplies: PublishedReply[] = [];
  const matchedMessageIds: string[] = [];
  const taskIds = new Set<string>();
  let primaryTaskThreadId: string | undefined;
  let primaryTaskTitle: string | undefined;

  const recordTasks = (key: string) => {
    const entry = trace?.byMessageId.get(key);
    if (entry) {
      for (const link of entry.taskLinks) {
        taskIds.add(link.threadId);
        if (!primaryTaskTitle && link.title.trim()) {
          primaryTaskTitle = link.title.trim();
          primaryTaskThreadId = link.threadId;
        } else if (!primaryTaskThreadId && link.threadId) {
          primaryTaskThreadId = link.threadId;
        }
      }
    }
    const ids = trace?.taskIdsByMessageId.get(key);
    if (ids) {
      for (const id of ids) {
        taskIds.add(id);
        if (!primaryTaskThreadId && id) {
          primaryTaskThreadId = id;
        }
      }
    }
  };

  if (userId) recordTasks(userId);

  let causalAssistantText: string | null = null;
  let causalReplyText: string | null = null;

  // 1) Causal channel replies linked to this user prompt (fixes concurrent task misattribution)
  const seenReplyKeys = new Set<string>();
  const addReply = (reply: PublishedReply) => {
    const replyKey = `channel-reply:${reply.id}`;
    if (seenReplyKeys.has(replyKey)) return;
    seenReplyKeys.add(replyKey);
    matchedReplies.push(reply);
    matchedMessageIds.push(replyKey);
    recordTasks(replyKey);
    const body = publishedReplyBodyText(reply);
    if (body && body.trim().length > 0) {
      causalReplyText = body;
    }
  };
  if (userId) {
    for (const reply of index.repliesByOriginUserId.get(userId) ?? []) {
      addReply(reply);
    }
  }
  if (userRunId) {
    for (const reply of index.repliesByRunId.get(userRunId) ?? []) {
      addReply(reply);
    }
  }

  // 2) Causal assistant messages (explicit originPrompt match or exact runId match)
  const candidates: IndexedAssistantMessage[] = [];
  const seenIds = new Set<string>();
  if (userId) {
    for (const item of index.assistantByOriginUserId.get(userId) ?? []) {
      if (item.index > userIndex && !seenIds.has(item.message.id)) {
        seenIds.add(item.message.id);
        candidates.push(item);
      }
    }
  }
  if (userRunId) {
    for (const item of index.assistantByRunId.get(userRunId) ?? []) {
      if (item.index > userIndex && !seenIds.has(item.message.id)) {
        seenIds.add(item.message.id);
        candidates.push(item);
      }
    }
  }
  if (candidates.length > 1) {
    candidates.sort((a, b) => a.index - b.index);
  }
  for (const item of candidates) {
    matchedMessages.push(item.message);
    matchedMessageIds.push(item.message.id);
    recordTasks(item.message.id);
    const body = conversationMessageText(item.message.preview?.store.current ?? item.message);
    if (body && body.trim().length > 0) {
      causalAssistantText = body;
    }
  }

  // 3) Sequential fallback within the same turn when no explicit causal match exists
  let sequentialFallbackText: string | null = null;
  if (!causalReplyText && !causalAssistantText) {
    for (let i = userIndex + 1; i < messages.length; i += 1) {
      const candidate = messages[i];
      if (!candidate) continue;
      if (isTimelineMinimapUserPrompt(candidate, threadId)) break;
      if (!isVisibleAssistantText(candidate)) continue;
      if (userId && answersAnotherPrompt(trace, candidate.id, userId)) continue;
      if (candidate.runId && candidate.runId !== userRunId && index.userRunIds.has(candidate.runId)) {
        continue;
      }
      matchedMessages.push(candidate);
      matchedMessageIds.push(candidate.id);
      recordTasks(candidate.id);
      const body = conversationMessageText(candidate.preview?.store.current ?? candidate);
      if (body && body.trim().length > 0) {
        sequentialFallbackText = body;
      }
    }
  }

  return {
    assistantText: causalReplyText ?? causalAssistantText ?? sequentialFallbackText,
    matchedMessageIds,
    matchedMessages,
    matchedReplies,
    taskIds,
    primaryTaskThreadId,
    primaryTaskTitle,
  };
}

export function isTimelineMinimapUserPrompt(
  message: ConversationMessage,
  threadId: string,
): boolean {
  return (
    message.role === "user" &&
    message.kind === "text" &&
    !message.notice &&
    !message.child?.agentSessionId &&
    (!message.threadId || message.threadId === threadId)
  );
}

export function resolveTimelineMinimapRunAssistantText(
  messages: readonly ConversationMessage[],
  userIndex: number,
  threadId: string,
  causal?: TimelineMinimapCausalContext,
  index?: TimelineMinimapCausalIndex,
): string | null {
  return resolveCausalRunArtifacts(messages, userIndex, threadId, causal, index).assistantText;
}

export function extractTimelineMinimapTickMeta(
  messages: readonly ConversationMessage[],
  userIndex: number,
  threadId: string,
  causal?: TimelineMinimapCausalContext,
  index?: TimelineMinimapCausalIndex,
): TimelineMinimapTickMeta {
  const userMessage = messages[userIndex];
  const createdAtMs = userMessage
    ? parseMessageTimestampMs(userMessage.occurredAtUnixMs || userMessage.createdAtUnixMs)
    : 0;

  const artifacts = resolveCausalRunArtifacts(messages, userIndex, threadId, causal, index);
  const unreadIds = causal?.unreadMessageIds;

  let hasUnread = false;
  for (const id of artifacts.matchedMessageIds) {
    if (!hasUnread && unreadIds?.has(id)) hasUnread = true;
  }

  const userMedia = messageMedia(userMessage);
  let imageCount = userMedia.images;
  let fileCount = userMedia.files;

  for (const msg of artifacts.matchedMessages) {
    const media = messageMedia(msg);
    imageCount += media.images;
    fileCount += media.files;
  }
  for (const reply of artifacts.matchedReplies) {
    const media = countMessageMedia(undefined, publishedReplyBodyText(reply));
    imageCount += media.images;
    fileCount += media.files;
    for (const block of reply.content ?? []) {
      if (block.type === "text" || !block.attachmentId) continue;
      if (block.type === "image" || isImageMedia(block.mimeType, block.name)) {
        imageCount += 1;
      } else {
        fileCount += 1;
      }
    }
  }

  const taskCount = artifacts.taskIds.size;
  const semanticKind: TimelineMinimapTickSemantic =
    imageCount > 0 || fileCount > 0 ? "media" : "normal";

  return {
    createdAtMs,
    hasUnread,
    imageCount,
    fileCount,
    taskCount,
    taskThreadId: artifacts.primaryTaskThreadId,
    taskTitle: artifacts.primaryTaskTitle,
    semanticKind,
  };
}

export function extractTimelineMinimapPreviewImages(
  messages: readonly ConversationMessage[],
  userIndex: number,
  threadId: string,
  causal?: TimelineMinimapCausalContext,
  index?: TimelineMinimapCausalIndex,
): readonly TimelineMinimapImageSource[] {
  const userMessage = messages[userIndex];
  const artifacts = resolveCausalRunArtifacts(messages, userIndex, threadId, causal, index);
  const seen = new Set<string>();
  const out: TimelineMinimapImageSource[] = [];

  collectImageSourcesFromMessage(
    userMessage,
    conversationMessageText(userMessage) ?? "",
    seen,
    out,
  );

  for (const msg of artifacts.matchedMessages) {
    collectImageSourcesFromMessage(msg, conversationMessageText(msg.preview?.store.current ?? msg) ?? "", seen, out);
  }

  for (const reply of artifacts.matchedReplies) {
    collectImageSourcesFromMessage(undefined, publishedReplyBodyText(reply), seen, out);
    for (const block of reply.content ?? []) {
      if (block.type === "text") continue;
      const attachmentId = validReplyAttachmentId(block.attachmentId);
      if (!attachmentId) continue;
      if (block.type === "image" || isImageMedia(block.mimeType, block.name)) {
        const key = `attachment:${attachmentId}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({
            key,
            kind: "attachment",
            attachmentId,
            alt: (block.name ?? "").trim(),
          });
        }
      }
    }
  }

  return out;
}

export function deriveTimelineMinimapStructure(
  messages: readonly ConversationMessage[],
  threadId: string,
): TimelineMinimapStructureItem[] {
  const items: TimelineMinimapStructureItem[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message || !isTimelineMinimapUserPrompt(message, threadId)) continue;
    items.push({ id: message.id, msgIndex: index });
  }
  return items;
}

/**
 * Preserves reference identity when user-run structure `(id, msgIndex)` is unchanged
 * across streaming assistant text deltas.
 */
export function stabilizeTimelineMinimapStructure(
  previous: readonly TimelineMinimapStructureItem[],
  next: readonly TimelineMinimapStructureItem[],
): readonly TimelineMinimapStructureItem[] {
  if (previous.length !== next.length) return next;
  for (let index = 0; index < next.length; index += 1) {
    const prevItem = previous[index]!;
    const nextItem = next[index]!;
    if (prevItem.id !== nextItem.id || prevItem.msgIndex !== nextItem.msgIndex) {
      return next;
    }
  }
  return previous;
}

/**
 * Reuses the previous `id -> index` map when message IDs and positions did not change
 * (e.g. during in-place streaming updates to the latest assistant message).
 */
export function stabilizeMessageIndexMap(
  previous: ReadonlyMap<string, number>,
  messages: readonly ConversationMessage[],
): ReadonlyMap<string, number> {
  if (previous.size === messages.length) {
    let same = true;
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      if (!message || previous.get(message.id) !== index) {
        same = false;
        break;
      }
    }
    if (same) return previous;
  }
  const next = new Map<string, number>();
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message) next.set(message.id, index);
  }
  return next;
}

/**
 * Locates visible and current transcript row index spans in O(k) or O(log N + k)
 * geometry reads instead of scanning every mounted row.
 *
 * Rows must be vertically ordered in normal document flow; zero-height / unmapped
 * rows are skipped safely without corrupting binary search bounds.
 */
export function scanVisibleTranscriptRowRange(input: {
  readonly rowCount: number;
  readonly getMsgIndex: (rowIndex: number) => number | undefined;
  readonly getRect: (rowIndex: number) => TranscriptRowRect;
  readonly visibleTop: number;
  readonly visibleBottom: number;
  readonly currentTop: number;
  readonly preferStart?: boolean;
  readonly preferTail?: boolean;
  readonly forceFullScan?: boolean;
}): VisibleTranscriptRowRange {
  const {
    rowCount,
    getMsgIndex,
    getRect,
    visibleTop,
    visibleBottom,
    currentTop,
    preferStart = false,
    preferTail = false,
    forceFullScan = false,
  } = input;

  if (rowCount <= 0) {
    return {
      visibleStart: null,
      visibleEnd: null,
      currentStart: null,
      currentEnd: null,
    };
  }

  const visibleTopThreshold = visibleTop + 2;
  const visibleBottomThreshold = visibleBottom - 2;
  const minBottomThreshold = Math.min(visibleTopThreshold, currentTop);

  let visibleStart: number | null = null;
  let visibleEnd: number | null = null;
  let currentStart: number | null = null;
  let currentEnd: number | null = null;

  const recordRow = (msgIdx: number, rect: TranscriptRowRect) => {
    if (rect.bottom > visibleTopThreshold && rect.top < visibleBottomThreshold) {
      visibleStart = visibleStart === null ? msgIdx : Math.min(visibleStart, msgIdx);
      visibleEnd = visibleEnd === null ? msgIdx : Math.max(visibleEnd, msgIdx);
    }
    if (rect.bottom > currentTop && rect.top < visibleBottomThreshold) {
      currentStart = currentStart === null ? msgIdx : Math.min(currentStart, msgIdx);
      currentEnd = currentEnd === null ? msgIdx : Math.max(currentEnd, msgIdx);
    }
  };

  if (forceFullScan) {
    for (let i = 0; i < rowCount; i += 1) {
      const msgIdx = getMsgIndex(i);
      if (msgIdx === undefined) continue;
      const rect = getRect(i);
      if (rect.height <= 0) continue;
      recordRow(msgIdx, rect);
    }
    return { visibleStart, visibleEnd, currentStart, currentEnd };
  }

  if (preferStart && !preferTail) {
    for (let i = 0; i < rowCount; i += 1) {
      const msgIdx = getMsgIndex(i);
      if (msgIdx === undefined) continue;
      const rect = getRect(i);
      if (rect.height <= 0) continue;
      if (rect.top >= visibleBottomThreshold) break;
      recordRow(msgIdx, rect);
    }
    return { visibleStart, visibleEnd, currentStart, currentEnd };
  }

  if (preferTail) {
    for (let i = rowCount - 1; i >= 0; i -= 1) {
      const msgIdx = getMsgIndex(i);
      if (msgIdx === undefined) continue;
      const rect = getRect(i);
      if (rect.height <= 0) continue;
      if (rect.bottom <= minBottomThreshold) break;
      recordRow(msgIdx, rect);
    }
    return { visibleStart, visibleEnd, currentStart, currentEnd };
  }

  // General case: binary search for the first row whose bottom passes minBottomThreshold,
  // caching geometry reads so no row is measured twice.
  const measured = new Map<
    number,
    { readonly msgIdx: number; readonly rect: TranscriptRowRect } | null
  >();
  const measureRow = (index: number) => {
    const cached = measured.get(index);
    if (cached !== undefined) return cached;
    const msgIdx = getMsgIndex(index);
    if (msgIdx === undefined) {
      measured.set(index, null);
      return null;
    }
    const rect = getRect(index);
    if (rect.height <= 0) {
      measured.set(index, null);
      return null;
    }
    const entry = { msgIdx, rect };
    measured.set(index, entry);
    return entry;
  };

  let lo = 0;
  let hi = rowCount - 1;
  let firstCandidate = rowCount;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    let probe = mid;
    let entry = measureRow(probe);
    if (!entry) {
      // Probe outward within [lo, hi] to find a measurable row without corrupting bounds.
      let found = -1;
      for (let offset = 1; mid + offset <= hi || mid - offset >= lo; offset += 1) {
        if (mid + offset <= hi) {
          const right = measureRow(mid + offset);
          if (right) {
            found = mid + offset;
            entry = right;
            break;
          }
        }
        if (mid - offset >= lo) {
          const left = measureRow(mid - offset);
          if (left) {
            found = mid - offset;
            entry = left;
            break;
          }
        }
      }
      if (found < 0 || !entry) break;
      probe = found;
    }

    if (entry.rect.bottom <= minBottomThreshold) {
      lo = probe + 1;
    } else {
      firstCandidate = probe;
      hi = probe - 1;
    }
  }

  for (let i = firstCandidate; i < rowCount; i += 1) {
    const entry = measureRow(i);
    if (!entry) continue;
    if (entry.rect.top >= visibleBottomThreshold) break;
    recordRow(entry.msgIdx, entry.rect);
  }

  return { visibleStart, visibleEnd, currentStart, currentEnd };
}

export interface MinimapMutationElementLike {
  closest?(selector: string): unknown;
  hasAttribute?(name: string): boolean;
  querySelector?(selector: string): unknown;
}

export interface MinimapMutationRecordLike {
  readonly type: string;
  readonly attributeName?: string | null;
  readonly target: unknown;
  readonly addedNodes?: ArrayLike<unknown>;
  readonly removedNodes?: ArrayLike<unknown>;
}

const MINIMAP_INNER_MUTATION_SELECTOR = "[data-agent-transcript-row], [data-chat-attachment]";
const MINIMAP_ROW_OR_ROOT_SELECTOR = "[data-agent-transcript-row], [data-aui-thread-root]";

function asMutationElementLike(value: unknown): MinimapMutationElementLike | null {
  if (!value || typeof value !== "object") return null;
  return value as MinimapMutationElementLike;
}

function resolveMutationTargetElement(
  target: unknown,
): MinimapMutationElementLike | null {
  if (!target || typeof target !== "object") return null;
  if ("closest" in target && typeof (target as MinimapMutationElementLike).closest === "function") {
    return target as MinimapMutationElementLike;
  }
  if ("parentElement" in target) {
    return asMutationElementLike((target as { readonly parentElement?: unknown }).parentElement);
  }
  return null;
}

function nodeContainsTranscriptStructure(rawNode: unknown): boolean {
  const node = asMutationElementLike(rawNode);
  if (!node) return false;
  if (
    typeof node.hasAttribute === "function" &&
    (node.hasAttribute("data-agent-transcript-row") || node.hasAttribute("data-aui-thread-root"))
  ) {
    return true;
  }
  if (typeof node.querySelector === "function") {
    return Boolean(node.querySelector(MINIMAP_ROW_OR_ROOT_SELECTOR));
  }
  return false;
}

function nodeListContainsTranscriptStructure(
  list: ArrayLike<unknown> | undefined,
): boolean {
  if (!list || list.length === 0) return false;
  for (let i = 0; i < list.length; i += 1) {
    if (nodeContainsTranscriptStructure(list[i])) return true;
  }
  return false;
}

/**
 * Filters viewport `MutationObserver` records so deep DOM updates inside an
 * existing transcript row or attachment (task footer status, todo progress,
 * streaming text) never mark the minimap row cache dirty or trigger full
 * `querySelectorAll` / `getBoundingClientRect` rescans.
 */
export function classifyMinimapMutationRecords(
  records: readonly MinimapMutationRecordLike[],
): {
  readonly insertMotionChanged: boolean;
  readonly transcriptRowsChanged: boolean;
} {
  let insertMotionChanged = false;
  let transcriptRowsChanged = false;
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]!;
    if (
      record.type === "attributes" &&
      record.attributeName === "data-chat-insert-motion-active"
    ) {
      insertMotionChanged = true;
      continue;
    }
    if (record.type !== "childList" || transcriptRowsChanged) {
      continue;
    }
    const targetEl = resolveMutationTargetElement(record.target);
    if (targetEl?.closest?.(MINIMAP_INNER_MUTATION_SELECTOR)) {
      continue;
    }
    if (
      nodeListContainsTranscriptStructure(record.addedNodes) ||
      nodeListContainsTranscriptStructure(record.removedNodes)
    ) {
      transcriptRowsChanged = true;
    }
  }
  return { insertMotionChanged, transcriptRowsChanged };
}
