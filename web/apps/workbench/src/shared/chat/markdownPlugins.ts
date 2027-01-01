import {
  findKnownSkillTokens,
  resolveKnownSkill,
  type SkillChipResolver,
} from "./skillChipCatalog";

interface MarkdownPoint {
  line: number;
  column: number;
  offset?: number;
}

interface MarkdownPosition {
  start: MarkdownPoint;
  end: MarkdownPoint;
}

interface MarkdownNode {
  type: string;
  children?: MarkdownNode[];
  position?: MarkdownPosition;
  url?: string;
  value?: string;
}

const LITERAL_AUTOLINK_BOUNDARY =
  /["<>`\u2013-\u2015\u2018-\u201F\u2026\u2039\u203A\u00AB\u00BB\u3001-\u3003\u3008-\u3011\u3014-\u301F\u3030\uFE10-\uFE19\uFE30-\uFE6B\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65]/u;

const TRAILING_AUTOLINK_PUNCTUATION = new Set([
  "!",
  '"',
  "'",
  "*",
  ",",
  ".",
  ":",
  ";",
  "<",
  ">",
  "?",
  "_",
  "~",
]);

const MATCHING_OPEN_BRACKET: Record<string, string> = {
  ")": "(",
  "]": "[",
  "}": "{",
};

const TRAILING_HTTP_PROTOCOL_RE = /https?:\/\//gi;

/**
 * GFM literal autolinks do not stop at every boundary that is invalid inside a
 * raw URL. Repair product-facing CJK/fullwidth punctuation boundaries, JSON
 * string boundaries, and trailing ASCII punctuation before those boundaries
 * without changing explicit Markdown links, angle autolinks, code, or
 * deliberately authored link destinations.
 */
export function remarkLiteralAutolinkBoundary() {
  return (tree: unknown, file: unknown): void => {
    if (!isMarkdownNode(tree)) return;
    const source = markdownSourceFromFile(file);
    if (source === null) return;
    splitLiteralAutolinks(tree, source);
  };
}

function splitLiteralAutolinks(parent: MarkdownNode, source: string): void {
  if (!parent.children) return;
  for (let index = 0; index < parent.children.length; index += 1) {
    const child = parent.children[index];
    if (!child) continue;
    const replacement = splitLiteralAutolink(child, source);
    if (replacement) {
      parent.children.splice(index, 1, ...replacement);
      index += replacement.length - 1;
      continue;
    }
    splitLiteralAutolinks(child, source);
  }
}

function splitLiteralAutolink(
  node: MarkdownNode,
  source: string,
): MarkdownNode[] | null {
  if (!isLiteralAutolinkNode(node, source)) {
    return null;
  }

  const textNode = node.children[0];
  const display = textNode.value;
  const boundaryIndex = display.search(LITERAL_AUTOLINK_BOUNDARY);
  if (boundaryIndex < 0) return null;

  const trimmedEnd = trimTrailingAutolinkPunctuation(
    display.slice(0, boundaryIndex),
  );
  if (trimmedEnd <= 0) return null;

  const displayUrl = display.slice(0, trimmedEnd);
  const trailingText = display.slice(trimmedEnd);
  if (!node.url.endsWith(trailingText)) return null;

  const targetUrl = node.url.slice(0, -trailingText.length);
  if (!isHttpUrl(targetUrl)) return null;

  const boundaryPoint = node.position
    ? advancePoint(node.position.start, displayUrl.length)
    : undefined;
  const linkNode: MarkdownNode = {
    ...node,
    url: targetUrl,
    position:
      node.position && boundaryPoint
        ? {
            start: node.position.start,
            end: boundaryPoint,
          }
        : undefined,
    children: [
      {
        ...textNode,
        value: displayUrl,
        position:
          textNode.position && boundaryPoint
            ? {
                start: textNode.position.start,
                end: boundaryPoint,
              }
            : undefined,
      },
    ],
  };

  return [
    linkNode,
    ...splitTrailingLiteralAutolinks(trailingText, boundaryPoint),
  ];
}

function isLiteralAutolinkNode(
  node: MarkdownNode,
  source: string,
): node is MarkdownNode & {
  url: string;
  children: [MarkdownNode & { value: string }];
} {
  const textNode = node.children?.[0];
  if (
    node.type !== "link" ||
    typeof node.url !== "string" ||
    node.children?.length !== 1 ||
    textNode?.type !== "text" ||
    typeof textNode.value !== "string"
  ) {
    return false;
  }

  const display = textNode.value;
  if (node.position) {
    const sourceStart = node.position.start.offset;
    const sourceEnd = node.position.end.offset;
    return (
      sourceStart !== undefined &&
      sourceEnd !== undefined &&
      source.slice(sourceStart, sourceEnd) === display
    );
  }

  // `mdast-util-gfm-autolink-literal`'s fallback transform synthesizes literal
  // autolinks without `position` (e.g. `链接：www.example.com（分支）`).
  return node.url === display || node.url === `http://${display}`;
}

function trimTrailingAutolinkPunctuation(url: string): number {
  let end = url.length;
  while (end > 0) {
    const ch = url[end - 1];
    if (!ch) break;
    if (TRAILING_AUTOLINK_PUNCTUATION.has(ch)) {
      end -= 1;
      continue;
    }
    const open = MATCHING_OPEN_BRACKET[ch];
    if (open) {
      const candidate = url.slice(0, end);
      if (countCharacter(candidate, ch) > countCharacter(candidate, open)) {
        end -= 1;
        continue;
      }
    }
    break;
  }
  return end;
}

function countCharacter(text: string, target: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === target) count += 1;
  }
  return count;
}

