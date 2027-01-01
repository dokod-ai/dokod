import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";

export interface TextPart {
  readonly text: string;
  readonly match: boolean;
}

const escape = (term: string) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Splits text into parts that match any term (case-insensitive) and parts that do not. */
export function splitMatches(text: string, terms: readonly string[]): TextPart[] {
  const alternatives = [...terms].sort((a, b) => b.length - a.length).map(escape);
  if (!text || !alternatives.length) return text ? [{ text, match: false }] : [];
  const pattern = new RegExp(alternatives.join("|"), "giu");
  const parts: TextPart[] = [];
  let from = 0;
  for (const found of text.matchAll(pattern)) {
    if (!found[0]) continue;
    if (found.index > from) parts.push({ text: text.slice(from, found.index), match: false });
    parts.push({ text: found[0], match: true });
    from = found.index + found[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), match: false });
  return parts;
}

/** Strips Markdown syntax (links, headings, emphasis, code fences/ticks, bullets, and mid-link fragments) for readable one-line search excerpts. */
export function cleanSnippetMarkdown(raw: string): string {
  if (!raw) return "";
  return stripMarkdownForPlainText(raw, {
    stripLeadingTruncatedLink: true,
    stripFencedCode: false,
  });
}

/**
 * A one-line excerpt: at most `before` characters ahead of the first match (cut with an ellipsis),
 * with only that first match marked.
 */
export function snippetParts(text: string, terms: readonly string[], before = 12): TextPart[] {
  const cleaned = cleanSnippetMarkdown(text);
  const parts = splitMatches(cleaned, terms);
  const first = parts.findIndex(part => part.match);
  if (first < 0) return parts;
  return parts.map((part, index) => {
    if (index === first) return part;
    if (index < first) {
      const lead = [...part.text];
      return !part.match && index === first - 1 && lead.length > before ? { text: "…" + lead.slice(-before).join(""), match: false } : part;
    }
    return { text: part.text, match: false };
  });
}
