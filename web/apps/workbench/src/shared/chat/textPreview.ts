import {
  findRichTextMarkdownLinks,
  parseRichTextMentionHref,
} from "@dokod/ui-rich-text/core";

const MAX_COLLAPSED_CHARS = 800;
const MAX_COLLAPSED_LINES = 12;
const MESSAGE_QUOTE_MENTION_KIND = "message-quote";
const MESSAGE_QUOTE_LABEL_CHARS = 32;
const LEADING_TRUNCATED_QUOTE_LABEL_RE =
  /^“([^”\r\n]+)(?:…|\.{3})”[\t \r\n]+([\s\S]+)$/u;
const LEADING_BLOCKQUOTE_LINE_RE = /^\s{0,3}>(?:[ \t]|$)/u;

/**
 * Matches an unclosed Markdown link at the end of a string whose target is a
 * mention URL (full or truncated mid-scheme), a web/file/workspace URL, or an
 * empty `(` after an `@` mention label. Handles escaped `\]` inside labels.
 */
const TRAILING_TRUNCATED_LINK_RE =
  /(!?)\[((?:\\.|[^\]\\\n])+)\]\(([^)\s]*)\s*$/u;

const MENTION_SCHEME_PREFIX_RE =
  /^(?:mention:\/\/.*|m(?:e(?:n(?:t(?:i(?:o(?:n(?::(?:\/)?)?)?)?)?)?)?)?)$/iu;

const KNOWN_LINK_SCHEME_RE =
  /^(?:mention:\/\/|https?:\/\/|file:\/\/|workspace:\/\/)/iu;

const LEADING_TRUNCATED_LINK_RE =
  /^([…\s]*)([^[\n]*?)\]\((?:mention|https?|file|workspace):\/\/[^)\s]*\)?/iu;

const LEADING_BARE_MENTION_URL_RE =
  /^([…\s]*)(?:mention:\/\/[^\s)]*|(?:agent-session|drive-item|inbox-item|message-quote|website-comment|web-preview|automation|connector|custom-mcp|artifact)\/[^\s)]+)\)?\s*/iu;

const DELIVERABLE_HREF_RE =
  /^mention:\/\/(?:drive-item|artifact|web-preview)\//i;

function isEscapedAt(text: string, index: number): boolean {
  let slashes = 0;
  for (let at = index - 1; at >= 0 && text[at] === "\\"; at -= 1) {
    slashes += 1;
  }
  return slashes % 2 === 1;
}

function unescapeMarkdownLabel(label: string): string {
  return label.replace(/\\([\\[\]()])/gu, "$1");
}

function hasOpenCodeFence(text: string): boolean {
  if (!text.includes("```") && !text.includes("~~~")) return false;
  let openFence: { marker: string; length: number } | null = null;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const trimmed = line.trimStart();
    const marker = trimmed[0];
    if (marker !== "`" && marker !== "~") continue;
    let length = 0;
    while (trimmed[length] === marker) length += 1;
    if (length < 3) continue;
    const suffix = trimmed.slice(length).trim();
    if (!openFence) {
      openFence = { marker, length };
    } else if (
      suffix === "" &&
      marker === openFence.marker &&
      length >= openFence.length
    ) {
      openFence = null;
    }
  }
  return openFence !== null;
}

interface TrailingTruncatedLinkMatch {
  readonly index: number;
  readonly isImage: boolean;
  readonly label: string;
  readonly target: string;
  readonly isMention: boolean;
  readonly endedWithEllipsis: boolean;
}

function matchTrailingTruncatedLink(
  text: string,
  options?: { readonly allowAnyTarget?: boolean },
): TrailingTruncatedLinkMatch | null {
  if (!text.includes("](")) return null;
  const match = TRAILING_TRUNCATED_LINK_RE.exec(text);
  if (!match) return null;
  const openIndex = match.index;
  if (isEscapedAt(text, openIndex)) return null;
  const isImage = match[1] === "!";
  const rawLabel = match[2] ?? "";
  const rawTarget = match[3] ?? "";
  const endedWithEllipsis = rawTarget.endsWith("…") || rawTarget.endsWith("...");
  const targetForScheme = rawTarget.replace(/(?:…|\.{3})$/u, "");
  const isMention =
    (targetForScheme.length > 0 && MENTION_SCHEME_PREFIX_RE.test(targetForScheme)) ||
    (targetForScheme.length === 0 && rawLabel.trimStart().startsWith("@"));
  const isKnownScheme = KNOWN_LINK_SCHEME_RE.test(targetForScheme);
  if (!isMention && !isKnownScheme && !options?.allowAnyTarget) {
    return null;
  }
  return {
    index: openIndex,
    isImage,
    label: unescapeMarkdownLabel(rawLabel),
    target: targetForScheme,
    isMention,
    endedWithEllipsis,
  };
}

