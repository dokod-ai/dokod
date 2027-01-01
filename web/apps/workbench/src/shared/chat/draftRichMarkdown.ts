import type { JSONContent } from "@tiptap/core";
import {
  createRichTextLinkMarkdown,
  createRichTextMentionMarkdown,
  findRichTextMarkdownLinks,
  isRichTextFolderHref,
  normalizeRichTextLinkHref,
  parseRichTextMentionHref,
} from "@dokod/ui-rich-text/core";
import {
  hasKnownSkillToken,
  matchKnownSkillTokenAt,
  normalizeSkillRawText,
  resolveKnownSkill,
  type SkillChipResolver,
} from "./skillChipCatalog";

export const MENTION_REFERENCE_NODE_NAME = "mentionReference";
export const BLOCK_MENTION_REFERENCE_NODE_NAME = "blockMentionReference";
export const WORKSPACE_REFERENCE_NODE_NAME = "workspaceReference";
export const SKILL_REFERENCE_NODE_NAME = "skillReference";

export interface DraftMarkdownOptions {
  /** Keep empty paragraphs and boundary blank lines for editable drafts. */
  readonly preserveEmptyParagraphs?: boolean;
  /**
   * Optional known-skill lookup used to parse `/<skill-slug>` (and `$<skill-slug>`)
   * into atomic `skillReference` nodes. Defaults to `resolveKnownSkill`.
   * Pass `null` to disable skill chip parsing.
   */
  readonly resolveSkill?: SkillChipResolver | null;
}

const EXTERNAL_LINK_PREFIX = /^(?:[a-z]+:)?\/\//i;
const MENTION_LINK_PREFIX = /^mention:\/\//i;

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/;
const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const HORIZONTAL_RULE_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const BLOCKQUOTE_RE = /^ {0,3}> ?(.*)$/;
const BULLET_ITEM_RE = /^( *)([-+*])[ \t]+(.*)$/;
const ORDERED_ITEM_RE = /^( *)(\d{1,9})\.[ \t]+(.*)$/;

function resolveSkillOption(
  options?: Pick<DraftMarkdownOptions, "resolveSkill">,
): SkillChipResolver | null {
  if (options?.resolveSkill === null) return null;
  return options?.resolveSkill ?? resolveKnownSkill;
}

/** Fast heuristic for detecting Markdown formatting, mentions, or known skill tokens in a string. */
export function hasDraftRichSyntax(
  value: string,
  options?: Pick<DraftMarkdownOptions, "resolveSkill">,
): boolean {
  if (!value) return false;
  if (value.includes("mention://") || value.includes("workspace://")) return true;
  const skillResolver = resolveSkillOption(options);
  if (skillResolver && hasKnownSkillToken(value, skillResolver)) {
    return true;
  }
  if (/^ {0,3}(?:#{1,6}[ \t]|[-+*][ \t]|\d{1,9}\.[ \t]|> ?|`{3,}|~{3,}|(?:-[ \t]*){3,}$|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$)/m.test(value)) {
    return true;
  }
  if (/`[^`\n]+`|\*\*[^\s*](?:[^*\n]*[^\s*])?\*\*|~~[^\s~](?:[^~\n]*[^\s~])?~~|\*[^\s*](?:[^*\n]*[^\s*])?\*/.test(value)) {
    return true;
  }
  if (/(?:^|[^\p{L}\p{N}_])(__[^\s_](?:[^_\n]*[^\s_])?__|_[^\s_](?:[^_\n]*[^\s_])?_)(?:$|[^\p{L}\p{N}_])/u.test(value)) {
    return true;
  }
  return false;
}

/** True when text contains block-level Markdown syntax (fences, headings, lists, quotes). */
export function hasDraftBlockMarkdownSyntax(value: string): boolean {
  if (!value) return false;
  return /^ {0,3}(?:#{1,6}[ \t]|[-+*][ \t]|\d{1,9}\.[ \t]|> ?|`{3,}|~{3,})/m.test(value);
}

function normalizeLineEndings(value: string): string {
  return value.replace(/\r\n?/g, "\n");
}

function isWorkspaceReferenceHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed || MENTION_LINK_PREFIX.test(trimmed) || EXTERNAL_LINK_PREFIX.test(trimmed)) {
    return false;
  }
  return true;
}

function hasMarkdownImagePrefix(value: string, index: number, floor: number): boolean {
  return (
    index > floor &&
    value[index - 1] === "!" &&
    (index < 2 || value[index - 2] !== "\\")
  );
}

function parseFenceOpen(line: string): { marker: "`" | "~"; length: number; language: string } | null {
  const match = FENCE_OPEN_RE.exec(line);
  if (!match) return null;
  const fence = match[1]!;
  const marker = fence[0] as "`" | "~";
  const info = (match[2] ?? "").trim();
  if (marker === "`" && info.includes("`")) {
    return null;
  }
  const language = info.split(/\s+/, 1)[0] ?? "";
  return { marker, length: fence.length, language };
}

function isFenceClose(line: string, marker: "`" | "~", minLength: number): boolean {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  if (!match) return false;
  const fence = match[1]!;
  return fence[0] === marker && fence.length >= minLength;
}

function startsBlock(line: string): boolean {
  return (
    parseFenceOpen(line) !== null ||
    HEADING_RE.test(line) ||
    HORIZONTAL_RULE_RE.test(line) ||
    BLOCKQUOTE_RE.test(line) ||
    BULLET_ITEM_RE.test(line) ||
    ORDERED_ITEM_RE.test(line)
  );
}

