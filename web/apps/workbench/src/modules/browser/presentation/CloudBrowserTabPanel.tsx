import { DriveSaveAction } from "../../drive/presentation";
import "@dokod/remote-tab/style.css";
import "./browserAgentHeading.css";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { RemoteTab, type RemoteTabDownload, type RemoteTabState } from "@dokod/remote-tab";
import type { BrowserHandbackOutcome } from "@dokod/sdk";
import { BrowserViewError } from "@dokod/sdk/browser-live";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import type { PooledRemoteTab } from "../application/cloudLiveTabPool";
import { Badge } from "@dokod/ui-system/components/badge";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { Input } from "@dokod/ui-system/components/input";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import {
  ArrowLeftIcon,
  CloseIcon,
  CopyIcon,
  InfoLinedIcon,
  LockFilledIcon,
  MoreHorizontalIcon,
  OpenLinkLinedIcon,
  RefreshIcon,
  SignInIcon,
} from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent, preventImeSubmit } from "@dokod/ui-system/utils";

import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { formatVersionedModelLabel } from "../../../shared/chat/compactModelLabel";
import { ModelLabel } from "../../../shared/chat/ModelLabel";
import { errorMessage } from "../../../shared/errors";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { useDocumentDarkTheme } from "../../../shared/useDocumentDarkTheme";
import { sleepingDokoIcon } from "../../assistant/contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { PanelWindowControls } from "../../companion-sidebar/presentation/PanelWindowControls";
import { useOpenedTabs } from "../../web-preview/presentation/useOpenedTabs";
import { closeCloudTab } from "../application/closeCloudTab";
import { openBrowserTab } from "../application/openPanel";
import { reportFrom } from "../application/reportBrowserOperation";
import { moveBrowserStripTab, stripTabKey } from "../application/stripTabOrder";
import {
  focusPanelOf,
  isCloudPageKeyboard,
  isEditableKeyboardTarget,
  tabInStep,
  tabStepOf,
  takePanelFocus,
} from "../application/tabKeyboard";
import { shownCloudBrowserTab, visibleDesktopBrowserTabs } from "../application/tabs";
import {
  createCloudBrowserTabContent,
  desktopBrowserBridge,
  ICloudBrowser,
  type CloudBrowserTab,
  type CloudBrowserTabPayload,
  type DesktopBrowserTabSummary,
} from "../contract";
import { BrowserControlPill } from "./BrowserControlPill";
import { BrowserImportButton } from "./BrowserImportButton";
import { browserImportStrings, browserPanelMenuCommands } from "./browserPanelMenu";
import { BrowserTabStrip } from "./BrowserTabStrip";
import { cloudBrowserTabMessages } from "./cloudBrowserMessages";
import { PageBadges } from "./PageBadges";
import { useCloudBrowserTabs } from "./useCloudBrowserTabs";
import { type BrowserTabAgentBadge, useBrowserTabAgents } from "./useBrowserTabAgents";
import { useDesktopBrowserTabs } from "./useDesktopBrowserTabs";
import { useHasImported } from "./useHasImported";
import { useOrderedBrowserStripTabs } from "./useOrderedBrowserStripTabs";

type Translate = ReturnType<typeof useDokodI18n>["t"];

const cloudText = (t: Translate, key: string, values?: Record<string, string>) =>
  t(`workspaces.preview.cloudBrowser.${key}`, values);

const menuIcons = {
  copy: CopyIcon,
  external: OpenLinkLinedIcon,
  import: SignInIcon,
  info: InfoLinedIcon,
} as const;

const downloadTexts = { saving: "downloadSaving", saved: "downloadSaved" } as const;
const downloadFailureTexts = { too_large: "downloadTooLarge", stopped: "downloadStopped", unfinished: "downloadFailed" } as const;

