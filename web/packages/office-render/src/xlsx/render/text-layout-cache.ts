import type { SpreadsheetRenderCell } from "../model";
import type { XlsxCellTextLayout } from "./text-layout";

/**
 * Per-cell wrap/layout cache aligned with sheet ParagraphAccessor reuse across scroll.
 * Keyed by cell object identity + rounded content width.
 */
const layoutCache = new WeakMap<
  SpreadsheetRenderCell,
  Map<number, XlsxCellTextLayout>
>();

function widthKey(cellWidthPx: number): number {
  return Math.round(cellWidthPx * 100);
}

export function getCachedCellTextLayout(
  cell: SpreadsheetRenderCell,
  cellWidthPx: number
): XlsxCellTextLayout | undefined {
  return layoutCache.get(cell)?.get(widthKey(cellWidthPx));
}

export function setCachedCellTextLayout(
  cell: SpreadsheetRenderCell,
  cellWidthPx: number,
  layout: XlsxCellTextLayout
): void {
  let byWidth = layoutCache.get(cell);
  if (!byWidth) {
    byWidth = new Map();
    layoutCache.set(cell, byWidth);
  }
  byWidth.set(widthKey(cellWidthPx), layout);
}
