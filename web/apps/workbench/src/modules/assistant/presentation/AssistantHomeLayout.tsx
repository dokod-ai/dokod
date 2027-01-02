import "./assistantHomeShell.css";
import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { useSnapshot } from "valtio";
import { dokoAppearance } from "../domain/assistant-avatar/flowAppearance";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import {
  TooltipOncePerVisitProvider,
  createTooltipOncePerVisitScope,
} from "@dokod/ui-system/components/tooltip";
import { CollapseLinedIcon, FileTextIcon, Layers2LinedIcon, MessageCenterIcon, TaskIcon } from "@dokod/ui-system/icons";
import { DokoSettingsIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { onBootLoaderFinished } from "../../../host/bootLoader";
import { COMPANION_OPEN_DURATION_MS } from "../../../shared/companionLayoutGeometry";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { preloadTaskDetailDrawers } from "./WorkbenchTaskDetailDrawersGate";
import { preloadInboxItemDetailDrawer } from "./InboxItemDetailDrawerGate";
import { notifyLayoutWidthSnap, runWithTranscriptLayoutLock } from "../../../shared/chat/layoutScrollLock";
import { beginSplitTransition, type SplitTransitionHandle } from "../../../shared/splitTransition";
import { useNeedsYouTasks } from "../../../shared/needsYouTasks";
import { PaneVisibilityProvider, usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import { useWorkbenchDetailTrack, useWorkbenchRightInspector, useWorkbenchShell } from "../../workbench-shell/presentation";
import { NavigationSession } from "../../agent/presentation/WorkbenchNavigationSession";
import type { AssistantSettingsSection } from "../contract";
import type { HomeTasksTabSummaryValues } from "../domain/homeTasksProjection";
import { ASSISTANT_DISPLAY_NAME } from "../domain/assistantIdentity";
import {
  PendingPersonaAvatar,
  type AssistantWorkActivity,
} from "./AssistantAvatar";
import { AssistantRailHandle, AssistantTasksCountBadge } from "./AssistantRailHandle";
import { useLinkedTaskHighlight } from "./useLinkedTaskHighlight";
import { useAssistantRailTabDrag } from "./useAssistantRailTabDrag";
import {
  computeInterruptedFlipStartX,
  resolveDockedRailClosingPhase,
  resolveRightRailFlipPlan,
  scheduleDeferredVisibilitySync,
} from "../domain/rightRailCollapseState";
import {
  ASSISTANT_HOME_LAYOUT_STORAGE_KEY,
  ASSISTANT_RAIL_DOCK_MIN_COLUMN_WIDTH,
  readAssistantPanelTab,
  readAssistantPanelTabOrder,
  readRawAssistantLayoutPreferences,
  resolveRightRailTabSliderIndex,
  resolveRightRailVisibleTabs,
  writeAssistantPanelTab,
  writeAssistantPanelTabOrder,
  type AssistantPanelTabOrder,
  type AssistantRail,
  type StoredAssistantLayoutPreferences,
} from "../domain/rightRailTabOrder";

export {
  readAssistantPanelTab,
  readAssistantPanelTabOrder,
  writeAssistantPanelTab,
  writeAssistantPanelTabOrder,
  type AssistantPanelTabOrder,
  type AssistantRail,
};

const PANEL_MIN_WIDTH = 300;
const PANEL_MAX_WIDTH = 480;
const DEFAULT_PANEL_WIDTH = 360;
const CONVERSATION_MIN_WIDTH = 440;
export { ASSISTANT_RAIL_DOCK_MIN_COLUMN_WIDTH };
const SPLIT_DRAWER_MAIN_MIN_WIDTH = 440;
const STORAGE_KEY = ASSISTANT_HOME_LAYOUT_STORAGE_KEY;

function responsiveDefaultPanelWidth(viewportWidth: number): number {
  if (viewportWidth <= 0) return DEFAULT_PANEL_WIDTH;
  if (viewportWidth <= 1280) return 320;
  if (viewportWidth <= 1366) return 340;
  if (viewportWidth <= 1679) return 360;
  return 380;
}

export type HomeTasksTabSummary = HomeTasksTabSummaryValues;

const EMPTY_TASKS_SUMMARY: HomeTasksTabSummary = {
  runningCount: 0,
  waitingCount: 0,
  waitingThreadId: null,
  unreadDoneCount: 0,
};

export function formatTabBadgeCount(count: number): string {
  return count > 99 ? "99+" : String(count);
}

function readPanelCustomWidth(): number | null {
  const saved = readRawAssistantLayoutPreferences();
  const rawWidth = saved?.panelWidth;
  if (
    saved?.panelCustomWidth === true &&
    typeof rawWidth === "number" &&
    Number.isFinite(rawWidth)
  ) {
    return Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, Math.round(rawWidth)));
  }
  return null;
}

function writePanelCustomWidth(width: number) {
  try {
    const saved = readRawAssistantLayoutPreferences() ?? {};
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...saved,
        panelWidth: Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, Math.round(width))),
        panelCustomWidth: true,
      }),
    );
  } catch {
    // Keep the current view usable if storage is blocked.
  }
}

function clearPanelCustomWidth() {
  try {
    const saved = readRawAssistantLayoutPreferences();
    if (!saved) return;
    const next: StoredAssistantLayoutPreferences = { ...saved };
    delete next.panelWidth;
    delete next.panelCustomWidth;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Keep the current view usable if storage is blocked.
  }
}

function railGeometry(available: number, minWidth: number, maxWidth: number, targetWidth: number) {
  const fits = available >= minWidth;
  const boundedMax = Math.min(maxWidth, available);
  const width = fits ? Math.min(Math.max(minWidth, targetWidth), boundedMax) : 0;
  return { fits, width, track: width };
}

function readActiveTranslateX(element: HTMLElement): number {
  if (typeof window === "undefined" || typeof DOMMatrixReadOnly === "undefined") {
    return 0;
  }
  const raw = window.getComputedStyle(element).transform;
  if (!raw || raw === "none") return 0;
  const parsed = new DOMMatrixReadOnly(raw).m41;
  return Number.isFinite(parsed) ? parsed : 0;
}

const AssistantPanelHeaderContext = createContext<{
  readonly actionsHost: HTMLDivElement | null;
  readonly getActiveConversationViewport: () => HTMLElement | null;
  readonly isConversationInteractive: () => boolean;
  readonly isTaskVisibleInConversation: (threadId: string) => boolean;
  readonly getActiveTab: () => AssistantRail;
  readonly getPanelVisible: () => boolean;
} | null>(null);

const AssistantPanelActiveTabContext = createContext<AssistantRail | null>(null);
const AssistantPanelVisibleContext = createContext<boolean>(true);
const AssistantConversationInteractiveContext = createContext<boolean>(true);

export function useAssistantPanelHeaderContext() {
  return useContext(AssistantPanelHeaderContext);
}

export function useAssistantPanelActiveTab() {
  return useContext(AssistantPanelActiveTabContext);
}

export function useAssistantPanelVisible() {
  return useContext(AssistantPanelVisibleContext);
}

export function useAssistantConversationInteractive() {
  return useContext(AssistantConversationInteractiveContext);
}

export function AssistantPanelHeaderActions({
  tab,
  children,
}: {
  tab: AssistantRail;
  children: ReactNode;
}) {
  const ctx = useContext(AssistantPanelHeaderContext);
  const activeTab = useContext(AssistantPanelActiveTabContext);
  if (!ctx || activeTab !== tab || !ctx.actionsHost) return null;
  return createPortal(children, ctx.actionsHost);
}

export interface AssistantHomeTabControl {
  getTab(): AssistantRail;
  setTab(tab: AssistantRail): void;
}

