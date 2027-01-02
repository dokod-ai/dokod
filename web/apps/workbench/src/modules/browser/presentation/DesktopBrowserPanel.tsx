import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { useService } from "@dokod/infra/di";
import type { RemoteTab as RemoteTabType } from "@dokod/remote-tab";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Input } from "@dokod/ui-system/components/input";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CloseIcon,
  LockFilledIcon,
  MoreHorizontalIcon,
  RefreshIcon,
  WebIcon,
} from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent, preventImeSubmit } from "@dokod/ui-system/utils";

import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { DelayedDocumentLoader } from "../../../shared/PortalDocumentLoader";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { PanelWindowControls } from "../../companion-sidebar/presentation/PanelWindowControls";
import { IWebPreview, previewTabKey } from "../../web-preview/contract";
import { useWorkbenchDetailTrack, useWorkbenchShell } from "../../workbench-shell/presentation";
import { useOpenedTabs } from "../../web-preview/presentation/useOpenedTabs";
import { closeCloudTab } from "../application/closeCloudTab";
import { tabDownloads } from "../application/downloads";
import { showNativePage } from "../application/nativePage";
import { openBrowserTab, takeLinksBefore } from "../application/openPanel";
import { moveBrowserStripTab, stripTabKey } from "../application/stripTabOrder";
import {
  focusPanelOf,
  isEditableKeyboardTarget,
  isMacKeyboard,
  tabInStep,
  tabStepOf,
  takePanelFocus,
} from "../application/tabKeyboard";
import {
  activeVisibleDesktopBrowserTab,
  clearsSignInOnClose,
  isBlankUserTab,
  visibleDesktopBrowserTabs,
} from "../application/tabs";
import {
  desktopBrowserBridge,
  emptyDesktopBrowserState,
  ICloudBrowser,
  type DesktopBrowserDownloadAction,
  type DesktopBrowserOverlayConfig,
  type DesktopBrowserPanelRect,
  type DesktopBrowserState,
  type DesktopBrowserTabShortcut,
  type DesktopBrowserTabSummary,
} from "../contract";
import { BrowserImportButton } from "./BrowserImportButton";
import {
  browserImportStrings,
  browserPanelMenuCommands,
  browserTabContextMenuCommands,
  showBrowserPanelMenu,
} from "./browserPanelMenu";
import { BrowserTabStrip } from "./BrowserTabStrip";
import { cloudBrowserTabMessages } from "./cloudBrowserMessages";
import { PageBadges } from "./PageBadges";
import { PageFailure } from "./PageFailure";
import { DownloadCard, DownloadLines } from "./TabDownload";
import { useBrowserTabAgents } from "./useBrowserTabAgents";
import { useCloudBrowserTabs } from "./useCloudBrowserTabs";
import { useDesktopBrowserDownloads } from "./useDesktopBrowserDownloads";
import { useDesktopBrowserTabs } from "./useDesktopBrowserTabs";
import { useHasImported } from "./useHasImported";
import { useOrderedBrowserStripTabs } from "./useOrderedBrowserStripTabs";
import { usePanelCover } from "./usePanelCover";

function browserStateEqual(a: DesktopBrowserState, b: DesktopBrowserState): boolean {
  return (
    a.url === b.url &&
    a.title === b.title &&
    a.canGoBack === b.canGoBack &&
    a.canGoForward === b.canGoForward &&
    a.secure === b.secure &&
    Boolean(a.loading) === Boolean(b.loading)
  );
}

let remoteTabModulePromise: Promise<typeof import("@dokod/remote-tab")> | null = null;
function loadRemoteTabModule(): Promise<typeof import("@dokod/remote-tab")> {
  remoteTabModulePromise ??= import("@dokod/remote-tab");
  return remoteTabModulePromise;
}

/**
 * The newest request that the shell has taken. A panel that was unmounted while collapsed gets its
 * last request again, which must not load the page, or download the file, a second time.
 */
let lastTakenRequest = 0;
/** Links open one after the other, so that each one finds the tab of the one before it. */
let opening: Promise<void> = Promise.resolve();
/** What the tabs were asked to load. The shell tells no address until a page has begun to show. */
const requestedPages = new Map<string, string>();

/**
 * The panel's chrome. The native page view cannot be styled, so everything above
 * it is ordinary React built from the same parts as the web preview — a browsing
 * pane and a preview pane differ only in what fills the stage.
 */