export function hasTruncatedMentionLink(value: string): boolean {
  const match = matchTrailingTruncatedLink(value);
  return Boolean(match && match.isMention);
}

/**
 * Degrades an unclosed trailing `[label](mention://...` (or web/file link) in a
 * settled or backend-truncated Markdown string to its readable label so raw URL
 * fragments never leak into rendered chat bubbles.
 */
export function sanitizeSettledMarkdownTail(text: string): string {
  if (!text || !text.includes("](")) return text;
  if (hasOpenCodeFence(text)) return text;
  const match = matchTrailingTruncatedLink(text);
  if (!match) return text;
  const prefix = text.slice(0, match.index);
  if (match.isImage) return prefix;
  const isMessageQuote = /^mention:\/\/message-quote(?:\/|$)/iu.test(match.target);
  const label = isMessageQuote
    ? match.label.trim().replace(/^@+/, "").trim()
    : match.label.trim();
  const ellipsis = match.endedWithEllipsis ? "…" : "";
  return label ? `${prefix}${label}${ellipsis}` : `${prefix}${ellipsis}`;
}

export function shouldCollapseUserText(value: string) {
  let text = value;
  for (const link of [
    ...findRichTextMarkdownLinks(value, { skipCode: true }),
  ].reverse())
    text = text.slice(0, link.index) + link.label + text.slice(link.to);
  return text.length > 600 || text.split("\n").length > 8;
}

function stripTrailingTruncatedMention(text: string): {
  readonly text: string;
  readonly stripped: boolean;
} {
  const match = matchTrailingTruncatedLink(text);
  if (!match) return { text, stripped: false };
  const label = match.label.trim().replace(/^@+/, "").trim();
  const prefix = text.slice(0, match.index);
  return {
    text: label ? `${prefix}${label}` : prefix,
    stripped: true,
  };
}

/**
 * Strips leading quote prefixes from a user prompt so task peek cards and
 * origin context headers show the user's own wording rather than the quoted
 * message text:
 * 1. Consecutive leading `mention://message-quote/...` links (matching user
 *    bubble eyebrow extraction, including quick-reply choices and non-canonical
 *    replies).
 * 2. A leading Markdown blockquote block (`> ...`) followed by reply text.
 * 3. Pre-flattened truncated `messageQuoteLabel` prefixes (`“<32 chars>…” `).
 *
 * Ordinary user messages starting with Chinese or English quotation marks are
 * left untouched. When a message contains only a quote and no reply body, the
 * trimmed input is preserved so summaries never collapse to empty.
 */
export function stripLeadingQuotePrefix(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";

  if (trimmed.includes("mention://message-quote/")) {
    let cursor = 0;
    let stripped = 0;
    for (const link of findRichTextMarkdownLinks(trimmed, { skipCode: true })) {
      if (/\S/u.test(trimmed.slice(cursor, link.index))) break;
      const mention = parseRichTextMentionHref(link.href, link.label);
      if (
        !mention ||
        mention.providerId.trim().toLowerCase() !== MESSAGE_QUOTE_MENTION_KIND
      ) {
        break;
      }
      stripped += 1;
      cursor = link.to;
    }
    if (stripped > 0) {
      const body = trimmed.slice(cursor).replace(/^[\t \r\n]+/u, "");
      return body || trimmed;
    }
  }

  if (LEADING_BLOCKQUOTE_LINE_RE.test(trimmed)) {
    const lines = trimmed.split(/\r?\n/u);
    let index = 0;
    while (index < lines.length && LEADING_BLOCKQUOTE_LINE_RE.test(lines[index]!)) {
      index += 1;
    }
    while (index < lines.length && !lines[index]!.trim()) {
      index += 1;
    }
    if (index > 0 && index < lines.length) {
      const body = lines.slice(index).join("\n").trim();
      if (body) return body;
    }
  }

  let candidate = trimmed;
  let strippedFlatQuote = false;
  while (candidate.startsWith("“")) {
    const match = LEADING_TRUNCATED_QUOTE_LABEL_RE.exec(candidate);
    if (!match) break;
    const prefix = match[1] ?? "";
    const rest = (match[2] ?? "").trim();
    if (Array.from(prefix).length !== MESSAGE_QUOTE_LABEL_CHARS || !rest) {
      break;
    }
    candidate = rest;
    strippedFlatQuote = true;
  }
  return strippedFlatQuote ? candidate : trimmed;
}