function parseBlockLines(
  lines: readonly string[],
  preserveEmptyParagraphs: boolean,
  resolveSkill: SkillChipResolver | null,
): JSONContent[] {
  const blocks: JSONContent[] = [];
  let i = 0;

  // Handle documents that consist exclusively of empty lines.
  if (lines.every((line) => line.length === 0)) {
    if (!preserveEmptyParagraphs) return [{ type: "paragraph" }];
    const newlineCount = Math.max(0, lines.length - 1);
    const count = Math.floor(newlineCount / 2) + 1;
    return Array.from({ length: count }, () => ({ type: "paragraph" }));
  }

  let leadingBlankLines = 0;
  while (i < lines.length && lines[i] === "") {
    leadingBlankLines += 1;
    i += 1;
  }
  if (preserveEmptyParagraphs && leadingBlankLines >= 2) {
    const emptyCount = Math.floor(leadingBlankLines / 2);
    for (let k = 0; k < emptyCount; k += 1) {
      blocks.push({ type: "paragraph" });
    }
  }

  while (i < lines.length) {
    // Count blank lines between blocks (or trailing at EOF).
    if (lines[i] === "") {
      let blankCount = 0;
      while (i < lines.length && lines[i] === "") {
        blankCount += 1;
        i += 1;
      }
      if (preserveEmptyParagraphs) {
        const atEnd = i >= lines.length;
        const emptyCount = atEnd
          ? Math.floor(blankCount / 2)
          : Math.floor((blankCount - 1) / 2);
        for (let k = 0; k < emptyCount; k += 1) {
          blocks.push({ type: "paragraph" });
        }
      }
      continue;
    }

    const line = lines[i]!;

    // 1. Fenced code block
    const fence = parseFenceOpen(line);
    if (fence) {
      i += 1;
      const codeLines: string[] = [];
      while (i < lines.length && !isFenceClose(lines[i]!, fence.marker, fence.length)) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) {
        i += 1; // consume closing fence
      }
      const codeText = codeLines.join("\n");
      blocks.push({
        type: "codeBlock",
        attrs: { language: fence.language || null },
        ...(codeText.length > 0 ? { content: [{ type: "text", text: codeText }] } : {}),
      });
      continue;
    }

    // 2. ATX Heading
    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = Math.min(6, Math.max(1, headingMatch[1]!.length));
      const rawText = (headingMatch[2] ?? "").replace(/[ \t]+#+[ \t]*$/, "");
      const inlines = parseInlineMarkdown(rawText, [], resolveSkill);
      blocks.push({
        type: "heading",
        attrs: { level },
        ...(inlines.length > 0 ? { content: inlines } : {}),
      });
      i += 1;
      continue;
    }

    // 3. Horizontal rule
    if (HORIZONTAL_RULE_RE.test(line)) {
      blocks.push({ type: "horizontalRule" });
      i += 1;
      continue;
    }

    // 4. Blockquote
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = BLOCKQUOTE_RE.exec(lines[i]!);
        if (!qm) break;
        quoteLines.push(qm[1] ?? "");
        i += 1;
      }
      const inner = parseBlockLines(quoteLines, preserveEmptyParagraphs, resolveSkill);
      blocks.push({
        type: "blockquote",
        content: inner.length > 0 ? inner : [{ type: "paragraph" }],
      });
      continue;
    }

    // 5. Bullet list or Ordered list
    const bulletMatch = BULLET_ITEM_RE.exec(line);
    const orderedMatch = !bulletMatch ? ORDERED_ITEM_RE.exec(line) : null;
    if (bulletMatch || orderedMatch) {
      const isOrdered = Boolean(orderedMatch);
      const baseIndent = (bulletMatch ? bulletMatch[1]! : orderedMatch![1]!).length;
      const startNum = orderedMatch ? Math.max(1, Number.parseInt(orderedMatch[2]!, 10) || 1) : 1;
      const items: JSONContent[] = [];

      while (i < lines.length) {
        const current = lines[i]!;
        const bm = !isOrdered ? BULLET_ITEM_RE.exec(current) : null;
        const om = isOrdered ? ORDERED_ITEM_RE.exec(current) : null;
        const itemMatch = bm ?? om;
        if (!itemMatch || itemMatch[1]!.length !== baseIndent) {
          break;
        }
        const markerPrefixLen = isOrdered
          ? itemMatch[1]!.length + itemMatch[2]!.length + 2
          : itemMatch[1]!.length + 2;
        const itemLines: string[] = [itemMatch[3] ?? ""];
        i += 1;

        while (i < lines.length) {
          const next = lines[i]!;
          if (next === "") {
            // Check if a subsequent indented continuation belongs to this item.
            let lookahead = i;
            while (lookahead < lines.length && lines[lookahead] === "") {
              lookahead += 1;
            }
            if (lookahead >= lines.length) break;
            const peek = lines[lookahead]!;
            const peekIndent = countLeadingSpaces(peek);
            if (peekIndent >= markerPrefixLen) {
              itemLines.push("");
              i += 1;
              continue;
            }
            break;
          }
          // Check if next line starts a sibling item at the same indent.
          const nextBm = !isOrdered ? BULLET_ITEM_RE.exec(next) : null;
          const nextOm = isOrdered ? ORDERED_ITEM_RE.exec(next) : null;
          const siblingMatch = nextBm ?? nextOm;
          if (siblingMatch && siblingMatch[1]!.length === baseIndent) {
            break;
          }
          const nextIndent = countLeadingSpaces(next);
          if (nextIndent >= markerPrefixLen) {
            itemLines.push(next.slice(Math.min(nextIndent, markerPrefixLen)));
            i += 1;
            continue;
          }
          // Different list type or other top-level block at base indent terminates list.
          if (nextIndent <= baseIndent && startsBlock(next)) {
            break;
          }
          // Lazy continuation line belonging to current item if indented > baseIndent.
          if (nextIndent > baseIndent) {
            itemLines.push(next.slice(baseIndent + 1));
            i += 1;
            continue;
          }
          break;
        }

        const itemBlocks = parseBlockLines(itemLines, false, resolveSkill);
        // ProseMirror listItem schema requires first child to be a paragraph.
        const normalizedContent =
          itemBlocks.length === 0
            ? [{ type: "paragraph" }]
            : itemBlocks[0]!.type === "paragraph"
              ? itemBlocks
              : [{ type: "paragraph" }, ...itemBlocks];
        items.push({
          type: "listItem",
          content: normalizedContent,
        });
      }

      blocks.push(
        isOrdered
          ? {
              type: "orderedList",
              ...(startNum !== 1 ? { attrs: { start: startNum } } : {}),
              content: items,
            }
          : {
              type: "bulletList",
              content: items,
            },
      );
      continue;
    }

    // 6. Paragraph
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && lines[i] !== "" && !startsBlock(lines[i]!)) {
      paraLines.push(lines[i]!);
      i += 1;
    }
    const inlines = parseInlineMarkdown(paraLines.join("\n"), [], resolveSkill);
    blocks.push({
      type: "paragraph",
      ...(inlines.length > 0 ? { content: inlines } : {}),
    });
  }

  return blocks.length > 0 ? blocks : [{ type: "paragraph" }];
}

