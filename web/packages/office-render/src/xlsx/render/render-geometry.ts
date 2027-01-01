import type {
  SpreadsheetRenderCell,
  SpreadsheetRenderCellStyle,
  SpreadsheetRenderColumn,
  SpreadsheetRenderMerge,
  SpreadsheetRenderObject,
  SpreadsheetRenderRow,
  SpreadsheetRenderSheet
} from "../model";
import {
  rectForCell,
  rectForCellInPane,
  rectForObject,
  rectForObjectInPane,
  type XlsxCellRect,
  type XlsxSheetLayout,
  type XlsxViewportPane,
  type XlsxViewportTransform
} from "./layout";
import { createSheetMergeIndex, type SheetMergeIndex } from "./merge-index";

export interface SpreadsheetCellGeometry {
  cell: SpreadsheetRenderCell;
  rect: XlsxCellRect;
}

export interface SpreadsheetMergeGeometry {
  merge: SpreadsheetRenderMerge;
  rect: XlsxCellRect;
  sourceCell?: SpreadsheetRenderCell;
}

export interface SpreadsheetObjectGeometry {
  object: SpreadsheetRenderObject;
  rect: XlsxCellRect;
}

function mergeCellStyles(
  base: SpreadsheetRenderCellStyle | undefined,
  override: SpreadsheetRenderCellStyle | undefined
): SpreadsheetRenderCellStyle {
  return { ...(base ?? {}), ...(override ?? {}) };
}

function styleHasRenderableEmptyCellSurface(
  style: SpreadsheetRenderCellStyle
): boolean {
  return Boolean(
    style.backgroundColor ||
    style.borderBottom ||
    style.borderDiagonal ||
    style.borderLeft ||
    style.borderRight ||
    style.borderTop
  );
}

export class SpreadsheetRenderGeometry {
  private readonly merges: SheetMergeIndex;

  constructor(
    private readonly layout: XlsxSheetLayout,
    private readonly viewport: XlsxViewportTransform | undefined
  ) {
    this.merges = createSheetMergeIndex(layout.resolvedSheet);
  }

  get sheet(): SpreadsheetRenderSheet {
    return this.layout.resolvedSheet;
  }

  get rows(): SpreadsheetRenderRow[] {
    return this.layout.resolvedSheet.rows;
  }

  get columns(): SpreadsheetRenderColumn[] {
    return this.layout.resolvedSheet.columns;
  }

  cellAt(row: number, col: number): SpreadsheetRenderCell | undefined {
    if (this.isMergeSlave(row, col)) {
      return undefined;
    }

    const cell = this.layout.resolvedSheet.cellMap[`${row}:${col}`];
    return cell ? this.effectiveCell(cell) : undefined;
  }

