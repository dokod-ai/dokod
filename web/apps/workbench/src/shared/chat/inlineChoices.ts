const INLINE_CHOICES_MIN = 1;
const INLINE_CHOICES_MAX = 4;
const INLINE_CHOICE_MAX_CHARS = 120;
const INLINE_CHOICE_QUOTE_MIN_CHARS = 2;
const INLINE_CHOICE_QUOTE_MAX_CHARS = 160;
const CHOICES_FENCE_OPEN_RE =
  /^[ ]{0,3}(?:`{3,}|~{3,})[^\S\n]*choices[^\S\n]*$/im;

function lastIncompleteLineMayStartChoicesFence(text: string): boolean {
  if (text.endsWith("\n")) return false;
  const lastNl = text.lastIndexOf("\n");
  const end =
    text.length > lastNl + 1 && text[text.length - 1] === "\r"
      ? text.length - 1
      : text.length;
  const lastLine = text.slice(lastNl + 1, end);
  const fence = parseOpeningFence(lastLine, 0);
  return Boolean(
    fence && fence.info.length > 0 && "choices".startsWith(fence.info),
  );
}

interface LineSpan {
  start: number;
  content: string;
}

interface FenceOpen {
  marker: "`" | "~";
  length: number;
  info: string;
  lineIndex: number;
}

export interface InlineChoiceItem {
  readonly label: string;
  readonly quote?: string;
}

export interface ExtractedInlineChoices {
  body: string;
  choices: string[];
  choiceItems: InlineChoiceItem[];
}

function splitLinesKeepOffsets(text: string): LineSpan[] {
  const lines: LineSpan[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") {
      const end = i > start && text[i - 1] === "\r" ? i - 1 : i;
      lines.push({ start, content: text.slice(start, end) });
      start = i + 1;
    }
  }
  if (start < text.length) {
    const end = text[text.length - 1] === "\r" ? text.length - 1 : text.length;
    lines.push({ start, content: text.slice(start, end) });
  }
  return lines;
}

function parseOpeningFence(
  line: string,
  lineIndex: number,
): FenceOpen | null {
  let i = 0;
  while (i < line.length && i < 3 && line[i] === " ") i += 1;
  if (i >= line.length) return null;
  const marker = line[i];
  if (marker !== "`" && marker !== "~") return null;
  let j = i;
  while (j < line.length && line[j] === marker) j += 1;
  const length = j - i;
  if (length < 3) return null;
  const rest = line.slice(j);
  if (marker === "`" && rest.includes("`")) return null;
  return {
    marker,
    length,
    info: rest.trim().toLowerCase(),
    lineIndex,
  };
}

function isClosingFence(
  line: string,
  marker: "`" | "~",
  minLength: number,
): boolean {
  let i = 0;
  while (i < line.length && i < 3 && line[i] === " ") i += 1;
  let j = i;
  while (j < line.length && line[j] === marker) j += 1;
  if (j - i < minLength) return false;
  for (let k = j; k < line.length; k += 1) {
    if (line[k] !== " " && line[k] !== "\t") return false;
  }
  return true;
}

function normalizeChoiceLine(line: string): string {
  let s = line.trim();
  for (const prefix of ["- ", "* ", "• "]) {
    if (s.startsWith(prefix)) {
      s = s.slice(prefix.length).trim();
      break;
    }
  }
  return s;
}