function splitTrailingLiteralAutolinks(
  text: string,
  basePoint: MarkdownPoint | undefined,
): MarkdownNode[] {
  const slicePosition = (
    startOffset: number,
    endOffset: number,
  ): MarkdownPosition | undefined =>
    basePoint
      ? {
          start: advancePoint(basePoint, startOffset),
          end: advancePoint(basePoint, endOffset),
        }
      : undefined;

  TRAILING_HTTP_PROTOCOL_RE.lastIndex = 0;
  if (!TRAILING_HTTP_PROTOCOL_RE.test(text)) {
    return [
      {
        type: "text",
        value: text,
        position: slicePosition(0, text.length),
      },
    ];
  }

  const nodes: MarkdownNode[] = [];
  let cursor = 0;
  let searchFrom = 0;

  while (searchFrom < text.length) {
    TRAILING_HTTP_PROTOCOL_RE.lastIndex = searchFrom;
    const match = TRAILING_HTTP_PROTOCOL_RE.exec(text);
    if (!match) break;

    const start = match.index;
    const prev = start > 0 ? text[start - 1] : "";
    if (prev && /[A-Za-z]/.test(prev)) {
      searchFrom = start + match[0].length;
      continue;
    }

    const rest = text.slice(start);
    const boundaryIndex = rest.search(LITERAL_AUTOLINK_BOUNDARY);
    const rawCandidate = boundaryIndex < 0 ? rest : rest.slice(0, boundaryIndex);
    const trimmedEnd = trimTrailingAutolinkPunctuation(rawCandidate);
    const candidate = rawCandidate.slice(0, trimmedEnd);

    if (!isHttpUrl(candidate)) {
      searchFrom = start + match[0].length;
      continue;
    }

    if (start > cursor) {
      nodes.push({
        type: "text",
        value: text.slice(cursor, start),
        position: slicePosition(cursor, start),
      });
    }

    const end = start + candidate.length;
    const linkPosition = slicePosition(start, end);
    nodes.push({
      type: "link",
      url: candidate,
      position: linkPosition,
      children: [
        {
          type: "text",
          value: candidate,
          position: linkPosition,
        },
      ],
    });
    cursor = end;
    searchFrom = end;
  }

  if (cursor < text.length) {
    nodes.push({
      type: "text",
      value: text.slice(cursor),
      position: slicePosition(cursor, text.length),
    });
  }

  return nodes;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      /[A-Za-z0-9]/.test(url.hostname)
    );
  } catch {
    return false;
  }
}

function advancePoint(point: MarkdownPoint, characters: number): MarkdownPoint {
  return {
    line: point.line,
    column: point.column + characters,
    ...(point.offset === undefined ? {} : { offset: point.offset + characters }),
  };
}

