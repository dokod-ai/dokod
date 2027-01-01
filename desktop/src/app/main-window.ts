import { BrowserWindow, screen, type WebPreferences } from "electron";
import { fileURLToPath } from "node:url";

import { resolveAppUrl } from "./app-url.ts";
import {
  clampBounds,
  loadWindowState,
  saveWindowState,
  type WindowBounds,
} from "./window-state.ts";

const resolvedAppUrl = resolveAppUrl(process.env.DOKOD_APP_URL);

export const appUrl = resolvedAppUrl.href;
export const appOrigin = resolvedAppUrl.origin;

export const documentPartition = "persist:dokod-desktop";

export function webPreferences(): WebPreferences {
  return {
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    partition: documentPartition,
  };
}

const preloadScript = fileURLToPath(new URL("./preload.cjs", import.meta.url));

/**
 * Only the workbench document gets the panel bridge. Popups are third-party
 * pages that share this partition, so they keep the plain preferences: a
 * checkout page has no business knowing the shell is there.
 */
export function documentWebPreferences(): WebPreferences {
  return { ...webPreferences(), preload: preloadScript };
}

function debounce(action: () => void, delay: number): () => void {
  let timer: NodeJS.Timeout | undefined;
  return () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(action, delay);
  };
}

export interface MainWindowOptions {
  readonly stateFile: string;
  /** True only while the app is really quitting; a plain close hides instead. */
  readonly quitting: () => boolean;
}

export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const visible = screen.getAllDisplays().map((display) => display.workArea);
  const { background, ...saved } = loadWindowState(options.stateFile);
  const bounds: WindowBounds = clampBounds(saved, visible);

  const window = new BrowserWindow({
    ...bounds,
    // The window is on screen before the page has drawn anything; this is what it shows until then.
    backgroundColor: background,
    // The window keeps a title bar strip for its own controls and the page draws
    // everything else, so the lights sit in the top row instead of in a strip the
    // workbench reserves above it.
    ...(process.platform === "darwin"
      ? {
          titleBarStyle: "hidden" as const,
          titleBarOverlay: { height: 30 },
          trafficLightPosition: { x: 16, y: 9 },
        }
      : {}),
    minWidth: 800,
    minHeight: 600,
    show: false,
    webPreferences: documentWebPreferences(),
  });

  const contents = window.webContents;
  // Suppress the legacy top control banner on older/production workbench builds
  // because the shell now renders the native blue glow + bottom floating pill.
  contents.on("did-finish-load", () => {
    try {
      if (new URL(contents.getURL()).origin !== appOrigin) return;
    } catch {
      return;
    }
    void contents
      .insertCSS('[data-slot="desktop-browser-control-banner"] { display: none !important; }', {
        cssOrigin: "user",
      })
      .catch(() => {});
  });

  // The page reports its colour to the window (`boot:ready`), which carries it
  // from then on, so one save keeps where the window is and what it looks like.
  const save = (): void =>
    saveWindowState(options.stateFile, { ...window.getBounds(), background: window.getBackgroundColor() });
  const persist = debounce(save, 400);
  window.on("moved", persist);
  window.on("resized", persist);

  window.on("close", (event) => {
    // The debounced save may still be pending; closing is the last chance.
    save();
    if (options.quitting()) return;
    event.preventDefault();
    window.hide();
    contents.send("window:closed");
  });

  window.once("ready-to-show", () => window.show());
  void window.loadURL(appUrl);

  return window;
}
