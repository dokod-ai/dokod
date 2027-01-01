import {
  amendAssistantPreview,
  latestAssistantPreview,
  scheduleAssistantPreviewCommit,
  type AssistantPreviewWriteLease,
} from "./assistantLastScreenCache";
import {
  ASSISTANT_LAST_SCREEN_CACHE_MAX_ATTACHMENTS_PER_MESSAGE,
  ASSISTANT_LAST_SCREEN_CACHE_MAX_REPLIES,
  ASSISTANT_LAST_SCREEN_CACHE_MAX_TAIL_MESSAGES,
  ASSISTANT_LAST_SCREEN_CACHE_MAX_TITLE_CHARS,
  ASSISTANT_LAST_SCREEN_CACHE_SCHEMA_VERSION,
  previewImages,
  cachedImage,
  previewImageMetrics,
  fitsAssistantPreviewByteBudget,
  sanitizeInlineLabel,
  parseAttachmentMeta,
  parsePreviewChoices,
  sanitizePreviewText,
  type AssistantLastScreenPreview,
  type CachedPreviewAttachmentMeta,
  type CachedPreviewMessage,
  type CachedPreviewMessageRole,
  type CachedPreviewMessageStatus,
  type PreviewCandidateMessage,
  type PreviewImageMetrics,
} from "./assistantLastScreenCacheSchema";
import { isAssistantCommentary } from "./chat/conversation";
import { extractInlineChoices } from "./chat/inlineChoices";

const HIDDEN_NOTICE_KINDS = new Set([
  "handoff_report",
  "subtask_report",
  "subtask_question",
  "question_answer",
  "continuation",
  "transport_retry",
  "transport_fallback",
]);

const HIDDEN_ITEM_NOTICE_KINDS = new Set([
  "NOTICE_KIND_BACKGROUND_REPORT",
  "NOTICE_KIND_RETRYING",
  "NOTICE_KIND_FALLBACK",
]);

const HIDDEN_INPUT_KINDS = new Set([
  "handoff_report",
  "subtask_report",
  "subtask_question",
  "question_answer",
]);

function normalizeStatus(status: string): CachedPreviewMessageStatus {
  if (status === "failed" || status === "interrupted" || status === "canceled") {
    return status;
  }
  return "completed";
}

function extractRawMessageText(message: PreviewCandidateMessage): string {
  if (message.role === "user") {
    const input = message.input ?? message.notice?.input;
    if (message.textBody?.text !== undefined) return message.textBody.text;
    if (typeof input?.text === "string" && input.text.trim()) return input.text;
    if (Array.isArray(input?.content) && input.content.length > 0) {
      const textParts: string[] = [];
      for (const block of input.content) {
        if (block.inputKind && HIDDEN_INPUT_KINDS.has(block.inputKind)) continue;
        if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
          textParts.push(block.text);
        }
      }
      if (textParts.length > 0) return textParts.join("\n\n");
    }
    if (typeof message.displayText === "string" && message.displayText.trim()) {
      return message.displayText;
    }
    return "";
  }
  if (message.textBody?.text !== undefined) return message.textBody.text;
  const itemText = message.agentItem?.item?.assistantText?.text;
  if (typeof itemText === "string" && itemText.trim()) return itemText;
  if (typeof message.agentItem?.text === "string" && message.agentItem.text.trim()) {
    return message.agentItem.text;
  }
  if (typeof message.displayText === "string" && message.displayText.trim()) {
    return message.displayText;
  }
  return "";
}

function extractWhitelistedAttachments(
  message: PreviewCandidateMessage,
): CachedPreviewAttachmentMeta[] | undefined {
  if (message.role !== "user") return undefined;
  const input = message.input ?? message.notice?.input;
  if (!Array.isArray(input?.content) || input.content.length === 0) return undefined;
  const out: CachedPreviewAttachmentMeta[] = [];
  for (const block of input.content) {
    if (out.length >= ASSISTANT_LAST_SCREEN_CACHE_MAX_ATTACHMENTS_PER_MESSAGE) break;
    if (block.inputKind && HIDDEN_INPUT_KINDS.has(block.inputKind)) continue;
    const attachment = parseAttachmentMeta(block);
    if (attachment) out.push(attachment);
  }
  return out.length > 0 ? out : undefined;
}

