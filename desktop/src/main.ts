import {
  app,
  autoUpdater,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net,
  powerMonitor,
  session,
  shell,
  type WebContents,
  type MessageBoxOptions,
} from "electron";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { attachAppCache } from "./app/app-cache.ts";
import { parseAppLink } from "./app/app-link.ts";
import { providerSignIn, signInCallback, signInPath } from "./app/auth/login.ts";
import { sessionCookie } from "./app/auth/session-cookie.ts";
import { createRelocation, onReadOnlyVolume, type Relocation } from "./app/install-location.ts";
import { appMenuTemplate } from "./app/menu.ts";
import { decideNavigation, opensExternally, type NavigationPolicy } from "./app/navigation.ts";
import { canOpenNativeApp, openNativeApp, type NativeAppSystem } from "./app/native-app.ts";
import { attachContextMenu } from "./app/context-menu-electron.ts";
import { attachFileDownloads } from "./app/file-download.ts";
import { locale, onLocaleChange, setLocale, text } from "./app/i18n/current.ts";
import { followLocale } from "./app/i18n/locale.ts";
import { decideWindowOpen } from "./app/popup.ts";
import { offlineErrorCode, recoveryStep, retryTarget, showsErrorPage } from "./app/recovery.ts";
import { createBootWatchdog } from "./app/boot-watchdog.ts";
import { pageBackground } from "./app/window-state.ts";
import { authMessage, connectDesktopAuth, writeSessionCookie } from "./app/auth/desktop-auth.ts";
import { authOptions } from "../daemon/src/account.ts";
import { desktopUserAgent } from "../daemon/src/admission.ts";
import { defaultEndpoints } from "../daemon/src/config.ts";
import { teamId } from "../daemon/src/computer/app.ts";
import { defaultFeedUrl, installUpdater, logUpdateError, type ManualCheckResult } from "./app/updater/updater.ts";
import {
  appOrigin,
  appUrl,
  createMainWindow,
  documentPartition,
} from "./app/main-window.ts";
import {
  configureBrowserProcess,
  dismissPanelImport,
  embeddedBrowser,
  openBrowserWindow,
  openPanelInPage,
  registerBrowserIpc,
  setEmbeddedBrowser,
  setPanelKeyHandler,
  shutdownDesktopBrowserHost,
} from "./browser/ipc.ts";
import { desktopDaemon } from "./computer/daemon.ts";
import { attachRunFiles } from "./computer/run-files.ts";
import { registerWorkspaceIpc } from "./computer/workspace-ipc.ts";
import { createVoiceInputInstaller, type VoiceInputInstaller } from "./voice-input/install.ts";
import { registerVoiceInputIpc, sendVoiceInputState, type VoiceInputShortcutRelay } from "./voice-input/ipc.ts";
import { readVoiceInputRelease, type VoiceInputRelease } from "./voice-input/release.ts";

const policy: NavigationPolicy = { appOrigin };
const isDefaultOrigin = appOrigin === defaultEndpoints.appOrigin;

const errorPage = fileURLToPath(new URL("./recovery.html", import.meta.url));
const errorPageUrl = pathToFileURL(errorPage).href;

/** What the shell does with a navigation it did not start itself. */
type NavigationRule = "keep" | "external" | "block" | "sign-in";

let quitting = false;
/** Startup has shown the window; until then nothing else may create it. */
let started = false;
let mainWindow: BrowserWindow | null = null;
let crashes = 0;
/** The `state` of the sign-in the system browser is busy with; the page that started it waits in the window. */
let pendingSignIn: string | undefined;
/** What the menu item does; it is disabled until updates are set up. */
let checkForUpdates: (() => void) | undefined;
let voiceInput: Promise<VoiceInputInstaller> | null = null;
let voiceShortcuts: VoiceInputShortcutRelay | null = null;

/**
 * One rule per navigation event, whether the page asked for it or a server
 * redirected into it. `will-navigate` alone would let a redirect walk the
 * window off the origins this policy names.
 */
