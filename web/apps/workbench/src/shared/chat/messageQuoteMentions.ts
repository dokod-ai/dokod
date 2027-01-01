import {
  createRichTextMentionMarkdown,
  findRichTextMarkdownLinks,
  parseRichTextMentionHref,
} from "@dokod/ui-rich-text/core";
import { stripMarkdownForPlainText } from "./textPreview";

export const MESSAGE_QUOTE_MENTION_KIND = "message-quote";
export const MESSAGE_QUOTE_MAX_COUNT = 32;
export const MESSAGE_QUOTE_MAX_TEXT = 12_000;
export const MESSAGE_QUOTE_MAX_CONTEXT = 64;
export const MESSAGE_QUOTE_MAX_BYTES = 64 * 1024;
export const MESSAGE_QUOTE_LABEL_CHARS = 32;
export const QUOTE_ORIGIN_MAX_TITLE = 300;
export const QUOTE_ORIGIN_MAX_LOCATION = 1_000;
export const QUOTE_ORIGIN_MAX_URL = 4_096;

export type MessageQuoteScope = "message" | "excerpt";

/** The place outside the conversation a quoted passage comes from. */
export interface QuoteOrigin {
  /** The page or document, e.g. "owner/repo#12". */
  readonly title: string;
  /** The place inside it, in words. */
  readonly location?: string;
  /** The http(s) address that opens it. */
  readonly url: string;
}

/** A passage of a message of this conversation. */
export interface ConversationQuotePayload {
  readonly messageId: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly startOffset?: number;
  readonly endOffset?: number;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly scope?: MessageQuoteScope;
  readonly origin?: undefined;
}

/** A passage of the place `origin` names. */
export interface OriginQuotePayload {
  readonly text: string;
  readonly scope: "excerpt";
  readonly origin: QuoteOrigin;
  readonly messageId?: undefined;
  readonly role?: undefined;
}

export type MessageQuotePayload = ConversationQuotePayload | OriginQuotePayload;

export interface ParsedMessageQuoteMention {
  readonly id: string;
  readonly label: string;
  readonly payload: MessageQuotePayload;
}

