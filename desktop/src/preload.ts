import { contextBridge, ipcRenderer } from "electron";

import type { FileDownloadResult } from "./app/file-download.ts";
import { unreachableText } from "./app/i18n/unreachable.ts";
import type { UpdateState } from "./app/updater/updater.ts";
import type { TerminalRequest } from "./computer/agent-terminal.ts";
import type { RunFileReply, RunFileRequest } from "./computer/run-files.ts";
import type { VoiceInputState } from "./voice-input/install.ts";
import type { VoiceInputShortcutMessage } from "./voice-input/shortcut.ts";

export interface BrowserPanelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BrowserPanelMenuCommand {
  readonly id: string;
  readonly label: string;
  readonly enabled?: boolean;
  readonly separatorBefore?: boolean;
}

export interface BrowserPanelState {
  readonly url: string;
  readonly title: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly secure: boolean;
  readonly loading?: boolean;
}

/**
 * The workbench draws the controls and places the panel. The shell owns
 * the native browser view and reports its navigation state.
 */
const browserPanel = {
  setBounds(rect: BrowserPanelRect): void {
    ipcRenderer.send("browser-panel:bounds", rect);
  },
  setVisible(visible: boolean): void {
    ipcRenderer.send("browser-panel:visible", visible);
  },
  /** The page has a dialog open; the native view would paint above it. Resolves once applied. */
  setCovered: (covered: boolean): Promise<void> => ipcRenderer.invoke("browser-panel:covered", covered),
  /** A JPEG of the page on screen, which the workbench shows in its place while covered. */
  snapshot: (): Promise<Uint8Array | null> => ipcRenderer.invoke("browser-panel:snapshot"),
  openImport(strings: Record<string, string>): Promise<unknown> {
    return ipcRenderer.invoke("browser:open-import", strings);
  },
  /** Whether the user has ever imported into the browser of this computer. */
  hasImported: (): Promise<boolean> => ipcRenderer.invoke("browser-panel:has-imported"),
  onImported(listener: () => void): () => void {
    const handle = (): void => listener();
    ipcRenderer.on("browser-panel:imported", handle);
    return () => ipcRenderer.removeListener("browser-panel:imported", handle);
  },
  /** The browser of this Mac that has cookies of the website, and the domain that they are under. */
  signInSource: (url: string): Promise<{ readonly browser: string; readonly site: string } | null> =>
    ipcRenderer.invoke("browser-panel:sign-in-source", url),
  /**
   * Opens the import dialog for a tab in which an Agent asked the user to sign in. With a
   * `cloudRequestId` the cookies go to that tab of the cloud Browser. False when they closed it.
   */
  importSignIn: async (
    strings: Record<string, string>,
    tab: { readonly tabId: string; readonly url: string; readonly cloudRequestId?: string },
  ): Promise<boolean> => (await userAction("browser-panel:import-sign-in", strings, tab)) === true,
  showMenu(
    commands: readonly BrowserPanelMenuCommand[],
    anchor: BrowserPanelRect | null,
  ): Promise<string | null> {
    return ipcRenderer.invoke("browser:show-menu", { items: commands, anchor });
  },
  onOpenRequested(listener: () => void): () => void {
    const handle = (): void => listener();
    ipcRenderer.on("browser-panel:open-requested", handle);
    return () => ipcRenderer.removeListener("browser-panel:open-requested", handle);
  },
  state: (): Promise<BrowserPanelState> => ipcRenderer.invoke("browser:state"),
  navigate: (input: string): Promise<boolean> => ipcRenderer.invoke("browser:navigate", input),
  back: (): Promise<void> => ipcRenderer.invoke("browser:back"),
  forward: (): Promise<void> => ipcRenderer.invoke("browser:forward"),
  reload: (): Promise<void> => ipcRenderer.invoke("browser:reload"),
  stop: (): Promise<void> => ipcRenderer.invoke("browser:stop"),
  openExternal: (): Promise<void> => ipcRenderer.invoke("browser:open-external"),
  copyUrl: (): Promise<void> => ipcRenderer.invoke("browser:copy-url"),
  onFocusAddress(listener: () => void): () => void {
    const handle = (): void => listener();
    ipcRenderer.on("browser-panel:focus-address", handle);
    return () => ipcRenderer.removeListener("browser-panel:focus-address", handle);
  },
  /** The shell handles the tab keys of a page itself while nobody listens here. */
  onTabShortcut(listener: (event: unknown) => void): () => void {
    const handle = (_event: unknown, shortcut: unknown): void => listener(shortcut);
    const report = (): void =>
      ipcRenderer.send("browser-panel:takes-tab-shortcuts", ipcRenderer.listenerCount("browser-panel:tab-shortcut") > 0);
    ipcRenderer.on("browser-panel:tab-shortcut", handle);
    report();
    return () => {
      ipcRenderer.removeListener("browser-panel:tab-shortcut", handle);
      report();
    };
  },
  onState(listener: (state: BrowserPanelState) => void): () => void {
    const handle = (_event: unknown, state: BrowserPanelState): void => listener(state);
    ipcRenderer.on("browser-panel:state", handle);
    return () => ipcRenderer.removeListener("browser-panel:state", handle);
  },
  tabsState: (): Promise<unknown> => ipcRenderer.invoke("browser-panel:tabs-state"),
  tabThumbnails: (options?: {
    readonly tabIds?: readonly string[];
    readonly refresh?: boolean;
  }): Promise<Record<string, string>> => ipcRenderer.invoke("browser-panel:tab-thumbnails", options),
  newTab: (url?: string): Promise<string | null> => ipcRenderer.invoke("browser-panel:new-tab", url),
  openDeliveredPage: (page: { readonly url: string; readonly proxyId: string; readonly domains: readonly string[] }): Promise<unknown> =>
    userAction("browser-panel:open-delivered-page", page),
  selectTab: (tabId: string, options?: { readonly focus?: boolean }): Promise<boolean> =>
    ipcRenderer.invoke("browser-panel:select-tab", tabId, options?.focus === true),
  closeTab: (tabId: string, options?: { readonly unlessAgent?: boolean }): Promise<boolean> =>
    ipcRenderer.invoke("browser-panel:close-tab", tabId, options?.unlessAgent === true),
  closeOtherTabs: (tabId: string): Promise<number> => ipcRenderer.invoke("browser-panel:close-other-tabs", tabId),
  closeTabsToRight: (tabId: string): Promise<number> => ipcRenderer.invoke("browser-panel:close-tabs-to-right", tabId),
  reopenClosedTab: (): Promise<string | null> => ipcRenderer.invoke("browser-panel:reopen-closed-tab"),
  reorderTabs: (orderedTabIds: readonly string[]): Promise<boolean> =>
    ipcRenderer.invoke("browser-panel:reorder-tabs", orderedTabIds),
  reloadTab: (tabId: string): Promise<boolean> => ipcRenderer.invoke("browser-panel:reload-tab", tabId),
  copyTabUrl: (tabId: string): Promise<boolean> => ipcRenderer.invoke("browser-panel:copy-tab-url", tabId),
  /** The downloads of the user, with those that have ended until they are dismissed. */
  downloads: (): Promise<unknown> => ipcRenderer.invoke("browser-panel:downloads"),
  downloadAction: (id: string, action: "cancel" | "retry" | "reveal" | "dismiss"): Promise<boolean> =>
    ipcRenderer.invoke("browser-panel:download-action", id, action),
  onDownloads(listener: (downloads: unknown) => void): () => void {
    const handle = (_event: unknown, downloads: unknown): void => listener(downloads);
    ipcRenderer.on("browser-panel:downloads", handle);
    return () => ipcRenderer.removeListener("browser-panel:downloads", handle);
  },
  /** A download was saved or failed while its tab was not on screen. */
  onDownloadFinished(listener: (download: unknown) => void): () => void {
    const handle = (_event: unknown, download: unknown): void => listener(download);
    ipcRenderer.on("browser-panel:download-finished", handle);
    return () => ipcRenderer.removeListener("browser-panel:download-finished", handle);
  },
  takeover: (tabId?: string): Promise<boolean> => ipcRenderer.invoke("browser-panel:takeover", tabId),
  handback: (tabId?: string): Promise<unknown> => ipcRenderer.invoke("browser-panel:handback", tabId),
  autofill: (tabId?: string): Promise<boolean> => ipcRenderer.invoke("browser-panel:autofill", tabId),
  onTabsState(listener: (snapshot: unknown) => void): () => void {
    const handle = (_event: unknown, snapshot: unknown): void => listener(snapshot);
    ipcRenderer.on("browser-panel:tabs-state", handle);
    return () => ipcRenderer.removeListener("browser-panel:tabs-state", handle);
  },
  onControlHandedBack(listener: (event: unknown) => void): () => void {
    const handle = (_event: unknown, payload: unknown): void => listener(payload);
    ipcRenderer.on("browser-panel:control-handed-back", handle);
    return () => ipcRenderer.removeListener("browser-panel:control-handed-back", handle);
  },
  onAgentActivity(listener: (event: unknown) => void): () => void {
    const handle = (_event: unknown, payload: unknown): void => listener(payload);
    ipcRenderer.on("browser-panel:agent-activity", handle);
    return () => ipcRenderer.removeListener("browser-panel:agent-activity", handle);
  },
  agentOverlay: true,
  setOverlayConfig(config: unknown): void {
    ipcRenderer.send("browser-panel:overlay-config", config);
  },
  setImeComposing(composing: boolean): void {
    ipcRenderer.send("browser-panel:ime-composing", composing);
  },
};

