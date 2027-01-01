import { contextBridge, ipcRenderer } from "electron";

import type { PixelRect } from "./layout.ts";

export interface BrowserToolbarState {
  readonly url: string;
  readonly title: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly secure: boolean;
}

/**
 * The toolbar is chrome, not a page: it holds no state of its own and can only
 * ask the main process to act on the browser surface that owns it. Every call
 * is answered by the surface the sender belongs to, so the same script serves a
 * standalone window and the embedded panel.
 */
contextBridge.exposeInMainWorld("browserToolbar", {
  initialState: (): Promise<BrowserToolbarState> => ipcRenderer.invoke("browser:state"),
  navigate: (input: string): Promise<boolean> => ipcRenderer.invoke("browser:navigate", input),
  back: (): Promise<void> => ipcRenderer.invoke("browser:back"),
  forward: (): Promise<void> => ipcRenderer.invoke("browser:forward"),
  reload: (): Promise<void> => ipcRenderer.invoke("browser:reload"),
  /** The page keeps the browsing; the system browser is for the user's own copy of a link. */
  openExternal: (): Promise<void> => ipcRenderer.invoke("browser:open-external"),
  copyUrl: (): Promise<void> => ipcRenderer.invoke("browser:copy-url"),
  /** Shows a native menu under `anchor` and answers with the id of the chosen item, or null. */
  openMenu: (menu: {
    readonly anchor: PixelRect;
    readonly items: readonly { readonly id: string; readonly label: string }[];
  }): Promise<string | null> => ipcRenderer.invoke("browser:show-menu", menu),
  /** Shows the import dialog for the browser's cookies and passwords. */
  openImportDialog: (): Promise<unknown> => ipcRenderer.invoke("browser:open-import"),
  /** Called with the language and what the toolbar says in it, at first and each time the user picks another. */
  onText: (listener: (lang: string, words: Readonly<Record<string, string>>) => void): void => {
    ipcRenderer.on("browser:toolbar-text", (_event, lang: string, words: Readonly<Record<string, string>>) =>
      listener(lang, words),
    );
  },
  onState: (listener: (state: BrowserToolbarState) => void): void => {
    ipcRenderer.on("browser:state-changed", (_event, state: BrowserToolbarState) =>
      listener(state),
    );
  },
});