export interface LeadingMessageQuoteMention {
  readonly id: string;
  readonly href: string;
  readonly label: string;
  readonly payload: ConversationQuotePayload | null;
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

export function isExcerptMessageQuote(payload: MessageQuotePayload | null | undefined): boolean {
  if (!payload) return false;
  if (payload.scope === "excerpt") return true;
  if (payload.scope === "message") return false;
  return payload.startOffset !== undefined;
}

/**
 * Returns whether hovering a message-quote chip adds information beyond its
 * visible label (origin metadata, truncation, multi-line layout, or Markdown
 * formatting). Plain single-line quotes already displayed verbatim skip the
 * card tooltip so narrow-container CSS truncation can fall back to the pill's
 * overflow tooltip instead.
 */
export function shouldShowMessageQuoteTooltip(
  label: string,
  payload: MessageQuotePayload | null | undefined,
): boolean {
  if (!payload) return false;
  const trimmedText = payload.text.trim();
  if (!trimmedText) return false;
  if (payload.origin) return true;
  if (/[\r\n]/u.test(trimmedText)) return true;
  if (stripOuterQuoteMarks(label) !== trimmedText) return true;
  if (!isExcerptMessageQuote(payload)) {
    const plainText = stripMarkdownForPlainText(trimmedText, {
      stripFencedCode: false,
    });
    if (plainText !== trimmedText) return true;
  }
  return false;
}

export function toExcerptMessageQuotePayload(
  quote: Omit<ConversationQuotePayload, "scope" | "origin">,
): ConversationQuotePayload {
  return {
    messageId: quote.messageId,
    role: quote.role,
    text: quote.text,
    ...(quote.startOffset !== undefined && quote.endOffset !== undefined
      ? { startOffset: quote.startOffset, endOffset: quote.endOffset }
      : {}),
    ...(quote.prefix ? { prefix: quote.prefix } : {}),
    ...(quote.suffix ? { suffix: quote.suffix } : {}),
    scope: "excerpt",
  };
}

export function splitLeadingMessageQuoteMentions(
  text: string,
  mentions?: ReadonlyMap<string, string>,
): {
  readonly quotes: readonly LeadingMessageQuoteMention[];
  readonly body: string;
} {
  if (!text || !text.includes("mention://message-quote/")) {
    return { quotes: [], body: text };
  }
  const quotes: LeadingMessageQuoteMention[] = [];
  let cursor = 0;
  for (const link of findRichTextMarkdownLinks(text, { skipCode: true })) {
    if (/\S/u.test(text.slice(cursor, link.index))) break;
    const mention = parseRichTextMentionHref(link.href, link.label);
    if (!mention || mention.providerId.trim().toLowerCase() !== MESSAGE_QUOTE_MENTION_KIND) {
      break;
    }
    const payload = parseMessageQuotePayload(
      mention.scope?.payload ?? mentions?.get(`${MESSAGE_QUOTE_MENTION_KIND}/${mention.entityId}`),
    );
    if (payload?.origin || isExcerptMessageQuote(payload)) {
      break;
    }
    const rawLabel = mention.label.trim().replace(/^@/, "");
    const cleanLabel =
      stripOuterQuoteMarks(rawLabel) ||
      (payload ? stripOuterQuoteMarks(messageQuoteLabel(payload.text)) : "");
    quotes.push({
      id: mention.entityId.trim() || String(quotes.length),
      href: link.href,
      label: cleanLabel,
      payload,
    });
    cursor = link.to;
  }
  if (quotes.length === 0) {
    return { quotes: [], body: text };
  }
  const body = text.slice(cursor).replace(/^[\t \r\n]+/u, "");
  return { quotes, body };
}

export function messageQuoteLabel(text: string): string {
  const flat = text.replace(/\s+/gu, " ").trim();
  const chars = Array.from(flat);
  const body =
    chars.length > MESSAGE_QUOTE_LABEL_CHARS
      ? `${chars.slice(0, MESSAGE_QUOTE_LABEL_CHARS).join("")}…`
      : flat;
  return `“${body}”`;
}

export function createMessageQuotePlaceholder(
  id: string,
  label: string,
): string {
  return createRichTextMentionMarkdown({
    providerId: MESSAGE_QUOTE_MENTION_KIND,
    entityId: id,
    label: label.trim() || "“”",
  });
}

export function createMessageQuoteMention(
  payload: MessageQuotePayload,
  id: string = crypto.randomUUID(),
  label?: string,
): string {
  return createRichTextMentionMarkdown({
    providerId: MESSAGE_QUOTE_MENTION_KIND,
    entityId: id,
    label: label?.trim() || messageQuoteLabel(payload.text),
    scope: { payload: JSON.stringify(payload) },
  });
}

/** Counts `mention://message-quote/...` links outside code blocks/spans deterministically. */
export function countMessageQuoteMentions(text: string): number {
  if (!text || !text.includes("mention://message-quote/")) return 0;
  let count = 0;
  for (const link of findRichTextMarkdownLinks(text, { skipCode: true })) {
    const mention = parseRichTextMentionHref(link.href, link.label);
    if (mention?.providerId.trim().toLowerCase() === MESSAGE_QUOTE_MENTION_KIND) {
      count += 1;
    }
  }
  return count;
}

/** Collects entity IDs of `mention://message-quote/<id>` links outside code blocks/spans. */
export function extractMessageQuoteMentionIds(text: string): Set<string> {
  const ids = new Set<string>();
  if (!text || !text.includes("mention://message-quote/")) return ids;
  for (const link of findRichTextMarkdownLinks(text, { skipCode: true })) {
    const mention = parseRichTextMentionHref(link.href, link.label);
    if (mention?.providerId.trim().toLowerCase() !== MESSAGE_QUOTE_MENTION_KIND) continue;
    const id = mention.entityId.trim();
    if (id) ids.add(id);
  }
  return ids;
}

function stripInlineMarkdown(line: string): string {
  return stripMarkdownForPlainText(line, { stripFencedCode: false });
}

function quickReplyQuoteSummary(bodyText: string, taskTitle?: string): string {
  const title = taskTitle?.trim();
  if (title) return title;
  const lines = bodyText
    .split(/\r?\n/u)
    .map(stripInlineMarkdown)
    .filter(Boolean);
  if (lines.length === 0) return "";
  return lines[lines.length - 1]!;
}

const DEFAULT_QUICK_REPLY_QUOTE_FALLBACK = "Assistant reply";

/**
 * Prepends an inline MessageQuote mention to a clicked quick-reply choice so
 * both the user bubble and the Agent clearly associate the reply with its
 * source message across interleaved tasks.
 *
 * When a non-canonical target has rendered interactive choices yet both
 * `bodyText` and `taskTitle` are empty, falls back to bounded `sourceText` or
 * a localized fallback summary so the reply never degrades into an unquoted
 * plain-text message.
 */
export function buildQuickReplyWithQuote(input: {
  readonly choice: string;
  readonly messageId?: string;
  readonly bodyText?: string;
  readonly taskTitle?: string;
  readonly sourceText?: string;
  readonly fallbackSummary?: string;
}): string {
  const choice = input.choice.trim();
  if (!choice) return "";
  const messageId = input.messageId?.trim() ?? "";
  if (!messageId || messageId.length > 200) return choice;
  const rawBody = input.bodyText?.trim() ?? "";
  const taskTitle = input.taskTitle?.trim() ?? "";
  const rawSource = input.sourceText?.trim() ?? "";
  const fallback =
    input.fallbackSummary?.trim() || DEFAULT_QUICK_REPLY_QUOTE_FALLBACK;
  const quoteText = (rawBody || taskTitle || rawSource || fallback)
    .slice(0, MESSAGE_QUOTE_MAX_TEXT)
    .trim();
  const summary =
    quickReplyQuoteSummary(rawBody, taskTitle) ||
    quickReplyQuoteSummary(rawSource) ||
    fallback;
  const mention = createMessageQuoteMention(
    {
      messageId,
      role: "assistant",
      text: quoteText,
      scope: "message",
    },
    undefined,
    messageQuoteLabel(summary),
  );
  return `${mention} ${choice}`;
}

/**
 * Returns true when `text` contains at least one `mention://message-quote/...`
 * link, even if its payload is unavailable (e.g. a server-returned guidance
 * receipt placeholder after page reload).
 */
export function hasMessageQuoteMention(text: string): boolean {
  if (!text || !text.includes("mention://message-quote/")) return false;
  for (const link of findRichTextMarkdownLinks(text, { skipCode: true })) {
    const mention = parseRichTextMentionHref(link.href, link.label);
    if (mention?.providerId.trim().toLowerCase() === MESSAGE_QUOTE_MENTION_KIND) {
      return true;
    }
  }
  return false;
}

/**
 * Extracts `{ messageId, choice }` when a user input starts with a leading
 * message-quote mention followed by the clicked choice text.
 */
export function extractQuickReplySelectionFromInput(
  text: string,
  mentions?: ReadonlyMap<string, string>,
): { readonly messageId: string; readonly choice: string } | null {
  if (!text) return null;
  const leadingSpaces = text.length - text.trimStart().length;
  for (const link of findRichTextMarkdownLinks(text, { skipCode: true })) {
    if (link.index !== leadingSpaces) return null;
    const mention = parseRichTextMentionHref(link.href, link.label);
    if (!mention || mention.providerId.trim().toLowerCase() !== MESSAGE_QUOTE_MENTION_KIND) {
      return null;
    }
    const payload = parseMessageQuotePayload(
      mention.scope?.payload ?? mentions?.get(`${MESSAGE_QUOTE_MENTION_KIND}/${mention.entityId}`),
    );
    const choice = text.slice(link.to).trim();
    if (!payload?.messageId || !choice) return null;
    return { messageId: payload.messageId, choice };
  }
  return null;
}

export function extractMessageQuoteIdsFromInput(
  text: string,
  mentions?: ReadonlyMap<string, string>,
): readonly string[] {
  if (!text.includes("[")) return [];
  const messageIds = new Set<string>();
  for (const link of findRichTextMarkdownLinks(text, { skipCode: true })) {
    const mention = parseRichTextMentionHref(link.href, link.label);
    if (mention?.providerId.trim().toLowerCase() !== MESSAGE_QUOTE_MENTION_KIND) continue;
    const payload = parseMessageQuotePayload(
      mention.scope?.payload ?? mentions?.get(`${MESSAGE_QUOTE_MENTION_KIND}/${mention.entityId}`),
    );
    if (payload?.messageId) messageIds.add(payload.messageId);
  }
  return [...messageIds];
}

export function parseQuoteOrigin(value: unknown): QuoteOrigin | null {
  if (!value || typeof value !== "object") return null;
  const { title, location, url } = value as Record<string, unknown>;
  if (typeof title !== "string" || !title.trim() || title.length > QUOTE_ORIGIN_MAX_TITLE) return null;
  if (location !== undefined && (typeof location !== "string" || location.length > QUOTE_ORIGIN_MAX_LOCATION)) return null;
  if (typeof url !== "string" || url.length > QUOTE_ORIGIN_MAX_URL || !URL.canParse(url)) return null;
  const { protocol, username, password } = new URL(url);
  if ((protocol !== "https:" && protocol !== "http:") || username || password) return null;
  return { title, ...(location ? { location } : {}), url };
}

export function parseMessageQuotePayload(
  value: string | undefined,
): MessageQuotePayload | null {
  if (!value || new TextEncoder().encode(value).byteLength > MESSAGE_QUOTE_MAX_BYTES) {
    return null;
  }
  try {
    const raw = JSON.parse(value) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (raw.origin !== undefined) {
      const origin = parseQuoteOrigin(raw.origin);
      if (!origin || typeof raw.text !== "string" || !raw.text.trim() || raw.text.length > MESSAGE_QUOTE_MAX_TEXT) return null;
      return { text: raw.text, scope: "excerpt", origin };
    }
    if (raw.role !== "user" && raw.role !== "assistant") return null;
    if (
      typeof raw.messageId !== "string" ||
      !raw.messageId.trim() ||
      raw.messageId.trim() !== raw.messageId ||
      raw.messageId.length > 200
    ) {
      return null;
    }
    if (
      typeof raw.text !== "string" ||
      !raw.text.trim() ||
      raw.text.length > MESSAGE_QUOTE_MAX_TEXT
    ) {
      return null;
    }
    const hasStart = raw.startOffset !== undefined;
    const hasEnd = raw.endOffset !== undefined;
    if (hasStart !== hasEnd) return null;
    if (hasStart) {
      if (
        typeof raw.startOffset !== "number" ||
        typeof raw.endOffset !== "number" ||
        !Number.isSafeInteger(raw.startOffset) ||
        !Number.isSafeInteger(raw.endOffset) ||
        raw.startOffset < 0 ||
        raw.endOffset <= raw.startOffset
      ) {
        return null;
      }
    }
    if (
      raw.prefix !== undefined &&
      (typeof raw.prefix !== "string" || raw.prefix.length > 128)
    ) {
      return null;
    }
    if (
      raw.suffix !== undefined &&
      (typeof raw.suffix !== "string" || raw.suffix.length > 128)
    ) {
      return null;
    }
    if (
      raw.scope !== undefined &&
      raw.scope !== "" &&
      raw.scope !== "message" &&
      raw.scope !== "excerpt"
    ) {
      return null;
    }
    return {
      messageId: raw.messageId,
      role: raw.role,
      text: raw.text,
      ...(hasStart
        ? { startOffset: raw.startOffset as number, endOffset: raw.endOffset as number }
        : {}),
      ...(typeof raw.prefix === "string" && raw.prefix ? { prefix: raw.prefix } : {}),
      ...(typeof raw.suffix === "string" && raw.suffix ? { suffix: raw.suffix } : {}),
      ...(raw.scope === "message" || raw.scope === "excerpt" ? { scope: raw.scope } : {}),
    };
  } catch {
    return null;
  }
}

export function parseMessageQuoteMentionHref(
  href: string,
  label = "",
): ParsedMessageQuoteMention | null {
  const mention = parseRichTextMentionHref(href, label);
  if (!mention || mention.providerId.trim().toLowerCase() !== MESSAGE_QUOTE_MENTION_KIND) {
    return null;
  }
  const id = mention.entityId.trim();
  if (!id) return null;
  const payload = parseMessageQuotePayload(mention.scope?.payload);
  if (!payload) return null;
  const displayLabel = mention.label.trim().replace(/^@/, "") || messageQuoteLabel(payload.text);
  return { id, label: displayLabel, payload };
}

// --- DOM text capture & robust context-aware restore ---
// Adapted from OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors):
// src/lib/citations-dom.ts and src/lib/citations.ts, changed for dokod. OpenMausBot adapted its
// matching from T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.). See NOTICE.

type TextChunk = { node: Text; start: number; end: number };

const EXCLUDED_SELECTOR =
  "[data-agent-annotation-exclude], button, input, textarea, select, [role=button]:not([data-agent-quote-option='true']), [contenteditable], [hidden], [inert], [aria-hidden=true], script, style, template, noscript, svg";
const BLOCK_SELECTOR =
  "address, article, aside, blockquote, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, td, th, tr, ul";

function readSourceText(root: HTMLElement): { text: string; chunks: TextChunk[] } {
  const parts: string[] = [];
  const chunks: TextChunk[] = [];
  let length = 0;
  let separator = false;
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node as Text;
      if (!text.length) return;
      if (separator && length > 0) {
        parts.push("\n");
        length += 1;
      }
      separator = false;
      chunks.push({ node: text, start: length, end: length + text.length });
      parts.push(text.data);
      length += text.length;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    if (element.matches(EXCLUDED_SELECTOR)) return;
    const block = element.matches(BLOCK_SELECTOR);
    if (block || element.tagName === "BR") separator = true;
    for (const child of element.childNodes) visit(child);
    if (block) separator = true;
  };
  visit(root);
  return { text: parts.join(""), chunks };
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/gu, " ");
}

