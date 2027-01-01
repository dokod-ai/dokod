import type {
  SpreadsheetRenderCell,
  SpreadsheetRenderColumn,
  SpreadsheetRenderObjectRect,
  SpreadsheetRenderRow,
  SpreadsheetRenderSheet
} from "../model";
import { createSheetMergeIndex } from "./merge-index";

export interface XlsxCellRect {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface XlsxSheetLayout {
  columnHeaderHeightPx: number;
  gridHeightPx: number;
  gridWidthPx: number;
  heightPx: number;
  rowHeaderWidthPx: number;
  resolvedSheet: SpreadsheetRenderSheet;
  widthPx: number;
}

export interface XlsxGridPoint {
  col: number;
  row: number;
}

export interface XlsxSheetLayoutOptions {
  minHeightPx?: number;
  minWidthPx?: number;
}

export interface XlsxViewportTransform {
  scrollLeftPx: number;
  scrollTopPx: number;
  viewportHeightPx: number;
  viewportWidthPx: number;
}

export interface XlsxCellRange {
  endCol: number;
  endRow: number;
  startCol: number;
  startRow: number;
}

export interface XlsxViewportPane {
  colArea: "flow" | "frozen";
  rowArea: "flow" | "frozen";
}

const ROW_HEADER_WIDTH_PX = 58;
const COLUMN_HEADER_HEIGHT_PX = 28;

function rowHeaderWidth(
  sheet: Pick<SpreadsheetRenderSheet, "showHeaders">
): number {
  return sheet.showHeaders ? ROW_HEADER_WIDTH_PX : 0;
}

function columnHeaderHeight(
  sheet: Pick<SpreadsheetRenderSheet, "showHeaders">
): number {
  return sheet.showHeaders ? COLUMN_HEADER_HEIGHT_PX : 0;
}

function totalWidth(columns: SpreadsheetRenderColumn[]): number {
  return columns.reduce((sum, column) => sum + column.widthPx, 0);
}

function totalHeight(rows: SpreadsheetRenderRow[]): number {
  return rows.reduce((sum, row) => sum + row.heightPx, 0);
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

function clampedCellOffsetPx(
  sizePx: number | undefined,
  offsetPx: number | undefined
): number {
  const offset = offsetPx ?? 0;
  if (sizePx === undefined || sizePx <= 0) {
    return offset;
  }

  return Math.min(offset, Math.max(0, sizePx - 1 / 15));
}

function frozenColumnWidth(layout: XlsxSheetLayout): number {
  const count = layout.resolvedSheet.freeze?.colCount ?? 0;
  return spanWidth(layout.resolvedSheet.columns, 0, count);
}

function frozenRowHeight(layout: XlsxSheetLayout): number {
  const count = layout.resolvedSheet.freeze?.rowCount ?? 0;
  return spanHeight(layout.resolvedSheet.rows, 0, count);
}

/** Sheet content-X → viewport-X for a pane (used by collect + scroll reproject). */
export function gridXToViewportPaneX(
  layout: XlsxSheetLayout,
  gridX: number,
  colArea: XlsxViewportPane["colArea"],
  viewport?: XlsxViewportTransform
): number {
  if (!viewport || colArea === "frozen") {
    return layout.rowHeaderWidthPx + gridX;
  }

  return layout.rowHeaderWidthPx + gridX - viewport.scrollLeftPx;
}

/** Sheet content-Y → viewport-Y for a pane (used by collect + scroll reproject). */
export function gridYToViewportPaneY(
  layout: XlsxSheetLayout,
  gridY: number,
  rowArea: XlsxViewportPane["rowArea"],
  viewport?: XlsxViewportTransform
): number {
  if (!viewport || rowArea === "frozen") {
    return layout.columnHeaderHeightPx + gridY;
  }

  return layout.columnHeaderHeightPx + gridY - viewport.scrollTopPx;
}

function indexAtOffset<T extends { hidden?: boolean; index: number }>(
  items: T[],
  offset: number,
  startForItem: (item: T) => number,
  sizeForItem: (item: T) => number
): number | undefined {
  for (const item of items) {
    if (item.hidden) {
      continue;
    }

    const start = startForItem(item);
    const size = sizeForItem(item);
    if (offset >= start && offset < start + size) {
      return item.index;
    }
  }

  return undefined;
}

function firstIndexAtOrAfter<T extends { index: number }>(
  items: T[],
  offset: number,
  startForItem: (item: T) => number,
  sizeForItem: (item: T) => number
): number {
  if (items.length === 0) {
    return 0;
  }

  let low = 0;
  let high = items.length - 1;
  let result = items[items.length - 1]?.index ?? 0;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const item = items[mid];
    if (!item) {
      break;
    }

    if (startForItem(item) + sizeForItem(item) >= offset) {
      result = item.index;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }

  return result;
}

function lastIndexAtOrBefore<T extends { index: number }>(
  items: T[],
  offset: number,
  startForItem: (item: T) => number
): number {
  if (items.length === 0) {
    return 0;
  }

  let low = 0;
  let high = items.length - 1;
  let result = items[0]?.index ?? 0;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const item = items[mid];
    if (!item) {
      break;
    }

    if (startForItem(item) <= offset) {
      result = item.index;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return result;
}

function normalizeRange(
  range: XlsxCellRange,
  maxRow: number,
  maxCol: number
): XlsxCellRange | undefined {
  const normalized = {
    endCol: Math.min(maxCol, Math.max(0, range.endCol)),
    endRow: Math.min(maxRow, Math.max(0, range.endRow)),
    startCol: Math.min(maxCol, Math.max(0, range.startCol)),
    startRow: Math.min(maxRow, Math.max(0, range.startRow))
  };

  return normalized.startCol <= normalized.endCol &&
    normalized.startRow <= normalized.endRow
    ? normalized
    : undefined;
}

function extendColumns(
  sheet: SpreadsheetRenderSheet,
  minGridWidthPx: number
): SpreadsheetRenderColumn[] {
  const columns = [...sheet.columns];
  let widthPx = totalWidth(columns);
  while (widthPx < minGridWidthPx) {
    const index = columns.length;
    const column: SpreadsheetRenderColumn = {
      index,
      widthPx: sheet.defaultColumnWidthPx,
      xPx: widthPx
    };
    columns.push(column);
    widthPx += column.widthPx;
  }

  return columns;
}

function extendRows(
  sheet: SpreadsheetRenderSheet,
  minGridHeightPx: number
): SpreadsheetRenderRow[] {
  const rows = [...sheet.rows];
  let heightPx = totalHeight(rows);
  while (heightPx < minGridHeightPx) {
    const index = rows.length;
    const row: SpreadsheetRenderRow = {
      index,
      heightPx: sheet.defaultRowHeightPx,
      yPx: heightPx
    };
    rows.push(row);
    heightPx += row.heightPx;
  }

  return rows;
}

function resolveSheetForLayout(
  sheet: SpreadsheetRenderSheet,
  options: XlsxSheetLayoutOptions
): SpreadsheetRenderSheet {
  const minGridWidthPx = Math.max(
    0,
    (options.minWidthPx ?? 0) - rowHeaderWidth(sheet)
  );
  const minGridHeightPx = Math.max(
    0,
    (options.minHeightPx ?? 0) - columnHeaderHeight(sheet)
  );
  const columns = extendColumns(sheet, minGridWidthPx);
  const rows = extendRows(sheet, minGridHeightPx);

  if (
    columns.length === sheet.columns.length &&
    rows.length === sheet.rows.length
  ) {
    return sheet;
  }

  return {
    ...sheet,
    columnCount: Math.max(sheet.columnCount, columns.length),
    columns,
    rowCount: Math.max(sheet.rowCount, rows.length),
    rows
  };
}

export function createSheetLayout(
  sheet: SpreadsheetRenderSheet,
  options: XlsxSheetLayoutOptions = {}
): XlsxSheetLayout {
  const resolvedSheet = resolveSheetForLayout(sheet, options);
  const gridWidthPx = totalWidth(resolvedSheet.columns);
  const gridHeightPx = totalHeight(resolvedSheet.rows);
  const rowHeaderWidthPx = rowHeaderWidth(resolvedSheet);
  const columnHeaderHeightPx = columnHeaderHeight(resolvedSheet);

  return {
    columnHeaderHeightPx,
    gridHeightPx,
    gridWidthPx,
    heightPx: columnHeaderHeightPx + gridHeightPx,
    rowHeaderWidthPx,
    resolvedSheet,
    widthPx: rowHeaderWidthPx + gridWidthPx
  };
}

export function rectForCell(
  layout: XlsxSheetLayout,
  cell: Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan">,
  viewport?: XlsxViewportTransform
): XlsxCellRect {
  const pane: XlsxViewportPane = {
    colArea:
      cell.col < (layout.resolvedSheet.freeze?.colCount ?? 0)
        ? "frozen"
        : "flow",
    rowArea:
      cell.row < (layout.resolvedSheet.freeze?.rowCount ?? 0)
        ? "frozen"
        : "flow"
  };
  return rectForCellInPane(layout, cell, pane, viewport);
}

export function rectForCellInPane(
  layout: XlsxSheetLayout,
  cell: Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan">,
  pane: XlsxViewportPane,
  viewport?: XlsxViewportTransform
): XlsxCellRect {
  const column = layout.resolvedSheet.columns[cell.col];
  const row = layout.resolvedSheet.rows[cell.row];
  const gridX = column?.xPx ?? 0;
  const gridY = row?.yPx ?? 0;

  return {
    height: spanHeight(layout.resolvedSheet.rows, cell.row, cell.rowSpan ?? 1),
    width: spanWidth(layout.resolvedSheet.columns, cell.col, cell.colSpan ?? 1),
    x: gridXToViewportPaneX(layout, gridX, pane.colArea, viewport),
    y: gridYToViewportPaneY(layout, gridY, pane.rowArea, viewport)
  };
}

export function rectForObject(
  layout: XlsxSheetLayout,
  object: SpreadsheetRenderObjectRect,
  viewport?: XlsxViewportTransform
): XlsxCellRect {
  return rectForObjectInPane(
    layout,
    object,
    objectViewportPane(layout, object),
    viewport
  );
}

export function rectForObjectInPane(
  layout: XlsxSheetLayout,
  object: SpreadsheetRenderObjectRect,
  pane: XlsxViewportPane,
  viewport?: XlsxViewportTransform
): XlsxCellRect {
  const column = layout.resolvedSheet.columns[object.col];
  const row = layout.resolvedSheet.rows[object.row];
  const useAbsolutePosition =
    object.anchorKind === "absolute" || object.anchorEditAs === "absolute";
  const gridX =
    useAbsolutePosition && object.positionXPx !== undefined
      ? object.positionXPx
      : (column?.xPx ?? 0) +
        clampedCellOffsetPx(column?.widthPx, object.colOffsetPx);
  const gridY =
    useAbsolutePosition && object.positionYPx !== undefined
      ? object.positionYPx
      : (row?.yPx ?? 0) +
        clampedCellOffsetPx(row?.heightPx, object.rowOffsetPx);
  const x = gridXToViewportPaneX(layout, gridX, pane.colArea, viewport);
  const y = gridYToViewportPaneY(layout, gridY, pane.rowArea, viewport);
  const toColumn =
    object.toCol === undefined
      ? undefined
      : layout.resolvedSheet.columns[object.toCol];
  const toRow =
    object.toRow === undefined
      ? undefined
      : layout.resolvedSheet.rows[object.toRow];
  const width =
    object.widthPx ??
    (toColumn
      ? toColumn.xPx +
        clampedCellOffsetPx(toColumn.widthPx, object.toColOffsetPx) -
        gridX
      : 96);
  const height =
    object.heightPx ??
    (toRow
      ? toRow.yPx +
        clampedCellOffsetPx(toRow.heightPx, object.toRowOffsetPx) -
        gridY
      : 72);

  return {
    height: Math.max(1, height),
    width: Math.max(1, width),
    x,
    y
  };
}

function objectViewportPane(
  layout: XlsxSheetLayout,
  object: SpreadsheetRenderObjectRect
): XlsxViewportPane {
  return {
    colArea:
      object.col < (layout.resolvedSheet.freeze?.colCount ?? 0)
        ? "frozen"
        : "flow",
    rowArea:
      object.row < (layout.resolvedSheet.freeze?.rowCount ?? 0)
        ? "frozen"
        : "flow"
  };
}

export function visibleCellRanges(
  layout: XlsxSheetLayout,
  viewport?: XlsxViewportTransform,
  bufferPx = 0
): XlsxCellRange[] {
  const maxRow = Math.max(0, layout.resolvedSheet.rows.length - 1);
  const maxCol = Math.max(0, layout.resolvedSheet.columns.length - 1);

  if (!viewport) {
    return [
      {
        endCol: maxCol,
        endRow: maxRow,
        startCol: 0,
        startRow: 0
      }
    ];
  }

  const frozenWidth = frozenColumnWidth(layout);
  const frozenHeight = frozenRowHeight(layout);
  const frozenColCount = layout.resolvedSheet.freeze?.colCount ?? 0;
  const frozenRowCount = layout.resolvedSheet.freeze?.rowCount ?? 0;
  const scrollableWidth = Math.max(
    0,
    viewport.viewportWidthPx - layout.rowHeaderWidthPx - frozenWidth
  );
  const scrollableHeight = Math.max(
    0,
    viewport.viewportHeightPx - layout.columnHeaderHeightPx - frozenHeight
  );
  const scrollStartX = Math.max(
    frozenWidth,
    frozenWidth + viewport.scrollLeftPx - bufferPx
  );
  const scrollStartY = Math.max(
    frozenHeight,
    frozenHeight + viewport.scrollTopPx - bufferPx
  );
  const scrollEndX = Math.min(
    layout.gridWidthPx,
    frozenWidth + viewport.scrollLeftPx + scrollableWidth + bufferPx
  );
  const scrollEndY = Math.min(
    layout.gridHeightPx,
    frozenHeight + viewport.scrollTopPx + scrollableHeight + bufferPx
  );
  const scrollRange = {
    endCol: lastIndexAtOrBefore(
      layout.resolvedSheet.columns,
      scrollEndX,
      (column) => column.xPx
    ),
    endRow: lastIndexAtOrBefore(
      layout.resolvedSheet.rows,
      scrollEndY,
      (row) => row.yPx
    ),
    startCol: firstIndexAtOrAfter(
      layout.resolvedSheet.columns,
      scrollStartX,
      (column) => column.xPx,
      (column) => column.widthPx
    ),
    startRow: firstIndexAtOrAfter(
      layout.resolvedSheet.rows,
      scrollStartY,
      (row) => row.yPx,
      (row) => row.heightPx
    )
  };

  const ranges: XlsxCellRange[] = [scrollRange];
  if (frozenColCount > 0) {
    ranges.push({
      ...scrollRange,
      endCol: frozenColCount - 1,
      startCol: 0
    });
  }
  if (frozenRowCount > 0) {
    ranges.push({
      ...scrollRange,
      endRow: frozenRowCount - 1,
      startRow: 0
    });
  }
  if (frozenColCount > 0 && frozenRowCount > 0) {
    ranges.push({
      endCol: frozenColCount - 1,
      endRow: frozenRowCount - 1,
      startCol: 0,
      startRow: 0
    });
  }

  return ranges.flatMap((range) => {
    const normalized = normalizeRange(range, maxRow, maxCol);
    return normalized ? [normalized] : [];
  });
}

export function isCellInRange(
  cell: Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan">,
  range: XlsxCellRange
): boolean {
  const endCol = cell.col + (cell.colSpan ?? 1) - 1;
  const endRow = cell.row + (cell.rowSpan ?? 1) - 1;

  return (
    cell.col <= range.endCol &&
    endCol >= range.startCol &&
    cell.row <= range.endRow &&
    endRow >= range.startRow
  );
}

export function mergedCellRangeForPoint(
  layout: XlsxSheetLayout,
  point: Pick<XlsxGridPoint, "col" | "row">
): Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan"> {
  const merge = createSheetMergeIndex(layout.resolvedSheet).containing(
    point.row,
    point.col
  );
  if (merge) {
    return {
      col: merge.col,
      colSpan: merge.colSpan,
      row: merge.row,
      rowSpan: merge.rowSpan
    };
  }

  return { col: point.col, row: point.row };
}

export function mergedCellOriginForPoint(
  layout: XlsxSheetLayout,
  point: XlsxGridPoint
): XlsxGridPoint {
  const range = mergedCellRangeForPoint(layout, point);
  return { col: range.col, row: range.row };
}

export function pointToCell(
  layout: XlsxSheetLayout,
  x: number,
  y: number,
  viewport?: XlsxViewportTransform
): XlsxGridPoint | undefined {
  if (x < layout.rowHeaderWidthPx || y < layout.columnHeaderHeightPx) {
    return undefined;
  }

  const frozenWidth = viewport ? frozenColumnWidth(layout) : 0;
  const frozenHeight = viewport ? frozenRowHeight(layout) : 0;
  const bodyX = x - layout.rowHeaderWidthPx;
  const bodyY = y - layout.columnHeaderHeightPx;
  const gridX =
    viewport && bodyX >= frozenWidth
      ? frozenWidth + bodyX - frozenWidth + viewport.scrollLeftPx
      : x - layout.rowHeaderWidthPx;
  const gridY =
    viewport && bodyY >= frozenHeight
      ? frozenHeight + bodyY - frozenHeight + viewport.scrollTopPx
      : y - layout.columnHeaderHeightPx;
  const col = indexAtOffset(
    layout.resolvedSheet.columns,
    gridX,
    (column) => column.xPx,
    (column) => column.widthPx
  );
  const row = indexAtOffset(
    layout.resolvedSheet.rows,
    gridY,
    (item) => item.yPx,
    (item) => item.heightPx
  );

  return col === undefined || row === undefined
    ? undefined
    : mergedCellOriginForPoint(layout, { col, row });
}