/** These patterns mirror backend channel/inline_choices.go. */
// A line written as JSON, including one line of an array or of an object spread over lines.
const CHOICE_JSON_LINE_RE =
  /^(?:\[?\s*\{\s*"|"(?:label|quote)"\s*:|[[\]{},\s]+$)/;
// The label ends at the quotation mark before the next key or the end of the
// object, so quotation marks left unescaped inside it are kept.
const CHOICE_JSON_LABEL_RE =
  /"label"\s*:\s*"(.*?)"\s*(?:,\s*"\w+"\s*:|,?\s*\}|,?\s*$)/;

/**
 * Reads the label and quote of a JSON choice line. A malformed line yields its
 * label or nothing: raw JSON is never offered, because the label is sent back
 * verbatim as the user's message.
 */
function parseJsonChoiceLine(line: string): { label: string; quote: string } {
  try {
    const record = JSON.parse(line) as { label?: unknown; quote?: unknown } | null;
    return {
      label: typeof record?.label === "string" ? record.label.trim() : "",
      quote: typeof record?.quote === "string" ? record.quote.trim() : "",
    };
  } catch {
    const label = CHOICE_JSON_LABEL_RE.exec(line)?.[1] ?? "";
    return { label: label.replace(/\\(["\\/])/g, "$1").trim(), quote: "" };
  }
}

function parseChoiceLine(
  line: string,
): { readonly item: InlineChoiceItem | null; readonly valid: boolean } {
  const normalized = normalizeChoiceLine(line);
  const { label, quote } = CHOICE_JSON_LINE_RE.test(normalized)
    ? parseJsonChoiceLine(normalized)
    : { label: normalized, quote: "" };
  if (!label) return { item: null, valid: true };
  if ([...label].length > INLINE_CHOICE_MAX_CHARS) return { item: null, valid: false };
  const quoteLength = [...quote].length;
  const usableQuote =
    quoteLength >= INLINE_CHOICE_QUOTE_MIN_CHARS &&
    quoteLength <= INLINE_CHOICE_QUOTE_MAX_CHARS;
  return { item: usableQuote ? { label, quote } : { label }, valid: true };
}

/**
 * Strips a trailing top-level ```choices fenced block from assistant text and
 * returns the clean body alongside 1–4 quick-reply choices (supporting both
 * JSONL `{"label":"...","quote":"..."}` lines and legacy plain-text lines).
 * Mirrors backend channel.ExtractInlineChoices.
 */
export function extractInlineChoices(text: string): ExtractedInlineChoices {
  if (!text) return { body: text, choices: [], choiceItems: [] };
  if (
    (!text.includes("```") && !text.includes("~~~")) ||
    !CHOICES_FENCE_OPEN_RE.test(text)
  ) {
    return { body: text, choices: [], choiceItems: [] };
  }
  const lines = splitLinesKeepOffsets(text);
  if (lines.length === 0) return { body: text, choices: [], choiceItems: [] };

  let open: FenceOpen | null = null;
  let lastChoices: { openLine: number; closeLine: number } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const content = lines[i]!.content;
    if (!open) {
      open = parseOpeningFence(content, i);
      continue;
    }
    if (isClosingFence(content, open.marker, open.length)) {
      lastChoices =
        open.info === "choices"
          ? { openLine: open.lineIndex, closeLine: i }
          : null;
      open = null;
    }
  }

  if (open || !lastChoices) {
    return { body: text, choices: [], choiceItems: [] };
  }

  for (let i = lastChoices.closeLine + 1; i < lines.length; i += 1) {
    if (lines[i]!.content.trim() !== "") {
      return { body: text, choices: [], choiceItems: [] };
    }
  }

  const body = text
    .slice(0, lines[lastChoices.openLine]!.start)
    .replace(/[ \t\r\n]+$/, "");
  if (!body.trim()) {
    return { body: text, choices: [], choiceItems: [] };
  }

  const choiceItems: InlineChoiceItem[] = [];
  const seen = new Set<string>();
  for (let i = lastChoices.openLine + 1; i < lastChoices.closeLine; i += 1) {
    const { item, valid } = parseChoiceLine(lines[i]!.content);
    if (!valid) {
      return { body, choices: [], choiceItems: [] };
    }
    if (!item) continue;
    if (seen.has(item.label)) continue;
    seen.add(item.label);
    choiceItems.push(item);
    if (choiceItems.length === INLINE_CHOICES_MAX) break;
  }

  if (choiceItems.length < INLINE_CHOICES_MIN) {
    return { body, choices: [], choiceItems: [] };
  }
  return {
    body,
    choices: choiceItems.map((item) => item.label),
    choiceItems,
  };
}

/**
 * Hides an incomplete trailing top-level ```choices fence while text is still
 * streaming so raw choice markup never flashes in the bubble.
 */
export function stripStreamingInlineChoicesTail(text: string): string {
  if (!text) return text;
  if (!text.includes("```") && !text.includes("~~~")) return text;
  if (
    !CHOICES_FENCE_OPEN_RE.test(text) &&
    !lastIncompleteLineMayStartChoicesFence(text)
  ) {
    return text;
  }
  const lines = splitLinesKeepOffsets(text);
  if (lines.length === 0) return text;

  let open: FenceOpen | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const content = lines[i]!.content;
    if (!open) {
      open = parseOpeningFence(content, i);
      continue;
    }
    if (isClosingFence(content, open.marker, open.length)) {
      open = null;
    }
  }

  if (!open) return text;

  const isOnOpeningLine =
    open.lineIndex === lines.length - 1 && !text.endsWith("\n");
  const hideOpenBlock =
    open.info === "choices" ||
    (isOnOpeningLine &&
      open.info.length > 0 &&
      "choices".startsWith(open.info));

  if (!hideOpenBlock) return text;

  const prefix = text
    .slice(0, lines[open.lineIndex]!.start)
    .replace(/[ \t\r\n]+$/, "");
  return prefix.trim() ? prefix : text;
}

export function extractRenderableInlineChoices(
  text: string,
  streaming: boolean,
): ExtractedInlineChoices {
  const source = streaming ? stripStreamingInlineChoicesTail(text) : text;
  return extractInlineChoices(source);
}
