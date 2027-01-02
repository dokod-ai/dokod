/**
 * Main-process authoritative host for dokod's multi-tab local browser.
 *
 * Owns:
 *   - All `WebContentsView` tab instances (decoupled from panel visibility).
 *   - One hidden `BaseWindow` offscreen stage for background tabs (proven in
 *     Electron 45 PoC: CDP `Page.captureScreenshot` renders cleanly at 2x
 *     Retina without stealing focus from the workbench window).
 *   - `WeakSet<Session>` unified policy installation across `persist:dokod-browser`
 *     and every `ephemeral` slot (permission denial + per-tab downloads).
 *   - `TabLockRegistry`, `CdpRelayServer`, `DriverSupervisor`, and periodic
 *     memory hibernation (`ACTIVE -> THROTTLED -> DISCARDED`).
 *   - Strict P0 security boundaries:
 *       * Never attaches `persist:dokod-desktop`.
 *       * Never mounts `browser-page-preload.cjs` on ephemeral slots.
 *       * Hard-blocks non-http(s) navigations and `shell.openExternal` for
 *         agent-controlled tabs.
 *       * Gates human clicks/typing during `AGENT_LOCKED` via `before-mouse-event`
 *         and `before-input-event` while preserving `mouseWheel`, `panelKeyHandler`
 *         (voice shortcuts), and Agent's own CDP synthetic input.
 */

import {
  app,
  BaseWindow,
  BrowserWindow,
  clipboard,
  nativeImage,
  powerMonitor,
  screen,
  session,
  shell,
  utilityProcess,
  WebContentsView,
  type HandlerDetails,
  type LoadURLOptions,
  type Session,
  type WebContents,
  type WebFrameMain,
  type WebPreferences,
} from "electron";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { scaleAndClampPointerEvent, type AgentPointerEvent } from "./overlay/agent-overlay-state.ts";
import { AgentPointer, type AgentPointerStep } from "./overlay/agent-pointer.ts";
import { attachContextMenu } from "../app/context-menu-electron.ts";
import { decideBrowserNavigation, normalizeAddress } from "./address.ts";
import { allowAppLinks, installPermissionPolicy, leaveWeb } from "./tabs/app-links-electron.ts";
import {
  backgroundViewRect,
  fitPage,
  DEFAULT_BACKGROUND_HEIGHT,
  DEFAULT_BACKGROUND_WIDTH,
  isPanelRectUsable,
  panelRectToContentRect,
  type PixelRect,
} from "./panel/layout.ts";
import { TabRecordings, type RecordingCut, type RecordingOptions } from "./recording/recording.ts";
import { CdpRelayServer, type DownloadChange } from "./cdp/cdp-relay.ts";
import { AgentDownloads, saveUserDownload } from "./download/downloads.ts";
import { UserDownloads, type UserDownload } from "./download/user-downloads.ts";
import {
  type DriverMethod,
  type DriverToParentMessage,
  type ParentToDriverMessage,
} from "./pagedriver/protocol.ts";
import {
  DriverInvokeError,
  DriverSupervisor,
  type DriverProcessHandle,
} from "./pagedriver/supervisor.ts";
import {
  DEFAULT_HIBERNATION_POLICY,
  evaluateHibernation,
  isBlankUrl,
  type HibernationPolicy,
  type HibernationTabCandidate,
  type TabMemoryState,
} from "./tabs/hibernation.ts";
import {
  TabLockRegistry,
  type AgentClaimIdentity,
  type BrowserControlError,
  type HandbackEvent,
  type LockResult,
  type TabControlState,
  type TabCreator,
} from "./tabs/locks.ts";
import {
  BROWSER_DEFAULT_PARTITION,
  EphemeralSlotPool,
  isAllowedBrowserPartition,
  isEphemeralPartition,
  scrubEphemeralSession,
} from "./tabs/partitions.ts";
import {
  activatesAgentTab,
  isEmptyUserTab,
  isInTabStrip,
  pickAdjacentTabId,
  pickCycledTabId,
  pickFallbackActiveTabId,
} from "./tabs/presentation-policy.ts";
import { matchBrowserTabShortcut } from "./tabs/shortcuts.ts";
import { BrowserProxies, type BrowserProxiesOptions, type ProxyPlan } from "./proxy/browser-proxies.ts";
import { DocumentProxyState } from "./proxy/document-proxy-state.ts";
import { findPattern } from "./proxy/rules.ts";
import { BrowserRpcError } from "./command/sock-rpc.ts";

const ERR_ABORTED = -3;
const FOCUS_EMULATION_IDLE_MS = 5_000;
/** For how long after a click or key a page may open a tab, as in Chrome. */
const USER_ACTIVATION_MS = 5_000;
/** How long a page may take to answer before a tab changes hands, as in the cloud Browser. */
const PAGE_CHECK_TIMEOUT_MS = 2_000;
/** How long after the user asked for it the page may fetch the saved password. */
const AUTOFILL_PERMIT_MS = 5_000;
const SWEEP_INTERVAL_MS = 30_000;
/** How long the overlay waits to learn which control the Agent works on. */
const POINTED_CONTROL_TIMEOUT_MS = 100;
/**
 * What a script may allow a site for as long as it runs. The rest reaches the
 * user's own camera, microphone or clipboard.
 */
const GRANTABLE_PERMISSIONS = new Set(["geolocation", "notifications"]);
/** Failures that leave open whether a write took effect. */
const UNCERTAIN_CODES = new Set([
  "BROWSER_USER_CONTROL",
  "BROWSER_TIMEOUT",
  "BROWSER_SESSION_RELEASED",
  "BROWSER_ATTACHMENT_EXPIRED",
  "BROWSER_SCRIPT_ERROR",
  "DRIVER_EXITED",
  "DRIVER_SHUTTING_DOWN",
  "INTERNAL",
]);

export const localBrowserDriverEntryUrl = new URL("./local-browser-driver.mjs", import.meta.url);
const browserPagePreloadUrl = new URL("./browser-page-preload.cjs", import.meta.url);

/** Why a tab shows no page: its address did not load, or its page crashed. The workbench says so in its place. */
export type TabFailure = { readonly kind: "load"; readonly code: string } | { readonly kind: "crash" };

export interface LocalBrowserTabSummary {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly secure: boolean;
  readonly loading?: boolean;
  readonly favicon?: string;
  readonly partition: string;
  readonly isEphemeral: boolean;
  readonly createdBy: TabCreator;
  readonly ownerKind: "none" | "agent" | "human";
  readonly ownerLabel?: string;
  /** The Thread that holds the tab, or gets it back from the user. */
  readonly threadId?: string;
  /** When the user got the tab, RFC 3339. */
  readonly humanControlSince?: string;
  readonly handoffReason?: string;
  /** The Agent waits for the user because the page crashed. `handoffReason` says so to the Agent. */
  readonly pageCrashed?: boolean;
  readonly failure?: TabFailure;
  readonly memoryState: TabMemoryState;
  readonly unsettled: boolean;
  readonly epoch: number;
  readonly active: boolean;
}

export interface LocalBrowserHostSnapshot {
  readonly tabs: readonly LocalBrowserTabSummary[];
  readonly activeTabId: string | null;
  readonly agentRunningCount: number;
  readonly opensPrivateTabs: true;
  readonly canReopenClosedTab: boolean;
}

const failureMessages: Record<string, string> = {
  AMBIGUOUS_TARGET: "The target matched multiple elements.",
  INVALID_ARGUMENT: "Invalid arguments.",
  SCREENSHOT_TOO_LARGE: "The screenshot exceeds 8 MiB. Capture one element, or standard quality.",
  SESSION_RELEASED: "The page closed or its connection ended. List the tabs, then try again.",
  ATTACHMENT_EXPIRED: "The connection to the page ended. Try again.",
  TARGET_NOT_FOUND: "The target did not resolve to an element.",
  TIMEOUT: "The page did not respond in time.",
};

/** What the Agent does next, whatever the reason was. */
const failureHints: Record<string, string> = {
  TARGET_NOT_FOUND: " Take a new snapshot to find it. If it appears later, wait for it in the script first.",
};

type PanelKeyHandler = (event: { preventDefault(): void }, input: Electron.Input) => void;

interface DiscardedSnapshot {
  readonly url: string;
  readonly title: string;
  readonly favicon?: string;
  readonly partition: string;
  readonly discardedAt: number;
  /** The back and forward entries, for a tab that had a page. */
  readonly history?: { readonly entries: Electron.NavigationEntry[]; readonly index: number };
}

interface ManagedTab {
  readonly tabId: string;
  readonly partition: string;
  readonly ephemeralContextId?: string;
  readonly createdBy: TabCreator;
  /** Whether the page may get saved passwords. Not one that a page of an Agent can reach. */
  readonly autofills: boolean;
  /** The tab that opened this one with window.open or a link. */
  readonly openerTabId?: string;
  /** The driver connection that works on this tab. A tab shares that of the tab it came from. */
  driverKey: string;
  /** Follows the input of the Agent for the overlay. */
  readonly pointer: AgentPointer;
  pointerTail: Promise<void>;
  /** The control that the overlay outlines. */
  pointed: PixelRect | null;
  view: WebContentsView | null;
  /** Resolves when the view has its first document. CDP sessions opened earlier can hang. */
  committed: Promise<unknown>;
  targetId: string | null;
  discarded: DiscardedSnapshot | null;
  failure: TabFailure | null;
  memoryState: TabMemoryState;
  lastActiveAt: number;
  lastAgentActivityAt: number;
  /** Start of this hidden interval, excluding system sleep. */
  hiddenSince: number | null;
  /** The last click or key of the user in the page. */
  lastInputAt: number;
  syntheticInputDepth: number;
  focusEmulated: boolean;
  focusIdleTimer: ReturnType<typeof setTimeout> | null;
  renderingHolds: number;
  screenshotTail: Promise<unknown>;
  thumbnail: string | null;
  thumbnailCapturedAt: number;
  favicon: string | null;
  faviconUrl: string | null;
  faviconPageOrigin: string | null;
  mountedIn: "none" | "main" | "hidden";
  shownInPanel: boolean;
  /** The size that the page of an Agent keeps, also while the user looks at it or takes it over. */
  page: AgentPage | null;
  /** How large the page is shown, compared with that size. */
  pageScale: number;
  lastMetricsKey: string;
  /** Settles when Chromium has taken the last size, or refused it. */
  pageSized: Promise<void>;
  lastBoundsKey: string;
  lastVisible: boolean | null;
  lastThrottled: boolean | null;
}

interface PageSize {
  readonly width: number;
  readonly height: number;
}

interface AgentPage {
  /** What the page had when the Agent got it. */
  readonly base: PageSize;
  readonly size: PageSize;
  /** What else the Agent asked for along with a size of its own. */
  readonly metrics: Readonly<Record<string, unknown>>;
}