function splitsSurrogatePair(text: string, offset: number): boolean {
  if (offset <= 0 || offset >= text.length) return false;
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

export interface CapturedMessageQuote {
  readonly text: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly prefix: string;
  readonly suffix: string;
}

export function captureMessageQuoteInRoot(
  root: HTMLElement,
  range: Range,
): CapturedMessageQuote | null {
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return null;
  }
  const stream = readSourceText(root);
  let rawStart: number | null = null;
  let rawEnd = 0;
  for (const chunk of stream.chunks) {
    if (!range.intersectsNode(chunk.node)) continue;
    const start = range.startContainer === chunk.node ? range.startOffset : 0;
    const end = range.endContainer === chunk.node ? range.endOffset : chunk.node.length;
    if (start >= end) continue;
    rawStart ??= chunk.start + start;
    rawEnd = chunk.start + end;
  }
  if (rawStart === null || rawEnd <= rawStart) return null;
  while (rawStart < rawEnd && /\s/u.test(stream.text[rawStart]!)) rawStart += 1;
  while (rawEnd > rawStart && /\s/u.test(stream.text[rawEnd - 1]!)) rawEnd -= 1;
  if (rawEnd <= rawStart) return null;
  const quote = stream.text.slice(rawStart, rawEnd);
  if (!quote.trim()) return null;

  const normalized = normalizeWhitespace(stream.text);
  let startOffset = normalizeWhitespace(stream.text.slice(0, rawStart)).length;
  if (
    rawStart > 0 &&
    /\s/u.test(stream.text[rawStart - 1]!) &&
    /\s/u.test(stream.text[rawStart]!)
  ) {
    startOffset -= 1;
  }
  const endOffset = normalizeWhitespace(stream.text.slice(0, rawEnd)).length;
  if (endOffset <= startOffset) return null;

  let prefixStart = Math.max(0, startOffset - MESSAGE_QUOTE_MAX_CONTEXT);
  let suffixEnd = Math.min(normalized.length, endOffset + MESSAGE_QUOTE_MAX_CONTEXT);
  if (splitsSurrogatePair(normalized, prefixStart)) prefixStart += 1;
  if (splitsSurrogatePair(normalized, suffixEnd)) suffixEnd -= 1;

  return {
    text: quote,
    startOffset,
    endOffset,
    prefix: normalized.slice(prefixStart, startOffset),
    suffix: normalized.slice(endOffset, suffixEnd),
  };
}