function countLeadingSpaces(line: string): number {
  let count = 0;
  while (count < line.length && line[count] === " ") {
    count += 1;
  }
  return count;
}

type InlineMark = { type: "bold" | "italic" | "code" | "strike" };

function isWordChar(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[\p{L}\p{N}_]/u.test(ch);
}

function isWhitespaceChar(ch: string | undefined): boolean {
  return !ch || /\s/u.test(ch);
}

function findMatchingBackticks(text: string, from: number, runLen: number): number {
  let pos = from;
  while (pos < text.length) {
    const idx = text.indexOf("`", pos);
    if (idx < 0) return -1;
    let end = idx + 1;
    while (end < text.length && text[end] === "`") end += 1;
    if (end - idx === runLen) return idx;
    pos = end;
  }
  return -1;
}

function findClosingDelimiter(
  text: string,
  from: number,
  delimiter: string,
  requireWordBoundary: boolean,
): number {
  const len = delimiter.length;
  let pos = from;
  while (pos < text.length) {
    const ch = text[pos]!;
    if (ch === "\\") {
      pos += 2;
      continue;
    }
    if (ch === "`") {
      let end = pos + 1;
      while (end < text.length && text[end] === "`") end += 1;
      const close = findMatchingBackticks(text, end, end - pos);
      pos = close >= 0 ? close + (end - pos) : end;
      continue;
    }
    if (text.startsWith(delimiter, pos)) {
      const prev = pos > 0 ? text[pos - 1] : undefined;
      const next = text[pos + len];
      const beforeNotSpace = !isWhitespaceChar(prev);
      const boundaryOk = !requireWordBoundary || !isWordChar(next);
      // Avoid matching the middle of a longer identical run (e.g. closing `*` inside `**`).
      const extraRun =
        len === 1 &&
        (prev === delimiter || next === delimiter);
      if (pos > from && beforeNotSpace && boundaryOk && !extraRun) {
        return pos;
      }
    }
    pos += 1;
  }
  return -1;
}

function pushMarkedText(
  out: JSONContent[],
  text: string,
  marks: readonly InlineMark[],
): void {
  if (!text) return;
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    if (line.length > 0) {
      const prev = out.at(-1);
      if (prev && prev.type === "text" && marksMatch(prev.marks, marks)) {
        prev.text = `${prev.text ?? ""}${line}`;
      } else {
        out.push({
          type: "text",
          text: line,
          ...(marks.length > 0 ? { marks: marks.map((m) => ({ type: m.type })) } : {}),
        });
      }
    }
    if (index < lines.length - 1) {
      out.push({ type: "hardBreak" });
    }
  });
}

function marksMatch(
  a: readonly { type: string }[] | undefined,
  b: readonly InlineMark[],
): boolean {
  const aLen = a?.length ?? 0;
  if (aLen !== b.length) return false;
  if (aLen === 0) return true;
  for (let i = 0; i < aLen; i += 1) {
    if (a![i]!.type !== b[i]!.type) return false;
  }
  return true;
}

function hasMark(marks: readonly InlineMark[], type: InlineMark["type"]): boolean {
  return marks.some((m) => m.type === type);
}

function withMark(marks: readonly InlineMark[], type: InlineMark["type"]): InlineMark[] {
  return hasMark(marks, type) ? [...marks] : [...marks, { type }];
}

