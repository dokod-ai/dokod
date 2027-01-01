import type {
  SpreadsheetRenderCell,
  SpreadsheetRenderColumn,
  SpreadsheetRenderRow,
  SpreadsheetRenderSheet
} from "../model";
import {
  type createSheetLayout,
  rectForCell,
  type XlsxViewportTransform
} from "../render/layout";
import { createSheetMergeIndex } from "../render/merge-index";
import {
  CELL_PADDING_Y,
  estimatedSingleLineTextHeightPx,
  hasCellText,
  maxFontSizeFromCell,
  measuredCellTextHeightPx,
  shouldLayoutAsMultiline
} from "../render/text-layout";

export interface ResizeDrag {
  index: number;
  kind: "column" | "row";
  startClient: number;
  startSize: number;
}

export type SheetDimensionOverrides = Record<string, Record<number, number>>;

export const MIN_COLUMN_WIDTH_PX = 24;
export const MIN_ROW_HEIGHT_PX = 12;

const MAX_AUTO_ROW_HEIGHT_PX = 546;
const MIN_DEFAULT_VIEW_COLUMN_WIDTH_PX = 120;
const MIN_DEFAULT_VIEW_ROW_HEIGHT_PX = 29;
const SINGLE_LINE_AUTO_HEIGHT_TOLERANCE_PX = 2;
const RESIZE_HIT_SIZE_PX = 4;
const CELL_REF_PATTERN = /^\$?([A-Za-z]+)\$?([1-9][0-9]*)$/;

interface SheetViewSizingOptions {
  columnWidths?: Record<number, number>;
  rowHeights?: Record<number, number>;
  textMeasureContext?: CanvasRenderingContext2D;
}

function hasOverride(
  overrides: Record<number, number>,
  index: number
): boolean {
  return index in overrides;
}

function resizedColumns(
  columns: SpreadsheetRenderColumn[],
  overrides: Record<number, number>
): SpreadsheetRenderColumn[] {
  let xPx = 0;
  return columns.map((column) => {
    const defaultWidthPx = column.customWidth
      ? column.widthPx
      : Math.max(column.widthPx, MIN_DEFAULT_VIEW_COLUMN_WIDTH_PX);
    const widthPx = column.hidden
      ? 0
      : (overrides[column.index] ?? defaultWidthPx);
    const resized = { ...column, widthPx, xPx };
    xPx += widthPx;
    return resized;
  });
}

function columnsWithMinimumDefaultWidth(
  columns: SpreadsheetRenderColumn[]
): SpreadsheetRenderColumn[] {
  let changed = false;
  let xPx = 0;
  const nextColumns = columns.map((column) => {
    const widthPx = column.hidden
      ? 0
      : column.customWidth
        ? column.widthPx
        : Math.max(column.widthPx, MIN_DEFAULT_VIEW_COLUMN_WIDTH_PX);
    changed ||= widthPx !== column.widthPx || xPx !== column.xPx;
    const resized = { ...column, widthPx, xPx };
    xPx += widthPx;
    return resized;
  });

  return changed ? nextColumns : columns;
}

function resizedRows(
  rows: SpreadsheetRenderRow[],
  overrides: Record<number, number>
): SpreadsheetRenderRow[] {
  let yPx = 0;
  return rows.map((row) => {
    const hasRowOverride = hasOverride(overrides, row.index);
    const defaultHeightPx = row.customHeight
      ? row.heightPx
      : Math.max(row.heightPx, MIN_DEFAULT_VIEW_ROW_HEIGHT_PX);
    const heightPx = row.hidden
      ? 0
      : hasRowOverride
        ? overrides[row.index]!
        : defaultHeightPx;
    const resized = {
      ...row,
      customHeight: row.customHeight || hasRowOverride,
      heightPx,
      yPx
    };
    yPx += heightPx;
    return resized;
  });
}

function rowsWithMinimumDefaultHeight(
  rows: SpreadsheetRenderRow[]
): SpreadsheetRenderRow[] {
  let changed = false;
  let yPx = 0;
  const nextRows = rows.map((row) => {
    const heightPx = row.hidden
      ? 0
      : row.customHeight
        ? row.heightPx
        : Math.max(row.heightPx, MIN_DEFAULT_VIEW_ROW_HEIGHT_PX);
    changed ||= heightPx !== row.heightPx || yPx !== row.yPx;
    const resized = { ...row, heightPx, yPx };
    yPx += heightPx;
    return resized;
  });

  return changed ? nextRows : rows;
}

function sheetWithColumnWidths(
  sheet: SpreadsheetRenderSheet,
  columnWidths: Record<number, number> = {}
): SpreadsheetRenderSheet {
  if (Object.keys(columnWidths).length === 0) {
    return sheet;
  }

  return {
    ...sheet,
    columns: resizedColumns(sheet.columns, columnWidths)
  };
}