function DownloadNotice({ download, onDismiss }: {
  download: RemoteTabDownload;
  onDismiss: (download: RemoteTabDownload) => void;
}) {
  const { t } = useDokodI18n();
  const { completed } = download;
  useEffect(() => {
    if (download.state === "saving") return;
    const timer = setTimeout(() => onDismiss(download), completed ? 60_000 : 8_000);
    return () => clearTimeout(timer);
  }, [completed, download, onDismiss]);
  const dismiss = () => onDismiss(download);
  if (download.state === "elsewhere") return null;
  if (download.state === "failed") {
    return (
      <div data-slot="cloud-browser-download" className="shrink-0 border-b border-[var(--border-1)] px-3 py-1.5">
        <WorkbenchError layout="compact" message={cloudText(t, downloadFailureTexts[download.failure ?? "unfinished"], { name: download.name })} />
      </div>
    );
  }
  return (
    <p
      role="status"
      data-slot="cloud-browser-download"
      className="m-0 shrink-0 border-b border-[var(--border-1)] px-3 py-1.5 type-meta [overflow-wrap:anywhere] text-[var(--text-secondary)]"
    >
      {cloudText(t, downloadTexts[download.state], { name: download.name })}
      {completed ? (
        <>
          <DriveSaveAction className="ml-2" variant="button" input={{
            kind: "file", key: completed.key, createFile: () => new File([completed.blob], download.name),
          }} />
          <BareIconButton aria-label={t("common.actions.close")} onClick={dismiss}>
            <CloseIcon size={14} />
          </BareIconButton>
        </>
      ) : null}
    </p>
  );
}

function describeError(t: Translate, error: unknown): string {
  if (!(error instanceof BrowserViewError)) return errorMessage(error);
  switch (error.code) {
    case "control_required":
      return cloudText(t, "takeOverFirst");
    case "page_not_responding":
      return t("workspaces.preview.desktopBrowserHandbackNotRespondingError");
    case "address_refused":
      return t("workspaces.preview.service.invalidHttpsUrl");
    case "file_too_large":
      return cloudText(t, "fileTooLarge");
    case "no_room":
      return cloudText(t, "noRoom");
    case "copy_failed":
      return cloudText(t, "copyFailed");
    default:
      return cloudText(t, error.uncertain ? "actionUnconfirmed" : "actionFailed");
  }
}

const pageName = ({ title, url }: Pick<CloudBrowserTab, "title" | "url">): string =>
  title.trim() || URL.parse(url)?.hostname || "";