function isInlineAtomJsonNode(node: JSONContent | undefined): boolean {
  return (
    node?.type === MENTION_REFERENCE_NODE_NAME ||
    node?.type === WORKSPACE_REFERENCE_NODE_NAME ||
    node?.type === SKILL_REFERENCE_NODE_NAME
  );
}

function parseInlineMarkdown(
  text: string,
  activeMarks: readonly InlineMark[] = [],
  resolveSkill: SkillChipResolver | null = null,
): JSONContent[] {
  if (!text) return [];

  // Pre-index valid mention/workspace links outside code spans so mentions stay atomic.
  const linkByStart = new Map<
    number,
    { end: number; node: JSONContent }
  >();
  for (const match of findRichTextMarkdownLinks(text, { includeImages: true, skipCode: true })) {
    const isImage = hasMarkdownImagePrefix(text, match.index, 0);
    const label = match.label.trim();
    const href = match.href.trim();
    const mention = parseRichTextMentionHref(href, label);
    if (mention) {
      const start = isImage ? match.index - 1 : match.index;
      linkByStart.set(start, {
        end: match.to,
        node: {
          type: MENTION_REFERENCE_NODE_NAME,
          attrs: mention,
        },
      });
    } else if (!isImage && label && isWorkspaceReferenceHref(href)) {
      const kind = isRichTextFolderHref(href) ? "folder" : "file";
      linkByStart.set(match.index, {
        end: match.to,
        node: {
          type: WORKSPACE_REFERENCE_NODE_NAME,
          attrs: {
            kind,
            label,
            path: normalizeRichTextLinkHref(href, kind),
          },
        },
      });
    }
  }

  const out: JSONContent[] = [];
  let pos = 0;
  let plainStart = 0;

  const flushPlain = (end: number) => {
    if (end > plainStart) {
      pushMarkedText(out, text.slice(plainStart, end), activeMarks);
    }
  };

  while (pos < text.length) {
    // 1. Atomic mention / workspace reference chip
    const linkHit = linkByStart.get(pos);
    if (linkHit) {
      flushPlain(pos);
      out.push(linkHit.node);
      pos = linkHit.end;
      plainStart = pos;
      continue;
    }

    const ch = text[pos]!;

    // 2. Backslash escape for inline markdown delimiters
    if (ch === "\\" && pos + 1 < text.length) {
      const next = text[pos + 1]!;
      if (next === "*" || next === "_" || next === "`" || next === "~") {
        flushPlain(pos);
        pushMarkedText(out, next, activeMarks);
        pos += 2;
        plainStart = pos;
        continue;
      }
      pos += 1;
      continue;
    }

    // 3. Inline code span (`...`)
    if (ch === "`") {
      let runEnd = pos + 1;
      while (runEnd < text.length && text[runEnd] === "`") runEnd += 1;
      const runLen = runEnd - pos;
      const closeIdx = findMatchingBackticks(text, runEnd, runLen);
      if (closeIdx > runEnd) {
        let inner = text.slice(runEnd, closeIdx);
        if (
          inner.length >= 2 &&
          inner.startsWith(" ") &&
          inner.endsWith(" ") &&
          inner.trim().length > 0
        ) {
          inner = inner.slice(1, -1);
        }
        if (inner.length > 0 && !inner.includes("\n")) {
          flushPlain(pos);
          // Code mark excludes other marks in our schema.
          pushMarkedText(out, inner, [{ type: "code" }]);
          pos = closeIdx + runLen;
          plainStart = pos;
          continue;
        }
      }
      pos = runEnd;
      continue;
    }

    // 3.5. Atomic known skill reference chip (`/<slug>` or `$<slug>`)
    if ((ch === "/" || ch === "$") && resolveSkill && !hasMark(activeMarks, "code")) {
      const immediatelyAfterAtom =
        plainStart === pos && out.length > 0 && isInlineAtomJsonNode(out.at(-1));
      const skillHit = immediatelyAfterAtom
        ? matchKnownSkillTokenAt(text.slice(pos), 0, resolveSkill, {
            allowStartBoundary: true,
          })
        : matchKnownSkillTokenAt(text, pos, resolveSkill);
      if (skillHit) {
        const hitEnd = immediatelyAfterAtom ? pos + skillHit.end : skillHit.end;
        let overlapsLink = false;
        for (const [linkStart, linkEntry] of linkByStart.entries()) {
          if (linkStart < hitEnd && linkEntry.end > pos) {
            overlapsLink = true;
            break;
          }
        }
        if (!overlapsLink) {
          flushPlain(pos);
          out.push({
            type: SKILL_REFERENCE_NODE_NAME,
            attrs: {
              slug: skillHit.slug,
              prefix: skillHit.prefix,
              label: skillHit.skill.label,
              icon: skillHit.skill.icon ?? null,
              kind: skillHit.skill.kind,
            },
          });
          pos = hitEnd;
          plainStart = pos;
          continue;
        }
      }
    }

    // 4. Bold + Italic (***...***)
    if (
      text.startsWith("***", pos) &&
      !isWhitespaceChar(text[pos + 3]) &&
      !hasMark(activeMarks, "bold") &&
      !hasMark(activeMarks, "italic")
    ) {
      const closeIdx = findClosingDelimiter(text, pos + 3, "***", false);
      if (closeIdx > pos + 3) {
        flushPlain(pos);
        const innerNodes = parseInlineMarkdown(
          text.slice(pos + 3, closeIdx),
          withMark(withMark(activeMarks, "bold"), "italic"),
          resolveSkill,
        );
        out.push(...innerNodes);
        pos = closeIdx + 3;
        plainStart = pos;
        continue;
      }
    }

    // 5. Bold (**...** or __...__)
    if ((text.startsWith("**", pos) || text.startsWith("__", pos)) && !hasMark(activeMarks, "bold")) {
      const delim = text.slice(pos, pos + 2);
      const isUnderscore = delim === "__";
      const prev = pos > 0 ? text[pos - 1] : undefined;
      const next = text[pos + 2];
      const openOk = !isWhitespaceChar(next) && (!isUnderscore || !isWordChar(prev));
      if (openOk) {
        const closeIdx = findClosingDelimiter(text, pos + 2, delim, isUnderscore);
        if (closeIdx > pos + 2) {
          flushPlain(pos);
          const innerNodes = parseInlineMarkdown(
            text.slice(pos + 2, closeIdx),
            withMark(activeMarks, "bold"),
            resolveSkill,
          );
          out.push(...innerNodes);
          pos = closeIdx + 2;
          plainStart = pos;
          continue;
        }
      }
    }

    // 6. Strikethrough (~~...~~)
    if (text.startsWith("~~", pos) && !hasMark(activeMarks, "strike")) {
      const next = text[pos + 2];
      if (!isWhitespaceChar(next)) {
        const closeIdx = findClosingDelimiter(text, pos + 2, "~~", false);
        if (closeIdx > pos + 2) {
          flushPlain(pos);
          const innerNodes = parseInlineMarkdown(
            text.slice(pos + 2, closeIdx),
            withMark(activeMarks, "strike"),
            resolveSkill,
          );
          out.push(...innerNodes);
          pos = closeIdx + 2;
          plainStart = pos;
          continue;
        }
      }
    }

    // 7. Italic (*...* or _..._)
    if ((ch === "*" || ch === "_") && !hasMark(activeMarks, "italic")) {
      const isUnderscore = ch === "_";
      const prev = pos > 0 ? text[pos - 1] : undefined;
      const next = text[pos + 1];
      const notDouble = next !== ch && prev !== ch;
      const openOk = notDouble && !isWhitespaceChar(next) && (!isUnderscore || !isWordChar(prev));
      if (openOk) {
        const closeIdx = findClosingDelimiter(text, pos + 1, ch, isUnderscore);
        if (closeIdx > pos + 1) {
          flushPlain(pos);
          const innerNodes = parseInlineMarkdown(
            text.slice(pos + 1, closeIdx),
            withMark(activeMarks, "italic"),
            resolveSkill,
          );
          out.push(...innerNodes);
          pos = closeIdx + 1;
          plainStart = pos;
          continue;
        }
      }
    }

    pos += 1;
  }

  flushPlain(text.length);
  return out;
}

