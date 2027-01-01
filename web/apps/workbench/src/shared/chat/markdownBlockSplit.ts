/**
 * Pure Markdown top-level block splitter with safe incremental prefix caching
 * for streaming messages.
 *
 * Splits multi-paragraph Markdown at blank-line boundaries where blocks are
 * semantically independent, falling back to a single block whenever cross-block
 * syntax (reference definitions, footnotes, or raw HTML outside fenced code)
 * is present.
 */

export const REFERENCE_DEF_LINE_RE = /^\s*\[[^\]]+\]:/;
export const FOOTNOTE_RE = /\[\^[^\]]+\]/;
export const RAW_HTML_BLOCK_RE = /^<(?:!--|[a-zA-Z])/;
export const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
export const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s/;
export const SETEXT_UNDERLINE_RE = /^\s*(?:=+|-+)\s*$/;

export function hasFootnoteOutsideInlineCode(line: string): boolean {
  if (!line.includes("[^")) return false;
  if (!line.includes("`")) return FOOTNOTE_RE.test(line);
  let i = 0;
  let plain = "";
  while (i < line.length) {
    if (line[i] === "`") {
      let ticks = 0;
      while (i + ticks < line.length && line[i + ticks] === "`") ticks += 1;
      let search = i + ticks;
      let closePos = -1;
      while (search < line.length) {
        if (line[search] === "`") {
          let run = 0;
          while (search + run < line.length && line[search + run] === "`") {
            run += 1;
          }
          if (run === ticks) {
            closePos = search + run;
            break;
          }
          search += run;
        } else {
          search += 1;
        }
      }
      if (closePos !== -1) {
        i = closePos;
        continue;
      }
      plain += line.slice(i, i + ticks);
      i += ticks;
      continue;
    }
    plain += line[i]!;
    i += 1;
  }
  return FOOTNOTE_RE.test(plain);
}

