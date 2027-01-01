import { contextBridge, ipcRenderer } from "electron";

export interface BrowserImportSource {
  readonly id: string;
  readonly name: string;
  readonly detail: string;
}

export interface BrowserImportSelection {
  readonly sourceId: string;
  readonly cookies: boolean;
  readonly passwords: boolean;
}

export interface BrowserImportSummary {
  readonly ok: true;
  readonly browser: string;
  readonly cookies: number;
  readonly skippedCookies: number;
  readonly logins: number;
  readonly skippedLogins: number;
  readonly passwordStatus:
    | "none"
    | "saved"
    | "saved-with-backup"
    | "encryption-unavailable"
    | "store-unreadable"
    | "write-failed";
}

export type BrowserImportResult =
  | BrowserImportSummary
  | { readonly ok: false; readonly code: string };

/** The shell's import dialog: the words come from whoever opened it. */
contextBridge.exposeInMainWorld("browserImport", {
  sources: (): Promise<BrowserImportSource[]> => ipcRenderer.invoke("browser:import-sources"),
  run: (selection: BrowserImportSelection): Promise<BrowserImportResult> =>
    ipcRenderer.invoke("browser:import-data", selection),
  /** What the dialog says: the shell's words, or those of the workbench when it opened the dialog. */
  strings: (): Promise<Record<string, string>> => ipcRenderer.invoke("browser:import-strings"),
  /** Whether only the cookies of one website go to the cloud Browser, so there is nothing to choose. */
  onlyCookies: (): Promise<boolean> => ipcRenderer.invoke("browser:import-only-cookies"),
  close: (): Promise<void> => ipcRenderer.invoke("browser:close-import"),
  onShown: (listener: () => void): void => {
    ipcRenderer.on("browser-import:shown", () => listener());
  },
});