function markdownSourceFromFile(file: unknown): string | null {
  if (
    typeof file !== "object" ||
    file === null ||
    !("value" in file) ||
    typeof file.value !== "string"
  ) {
    return null;
  }
  return file.value;
}

function isMarkdownNode(value: unknown): value is MarkdownNode {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string"
  );
}

type MarkdownCode = number | null;
type MarkdownState = (code: MarkdownCode) => MarkdownState | undefined;
interface MarkdownAttentionToken {
  _open?: boolean;
  _close?: boolean;
}
interface MarkdownTokenizerEffects {
  enter(type: "attentionSequence"): MarkdownAttentionToken;
  exit(type: "attentionSequence"): MarkdownAttentionToken;
  consume(code: MarkdownCode): void;
}
type MarkdownEventResolver = (events: unknown[], context: MarkdownTokenizeContext) => unknown[];
interface MarkdownTokenizeContext {
  readonly previous: MarkdownCode;
  readonly parser: {
    readonly constructs: {
      readonly insideSpan: {
        readonly null?: readonly { readonly name?: string; readonly resolveAll?: MarkdownEventResolver }[];
      };
    };
  };
}

const ASTERISK_CODE = 42;
const CJK_CHARACTER =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\uFF00-\uFFEF]/u;
const MARKDOWN_PUNCTUATION = /[\p{P}\p{S}]/u;
const OPENING_PUNCTUATION = /[\p{Ps}\p{Pi}]/u;
const NEUTRAL_OPENING_PUNCTUATION = /["'`]/u;

/** Null for whitespace, line endings (negative codes), and the text edges. */
function visibleCharacter(code: MarkdownCode): string | null {
  if (code === null || code < 0) return null;
  const character = String.fromCharCode(code);
  return /\s/u.test(character) ? null : character;
}

/**
 * CommonMark relies on spaces to tell where bold starts and ends, so
 * `**结论。**后文` and `前文**「重点」**` stay literal in Chinese, Japanese, and
 * Korean text. Lets a `**` run between such punctuation and a letter also close
 * (or open) bold. Every other run is left to the default tokenizer, and code
 * never reaches it.
 */
const cjkStrongConstruct = {
  name: "cjkStrong",
  tokenize(
    this: MarkdownTokenizeContext,
    effects: MarkdownTokenizerEffects,
    ok: MarkdownState,
    nok: MarkdownState,
  ): MarkdownState {
    const before = visibleCharacter(this.previous);
    let size = 0;
    const run: MarkdownState = (code) => {
      if (code === ASTERISK_CODE) {
        size += 1;
        effects.consume(code);
        return run;
      }
      const token = effects.exit("attentionSequence");
      const after = visibleCharacter(code);
      if (size < 2 || !before || !after || !(CJK_CHARACTER.test(before) || CJK_CHARACTER.test(after))) {
        return nok(code);
      }
      const punctuationBefore = MARKDOWN_PUNCTUATION.test(before);
      const punctuationAfter = MARKDOWN_PUNCTUATION.test(after);
      const closesAfterPunctuation =
        punctuationBefore && !punctuationAfter && !OPENING_PUNCTUATION.test(before);
      const opensBeforePunctuation =
        !punctuationBefore &&
        punctuationAfter &&
        (OPENING_PUNCTUATION.test(after) || NEUTRAL_OPENING_PUNCTUATION.test(after));
      if (!closesAfterPunctuation && !opensBeforePunctuation) return nok(code);
      token._open = true;
      token._close = true;
      return ok(code);
    };
    return (code) => {
      effects.enter("attentionSequence");
      return run(code);
    };
  },
  resolveAll(events: unknown[], context: MarkdownTokenizeContext): unknown[] {
    const attention = context.parser.constructs.insideSpan.null?.find(
      (construct) => construct.name === "attention",
    );
    return attention?.resolveAll?.(events, context) ?? events;
  },
};

export function remarkCjkStrong(this: unknown): void {
  const data = (this as { data(): { micromarkExtensions?: unknown[] } }).data();
  (data.micromarkExtensions ??= []).push({ text: { [ASTERISK_CODE]: cjkStrongConstruct } });
}

const WEB_CITATION = /citerun\d+[a-z]+\d+(?:run\d+[a-z]+\d+)*/g;
const INCOMPLETE_WEB_CITATION = /(?:c(?:i(?:t(?:e(?:[^\n]*)?)?)?)?)?$/;

export function remarkUnresolvedWebCitations(options?: { streaming: boolean }) {
  return (tree: unknown): void => {
    if (!isMarkdownNode(tree)) return;
    stripCitations(tree, options?.streaming ?? false);
  };
}

function stripCitations(node: MarkdownNode, streaming: boolean): void {
  if (node.type === "text" && node.value) {
    node.value = node.value.replace(WEB_CITATION, "");
    if (streaming) {
      node.value = node.value.replace(INCOMPLETE_WEB_CITATION, "");
    }
  }
  for (const child of node.children ?? []) stripCitations(child, streaming);
}

const ASCII_WORD_CHARACTER = /[A-Za-z0-9_]/;

/**
 * Shows headings, bold, and italics as body text without their Markdown
 * markers. Links, code, lists, and quotes keep their structure.
 */
export function remarkPlainTextFormatting() {
  return (tree: unknown, file: unknown): void => {
    const source = markdownSourceFromFile(file);
    if (!isMarkdownNode(tree) || source === null) return;
    flattenTextFormatting(tree, source);
  };
}

function flattenTextFormatting(node: MarkdownNode, source: string): void {
  if (!node.children) return;
  node.children = node.children.flatMap((child) => {
    flattenTextFormatting(child, source);
    if (child.type === "heading") {
      // A lone "#" parses as an empty heading; keep what was typed.
      const children = child.children?.length
        ? child.children
        : [{ type: "text", value: sourceOfNode(child, source) }];
      return [{ type: "paragraph", children, position: child.position }];
    }
    if (child.type !== "strong" && child.type !== "emphasis") return [child];
    const children = child.children ?? [];
    if (!hasLiteralMarkers(child, source)) return children;
    const raw = sourceOfNode(child, source);
    const marker = raw.slice(0, child.type === "strong" ? 2 : 1);
    return [
      { type: "text", value: marker },
      ...children,
      { type: "text", value: marker },
    ];
  });
}

// Markdown also reads `2*3*4`, `/a/*/b/*`, and `__init__` as formatting.
function hasLiteralMarkers(node: MarkdownNode, source: string): boolean {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) return false;
  const before = source[start - 1] ?? "";
  const after = source[end] ?? "";
  return (
    (ASCII_WORD_CHARACTER.test(before) && ASCII_WORD_CHARACTER.test(after)) ||
    /[\\/]/.test(before + after) ||
    /^__\w+__$/.test(source.slice(start, end))
  );
}