function isCacheableDialogueMessage(
  message: PreviewCandidateMessage,
  threadId: string,
): boolean {
  if (!message.id || message.threadId !== threadId) return false;
  if (message.child || message.optimisticPrompt) return false;
  if (message.semantics?.memorySync) return false;
  if (message.status === "queued") return false;
  if (message.role !== "user" && message.role !== "assistant") return false;
  if (message.kind !== "text") return false;
  const noticeKind = message.notice?.noticeKind;
  if (noticeKind && HIDDEN_NOTICE_KINDS.has(noticeKind)) return false;
  const itemNoticeKind = message.agentItem?.item?.notice?.kind;
  if (itemNoticeKind && HIDDEN_ITEM_NOTICE_KINDS.has(itemNoticeKind)) return false;
  if (isAssistantCommentary(message)) return false;
  if (message.role === "user") {
    const input = message.input ?? message.notice?.input;
    if (
      noticeKind === "thread_input" &&
      Array.isArray(input?.content) &&
      input.content.length > 0 &&
      input.content.every((block) => Boolean(block.inputKind && HIDDEN_INPUT_KINDS.has(block.inputKind)))
    ) {
      return false;
    }
  }
  return true;
}

function trimPreviewMessagesToRecentReplies(
  messages: readonly CachedPreviewMessage[],
): CachedPreviewMessage[] {
  let assistantCount = 0;
  let startIndex = 0;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === "assistant") {
      assistantCount += 1;
      if (assistantCount === ASSISTANT_LAST_SCREEN_CACHE_MAX_REPLIES) {
        startIndex = i > 0 && messages[i - 1].role === "user" ? i - 1 : i;
        break;
      }
    }
  }
  const sliced = startIndex > 0 ? messages.slice(startIndex) : messages.slice();
  if (sliced.length > ASSISTANT_LAST_SCREEN_CACHE_MAX_TAIL_MESSAGES) {
    return sliced.slice(-ASSISTANT_LAST_SCREEN_CACHE_MAX_TAIL_MESSAGES);
  }
  return sliced;
}

function collectAnsweredChoiceMessageIds(
  messages: readonly PreviewCandidateMessage[],
  dismissedChoiceMessageIds?: ReadonlySet<string>,
): ReadonlySet<string> {
  const answered = new Set<string>(dismissedChoiceMessageIds);
  for (const message of messages) {
    if (
      message.role !== "user" ||
      message.child?.agentSessionId ||
      message.status === "failed"
    ) {
      continue;
    }
    const input = message.input ?? message.notice?.input;
    const replyTarget = input?.replyTo?.target?.messageId?.trim();
    if (replyTarget) answered.add(replyTarget);
    for (const quote of input?.messageQuotes ?? []) {
      const targetId = quote.messageId?.trim();
      if (targetId) answered.add(targetId);
    }
  }
  return answered;
}

export function extractWhitelistedPreviewMessages(
  messages: readonly PreviewCandidateMessage[],
  threadId: string,
  options?: {
    readonly omitChoices?: boolean;
    readonly dismissedChoiceMessageIds?: ReadonlySet<string>;
  },
): CachedPreviewMessage[] {
  const dismissedIds = collectAnsweredChoiceMessageIds(
    messages,
    options?.dismissedChoiceMessageIds,
  );
  const result: CachedPreviewMessage[] = [];
  for (const raw of messages) {
    if (!isCacheableDialogueMessage(raw, threadId)) continue;
    const rawText = extractRawMessageText(raw);
    const { text, truncated } = sanitizePreviewText(rawText);
    const attachments = extractWhitelistedAttachments(raw);
    if (!text && !attachments) continue;
    const choices =
      !options?.omitChoices &&
      raw.role === "assistant" &&
      !raw.bodyTruncated &&
      raw.status !== "running" &&
      !dismissedIds.has(raw.id)
        ? parsePreviewChoices(extractInlineChoices(rawText).choices)
        : undefined;
    const occurredAtUnixMs = String(raw.occurredAtUnixMs || raw.createdAtUnixMs || "0");
    result.push({
      id: raw.id,
      threadId,
      runId: raw.runId || "",
      ordinal: String(raw.ordinal || "0"),
      role: raw.role as CachedPreviewMessageRole,
      status: normalizeStatus(raw.status),
      occurredAtUnixMs,
      text,
      ...(truncated || raw.bodyTruncated ? { textTruncated: true } : {}),
      ...(choices ? { choices } : {}),
      ...(attachments ? { attachments } : {}),
    });
  }
  return trimPreviewMessagesToRecentReplies(result);
}

