import {
  ipcMain,
  systemPreferences,
  type BrowserWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents,
} from "electron";

import type { VoiceInputInstaller, VoiceInputState } from "./install.ts";
import { readVoiceInputFile } from "./read.ts";
import {
  createPanelKeyFilter,
  parseVoiceInputShortcuts,
  type PanelKeyInput,
  type VoiceInputShortcutMessage,
  type VoiceInputShortcuts,
} from "./shortcut.ts";

export interface VoiceInputIpcOptions {
  readonly window: () => BrowserWindow | null;
  /**
   * Resolves once the installer has looked at what is on disk. Every request waits for it:
   * that look clears what an interrupted download left behind, which must not happen under a
   * new download, and a catalog read before it would show installed packages as missing.
   */
  readonly installer: Promise<VoiceInputInstaller>;
  readonly origin: string;
  readonly askForMicrophone?: () => Promise<boolean>;
}

export function sendVoiceInputState(window: BrowserWindow | null, state: VoiceInputState): void {
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return;
  window.webContents.send("voice-input:state", state);
}

/**
 * Only the workbench main frame may download a model package, read the
 * installed files or open the microphone. Browser panels, popups and embedded
 * frames share the machine but not this window, so they get the same answer as
 * an unauthorized caller.
 */
function isWorkbench(event: IpcMainEvent | IpcMainInvokeEvent, window: BrowserWindow | null, origin: string): boolean {
  if (!window || event.sender !== window.webContents) return false;
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame) return false;
  try {
    return new URL(frame.url).origin === origin;
  } catch {
    return false;
  }
}

async function requestMicrophone(): Promise<boolean> {
  if (process.platform !== "darwin") return true;
  try {
    return await systemPreferences.askForMediaAccess("microphone");
  } catch {
    return false;
  }
}

/** What the rest of the shell hands to voice input: the browser panel's keys and the window's focus. */
export interface VoiceInputShortcutRelay {
  /** Called with every key press in the browser panel, before the site sees it. */
  panelKey(event: { preventDefault(): void }, input: PanelKeyInput): void;
  /** The window lost focus; an Option held in the panel can no longer be followed. */
  windowBlurred(): void;
}

function sendShortcut(window: BrowserWindow, message: VoiceInputShortcutMessage): void {
  if (window.isDestroyed() || window.webContents.isDestroyed()) return;
  window.webContents.send("voice-input:shortcut", message);
}

export function registerVoiceInputIpc(options: VoiceInputIpcOptions): VoiceInputShortcutRelay {
  const { window, installer, origin, askForMicrophone = requestMicrophone } = options;

  // The caller is checked first: its frame may be gone by the time the installer is ready.
  ipcMain.handle("voice-input:catalog", async (event) => {
    if (!isWorkbench(event, window(), origin)) return { code: "PERMISSION_DENIED" };
    return { code: "OK", data: (await installer).catalog() };
  });

  ipcMain.handle("voice-input:state", async (event, packageId: unknown) => {
    if (!isWorkbench(event, window(), origin)) return { code: "PERMISSION_DENIED" };
    return { code: "OK", data: (await installer).state(typeof packageId === "string" ? packageId : null) };
  });

  ipcMain.handle("voice-input:prepare", async (event, packageId: unknown) => {
    if (!isWorkbench(event, window(), origin)) return { code: "PERMISSION_DENIED" };
    const ready = await installer;
    if (typeof packageId !== "string" || !ready.catalog().some((pkg) => pkg.id === packageId)) {
      return { code: "FAILED_PRECONDITION", errmsg: "Unknown voice input package" };
    }
    try {
      return { code: "OK", data: await ready.prepare(packageId) };
    } catch {
      // The failure can carry a URL and a filesystem path; the page needs neither.
      return { code: "UNAVAILABLE", errmsg: "Cannot download the voice input model. Check the connection and try again." };
    }
  });

  ipcMain.handle("voice-input:remove-package", async (event, packageId: unknown) => {
    if (!isWorkbench(event, window(), origin)) return { code: "PERMISSION_DENIED" };
    if (typeof packageId !== "string") return { code: "INVALID_ARGUMENT" };
    const ready = await installer;
    try {
      const data = await ready.removePackage(packageId);
      return data ? { code: "OK", data } : { code: "ABORTED" };
    } catch {
      return { code: "UNAVAILABLE", data: ready.state(packageId) };
    }
  });

  // The page reads the runtime and the package through here rather than over
  // its own origin: answering on the workbench's scheme would mean taking over
  // every request the page makes, and the shell cannot pass those on with the
  // headers the page's server checks.
  ipcMain.handle("voice-input:read", async (event, path: unknown, offset: unknown) => {
    if (!isWorkbench(event, window(), origin)) return { code: "PERMISSION_DENIED" };
    return readVoiceInputFile(await installer, path, offset);
  });

  ipcMain.handle("voice-input:microphone", async (event) => {
    if (!isWorkbench(event, window(), origin)) return { code: "PERMISSION_DENIED" };
    return { code: "OK", data: { granted: await askForMicrophone() } };
  });

  // The keys belong to the document that sent them. Until a new document sends its own, the
  // panel keeps every key: a page that never asks for them gets none taken from the site.
  let shortcuts: { readonly contents: WebContents; readonly value: VoiceInputShortcuts } | null = null;
  const watched = new WeakSet<WebContents>();
  const forget = (contents: WebContents): void => {
    if (shortcuts?.contents === contents) shortcuts = null;
  };
  ipcMain.on("voice-input:shortcuts", (event, input: unknown) => {
    if (!isWorkbench(event, window(), origin)) return;
    const contents = event.sender;
    const value = parseVoiceInputShortcuts(input);
    shortcuts = value ? { contents, value } : null;
    if (!value || watched.has(contents)) return;
    watched.add(contents);
    // Only a document that really replaced this one: a navigation the shell refuses, or one
    // within the page, leaves the sender in place.
    contents.on("did-navigate", () => forget(contents));
    contents.on("render-process-gone", () => forget(contents));
  });

  ipcMain.on("voice-input:focus", (event) => {
    const target = window();
    if (!target || !isWorkbench(event, target, origin)) return;
    target.webContents.focus();
  });

  const filter = createPanelKeyFilter();
  return {
    panelKey(event, input) {
      const target = window();
      const current = target && shortcuts?.contents === target.webContents ? shortcuts.value : null;
      const { message, consume } = filter(input, current);
      if (consume) event.preventDefault();
      // The page moves the keyboard to the composer once it has one to talk into.
      if (message && target) sendShortcut(target, message);
    },
    windowBlurred() {
      const target = window();
      if (target && shortcuts?.contents === target.webContents) sendShortcut(target, { type: "blur" });
    },
  };
}