function sourceOfNode(node: MarkdownNode, source: string): string {
  return source.slice(node.position?.start.offset ?? 0, node.position?.end.offset ?? 0);
}

const SKILL_MENTION_SKIP_NODE_TYPES = new Set([
  "code",
  "inlineCode",
  "link",
  "linkReference",
  "definition",
  "image",
  "imageReference",
  "html",
]);

const SKILL_MENTION_INLINE_WRAPPER_TYPES = new Set([
  "strong",
  "emphasis",
  "delete",
]);

function isMentionHrefNode(node: MarkdownNode | undefined): boolean {
  return (
    node?.type === "link" &&
    typeof node.url === "string" &&
    node.url.startsWith("mention://")
  );
}

function createSkillMentionHref(slug: string, prefix: "/" | "$"): string {
  return `mention://skill/${encodeURIComponent(slug)}?prefix=${encodeURIComponent(prefix)}`;
}

/**
 * Turns known `/<skill-slug>` (and `$<skill-slug>`) tokens inside Markdown text
 * nodes into synthetic `mention://skill/<slug>` links so `ChatMarkdown` renders
 * them as unified inline skill chips while skipping code spans, code blocks,
 * URLs, file paths, and existing Markdown links.
 */
export function remarkSkillMentions(options?: {
  readonly resolveSkill?: SkillChipResolver;
  readonly catalogVersion?: number;
}) {
  const resolveSkill = options?.resolveSkill ?? resolveKnownSkill;
  return (tree: unknown): void => {
    if (!isMarkdownNode(tree)) return;
    transformSkillMentions(tree, resolveSkill, true);
  };
}

