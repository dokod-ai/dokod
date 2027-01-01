import type { InboxPullRequestFile } from "@dokod/sdk";

interface Directory {
  readonly directories: Map<string, Directory>;
  readonly files: InboxPullRequestFile[];
}

export type PullRequestFileNode =
  | { readonly kind: "directory"; readonly label: string; readonly path: string; readonly children: readonly PullRequestFileNode[] }
  | { readonly kind: "file"; readonly label: string; readonly path: string; readonly file: InboxPullRequestFile };

function directory(): Directory {
  return { directories: new Map(), files: [] };
}

function treeNodes(root: Directory, prefix: string): PullRequestFileNode[] {
  const folders = [...root.directories.entries()].sort(([a], [b]) => a.localeCompare(b));
  const nodes: PullRequestFileNode[] = folders.map(([name, branch]) => {
    let label = name;
    while (!branch.files.length && branch.directories.size === 1) {
      const child = branch.directories.entries().next().value;
      if (!child) break;
      label += `/${child[0]}`;
      branch = child[1];
    }
    const path = prefix + label;
    return { kind: "directory", label, path, children: treeNodes(branch, `${path}/`) };
  });
  const files = [...root.files].sort((a, b) => a.path.localeCompare(b.path));
  for (const file of files) {
    const { path } = file;
    nodes.push({ kind: "file", label: path.slice(path.lastIndexOf("/") + 1), path, file });
  }
  return nodes;
}

export function pullRequestFileTree(files: readonly InboxPullRequestFile[]): PullRequestFileNode[] {
  const root = directory();
  for (const file of files) {
    let parent = root;
    for (const segment of file.path.split("/").slice(0, -1)) {
      let child = parent.directories.get(segment);
      if (!child) {
        child = directory();
        parent.directories.set(segment, child);
      }
      parent = child;
    }
    parent.files.push(file);
  }
  return treeNodes(root, "");
}

export interface DiffInlineRange {
  readonly start: number;
  readonly end: number;
}

export type DiffLine =
  | {
      readonly kind: "hunk";
      readonly text: string;
      readonly header: string;
      readonly context: string;
    }
  | { readonly kind: "note"; readonly text: string }
  | {
      readonly kind: "added";
      readonly newLine: number;
      readonly text: string;
      readonly highlights?: readonly DiffInlineRange[];
    }
  | {
      readonly kind: "removed";
      readonly oldLine: number;
      readonly text: string;
      readonly highlights?: readonly DiffInlineRange[];
    }
  | {
      readonly kind: "context";
      readonly oldLine: number;
      readonly newLine: number;
      readonly text: string;
    };

export interface ParsePatchOptions {
  readonly inlineHighlights?: boolean;
  readonly maxInlinePairs?: number;
  readonly maxInlineChars?: number;
  readonly maxInlineLcsCells?: number;
}

const DIFF_HUNK_PREFIX_RE = /^(@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@)/;
const MAX_INLINE_DIFF_BLOCK = 24;
const MAX_INLINE_DIFF_LINE_LENGTH = 400;
const MAX_INLINE_LCS_CELLS = 4096;
const MAX_INLINE_PATCH_PAIRS = 64;
const MAX_INLINE_PATCH_CHARS = 24_000;
const MAX_INLINE_PATCH_LCS_CELLS = 48_000;
const MIN_INLINE_SIMILARITY = 0.28;
// Unicode mode ensures astral characters (e.g. emoji surrogate pairs) remain atomic code points.
const WORD_TOKEN_RE = /[A-Za-z0-9_$]+|\s+|[^\w\s]/gu;