function sheetWithRowHeights(
  sheet: SpreadsheetRenderSheet,
  rowHeights: Record<number, number> = {}
): SpreadsheetRenderSheet {
  if (Object.keys(rowHeights).length === 0) {
    return sheet;
  }

  return {
    ...sheet,
    rows: resizedRows(sheet.rows, rowHeights)
  };
}

function spanWidth(
  columns: SpreadsheetRenderColumn[],
  col: number,
  span: number
): number {
  let width = 0;
  for (let index = col; index < col + span; index += 1) {
    width += columns[index]?.widthPx ?? 0;
  }

  return width;
}

function columnLabelToIndex(label: string): number {
  let index = 0;
  for (const char of label.toUpperCase()) {
    index = index * 26 + char.charCodeAt(0) - 64;
  }

  return index - 1;
}

function cellRefToPoint(ref: string): { col: number; row: number } | undefined {
  const match = ref.match(CELL_REF_PATTERN);
  if (!match) {
    return undefined;
  }

  return {
    col: columnLabelToIndex(match[1] ?? ""),
    row: Number(match[2]) - 1
  };
}

export function scrollOffsetForFreezeTopLeftCell(
  layout: ReturnType<typeof createSheetLayout>
): { left: number; top: number } {
  const topLeftCell = layout.resolvedSheet.freeze?.topLeftCell;
  const point = topLeftCell ? cellRefToPoint(topLeftCell) : undefined;
  if (!point) {
    return { left: 0, top: 0 };
  }

  const frozenWidth = spanWidth(
    layout.resolvedSheet.columns,
    0,
    layout.resolvedSheet.freeze?.colCount ?? 0
  );
  const frozenHeight = spanHeight(
    layout.resolvedSheet.rows,
    0,
    layout.resolvedSheet.freeze?.rowCount ?? 0
  );
  const column = layout.resolvedSheet.columns[point.col];
  const row = layout.resolvedSheet.rows[point.row];

  return {
    left: Math.max(0, (column?.xPx ?? 0) - frozenWidth),
    top: Math.max(0, (row?.yPx ?? 0) - frozenHeight)
  };
}

function spanHeight(
  rows: SpreadsheetRenderRow[],
  row: number,
  span: number
): number {
  let height = 0;
  for (let index = row; index < row + span; index += 1) {
    height += rows[index]?.heightPx ?? 0;
  }

  return height;
}

function mergeCellStyles(
  base: SpreadsheetRenderCell["style"] | undefined,
  override: SpreadsheetRenderCell["style"] | undefined
): SpreadsheetRenderCell["style"] {
  return { ...(base ?? {}), ...(override ?? {}) };
}

function cellWithDimensionStyleForSizing(
  sheet: SpreadsheetRenderSheet,
  cell: SpreadsheetRenderCell
): SpreadsheetRenderCell {
  const columnStyle = sheet.columns[cell.col]?.style;
  const rowStyle = sheet.rows[cell.row]?.style;
  const merge = createSheetMergeIndex(sheet).originAt(cell.row, cell.col);
  if (!columnStyle && !rowStyle && !merge) {
    return cell;
  }

  return {
    ...cell,
    colSpan: cell.colSpan ?? merge?.colSpan,
    rowSpan: cell.rowSpan ?? merge?.rowSpan,
    style: mergeCellStyles(mergeCellStyles(columnStyle, rowStyle), cell.style)
  };
}

function isMergeSlaveCellForSizing(
  sheet: SpreadsheetRenderSheet,
  cell: SpreadsheetRenderCell
): boolean {
  return createSheetMergeIndex(sheet).isSlave(cell.row, cell.col);
}

function rowCellAutoHeightPx(
  ctx: CanvasRenderingContext2D,
  sheet: SpreadsheetRenderSheet,
  row: SpreadsheetRenderRow,
  cell: SpreadsheetRenderCell
): number | undefined {
  if (!hasCellText(cell) || (cell.rowSpan ?? 1) > 1) {
    return undefined;
  }

  if (shouldLayoutAsMultiline(cell)) {
    return measuredCellTextHeightPx(
      ctx,
      cell,
      spanWidth(sheet.columns, cell.col, cell.colSpan ?? 1)
    );
  }

  const currentContentHeightPx = Math.max(0, row.heightPx - CELL_PADDING_Y * 2);
  if (
    maxFontSizeFromCell(cell) <=
    currentContentHeightPx + SINGLE_LINE_AUTO_HEIGHT_TOLERANCE_PX
  ) {
    return undefined;
  }

  const estimatedHeightPx = estimatedSingleLineTextHeightPx(cell);
  return estimatedHeightPx > row.heightPx + SINGLE_LINE_AUTO_HEIGHT_TOLERANCE_PX
    ? estimatedHeightPx
    : undefined;
}

