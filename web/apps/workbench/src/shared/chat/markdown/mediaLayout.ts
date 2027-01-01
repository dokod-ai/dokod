import type { CSSProperties } from "react";

export interface MediaDimensions {
  width: number;
  height: number;
}

export type ChatGalleryLayout = "two" | "three" | "grid";

const CHAT_IMAGE_MAX_WIDTH_PX = 640;
const CHAT_TWO_UP_MIN_ASPECT = 0.6;
const CHAT_TWO_UP_MAX_ASPECT = 2.4;
const CHAT_IMAGE_MAX_HEIGHT_CSS = "clamp(220px, 45vh, 360px)";
const CHAT_IMAGE_PORTRAIT_MAX_HEIGHT_CSS = "clamp(240px, 55vh, 480px)";
const CHAT_IMAGE_ACTIONS_MIN_WIDTH_PX = 160;
const CHAT_IMAGE_ACTIONS_MIN_HEIGHT_PX = 44;
const CHAT_IMAGE_ACTIONS_BESIDE_MAX_WIDTH_PX = 480;
const CHAT_IMAGE_PORTRAIT_MAX_HEIGHT_PX = 480;
export const CHAT_IMAGE_ASSUMED_SIZE: MediaDimensions = { width: 1600, height: 900 };
const CHAT_IMAGE_ULTRAWIDE_RATIO = 2.0;

const CHAT_COVER_MIN_CARD_WIDTH_PX = 320;
const CHAT_COVER_DEFAULT_HTML_WIDTH_PX = 540;
const CHAT_COVER_DEFAULT_WEB_WIDTH_PX = 480;
const CHAT_COVER_STANDARD_MAX_WIDTH_PX = 540;
const CHAT_COVER_ULTRAWIDE_MAX_WIDTH_PX = 680;
const CHAT_COVER_PORTRAIT_MAX_WIDTH_PX = 380;
const CHAT_COVER_MAX_HEIGHT_PX = 360;
const CHAT_COVER_DESKTOP_CAPTURE_MIN_WIDTH_PX = 800;
const CHAT_COVER_SCALED_DESKTOP_MIN_HEIGHT_PX = 1400;
const CHAT_COVER_SCALED_DESKTOP_MIN_WIDTH_PX = 480;

const CHAT_VIDEO_MIN_CARD_WIDTH_PX = 320;
const CHAT_VIDEO_DEFAULT_CARD_WIDTH_PX = 540;
const CHAT_VIDEO_MAX_HEIGHT_PX = 360;

export const CHAT_INLINE_BADGE_MAX_HEIGHT_PX = 48;

function chatWideCardMaxWidth(aspect: number): number {
  return aspect > CHAT_IMAGE_ULTRAWIDE_RATIO
    ? Math.min(
        CHAT_COVER_ULTRAWIDE_MAX_WIDTH_PX,
        Math.round(
          CHAT_COVER_STANDARD_MAX_WIDTH_PX +
            (aspect - CHAT_IMAGE_ULTRAWIDE_RATIO) * 100,
        ),
      )
    : CHAT_COVER_STANDARD_MAX_WIDTH_PX;
}

export function classifyChatCoverCardLayout(
  metrics: MediaDimensions | null,
  kind: "html" | "web",
): { cardWidth: number; coverAspect: string } {
  const defaultWidth =
    kind === "html" ? CHAT_COVER_DEFAULT_HTML_WIDTH_PX : CHAT_COVER_DEFAULT_WEB_WIDTH_PX;
  const defaultAspect = kind === "html" ? "16 / 9" : "16 / 10";
  if (!metrics || metrics.width <= 0 || metrics.height <= 0) {
    return { cardWidth: defaultWidth, coverAspect: defaultAspect };
  }
  const { width, height } = metrics;
  const aspect = width / height;

  const isScaledDesktopCapture =
    height >= CHAT_COVER_SCALED_DESKTOP_MIN_HEIGHT_PX &&
    width >= CHAT_COVER_SCALED_DESKTOP_MIN_WIDTH_PX;
  if (
    aspect < 0.85 &&
    (width >= CHAT_COVER_DESKTOP_CAPTURE_MIN_WIDTH_PX || isScaledDesktopCapture)
  ) {
    return { cardWidth: CHAT_COVER_DEFAULT_HTML_WIDTH_PX, coverAspect: "16 / 10" };
  }

  if (aspect < 0.85) {
    const clampedAspect = Math.max(0.65, aspect);
    const fitWidth = Math.min(width, Math.round(CHAT_COVER_MAX_HEIGHT_PX * clampedAspect));
    return {
      cardWidth: Math.max(
        CHAT_COVER_MIN_CARD_WIDTH_PX,
        Math.min(CHAT_COVER_PORTRAIT_MAX_WIDTH_PX, fitWidth),
      ),
      coverAspect: clampedAspect.toFixed(3),
    };
  }

  if (aspect < 1.15) {
    const fitWidth = Math.min(width, Math.round(CHAT_COVER_MAX_HEIGHT_PX * aspect));
    return {
      cardWidth: Math.max(CHAT_COVER_MIN_CARD_WIDTH_PX, Math.min(420, fitWidth)),
      coverAspect: aspect.toFixed(3),
    };
  }

  const clampedAspect = Math.min(2.2, aspect);
  const fitWidth = Math.min(width, Math.round(CHAT_COVER_MAX_HEIGHT_PX * clampedAspect));
  const maxWidth = chatWideCardMaxWidth(aspect);
  return {
    cardWidth: Math.max(CHAT_COVER_MIN_CARD_WIDTH_PX, Math.min(maxWidth, fitWidth)),
    coverAspect: clampedAspect.toFixed(3),
  };
}

