import { stripWorkbenchPrefix } from "../workbenchBase.ts";
import { findRichTextMarkdownLinks } from "@dokod/ui-rich-text/core";
import { defaultPublicOrigin, peekWebConfig } from "../webConfig";
import { createAgentThreadMarkdownLink } from "./mentions";

const KNOWN_DOKOD_HOST_SUFFIXES: readonly string[] = [
  "dokod.ai",
  "dokod.dev",
];

const TRAILING_PUNCTUATION_RE = /[.,;:!?。，；：！？、」』）)\]}'"`>]+$/u;
const BARE_THREAD_TOKEN_RE = /(?:https?:\/\/[^\s<>()（）]+|mention:\/\/agent-session\/[^\s<>()（）]+)/gi;

export interface ConvertPastedThreadLinksOptions {
  readonly currentOrigin?: string;
  readonly resolveTitle?: (threadId: string) => string | null;
}

export interface ConvertPastedThreadLinksResult {
  readonly converted: boolean;
  readonly markdown: string;
  readonly unresolvedThreadIds: readonly string[];
}

function isAllowedDokodThreadUrl(url: URL, currentOrigin: string): boolean {
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (currentOrigin && url.origin === currentOrigin) return true;
  if (url.origin === defaultPublicOrigin) return true;

  const configuredOrigin = peekWebConfig()?.publicOrigin;
  if (typeof configuredOrigin === "string" && configuredOrigin && url.origin === configuredOrigin) {
    return true;
  }

  const hostname = url.hostname.toLowerCase();
  return KNOWN_DOKOD_HOST_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`),
  );
}

/**
 * Extracts a dokod thread ID from a pasted URL or bare `mention://agent-session/...`
 * token. Returns null for arbitrary URLs or non-thread routes.
 */
export function parsePastedThreadLink(
  rawToken: string,
  currentOrigin = "",
): string | null {
  const trimmed = rawToken.trim();
  if (!trimmed) return null;

  try {
    const url = new URL(trimmed);
    if (url.protocol === "mention:") {
      if (url.hostname.toLowerCase() !== "agent-session") return null;
      const scopeId = url.searchParams.get("scopeId");
      if (scopeId !== null && scopeId !== "dokod") return null;
      if (!/^\/[^/]+$/.test(url.pathname)) return null;
      const decoded = decodeURIComponent(url.pathname.slice(1)).trim();
      return decoded && !/\s/.test(decoded) ? decoded : null;
    }

    if (!isAllowedDokodThreadUrl(url, currentOrigin)) return null;
    const pathname = stripWorkbenchPrefix(url.pathname);
    if (pathname !== "/tasks" && pathname !== "/tasks/") {
      return null;
    }
    const threadId = url.searchParams.get("thread")?.trim() ?? "";
    return threadId && !/\s/.test(threadId) ? threadId : null;
  } catch {
    return null;
  }
}

function isUrlLikeLabel(label: string): boolean {
  return /^(?:https?:\/\/|mention:\/\/)/i.test(label.trim());
}

function sanitizeLabel(label: string): string {
  return label.replace(/\s+/g, " ").trim().replace(/^@+/, "").trim();
}

function collectSkippedRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  const lines = text.split("\n");
  let offset = 0;
  let fence: { char: "`" | "~"; width: number; start: number } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const lineEnd = offset + line.length;
    if (fence) {
      const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (
        closeMatch?.[1] &&
        closeMatch[1][0] === fence.char &&
        closeMatch[1].length >= fence.width
      ) {
        ranges.push([fence.start, lineEnd]);
        fence = null;
      }
    } else {
      const openMatch = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
      if (openMatch?.[1]) {
        const char = openMatch[1][0] as "`" | "~";
        const info = openMatch[2] ?? "";
        if (!(char === "`" && info.includes("`"))) {
          fence = { char, width: openMatch[1].length, start: offset };
        }
      }
    }
    offset = lineEnd + 1;
  }
  if (fence) {
    ranges.push([fence.start, text.length]);
  }

  for (const match of text.matchAll(/`+[^`\n]*`+/g)) {
    const start = match.index;
    const end = start + match[0].length;
    if (!ranges.some(([from, to]) => start >= from && end <= to)) {
      ranges.push([start, end]);
    }
  }
  return ranges;
}

function isRangeOverlapping(
  start: number,
  end: number,
  ranges: readonly [number, number][],
): boolean {
  return ranges.some(([from, to]) => start < to && end > from);
}

/**
 * Rewrites pasted dokod thread links (standalone URLs, inline URLs in text,
 * Markdown links pointing to dokod thread URLs, or bare `mention://agent-session/...`
 * tokens) into canonical `[@label](mention://agent-session/<id>?scopeId=dokod)`
 * Markdown links outside code blocks and inline code spans.
 */
