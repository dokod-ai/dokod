import type {
  SpreadsheetRenderCell,
  SpreadsheetRenderCellStyle,
  SpreadsheetRenderColumn,
  SpreadsheetRenderRow
} from "@dokod/office-render/xlsx/model";
import { cellKey } from "./cell-ref";
import { mergeCellStyles } from "./style-adapter";

function hasVisibleStyle(
  style: SpreadsheetRenderCellStyle | undefined
): boolean {
  return Boolean(
    style?.backgroundColor ||
    style?.borderBottom ||
    style?.borderLeft ||
    style?.borderRight ||
    style?.borderTop
  );
}

function styleForEmptyCell(
  style: SpreadsheetRenderCellStyle
): SpreadsheetRenderCellStyle {
  const { borderDiagonal: _borderDiagonal, ...rest } = style;
  return rest;
}

export function styledEmptyCells(
  rows: SpreadsheetRenderRow[],
  columns: SpreadsheetRenderColumn[],
  existingCells: SpreadsheetRenderCell[]
): SpreadsheetRenderCell[] {
  if (
    !rows.some((row) => !row.hidden && hasVisibleStyle(row.style)) &&
    !columns.some((column) => !column.hidden && hasVisibleStyle(column.style))
  ) {
    return [];
  }

  const existingKeys = new Set(
    existingCells.map((cell) => cellKey(cell.row, cell.col))
  );
  const cells: SpreadsheetRenderCell[] = [];

  for (const row of rows) {
    if (row.hidden) {
      continue;
    }

    for (const column of columns) {
      if (column.hidden || existingKeys.has(cellKey(row.index, column.index))) {
        continue;
      }

      const style = styleForEmptyCell(
        row.style
          ? mergeCellStyles(column.style ?? {}, row.style)
          : (column.style ?? {})
      );
      if (!hasVisibleStyle(style)) {
        continue;
      }

      cells.push({
        col: column.index,
        clipboardText: "",
        formattedText: "",
        id: `style:${row.index}:${column.index}`,
        row: row.index,
        style
      });
    }
  }

  return cells;
}