export function DesktopBrowserPanel({
  openUrl,
  openRequest,
  visible,
  compact = false,
  maximized,
  canGoBackPreview = false,
  onBackPreview,
  toggleMaximized,
  close,
}: {
  /** The page this panel was last asked to show; absent keeps the current one. */
  readonly openUrl?: string;
  /** Changes each time the page is asked for, also when it is the same page. */
  readonly openRequest?: number;
  readonly visible: boolean;
  readonly compact?: boolean;
  readonly maximized: boolean;
  /** Whether the sidebar has a preview to return to; the page's own history is separate. */
  readonly canGoBackPreview?: boolean;
  readonly onBackPreview?: () => void;
  readonly toggleMaximized: () => void;
  readonly close: (options?: { restoreFocus?: boolean }) => void;
}) {
  const { t, locale } = useDokodI18n();
  const bridge = desktopBrowserBridge();
  const panelRef = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<DesktopBrowserState>(emptyDesktopBrowserState);
  const tabsSnapshot = useDesktopBrowserTabs();
  const { downloads, known: downloadsKnown } = useDesktopBrowserDownloads(visible);
  const cloudBrowser = useService(ICloudBrowser);
  const cloudTabs = useCloudBrowserTabs();
  const sidebar = useService(ICompanionSidebar);
  const previews = useService(IWebPreview);
  const { setRightInspectorOpen } = useWorkbenchShell();
  const { companionSplitOpen } = useWorkbenchDetailTrack();
  const [optimisticTabId, setOptimisticTabId] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [addressFocused, setAddressFocused] = useState(false);
  const addressInput = useRef<HTMLInputElement>(null);
  /** The empty tab for which the address took the cursor by itself, while it has it. */
  const addressFocusedFor = useRef<string | undefined>(undefined);
  /** Set while an empty tab waits for the downloads to be known, with what had the cursor when it appeared. */
  const addressWait = useRef<{ readonly cursor: Element | null } | null>(null);
  const [error, setError] = useState("");
  const hoveredCloudTabRef = useRef<{ readonly contextId: string; readonly tabId: string } | null>(null);

  const visibleTabs = visibleDesktopBrowserTabs(tabsSnapshot);
  const activeVisibleTab = activeVisibleDesktopBrowserTab(tabsSnapshot);
  const allStripTabs = useOrderedBrowserStripTabs(visibleTabs, cloudTabs);
  const localBlank = isBlankUserTab(activeVisibleTab) ? activeVisibleTab?.tabId : undefined;
  const opened = useOpenedTabs(allStripTabs, visible ? activeVisibleTab ?? undefined : undefined);
  const { badgeOf: agentBadgeOf } = useBrowserTabAgents(allStripTabs);
  const activeAgentKey =
    activeVisibleTab?.ownerKind === "agent" ? (agentBadgeOf(activeVisibleTab)?.agentKey ?? "") : "";

  useEffect(() => {
    if (!bridge || !visible) return undefined;
    let active = true;
    const applyState = (next: DesktopBrowserState): void => {
      if (!active) return;
      setState((prev) => (browserStateEqual(prev, next) ? prev : next));
    };
    void bridge.state().then(applyState);
    const unsub = bridge.onState(applyState);
    return () => {
      active = false;
      unsub();
    };
  }, [bridge, visible]);

  useEffect(() => {
    bridge?.coverLoading?.(true);
  }, [bridge]);

  useEffect(() => {
    if (!bridge?.onFocusAddress || !visible) return undefined;
    return bridge.onFocusAddress(() => {
      addressInput.current?.focus();
      addressInput.current?.select();
    });
  }, [bridge, visible]);

  useEffect(() => {
    if (!bridge?.setOverlayConfig || !visible) return undefined;
    const syncOverlayConfig = (): void => {
      const config: DesktopBrowserOverlayConfig = {
        theme: document.documentElement.dataset.theme ?? "",
        lang: locale,
        agentKey: activeAgentKey,
        strings: {
          agentOperating: t("workspaces.preview.desktopBrowserAgentOperating"),
          agentHolding: t("workspaces.preview.desktopBrowserAgentHolding"),
          agentWaiting: t("workspaces.preview.desktopBrowserAgentWaiting"),
          humanTakeover: t("workspaces.preview.desktopBrowserHumanTakeover"),
          needsHelp: t("agent.composer.browserHandoff.needsHelp"),
          pageCrashed: t("agent.composer.browserHandoff.pageCrashed"),
          takeoverAction: t("workspaces.preview.desktopBrowserTakeoverAction"),
          handbackAction: t("workspaces.preview.desktopBrowserHandbackAction"),
          handbackPasswordError: t("workspaces.preview.desktopBrowserHandbackPasswordError"),
          handbackNotRespondingError: t("workspaces.preview.desktopBrowserHandbackNotRespondingError"),
          // Older clients can fold their status bar up.
          compactAgent: t("workspaces.preview.desktopBrowserCompactAgent"),
          compactAgentIdle: t("workspaces.preview.desktopBrowserCompactAgentIdle"),
          compactHuman: t("workspaces.preview.desktopBrowserCompactHuman"),
          collapseAria: t("workspaces.preview.desktopBrowserCollapseOverlayAria"),
          expandAria: t("workspaces.preview.desktopBrowserExpandOverlayAria"),
          endControlAria: t("workspaces.preview.desktopBrowserEndControlAria"),
          endPrivateControlAria: t("workspaces.preview.desktopBrowserEndPrivateControlAria"),
          actionNavigate: t("workspaces.preview.desktopBrowserActionNavigate"),
          actionInteract: t("workspaces.preview.desktopBrowserActionInteract"),
          actionFillForm: t("workspaces.preview.desktopBrowserActionFillForm"),
          actionInspect: t("workspaces.preview.desktopBrowserActionInspect"),
          actionScreenshot: t("workspaces.preview.desktopBrowserActionScreenshot"),
          actionWait: t("workspaces.preview.desktopBrowserActionWait"),
          actionScript: t("workspaces.preview.desktopBrowserActionScript"),
          actionDialog: t("workspaces.preview.desktopBrowserActionDialog"),
          actionUpload: t("workspaces.preview.desktopBrowserActionUpload"),
          actionExport: t("workspaces.preview.desktopBrowserActionExport"),
        },
      };
      bridge.setOverlayConfig?.(config);
    };
    syncOverlayConfig();
    if (typeof MutationObserver === "undefined") return undefined;
    const observer = new MutationObserver(syncOverlayConfig);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, [bridge, locale, t, visible, activeAgentKey]);

  useEffect(() => {
    setOptimisticTabId(null);
  }, [tabsSnapshot?.activeTabId]);
  const selectedTabId =
    optimisticTabId && visibleTabs.some((tab) => tab.tabId === optimisticTabId)
      ? optimisticTabId
      : activeVisibleTab?.tabId;
  const activeTabForToolbar =
    (selectedTabId ? visibleTabs.find((tab) => tab.tabId === selectedTabId) : null) ?? activeVisibleTab;
  const { card: download, lines: downloadLines } = tabDownloads(downloads, activeVisibleTab);
  const activeUrl = activeTabForToolbar ? activeTabForToolbar.url : state.url;
  const shownUrl = activeUrl || (download?.url ?? "");
  useEffect(() => {
    addressWait.current = null;
    if (!visible || !localBlank || download || (openUrl && (openRequest ?? 0) > lastTakenRequest)) return;
    setAddress("");
    setError("");
    addressWait.current = { cursor: document.activeElement };
  }, [visible, localBlank, download, openUrl, openRequest]);
  // An empty tab takes the cursor in its address, but one that turns out to hold a download does not.
  useEffect(() => {
    const wait = addressWait.current;
    if (!wait || !downloadsKnown) return;
    addressWait.current = null;
    // The user may have gone to a field meanwhile, such as this one.
    const focused = document.activeElement;
    if (focused !== wait.cursor && isEditableKeyboardTarget(focused)) return;
    addressInput.current?.focus();
    addressFocusedFor.current = localBlank;
  }, [visible, localBlank, downloadsKnown, download, openUrl, openRequest]);

  const canGoBack = activeTabForToolbar ? activeTabForToolbar.canGoBack : state.canGoBack;
  const canGoForward = activeTabForToolbar ? activeTabForToolbar.canGoForward : state.canGoForward;
  const isSecure = activeTabForToolbar ? activeTabForToolbar.secure : state.secure;
  const isLoading = Boolean(activeTabForToolbar ? activeTabForToolbar.loading : state.loading);
  const isAgentControlled = activeVisibleTab?.ownerKind === "agent";
  const actOnDownload = (id: string, action: DesktopBrowserDownloadAction): void => {
    void bridge?.downloadAction?.(id, action);
  };

  // A request for the panel may name the page to show. The shell has no page to
  // load into until this panel has reported where it is, so a request that
  // arrives first is asked for again from that report rather than dropped — the
  // symptom of a dropped one is a panel that opens blank with an empty address.
  const shownPage = useRef("");
  shownPage.current = state.url;
  const acceptedPage = useRef("");
  const reportedGeometry = useRef(0);
  const lastReportedBounds = useRef<DesktopBrowserPanelRect | null>(null);
  const asked = useRef<{ readonly url: string; readonly geometry: number } | null>(null);
  const showRequestedPage = useCallback(
    (url: string | undefined): void => {
      if (!bridge || !url) return;
      const request = newestRequest.current ?? 0;
      if (request > 0 && request <= lastTakenRequest) return;
      if (acceptedPage.current === url) return;
      const geometry = reportedGeometry.current;
      // No rectangle reported yet: the panel is about to report one, and asking
      // before it exists is a command with nowhere to run.
      if (geometry === 0) return;
      if (asked.current?.url === url && asked.current.geometry === geometry) return;
      asked.current = { url, geometry };
      const show = async (url: string, request: number): Promise<void> => {
        const taken = (): void => {
          acceptedPage.current = url;
          lastTakenRequest = Math.max(lastTakenRequest, request);
        };
        // The panel moved while the link waited, and asked again.
        if (request > 0 ? request <= lastTakenRequest : acceptedPage.current === url) return;
        const snapshot = (await bridge.tabsState?.()) ?? null;
        const pageOf = (tab: DesktopBrowserTabSummary): string =>
          tab.url && tab.url !== "about:blank" ? tab.url : (requestedPages.get(tab.tabId) ?? "");
        const active = activeVisibleDesktopBrowserTab(snapshot);
        // The page already on screen stays: reloading what the person was reading
        // is not what opening the panel asks for.
        if ((active ? pageOf(active) : shownPage.current) === url) {
          taken();
          return;
        }
        // Every page has one tab: a page that is open already is selected, and another one does
        // not replace what the user reads or an Agent works in.
        const open = visibleDesktopBrowserTabs(snapshot).find(
          (tab) => pageOf(tab) === url && tab.ownerKind !== "agent" && !tab.isEphemeral,
        );
        if (open && bridge.selectTab) {
          if (await bridge.selectTab(open.tabId)) taken();
          return;
        }
        if (snapshot && bridge.newTab && (!active || active.ownerKind === "agent" || pageOf(active))) {
          const tabId = await bridge.newTab(url);
          if (!tabId) return;
          requestedPages.set(tabId, url);
          taken();
          return;
        }
        if (!(await bridge.navigate(url))) return;
        if (active) requestedPages.set(active.tabId, url);
        taken();
      };
      for (const link of [...takeLinksBefore(request), { url, request }]) {
        opening = opening.then(() => show(link.url, link.request)).catch(() => undefined);
      }
    },
    [bridge],
  );
  const newestPage = useRef<string | undefined>(undefined);
  newestPage.current = openUrl;
  const newestRequest = useRef<number | undefined>(undefined);
  newestRequest.current = openRequest;
  useEffect(() => {
    // What an earlier request opened may have closed or moved on since.
    acceptedPage.current = "";
    asked.current = null;
    // A panel that is just opening asks when it reports its rectangle, below.
    if (lastReportedBounds.current) showRequestedPage(openUrl);
  }, [openUrl, openRequest, showRequestedPage]);

  useEffect(() => {
    if (!addressFocused) setAddress(shownUrl);
  }, [addressFocused, shownUrl]);

  const reportBoundsRef = useRef<(() => void) | null>(null);

  // The stage is the rectangle the shell has to cover. Gate geometry observation
  // on `visible` so a collapsed panel detaches ResizeObserver and window resize
  // listeners completely, and coalesce bursts into a single rAF with rounded dedup.
  useEffect(() => {
    const target = stage.current;
    if (!bridge || !target || !visible) {
      lastReportedBounds.current = null;
      return undefined;
    }
    let rafId = 0;
    const reportBounds = (): void => {
      const rect = target.getBoundingClientRect();
      // The page goes where the panel ends up, not where its opening slide has it now.
      const sliding = target.closest("[data-companion-opening]");
      const slideX = sliding ? new DOMMatrixReadOnly(getComputedStyle(sliding).transform).m41 : 0;
      const bounds: DesktopBrowserPanelRect = {
        x: Math.round(rect.left - slideX),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
      const prev = lastReportedBounds.current;
      if (
        prev &&
        prev.x === bounds.x &&
        prev.y === bounds.y &&
        prev.width === bounds.width &&
        prev.height === bounds.height
      ) {
        return;
      }
      lastReportedBounds.current = bounds;
      bridge.setBounds(bounds);
      // The shell holds a page from this rectangle on, so a request made while
      // there was none gets its next chance here.
      reportedGeometry.current += 1;
      showRequestedPage(newestPage.current);
    };
    const scheduleReport = (): void => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        reportBounds();
      });
    };
    reportBoundsRef.current = scheduleReport;
    const observer = new ResizeObserver(scheduleReport);
    observer.observe(target);
    window.addEventListener("resize", scheduleReport, { passive: true });
    reportBounds();
    return () => {
      reportBoundsRef.current = null;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      observer.disconnect();
      window.removeEventListener("resize", scheduleReport);
    };
  }, [bridge, showRequestedPage, visible]);

  useEffect(() => {
    if (!visible) return;
    reportBoundsRef.current?.();
  }, [visible, Boolean(error), downloadLines.length]);

  useEffect(() => {
    return () => showNativePage(bridge, stage, false);
  }, [bridge]);

  const pageSnapshot = usePanelCover(bridge, stage, visible);

  /** `from` is where the user pressed a key for it: in the page, or in the panel around it. */
  const showStripTab = (next: DesktopBrowserTabSummary, from?: "page" | "panel"): void => {
    if (next.cloudContextId) {
      if (from) focusPanelOf(next);
      openBrowserTab(sidebar, sidebar.store.scopeKey, next);
      return;
    }
    setOptimisticTabId(next.tabId);
    void bridge?.selectTab?.(next.tabId, from === "page" ? { focus: true } : undefined);
  };
  const closeLocalTab = (tabId: string, from?: "page" | "panel"): void => {
    // The page on screen gives way to its neighbor in the strip, as a cloud tab does. The client only
    // knows its own tabs, so the neighbor is chosen here, before the tab closes.
    const moved =
      activeVisibleTab?.tabId === tabId &&
      opened.selectNeighbor(stripTabKey(activeVisibleTab), (next) => showStripTab(next, from));
    void bridge?.closeTab?.(tabId, from ? { unlessAgent: true } : undefined);
    if (moved || visibleTabs.some((other) => other.tabId !== tabId)) return;
    // The last page is gone: on to the file beside it, or back to what the sidebar covers.
    const beside = opened.tabs.at(-1);
    const { scopeKey } = sidebar.store;
    if (beside && scopeKey) previews.openTab(scopeKey, previewTabKey(beside));
    else {
      close({ restoreFocus: true });
      // A floating sidebar left the rail as it was.
      if (companionSplitOpen) setRightInspectorOpen(true);
    }
  };

  // The client sends the tab keys of a page here, so that they follow the same strip as everything
  // else. The panel has the keyboard until the next page takes it, which a page of an Agent does not.
  const onTabShortcut = ({ shortcut, tabId }: DesktopBrowserTabShortcut): void => {
    panelRef.current?.focus({ preventScroll: true });
    if (shortcut === "close-tab") {
      closeLocalTab(tabId, "page");
      return;
    }
    const next = tabInStep(allStripTabs, tabId, shortcut === "next-tab" ? 1 : -1);
    if (next) showStripTab(next, "page");
  };
  const newestTabActions = useRef({ onTabShortcut, closeLocalTab, showStripTab });
  newestTabActions.current = { onTabShortcut, closeLocalTab, showStripTab };
  useEffect(() => {
    if (!visible) return undefined;
    return bridge?.onTabShortcut?.((event) => newestTabActions.current.onTabShortcut(event));
  }, [bridge, visible]);

  // After the keys led here from a cloud tab. Runs after the effect that puts the cursor in the address of an empty tab.
  const focusSettled = !localBlank || downloadsKnown;
  useEffect(() => {
    if (!visible || !activeVisibleTab || !focusSettled) return;
    // The client shows the tab it had last until it has switched, and that one may be empty.
    const left = addressFocusedFor.current && addressFocusedFor.current !== activeVisibleTab.tabId;
    takePanelFocus(activeVisibleTab, panelRef.current, left ? addressInput.current : null);
  }, [visible, activeVisibleTab?.tabId, focusSettled]);

  // Complement native WebContentsView shortcuts only while focus sits inside
  // this browser panel's React chrome, never hijacking the chat pane or modals.
  useEffect(() => {
    if (!visible || !bridge) return undefined;
    const panel = panelRef.current;
    if (!panel) return undefined;
    const isMac = isMacKeyboard();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isImeKeyboardEvent(event) || event.defaultPrevented) return;
      const targetNode = event.target instanceof Node ? event.target : null;
      const activeNode = document.activeElement;
      const insidePanel =
        (targetNode !== null && panel.contains(targetNode)) ||
        (activeNode !== null && panel.contains(activeNode));
      if (!insidePanel) return;

      const primary = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      const code = event.code;
      const editable = isEditableKeyboardTarget(event.target);

      const step = tabStepOf(event);
      if (step && allStripTabs.length > 1) {
        if (editable) return;
        const nextTab = tabInStep(allStripTabs, selectedTabId, step);
        if (!nextTab) return;
        event.preventDefault();
        newestTabActions.current.showStripTab(nextTab, "panel");
        return;
      }

      if (!primary || event.altKey) return;
      if (!event.shiftKey && code === "KeyL") {
        event.preventDefault();
        addressInput.current?.focus();
        addressInput.current?.select();
        return;
      }
      if (editable) return;
      if (code === "KeyT" && event.shiftKey && bridge.reopenClosedTab) {
        event.preventDefault();
        void bridge.reopenClosedTab();
        return;
      }
      if (code === "KeyT" && !event.shiftKey && bridge.newTab) {
        event.preventDefault();
        setError("");
        void bridge.newTab().then((tabId) => {
          if (tabId) {
            setOptimisticTabId(tabId);
            addressInput.current?.focus();
            addressInput.current?.select();
          }
        });
        return;
      }
      if (code === "KeyW" && !event.shiftKey && activeVisibleTab && activeVisibleTab.ownerKind !== "agent" && bridge.closeTab) {
        event.preventDefault();
        // Keys that are still down since a page closed must not close the next one too.
        if (!event.repeat) newestTabActions.current.closeLocalTab(activeVisibleTab.tabId, "panel");
        return;
      }
      if (code === "KeyR" && !isAgentControlled) {
        event.preventDefault();
        void bridge.reload();
      }
    };
    panel.addEventListener("keydown", onKeyDown);
    return () => panel.removeEventListener("keydown", onKeyDown);
  }, [visible, bridge, allStripTabs, selectedTabId, activeVisibleTab, isAgentControlled, sidebar]);

  const handleHoverTab = useCallback(
    (tab: DesktopBrowserTabSummary | null): void => {
      if (!cloudBrowser?.livePool) return;
      if (!tab?.cloudContextId || !cloudBrowser.store.running) {
        hoveredCloudTabRef.current = null;
        cloudBrowser.livePool.cancelPreload();
        return;
      }
      const target = { contextId: tab.cloudContextId, tabId: tab.tabId };
      hoveredCloudTabRef.current = target;
      void import("./CloudBrowserTabPanel").catch(() => undefined);
      void loadRemoteTabModule()
        .then(({ RemoteTab }) => {
          const current = hoveredCloudTabRef.current;
          if (!current || current.contextId !== target.contextId || current.tabId !== target.tabId) return;
          if (!cloudBrowser.store.running) return;
          cloudBrowser.livePool?.schedulePreload({
            contextId: target.contextId,
            tabId: target.tabId,
            messages: cloudBrowserTabMessages(t),
            open: (_resume, signal) => cloudBrowser.openView(target, false, signal),
            createView: (hostEl, options) => new RemoteTab(hostEl, options) as RemoteTabType,
          });
        })
        .catch(() => {});
    },
    [cloudBrowser, t],
  );

  const handleTabContextMenu = (tab: DesktopBrowserTabSummary, event: ReactMouseEvent<HTMLDivElement>): void => {
    if (!bridge || tab.cloudContextId) return;
    const localIndex = visibleTabs.findIndex((item) => item.tabId === tab.tabId);
    const closableOthers = visibleTabs.some((item) => item.tabId !== tab.tabId && item.ownerKind !== "agent");
    const closableRight =
      localIndex >= 0 && visibleTabs.slice(localIndex + 1).some((item) => item.ownerKind !== "agent");
    const commands = browserTabContextMenuCommands(t, {
      hasUrl: Boolean(tab.url),
      canReload: tab.ownerKind !== "agent" && Boolean(bridge.reloadTab ?? bridge.reload),
      canClose: tab.ownerKind !== "agent" && Boolean(bridge.closeTab),
      canCloseOthers: closableOthers && Boolean(bridge.closeOtherTabs),
      canCloseRight: closableRight && Boolean(bridge.closeTabsToRight),
      canReopenClosed: Boolean(bridge.reopenClosedTab) && (tabsSnapshot?.canReopenClosedTab ?? true),
    });
    void bridge
      .showMenu(commands, { x: event.clientX, y: event.clientY, width: 1, height: 1 })
      .then((command) => {
        if (command === "reload") {
          if (bridge.reloadTab) void bridge.reloadTab(tab.tabId);
          else if (tab.tabId === activeVisibleTab?.tabId) void bridge.reload();
        } else if (command === "copy") {
          if (bridge.copyTabUrl) void bridge.copyTabUrl(tab.tabId);
          else if (tab.tabId === activeVisibleTab?.tabId) void bridge.copyUrl();
        } else if (command === "close") {
          closeLocalTab(tab.tabId);
        } else if (command === "close-others") {
          void bridge.closeOtherTabs?.(tab.tabId);
        } else if (command === "close-right") {
          void bridge.closeTabsToRight?.(tab.tabId);
        } else if (command === "reopen-closed") {
          void bridge.reopenClosedTab?.();
        }
      });
  };

  const hasImported = useHasImported();
  const openMenu = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    if (!bridge) return;
    const commands = browserPanelMenuCommands(t, { hasUrl: Boolean(shownUrl), hasImported });
    void showBrowserPanelMenu(bridge, event.currentTarget, commands).then(
      (command) => {
        if (command === "copy") void bridge.copyUrl();
        else if (command === "external") void bridge.openExternal();
        else if (command === "import") void bridge.openImport(browserImportStrings(t, locale));
      },
    );
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    // The shell ignores navigation while an agent controls the tab, so the
    // address goes back to the page on screen, as it does whenever it loses focus.
    if (activeVisibleTab?.ownerKind === "agent") {
      addressInput.current?.blur();
      return;
    }
    const target = address.trim();
    if (!target) return;
    if (localBlank && opened.switchToOpenPage(target)) {
      addressInput.current?.blur();
      return;
    }
    void bridge?.navigate(target).then((navigated) => {
      setError(navigated ? "" : t("workspaces.preview.service.invalidHttpsUrl"));
    });
  };

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      aria-label={t("workspaces.preview.sitePreviewAria")}
      className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--background)] outline-none"
    >
      {/* The panel reaches the window's top edge and the native page covers
          everything below the chrome, so tooltips open sideways and stay inside
          the chrome band instead of flipping over the page. */}
      <BrowserTabStrip
        visible={visible}
        previews={opened.rows}
        tabs={allStripTabs}
        selectedId={selectedTabId}
        agentBadgeOf={agentBadgeOf}
        downloadOf={(tab) => tabDownloads(downloads, tab).card}
        onHoverTab={handleHoverTab}
        onContextMenuTab={handleTabContextMenu}
        onReorderTabs={(fromTab, toTab) =>
          moveBrowserStripTab(
            fromTab,
            toTab,
            allStripTabs,
            bridge?.reorderTabs ? (order) => bridge.reorderTabs?.(order) : undefined,
          )
        }
        select={(tab) => {
          setError("");
          if (tab.cloudContextId) {
            openBrowserTab(sidebar, sidebar.store.scopeKey, tab);
            return;
          }
          setOptimisticTabId(tab.tabId);
          void bridge?.selectTab?.(tab.tabId).then((ok) => {
            if (!ok) setOptimisticTabId(null);
          });
        }}
        canClose={(tab) => Boolean(tab.cloudContextId || bridge?.closeTab)}
        close={(tab, task) => {
          if (tab.cloudContextId) void closeCloudTab(cloudBrowser, tab, task);
          else closeLocalTab(tab.tabId);
        }}
        newTab={
          bridge?.newTab &&
          (() => {
            setError("");
            void bridge.newTab?.().then((tabId) => {
              if (tabId) {
                setOptimisticTabId(tabId);
                addressInput.current?.focus();
                addressInput.current?.select();
              }
            });
          })
        }
        after={
          <PanelWindowControls
            label={t("workspaces.preview.layout.websiteSidebarLabel")}
            compact={compact}
            maximized={maximized}
            toggleMaximized={toggleMaximized}
            close={close}
            tooltipSide="left"
          />
        }
      />

      <header
        className="dokod-desktop-browser-toolbar relative flex h-10 shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--background)] px-3"
        role="toolbar"
        aria-label={t("workspaces.preview.siteToolbarAria")}
      >
        {canGoBackPreview && onBackPreview ? (
          <QuickTooltip label={t("workspaces.preview.backPreviousTitle")} side="right">
            <BareIconButton
              aria-label={t("workspaces.preview.backPreviousAria")}
              title=""
              className="shrink-0"
              onClick={onBackPreview}
            >
              <ArrowLeftIcon aria-hidden size={15} />
            </BareIconButton>
          </QuickTooltip>
        ) : null}

        <form
          className="@container flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-[var(--radius-control)] border border-transparent bg-[var(--background-soft)] pr-1 pl-2.5 transition focus-within:border-[var(--border-focus)] focus-within:bg-[var(--background)] hover:border-[color-mix(in_srgb,var(--text-primary)_18%,var(--border-1))]"
          onKeyDown={preventImeSubmit}
          onSubmit={submit}
        >
          {canGoBack ? (
            <QuickTooltip label={t("workspaces.preview.desktopBrowserPageBack")} side="right">
              <BareIconButton
                size="sm"
                className="-ms-1.5 size-6 shrink-0 rounded-full"
                aria-label={t("workspaces.preview.desktopBrowserPageBack")}
                title=""
                onClick={() => void bridge?.back()}
              >
                <ArrowLeftIcon aria-hidden size={13} />
              </BareIconButton>
            </QuickTooltip>
          ) : null}
          {canGoForward ? (
            <QuickTooltip label={t("workspaces.preview.desktopBrowserPageForward")} side="right">
              <BareIconButton
                size="sm"
                className={`${canGoBack ? "" : "-ms-1.5 "}size-6 shrink-0 rounded-full`}
                aria-label={t("workspaces.preview.desktopBrowserPageForward")}
                title=""
                onClick={() => void bridge?.forward()}
              >
                <ArrowRightIcon aria-hidden size={13} />
              </BareIconButton>
            </QuickTooltip>
          ) : null}
          <LockFilledIcon
            aria-hidden
            size={12}
            className={`shrink-0 ${isSecure ? "text-[var(--status-success-strong)]" : "text-[var(--text-tertiary)]"}`}
          />
          <OverflowTooltip label={shownUrl} side="left" disabled={addressFocused}>
            <Input
              ref={addressInput}
              data-slot="desktop-browser-address"
              aria-label={t("workspaces.preview.addressAria")}
              type="text"
              inputMode="url"
              value={address}
              onFocus={(event) => {
                setAddressFocused(true);
                event.currentTarget.select();
              }}
              onBlur={() => {
                addressFocusedFor.current = undefined;
                setAddressFocused(false);
              }}
              onKeyDown={(event) => {
                if (isImeKeyboardEvent(event)) return;
                if (event.key !== "Escape") return;
                event.preventDefault();
                setAddress(shownUrl);
                setError("");
                event.currentTarget.blur();
              }}
              onChange={(event) => {
                addressFocusedFor.current = undefined;
                setAddress(event.target.value);
                setError("");
              }}
              placeholder={t("workspaces.preview.addressPlaceholder")}
              className="block h-full w-full min-w-0 truncate rounded-none border-0 bg-transparent p-0 type-meta focus-visible:shadow-none text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
            />
          </OverflowTooltip>
          <PageBadges
            cloud={false}
            isPrivate={Boolean(activeVisibleTab?.isEphemeral)}
            clearsSignIn={Boolean(activeVisibleTab && tabsSnapshot && clearsSignInOnClose(activeVisibleTab, tabsSnapshot))}
          />
          {isLoading && !isAgentControlled && bridge?.stop ? (
            <BareIconButton
              size="sm"
              className="size-6 shrink-0 rounded-full"
              aria-label={t("workspaces.preview.desktopBrowserStopLoading")}
              title=""
              onClick={() => void bridge.stop?.()}
            >
              <CloseIcon aria-hidden size={13} />
            </BareIconButton>
          ) : (
            <BareIconButton
              size="sm"
              className="size-6 shrink-0 rounded-full"
              aria-label={t("workspaces.preview.reloadSiteAria")}
              title=""
              onClick={() => void bridge?.reload()}
            >
              <RefreshIcon aria-hidden size={13} />
            </BareIconButton>
          )}
        </form>

        <div className="flex shrink-0 items-center gap-0.5">
          {hasImported ? null : <BrowserImportButton />}
          <BareIconButton
            aria-label={t("common.actions.more")}
            title=""
            aria-haspopup="menu"
            onClick={openMenu}
          >
            <MoreHorizontalIcon aria-hidden size={15} />
          </BareIconButton>
        </div>
        {isLoading ? (
          <div aria-hidden className="dokod-browser-loading-bar" data-slot="desktop-browser-loading-bar" />
        ) : null}
      </header>

      {error ? (
        <WorkbenchError
          layout="compact"
          className="shrink-0 border-b border-[var(--border-1)] px-3 py-1.5"
          message={error}
        />
      ) : null}

      <DownloadLines downloads={downloadLines} act={actOnDownload} visible={visible} />

      {/* The native view paints above the workbench. Keep the 12px inside the
          panel used by the split handle outside its bounds. */}
      <div
        ref={stage}
        className="relative ms-[12px] flex min-h-0 flex-1 flex-col items-center justify-center gap-2 overflow-hidden text-[var(--text-tertiary)]"
        data-slot="desktop-browser-stage"
      >
        {pageSnapshot ? (
          <img
            alt=""
            src={pageSnapshot}
            className="absolute inset-0 size-full object-contain"
            data-slot="desktop-browser-snapshot"
          />
        ) : null}
        {activeVisibleTab?.failure && activeVisibleTab.ownerKind !== "agent" ? (
          <PageFailure tab={activeVisibleTab} reload={() => void bridge?.reload()} />
        ) : download ? (
          <DownloadCard key={download.id} download={download} act={actOnDownload} />
        ) : activeVisibleTab?.loading ? (
          <div className="absolute inset-0">
            <DelayedDocumentLoader kind="website" delayMs={150} />
          </div>
        ) : localBlank && visible ? (
          opened.recent
        ) : activeUrl ? null : (
          <>
            <WebIcon aria-hidden size={22} />
            <p className="m-0 type-meta">{t("workspaces.preview.addressPlaceholder")}</p>
          </>
        )}
      </div>
    </aside>
  );
}
