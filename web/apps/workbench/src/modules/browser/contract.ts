import { createDecorator } from "@dokod/infra/di";
import type { ControlBarPlace } from "@dokod/remote-tab/control-bar";
import type { BrowserLiveView, BrowserTabClose, BrowserSignInRequest, BrowserTabHandback, BrowserTabTask, Thread } from "@dokod/sdk";

import type { CompanionSidebarContent } from "../companion-sidebar/contract";
import type { CloudLiveTabPool } from "./application/cloudLiveTabPool";

/** The panel the desktop shell fills with a native browser view. */
export const DESKTOP_BROWSER_SIDEBAR_KIND = "desktop-browser";

export interface DesktopBrowserPanelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** One entry of the panel's overflow menu. The page words it; the shell draws it. */
export interface DesktopBrowserMenuCommand {
  readonly id: string;
  readonly label: string;
  readonly enabled?: boolean;
  readonly separatorBefore?: boolean;
}

/** The words the shell's import dialog shows; it carries the rest as built-ins. */
export type DesktopBrowserImportStrings = Record<string, string>;

/** What the shell's native page currently shows; the toolbar renders it, never owns it. */
export interface DesktopBrowserState {
  readonly url: string;
  readonly title: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly secure: boolean;
  readonly loading?: boolean;
}

export interface DesktopBrowserTabSummary {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly secure: boolean;
  /** Inline data-URL favicon cached by the desktop shell. Absent in older clients or ephemeral tabs. */
  readonly favicon?: string;
  /** Memory hibernation state for local tabs (`active` | `throttled` | `discarded`). */
  readonly memoryState?: "active" | "throttled" | "discarded";
  readonly partition: string;
  readonly isEphemeral: boolean;
  readonly createdBy: "user" | "agent";
  readonly ownerKind: "none" | "agent" | "human";
  readonly ownerLabel?: string;
  /** Thread that holds the tab, or gets it back from the user. Absent in older clients. */
  readonly threadId?: string;
  /** When the user got the tab, RFC 3339. Absent in older clients. */
  readonly humanControlSince?: string;
  /** What the Agent asks of the user, in its words. */
  readonly handoffReason?: string;
  /** The Agent waits for the user because the page crashed. The desktop app also fills `handoffReason` then. */
  readonly pageCrashed?: boolean;
  /** Why the tab shows no page. */
  readonly failure?: DesktopBrowserTabFailure;
  /** The page is not there yet and `coverLoading` keeps its view off screen. */
  readonly loading?: boolean;
  readonly active: boolean;
  /** The Context of a tab in the cloud Browser. Absent for the tabs of this computer. */
  readonly cloudContextId?: string;
}

/** A tab of the user's cloud Browser. */
export type CloudBrowserTab = DesktopBrowserTabSummary & { readonly cloudContextId: string };

export interface CloudBrowserStore {
  /** The tabs of a running Browser, as last read. */
  tabs: readonly CloudBrowserTab[];
  /** False while the Browser is paused or there is none. */
  running: boolean;
  /** The tab that the user asked to control before the panel showed it. */
  wantedTab?: string;
}

/** The cloud Browser of the account. Nothing here wakes it, except a view that the user resumes. */
export interface ICloudBrowser {
  readonly _serviceBrand: undefined;
  readonly store: CloudBrowserStore;
  /** Short-lived live-stream coordinator: frozen-frame cache and hover preload. */
  readonly livePool?: CloudLiveTabPool;
  /** Where the user put the bar that controls a tab, by tab, until the tab closes. */
  readonly controlBarPlaces: Map<string, ControlBarPlace>;
  /** Reads the tabs again soon. */
  refresh(): void;
  openView(tab: CloudBrowserTabPayload, resume: boolean, signal: AbortSignal): Promise<BrowserLiveView>;
  /** Gives a tab that the user has back to its Agent, which continues. Never wakes a paused Browser. */
  handBack(tabId: string): Promise<BrowserTabHandback>;
  /** Closes a tab, whoever has it. Never wakes a paused Browser, which keeps the tab. */
  closeTab(tabId: string, intent?: BrowserTabClose): Promise<void>;
  readTabTask(tab: DesktopBrowserTabSummary, signal: AbortSignal): Promise<BrowserTabTask>;
  stopTabTask(tab: DesktopBrowserTabSummary, expected: BrowserTabTask, signal: AbortSignal): Promise<"stopped" | "already_ended" | "changed">;
  /** Synchronously resolves the Agent provider key for a thread without waking any sandbox. */
  peekTabAgentKey?(threadId: string): string | undefined;
  /** HTTP-only lookup for the Agent provider key of a thread without waking any sandbox. */
  readTabAgentKey?(threadId: string): Promise<string | undefined>;
  /** The operating Thread's latest Run, independent of the next model selection. */
  readTabRunModel?(threadId: string): Promise<Thread["latestRunModel"]>;
  /** Synchronously resolves the task/thread title without waking any sandbox. */
  peekTabThreadTitle?(threadId: string): string | undefined;
  /** HTTP-only lookup for the task/thread title without waking any sandbox. */
  readTabThreadTitle?(threadId: string): Promise<string | undefined>;
  /** Lets the user control the tab as soon as the panel shows it. Empty for no tab. */
  wantControl(tabId: string): void;
}

