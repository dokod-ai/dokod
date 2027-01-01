import { useEffect, useState } from "react";
import { preloadChatImageUrl } from "./imagePreloadCache";

/** Pointers crossing an image while the page scrolls must not start a download. */
export const LIGHTBOX_ORIGINAL_DWELL_MS = 150;
/** A hover may not lead to a click, so larger originals wait for the lightbox. */
export const MAX_LIGHTBOX_ORIGINAL_BYTES = 10 * 1024 * 1024;

export interface LightboxImage {
  /** The original, which the lightbox shows after the preview. */
  readonly url?: string;
  readonly previewUrl?: string;
  readonly sizeBytes?: string;
}

/**
 * Loads the original of a hovered image, after its preview, before the lightbox
 * asks for it. Leaving cancels it; opening the image leaves the download running
 * for the lightbox.
 */
export function createLightboxOriginalPreload() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;

  const open = () => {
    clearTimeout(timer);
    controller = undefined;
  };
  const leave = () => {
    controller?.abort();
    open();
  };
  const hover = ({ url, previewUrl, sizeBytes }: LightboxImage) => {
    leave();
    const bytes = Number(sizeBytes);
    // Without a separate preview the page already shows the original.
    if (!url || !previewUrl || previewUrl === url) return;
    if (!(bytes > 0 && bytes <= MAX_LIGHTBOX_ORIGINAL_BYTES)) return;
    const { signal } = (controller = new AbortController());
    timer = setTimeout(() => {
      void preloadChatImageUrl(previewUrl, { priority: "intent", signal }).then(() =>
        preloadChatImageUrl(url, { priority: "intent", signal }),
      );
    }, LIGHTBOX_ORIGINAL_DWELL_MS);
  };
  return { hover, leave, open };
}

export function useLightboxOriginalPreload() {
  const [preload] = useState(createLightboxOriginalPreload);
  useEffect(() => preload.leave, [preload]);
  return preload;
}
