import type { SpreadsheetRenderCell, SpreadsheetRenderSheet } from "../model";
import { createSheetMergeIndex } from "./merge-index";
import {
  CELL_PADDING_X,
  fontFromStyle,
  hasCellText,
  shouldLayoutAsMultiline,
  visiblePlainTextFromCell
} from "./text-layout";
import { measureCanvasTextWidth } from "./text-measure-cache";

/**
 * Sheet RowCoverAccessor idea: precompute horizontal overflow cover extents off the
 * paint path into row→col tables. Paint/collect only do O(1) reads.
 */
export interface CellCoverExtend {
  leftPx: number;
  rightPx: number;
}

const accessorBySheet = new WeakMap<
  SpreadsheetRenderSheet,
  SheetCoverAccessor
>();

function cellTextWidth(
  ctx: CanvasRenderingContext2D,
  cell: SpreadsheetRenderCell
): number {
  const runs = cell.richText?.filter((run) => run.text) ?? [];
  if (runs.length > 0) {
    return runs.reduce((width, run) => {
      ctx.font = fontFromStyle({ ...cell.style, ...run.style });
      return width + measureCanvasTextWidth(ctx, run.text);
    }, 0);
  }

  ctx.font = fontFromStyle(cell.style);
  return measureCanvasTextWidth(ctx, visiblePlainTextFromCell(cell));
}

function isOverflowBlocked(
  sheet: SpreadsheetRenderSheet,
  row: number,
  col: number
): boolean {
  if (createSheetMergeIndex(sheet).containing(row, col)) {
    return true;
  }
  const cell = sheet.cellMap[`${row}:${col}`];
  return Boolean(
    cell && (hasCellText(cell) || cell.clipboardText || cell.formula)
  );
}

function extendRight(
  sheet: SpreadsheetRenderSheet,
  row: number,
  startCol: number,
  requiredWidth: number
): number {
  let width = 0;
  for (
    let col = startCol;
    col < sheet.columnCount && width < requiredWidth;
    col += 1
  ) {
    if (isOverflowBlocked(sheet, row, col)) {
      break;
    }
    width += sheet.columns[col]?.widthPx ?? 0;
  }
  return width;
}

function extendLeft(
  sheet: SpreadsheetRenderSheet,
  row: number,
  startCol: number,
  requiredWidth: number
): number {
  let width = 0;
  for (let col = startCol; col >= 0 && width < requiredWidth; col -= 1) {
    if (isOverflowBlocked(sheet, row, col)) {
      break;
    }
    width += sheet.columns[col]?.widthPx ?? 0;
  }
  return width;
}

export function cellDisplayWidthPx(
  sheet: SpreadsheetRenderSheet,
  cell: SpreadsheetRenderCell
): number {
  const merge = createSheetMergeIndex(sheet).originAt(cell.row, cell.col);
  const colSpan = merge?.colSpan ?? cell.colSpan ?? 1;
  let width = 0;
  for (let col = cell.col; col < cell.col + colSpan; col += 1) {
    width += sheet.columns[col]?.widthPx ?? 0;
  }
  return width;
}

function isTableFilterHeaderCell(
  sheet: SpreadsheetRenderSheet,
  cell: SpreadsheetRenderCell
): boolean {
  return sheet.tables.some(
    (table) =>
      cell.row === table.row &&
      cell.col >= table.col &&
      cell.col < table.col + table.colSpan
  );
}

function calcCoverExtend(
  ctx: CanvasRenderingContext2D,
  sheet: SpreadsheetRenderSheet,
  cell: SpreadsheetRenderCell
): CellCoverExtend {
  const empty: CellCoverExtend = { leftPx: 0, rightPx: 0 };
  // Sheet RowCoverAccessor: merge master OR slave cannot be a cover cell.
  // Filter headers reserve button space and must not overflow-cover (or hide their right border).
  if (
    createSheetMergeIndex(sheet).containing(cell.row, cell.col) ||
    isTableFilterHeaderCell(sheet, cell) ||
    shouldLayoutAsMultiline(cell) ||
    !hasCellText(cell)
  ) {
    return empty;
  }

  const textWidth = cellTextWidth(ctx, cell);
  const displayWidth = cellDisplayWidthPx(sheet, cell);
  const horizontalAlign = cell.style.horizontalAlign ?? "left";
  const nextCol =
    cell.col +
    (createSheetMergeIndex(sheet).originAt(cell.row, cell.col)?.colSpan ??
      cell.colSpan ??
      1);

  if (horizontalAlign === "center") {
    const overflowWidth = textWidth - displayWidth;
    if (overflowWidth <= 0) {
      return empty;
    }
    return {
      leftPx: extendLeft(sheet, cell.row, cell.col - 1, overflowWidth / 2),
      rightPx: extendRight(sheet, cell.row, nextCol, overflowWidth / 2)
    };
  }

  const requiredWidth =
    CELL_PADDING_X + (cell.style.indentPx ?? 0) + textWidth + CELL_PADDING_X;
  const overflowWidth = requiredWidth - displayWidth;
  if (overflowWidth <= 0) {
    return empty;
  }

  if (horizontalAlign === "right") {
    return {
      leftPx: extendLeft(sheet, cell.row, cell.col - 1, overflowWidth),
      rightPx: 0
    };
  }

  return {
    leftPx: 0,
    rightPx: extendRight(sheet, cell.row, nextCol, overflowWidth)
  };
}