export function classifyChatVideoCardWidth(metrics: MediaDimensions | null): number {
  if (!metrics || metrics.width <= 0 || metrics.height <= 0) {
    return CHAT_VIDEO_DEFAULT_CARD_WIDTH_PX;
  }
  return chatVideoCardWidth(metrics);
}

function chatVideoCardWidth({ width, height }: MediaDimensions): number {
  const aspect = width / height;
  const fitWidth = Math.min(width, Math.round((CHAT_VIDEO_MAX_HEIGHT_PX * width) / height));
  const maxWidth = chatWideCardMaxWidth(aspect);
  return Math.max(CHAT_VIDEO_MIN_CARD_WIDTH_PX, Math.min(maxWidth, fitWidth));
}

export function usesLongImageLayout(layout?: ChatGalleryLayout): boolean {
  return !layout || layout === "two";
}

/** Use the same frame before and after the image decodes when its dimensions are known. */
export function buildChatImageStyle(
  metrics: MediaDimensions | null,
  layout: ChatGalleryLayout | undefined,
  long = false,
): CSSProperties | undefined {
  if (!metrics || metrics.width <= 0 || metrics.height <= 0) {
    return undefined;
  }
  if (layout === "two") {
    if (long) return undefined;
    const clampedAspect = Math.min(
      CHAT_TWO_UP_MAX_ASPECT,
      Math.max(CHAT_TWO_UP_MIN_ASPECT, metrics.width / metrics.height),
    );
    return { ["--chat-gallery-tile-aspect" as string]: clampedAspect };
  }
  if (layout) {
    return undefined;
  }
  const { width, height } = metrics;
  const naturalWidth = Math.min(width, CHAT_IMAGE_MAX_WIDTH_PX);
  if (long) {
    return {
      width: `${naturalWidth}px`,
      maxWidth: "100%",
      height: CHAT_IMAGE_MAX_HEIGHT_CSS,
    };
  }
  const maxHeight =
    height > width ? CHAT_IMAGE_PORTRAIT_MAX_HEIGHT_CSS : CHAT_IMAGE_MAX_HEIGHT_CSS;
  return {
    width: `min(${naturalWidth}px, calc(${maxHeight} * ${width / height}))`,
    maxWidth: "100%",
    aspectRatio: `${width} / ${height}`,
    maxHeight,
  };
}

export function isSmallChatImage(metrics: MediaDimensions | null): boolean {
  if (!metrics || metrics.height <= 0) return false;
  const { width, height } = metrics;
  const shownWidth = Math.min(width, (CHAT_IMAGE_PORTRAIT_MAX_HEIGHT_PX * width) / height);
  return (
    shownWidth < CHAT_IMAGE_ACTIONS_MIN_WIDTH_PX ||
    (height < CHAT_IMAGE_ACTIONS_MIN_HEIGHT_PX && width < CHAT_IMAGE_ACTIONS_BESIDE_MAX_WIDTH_PX)
  );
}

export function buildChatVideoLoadingStyle(
  metrics: MediaDimensions | null,
  galleryTile: boolean,
): { cardStyle: CSSProperties; stageStyle: CSSProperties } | undefined {
  if (galleryTile) {
    return undefined;
  }
  const knownMetrics = metrics && metrics.width > 0 && metrics.height > 0 ? metrics : null;
  const { width, height } = knownMetrics ?? { width: 16, height: 9 };
  const cardWidth = knownMetrics ? chatVideoCardWidth(knownMetrics) : CHAT_VIDEO_DEFAULT_CARD_WIDTH_PX;
  return {
    cardStyle: {
      width: `${cardWidth}px`,
    },
    stageStyle: {
      aspectRatio: `${width} / ${height}`,
      ["--chat-video-natural-width" as string]: `${knownMetrics?.width ?? CHAT_VIDEO_DEFAULT_CARD_WIDTH_PX}px`,
      ["--chat-video-ratio" as string]: String(width / height),
    } as CSSProperties,
  };
}
