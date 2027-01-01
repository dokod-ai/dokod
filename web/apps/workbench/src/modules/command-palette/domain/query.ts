export const MAX_QUERY_LENGTH = 128;
const MAX_TERMS = 6;

export type PaletteQuery =
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "ready"; text: string; terms: readonly string[] };

/** NFKC-normalized terms, at most 128 characters in all. */
export function parsePaletteQuery(raw: string): PaletteQuery {
  const text = raw.normalize("NFKC").trim();
  if (!text) return { kind: "empty" };
  if ([...text].length > MAX_QUERY_LENGTH) return { kind: "invalid" };
  const terms = text.toLocaleLowerCase().split(/\s+/).filter(Boolean).slice(0, MAX_TERMS);
  return { kind: "ready", text, terms };
}