function attachNavigationRules(
  contents: WebContents,
  decide: (target: string) => NavigationRule,
  onSignIn: (url: string) => void,
): void {
  const handle = (event: Electron.Event, url: string): void => {
    const rule = decide(url);
    if (rule === "keep") return;
    event.preventDefault();
    if (rule === "sign-in") onSignIn(url);
    else if (rule === "external" && opensExternally(url)) void shell.openExternal(url);
  };
  contents.on("will-navigate", handle);
  contents.on("will-redirect", handle);
}

function mainWindowRule(target: string): NavigationRule {
  if (providerSignIn(target, appOrigin)) return "sign-in";
  switch (decideNavigation(target, policy)) {
    case "in-window":
      return "keep";
    case "external":
      return "external";
    case "blocked":
      return "block";
  }
}

/** The error page's retry returns to `failedUrl` when it is a workbench address. */
function showErrorPage(
  window: BrowserWindow,
  failedUrl: string,
  words: { title: string; detail: string; retry: string },
): void {
  void window.loadFile(errorPage, {
    query: { app: retryTarget(failedUrl, appOrigin, appUrl), lang: locale, ...words },
  });
}

function isAppDocument(url: string): boolean {
  try {
    return new URL(url).origin === appOrigin;
  } catch {
    return false;
  }
}

/** `dialog.showErrorBox`, whose button is in the system's language whatever the text is in. */
function showError(message: string, detail: string): void {
  dialog.showMessageBoxSync({ type: "error", message, detail, buttons: [text.ok] });
}

const daemon = desktopDaemon(
  app.isPackaged ? app.getVersion() : undefined,
  undefined,
  undefined,
  undefined,
  () => { void promptSessionExpired(); },
);
let computer: ReturnType<typeof registerWorkspaceIpc>;
let connection: ReturnType<typeof connectDesktopAuth> | undefined;
/** Set while the app runs from a disk image: local services and updates wait for the move. */
let relocation: Relocation | undefined;

const desktopFetch: typeof fetch = (target, init) => net.fetch(target instanceof URL ? target.href : target, init);

/**
 * Every request to dokod names the version, by which Server refuses one too old. This runs before any
 * other session exists, so the sessions created after it are the built-in browser's.
 */
function nameVersion() {
  const name = " " + desktopUserAgent(app.getVersion());
  for (const target of [session.defaultSession, session.fromPartition(documentPartition)])
    target.setUserAgent(target.getUserAgent() + name);
  // Some sites refuse a browser with a name they do not know, so there only dokod gets it.
  const urls = [appOrigin + "/*", appOrigin.replace(/^http/u, "ws") + "/*"];
  app.on("session-created", target => {
    target.webRequest.onBeforeSendHeaders({ urls }, ({ requestHeaders }, send) => {
      send({ requestHeaders: { ...requestHeaders, "User-Agent": target.getUserAgent() + name } });
    });
  });
}

function desktopAuth() {
  return connection ??= (async () => {
    const cookies = session.fromPartition(documentPartition).cookies;
    try {
      return await connectDesktopAuth({ ...authOptions(appOrigin), fetch: desktopFetch }, cookies,
        () => { if (!quitting && mainWindow) void mainWindow.loadURL(appUrl); },
        error => { showError(text.session.syncFailed, authMessage(error, text.auth) ?? text.session.syncFailedDetail); },
        current => {
          // It imports for the login that opened it.
          dismissPanelImport();
          if (!isDefaultOrigin || relocation) return;
          const restore = app.isPackaged && computer
            ? computer.sessionChanged(current, desktopFetch)
            : daemon.sessionChanged(current, desktopFetch);
          void restore.catch(error => {
            if (!quitting && error?.name !== "AbortError") void logUpdateError("computer", error);
          });
        });
    } catch (error) {
      connection = undefined;
      await writeSessionCookie(cookies, appOrigin);
      throw error;
    }
  })();
}

const currentLogin = async () => (await desktopAuth()).currentSession();

/** The computer ID the signed-in account registered this Mac under. */
async function thisComputerId(): Promise<string | undefined> {
  const current = await currentLogin();
  return current && (await daemon.binding(current)).computerId;
}