export function convertPastedThreadLinks(
  text: string,
  options: ConvertPastedThreadLinksOptions = {},
): ConvertPastedThreadLinksResult {
  if (
    !text ||
    (!text.includes("/tasks") && !/mention:\/\/agent-session\//i.test(text))
  ) {
    return { converted: false, markdown: text, unresolvedThreadIds: [] };
  }

  const normalized = text.replace(/\r\n?/g, "\n");
  const currentOrigin = options.currentOrigin ?? "";
  const skippedRanges = collectSkippedRanges(normalized);

  interface Replacement {
    readonly start: number;
    readonly end: number;
    readonly value: string;
  }

  const replacements: Replacement[] = [];
  const takenRanges: [number, number][] = [...skippedRanges];
  const unresolvedSet = new Set<string>();

  const buildMention = (threadId: string, explicitLabel?: string): string => {
    const cachedTitle = sanitizeLabel(options.resolveTitle?.(threadId) ?? "");
    const cleanExplicit =
      explicitLabel && !isUrlLikeLabel(explicitLabel)
        ? sanitizeLabel(explicitLabel)
        : "";
    const label = cachedTitle || cleanExplicit || threadId;
    if (!cachedTitle && !cleanExplicit) {
      unresolvedSet.add(threadId);
    }
    return createAgentThreadMarkdownLink({
      agentThreadId: threadId,
      label,
      scopeId: "dokod",
      withAtPrefix: true,
    });
  };

  // 1. Existing Markdown links: keep mention:// links intact, convert dokod thread URL links.
  for (const link of findRichTextMarkdownLinks(normalized, { skipCode: true })) {
    if (isRangeOverlapping(link.index, link.to, skippedRanges)) continue;
    takenRanges.push([link.index, link.to]);
    if (/^mention:\/\//i.test(link.href.trim())) {
      continue;
    }
    const threadId = parsePastedThreadLink(link.href, currentOrigin);
    if (!threadId) continue;
    replacements.push({
      start: link.index,
      end: link.to,
      value: buildMention(threadId, link.label),
    });
  }

  // 2. Bare dokod thread URLs and bare `mention://agent-session/...` tokens.
  for (const match of normalized.matchAll(BARE_THREAD_TOKEN_RE)) {
    const raw = match[0];
    const cleaned = raw.replace(TRAILING_PUNCTUATION_RE, "");
    if (!cleaned) continue;
    const start = match.index;
    const end = start + cleaned.length;
    if (isRangeOverlapping(start, end, takenRanges)) continue;
    const threadId = parsePastedThreadLink(cleaned, currentOrigin);
    if (!threadId) continue;
    takenRanges.push([start, end]);
    replacements.push({
      start,
      end,
      value: buildMention(threadId),
    });
  }

  if (replacements.length === 0) {
    return { converted: false, markdown: text, unresolvedThreadIds: [] };
  }

  replacements.sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (const item of replacements) {
    out += normalized.slice(cursor, item.start) + item.value;
    cursor = item.end;
  }
  out += normalized.slice(cursor);

  return {
    converted: true,
    markdown: out,
    unresolvedThreadIds: Array.from(unresolvedSet),
  };
}
