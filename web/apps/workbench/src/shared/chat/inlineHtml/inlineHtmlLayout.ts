/** Default height before an inline HTML page reports its natural height. */
export const INLINE_HTML_INITIAL_HEIGHT = 120;

/** Default chat column width (CSS px) used before a container's live width is measured. */
export const INLINE_HTML_DEFAULT_WIDTH = 728;

export interface InlineHtmlDocumentHeight {
  readonly width: number;
  readonly height: number;
}

/**
 * Default inline height limit in the message flow before offering an in-place
 * "show full content" fold. Chosen so common diagrams, multi-section boards,
 * and narrow-pane stacked layouts render completely with zero inner scrolling.
 */
export const INLINE_HTML_MAX_HEIGHT = 1200;

/**
 * Small grace margin above `INLINE_HTML_MAX_HEIGHT` so pages that only exceed
 * the default limit by a few pixels render unclipped instead of folding behind
 * an expand bar.
 */
export const INLINE_HTML_COLLAPSE_SLOP = 64;

/**
 * Hard safety ceiling for in-place expansion in the message flow. Prevents
 * pathological pages from stretching the transcript infinitely; taller pages
 * still scroll cleanly inside this ceiling or can open in the side panel.
 */
export const INLINE_HTML_EXPANDED_MAX_HEIGHT = 3200;

/**
 * Vertical padding and border chat.css adds around a page framed on its own
 * card (`[data-inline-html-theme-mismatch="true"]`).
 */
export const INLINE_HTML_CARD_CHROME_HEIGHT = 22;

const MAX_REMEMBERED_HEIGHTS = 200;
const REMEMBERED_HEIGHT_WIDTH_TOLERANCE_PX = 24;
const heights = new Map<string, { readonly height: number; readonly width?: number }>();
const cardStates = new Map<string, boolean>();
const expandedStates = new Map<string, boolean>();

function rememberEntry<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > MAX_REMEMBERED_HEIGHTS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/**
 * Estimates a pre-measured height for `containerWidth` from sorted
 * `[width, height]` breakpoints via linear interpolation between bracketing
 * widths, clamping at the narrowest and widest measured breakpoints.
 */
export function resolveInlineHtmlMeasuredHeight(
  heights: readonly InlineHtmlDocumentHeight[] | undefined,
  containerWidth: number,
): number | undefined {
  if (!heights || heights.length === 0) return undefined;
  const valid = heights.filter(
    (entry) =>
      Number.isFinite(entry.width) &&
      entry.width > 0 &&
      Number.isFinite(entry.height) &&
      entry.height > 0,
  );
  if (valid.length === 0) return undefined;
  const sorted = valid.every((entry, idx) => idx === 0 || valid[idx - 1]!.width <= entry.width)
    ? valid
    : [...valid].sort((left, right) => left.width - right.width);
  const width =
    Number.isFinite(containerWidth) && containerWidth > 0
      ? containerWidth
      : INLINE_HTML_DEFAULT_WIDTH;
  const above = sorted.findIndex((entry) => entry.width >= width);
  if (above === -1) return Math.ceil(sorted[sorted.length - 1]!.height);
  const high = sorted[above]!;
  if (above === 0 || high.width === width) return Math.ceil(high.height);
  const low = sorted[above - 1]!;
  const span = high.width - low.width;
  if (span <= 0) return Math.ceil(high.height);
  const ratio = (width - low.width) / span;
  return Math.max(1, Math.round(low.height + (high.height - low.height) * ratio));
}

/** Whether a page with the given natural height should offer an in-place fold. */
export function isInlineHtmlCollapsible(naturalHeight: number): boolean {
  return naturalHeight > INLINE_HTML_MAX_HEIGHT + INLINE_HTML_COLLAPSE_SLOP;
}

/**
 * The visible surface height of an inline HTML embed in the message flow:
 * natural height up to the collapse threshold, clipped to `INLINE_HTML_MAX_HEIGHT`
 * when folded, or expanded up to `INLINE_HTML_EXPANDED_MAX_HEIGHT`.
 */
export function resolveInlineHtmlSurfaceHeight(
  naturalHeight: number,
  expanded: boolean,
): number {
  const clamped = Math.min(naturalHeight, INLINE_HTML_EXPANDED_MAX_HEIGHT);
  if (expanded || !isInlineHtmlCollapsible(naturalHeight)) return clamped;
  return INLINE_HTML_MAX_HEIGHT;
}

/**
 * The height a page last reported, so a remount holds its place.
 * When `containerWidth` is passed and the remembered entry recorded a width
 * differing by more than `REMEMBERED_HEIGHT_WIDTH_TOLERANCE_PX`, returns
 * `undefined` so width-interpolated server heights take precedence.
 */
export function rememberedInlineHtmlHeight(
  artifactId: string,
  containerWidth?: number,
): number | undefined {
  const entry = heights.get(artifactId);
  if (!entry) return undefined;
  if (
    containerWidth !== undefined &&
    Number.isFinite(containerWidth) &&
    containerWidth > 0 &&
    entry.width !== undefined &&
    Math.abs(entry.width - containerWidth) > REMEMBERED_HEIGHT_WIDTH_TOLERANCE_PX
  ) {
    return undefined;
  }
  return entry.height;
}

export function rememberInlineHtmlHeight(
  artifactId: string,
  height: number,
  containerWidth?: number,
): void {
  const width =
    containerWidth !== undefined && Number.isFinite(containerWidth) && containerWidth > 0
      ? Math.round(containerWidth)
      : undefined;
  rememberEntry(heights, artifactId, width !== undefined ? { height, width } : { height });
}

/** Height the page's own card added when last shown, so a remount reserves it too. */
export function rememberedInlineHtmlChromeHeight(artifactId: string): number {
  return cardStates.get(artifactId) ? INLINE_HTML_CARD_CHROME_HEIGHT : 0;
}

export function rememberInlineHtmlCard(artifactId: string, onCard: boolean): void {
  rememberEntry(cardStates, artifactId, onCard);
}

/** Whether the user expanded this inline HTML embed in-place before remount. */
export function rememberedInlineHtmlExpanded(artifactId: string): boolean {
  return expandedStates.get(artifactId) ?? false;
}

export function rememberInlineHtmlExpanded(artifactId: string, expanded: boolean): void {
  rememberEntry(expandedStates, artifactId, expanded);
}