const THUMBNAIL_WIDTH = 200;
const THUMBNAIL_JPEG_QUALITY = 72;
const THUMBNAIL_MIN_INTERVAL_MS = 800;
const FAVICON_CACHE_MAX_ENTRIES = 128;
const FAVICON_MAX_BYTES = 32 * 1024;
const FAVICON_FETCH_TIMEOUT_MS = 4_000;
const FAVICON_TARGET_PX = 32;
const ALLOWED_FAVICON_MIMES = new Set([
  "image/png",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
]);
const CLOSED_USER_TABS_MAX = 16;

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (!reader) {
    const buf = new Uint8Array(await response.arrayBuffer());
    return buf.byteLength <= maxBytes ? buf : null;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Ensures every browser Session (main + ephemeral slots) gets security policies once. */
const configuredSessions = new WeakSet<Session>();
interface AgentTabHooks {
  /** Saves the download for the Agent and follows it. */
  readonly saveDownload: (item: Electron.DownloadItem) => void;
  readonly allowsPermission: (permission: string, origin: string) => boolean;
  readonly isRecorded: () => boolean;
}
interface TabHooks {
  /** Answers only while an Agent controls the tab. */
  readonly agent: () => AgentTabHooks | null;
  /** Saves a download of the user and follows it. */
  readonly saveUserDownload: (item: Electron.DownloadItem) => void;
  /** Records the response source (network vs HTTP cache) for the tab's main-frame document. */
  readonly onMainFrameResponse: (url: string, fromCache: boolean) => void;
}
const tabByWebContentsId = new Map<number, TabHooks>();

/** What a link or form sends along to the tab it opens. */
function loadOptionsOf({ postBody, referrer }: HandlerDetails): LoadURLOptions {
  if (!postBody) return { httpReferrer: referrer };
  const { boundary, contentType, data } = postBody;
  return {
    httpReferrer: referrer,
    postData: data,
    extraHeaders: `Content-Type: ${contentType}${boundary ? `; boundary=${boundary}` : ""}`,
  };
}

export function configureManagedBrowserSession(target: Session): void {
  if (configuredSessions.has(target)) return;
  configuredSessions.add(target);
  installPermissionPolicy(
    target,
    (contents, permission, origin) =>
      tabByWebContentsId.get(contents.id)?.agent()?.allowsPermission(permission, origin) ?? false,
    (contents) => tabByWebContentsId.get(contents.id)?.agent()?.isRecorded() ?? false,
  );
  target.on("will-download", (_event, item, webContents) => {
    // Agent-driven downloads NEVER land in user's ~/Downloads.
    const tab = tabByWebContentsId.get(webContents?.id);
    const agentTab = tab?.agent();
    if (agentTab) return agentTab.saveDownload(item);
    if (tab) return tab.saveUserDownload(item);
    saveUserDownload(item, app.getPath("downloads"));
  });
  target.webRequest.onResponseStarted(
    { urls: ["http://*/*", "https://*/*"], types: ["mainFrame"] },
    (details) => {
      if (details.resourceType !== "mainFrame" || details.webContentsId === undefined) return;
      tabByWebContentsId.get(details.webContentsId)?.onMainFrameResponse(details.url, details.fromCache);
    },
  );
}

export interface BrowserPresentationInfo {
  readonly mainWindow: BrowserWindow | null;
  readonly panelVisible: boolean;
  readonly panelRect: PixelRect | null;
  readonly activeTabId: string | null;
}

/** Call before Electron is ready. */
export function configureBrowserProcess(): void {
  // Chromium keeps the result of a certificate check for 30 minutes. A certificate that was
  // fine for a proxied host would then stay so after its rule is gone.
  app.commandLine.appendSwitch("disable-features", "CacheCertVerification");
  // WhatsApp Web refuses a browser with an unknown name. `Electron/` stays: Google refuses
  // sign-ins from Electron that calls itself plain Chrome.
  app.userAgentFallback = app.userAgentFallback.replace(/ dokod\/\S+/u, "");
}

export interface DesktopBrowserHostOptions {
  readonly proxies: Omit<BrowserProxiesOptions, "sessionOf">;
  readonly getMainWindow: () => BrowserWindow | null;
  readonly getPanelKeyHandler: () => PanelKeyHandler | null;
  readonly onSnapshotChanged?: (snapshot: LocalBrowserHostSnapshot) => void;
  readonly onUserDownloadsChanged?: (downloads: readonly UserDownload[]) => void;
  /** A download was saved or failed while its tab was not on screen. */
  readonly onUserDownloadFinishedUnseen?: (download: UserDownload) => void;
  readonly onPresentationSynced?: (info: BrowserPresentationInfo) => void;
  readonly onPointerEvent?: (event: AgentPointerEvent) => void;
  readonly onHandback?: (event: HandbackEvent) => void;
  readonly onFocusAddressRequested?: () => void;
  /** Keys pressed in a page that the workbench answers, see `setWorkbenchTakesTabShortcuts`. */
  readonly onTabShortcut?: (shortcut: "next-tab" | "prev-tab" | "close-tab", tabId: string) => void;
  readonly hibernationPolicy?: HibernationPolicy;
}

export class DesktopBrowserHost {
  readonly locks = new TabLockRegistry();
  readonly ephemeralPool = new EphemeralSlotPool();
  readonly downloads = new AgentDownloads(join(app.getPath("userData"), "browser-downloads"));

  readonly userDownloads = new UserDownloads({
    dir: () => app.getPath("downloads"),
    onChanged: () => {
      if (!this.disposed) this.options.onUserDownloadsChanged?.(this.userDownloads.list());
    },
    onFinished: (download) => {
      if (this.disposed || (this.panelVisible && this.activeTabId === download.tabId)) return;
      this.options.onUserDownloadFinishedUnseen?.(download);
    },
  });

  private readonly options: DesktopBrowserHostOptions;
  private readonly hibernationPolicy: HibernationPolicy;
  private readonly tabs = new Map<string, ManagedTab>();
  private readonly webContentsToTabId = new Map<number, string>();
  private readonly cdpToken = randomBytes(32).toString("hex");
  private readonly relay: CdpRelayServer;
  private readonly driver: DriverSupervisor;
  private readonly recordings = new TabRecordings();
  readonly proxies: BrowserProxies;
  private readonly documentProxyState: DocumentProxyState;

  /** Files an Agent gave to an operation that is running. */
  private readonly stagedFiles = new Map<string, { readonly controllerId: string; readonly path: string }>();
  /** Permissions that running scripts have allowed, as "controller permission origin". */
  private readonly permissionGrants = new Set<string>();
  /** Running operations with the tabs that each keeps awake. */
  private readonly operations = new Set<{
    readonly tab: ManagedTab;
    readonly controllerId: string;
    readonly awake: Set<ManagedTab>;
    readonly used: Set<ManagedTab>;
  }>();

  private hiddenStage: BaseWindow | null = null;
  private boundZoomWindow: BrowserWindow | null = null;
  private readonly handleMainZoomChanged = (): void => {
    this.syncPresentation();
  };
  private readonly faviconCache = new Map<string, string>();
  private readonly closedUserTabs: Array<{ readonly url: string; readonly title: string }> = [];
  private activeTabId: string | null = null;
  private autofillPermit: { readonly tabId: string; readonly origin: string | undefined; readonly expiresAt: number } | null = null;
  private panelRect: PixelRect | null = null;
  private panelVisible = false;
  /** A workbench dialog is open over the panel; see `setPanelCovered`. */
  private panelCovered = false;
  private workbenchTakesTabShortcuts = false;
  private panelHiddenSince: number | null = Date.now();
  private suspendedAt: number | null = null;
  private readonly onSuspend = () => {
    this.suspendedAt ??= Date.now();
  };
  private readonly onResume = () => {
    if (this.suspendedAt === null) return;
    const now = Date.now();
    for (const tab of this.tabs.values()) {
      if (tab.hiddenSince !== null) {
        const hiddenBeforeSleep = Math.max(0, this.suspendedAt - tab.hiddenSince);
        tab.hiddenSince = now - hiddenBeforeSleep;
      }
    }
    this.suspendedAt = null;
  };
  private lastSnapshotKey = "";
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  constructor(options: DesktopBrowserHostOptions) {
    this.options = options;
    this.hibernationPolicy = options.hibernationPolicy ?? DEFAULT_HIBERNATION_POLICY;
    this.pruneDownloads();
    this.proxies = new BrowserProxies({ ...options.proxies, sessionOf: (partition) => session.fromPartition(partition) });
    this.documentProxyState = new DocumentProxyState((partition, url) => this.proxies.matchesUrl(partition, url));
    app.on("login", this.answerProxyLogin);
    this.relay = new CdpRelayServer(this.cdpToken, {
      openTab: (controllerId, driverKey) => this.openTabForDriver(controllerId, driverKey),
      cookies: (controllerId, driverKey, method, params) => this.cookiesForDriver(controllerId, driverKey, method, params),
      setPermission: (controllerId, name, origin, granted) => {
        const grant = `${controllerId} ${name} ${origin}`;
        if (!granted) this.permissionGrants.delete(grant);
        else if (GRANTABLE_PERMISSIONS.has(name)) this.permissionGrants.add(grant);
        else throw new Error(`${name} cannot be granted in the local browser, because it belongs to the user.`);
      },
      stagedFilePath: (controllerId, stagedFileId) => this.stagedFilePath(controllerId, stagedFileId),
      saveFile: (controllerId, filename, data) => this.downloads.save(controllerId, filename, data),
    });
    this.driver = new DriverSupervisor({
      fork: () => this.forkDriverProcess(),
      getConfig: async () => ({
        cdpEndpoint: await this.relay.start(),
        cdpToken: this.cdpToken,
      }),
      hasActiveAgentTabs: () => this.locks.agentTabCount() > 0,
    });

    powerMonitor.on("suspend", this.onSuspend);
    powerMonitor.on("resume", this.onResume);
    this.sweepTimer = setInterval(() => this.runPeriodicSweep(), SWEEP_INTERVAL_MS);
    this.sweepTimer.unref?.();
  }

  private readonly answerProxyLogin = (
    event: Electron.Event, _contents: WebContents | null, _details: Electron.AuthenticationResponseDetails, auth: Electron.AuthInfo,
    answer: (username?: string, password?: string) => void,
  ): void => {
    const credentials = this.proxies.credentials(auth);
    if (!credentials) return;
    event.preventDefault();
    answer(credentials.username, credentials.password);
  };

  /** Changes the proxy rules that a tab goes by: its own if it is private, otherwise those of all normal tabs. */
  async setTabProxy(tabId: string, plan: ProxyPlan): Promise<void> {
    const tab = this.tabs.get(tabId);
    if (!tab) throw new BrowserRpcError("TAB_CLOSED", "The tab has closed.");
    await this.proxies.set(tab.partition, plan, () => this.tabs.has(tabId));
  }

  /**
   * Whether `tabId`'s currently committed main document was loaded through an active dev proxy rule,
   * or `undefined` when it cannot be confirmed for `url`.
   */
  documentProxyActive(tabId: string, url: string): boolean | undefined {
    return this.documentProxyState.get(tabId, url);
  }

  /**
   * Opens a page for the user that an Agent left them in the cloud Browser, through the
   * proxy it had there. Opens nothing if that proxy has ended: the address alone would show
   * the live site.
   */
  async openDeliveredPage({ url, proxyId, domains }: { readonly url: string; readonly proxyId: string; readonly domains: readonly string[] }): Promise<string> {
    const address = normalizeAddress(url);
    const plan = await this.proxies.plan(domains, proxyId);
    if (!address || findPattern(plan.patterns, address.hostname) === undefined) {
      throw new BrowserRpcError("INVALID_ARGUMENT", "The page is not on one of the domains.");
    }
    await this.proxies.set(BROWSER_DEFAULT_PARTITION, plan);
    return this.openUserTab(address.href);
  }

  /**
   * Whether this page may have the saved password now. The user must have asked for it
   * a moment ago: a script that the Agent left in the page can ask at any time.
   */
  takeAutofillPermit(contents: WebContents): boolean {
    const permit = this.autofillPermit;
    const tabId = this.webContentsToTabId.get(contents.id);
    if (!tabId || permit?.tabId !== tabId) return false;
    this.autofillPermit = null;
    if (Date.now() > permit.expiresAt || URL.parse(contents.getURL())?.origin !== permit.origin) return false;
    const tab = this.tabs.get(tabId);
    const lock = this.locks.get(tabId);
    if (!tab || !lock) return false;
    // Hard P0-1 boundary: ONLY persistent main profile AND NEVER while agent-locked.
    return tab.partition === BROWSER_DEFAULT_PARTITION && lock.owner.kind !== "agent";
  }

  /** Explicit user-gesture autofill trigger (never silent/automatic). */
  triggerManualAutofill(tabId?: string): boolean {
    const targetId = tabId ?? this.activeTabId;
    if (!targetId) return false;
    const tab = this.tabs.get(targetId);
    const lock = this.locks.get(targetId);
    if (!tab?.view || tab.view.webContents.isDestroyed() || !lock) return false;
    if (tab.partition !== BROWSER_DEFAULT_PARTITION || lock.owner.kind === "agent") return false;
    this.autofillPermit = {
      tabId: targetId,
      origin: URL.parse(tab.view.webContents.getURL())?.origin,
      expiresAt: Date.now() + AUTOFILL_PERMIT_MS,
    };
    tab.view.webContents.send("browser:trigger-autofill");
    return true;
  }

  /** Focuses the active tab view when it is mounted in the main window. */
  focusActiveTab(): void {
    const tab = this.activeTabId ? this.tabs.get(this.activeTabId) : null;
    if (tab?.mountedIn === "main" && tab.view && !tab.view.webContents.isDestroyed()) {
      tab.view.webContents.focus();
    }
  }

  /** Gives the keyboard to the page on screen, unless an Agent has it or there is none. */
  focusShownPage(): void {
    const tab = this.activeTabId ? this.tabs.get(this.activeTabId) : null;
    if (!tab?.view || tab.view.webContents.isDestroyed() || !this.isShown(tab) || this.hidesPage(tab)) return;
    if (this.locks.get(tab.tabId)?.owner.kind !== "agent") tab.view.webContents.focus();
  }

  /**
   * The strip of the workbench also has cloud tabs and files, which this host does not know. While the
   * workbench takes them, the keys for changing and closing tabs inside a page go by that strip.
   */
  setWorkbenchTakesTabShortcuts(takes: boolean): void {
    this.workbenchTakesTabShortcuts = takes;
  }

  snapshot(): LocalBrowserHostSnapshot {
    const summaries: LocalBrowserTabSummary[] = [];
    for (const tab of this.tabs.values()) {
      const lock = this.locks.get(tab.tabId);
      const wc = tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
      // An empty tab reports no page at all, which is what makes the workbench
      // show its empty state and its own "new tab" label.
      const empty = this.isEmptyTab(tab);
      const url = empty ? "" : wc ? wc.getURL() : tab.discarded?.url ?? "";
      const title = empty ? "" : wc ? wc.getTitle() : tab.discarded?.title ?? "";
      const favicon = empty ? null : tab.favicon ?? tab.discarded?.favicon ?? null;
      let secure = true;
      try {
        secure = url === "" || new URL(url).protocol === "https:";
      } catch {
        secure = true;
      }
      const owner = lock?.owner ?? { kind: "none" as const };
      const threadId = owner.kind === "agent" ? owner.threadId : owner.kind === "human" ? owner.pausedThreadId : undefined;
      summaries.push({
        tabId: tab.tabId,
        url,
        title,
        canGoBack: wc ? wc.navigationHistory.canGoBack() : false,
        canGoForward: wc ? wc.navigationHistory.canGoForward() : false,
        secure,
        loading: !empty && wc !== null && wc.isLoadingMainFrame(),
        ...(favicon ? { favicon } : {}),
        partition: tab.partition,
        isEphemeral: isEphemeralPartition(tab.partition),
        createdBy: tab.createdBy,
        ownerKind: owner.kind,
        ...(owner.kind === "agent" ? { ownerLabel: owner.label } : {}),
        ...(threadId ? { threadId } : {}),
        ...(owner.kind === "human" ? { humanControlSince: new Date(owner.enteredAt).toISOString() } : {}),
        ...(owner.kind === "human" && owner.handoffReason ? { handoffReason: owner.handoffReason } : {}),
        ...(owner.kind === "human" && owner.reason === "page_crashed" ? { pageCrashed: true } : {}),
        ...(tab.failure ? { failure: tab.failure } : {}),
        memoryState: tab.memoryState,
        unsettled: lock?.unsettled ?? false,
        epoch: lock?.epoch ?? 0,
        active: tab.tabId === this.activeTabId,
      });
    }
    return {
      tabs: summaries,
      activeTabId: this.activeTabId,
      agentRunningCount: this.locks.agentTabCount(),
      opensPrivateTabs: true,
      canReopenClosedTab: this.closedUserTabs.length > 0,
    };
  }

  /** Panel geometry update from workbench React shell. */
  setPanelBounds(rect: PixelRect): void {
    if (!isPanelRectUsable(rect)) return;
    if (
      this.panelRect &&
      this.panelRect.x === rect.x &&
      this.panelRect.y === rect.y &&
      this.panelRect.width === rect.width &&
      this.panelRect.height === rect.height
    ) {
      return;
    }
    this.panelRect = rect;
    this.syncPresentation();
  }

  setPanelVisible(visible: boolean): void {
    const wasVisible = this.panelVisible;
    this.panelVisible = visible;
    if (!visible && wasVisible) {
      this.panelHiddenSince = Date.now();
    } else if (visible) {
      this.panelHiddenSince = null;
      if (!this.activeTabId) {
        const fallbackId = pickFallbackActiveTabId(this.stripCandidates());
        if (fallbackId) {
          this.activeTabId = fallbackId;
        } else {
          this.openUserTab();
        }
      }
    }
    const active = this.activeTabId ? this.tabs.get(this.activeTabId) : null;
    if (visible && active?.memoryState === "discarded") this.restoreDiscardedTab(active);
    this.syncPresentation();
    if (visible && !wasVisible) {
      // A covered panel leaves the keyboard with the dialog above it.
      if (!this.panelCovered && active?.view && !active.view.webContents.isDestroyed()) {
        const lock = this.locks.get(active.tabId);
        if (lock?.owner.kind !== "agent" && !this.hidesPage(active)) active.view.webContents.focus();
      }
    }
    this.emitSnapshot();
  }

  /**
   * A native view paints above everything the workbench draws, its dialogs
   * included, so the page steps aside while one is open. The panel still counts
   * as visible: the tab keeps its size, is not hibernated, and takes no focus
   * when it comes back.
   */
  setPanelCovered(covered: boolean): void {
    if (this.panelCovered === covered) return;
    this.panelCovered = covered;
    this.syncPresentation();
  }

  /**
   * What the panel shows right now, for the workbench to leave in its place
   * while a dialog covers it. JPEG, because encoding a panel as PNG takes ten
   * times as long and the dialog is waiting. `null` when there is no picture:
   * nothing is on screen, or the window is not being composited.
   */
  async capturePanel(): Promise<Uint8Array | null> {
    const tab = this.activeTabId ? this.tabs.get(this.activeTabId) : null;
    if (!tab?.view || tab.mountedIn !== "main" || tab.view.webContents.isDestroyed() || this.hidesPage(tab)) {
      return null;
    }
    const image = await tab.view.webContents.capturePage().catch(() => null);
    return image && !image.isEmpty() ? image.toJPEG(80) : null;
  }

  /**
   * Captures a small JPEG thumbnail for a live tab and caches it in memory only
   * (cleared when the tab closes). Never wakes discarded tabs or clears an existing
   * cached thumbnail when an offscreen capture returns an empty frame. A page that
   * crashed or did not load has none.
   */
  async captureTabThumbnail(
    tabId: string,
    options?: { readonly force?: boolean },
  ): Promise<string | null> {
    const tab = this.tabs.get(tabId);
    if (!tab) return null;
    if (!tab.view || tab.view.webContents.isDestroyed() || tab.memoryState === "discarded") {
      return tab.thumbnail;
    }
    const currentUrl = tab.view.webContents.getURL();
    if (tab.failure || !currentUrl || currentUrl === "about:blank") {
      tab.thumbnail = null;
      return null;
    }
    const now = Date.now();
    if (!options?.force && tab.thumbnail && now - tab.thumbnailCapturedAt < THUMBNAIL_MIN_INTERVAL_MS) {
      return tab.thumbnail;
    }
    return this.enqueueTabScreenshot(tab, async () => {
      if (this.disposed || tab.failure || !tab.view || tab.view.webContents.isDestroyed() || tab.memoryState === "discarded") {
        return tab.thumbnail;
      }
      const image = await tab.view.webContents.capturePage().catch(() => null);
      if (!image || image.isEmpty() || tab.failure) return tab.thumbnail;
      const resized = image.getSize().width > THUMBNAIL_WIDTH
        ? image.resize({ width: THUMBNAIL_WIDTH, quality: "good" })
        : image;
      const jpeg = resized.toJPEG(THUMBNAIL_JPEG_QUALITY);
      if (jpeg.length === 0) return tab.thumbnail;
      tab.thumbnail = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
      tab.thumbnailCapturedAt = Date.now();
      return tab.thumbnail;
    });
  }

  /**
   * Returns JPEG thumbnail data URLs for requested (or active agent/handoff) tabs.
   * When `refresh` is true, live tabs are refreshed on demand (bounded by
   * `THUMBNAIL_MIN_INTERVAL_MS`); otherwise cached thumbnails are returned with a
   * one-shot capture only for live tabs that do not have one yet.
   */
  async captureTabThumbnails(options?: {
    readonly tabIds?: readonly string[];
    readonly refresh?: boolean;
  }): Promise<Record<string, string>> {
    const requested = options?.tabIds ? new Set(options.tabIds) : null;
    const targets: ManagedTab[] = [];
    for (const tab of this.tabs.values()) {
      if (requested) {
        if (!requested.has(tab.tabId)) continue;
      } else {
        const owner = this.locks.get(tab.tabId)?.owner;
        if (!owner || owner.kind === "none") continue;
      }
      targets.push(tab);
    }
    const entries = await Promise.all(
      targets.map(async (tab) => {
        const shouldCapture = options?.refresh === true || tab.thumbnail === null;
        const dataUrl = shouldCapture
          ? await this.captureTabThumbnail(tab.tabId)
          : tab.thumbnail;
        return dataUrl ? ([tab.tabId, dataUrl] as const) : null;
      }),
    );
    const result: Record<string, string> = {};
    for (const entry of entries) {
      if (entry) result[entry[0]] = entry[1];
    }
    return result;
  }

  /** Opens a tab for the user. */
  openUserTab(initialUrl?: string): string {
    const running = initialUrl && this.showRunningDownload(initialUrl);
    if (running) return running;
    const tabId = `tab_${randomUUID().slice(0, 12)}`;
    this.locks.registerTab({
      tabId,
      partition: BROWSER_DEFAULT_PARTITION,
      createdBy: "user",
      url: initialUrl ?? "",
    });
    const tab = this.createManagedTab({
      tabId,
      partition: BROWSER_DEFAULT_PARTITION,
      createdBy: "user",
      driverKey: tabId,
    });
    this.activeTabId = tab.tabId;
    // Ensure openUserTab also commits about:blank when no URL is given.
    if (initialUrl) {
      const parsed = normalizeAddress(initialUrl);
      if (parsed) void tab.view!.webContents.loadURL(parsed.href);
    } else {
      void tab.view!.webContents.loadURL("about:blank");
    }
    this.syncPresentation();
    this.emitSnapshot();
    return tabId;
  }

  /**
   * Opens a tab for what the page in `from` opens when the user clicks there. `popup`
   * is the page that Chromium has made for it, which can still reach the one that
   * opened it: many sign-ins report back that way. There is none for a link that the
   * user opens in the background.
   */
  private openPopupForUser(from: ManagedTab, details: HandlerDetails, popup: WebContents | undefined): WebContents {
    const tabId = `tab_${randomUUID().slice(0, 12)}`;
    const { partition, ephemeralContextId } = from;
    const { createdBy } = this.locks.registerTab({
      tabId,
      partition,
      createdBy: ephemeralContextId ? from.createdBy : "user",
      likeTab: from.tabId,
      url: details.url,
    });
    const tab = this.createManagedTab({
      tabId,
      partition,
      createdBy,
      autofills: from.autofills,
      ...(ephemeralContextId ? { ephemeralContextId } : {}),
      openerTabId: from.tabId,
      driverKey: tabId,
      ...(popup ? { popup } : {}),
    });
    const { webContents } = tab.view!;
    if (!popup) void webContents.loadURL(details.url, loadOptionsOf(details));
    if (details.disposition !== "background-tab") this.activeTabId = tabId;
    this.syncPresentation();
    this.emitSnapshot();
    return webContents;
  }

  /** Shows an open popup when the page that opened it sends it somewhere for the user, as a second click on a sign-in does. */
  private showReusedPopup(popup: ManagedTab, initiator: WebFrameMain | null | undefined): void {
    const opener = popup.openerTabId ? this.tabs.get(popup.openerTabId) : undefined;
    const page = opener && this.getTabWebContents(opener.tabId);
    if (!page || initiator?.top?.frameTreeNodeId !== page.mainFrame.frameTreeNodeId) return;
    if (this.locks.get(opener.tabId)?.owner.kind === "agent" || Date.now() - opener.lastInputAt >= USER_ACTIVATION_MS) return;
    opener.lastInputAt = 0;
    this.selectTab(popup.tabId);
  }

  /** Closes a tab that its page is done with, and goes back to the one it came from. */
  private closeFinishedTab(tab: ManagedTab): void {
    setImmediate(() => {
      if (this.disposed || this.tabs.get(tab.tabId) !== tab) return;
      if (tab.openerTabId && this.activeTabId === tab.tabId) this.selectTab(tab.openerTabId);
      void this.closeTab(tab.tabId);
    });
  }

  /** Opens a blank tab for an Agent. A tab opened from another one shares its profile. */
  openAgentTab(input: {
    readonly identity: AgentClaimIdentity;
    readonly mode?: "persistent" | "ephemeral";
    readonly from?: { readonly tab: ManagedTab; readonly asOpener: boolean };
  }): { readonly tabId: string; readonly epoch: number } {
    const from = input.from?.tab;
    const tabId = `tab_${randomUUID().slice(0, 12)}`;
    let partition = from?.partition ?? BROWSER_DEFAULT_PARTITION;
    let ephemeralContextId = from?.ephemeralContextId;
    if (!from && input.mode === "ephemeral") {
      ephemeralContextId = `eph_${tabId}`;
      partition = this.ephemeralPool.acquire(ephemeralContextId);
    }
    const { epoch } = this.locks.registerTab({
      tabId,
      partition,
      createdBy: "agent",
      agent: input.identity,
    });
    const tab = this.createManagedTab({
      tabId,
      partition,
      createdBy: "agent",
      ...(ephemeralContextId ? { ephemeralContextId } : {}),
      ...(from && input.from.asOpener ? { openerTabId: from.tabId } : {}),
      driverKey: from?.driverKey ?? tabId,
    });
    // Commit an initial blank document so CDP attaches.
    void tab.view!.webContents.loadURL("about:blank");
    // An operation that opens a tab works on it until the operation ends.
    for (const operation of this.operations) {
      if (operation.controllerId !== input.identity.controllerId) continue;
      this.keepAwake(operation, tab);
      if (operation.tab.driverKey === tab.driverKey) operation.used.add(tab);
    }
    this.revealAgentTab(tab.tabId);
    return { tabId, epoch };
  }

  /**
   * Surfaces an agent tab in the panel without auto-switching away from an
   * existing active tab or opening a collapsed panel.
   */
  revealAgentTab(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    if (activatesAgentTab({ isEphemeral: isEphemeralPartition(tab.partition), hasActiveTab: this.activeTabId !== null })) {
      this.activeTabId = tab.tabId;
      if (tab.memoryState === "discarded") {
        this.restoreDiscardedTab(tab);
      }
    }
    this.syncPresentation();
    this.emitSnapshot();
  }

  selectTab(tabId: string): boolean {
    const tab = this.tabs.get(tabId);
    if (!tab || !isInTabStrip(this.stripCandidate(tab))) return false;
    this.activeTabId = tabId;
    tab.lastActiveAt = Date.now();
    this.locks.recordHumanInput(tabId);
    if (tab.memoryState === "discarded") {
      this.restoreDiscardedTab(tab);
    }
    this.syncPresentation();
    this.emitSnapshot();
    return true;
  }

  async closeTab(tabId: string, options?: { readonly deferEmit?: boolean }): Promise<boolean> {
    const tab = this.tabs.get(tabId);
    if (!tab) return false;
    const ownerKind = this.locks.get(tabId)?.owner.kind ?? "none";
    if (!isEphemeralPartition(tab.partition) && ownerKind !== "agent") {
      const wc = tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
      const closedUrl = wc ? wc.getURL() : tab.discarded?.url ?? "";
      const closedTitle = wc ? wc.getTitle() : tab.discarded?.title ?? "";
      if (closedUrl && /^https?:\/\//i.test(closedUrl)) {
        this.closedUserTabs.push({ url: closedUrl, title: closedTitle });
        if (this.closedUserTabs.length > CLOSED_USER_TABS_MAX) {
          this.closedUserTabs.shift();
        }
      }
    }
    const adjacentTabId = pickAdjacentTabId(this.stripCandidates(), tabId);
    this.tabs.delete(tabId);
    this.locks.onTabClosed(tabId);
    this.documentProxyState.clear(tabId);
    this.relay.unregisterTab(tabId);
    this.releaseDriver(tab);
    this.destroyTabView(tab);
    this.leaveActiveTab(tab, adjacentTabId);
    if (!options?.deferEmit) {
      this.syncPresentation();
      this.driver.scheduleIdleCheck();
      this.emitSnapshot();
    }
    if (tab.ephemeralContextId && ![...this.tabs.values()].some((other) => other.ephemeralContextId === tab.ephemeralContextId)) {
      try {
        await this.ephemeralPool.release(tab.ephemeralContextId, async (slot) => {
          await this.proxies.clear(slot);
          await scrubEphemeralSession(session.fromPartition(slot));
        });
      } catch (error) {
        // The tab has closed all the same, and nothing uses its storage again.
        console.warn("Could not clear a private space", error instanceof Error ? error.message : error);
      }
    }
    return true;
  }

  /** Reopens the most recently closed non-ephemeral user tab (Cmd/Ctrl+Shift+T). */
  reopenClosedTab(): string | null {
    const last = this.closedUserTabs.pop();
    if (!last) return null;
    return this.openUserTab(last.url);
  }

  /** Closes all other visible non-agent tabs. */
  async closeOtherTabs(keepTabId: string): Promise<number> {
    if (!this.tabs.has(keepTabId)) return 0;
    const toClose = [...this.tabs.values()]
      .filter((tab) => {
        if (tab.tabId === keepTabId) return false;
        const candidate = this.stripCandidate(tab);
        return isInTabStrip(candidate) && candidate.ownerKind !== "agent";
      })
      .map((tab) => tab.tabId);
    if (toClose.length === 0) return 0;
    for (const id of toClose) {
      await this.closeTab(id, { deferEmit: true });
    }
    this.syncPresentation();
    this.driver.scheduleIdleCheck();
    this.emitSnapshot();
    return toClose.length;
  }

  /** Closes all visible non-agent tabs positioned after `anchorTabId` in the tab strip. */
  async closeTabsToRight(anchorTabId: string): Promise<number> {
    const visible = [...this.tabs.values()].filter((tab) => isInTabStrip(this.stripCandidate(tab)));
    const anchorIdx = visible.findIndex((tab) => tab.tabId === anchorTabId);
    if (anchorIdx < 0) return 0;
    const toClose = visible
      .slice(anchorIdx + 1)
      .filter((tab) => (this.locks.get(tab.tabId)?.owner.kind ?? "none") !== "agent")
      .map((tab) => tab.tabId);
    if (toClose.length === 0) return 0;
    for (const id of toClose) {
      await this.closeTab(id, { deferEmit: true });
    }
    this.syncPresentation();
    this.driver.scheduleIdleCheck();
    this.emitSnapshot();
    return toClose.length;
  }

  /** Reorders managed tabs to match `orderedTabIds` while keeping unlisted tabs intact. */
  reorderTabs(orderedTabIds: readonly string[]): boolean {
    if (orderedTabIds.length < 2) return false;
    const desired = orderedTabIds.filter((id, idx) => this.tabs.has(id) && orderedTabIds.indexOf(id) === idx);
    if (desired.length < 2) return false;
    const desiredSet = new Set(desired);
    const ordered: ManagedTab[] = [];
    let cursor = 0;
    for (const tab of this.tabs.values()) {
      if (desiredSet.has(tab.tabId)) {
        ordered.push(this.tabs.get(desired[cursor++]!)!);
      } else {
        ordered.push(tab);
      }
    }
    this.tabs.clear();
    for (const tab of ordered) this.tabs.set(tab.tabId, tab);
    this.emitSnapshot();
    return true;
  }

  /** Reloads a specific non-agent tab (restoring it first if discarded). */
  reloadTab(tabId: string): boolean {
    const tab = this.tabs.get(tabId);
    if (!tab) return false;
    if (this.locks.get(tabId)?.owner.kind === "agent") return false;
    if (tab.memoryState === "discarded") {
      this.restoreDiscardedTab(tab);
      return true;
    }
    const wc = tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
    if (!wc) return false;
    wc.reload();
    return true;
  }

  /** Copies a tab's current URL to the system clipboard. */
  copyTabUrl(tabId: string): boolean {
    const tab = this.tabs.get(tabId);
    if (!tab) return false;
    const wc = tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
    const url = wc ? wc.getURL() : tab.discarded?.url ?? "";
    if (!url || isBlankUrl(url)) return false;
    clipboard.writeText(url);
    return true;
  }

  private stripCandidate(tab: ManagedTab) {
    return {
      tabId: tab.tabId,
      isEphemeral: isEphemeralPartition(tab.partition),
      ownerKind: this.locks.get(tab.tabId)?.owner.kind ?? "none",
    };
  }

  private stripCandidates() {
    return [...this.tabs.values()].map((tab) => this.stripCandidate(tab));
  }

  /** Makes another tab the active one when `tab` was it and is no longer in the strip. */
  private leaveActiveTab(tab: ManagedTab, preferredTabId: string | null = null): void {
    if (this.activeTabId !== tab.tabId) return;
    if (this.tabs.has(tab.tabId) && isInTabStrip(this.stripCandidate(tab))) return;
    this.activeTabId = pickFallbackActiveTabId(this.stripCandidates(), preferredTabId);
    const next = this.activeTabId ? this.tabs.get(this.activeTabId)! : null;
    if (next?.memoryState === "discarded") this.restoreDiscardedTab(next);
  }

  /** Explicit human takeover button handler. */
  humanTakeover(tabId?: string): boolean {
    const targetId = tabId ?? this.activeTabId;
    if (!targetId) return false;
    const res = this.locks.humanTakeover(targetId);
    if (!res) return false;
    // Immediately sever agent CDP access on this tab. The page driver stops what works on it.
    void this.relay.sync();
    this.leavePageToUser(targetId);
    this.syncPresentation();
    this.emitSnapshot();
    return true;
  }

  /** Explicit human handback ("交还给 Agent") button handler. */
  async humanHandback(tabId?: string): Promise<
    | { readonly ok: true; readonly event: HandbackEvent | null }
    | { readonly ok: false; readonly reason: "page_not_responding" }
  > {
    const targetId = tabId ?? this.activeTabId;
    if (!targetId) return { ok: true, event: null };
    const tab = this.tabs.get(targetId);
    if (!(await this.answers(targetId))) return { ok: false, reason: "page_not_responding" };
    if (tab?.view && !tab.view.webContents.isDestroyed()) {
      this.locks.updatePageMeta(targetId, {
        url: tab.view.webContents.getURL(),
        title: tab.view.webContents.getTitle(),
      });
    } else if (tab?.discarded) {
      this.locks.updatePageMeta(targetId, {
        url: tab.discarded.url,
        title: tab.discarded.title,
      });
    }
    // The Agent cannot work on a crashed page.
    if (this.isCrashed(targetId)) this.getTabWebContents(targetId)?.reload();
    const event = this.locks.humanHandback(targetId);
    if (event && tab) {
      // A popup that opened while the user had the page has no size of its own yet.
      if (!tab.page) this.setAgentPage(tab, this.sizeOf(tab));
      tab.lastActiveAt = tab.lastAgentActivityAt = Date.now();
    }
    if (event) this.options.onHandback?.(event);
    if (tab) this.leaveActiveTab(tab);
    this.syncPresentation();
    this.emitSnapshot();
    return { ok: true, event };
  }

  private isCrashed(tabId: string): boolean {
    return this.tabs.get(tabId)?.failure?.kind === "crash";
  }

  /** Whether the page of a tab responds. One that sleeps or crashed is loaded again before anybody works on it. */
  private async answers(tabId: string): Promise<boolean> {
    const contents = this.getTabWebContents(tabId);
    if (!contents || this.isCrashed(tabId)) return true;
    return Promise.race([
      // The WebContents would wait until the page has loaded completely.
      contents.mainFrame.executeJavaScript("0").then(() => true, () => true),
      delay(PAGE_CHECK_TIMEOUT_MS, false, { ref: false }),
    ]);
  }

  /** The user ends the work of an Agent on a tab. It stays open, except a private one, which nobody could use any more. */
  async humanEndAgentControl(tabId?: string): Promise<boolean> {
    const targetId = tabId ?? this.activeTabId;
    const tab = targetId && this.tabs.get(targetId);
    if (!tab) return false;
    if (isEphemeralPartition(tab.partition)) return this.closeTab(targetId);
    this.locks.humanEndAgentControl(targetId);
    this.leaveActiveTab(tab);
    this.syncPresentation();
    this.leaveAgent([targetId]);
    return true;
  }

  /**
   * Ends the work of an Agent that cannot continue on the tab it has just got back. Null when
   * the tab has changed hands since, for example because the user took it over again.
   */
  async endAfterHandback(event: HandbackEvent): Promise<{ readonly tabClosed: boolean } | null> {
    const tab = this.tabs.get(event.tabId);
    if (!tab || this.locks.get(event.tabId)?.epoch !== event.epoch) return null;
    await this.humanEndAgentControl(event.tabId);
    return { tabClosed: isEphemeralPartition(tab.partition) };
  }

  /** Releases an Agent's lock on `tabId` back to default state ("none"). */
  releaseAgentTab(tabId: string, controllerId: string): boolean {
    if (!this.locks.releaseTab(tabId, controllerId)) return false;
    this.leaveAgent([tabId]);
    return true;
  }

  /** Releases all active Agent locks held by `controllerId` back to default state ("none"). */
  releaseAgentController(controllerId: string): string[] {
    const released = this.locks.releaseController(controllerId);
    if (released.length > 0) this.leaveAgent(released);
    return released;
  }

  /** Cuts the Agent off from tabs that it no longer holds. */
  private leaveAgent(tabIds: readonly string[]): void {
    // An ordinary tab fills the panel.
    for (const tabId of tabIds) {
      const tab = this.tabs.get(tabId);
      if (tab) this.setAgentPage(tab, null);
    }
    // The user may now see why a page did not load.
    this.syncPresentation();
    this.emitSnapshot();
    for (const tabId of tabIds) {
      this.detachDebugger(tabId);
      const tab = this.tabs.get(tabId);
      if (!tab) continue;
      // The next Agent must not get the connection of this one.
      this.releaseDriver(tab);
      tab.driverKey = `tab_${randomUUID().slice(0, 12)}`;
    }
    this.driver.scheduleIdleCheck();
  }

  /** Claims a default-state tab, or one that this Agent handed to the user, for `controllerId`. */
  async claimAgentTab(tabId: string, controllerId: string, signal: AbortSignal): Promise<LockResult<TabControlState>> {
    // A page with an open dialog does not answer, and only the user can close the dialog.
    const answers = this.locks.get(tabId)?.owner.kind === "agent" || await this.answers(tabId);
    // Nobody waits for the tab any more.
    signal.throwIfAborted();
    const claimed = this.locks.claimForAgent(
      tabId,
      { controllerId, threadId: controllerId, label: `Agent (${controllerId})` },
      { answers, crashed: this.isCrashed(tabId) },
    );
    if (!claimed.ok) return claimed;
    const tab = this.tabs.get(tabId)!;
    // The page stays as the user left it.
    if (!tab.page) this.setAgentPage(tab, this.sizeOf(tab));
    this.leaveActiveTab(tab);
    if (tab.memoryState === "discarded") this.restoreDiscardedTab(tab);
    tab.lastActiveAt = tab.lastAgentActivityAt = Date.now();
    this.revealAgentTab(tabId);
    return claimed;
  }

  /** Hands a tab to the user, who opens it from the notice in the conversation. */
  agentHandoffTab(tabId: string, controllerId: string, reason: string): ReturnType<TabLockRegistry["agentHandoff"]> {
    const res = this.locks.agentHandoff(tabId, controllerId, reason);
    if (!res.ok) return res;
    void this.captureTabThumbnail(tabId, { force: true });
    void this.relay.sync();
    this.leavePageToUser(tabId);
    this.syncPresentation();
    this.emitSnapshot();
    return res;
  }

  /**
   * Wakes only the target. A script can also use any live tab of this Agent,
   * so none of those may sleep during the operation. Only used tabs renew their hold.
   */
  async runAgentOperation(
    tabId: string,
    controllerId: string,
    method: DriverMethod,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown> {
    const { webContents } = this.wakeAgentTab(tabId, controllerId, method);
    const tab = this.tabs.get(tabId)!;
    const operation = { tab, controllerId, awake: new Set<ManagedTab>(), used: new Set([tab]) };
    this.operations.add(operation);
    for (const { tabId: ownId } of this.locks.tabsOwnedBy(controllerId)) {
      const own = this.tabs.get(ownId);
      if (own) this.keepAwake(operation, own);
    }
    try {
      const { targetId } = await this.targetInfo(tab, webContents);
      return await this.driver.invoke({ controllerId, driverKey: tab.driverKey, method, input: { ...input, tabId: targetId } }, signal);
    } catch (error) {
      signal.throwIfAborted();
      throw this.operationError(error, tabId, controllerId, method);
    } finally {
      void this.captureTabThumbnail(tab.tabId);
      this.operations.delete(operation);
      const now = Date.now();
      for (const used of operation.used) used.lastActiveAt = used.lastAgentActivityAt = now;
      for (const awake of operation.awake) this.holdBackgroundRendering(awake, false);
    }
  }

  /** Films the tab for the Agent that holds it, until `stopRecording` or until the Agent loses the tab. */
  async startRecording(tabId: string, controllerId: string, options: RecordingOptions, signal: AbortSignal): ReturnType<TabRecordings["start"]> {
    const { webContents: contents } = this.wakeAgentTab(tabId, controllerId, "record");
    const tab = this.tabs.get(tabId)!;
    this.holdBackgroundRendering(tab, true);
    const { width, height } = tab.page?.size ?? tab.view!.getBounds();
    const page = { contents, width, height, deviceScale: screen.getPrimaryDisplay().scaleFactor };
    const released = () => {
      tab.lastActiveAt = tab.lastAgentActivityAt = Date.now();
      this.holdBackgroundRendering(tab, false);
    };
    try {
      return await this.recordings.start(tabId, controllerId, page, options, released, signal);
    } catch (error) {
      // The Agent may have lost the tab meanwhile, which says more.
      this.wakeAgentTab(tabId, controllerId, "record");
      throw error;
    }
  }

  /** The recording of a tab, which may have ended or closed since. Null when this Agent has none. */
  stopRecording(tabId: string, controllerId: string): ReturnType<TabRecordings["stop"]> {
    return this.recordings.stop(tabId, controllerId);
  }

  /** Why the recording of a tab has to end: only what its Agent does there may be in it. */
  private recordingCut(tabId: string, controllerId: string): RecordingCut | null {
    const owner = this.locks.get(tabId)?.owner;
    if (!owner) return "tab_closed";
    if (owner.kind === "human") return owner.reason === "page_crashed" ? "page_crashed" : "user_control";
    return owner.kind === "agent" && owner.controllerId === controllerId ? null : "released";
  }

  /** Lets the running operation of an Agent use a file of the user, by the ID it returns. */
  stageFile(controllerId: string, path: string): string {
    const stagedFileId = `file_${randomUUID()}`;
    this.stagedFiles.set(stagedFileId, { controllerId, path });
    return stagedFileId;
  }

  unstageFile(stagedFileId: string): void {
    this.stagedFiles.delete(stagedFileId);
  }

  /**
   * Navigation helpers for the currently active tab (human UI controls). They do
   * nothing while an Agent controls the tab: only the takeover button interrupts it.
   */
  navigateActive(input: string): boolean {
    // `false` means the address is not one we can open; the workbench says so.
    const url = normalizeAddress(input);
    if (!url) return false;
    if (this.showRunningDownload(url.href)) return true;
    const tab = this.activeTabId ? this.tabs.get(this.activeTabId) : null;
    if (!tab) {
      // The last tab can be closed while the panel stays open.
      this.openUserTab(url.href);
      return true;
    }
    if (this.locks.get(tab.tabId)?.owner.kind === "agent") return true;
    if (tab.memoryState === "discarded") this.restoreDiscardedTab(tab);
    void tab.view!.webContents.loadURL(url.href);
    return true;
  }

  backActive(): void {
    const wc = this.userActivePage();
    if (wc?.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
  }

  forwardActive(): void {
    const wc = this.userActivePage();
    if (wc?.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  }

  reloadActive(): void {
    const tab = this.activeTabId ? this.tabs.get(this.activeTabId) : null;
    const download = tab && this.isEmptyTab(tab) ? this.userDownloads.latestOf(tab.tabId) : null;
    if (download) this.retryUserDownload(download.id);
    else this.userActivePage()?.reload();
  }

  stopActive(): void {
    this.userActivePage()?.stop();
  }

  private cycleTab(direction: 1 | -1): boolean {
    const nextId = pickCycledTabId(this.stripCandidates(), this.activeTabId, direction);
    if (!nextId) return false;
    return this.selectTab(nextId);
  }

  private passTabShortcut(shortcut: "next-tab" | "prev-tab" | "close-tab", tabId: string): boolean {
    if (!this.workbenchTakesTabShortcuts) return false;
    this.focusWorkbench();
    this.options.onTabShortcut?.(shortcut, tabId);
    return true;
  }

  private focusWorkbench(): void {
    const mainWin = this.options.getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.focus();
  }

  private requestFocusAddress(): void {
    this.focusWorkbench();
    this.options.onFocusAddressRequested?.();
  }

  /** Loads the page again after an import, also while an Agent holds the tab. */
  reloadAfterImport(tabId: string): void {
    this.getTabWebContents(tabId)?.reload();
  }

  /** Downloads a file again that failed, was canceled, or is there already. */
  retryUserDownload(id: string): boolean {
    const download = this.userDownloads.get(id);
    if (!download || download.state === "saving") return false;
    const contents = this.getTabWebContents(this.showDownload(download));
    const address = contents && this.userDownloads.repeat(id);
    if (!address) return false;
    contents.downloadURL(address);
    return true;
  }

  revealUserDownload(id: string): boolean {
    const path = this.userDownloads.pathOf(id);
    if (!path) return false;
    shell.showItemInFolder(path);
    return true;
  }

  /** Goes to the download of this address that has not ended yet, so that a second click does not start another. */
  private showRunningDownload(input: string): string | null {
    const address = normalizeAddress(input);
    const running = address && this.userDownloads.running(address.href);
    return running ? this.showDownload(running) : null;
  }

  /** Selects the tab of a download. Without one that the user can use, the download moves to the tab on screen or a new one. */
  private showDownload({ id, tabId }: UserDownload): string {
    const isAgents = (candidate: string) => this.locks.get(candidate)?.owner.kind === "agent";
    if (!isAgents(tabId) && this.selectTab(tabId)) return tabId;
    const target = this.activeTabId && !isAgents(this.activeTabId) ? this.activeTabId : this.openUserTab();
    this.selectTab(target);
    this.userDownloads.moveTo(id, target);
    return target;
  }

  /** The page of the active tab, unless an Agent controls it. */
  private userActivePage(): WebContents | null {
    if (!this.activeTabId || this.locks.get(this.activeTabId)?.owner.kind === "agent") return null;
    return this.getTabWebContents(this.activeTabId);
  }

  activeUrl(): string {
    const tab = this.activeTabId ? this.tabs.get(this.activeTabId) : null;
    if (!tab) return "";
    if (this.isEmptyTab(tab)) return this.userDownloads.latestOf(tab.tabId)?.url ?? "";
    if (tab.view && !tab.view.webContents.isDestroyed()) return tab.view.webContents.getURL();
    return tab.discarded?.url ?? "";
  }

  getTabWebContents(tabId: string): WebContents | null {
    const tab = this.tabs.get(tabId);
    if (!tab?.view || tab.view.webContents.isDestroyed()) return null;
    return tab.view.webContents;
  }

  /** Checks that the Agent holds the tab and gives its page, restored when it was discarded. */
  wakeAgentTab(tabId: string, controllerId: string, action: string): { readonly webContents: WebContents } {
    const auth = this.locks.authorizeAgentCommand(tabId, controllerId, { action });
    if (!auth.ok) throw new BrowserRpcError(auth.error.code, auth.error.message, { details: { ...auth.error.details } });
    const tab = this.tabs.get(tabId);
    if (tab?.memoryState === "discarded") this.restoreDiscardedTab(tab);
    if (!tab?.view || tab.view.webContents.isDestroyed()) {
      throw new BrowserRpcError("TAB_NOT_FOUND", `Tab ${tabId} is not available`, { details: { tab_id: tabId } });
    }
    tab.lastActiveAt = Date.now();
    return { webContents: tab.view.webContents };
  }

  /** Ordered graceful shutdown for `app.on("before-quit")`. */
  async shutdown(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.unbindMainZoom();
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    powerMonitor.off("suspend", this.onSuspend);
    powerMonitor.off("resume", this.onResume);
    app.off("login", this.answerProxyLogin);
    await this.recordings.shutdown();
    await this.relay.stop();
    await this.driver.shutdown();
    for (const tab of [...this.tabs.values()]) {
      this.destroyTabView(tab);
    }
    this.tabs.clear();
    await this.proxies.shutdown();
    if (this.hiddenStage && !this.hiddenStage.isDestroyed()) {
      this.hiddenStage.destroy();
    }
    this.hiddenStage = null;
  }

  private ensureHiddenStage(): BaseWindow {
    if (!this.hiddenStage || this.hiddenStage.isDestroyed()) {
      this.hiddenStage = new BaseWindow({
        show: false,
        width: DEFAULT_BACKGROUND_WIDTH,
        height: DEFAULT_BACKGROUND_HEIGHT,
      });
    }
    return this.hiddenStage;
  }

  private createManagedTab(input: {
    readonly tabId: string;
    readonly partition: string;
    readonly createdBy: TabCreator;
    readonly autofills?: boolean;
    readonly ephemeralContextId?: string;
    readonly openerTabId?: string;
    readonly driverKey: string;
    readonly popup?: WebContents;
  }): ManagedTab {
    const tab: ManagedTab = {
      tabId: input.tabId,
      partition: input.partition,
      ...(input.ephemeralContextId ? { ephemeralContextId: input.ephemeralContextId } : {}),
      createdBy: input.createdBy,
      // P0-1: NEVER mount autofill preload on ephemeral or agent-controlled tabs!
      autofills: input.autofills ?? (input.partition === BROWSER_DEFAULT_PARTITION && input.createdBy !== "agent"),
      ...(input.openerTabId ? { openerTabId: input.openerTabId } : {}),
      driverKey: input.driverKey,
      view: null,
      committed: Promise.resolve(),
      targetId: null,
      discarded: null,
      failure: null,
      memoryState: "active",
      lastActiveAt: Date.now(),
      lastAgentActivityAt: Date.now(),
      hiddenSince: null,
      lastInputAt: 0,
      syntheticInputDepth: 0,
      focusEmulated: false,
      focusIdleTimer: null,
      renderingHolds: 0,
      pointer: new AgentPointer(),
      pointerTail: Promise.resolve(),
      pointed: null,
      screenshotTail: Promise.resolve(),
      thumbnail: null,
      thumbnailCapturedAt: 0,
      favicon: null,
      faviconUrl: null,
      faviconPageOrigin: null,
      mountedIn: "none",
      shownInPanel: false,
      page: null,
      pageScale: 1,
      lastMetricsKey: "",
      pageSized: Promise.resolve(),
      lastBoundsKey: "",
      lastVisible: null,
      lastThrottled: null,
    };
    if (this.locks.get(tab.tabId)?.owner.kind === "agent") this.setAgentPage(tab, this.sizeOf(tab));
    this.tabs.set(tab.tabId, tab);
    this.attachView(tab, input.popup);
    return tab;
  }

  /** For the page of a tab, and for the popups of that page. */
  private webPreferencesOf({ partition, autofills }: ManagedTab): WebPreferences {
    return {
      partition,
      contextIsolation: true,
      sandbox: true,
      ...(autofills ? { preload: fileURLToPath(browserPagePreloadUrl) } : {}),
    };
  }

  /** Shows a new page in the tab, or `popup`, which another page has opened. */
  private attachView(tab: ManagedTab, popup?: WebContents): void {
    if (!isAllowedBrowserPartition(tab.partition)) {
      throw new Error(`Disallowed browser partition: ${tab.partition}`);
    }
    const targetSession = session.fromPartition(tab.partition);
    configureManagedBrowserSession(targetSession);

    const view = new WebContentsView(popup ? { webContents: popup } : { webPreferences: this.webPreferencesOf(tab) });
    view.setBackgroundColor("#ffffff");
    const contents = view.webContents;

    tab.view = view;
    tab.failure = null;
    tab.memoryState = "active";
    tab.hiddenSince = null;
    tab.targetId = null;
    tab.lastBoundsKey = "";
    tab.lastMetricsKey = "";
    tab.lastVisible = null;
    tab.lastThrottled = null;
    tab.committed = new Promise<void>((resolve) => {
      contents.once("did-navigate", () => resolve());
      contents.once("did-stop-loading", () => resolve());
      contents.once("destroyed", () => resolve());
    });
    contents.debugger.on("message", (_event, method, params, sessionId) => {
      this.relay.handleDebuggerEvent(tab.tabId, method, params, sessionId || undefined);
    });
    contents.debugger.on("detach", () => {
      tab.focusEmulated = false;
      tab.lastMetricsKey = "";
    });
    this.webContentsToTabId.set(contents.id, tab.tabId);
    let navigated = false;
    contents.once("did-navigate", () => { navigated = true; });
    tabByWebContentsId.set(contents.id, {
      agent: () => {
        const owner = this.locks.get(tab.tabId)?.owner;
        if (owner?.kind !== "agent") return null;
        const { controllerId } = owner;
        return {
          saveDownload: (item) => this.saveDownload(tab, controllerId, item),
          allowsPermission: (permission, origin) => this.permissionGrants.has(`${controllerId} ${permission} ${origin}`),
          isRecorded: () => this.recordings.isActive(tab.tabId),
        };
      },
      saveUserDownload: (item) => {
        // A link opened this tab, and gave a file instead of a page. The tab with the link shows the download.
        const opener = navigated ? undefined : tab.openerTabId;
        this.userDownloads.begin(item, opener ?? tab.tabId);
        if (opener) this.closeFinishedTab(tab);
      },
      onMainFrameResponse: (url, fromCache) => {
        if (tab.view !== view) return;
        this.documentProxyState.onMainFrameResponse(tab.tabId, url, fromCache);
      },
    });
    // The page closed itself, as a sign-in popup does. A view that the host drops has left the tab before.
    const { id } = contents;
    contents.once("destroyed", () => {
      if (tab.view !== view) return;
      this.webContentsToTabId.delete(id);
      tabByWebContentsId.delete(id);
      this.destroyTabView(tab);
      this.closeFinishedTab(tab);
    });

    // Only the tab on screen may ask, and never one an agent is driving.
    allowAppLinks(contents, () => {
      if (tab.mountedIn !== "main" || tab.view !== view) return null;
      if (this.locks.get(tab.tabId)?.owner.kind === "agent") return null;
      const window = this.options.getMainWindow();
      return window && !window.isDestroyed() ? window : null;
    });

    // Navigation & popup rules: hard-block non-http(s) and shell.openExternal under agent control!
    contents.setWindowOpenHandler((details) => {
      const { url } = details;
      const lock = this.locks.get(tab.tabId);
      const isAgent = lock?.owner.kind === "agent";
      // A page may open a blank popup first, and send it to the sign-in later.
      if (decideBrowserNavigation(url) === "keep" || (!isAgent && isBlankUrl(url))) {
        if (isAgent && lock.owner.kind === "agent") {
          // Spawn a child tab inheriting the agent's ownership.
          const { controllerId, threadId, label } = lock.owner;
          const opened = this.openAgentTab({ identity: { controllerId, threadId, label }, from: { tab, asOpener: true } });
          // The driver sets the blank document up first, so it sees what the page does on load.
          void this.loadPopup(opened.tabId, url, loadOptionsOf(details));
        } else if (Date.now() - tab.lastInputAt < USER_ACTIVATION_MS) {
          // One tab for each click or key, as in Chrome.
          tab.lastInputAt = 0;
          return {
            action: "allow",
            outlivesOpener: true,
            overrideBrowserWindowOptions: { webPreferences: this.webPreferencesOf(tab) },
            createWindow: (options) => this.openPopupForUser(tab, details, (options as { webContents?: WebContents }).webContents),
          };
        }
      } else if (!isAgent) {
        leaveWeb(contents, url);
      }
      return { action: "deny" };
    });

    contents.on("will-navigate", (event, url) => {
      if (decideBrowserNavigation(url) === "keep") return;
      event.preventDefault();
      const lock = this.locks.get(tab.tabId);
      if (lock?.owner.kind !== "agent") leaveWeb(contents, url);
    });

    // P0-2: Keyboard gating — ALWAYS run panelKeyHandler (voice shortcuts) first,
    // then block human keystrokes during AGENT_LOCKED while passing CDP synthetic input.
    contents.on("before-input-event", (event, input) => {
      let consumed = false;
      this.options.getPanelKeyHandler()?.(
        {
          preventDefault() {
            consumed = true;
            event.preventDefault();
          },
        },
        input,
      );
      if (consumed) return;
      const lock = this.locks.get(tab.tabId);
      if (lock?.owner.kind === "agent") {
        if (tab.syntheticInputDepth === 0) event.preventDefault();
        return;
      }
      if (this.isShown(tab)) {
        const shortcut = matchBrowserTabShortcut(input);
        if (shortcut) {
          event.preventDefault();
          if (!input.isAutoRepeat) {
            switch (shortcut) {
              case "reload":
                this.reloadActive();
                break;
              case "reload-ignore-cache":
                this.userActivePage()?.reloadIgnoringCache();
                break;
              case "back":
                this.backActive();
                break;
              case "forward":
                this.forwardActive();
                break;
              case "new-tab":
                this.openUserTab();
                this.requestFocusAddress();
                break;
              case "close-tab":
                if (!this.passTabShortcut(shortcut, tab.tabId)) void this.closeTab(tab.tabId);
                break;
              case "reopen-closed-tab":
                this.reopenClosedTab();
                break;
              case "focus-address":
                this.requestFocusAddress();
                break;
              case "next-tab":
                if (!this.passTabShortcut(shortcut, tab.tabId)) this.cycleTab(1);
                break;
              case "prev-tab":
                if (!this.passTabShortcut(shortcut, tab.tabId)) this.cycleTab(-1);
                break;
            }
          }
          return;
        }
      }
      this.locks.recordHumanInput(tab.tabId);
      tab.lastActiveAt = tab.lastInputAt = Date.now();
    });

    // P0-2: Mouse gating — during AGENT_LOCKED allow mouseWheel/mouseMove for viewing
    // and allow CDP synthetic clicks (syntheticInputDepth > 0), block human clicks.
    const wcWithMouse = contents as WebContents & {
      on(
        event: "before-mouse-event",
        listener: (event: Electron.Event, mouse: { type?: string }) => void,
      ): void;
    };
    wcWithMouse.on("before-mouse-event", (event, mouse) => {
      const lock = this.locks.get(tab.tabId);
      if (lock?.owner.kind === "agent") {
        if (tab.syntheticInputDepth > 0) return;
        const kind = mouse?.type ?? "";
        if (kind !== "mouseWheel" && kind !== "mouseMove") {
          event.preventDefault();
        }
        return;
      }
      if (mouse?.type === "mouseDown") {
        this.locks.recordHumanInput(tab.tabId);
        tab.lastActiveAt = tab.lastInputAt = Date.now();
      }
    });

    attachContextMenu(
      contents,
      () => {
        if (tab.mountedIn !== "main" || tab.view !== view) return null;
        if (this.locks.get(tab.tabId)?.owner.kind === "agent") return null;
        const window = this.options.getMainWindow();
        return window && !window.isDestroyed() ? window : null;
      },
      {
        mode: "browser",
        shouldBlock: () => this.locks.get(tab.tabId)?.owner.kind === "agent",
      },
    );

    const syncMeta = () => {
      if (contents.isDestroyed()) return;
      this.locks.updatePageMeta(tab.tabId, {
        url: contents.getURL(),
        title: contents.getTitle(),
      });
      // The first page of a new tab brings its native view on screen.
      if (tab.mountedIn === "main" && view.getVisible() === this.hidesPage(tab)) {
        this.syncPresentation();
      }
      this.emitSnapshot();
    };
    contents.on("did-start-loading", syncMeta);
    contents.on("did-navigate", syncMeta);
    contents.on("did-navigate-in-page", syncMeta);
    contents.on("did-stop-loading", () => {
      syncMeta();
      const owner = this.locks.get(tab.tabId)?.owner;
      if (owner && owner.kind !== "none") {
        void this.captureTabThumbnail(tab.tabId);
      }
    });
    contents.on("page-title-updated", syncMeta);
    contents.on("page-favicon-updated", (_event, favicons) => {
      if (contents.isDestroyed() || isEphemeralPartition(tab.partition)) return;
      const chosen = favicons.find((href) => /^(?:https?:\/\/|data:image\/)/i.test(href));
      if (!chosen || tab.faviconUrl === chosen) return;
      tab.faviconUrl = chosen;
      tab.faviconPageOrigin = URL.parse(contents.getURL())?.origin ?? null;
      void this.resolveTabFavicon(tab, contents, chosen);
    });

    // What the tab showed when a load began. It shows that again if the load gives no page, such as for a download.
    let failureBefore: TabFailure | null = null;
    contents.on("did-start-navigation", ({ isMainFrame, isSameDocument, initiator, url }) => {
      if (tab.view !== view || !isMainFrame || isSameDocument) return;
      this.documentProxyState.onNavigationStart(tab.tabId, tab.partition, url);
      this.showReusedPopup(tab, initiator);
      failureBefore = tab.failure ?? failureBefore;
      this.setFailure(tab, null);
    });
    contents.on("did-redirect-navigation", ({ isMainFrame, isSameDocument, url }) => {
      if (tab.view !== view || !isMainFrame || isSameDocument) return;
      this.documentProxyState.onNavigationRedirect(tab.tabId, tab.partition, url);
    });
    contents.on("did-navigate", (_event, nextUrl) => {
      if (tab.view !== view) return;
      this.documentProxyState.onNavigationCommit(tab.tabId, tab.partition, nextUrl);
      failureBefore = null;
      this.resizeSurface(tab, view);
      if (tab.faviconUrl && tab.faviconPageOrigin) {
        try {
          const nextOrigin = URL.parse(nextUrl)?.origin;
          if (nextOrigin && tab.faviconPageOrigin !== nextOrigin) {
            tab.favicon = null;
            tab.faviconUrl = null;
            tab.faviconPageOrigin = null;
          }
        } catch {
          // Keep existing favicon until page-favicon-updated arrives.
        }
      }
    });
    // Not did-fail-load, which also comes when a page that is on screen loses its connection.
    contents.on("did-fail-provisional-load", (_event, errorCode, code, _url, isMainFrame) => {
      if (tab.view !== view || !isMainFrame) return;
      if (errorCode === ERR_ABORTED) {
        this.documentProxyState.onNavigationAborted(tab.tabId);
        return;
      }
      this.documentProxyState.onNavigationFailed(tab.tabId);
      failureBefore = null;
      this.setFailure(tab, { kind: "load", code });
    });
    contents.on("did-stop-loading", () => {
      if (failureBefore) this.setFailure(tab, failureBefore);
      failureBefore = null;
    });
    contents.on("render-process-gone", () => {
      if (tab.view !== view) return;
      this.documentProxyState.clear(tab.tabId);
      if (this.locks.pageCrashed(tab.tabId)) {
        void this.relay.sync();
        this.leavePageToUser(tab.tabId);
      }
      this.setFailure(tab, { kind: "crash" });
    });

    // Register with CdpRelay (lazily attaches Electron debugger on first command).
    this.relay.registerTab({
      tabId: tab.tabId,
      partition: tab.partition,
      controller: () => {
        const owner = this.locks.get(tab.tabId)?.owner;
        if (owner?.kind === "agent") return { id: owner.controllerId, human: false };
        if (owner?.kind === "human" && owner.pausedControllerId) return { id: owner.pausedControllerId, human: true };
        return null;
      },
      info: () => this.targetInfo(tab, contents),
      onPageUse: (driverKey) => {
        for (const operation of this.operations) {
          if (operation.tab.driverKey === driverKey) operation.used.add(tab);
        }
      },
      sendCommand: async (method, params, sessionId) =>
        sessionId ? contents.debugger.sendCommand(method, params, sessionId) : contents.debugger.sendCommand(method, params),
      setPageSize: async (metrics) => {
        if (!tab.page) return;
        const before = tab.page;
        const { base } = before;
        const { width, height, scale: _scale, ...rest } = metrics ?? {};
        // Chromium takes 0 for the size that the page has anyway.
        this.setAgentPage(tab, base, { width: Number(width) || base.width, height: Number(height) || base.height }, rest);
        this.syncPresentation();
        try {
          await tab.pageSized;
        } catch (error) {
          if (tab.page) tab.page = before;
          this.syncPresentation();
          throw error;
        }
      },
      pageScale: () => tab.pageScale,
      reload: () => contents.reload(),
      stopLoading: () => contents.stop(),
      close: () => void this.closeTab(tab.tabId),
      beforeSyntheticInput: (method, params) => {
        const now = Date.now();
        const { steps, waitMs } = tab.pointer.follow(method, params, now);
        if (!this.isShown(tab)) return 0;
        // A click shows when the cursor has arrived, together with the input.
        if (waitMs > 0) tab.pointerTail = tab.pointerTail.then(() => delay(Math.max(0, now + waitMs - Date.now())));
        for (const step of steps) tab.pointerTail = tab.pointerTail.then(() => this.showPointer(tab, step));
        return waitMs;
      },
      onSyntheticInputStart: () => {
        tab.syntheticInputDepth += 1;
      },
      onSyntheticInputEnd: () => {
        tab.syntheticInputDepth = Math.max(0, tab.syntheticInputDepth - 1);
      },
    });
  }

  private ensureDebuggerAttached(contents: WebContents): void {
    if (contents.isDestroyed()) throw new Error("Tab WebContents is destroyed.");
    if (!contents.debugger.isAttached()) contents.debugger.attach("1.3");
  }

  private detachDebugger(tabId: string): void {
    const contents = this.getTabWebContents(tabId);
    if (contents?.debugger.isAttached()) contents.debugger.detach();
  }

  /**
   * The Agent has lost the tab for now. The host's own CDP session stays, because it holds the size of the page.
   * It does not listen to the page, so dialogs behave normally for the user.
   */
  private leavePageToUser(tabId: string): void {
    const tab = this.tabs.get(tabId);
    const contents = this.getTabWebContents(tabId);
    if (!tab?.focusEmulated || !contents?.debugger.isAttached()) return;
    tab.focusEmulated = false;
    void contents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: false }).catch(() => {});
  }

  /** The size that the page has now, or gets next. */
  private sizeOf(tab: ManagedTab): PageSize {
    if (tab.view && tab.mountedIn !== "none") return tab.view.getBounds();
    const main = this.options.getMainWindow();
    return backgroundViewRect({
      covered: false,
      keepPanelSize: tab.shownInPanel,
      panelRect: this.panelRect,
      zoomFactor: main && !main.isDestroyed() ? main.webContents.getZoomFactor() : 1,
    });
  }

  private setAgentPage(tab: ManagedTab, base: PageSize | null, size = base, metrics: AgentPage["metrics"] = {}): void {
    const own = ({ width, height }: PageSize): PageSize => ({ width, height });
    tab.page = base && size && { base: own(base), size: own(size), metrics };
    if (!base) tab.pageScale = 1;
  }

  /** Lays the page of an Agent out for its own size, and shows it at `scale`. */
  private applyPageSize(tab: ManagedTab, view: WebContentsView, scale: number): void {
    const { size, metrics } = tab.page!;
    const override = { deviceScaleFactor: 0, mobile: false, ...metrics, ...size, scale };
    const key = JSON.stringify(override);
    if (tab.lastMetricsKey === key) return;
    tab.lastMetricsKey = key;
    const contents = view.webContents;
    const apply = async () => {
      // Chromium has nothing to size before the first page.
      if (!contents.getURL()) await tab.committed;
      if (tab.view !== view || tab.lastMetricsKey !== key || contents.isDestroyed()) return;
      this.ensureDebuggerAttached(contents);
      tab.pageScale = scale;
      await contents.debugger.sendCommand("Emulation.setDeviceMetricsOverride", override);
    };
    tab.pageSized = apply();
    tab.pageSized.catch(() => {
      // The next change of the presentation tries again.
      if (tab.lastMetricsKey === key) tab.lastMetricsKey = "";
    });
  }

  /**
   * A page from another site gets a new surface, which Chromium makes as large as the page believes
   * to be. Only a change of the bounds gives it the size of the view.
   */
  private resizeSurface(tab: ManagedTab, view: WebContentsView): void {
    if (!tab.page || tab.pageScale === 1) return;
    const bounds = view.getBounds();
    view.setBounds({ ...bounds, height: bounds.height + 1 });
    view.setBounds(bounds);
  }

  private async targetInfo(tab: ManagedTab, contents: WebContents) {
    if (!tab.targetId) {
      await tab.committed;
      this.ensureDebuggerAttached(contents);
      const { targetInfo } = (await contents.debugger.sendCommand("Target.getTargetInfo")) as { targetInfo: { targetId: string } };
      tab.targetId = targetInfo.targetId;
    }
    const openerId = tab.openerTabId ? this.tabs.get(tab.openerTabId)?.targetId : null;
    // A tab that the user hands back has lost the debugger.
    if (this.locks.get(tab.tabId)?.owner.kind === "agent") this.ensureDebuggerAttached(contents);
    return { targetId: tab.targetId, url: contents.getURL(), title: contents.getTitle(), ...(openerId ? { openerId } : {}) };
  }

  private async loadPopup(tabId: string, url: string, load: LoadURLOptions): Promise<void> {
    await this.tabs.get(tabId)?.committed;
    await this.relay.waitForDriver(tabId);
    await this.getTabWebContents(tabId)?.loadURL(url, load).catch(() => {
      // The page shows the error, and the driver reports the failed request.
    });
  }

  private openTabForDriver(controllerId: string, driverKey: string): string {
    const running = [...this.operations].find((operation) => operation.tab.driverKey === driverKey);
    const owner = running && this.locks.get(running.tab.tabId)?.owner;
    if (!running || owner?.kind !== "agent" || owner.controllerId !== controllerId) throw new Error("No operation is running.");
    const opened = this.openAgentTab({
      identity: { controllerId, threadId: owner.threadId, label: owner.label },
      from: { tab: running.tab, asOpener: false },
    });
    return opened.tabId;
  }

  private releaseDriver(tab: ManagedTab): void {
    const shared = [...this.tabs.values()].some((other) => other !== tab && other.driverKey === tab.driverKey);
    if (!shared) this.driver.release(tab.driverKey);
  }

  private keepAwake(operation: { readonly awake: Set<ManagedTab> }, tab: ManagedTab): void {
    if (operation.awake.has(tab)) return;
    operation.awake.add(tab);
    this.holdBackgroundRendering(tab, true);
  }

  private operationError(error: unknown, tabId: string, controllerId: string, method: DriverMethod): unknown {
    if (!(error instanceof DriverInvokeError)) return error;
    const { failure, report } = error;
    const uncertain = failure.variant !== "no_writes" && UNCERTAIN_CODES.has(failure.code);
    const lock = this.locks.get(tabId);
    // The user, or the Agent itself, may have ended the control meanwhile.
    const lost = lock?.owner.kind !== "agent" || lock.owner.controllerId !== controllerId;
    if (!lock || lost || failure.code === "BROWSER_USER_CONTROL") {
      // A script may have been stopped by another tab that it works on.
      const taken = (!lost && this.locks.takenFrom(controllerId)) || lock;
      if (taken && taken.owner.kind !== "none" && uncertain) taken.unsettled = true;
      const interrupted = this.locks.buildInterruptedError(taken?.tabId ?? tabId, { controllerId, action: method, executionStage: "in_flight", uncertain });
      return new BrowserRpcError(interrupted.code, interrupted.message, { uncertain, details: { ...interrupted.details, ...report } });
    }
    const code = failure.code === "INTERNAL" ? "INTERNAL_ERROR" : failure.code.replace(/^BROWSER_/u, "");
    const message = failure.reason ?? failureMessages[code] ?? "The browser could not complete this operation.";
    return new BrowserRpcError(code, message + (failureHints[code] ?? ""), {
      uncertain,
      details: {
        tab_id: tabId,
        ...(failure.field ? { field: failure.field } : {}),
        ...(failure.completedCount !== undefined ? { completed_count: failure.completedCount } : {}),
        ...report,
      },
    });
  }

  private stagedFilePath(controllerId: string, stagedFileId: string): string {
    const file = this.stagedFiles.get(stagedFileId);
    if (file?.controllerId !== controllerId) throw new Error("The file is not available.");
    return file.path;
  }

  private pruneDownloads(): void {
    void this.downloads.prune().catch(() => {});
  }

  private saveDownload(tab: ManagedTab, controllerId: string, item: Electron.DownloadItem): void {
    this.pruneDownloads();
    const { downloadId, filename, path } = this.downloads.begin(controllerId, tab.tabId, item.getFilename());
    item.setSavePath(path);
    const report = (state: DownloadChange["state"]) =>
      this.relay.notifyDownload(tab.tabId, { downloadId, filename, url: item.getURL(), state });
    report("inProgress");
    item.once("done", (_event, outcome) => {
      const state = outcome === "completed" ? "completed" : "canceled";
      this.downloads.finish(downloadId, state);
      report(state);
    });
  }

  /** A cookie command of a driver connection. All of its tabs are in one partition, whose cookies it works with. */
  private async cookiesForDriver(controllerId: string, driverKey: string, method: string, params: Record<string, unknown>): Promise<unknown> {
    for (const { tabId } of this.locks.tabsOwnedBy(controllerId)) {
      if (this.tabs.get(tabId)?.driverKey !== driverKey) continue;
      const contents = this.getTabWebContents(tabId);
      if (contents) return contents.debugger.sendCommand(method, params);
    }
    throw new Error("The tab of this script is no longer available.");
  }

  private destroyTabView(tab: ManagedTab): void {
    if (tab.focusIdleTimer) {
      clearTimeout(tab.focusIdleTimer);
      tab.focusIdleTimer = null;
    }
    const view = tab.view;
    tab.view = null;
    tab.mountedIn = "none";
    tab.focusEmulated = false;
    tab.lastBoundsKey = "";
    tab.lastVisible = null;
    tab.lastThrottled = null;
    if (!view) return;
    // Electron drops it from the view when the page has closed itself.
    const wc = view.webContents as WebContents | undefined;
    if (wc) {
      this.webContentsToTabId.delete(wc.id);
      tabByWebContentsId.delete(wc.id);
    }
    const mainWin = this.options.getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      try {
        mainWin.contentView.removeChildView(view);
      } catch {
        // Not mounted in mainWindow.
      }
    }
    if (this.hiddenStage && !this.hiddenStage.isDestroyed()) {
      try {
        this.hiddenStage.contentView.removeChildView(view);
      } catch {
        // Not mounted in hiddenStage.
      }
    }
    if (wc && !wc.isDestroyed()) {
      try {
        if (wc.debugger.isAttached()) wc.debugger.detach();
      } catch {
        // Ignore detach errors during shutdown.
      }
      wc.close();
    }
  }

  private discardTab(tab: ManagedTab): void {
    if (tab.memoryState === "discarded") return;
    const wc = tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
    tab.discarded = {
      url: wc ? wc.getURL() : tab.discarded?.url ?? "",
      title: wc ? wc.getTitle() : tab.discarded?.title ?? "",
      ...(tab.favicon ? { favicon: tab.favicon } : {}),
      partition: tab.partition,
      discardedAt: Date.now(),
      ...(wc?.getURL() ? { history: { entries: wc.navigationHistory.getAllEntries(), index: wc.navigationHistory.getActiveIndex() } } : {}),
    };
    tab.memoryState = "discarded";
    this.documentProxyState.clear(tab.tabId);
    this.relay.unregisterTab(tab.tabId);
    this.releaseDriver(tab);
    this.destroyTabView(tab);
    this.emitSnapshot();
  }

  private restoreDiscardedTab(tab: ManagedTab): void {
    const snap = tab.discarded;
    tab.discarded = null;
    this.attachView(tab);
    if (snap?.history) {
      void tab.view!.webContents.navigationHistory.restore(snap.history).catch(() => {
        // The tab shows why the page did not load.
      });
    }
    this.syncPresentation();
    this.emitSnapshot();
  }

  private isEmptyTab(tab: ManagedTab): boolean {
    const wc = tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
    // The page that opened a blank popup may write into it.
    if (wc?.opener) return false;
    return isEmptyUserTab({
      url: wc ? wc.getURL() : tab.discarded?.url ?? "",
      createdBy: tab.createdBy,
      ownerKind: this.locks.get(tab.tabId)?.owner.kind ?? "none",
    });
  }

  /** Whether the workbench draws something in place of the page. An Agent may still work with the page itself. */
  private hidesPage(tab: ManagedTab): boolean {
    return this.isEmptyTab(tab) || (tab.failure !== null && this.locks.get(tab.tabId)?.owner.kind !== "agent");
  }

  private setFailure(tab: ManagedTab, failure: TabFailure | null): void {
    if (tab.failure === failure) return;
    tab.failure = failure;
    // The picture is of a page that is gone.
    if (failure) tab.thumbnail = null;
    this.syncPresentation();
    this.emitSnapshot();
  }

  /**
   * Mounts the foreground tab in `mainWindow` FIRST (avoiding any blank-frame flash
   * when switching tabs), then moves/keeps background live tabs in `hiddenStage`.
   * Native `setBounds`, `setVisible`, and `setBackgroundThrottling` calls are
   * deduplicated per tab so resize-drag stays O(1) instead of thrashing every tab.
   */
  private bindMainZoom(mainWin: BrowserWindow | null): void {
    const target = mainWin && !mainWin.isDestroyed() ? mainWin : null;
    if (this.boundZoomWindow === target) return;
    this.unbindMainZoom();
    if (!target) return;
    this.boundZoomWindow = target;
    target.webContents.on("zoom-changed", this.handleMainZoomChanged);
  }

  private unbindMainZoom(): void {
    const win = this.boundZoomWindow;
    this.boundZoomWindow = null;
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.off("zoom-changed", this.handleMainZoomChanged);
    }
  }

  private async resolveTabFavicon(tab: ManagedTab, contents: WebContents, faviconUrl: string): Promise<void> {
    if (faviconUrl.startsWith("data:image/")) {
      const mime = faviconUrl.slice(5).split(/[;,]/, 1)[0]?.toLowerCase() ?? "";
      if (!ALLOWED_FAVICON_MIMES.has(mime) || faviconUrl.length > FAVICON_MAX_BYTES * 2) return;
      if (tab.faviconUrl === faviconUrl && tab.favicon !== faviconUrl) {
        tab.favicon = faviconUrl;
        this.emitSnapshot();
      }
      return;
    }
    const cached = this.faviconCache.get(faviconUrl);
    if (cached) {
      if (tab.faviconUrl === faviconUrl && tab.favicon !== cached) {
        tab.favicon = cached;
        this.emitSnapshot();
      }
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FAVICON_FETCH_TIMEOUT_MS);
    try {
      const response = await contents.session.fetch(faviconUrl, {
        method: "GET",
        signal: controller.signal,
        credentials: "omit",
      });
      if (!response.ok) return;
      const contentType = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      if (!ALLOWED_FAVICON_MIMES.has(contentType)) return;
      const declaredLen = Number(response.headers.get("content-length"));
      if (Number.isFinite(declaredLen) && declaredLen > FAVICON_MAX_BYTES) return;
      const bytes = await readBoundedBytes(response, FAVICON_MAX_BYTES);
      if (!bytes || bytes.byteLength === 0) return;

      let outMime = contentType;
      let outBuf: Buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (contentType !== "image/svg+xml") {
        const img = nativeImage.createFromBuffer(outBuf);
        if (!img.isEmpty()) {
          const { width, height } = img.getSize();
          const resized =
            width > FAVICON_TARGET_PX || height > FAVICON_TARGET_PX
              ? img.resize({ width: FAVICON_TARGET_PX, height: FAVICON_TARGET_PX, quality: "good" })
              : img;
          const png = resized.toPNG();
          if (png.byteLength > 0 && png.byteLength <= outBuf.byteLength) {
            outBuf = png;
            outMime = "image/png";
          }
        }
      }
      const dataUrl = `data:${outMime};base64,${outBuf.toString("base64")}`;
      this.storeFavicon(faviconUrl, dataUrl);
      if (!this.disposed && this.tabs.get(tab.tabId) === tab && tab.faviconUrl === faviconUrl) {
        tab.favicon = dataUrl;
        this.emitSnapshot();
      }
    } catch {
      // Missing or slow favicons stay gracefully absent.
    } finally {
      clearTimeout(timer);
    }
  }

  private storeFavicon(url: string, dataUrl: string): void {
    this.faviconCache.delete(url);
    this.faviconCache.set(url, dataUrl);
    while (this.faviconCache.size > FAVICON_CACHE_MAX_ENTRIES) {
      const oldest = this.faviconCache.keys().next().value;
      if (oldest === undefined) break;
      this.faviconCache.delete(oldest);
    }
  }

  private syncPresentation(): void {
    const mainWin = this.options.getMainWindow();
    this.bindMainZoom(mainWin);
    const canShowInMain =
      this.panelVisible && !this.panelCovered && mainWin !== null && !mainWin.isDestroyed() && this.panelRect !== null;
    const zoomFactor = mainWin && !mainWin.isDestroyed() ? mainWin.webContents.getZoomFactor() : 1;

    const applyBounds = (tab: ManagedTab, view: WebContentsView, rect: PixelRect): void => {
      const key = `${rect.x},${rect.y},${rect.width},${rect.height}`;
      if (tab.lastBoundsKey === key) return;
      tab.lastBoundsKey = key;
      view.setBounds(rect);
    };
    const applyVisible = (tab: ManagedTab, view: WebContentsView, visible: boolean): void => {
      if (tab.lastVisible === visible) return;
      tab.lastVisible = visible;
      view.setVisible(visible);
    };
    const applyThrottling = (tab: ManagedTab, view: WebContentsView, throttled: boolean): void => {
      if (tab.renderingHolds > 0) throttled = false;
      if (tab.lastThrottled === throttled) return;
      tab.lastThrottled = throttled;
      view.webContents.setBackgroundThrottling(throttled);
    };

    const foregroundTab = canShowInMain && this.activeTabId ? this.tabs.get(this.activeTabId) ?? null : null;
    if (foregroundTab?.view && !foregroundTab.view.webContents.isDestroyed() && mainWin && this.panelRect) {
      const view = foregroundTab.view;
      if (foregroundTab.mountedIn === "hidden" && this.hiddenStage && !this.hiddenStage.isDestroyed()) {
        this.hiddenStage.contentView.removeChildView(view);
      }
      if (foregroundTab.mountedIn !== "main") {
        mainWin.contentView.addChildView(view);
        foregroundTab.mountedIn = "main";
        foregroundTab.lastBoundsKey = "";
        foregroundTab.lastVisible = null;
      }
      foregroundTab.shownInPanel = true;
      const panel = panelRectToContentRect(this.panelRect, { zoomFactor });
      if (foregroundTab.page) {
        const { rect, scale } = fitPage(foregroundTab.page.size, panel);
        applyBounds(foregroundTab, view, rect);
        this.applyPageSize(foregroundTab, view, scale);
      } else {
        applyBounds(foregroundTab, view, panel);
      }
      applyVisible(foregroundTab, view, !this.hidesPage(foregroundTab));
      foregroundTab.memoryState = "active";
      applyThrottling(foregroundTab, view, false);
    }

    for (const tab of this.tabs.values()) {
      if (this.panelVisible && tab.tabId === this.activeTabId) {
        tab.hiddenSince = null;
      } else if (tab.hiddenSince === null) {
        tab.hiddenSince = tab.lastActiveAt = Date.now();
      }
      if (tab === foregroundTab) continue;
      const view = tab.view;
      if (!view || view.webContents.isDestroyed()) continue;
      const wasMountedIn = tab.mountedIn;
      if (wasMountedIn === "main" && mainWin && !mainWin.isDestroyed()) {
        mainWin.contentView.removeChildView(view);
      }
      const stage = this.ensureHiddenStage();
      if (wasMountedIn !== "hidden") {
        stage.contentView.addChildView(view);
        tab.mountedIn = "hidden";
        tab.lastBoundsKey = "";
        tab.lastVisible = null;
      }
      const isCoveredActive = this.panelVisible && this.panelCovered && tab.tabId === this.activeTabId;
      // Avoid resizing already-hidden user tabs during split-handle drag: they keep
      // their last panel size until selected again, eliminating O(N) background reflows.
      if (tab.page) {
        applyBounds(tab, view, { x: 0, y: 0, ...tab.page.size });
        this.applyPageSize(tab, view, 1);
      } else if (wasMountedIn !== "hidden" || isCoveredActive) {
        applyBounds(
          tab,
          view,
          backgroundViewRect({
            covered: isCoveredActive,
            keepPanelSize: tab.shownInPanel,
            panelRect: this.panelRect,
            zoomFactor,
          }),
        );
      }
      applyVisible(tab, view, true);
      tab.memoryState = "throttled";
      applyThrottling(tab, view, true);
    }

    this.options.onPresentationSynced?.({
      mainWindow: mainWin,
      panelVisible: this.panelVisible && !this.panelCovered,
      panelRect: this.panelRect,
      activeTabId: this.activeTabId,
    });
  }

  private isShown(tab: ManagedTab): boolean {
    return this.panelVisible && !this.panelCovered && tab.mountedIn === "main" && tab.tabId === this.activeTabId;
  }

  private async showPointer(tab: ManagedTab, step: AgentPointerStep): Promise<void> {
    // A click can replace the page, so it keeps the outline from the move before it.
    if (step.box) tab.pointed = step.box;
    else if (step.kind === "move" || step.kind === "type") tab.pointed = await this.pointedControl(tab, step);
    const { pointed } = tab;
    if (!this.isShown(tab) || !tab.view || tab.view.webContents.isDestroyed()) return;
    if (this.locks.get(tab.tabId)?.owner.kind !== "agent") return;
    // Text goes to the focused element, wherever the mouse is.
    const at = step.kind === "type" && pointed ? { x: pointed.x + pointed.width / 2, y: pointed.y + pointed.height / 2 } : {};
    const { x, y, width, height } = tab.view.getBounds();
    const panel = panelRectToContentRect(this.panelRect!, { zoomFactor: this.options.getMainWindow()!.webContents.getZoomFactor() });
    const event = scaleAndClampPointerEvent(
      { ...step, ...at, tabId: tab.tabId, ...(pointed ? { box: pointed } : {}) },
      {
        guestZoomFactor: tab.view.webContents.getZoomFactor() * tab.pageScale,
        viewport: { width, height },
        origin: { x: x - panel.x, y: y - panel.y },
      },
    );
    if (event) this.options.onPointerEvent?.(event);
  }

  /** The control that the Agent points at or types into. A page behind a dialog does not answer. */
  private async pointedControl(tab: ManagedTab, { kind, x, y }: AgentPointerStep): Promise<PixelRect | null> {
    const contents = tab.view?.webContents;
    if (!contents || contents.isDestroyed() || !contents.debugger.isAttached()) return null;
    const element = kind === "type" ? "document.activeElement" : `document.elementFromPoint(${x}, ${y})`;
    const expression = `(() => {
      const hit = ${element};
      if (!hit || hit === document.body || hit.tagName === "IFRAME") return null;
      const { x, y, width, height } = (hit.closest("a, button, input, select, textarea, label, summary, [role], [contenteditable]") ?? hit).getBoundingClientRect();
      return { x, y, width, height };
    })()`;
    const read = contents.debugger.sendCommand("Runtime.evaluate", { expression, returnByValue: true, silent: true });
    const reply = await Promise.race([read.catch(() => null), delay(POINTED_CONTROL_TIMEOUT_MS, null)]);
    return ((reply as { result?: { value?: PixelRect | null } } | null)?.result?.value) ?? null;
  }

  private holdBackgroundRendering(tab: ManagedTab, acquire: boolean): void {
    // A sibling can wake between acquire and release. The hold belongs to the tab, across views.
    tab.renderingHolds += acquire ? 1 : -1;
    const wc = tab.view?.webContents;
    if (!wc || wc.isDestroyed()) return;
    if (acquire) {
      if (tab.focusIdleTimer) {
        clearTimeout(tab.focusIdleTimer);
        tab.focusIdleTimer = null;
      }
      tab.lastThrottled = false;
      wc.setBackgroundThrottling(false);
      if (!tab.focusEmulated) {
        try {
          this.ensureDebuggerAttached(wc);
          tab.focusEmulated = true;
          void wc.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {
            tab.focusEmulated = false;
          });
        } catch {
          tab.focusEmulated = false;
        }
      }
      return;
    }

    if (tab.renderingHolds > 0) return;
    tab.focusIdleTimer = setTimeout(() => {
      tab.focusIdleTimer = null;
      if (tab.renderingHolds > 0 || !tab.view || tab.view.webContents.isDestroyed()) return;
      if (tab.memoryState === "throttled") {
        tab.lastThrottled = true;
        tab.view.webContents.setBackgroundThrottling(true);
      }
      if (tab.focusEmulated && tab.view.webContents.debugger.isAttached()) {
        tab.focusEmulated = false;
        void tab.view.webContents.debugger
          .sendCommand("Emulation.setFocusEmulationEnabled", { enabled: false })
          .catch(() => {});
      }
    }, FOCUS_EMULATION_IDLE_MS);
    tab.focusIdleTimer.unref?.();
  }

  private enqueueTabScreenshot<T>(tab: ManagedTab, run: () => Promise<T>): Promise<T> {
    const next = tab.screenshotTail.then(run, run);
    tab.screenshotTail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private runPeriodicSweep(): void {
    if (this.disposed || this.suspendedAt !== null) return;
    const now = Date.now();

    // Reading a page needs no input, so a tab counts as used for as long as it is on screen.
    const shown = this.panelVisible && this.activeTabId ? this.tabs.get(this.activeTabId) : null;
    if (shown) shown.lastActiveAt = now;

    // A page that waits for its popup is in use for as long as the popup is, because sleeping would part them.
    for (const popup of this.tabs.values()) {
      const opener = popup.openerTabId ? this.tabs.get(popup.openerTabId) : undefined;
      if (!opener || !popup.view || popup.view.webContents.isDestroyed() || !popup.view.webContents.opener) continue;
      opener.lastActiveAt = Math.max(opener.lastActiveAt, popup.lastActiveAt);
      if (opener.hiddenSince !== null) opener.hiddenSince = Math.max(opener.hiddenSince, popup.hiddenSince ?? now);
    }

    const candidates: HibernationTabCandidate[] = [];
    for (const tab of this.tabs.values()) {
      const lock = this.locks.get(tab.tabId);
      const wc = tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
      candidates.push({
        tabId: tab.tabId,
        url: wc ? wc.getURL() : tab.discarded?.url ?? "",
        isEphemeral: isEphemeralPartition(tab.partition),
        memoryState: tab.memoryState,
        isForeground: tab.tabId === this.activeTabId,
        ownerKind: lock?.owner.kind ?? "none",
        hasPausedAgent: Boolean(lock?.owner.kind === "human" && lock.owner.pausedControllerId),
        isAudible: wc ? wc.isCurrentlyAudible() : false,
        lifecycleBusy: tab.renderingHolds > 0,
        lastActiveAt: tab.lastActiveAt,
        lastAgentActivityAt: tab.lastAgentActivityAt,
        hiddenForMs: tab.hiddenSince === null ? 0 : now - tab.hiddenSince,
      });
    }

    const decisions = evaluateHibernation(
      candidates,
      {
        now,
        panelVisible: this.panelVisible,
        panelHiddenSince: this.panelHiddenSince,
      },
      this.hibernationPolicy,
    );

    for (const decision of decisions) {
      const tab = this.tabs.get(decision.tabId);
      if (!tab) continue;
      if (decision.action === "close") {
        void this.closeTab(decision.tabId);
      } else {
        this.discardTab(tab);
      }
    }
  }

  private forkDriverProcess(): DriverProcessHandle {
    // Outside the archive (asarUnpack in electron-builder.cjs): Node's permission model
    // refuses the script processes that the page driver starts from inside it.
    const entry = fileURLToPath(localBrowserDriverEntryUrl).replace("app.asar", "app.asar.unpacked");
    const child = utilityProcess.fork(entry);
    return {
      postMessage: (msg: ParentToDriverMessage) => child.postMessage(msg),
      kill: () => child.kill(),
      on: (event: "message" | "exit", listener: ((m: DriverToParentMessage) => void) | ((c: number) => void)) => {
        if (event === "message") {
          child.on("message", listener as (m: unknown) => void);
        } else {
          child.on("exit", listener as (c: number) => void);
        }
      },
    };
  }

  private emitSnapshot(): void {
    this.recordings.cut((tabId, controllerId) => this.recordingCut(tabId, controllerId));
    void this.relay.sync();
    const snap = this.snapshot();
    const key = JSON.stringify(snap);
    if (key === this.lastSnapshotKey) return;
    this.lastSnapshotKey = key;
    this.options.onSnapshotChanged?.(snap);
  }
}
