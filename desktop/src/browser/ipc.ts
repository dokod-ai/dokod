import {
  app,
  BaseWindow,
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  session,
  shell,
  WebContentsView,
  type MenuItemConstructorOptions,
  type Session,
  type WebContents,
} from "electron";
import { existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { attachContextMenu } from "../app/context-menu-electron.ts";
import { locale, onLocaleChange, text } from "../app/i18n/current.ts";
import { decideBrowserNavigation, normalizeAddress } from "./address.ts";
import { allowAppLinks, leaveWeb } from "./tabs/app-links-electron.ts";
import {
  isPanelRectUsable,
  layoutBrowser,
  panelRectToContentRect,
  type PixelRect,
} from "./panel/layout.ts";
import { credentialForOrigin } from "./import/credentials.ts";
import { panelMenuPoint, parseBrowserPanelMenu } from "./panel/panel-menu.ts";
import {
  browserImportSource,
  keychainSecret,
  readStoredCredentials,
  runBrowserImport,
  type BrowserImportSelection,
} from "./import/flow.ts";
import { AgentOverlayController } from "./overlay/agent-overlay.ts";
import { handbackErrorText, sanitizeOverlayConfig } from "./overlay/agent-overlay-state.ts";
import { browserProfiles } from "./import/chromium.ts";
import { importIntoCloudTab, websiteSources } from "./import/site.ts";
import { notifyServerBrowserHandback } from "./tabs/handback-client.ts";
import type { DokodClientOptions } from "./dokod-client.ts";
import { connectProxy, ProxyEndedError } from "./proxy/connection.ts";
import { macSystemProxy } from "./proxy/system-proxy.ts";
import {
  configureManagedBrowserSession,
  DesktopBrowserHost,
  type LocalBrowserHostSnapshot,
} from "./host.ts";
import { createHostSockAdapter } from "./command/host-sock-adapter.ts";
import { BrowserSockService } from "./command/sock-rpc.ts";
import { BrowserSockServer } from "./command/sock-server.ts";

/**
 * Sites the user drives themselves. This is deliberately not the app's
 * partition: an arbitrary web page must never see the account session, and a
 * provider login must survive a restart without landing in the workbench's
 * cookie jar.
 */
export const browserPartition = "persist:dokod-browser";

export const browserToolbarUrl = new URL("./browser-toolbar.html", import.meta.url);
export const browserToolbarPreloadUrl = new URL(
  "./browser-toolbar-preload.cjs",
  import.meta.url,
);
export const browserPagePreloadUrl = new URL("./browser-page-preload.cjs", import.meta.url);
export const browserImportPreloadUrl = new URL("./browser-import-preload.cjs", import.meta.url);
export const browserImportPageUrl = new URL("./browser-import.html", import.meta.url);

/** Imported logins live beside the rest of the shell's data, encrypted. */
export function browserCredentialsFile(userDataDir: string): string {
  return join(userDataDir, "browser-credentials.json");
}

export interface BrowserState {
  readonly url: string;
  readonly title: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly secure: boolean;
  readonly loading: boolean;
}

const EMPTY_STATE: BrowserState = {
  url: "",
  title: "",
  canGoBack: false,
  canGoForward: false,
  secure: true,
  loading: false,
};

/**
 * One session policy installer per Session (`WeakSet<Session>`), so both the
 * persistent profile and the ephemeral slots enforce permission denial and
 * isolated download routing.
 */
export function configureBrowserSession(target: Session): void {
  configureManagedBrowserSession(target);
}

function stateOf(contents: WebContents): BrowserState {
  const history = contents.navigationHistory;
  const url = contents.getURL();
  let secure = true;
  try {
    secure = new URL(url).protocol === "https:";
  } catch {
    secure = true;
  }
  return {
    url,
    title: contents.getTitle(),
    canGoBack: history.canGoBack(),
    canGoForward: history.canGoForward(),
    secure,
    loading: contents.isLoadingMainFrame(),
  };
}

/**
 * The two views a browser surface is made of, kept together so a window and the
 * embedded panel behave identically: the same session and the same command set.
 * A surface with `chrome: false` has no toolbar view at all — the page that
 * hosts it draws the chrome in React and only borrows the native page.
 */
export class BrowserSurface {
  readonly toolbar: WebContentsView | null;
  readonly page: WebContentsView;
  readonly window: BaseWindow;
  /** Set by the standalone window, which can host the import dialog as an overlay view. */
  openImportDialog: (() => void) | null = null;
  closeImportDialog: (() => void) | null = null;
  private disposed = false;
  private readonly stopFollowingLocale: () => void;
  private readonly onState?: (state: BrowserState) => void;

  constructor(options: {
    chrome?: boolean;
    onState?: (state: BrowserState) => void;
    /** The window a question from the page belongs to. */
    window: BaseWindow;
  }) {
    const browserSession = session.fromPartition(browserPartition);
    configureBrowserSession(browserSession);
    this.onState = options.onState;
    this.window = options.window;

    this.toolbar = options.chrome === false
      ? null
      : new WebContentsView({
          webPreferences: {
            preload: fileURLToPath(browserToolbarPreloadUrl),
            contextIsolation: true,
            sandbox: true,
          },
        });
    this.page = new WebContentsView({
      webPreferences: {
        partition: browserPartition,
        contextIsolation: true,
        sandbox: true,
        // Autofill only; the page's scripts never get a handle on the bridge.
        preload: fileURLToPath(browserPagePreloadUrl),
      },
    });
    this.page.setBackgroundColor("#ffffff");
    if (this.toolbar) {
      this.toolbar.setBackgroundColor("#f7f7f5");
      void this.toolbar.webContents.loadFile(fileURLToPath(browserToolbarUrl));
    }

    const contents = this.page.webContents;
    allowAppLinks(contents, () =>
      !this.disposed && !options.window.isDestroyed() && this.page.getVisible() ? options.window : null,
    );
    attachContextMenu(
      contents,
      () =>
        !this.disposed && !options.window.isDestroyed() && this.page.getVisible() ? options.window : null,
      { mode: "browser" },
    );
    contents.setWindowOpenHandler(({ url }) => {
      // One pane, one page: a popup that points at the web is a navigation here,
      // and everything else belongs to the system rather than to a new window
      // the shell would have to police.
      if (decideBrowserNavigation(url) === "keep") void contents.loadURL(url);
      else leaveWeb(contents, url);
      return { action: "deny" };
    });
    contents.on("will-navigate", (event, url) => {
      if (decideBrowserNavigation(url) === "keep") return;
      event.preventDefault();
      leaveWeb(contents, url);
    });
    contents.on("did-navigate", () => this.broadcast());
    contents.on("did-navigate-in-page", () => this.broadcast());
    contents.on("did-stop-loading", () => this.broadcast());
    contents.on("page-title-updated", () => this.broadcast());
    this.toolbar?.webContents.on("did-finish-load", () => {
      this.sendText();
      this.broadcast();
    });
    this.stopFollowingLocale = onLocaleChange(() => this.sendText());

    if (this.toolbar) surfaces.set(this.toolbar.webContents.id, this);
    surfaces.set(this.page.webContents.id, this);
  }

  private sendText(): void {
    if (!this.toolbar || this.toolbar.webContents.isDestroyed()) return;
    const { back, forward, reload } = text.menu;
    this.toolbar.webContents.send("browser:toolbar-text", locale, { ...text.toolbar, back, forward, reload });
  }

  private broadcast(): void {
    if (this.disposed) return;
    const state = this.state();
    if (this.toolbar && !this.toolbar.webContents.isDestroyed()) {
      this.toolbar.webContents.send("browser:state-changed", state);
    }
    this.onState?.(state);
  }

  state(): BrowserState {
    if (this.page.webContents.isDestroyed()) return EMPTY_STATE;
    return stateOf(this.page.webContents);
  }

  navigate(input: string): boolean {
    const url = normalizeAddress(input);
    if (!url) return false;
    void this.page.webContents.loadURL(url.href);
    return true;
  }

  back(): void {
    const history = this.page.webContents.navigationHistory;
    if (history.canGoBack()) history.goBack();
  }

  forward(): void {
    const history = this.page.webContents.navigationHistory;
    if (history.canGoForward()) history.goForward();
  }

  reload(): void {
    this.page.webContents.reload();
  }

  stop(): void {
    this.page.webContents.stop();
  }

  setBounds(rect: PixelRect): void {
    const width = Math.max(0, Math.round(rect.width));
    const height = Math.max(0, Math.round(rect.height));
    if (!this.toolbar) {
      // Without chrome the page owns the whole rectangle: the page itself draws
      // the address bar above this stage.
      this.page.setBounds({ x: rect.x, y: rect.y, width, height });
      return;
    }
    const layout = layoutBrowser(rect);
    this.toolbar.setBounds(layout.toolbar);
    this.page.setBounds(layout.page);
  }

  setVisible(visible: boolean): void {
    this.toolbar?.setVisible(visible);
    this.page.setVisible(visible);
  }

  focus(): void {
    this.page.webContents.focus();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopFollowingLocale();
    if (this.toolbar) {
      surfaces.delete(this.toolbar.webContents.id);
      this.toolbar.webContents.close();
    }
    surfaces.delete(this.page.webContents.id);
    this.page.webContents.close();
  }
}

/** Toolbar commands arrive without a surface id; the sender is the identity. */
const surfaces = new Map<number, BrowserSurface>();
/**
 * The import dialog's own view is not a browser; it acts on whichever surface
 * opened it, or on the workbench panel, which has no surface of its own.
 */
const dialogSurfaces = new Map<number, BrowserSurface | "panel">();

/**
 * A command comes from either a toolbar view or the workbench page hosting the
 * panel; both name the same surface, and the sender decides which.
 */
function commandTarget(
  sender: WebContents,
  getMainWindow: () => BrowserWindow | null,
): BrowserSurface | EmbeddedBrowser | null {
  const surface = surfaces.get(sender.id);
  if (surface) return surface;
  const window = getMainWindow();
  if (!window || sender !== window.webContents) return null;
  embedded ??= new EmbeddedBrowser(window);
  return embedded;
}

function targetState(target: BrowserSurface | EmbeddedBrowser | null): BrowserState {
  return target?.state() ?? EMPTY_STATE;
}

/** Panel geometry is reported by the page, which owns the layout; the shell follows. */
let embedded: EmbeddedBrowser | null = null;

type PanelKeyHandler = (event: { preventDefault(): void }, input: Electron.Input) => void;
let panelKeyHandler: PanelKeyHandler | null = null;

/**
 * Sees every key press in the workbench's browser panel before the site does. The page around
 * the panel never gets them otherwise, and some of its shortcuts must work from there too.
 */
export function setPanelKeyHandler(handler: PanelKeyHandler | null): void {
  panelKeyHandler = handler;
}

export function setEmbeddedBrowser(browser: EmbeddedBrowser | null): void {
  embedded = browser;
}

export function embeddedBrowser(): EmbeddedBrowser | null {
  return embedded;
}

/**
 * The panel form of the same surface: the workbench reserves a rectangle and
 * reports it, and the shell puts the page exactly there. Nothing here decides
 * layout — a native view cannot be styled, so the page is the only party that
 * knows where the panel is, and the page draws the chrome around it.
 */
export class EmbeddedBrowser {
  private surface: BrowserSurface | null = null;
  private visible = false;
  private rect: PixelRect | null = null;
  private window: BrowserWindow;

  constructor(window: BrowserWindow) {
    this.window = window;
  }

  private ensure(): BrowserSurface | null {
    if (this.surface) return this.surface;
    // Nothing is created until the page has said where the panel is: a view
    // with no rectangle would sit over the workbench at zero bounds.
    if (!this.rect || !isPanelRectUsable(this.rect)) return null;
    const surface = new BrowserSurface({
      chrome: false,
      window: this.window,
      // The page owns the toolbar, so it is told what the page shows instead of
      // reading it back on a timer.
      onState: (state) => {
        if (this.window.isDestroyed()) return;
        this.window.webContents.send("browser-panel:state", state);
      },
    });
    surface.page.webContents.on("before-input-event", (event, input) => panelKeyHandler?.(event, input));
    this.window.contentView.addChildView(surface.page);
    this.surface = surface;
    return surface;
  }

  private apply(): void {
    const surface = this.ensure();
    if (!surface || !this.rect) return;
    surface.setBounds(
      panelRectToContentRect(this.rect, {
        zoomFactor: this.window.webContents.getZoomFactor(),
      }),
    );
    surface.setVisible(this.visible);
  }

  show(rect: PixelRect): void {
    this.rect = rect;
    this.apply();
  }

  setVisible(visible: boolean): void {
    const wasVisible = this.visible;
    this.visible = visible;
    this.apply();
    if (visible && !wasVisible) this.surface?.focus();
  }

  hide(): void {
    this.setVisible(false);
  }

  /** Commands from the workbench page act on the panel it is hosting. */
  state(): BrowserState {
    return this.surface?.state() ?? EMPTY_STATE;
  }

  navigate(input: string): boolean {
    return this.ensure()?.navigate(input) ?? false;
  }

  back(): void {
    this.surface?.back();
  }

  forward(): void {
    this.surface?.forward();
  }

  reload(): void {
    this.surface?.reload();
  }

  url(): string {
    return this.surface?.state().url ?? "";
  }

  close(): void {
    this.surface?.dispose();
    this.surface = null;
    this.rect = null;
    this.visible = false;
  }
}

/**
 * The import dialog is drawn by the shell, not by the page: a native page view
 * paints above everything the page draws, so a dialog in the page would sit
 * behind the very site it is importing for. As a view of its own — transparent
 * around a scrim — it covers the page while the page stays visible under it.
 */
interface ImportDialogOverlay {
  readonly view: WebContentsView;
  show(): void;
  hide(): void;
  dispose(): void;
}

function createImportDialogOverlay(
  window: BaseWindow,
  target: BrowserSurface | "panel",
): ImportDialogOverlay {
  const view = new WebContentsView({
    webPreferences: {
      preload: fileURLToPath(browserImportPreloadUrl),
      contextIsolation: true,
      sandbox: true,
    },
  });
  view.setBackgroundColor("#00000000");
  void view.webContents.loadFile(fileURLToPath(browserImportPageUrl), {
    // What the page says when its preload is missing, so it cannot ask.
    query: { lang: locale, title: text.browserImport.title, bridgeMissing: text.browserImport.bridgeMissing },
  });
  view.setVisible(false);
  window.contentView.addChildView(view);
  dialogSurfaces.set(view.webContents.id, target);

  const fit = (): void => {
    if (window.isDestroyed()) return;
    const { width, height } = window.getContentBounds();
    view.setBounds({ x: 0, y: 0, width, height });
  };
  fit();
  window.on("resize", fit);

  return {
    view,
    show() {
      if (window.isDestroyed() || view.webContents.isDestroyed()) return;
      // A page view created after this overlay would paint above it, and the
      // dialog has to be the last word: it is re-added on every open.
      window.contentView.removeChildView(view);
      window.contentView.addChildView(view);
      fit();
      view.setVisible(true);
      view.webContents.focus();
      view.webContents.send("browser-import:shown");
    },
    hide() {
      if (window.isDestroyed() || view.webContents.isDestroyed()) return;
      view.setVisible(false);
    },
    dispose() {
      window.off("resize", fit);
      dialogSurfaces.delete(view.webContents.id);
      if (!window.isDestroyed()) {
        try {
          window.contentView.removeChildView(view);
        } catch {
          // Already removed.
        }
      }
      if (!view.webContents.isDestroyed()) view.webContents.close();
    },
  };
}

/** The standalone form: the same two views inside a window of their own. */
export function openBrowserWindow(): BaseWindow {
  const title = () => `${text.menu.browser} — dokod`;
  const window = new BaseWindow({
    width: 1080,
    height: 760,
    minWidth: 640,
    minHeight: 420,
    title: title(),
    backgroundColor: "#ffffff",
  });
  const surface = new BrowserSurface({ chrome: true, window });
  if (surface.toolbar) window.contentView.addChildView(surface.toolbar);
  window.contentView.addChildView(surface.page);

  // A toolbar view is only as tall as its toolbar, so the dialog covers the
  // whole window instead.
  const overlay = createImportDialogOverlay(window, surface);
  surface.openImportDialog = () => overlay.show();
  surface.closeImportDialog = () => {
    overlay.hide();
    surface.focus();
  };

  const layout = (): void => {
    if (window.isDestroyed()) return;
    const { width, height } = window.getContentBounds();
    surface.setBounds({ x: 0, y: 0, width, height });
  };
  layout();
  window.on("resize", layout);
  const stopFollowingLocale = onLocaleChange(() => window.setTitle(title()));
  window.on("closed", () => {
    stopFollowingLocale();
    overlay.dispose();
    surface.dispose();
  });
  window.show();
  return window;
}

/** The workbench panel's dialog lives over the whole window, page included. */
let panelOverlay: ImportDialogOverlay | null = null;
let panelOverlayWindow: BaseWindow | null = null;
/** The words the workbench last asked its dialog to use instead of the built-in ones. */
let importStrings: Record<string, string> | null = null;

/** The tab in which an Agent asked the user to sign in. */
interface SignInTab {
  readonly tabId: string;
  readonly url: string;
  /** The request about a tab of the cloud Browser, which gets the cookies of its website and nothing else. */
  readonly cloudRequestId?: string;
}
/** The tab that the open dialog is about, and who waits for it. Null when the user opened the dialog from the panel. */
let signIn: { readonly tab: SignInTab; readonly settle: (imported: boolean) => void } | null = null;

function settleSignIn(imported: boolean): void {
  signIn?.settle(imported);
  signIn = null;
}

function parseSignInTab(input: unknown): SignInTab | null {
  const { tabId, url, cloudRequestId } = (input ?? {}) as Record<string, unknown>;
  if (typeof tabId !== "string" || !tabId || typeof url !== "string") return null;
  return typeof cloudRequestId === "string" && cloudRequestId ? { tabId, url, cloudRequestId } : { tabId, url };
}

/** Exists once the user has imported into the browser of this computer. */
function importedMarkFile(): string {
  return join(app.getPath("userData"), "browser-imported");
}

/** Clients before the mark only left the file with the passwords. */
function hasImported(): boolean {
  return existsSync(importedMarkFile()) || existsSync(browserCredentialsFile(app.getPath("userData")));
}

function openPanelImportDialog(window: BrowserWindow, strings: unknown): void {
  importStrings = strings && typeof strings === "object" ? (strings as Record<string, string>) : null;
  if (!panelOverlay || panelOverlayWindow !== window) {
    panelOverlay?.dispose();
    panelOverlay = createImportDialogOverlay(window, "panel");
    panelOverlayWindow = window;
    window.once("closed", dismissPanelImport);
  }
  agentOverlay?.setOccluded(true);
  panelOverlay.show();
}

/** Fix 0.0.7 Renderer leak: dispose the one-shot overlay view on close instead of hiding it. */
export function dismissPanelImport(): void {
  settleSignIn(false);
  if (!panelOverlay) return;
  panelOverlay.dispose();
  panelOverlay = null;
  panelOverlayWindow = null;
  agentOverlay?.setOccluded(false);
}

/** Workbench bridge: the page announces itself, then reports its panel. */
/**
 * The overflow menu of the panel and of the standalone window is drawn by the
 * shell, not the page: a native menu paints above the page view, so the site
 * stays on screen while it is open.
 * Resolves with the chosen command id, or null when dismissed.
 */
function popupPanelMenu(window: BaseWindow, page: WebContents, input: unknown): Promise<string | null> {
  const payload = (input ?? {}) as { items?: unknown; anchor?: unknown };
  const commands = parseBrowserPanelMenu(payload.items);
  if (commands.length === 0) return Promise.resolve(null);
  const anchor =
    payload.anchor && typeof payload.anchor === "object" ? (payload.anchor as PixelRect) : null;
  const point = panelMenuPoint(anchor, {
    zoomFactor: page.getZoomFactor(),
  });
  return new Promise((resolve) => {
    let chosen: string | null = null;
    const template: MenuItemConstructorOptions[] = [];
    for (const command of commands) {
      if (command.separatorBefore && template.length > 0) template.push({ type: "separator" });
      template.push({
        label: command.label,
        enabled: command.enabled,
        click: () => {
          chosen = command.id;
        },
      });
    }
    const menu = Menu.buildFromTemplate(template);
    menu.popup({
      window,
      ...(point ?? {}),
      callback: () => resolve(chosen),
    });
  });
}

let host: DesktopBrowserHost | null = null;
let agentOverlay: AgentOverlayController | null = null;
let sockServer: BrowserSockServer | null = null;
let hostComposing = false;

export function desktopBrowserHost(): DesktopBrowserHost | null {
  return host;
}

export async function shutdownDesktopBrowserHost(): Promise<void> {
  hostComposing = false;
  const srv = sockServer;
  sockServer = null;
  if (srv) await srv.close();
  const overlay = agentOverlay;
  agentOverlay = null;
  if (overlay) overlay.dispose();
  const current = host;
  host = null;
  if (current) await current.shutdown();
  if (panelOverlay) {
    panelOverlay.dispose();
    panelOverlay = null;
    panelOverlayWindow = null;
  }
}

function activeBrowserStateFromHost(current: DesktopBrowserHost): BrowserState {
  const snap = current.snapshot();
  const active = snap.tabs.find((t) => t.tabId === snap.activeTabId);
  if (!active) return EMPTY_STATE;
  return {
    url: active.url,
    title: active.title,
    canGoBack: active.canGoBack,
    canGoForward: active.canGoForward,
    secure: active.secure,
    loading: active.loading === true,
  };
}

interface BrowserServices {
  /** Reaches dokod-server with the account of the app. */
  readonly dokod: DokodClientOptions;
  /** The ID of this Mac, if it is connected to dokod. */
  readonly computerId: () => Promise<string | undefined>;
  /** The dokod-proxy helper. */
  readonly proxyHelper: string;
}
let services: BrowserServices | undefined;

async function performHandback(
  getMainWindow: () => BrowserWindow | null,
  tabId?: string,
): Promise<{ readonly ok: boolean; readonly reason?: string }> {
  const currentHost = ensureHost(getMainWindow);
  const result = await currentHost.humanHandback(tabId);
  if (!result.ok) {
    return result;
  }
  if (result.event && services) {
    const event = result.event;
    const notify = await notifyServerBrowserHandback(services.dokod, {
      providerSessionId: event.controllerId,
      tabId: event.tabId,
      epoch: event.epoch,
    });
    let tabClosed = false;
    if (notify.status === "not_continuable") {
      // Only return to State 1 when the server authoritatively says the Thread
      // can no longer continue. Keep State 2 on transient/offline/pre-deploy errors.
      // A private tab closes then.
      const ended = await currentHost.endAfterHandback(event);
      if (!ended) return { ok: true };
      tabClosed = ended.tabClosed;
    }
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("browser-panel:control-handed-back", {
        ...event,
        notifyStatus: notify.status,
        tabClosed,
        ...(notify.status === "continued"
          ? { threadId: notify.threadId, inputId: notify.inputId }
          : { reason: notify.reason }),
      });
    }
  } else if (result.event) {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("browser-panel:control-handed-back", result.event);
    }
  }
  return { ok: true };
}