export const ICloudBrowser = createDecorator<ICloudBrowser>("cloud-browser");

/** What Agents ask with `browser_sign_in_request`, read by the ID that its card carries. */
export interface IBrowserSignIns {
  readonly _serviceBrand: undefined;
  readonly store: {
    readonly requests: Readonly<Record<string, Readonly<BrowserSignInRequest>>>;
    readonly loadingIds: Readonly<Record<string, boolean>>;
    readonly loadErrors: Readonly<Record<string, string>>;
    readonly answeringIds: Readonly<Record<string, boolean>>;
    readonly answerErrors: Readonly<Record<string, string>>;
  };
  ensureRequest(id: string): void;
  refreshRequest(id: string): Promise<void>;
  /** Tells what the user did, and lets the Agent continue. Whether the Server has it. */
  answer(id: string, outcome: "imported" | "declined"): Promise<boolean>;
}

export const IBrowserSignIns = createDecorator<IBrowserSignIns>("browser-sign-ins");

/** `code` is Chromium's name of the error, such as `ERR_NAME_NOT_RESOLVED`. */
export type DesktopBrowserTabFailure =
  | { readonly kind: "load"; readonly code: string }
  | { readonly kind: "crash" };

/** A download of the user from a tab of this computer. */
export interface DesktopBrowserDownload {
  readonly id: string;
  /** The tab that shows it. That tab may have closed: the download goes on without it. */
  readonly tabId: string;
  /** The address that was asked for. Empty for a file that the page made itself. */
  readonly url: string;
  readonly filename: string;
  readonly state: "saving" | "saved" | "failed" | "cancelled";
  readonly receivedBytes: number;
  /** 0 when the server does not say. */
  readonly totalBytes: number;
  /** What the saved file takes on disk. Absent in clients that do not measure it. */
  readonly savedBytes?: number;
  readonly secondsLeft?: number;
}

export type DesktopBrowserDownloadAction = "cancel" | "retry" | "reveal" | "dismiss";

export interface DesktopBrowserTabsSnapshot {
  readonly tabs: readonly DesktopBrowserTabSummary[];
  readonly activeTabId: string | null;
  readonly agentRunningCount: number;
  /** The client selects private tabs that an Agent uses. Absent in clients that refuse to. */
  readonly opensPrivateTabs?: boolean;
  /** Whether the client currently has at least one recently closed user tab to reopen. */
  readonly canReopenClosedTab?: boolean;
}

/** The user gave a tab back. `unavailable` means that the server could not tell the Agent. */
export interface DesktopBrowserHandedBackEvent {
  readonly tabId: string;
  /** Thread that got the tab back. */
  readonly threadId?: string;
  readonly notifyStatus?: "continued" | "not_continuable" | "unavailable";
  /** The tab was private and closed, because its conversation cannot continue. */
  readonly tabClosed?: boolean;
}

export interface DesktopBrowserAgentActivityEvent {
  readonly activeCount: number;
  readonly spaceId: string;
  readonly pageId?: string;
  readonly method: string;
}

export interface DesktopBrowserOverlayConfig {
  readonly theme: string;
  readonly lang: string;
  readonly strings: Record<string, string>;
  /** Known Agent provider key (`claude-code` | `codex` | `antigravity` | `grok`) for the active controlled tab, or empty when unknown. */
  readonly agentKey?: string;
}

export const emptyDesktopBrowserState: DesktopBrowserState = {
  url: "",
  title: "",
  canGoBack: false,
  canGoForward: false,
  secure: true,
};

export interface DesktopBrowserTabShortcut {
  readonly shortcut: "next-tab" | "prev-tab" | "close-tab";
  /** The tab whose page had the keyboard. */
  readonly tabId: string;
}

/**
 * The shell's side of the contract. A native view cannot be styled or moved by
 * CSS, so the page reports where its panel is, asks what the page shows, and
 * sends the same commands a browser toolbar would. This is the only channel
 * between the workbench and the desktop client.
 */
