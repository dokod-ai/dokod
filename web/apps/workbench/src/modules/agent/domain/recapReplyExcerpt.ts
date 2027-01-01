import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";

/** About what the card has room for. */
const EXCERPT_CHARS = 140;
/** Below this the excerpt only says the line again. */
const MIN_NEW_PAIRS = 10;
const MIN_NEW_SHARE = 0.35;
/** A passage has to share this much of the line to be the one it came from. */
const MIN_RELEVANCE = 0.15;

const FENCED_CODE = /(```|~~~)[\s\S]*?(?:\1|$)/gu;
const HEADING = /^\s*(?:#{1,6}\s|\*\*[^*]+\*\*[：:]?\s*$)/u;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)、])\s/u;
const TABLE_OR_RULE = /^\s*(?:\||(?:[-*_]\s*){3,}$)/u;

interface Passage {
  readonly text: string;
  readonly item: boolean;
  /** Counts the headings so far; 0 is what comes before the first one. */
  readonly section: number;
}

/** Neighbouring characters, which compares text the same way with and without spaces between words. */
function characterPairs(text: string): Set<string> {
  const letters = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return new Set(Array.from({ length: Math.max(0, letters.length - 1) }, (_, at) => letters.slice(at, at + 2)));
}

/** The headings, paragraphs and list items of a reply as plain text. Code and tables are left out. */
function readPassages(markdown: string): Passage[] {
  const passages: Passage[] = [];
  let section = 0;
  let open: { lines: string[]; item: boolean } | null = null;
  const close = () => {
    const text = open && stripMarkdownForPlainText(open.lines.join("\n"));
    if (open && text) passages.push({ text, item: open.item, section });
    open = null;
  };
  for (const line of markdown.replace(FENCED_CODE, "\n\n").split("\n")) {
    const heading = HEADING.test(line);
    const item = !heading && LIST_ITEM.test(line);
    if (!line.trim() || heading || item || TABLE_OR_RULE.test(line)) close();
    if (!line.trim() || TABLE_OR_RULE.test(line)) continue;
    if (heading) section += 1;
    open ??= { lines: [], item };
    open.lines.push(line);
    if (heading) close();
  }
  close();
  return passages;
}

/**
 * The passage of a reply its recap line came from, or the opening when none stands out. It goes on
 * only until it says more than the line, and never into another subject: past a heading, from one
 * list item to the next, or at all when other recap lines are about the same reply (`shared`).
 * `null` when there is nothing more to say.
 */
export function readRecapReplyExcerpt(markdown: string, recapLine: string, shared: boolean): string | null {
  const passages = readPassages(markdown);
  const known = characterPairs(recapLine);
  let start = -1;
  let best = MIN_RELEVANCE;
  passages.forEach(({ text }, index) => {
    const pairs = characterPairs(text);
    const relevance = [...known].filter((pair) => pairs.has(pair)).length / Math.max(1, known.size);
    if (relevance > best) [start, best] = [index, relevance];
  });
  if (start < 0) {
    if (shared) return null;
    start = 0;
  }

  const saysMore = (text: string) => {
    const pairs = characterPairs(text.slice(0, EXCERPT_CHARS));
    const added = [...pairs].filter((pair) => !known.has(pair)).length;
    return added >= MIN_NEW_PAIRS && added / pairs.size >= MIN_NEW_SHARE;
  };
  const first = passages[start];
  if (!first) return null;
  if (saysMore(first.text)) return first.text;
  if (first.item || (shared && first.section === 0)) return null;

  const section = passages.filter((passage) => passage.section === first.section);
  // The conclusion often comes last; what led to it is the part the line left out.
  for (const from of [section.indexOf(first), 0]) {
    let excerpt = "";
    for (const { text } of section.slice(from)) {
      excerpt += excerpt ? `\n${text}` : text;
      if (saysMore(excerpt)) return excerpt;
    }
  }
  return null;
}
