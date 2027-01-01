import type { SpreadsheetRenderMerge, SpreadsheetRenderSheet } from "../model";

/**
 * Sheet TableView / CellData.mergeReference idea: O(1) merge membership + origin.
 * Built once per sheet; shared by geometry, text overflow, border, and hit-testing.
 */
export interface SheetMergeIndex {
  containing(row: number, col: number): SpreadsheetRenderMerge | undefined;
  isSlave(row: number, col: number): boolean;
  /** Sheet mergeParent: slave → origin offset / origin merge. */
  mergeParent(
    row: number,
    col: number
  ): { col: number; row: number } | undefined;
  originAt(row: number, col: number): SpreadsheetRenderMerge | undefined;
}

const indexBySheet = new WeakMap<SpreadsheetRenderSheet, SheetMergeIndex>();

class MergeIndexImpl implements SheetMergeIndex {
  private readonly byCell = new Map<string, SpreadsheetRenderMerge>();
  private readonly byOrigin = new Map<string, SpreadsheetRenderMerge>();

  constructor(sheet: SpreadsheetRenderSheet) {
    for (const merge of sheet.merges) {
      this.byOrigin.set(`${merge.row}:${merge.col}`, merge);
      for (let row = merge.row; row < merge.row + merge.rowSpan; row += 1) {
        for (let col = merge.col; col < merge.col + merge.colSpan; col += 1) {
          this.byCell.set(`${row}:${col}`, merge);
        }
      }
    }
  }

  containing(row: number, col: number): SpreadsheetRenderMerge | undefined {
    return this.byCell.get(`${row}:${col}`);
  }

  originAt(row: number, col: number): SpreadsheetRenderMerge | undefined {
    return this.byOrigin.get(`${row}:${col}`);
  }

  isSlave(row: number, col: number): boolean {
    const merge = this.containing(row, col);
    return Boolean(merge && (merge.row !== row || merge.col !== col));
  }

  mergeParent(
    row: number,
    col: number
  ): { col: number; row: number } | undefined {
    const merge = this.containing(row, col);
    if (!merge || (merge.row === row && merge.col === col)) {
      return undefined;
    }
    return { col: merge.col, row: merge.row };
  }
}

export function createSheetMergeIndex(
  sheet: SpreadsheetRenderSheet
): SheetMergeIndex {
  const cached = indexBySheet.get(sheet);
  if (cached) {
    return cached;
  }
  const index = new MergeIndexImpl(sheet);
  indexBySheet.set(sheet, index);
  return index;
}
