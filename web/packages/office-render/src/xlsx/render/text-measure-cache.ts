/**
 * Canvas text-width cache aligned with sheet Measurer (font hash → text → width).
 * Layout/paint paths share this to avoid repeated measureText during scroll redraws.
 */
const DEFAULT_MAX_ENTRIES = 20_000;

const textWidthCache = new Map<string, number>();
let maxEntries = DEFAULT_MAX_ENTRIES;

function cacheKey(font: string, text: string): string {
  return `${font}\0${text}`;
}

export function measureCanvasTextWidth(
  ctx: CanvasRenderingContext2D,
  text: string
): number {
  if (!text) {
    return 0;
  }

  const font = ctx.font;
  const key = cacheKey(font, text);
  const cached = textWidthCache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  const width = ctx.measureText(text).width;
  if (textWidthCache.size >= maxEntries) {
    textWidthCache.clear();
  }
  textWidthCache.set(key, width);
  return width;
}
