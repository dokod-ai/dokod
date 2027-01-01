import { findTextMatchRanges, SEARCH_MATCH_EXCLUDE_SELECTOR } from "./paintMatches.ts";

/** Elements that sit inside a line of text; any other element ends the line. */
const INLINE_TAGS = new Set([
  "A", "ABBR", "B", "BDI", "CITE", "CODE", "DEL", "EM", "I", "INS", "KBD", "MARK", "Q", "S", "SMALL", "SPAN", "STRONG",
  "SUB", "SUP", "U", "VAR",
]);
const NOT_MESSAGE_TEXT_SELECTOR = `${SEARCH_MATCH_EXCLUDE_SELECTOR}, button, .chat-message-footer`;

/**
 * Every occurrence of `term` in the text under `root`, in reading order. Unlike a single text node, a line includes its
 * emphasis, code, and links, so "**un**read" is found as "unread".
 */
export function findOccurrences(root: HTMLElement, term: string): Range[] {
  const ranges: Range[] = [];
  let line = "";
  let lineOwner: Element | null = null;
  let pieces: Array<{ readonly node: Node; readonly start: number }> = [];
  const endLine = () => {
    for (const [start, end] of findTextMatchRanges(line, [term])) {
      const first = pieces.findLast((piece) => piece.start <= start)!;
      const last = pieces.findLast((piece) => piece.start < end)!;
      const range = document.createRange();
      range.setStart(first.node, start - first.start);
      range.setEnd(last.node, end - last.start);
      ranges.push(range);
    }
    line = "";
    pieces = [];
  };
  const visit = (parent: Element, owner: Element) => {
    for (const child of parent.childNodes) {
      if (child.nodeType === 3) {
        const text = child.textContent ?? "";
        if (!text) continue;
        if (owner !== lineOwner) endLine();
        lineOwner = owner;
        pieces.push({ node: child, start: line.length });
        line += text;
      } else if (child.nodeType === 1) {
        const element = child as Element;
        if (element.matches(NOT_MESSAGE_TEXT_SELECTOR)) {
          endLine();
        } else if (INLINE_TAGS.has(element.tagName)) {
          visit(element, owner);
        } else {
          endLine();
          visit(element, element);
          endLine();
        }
      }
    }
  };
  visit(root, root);
  endLine();
  return ranges;
}