function previousSignificantNodeBefore(node: Node): Node | null {
  let current: Node | null = node;
  while (current) {
    if (current.previousSibling) {
      let leaf: Node = current.previousSibling;
      while (leaf.lastChild) {
        leaf = leaf.lastChild;
      }
      if (leaf.nodeType !== Node.TEXT_NODE || /\S/u.test(leaf.textContent ?? "")) {
        return leaf;
      }
      current = leaf;
      continue;
    }
    current = current.parentNode;
  }
  return null;
}

function resolveQuoteEndpoint(
  node: Node,
  offset: number,
  edge: "start" | "end",
): Element | null {
  if (edge === "end" && offset === 0) {
    const previous = previousSignificantNodeBefore(node);
    if (previous) {
      return previous.nodeType === 1 ? (previous as Element) : previous.parentElement;
    }
  }
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  if (element?.closest("[data-agent-quote-source-message]") || node.nodeType !== 1) {
    return element;
  }
  const child = node.childNodes[edge === "start" ? offset : offset - 1];
  return child?.nodeType === 1 ? (child as Element) : child?.parentElement ?? null;
}

export interface CapturedSelectableQuote {
  readonly root: HTMLElement;
  readonly range: Range;
  readonly messageId: string;
  readonly role: "user" | "assistant";
  readonly captured: CapturedMessageQuote;
}

