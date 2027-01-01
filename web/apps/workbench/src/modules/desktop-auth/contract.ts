/** The host revokes the shared session and removes it from local storage.
 * Preload must reject with a user-facing Error.message, without IPC details.
 */
export interface DesktopAuthBridge {
  logout(): Promise<void>;
}

interface DesktopShellWindow {
  readonly dokodDesktop?: { readonly auth?: DesktopAuthBridge };
}

export function desktopAuthBridge(): DesktopAuthBridge | null {
  const auth = (globalThis.window as DesktopShellWindow | undefined)?.dokodDesktop?.auth;
  return typeof auth?.logout === "function" ? auth : null;
}