export function parseDraftMarkdownToDocument(
  value?: string | null,
  options: DraftMarkdownOptions = {},
): JSONContent {
  const preserveEmpty = options.preserveEmptyParagraphs ?? false;
  const resolveSkill = resolveSkillOption(options);
  const normalized = normalizeLineEndings(value ?? "");
  const content = preserveEmpty ? normalized : normalized.trim();
  if (!content) {
    return {
      type: "doc",
      content: [{ type: "paragraph" }],
    };
  }
  const lines = content.split("\n");
  const blocks = parseBlockLines(lines, preserveEmpty, resolveSkill);
  return {
    type: "doc",
    content: blocks.length > 0 ? blocks : [{ type: "paragraph" }],
  };
}

// ---------------------------------------------------------------------------
// Serialization: Tiptap JSONContent -> Standard Markdown
// ---------------------------------------------------------------------------

function extractPlainCodeText(nodes: readonly JSONContent[] | undefined): string {
  if (!nodes) return "";
  return nodes
    .map((node) => {
      if (node.type === "text") return typeof node.text === "string" ? node.text : "";
      if (node.type === "hardBreak") return "\n";
      if (Array.isArray(node.content)) return extractPlainCodeText(node.content);
      return "";
    })
    .join("");
}

function longestBacktickRun(value: string): number {
  let max = 0;
  let current = 0;
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === "`") {
      current += 1;
      if (current > max) max = current;
    } else {
      current = 0;
    }
  }
  return max;
}

