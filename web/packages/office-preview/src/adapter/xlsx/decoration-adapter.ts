import type {
  SpreadsheetRenderAutoFilter,
  SpreadsheetRenderTable
} from "@dokod/office-render/xlsx/model";
import { rangeFromRef } from "./cell-ref";
import type {
  OoxmlXlsxAutoFilter,
  OoxmlXlsxTableDefinition
} from "./ooxml-xlsx-types";

export function adaptAutoFilter(
  filter: OoxmlXlsxAutoFilter | null | undefined
): SpreadsheetRenderAutoFilter | undefined {
  const range = rangeFromRef(filter?.ref);
  return range
    ? {
        col: range.col,
        colSpan: range.colSpan,
        row: range.row,
        rowSpan: range.rowSpan
      }
    : undefined;
}

export function adaptTables(
  tables: OoxmlXlsxTableDefinition[]
): SpreadsheetRenderTable[] {
  return tables.flatMap((table) => {
    const range = rangeFromRef(table.ref);
    if (!range) {
      return [];
    }

    return [
      {
        col: range.col,
        colSpan: range.colSpan,
        name: table.displayName || table.name || "",
        row: range.row,
        rowSpan: range.rowSpan,
        showColumnStripes: table.showColumnStripes === "1",
        showRowStripes: table.showRowStripes === "1",
        styleName: table.tableStyleName || undefined
      }
    ];
  });
}
