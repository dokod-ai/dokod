import {
  getActiveDocumentPictureInPictureWindow,
  getDocumentPictureInPictureApi,
  isElementInDocumentPictureInPicture,
  type DocumentPictureInPictureEnterEvent,
} from "./documentPictureInPicture.ts";

export interface PauseableMediaElementLike {
  readonly paused: boolean;
  pause(): void;
  addEventListener(
    type: "play" | "leavepictureinpicture",
    listener: () => void,
  ): void;
  removeEventListener(
    type: "play" | "leavepictureinpicture",
    listener: () => void,
  ): void;
}

export function isActivePictureInPicture(
  element: PauseableMediaElementLike,
): boolean {
  if (
    typeof document !== "undefined" &&
    document.pictureInPictureElement === (element as unknown as Element)
  ) {
    return true;
  }
  if (
    "webkitPresentationMode" in (element as object) &&
    (element as { webkitPresentationMode?: string }).webkitPresentationMode ===
      "picture-in-picture"
  ) {
    return true;
  }
  return isElementInDocumentPictureInPicture(element);
}

export function isActiveFullscreen(
  element: PauseableMediaElementLike,
): boolean {
  if (typeof document === "undefined") return false;
  const doc = document as Document & {
    webkitFullscreenElement?: Element | null;
  };
  const fullscreenEl =
    doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
  if (!fullscreenEl) return false;
  let current: Node | null = element as unknown as Node;
  while (current) {
    if (
      fullscreenEl === current ||
      (typeof fullscreenEl.contains === "function" &&
        fullscreenEl.contains(current))
    ) {
      return true;
    }
    const root: Node | null =
      typeof current.getRootNode === "function" ? current.getRootNode() : null;
    if (root && "host" in root && (root as ShadowRoot).host instanceof Node) {
      current = (root as ShadowRoot).host;
      continue;
    }
    break;
  }
  return false;
}

/**
 * Pauses a playing media element unless it is currently active in
 * Picture-in-Picture or fullscreen mode.
 */
export function pauseMediaElementIfNotPictureInPicture(
  element: PauseableMediaElementLike,
): void {
  if (
    !element.paused &&
    !isActivePictureInPicture(element) &&
    !isActiveFullscreen(element)
  ) {
    element.pause();
  }
}

/**
 * Pauses a media element immediately while hidden (unless actively playing in
 * Picture-in-Picture or fullscreen) and guards against deferred or external
 * `play` events resuming background playback while `visible` is false.
 */
export function attachHiddenMediaPauseGuard(
  element: PauseableMediaElementLike | null,
  visible: boolean,
): (() => void) | undefined {
  if (visible || !element) return undefined;
  let disposed = false;
  let watchedPipWindow: Window | null = null;

  const pauseIfPlaying = () => {
    if (disposed) return;
    pauseMediaElementIfNotPictureInPicture(element);
  };

  const handleDocumentPipPageHide = () => {
    // Re-check after pagehide finishes returning the element to the opener
    // document and clearing `documentPictureInPicture.window`.
    pauseIfPlaying();
    if (typeof queueMicrotask === "function") {
      queueMicrotask(pauseIfPlaying);
    }
  };

  const watchDocumentPipWindow = (pipWin: Window | null) => {
    if (watchedPipWindow === pipWin) return;
    watchedPipWindow?.removeEventListener("pagehide", handleDocumentPipPageHide);
    watchedPipWindow = pipWin && !pipWin.closed ? pipWin : null;
    watchedPipWindow?.addEventListener("pagehide", handleDocumentPipPageHide);
  };

  const handleDocumentPipEnter = (event: DocumentPictureInPictureEnterEvent) => {
    watchDocumentPipWindow(
      event.window ?? getActiveDocumentPictureInPictureWindow(),
    );
  };

  pauseIfPlaying();
  element.addEventListener("play", pauseIfPlaying);
  element.addEventListener("leavepictureinpicture", pauseIfPlaying);
  const doc = typeof document !== "undefined" ? document : null;
  doc?.addEventListener("fullscreenchange", pauseIfPlaying);
  doc?.addEventListener("webkitfullscreenchange", pauseIfPlaying);
  const docPip = getDocumentPictureInPictureApi();
  watchDocumentPipWindow(getActiveDocumentPictureInPictureWindow());
  docPip?.addEventListener?.("enter", handleDocumentPipEnter);

  return () => {
    disposed = true;
    element.removeEventListener("play", pauseIfPlaying);
    element.removeEventListener("leavepictureinpicture", pauseIfPlaying);
    doc?.removeEventListener("fullscreenchange", pauseIfPlaying);
    doc?.removeEventListener("webkitfullscreenchange", pauseIfPlaying);
    watchDocumentPipWindow(null);
    docPip?.removeEventListener?.("enter", handleDocumentPipEnter);
  };
}