function serializeInlineCode(text: string): string {
  const fenceLen = longestBacktickRun(text) + 1;
  const fence = "`".repeat(fenceLen);
  const needsSpacePadding =
    text.startsWith("`") ||
    text.endsWith("`") ||
    (text.startsWith(" ") && text.endsWith(" ") && text.trim().length > 0);
  return needsSpacePadding ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

function wrapWithDelimiters(text: string, open: string, close: string): string {
  if (!text) return "";
  const leadMatch = /^(\s*)/.exec(text);
  const trailMatch = /(\s*)$/.exec(text);
  const lead = leadMatch ? leadMatch[1]! : "";
  const trail = trailMatch ? trailMatch[1]! : "";
  const core = text.slice(lead.length, text.length - trail.length);
  if (!core) return text;
  return `${lead}${open}${core}${close}${trail}`;
}

function serializeSkillAttrs(attrs: Record<string, unknown> | undefined): string {
  const slug = typeof attrs?.slug === "string" ? attrs.slug.trim() : "";
  if (!slug) return "";
  const prefix = attrs?.prefix === "$" ? "$" : "/";
  const validRawText = normalizeSkillRawText(attrs?.rawText, prefix, slug);
  if (validRawText) {
    return validRawText;
  }
  return `${prefix}${slug}`;
}

function serializeSkillNode(node: JSONContent): string {
  return serializeSkillAttrs(node.attrs);
}

function serializeMentionAttrs(attrs: Record<string, unknown> | undefined): string {
  const label = typeof attrs?.label === "string" ? attrs.label.trim() : "";
  const providerId = typeof attrs?.providerId === "string" ? attrs.providerId.trim() : "";
  const entityId = typeof attrs?.entityId === "string" ? attrs.entityId.trim() : "";
  if (!label || !providerId || !entityId) return "";
  const scope =
    attrs?.scope && typeof attrs.scope === "object"
      ? (attrs.scope as Record<string, string>)
      : undefined;
  return createRichTextMentionMarkdown({ entityId, label, providerId, scope });
}

function serializeMentionNode(node: JSONContent): string {
  return serializeMentionAttrs(node.attrs);
}

type MarkName = "bold" | "italic" | "strike" | "code";

const MARK_ORDER: readonly MarkName[] = ["strike", "bold", "italic"];

function normalizeMarks(raw: readonly { type: string }[] | undefined): MarkName[] {
  if (!raw || raw.length === 0) return [];
  const set = new Set<MarkName>();
  for (const m of raw) {
    if (m.type === "code") return ["code"];
    if (m.type === "bold" || m.type === "italic" || m.type === "strike") {
      set.add(m.type);
    }
  }
  return MARK_ORDER.filter((m) => set.has(m));
}

function serializeMarkedRun(text: string, marks: readonly MarkName[]): string {
  if (!text) return "";
  if (marks.length === 0) return text;
  if (marks.includes("code")) return serializeInlineCode(text);
  let result = text;
  if (marks.includes("italic")) result = wrapWithDelimiters(result, "*", "*");
  if (marks.includes("bold")) result = wrapWithDelimiters(result, "**", "**");
  if (marks.includes("strike")) result = wrapWithDelimiters(result, "~~", "~~");
  return result;
}

function serializeInlineNodes(nodes: readonly JSONContent[] | undefined): string {
  if (!nodes || nodes.length === 0) return "";
  const out: string[] = [];

  // Coalesce adjacent text nodes with identical mark sets to avoid broken `****` seams.
  let pendingText = "";
  let pendingMarks: MarkName[] = [];

  const flushText = () => {
    if (!pendingText) return;
    out.push(serializeMarkedRun(pendingText, pendingMarks));
    pendingText = "";
    pendingMarks = [];
  };

  for (const node of nodes) {
    if (node.type === "text") {
      const value = typeof node.text === "string" ? node.text : "";
      if (!value) continue;
      const marks = normalizeMarks(node.marks);
      const sameMarks =
        marks.length === pendingMarks.length &&
        marks.every((m, idx) => m === pendingMarks[idx]);
      if (pendingText && sameMarks) {
        pendingText += value;
      } else {
        flushText();
        pendingText = value;
        pendingMarks = marks;
      }
      continue;
    }

    flushText();

    if (node.type === "hardBreak") {
      out.push("\n");
      continue;
    }
    if (node.type === WORKSPACE_REFERENCE_NODE_NAME) {
      const attrs = node.attrs ?? {};
      out.push(
        createRichTextLinkMarkdown({
          kind: attrs.kind === "folder" ? "folder" : "file",
          name: typeof attrs.label === "string" ? attrs.label : "",
          path: typeof attrs.path === "string" ? attrs.path : "",
        }),
      );
      continue;
    }
    if (node.type === MENTION_REFERENCE_NODE_NAME) {
      out.push(serializeMentionNode(node));
      continue;
    }
    if (node.type === SKILL_REFERENCE_NODE_NAME) {
      out.push(serializeSkillNode(node));
      continue;
    }
    if (Array.isArray(node.content)) {
      out.push(serializeInlineNodes(node.content));
    }
  }

  flushText();
  return out.join("");
}

function indentLines(text: string, indent: string): string {
  return text
    .split("\n")
    .map((line) => (line.length > 0 ? `${indent}${line}` : ""))
    .join("\n");
}

function serializeListItem(
  node: JSONContent,
  marker: string,
): string {
  const children = node.content ?? [];
  const indent = " ".repeat(marker.length);
  if (children.length === 0) return marker;

  const parts: string[] = [];
  children.forEach((child, index) => {
    const rendered = serializeBlockNode(child);
    if (index === 0) {
      const lines = rendered.split("\n");
      const first = `${marker}${lines[0] ?? ""}`;
      if (lines.length === 1) {
        parts.push(first);
      } else {
        parts.push(`${first}\n${indentLines(lines.slice(1).join("\n"), indent)}`);
      }
    } else {
      const isNestedList = child.type === "bulletList" || child.type === "orderedList";
      const sep = isNestedList ? "\n" : "\n\n";
      parts.push(`${sep}${indentLines(rendered, indent)}`);
    }
  });
  return parts.join("");
}

function serializeBlockNode(node: JSONContent): string {
  switch (node.type) {
    case BLOCK_MENTION_REFERENCE_NODE_NAME:
      return serializeMentionNode(node);

    case "paragraph":
      return serializeInlineNodes(node.content);

    case "heading": {
      const level = Math.min(
        6,
        Math.max(1, typeof node.attrs?.level === "number" ? node.attrs.level : 1),
      );
      const body = serializeInlineNodes(node.content);
      return `${"#".repeat(level)} ${body}`;
    }

    case "codeBlock": {
      const code = extractPlainCodeText(node.content);
      const language =
        typeof node.attrs?.language === "string" ? node.attrs.language.trim() : "";
      const fenceLen = Math.max(3, longestBacktickRun(code) + 1);
      const fence = "`".repeat(fenceLen);
      return `${fence}${language}\n${code}\n${fence}`;
    }

    case "blockquote": {
      const inner = (node.content ?? []).map((child) => serializeBlockNode(child)).join("\n\n");
      return inner
        .split("\n")
        .map((line) => (line.length > 0 ? `> ${line}` : ">"))
        .join("\n");
    }

    case "bulletList":
      return (node.content ?? [])
        .map((item) => serializeListItem(item, "- "))
        .join("\n");

    case "orderedList": {
      const start =
        typeof node.attrs?.start === "number" && Number.isFinite(node.attrs.start)
          ? Math.max(1, Math.floor(node.attrs.start))
          : 1;
      return (node.content ?? [])
        .map((item, index) => serializeListItem(item, `${start + index}. `))
        .join("\n");
    }

    case "horizontalRule":
      return "---";

    default:
      return serializeInlineNodes(node.content);
  }
}

export function serializeDraftDocumentToMarkdown(
  document: JSONContent,
  options: DraftMarkdownOptions = {},
): string {
  const blocks = (document.content ?? []).map((node) => serializeBlockNode(node));
  if (options.preserveEmptyParagraphs) {
    return blocks.join("\n\n");
  }
  return blocks
    .filter((part) => part.length > 0)
    .join("\n\n")
    .trim();
}

export interface DraftSerializableMark {
  readonly type: { readonly name: string };
}

export interface DraftSerializableNode {
  readonly type: { readonly name: string };
  readonly attrs?: Record<string, unknown>;
  readonly text?: string | null;
  readonly marks?: readonly DraftSerializableMark[];
  readonly childCount: number;
  child(index: number): DraftSerializableNode;
}

function normalizeProseMirrorMarks(
  raw: readonly DraftSerializableMark[] | undefined,
): MarkName[] {
  if (!raw || raw.length === 0) return [];
  const set = new Set<MarkName>();
  for (let i = 0; i < raw.length; i += 1) {
    const name = raw[i]!.type.name;
    if (name === "code") return ["code"];
    if (name === "bold" || name === "italic" || name === "strike") {
      set.add(name);
    }
  }
  return MARK_ORDER.filter((m) => set.has(m));
}

function extractPlainCodeTextFromNode(node: DraftSerializableNode): string {
  const count = node.childCount;
  if (count === 0) return "";
  if (count === 1) {
    const only = node.child(0);
    if (only.type.name === "text") return typeof only.text === "string" ? only.text : "";
  }
  const parts: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const child = node.child(i);
    const name = child.type.name;
    if (name === "text") {
      if (typeof child.text === "string") parts.push(child.text);
    } else if (name === "hardBreak") {
      parts.push("\n");
    } else if (child.childCount > 0) {
      parts.push(extractPlainCodeTextFromNode(child));
    }
  }
  return parts.join("");
}

