import type { SpreadsheetRenderSheet } from "../model";
import {
  createSheetBorderResolver,
  recreateSheetBorderResolver
} from "./border-resolver";
import { createSheetCoverAccessor } from "./cover-accessor";
import { createSheetParagraphAccessor } from "./paragraph-accessor";

let sharedMeasureContext: CanvasRenderingContext2D | undefined;

/** Browser/Offscreen measure ctx for off-paint accessor precompute (sheet Measurer). */
export function getXlsxMeasureContext(): CanvasRenderingContext2D | undefined {
  if (sharedMeasureContext) {
    return sharedMeasureContext;
  }
  if (typeof OffscreenCanvas !== "undefined") {
    // OffscreenCanvas 2d ctx is measure-compatible; DOM lib types omit CanvasRenderingContext2D extras.
    sharedMeasureContext = (new OffscreenCanvas(1, 1).getContext("2d") ??
      undefined) as CanvasRenderingContext2D | undefined;
  } else if (typeof document !== "undefined") {
    sharedMeasureContext =
      document.createElement("canvas").getContext("2d") ?? undefined;
  }
  return sharedMeasureContext;
}

/**
 * Sheet CanvasRender.calculateByRow order:
 * PARAGRAPH → ROW_COVER → BORDER (cover-aware).
 * Call once with a measure ctx before collect/paint.
 */
export function prepareXlsxSheetAccessors(
  sheet: SpreadsheetRenderSheet,
  ctx: CanvasRenderingContext2D
): void {
  createSheetParagraphAccessor(sheet).ensureComputed(ctx);
  const cover = createSheetCoverAccessor(sheet);
  const coverWasReady = cover.isComputed;
  cover.ensureComputed(ctx);
  if (!coverWasReady && cover.isComputed) {
    recreateSheetBorderResolver(sheet);
  } else {
    createSheetBorderResolver(sheet);
  }
}