function ensureAgentOverlay(getMainWindow: () => BrowserWindow | null): AgentOverlayController {
  if (agentOverlay) return agentOverlay;
  agentOverlay = new AgentOverlayController({
    getMainWindow,
    getPanelKeyHandler: () => panelKeyHandler,
    onTakeover: (tabId) => ensureHost(getMainWindow).humanTakeover(tabId),
    onHandback: (tabId) => performHandback(getMainWindow, tabId),
  });
  return agentOverlay;
}

export { configureBrowserProcess } from "./host.ts";

/** Gets the proxy script of the user, which cannot come through the proxy it describes. */
async function fetchDirect(url: string): Promise<string> {
  const direct = session.fromPartition("dokod-proxy-script");
  await direct.setProxy({ mode: "direct" });
  const response = await direct.fetch(url, { signal: AbortSignal.timeout(10_000), cache: "no-store", credentials: "omit" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

function sendToPanel(getMainWindow: () => BrowserWindow | null, channel: string, payload: unknown): void {
  const window = getMainWindow();
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
}

function ensureHost(getMainWindow: () => BrowserWindow | null): DesktopBrowserHost {
  if (host) return host;
  const overlay = ensureAgentOverlay(getMainWindow);
  if (!services) throw new Error("The browser is not registered yet.");
  const { dokod, computerId, proxyHelper } = services;
  let lastActiveStateKey = "";
  host = new DesktopBrowserHost({
    proxies: { connect: (proxyId) => connectProxy(dokod, proxyId), computerId, systemProxy: macSystemProxy(proxyHelper, fetchDirect), resolveProxy: (url) => session.defaultSession.resolveProxy(url) },
    getMainWindow,
    getPanelKeyHandler: () => panelKeyHandler,
    onSnapshotChanged: (snap: LocalBrowserHostSnapshot) => {
      overlay.updateSnapshot(snap);
      const win = getMainWindow();
      if (!win || win.isDestroyed()) return;
      win.webContents.send("browser-panel:tabs-state", snap);
      const active = snap.tabs.find((t) => t.tabId === snap.activeTabId);
      const activeState: BrowserState = active
        ? {
            url: active.url,
            title: active.title,
            canGoBack: active.canGoBack,
            canGoForward: active.canGoForward,
            secure: active.secure,
            loading: active.loading === true,
          }
        : EMPTY_STATE;
      const stateKey = `${activeState.url}\0${activeState.title}\0${activeState.canGoBack}\0${activeState.canGoForward}\0${activeState.secure}\0${activeState.loading}`;
      if (stateKey !== lastActiveStateKey) {
        lastActiveStateKey = stateKey;
        win.webContents.send("browser-panel:state", activeState);
      }
    },
    onUserDownloadsChanged: (downloads) => sendToPanel(getMainWindow, "browser-panel:downloads", downloads),
    onUserDownloadFinishedUnseen: (download) => sendToPanel(getMainWindow, "browser-panel:download-finished", download),
    onPresentationSynced: (info) => {
      overlay.updatePresentation(info);
    },
    onPointerEvent: (event) => {
      overlay.emitPointer(event);
    },
    onFocusAddressRequested: () => {
      sendToPanel(getMainWindow, "browser-panel:focus-address", undefined);
    },
    onTabShortcut: (shortcut, tabId) => {
      sendToPanel(getMainWindow, "browser-panel:tab-shortcut", { shortcut, tabId });
    },
    onHandback: () => {
      // Handback IPC event is emitted after direct server notification in performHandback().
    },
  });
  return host;
}

export function registerBrowserIpc(
  getMainWindow: () => BrowserWindow | null,
  browserServices: BrowserServices,
): void {
  services = browserServices;
  if (!sockServer) {
    const service = new BrowserSockService({
      backend: createHostSockAdapter(
        () => ensureHost(getMainWindow),
        () => hostComposing,
      ),
      onAgentActivity: (activity) => {
        ensureAgentOverlay(getMainWindow).updateActivity(activity);
        const win = getMainWindow();
        if (win && !win.isDestroyed()) {
          win.webContents.send("browser-panel:agent-activity", activity);
        }
      },
    });
    const srv = new BrowserSockServer((body, signal) => service.handleRpc(body, signal));
    sockServer = srv;
    void srv.start().catch((error) => {
      console.error("[browser.sock] failed to start:", error);
      if (sockServer === srv) sockServer = null;
    });
  }

  let hookedWindow: BrowserWindow | null = null;
  const resetComposing = () => {
    hostComposing = false;
  };
  ipcMain.on("browser-panel:ime-composing", (event, composing: unknown) => {
    const window = getMainWindow();
    if (window && event.sender === window.webContents) {
      if (hookedWindow !== window) {
        hookedWindow = window;
        window.on("blur", resetComposing);
        window.on("closed", resetComposing);
        window.webContents.on("did-start-navigation", resetComposing);
        window.webContents.on("render-process-gone", resetComposing);
      }
      hostComposing = composing === true;
    }
  });

  const resolvePanelOrSurface = (sender: WebContents) => {
    const surface = surfaces.get(sender.id);
    if (surface) return { kind: "surface" as const, surface };
    const window = getMainWindow();
    if (window && sender === window.webContents) {
      return { kind: "host" as const, host: ensureHost(getMainWindow) };
    }
    return null;
  };

  ipcMain.handle("browser:state", (event) => {
    const target = resolvePanelOrSurface(event.sender);
    if (!target) return EMPTY_STATE;
    return target.kind === "surface"
      ? target.surface.state()
      : activeBrowserStateFromHost(target.host);
  });
  ipcMain.handle("browser:navigate", (event, input: unknown) => {
    if (typeof input !== "string") return false;
    const target = resolvePanelOrSurface(event.sender);
    if (!target) return false;
    return target.kind === "surface"
      ? target.surface.navigate(input)
      : target.host.navigateActive(input);
  });
  ipcMain.handle("browser:back", (event) => {
    const target = resolvePanelOrSurface(event.sender);
    if (!target) return;
    if (target.kind === "surface") target.surface.back();
    else target.host.backActive();
  });
  ipcMain.handle("browser:forward", (event) => {
    const target = resolvePanelOrSurface(event.sender);
    if (!target) return;
    if (target.kind === "surface") target.surface.forward();
    else target.host.forwardActive();
  });
  ipcMain.handle("browser:reload", (event) => {
    const target = resolvePanelOrSurface(event.sender);
    if (!target) return;
    if (target.kind === "surface") target.surface.reload();
    else target.host.reloadActive();
  });
  ipcMain.handle("browser:stop", (event) => {
    const target = resolvePanelOrSurface(event.sender);
    if (!target) return;
    if (target.kind === "surface") target.surface.stop();
    else target.host.stopActive();
  });
  // The toolbar acts on the page the user is looking at, never on a URL the
  // page hands it: the surface reads its own current address.
  ipcMain.handle("browser:open-external", (event) => {
    const target = resolvePanelOrSurface(event.sender);
    if (!target) return;
    const url = target.kind === "surface" ? target.surface.state().url : target.host.activeUrl();
    if (url) void shell.openExternal(url);
  });
  ipcMain.handle("browser:copy-url", (event) => {
    const target = resolvePanelOrSurface(event.sender);
    if (!target) return;
    const url = target.kind === "surface" ? target.surface.state().url : target.host.activeUrl();
    if (url) clipboard.writeText(url);
  });

  ipcMain.handle("browser:autofill-for", (event, input: unknown) => {
    // P0-1 hard boundary: only on the primary persistent profile, only once the user has
    // asked for it, and NEVER while a tab is controlled by an agent.
    if (!host?.takeAutofillPermit(event.sender)) return null;
    const claimed = (input as { origin?: unknown } | null)?.origin;
    let actual = "";
    try {
      actual = new URL(event.sender.getURL()).origin;
    } catch {
      return null;
    }
    // A page can only ask for the credentials of the origin it is actually on.
    if (typeof claimed !== "string" || claimed !== actual) return null;
    if (!actual.startsWith("https://") && !actual.startsWith("http://")) return null;
    return credentialForOrigin(readStoredCredentials(browserCredentialsFile(app.getPath("userData"))), actual);
  });

  ipcMain.handle("browser-panel:autofill", (event, tabId?: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return false;
    return ensureHost(getMainWindow).triggerManualAutofill(
      typeof tabId === "string" ? tabId : undefined,
    );
  });

  ipcMain.handle("browser-panel:tabs-state", (event) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return null;
    return ensureHost(getMainWindow).snapshot();
  });

  ipcMain.handle("browser-panel:tab-thumbnails", (event, raw?: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return {};
    const options = (raw && typeof raw === "object" ? raw : {}) as {
      readonly tabIds?: unknown;
      readonly refresh?: unknown;
    };
    const tabIds = Array.isArray(options.tabIds)
      ? options.tabIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : undefined;
    return ensureHost(getMainWindow).captureTabThumbnails({
      ...(tabIds ? { tabIds } : {}),
      refresh: options.refresh === true,
    });
  });

  ipcMain.handle("browser-panel:new-tab", (event, url?: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return null;
    return ensureHost(getMainWindow).openUserTab(typeof url === "string" ? url : undefined);
  });

  ipcMain.handle("browser-panel:open-delivered-page", async (event, page: unknown) => {
    const window = getMainWindow();
    const { url, proxyId, domains } = (page && typeof page === "object" ? page : {}) as Record<string, unknown>;
    if (!window || event.sender !== window.webContents || typeof url !== "string" || typeof proxyId !== "string" || !Array.isArray(domains) || !domains.every((domain) => typeof domain === "string")) {
      return { ok: false, reason: "failed" };
    }
    try {
      await ensureHost(getMainWindow).openDeliveredPage({ url, proxyId, domains });
      return { ok: true };
    } catch (error) {
      if (!(error instanceof ProxyEndedError)) {
        console.warn("Failed to open delivered page", error instanceof Error ? error.message : error);
      }
      return { ok: false, reason: error instanceof ProxyEndedError ? "proxy_ended" : "failed" };
    }
  });

  ipcMain.handle("browser-panel:select-tab", (event, tabId: unknown, focus: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents || typeof tabId !== "string") return false;
    const currentHost = ensureHost(getMainWindow);
    const selected = currentHost.selectTab(tabId);
    if (selected && focus === true) currentHost.focusShownPage();
    return selected;
  });

  ipcMain.handle("browser-panel:close-tab", (event, tabId: unknown, unlessAgent: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents || typeof tabId !== "string") return false;
    const currentHost = ensureHost(getMainWindow);
    if (unlessAgent === true && currentHost.locks.get(tabId)?.owner.kind === "agent") return false;
    return currentHost.closeTab(tabId);
  });

  ipcMain.handle("browser-panel:close-other-tabs", (event, tabId: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents || typeof tabId !== "string") return 0;
    return ensureHost(getMainWindow).closeOtherTabs(tabId);
  });

  ipcMain.handle("browser-panel:close-tabs-to-right", (event, tabId: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents || typeof tabId !== "string") return 0;
    return ensureHost(getMainWindow).closeTabsToRight(tabId);
  });

  ipcMain.handle("browser-panel:reopen-closed-tab", (event) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return null;
    return ensureHost(getMainWindow).reopenClosedTab();
  });

  ipcMain.handle("browser-panel:reorder-tabs", (event, orderedTabIds: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents || !Array.isArray(orderedTabIds) || !orderedTabIds.every((id) => typeof id === "string")) {
      return false;
    }
    return ensureHost(getMainWindow).reorderTabs(orderedTabIds);
  });

  ipcMain.handle("browser-panel:reload-tab", (event, tabId: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents || typeof tabId !== "string") return false;
    return ensureHost(getMainWindow).reloadTab(tabId);
  });

  ipcMain.handle("browser-panel:copy-tab-url", (event, tabId: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents || typeof tabId !== "string") return false;
    return ensureHost(getMainWindow).copyTabUrl(tabId);
  });

  ipcMain.handle("browser-panel:downloads", (event) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return [];
    return ensureHost(getMainWindow).userDownloads.list();
  });

  ipcMain.handle("browser-panel:download-action", (event, id: unknown, action: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents || typeof id !== "string") return false;
    const target = ensureHost(getMainWindow);
    switch (action) {
      case "cancel": return target.userDownloads.cancel(id);
      case "dismiss": return target.userDownloads.dismiss(id);
      case "retry": return target.retryUserDownload(id);
      case "reveal": return target.revealUserDownload(id);
      default: return false;
    }
  });

  ipcMain.handle("browser-panel:takeover", (event, tabId?: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return false;
    return ensureHost(getMainWindow).humanTakeover(typeof tabId === "string" ? tabId : undefined);
  });

  ipcMain.handle("browser-panel:handback", (event, tabId?: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return { ok: false, reason: "unauthorized" };
    return performHandback(getMainWindow, typeof tabId === "string" ? tabId : undefined);
  });

  const importTarget = (event: Electron.IpcMainInvokeEvent): BrowserSurface | "panel" | null => {
    const window = getMainWindow();
    if (window && event.sender === window.webContents) return "panel";
    return surfaces.get(event.sender.id) ?? dialogSurfaces.get(event.sender.id) ?? null;
  };

  ipcMain.handle("browser:open-import", (event, strings: unknown) => {
    const window = getMainWindow();
    if (window && event.sender === window.webContents) {
      settleSignIn(false);
      openPanelImportDialog(window, strings);
      return true;
    }
    const surface = surfaces.get(event.sender.id);
    if (!surface?.openImportDialog) return false;
    surface.openImportDialog();
    return true;
  });

  ipcMain.handle("browser-panel:has-imported", (event) => {
    const window = getMainWindow();
    return !window || event.sender !== window.webContents || hasImported();
  });

  ipcMain.handle("browser-panel:sign-in-source", (event, url: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents || typeof url !== "string") return null;
    const [source] = websiteSources(url);
    return source ? { browser: source.profile.browser.shortName, site: source.site } : null;
  });

  // Answers once the user has imported, or closed the dialog without that.
  ipcMain.handle("browser-panel:import-sign-in", (event, strings: unknown, input: unknown) => {
    const window = getMainWindow();
    const tab = parseSignInTab(input);
    if (!window || event.sender !== window.webContents || !tab) return false;
    settleSignIn(false);
    return new Promise<boolean>((settle) => {
      signIn = { tab, settle };
      openPanelImportDialog(window, strings);
    });
  });

  ipcMain.handle("browser:import-only-cookies", (event) => dialogSurfaces.get(event.sender.id) === "panel" && Boolean(signIn?.tab.cloudRequestId));

  ipcMain.handle("browser:close-import", (event) => {
    const target = dialogSurfaces.get(event.sender.id);
    if (target === "panel") {
      dismissPanelImport();
      getMainWindow()?.webContents.focus();
      return;
    }
    target?.closeImportDialog?.();
  });

  ipcMain.handle("browser:import-sources", (event) => {
    const target = importTarget(event);
    if (!target) return [];
    // The dialog starts with the first one. For a sign-in it offers those that know the website.
    const profiles = target === "panel" && signIn ? websiteSources(signIn.tab.url).map(({ profile }) => profile) : browserProfiles(homedir());
    return profiles.map(browserImportSource);
  });

  ipcMain.handle("browser:import-strings", (event) => {
    const target = dialogSurfaces.get(event.sender.id);
    if (!target) return {};
    const { cancel, close } = text;
    return { ...text.browserImport, cancel, close, lang: locale, ...(target === "panel" ? importStrings : {}) };
  });

  ipcMain.handle("browser:import-data", async (event, input: unknown) => {
    const target = importTarget(event);
    if (!target) return { ok: false, code: "source-missing" } as const;
    const asked = target === "panel" ? signIn : null;
    const raw = (input ?? {}) as Record<string, unknown>;
    if (asked?.tab.cloudRequestId) {
      if (!services) return { ok: false, code: "upload-failed" } as const;
      const source = websiteSources(asked.tab.url).find(({ profile }) => profile.id === raw.sourceId);
      const sent = await importIntoCloudTab({ requestId: asked.tab.cloudRequestId, source, readSecret: keychainSecret, dokod: services.dokod });
      if (!sent.ok) return sent;
      if (signIn === asked) settleSignIn(true);
      return { ok: true, browser: source!.profile.browser.name, cookies: sent.cookies, skippedCookies: 0, logins: 0, skippedLogins: 0, passwordStatus: "none" } as const;
    }
    const selection: BrowserImportSelection = {
      cookies: raw.cookies === true,
      passwords: raw.passwords === true,
    };
    const result = await runBrowserImport({
      profile: browserProfiles(homedir()).find(({ id }) => id === raw.sourceId),
      browserSession: session.fromPartition(browserPartition),
      credentialsFile: browserCredentialsFile(app.getPath("userData")),
      selection,
    });
    if (result.ok) {
      // Cookies only apply to the next request, so show the result right away.
      if (asked) host?.reloadAfterImport(asked.tab.tabId);
      else if (target === "panel") host?.reloadActive();
      else target.reload();
      if (result.cookies + result.logins > 0) {
        writeFileSync(importedMarkFile(), "");
        getMainWindow()?.webContents.send("browser-panel:imported");
      }
      if (asked && signIn === asked) settleSignIn(result.cookies > 0);
    }
    return result;
  });

  ipcMain.handle("browser:show-menu", (event, input: unknown) => {
    const window = getMainWindow();
    if (window && event.sender === window.webContents) return popupPanelMenu(window, event.sender, input);
    // The toolbar of the standalone window starts at the window's corner, so its rectangles are the window's.
    const surface = surfaces.get(event.sender.id);
    if (!surface || event.sender !== surface.toolbar?.webContents) return null;
    return popupPanelMenu(surface.window, event.sender, input);
  });

  ipcMain.on("browser-panel:hello", () => {
    panelBridgeReady = true;
  });
  ipcMain.on("browser-panel:bounds", (event, rect: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return;
    const candidate = rect as PixelRect | null;
    if (!candidate) return;
    ensureHost(getMainWindow).setPanelBounds(candidate);
  });
  ipcMain.on("browser-panel:visible", (event, visible: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return;
    ensureHost(getMainWindow).setPanelVisible(visible === true);
  });
  ipcMain.on("browser-panel:takes-tab-shortcuts", (event, takes: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return;
    // Every page says so when it starts, which is no reason to start the browser.
    if (takes === true) ensureHost(getMainWindow).setWorkbenchTakesTabShortcuts(true);
    else host?.setWorkbenchTakesTabShortcuts(false);
  });
  ipcMain.handle("browser-panel:covered", (event, covered: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return;
    ensureHost(getMainWindow).setPanelCovered(covered === true);
  });
  ipcMain.handle("browser-panel:snapshot", (event) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return null;
    return ensureHost(getMainWindow).capturePanel();
  });
  ipcMain.on("browser-panel:overlay-config", (event, raw: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents) return;
    ensureAgentOverlay(getMainWindow).setConfig(sanitizeOverlayConfig(raw));
  });
  ipcMain.handle("browser-agent-overlay:init", (event) => {
    const overlay = agentOverlay;
    if (!overlay?.isOverlayWebContents(event.sender.id)) return null;
    return overlay.currentState();
  });
  ipcMain.handle("browser-agent-overlay:takeover", (event) => {
    const overlay = agentOverlay;
    if (!overlay?.isPillWebContents(event.sender.id)) return false;
    const currentHost = ensureHost(getMainWindow);
    const ok = currentHost.humanTakeover(overlay.activeTabId() ?? undefined);
    if (ok) {
      overlay.setErrorMessage(null);
      currentHost.focusActiveTab();
    }
    return ok;
  });
  ipcMain.handle("browser-agent-overlay:handback", async (event) => {
    const overlay = agentOverlay;
    if (!overlay?.isPillWebContents(event.sender.id)) {
      return { ok: false, reason: "unauthorized" };
    }
    const result = await performHandback(getMainWindow, overlay.activeTabId() ?? undefined);
    if (result.ok) {
      overlay.setErrorMessage(null);
      const win = getMainWindow();
      if (win && !win.isDestroyed()) win.webContents.focus();
      return result;
    }
    const message = handbackErrorText(result.reason, overlay.currentState().strings);
    overlay.setErrorMessage(message);
    return { ...result, message };
  });
  ipcMain.handle("browser-agent-overlay:end-control", async (event) => {
    const overlay = agentOverlay;
    if (!overlay?.isPillWebContents(event.sender.id)) return false;
    const currentHost = ensureHost(getMainWindow);
    const ok = await currentHost.humanEndAgentControl(overlay.activeTabId() ?? undefined);
    if (ok) {
      overlay.setErrorMessage(null);
      const win = getMainWindow();
      if (win && !win.isDestroyed()) win.webContents.focus();
    }
    return ok;
  });
  ipcMain.on("browser-agent-overlay:size", (event, size: unknown) => {
    const overlay = agentOverlay;
    if (!overlay?.isPillWebContents(event.sender.id)) return;
    overlay.updatePillSize(size);
  });
  ipcMain.on("browser-agent-overlay:drag", (event, step: unknown) => {
    const overlay = agentOverlay;
    if (!overlay?.isPillWebContents(event.sender.id)) return;
    // Whoever has the tab goes on typing in it.
    if (overlay.dragPill(step) && overlay.currentState().mode === "human") ensureHost(getMainWindow).focusActiveTab();
  });
}

let panelBridgeReady = false;

/** Asks the workbench to open its panel; the page decides where that is. */
export function openPanelInPage(window: BrowserWindow): boolean {
  if (!panelBridgeReady) return false;
  window.webContents.send("browser-panel:open-requested");
  return true;
}