/**
 * Strips leading `mention://message-quote/...` labels from server-flattened
 * `displayText` using the exact leading links present in the raw message text.
 * Used when a long user message's raw body was truncated on the wire while
 * `displayText` retains the full prose.
 */
export function stripLeadingMessageQuotesFromDisplayText(
  raw: string,
  displayText: string,
): string | null {
  const trimmedRaw = raw.trim();
  const trimmedDisplay = displayText.trim();
  if (!trimmedRaw || !trimmedDisplay || !trimmedRaw.includes("mention://message-quote/")) {
    return null;
  }
  let rawCursor = 0;
  let displayCursor = 0;
  let stripped = 0;
  for (const link of findRichTextMarkdownLinks(trimmedRaw, { skipCode: true })) {
    if (/\S/u.test(trimmedRaw.slice(rawCursor, link.index))) break;
    const mention = parseRichTextMentionHref(link.href, link.label);
    if (
      !mention ||
      mention.providerId.trim().toLowerCase() !== MESSAGE_QUOTE_MENTION_KIND
    ) {
      break;
    }
    while (
      displayCursor < trimmedDisplay.length &&
      /\s/u.test(trimmedDisplay[displayCursor]!)
    ) {
      displayCursor += 1;
    }
    const expectedLabel = unescapeMarkdownLabel(link.label).trim().replace(/^@/, "");
    if (!expectedLabel || !trimmedDisplay.startsWith(expectedLabel, displayCursor)) {
      return null;
    }
    displayCursor += expectedLabel.length;
    rawCursor = link.to;
    stripped += 1;
  }
  if (stripped === 0) return null;
  const body = trimmedDisplay.slice(displayCursor).replace(/^[\t \r\n]+/u, "");
  return body || null;
}

export interface StripMarkdownPlainTextOptions {
  /** Drop deliverable mentions (`drive-item`, `artifact`, `web-preview`, `/workbench/drive/`) instead of keeping their label. */
  readonly dropDeliverableMentions?: boolean;
  /** Strip leading `@` from mention link labels. */
  readonly stripLeadingAt?: boolean;
  /** Strip leading mid-link fragments produced by windowed substring slicing (e.g. search snippets). */
  readonly stripLeadingTruncatedLink?: boolean;
  /** Remove fenced code blocks entirely (default `true`). */
  readonly stripFencedCode?: boolean;
  /** Trim a dangling lead-in colon left after stripping deliverable links. */
  readonly trimTrailingColon?: boolean;
}

/**
 * Converts Markdown (including `mention://` links, escaped labels, and links
 * truncated at either end) into clean plain text suitable for single-line
 * summaries, tooltips, search snippets, quote bars, and live telemetry rows.
 */