export interface AssistantRailAvatarProps {
  readonly renderButton: (activity: AssistantWorkActivity, avatar: ReactNode) => ReactNode;
  readonly visible: boolean;
  readonly ariaLabel: string;
  /** The pointer is on the button that opens doko's settings. */
  readonly settingsPointed: boolean;
}

export function AssistantHomeLayout({
  inbox,
  tasks,
  outputs,
  mattersEnabled = false,
  railDrivers,
  activeTab,
  defaultActiveTab = "tasks",
  activeTabControlRef,
  onActiveTabChange,
  tasksSummary = EMPTY_TASKS_SUMMARY,
  inboxUnreadCount = 0,
  renderInboxUnreadBadge,
  renderTasksTabBadge,
  renderProfileAvatar,
  profileAccessory,
  assistantName,
  onOpenSettings,
  onPreloadSettings,
  onPreloadOutputs,
  settingsAttention = false,
  conversationHeader,
  children,
  loading = false,
  hideRightRail = false,
  sidebarOpen = false,
  sidebarCovers = false,
  overlay = null,
  onOverlayChange,
  onPanelVisibleChange,
}: {
  inbox: ReactNode;
  tasks?: ReactNode;
  outputs?: ReactNode;
  mattersEnabled?: boolean;
  railDrivers?: ReactNode;
  activeTab?: AssistantRail;
  defaultActiveTab?: AssistantRail | (() => AssistantRail);
  activeTabControlRef?: Ref<AssistantHomeTabControl | null>;
  onActiveTabChange?(tab: AssistantRail): void;
  tasksSummary?: HomeTasksTabSummary;
  inboxUnreadCount?: number;
  renderInboxUnreadBadge?: (variant: "pill" | "overlay") => ReactNode;
  renderTasksTabBadge?: (fallback: ReactNode, variant: "pill" | "overlay") => ReactNode;
  renderProfileAvatar?: (input: AssistantRailAvatarProps) => ReactNode;
  profileAccessory?: ReactNode;
  assistantName?: string;
  onOpenSettings?(section?: AssistantSettingsSection): void;
  onPreloadSettings?(): void;
  onPreloadOutputs?(): void;
  settingsAttention?: boolean;
  conversationHeader?: ReactNode;
  children: ReactNode;
  loading?: boolean;
  hideRightRail?: boolean;
  /** The companion sidebar sits beside the conversation and takes the place of the rail. */
  sidebarOpen?: boolean;
  /** The companion sidebar floats over the rail, which keeps its place. */
  sidebarCovers?: boolean;
  overlay?: AssistantRail | null;
  onOverlayChange?(overlay: AssistantRail | null): void;
  onPanelVisibleChange?(visible: boolean): void;
}) {
  const { t } = useDokodI18n();
  const {
    hideCompanionRail,
    pendingCompanionRailExpand,
    consumeCompanionRailExpand,
  } = useContext(NavigationSession);
  const rightRailHidden = hideRightRail || Boolean(hideCompanionRail);
  const [signInExpandReleased, setSignInExpandReleased] = useState(false);
  const signInExpandHold =
    !signInExpandReleased &&
    Boolean(pendingCompanionRailExpand) &&
    !rightRailHidden &&
    !prefersReducedMotion();
  const {
    workbenchWidth,
    workbenchColumnWidth,
    toggleRightInspector,
    setRightInspectorOpen,
    setRightRailDocked,
    detailDrawerPinned,
    syncHomeRailChrome,
    syncLiveHomeRailWidth,
    registerAssistantPageElement,
  } = useWorkbenchShell();
  const rightInspectorOpen = useWorkbenchRightInspector();
  const { activeDetailDrawerWidth } = useWorkbenchDetailTrack();
  const railLabels: Record<AssistantRail, string> = {
    tasks: mattersEnabled ? t("assistant.matters.tabTitle") : t("assistant.tasksRail.title"),
    inbox: t("assistant.layout.inboxRail"),
    outputs: t("assistant.layout.outputsRail"),
  };
  const id = useId();
  const layout = useRef<HTMLDivElement>(null);
  useLinkedTaskHighlight(layout);
  const tasksPaneRef = useRef<HTMLElement>(null);
  const conversationRef = useRef<HTMLElement>(null);
  const overlayPanel = useRef<HTMLElement>(null);
  const triggers = useRef<Partial<Record<AssistantRail, HTMLButtonElement | null>>>({});
  const [fallbackWidth, setFallbackWidth] = useState(0);
  const [customPanelWidth, setCustomPanelWidth] = useState<number | null>(readPanelCustomWidth);
  const [resizing, setResizing] = useState(false);
  const [tabOrder, setTabOrder] = useState<AssistantPanelTabOrder>(() =>
    readAssistantPanelTabOrder(),
  );
  const [layoutReady, setLayoutReady] = useState(false);
  const liveDragWidthRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const draggingRef = useRef(false);

  const usesShellColumnWidth = !sidebarOpen && workbenchColumnWidth > 0;
  useLayoutEffect(() => {
    if (usesShellColumnWidth) return;
    const element = layout.current;
    if (!element) return;
    let previous = -1;
    const measure = () => {
      const next = element.clientWidth;
      if (next === previous) return;
      previous = next;
      setFallbackWidth(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [usesShellColumnWidth]);

  const width = usesShellColumnWidth ? workbenchColumnWidth : fallbackWidth;
  const widthRef = useRef(width);
  widthRef.current = width;
  const viewportWidth = workbenchWidth > 0 ? workbenchWidth : width;

  useEffect(() => {
    if (width <= 0 || layoutReady) return;
    const frame = window.requestAnimationFrame(() => setLayoutReady(true));
    return () => window.cancelAnimationFrame(frame);
  }, [layoutReady, width]);

  const [uncontrolledTab, setUncontrolledTab] = useState<AssistantRail>(defaultActiveTab);
  const resolvedActiveTab = activeTab ?? uncontrolledTab;
  const resolvedActiveTabRef = useRef(resolvedActiveTab);
  resolvedActiveTabRef.current = resolvedActiveTab;
  const commitActiveTab = useCallback(
    (nextTab: AssistantRail) => {
      if (activeTab === undefined) {
        setUncontrolledTab(nextTab);
      }
      onActiveTabChange?.(nextTab);
    },
    [activeTab, onActiveTabChange],
  );
  useImperativeHandle(
    activeTabControlRef,
    () => ({
      getTab: () => resolvedActiveTabRef.current,
      setTab: (nextTab: AssistantRail) => {
        if (activeTab === undefined) {
          setUncontrolledTab(nextTab);
        }
        onActiveTabChange?.(nextTab);
      },
    }),
    [activeTab, onActiveTabChange],
  );

  const hasTasks = tasks !== undefined;
  const hasOutputs = outputs !== undefined;
  const visibleTabs = useMemo<readonly AssistantRail[]>(
    () =>
      hasTasks
        ? resolveRightRailVisibleTabs(tabOrder, hasOutputs)
        : hasOutputs
          ? (["inbox", "outputs"] as const)
          : (["inbox"] as const),
    [hasOutputs, hasTasks, tabOrder],
  );
  const effectiveTab: AssistantRail =
    resolvedActiveTab === "outputs" && !hasOutputs
      ? hasTasks
        ? tabOrder[0]
        : "inbox"
      : resolvedActiveTab === "tasks" && !hasTasks
        ? "inbox"
        : resolvedActiveTab;
  const [visitedOutputs, setVisitedOutputs] = useState(false);
  if (effectiveTab === "outputs" && !visitedOutputs) setVisitedOutputs(true);
  const effectiveTabRef = useRef(effectiveTab);
  effectiveTabRef.current = effectiveTab;
  const getActiveTab = useCallback(() => effectiveTabRef.current, []);
  const activeTabIndex = hasTasks
    ? resolveRightRailTabSliderIndex(tabOrder, effectiveTab, hasOutputs)
    : effectiveTab === "outputs" && hasOutputs
      ? 1
      : 0;
  const pillTabTitles: Record<AssistantRail, string> = {
    tasks: mattersEnabled ? t("assistant.matters.tabTitle") : t("assistant.tasksRail.title"),
    inbox: t("assistant.inbox.title"),
    outputs: t("assistant.outputsRail.title"),
  };
  const pillBarAriaLabel = visibleTabs.map((tab) => pillTabTitles[tab]).join(" / ");

  const {
    pillBarRef,
    pillTabRefs,
    pillSliderRef,
    draggingTab,
    handlePillTabClick,
    handlePillTabKeyDown,
    handlePillTabPointerDown,
    handlePillBarPointerMove,
    handlePillBarPointerEnd,
  } = useAssistantRailTabDrag({
    tabOrder,
    setTabOrder,
    effectiveTab,
    hasOutputs,
    loading,
    commitActiveTab,
  });
  const rightAvailable = Math.max(0, width - CONVERSATION_MIN_WIDTH);
  const panelMaxWidth = Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, rightAvailable));
  const defaultPanelWidth = responsiveDefaultPanelWidth(viewportWidth);
  const targetPanelWidth = customPanelWidth ?? defaultPanelWidth;
  const dockedGeometry = railGeometry(rightAvailable, PANEL_MIN_WIDTH, PANEL_MAX_WIDTH, targetPanelWidth);
  const canDockRight = !rightRailHidden && !sidebarOpen && dockedGeometry.fits;
  const detailRightAvailable = Math.max(0, width - SPLIT_DRAWER_MAIN_MIN_WIDTH);
  const pinnedDetailTrack =
    !sidebarOpen &&
    detailDrawerPinned &&
    activeDetailDrawerWidth > 0 &&
    detailRightAvailable > 0
      ? Math.min(activeDetailDrawerWidth, detailRightAvailable)
      : 0;
  const isDetailDrawerSplit = pinnedDetailTrack > 0;
  const effectiveRightInspectorOpen = rightInspectorOpen && !signInExpandHold;
  const baseRight =
    !canDockRight || !effectiveRightInspectorOpen
      ? { fits: false, width: 0, track: 0 }
      : dockedGeometry;
  const right = isDetailDrawerSplit
    ? { fits: true, width: pinnedDetailTrack, track: pinnedDetailTrack }
    : baseRight;
  const panelRenderWidth = dockedGeometry.fits ? dockedGeometry.width : defaultPanelWidth;
  const activeOverlay =
    !rightRailHidden &&
    !sidebarOpen &&
    overlay &&
    (overlay !== "outputs" || hasOutputs) &&
    !dockedGeometry.fits
      ? overlay
      : null;
  const prevTrackRef = useRef(right.track);
  const prevDetailSplitRef = useRef(isDetailDrawerSplit);
  const splitMotionPhaseRef = useRef<"open" | "close">("open");
  if (
    right.track !== prevTrackRef.current ||
    isDetailDrawerSplit !== prevDetailSplitRef.current
  ) {
    const closingRail = right.track === 0 && prevTrackRef.current > 0;
    const closingDrawer = prevDetailSplitRef.current && !isDetailDrawerSplit;
    splitMotionPhaseRef.current = closingRail || closingDrawer ? "close" : "open";
    prevTrackRef.current = right.track;
    prevDetailSplitRef.current = isDetailDrawerSplit;
  }
  const splitMotionPhase = splitMotionPhaseRef.current;

  useLayoutEffect(() => {
    if (activeOverlay) overlayPanel.current?.focus({ preventScroll: true });
    else if (overlay) onOverlayChange?.(null);
  }, [activeOverlay, overlay, onOverlayChange]);

  function closeOverlay() {
    if (!activeOverlay) return;
    onOverlayChange?.(null);
    triggers.current[activeOverlay]?.focus({ preventScroll: true });
  }

  const tasksActiveCount = tasksSummary.runningCount + tasksSummary.waitingCount;
  const { count: needsYouCount } = useNeedsYouTasks();
  const tasksHasWaiting = needsYouCount > 0;
  const tasksHasUnreadDone = tasksSummary.unreadDoneCount > 0;
  const tasksTabBadgeCount =
    tasksActiveCount > 0
      ? tasksActiveCount
      : tasksHasUnreadDone
        ? tasksSummary.unreadDoneCount
        : 0;
  const tasksSummaryBadge =
    tasksTabBadgeCount > 0 ? (
      <span
        className={`dokod-muse-tab-badge${
          tasksHasWaiting
            ? ` is-waiting${tasksHasUnreadDone ? " has-unread-dot" : ""}`
            : " is-unread"
        }`}
        aria-hidden="true"
      >
        <RollingNumber value={tasksTabBadgeCount} format={formatTabBadgeCount} />
      </span>
    ) : null;
  const showInboxTabBadge = effectiveTab !== "inbox" && inboxUnreadCount > 0;

  function renderOverlayTrigger(rail: AssistantRail, label: string, icon: ReactNode) {
    const expanded = activeOverlay !== null && effectiveTab === rail;
    const preload = () => {
      if (rail === "tasks") preloadTaskDetailDrawers();
      else if (rail === "inbox") void preloadInboxItemDetailDrawer().catch(() => undefined);
      else onPreloadOutputs?.();
    };
    const tasksBadge = rail === "tasks" && !expanded ? (
      <AssistantTasksCountBadge
        count={tasksActiveCount}
        needsYou={tasksHasWaiting}
        unreadDoneCount={tasksSummary.unreadDoneCount}
      />
    ) : null;
    return (
      <Button
        ref={(element) => {
          triggers.current[rail] = element;
        }}
        className={`dokod-assistant-overlay-trigger--${rail}`}
        type="button"
        size="sm"
        variant="ghost"
        disabled={loading}
        aria-label={t(expanded ? "assistant.layout.collapseRail" : "assistant.layout.expandRail", { label: railLabels[rail] })}
        aria-controls={`${id}-panel`}
        aria-expanded={expanded}
        onPointerEnter={preload}
        onFocus={preload}
        onClick={() => {
          if (expanded) {
            closeOverlay();
            return;
          }
          commitActiveTab(rail);
          onOverlayChange?.(rail);
        }}
      >
        {icon}
        {label}
        {rail === "inbox" && !expanded ? (
          renderInboxUnreadBadge ? (
            renderInboxUnreadBadge("overlay")
          ) : inboxUnreadCount > 0 ? (
            <AssistantTasksCountBadge count={inboxUnreadCount} tone="neutral" />
          ) : null
        ) : null}
        {tasksBadge && mattersEnabled && renderTasksTabBadge
          ? renderTasksTabBadge(tasksBadge, "overlay")
          : tasksBadge}
      </Button>
    );
  }

  const parentVisible = usePaneVisibility();
  // When transitioning from signed-out to signed-in, start the docked right rail
  // collapsed on Frame 0/1 (matching the signed-out geometry) and release it on
  // the next frame once layoutReady and any boot overlay are clear so it plays
  // the exact same expand transition (FLIP glide + pane slide + divider fade)
  // as toggling the sidebar open normally.
  useEffect(() => {
    if (!pendingCompanionRailExpand) {
      setSignInExpandReleased(false);
      return;
    }
    if (prefersReducedMotion() || !parentVisible) {
      consumeCompanionRailExpand?.();
      return;
    }
    if (loading || rightRailHidden || !layoutReady || signInExpandReleased) return;
    let cancelled = false;
    let frameId = 0;
    const stopBootWait = onBootLoaderFinished(() => {
      if (cancelled) return;
      frameId = window.requestAnimationFrame(() => {
        if (cancelled) return;
        setSignInExpandReleased(true);
        consumeCompanionRailExpand?.();
      });
    });
    return () => {
      cancelled = true;
      stopBootWait();
      if (frameId) window.cancelAnimationFrame(frameId);
    };
  }, [
    consumeCompanionRailExpand,
    layoutReady,
    loading,
    parentVisible,
    pendingCompanionRailExpand,
    rightRailHidden,
    signInExpandReleased,
  ]);
  // Keep right-rail chrome synced immediately on `parentVisible`, while deferring
  // Tasks/Inbox store resync until after the incoming Home frame paints so returning
  // to Assistant never reconciles 160+ task cards synchronously inside the click handler.
  const [deferredRailVisible, setDeferredRailVisible] = useState(parentVisible);
  useEffect(() => {
    if (deferredRailVisible === parentVisible) return;
    const rafId = window.requestAnimationFrame(() => {
      startTransition(() => {
        setDeferredRailVisible(parentVisible);
      });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [deferredRailVisible, parentVisible]);
  const overlayOpen = activeOverlay !== null;
  const conversationInteractive = !overlayOpen;
  const conversationInteractiveRef = useRef(conversationInteractive);
  conversationInteractiveRef.current = conversationInteractive;
  const isConversationInteractive = useCallback(() => conversationInteractiveRef.current, []);
  const panelVisible = ((baseRight.fits && !isDetailDrawerSplit) || overlayOpen) && !sidebarCovers;
  // The rail leaves the tab order only once the sidebar over it has come to rest: that restyles
  // every card, which the first frame must not wait for.
  const [railCovered, setRailCovered] = useState(sidebarCovers);
  useEffect(() => {
    if (!sidebarCovers || prefersReducedMotion()) {
      setRailCovered(sidebarCovers);
      return;
    }
    const timer = window.setTimeout(() => setRailCovered(true), COMPANION_OPEN_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [sidebarCovers]);
  const panelVisibleRef = useRef(panelVisible);
  panelVisibleRef.current = panelVisible;
  const getPanelVisible = useCallback(() => panelVisibleRef.current, []);
  const [deferredPanelVisible, setDeferredPanelVisible] = useState(panelVisible);
  // Keep right-rail visibility context synced after Frame 1 paints for BOTH
  // collapse and expand so collapsing never synchronously re-renders HomeTasksPanel
  // inside the click commit, while `inert` + `panelVisibleRef` disable interaction immediately.
  const effectivePanelVisible = deferredPanelVisible;
  const [settingsPointed, setSettingsPointed] = useState(false);
  const settingsAction = useRef<HTMLButtonElement>(null);
  const avatarAction = useRef<HTMLButtonElement>(null);
  const { together: playing } = useSnapshot(dokoAppearance);
  // The dialog may restore focus before or after the play switch commits.
  // While the cat is away keep one visible keyboard target for its settings.
  useLayoutEffect(() => {
    if (playing && avatarAction.current === document.activeElement) {
      settingsAction.current?.focus({ preventScroll: true });
    }
  }, [playing]);
  const renderAvatarButton = useCallback((assistantActivity: AssistantWorkActivity, avatar: ReactNode) => (
    <div
      className="dokod-muse-avatar-wrap"
      data-activity={assistantActivity}
    >
      <button
        type="button"
        ref={avatarAction}
        className="dokod-muse-avatar-btn"
        tabIndex={playing ? -1 : undefined}
        disabled={!onOpenSettings}
        aria-label={t("assistant.settings.tabsAria")}
        onMouseEnter={onPreloadSettings}
        onFocus={event => {
          if (event.target !== event.currentTarget) return;
          if (dokoAppearance.together && settingsAction.current) {
            settingsAction.current.focus({ preventScroll: true });
          } else {
            onPreloadSettings?.();
          }
        }}
        onPointerDown={() => {
          if (!dokoAppearance.together) onPreloadSettings?.();
        }}
        onClick={() => {
          if (dokoAppearance.together) {
            dokoAppearance.together = false;
            return;
          }
          onOpenSettings?.("general");
        }}
      >
        {avatar}
      </button>
    </div>
  ), [onOpenSettings, onPreloadSettings, playing, t]);
  const [tooltipVisitScope] = useState(createTooltipOncePerVisitScope);
  useEffect(() => {
    tooltipVisitScope.reset();
  }, [effectiveTab, panelVisible, tooltipVisitScope]);

  const handleTasksPanePointerLeave = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (
        event.relatedTarget instanceof Element &&
        event.relatedTarget.closest('[data-slot="tooltip-content"]')
      ) {
        return;
      }
      tooltipVisitScope.reset();
    },
    [tooltipVisitScope],
  );

  const rightRailLineVisible = parentVisible && baseRight.fits;
  const rightRailDocked = parentVisible && width > 0 ? baseRight.fits : null;
  const [workbenchColumn, setWorkbenchColumn] = useState<HTMLElement | null>(null);
  const committedTrackRef = useRef<number | null>(null);
  const committedDetailSplitRef = useRef(isDetailDrawerSplit);
  const activeFlipAnimationsRef = useRef<
    Array<{ readonly element: HTMLElement; readonly animation: Animation }>
  >([]);
  const activeFlipTransitionRef = useRef<SplitTransitionHandle | null>(null);
  const cancelActiveFlipAnimations = useCallback(
    (options?: {
      readonly captureCurrentTx?: boolean;
      readonly finishTransition?: boolean;
    }): Map<HTMLElement, number> => {
      const currentOffsets = new Map<HTMLElement, number>();
      const existing = activeFlipAnimationsRef.current;
      if (existing.length > 0) {
        if (options?.captureCurrentTx) {
          for (const entry of existing) {
            if (entry.element.isConnected) {
              currentOffsets.set(entry.element, readActiveTranslateX(entry.element));
            }
          }
        }
        activeFlipAnimationsRef.current = [];
        for (const entry of existing) {
          try {
            entry.animation.cancel();
          } catch {
            // Ignore already-settled animations.
          }
        }
      }
      const handle = activeFlipTransitionRef.current;
      activeFlipTransitionRef.current = null;
      if (handle) {
        if (options?.finishTransition) handle.finish();
        else handle.cancel();
      }
      return currentOffsets;
    },
    [],
  );
  const isDockedRailOpen = parentVisible && baseRight.fits && !isDetailDrawerSplit && !overlayOpen;
  const committedDockedRailOpenRef = useRef(isDockedRailOpen);
  const railClosingActiveRef = useRef(false);
  const [, setRailClosingResetTick] = useState(0);
  const railClosing = resolveDockedRailClosingPhase({
    committedDockedRailOpen: committedDockedRailOpenRef.current,
    isDockedRailOpen,
    railClosingActive: railClosingActiveRef.current,
    parentVisible,
    layoutReady,
    isDetailDrawerSplit,
    overlayOpen,
    resizing,
    reducedMotion: prefersReducedMotion(),
  });
  const finishRailClosing = useCallback(() => {
    if (!railClosingActiveRef.current) return;
    railClosingActiveRef.current = false;
    setRailClosingResetTick((tick) => tick + 1);
  }, []);

  useLayoutEffect(() => {
    committedDockedRailOpenRef.current = isDockedRailOpen;
    railClosingActiveRef.current = railClosing;
    onPanelVisibleChange?.(panelVisible || (railClosing && !isDetailDrawerSplit));
  }, [isDetailDrawerSplit, isDockedRailOpen, onPanelVisibleChange, panelVisible, railClosing]);

  useEffect(() => {
    if (!railClosing) return;
    const timer = window.setTimeout(finishRailClosing, 180);
    return () => window.clearTimeout(timer);
  }, [finishRailClosing, railClosing]);

  useEffect(() => {
    return scheduleDeferredVisibilitySync(deferredPanelVisible, panelVisible, {
      requestFrame: (callback) => window.requestAnimationFrame(callback),
      cancelFrame: (handle) => window.cancelAnimationFrame(handle),
      runTransition: (callback) => startTransition(callback),
      getLatestVisible: () => panelVisibleRef.current,
      applyVisible: (updater) => setDeferredPanelVisible(updater),
    });
  }, [deferredPanelVisible, panelVisible]);

  useEffect(() => {
    startTransition(() => {
      setRightRailDocked(rightRailDocked);
    });
  }, [rightRailDocked, setRightRailDocked]);

  useLayoutEffect(
    () => () => {
      setRightRailDocked(null);
    },
    [setRightRailDocked],
  );

  useLayoutEffect(() => {
    registerAssistantPageElement(layout.current);
    return () => {
      registerAssistantPageElement(null);
    };
  }, [registerAssistantPageElement]);

  useLayoutEffect(() => {
    if (!resizing && !draggingRef.current) {
      layout.current?.style.setProperty("--assistant-panel-width", `${panelRenderWidth}px`);
      tasksPaneRef.current?.style.setProperty("--assistant-panel-width", `${panelRenderWidth}px`);
    }
  }, [panelRenderWidth, resizing]);

  // Closing the preview gives the rail its place back, so it is simply there. The marks
  // outlast the first frame: the left rail may return in a follow-up commit, and a
  // transition re-enabled before that frame's styles would still play.
  const previewClosedRef = useRef(false);
  const previousSidebarOpenRef = useRef(sidebarOpen);
  useLayoutEffect(() => {
    const previewClosed = previousSidebarOpenRef.current && !sidebarOpen;
    previousSidebarOpenRef.current = sidebarOpen;
    if (!previewClosed) return;
    previewClosedRef.current = true;
    const stilled = [
      tasksPaneRef.current,
      layout.current
        ?.closest(".dokod-workbench-column")
        ?.querySelector<HTMLElement>(":scope > .dokod-right-rail-divider"),
    ];
    for (const element of stilled) {
      if (element) element.style.transition = "none";
    }
    const release = () => {
      previewClosedRef.current = false;
      for (const element of stilled) {
        if (element) element.style.transition = "";
      }
    };
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(release);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      release();
    };
  }, [sidebarOpen]);

  useLayoutEffect(() => {
    const layoutEl = layout.current;
    const column = layoutEl?.closest<HTMLElement>(".dokod-workbench-column") ?? null;
    setWorkbenchColumn((prev) => (prev === column ? prev : column));
    // The drag frame owns the live track and chrome until release. Reapplying
    // the saved width here can undo the first frame when resizing turns on.
    if (resizing && isDockedRailOpen) return;
    const nextTrack = right.track;
    const prevTrack = committedTrackRef.current;
    const wasDetailDrawerSplit = committedDetailSplitRef.current;
    committedDetailSplitRef.current = isDetailDrawerSplit;
    const trackChanged =
      parentVisible &&
      layoutEl !== null &&
      prevTrack !== null &&
      prevTrack !== nextTrack;
    const commitTrackAndChrome = () => {
      if (layoutEl) {
        const pageTrack = `${nextTrack}px`;
        if (layoutEl.style.getPropertyValue("--assistant-panel-track") !== pageTrack) {
          layoutEl.style.setProperty("--assistant-panel-track", pageTrack);
        }
      }
      committedTrackRef.current = nextTrack;
      syncHomeRailChrome({
        layoutReady,
        splitPhase: splitMotionPhase,
        parentVisible,
        rightPaneTrack: parentVisible ? nextTrack : null,
        rightRailOpen: rightRailLineVisible,
        rightRailTrack: rightRailLineVisible ? baseRight.track : 0,
        detailDrawerSplit: parentVisible && isDetailDrawerSplit,
        detailDrawerTrack: parentVisible && isDetailDrawerSplit ? pinnedDetailTrack : null,
      });
    };
    const convEl = conversationRef.current;
    const activePane =
      convEl?.querySelector<HTMLElement>(
        ':scope > .dokod-assistant-router-pane:not([data-pane-hidden="true"])',
      ) ?? convEl;
    const chatColumn = activePane?.querySelector<HTMLElement>(
      ":scope > .chat-viewport > .chat-column",
    );
    const chatEditor = activePane?.querySelector<HTMLElement>(
      ":scope > .chat-dock > .chat-editor",
    );
    // The composer shares the column's width rule and shows its true on-screen left edge
    // even mid-glide, so it stands in for the whole reading area.
    const readingEl = chatEditor ?? chatColumn;
    const prevReading =
      trackChanged && !previewClosedRef.current ? readingEl?.getBoundingClientRect() : undefined;
    if (trackChanged) {
      runWithTranscriptLayoutLock(layoutEl, commitTrackAndChrome);
      // Panel toggles settle reply heights in this frame; drags and window resizes keep
      // the debounced measurement. A detail split that stays open only changes width when
      // its drag is released.
      if (
        !resizing &&
        !draggingRef.current &&
        !(wasDetailDrawerSplit && isDetailDrawerSplit) &&
        document.documentElement.dataset.windowResizing !== "true"
      ) {
        notifyLayoutWidthSnap(layoutEl);
      }
    } else {
      commitTrackAndChrome();
    }

    const flipPlan =
      trackChanged && prevTrack !== null && !previewClosedRef.current
        ? resolveRightRailFlipPlan({
            prevTrack,
            nextTrack,
            parentVisible,
            layoutReady,
            resizing,
            dragging: draggingRef.current,
            isDetailDrawerSplit,
            wasDetailDrawerSplit,
            overlayOpen,
            reducedMotion: prefersReducedMotion(),
            windowResizing:
              typeof document !== "undefined" &&
              document.documentElement.dataset.windowResizing === "true",
          })
        : null;

    if (!flipPlan) {
      if (
        activeFlipAnimationsRef.current.length > 0 &&
        (resizing ||
          draggingRef.current ||
          !parentVisible ||
          overlayOpen ||
          isDetailDrawerSplit ||
          trackChanged)
      ) {
        cancelActiveFlipAnimations({ finishTransition: true });
      }
      return;
    }

    const interruptedOffsets = cancelActiveFlipAnimations({
      captureCurrentTx: true,
    });
    const floatingBottomInner = activePane?.querySelector<HTMLElement>(
      ":scope > .chat-floating-bottom > .chat-floating-bottom__inner",
    );
    const topbar = column?.querySelector<HTMLElement>(":scope > .dokod-topbar");
    const topbarPinHubSlot = topbar?.querySelector<HTMLElement>(".dokod-topbar-pin-hub-slot");
    const topbarActions = topbar?.querySelector<HTMLElement>(":scope > .dokod-topbar-actions");

    // The reading width follows its pane, so the glide starts from the old left edge (matching
    // centers would jump it) and, when closing, the right edge is eased separately below.
    const nextReading = readingEl?.getBoundingClientRect();
    const readingDeltaX =
      prevReading && nextReading ? prevReading.left - nextReading.left : flipPlan.centerDeltaX;
    const readingGrowth =
      flipPlan.direction === "close" && prevReading && nextReading
        ? Math.max(0, nextReading.width - prevReading.width)
        : 0;

    const targets: Array<{ readonly element: HTMLElement; readonly deltaX: number }> = [];
    if (topbarPinHubSlot) {
      targets.push({ element: topbarPinHubSlot, deltaX: flipPlan.trackDeltaX });
    }
    if (topbarActions) {
      targets.push({ element: topbarActions, deltaX: flipPlan.trackDeltaX });
    }

    const started: Array<{ readonly element: HTMLElement; readonly animation: Animation }> = [];
    const glide = (element: HTMLElement, from: Keyframe, to: Keyframe) => {
      if (typeof element.animate !== "function") return;
      try {
        const animation = element.animate([from, to], {
          duration: flipPlan.durationMs,
          easing: flipPlan.easing,
          fill: "none",
        });
        started.push({ element, animation });
      } catch {
        // Skip targets if Web Animations API is unavailable in the host environment.
      }
    };
    const glideX = (element: HTMLElement, startX: number) => {
      if (Math.abs(startX) < 1) return;
      glide(
        element,
        { transform: `translate3d(${startX.toFixed(2)}px, 0, 0)` },
        { transform: "translate3d(0, 0, 0)" },
      );
    };
    for (const element of [chatColumn, chatEditor]) {
      if (element) glideX(element, readingDeltaX);
    }
    // Its buttons sit at the right edge, so they start from where that edge was.
    if (floatingBottomInner) glideX(floatingBottomInner, readingDeltaX - readingGrowth);
    for (const target of targets) {
      glideX(
        target.element,
        computeInterruptedFlipStartX(
          target.deltaX,
          interruptedOffsets.get(target.element) ?? 0,
        ),
      );
    }
    if (readingGrowth >= 1) {
      // The transcript lays out once at its final width: a clip eases its right edge out and
      // right-aligned messages slide with that edge. The composer takes its final width at
      // once, under the rail that is still fading out over it.
      if (chatColumn) {
        glide(
          chatColumn,
          { clipPath: `inset(-100vh ${readingGrowth.toFixed(2)}px -100vh -100vw)` },
          { clipPath: "inset(-100vh 0px -100vh -100vw)" },
        );
        const viewportRect = chatColumn.parentElement!.getBoundingClientRect();
        for (const row of chatColumn.querySelectorAll<HTMLElement>(".chat-row.chat-user")) {
          const rect = row.getBoundingClientRect();
          if (rect.bottom > viewportRect.top && rect.top < viewportRect.bottom) {
            glideX(row, -readingGrowth);
          }
        }
      }
    }

    if (started.length > 0) {
      activeFlipAnimationsRef.current = started;
      const splitHandle = beginSplitTransition(flipPlan.durationMs + 30);
      activeFlipTransitionRef.current = splitHandle;
      const finishBatch = (finished: boolean) => {
        if (activeFlipAnimationsRef.current !== started) return;
        activeFlipAnimationsRef.current = [];
        if (activeFlipTransitionRef.current === splitHandle) {
          activeFlipTransitionRef.current = null;
        }
        if (finished) splitHandle.finish();
        else splitHandle.cancel();
      };
      started[0]!.animation.onfinish = () => finishBatch(true);
      started[0]!.animation.oncancel = () => finishBatch(false);
    }
  }, [
    baseRight.track,
    cancelActiveFlipAnimations,
    isDetailDrawerSplit,
    isDockedRailOpen,
    layoutReady,
    overlayOpen,
    parentVisible,
    pinnedDetailTrack,
    resizing,
    right.track,
    rightRailLineVisible,
    splitMotionPhase,
    syncHomeRailChrome,
  ]);

  useLayoutEffect(() => {
    return () => {
      cancelActiveFlipAnimations();
      if (dragRafRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      if (draggingRef.current && typeof document !== "undefined") {
        delete document.documentElement.dataset.resizingPane;
      }
      draggingRef.current = false;
      syncHomeRailChrome(null);
    };
  }, [cancelActiveFlipAnimations, syncHomeRailChrome]);

  const cancelPanelDragFrame = useCallback(() => {
    if (dragRafRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
  }, []);

  const clearPanelDragGuard = useCallback(() => {
    if (draggingRef.current && typeof document !== "undefined") {
      delete document.documentElement.dataset.resizingPane;
    }
    draggingRef.current = false;
  }, []);

  const applyLivePanelWidth = useCallback(
    (nextWidth: number) => {
      const bounded = Math.max(
        PANEL_MIN_WIDTH,
        Math.min(panelMaxWidth, Math.round(nextWidth)),
      );
      const layoutEl = layout.current;
      runWithTranscriptLayoutLock(layoutEl, () => {
        if (layoutEl) {
          layoutEl.style.setProperty("--assistant-panel-track", `${bounded}px`);
          layoutEl.style.setProperty("--assistant-panel-width", `${bounded}px`);
        }
        committedTrackRef.current = bounded;
        const paneEl = tasksPaneRef.current;
        if (paneEl) {
          paneEl.style.setProperty("--assistant-panel-width", `${bounded}px`);
        }
        syncLiveHomeRailWidth(bounded);
      });
    },
    [panelMaxWidth, syncLiveHomeRailWidth],
  );

  const handleRailResizeStart = useCallback(() => {
    cancelActiveFlipAnimations({ finishTransition: true });
    if (!draggingRef.current) {
      draggingRef.current = true;
      if (typeof document !== "undefined") {
        document.documentElement.dataset.resizingPane = "true";
      }
      setResizing(true);
    }
  }, [cancelActiveFlipAnimations]);

  const handleRailResize = useCallback(
    (nextWidth: number) => {
      cancelActiveFlipAnimations({ finishTransition: true });
      if (!draggingRef.current) {
        draggingRef.current = true;
        if (typeof document !== "undefined") {
          document.documentElement.dataset.resizingPane = "true";
        }
        setResizing(true);
      }
      liveDragWidthRef.current = nextWidth;
      if (typeof window === "undefined") {
        applyLivePanelWidth(nextWidth);
        return;
      }
      if (dragRafRef.current !== null) return;
      dragRafRef.current = window.requestAnimationFrame(() => {
        dragRafRef.current = null;
        if (liveDragWidthRef.current !== null) {
          applyLivePanelWidth(liveDragWidthRef.current);
        }
      });
    },
    [applyLivePanelWidth, cancelActiveFlipAnimations],
  );

  const handleRailResizeEnd = useCallback(
    (nextWidth?: number) => {
      cancelPanelDragFrame();
      clearPanelDragGuard();
      setResizing(false);
      const finalWidth = nextWidth ?? liveDragWidthRef.current ?? undefined;
      liveDragWidthRef.current = null;
      if (finalWidth === undefined) return;
      const bounded = Math.max(
        PANEL_MIN_WIDTH,
        Math.min(panelMaxWidth, Math.round(finalWidth)),
      );
      applyLivePanelWidth(bounded);
      setCustomPanelWidth(bounded);
      writePanelCustomWidth(bounded);
    },
    [applyLivePanelWidth, cancelPanelDragFrame, clearPanelDragGuard, panelMaxWidth],
  );

  const resetPanelDragState = useCallback(() => {
    cancelPanelDragFrame();
    clearPanelDragGuard();
    liveDragWidthRef.current = null;
    setResizing(false);
  }, [cancelPanelDragFrame, clearPanelDragGuard]);

  useLayoutEffect(() => {
    // Removing the captured handle redirects lostpointercapture to the document.
    if (!isDockedRailOpen && draggingRef.current) resetPanelDragState();
  }, [isDockedRailOpen, resetPanelDragState]);

  const handleRailResetWidth = useCallback(() => {
    resetPanelDragState();
    setCustomPanelWidth(null);
    clearPanelCustomWidth();
  }, [resetPanelDragState]);
  const controls = `${id}-panel`;
  const showOverlayTriggers = !rightRailHidden && !sidebarOpen && !dockedGeometry.fits && width > 0;
  const activeRailLabel = railLabels[effectiveTab];
  const resolvedName = assistantName?.trim() || ASSISTANT_DISPLAY_NAME;

  const getActiveConversationViewport = useCallback((): HTMLElement | null => {
    return (
      document.querySelector<HTMLElement>(
        '.dokod-matter-dialog[data-state="open"] .dokod-matter-focus-pane > .chat-viewport',
      ) ??
      conversationRef.current?.querySelector<HTMLElement>(
        ':scope > .chat-viewport, :scope > .dokod-assistant-router-pane:not([data-pane-hidden="true"]) > .chat-viewport',
      ) ??
      null
    );
  }, []);

  const isTaskVisibleInConversation = useCallback((threadId: string): boolean => {
    if (!threadId || typeof document === "undefined" || document.visibilityState === "hidden") {
      return false;
    }
    const viewport = getActiveConversationViewport();
    if (!viewport) return false;
    const vRect = viewport.getBoundingClientRect();
    if (vRect.width <= 0 || vRect.height <= 0) return false;
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(threadId)
        : threadId.replace(/["\\]/g, "\\$&");
    const rows = viewport.querySelectorAll<HTMLElement>(
      `[data-dispatch-thread-id="${escaped}"]`,
    );
    for (const row of rows) {
      const r = row.getBoundingClientRect();
      if (r.height <= 0) continue;
      const visibleTop = Math.max(r.top, vRect.top);
      const visibleBottom = Math.min(r.bottom, vRect.bottom);
      if (visibleBottom - visibleTop >= Math.min(12, r.height * 0.5)) {
        return true;
      }
    }
    return false;
  }, [getActiveConversationViewport]);

  const headerContextValue = useMemo(
    () => ({
      actionsHost: null,
      getActiveConversationViewport,
      isConversationInteractive,
      isTaskVisibleInConversation,
      getActiveTab,
      getPanelVisible,
    }),
    [
      getActiveConversationViewport,
      getActiveTab,
      getPanelVisible,
      isConversationInteractive,
      isTaskVisibleInConversation,
    ],
  );

  return (
    <div
      className="dokod-assistant dokod-page-surface dokod-surface-home flex h-full min-h-0 min-w-0 flex-1"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || isImeKeyboardEvent(event) || !event.currentTarget.contains(event.target as Node)) return;
        if (activeOverlay) {
          event.preventDefault();
          closeOverlay();
        }
      }}
    >
      <div
        ref={layout}
        className="dokod-assistant-page"
        data-testid="assistant-page"
        data-layout-ready={layoutReady ? "true" : undefined}
        data-split-phase={splitMotionPhase}
        data-detail-drawer-split={isDetailDrawerSplit ? "true" : undefined}
        aria-busy={loading || undefined}
      >
        {showOverlayTriggers || conversationHeader ? (
          <div className="dokod-assistant-conversation-header">
            {showOverlayTriggers ? (
              <div className="dokod-assistant-overlay-controls">
                {visibleTabs.map((rail) => (
                  <span key={rail} className="contents">
                    {renderOverlayTrigger(
                      rail,
                      railLabels[rail],
                      rail === "tasks" ? (
                        mattersEnabled ? (
                          <Layers2LinedIcon aria-hidden size={15} />
                        ) : (
                          <TaskIcon aria-hidden size={15} />
                        )
                      ) : rail === "outputs" ? (
                        <FileTextIcon aria-hidden size={15} />
                      ) : (
                        <MessageCenterIcon aria-hidden size={15} />
                      ),
                    )}
                  </span>
                ))}
              </div>
            ) : null}
            {conversationHeader}
          </div>
        ) : null}
        <section
          ref={conversationRef}
          className="chat-pane dokod-assistant-conversation"
          aria-label={t("assistant.conversation.ariaLabel")}
          inert={activeOverlay !== null}
        >
          {children}
        </section>
        {!rightRailHidden ? (
        <div
          className="dokod-assistant-rail dokod-assistant-rail--tasks"
          hidden={!canDockRight && !showOverlayTriggers && !overlayOpen}
          aria-hidden={(!baseRight.fits && !overlayOpen) || isDetailDrawerSplit || undefined}
          inert={(!baseRight.fits && !overlayOpen) || isDetailDrawerSplit || railCovered}
          data-collapsed={!baseRight.fits && !overlayOpen ? "true" : undefined}
          data-rail-closing={railClosing && !baseRight.fits && !overlayOpen && !isDetailDrawerSplit ? "true" : undefined}
          data-detail-covered={isDetailDrawerSplit ? "true" : undefined}
          data-overlay={overlayOpen ? "open" : showOverlayTriggers ? "closed" : undefined}
          style={
            railClosing && !baseRight.fits && !overlayOpen && !isDetailDrawerSplit
              ? ({ "--assistant-panel-width": `${panelRenderWidth}px` } as CSSProperties)
              : undefined
          }
          onAnimationEnd={(event) => {
            if (event.animationName === "dokod-assistant-rail-exit") {
              finishRailClosing();
            }
          }}
        >
          <aside
            ref={(node) => {
              tasksPaneRef.current = node;
              if (overlayOpen) overlayPanel.current = node;
            }}
            id={controls}
            className="dokod-assistant-tasks-pane"
            style={{ "--assistant-panel-width": `${panelRenderWidth}px` } as CSSProperties}
            aria-label={activeRailLabel}
            tabIndex={overlayOpen ? -1 : undefined}
            onPointerLeave={handleTasksPanePointerLeave}
          >
            <TooltipOncePerVisitProvider scope={tooltipVisitScope}>
            <AssistantPanelVisibleContext.Provider value={effectivePanelVisible}>
            <div className="dokod-muse-profile">
              <div className="dokod-muse-corner-actions">
                {onOpenSettings ? (
                  <QuickTooltip label={t("assistant.settings.tabsAria")}>
                    <BareIconButton
                      ref={settingsAction}
                      size="md"
                      aria-label={t("assistant.settings.tabsAria")}
                      title=""
                      aria-description={settingsAttention ? t("assistant.primarySetupGuide.configureAction") : undefined}
                      data-setup-needed={settingsAttention ? "true" : undefined}
                      className="dokod-muse-settings-btn size-7 shrink-0 rounded-full text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                      onMouseEnter={onPreloadSettings}
                      onFocus={event => {
                        onPreloadSettings?.();
                        // Returning focus after a mouse click is not a request for a tooltip.
                        if (dokoAppearance.together && !event.currentTarget.matches(":focus-visible")) {
                          event.preventDefault();
                        }
                      }}
                      onPointerDown={onPreloadSettings}
                      onPointerEnter={() => setSettingsPointed(true)}
                      onPointerLeave={() => setSettingsPointed(false)}
                      onClick={() => {
                        setSettingsPointed(false);
                        onOpenSettings();
                      }}
                    >
                      <DokoSettingsIcon size={16} strokeWidth={1.4} viewBox="-1 -1 26 26" className="size-4" />
                    </BareIconButton>
                  </QuickTooltip>
                ) : null}
                {overlayOpen || showOverlayTriggers ? (
                  <QuickTooltip label={t("common.actions.collapse")}>
                    <BareIconButton
                      size="md"
                      aria-label={t("assistant.layout.collapseRail", { label: activeRailLabel })}
                      aria-controls={controls}
                      aria-expanded={overlayOpen}
                      title=""
                      className="dokod-muse-collapse-btn size-7 rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      onClick={closeOverlay}
                    >
                      <CollapseLinedIcon aria-hidden size={15} className="size-[15px]" />
                    </BareIconButton>
                  </QuickTooltip>
                ) : null}
              </div>
              {renderProfileAvatar ? (
                renderProfileAvatar({
                  renderButton: renderAvatarButton,
                  visible: parentVisible && effectivePanelVisible,
                  ariaLabel: resolvedName,
                  settingsPointed,
                })
              ) : (
                // The loading shell mounts before account services and cannot know the user's cat.
                renderAvatarButton("idle", <PendingPersonaAvatar size={96} ariaLabel={resolvedName} />)
              )}
              <PaneVisibilityProvider visible={parentVisible && effectivePanelVisible}>
                {profileAccessory}
              </PaneVisibilityProvider>

              {hasTasks ? (
                <div
                  ref={pillBarRef}
                  className="dokod-muse-pill-bar"
                  role="tablist"
                  data-tab-count={visibleTabs.length > 2 ? String(visibleTabs.length) : undefined}
                  data-active-tab={effectiveTab}
                  data-active-index={activeTabIndex}
                  data-dragging={draggingTab ? "true" : undefined}
                  data-dragging-active={
                    draggingTab !== null && draggingTab === effectiveTab ? "true" : undefined
                  }
                  aria-label={pillBarAriaLabel}
                  onPointerMove={handlePillBarPointerMove}
                  onPointerUp={handlePillBarPointerEnd}
                  onPointerCancel={handlePillBarPointerEnd}
                  onLostPointerCapture={handlePillBarPointerEnd}
                >
                  <span
                    ref={pillSliderRef}
                    className="dokod-muse-pill-slider"
                    aria-hidden="true"
                  />
                  {visibleTabs.map((tab) => {
                    const isActive = effectiveTab === tab;
                    const isDragging = draggingTab === tab;
                    return (
                      <button
                        key={tab}
                        ref={(node) => {
                          pillTabRefs.current[tab] = node;
                        }}
                        type="button"
                        role="tab"
                        id={`${id}-tab-${tab}`}
                        aria-controls={`${id}-panel-${tab}`}
                        disabled={loading}
                        tabIndex={isActive ? 0 : -1}
                        aria-selected={isActive}
                        data-tab={tab}
                        data-dragging={isDragging ? "true" : undefined}
                        className={`dokod-muse-pill-tab${isActive ? " is-active" : ""}`}
                        onPointerEnter={tab === "outputs" ? onPreloadOutputs : undefined}
                        onFocus={tab === "outputs" ? onPreloadOutputs : undefined}
                        onClick={() => handlePillTabClick(tab)}
                        onKeyDown={(event) => handlePillTabKeyDown(event, tab)}
                        onPointerDown={(event) => handlePillTabPointerDown(event, tab)}
                      >
                        <span>{pillTabTitles[tab]}</span>
                        {tab === "tasks" && effectiveTab !== "tasks"
                          ? renderTasksTabBadge
                            ? renderTasksTabBadge(tasksSummaryBadge, "pill")
                            : tasksSummaryBadge
                          : null}
                        {tab === "inbox" && effectiveTab !== "inbox" ? (
                          renderInboxUnreadBadge ? (
                            renderInboxUnreadBadge("pill")
                          ) : showInboxTabBadge ? (
                            <span className="dokod-muse-tab-badge is-unread" aria-hidden="true">
                              <RollingNumber
                                value={inboxUnreadCount}
                                format={formatTabBadgeCount}
                              />
                            </span>
                          ) : null
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            <AssistantPanelHeaderContext.Provider value={headerContextValue}>
              <AssistantConversationInteractiveContext.Provider value={conversationInteractive}>
                <AssistantPanelActiveTabContext.Provider value={effectiveTab}>
                  {railDrivers ? (
                    <PaneVisibilityProvider visible={parentVisible}>
                      {railDrivers}
                    </PaneVisibilityProvider>
                  ) : null}
                  <div className="dokod-assistant-panel-tabs">
                    <div
                      role="tabpanel"
                      id={`${id}-panel-inbox`}
                      aria-labelledby={hasTasks ? `${id}-tab-inbox` : undefined}
                      aria-label={hasTasks ? undefined : railLabels.inbox}
                      className="dokod-assistant-panel-tab"
                      data-inactive={effectiveTab !== "inbox" ? "true" : undefined}
                      aria-hidden={effectiveTab !== "inbox" || undefined}
                      inert={effectiveTab !== "inbox" || undefined}
                    >
                      <PaneVisibilityProvider visible={deferredRailVisible && effectiveTab === "inbox"}>
                        {inbox}
                      </PaneVisibilityProvider>
                    </div>
                    {hasTasks ? (
                      <div
                        role="tabpanel"
                        id={`${id}-panel-tasks`}
                        aria-labelledby={`${id}-tab-tasks`}
                        className="dokod-assistant-panel-tab"
                        data-inactive={effectiveTab !== "tasks" ? "true" : undefined}
                        aria-hidden={effectiveTab !== "tasks" || undefined}
                        inert={effectiveTab !== "tasks" || undefined}
                      >
                        <PaneVisibilityProvider visible={deferredRailVisible && effectiveTab === "tasks"}>
                          {tasks}
                        </PaneVisibilityProvider>
                      </div>
                    ) : null}
                    {hasOutputs ? (
                      <div
                        role="tabpanel"
                        id={`${id}-panel-outputs`}
                        aria-labelledby={`${id}-tab-outputs`}
                        className="dokod-assistant-panel-tab"
                        data-inactive={effectiveTab !== "outputs" ? "true" : undefined}
                        aria-hidden={effectiveTab !== "outputs" || undefined}
                        inert={effectiveTab !== "outputs" || undefined}
                      >
                        <PaneVisibilityProvider visible={deferredRailVisible && effectiveTab === "outputs"}>
                          {visitedOutputs && outputs}
                        </PaneVisibilityProvider>
                      </div>
                    ) : null}
                  </div>
                </AssistantPanelActiveTabContext.Provider>
              </AssistantConversationInteractiveContext.Provider>
            </AssistantPanelHeaderContext.Provider>
            </AssistantPanelVisibleContext.Provider>
            </TooltipOncePerVisitProvider>
          </aside>
        </div>
        ) : null}
        {workbenchColumn && parentVisible && canDockRight && !overlayOpen && !isDetailDrawerSplit && !signInExpandHold && !railCovered
          ? createPortal(
              <AssistantRailHandle
                className="dokod-assistant-home-rail-handle"
                style={{ "--dokod-handle-track": `${right.track}px` } as CSSProperties}
                label={hasTasks ? pillBarAriaLabel : activeRailLabel}
                controls={controls}
                collapsed={!baseRight.fits}
                disabled={loading}
                resizing={resizing}
                width={baseRight.fits ? baseRight.width : panelRenderWidth}
                minWidth={PANEL_MIN_WIDTH}
                maxWidth={panelMaxWidth}
                direction={-1}
                onToggle={() => {
                  resetPanelDragState();
                  toggleRightInspector();
                }}
                onDragCollapse={() => {
                  resetPanelDragState();
                  layout.current?.style.setProperty("--assistant-panel-width", `${panelRenderWidth}px`);
                  tasksPaneRef.current?.style.setProperty("--assistant-panel-width", `${panelRenderWidth}px`);
                  setRightInspectorOpen(false);
                }}
                onResizeStart={handleRailResizeStart}
                onResize={handleRailResize}
                onResizeEnd={handleRailResizeEnd}
                onDoubleClick={customPanelWidth !== null ? handleRailResetWidth : undefined}
              />,
              workbenchColumn,
            )
          : null}
        {activeOverlay ? (
          <button
            type="button"
            className="dokod-assistant-overlay-scrim"
            aria-label={t("assistant.layout.closeRail", { label: railLabels[activeOverlay] })}
            tabIndex={-1}
            onClick={closeOverlay}
          />
        ) : null}
      </div>
    </div>
  );
}
