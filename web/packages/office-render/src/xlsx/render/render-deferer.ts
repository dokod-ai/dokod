/**
 * Sheet RenderDeferer idea: while fast-scrolling, drop non-core decorations and
 * restore them when scrolling settles.
 */
export type XlsxRenderDeferFeature = "comment" | "validationError";

export interface XlsxRenderDeferState {
  /** When true, skip deferred decoration passes (comment / validation indicators). */
  deferDecorations?: boolean;
}

export const XLSX_DEFAULT_DEFER_FEATURES: readonly XlsxRenderDeferFeature[] = [
  "comment",
  "validationError"
];

export function shouldDrawDeferredFeature(
  state: XlsxRenderDeferState | undefined,
  feature: XlsxRenderDeferFeature
): boolean {
  if (!state?.deferDecorations) {
    return true;
  }
  return !XLSX_DEFAULT_DEFER_FEATURES.includes(feature);
}
