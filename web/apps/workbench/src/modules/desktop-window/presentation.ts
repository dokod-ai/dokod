import { useEffect } from "react";

import { desktopWindowChromeBridge, resolveDesktopWindowControls } from "./contract";

/** What Chromium exposes when the window draws its own controls over the page. */
interface WindowControlsOverlay {
  readonly visible: boolean;
  getTitlebarAreaRect(): DOMRect;
  addEventListener(type: "geometrychange", listener: () => void): void;
  removeEventListener(type: "geometrychange", listener: () => void): void;
}

function controlsOverlay(): WindowControlsOverlay | undefined {
  return (navigator as Navigator & { windowControlsOverlay?: WindowControlsOverlay })
    .windowControlsOverlay;
}

/**
 * Marks the document while the workbench is drawn in a desktop window and
 * publishes how much room the window's own controls take. That strip belongs to
 * the window, not to the layout: it holds the controls and stays draggable
 * above anything the page paints, so the page only keeps its first row clear of
 * it instead of reserving a row underneath. Both numbers come from the window
 * overlay when available and fall back to macOS traffic-light clearance when
 * the shell draws lights without an active overlay, while a browser, a
 * fullscreen window, or another platform pays nothing.
 */
export function useDesktopWindowChrome(): void {
  useEffect(() => {
    const bridge = desktopWindowChromeBridge();
    if (!bridge) return undefined;
    const root = document.documentElement;
    root.dataset.desktopWindow = "true";

    let active = true;
    let bridgeFullscreen: boolean | null = null;
    let overlayPreviouslyVisible = false;

    const overlay = controlsOverlay();
    const fullscreenMedia =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(display-mode: fullscreen)")
        : null;

    const publishControls = (): void => {
      if (!active) return;
      const overlayVisible = Boolean(overlay?.visible);
      const insets = resolveDesktopWindowControls({
        overlayVisible,
        titlebarAreaRect: overlayVisible ? overlay!.getTitlebarAreaRect() : null,
        overlayPreviouslyVisible,
        bridgeFullscreen,
        documentFullscreen:
          Boolean(document.fullscreenElement) || Boolean(fullscreenMedia?.matches),
      });
      overlayPreviouslyVisible = insets.overlayObserved;
      root.style.setProperty("--dokod-window-controls-w", `${insets.width}px`);
      root.style.setProperty("--dokod-window-controls-h", `${insets.height}px`);
    };

    publishControls();
    overlay?.addEventListener("geometrychange", publishControls);
    document.addEventListener("fullscreenchange", publishControls);
    fullscreenMedia?.addEventListener?.("change", publishControls);

    let unsubscribeBridge: (() => void) | undefined;
    if (typeof bridge.state === "function") {
      void bridge
        .state()
        .then((state) => {
          if (!active || typeof state?.fullscreen !== "boolean") return;
          bridgeFullscreen = state.fullscreen;
          publishControls();
        })
        .catch(() => {});
    }
    if (typeof bridge.onState === "function") {
      unsubscribeBridge = bridge.onState((state) => {
        if (!active || typeof state?.fullscreen !== "boolean") return;
        bridgeFullscreen = state.fullscreen;
        publishControls();
      });
    }

    return () => {
      active = false;
      unsubscribeBridge?.();
      overlay?.removeEventListener("geometrychange", publishControls);
      document.removeEventListener("fullscreenchange", publishControls);
      fullscreenMedia?.removeEventListener?.("change", publishControls);
      delete root.dataset.desktopWindow;
      root.style.removeProperty("--dokod-window-controls-w");
      root.style.removeProperty("--dokod-window-controls-h");
    };
  }, []);
}