export function stripMarkdownForPlainText(
  raw: string,
  options: StripMarkdownPlainTextOptions = {},
): string {
  const input = raw.trim();
  if (!input) return "";

  const {
    dropDeliverableMentions = false,
    stripLeadingAt = false,
    stripLeadingTruncatedLink = false,
    stripFencedCode = true,
    trimTrailingColon = false,
  } = options;

  let text = input;

  if (stripFencedCode) {
    text = text.replace(/```[\s\S]*?```/gu, " ").replace(/~~~[\s\S]*?~~~/gu, " ");
  } else {
    text = text.replace(/```[^\s`]*\s*/gu, " ").replace(/~~~[^\s~]*\s*/gu, " ");
  }

  // Strip Markdown images first so `!` doesn't remain ahead of links.
  text = text.replace(/!\[(?:\\.|[^\]\\\n])*\]\([^)\n]*\)/gu, " ");

  // Replace complete Markdown links (including escaped `\]` and balanced parens).
  if (text.includes("](")) {
    let out = "";
    let cursor = 0;
    for (const link of findRichTextMarkdownLinks(text, { skipCode: false })) {
      out += text.slice(cursor, link.index);
      const trimmedHref = link.href.trim();
      if (
        dropDeliverableMentions &&
        (DELIVERABLE_HREF_RE.test(trimmedHref) || /(?:\/workbench)?\/drive\//i.test(trimmedHref))
      ) {
        out += " ";
      } else {
        const unescaped = unescapeMarkdownLabel(link.label).trim();
        const isMessageQuote = /^mention:\/\/message-quote(?:\/|$)/iu.test(trimmedHref);
        const clean =
          stripLeadingAt || isMessageQuote
            ? unescaped.replace(/^@+/, "").trim()
            : unescaped;
        out += clean || " ";
      }
      cursor = link.to;
    }
    if (cursor > 0) {
      text = out + text.slice(cursor);
    }
  }

  // Repair trailing truncated links (`[label](mention://...`, `[label](https://...`, etc.).
  const trailing = matchTrailingTruncatedLink(text, { allowAnyTarget: true });
  if (trailing) {
    const prefix = text.slice(0, trailing.index);
    const trimmedTarget = trailing.target.trim();
    if (
      trailing.isImage ||
      (dropDeliverableMentions &&
        (DELIVERABLE_HREF_RE.test(trimmedTarget) || /(?:\/workbench)?\/drive\//i.test(trimmedTarget)))
    ) {
      text = prefix;
    } else {
      const clean = stripLeadingAt
        ? trailing.label.trim().replace(/^@+/, "").trim()
        : trailing.label.trim();
      const ellipsis = trailing.endedWithEllipsis ? "…" : "";
      text = clean ? `${prefix}${clean}${ellipsis}` : `${prefix}${ellipsis}`;
    }
  }

  // Strip leading mid-link fragments for windowed excerpts (e.g. SQL SUBSTRING search snippets).
  if (stripLeadingTruncatedLink) {
    const leadingLink = LEADING_TRUNCATED_LINK_RE.exec(text);
    if (leadingLink) {
      const lead = leadingLink[1] ?? "";
      const partialLabel = unescapeMarkdownLabel(leadingLink[2] ?? "").trim();
      const cleanPartial = stripLeadingAt
        ? partialLabel.replace(/^@+/, "").trim()
        : partialLabel;
      const rest = text.slice(leadingLink[0].length);
      text = `${lead}${cleanPartial}${rest}`;
    }
    const bareMention = LEADING_BARE_MENTION_URL_RE.exec(text);
    if (bareMention) {
      const lead = bareMention[1] ?? "";
      text = `${lead}${text.slice(bareMention[0].length)}`;
    }
  }

  // Strip remaining inline Markdown formatting while preserving snake_case identifiers.
  text = text
    .replace(/<br\s*\/?>/giu, " ")
    .replace(/`([^`]+)`/gu, "$1")
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/gmu, "")
    .replace(/\*\*([^*]+)\*\*/gu, "$1")
    .replace(/__([^_]+)__/gu, "$1")
    .replace(/~~([^~]+)~~/gu, "$1")
    .replace(/(^|[\s([{"'“‘（【])\*([^*\n]+)\*(?=$|[\s.,!?;:)\]}"'”’）】])/gu, "$1$2")
    .replace(/(^|[\s([{"'“‘（【])_([^_\n]+)_(?=$|[\s.,!?;:)\]}"'”’）】])/gu, "$1$2")
    .replace(/(?:\*{2,}|_{2,}|`+)/gu, "")
    .replace(/\s+/gu, " ");

  if (trimTrailingColon) {
    text = text.replace(/[：:]\s*$/u, "");
  }

  return text.trim();
}

export function truncateCollapsedUserText(text: string) {
  const cleaned = stripTrailingTruncatedMention(text);
  const source = cleaned.text;
  const links = findRichTextMarkdownLinks(source, { skipCode: true });
  let out = "";
  let cursor = 0;
  let visibleChars = 0;
  let lines = 1;
  let truncated = cleaned.stripped;

  const appendPlain = (segment: string): boolean => {
    for (const ch of segment) {
      if (ch === "\n") {
        if (lines >= MAX_COLLAPSED_LINES) {
          truncated = true;
          return false;
        }
        lines += 1;
      }
      if (visibleChars >= MAX_COLLAPSED_CHARS) {
        truncated = true;
        return false;
      }
      out += ch;
      visibleChars += 1;
    }
    return true;
  };

  for (const link of links) {
    if (!appendPlain(source.slice(cursor, link.index))) {
      cursor = source.length;
      break;
    }
    const labelLen = Array.from(link.label).length;
    if (visibleChars > 0 && visibleChars + labelLen > MAX_COLLAPSED_CHARS) {
      truncated = true;
      cursor = source.length;
      break;
    }
    out += source.slice(link.index, link.to);
    visibleChars += labelLen;
    cursor = link.to;
  }

  if (cursor < source.length) {
    appendPlain(source.slice(cursor));
  }

  return truncated ? `${out}…` : out;
}