/**
 * The window the page is drawn in. The shell draws the window's own controls
 * over the page, so only the shell can say where they sit.
 */
const windowChrome = {
  platform: process.platform,
  /** The user closed the window. The page behind it goes on, so it ends what must not run out of sight. */
  onClose(listener: () => void): () => void {
    const handle = (): void => listener();
    ipcRenderer.on("window:closed", handle);
    return () => ipcRenderer.removeListener("window:closed", handle);
  },
};

// Local actions and downloads must follow a user gesture.
function userAction(channel: string, ...args: unknown[]) {
  const { userActivation } = navigator as Navigator & { userActivation: { isActive: boolean } };
  if (!userActivation.isActive) return Promise.resolve({ code: "FAILED_PRECONDITION", errmsg: "User action required" });
  return ipcRenderer.invoke(channel, ...args);
}

const updater = {
  getState: (): Promise<UpdateState> => ipcRenderer.invoke("updater:getState"),
  download: async (): Promise<void> => { await userAction("updater:download"); },
  restart: async (): Promise<void> => { await userAction("updater:restart"); },
  /** Looks for a release now; what it finds arrives through `onStateChange`. */
  check: async (): Promise<void> => { await ipcRenderer.invoke("updater:check"); },
  onStateChange(listener: (state: UpdateState) => void): () => void {
    const handle = (_event: unknown, state: UpdateState) => listener(state);
    ipcRenderer.on("updater:state", handle);
    return () => ipcRenderer.removeListener("updater:state", handle);
  },
};

