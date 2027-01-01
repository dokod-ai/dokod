/** Below this short side an image is already readable whole inside the card. */
const LONG_PORTRAIT_MIN_WIDTH_PX = 1200;
const LONG_PORTRAIT_MIN_RATIO = 1.15;
const PHONE_SCREEN_MIN_RATIO = 2;
const PHONE_SCREEN_MAX_RATIO = 2.3;
const LONG_LANDSCAPE_MIN_HEIGHT_PX = 600;
const LONG_LANDSCAPE_MIN_RATIO = 3.4;

/**
 * True for page-sized captures (stitched or full-page screenshots) whose text
 * becomes unreadable when the whole image is shrunk into the chat card. Phone
 * screenshots and photos keep the regular card; a JPEG counts as a photo unless
 * it is taller than any camera or phone screen produces.
 */
export function isLongImage(
  size: { width: number; height: number } | null | undefined,
  fileName = "",
  mimeType = "",
): boolean {
  if (!size || size.width <= 0 || size.height <= 0) return false;
  const { width, height } = size;
  if (/^image\/jpe?g$/i.test(mimeType) || /\.jpe?g$/i.test(fileName)) {
    return height / width >= PHONE_SCREEN_MAX_RATIO && height >= LONG_PORTRAIT_MIN_WIDTH_PX;
  }
  if (width / height >= LONG_LANDSCAPE_MIN_RATIO) return height >= LONG_LANDSCAPE_MIN_HEIGHT_PX;
  const ratio = height / width;
  if (ratio >= PHONE_SCREEN_MAX_RATIO) return height >= LONG_PORTRAIT_MIN_WIDTH_PX;
  const phoneScreen = ratio > PHONE_SCREEN_MIN_RATIO;
  return width >= LONG_PORTRAIT_MIN_WIDTH_PX && ratio >= LONG_PORTRAIT_MIN_RATIO && !phoneScreen;
}
