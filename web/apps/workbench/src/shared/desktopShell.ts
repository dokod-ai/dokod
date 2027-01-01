import type { AuthorizationReturnTarget } from "@dokod/sdk";

/** Redirects to the current Apple silicon installer. Only the website's origin serves it. */
export const MAC_APP_DOWNLOAD_URL = "https://dokod.ai/download/mac";

/** The desktop shell's preload bridge; other fields belong to their own features. */
interface DesktopShellWindow {
  readonly dokodDesktop?: unknown;
}

/**
 * True when the workbench runs inside the dokod desktop shell. The shell opens
 * popups in the system browser and never returns a window handle, so callers
 * must not rely on `window.open`'s return value there.
 */
export function isDesktopShell(): boolean {
  return typeof window !== "undefined" && Boolean((window as DesktopShellWindow).dokodDesktop);
}

/**
 * True when the shell keeps a session this page signs in to. Older shells sign
 * in by themselves, so there an email code would sign in this page only.
 */
export function desktopKeepsPageSignIn(): boolean {
  const bridge = (window as DesktopShellWindow).dokodDesktop as { readonly pageSignIn?: unknown } | undefined;
  return bridge?.pageSignIn === true;
}

/**
 * Where the browser returns after an authorization started here: the dokod
 * Mac app when the shell declares it can take `dokod://open` back (`appLink`),
 * otherwise the web workbench. Older shells without `appLink` get the web
 * callback page, so it never shows a link nothing answers.
 */
export function desktopReturnTarget(): AuthorizationReturnTarget {
  if (typeof window === "undefined") return "";
  const bridge = (window as DesktopShellWindow).dokodDesktop as { readonly appLink?: unknown } | undefined;
  return bridge?.appLink === true ? "mac_app" : "";
}

/**
 * Deletes the page files the Mac app keeps on this computer; `false` means it could not. Null in
 * every ordinary browser and in clients that predate it.
 */
export function desktopCacheClear(): (() => Promise<boolean>) | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as DesktopShellWindow).dokodDesktop as
    | { readonly appCache?: { clear?(): Promise<boolean> } }
    | undefined;
  const cache = bridge?.appCache;
  if (typeof cache?.clear !== "function") return null;
  return () => cache.clear!().catch(() => false);
}

export type DesktopFileSaveResult = "saved" | "cancelled" | "failed";

export interface DesktopFileSave {
  /** Older shells never show a second dialog while one is open, and may never answer for a file at all. */
  readonly queuesSaves: boolean;
  save(url: string, fileName: string): Promise<DesktopFileSaveResult>;
}

/**
 * Opens Settings when the desktop menu asks. The shell owns Cmd+, / Ctrl+, and
 * this page never listens for those keys. Older shells and ordinary browsers
 * have no such call, so subscribing does nothing. Returns the unsubscribe function.
 */
export function onDesktopSettingsOpenRequested(listener: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const settings = ((window as DesktopShellWindow).dokodDesktop as {
    readonly settings?: { onOpenRequested?(listener: () => void): () => void };
  } | undefined)?.settings;
  if (typeof settings?.onOpenRequested !== "function") return () => undefined;
  return settings.onOpenRequested(listener);
}

/**
 * Asks where to keep the file at `url`, a web address or a Blob of this page, and streams it there. Null in every
 * ordinary browser and in shells that hand such a download to the system browser.
 */
export function desktopFileSave(): DesktopFileSave | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as DesktopShellWindow).dokodDesktop as
    | {
        readonly fileDownload?: {
          readonly queuesSaves?: boolean;
          save?(url: string, fileName: string): Promise<DesktopFileSaveResult>;
        };
      }
    | undefined;
  const files = bridge?.fileDownload;
  if (typeof files?.save !== "function") return null;
  return { queuesSaves: files.queuesSaves === true, save: (url, fileName) => files.save!(url, fileName) };
}