/** What stands in for the picture while there is no connection to the tab. */
function ConnectionNotice({
  state,
  page,
  connect,
}: {
  readonly state: RemoteTabState;
  /** What the tab shows: its title, or its site when it has none. */
  readonly page: string;
  readonly connect: (resume: boolean) => void;
}) {
  const { t } = useDokodI18n();
  const dark = useDocumentDarkTheme();
  const { connection, reason, hasPoster } = state;
  if (connection === "live") return null;
  let title = "", detail = "";
  if (reason?.kind === "resuming") title = cloudText(t, "resuming");
  else if (connection === "connecting") title = cloudText(t, "connecting");
  else if (connection === "reconnecting") title = cloudText(t, "reconnecting");
  else if (connection === "paused") {
    title = cloudText(t, "paused");
    detail = page ? cloudText(t, "pausedAt", { page }) : cloudText(t, "pausedAnywhere");
  } else if (reason?.kind === "tab-closed") {
    title = cloudText(t, "tabClosed");
    detail = cloudText(t, "tabClosedDetail");
  } else {
    title = cloudText(t, "unavailable");
    if (reason?.kind === "error") detail = describeError(t, reason.error);
  }
  // Keep a locally cached frozen frame visible underneath while reconnecting
  // instead of covering it with an opaque wall.
  if (hasPoster && (connection === "connecting" || connection === "reconnecting")) {
    return (
      <div
        role="status"
        data-slot="cloud-browser-connection"
        data-connection={connection}
        data-poster-overlay="true"
        className="pointer-events-none absolute inset-x-0 top-3 flex justify-center px-3"
      >
        <span className="rounded-full border border-[var(--border-1)] bg-[color-mix(in_srgb,var(--background-fronted)_88%,transparent)] px-3 py-1 type-meta text-[var(--text-secondary)] backdrop-blur-md">
          {title}
        </span>
      </div>
    );
  }
  return (
    <div
      role="status"
      data-slot="cloud-browser-connection"
      data-connection={connection}
      className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[var(--background)] p-6 text-center"
    >
      {connection === "paused" ? (
        <img alt="" src={sleepingDokoIcon(dark)} width={106} height={93} draggable={false} className="min-h-0 shrink object-contain" />
      ) : null}
      <div className="max-w-[360px]">
        <p className="m-0 type-small text-[var(--text-primary)]">{title}</p>
        {detail ? (
          <OverflowTooltip label={connection === "paused" ? detail : undefined}>
            <p
              className={`m-0 mt-1 type-meta text-[var(--text-secondary)] [overflow-wrap:anywhere]${connection === "paused" ? " line-clamp-2" : ""}`}
            >
              {detail}
            </p>
          </OverflowTooltip>
        ) : null}
      </div>
      {connection === "paused" ? (
        <Button type="button" size="sm" className="shrink-0" onClick={() => connect(true)}>
          {cloudText(t, "resume")}
        </Button>
      ) : connection === "unavailable" ? (
        <Button type="button" size="sm" variant="outline" onClick={() => connect(false)}>
          {t("common.actions.retry")}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * One tab of the cloud Browser in the browser panel. The picture and its input come from
 * `RemoteTab`, which the page `/browser/live` uses as well. The connection lasts as long as
 * this panel is open, so that a tab nobody looks at does not keep the Browser busy. While the closed
 * sidebar fades out, the panel shows its last picture without one.
 */
export function CloudBrowserTabPanel({
  payload,
  visible,
  compact,
  maximized,
  canGoBack,
  toggleMaximized,
  back,
  close,
}: {
  readonly payload: CloudBrowserTabPayload;
  /** False from the moment the sidebar closes, also while it still fades out. */
  readonly visible: boolean;
  readonly compact: boolean;
  readonly maximized: boolean;
  /** The sidebar showed something else before, such as a page that the user opened. */
  readonly canGoBack: boolean;
  readonly toggleMaximized: () => void;
  readonly back: () => void;
  readonly close: (options?: { restoreFocus?: boolean }) => void;
}) {
  const { t, locale } = useDokodI18n();
  const { tabId, contextId } = payload;
  const bridge = desktopBrowserBridge();
  const sidebar = useService(ICompanionSidebar);
  const browser = useService(ICloudBrowser);
  const { running, tabs: listed, wantedTab } = useSnapshot(browser.store);
  const cloudTabs = useCloudBrowserTabs();
  const localTabs = visibleDesktopBrowserTabs(useDesktopBrowserTabs());

  const panelRef = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const view = useRef<PooledRemoteTab | null>(null);
  const leaseRef = useRef<{
    requestTab(nextTabId: string): void;
  } | null>(null);
  const suspendedByVisibility = useRef(false);
  /** A panel that finishes loading after the sidebar closed does not connect. */
  const [started, setStarted] = useState(visible);
  if (visible && !started) setStarted(true);
  const initialTabIdRef = useRef(tabId);
  initialTabIdRef.current = tabId;
  const [latestState, setState] = useState<RemoteTabState | null>(null);
  const shownState = useRef(latestState);
  if (visible) shownState.current = latestState;
  const state = shownState.current;
  const [error, setError] = useState<unknown>(undefined);
  const [handedBack, setHandedBack] = useState<BrowserHandbackOutcome | null>(null);
  const [download, setDownload] = useState<RemoteTabDownload | null>(null);
  // A second transfer must not immediately discard the previous file. Keep at
  // most three completed downloads, each bounded by the remote tab file limit.
  const [recentDownloads, setRecentDownloads] = useState<RemoteTabDownload[]>([]);
  const onDownload = useCallback((next: RemoteTabDownload) => {
    if (next.completed) setRecentDownloads((prev) => [...prev.slice(-2), next]);
    setDownload(next.completed || next.state === "elsewhere" ? null : next);
  }, []);
  const dismissDownload = useCallback((file: RemoteTabDownload) => {
    if (file.completed) setRecentDownloads((prev) => prev.filter((it) => it !== file));
    else setDownload((current) => current === file ? null : current);
  }, []);
  const messages = useMemo(() => cloudBrowserTabMessages(t), [t]);
  const newestMessages = useRef(messages);
  newestMessages.current = messages;

  /** The tab that the user closed, until the view reports that it is gone. */
  const closing = useRef("");

  // Keep a single WS + WebRTC live view per Context while active; switching
  // sibling tabs in the same Context reuses the connection via `show(tabId)` +
  // `replaceTrack()`, while leaving/hiding immediately snapshots a frozen frame
  // and disposes the live stream.
  useLayoutEffect(() => {
    if (!started) return undefined;
    setError(undefined);
    setHandedBack(null);
    setDownload(null);
    setRecentDownloads([]);
    setHandingBack(false);
    suspendedByVisibility.current = false;
    closing.current = "";

    const container = stage.current!;
    const startTabId = initialTabIdRef.current;
    if (browser.livePool) {
      const lease = browser.livePool.acquire({
        contextId,
        tabId: startTabId,
        container,
        messages: newestMessages.current,
        open: (resume, signal) => browser.openView({ tabId: initialTabIdRef.current, contextId }, resume, signal),
        callbacks: {
          onChange: setState,
          onResult: setError,
          onHandedBack: setHandedBack,
          onDownload,
        },
        createView: (hostEl, options) => new RemoteTab(hostEl, options),
      });
      view.current = lease.view;
      leaseRef.current = lease;
      setState(lease.state);
      return () => {
        view.current = null;
        leaseRef.current = null;
        lease.release({ dispose: closing.current !== "" });
      };
    }

    setState(null);
    const cloudTab = new RemoteTab(container, {
      messages: newestMessages.current,
      open: (resume, signal) => browser.openView({ tabId: initialTabIdRef.current, contextId }, resume, signal),
      onChange: setState,
      onResult: setError,
      onHandedBack: setHandedBack,
      onDownload,
      report: reportFrom("panel"),
    });
    view.current = cloudTab;
    void cloudTab.connect();
    return () => {
      view.current = null;
      cloudTab.dispose();
    };
  }, [browser, contextId, onDownload, started]);

  // Switch sibling tabs in the same Context over the existing live connection
  // (or queue the switch if the view is still connecting). The same tab is asked for again
  // when one of its popups is on screen.
  useEffect(() => {
    const activeView = view.current;
    if (!activeView || payload.shownTabId) return;
    if (leaseRef.current) {
      const currentShown = activeView.state.shown;
      if (currentShown && currentShown !== tabId) {
        setError(undefined);
        setHandedBack(null);
        setHandingBack(false);
      }
      leaseRef.current.requestTab(tabId);
      return;
    }
    if (activeView.state.shown && activeView.state.shown !== tabId) {
      setError(undefined);
      setHandedBack(null);
      setHandingBack(false);
      if (activeView.state.canSwitchTabs === false && !activeView.state.tabs.some((tab) => tab.id === tabId)) {
        void (activeView.reopen ? activeView.reopen() : activeView.show(tabId));
      } else {
        void activeView.show(tabId);
      }
    }
  }, [payload, tabId]);

  // Interrupt live streaming whenever the sidebar closes or the browser window itself becomes
  // hidden, preserving a frozen frame for the fade and for instant visual continuity on return.
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const onVisibility = (): void => {
      const activeView = view.current;
      if (!activeView) return;
      const conn = activeView.state.connection;
      if (!visible || document.visibilityState === "hidden") {
        if (suspendedByVisibility.current) return;
        // A view without a connection still tries again once the network is back.
        if (conn === "paused" || conn === "ended" || (visible && conn === "unavailable")) return;
        const frame = activeView.captureFrame?.();
        if (frame) {
          browser.livePool?.savePoster(activeView.state.shown || initialTabIdRef.current, frame);
          activeView.setPoster?.(frame);
        }
        suspendedByVisibility.current = true;
        activeView.suspend?.();
      } else if (suspendedByVisibility.current) {
        suspendedByVisibility.current = false;
        if (conn !== "paused" && conn !== "ended") {
          void activeView.connect();
        }
      }
    };
    if (!visible || suspendedByVisibility.current) onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [browser, visible]);

  useEffect(() => view.current?.setMessages(messages), [messages]);

  // A popup shares the connection of its tab, so the sidebar keeps the same content and learns what
  // is on screen. A tab that was only asked for is not there yet, so this waits for the view.
  const asked = useRef(payload);
  asked.current = payload;
  const shown = state?.shown;
  useEffect(() => {
    const { scopeKey } = sidebar.store;
    if (!shown || !scopeKey) return;
    const content = createCloudBrowserTabContent(asked.current);
    sidebar.update(scopeKey, { ...content, payload: { ...content.payload, shownTabId: shown } });
  }, [shown, sidebar]);

  const lastShown = useRef<CloudBrowserTab | null>(null);
  const shownTab = shownCloudBrowserTab(payload, state, listed, lastShown.current);
  // Closing a paused or already closed tab only puts its panel away.
  const tab = state?.connection === "paused" || state?.reason?.kind === "tab-closed"
    ? { ...shownTab, ownerKind: "none" as const }
    : shownTab;
  lastShown.current = tab;
  const live = state?.connection === "live";
  const usable = Boolean(state?.usable && !state.switching);

  // A paused Browser says nothing. Its tab connects once the list shows that it runs again.
  const connection = state?.connection;
  useEffect(() => {
    if (connection === "paused" || connection === "live" || connection === "ended") browser.refresh();
  }, [browser, connection]);
  const wasRunning = useRef(running);
  useEffect(() => {
    if (!visible) return;
    if (running && !wasRunning.current && view.current?.state.connection === "paused") void view.current.connect();
    wasRunning.current = running;
  }, [running, visible]);

  const effectiveCloudTabs = useMemo(
    () => [
      ...cloudTabs.map((other) => (other.tabId === tab.tabId ? tab : other)),
      ...(cloudTabs.some((other) => other.tabId === tab.tabId) ? [] : [tab]),
    ],
    [cloudTabs, tab],
  );
  const tabs = useOrderedBrowserStripTabs(localTabs, effectiveCloudTabs);
  const opened = useOpenedTabs(tabs, visible ? tab : undefined);
  const { badgeOf } = useBrowserTabAgents(tabs);
  const activeAgentBadge = tab.ownerKind === "agent" ? badgeOf(tab) : null;
  useEffect(() => {
    view.current?.setAgentBadge?.(
      activeAgentBadge ? { iconUrl: activeAgentBadge.iconUrl, label: activeAgentBadge.displayName } : null,
    );
  }, [activeAgentBadge, contextId, tab.tabId]);

  const select = (next: DesktopBrowserTabSummary) => {
    setError(undefined);
    if (state?.tabs.some((popup) => popup.id === next.tabId)) void view.current?.show(next.tabId);
    else openBrowserTab(sidebar, sidebar.store.scopeKey, next);
  };
  useEffect(() => {
    if (visible) takePanelFocus(tab, panelRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, tab.tabId]);
  // The tab keys go around the whole strip, also from inside the page, which would get them otherwise.
  const switchTabByKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    const step = tabStepOf(event);
    if (!step || tabs.length < 2 || isImeKeyboardEvent(event)) return;
    // The picture takes its keys in a hidden field. Any other field is one that the user types in.
    const inPage = isCloudPageKeyboard(event.target);
    if (inPage ? tab.ownerKind === "agent" : isEditableKeyboardTarget(event.target)) return;
    const next = tabInStep(tabs, tab.tabId, step);
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    focusPanelOf(next);
    select(next);
  };
  const onHoverTab = (other: DesktopBrowserTabSummary | null) => {
    if (!browser.livePool) return;
    if (!other?.cloudContextId || !running || other.cloudContextId === contextId) {
      browser.livePool.cancelPreload();
      return;
    }
    const targetContextId = other.cloudContextId;
    const targetTabId = other.tabId;
    browser.livePool.schedulePreload({
      contextId: targetContextId,
      tabId: targetTabId,
      messages: newestMessages.current,
      open: (_resume, signal) => browser.openView({ tabId: targetTabId, contextId: targetContextId }, false, signal),
      createView: (hostEl, options) => new RemoteTab(hostEl, options),
    });
  };

  const act = (type: "end" | "back" | "reload") => {
    setHandedBack(null);
    if (type === "end" && tab.isEphemeral) closing.current = tab.tabId;
    view.current?.act({ type });
  };
  const showNext = () => {
    if (opened.tabs.length && opened.selectNeighbor(stripTabKey(tab), select)) return;
    const others = tabs.filter((other) => other.tabId !== tab.tabId);
    const position = tabs.findIndex((other) => other.tabId === tab.tabId);
    const next = others[position] ?? others[position - 1];
    if (next) select(next);
    else if (bridge) close();
    else sidebar.showHome();
  };
  const newestShowNext = useRef(showNext);
  newestShowNext.current = showNext;
  const gone = state?.reason?.kind === "tab-closed";
  useEffect(() => {
    // A sidebar that is closed by now, and only fades out, stays closed.
    if (gone && sidebar.store.open && closing.current === lastShown.current?.tabId) newestShowNext.current();
  }, [gone, sidebar]);

  const [address, setAddress] = useState("");
  const [addressFocused, setAddressFocused] = useState(false);
  useEffect(() => {
    if (!addressFocused) setAddress(tab.url);
  }, [addressFocused, tab.url]);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = address.trim();
    if (!target || !usable) return;
    view.current?.act({ type: "navigate", url: /^[a-z]+:/i.test(target) ? target : `https://${target}` });
    view.current?.focus();
  };

  const { copy } = useCopyFeedback({ copiedLabel: t("workspaces.preview.embedBlocked.copiedTitle") });
  const hasImported = useHasImported();
  const menuCommands = [
    ...browserPanelMenuCommands(t, { hasUrl: Boolean(tab.url), hasImported: Boolean(bridge) && hasImported }),
    // Only a cloud tab comes as a picture, and only while its Browser runs.
    {
      id: "info",
      label: cloudText(t, "info.title"),
      enabled: connection !== "paused" && connection !== "ended",
      separatorBefore: false,
    } as const,
  ];
  const runMenuCommand = (command: string) => {
    if (command === "copy") void copy(tab.url, { playSound: true });
    else if (command === "external") window.open(tab.url, "_blank", "noopener,noreferrer");
    // The shell imports into the browser of this computer, whichever tab is on screen.
    else if (command === "import") void bridge?.openImport(browserImportStrings(t, locale));
    else if (command === "info") view.current?.toggleInfo();
  };
  const takeOver = useCallback(() => {
    setError(undefined);
    setHandedBack(null);
    view.current?.takeOver().catch(setError);
  }, []);
  // The user asked for the tab somewhere else, such as in a sign-in request. The connection
  // may still show another tab of the same Context, which the takeover would hit instead.
  const controlledBy = live && !state?.switching && state?.shown === tabId ? state.control?.mode : undefined;
  useEffect(() => {
    if (wantedTab !== tabId || !controlledBy) return;
    browser.wantControl("");
    if (controlledBy === "agent") takeOver();
  }, [browser, controlledBy, tabId, takeOver, wantedTab]);
  const [handingBack, setHandingBack] = useState(false);
  const handBack = () => {
    setError(undefined);
    setHandingBack(true);
    view.current
      ?.send({ type: "handback" })
      .catch(setError)
      .finally(() => setHandingBack(false));
  };

  const problem =
    error !== undefined
      ? describeError(t, error)
      : handedBack === "not_notified"
        ? t("agent.composer.browserHandoff.agentNotNotified")
        : handedBack === "tab_closed"
          ? t("agent.composer.browserHandoff.privateTabClosed")
          : "";
  const owned = tab.ownerKind !== "none";
  const controlled = live && owned;

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      onKeyDownCapture={switchTabByKey}
      aria-label={t("workspaces.preview.sitePreviewAria")}
      className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--background)] outline-none"
      data-slot="cloud-browser-panel"
    >
      <BrowserTabStrip
        visible={visible}
        tabs={tabs}
        selectedId={tab.tabId}
        agentBadgeOf={badgeOf}
        onHoverTab={onHoverTab}
        onReorderTabs={(fromTab, toTab) =>
          moveBrowserStripTab(
            fromTab,
            toTab,
            tabs,
            bridge?.reorderTabs ? (order) => bridge.reorderTabs?.(order) : undefined,
          )
        }
        select={select}
        canClose={(other) => Boolean(other.cloudContextId || bridge?.closeTab)}
        close={(other, task) => {
          if (!other.cloudContextId) {
            void bridge?.closeTab?.(other.tabId);
            return;
          }
          if (other.tabId !== tab.tabId || !live) {
            if (other.tabId === tab.tabId) {
              showNext();
              if (gone || connection === "paused") return;
            }
            void closeCloudTab(browser, other, task);
            return;
          }
          const remote = view.current;
          if (!remote || remote.state.shown !== other.tabId || remote.state.switching) {
            void closeCloudTab(browser, other, task);
            return;
          }
          setHandedBack(null);
          closing.current = other.tabId;
          setError(undefined);
          void remote.send({
            type: "close_tab",
            tab_id: other.tabId,
            ...(other.ownerKind === "agent" ? { thread_id: other.threadId, run_id: task?.runId, guidance_id: task?.guidanceId } : {}),
          }).catch((cause: unknown) => {
            if (remote !== view.current || closing.current !== other.tabId) return;
            closing.current = "";
            setError(cause);
          });
        }}
        newTab={opened.newTab}
        previews={opened.rows}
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
        className="dokod-desktop-browser-toolbar flex h-10 shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--background)] px-3"
        role="toolbar"
        aria-label={t("workspaces.preview.siteToolbarAria")}
      >
        {canGoBack ? (
          <QuickTooltip label={t("workspaces.preview.backPreviousTitle")} side="right">
            <BareIconButton
              aria-label={t("workspaces.preview.backPreviousAria")}
              title=""
              className="shrink-0"
              onClick={back}
            >
              <ArrowLeftIcon aria-hidden size={15} />
            </BareIconButton>
          </QuickTooltip>
        ) : null}
        <form
          className="@container flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-[var(--radius-control)] border border-transparent bg-[var(--background-soft)] pr-1 pl-2.5 transition focus-within:border-[var(--border-focus)] focus-within:bg-[var(--background)]"
          onKeyDown={preventImeSubmit}
          onSubmit={submit}
        >
          <QuickTooltip label={t("workspaces.preview.desktopBrowserPageBack")} side="right">
            <BareIconButton
              size="sm"
              className="-ms-1.5 size-6 shrink-0 rounded-full"
              aria-label={t("workspaces.preview.desktopBrowserPageBack")}
              title=""
              disabled={!usable}
              onClick={() => act("back")}
            >
              <ArrowLeftIcon aria-hidden size={13} />
            </BareIconButton>
          </QuickTooltip>
          <LockFilledIcon
            aria-hidden
            size={12}
            className={`shrink-0 ${tab.secure ? "text-[var(--status-success-strong)]" : "text-[var(--text-tertiary)]"}`}
          />
          <OverflowTooltip label={tab.url} side="left" disabled={addressFocused}>
            <Input
              data-slot="cloud-browser-address"
              aria-label={t("workspaces.preview.addressAria")}
              type="text"
              inputMode="url"
              value={address}
              readOnly={!usable}
              onFocus={(event) => {
                setAddressFocused(true);
                event.currentTarget.select();
              }}
              onBlur={() => setAddressFocused(false)}
              onKeyDown={(event) => {
                if (isImeKeyboardEvent(event) || event.key !== "Escape") return;
                event.preventDefault();
                setAddress(tab.url);
                event.currentTarget.blur();
              }}
              onChange={(event) => setAddress(event.target.value)}
              placeholder={t("workspaces.preview.addressPlaceholder")}
              className="block h-full w-full min-w-0 truncate rounded-none border-0 bg-transparent p-0 type-meta focus-visible:shadow-none text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
            />
          </OverflowTooltip>
          {live && state?.stills ? (
            <Badge variant="outline" data-slot="cloud-browser-stills">
              {cloudText(t, "stillsMode")}
            </Badge>
          ) : null}
          <PageBadges cloud isPrivate={tab.isEphemeral} />
          <BareIconButton
            size="sm"
            className="size-6 shrink-0 rounded-full"
            aria-label={t("workspaces.preview.reloadSiteAria")}
            title=""
            disabled={!usable}
            onClick={() => act("reload")}
          >
            <RefreshIcon aria-hidden size={13} />
          </BareIconButton>
        </form>
        {hasImported ? null : <BrowserImportButton />}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <BareIconButton aria-label={t("common.actions.more")} title="">
              <MoreHorizontalIcon aria-hidden size={15} />
            </BareIconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" mobilePresentation="anchored" className="w-max min-w-[180px] p-1">
            {menuCommands.map(({ id, label, enabled, separatorBefore }) => {
              const Icon = menuIcons[id];
              return (
                <Fragment key={id}>
                  {separatorBefore ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuItem disabled={!enabled} onSelect={() => runMenuCommand(id)}>
                    <Icon aria-hidden size={15} />
                    {label}
                  </DropdownMenuItem>
                </Fragment>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {problem && !controlled ? (
        <WorkbenchError layout="compact" className="shrink-0 border-b border-[var(--border-1)] px-3 py-1.5" message={problem} />
      ) : null}
      {recentDownloads.map((file) => (
        <DownloadNotice key={file.completed!.key} download={file} onDismiss={dismissDownload} />
      ))}
      {download ? <DownloadNotice download={download} onDismiss={dismissDownload} /> : null}

      <div
        className={`remote-tab-group min-h-0 flex-1 overflow-hidden bg-[var(--surface-quiet)]${owned ? " controlled" : ""}`}
        data-slot="cloud-browser-stage"
      >
        <div ref={stage} className="remote-tab-place" />
        {visible && controlledBy === "agent" && !state?.taking && tab.ownerKind === "agent" && tab.threadId ? (
          <BrowserAgentHeading key={JSON.stringify([contextId, tab.tabId, tab.threadId])} tab={tab} badge={activeAgentBadge} />
        ) : null}
        {state ? <ConnectionNotice state={state} page={pageName(tab)} connect={(resume) => void view.current?.connect(resume)} /> : null}
        {controlled ? (
          <BrowserControlPill
            tab={tab}
            busy={handingBack || Boolean(state?.taking)}
            problem={problem}
            places={browser.controlBarPlaces}
            dismissProblem={() => {
              setError(undefined);
              setHandedBack(null);
            }}
            takeOver={takeOver}
            handBack={handBack}
            end={() => act("end")}
          />
        ) : null}
      </div>
    </aside>
  );
}

function BrowserAgentHeading({ tab, badge }: {
  readonly tab: CloudBrowserTab;
  readonly badge: BrowserTabAgentBadge | null;
}) {
  const browser = useService(ICloudBrowser);
  const [resolvedTitle, setResolvedTitle] = useState("");
  const [model, setModel] = useState("");
  const threadId = tab.threadId;
  const cachedTitle = threadId ? browser.peekTabThreadTitle?.(threadId)?.trim() : undefined;
  const title = cachedTitle || resolvedTitle;

  // Match the browser orb's owning Thread. An untitled subtask may still have a named root task.
  useEffect(() => {
    if (!threadId || cachedTitle) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function readTitle(id: string) {
      const name = await browser.readTabThreadTitle?.(id).catch(() => undefined);
      if (signal.aborted) return;
      const result = name?.trim() || (await browser.readTabTask(tab, signal)).title?.trim();
      if (!signal.aborted && result) setResolvedTitle(result);
    }
    void readTitle(threadId).catch(() => {});
    return () => controller.abort();
  }, [browser, cachedTitle, tab.cloudContextId, tab.tabId, threadId]);

  useEffect(() => {
    if (!threadId) return;
    let disposed = false;
    void browser.readTabRunModel?.(threadId).then((run) => {
      if (disposed || !run) return;
      const name = run.model?.trim() || run.reportedModel?.trim();
      if (name) setModel(formatVersionedModelLabel(name, name, run.reportedModel));
    }).catch(() => {});
    return () => { disposed = true; };
  }, [browser, threadId]);

  if (!title && !badge && !model) return null;
  return (
    <div className="browser-agent-heading pointer-events-none absolute inset-x-3 top-0 overflow-hidden">
      <div className="min-w-0 max-w-full items-center gap-3">
        {badge ? (
          <div className="relative grid size-10 shrink-0 place-items-center rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--background-fronted)]">
            <img alt="" src={badge.iconUrl} className="size-6 object-contain" />
            <span className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-[var(--surface-quiet)] bg-[var(--brand-primary)]" />
          </div>
        ) : null}
        <div className="min-w-0">
          {title ? <div className="truncate type-title text-[var(--text-primary)]">{title}</div> : null}
          {badge || model ? (
            <div className="flex items-center gap-2 type-meta text-[var(--text-secondary)]">
              {badge ? <span className="truncate">{badge.displayName}</span> : null}
              {badge && model ? <span className="h-3.5 shrink-0 border-l border-[var(--border-1)]" /> : null}
              {model ? <ModelLabel className="truncate text-[var(--text-tertiary)]" label={model} /> : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