async function promptSessionExpired(): Promise<void> {
  if (quitting) return;
  const parent = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : undefined;
  const options: MessageBoxOptions = {
    type: "warning",
    message: text.session.expired,
    detail: text.session.expiredDetail,
    buttons: [text.later, text.session.signInAgain],
    defaultId: 1,
    cancelId: 0,
  };
  const { response } = await (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
  if (response === 1 && !quitting) {
    showWindow();
    void mainWindow?.loadURL(appOrigin + signInPath);
  }
}

function signInWithProvider(target: string): void {
  const signIn = providerSignIn(target, appOrigin);
  if (!signIn) return;
  pendingSignIn = signIn.state;
  void shell.openExternal(signIn.url);
}

/** Signing in on the page sets the same cookie a browser would hold. */
function keepPageSignIn(): void {
  const { domain = new URL(appOrigin).hostname, name } = sessionCookie(appOrigin, "");
  session.fromPartition(documentPartition).cookies.on("changed", (_event, cookie, _cause, removed) => {
    if (removed || cookie.name !== name || cookie.domain !== domain) return;
    void desktopAuth().then(auth => auth.adopt(cookie.value, AbortSignal.timeout(30_000))).catch(error => {
      if (!quitting) showError(text.session.signInFailed, authMessage(error, text.auth) ?? text.session.signInFailedDetail);
    });
  });
}

function registerLogout() {
  ipcMain.handle("auth:logout", async event => {
    const frame = event.senderFrame;
    if (!frame || event.sender !== mainWindow?.webContents ||
        frame !== event.sender.mainFrame || new URL(frame.url).origin !== appOrigin)
      return text.session.signOutRefused;
    try {
      await (await desktopAuth()).logout(AbortSignal.timeout(30_000));
      return undefined;
    } catch (error) {
      return authMessage(error, text.auth) ?? text.session.signOutFailed;
    }
  });
}

/** Lets the workbench open a link in the installed app it belongs to. */
function registerNativeApps(): void {
  const system: NativeAppSystem = {
    applicationName: scheme => app.getApplicationNameForProtocol(scheme),
    open: url => shell.openExternal(url),
  };
  const fromWorkbench = (event: Electron.IpcMainInvokeEvent): boolean => {
    const frame = event.senderFrame;
    return !quitting && frame !== null && event.sender === mainWindow?.webContents &&
      frame === event.sender.mainFrame && isAppDocument(frame.url);
  };
  ipcMain.handle("native-apps:can-open", (event, url: unknown) => fromWorkbench(event) && canOpenNativeApp(url, system));
  ipcMain.handle("native-apps:open", (event, url: unknown) => fromWorkbench(event) && openNativeApp(url, system));
}

function attachPolicy(window: BrowserWindow): void {
  const contents = window.webContents;
  attachNavigationRules(contents, mainWindowRule, signInWithProvider);
  attachContextMenu(contents, () => (!window.isDestroyed() ? window : null));

  contents.setWindowOpenHandler(({ url }) => {
    // No page gets a window of its own: payment and connector authorization
    // run in the system browser, and the workbench opens them without relying
    // on a popup handle.
    const decision = decideWindowOpen(url);
    if (decision.action === "external") void shell.openExternal(decision.url);
    return { action: "deny" };
  });

  contents.on("did-finish-load", () => {
    crashes = 0;
  });

  // A workbench document that never draws its first screen gets the error page,
  // whose retry returns to the address it was loading.
  const watchdog = createBootWatchdog(url => showErrorPage(window, url, { detail: "", ...text.recovery.timedOut }));
  contents.on("did-start-navigation", ({ url, isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument) return;
    if (isAppDocument(url)) watchdog.begin(url);
    else watchdog.cancel();
  });
  // Only the workbench document itself may end the wait: the page reports its
  // first screen, or its preload finds no marker saying it ever will.
  const fromWorkbench = (event: Pick<Electron.IpcMainEvent, "senderFrame">): boolean =>
    event.senderFrame !== null && event.senderFrame === contents.mainFrame && isAppDocument(event.senderFrame.url);
  contents.ipc.on("boot:ready", (event, background: unknown) => {
    if (!fromWorkbench(event)) return;
    watchdog.cancel();
    // The window keeps the page's colour for the gaps between documents, and
    // saves it for the moment the next launch has a window but no page yet.
    const color = pageBackground(background);
    if (color) window.setBackgroundColor(color);
  });
  contents.ipc.on("boot:no-ready-signal", event => {
    if (fromWorkbench(event)) watchdog.cancel();
  });
  attachFileDownloads(window, fromWorkbench);
  attachAppCache(contents, fromWorkbench);
  // A development workbench would vouch for its own replies, and must not read this Mac by them.
  attachRunFiles(contents, event => isDefaultOrigin && fromWorkbench(event), { getSession: currentLogin, computerId: thisComputerId, fetch: desktopFetch });
  window.on("closed", watchdog.cancel);

  contents.on("did-fail-load", (_event, errorCode, _description, url, isMainFrame) => {
    if (showsErrorPage({ url, isMainFrame, errorCode, errorPageUrl })) {
      const { title, detail, failedDetail, retry } = text.recovery;
      showErrorPage(window, url, { title, detail: errorCode === offlineErrorCode ? detail : failedDetail, retry });
      return;
    }
    if (!isMainFrame) return;
    // A load given up on purpose (stopped, or redirected somewhere the rules
    // refuse) leaves the previous document, which has nothing left to report.
    // One replaced by a newer navigation keeps waiting for that navigation.
    setImmediate(() => {
      if (!window.isDestroyed() && !contents.isLoadingMainFrame()) watchdog.cancel();
    });
  });

  contents.on("render-process-gone", () => {
    watchdog.cancel();
    const step = recoveryStep(crashes);
    crashes += 1;
    if (step === "reload") window.reload();
    else showErrorPage(window, contents.getURL(), text.recovery.crashed);
  });
}

function showWindow(): void {
  if (!mainWindow) {
    const stateFile = join(app.getPath("userData"), "window-state.json");
    mainWindow = createMainWindow({ stateFile, quitting: () => quitting });
    attachPolicy(mainWindow);
    mainWindow.on("close", () => computer?.cancelGuide());
    mainWindow.on("blur", () => voiceShortcuts?.windowBlurred());
    mainWindow.on("closed", () => {
      // The panel's native view belongs to this window; a reopened window must
      // start with none rather than attach to one that no longer exists.
      embeddedBrowser()?.close();
      setEmbeddedBrowser(null);
      mainWindow = null;
      pendingSignIn = undefined;
    });
  }
  mainWindow.show();
  mainWindow.focus();
}

configureBrowserProcess();
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Closing the last window hides it; the app keeps running so a long task can
  // still raise a notification and bring the user back.
  app.on("window-all-closed", () => {});

  // An authorization finished in the system browser sends the user back with
  // a `dokod://` link. macOS delivers the link of a cold launch before `ready`, so
  // the listener exists from the start; a link that arrives before startup has
  // shown the window needs nothing more, since startup shows it anyway once the
  // shared login is in place.
  app.on("open-url", (event, url) => {
    event.preventDefault();
    const link = parseAppLink(url);
    if (!link || !started || quitting) return;
    showWindow();
    const callback = link.action === "sign-in" ? signInCallback(link.link, pendingSignIn, appOrigin) : null;
    if (!callback) return;
    pendingSignIn = undefined;
    void mainWindow?.loadURL(callback);
  });

  app.on("before-quit", () => {
    quitting = true;
    computer?.cancelGuide();
    daemon.close();
    void connection?.then(auth => auth.close(), () => {});
    void voiceInput?.then(installer => installer.shutdown());
    void shutdownDesktopBrowserHost();
  });

  void app.whenReady().then(async () => {
    nameVersion();
    onLocaleChange(installMenu);
    // Read from the workbench's own cookie, so the language is right before
    // any page has loaded and when none can.
    await followLocale(
      session.fromPartition(documentPartition).cookies,
      appOrigin,
      // What the page sees as `navigator.languages`.
      () => [app.getLocale(), ...app.getPreferredSystemLanguages()],
      setLocale,
    );
    // Before anything records a path inside this bundle or downloads for it.
    relocation = await findRelocation();
    if (await relocation?.offer() || quitting) return;
    // The connection to the workbench opens while the rest of startup runs. It
    // carries no request, so it does not have to wait for the login cookie.
    session.fromPartition(documentPartition).preconnect({ url: appOrigin, numSockets: 1 });
    registerBrowserIpc(() => mainWindow, {
      dokod: {
        getSession: currentLogin,
        fetch: desktopFetch,
      },
      computerId: thisComputerId,
      proxyHelper: app.isPackaged
        ? join(process.resourcesPath, "../Helpers/dokod-proxy")
        : join(app.getAppPath(), "dist/computer/dokod-proxy"),
    });
    registerLogout();
    keepPageSignIn();
    registerNativeApps();
    computer = registerWorkspaceIpc(() => mainWindow, currentLogin, daemon, relocation);
    if (app.isPackaged && isDefaultOrigin && !relocation) {
      const install = new AbortController();
      app.once("before-quit", () => install.abort());
      void daemon.prepareComputer(process.resourcesPath, install.signal, progress => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("workspace:progress", progress);
      }).catch(error => {
        if (!install.signal.aborted) void logUpdateError("computer", error);
      });
    }
    // Looking at what voice input has on disk is not something the window waits
    // for: the page's requests wait for it instead.
    const voice = createVoiceInput(await readVoiceInputManifest());
    voiceInput = voice;
    // No document navigation until the shared login has replaced any old cookie.
    try {
      await desktopAuth();
    } catch (error) {
      const detail = authMessage(error, text.auth);
      if (detail) showError(text.session.restoreFailed, detail);
    }
    if (quitting) return;
    const shortcuts = registerVoiceInputIpc({
      window: () => mainWindow,
      installer: voice,
      origin: appOrigin,
    });
    voiceShortcuts = shortcuts;
    setPanelKeyHandler((event, input) => shortcuts.panelKey(event, input));
    app.on("second-instance", showWindow);
    app.on("activate", showWindow);
    registerUpdates();
    showWindow();
    started = true;
  });
}

