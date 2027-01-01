import type { SpreadsheetRenderColumn, SpreadsheetRenderRow } from "../model";
import {
  visibleCellRanges,
  type XlsxCellRange,
  type XlsxCellRect,
  type XlsxGridPoint,
  type XlsxSheetLayout,
  type XlsxViewportTransform
} from "./layout";

export type SpreadsheetViewportAreaKind = "flow" | "frozen";

export interface SpreadsheetViewportAreaRange {
  colArea: SpreadsheetViewportAreaKind;
  range: XlsxCellRange;
  rowArea: SpreadsheetViewportAreaKind;
}

export class SpreadsheetViewportAreas {
  constructor(
    readonly layout: XlsxSheetLayout,
    readonly viewport: XlsxViewportTransform | undefined,
    private readonly bufferPx = 0
  ) {}

  get viewportWidthPx(): number {
    return this.viewport?.viewportWidthPx ?? this.layout.widthPx;
  }

  get viewportHeightPx(): number {
    return this.viewport?.viewportHeightPx ?? this.layout.heightPx;
  }

  get frozenColumnWidthPx(): number {
    return spanWidth(
      this.layout.resolvedSheet.columns,
      0,
      this.layout.resolvedSheet.freeze?.colCount ?? 0
    );
  }

  get frozenRowHeightPx(): number {
    return spanHeight(
      this.layout.resolvedSheet.rows,
      0,
      this.layout.resolvedSheet.freeze?.rowCount ?? 0
    );
  }

  get visibleRanges(): XlsxCellRange[] {
    return visibleCellRanges(this.layout, this.viewport, this.bufferPx);
  }

  get areaRanges(): SpreadsheetViewportAreaRange[] {
    return this.visibleRanges.map((range) => ({
      colArea:
        this.isFrozenColumn(range.startCol) && this.isFrozenColumn(range.endCol)
          ? "frozen"
          : "flow",
      range,
      rowArea:
        this.isFrozenRow(range.startRow) && this.isFrozenRow(range.endRow)
          ? "frozen"
          : "flow"
    }));
  }

  bodyClipRect(): XlsxCellRect {
    return {
      height: Math.max(
        0,
        this.viewportHeightPx - this.layout.columnHeaderHeightPx
      ),
      width: Math.max(0, this.viewportWidthPx - this.layout.rowHeaderWidthPx),
      x: this.layout.rowHeaderWidthPx,
      y: this.layout.columnHeaderHeightPx
    };
  }

  paneClipRect(cell: Pick<XlsxGridPoint, "col" | "row">): XlsxCellRect {
    const isFrozenColumn = this.isFrozenColumn(cell.col);
    const isFrozenRow = this.isFrozenRow(cell.row);

    return {
      height: isFrozenRow
        ? this.frozenRowHeightPx
        : Math.max(
            0,
            this.viewportHeightPx -
              this.layout.columnHeaderHeightPx -
              this.frozenRowHeightPx
          ),
      width: isFrozenColumn
        ? this.frozenColumnWidthPx
        : Math.max(
            0,
            this.viewportWidthPx -
              this.layout.rowHeaderWidthPx -
              this.frozenColumnWidthPx
          ),
      x: isFrozenColumn
        ? this.layout.rowHeaderWidthPx
        : this.layout.rowHeaderWidthPx + this.frozenColumnWidthPx,
      y: isFrozenRow
        ? this.layout.columnHeaderHeightPx
        : this.layout.columnHeaderHeightPx + this.frozenRowHeightPx
    };
  }

  columnBodyClipRect(col: number): XlsxCellRect {
    const headerClipRect = this.columnHeaderClipRect(col);

    return {
      height: Math.max(
        0,
        this.viewportHeightPx - this.layout.columnHeaderHeightPx
      ),
      width: headerClipRect.width,
      x: headerClipRect.x,
      y: this.layout.columnHeaderHeightPx
    };
  }

  columnHeaderClipRect(col: number): XlsxCellRect {
    const isFrozenColumn = this.isFrozenColumn(col);

    return {
      height: this.layout.columnHeaderHeightPx,
      width: isFrozenColumn
        ? this.frozenColumnWidthPx
        : Math.max(
            0,
            this.viewportWidthPx -
              this.layout.rowHeaderWidthPx -
              this.frozenColumnWidthPx
          ),
      x: isFrozenColumn
        ? this.layout.rowHeaderWidthPx
        : this.layout.rowHeaderWidthPx + this.frozenColumnWidthPx,
      y: 0
    };
  }

  rowBodyClipRect(row: number): XlsxCellRect {
    const headerClipRect = this.rowHeaderClipRect(row);

    return {
      height: headerClipRect.height,
      width: Math.max(0, this.viewportWidthPx - this.layout.rowHeaderWidthPx),
      x: this.layout.rowHeaderWidthPx,
      y: headerClipRect.y
    };
  }

  rowHeaderClipRect(row: number): XlsxCellRect {
    const isFrozenRow = this.isFrozenRow(row);

    return {
      height: isFrozenRow
        ? this.frozenRowHeightPx
        : Math.max(
            0,
            this.viewportHeightPx -
              this.layout.columnHeaderHeightPx -
              this.frozenRowHeightPx
          ),
      width: this.layout.rowHeaderWidthPx,
      x: 0,
      y: isFrozenRow
        ? this.layout.columnHeaderHeightPx
        : this.layout.columnHeaderHeightPx + this.frozenRowHeightPx
    };
  }

  isFrozenColumn(col: number): boolean {
    return col < (this.layout.resolvedSheet.freeze?.colCount ?? 0);
  }

  isFrozenRow(row: number): boolean {
    return row < (this.layout.resolvedSheet.freeze?.rowCount ?? 0);
  }
}

export function createSpreadsheetViewportAreas(
  layout: XlsxSheetLayout,
  viewport?: XlsxViewportTransform,
  bufferPx = 0
): SpreadsheetViewportAreas {
  return new SpreadsheetViewportAreas(layout, viewport, bufferPx);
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
