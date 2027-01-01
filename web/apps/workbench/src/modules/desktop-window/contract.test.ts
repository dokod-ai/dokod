import assert from "node:assert/strict";
import { afterEach, it } from "node:test";

import {
  DEFAULT_MACOS_WINDOW_CONTROLS_H,
  DEFAULT_MACOS_WINDOW_CONTROLS_W,
  desktopWindowChromeBridge,
  resolveDesktopWindowControls,
} from "./contract.ts";

function shellWindow(value: unknown): void {
  (globalThis as { window?: unknown }).window = value;
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

function chrome(platform: string) {
  return { platform };
}

it("is absent in an ordinary browser", () => {
  assert.equal(desktopWindowChromeBridge(), null);
});

it("is absent when the shell exposes no window chrome", () => {
  shellWindow({ dokodDesktop: { browserPanel: {} } });
  assert.equal(desktopWindowChromeBridge(), null);
});

it("applies window chrome only to the macOS window the lights belong to", () => {
  shellWindow({ dokodDesktop: { windowChrome: chrome("darwin") } });
  assert.notEqual(desktopWindowChromeBridge(), null);
  shellWindow({ dokodDesktop: { windowChrome: chrome("win32") } });
  assert.equal(desktopWindowChromeBridge(), null);
});

it("ignores a bridge that cannot name its platform", () => {
  shellWindow({ dokodDesktop: { windowChrome: {} } });
  assert.equal(desktopWindowChromeBridge(), null);
});

it("falls back to macOS traffic-light clearance when windowControlsOverlay is inactive in a windowed shell", () => {
  assert.deepEqual(
    resolveDesktopWindowControls({
      overlayVisible: false,
      titlebarAreaRect: null,
      overlayPreviouslyVisible: false,
      bridgeFullscreen: null,
      documentFullscreen: false,
    }),
    {
      width: DEFAULT_MACOS_WINDOW_CONTROLS_W,
      height: DEFAULT_MACOS_WINDOW_CONTROLS_H,
      overlayObserved: false,
    },
  );
});

it("falls back when windowControlsOverlay is visible but reports an all-zero rect", () => {
  assert.deepEqual(
    resolveDesktopWindowControls({
      overlayVisible: true,
      titlebarAreaRect: { x: 0, y: 0, height: 0 },
      overlayPreviouslyVisible: false,
      bridgeFullscreen: null,
      documentFullscreen: false,
    }),
    {
      width: DEFAULT_MACOS_WINDOW_CONTROLS_W,
      height: DEFAULT_MACOS_WINDOW_CONTROLS_H,
      overlayObserved: false,
    },
  );
});

it("uses live overlay geometry in windowed mode and clears to zero when fullscreen hides it", () => {
  const windowed = resolveDesktopWindowControls({
    overlayVisible: true,
    titlebarAreaRect: { x: 80.4, y: 0, height: 32.2 },
    overlayPreviouslyVisible: false,
    bridgeFullscreen: null,
    documentFullscreen: false,
  });
  assert.deepEqual(windowed, { width: 80, height: 32, overlayObserved: true });

  const fullscreen = resolveDesktopWindowControls({
    overlayVisible: false,
    titlebarAreaRect: null,
    overlayPreviouslyVisible: windowed.overlayObserved,
    bridgeFullscreen: null,
    documentFullscreen: false,
  });
  assert.deepEqual(fullscreen, { width: 0, height: 0, overlayObserved: true });
});

it("clears traffic-light clearance when fullscreen is reported by the bridge or document", () => {
  assert.deepEqual(
    resolveDesktopWindowControls({
      overlayVisible: false,
      titlebarAreaRect: null,
      overlayPreviouslyVisible: false,
      bridgeFullscreen: true,
      documentFullscreen: false,
    }),
    { width: 0, height: 0, overlayObserved: false },
  );

  assert.deepEqual(
    resolveDesktopWindowControls({
      overlayVisible: false,
      titlebarAreaRect: null,
      overlayPreviouslyVisible: false,
      bridgeFullscreen: null,
      documentFullscreen: true,
    }),
    { width: 0, height: 0, overlayObserved: false },
  );
});