const localWorkspace = {
  onInstallProgress(listener: (percent: number | null) => void) {
    const handle = (_event: unknown, percent: number | null) => listener(percent);
    ipcRenderer.on("workspace:progress", handle);
    // Request the current value on the same channel as future changes.
    ipcRenderer.send("workspace:progress");
    return () => ipcRenderer.removeListener("workspace:progress", handle);
  },
  initialization: (accountId: string) => ipcRenderer.invoke("workspace:initialization", accountId),
  status: () => ipcRenderer.invoke("workspace:status"),
  start: (accountId?: string) => userAction("workspace:start", accountId),
  stop: () => userAction("workspace:stop"),
  diskAccess: () => ipcRenderer.invoke("workspace:diskAccess"),
  openDiskSettings: (accountId: string) => userAction("workspace:openDiskSettings", accountId),
};

/**
 * Speech recognition runs in the page, but the runtime and its model are this
 * shell's: the page asks for them here and reads the installed files through
 * `read`, one slice at a time. A page that has no bridge has no voice input.
 */
const voiceInput = {
  catalog: () => ipcRenderer.invoke("voice-input:catalog"),
  state: (packageId?: string) => ipcRenderer.invoke("voice-input:state", packageId),
  prepare: (packageId: string) => userAction("voice-input:prepare", packageId),
  removePackage: (packageId: string) => userAction("voice-input:remove-package", packageId),
  read: (path: string, offset: number) => ipcRenderer.invoke("voice-input:read", path, offset),
  requestMicrophone: () => ipcRenderer.invoke("voice-input:microphone"),
  onState(listener: (state: VoiceInputState) => void): () => void {
    const handle = (_event: unknown, state: VoiceInputState): void => listener(state);
    ipcRenderer.on("voice-input:state", handle);
    return () => ipcRenderer.removeListener("voice-input:state", handle);
  },
  // The browser panel's keys never reach the page. The page names the keys it uses, the shell
  // passes those presses on, and the page takes the keyboard back once it has used them.
  setShortcuts: (shortcuts: unknown): void => ipcRenderer.send("voice-input:shortcuts", shortcuts),
  onShortcut(listener: (message: VoiceInputShortcutMessage) => void): () => void {
    const handle = (_event: unknown, message: VoiceInputShortcutMessage): void => listener(message);
    ipcRenderer.on("voice-input:shortcut", handle);
    return () => ipcRenderer.removeListener("voice-input:shortcut", handle);
  },
  focusWorkbench: (): void => ipcRenderer.send("voice-input:focus"),
};