export interface DesktopBrowserPanelBridge {
  setBounds(rect: DesktopBrowserPanelRect): void;
  setVisible(visible: boolean): void;
  /**
   * Tells the shell a dialog is open over the page. The native view paints above
   * anything the page draws, so it steps aside without the panel counting as
   * collapsed. Resolves once applied. Clients released before this method only
   * have `setVisible`.
   */
  setCovered?(covered: boolean): Promise<void>;
  /**
   * Asks the shell to hide the native view, which is blank until its page is there,
   * so the loading state drawn on the stage can be seen. Absent in older clients.
   */
  coverLoading?(enabled: boolean): void;
  /** A JPEG of the page on screen, or `null` when there is no picture to show. */
  snapshot?(): Promise<Uint8Array<ArrayBuffer> | null>;
  /**
   * Opens a menu drawn by the shell. A native menu paints above the page view,
   * so the page behind it never has to be hidden while the menu is open.
   * Resolves with the chosen command id, or null when dismissed.
   */
  showMenu(
    commands: readonly DesktopBrowserMenuCommand[],
    anchor: DesktopBrowserPanelRect | null,
  ): Promise<string | null>;
  /**
   * Opens the shell's import dialog over the page, worded with `strings`.
   * The shell draws it because a native page view paints above anything the
   * page draws — the dialog has to be above the site, not behind it.
   */
  openImport(strings: DesktopBrowserImportStrings): Promise<boolean>;
  /** Whether the user has ever imported into the browser of this computer. Absent in older clients. */
  hasImported?(): Promise<boolean>;
  onImported?(listener: () => void): () => void;
  /** The browser of this Mac that has cookies of a page's website, and the domain that they are under. */
  signInSource?(url: string): Promise<{ readonly browser: string; readonly site: string } | null>;
  /**
   * Opens the import dialog for a tab in which an Agent asked the user to sign in, and loads that
   * tab again after the import. The browser of this computer gets what it always imports. With a
   * `cloudRequestId` the cookies of the website, and nothing else, answer that request. False when
   * the user closed the dialog.
   */
  importSignIn?(
    strings: DesktopBrowserImportStrings,
    tab: { readonly tabId: string; readonly url: string; readonly cloudRequestId?: string },
  ): Promise<boolean>;
  /** Resolves once per shell request to open the panel. Returns an unsubscribe. */
  onOpenRequested(listener: () => void): () => void;
  state(): Promise<DesktopBrowserState>;
  navigate(input: string): Promise<boolean>;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  stop?(): Promise<void>;
  openExternal(): Promise<void>;
  copyUrl(): Promise<void>;
  onFocusAddress?(listener: () => void): () => void;
  /**
   * The user pressed the keys for another tab, or for closing this one, inside a page. The client
   * leaves it to the listener, and handles the keys itself while there is none.
   */
  onTabShortcut?(listener: (event: DesktopBrowserTabShortcut) => void): () => void;
  onState(listener: (state: DesktopBrowserState) => void): () => void;
  tabsState?(): Promise<DesktopBrowserTabsSnapshot | null>;
  tabThumbnails?(options?: {
    readonly tabIds?: readonly string[];
    readonly refresh?: boolean;
  }): Promise<Record<string, string>>;
  onTabsState?(listener: (snapshot: DesktopBrowserTabsSnapshot) => void): () => void;
  newTab?(url?: string): Promise<string | null>;
  /**
   * Opens the page in a new tab, through the proxy it needs, or not at all. `proxy_ended`
   * means that the Agent has to publish it again.
   */
  openDeliveredPage?(page: Pick<DeliveredPage, "url" | "proxyId" | "domains">): Promise<{ readonly ok?: boolean; readonly reason?: string }>;
  /** With `focus` the page that is then on screen gets the keyboard. */
  selectTab?(tabId: string, options?: { readonly focus?: boolean }): Promise<boolean>;
  /** With `unlessAgent` a tab that an Agent has taken in the meantime stays open. */
  closeTab?(tabId: string, options?: { readonly unlessAgent?: boolean }): Promise<boolean>;
  closeOtherTabs?(tabId: string): Promise<number>;
  closeTabsToRight?(tabId: string): Promise<number>;
  reopenClosedTab?(): Promise<string | null>;
  reorderTabs?(orderedTabIds: readonly string[]): Promise<boolean>;
  reloadTab?(tabId: string): Promise<boolean>;
  copyTabUrl?(tabId: string): Promise<boolean>;
  /** Lets the user control a tab that an Agent has. */
  takeover?(tabId: string): Promise<boolean>;
  /** Gives a tab back to its Agent. `onControlHandedBack` then tells what became of the Agent. */
  handback?(tabId: string): Promise<{ readonly ok: boolean; readonly reason?: string }>;
  /** Absent in clients that save downloads without telling. */
  downloads?(): Promise<readonly DesktopBrowserDownload[]>;
  onDownloads?(listener: (downloads: readonly DesktopBrowserDownload[]) => void): () => void;
  downloadAction?(id: string, action: DesktopBrowserDownloadAction): Promise<boolean>;
  /** A download was saved or failed while its tab was not on screen. */
  onDownloadFinished?(listener: (download: DesktopBrowserDownload) => void): () => void;
  onControlHandedBack?(listener: (event: DesktopBrowserHandedBackEvent) => void): () => void;
  setOverlayConfig?(config: DesktopBrowserOverlayConfig): void;
  onAgentActivity?(listener: (event: DesktopBrowserAgentActivityEvent) => void): () => void;
}

