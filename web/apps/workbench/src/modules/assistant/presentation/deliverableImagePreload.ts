import {
  preloadChatImageUrl,
  type ImagePreloadPriority,
} from "../../../shared/chat/imagePreloadCache";
import { isLongImage } from "../../../shared/chat/longImage";

export interface DeliverableImage {
  readonly url?: string;
  readonly previewUrl?: string;
  readonly topPreviewUrl?: string;
  readonly width?: number;
  readonly height?: number;
  readonly fileName?: string;
  readonly mimeType?: string;
}

export function isLongDeliverableImage(
  image: Pick<DeliverableImage, "width" | "height" | "fileName" | "mimeType">,
): boolean {
  const { width = 0, height = 0 } = image;
  return isLongImage({ width, height }, image.fileName, image.mimeType);
}

/**
 * Preloads the URL a deliverable shows first. A screenshot is always cropped from
 * the top; a thumbnail is only when the image is long, and its hover card then
 * shows the whole image, which follows at idle priority.
 * Returns false when the image has no URL yet.
 */
export function preloadDeliverableImage(
  image: DeliverableImage | null | undefined,
  options: {
    readonly shownAs: "thumbnail" | "screenshot";
    readonly attachmentId?: string;
    readonly priority: ImagePreloadPriority;
    readonly signal: AbortSignal;
  },
): boolean {
  const { shownAs, attachmentId, priority, signal } = options;
  const wholeUrl = image?.previewUrl || image?.url;
  if (!image || !wholeUrl) return false;
  const topUrl =
    shownAs === "screenshot" || isLongDeliverableImage(image) ? image.topPreviewUrl : undefined;
  if (topUrl) {
    // The size of the top must not be recorded as the size of the whole image.
    void preloadChatImageUrl(topUrl, { priority, signal });
    if (shownAs === "screenshot") return true;
  }
  void preloadChatImageUrl(wholeUrl, {
    ...(attachmentId ? { artifactKey: `dokod:${attachmentId}` } : {}),
    priority: topUrl ? "idle" : priority,
    signal,
  });
  return true;
}