function installMenu(): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(text.menu, {
    checkForUpdates,
    openSettings() {
      // A hidden window is still the workbench; bring it forward, then ask the
      // page to open the dialog it already has.
      showWindow();
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("settings:open-requested");
    },
    // The shell decides which form the browser takes: the workbench hosts the
    // panel when it can, and a window of its own otherwise.
    openBrowser() {
      if (mainWindow && openPanelInPage(mainWindow)) return;
      openBrowserWindow();
    },
    navigate(window, step) {
      if (!mainWindow || window !== mainWindow) return;
      const history = mainWindow.webContents.navigationHistory;
      if (step === "back") history.goBack();
      else history.goForward();
    },
  })));
}

async function findRelocation(): Promise<Relocation | undefined> {
  const bundle = resolve(process.execPath, "../../..");
  if (!app.isPackaged || !await onReadOnlyVolume(bundle)) return undefined;
  return createRelocation({
    bundle,
    version: app.getVersion(),
    text: () => text,
    async ask(options) {
      const parent = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : undefined;
      const { response } = await (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
      return response;
    },
    move: () => app.moveToApplicationsFolder(),
    open(installed) {
      // The other copy needs the single-instance lock this one still holds.
      app.relaunch({ execPath: "/usr/bin/open", args: [installed] });
      app.quit();
    },
    log: error => logUpdateError("move", error),
  });
}

function registerUpdates() {
  let controller: ReturnType<typeof installUpdater> | undefined;
  const explicitFeed = process.env.DOKOD_UPDATE_FEED;
  const feedUrl = explicitFeed || defaultFeedUrl;
  if (relocation) {
    // The native updater cannot replace a bundle on a read-only volume.
    const { offer } = relocation;
    checkForUpdates = () => { if (!quitting) void offer(); };
  } else if (teamId && feedUrl && (explicitFeed || (app.isPackaged && isDefaultOrigin && !app.getVersion().includes("-preview.")))) {
    // The native updater closes windows before app's normal before-quit.
    autoUpdater.on("before-quit-for-update", () => { quitting = true; });
    controller = installUpdater({
      feedUrl,
      daemon,
      confirm: promptRestart,
      onChange(state) {
        if (state.status === "installing") computer?.cancelGuide();
        const contents = mainWindow?.webContents;
        if (contents && !contents.isDestroyed() && isAppDocument(contents.getURL()))
          contents.send("updater:state", state);
      },
    });
    app.on("browser-window-focus", controller.refresh);
    powerMonitor.on("resume", controller.refreshAfterWake);
    app.once("will-quit", controller.close);
    const updates = controller;
    let open = false;
    checkForUpdates = () => {
      // A second click while the answer is still on screen adds nothing.
      if (open || quitting) return;
      open = true;
      void updates.checkManually()
        .then(result => answerManualCheck(updates, result))
        .catch(error => logUpdateError("manual-check", error))
        .finally(() => { open = false; });
    };
  }
  installMenu();
  for (const action of ["getState", "download", "restart", "check"] as const) {
    ipcMain.handle("updater:" + action, event => {
      const frame = event.senderFrame;
      if (quitting || !frame || event.sender !== mainWindow?.webContents ||
          frame !== event.sender.mainFrame || !isAppDocument(frame.url) || !controller)
        return action === "getState" ? { status: "idle" } : undefined;
      return controller[action]();
    });
  }
}

/**
 * The model is not in the app bundle: what ships is the manifest that pins it,
 * and the bytes arrive the first time the user asks for voice input. A
 * development run has no packaged Resources entry, so voice input stays
 * unavailable until DOKOD_VOICE_INPUT_MANIFEST points at one.
 */
async function readVoiceInputManifest(): Promise<VoiceInputRelease | null> {
  const manifest =
    process.env.DOKOD_VOICE_INPUT_MANIFEST ?? join(process.resourcesPath, "voice-input.json");
  try {
    return await readVoiceInputRelease(manifest);
  } catch (error) {
    // Only an absent manifest is expected: packaged builds always carry one,
    // so anything else is a build that must not be repaired in silence.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return null;
  }
}

/** Resolves once the installer has looked at the disk. */
async function createVoiceInput(release: VoiceInputRelease | null): Promise<VoiceInputInstaller> {
  const installer = createVoiceInputInstaller({
    fetch: desktopFetch,
    root: app.getPath("userData"),
    release,
    onChange: (state) => sendVoiceInputState(mainWindow, state),
  });
  // Which packages are already on disk decides what the picker shows as installed.
  await installer.refresh().catch(() => {});
  return installer;
}

/** Answers only the user's own menu check; scheduled checks stay silent. */
async function answerManualCheck(
  updates: ReturnType<typeof installUpdater>,
  result: ManualCheckResult,
): Promise<void> {
  if (quitting) return;
  // A downloaded update has its own restart prompt.
  if (result.kind === "ready") return void updates.restart();
  if (result.kind === "installing") return;
  const current = app.getVersion();
  const options: MessageBoxOptions =
    result.kind === "up-to-date"
      ? { type: "info", message: text.update.upToDate, detail: text.update.current(current), buttons: [text.ok] }
      : result.kind === "available"
        ? {
            type: "info",
            message: text.update.available(result.version),
            detail: `${text.update.current(current)}\n${text.update.background}`,
            buttons: [text.later, text.update.download],
            defaultId: 1,
            cancelId: 0,
          }
        : result.kind === "downloading"
          ? {
              type: "info",
              message: text.update.downloading(result.version),
              detail: text.update.background,
              buttons: [text.ok],
            }
          : { type: "warning", message: text.update.checkFailed, detail: text.update.checkFailedDetail, buttons: [text.ok] };
  const parent = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : undefined;
  const { response } = await (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
  // The download reports through the page and ends in the restart prompt, so
  // the menu is free again as soon as it starts.
  if (result.kind === "available" && response === 1 && !quitting) void updates.download();
}

async function promptRestart(version: string): Promise<boolean> {
  if (quitting) return false;
  const { response } = await dialog.showMessageBox({
    message: text.update.ready(version),
    detail: text.update.readyDetail,
    buttons: [text.later, text.update.restart],
    defaultId: 0,
    cancelId: 0,
  });
  return response === 1 && !quitting;
}
