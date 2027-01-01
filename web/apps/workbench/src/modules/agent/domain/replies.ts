import { findRichTextMarkdownLinks, parseRichTextMentionHref } from "@dokod/ui-rich-text/core";
import { conversationMessageText, isAssistantCommentary } from "../../../shared/chat/conversation";
import { extractInlineChoices } from "../../../shared/chat/inlineChoices";
import { sanitizePlainFeedbackText } from "../../../shared/chat/plainFeedbackText";
import {
  stripLeadingMessageQuotesFromDisplayText,
  stripLeadingQuotePrefix,
} from "../../../shared/chat/textPreview";
import { t } from "../../../i18n";
import type { ConversationMessage, ReplyQuote } from "./models";
import { buildQuickReplyWithQuote, MESSAGE_QUOTE_MENTION_KIND } from "./messageQuoteMentions";

const TRAILING_TRUNCATED_MENTION = /\[((?:\\.|[^\]\\\n])+)\]\(mention:\/\/([^/\s?#)]*)[^)\s`]*$/u;

function formatMentionLabel(label: string, providerId: string): string {
  return providerId.trim().toLowerCase() === MESSAGE_QUOTE_MENTION_KIND
    ? label.replace(/^@/, "")
    : label;
}

function isEscapedAt(text: string, index: number): boolean {
  let slashes = 0;
  for (let at = index - 1; at >= 0 && text[at] === "\\"; at -= 1) slashes += 1;
  return slashes % 2 === 1;
}

export const SETTLED_REPLY_RUN_STATES: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "interrupted",
  "canceled",
]);

/** Whether the backend Thread `admitReply` contract accepts `{ messageId, version }` directly. */
export function canCanonicalReplyTo(message: ConversationMessage): boolean {
  return canReplyTo(message);
}

export function canReplyTo(
  message: ConversationMessage,
  options?: { readonly runSettled?: boolean },
): boolean {
  if (message.kind !== "text" || message.optimisticPrompt || message.child?.agentSessionId) return false;
  if (message.role === "assistant") {
    const settled =
      message.status === "completed" ||
      message.status === "interrupted" ||
      Boolean(options?.runSettled);
    return (
      !message.notice &&
      !isAssistantCommentary(message) &&
      settled &&
      message.semantics?.userVisibleAssistantResponse === true &&
      !!(conversationMessageText(message) ?? "").trim()
    );
  }
  return (
    message.role === "user" &&
    !!message.commandId &&
    (typeof conversationMessageText(message) === "string" || Array.isArray(message.input?.content))
  );
}

export function promptDisplayText(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  let cursor = 0;
  let result = "";
  for (const link of findRichTextMarkdownLinks(trimmed, { skipCode: true })) {
    const mention = parseRichTextMentionHref(link.href, link.label);
    if (!mention) continue;
    result += trimmed.slice(cursor, link.index) + formatMentionLabel(link.label, mention.providerId);
    cursor = link.to;
  }
  const tail = trimmed.slice(cursor);
  const truncated = TRAILING_TRUNCATED_MENTION.exec(tail);
  if (truncated && !isEscapedAt(tail, truncated.index) && tail[truncated.index - 1] !== "!") {
    const rawLabel = (truncated[1] ?? "").replace(/\\([\\[\]()])/g, "$1");
    result += tail.slice(0, truncated.index) + formatMentionLabel(rawLabel, truncated[2] ?? "");
    return result.trim();
  }
  return (result + tail).trim();
}
/**
 * Extracts raw message text while stripping leading quote prefixes from user
 * messages. Prefers the raw text over server-flattened `displayText` so
 * structured `mention://message-quote/...` links are stripped cleanly without
 * misclassifying ordinary user text that starts with quotation marks.
 */
export function messageRawPromptText(message: ConversationMessage): string {
  const raw = conversationMessageText(message)?.trim() ?? "";
  const display = message.displayText?.trim() ?? "";
  if (message.role === "user") {
    if (raw) {
      if (message.bodyTruncated && display) {
        const strippedDisplay = stripLeadingMessageQuotesFromDisplayText(raw, display);
        if (strippedDisplay) return strippedDisplay;
        if (!raw.includes("mention://message-quote/")) return stripLeadingQuotePrefix(display);
      }
      return stripLeadingQuotePrefix(raw);
    }
    if (display) return stripLeadingQuotePrefix(display);
  }
  return display || raw;
}
/** The text a reader sees for a message: its prose, or its attachment names. */
export function messageDisplayText(message: ConversationMessage): string {
  const raw = messageRawPromptText(message);
  return promptDisplayText(raw) || (message.input?.content?.map(b => `[${b.type}: ${b.name ?? t("agent.conversation.attachmentFallbackName")}]`).join(" ") ?? "");
}

export function draftReply(message: ConversationMessage): ReplyQuote {
  const raw = messageDisplayText(message);
  const cleaned =
    message.role === "assistant"
      ? extractInlineChoices(raw).body.trim() ||
        raw.trim() ||
        t("agent.conversation.taskTrace.quotedReplyFallback")
      : raw;
  const chars = Array.from(cleaned);
  return { target: { messageId: message.id, version: message.version }, sourceThreadId: message.threadId, runId: message.runId, role: message.role as "user" | "assistant", excerpt: chars.slice(0, 2000).join(""), truncated: chars.length > 2000 };
}

export function mergeQuickReplyDraft(current: string, choice: string): string {
  const trimmed = choice.trim();
  if (!trimmed) return current;
  if (!current.trim()) return trimmed;
  const blocks = current.split(/\r?\n(?:\s*\r?\n)+/u).map((block) => block.trim());
  if (blocks.includes(trimmed)) return current;
  return `${current.trimEnd()}\n\n${trimmed}`;
}

export function resolveQuickReplyDraft(
  choice: string,
  row: ConversationMessage | undefined,
  source?: {
    readonly messageId: string;
    readonly runId?: string;
    readonly rawText?: string;
    readonly bodyText: string;
    readonly taskTitle?: string;
    readonly replyQuote?: ReplyQuote;
  },
): { text: string; replyTo?: ReplyQuote } {
  const trimmed = sanitizePlainFeedbackText(choice);
  if (!trimmed) return { text: "" };
  if (trimmed.startsWith("/")) return { text: trimmed };
  // Choices can become clickable before the next durable checkpoint.
  const originalMessage = row?.preview?.store.current ?? row;
  if (originalMessage && canCanonicalReplyTo(originalMessage)) {
    return { text: trimmed, replyTo: draftReply(originalMessage) };
  }
  if (source?.replyQuote) {
    return { text: trimmed, replyTo: source.replyQuote };
  }
  if (originalMessage?.id) {
    const fallback = draftReply(originalMessage);
    if (fallback.excerpt.trim()) {
      return { text: trimmed, replyTo: fallback };
    }
  }
  if (source?.messageId) {
    const excerpt =
      source.bodyText.trim() ||
      (source.rawText ? extractInlineChoices(source.rawText).body.trim() : "") ||
      source.taskTitle?.trim() ||
      t("agent.conversation.taskTrace.quotedReplyFallback");
    const chars = Array.from(excerpt);
    return {
      text: trimmed,
      replyTo: {
        target: { messageId: source.messageId, version: "0" },
        sourceThreadId: "",
        runId: source.runId ?? "",
        role: "assistant",
        excerpt: chars.slice(0, 2000).join(""),
        truncated: chars.length > 2000,
      },
    };
  }
  return { text: trimmed };
}

export function resolveQuickReply(
  choice: string,
  row: ConversationMessage | undefined,
  source?: {
    readonly messageId: string;
    readonly rawText?: string;
    readonly bodyText: string;
    readonly taskTitle?: string;
  },
): { text: string; replyTo?: ReplyQuote } {
  const sanitizedChoice = sanitizePlainFeedbackText(choice);
  if (!sanitizedChoice) return { text: "" };
  if (sanitizedChoice.startsWith("/")) {
    return { text: sanitizedChoice };
  }
  // Choices can become clickable before the next durable checkpoint.
  const originalMessage = row?.preview?.store.current ?? row;
  if (originalMessage && canCanonicalReplyTo(originalMessage)) {
    return { text: sanitizedChoice, replyTo: draftReply(originalMessage) };
  }
  const sourceText = originalMessage
    ? conversationMessageText(originalMessage) ?? ""
    : source?.rawText ?? "";
  const bodyText = originalMessage
    ? extractInlineChoices(sourceText).body || source?.bodyText
    : source?.bodyText;
  const text = buildQuickReplyWithQuote({
    choice: sanitizedChoice,
    messageId: source?.messageId,
    bodyText,
    taskTitle: source?.taskTitle,
    sourceText,
    fallbackSummary: t("agent.conversation.taskTrace.quotedReplyFallback"),
  });
  return { text: text || sanitizedChoice };
}

export function draftChannelReplyQuote(input: {
  readonly replyAttachmentId: string;
  readonly runId?: string;
  readonly threadId: string;
  readonly text: string;
  readonly mediaParts?: readonly { readonly type?: string; readonly name?: string }[];
}): ReplyQuote | null {
  const cleanedText = promptDisplayText(input.text);
  const fallbackMedia =
    !cleanedText && input.mediaParts
      ? input.mediaParts
          .filter((part) => part.type && part.type !== "text")
          .map(
            (part) =>
              `[${part.type}: ${part.name?.trim() || t("agent.conversation.attachmentFallbackName")}]`,
          )
          .join(" ")
      : "";
  const source = (cleanedText || fallbackMedia).trim();
  if (!source || !input.replyAttachmentId) return null;
  const chars = Array.from(source);
  return {
    target: { messageId: input.replyAttachmentId, version: "0" },
    sourceThreadId: input.threadId,
    runId: input.runId ?? "",
    role: "assistant",
    excerpt: chars.slice(0, 2000).join(""),
    truncated: chars.length > 2000,
  };
}
export function messageReply(message: ConversationMessage): ReplyQuote | undefined {
  const value = message.input?.replyTo;
  if (!value?.target?.messageId || !value.target.version || (value.role !== "user" && value.role !== "assistant")) return;
  return {
    target: { messageId: value.target.messageId, version: value.target.version },
    role: value.role, excerpt: value.excerpt ?? "", truncated: value.truncated ?? false,
    runId: value.runId ?? "", sourceThreadId: value.sourceThreadId ?? "",
  };
}
