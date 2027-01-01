export interface RichTextMarkdownLinkMatch {
  href: string;
  index: number;
  label: string;
  source: string;
  to: number;
}

export function* findRichTextMarkdownLinks(
  value: string,
  options: { readonly includeImages?: boolean; readonly skipCode?: boolean } = {}
): Generator<RichTextMarkdownLinkMatch> {
  let cursor = 0;
  const backticks = options.skipCode ? indexBacktickRuns(value) : undefined;

  while (cursor < value.length) {
    const labelStart = backticks
      ? findCodeAwareLabelStart(value, cursor, backticks)
      : value.indexOf("[", cursor);
    if (labelStart < 0) {
      return;
    }
    if (
      labelStart > 0 &&
      value[labelStart - 1] === "!" &&
      !options.includeImages
    ) {
      cursor = labelStart + 1;
      continue;
    }

    const labelEnd = findMarkdownLabelEnd(value, labelStart + 1);
    if (labelEnd < 0) {
      return;
    }
    if (value[labelEnd + 1] !== "(") {
      cursor = labelEnd + 1;
      continue;
    }

    const hrefStart = labelEnd + 2;
    const hrefResult = findMarkdownHrefEnd(value, hrefStart);
    if (hrefResult.end < 0) {
      if (options.skipCode || !hrefResult.sawClosingParen) return;
      cursor = hrefStart;
      continue;
    }

    const hrefEnd = hrefResult.end;
    yield {
      href: unescapeMarkdownLinkText(value.slice(hrefStart, hrefEnd)),
      index: labelStart,
      label: unescapeMarkdownLinkText(value.slice(labelStart + 1, labelEnd)),
      source: value.slice(labelStart, hrefEnd + 1),
      to: hrefEnd + 1
    };
    cursor = hrefEnd + 1;
  }
}

function indexBacktickRuns(value: string): Map<number, number[]> {
  const runs = new Map<number, number[]>();
  for (let at = 0; at < value.length; ) {
    if (value[at] !== "`") { at++; continue; }
    const end = markdownRunEnd(value, at);
    const positions = runs.get(end - at) ?? [];
    positions.push(at);
    runs.set(end - at, positions);
    at = end;
  }
  return runs;
}

/** Standard code and escaped punctuation are authored examples, not live links. */
function findCodeAwareLabelStart(value: string, cursor: number, backticks: ReadonlyMap<number, readonly number[]>): number {
  for (let at = cursor; at < value.length; ) {
    if (at === 0 || value[at - 1] === "\n") {
      const blockEnd = markdownCodeBlockEnd(value, at);
      if (blockEnd !== null) { at = blockEnd; continue; }
    }
    if (value[at] === "\\") { at += 2; continue; }
    if (value[at] === "`") {
      const end = markdownRunEnd(value, at);
      const positions = backticks.get(end - at) ?? [];
      let left = 0, right = positions.length;
      while (left < right) {
        const middle = Math.floor((left + right) / 2);
        if (positions[middle]! < end) left = middle + 1;
        else right = middle;
      }
      at = left < positions.length ? positions[left]! + end - at : end;
      continue;
    }
    if (value[at] === "[") return at;
    at++;
  }
  return -1;
}

function markdownRunEnd(value: string, at: number): number {
  let end = at + 1;
  while (end < value.length && value[end] === value[at]) end++;
  return end;
}

function markdownLineEnd(value: string, at: number): number {
  const newline = value.indexOf("\n", at);
  return newline < 0 ? value.length : newline + 1;
}

/** Return the end of an indented line or fenced block, preserving original offsets. */
function markdownCodeBlockEnd(value: string, at: number): number | null {
  const lineEnd = markdownLineEnd(value, at);
  let start = at;
  while (start < value.length && start - at < 4 && value[start] === " ") start++;
  if (start - at === 4 || value[start] === "\t") return lineEnd;
  if (value[start] !== "`" && value[start] !== "~") return null;
  const runEnd = markdownRunEnd(value, start);
  const width = runEnd - start;
  if (width < 3) return null;
  for (let next = lineEnd; next < value.length; ) {
    const end = markdownLineEnd(value, next);
    let candidate = next;
    while (candidate < end && candidate - next < 3 && value[candidate] === " ") candidate++;
    if (candidate < end && value[candidate] === value[start]) {
      const closing = markdownRunEnd(value, candidate);
      if (closing - candidate >= width && value.slice(closing, end).trim() === "") return end;
    }
    next = end;
  }
  return value.length;
}

function unescapeMarkdownLinkText(value: string): string {
  return value.replace(/\\([\\[\]()])/g, "$1");
}

function findMarkdownLabelEnd(value: string, cursor: number): number {
  let escaped = false;

  for (let index = cursor; index < value.length; index += 1) {
    const char = value[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === "]") {
      return index;
    }
  }

  return -1;
}

function findMarkdownHrefEnd(
  value: string,
  cursor: number
): { readonly end: number; readonly sawClosingParen: boolean } {
  let escaped = false;
  let depth = 0;
  let sawClosingParen = false;

  for (let index = cursor; index < value.length; index += 1) {
    const char = value[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === "(") {
      depth += 1;
      continue;
    }
    if (char !== ")") {
      continue;
    }
    sawClosingParen = true;
    if (depth === 0) {
      return { end: index, sawClosingParen: true };
    }
    depth -= 1;
  }

  return { end: -1, sawClosingParen };
}
