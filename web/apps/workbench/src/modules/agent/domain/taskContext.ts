import { findRichTextMarkdownLinks, parseRichTextMentionHref } from "@dokod/ui-rich-text/core";
import type { RouterRunTaskLink } from "@dokod/sdk";
import { t } from "../../../i18n";
import { conversationMessageText, copyableMessageText, type DokodTranscriptMessage } from "../../../shared/chat/conversation";
import { extractInlineChoices } from "../../../shared/chat/inlineChoices";
import { parseMessageTimestampMs } from "../../../shared/chat/messageTimestamp";
import type { ConversationMessage } from "./models";
import { publishedReplyBodyText, type PublishedReply, type PublishedReplyContent } from "./publishedReplies";
import {
  stripLeadingQuotePrefix,
  stripMarkdownForPlainText,
} from "../../../shared/chat/textPreview";
import {
  MESSAGE_QUOTE_MENTION_KIND,
  parseMessageQuotePayload,
  splitLeadingMessageQuoteMentions,
} from "./messageQuoteMentions";
import { messageRawPromptText } from "./replies";
import {
  resolveTaskDispatchKind,
  resolveTaskDispatchRunId,
  taskAccentTone,
  type AssistantMessageTrace,
  type AssistantOriginAutomation,
  type AssistantOriginPrompt,
  type AssistantTaskLink,
  type ChannelReplyTimelineEntry,
  type ConversationTaskTrace,
  type OriginContext,
  type UserMessageEntry,
  type VisibleChatTimeline,
} from "./taskHandoffChain";

export {
  channelReplyOwnsReport,
  isLaterTaskFooter,
  resolveTaskDispatchKind,
  resolveTaskDispatchRunId,
  resolveTaskFooterTimeline,
  taskAccentTone,
} from "./taskHandoffChain";
export type {
  AssistantMessageTrace,
  AssistantOriginAutomation,
  AssistantOriginPrompt,
  AssistantTaskLink,
  ConversationTaskTrace,
  TaskAccentTone,
  TaskDispatchKind,
  TaskExecutionStatus,
} from "./taskHandoffChain";

const ORIGIN_EXCERPT_MAX_CHARS = 400;

function clipOriginExcerpt(flat: string): { excerpt: string; truncated: boolean } {
  if (!flat) return { excerpt: "", truncated: false };
  const chars = Array.from(flat);
  if (chars.length <= ORIGIN_EXCERPT_MAX_CHARS) {
    return { excerpt: flat, truncated: false };
  }
  return {
    excerpt: chars.slice(0, ORIGIN_EXCERPT_MAX_CHARS).join(""),
    truncated: true,
  };
}

function normalizeOriginText(text: string): string {
  return stripMarkdownForPlainText(stripLeadingQuotePrefix(text), {
    stripLeadingAt: true,
    stripFencedCode: false,
  });
}

export function summarizeOriginText(text: string): { excerpt: string; truncated: boolean } {
  return clipOriginExcerpt(normalizeOriginText(text));
}

const MARKDOWN_IMAGE_RE = /!\[((?:\\.|[^\]\\\n])*)\]\(([^)\n]*)\)/u;
const MEDIA_MENTION_HREF_RE = /mention:\/\/(?:artifact|drive-item)\//iu;

function summarizeQuotedAssistantText(raw: string): { excerpt: string; truncated: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) return { excerpt: "", truncated: false };
  const withoutChoices = extractInlineChoices(trimmed).body.trim() || trimmed;
  const flat = stripMarkdownForPlainText(withoutChoices, {
    stripLeadingAt: true,
    stripFencedCode: false,
  });
  return clipOriginExcerpt(flat);
}

function extractMarkdownImageFallback(raw: string): string {
  const match = MARKDOWN_IMAGE_RE.exec(raw);
  if (!match) return "";
  const imageLabel = t("common.chat.markdown.imageFallback");
  const alt = (match[1] ?? "").replace(/\\([\\[\]()])/gu, "$1").trim();
  return alt && alt !== imageLabel ? `[${imageLabel}] ${alt}` : `[${imageLabel}]`;
}

function extractMediaPartsFallback(
  parts: readonly { readonly type?: string; readonly name?: string; readonly mimeType?: string }[] | undefined,
): string {
  if (!Array.isArray(parts) || parts.length === 0) return "";
  const nonText = parts.filter((part) => part.type && part.type !== "text");
  if (nonText.length === 0) return "";
  const imagePart = nonText.find(
    (part) =>
      part.type === "image" ||
      part.mimeType?.split(";", 1)[0]?.trim().toLowerCase().startsWith("image/"),
  );
  if (imagePart) {
    const imageLabel = t("common.chat.markdown.imageFallback");
    const name = imagePart.name?.trim() ?? "";
    return name && name !== imageLabel ? `[${imageLabel}] ${name}` : `[${imageLabel}]`;
  }
  const first = nonText[0]!;
  const name = first.name?.trim() ?? "";
  if (name) return `[${t("agent.conversation.attachmentFallbackName")}] ${name}`;
  return t("agent.conversation.pins.attachmentFallback");
}

interface ExplicitAssistantQuote {
  readonly messageId: string;
  readonly rawText: string;
  readonly rawTruncated?: boolean;
  readonly fallbackLabel?: string;
}