function serializeProseMirrorInlineNodes(parent: DraftSerializableNode): string {
  const count = parent.childCount;
  if (count === 0) return "";
  if (count === 1) {
    const only = parent.child(0);
    if (only.type.name === "text" && (!only.marks || only.marks.length === 0)) {
      return typeof only.text === "string" ? only.text : "";
    }
  }

  const out: string[] = [];
  let pendingText = "";
  let pendingMarks: MarkName[] = [];

  const flushText = () => {
    if (!pendingText) return;
    out.push(serializeMarkedRun(pendingText, pendingMarks));
    pendingText = "";
    pendingMarks = [];
  };

  for (let i = 0; i < count; i += 1) {
    const node = parent.child(i);
    const typeName = node.type.name;
    if (typeName === "text") {
      const value = typeof node.text === "string" ? node.text : "";
      if (!value) continue;
      const marks = normalizeProseMirrorMarks(node.marks);
      const sameMarks =
        marks.length === pendingMarks.length &&
        marks.every((m, idx) => m === pendingMarks[idx]);
      if (pendingText && sameMarks) {
        pendingText += value;
      } else {
        flushText();
        pendingText = value;
        pendingMarks = marks;
      }
      continue;
    }

    flushText();

    if (typeName === "hardBreak") {
      out.push("\n");
      continue;
    }
    if (typeName === WORKSPACE_REFERENCE_NODE_NAME) {
      const attrs = node.attrs ?? {};
      out.push(
        createRichTextLinkMarkdown({
          kind: attrs.kind === "folder" ? "folder" : "file",
          name: typeof attrs.label === "string" ? attrs.label : "",
          path: typeof attrs.path === "string" ? attrs.path : "",
        }),
      );
      continue;
    }
    if (typeName === MENTION_REFERENCE_NODE_NAME) {
      out.push(serializeMentionAttrs(node.attrs));
      continue;
    }
    if (typeName === SKILL_REFERENCE_NODE_NAME) {
      out.push(serializeSkillAttrs(node.attrs));
      continue;
    }
    if (node.childCount > 0) {
      out.push(serializeProseMirrorInlineNodes(node));
    }
  }

  flushText();
  return out.join("");
}