function transformSkillMentions(
  node: MarkdownNode,
  resolveSkill: SkillChipResolver,
  parentAllowsStartBoundary: boolean,
): void {
  if (SKILL_MENTION_SKIP_NODE_TYPES.has(node.type) || !node.children) return;
  const isInlineWrapper = SKILL_MENTION_INLINE_WRAPPER_TYPES.has(node.type);

  for (let index = 0; index < node.children.length; index += 1) {
    const child = node.children[index];
    if (!child) continue;
    const prev = index > 0 ? node.children[index - 1] : undefined;
    const allowStartBoundary =
      index === 0
        ? isInlineWrapper
          ? parentAllowsStartBoundary
          : true
        : prev?.type === "break" || isMentionHrefNode(prev);

    if (child.type === "text" && typeof child.value === "string") {
      const value = child.value;
      const matches = findKnownSkillTokens(value, resolveSkill, {
        allowStartBoundary,
      });
      if (matches.length === 0) continue;

      const replacement: MarkdownNode[] = [];
      let cursor = 0;
      for (const hit of matches) {
        if (hit.index > cursor) {
          replacement.push({
            type: "text",
            value: value.slice(cursor, hit.index),
          });
        }
        const tokenText = `${hit.prefix}${hit.slug}`;
        replacement.push({
          type: "link",
          url: createSkillMentionHref(hit.slug, hit.prefix),
          children: [
            {
              type: "text",
              value: tokenText,
            },
          ],
        });
        cursor = hit.end;
      }
      if (cursor < value.length) {
        replacement.push({
          type: "text",
          value: value.slice(cursor),
        });
      }
      node.children.splice(index, 1, ...replacement);
      index += replacement.length - 1;
      continue;
    }

    transformSkillMentions(child, resolveSkill, allowStartBoundary);
  }
}

export function isLocalAbsolutePath(path: string): boolean {
  const candidate = path.trim();
  return (
    candidate.length > 1 &&
    candidate.startsWith("/") &&
    !candidate.startsWith("//") &&
    !candidate.includes("://") &&
    !/\s/.test(candidate)
  );
}

export function isWindowsAbsolutePath(path: string): boolean {
  const candidate = path.trim();
  return (
    /^[A-Za-z]:(?:[\\/]|%5c)/i.test(candidate) &&
    !candidate.includes("://") &&
    !candidate.includes("\0")
  );
}

export function isExplicitWorkspaceFilePath(path: string): boolean {
  const candidate = path.trim();
  if (!candidate || candidate.includes("://")) return false;
  return (
    isLocalAbsolutePath(candidate) ||
    candidate.startsWith("~/") ||
    isWindowsAbsolutePath(candidate)
  );
}

function decodeLinkPath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function basenamePath(path: string): string {
  const normalized = path.replace(/[\\/]+$/, "");
  const index = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  return index >= 0 ? normalized.slice(index + 1) : normalized;
}

export interface ParsedWorkspaceFileMentionLink {
  readonly label: string;
  readonly href: string;
  /** The href decoded, as the file system names it. */
  readonly path: string;
  readonly entryKind: "file" | "directory";
}

export interface ParsedUnresolvedWorkspaceFileLink {
  readonly label: string;
  readonly path: string;
  readonly entryKind: "file" | "directory";
  /** The link carries `render=inline`: an HTML file renders in the message flow. */
  readonly renderInline: boolean;
  /** Optional explicit Run coordinates for cross-thread Task outputs cited in Router replies. */
  readonly threadId?: string;
  readonly runId?: string;
}

const WORKSPACE_FILE_LINK_PREFIX = /^file:\/\//i;
const MAX_LINK_COORDINATE_LEN = 128;

function parseLinkCoordinate(raw: string | null): string | undefined {
  const value = raw?.trim() ?? "";
  if (!value || value.length > MAX_LINK_COORDINATE_LEN) return undefined;
  if (/[\s/\\]/u.test(value)) return undefined;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return undefined;
  }
  return value;
}

