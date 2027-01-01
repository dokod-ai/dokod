import type { XlsxCanvasImages } from "./draw-extras";
import type { XlsxGridPoint, XlsxViewportTransform } from "./layout";

export type XlsxSelectionKind = "cell" | "column" | "range" | "row" | "sheet";

export interface XlsxSelectionRange extends XlsxGridPoint {
  colSpan?: number;
  kind?: XlsxSelectionKind;
  rowSpan?: number;
}

export interface XlsxCanvasRenderOptions {
  /** Sheet RenderDeferer: skip comment/validation while fast-scrolling. */
  deferDecorations?: boolean;
  images?: XlsxCanvasImages;
  selection?: XlsxSelectionRange;
  viewport?: XlsxViewportTransform;
}

export interface XlsxCanvasRendererOptions extends XlsxCanvasRenderOptions {
  bufferPx?: number;
}