export function captureMessageQuoteSelection(
  row: HTMLElement,
  selectedRange: Range,
): CapturedSelectableQuote | null {
  const range = selectedRange.cloneRange();
  const start = resolveQuoteEndpoint(range.startContainer, range.startOffset, "start");
  const end = resolveQuoteEndpoint(range.endContainer, range.endOffset, "end");
  const startRoot = start?.closest<HTMLElement>('[data-agent-quote-selectable="true"]');
  const endRoot = end?.closest<HTMLElement>('[data-agent-quote-selectable="true"]');
  if (startRoot && endRoot && startRoot !== endRoot) return null;
  const root = startRoot ?? endRoot;
  const messageId = root?.dataset.agentQuoteSourceMessage;
  const role = root?.dataset.agentQuoteRole;
  if (
    !root ||
    !messageId ||
    (role !== "user" && role !== "assistant") ||
    !row.contains(root)
  ) {
    return null;
  }
  if (
    [start, end].some((element) => {
      const source = element?.closest("[data-agent-quote-source-message]");
      return Boolean(source && source !== root);
    })
  ) {
    return null;
  }
  const bounds = root.ownerDocument.createRange();
  bounds.selectNodeContents(root);
  if (!root.contains(range.startContainer)) {
    range.setStart(bounds.startContainer, bounds.startOffset);
  }
  if (!root.contains(range.endContainer)) {
    range.setEnd(bounds.endContainer, bounds.endOffset);
  }
  const captured = captureMessageQuoteInRoot(root, range);
  if (!captured) return null;
  return { root, range, messageId, role, captured };
}