function rowsWithAutoHeights(
  sheet: SpreadsheetRenderSheet,
  ctx: CanvasRenderingContext2D
): SpreadsheetRenderRow[] {
  const requiredHeightByRow = new Map<number, number>();

  for (const cell of sheet.cells) {
    const row = sheet.rows[cell.row];
    if (
      !row ||
      row.hidden ||
      row.customHeight ||
      isMergeSlaveCellForSizing(sheet, cell)
    ) {
      continue;
    }

    const measuredHeightPx = rowCellAutoHeightPx(
      ctx,
      sheet,
      row,
      cellWithDimensionStyleForSizing(sheet, cell)
    );
    if (measuredHeightPx === undefined) {
      continue;
    }

    requiredHeightByRow.set(
      cell.row,
      Math.max(requiredHeightByRow.get(cell.row) ?? 0, measuredHeightPx)
    );
  }

  if (requiredHeightByRow.size === 0) {
    return sheet.rows;
  }

  let yPx = 0;
  return sheet.rows.map((row) => {
    const baseHeightPx = row.customHeight
      ? row.heightPx
      : Math.max(row.heightPx, MIN_DEFAULT_VIEW_ROW_HEIGHT_PX);
    const heightPx = row.hidden
      ? 0
      : Math.min(
          MAX_AUTO_ROW_HEIGHT_PX,
          Math.max(baseHeightPx, requiredHeightByRow.get(row.index) ?? 0)
        );
    const resized = { ...row, heightPx, yPx };
    yPx += heightPx;
    return resized;
  });
}

function sheetWithAutoRowHeights(
  sheet: SpreadsheetRenderSheet,
  textMeasureContext: CanvasRenderingContext2D | undefined
): SpreadsheetRenderSheet {
  if (!textMeasureContext) {
    return sheet;
  }

  const rows = rowsWithAutoHeights(sheet, textMeasureContext);
  return rows === sheet.rows ? sheet : { ...sheet, rows };
}

export function sheetWithViewSizing(
  sheet: SpreadsheetRenderSheet,
  options: SheetViewSizingOptions = {}
): SpreadsheetRenderSheet {
  const columnSizedSheet = sheetWithColumnWidths(sheet, options.columnWidths);
  const minimumColumns = columnsWithMinimumDefaultWidth(
    columnSizedSheet.columns
  );
  const minimumRows = rowsWithMinimumDefaultHeight(columnSizedSheet.rows);
  const minimumSizedSheet =
    minimumColumns === columnSizedSheet.columns &&
    minimumRows === columnSizedSheet.rows
      ? columnSizedSheet
      : {
          ...columnSizedSheet,
          columns: minimumColumns,
          defaultColumnWidthPx: Math.max(
            columnSizedSheet.defaultColumnWidthPx,
            MIN_DEFAULT_VIEW_COLUMN_WIDTH_PX
          ),
          defaultRowHeightPx: Math.max(
            columnSizedSheet.defaultRowHeightPx,
            MIN_DEFAULT_VIEW_ROW_HEIGHT_PX
          ),
          rows: minimumRows
        };
  const autoRowSizedSheet = sheetWithAutoRowHeights(
    minimumSizedSheet,
    options.textMeasureContext
  );
  return sheetWithRowHeights(autoRowSizedSheet, options.rowHeights);
}

export function columnResizeHit(
  layout: ReturnType<typeof createSheetLayout>,
  x: number,
  y: number,
  viewport: XlsxViewportTransform
): number | undefined {
  if (layout.columnHeaderHeightPx <= 0) {
    return undefined;
  }

  if (y > layout.columnHeaderHeightPx) {
    return undefined;
  }

  for (const column of layout.resolvedSheet.columns) {
    if (column.hidden) {
      continue;
    }
    const rect = rectForCell(layout, { col: column.index, row: 0 }, viewport);
    const boundary = rect.x + rect.width;
    if (Math.abs(x - boundary) <= RESIZE_HIT_SIZE_PX) {
      return column.index;
    }
  }

  return undefined;
}

export function rowResizeHit(
  layout: ReturnType<typeof createSheetLayout>,
  x: number,
  y: number,
  viewport: XlsxViewportTransform
): number | undefined {
  if (layout.rowHeaderWidthPx <= 0) {
    return undefined;
  }

  if (x > layout.rowHeaderWidthPx) {
    return undefined;
  }

  for (const row of layout.resolvedSheet.rows) {
    if (row.hidden) {
      continue;
    }
    const rect = rectForCell(layout, { col: 0, row: row.index }, viewport);
    const boundary = rect.y + rect.height;
    if (Math.abs(y - boundary) <= RESIZE_HIT_SIZE_PX) {
      return row.index;
    }
  }

  return undefined;
}