declare global {
  interface Window {
    readonly dokodDesktop?: { readonly browserPanel?: DesktopBrowserPanelBridge };
  }
}

/**
 * Absent in every ordinary browser, and absent in the desktop client until its
 * preload has injected the bridge. Callers treat `null` as "this page cannot
 * host the panel" rather than as an error.
 */
export function desktopBrowserBridge(): DesktopBrowserPanelBridge | null {
  const bridge = globalThis.window?.dokodDesktop?.browserPanel;
  if (!bridge || typeof bridge.setBounds !== "function") return null;
  return bridge;
}

/** The page the panel is asked to show. Absent leaves the panel where it is. */
export interface DesktopBrowserPanelPayload {
  readonly url?: string;
  /** Tells apart two requests for the same page, which are two clicks on one link. */
  readonly request?: number;
}

let requests = 0;

export function createDesktopBrowserSidebarContent(url?: string): CompanionSidebarContent<
  typeof DESKTOP_BROWSER_SIDEBAR_KIND,
  DesktopBrowserPanelPayload
> {
  // One entry, one key: a second request replaces the page this panel shows
  // instead of stacking panels the user has to close one by one.
  return { kind: DESKTOP_BROWSER_SIDEBAR_KIND, key: "panel", payload: url ? { url, request: (requests += 1) } : {}, tabbed: true };
}

/** The panel with one tab of the cloud Browser. */
export const CLOUD_BROWSER_TAB_SIDEBAR_KIND = "cloud-browser-tab";

export interface CloudBrowserTabPayload {
  readonly tabId: string;
  readonly contextId: string;
  /** The tab on screen, as the panel reports it: `tabId` or a popup of it. Absent in a request to open `tabId`. */
  readonly shownTabId?: string;
}

export function createCloudBrowserTabContent({
  tabId,
  contextId,
}: CloudBrowserTabPayload): CompanionSidebarContent<typeof CLOUD_BROWSER_TAB_SIDEBAR_KIND, CloudBrowserTabPayload> {
  return { kind: CLOUD_BROWSER_TAB_SIDEBAR_KIND, key: tabId, payload: { tabId, contextId }, tabbed: true };
}

/** The tab that a link to `/browser/live`, the page that shows one cloud tab by itself, is about. A link that only lets others watch stays a link. */
export function cloudBrowserTabFromLink(href: string, origin: string): CloudBrowserTabPayload | null {
  if (!URL.canParse(href, origin)) return null;
  const url = new URL(href, origin);
  if (url.origin !== origin || !/^\/browser\/live\/?$/.test(url.pathname) || url.searchParams.get("watch") === "1") return null;
  const contextId = url.searchParams.get("context");
  const tabId = url.searchParams.get("tab");
  return contextId && tabId ? { tabId, contextId } : null;
}

/** A page that an Agent left for the user. Only the proxy of its Workspace shows it. */
export interface DeliveredPage {
  readonly url: string;
  readonly proxyId: string;
  readonly workspaceId: string;
  /** Hostnames and `*.` patterns that go through the proxy. The page is on one of them. */
  readonly domains: readonly string[];
}

/** The page that a link to a tab of the cloud Browser delivers, as `browser_tab_release` writes it. */
export function deliveredPageFromLink(href: string, origin: string): DeliveredPage | null {
  if (!cloudBrowserTabFromLink(href, origin)) return null;
  const facts = new URLSearchParams(new URL(href, origin).hash.slice(1));
  const url = URL.parse(facts.get("page") ?? "");
  const proxyId = facts.get("proxy");
  const domains = (facts.get("domains") ?? "").split(",").filter(Boolean);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || !proxyId) return null;
  const covered = domains.some((domain) =>
    domain.startsWith("*.") ? `.${url.hostname}`.endsWith(domain.slice(1)) : url.hostname === domain,
  );
  return covered ? { url: url.href, proxyId, workspaceId: facts.get("workspace") ?? "", domains } : null;
}