function serializeProseMirrorListItem(
  node: DraftSerializableNode,
  marker: string,
): string {
  const count = node.childCount;
  if (count === 0) return marker;
  const indent = " ".repeat(marker.length);
  const parts: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const child = node.child(index);
    const rendered = serializeProseMirrorBlockNode(child);
    if (index === 0) {
      const lines = rendered.split("\n");
      const first = `${marker}${lines[0] ?? ""}`;
      if (lines.length === 1) {
        parts.push(first);
      } else {
        parts.push(`${first}\n${indentLines(lines.slice(1).join("\n"), indent)}`);
      }
    } else {
      const childName = child.type.name;
      const isNestedList = childName === "bulletList" || childName === "orderedList";
      const sep = isNestedList ? "\n" : "\n\n";
      parts.push(`${sep}${indentLines(rendered, indent)}`);
    }
  }
  return parts.join("");
}

function serializeProseMirrorBlockNode(node: DraftSerializableNode): string {
  switch (node.type.name) {
    case BLOCK_MENTION_REFERENCE_NODE_NAME:
      return serializeMentionAttrs(node.attrs);

    case "paragraph":
      return serializeProseMirrorInlineNodes(node);

    case "heading": {
      const level = Math.min(
        6,
        Math.max(1, typeof node.attrs?.level === "number" ? node.attrs.level : 1),
      );
      const body = serializeProseMirrorInlineNodes(node);
      return `${"#".repeat(level)} ${body}`;
    }

    case "codeBlock": {
      const code = extractPlainCodeTextFromNode(node);
      const language =
        typeof node.attrs?.language === "string" ? node.attrs.language.trim() : "";
      const fenceLen = Math.max(3, longestBacktickRun(code) + 1);
      const fence = "`".repeat(fenceLen);
      return `${fence}${language}\n${code}\n${fence}`;
    }

    case "blockquote": {
      const parts: string[] = [];
      for (let i = 0; i < node.childCount; i += 1) {
        parts.push(serializeProseMirrorBlockNode(node.child(i)));
      }
      const inner = parts.join("\n\n");
      return inner
        .split("\n")
        .map((line) => (line.length > 0 ? `> ${line}` : ">"))
        .join("\n");
    }

    case "bulletList": {
      const items: string[] = [];
      for (let i = 0; i < node.childCount; i += 1) {
        items.push(serializeProseMirrorListItem(node.child(i), "- "));
      }
      return items.join("\n");
    }

    case "orderedList": {
      const start =
        typeof node.attrs?.start === "number" && Number.isFinite(node.attrs.start)
          ? Math.max(1, Math.floor(node.attrs.start))
          : 1;
      const items: string[] = [];
      for (let i = 0; i < node.childCount; i += 1) {
        items.push(serializeProseMirrorListItem(node.child(i), `${start + i}. `));
      }
      return items.join("\n");
    }

    case "horizontalRule":
      return "---";

    default:
      return serializeProseMirrorInlineNodes(node);
  }
}

/**
 * Serializes a live ProseMirror document directly into Markdown without calling
 * `doc.toJSON()`, avoiding full-tree JSON object allocation on every keystroke.
 */
export function serializeDraftProseMirrorDocToMarkdown(
  document: DraftSerializableNode,
  options: DraftMarkdownOptions = {},
): string {
  const count = document.childCount;
  if (count === 0) return "";
  if (count === 1) {
    const first = document.child(0);
    if (first.type.name === "paragraph") {
      if (first.childCount === 0) return "";
      if (first.childCount === 1) {
        const only = first.child(0);
        if (only.type.name === "text" && (!only.marks || only.marks.length === 0)) {
          const text = typeof only.text === "string" ? only.text : "";
          return options.preserveEmptyParagraphs ? text : text.trim();
        }
      }
    }
  }
  const blocks: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const rendered = serializeProseMirrorBlockNode(document.child(i));
    if (options.preserveEmptyParagraphs || rendered.length > 0) {
      blocks.push(rendered);
    }
  }
  const joined = blocks.join("\n\n");
  return options.preserveEmptyParagraphs ? joined : joined.trim();
}

export interface DraftSerializableFragment {
  forEach(callback: (node: { toJSON(): unknown }) => void): void;
}

export function serializeDraftFragmentToMarkdown(
  fragment: DraftSerializableFragment,
): string {
  const content: JSONContent[] = [];
  fragment.forEach((child) => {
    content.push(child.toJSON() as JSONContent);
  });
  // Single inline-only fragment (e.g. copying part of a paragraph): serialize inline directly.
  const allInline =
    content.length > 0 &&
    content.every(
      (n) =>
        n.type === "text" ||
        n.type === "hardBreak" ||
        n.type === MENTION_REFERENCE_NODE_NAME ||
        n.type === WORKSPACE_REFERENCE_NODE_NAME ||
        n.type === SKILL_REFERENCE_NODE_NAME,
    );
  if (allInline) {
    return serializeInlineNodes(content);
  }
  return serializeDraftDocumentToMarkdown({ type: "doc", content }, { preserveEmptyParagraphs: false });
}
