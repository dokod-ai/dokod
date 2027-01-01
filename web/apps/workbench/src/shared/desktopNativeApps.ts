/**
 * The desktop shell's way past the browser: it opens a link in the installed
 * app it belongs to. The page only passes the web address; which links have an
 * app is the shell's to decide, so a link this page has never heard of simply
 * answers `false`.
 */
export interface DesktopNativeAppsBridge {
  canOpen(url: string): Promise<boolean>;
  /** Needs a click. `false` means no app took the link. */
  open(url: string): Promise<boolean>;
}

interface DesktopShellWindow {
  readonly dokodDesktop?: { readonly nativeApps?: DesktopNativeAppsBridge };
}

/** Absent in every ordinary browser and in desktop clients that predate it. */
export function desktopNativeAppsBridge(): DesktopNativeAppsBridge | null {
  const bridge = (globalThis.window as DesktopShellWindow | undefined)?.dokodDesktop?.nativeApps;
  if (!bridge || typeof bridge.canOpen !== "function" || typeof bridge.open !== "function") return null;
  return bridge;
}

/** Whether an installed app can take `url`; any failure to find out is a no. */
export async function canOpenInNativeApp(url: string): Promise<boolean> {
  try {
    return (await desktopNativeAppsBridge()?.canOpen(url)) === true;
  } catch {
    return false;
  }
}

/**
 * Opens `url` in its installed app, or runs `openInBrowser` when none takes it.
 * Without the bridge the fallback runs inside the click, where browsers still
 * allow a new tab.
 */
export function openInNativeAppOr(url: string, openInBrowser: () => void): void {
  const bridge = desktopNativeAppsBridge();
  if (!bridge) {
    openInBrowser();
    return;
  }
  void bridge.open(url).catch(() => false).then(opened => {
    if (!opened) openInBrowser();
  });
}
