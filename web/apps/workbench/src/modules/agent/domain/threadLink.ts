import { stripWorkbenchPrefix } from "../../../shared/workbenchBase.ts";
import { findRichTextMarkdownLinks } from "@dokod/ui-rich-text/core";

const LIST_ITEM_PREFIX_RE = /^(?:[-*+]|\d+[.)])\s+/;
const STANDALONE_BETWEEN_RE = /^[,，、;；|·\s]*@?$/;
const STANDALONE_TAIL_RE = /^[,，、;；。.]+$/;

/** Recognize dokod's Thread destinations without treating arbitrary URLs as navigation. */
export function threadIdFromLink(href: string, origin: string): string | null {
  try {
    const url = new URL(href, origin);
    if (url.protocol === "mention:") {
      if (
        url.hostname !== "agent-session" ||
        url.searchParams.get("scopeId") !== "dokod" ||
        !/^\/[^/]+$/.test(url.pathname)
      ) {
        return null;
      }
      return decodeURIComponent(url.pathname.slice(1));
    }
    if (url.origin !== origin) return null;
    const pathname = stripWorkbenchPrefix(url.pathname);
    if (pathname === "/tasks" || pathname === "/tasks/") {
      return url.searchParams.get("thread") || null;
    }
    return null;
  } catch {
    return null;
  }
}

function fenceOpen(line: string): { char: "`" | "~"; width: number } | null {
  const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  if (!match?.[1]) return null;
  const run = match[1];
  const char = run[0] as "`" | "~";
  if (char === "`" && line.slice(match[0].length).includes("`")) return null;
  return { char, width: run.length };
}

function isFenceClose(line: string, fence: { char: "`" | "~"; width: number }): boolean {
  const match = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
  return Boolean(match?.[1] && match[1][0] === fence.char && match[1].length >= fence.width);
}

function isStandaloneRenderedLinkLine(
  rawLine: string,
  renderedThreads: ReadonlySet<string>,
  origin: string,
): boolean {
  if (/^(?: {4,}|\t)/.test(rawLine)) return false;
  const trimmed = rawLine.trim();
  if (!trimmed) return false;
  const line = trimmed.replace(LIST_ITEM_PREFIX_RE, "").trim();
  if (!line || !/mention:|(?:\/workbench)?\/tasks\b/i.test(line)) return false;

  let count = 0;
  let cursor = 0;
  for (const link of findRichTextMarkdownLinks(line, { skipCode: true })) {
    const threadId = threadIdFromLink(link.href, origin);
    if (!threadId || !renderedThreads.has(threadId)) return false;
    const between = line.slice(cursor, link.index).trim();
    if (between && !STANDALONE_BETWEEN_RE.test(between)) return false;
    cursor = link.to;
    count += 1;
  }
  if (count === 0) return false;
  const tail = line.slice(cursor).trim();
  return !tail || STANDALONE_TAIL_RE.test(tail);
}

function stripStandaloneRenderedLinkLines(
  body: string,
  renderedThreads: ReadonlySet<string>,
  origin: string,
): string {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const kept: string[] = [];
  let fence: { char: "`" | "~"; width: number } | null = null;
  let removedAny = false;
  let removedSinceContent = false;

  for (const line of lines) {
    if (fence) {
      if (isFenceClose(line, fence)) fence = null;
      kept.push(line);
      removedSinceContent = false;
      continue;
    }
    const opened = fenceOpen(line);
    if (opened) {
      fence = opened;
      kept.push(line);
      removedSinceContent = false;
      continue;
    }
    if (!line.trim()) {
      if (removedSinceContent && (kept.length === 0 || !kept[kept.length - 1]!.trim())) {
        continue;
      }
      kept.push(line);
      continue;
    }
    if (isStandaloneRenderedLinkLine(line, renderedThreads, origin)) {
      removedAny = true;
      removedSinceContent = true;
      continue;
    }
    kept.push(line);
    removedSinceContent = false;
  }

  if (!removedAny) return body;
  while (kept.length > 0 && !kept[0]!.trim()) kept.shift();
  while (kept.length > 0 && !kept[kept.length - 1]!.trim()) kept.pop();
  const rest = kept.join("\n").trim();
  return rest || body;
}

/**
 * Remove standalone lines that only link to tasks already represented by this
 * bubble's task card, while keeping titles in prose for inline mentions.
 */
export function removeDispatchLinks(
  body: string,
  renderedThreads: ReadonlySet<string>,
  origin: string,
): string {
  if (!renderedThreads.size || !/mention:|(?:\/workbench)?\/tasks\b/i.test(body)) return body;
  const withoutStandalone = stripStandaloneRenderedLinkLines(body, renderedThreads, origin);
  let result = "";
  let cursor = 0;
  for (const link of findRichTextMarkdownLinks(withoutStandalone, { skipCode: true })) {
    const threadId = threadIdFromLink(link.href, origin);
    if (!threadId || !renderedThreads.has(threadId)) continue;
    result += withoutStandalone.slice(cursor, link.index) + link.label.replace(/^@+/, "");
    cursor = link.to;
  }
  return result + withoutStandalone.slice(cursor);
}
