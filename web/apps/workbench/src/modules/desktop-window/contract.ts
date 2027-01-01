/**
 * The window the workbench is drawn in. A desktop window draws its own controls
 * over the page, so the page has to keep its first row clear of them; every
 * other host shows nothing.
 */
export const DEFAULT_MACOS_WINDOW_CONTROLS_W = 78;
export const DEFAULT_MACOS_WINDOW_CONTROLS_H = 30;

export interface DesktopWindowChromeState {
  readonly fullscreen: boolean;
}

export interface DesktopWindowChromeBridge {
  readonly platform: string;
  state?(): Promise<DesktopWindowChromeState>;
  onState?(listener: (state: DesktopWindowChromeState) => void): () => void;
  /** The user closed the window. The shell only hides it, so the page goes on. */
  onClose?(listener: () => void): () => void;
}

export interface DesktopWindowControlsRect {
  readonly x: number;
  readonly y: number;
  readonly height: number;
}

export interface DesktopWindowControlsInsets {
  readonly width: number;
  readonly height: number;
  readonly overlayObserved: boolean;
}

/** The shell's preload object also carries the browser panel; only this field is ours. */
interface DesktopShellWindow {
  readonly dokodDesktop?: { readonly windowChrome?: DesktopWindowChromeBridge };
}

/**
 * Absent in every ordinary browser, and only meaningful where the shell draws
 * real window controls: the room they take is the window's to report, so a
 * shell without them (or another platform) gets none reserved.
 */
export function desktopWindowChromeBridge(): DesktopWindowChromeBridge | null {
  const bridge = (globalThis.window as DesktopShellWindow | undefined)?.dokodDesktop?.windowChrome;
  if (!bridge || typeof bridge.platform !== "string") return null;
  if (bridge.platform !== "darwin") return null;
  return bridge;
}

/**
 * Computes the traffic-light clearance for a macOS desktop window.
 *
 * Uses live `windowControlsOverlay` geometry when the shell reports it, clears
 * the strip to zero in fullscreen, and falls back to the standard macOS
 * traffic-light inset when a non-fullscreen desktop shell does not expose a
 * live overlay rect (or returns an all-zero rect before first geometry sync).
 */
export function resolveDesktopWindowControls({
  overlayVisible,
  titlebarAreaRect,
  overlayPreviouslyVisible,
  bridgeFullscreen,
  documentFullscreen,
}: {
  readonly overlayVisible: boolean;
  readonly titlebarAreaRect: DesktopWindowControlsRect | null;
  readonly overlayPreviouslyVisible: boolean;
  readonly bridgeFullscreen: boolean | null;
  readonly documentFullscreen: boolean;
}): DesktopWindowControlsInsets {
  if (bridgeFullscreen === true) {
    return { width: 0, height: 0, overlayObserved: overlayPreviouslyVisible };
  }

  if (overlayVisible) {
    const width = titlebarAreaRect ? Math.round(titlebarAreaRect.x) : 0;
    const height = titlebarAreaRect ? Math.round(titlebarAreaRect.y + titlebarAreaRect.height) : 0;
    if (height > 0) {
      return {
        width: width > 0 ? width : DEFAULT_MACOS_WINDOW_CONTROLS_W,
        height,
        overlayObserved: true,
      };
    }
    return {
      width: width > 0 ? width : DEFAULT_MACOS_WINDOW_CONTROLS_W,
      height: DEFAULT_MACOS_WINDOW_CONTROLS_H,
      overlayObserved: overlayPreviouslyVisible,
    };
  }

  if (overlayPreviouslyVisible || documentFullscreen) {
    return { width: 0, height: 0, overlayObserved: overlayPreviouslyVisible };
  }

  return {
    width: DEFAULT_MACOS_WINDOW_CONTROLS_W,
    height: DEFAULT_MACOS_WINDOW_CONTROLS_H,
    overlayObserved: false,
  };
}