interface TextToken {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * Clamps a UTF-16 offset range to valid Unicode code-point boundaries so
 * slicing never splits a UTF-16 surrogate pair into lone surrogates.
 */
export function snapRangeToCodePointBoundaries(
  text: string,
  rawStart: number,
  rawEnd: number,
): DiffInlineRange {
  let start = Math.max(0, Math.min(text.length, rawStart));
  let end = Math.max(start, Math.min(text.length, rawEnd));
  if (
    start > 0 &&
    start < text.length &&
    isLowSurrogate(text.charCodeAt(start)) &&
    isHighSurrogate(text.charCodeAt(start - 1))
  ) {
    start -= 1;
  }
  if (
    end > 0 &&
    end < text.length &&
    isLowSurrogate(text.charCodeAt(end)) &&
    isHighSurrogate(text.charCodeAt(end - 1))
  ) {
    end += 1;
  }
  return { start, end };
}

function tokenizeLine(text: string): TextToken[] {
  const tokens: TextToken[] = [];
  WORD_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WORD_TOKEN_RE.exec(text)) !== null) {
    tokens.push({
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return tokens;
}

function mergeRanges(ranges: readonly DiffInlineRange[]): DiffInlineRange[] {
  if (ranges.length <= 1) return [...ranges];
  const merged: DiffInlineRange[] = [ranges[0]!];
  for (let i = 1; i < ranges.length; i += 1) {
    const prev = merged[merged.length - 1]!;
    const curr = ranges[i]!;
    if (curr.start <= prev.end) {
      merged[merged.length - 1] = { start: prev.start, end: Math.max(prev.end, curr.end) };
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

function countNonWhitespaceChars(text: string): number {
  let count = 0;
  for (const ch of text) {
    if (ch.trim().length > 0) count += 1;
  }
  return count;
}

type PairInlineHighlightResult =
  | {
      readonly kind: "matched";
      readonly oldRanges: readonly DiffInlineRange[];
      readonly newRanges: readonly DiffInlineRange[];
      readonly lcsCellsUsed: number;
    }
  | {
      readonly kind: "none";
      readonly lcsCellsUsed: number;
    }
  | {
      readonly kind: "budget-exhausted";
    };

function computePairInlineHighlights(
  oldText: string,
  newText: string,
  remainingLcsCells: number,
): PairInlineHighlightResult {
  if (
    !oldText ||
    !newText ||
    oldText === newText ||
    oldText.length > MAX_INLINE_DIFF_LINE_LENGTH ||
    newText.length > MAX_INLINE_DIFF_LINE_LENGTH
  ) {
    return { kind: "none", lcsCellsUsed: 0 };
  }

  const oldTokens = tokenizeLine(oldText);
  const newTokens = tokenizeLine(newText);
  if (oldTokens.length === 0 || newTokens.length === 0) {
    return { kind: "none", lcsCellsUsed: 0 };
  }

  let prefix = 0;
  const minLen = Math.min(oldTokens.length, newTokens.length);
  while (prefix < minLen && oldTokens[prefix]!.text === newTokens[prefix]!.text) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldTokens[oldTokens.length - 1 - suffix]!.text ===
      newTokens[newTokens.length - 1 - suffix]!.text
  ) {
    suffix += 1;
  }

  const oldEnd = oldTokens.length - suffix;
  const newEnd = newTokens.length - suffix;
  const oldMid = oldTokens.slice(prefix, oldEnd);
  const newMid = newTokens.slice(prefix, newEnd);

  const oldMatched = new Uint8Array(oldTokens.length);
  const newMatched = new Uint8Array(newTokens.length);
  for (let i = 0; i < prefix; i += 1) {
    oldMatched[i] = 1;
    newMatched[i] = 1;
  }
  for (let i = 0; i < suffix; i += 1) {
    oldMatched[oldTokens.length - 1 - i] = 1;
    newMatched[newTokens.length - 1 - i] = 1;
  }

  let lcsCellsUsed = 0;
  const neededCells = oldMid.length * newMid.length;
  if (neededCells > 0 && neededCells <= MAX_INLINE_LCS_CELLS) {
    if (neededCells > remainingLcsCells) {
      return { kind: "budget-exhausted" };
    }
    lcsCellsUsed = neededCells;
    const rows = oldMid.length;
    const cols = newMid.length;
    const dp = new Uint16Array((rows + 1) * (cols + 1));
    for (let r = rows - 1; r >= 0; r -= 1) {
      const rowOffset = r * (cols + 1);
      const nextRowOffset = (r + 1) * (cols + 1);
      const oldTok = oldMid[r]!.text;
      for (let c = cols - 1; c >= 0; c -= 1) {
        if (oldTok === newMid[c]!.text) {
          dp[rowOffset + c] = dp[nextRowOffset + c + 1]! + 1;
        } else {
          const down = dp[nextRowOffset + c]!;
          const right = dp[rowOffset + c + 1]!;
          dp[rowOffset + c] = down >= right ? down : right;
        }
      }
    }
    let r = 0;
    let c = 0;
    while (r < rows && c < cols) {
      if (oldMid[r]!.text === newMid[c]!.text) {
        oldMatched[prefix + r] = 1;
        newMatched[prefix + c] = 1;
        r += 1;
        c += 1;
      } else if (dp[(r + 1) * (cols + 1) + c]! >= dp[r * (cols + 1) + c + 1]!) {
        r += 1;
      } else {
        c += 1;
      }
    }
  }

  let matchedNonWs = 0;
  for (let i = 0; i < oldTokens.length; i += 1) {
    if (oldMatched[i]) matchedNonWs += countNonWhitespaceChars(oldTokens[i]!.text);
  }
  const denom = Math.max(countNonWhitespaceChars(oldText), countNonWhitespaceChars(newText));
  if (denom === 0 || matchedNonWs / denom < MIN_INLINE_SIMILARITY) {
    return { kind: "none", lcsCellsUsed };
  }

  const oldRaw: DiffInlineRange[] = [];
  for (let i = 0; i < oldTokens.length; i += 1) {
    if (!oldMatched[i]) {
      oldRaw.push({ start: oldTokens[i]!.start, end: oldTokens[i]!.end });
    }
  }
  const newRaw: DiffInlineRange[] = [];
  for (let i = 0; i < newTokens.length; i += 1) {
    if (!newMatched[i]) {
      newRaw.push({ start: newTokens[i]!.start, end: newTokens[i]!.end });
    }
  }

  const oldRanges = mergeRanges(oldRaw);
  const newRanges = mergeRanges(newRaw);
  if (oldRanges.length === 0 && newRanges.length === 0) {
    return { kind: "none", lcsCellsUsed };
  }
  return { kind: "matched", oldRanges, newRanges, lcsCellsUsed };
}

export function parsePullRequestPatch(
  patch: string,
  options?: ParsePatchOptions,
): DiffLine[] {
  let oldLine = 0;
  let newLine = 0;
  const parsed: DiffLine[] = patch
    .replace(/\r?\n$/, "")
    .split(/\r?\n/)
    .map((line) => {
      const hunk = DIFF_HUNK_PREFIX_RE.exec(line);
      if (hunk) {
        const header = hunk[1] ?? line;
        oldLine = Number(hunk[2]);
        newLine = Number(hunk[3]);
        return {
          kind: "hunk" as const,
          text: line,
          header,
          context: line.slice(header.length).trim(),
        };
      }
      const text = line.slice(1);
      switch (line[0]) {
        case "+":
          return { kind: "added" as const, newLine: newLine++, text };
        case "-":
          return { kind: "removed" as const, oldLine: oldLine++, text };
        case " ":
          return { kind: "context" as const, oldLine: oldLine++, newLine: newLine++, text };
        default:
          return { kind: "note" as const, text: line };
      }
    });

  if (options?.inlineHighlights === false) {
    return parsed;
  }

  let remainingPairs = options?.maxInlinePairs ?? MAX_INLINE_PATCH_PAIRS;
  let remainingChars = options?.maxInlineChars ?? MAX_INLINE_PATCH_CHARS;
  let remainingLcsCells = options?.maxInlineLcsCells ?? MAX_INLINE_PATCH_LCS_CELLS;
  let budgetExhausted = false;

  let index = 0;
  while (index < parsed.length && !budgetExhausted) {
    if (parsed[index]!.kind !== "removed") {
      index += 1;
      continue;
    }
    const removedStart = index;
    while (index < parsed.length && parsed[index]!.kind === "removed") {
      index += 1;
    }
    const addedStart = index;
    while (index < parsed.length && parsed[index]!.kind === "added") {
      index += 1;
    }
    const removedCount = addedStart - removedStart;
    const addedCount = index - addedStart;
    if (
      removedCount > 0 &&
      addedCount > 0 &&
      removedCount <= MAX_INLINE_DIFF_BLOCK &&
      addedCount <= MAX_INLINE_DIFF_BLOCK
    ) {
      const pairCount = Math.min(removedCount, addedCount);
      for (let offset = 0; offset < pairCount; offset += 1) {
        const rem = parsed[removedStart + offset]!;
        const add = parsed[addedStart + offset]!;
        if (rem.kind !== "removed" || add.kind !== "added") continue;
        if (
          rem.text.length > MAX_INLINE_DIFF_LINE_LENGTH ||
          add.text.length > MAX_INLINE_DIFF_LINE_LENGTH
        ) {
          continue;
        }
        const pairChars = rem.text.length + add.text.length;
        if (remainingPairs <= 0 || pairChars > remainingChars) {
          budgetExhausted = true;
          break;
        }
        remainingPairs -= 1;
        remainingChars -= pairChars;

        const pair = computePairInlineHighlights(rem.text, add.text, remainingLcsCells);
        if (pair.kind === "budget-exhausted") {
          budgetExhausted = true;
          break;
        }
        remainingLcsCells -= pair.lcsCellsUsed;
        if (pair.kind !== "matched") continue;
        if (pair.oldRanges.length > 0) {
          parsed[removedStart + offset] = { ...rem, highlights: pair.oldRanges };
        }
        if (pair.newRanges.length > 0) {
          parsed[addedStart + offset] = { ...add, highlights: pair.newRanges };
        }
      }
    }
  }

  return parsed;
}

export function countPatchLineChanges(patch: string): {
  readonly additions: number;
  readonly deletions: number;
} {
  let additions = 0;
  let deletions = 0;
  if (!patch) return { additions, deletions };
  const lines = patch.replace(/\r?\n$/, "").split(/\r?\n/);
  for (const line of lines) {
    if (!line || DIFF_HUNK_PREFIX_RE.test(line)) continue;
    if (line[0] === "+") additions += 1;
    else if (line[0] === "-") deletions += 1;
  }
  return { additions, deletions };
}
