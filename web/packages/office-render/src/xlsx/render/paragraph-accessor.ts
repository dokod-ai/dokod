import type { SpreadsheetRenderSheet } from "../model";
import { cellDisplayWidthPx } from "./cover-accessor";
import { createSheetMergeIndex } from "./merge-index";
import {
  hasCellText,
  layoutCellPlainText,
  shouldLayoutAsMultiline,
  type XlsxCellTextLayout
} from "./text-layout";

/**
 * Sheet ParagraphAccessor: precompute wrap/layout into row→col tables off the paint path.
 */
const accessorBySheet = new WeakMap<
  SpreadsheetRenderSheet,
  SheetParagraphAccessor
>();

export class SheetParagraphAccessor {
  private readonly paragraphData: Array<Array<XlsxCellTextLayout | undefined>> =
    [];
  private computed = false;

  constructor(private readonly sheet: SpreadsheetRenderSheet) {}

  get isComputed(): boolean {
    return this.computed;
  }

  /** O(1) — sheet ParagraphAccessor.getParagraph. */
  getParagraph(row: number, col: number): XlsxCellTextLayout | undefined {
    return this.paragraphData[row]?.[col];
  }

  ensureComputed(ctx: CanvasRenderingContext2D): void {
    if (this.computed) {
      return;
    }
    const merges = createSheetMergeIndex(this.sheet);
    ctx.save();
    for (const cell of this.sheet.cells) {
      if (merges.isSlave(cell.row, cell.col) || !hasCellText(cell)) {
        continue;
      }
      // Multiline always; single-line still pre-measures for cover/paragraph width consistency.
      if (
        !shouldLayoutAsMultiline(cell) &&
        !cell.richText?.some((run) => run.text)
      ) {
        continue;
      }
      const width = cellDisplayWidthPx(this.sheet, cell);
      if (!this.paragraphData[cell.row]) {
        this.paragraphData[cell.row] = [];
      }
      this.paragraphData[cell.row]![cell.col] = layoutCellPlainText(
        ctx,
        cell,
        width
      );
    }
    ctx.restore();
    this.computed = true;
  }
}

export function createSheetParagraphAccessor(
  sheet: SpreadsheetRenderSheet
): SheetParagraphAccessor {
  const cached = accessorBySheet.get(sheet);
  if (cached) {
    return cached;
  }
  const accessor = new SheetParagraphAccessor(sheet);
  accessorBySheet.set(sheet, accessor);
  return accessor;
}
