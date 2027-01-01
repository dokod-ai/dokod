import type {
  SpreadsheetRenderBorderSide,
  SpreadsheetRenderDiagonalBorder,
  SpreadsheetRenderMerge,
  SpreadsheetRenderSheet
} from "../model";
import type { BorderStyleLookup } from "./border-joins";
import { createSheetCoverAccessor } from "./cover-accessor";
import { createSheetMergeIndex, type SheetMergeIndex } from "./merge-index";

/** Matches current chrome gridline color; used when showGridLines and no stronger edge wins. */
export const GRID_BORDER_SIDE: SpreadsheetRenderBorderSide = {
  color: "#e3e6eb",
  style: "solid",
  widthPx: 1
};

export interface ResolvedCellBorders {
  bottom?: SpreadsheetRenderBorderSide;
  diagDown?: SpreadsheetRenderDiagonalBorder;
  diagUp?: SpreadsheetRenderDiagonalBorder;
  right?: SpreadsheetRenderBorderSide;
}

/**
 * Sheet BorderAccessor idea: precompute owned right/bottom/diag off the paint path into
 * row→col tables, then paint/join only do O(1) reads.
 */
const resolverBySheet = new WeakMap<
  SpreadsheetRenderSheet,
  SheetBorderResolver
>();

function borderStylePriority(
  style: SpreadsheetRenderBorderSide["style"]
): number {
  switch (style) {
    case "hair":
      return 1;
    case "dashDot":
      return 2;
    case "dashDotDot":
      return 3;
    case "dotted":
      return 4;
    case "dashed":
      return 5;
    case "solid":
      return 6;
    case "double":
      return 13;
    default:
      return 0;
  }
}

function colorBrightness(color: string): number {
  const hex = /^#([0-9a-f]{6})$/iu.exec(color.trim())?.[1];
  if (!hex) {
    return Number.POSITIVE_INFINITY;
  }
  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  return red * 0.299 + green * 0.587 + blue * 0.114;
}

export function compareBorderSide(
  left: SpreadsheetRenderBorderSide,
  right: SpreadsheetRenderBorderSide
): number {
  const stylePriority =
    borderStylePriority(left.style) - borderStylePriority(right.style);
  if (stylePriority !== 0) {
    return stylePriority;
  }
  const widthPriority = left.widthPx - right.widthPx;
  if (widthPriority !== 0) {
    return widthPriority;
  }
  return colorBrightness(right.color) - colorBrightness(left.color);
}

function pickEdge(
  front: SpreadsheetRenderBorderSide | undefined,
  back: SpreadsheetRenderBorderSide | undefined,
  allowGrid: boolean
): SpreadsheetRenderBorderSide | undefined {
  if (front && back) {
    return compareBorderSide(front, back) >= 0 ? front : back;
  }
  if (front) {
    return front;
  }
  if (back) {
    return back;
  }
  return allowGrid ? GRID_BORDER_SIDE : undefined;
}

export class SheetBorderResolver implements BorderStyleLookup {
  /** Sheet `_rowData[sheetId].border_show_data[row][col]`. */
  private readonly showData: Array<Array<ResolvedCellBorders | undefined>> = [];
  private readonly merges: SheetMergeIndex;
  /** True when precomputed after RowCoverAccessor (sheet BORDER after ROW_COVER). */
  readonly builtWithCover: boolean;

  constructor(private readonly sheet: SpreadsheetRenderSheet) {
    this.merges = createSheetMergeIndex(sheet);
    this.builtWithCover = createSheetCoverAccessor(sheet).isComputed;
    this.precomputeUsedRange();
  }

  mergeContaining(
    row: number,
    col: number
  ): SpreadsheetRenderMerge | undefined {
    return this.merges.containing(row, col);
  }

  /** O(1) read — sheet BorderAccessor.getBorder. */
  getBorder(row: number, col: number): ResolvedCellBorders | undefined {
    return this.showData[row]?.[col];
  }

  resolve(row: number, col: number): ResolvedCellBorders {
    const existing = this.getBorder(row, col);
    if (existing) {
      return existing;
    }
    const computed = this.calcCellBorder(row, col);
    this.setBorder(row, col, computed);
    return computed;
  }

  getHorizontalBorderStyle(
    topRow: number,
    col: number
  ): SpreadsheetRenderBorderSide["style"] | undefined {
    return this.getHorizontalBorderSide(topRow, col)?.style;
  }

  getVerticalBorderStyle(
    leftCol: number,
    row: number
  ): SpreadsheetRenderBorderSide["style"] | undefined {
    return this.getVerticalBorderSide(leftCol, row)?.style;
  }

  getDiagBorderStyle(
    row: number,
    col: number,
    isDiagUp: boolean
  ): SpreadsheetRenderBorderSide["style"] | undefined {
    const merge = this.mergeContaining(row, col);
    const originRow = merge?.row ?? row;
    const originCol = merge?.col ?? col;
    const resolved = this.resolve(originRow, originCol);
    return (isDiagUp ? resolved.diagUp : resolved.diagDown)?.style;
  }