function findNormalizedQuote(
  text: string,
  payload: ConversationQuotePayload,
): { start: number; end: number } | null {
  const normalized = normalizeWhitespace(text);
  const quote = normalizeWhitespace(payload.text);
  if (!quote.trim()) return null;
  const prefix = normalizeWhitespace(payload.prefix ?? "");
  const suffix = normalizeWhitespace(payload.suffix ?? "");
  const matchesContext = (start: number, end: number) =>
    normalized.slice(Math.max(0, start - prefix.length), start) === prefix &&
    normalized.slice(end, end + suffix.length) === suffix;

  let match =
    typeof payload.startOffset === "number" &&
    typeof payload.endOffset === "number" &&
    payload.startOffset >= 0 &&
    payload.endOffset - payload.startOffset === quote.length &&
    normalized.slice(payload.startOffset, payload.endOffset) === quote &&
    matchesContext(payload.startOffset, payload.endOffset)
      ? { start: payload.startOffset, end: payload.endOffset }
      : null;

  let onlyQuote: { start: number; end: number } | null = null;
  let quoteCount = 0;
  for (
    let start = normalized.indexOf(quote);
    start !== -1;
    start = normalized.indexOf(quote, start + 1)
  ) {
    const end = start + quote.length;
    quoteCount += 1;
    onlyQuote = { start, end };
    if (!matchesContext(start, end)) continue;
    if (match && match.start !== start) return null;
    match = { start, end };
  }
  return match ?? (quoteCount === 1 ? onlyQuote : null);
}

function rawTextOffset(text: string, normalizedOffset: number): number {
  let offset = 0;
  for (const match of text.matchAll(/\s+|\S+/gu)) {
    const whitespace = /\s/u.test(match[0][0]!);
    const length = whitespace ? 1 : match[0].length;
    if (normalizedOffset <= offset + length) {
      return (
        match.index +
        (whitespace && normalizedOffset > offset
          ? match[0].length
          : normalizedOffset - offset)
      );
    }
    offset += length;
  }
  return text.length;
}

export function restoreMessageQuoteRange(
  root: HTMLElement,
  payload: ConversationQuotePayload,
): Range | null {
  // An excerpt without offsets came from an embedded page. The same words elsewhere in the message
  // are not its source.
  if (payload.scope === "excerpt" && payload.startOffset === undefined) return null;
  const stream = readSourceText(root);
  const match = findNormalizedQuote(stream.text, payload);
  if (!match) return null;
  const start = rawTextOffset(stream.text, match.start);
  const end = rawTextOffset(stream.text, match.end);
  const first = stream.chunks.find((chunk) => chunk.end > start);
  const last = [...stream.chunks].reverse().find((chunk) => chunk.start < end);
  if (!first || !last) return null;
  const range = root.ownerDocument.createRange();
  range.setStart(first.node, Math.max(0, start - first.start));
  range.setEnd(last.node, Math.min(last.node.length, end - last.start));
  return range;
}