/**
 * Parses an unresolved `file://<abs-path>` Workspace file link (for example
 * while a run is streaming or when auto-upload was skipped/failed) into a
 * clean display label and normalized absolute path starting with `/` so the UI
 * never shows raw protocol text.
 */
/** Reports a `file://` Workspace file link. */
export function isWorkspaceFileLink(href: string): boolean {
  return WORKSPACE_FILE_LINK_PREFIX.test(href.trim());
}

export function parseUnresolvedWorkspaceFileLink(
  href: string,
  rawLabel: string,
): ParsedUnresolvedWorkspaceFileLink | null {
  const trimmed = href.trim();
  const match = WORKSPACE_FILE_LINK_PREFIX.exec(trimmed);
  if (!match) return null;
  const rest = trimmed.slice(match[0].length);
  const pathOnly = rest.split(/[?#]/, 1)[0] ?? "";
  const beforeHash = rest.split("#", 1)[0] ?? "";
  const queryAt = beforeHash.indexOf("?");
  const query = queryAt < 0 ? "" : beforeHash.slice(queryAt + 1);
  if (!pathOnly) return null;
  const decodedRaw = decodeLinkPath(pathOnly);
  if (!decodedRaw || decodedRaw.includes("\0")) return null;
  const entryKind: "file" | "directory" =
    decodedRaw.endsWith("/") || decodedRaw.endsWith("\\")
      ? "directory"
      : "file";
  const strippedLeading = decodedRaw.replace(/^\/+/, "");
  if (!strippedLeading) return null;
  const normalizedPath = `/${strippedLeading.replace(/\/{2,}/g, "/")}`;

  const trimmedLabel = rawLabel.trim();
  const cleanedLabel = trimmedLabel.replace(/^@+/, "").trim();
  const labelLooksRaw =
    !cleanedLabel ||
    cleanedLabel === trimmed ||
    cleanedLabel === normalizedPath ||
    WORKSPACE_FILE_LINK_PREFIX.test(cleanedLabel);
  const displayLabel = labelLooksRaw
    ? basenamePath(normalizedPath) || normalizedPath
    : cleanedLabel;

  const params = new URLSearchParams(query);
  const threadId = parseLinkCoordinate(params.get("session"));
  const runId = parseLinkCoordinate(params.get("turn"));
  const hasCoordinates = Boolean(threadId && runId);

  return {
    label: displayLabel,
    path: normalizedPath,
    entryKind,
    renderInline: params.get("render") === "inline",
    ...(hasCoordinates ? { threadId, runId } : {}),
  };
}

export function parseWorkspaceFileMentionLink(
  href: string,
  rawLabel: string,
): ParsedWorkspaceFileMentionLink | null {
  const rawTarget = href.trim();
  const target = /^\/[A-Za-z]:(?:[\\/]|%5c)/i.test(rawTarget)
    ? rawTarget.slice(1)
    : rawTarget;
  const windowsPath = isWindowsAbsolutePath(target);
  if (!windowsPath && target !== "/" && !isLocalAbsolutePath(target)) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(
      windowsPath
        ? `/${target.replace(/%5c/gi, "/").replaceAll("\\", "/")}`
        : target,
      "https://tsh.local",
    );
  } catch {
    return null;
  }

  const explicitKindRaw = (
    url.searchParams.get("kind") ??
    url.searchParams.get("refType") ??
    url.searchParams.get("entryKind") ??
    ""
  )
    .trim()
    .toLowerCase();
  const explicitKind =
    explicitKindRaw === "folder" || explicitKindRaw === "directory"
      ? "directory"
      : explicitKindRaw === "file"
        ? "file"
        : url.pathname.endsWith("/")
          ? "directory"
          : null;
  const path = windowsPath ? url.pathname.slice(1) : url.pathname;
  if (!path) return null;

  const writtenLabel = rawLabel.trim().replace(/^@+/, "").trim();
  if (!writtenLabel) return null;

  const readablePath = decodeLinkPath(path);
  const fileLabel =
    writtenLabel === rawTarget ||
    writtenLabel === decodeLinkPath(rawTarget) ||
    writtenLabel === readablePath
      ? basenamePath(readablePath) || writtenLabel
      : writtenLabel;
  const entryKind: "file" | "directory" =
    explicitKind ?? (/[\\/]$/.test(fileLabel) ? "directory" : "file");

  const fileHref =
    entryKind === "directory"
      ? path.endsWith("/")
        ? path
        : `${path}/`
      : path.replace(/\/+$/, "");
  return {
    label: fileLabel,
    href: fileHref,
    path: decodeLinkPath(fileHref),
    entryKind,
  };
}

export type MarkdownMediaKind = "image" | "video" | "audio";

// Aligned with backend capture.ContentType image/* allowlist so formats
// downgraded to application/octet-stream (e.g. avif/heic/heif) are not
// forced into <img> under X-Content-Type-Options: nosniff.
const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "bmp",
  "ico",
]);