function stripOuterQuoteMarks(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("“") && trimmed.endsWith("”")) ||
    (trimmed.startsWith("\"") && trimmed.endsWith("\""))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function buildMessageQuoteLookup(
  message: ConversationMessage,
  sharedMentions?: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> | undefined {
  const quotes = (message.input ?? message.notice?.input)?.messageQuotes;
  if (!quotes?.length) return sharedMentions;
  const lookup = new Map<string, string>(sharedMentions);
  for (const quote of quotes) {
    if (!quote.id || !quote.messageId || (quote.role !== "user" && quote.role !== "assistant")) continue;
    const key = `${MESSAGE_QUOTE_MENTION_KIND}/${quote.id}`;
    lookup.set(
      key,
      JSON.stringify({
        messageId: quote.messageId,
        role: quote.role,
        text: quote.text || " ",
        ...(quote.startOffset !== undefined && quote.endOffset !== undefined
          ? { startOffset: quote.startOffset, endOffset: quote.endOffset }
          : {}),
        ...(quote.prefix ? { prefix: quote.prefix } : {}),
        ...(quote.suffix ? { suffix: quote.suffix } : {}),
        ...(quote.scope === "message" || quote.scope === "excerpt" ? { scope: quote.scope } : {}),
      }),
    );
  }
  return lookup;
}

function extractExplicitAssistantQuoteFromText(
  rawText: string,
  mentions?: ReadonlyMap<string, string>,
): ExplicitAssistantQuote | undefined {
  if (!rawText || !rawText.includes("mention://message-quote/")) return undefined;
  const leading = splitLeadingMessageQuoteMentions(rawText, mentions);
  for (const quote of leading.quotes) {
    const messageId = quote.payload?.messageId?.trim();
    if (quote.payload?.role === "assistant" && messageId) {
      return {
        messageId,
        rawText: quote.payload.text,
        fallbackLabel: quote.label,
      };
    }
  }
  for (const link of findRichTextMarkdownLinks(rawText, { skipCode: true })) {
    const mention = parseRichTextMentionHref(link.href, link.label);
    if (!mention || mention.providerId.trim().toLowerCase() !== MESSAGE_QUOTE_MENTION_KIND) {
      continue;
    }
    const payload = parseMessageQuotePayload(
      mention.scope?.payload ?? mentions?.get(`${MESSAGE_QUOTE_MENTION_KIND}/${mention.entityId}`),
    );
    const messageId = payload?.messageId?.trim();
    if (payload?.role === "assistant" && messageId) {
      const label = stripOuterQuoteMarks(mention.label.trim().replace(/^@/, ""));
      return {
        messageId,
        rawText: payload.text,
        fallbackLabel: label,
      };
    }
  }
  return undefined;
}

function extractExplicitAssistantQuote(
  message: ConversationMessage,
  sharedMentions?: ReadonlyMap<string, string>,
): ExplicitAssistantQuote | undefined {
  const input = message.input ?? message.notice?.input;
  const replyTo = input?.replyTo;
  const replyTargetId = replyTo?.target?.messageId?.trim();
  if (replyTo?.role === "assistant" && replyTargetId) {
    return {
      messageId: replyTargetId,
      rawText: replyTo.excerpt ?? "",
      rawTruncated: Boolean(replyTo.truncated),
    };
  }

  const rawText = conversationMessageText(message) ?? "";
  const lookup = buildMessageQuoteLookup(message, sharedMentions);
  const fromText = extractExplicitAssistantQuoteFromText(rawText, lookup);
  if (fromText) return fromText;

  for (const quote of input?.messageQuotes ?? []) {
    const messageId = quote.messageId?.trim();
    if (quote.role === "assistant" && messageId) {
      return {
        messageId,
        rawText: quote.text ?? "",
      };
    }
  }
  return undefined;
}

function summarizeQuotedAssistantOrigin(
  quote: ExplicitAssistantQuote,
  context: Pick<OriginContext, "messagesById" | "channelRepliesByAttachmentId">,
): { excerpt: string; truncated: boolean } {
  const direct = summarizeQuotedAssistantText(quote.rawText);
  if (direct.excerpt) {
    return {
      excerpt: direct.excerpt,
      truncated: direct.truncated || Boolean(quote.rawTruncated),
    };
  }

  const targetMessage = context.messagesById.get(quote.messageId);
  const targetMessageText = targetMessage ? (conversationMessageText(targetMessage) ?? "") : "";
  if (targetMessage) {
    const fromTarget = summarizeQuotedAssistantText(targetMessageText);
    if (fromTarget.excerpt) return fromTarget;
    const fromDisplay = summarizeQuotedAssistantText(targetMessage.displayText ?? "");
    if (fromDisplay.excerpt) return fromDisplay;
  }

  const targetReply = context.channelRepliesByAttachmentId.get(quote.messageId);
  const targetReplyText = targetReply ? publishedReplyBodyText(targetReply) : "";
  if (targetReplyText) {
    const fromReply = summarizeQuotedAssistantText(targetReplyText);
    if (fromReply.excerpt) return fromReply;
  }

  const rawSources = [quote.rawText, targetMessageText, targetReplyText];
  for (const source of rawSources) {
    const imageFallback = extractMarkdownImageFallback(source);
    if (imageFallback) return clipOriginExcerpt(imageFallback);
  }

  const targetReplyMedia = extractMediaPartsFallback(targetReply?.content);
  if (targetReplyMedia) return clipOriginExcerpt(targetReplyMedia);

  const targetMessageMedia = extractMediaPartsFallback(
    (targetMessage?.input ?? targetMessage?.notice?.input)?.content as
      | readonly (PublishedReplyContent | { readonly type?: string; readonly name?: string; readonly mimeType?: string })[]
      | undefined,
  );
  if (targetMessageMedia) return clipOriginExcerpt(targetMessageMedia);

  if (rawSources.some((source) => MEDIA_MENTION_HREF_RE.test(source))) {
    return { excerpt: t("agent.conversation.pins.attachmentFallback"), truncated: false };
  }

  if (quote.fallbackLabel && !quote.fallbackLabel.trimStart().startsWith("![")) {
    const fromLabel = summarizeQuotedAssistantText(quote.fallbackLabel);
    if (fromLabel.excerpt) return fromLabel;
  }

  return {
    excerpt: t("agent.conversation.taskTrace.quotedReplyFallback"),
    truncated: false,
  };
}

function isVisibleUserMessage(message: ConversationMessage): boolean {
  return message.role === "user" && !message.child?.agentSessionId;
}

function isVisibleAssistantReply(message: DokodTranscriptMessage): boolean {
  return (
    message.role === "assistant" &&
    !message.child?.agentSessionId &&
    message.kind === "text" &&
    !message.revealed
  );
}

function requeued(message: ConversationMessage): boolean {
  return message.guidance?.outcome === "CONVERSATION_GUIDANCE_OUTCOME_REQUEUED";
}

/** Guidance its Run did not take is queued again and opens a Run as an ordinary input. */
function isSteeredUserMessage(message: ConversationMessage): boolean {
  return Boolean(message.guidance) && !requeued(message);
}

/** Requeued guidance that has not opened a Run yet (pending or withdrawn on close) belongs to no Run. */
function isRequeuedSteer(message: ConversationMessage): boolean {
  return requeued(message) && (message.status === "pending" || message.status === "canceled");
}

export function isRunOpeningUserMessage(message: ConversationMessage): boolean {
  return !isSteeredUserMessage(message) && !isRequeuedSteer(message);
}

/**
 * Local optimistic echoes or pending/unread guidance that the Agent has not
 * yet received in this Run must not be treated as conflicting delivered user
 * inputs when attributing a normal task report reply.
 */
export function isUndeliveredSameRunUser(message: ConversationMessage): boolean {
  if (isRequeuedSteer(message)) return true;
  if (message.status === "pending") return true;
  if (message.optimisticPrompt === true) return true;
  if (
    message.guidance &&
    message.guidance.outcome !== "CONVERSATION_GUIDANCE_OUTCOME_DELIVERED" &&
    !requeued(message)
  ) {
    return true;
  }
  return false;
}

function pushUnique(list: string[], id: string): void {
  if (id && !list.includes(id)) list.push(id);
}

const AUTOMATION_RUN_INPUT_PREFIX = "automation-run-";

export function isAutomationInputMessage(message: ConversationMessage): boolean {
  if (message.input?.inputOrigin === "automation") return true;
  const submitId = message.input?.inputId;
  return typeof submitId === "string" && submitId.startsWith(AUTOMATION_RUN_INPUT_PREFIX);
}

function buildAutomationOriginByRunId(
  messages: readonly ConversationMessage[],
): Map<string, AssistantOriginAutomation> {
  const map = new Map<string, AssistantOriginAutomation>();
  for (const msg of messages) {
    if (!msg.runId) continue;
    if (isAutomationInputMessage(msg)) {
      const title = msg.input?.inputTitle?.trim() || undefined;
      if (!map.has(msg.runId) || title) {
        map.set(msg.runId, title ? { title } : {});
      }
    }
  }
  return map;
}

const VISIBLE_TIMELINE_AGENT_NOTICE_KINDS = new Set([
  "NOTICE_KIND_ERROR",
  "NOTICE_KIND_CONTEXT_FULL",
  "NOTICE_KIND_BACKGROUND_REPORT",
  "NOTICE_KIND_COMPUTER_RESTART_CONTINUED",
]);

function isVisibleTimelineMessage(message: ConversationMessage): boolean {
  if (isVisibleUserMessage(message) || isVisibleAssistantReply(message)) return true;
  if (message.notice?.severity === "error") return true;
  const noticeKind = message.agentItem?.item?.notice?.kind;
  return Boolean(noticeKind && VISIBLE_TIMELINE_AGENT_NOTICE_KINDS.has(noticeKind));
}

/**
 * Builds the vertical order of all visible chat bubbles (user messages, native
 * assistant replies, error notices, and published channel replies) mirroring
 * `ConversationMessages` attachment placement.
 */
function buildVisibleChatTimeline(
  visibleMessages: readonly ConversationMessage[],
  channelReplies?: readonly ChannelReplyTimelineEntry[],
): VisibleChatTimeline {
  const indexByKey = new Map<string, number>();
  const channelReplyIds = new Set((channelReplies ?? []).map((reply) => reply.id));
  const referencedReplyIds = new Set<string>();
  const lastMsgIndexByRun = new Map<string, number>();
  for (let i = 0; i < visibleMessages.length; i += 1) {
    const msg = visibleMessages[i]!;
    if (msg.runId) lastMsgIndexByRun.set(msg.runId, i);
    if (
      msg.kind === "reference" &&
      msg.reference?.refKind === "router_reply" &&
      msg.reference.refId &&
      channelReplyIds.has(msg.reference.refId)
    ) {
      referencedReplyIds.add(msg.reference.refId);
    }
  }
  const beforeMsg = new Map<number, ChannelReplyTimelineEntry[]>();
  const afterMsg = new Map<number, ChannelReplyTimelineEntry[]>();
  const afterEnd: ChannelReplyTimelineEntry[] = [];
  const pushSlot = (
    map: Map<number, ChannelReplyTimelineEntry[]>,
    slot: number,
    reply: ChannelReplyTimelineEntry,
  ) => {
    let list = map.get(slot);
    if (!list) {
      list = [];
      map.set(slot, list);
    }
    list.push(reply);
  };
  for (const reply of channelReplies ?? []) {
    if (referencedReplyIds.has(reply.id)) continue;
    const end = reply.runId ? lastMsgIndexByRun.get(reply.runId) : undefined;
    if (end !== undefined) {
      pushSlot(afterMsg, end, reply);
      continue;
    }
    const occurredAt = parseMessageTimestampMs(reply.createdAt);
    if (occurredAt > 0) {
      const next = visibleMessages.findIndex((msg) => {
        const ms = messageTimestampMs(msg);
        return ms !== undefined && ms > occurredAt;
      });
      if (next >= 0) {
        pushSlot(beforeMsg, next, reply);
        continue;
      }
    }
    afterEnd.push(reply);
  }
  let cursor = 0;
  for (let i = 0; i < visibleMessages.length; i += 1) {
    const before = beforeMsg.get(i);
    if (before) {
      for (const reply of before) {
        indexByKey.set(`reply:${reply.id}`, cursor++);
      }
    }
    const msg = visibleMessages[i]!;
    if (
      msg.kind === "reference" &&
      msg.reference?.refKind === "router_reply" &&
      msg.reference.refId &&
      referencedReplyIds.has(msg.reference.refId)
    ) {
      indexByKey.set(`reply:${msg.reference.refId}`, cursor++);
    } else if (isVisibleTimelineMessage(msg)) {
      indexByKey.set(`msg:${msg.id}`, cursor++);
    }
    const after = afterMsg.get(i);
    if (after) {
      for (const reply of after) {
        indexByKey.set(`reply:${reply.id}`, cursor++);
      }
    }
  }
  for (const reply of afterEnd) {
    indexByKey.set(`reply:${reply.id}`, cursor++);
  }
  return { indexByKey };
}

function isOriginBeforeReply(
  timeline: VisibleChatTimeline,
  originMessageId: string,
  replyKey: string,
): boolean {
  const originIdx = timeline.indexByKey.get(`msg:${originMessageId}`);
  const replyIdx = timeline.indexByKey.get(replyKey);
  if (originIdx === undefined || replyIdx === undefined) return false;
  return originIdx < replyIdx;
}

/**
 * Returns true ONLY when the assistant reply sits immediately below its origin
 * user message with zero other visible user or assistant bubbles in between.
 */
function isImmediatelyAfterOrigin(
  timeline: VisibleChatTimeline,
  originMessageId: string,
  replyKey: string,
): boolean {
  const originIdx = timeline.indexByKey.get(`msg:${originMessageId}`);
  const replyIdx = timeline.indexByKey.get(replyKey);
  if (originIdx === undefined || replyIdx === undefined) return false;
  return originIdx === replyIdx - 1;
}

interface PickedOriginPrompt {
  readonly prompt: AssistantOriginPrompt;
  readonly originUserMessageId: string;
}

function resolveUserMessageOriginPrompt(
  message: ConversationMessage,
  context: OriginContext,
  taskId?: string,
  reportSummary?: ReturnType<typeof summarizeOriginText>,
): PickedOriginPrompt | undefined {
  const raw = messageRawPromptText(message);
  const inputSummary = reportSummary?.excerpt ? reportSummary :
    summarizeOriginText(copyableMessageText(message) ? raw : "");
  const parts = (message.input ?? message.notice?.input)?.content;
  const summary = inputSummary.excerpt ? inputSummary :
    clipOriginExcerpt(extractMarkdownImageFallback(raw) || extractMediaPartsFallback(parts));
  const quotedAssistant = extractExplicitAssistantQuote(message, context.mentions);
  if (quotedAssistant) {
    const quotedSummary = summarizeQuotedAssistantOrigin(quotedAssistant, context);
    return {
      originUserMessageId: message.id,
      prompt: {
        messageId: quotedAssistant.messageId,
        answeredMessageId: message.id,
        sourceRole: "assistant",
        taskId,
        ...quotedSummary,
        ...(inputSummary.excerpt
          ? {
              userPromptExcerpt: inputSummary.excerpt,
              userPromptTruncated: inputSummary.truncated,
            }
          : {}),
      },
    };
  }
  if (summary.excerpt) {
    return {
      originUserMessageId: message.id,
      prompt: {
        messageId: message.id,
        answeredMessageId: message.id,
        sourceRole: "user",
        taskId,
        ...summary,
      },
    };
  }
  return undefined;
}

function pickOriginPrompt(
  users: readonly UserMessageEntry[],
  context: OriginContext,
  taskId?: string,
): PickedOriginPrompt | undefined {
  for (const { message } of users) {
    const picked = resolveUserMessageOriginPrompt(message, context, taskId);
    if (picked) return picked;
  }
  return undefined;
}

function dispatchOriginPrompts(
  prompt: AssistantOriginPrompt | undefined, links: readonly RouterRunTaskLink[] | undefined,
  taskId: string | undefined, adjacent: boolean,
): readonly AssistantOriginPrompt[] {
  if (!prompt || adjacent) return [];
  const dispatch = links?.filter(link => link.relation === "dispatch" && (!taskId || link.taskThreadId === taskId));
  if (dispatch?.length === 1 && dispatch[0]?.taskRunId) {
    return [{ ...prompt, taskId: dispatch[0].taskThreadId, taskRunId: dispatch[0].taskRunId }];
  }
  return [{ ...prompt, taskId }];
}

interface ResolvedReportOrigin {
  readonly originPrompts: readonly AssistantOriginPrompt[];
  readonly automationRunId?: string;
  readonly adjacent?: boolean;
}

function haveSameReportOrigin(links: readonly RouterRunTaskLink[]): boolean {
  const [first] = links;
  if (!first) return false;
  if (links.length <= 1) return true;
  if (!first.originInputId) return false;
  return links.every(
    (edge) =>
      edge.originInputId === first.originInputId &&
      (edge.originMessageId ?? "") === (first.originMessageId ?? ""),
  );
}

function hasConflictingSameRunUserMessage(
  deliveredSameRunUsers: readonly UserMessageEntry[] | undefined,
  reportLinks: readonly RouterRunTaskLink[],
): boolean {
  if (!deliveredSameRunUsers?.length) return false;
  const singleOriginMessageId =
    reportLinks.length > 0 && haveSameReportOrigin(reportLinks)
      ? reportLinks[0]!.originMessageId
      : undefined;
  return deliveredSameRunUsers.some(
    ({ message }) =>
      !isUndeliveredSameRunUser(message) &&
      (!singleOriginMessageId || message.id !== singleOriginMessageId),
  );
}

function resolveReportOriginPrompts(
  links: readonly RouterRunTaskLink[],
  replyKey: string,
  context: OriginContext,
): ResolvedReportOrigin {
  const [link] = links;
  if (!link) return { originPrompts: [] };
  const { originMessageId, originPromptExcerpt, originRunId, taskRunId, taskThreadId } = link;
  // A combined reply can show a single origin only if every report names the same input.
  if (!haveSameReportOrigin(links)) {
    return { originPrompts: [] };
  }
  const sameTaskRun = links.every(edge => edge.taskThreadId === taskThreadId && edge.taskRunId === taskRunId);
  const task = sameTaskRun ? { taskId: taskThreadId, taskRunId } : {};
  const raw = originPromptExcerpt ?? "";
  const summary = summarizeOriginText(raw);
  const message = originMessageId ? context.messagesById.get(originMessageId) : undefined;
  if (originRunId && (message ? isAutomationInputMessage(message) :
      !originMessageId && context.automationOriginByRunId.has(originRunId))) {
    return { originPrompts: [], automationRunId: originRunId };
  }
  if (message && isVisibleUserMessage(message)) {
    if (isImmediatelyAfterOrigin(context.timeline, message.id, replyKey)) {
      return { originPrompts: [], adjacent: true };
    }
    const picked = resolveUserMessageOriginPrompt(message, context, task.taskId, summary);
    if (picked) return { originPrompts: [{ ...picked.prompt, ...task }] };
  }
  // A paged-out input can only resolve quotes whose payload is self-contained.
  const quotedAssistant = extractExplicitAssistantQuoteFromText(raw);
  if (quotedAssistant) {
    return {
      originPrompts: [{
        ...task,
        messageId: quotedAssistant.messageId,
        answeredMessageId: originMessageId,
        sourceRole: "assistant",
        ...summarizeQuotedAssistantOrigin(quotedAssistant, context),
        ...(summary.excerpt ? { userPromptExcerpt: summary.excerpt, userPromptTruncated: summary.truncated } : {}),
      }],
    };
  }
  if (summary.excerpt || originMessageId) {
    const excerpt = summary.excerpt ||
      clipOriginExcerpt(extractMarkdownImageFallback(raw)).excerpt ||
      t("agent.conversation.pins.attachmentFallback");
    return {
      originPrompts: [{ ...task, messageId: originMessageId, answeredMessageId: originMessageId, sourceRole: "user", ...summary, excerpt }],
    };
  }
  return { originPrompts: [] };
}

function messageTimestampMs(message: ConversationMessage): number | undefined {
  const candidates = [
    message.occurredAtUnixMs,
    message.createdAtUnixMs,
    message.clientSubmittedAtUnixMs,
  ];
  for (const raw of candidates) {
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return undefined;
}

interface DispatchReply {
  readonly id: string;
  readonly runId: string;
  readonly messageId?: string;
  readonly directTaskThreadId?: string;
}

interface DispatchAnchorContext {
  readonly currentThreadId: string;
  readonly runLinksByRunId: ReadonlyMap<string, readonly RouterRunTaskLink[]>;
  readonly dispatchThreadsByRun: ReadonlyMap<string, ReadonlySet<string>>;
  readonly runningRunIds?: ReadonlySet<string>;
}

function anchorReplyDispatches(
  replies: readonly DispatchReply[],
  { currentThreadId, runLinksByRunId, dispatchThreadsByRun, runningRunIds }: DispatchAnchorContext,
): Map<string, Set<string>> {
  const repliesByRun = new Map<string, DispatchReply[]>();
  for (const reply of replies) {
    const runReplies = repliesByRun.get(reply.runId);
    if (runReplies) runReplies.push(reply);
    else repliesByRun.set(reply.runId, [reply]);
  }

  const anchoredByReplyId = new Map<string, Set<string>>();
  const recordAnchor = (replyId: string, threadId: string) => {
    const anchored = anchoredByReplyId.get(replyId);
    if (anchored) anchored.add(threadId);
    else anchoredByReplyId.set(replyId, new Set([threadId]));
  };

  for (const [runId, threads] of dispatchThreadsByRun) {
    const runReplies = repliesByRun.get(runId);
    if (!runReplies) continue;
    const lastReply = runReplies.at(-1);
    const replyByMessageId = new Map<string, DispatchReply>();
    for (const reply of runReplies) {
      if (reply.messageId) replyByMessageId.set(reply.messageId, reply);
    }
    const links = runLinksByRunId.get(runId);
    for (const threadId of threads) {
      if (!threadId || threadId === currentThreadId) continue;
      const dispatchLinks =
        links?.filter((item) => item.relation === "dispatch" && item.taskThreadId === threadId) ?? [];
      const anchoredMessageIds = dispatchLinks
        .map((item) => item.messageId?.trim())
        .filter((id): id is string => Boolean(id));
      if (anchoredMessageIds.length > 0) {
        for (const msgId of anchoredMessageIds) {
          const exact = replyByMessageId.get(msgId);
          if (exact) recordAnchor(exact.id, threadId);
        }
        continue;
      }
      // Direct channel reply carrying taskThreadId/handoffId always owns its Task.
      const directReply = runReplies.find((reply) => reply.directTaskThreadId === threadId);
      if (directReply) {
        recordAnchor(directReply.id, threadId);
        continue;
      }
      // In-flight running Router Run (before settlement records messageId):
      // anchor transiently on the Run's latest visible reply until settlement.
      // Settled Runs without a recorded messageId must not guess lastReply.
      if (!runningRunIds || runningRunIds.has(runId)) {
        if (lastReply) recordAnchor(lastReply.id, threadId);
      }
    }
  }
  return anchoredByReplyId;
}

export function resolveTaskReportRunId(
  links: readonly RouterRunTaskLink[] | undefined,
  threadId: string,
  fallbackByThreadId?: ReadonlyMap<string, string>,
): string | undefined {
  let matched: string | undefined;
  for (const link of links ?? []) {
    if (link.relation !== "report" || link.taskThreadId !== threadId) continue;
    const runId = link.taskRunId?.trim();
    if (runId) matched = runId;
  }
  if (matched) return matched;
  const fallback = fallbackByThreadId?.get(threadId)?.trim();
  return fallback || undefined;
}

export interface TaskTraceCache {
  readonly directReplies: WeakMap<ConversationMessage, AssistantMessageTrace>;
}

export function buildConversationTaskTrace(input: DispatchAnchorContext & {
  readonly cache?: TaskTraceCache;
  readonly visibleMessages: readonly ConversationMessage[];
  readonly allMessages?: readonly ConversationMessage[];
  readonly origin?: string;
  readonly relatedThreadsByRun: ReadonlyMap<string, ReadonlySet<string>>;
  readonly reportOnlyThreadsByRun?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly reportTaskRunIdByRouterRun?: ReadonlyMap<string, ReadonlyMap<string, string>>;
  readonly threadTitlesById: ReadonlyMap<string, string>;
  readonly channelReplies?: readonly ChannelReplyTimelineEntry[];
  readonly threadIdByHandoffId?: ReadonlyMap<string, string>;
  readonly dispatchedThreadsByMessageId?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly mentions?: ReadonlyMap<string, string>;
}): ConversationTaskTrace {
  const {
    visibleMessages,
    allMessages,
    currentThreadId,
    runLinksByRunId,
    dispatchThreadsByRun,
    runningRunIds,
    relatedThreadsByRun,
    reportOnlyThreadsByRun,
    reportTaskRunIdByRouterRun,
    threadTitlesById,
    channelReplies,
    threadIdByHandoffId,
    mentions,
  } = input;

  const automationOriginByRunId = buildAutomationOriginByRunId(
    allMessages?.length ? allMessages : visibleMessages,
  );

  const dispatchedThreadsByMessageId =
    input.dispatchedThreadsByMessageId ??
    anchorConversationDispatches({
      ...input,
      visibleMessages,
      channelReplies,
      threadIdByHandoffId,
    }).byMessageId;

  const userMessagesByRunId = new Map<string, UserMessageEntry[]>();
  for (const [index, message] of visibleMessages.entries()) {
    if (!message.runId || !isVisibleUserMessage(message)) continue;
    const users = userMessagesByRunId.get(message.runId) ?? [];
    users.push({ message, index });
    userMessagesByRunId.set(message.runId, users);
  }
  const messagesById = new Map<string, ConversationMessage>();
  for (const message of allMessages ?? []) {
    if (message.id) messagesById.set(message.id, message);
  }
  for (const message of visibleMessages) {
    if (message.id) messagesById.set(message.id, message);
  }
  const channelRepliesByAttachmentId = new Map<string, ChannelReplyTimelineEntry>();
  for (const reply of channelReplies ?? []) {
    if (reply.id) channelRepliesByAttachmentId.set(`channel-reply:${reply.id}`, reply);
  }
  const reportLinksByInputId = new Map<string, RouterRunTaskLink[]>();
  let totalConversationReportLinks = 0;
  let conversationReportLinksWithInputId = 0;
  for (const runLinks of runLinksByRunId.values()) {
    for (const link of runLinks) {
      if (link.relation === "dispatch") continue;
      totalConversationReportLinks += 1;
      if (!link.inputId) continue;
      conversationReportLinksWithInputId += 1;
      const bucket = reportLinksByInputId.get(link.inputId);
      if (bucket) bucket.push(link);
      else reportLinksByInputId.set(link.inputId, [link]);
    }
  }
  const originContext: OriginContext = {
    timeline: buildVisibleChatTimeline(visibleMessages, channelReplies),
    userMessagesByRunId,
    automationOriginByRunId,
    messagesById,
    channelRepliesByAttachmentId,
    reportLinksByInputId,
    hasReportLinkInputIds:
      totalConversationReportLinks > 0 &&
      conversationReportLinksWithInputId === totalConversationReportLinks,
    mentions,
  };
  const taskIdsByMessageId = new Map<string, string[]>();
  const messageIdsByTaskId = new Map<string, string[]>();

  const recordMessageTasks = (messageId: string, ids: readonly string[]) => {
    if (!ids.length) return;
    let list = taskIdsByMessageId.get(messageId);
    if (!list) {
      list = [];
      taskIdsByMessageId.set(messageId, list);
    }
    for (const id of ids) {
      if (!id || id === currentThreadId) continue;
      pushUnique(list, id);
      let taskMsgs = messageIdsByTaskId.get(id);
      if (!taskMsgs) {
        taskMsgs = [];
        messageIdsByTaskId.set(id, taskMsgs);
      }
      pushUnique(taskMsgs, messageId);
    }
  };

  const byMessageId = new Map<string, AssistantMessageTrace>();
  const claimedReportRuns = new Set<string>();

  for (let index = 0; index < visibleMessages.length; index += 1) {
    const message = visibleMessages[index]!;
    const links = message.runId ? runLinksByRunId.get(message.runId) : undefined;
    const allRunReportLinks = links?.filter((link) => link.relation !== "dispatch") ?? [];
    const hasAnchoredReports = allRunReportLinks.some((link) => Boolean(link.messageId));
    const runIsSettled = Boolean(runningRunIds && message.runId && !runningRunIds.has(message.runId));
    const reportLinks = hasAnchoredReports || runIsSettled
      ? allRunReportLinks.filter((link) => link.messageId === message.id)
      : allRunReportLinks;
    const runDispatches = message.runId ? dispatchThreadsByRun.get(message.runId) : undefined;
    const relatedThreads = message.runId ? relatedThreadsByRun.get(message.runId) : undefined;

    if (isVisibleUserMessage(message)) {
      if (runDispatches && !isRequeuedSteer(message)) {
        recordMessageTasks(message.id, [...runDispatches].filter(
          (id) => !allRunReportLinks.some((link) => link.taskThreadId === id),
        ));
      }
      continue;
    }

    if (!isVisibleAssistantReply(message)) {
      if (runDispatches || relatedThreads) {
        recordMessageTasks(message.id, [...(runDispatches ?? []), ...(relatedThreads ?? [])]);
      }
      continue;
    }

    const anchoredDispatches = dispatchedThreadsByMessageId.get(message.id);

    const sameRunUsers = message.runId ? userMessagesByRunId.get(message.runId) : undefined;
    const isReportRun = reportLinks.length > 0;
    // In dialogue view after reload, handoff_report notices are filtered out on the server.
    // A run with no initiating primary user prompt (either zero visible user messages or only
    // mid-run steered guidance, or an explicit published task report) is an async callback run.
    const allSameRunUsersSteered = Boolean(
      sameRunUsers?.length && sameRunUsers.every((entry) => isSteeredUserMessage(entry.message)),
    );
    const deliveredSameRunUsers = sameRunUsers?.filter(
      (entry) => entry.index < index && !isRequeuedSteer(entry.message),
    );
    const deliveredConflictUsers = deliveredSameRunUsers?.filter(
      (entry) => !isUndeliveredSameRunUser(entry.message),
    );
    const reportedThreads = hasAnchoredReports || runIsSettled
      ? reportLinks
          .map((link) => link.taskThreadId)
          .filter((id) => Boolean(id) && !anchoredDispatches?.has(id))
      : [...(relatedThreads ?? [])].filter((id) => !runDispatches?.has(id));
    const isAsyncCallbackRun =
      !deliveredSameRunUsers?.length ||
      isReportRun ||
      allSameRunUsersSteered ||
      reportedThreads.length > 0;

    const linkIds = [...(anchoredDispatches ?? [])];
    // A progress-only reply does not consume a report. A fresh user dispatch
    // cannot inherit an unrelated report merely because it shares the Run.
    const canInheritReport = hasAnchoredReports || runIsSettled
      ? reportedThreads.length > 0
      : !claimedReportRuns.has(message.runId) &&
        (!anchoredDispatches?.size || !hasConflictingSameRunUserMessage(deliveredSameRunUsers, reportLinks));
    if (canInheritReport) linkIds.push(...reportedThreads);

    // All tasks this assistant message participates in (for focus/脉络).
    recordMessageTasks(message.id, linkIds);

    // A direct adjacent reply has no origin header. Its trace depends only
    // on the ordered dispatches, their titles and kinds. Reports and quotes
    // spanning other bubbles must resolve against the current timeline.
    const adjacent = Boolean(deliveredSameRunUsers?.length && isImmediatelyAfterOrigin(
      originContext.timeline, deliveredSameRunUsers.at(-1)!.message.id, `msg:${message.id}`,
    ));
    const cache = message.status === "completed" && adjacent && !isAsyncCallbackRun &&
      !reportOnlyThreadsByRun?.get(message.runId)?.size
      ? input.cache?.directReplies : undefined;
    const cached = cache?.get(message);
    if (cached && cached.taskLinks.length === linkIds.length &&
        cached.taskLinks.every((link, i) => link.threadId === linkIds[i] &&
          link.title === (threadTitlesById.get(link.threadId) || link.threadId) &&
          link.dispatchKind === resolveTaskDispatchKind(links, link.threadId, message.id) &&
          link.dispatchTaskRunId === resolveTaskDispatchRunId(links, link.threadId, message.id))) {
      byMessageId.set(message.id, cached);
      continue;
    }

    const fallbackReportRunIds = message.runId
      ? reportTaskRunIdByRouterRun?.get(message.runId)
      : undefined;
    const taskLinks: AssistantTaskLink[] = linkIds.map((threadId) => {
      const dispatched = anchoredDispatches?.has(threadId) ?? false;
      const reportTaskRunId = dispatched
        ? undefined
        : resolveTaskReportRunId(links, threadId, fallbackReportRunIds);
      return {
        threadId,
        title: threadTitlesById.get(threadId) || threadId,
        tone: taskAccentTone(threadId),
        ...(dispatched
          ? {
              dispatched: true,
              dispatchKind: resolveTaskDispatchKind(links, threadId, message.id),
              dispatchTaskRunId: resolveTaskDispatchRunId(links, threadId, message.id),
            }
          : {}),
        ...(reportTaskRunId ? { reportTaskRunId } : {}),
      };
    });

    if (message.runId && taskLinks.some((link) => !link.dispatched)) {
      claimedReportRuns.add(message.runId);
    }

    const resolveReplyAutomationOrigin = (
      relatedRunIds: readonly string[],
    ): AssistantOriginAutomation | undefined => {
      if (message.runId && automationOriginByRunId.has(message.runId)) {
        return automationOriginByRunId.get(message.runId);
      }
      for (const tid of relatedRunIds) {
        if (tid && automationOriginByRunId.has(tid)) {
          return automationOriginByRunId.get(tid);
        }
      }
      return undefined;
    };

    let originPrompts: readonly AssistantOriginPrompt[] = [];
    let originAutomation: AssistantOriginAutomation | undefined;
    let answeredMessageIds: readonly string[] | undefined;
    const reportOriginRunIds = reportLinks
      .map((link) => link.originRunId)
      .filter((tid): tid is string => Boolean(tid));
    if (isReportRun) {
      if (!hasConflictingSameRunUserMessage(deliveredSameRunUsers, reportLinks)) {
        const resolved = resolveReportOriginPrompts(
          reportLinks,
          `msg:${message.id}`,
          originContext,
        );
        originPrompts = resolved.originPrompts;
        if (!haveSameReportOrigin(reportLinks)) {
          answeredMessageIds = reportLinks.flatMap((link) => link.originMessageId || []);
        }
        if (resolved.automationRunId) {
          originAutomation =
            resolveReplyAutomationOrigin([resolved.automationRunId, ...reportOriginRunIds]) ?? {};
        } else if (!originPrompts.some(prompt => prompt.excerpt) && !resolved.adjacent) {
          originAutomation = resolveReplyAutomationOrigin(reportOriginRunIds);
          if (originAutomation) originPrompts = [];
        }
      }
    } else if (!isAsyncCallbackRun && !adjacent && deliveredSameRunUsers?.length) {
      if (deliveredSameRunUsers.some(({ message: userMsg }) => isAutomationInputMessage(userMsg))) {
        originAutomation = resolveReplyAutomationOrigin([message.runId]) ?? {};
      } else {
        const picked = pickOriginPrompt(deliveredSameRunUsers.toReversed(), originContext);
        const taskId = picked ? taskIdsByMessageId.get(picked.originUserMessageId)?.[0] ?? linkIds[0] : undefined;
        originPrompts = dispatchOriginPrompts(picked?.prompt, anchoredDispatches?.size ? links : undefined, taskId, adjacent);
      }
    } else if (isAsyncCallbackRun) {
      if (!deliveredConflictUsers?.length) {
        originAutomation = resolveReplyAutomationOrigin(reportOriginRunIds);
      }
    }

    const primaryTaskId = originPrompts[0]?.taskId ?? linkIds[0];
    const trace: AssistantMessageTrace = {
      originPrompts,
      ...(answeredMessageIds ? { answeredMessageIds } : {}),
      ...(originAutomation ? { originAutomation } : {}),
      taskLinks,
      ...(primaryTaskId ? { primaryTaskId } : {}),
    };
    cache?.set(message, trace);
    byMessageId.set(message.id, trace);
  }

  return {
    claimedReportRuns,
    byMessageId,
    taskIdsByMessageId,
    messageIdsByTaskId,
    userMessagesByRunId,
    originContext,
  };
}

export function resolveChannelReplyOrigin(input: {
  readonly replyId: string;
  readonly runId?: string;
  readonly inputId?: string;
  readonly isReportRun?: boolean;
  readonly links?: readonly RouterRunTaskLink[];
  readonly taskThreadId?: string;
  readonly originContext: OriginContext;
}): {
  readonly originPrompts: readonly AssistantOriginPrompt[];
  readonly originAutomation?: AssistantOriginAutomation;
} {
  const {
    replyId,
    runId,
    inputId,
    isReportRun = false,
    links,
    taskThreadId,
    originContext,
  } = input;

  const { automationOriginByRunId, timeline, userMessagesByRunId } = originContext;
  const replyKey = `reply:${replyId}`;
  const resolveAutomationFallback = (
    relatedRunIds: readonly string[],
  ): AssistantOriginAutomation | undefined => {
    if (runId && automationOriginByRunId.has(runId)) {
      return automationOriginByRunId.get(runId);
    }
    for (const tid of relatedRunIds) {
      if (tid && automationOriginByRunId.has(tid)) {
        return automationOriginByRunId.get(tid);
      }
    }
    return undefined;
  };

  const currentRunReportLinks =
    links?.filter((link) => link.relation !== "dispatch") ?? [];
  const exactInputReportLinks = inputId
    ? (() => {
        const inRun = currentRunReportLinks.filter((link) => link.inputId === inputId);
        if (inRun.length > 0) return inRun;
        return originContext.reportLinksByInputId?.get(inputId) ?? [];
      })()
    : [];
  const hasExplicitInputMatch = exactInputReportLinks.length > 0;
  const backendProvidesReportInputIds =
    currentRunReportLinks.length > 0
      ? currentRunReportLinks.every((link) => Boolean(link.inputId))
      : Boolean(originContext.hasReportLinkInputIds);
  const reportLinks = hasExplicitInputMatch
    ? exactInputReportLinks
    : inputId && backendProvidesReportInputIds
      ? []
      : currentRunReportLinks.filter(
          (link) =>
            (!inputId || !link.inputId) &&
            (!taskThreadId || link.taskThreadId === taskThreadId),
        );
  if (
    !hasExplicitInputMatch &&
    reportLinks.length === 0 &&
    inputId &&
    taskThreadId &&
    (backendProvidesReportInputIds ||
      currentRunReportLinks.some((link) => Boolean(link.inputId)))
  ) {
    return { originPrompts: [] };
  }
  const reportOriginRunIds = reportLinks
    .map((link) => link.originRunId)
    .filter((tid): tid is string => Boolean(tid));
  const sameRunUsers = runId ? userMessagesByRunId.get(runId) : undefined;
  const allSameRunUsersSteered = Boolean(
    sameRunUsers?.length && sameRunUsers.every((entry) => isSteeredUserMessage(entry.message)),
  );
  const replyInTimeline = timeline.indexByKey.has(replyKey);
  const deliveredSameRunUsers = sameRunUsers?.filter(
    ({ message }) =>
      !isRequeuedSteer(message) &&
      (!replyInTimeline || isOriginBeforeReply(timeline, message.id, replyKey)),
  );
  const deliveredConflictUsers = deliveredSameRunUsers?.filter(
    ({ message }) => !isUndeliveredSameRunUser(message),
  );
  const explicitlyBoundReport = Boolean(taskThreadId) || hasExplicitInputMatch;

  if (reportLinks.length > 0) {
    if (!explicitlyBoundReport && hasConflictingSameRunUserMessage(deliveredSameRunUsers, reportLinks)) {
      return { originPrompts: [] };
    }
    const resolved = resolveReportOriginPrompts(reportLinks, replyKey, originContext);
    if (resolved.adjacent) return { originPrompts: [] };
    if (resolved.originPrompts.some(prompt => prompt.excerpt)) {
      return { originPrompts: resolved.originPrompts };
    }
    if (resolved.automationRunId) {
      return {
        originPrompts: [],
        originAutomation:
          resolveAutomationFallback([resolved.automationRunId, ...reportOriginRunIds]) ?? {},
      };
    }
    const automation = resolveAutomationFallback(reportOriginRunIds);
    return automation ? { originPrompts: [], originAutomation: automation } : { originPrompts: resolved.originPrompts };
  }

  const isAsyncOrReportRun = isReportRun || allSameRunUsersSteered;

  if (deliveredSameRunUsers?.length && !isAsyncOrReportRun) {
    const adjacent = isImmediatelyAfterOrigin(timeline, deliveredSameRunUsers.at(-1)!.message.id, replyKey);
    if (deliveredSameRunUsers.some(({ message }) => isAutomationInputMessage(message))) {
      return adjacent ? { originPrompts: [] } : {
        originPrompts: [], originAutomation: resolveAutomationFallback(runId ? [runId] : []) ?? {},
      };
    }
    const picked = pickOriginPrompt(deliveredSameRunUsers.toReversed(), originContext, taskThreadId);
    return { originPrompts: dispatchOriginPrompts(picked?.prompt, links, taskThreadId, adjacent) };
  }

  if (!explicitlyBoundReport && deliveredConflictUsers?.length) {
    return { originPrompts: [] };
  }

  const automation = resolveAutomationFallback(reportOriginRunIds);
  return automation ? { originPrompts: [], originAutomation: automation } : { originPrompts: [] };
}

export function anchorConversationDispatches(input: DispatchAnchorContext & {
  readonly visibleMessages: readonly ConversationMessage[];
  readonly allMessages?: readonly ConversationMessage[];
  readonly channelReplies?: readonly Pick<PublishedReply, "id" | "runId" | "createdAt" | "taskThreadId" | "handoffId">[];
  readonly threadIdByHandoffId?: ReadonlyMap<string, string>;
}): {
  readonly byMessageId: Map<string, Set<string>>;
  readonly byChannelReplyId: Map<string, Set<string>>;
} {
  const { visibleMessages, allMessages, channelReplies, threadIdByHandoffId } = input;
  const refMessageIdByReplyId = new Map<string, string>();
  for (const list of [allMessages ?? [], visibleMessages]) {
    for (const message of list) {
      if (
        message.kind === "reference" &&
        message.reference?.refKind === "router_reply" &&
        message.reference.refId &&
        message.id
      ) {
        refMessageIdByReplyId.set(message.reference.refId, message.id);
      }
    }
  }
  const combined: DispatchReply[] = [];
  for (const message of visibleMessages) {
    if (!message.runId || !isVisibleAssistantReply(message)) continue;
    combined.push({
      id: `msg:${message.id}`,
      runId: message.runId,
      messageId: message.id,
    });
  }
  for (const reply of channelReplies ?? []) {
    if (!reply.runId) continue;
    combined.push({
      id: `reply:${reply.id}`,
      runId: reply.runId,
      messageId: refMessageIdByReplyId.get(reply.id),
      directTaskThreadId:
        reply.taskThreadId ||
        (reply.handoffId ? threadIdByHandoffId?.get(reply.handoffId) : undefined),
    });
  }
  const anchored = anchorReplyDispatches(combined, input);
  const byMessageId = new Map<string, Set<string>>();
  const byChannelReplyId = new Map<string, Set<string>>();
  for (const [key, threads] of anchored) {
    if (key.startsWith("msg:")) {
      byMessageId.set(key.slice(4), threads);
    } else if (key.startsWith("reply:")) {
      byChannelReplyId.set(key.slice(6), threads);
    }
  }
  return { byMessageId, byChannelReplyId };
}