export function hasCrossBlockMarkdownSyntax(content: string): boolean {
  const lines = content.split("\n");
  let fenceChar = "";
  let fenceLen = 0;
  for (const line of lines) {
    if (fenceChar) {
      const closeMatch = FENCE_RE.exec(line);
      if (
        closeMatch &&
        closeMatch[1]![0] === fenceChar &&
        closeMatch[1]!.length >= fenceLen &&
        line.slice(closeMatch[0].length).trim() === ""
      ) {
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    const openMatch = FENCE_RE.exec(line);
    if (openMatch) {
      const seq = openMatch[1]!;
      const rest = line.slice(openMatch[0].length);
      if (seq[0] !== "`" || !rest.includes("`")) {
        fenceChar = seq[0]!;
        fenceLen = seq.length;
      }
      continue;
    }
    if (
      RAW_HTML_BLOCK_RE.test(line) ||
      REFERENCE_DEF_LINE_RE.test(line) ||
      hasFootnoteOutsideInlineCode(line)
    ) {
      return true;
    }
  }
  return false;
}

export interface StreamingMarkdownBlockCache {
  /** Exact prefix of the source text ending right after the `\n` terminating the lookahead line. */
  readonly guardPrefix: string;
  /** Character offset where the first uncommitted block begins. */
  readonly tailStartOffset: number;
  /** Committed immutable blocks preceding `tailStartOffset`. */
  readonly prefixBlocks: readonly string[];
}

export interface SafeMarkdownBlockScanResult {
  readonly blocks: string[];
  /**
   * Whether cross-block syntax was observed during the scan, or `null` when
   * the no-blank-line fast path skipped line scanning.
   */
  readonly hasCrossBlockSyntax: boolean | null;
  readonly nextCache: StreamingMarkdownBlockCache | null;
}

function scanSafeMarkdownBlocks(
  content: string,
  options?: {
    readonly skipNoBlankLineFastPath?: boolean;
    readonly computeCache?: boolean;
  },
): SafeMarkdownBlockScanResult {
  if (!options?.skipNoBlankLineFastPath && !content.includes("\n\n")) {
    return {
      blocks: [content],
      hasCrossBlockSyntax: null,
      nextCache: null,
    };
  }

  const lines = content.split("\n");
  const computeCache = Boolean(options?.computeCache);
  let lineStarts: number[] | null = null;
  if (computeCache) {
    lineStarts = new Array<number>(lines.length);
    let offset = 0;
    for (let idx = 0; idx < lines.length; idx += 1) {
      lineStarts[idx] = offset;
      offset += lines[idx]!.length + 1;
    }
  }

  const blocks: string[] = [];
  let start = 0;
  let fenceChar = "";
  let fenceLen = 0;
  let blockHasList = false;
  let blockLastNonEmpty = "";
  let safePrefixBlockCount = 0;
  let safeTailStartOffset = 0;
  let safeGuardEndOffset = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (fenceChar) {
      const closeMatch = FENCE_RE.exec(line);
      if (
        closeMatch &&
        closeMatch[1]![0] === fenceChar &&
        closeMatch[1]!.length >= fenceLen &&
        line.slice(closeMatch[0].length).trim() === ""
      ) {
        fenceChar = "";
        fenceLen = 0;
      }
      if (trimmed) blockLastNonEmpty = line;
      continue;
    }

    const openMatch = FENCE_RE.exec(line);
    if (openMatch) {
      const seq = openMatch[1]!;
      const rest = line.slice(openMatch[0].length);
      if (seq[0] !== "`" || !rest.includes("`")) {
        fenceChar = seq[0]!;
        fenceLen = seq.length;
      }
      blockLastNonEmpty = line;
      continue;
    }

    if (
      RAW_HTML_BLOCK_RE.test(line) ||
      REFERENCE_DEF_LINE_RE.test(line) ||
      hasFootnoteOutsideInlineCode(line)
    ) {
      return {
        blocks: [content],
        hasCrossBlockSyntax: true,
        nextCache: null,
      };
    }

    if (trimmed === "") {
      let nextIdx = i + 1;
      while (nextIdx < lines.length && lines[nextIdx]!.trim() === "") {
        nextIdx += 1;
      }
      if (nextIdx >= lines.length) break;
      const nextLine = lines[nextIdx]!;
      const prevWasQuote = blockLastNonEmpty.trimStart().startsWith(">");
      const nextIsQuote = nextLine.trimStart().startsWith(">");
      const nextIsIndented = /^(?: {2,}|\t)/.test(nextLine);
      const nextIsList = LIST_ITEM_RE.test(nextLine);
      const nextIsSetext = SETEXT_UNDERLINE_RE.test(nextLine);

      const canSplit =
        blockLastNonEmpty !== "" &&
        !nextIsIndented &&
        !nextIsSetext &&
        !(blockHasList && nextIsList) &&
        !(prevWasQuote && nextIsQuote);

      if (canSplit) {
        blocks.push(lines.slice(start, i).join("\n"));
        start = nextIdx;
        blockHasList = false;
        blockLastNonEmpty = "";
        // Commit this boundary into the incremental cache only when the
        // lookahead `nextLine` is already terminated by `\n` so appending to
        // subsequent streaming frames cannot alter `canSplit` retroactively.
        if (lineStarts && nextIdx < lines.length - 1) {
          safePrefixBlockCount = blocks.length;
          safeTailStartOffset = lineStarts[nextIdx]!;
          safeGuardEndOffset = lineStarts[nextIdx + 1]!;
        }
        i = nextIdx - 1;
        continue;
      }
      i = nextIdx - 1;
      continue;
    }

    if (LIST_ITEM_RE.test(line)) blockHasList = true;
    blockLastNonEmpty = line;
  }

  const nextCache: StreamingMarkdownBlockCache | null =
    computeCache && safePrefixBlockCount > 0 && safeGuardEndOffset > 0
      ? {
          guardPrefix: content.slice(0, safeGuardEndOffset),
          tailStartOffset: safeTailStartOffset,
          prefixBlocks: blocks.slice(0, safePrefixBlockCount),
        }
      : null;

  if (blocks.length === 0) {
    return {
      blocks: [content],
      hasCrossBlockSyntax: false,
      nextCache: null,
    };
  }
  const tail = lines.slice(start).join("\n");
  if (tail.length > 0) blocks.push(tail);
  return {
    blocks,
    hasCrossBlockSyntax: false,
    nextCache,
  };
}

/**
 * Splits multi-paragraph Markdown into independent top-level blocks at safe
 * blank-line boundaries so streaming only re-parses the active tail block.
 */
export function splitSafeMarkdownBlocks(content: string): string[] {
  return scanSafeMarkdownBlocks(content).blocks;
}

/**
 * Incrementally splits growing streaming Markdown using a previously committed
 * immutable prefix cache, falling back to a full scan whenever the prefix does
 * not match or cross-block syntax appears in the tail.
 *
 * Mathematically guaranteed to return the exact same block array as
 * `splitSafeMarkdownBlocks(content)` for every input.
 */
export function splitSafeMarkdownBlocksIncremental(
  content: string,
  prevCache: StreamingMarkdownBlockCache | null,
  options?: { readonly streaming?: boolean },
): SafeMarkdownBlockScanResult {
  // Match `scanSafeMarkdownBlocks`'s no-blank-line fast path before consulting
  // `prevCache`: a previous streaming frame's temporary closing fence can add
  // the only `\n\n` in content whose real blank lines contain spaces, and that
  // `\n\n` disappears once the first code line arrives.
  if (!content.includes("\n\n")) {
    return {
      blocks: [content],
      hasCrossBlockSyntax: null,
      nextCache: null,
    };
  }

  const computeCache = Boolean(options?.streaming);

  if (
    prevCache &&
    content.length >= prevCache.guardPrefix.length &&
    content.startsWith(prevCache.guardPrefix)
  ) {
    const tail = content.slice(prevCache.tailStartOffset);
    const tailScan = scanSafeMarkdownBlocks(tail, {
      skipNoBlankLineFastPath: true,
      computeCache,
    });
    if (tailScan.hasCrossBlockSyntax) {
      return {
        blocks: [content],
        hasCrossBlockSyntax: true,
        nextCache: null,
      };
    }
    const mergedBlocks = [...prevCache.prefixBlocks, ...tailScan.blocks];
    let nextCache: StreamingMarkdownBlockCache | null = null;
    if (computeCache) {
      if (tailScan.nextCache) {
        const nextGuardEnd =
          prevCache.tailStartOffset + tailScan.nextCache.guardPrefix.length;
        nextCache = {
          guardPrefix: content.slice(0, nextGuardEnd),
          tailStartOffset:
            prevCache.tailStartOffset + tailScan.nextCache.tailStartOffset,
          prefixBlocks: [
            ...prevCache.prefixBlocks,
            ...tailScan.nextCache.prefixBlocks,
          ],
        };
      } else {
        nextCache = prevCache;
      }
    }
    return {
      blocks: mergedBlocks,
      hasCrossBlockSyntax: false,
      nextCache,
    };
  }

  return scanSafeMarkdownBlocks(content, { computeCache });
}
