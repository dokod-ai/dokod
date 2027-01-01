import type {
  OoxmlBreakInline,
  OoxmlDocxBlock,
  OoxmlDocxInline,
  OoxmlDocxParagraph,
  OoxmlDocxTable,
  OoxmlSpecialCharacterInline
} from "./ooxml-docx-types";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function isParagraph(
  value: OoxmlDocxBlock
): value is OoxmlDocxParagraph {
  return isRecord(value) && value.type === "paragraph";
}

export function isTable(value: OoxmlDocxBlock): value is OoxmlDocxTable {
  return isRecord(value) && value.type === "table";
}

export function isInline(value: unknown): value is OoxmlDocxInline {
  return isRecord(value) && typeof value.type === "string";
}

/** Where Word last broke the page while laying the document out. */
export function isLastRenderedPageBreak(inline: OoxmlDocxInline): boolean {
  return (
    inline.type === "specialCharacter" &&
    (inline as OoxmlSpecialCharacterInline).kind === "lastRenderedPageBreak"
  );
}

export function isOoxmlPageBreak(inline: OoxmlDocxInline): boolean {
  return (
    isLastRenderedPageBreak(inline) ||
    (inline.type === "break" &&
      (inline as OoxmlBreakInline).breakType === "page")
  );
}

export function arrayOfRecords<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value.filter(isRecord) as T[]) : [];
}