function cellKey(row: number, col: number): string {
  return `${row}:${col}`;
}

export class SheetCoverAccessor {
  /** Sheet cover_data[row][col] — pixel extend, equivalent to col-offset cover for paint. */
  private readonly coverData: Array<Array<CellCoverExtend | undefined>> = [];
  /** Sheet BorderAccessor.isRightBorderHiddenByCover* — O(1) right-edge suppress. */
  private readonly hideRightBorder = new Set<string>();
  private computed = false;

  constructor(private readonly sheet: SpreadsheetRenderSheet) {}

  get isComputed(): boolean {
    return this.computed;
  }

  /** O(1) — sheet RowCoverAccessor.getCoverOffset. */
  getCoverExtend(row: number, col: number): CellCoverExtend {
    return this.coverData[row]?.[col] ?? { leftPx: 0, rightPx: 0 };
  }

  isCoverCell(row: number, col: number): boolean {
    const extend = this.coverData[row]?.[col];
    return Boolean(extend && (extend.leftPx > 0 || extend.rightPx > 0));
  }

  /** O(1) — whether owned right border should be omitted (precomputed into BorderAccessor in sheet). */
  shouldHideRightBorder(row: number, col: number): boolean {
    return this.hideRightBorder.has(cellKey(row, col));
  }

  /**
   * Precompute used-range covers. Call once with a measure ctx (sheet ready / collect).
   * Matches RowCoverAccessor.init / calculateRange happening off the scroll hot path.
   */
  ensureComputed(ctx: CanvasRenderingContext2D): void {
    if (this.computed) {
      return;
    }
    ctx.save();
    for (const cell of this.sheet.cells) {
      const extend = calcCoverExtend(ctx, this.sheet, cell);
      if (!this.coverData[cell.row]) {
        this.coverData[cell.row] = [];
      }
      this.coverData[cell.row]![cell.col] = extend;
      this.markRightBorderHides(cell, extend);
    }
    ctx.restore();
    this.computed = true;
  }

  private markRightBorderHides(
    cell: SpreadsheetRenderCell,
    extend: CellCoverExtend
  ): void {
    const span =
      createSheetMergeIndex(this.sheet).originAt(cell.row, cell.col)?.colSpan ??
      cell.colSpan ??
      1;
    if (extend.rightPx > 0) {
      // Cover cell itself hides right (sheet isRightBorderHiddenByCoverCell).
      this.hideRightBorder.add(cellKey(cell.row, cell.col));
      const coveredCols: number[] = [];
      let remaining = extend.rightPx;
      for (
        let col = cell.col + span;
        col < this.sheet.columnCount && remaining > 0;
        col += 1
      ) {
        coveredCols.push(col);
        remaining -= this.sheet.columns[col]?.widthPx ?? 0;
      }
      // Hidden cells under cover hide right except the last (sheet isRightBorderHiddenInHiddenCell).
      for (let index = 0; index < coveredCols.length - 1; index += 1) {
        this.hideRightBorder.add(cellKey(cell.row, coveredCols[index]!));
      }
    }
    if (extend.leftPx > 0) {
      const coveredCols: number[] = [];
      let remaining = extend.leftPx;
      for (let col = cell.col - 1; col >= 0 && remaining > 0; col -= 1) {
        coveredCols.push(col);
        remaining -= this.sheet.columns[col]?.widthPx ?? 0;
      }
      // Cells to the left whose right edge sits inside the cover strip.
      for (let index = 0; index < coveredCols.length; index += 1) {
        this.hideRightBorder.add(cellKey(cell.row, coveredCols[index]!));
      }
    }
  }
}

export function createSheetCoverAccessor(
  sheet: SpreadsheetRenderSheet
): SheetCoverAccessor {
  const cached = accessorBySheet.get(sheet);
  if (cached) {
    return cached;
  }
  const accessor = new SheetCoverAccessor(sheet);
  accessorBySheet.set(sheet, accessor);
  return accessor;
}

export function coverRectFromExtend(
  rect: { height: number; width: number; x: number; y: number },
  extend: CellCoverExtend
) {
  return {
    height: rect.height,
    width: rect.width + extend.leftPx + extend.rightPx,
    x: rect.x - extend.leftPx,
    y: rect.y
  };
}