  cellRenderRange(
    cell: SpreadsheetRenderCell
  ): Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan"> {
    return this.cellWithMergeSpan(cell);
  }

  rowContent(row: number): string {
    return String(row + 1);
  }

  colContent(col: number): string {
    return columnLabelFromIndex(col);
  }

  cellRect(
    cell: Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan">
  ): XlsxCellRect {
    return rectForCell(this.layout, cell, this.viewport);
  }

  cellRectInPane(
    cell: Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan">,
    pane: XlsxViewportPane
  ): XlsxCellRect {
    return rectForCellInPane(this.layout, cell, pane, this.viewport);
  }

  objectRect(object: SpreadsheetRenderObject): XlsxCellRect {
    return rectForObject(this.layout, object.rect, this.viewport);
  }

  objectRectInPane(
    object: SpreadsheetRenderObject,
    pane: XlsxViewportPane
  ): XlsxCellRect {
    return rectForObjectInPane(this.layout, object.rect, pane, this.viewport);
  }

  transformCell(
    cell: SpreadsheetRenderCell
  ): SpreadsheetCellGeometry | undefined {
    if (this.isMergeSlave(cell.row, cell.col)) {
      return undefined;
    }

    const effectiveCell = this.effectiveCell(cell);
    const rect = this.cellRect(effectiveCell);
    return rect.width > 0 && rect.height > 0
      ? { cell: effectiveCell, rect }
      : undefined;
  }

  transformCellInPane(
    cell: SpreadsheetRenderCell,
    pane: XlsxViewportPane
  ): SpreadsheetCellGeometry | undefined {
    if (this.isMergeSlave(cell.row, cell.col)) {
      return undefined;
    }

    const effectiveCell = this.effectiveCell(cell);
    const rect = this.cellRectInPane(effectiveCell, pane);
    return rect.width > 0 && rect.height > 0
      ? { cell: effectiveCell, rect }
      : undefined;
  }

  transformMerge(
    merge: SpreadsheetRenderMerge
  ): SpreadsheetMergeGeometry | undefined {
    const rect = this.cellRect(merge);
    return rect.width > 0 && rect.height > 0
      ? {
          merge,
          rect,
          sourceCell:
            this.cellAt(merge.row, merge.col) ??
            this.dimensionStyledCell(merge.row, merge.col)
        }
      : undefined;
  }

  transformMergeInPane(
    merge: SpreadsheetRenderMerge,
    pane: XlsxViewportPane
  ): SpreadsheetMergeGeometry | undefined {
    const rect = this.cellRectInPane(merge, pane);
    return rect.width > 0 && rect.height > 0
      ? {
          merge,
          rect,
          sourceCell:
            this.cellAt(merge.row, merge.col) ??
            this.dimensionStyledCell(merge.row, merge.col)
        }
      : undefined;
  }

  transformObject(
    object: SpreadsheetRenderObject
  ): SpreadsheetObjectGeometry | undefined {
    const rect = this.objectRect(object);
    return rect.width > 0 && rect.height > 0 ? { object, rect } : undefined;
  }

  transformObjectInPane(
    object: SpreadsheetRenderObject,
    pane: XlsxViewportPane
  ): SpreadsheetObjectGeometry | undefined {
    const rect = this.objectRectInPane(object, pane);
    return rect.width > 0 && rect.height > 0 ? { object, rect } : undefined;
  }

  transformDimensionStyledCell(
    row: number,
    col: number
  ): SpreadsheetCellGeometry | undefined {
    if (this.layout.resolvedSheet.cellMap[`${row}:${col}`]) {
      return undefined;
    }
    if (this.mergeContaining(row, col)) {
      return undefined;
    }

    const cell = this.dimensionStyledCell(row, col);
    if (!cell) {
      return undefined;
    }

    const rect = this.cellRect(cell);
    return rect.width > 0 && rect.height > 0 ? { cell, rect } : undefined;
  }

  private dimensionStyledCell(
    row: number,
    col: number
  ): SpreadsheetRenderCell | undefined {
    const sourceStyle = this.dimensionStyle(row, col);
    if (!sourceStyle) {
      return undefined;
    }

    if (!styleHasRenderableEmptyCellSurface(sourceStyle)) {
      return undefined;
    }

    const cell: SpreadsheetRenderCell = {
      col,
      clipboardText: "",
      formattedText: "",
      id: `dimension-style:${row}:${col}`,
      row,
      style: sourceStyle
    };
    return cell;
  }

  private dimensionStyle(
    row: number,
    col: number
  ): SpreadsheetRenderCellStyle | undefined {
    const rowStyle = this.rows[row]?.style;
    const columnStyle = this.columns[col]?.style;
    if (!rowStyle && !columnStyle) {
      return undefined;
    }

    return mergeCellStyles(columnStyle, rowStyle);
  }

  private effectiveCell(cell: SpreadsheetRenderCell): SpreadsheetRenderCell {
    const spanCell = this.cellWithMergeSpan(cell);
    const dimensionStyle = this.dimensionStyle(cell.row, cell.col);
    if (!dimensionStyle && spanCell === cell) {
      return cell;
    }

    return { ...spanCell, style: mergeCellStyles(dimensionStyle, cell.style) };
  }

  private cellWithMergeSpan(
    cell: SpreadsheetRenderCell
  ): SpreadsheetRenderCell {
    const merge = this.mergeAtOrigin(cell.row, cell.col);
    if (!merge || (cell.colSpan !== undefined && cell.rowSpan !== undefined)) {
      return cell;
    }

    return {
      ...cell,
      colSpan: cell.colSpan ?? merge.colSpan,
      rowSpan: cell.rowSpan ?? merge.rowSpan
    };
  }

  private mergeContaining(
    row: number,
    col: number
  ): SpreadsheetRenderMerge | undefined {
    return this.merges.containing(row, col);
  }

  private mergeAtOrigin(
    row: number,
    col: number
  ): SpreadsheetRenderMerge | undefined {
    return this.merges.originAt(row, col);
  }

  private isMergeSlave(row: number, col: number): boolean {
    return this.merges.isSlave(row, col);
  }
}

export function createSpreadsheetRenderGeometry(
  layout: XlsxSheetLayout,
  viewport?: XlsxViewportTransform
): SpreadsheetRenderGeometry {
  return new SpreadsheetRenderGeometry(layout, viewport);
}

function columnLabelFromIndex(index: number): string {
  let value = Math.max(0, Math.floor(index)) + 1;
  let label = "";
  while (value > 0) {
    value -= 1;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }

  return label;
}