export function buildAssistantLastScreenPreview(input: {
  readonly accountId: string;
  readonly epoch: number;
  readonly routerConversationId: string;
  readonly threadId: string;
  readonly agentKey: string;
  readonly title: string;
  readonly isMain: boolean;
  readonly messages: readonly PreviewCandidateMessage[];
  readonly omitChoices?: boolean;
  readonly dismissedChoiceMessageIds?: ReadonlySet<string>;
  readonly savedAt?: number;
  readonly imageMetrics?: (message: CachedPreviewMessage, src: string) => PreviewImageMetrics | undefined;
}): AssistantLastScreenPreview | null {
  if (!input.accountId || !input.routerConversationId || !input.threadId) {
    return null;
  }
  const messages = extractWhitelistedPreviewMessages(input.messages, input.threadId, {
    omitChoices: input.omitChoices,
    dismissedChoiceMessageIds: input.dismissedChoiceMessageIds,
  });
  if (messages.length === 0) {
    return null;
  }
  const safeTitle = sanitizeInlineLabel(
    input.title,
    ASSISTANT_LAST_SCREEN_CACHE_MAX_TITLE_CHARS,
  );
  return {
    schemaVersion: ASSISTANT_LAST_SCREEN_CACHE_SCHEMA_VERSION,
    epoch: Math.max(0, Math.floor(input.epoch)),
    accountId: input.accountId,
    routerConversationId: input.routerConversationId,
    threadId: input.threadId,
    agentKey: input.agentKey.trim() || "codex",
    title: safeTitle,
    isMain: Boolean(input.isMain),
    savedAt: input.savedAt ?? Date.now(),
    messages: messages.map(message => {
      if (message.role !== "assistant" || !input.imageMetrics) return message;
      const images = previewImages(message.text, src => input.imageMetrics?.(message, src));
      return images.length ? { ...message, images } : message;
    }),
  };
}

type PreviewInput = Parameters<typeof buildAssistantLastScreenPreview>[0];

export function scheduleWriteAssistantLastScreenPreview(
  input: Omit<PreviewInput, "epoch"> & { readonly writeLease: AssistantPreviewWriteLease },
): void {
  const { writeLease } = input;
  if (writeLease.accountId !== input.accountId) return;
  scheduleAssistantPreviewCommit(writeLease, () => {
    const previous = latestAssistantPreview(input.accountId);
    return buildAssistantLastScreenPreview({
      ...input,
      epoch: writeLease.epoch,
      imageMetrics(message, src) {
        const prior = previous?.threadId === input.threadId && previous.routerConversationId === input.routerConversationId
          ? cachedImage(previous, message.id, message.runId, src) : undefined;
        return { ...prior, ...previewImageMetrics(input.imageMetrics?.(message, src) ?? {}) };
      },
    });
  });
}

function recordPreviewImage(
  preview: AssistantLastScreenPreview, id: string, runId: string, src: string, metrics: PreviewImageMetrics,
): void {
  const valid = previewImageMetrics(metrics);
  if (!valid.width && valid.sizeBytes === undefined) return;
  amendAssistantPreview(preview, current => {
    const message = current.messages.find(m => m.role === "assistant" && m.id === id && m.runId === runId);
    if (!message) return null;
    const existing = message.images?.find(image => image.src === src);
    if (existing && (!valid.width || (existing.width === valid.width && existing.height === valid.height)) &&
        (valid.sizeBytes === undefined || valid.sizeBytes === existing.sizeBytes)) return null;
    const images = previewImages(message.text, ref => {
      const prior = message.images?.find(image => image.src === ref);
      return ref === src ? { ...prior, ...valid } : prior;
    });
    if (!images.some(image => image.src === src)) return null;
    const next = { ...current, messages: current.messages.map(m => m === message ? { ...m, images } : m) };
    return fitsAssistantPreviewByteBudget(next) ? next : null;
  });
}

export function livePreviewImages(accountId: string, routerConversationId: string, threadId: string) {
  return {
    record: recordPreviewImage,
    read() {
      const preview = latestAssistantPreview(accountId);
      return preview?.threadId === threadId && preview.routerConversationId === routerConversationId ? preview : null;
    },
  };
}