const agentLogin = {
  connect(request: TerminalRequest, callbacks: {
    open(): void; data(bytes: Uint8Array): void; close(code: number): void; error(): void;
  }) {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) => {
      if (data === "open") callbacks.open();
      else if (data === "error") callbacks.error();
      else if (typeof data === "number") callbacks.close(data);
      else callbacks.data(data);
    };
    ipcRenderer.postMessage("agent-login:attach", request, [port2]);
    return {
      write: (data: Uint8Array) => port1.postMessage(data),
      resize: (rows: number, cols: number) => port1.postMessage({ rows, cols }),
      close: () => port1.close(),
    };
  },
};

/**
 * Opens a link in the installed app it belongs to instead of a browser. The
 * page passes the ordinary web address; which links have an app, and what that
 * app is asked to open, is the shell's to decide. `false` means nothing opened.
 */
const nativeApps = {
  canOpen: (url: string): Promise<boolean> => ipcRenderer.invoke("native-apps:can-open", url),
  open: async (url: string): Promise<boolean> => (await userAction("native-apps:open", url)) === true,
};

/**
 * Saves the file at a web address or a Blob of the page: asks where to keep it and streams it there.
 * Resolves with `saved`, `cancelled` or `failed` once that is over.
 */
const fileDownload = {
  // Older clients lost a file asked for while another one's dialog was open, so the page has to wait for them.
  queuesSaves: true,
  save: (url: string, fileName: string): Promise<FileDownloadResult> =>
    ipcRenderer.invoke("file-download:save", url, fileName),
};

/**
 * Reads a file a reply delivered from this Mac, straight from its disk. The shell asks the Server
 * itself whether that reply delivered that file from this Mac; the page's word is not enough.
 */
const runFiles = {
  computerId: (): Promise<string | undefined> => ipcRenderer.invoke("run-files:computer-id"),
  stat: (request: RunFileRequest): Promise<RunFileReply<{ readonly size: number }>> =>
    ipcRenderer.invoke("run-files:stat", request),
  read: (request: RunFileRequest): Promise<RunFileReply<{ readonly bytes: Uint8Array; readonly modifiedAtMs: number }>> =>
    ipcRenderer.invoke("run-files:read", request),
};

/** Deletes the page cache this app keeps on disk. `false` means it could not, or no click asked for it. */
const appCache = {
  clear: async (): Promise<boolean> => (await userAction("app-cache:clear")) === true,
};

/**
 * The application menu owns Cmd+, / Ctrl+,. The page does not listen for those
 * keys; it opens the settings dialog it already has when the menu asks.
 */
const settings = {
  onOpenRequested(listener: () => void): () => void {
    const handle = (): void => listener();
    ipcRenderer.on("settings:open-requested", handle);
    return () => ipcRenderer.removeListener("settings:open-requested", handle);
  },
};

const auth = {
  async logout(): Promise<void> {
    const failure: string | undefined = await ipcRenderer.invoke("auth:logout")
      .catch(() => unreachableText(document.documentElement.lang));
    if (failure) throw new Error(failure);
  },
};

contextBridge.exposeInMainWorld("dokodDesktop", {
  settings,
  browserPanel,
  windowChrome,
  localWorkspace,
  updater,
  agentLogin,
  auth,
  appCache,
  nativeApps,
  fileDownload,
  runFiles,
  voiceInput,
  // The workbench may keep its content-hashed build assets on disk here; the
  // page installs the cache and its deployment can switch it off.
  assetCache: true,
  // The app answers `dokod://open`, so an authorization this page starts in
  // the system browser can end with a link back here instead of a tab the
  // page cannot close.
  appLink: true,
  // The app keeps a session the page signs in to, so every way of signing in
  // can finish on the page.
  pageSignIn: true,
  // The workbench has drawn its first screen; until then the shell is ready to
  // replace a stuck page with its error page. The colour behind that screen goes
  // along, so the next window can open in it before any page has loaded.
  ready: (): void => ipcRenderer.send("boot:ready", getComputedStyle(document.body).backgroundColor),
});

// A page without this marker never calls `ready()`, so the shell stops waiting
// for it once the document is parsed.
window.addEventListener("DOMContentLoaded", () => {
  if (!document.querySelector('meta[name="dokod-desktop-ready-signal"]')) ipcRenderer.send("boot:no-ready-signal");
});

// The listeners of an earlier page went away with it, and this one may not have any.
ipcRenderer.send("browser-panel:takes-tab-shortcuts", false);

// The shell refuses to open the panel until the page says it can host one.
ipcRenderer.send("browser-panel:hello");
