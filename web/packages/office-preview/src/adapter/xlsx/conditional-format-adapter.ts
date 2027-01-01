import type {
  SpreadsheetRenderCell,
  SpreadsheetRenderCellStyle
} from "@dokod/office-render/xlsx/model";
import { cellKey, pointFromCellRef } from "./cell-ref";
import type {
  OoxmlXlsxComputedConditionalFormat,
  OoxmlXlsxDifferentialFormat
} from "./ooxml-xlsx-types";
import { mergeCellStyles, styleFromDifferentialFormat } from "./style-adapter";

function differentialFormatMap(
  formats: OoxmlXlsxDifferentialFormat[]
): Map<string, SpreadsheetRenderCellStyle> {
  const map = new Map<string, SpreadsheetRenderCellStyle>();
  for (const format of formats) {
    if (format.index === undefined) {
      continue;
    }
    map.set(format.index, styleFromDifferentialFormat(format));
  }

  return map;
}

export function applyComputedConditionalFormats(
  cells: SpreadsheetRenderCell[],
  formats: OoxmlXlsxComputedConditionalFormat[],
  differentialFormats: OoxmlXlsxDifferentialFormat[]
): SpreadsheetRenderCell[] {
  if (formats.length === 0 || differentialFormats.length === 0) {
    return cells;
  }

  const styleByDxfId = differentialFormatMap(differentialFormats);
  const styleByCellKey = new Map<string, SpreadsheetRenderCellStyle>();

  for (const format of formats) {
    const point = pointFromCellRef(format.cellRef);
    const style =
      format.dxfId === undefined ? undefined : styleByDxfId.get(format.dxfId);
    if (!point || !style) {
      continue;
    }

    styleByCellKey.set(cellKey(point.row, point.col), style);
  }

  return cells.map((cell) => {
    const style = styleByCellKey.get(cellKey(cell.row, cell.col));
    return style
      ? { ...cell, style: mergeCellStyles(cell.style, style) }
      : cell;
  });
}