const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "m4v", "ogv", "mkv"]);

const AUDIO_EXTENSIONS = new Set([
  "mp3",
  "wav",
  "m4a",
  "ogg",
  "oga",
  "flac",
  "aac",
  "opus",
]);

const KNOWN_NON_MEDIA_EXTENSIONS = new Set([
  "md",
  "markdown",
  "mdx",
  "txt",
  "log",
  "pdf",
  "html",
  "htm",
  "csv",
  "tsv",
  "json",
  "xml",
  "yaml",
  "yml",
  "toml",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "rtf",
  "odt",
  "ods",
  "odp",
  "pages",
  "numbers",
  "key",
  "zip",
  "tar",
  "gz",
  "tgz",
  "rar",
  "7z",
  "bz2",
  "xz",
  "avif",
  "heic",
  "heif",
  "tif",
  "tiff",
  "apng",
  "xbm",
]);

export function fileExtensionFromPath(pathOrUrl: string): string {
  const clean = pathOrUrl.split(/[?#]/, 1)[0] ?? "";
  const base = basenamePath(clean);
  const dot = base.lastIndexOf(".");
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : "";
}

export function resolveMarkdownMediaKind(
  pathOrUrl: string,
  mimeType?: string,
): MarkdownMediaKind | null {
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalizedMime.startsWith("image/")) return "image";
  if (normalizedMime.startsWith("video/")) return "video";
  if (normalizedMime.startsWith("audio/")) return "audio";
  if (normalizedMime) return null;

  const ext = fileExtensionFromPath(pathOrUrl);
  if (IMAGE_EXTENSIONS.has(ext)) return "image";
  if (VIDEO_EXTENSIONS.has(ext)) return "video";
  if (AUDIO_EXTENSIONS.has(ext)) return "audio";
  return null;
}

/**
 * Reports whether a media kind is visual media (image or video) that renders
 * inline directly when cited as an inline (`standalone === false`) file link.
 */
export function isInlineVisualMediaKind(
  kind: MarkdownMediaKind | null,
): kind is "image" | "video" {
  return kind === "image" || kind === "video";
}

/**
 * Returns true when an artifact's declared MIME type or filename extension
 * positively identifies it as non-media (e.g. text/markdown, application/pdf,
 * application/octet-stream, or a filename ending in a known document/archive/
 * unsupported-image extension such as .md/.pdf/.avif/.heic), so Markdown image
 * syntax can route directly to a document link/card instead of the inline media
 * loader. Free-form alt text with dots (e.g. "Screenshot of dokod.com" or
 * "Build v2.0rc1") returns false and falls through to runtime MIME resolution.
 */
export function isKnownNonMediaMarkdownTarget(
  nameOrPath: string,
  mimeType?: string,
): boolean {
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalizedMime) {
    return (
      !normalizedMime.startsWith("image/") &&
      !normalizedMime.startsWith("video/") &&
      !normalizedMime.startsWith("audio/")
    );
  }
  const trimmed = nameOrPath.trim();
  if (!trimmed || /\s/u.test(trimmed)) return false;
  const ext = fileExtensionFromPath(trimmed);
  return Boolean(ext && KNOWN_NON_MEDIA_EXTENSIONS.has(ext));
}