  getHorizontalBorderSide(
    topRow: number,
    col: number
  ): SpreadsheetRenderBorderSide | undefined {
    const merge = this.mergeContaining(topRow, col);
    if (merge && topRow === merge.row + merge.rowSpan - 1) {
      return this.resolve(merge.row, merge.col).bottom;
    }
    return this.resolve(topRow, col).bottom;
  }

  getVerticalBorderSide(
    leftCol: number,
    row: number
  ): SpreadsheetRenderBorderSide | undefined {
    const merge = this.mergeContaining(row, leftCol);
    if (merge && leftCol === merge.col + merge.colSpan - 1) {
      return this.resolve(merge.row, merge.col).right;
    }
    return this.resolve(row, leftCol).right;
  }

  private setBorder(
    row: number,
    col: number,
    value: ResolvedCellBorders
  ): void {
    if (!this.showData[row]) {
      this.showData[row] = [];
    }
    this.showData[row]![col] = value;
  }

  /** Same merge order as SpreadsheetRenderGeometry.effectiveCell: column → row → cell. */
  private cellStyle(row: number, col: number) {
    const columnStyle = this.sheet.columns[col]?.style;
    const rowStyle = this.sheet.rows[row]?.style;
    const cellStyle = this.sheet.cellMap[`${row}:${col}`]?.style;
    if (!columnStyle && !rowStyle && !cellStyle) {
      return undefined;
    }
    return {
      ...(columnStyle ?? {}),
      ...(rowStyle ?? {}),
      ...(cellStyle ?? {})
    };
  }

  private precomputeUsedRange(): void {
    const visited = new Set<string>();
    const ensure = (row: number, col: number): void => {
      if (row < 0 || col < 0) {
        return;
      }
      const key = `${row}:${col}`;
      if (visited.has(key)) {
        return;
      }
      visited.add(key);
      this.setBorder(row, col, this.calcCellBorder(row, col));
    };

    for (const cell of this.sheet.cells) {
      ensure(cell.row, cell.col);
      ensure(cell.row, cell.col - 1);
      ensure(cell.row - 1, cell.col);
      ensure(cell.row, cell.col + 1);
      ensure(cell.row + 1, cell.col);
    }
    for (const merge of this.sheet.merges) {
      ensure(merge.row, merge.col);
    }
  }

  private calcCellBorder(row: number, col: number): ResolvedCellBorders {
    const merge = this.mergeContaining(row, col);
    const isOrigin = Boolean(merge && merge.row === row && merge.col === col);
    if (merge && !isOrigin) {
      return {};
    }

    const style = this.cellStyle(row, col);
    const allowGrid = this.sheet.showGridLines;
    const resolved: ResolvedCellBorders = {};
    const rightCol = merge ? merge.col + merge.colSpan - 1 : col;
    const bottomRow = merge ? merge.row + merge.rowSpan - 1 : row;

    {
      const front =
        this.cellStyle(row, rightCol)?.borderRight ?? style?.borderRight;
      const back = this.cellStyle(row, rightCol + 1)?.borderLeft;
      // Sheet BorderAccessor: suppress right when cover/hidden-under-cover (precomputed).
      if (
        createSheetCoverAccessor(this.sheet).shouldHideRightBorder(
          row,
          rightCol
        )
      ) {
        resolved.right = undefined;
      } else {
        resolved.right = pickEdge(front, back, allowGrid);
      }
    }
    {
      const front =
        this.cellStyle(bottomRow, col)?.borderBottom ?? style?.borderBottom;
      const back = this.cellStyle(bottomRow + 1, col)?.borderTop;
      resolved.bottom = pickEdge(front, back, allowGrid);
    }

    const diagonal = style?.borderDiagonal;
    if (diagonal?.up) {
      resolved.diagUp = diagonal;
    }
    if (diagonal?.down) {
      resolved.diagDown = diagonal;
    }
    return resolved;
  }
}

export function createSheetBorderResolver(
  sheet: SpreadsheetRenderSheet
): SheetBorderResolver {
  const coverReady = createSheetCoverAccessor(sheet).isComputed;
  const cached = resolverBySheet.get(sheet);
  if (cached && cached.builtWithCover === coverReady) {
    return cached;
  }
  const resolver = new SheetBorderResolver(sheet);
  resolverBySheet.set(sheet, resolver);
  return resolver;
}

/** Force rebuild after cover precompute (sheet calculateRange BORDER after ROW_COVER). */
export function recreateSheetBorderResolver(
  sheet: SpreadsheetRenderSheet
): SheetBorderResolver {
  resolverBySheet.delete(sheet);
  return createSheetBorderResolver(sheet);
}
