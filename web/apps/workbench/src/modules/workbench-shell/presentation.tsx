import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import {
  applyManualRailCollapse,
  applyManualRailToggle,
  createInitialRailCollapseState,
  resolveRailCollapse,
  setRailAutoCollapseRequested,
  type RailCollapseEnvironment,
  type RailCollapseState,
} from "./railCollapseState";
import {
  computeInterruptedLeftRailFlipStartX,
  readElementTranslateX,
  resolveLeftRailFlipPlan,
} from "./leftRailFlip";
import {
  runWithTranscriptLayoutLock,
  settleClosedPanelLayout,
} from "../../shared/chat/layoutScrollLock";
import { useDesktopWindowChrome } from "../desktop-window/presentation";
import { desktopWindowChromeBridge } from "../desktop-window/contract";
import {
  beginSplitTransition,
  subscribeSplitTransitionStart,
  type SplitTransitionHandle,
} from "../../shared/splitTransition";

const RAIL_STORAGE_KEY = "dokod.workbench.rail-collapsed";
const INSPECTOR_STORAGE_KEY = "dokod.workbench.right-inspector-open";
const DETAIL_PINNED_STORAGE_KEY = "dokod.workbench.detail-drawer-pinned";
const COMPANION_PINNED_STORAGE_KEY = "dokod.workbench.companion-sidebar-pinned";
const COMPACT_RAIL_QUERY = "(max-width: 900px)";
const WINDOW_RESIZE_IDLE_MS = 140;

interface HomeRailChromeState {
  readonly layoutReady: boolean;
  readonly splitPhase: "open" | "close";
  readonly parentVisible: boolean;
  readonly rightPaneTrack: number | null;
  readonly rightRailOpen: boolean;
  readonly rightRailTrack: number;
  readonly detailDrawerSplit: boolean;
  readonly detailDrawerTrack: number | null;
}

interface WorkbenchShellContextValue {
  readonly provided: boolean;
  readonly railCollapsed: boolean;
  readonly railRestoredByPanelClose: boolean;
  readonly isCompactViewport: boolean;
  readonly workbenchWidth: number;
  readonly workbenchColumnWidth: number;
  readonly toggleRail: () => void;
  readonly setRailCollapsed: (collapsed: boolean) => void;
  readonly setAutoCollapseRailForWidePanel: (requested: boolean, panelClosed?: boolean) => void;
  readonly getRightInspectorOpen: () => boolean;
  readonly toggleRightInspector: () => void;
  readonly setRightInspectorOpen: (open: boolean) => void;
  readonly setRightRailDocked: (docked: boolean | null) => void;
  readonly setCompanionSplitOpen: (open: boolean) => void;
  readonly setCompanionFloatingWidth: (width: number) => void;
  readonly setCompanionOverlayOpen: (open: boolean) => void;
  readonly detailDrawerPinned: boolean;
  readonly toggleDetailDrawerPinned: () => void;
  /** The companion sidebar sits beside the conversation instead of floating over it. */
  readonly companionSidebarPinned: boolean;
  readonly toggleCompanionSidebarPinned: () => void;
  readonly setActiveDetailDrawerWidth: (width: number, owner?: string) => void;
  readonly setLiveDetailDrawerWidth: (width: number | null) => void;
  /** The full width of a task drawer hidden under a floating companion panel, else 0. */
  readonly setSuspendedDetailWidth: (width: number) => void;
  readonly syncHomeRailChrome: (state: HomeRailChromeState | null) => void;
  readonly syncLiveHomeRailWidth: (width: number) => void;
  readonly syncCompanionSplitTrack: (width: number | null) => void;
  readonly registerAssistantPageElement: (element: HTMLDivElement | null) => void;
  readonly detailSplitSlot: HTMLDivElement | null;
  readonly registerDetailSplitSlot: (element: HTMLDivElement | null) => void;
  readonly registerTopbarPinHubSlot: (element: HTMLDivElement | null) => void;
  readonly registerWorkbenchElement: (element: HTMLDivElement | null) => void;
  readonly registerColumnElement: (element: HTMLDivElement | null) => void;
  readonly registerRightRailDivider: (element: HTMLDivElement | null) => void;
  readonly setIsHomeSurface: (isHome: boolean, hasTopbar?: boolean) => void;
}

interface WorkbenchShellDetailTrackValue {
  /** Null while no conversation is on screen or its rail is not laid out yet. */
  readonly rightRailDocked: boolean | null;
  readonly companionSplitOpen: boolean;
  /** The width of the companion panel while it floats over the page, else 0. */
  readonly companionFloatingWidth: number;
  readonly activeDetailDrawerWidth: number;
}

const WorkbenchShellDetailTrackContext = createContext<WorkbenchShellDetailTrackValue>({
  rightRailDocked: null,
  companionSplitOpen: false,
  companionFloatingWidth: 0,
  activeDetailDrawerWidth: 0,
});

const WorkbenchShellTopbarPinHubSlotContext = createContext<HTMLDivElement | null>(null);
const WorkbenchRightInspectorContext = createContext<boolean>(true);
const WorkbenchShellContext = createContext<WorkbenchShellContextValue>({
  provided: false,
  railCollapsed: false,
  railRestoredByPanelClose: false,
  isCompactViewport: false,
  workbenchWidth: 0,
  workbenchColumnWidth: 0,
  toggleRail: () => {},
  setRailCollapsed: () => {},
  setAutoCollapseRailForWidePanel: () => {},
  getRightInspectorOpen: () => true,
  toggleRightInspector: () => {},
  setRightInspectorOpen: () => {},
  setRightRailDocked: () => {},
  setCompanionSplitOpen: () => {},
  setCompanionFloatingWidth: () => {},
  setCompanionOverlayOpen: () => {},
  detailDrawerPinned: true,
  toggleDetailDrawerPinned: () => {},
  companionSidebarPinned: false,
  toggleCompanionSidebarPinned: () => {},
  setActiveDetailDrawerWidth: () => {},
  setLiveDetailDrawerWidth: () => {},
  setSuspendedDetailWidth: () => {},
  syncHomeRailChrome: () => {},
  syncLiveHomeRailWidth: () => {},
  syncCompanionSplitTrack: () => {},
  registerAssistantPageElement: () => {},
  detailSplitSlot: null,
  registerDetailSplitSlot: () => {},
  registerTopbarPinHubSlot: () => {},
  registerWorkbenchElement: () => {},
  registerColumnElement: () => {},
  registerRightRailDivider: () => {},
  setIsHomeSurface: () => {},
});

const SPLIT_EDGE_OPEN_SETTLE_MS = 240;
const SPLIT_EDGE_CLOSE_SETTLE_MS = 180;

export function useWorkbenchShell(): WorkbenchShellContextValue {
  return useContext(WorkbenchShellContext);
}

export function useWorkbenchDetailTrack(): WorkbenchShellDetailTrackValue {
  return useContext(WorkbenchShellDetailTrackContext);
}

export function useWorkbenchTopbarPinHubSlot(): HTMLDivElement | null {
  return useContext(WorkbenchShellTopbarPinHubSlotContext);
}

export function useWorkbenchRightInspector(): boolean {
  return useContext(WorkbenchRightInspectorContext);
}

/**
 * Returns true only when a split detail drawer emerges from an empty right edge (0 -> W)
 * or collapses back to an empty right edge (W -> 0). When a right rail, companion split,
 * or another detail drawer already occupies the right pane, returns false so content
 * displays directly inside the shared split slot while its width smoothly morphs.
 */
export function useSplitDrawerEdgeMotion({
  open,
  canSplit,
  hasOtherRightPane,
}: {
  open: boolean;
  canSplit: boolean;
  hasOtherRightPane: boolean;
}): boolean {
  const { rightRailDocked, companionSplitOpen, activeDetailDrawerWidth } = useWorkbenchDetailTrack();
  const prevOpenRef = useRef(false);
  const [openingFromEmpty, setOpeningFromEmpty] = useState(
    () =>
      open &&
      canSplit &&
      !rightRailDocked &&
      !companionSplitOpen &&
      activeDetailDrawerWidth <= 0 &&
      !hasOtherRightPane,
  );
  const [closingToEmpty, setClosingToEmpty] = useState(false);

  const justOpened = open && !prevOpenRef.current;
  const justClosed = !open && prevOpenRef.current;
  const nextOpeningFromEmpty = justOpened
    ? canSplit &&
      !rightRailDocked &&
      !companionSplitOpen &&
      activeDetailDrawerWidth <= 0 &&
      !hasOtherRightPane
    : open && canSplit
      ? openingFromEmpty
      : false;
  const nextClosingToEmpty = justClosed
    ? canSplit && !rightRailDocked && !companionSplitOpen && !hasOtherRightPane
    : !open && canSplit
      ? closingToEmpty
      : false;

  useLayoutEffect(() => {
    prevOpenRef.current = open;
    setOpeningFromEmpty(nextOpeningFromEmpty);
    setClosingToEmpty(nextClosingToEmpty);
  }, [nextClosingToEmpty, nextOpeningFromEmpty, open]);

  useEffect(() => {
    if (!openingFromEmpty) return;
    const timer = window.setTimeout(() => setOpeningFromEmpty(false), SPLIT_EDGE_OPEN_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [openingFromEmpty]);

  useEffect(() => {
    if (!closingToEmpty) return;
    const timer = window.setTimeout(() => setClosingToEmpty(false), SPLIT_EDGE_CLOSE_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [closingToEmpty]);

  return canSplit && (nextOpeningFromEmpty || nextClosingToEmpty);
}

function readStoredFlag(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === "1") return true;
    if (raw === "0") return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function writeStoredFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // Keep UI interactive if storage is restricted.
  }
}

/** Shared three-pane studio workbench geometry. Business services belong to each leased surface. */
const railToggleListeners = new Set<() => void>();

export function requestToggleWorkbenchRail(): void {
  for (const listener of railToggleListeners) listener();
}

export function WorkbenchShellProvider({ children }: { children: ReactNode }) {
  const [railState, setRailState] = useState<RailCollapseState>(() =>
    createInitialRailCollapseState(readStoredFlag(RAIL_STORAGE_KEY, false)),
  );
  const railStateRef = useRef<RailCollapseState>(railState);
  railStateRef.current = railState;
  const [rightInspectorOpen, setRightInspectorOpenState] = useState<boolean>(() =>
    readStoredFlag(INSPECTOR_STORAGE_KEY, true),
  );
  const rightInspectorOpenRef = useRef(rightInspectorOpen);
  rightInspectorOpenRef.current = rightInspectorOpen;
  const getRightInspectorOpen = useCallback(() => rightInspectorOpenRef.current, []);
  const [rightRailDocked, setRightRailDockedState] = useState<boolean | null>(null);
  const [companionSplitOpen, setCompanionSplitOpenState] = useState<boolean>(false);
  const [companionFloatingWidth, setCompanionFloatingWidth] = useState<number>(0);
  const [detailDrawerPinned, setDetailDrawerPinned] = useState<boolean>(() =>
    readStoredFlag(DETAIL_PINNED_STORAGE_KEY, true),
  );
  const [companionSidebarPinned, setCompanionSidebarPinned] = useState<boolean>(() =>
    readStoredFlag(COMPANION_PINNED_STORAGE_KEY, false),
  );
  const [activeDetailDrawerWidth, setActiveDetailDrawerWidthState] = useState<number>(0);
  const [detailSplitSlot, setDetailSplitSlot] = useState<HTMLDivElement | null>(null);
  const [topbarPinHubSlot, setTopbarPinHubSlot] = useState<HTMLDivElement | null>(null);
  const detailDrawerWidthsRef = useRef<Map<string, number>>(new Map());
  const setRightRailDocked = useCallback((docked: boolean | null) => {
    setRightRailDockedState((prev) => (prev === docked ? prev : docked));
  }, []);
  const setCompanionSplitOpen = useCallback((open: boolean) => {
    setCompanionSplitOpenState((prev) => (prev === open ? prev : open));
  }, []);
  const detailSplitSlotRef = useRef<HTMLDivElement | null>(null);
  const rightRailDividerRef = useRef<HTMLDivElement | null>(null);
  const assistantPageRef = useRef<HTMLDivElement | null>(null);
  const chromeTrackRef = useRef<{
    isHomeSurface: boolean;
    hasTopbar: boolean;
    homeRail: HomeRailChromeState | null;
    companionSplitTrack: number | null;
    companionOverlayOpen: boolean;
    liveDetailTrack: number | null;
  }>({
    isHomeSurface: false,
    hasTopbar: false,
    homeRail: null,
    companionSplitTrack: null,
    companionOverlayOpen: false,
    liveDetailTrack: null,
  });

  const flushColumnChromeStyles = useCallback(() => {
    const column = columnRef.current;
    const state = chromeTrackRef.current;
    const home = state.homeRail;
    const live = state.liveDetailTrack;
    const rightPane = home?.parentVisible ? home.rightPaneTrack : null;
    const rightRail = home?.rightRailOpen ? home.rightRailTrack : 0;
    const detailSplit = Boolean(home?.parentVisible && home.detailDrawerSplit);
    const detailTrack = detailSplit ? home?.detailDrawerTrack ?? null : null;
    const companionOverlay = state.companionOverlayOpen;
    const companionTrack =
      state.companionSplitTrack !== null && state.companionSplitTrack > 0
        ? state.companionSplitTrack
        : null;

    if (column) {
      if (companionOverlay) {
        if (column.dataset.companionOverlay !== "true") column.dataset.companionOverlay = "true";
      } else if (column.dataset.companionOverlay !== undefined) {
        delete column.dataset.companionOverlay;
      }
      if (home?.parentVisible && home.layoutReady) {
        if (column.dataset.layoutReady !== "true") column.dataset.layoutReady = "true";
        if (column.dataset.splitPhase !== home.splitPhase) column.dataset.splitPhase = home.splitPhase;
      } else {
        if (column.dataset.layoutReady !== undefined) delete column.dataset.layoutReady;
        if (column.dataset.splitPhase !== undefined) delete column.dataset.splitPhase;
      }
      const topbar = column.querySelector<HTMLElement>(":scope > .dokod-topbar");
      if (topbar) {
        let topbarRight = 0;
        if (companionOverlay) {
          topbarRight = 0;
        } else if (companionTrack !== null) {
          // First, because a floating panel also covers the slot of a detail drawer.
          topbarRight = companionTrack;
        } else if (detailSplit) {
          topbarRight = live ?? detailTrack ?? 0;
        } else if (state.isHomeSurface || home?.parentVisible) {
          topbarRight = rightPane ?? rightRail;
        }
        const nextRight = `${topbarRight}px`;
        if (topbar.style.right !== nextRight) topbar.style.right = nextRight;
      }
      const railHandle = column.querySelector<HTMLElement>(":scope > .dokod-assistant-home-rail-handle");
      if (railHandle) {
        const handleTrack = `${rightPane ?? rightRail}px`;
        if (railHandle.style.getPropertyValue("--dokod-handle-track") !== handleTrack) {
          railHandle.style.setProperty("--dokod-handle-track", handleTrack);
        }
      }
    }

    const divider = rightRailDividerRef.current;
    if (divider) {
      const dividerVisible = Boolean(
        state.isHomeSurface && home?.rightRailOpen && !detailSplit && !companionOverlay,
      );
      if (dividerVisible) {
        const dividerRight = `${live ?? rightPane ?? rightRail}px`;
        if (divider.style.right !== dividerRight) divider.style.right = dividerRight;
        if (divider.dataset.visible !== "true") divider.dataset.visible = "true";
      } else if (divider.dataset.visible !== undefined) {
        delete divider.dataset.visible;
      }
    }

    const slot = detailSplitSlotRef.current;
    if (slot) {
      const slotWidth = `${live ?? rightPane ?? 0}px`;
      if (slot.style.width !== slotWidth) slot.style.width = slotWidth;
      if (companionOverlay) {
        if (!slot.hasAttribute("inert")) slot.setAttribute("inert", "");
        if (slot.getAttribute("aria-hidden") !== "true") slot.setAttribute("aria-hidden", "true");
      } else {
        if (slot.hasAttribute("inert")) slot.removeAttribute("inert");
        if (slot.hasAttribute("aria-hidden")) slot.removeAttribute("aria-hidden");
      }
    }

    const assistantPage = assistantPageRef.current;
    if (assistantPage && home?.parentVisible) {
      const pageTrack = `${live ?? home.rightPaneTrack ?? 0}px`;
      if (assistantPage.style.getPropertyValue("--assistant-panel-track") !== pageTrack) {
        assistantPage.style.setProperty("--assistant-panel-track", pageTrack);
      }
    }
  }, []);

  const registerDetailSplitSlot = useCallback(
    (element: HTMLDivElement | null) => {
      detailSplitSlotRef.current = element;
      setDetailSplitSlot((prev) => (prev === element ? prev : element));
      if (element) flushColumnChromeStyles();
    },
    [flushColumnChromeStyles],
  );
  const registerRightRailDivider = useCallback(
    (element: HTMLDivElement | null) => {
      rightRailDividerRef.current = element;
      if (element) flushColumnChromeStyles();
    },
    [flushColumnChromeStyles],
  );
  const registerAssistantPageElement = useCallback(
    (element: HTMLDivElement | null) => {
      assistantPageRef.current = element;
      if (element) flushColumnChromeStyles();
    },
    [flushColumnChromeStyles],
  );
  const setIsHomeSurface = useCallback(
    (isHome: boolean, hasTopbar?: boolean) => {
      if (
        chromeTrackRef.current.isHomeSurface === isHome &&
        (hasTopbar === undefined || chromeTrackRef.current.hasTopbar === hasTopbar)
      ) {
        return;
      }
      chromeTrackRef.current.isHomeSurface = isHome;
      if (hasTopbar !== undefined) {
        chromeTrackRef.current.hasTopbar = hasTopbar;
      }
      flushColumnChromeStyles();
    },
    [flushColumnChromeStyles],
  );
  const syncHomeRailChrome = useCallback(
    (next: HomeRailChromeState | null) => {
      chromeTrackRef.current.homeRail = next;
      flushColumnChromeStyles();
    },
    [flushColumnChromeStyles],
  );
  const syncLiveHomeRailWidth = useCallback(
    (width: number) => {
      const rounded = Math.round(width);
      const current = chromeTrackRef.current.homeRail;
      if (current) {
        chromeTrackRef.current.homeRail = {
          ...current,
          rightPaneTrack: rounded,
          rightRailTrack: rounded,
        };
      }
      flushColumnChromeStyles();
    },
    [flushColumnChromeStyles],
  );
  const setLiveDetailDrawerWidth = useCallback(
    (width: number | null) => {
      const next = width !== null && width > 0 ? Math.round(width) : null;
      if (chromeTrackRef.current.liveDetailTrack === next) return;
      runWithTranscriptLayoutLock(assistantPageRef.current, () => {
        chromeTrackRef.current.liveDetailTrack = next;
        flushColumnChromeStyles();
      });
    },
    [flushColumnChromeStyles],
  );

  const suspendedDetailWidthRef = useRef(0);
  const setSuspendedDetailWidth = useCallback(
    (width: number) => {
      suspendedDetailWidthRef.current = width;
      if (width <= 0) setLiveDetailDrawerWidth(null);
    },
    [setLiveDetailDrawerWidth],
  );
  const syncCompanionSplitTrack = useCallback(
    (width: number | null) => {
      const next = width !== null && width > 0 ? Math.round(width) : null;
      const suspended = suspendedDetailWidthRef.current;
      // The room of the drawer under a floating panel follows a drag of the panel.
      if (suspended > 0) setLiveDetailDrawerWidth(next === null ? null : Math.min(suspended, next));
      if (chromeTrackRef.current.companionSplitTrack === next) return;
      chromeTrackRef.current.companionSplitTrack = next;
      flushColumnChromeStyles();
    },
    [flushColumnChromeStyles, setLiveDetailDrawerWidth],
  );
  const setCompanionOverlayOpen = useCallback(
    (open: boolean) => {
      if (chromeTrackRef.current.companionOverlayOpen === open) return;
      chromeTrackRef.current.companionOverlayOpen = open;
      flushColumnChromeStyles();
    },
    [flushColumnChromeStyles],
  );
  const registerTopbarPinHubSlot = useCallback((element: HTMLDivElement | null) => {
    setTopbarPinHubSlot((prev) => (prev === element ? prev : element));
  }, []);
  const setActiveDetailDrawerWidth = useCallback((width: number, owner = "default") => {
    const map = detailDrawerWidthsRef.current;
    if (width > 0) {
      map.set(owner, width);
    } else {
      map.delete(owner);
    }
    let next = 0;
    for (const value of map.values()) {
      if (value > next) next = value;
    }
    setActiveDetailDrawerWidthState((prev) => (prev === next ? prev : next));
  }, []);
  const [workbenchWidth, setWorkbenchWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 0,
  );
  const [workbenchElement, setWorkbenchElement] = useState<HTMLDivElement | null>(null);
  const columnRef = useRef<HTMLDivElement | null>(null);
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(COMPACT_RAIL_QUERY).matches
      : false,
  );

  const registerWorkbenchElement = useCallback((element: HTMLDivElement | null) => {
    setWorkbenchElement((prev) => (prev === element ? prev : element));
  }, []);

  const registerColumnElement = useCallback(
    (element: HTMLDivElement | null) => {
      columnRef.current = element;
      if (element) flushColumnChromeStyles();
    },
    [flushColumnChromeStyles],
  );

  useLayoutEffect(() => {
    if (!workbenchElement) return;
    let previous = -1;
    const measure = () => {
      const next = workbenchElement.clientWidth;
      if (next === previous || next <= 0) return;
      previous = next;
      setWorkbenchWidth(next);
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(workbenchElement);
    return () => observer.disconnect();
  }, [workbenchElement]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let timer: number | null = null;
    const onResize = () => {
      document.documentElement.dataset.windowResizing = "true";
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        delete document.documentElement.dataset.windowResizing;
      }, WINDOW_RESIZE_IDLE_MS);
    };
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      window.removeEventListener("resize", onResize);
      if (timer !== null) window.clearTimeout(timer);
      delete document.documentElement.dataset.windowResizing;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia === "undefined") return;
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(COMPACT_RAIL_QUERY);
    const onChange = (event: MediaQueryListEvent) => setIsCompactViewport(event.matches);
    setIsCompactViewport(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const railEnv: RailCollapseEnvironment = { isCompactViewport, workbenchWidth };
  const railEnvRef = useRef<RailCollapseEnvironment>(railEnv);
  railEnvRef.current = railEnv;

  const { railCollapsed, workbenchColumnWidth } = resolveRailCollapse(railState, railEnv);
  const railRestoredByPanelClose = railState.restoredByPanelClose === true;

  const setRailCollapsed = useCallback((nextCollapsed: boolean) => {
    const { state: next, persistedCollapsed } = applyManualRailCollapse(
      railStateRef.current,
      nextCollapsed,
    );
    railStateRef.current = next;
    setRailState(next);
    writeStoredFlag(RAIL_STORAGE_KEY, persistedCollapsed);
  }, []);

  const toggleRail = useCallback(() => {
    const { state: next, persistedCollapsed } = applyManualRailToggle(
      railStateRef.current,
      railEnvRef.current,
    );
    railStateRef.current = next;
    setRailState(next);
    writeStoredFlag(RAIL_STORAGE_KEY, persistedCollapsed);
  }, []);

  const setAutoCollapseRailForWidePanel = useCallback((requested: boolean, panelClosed?: boolean) => {
    const next = setRailAutoCollapseRequested(railStateRef.current, requested, panelClosed);
    if (next === railStateRef.current) return;
    railStateRef.current = next;
    setRailState(next);
  }, []);

  useEffect(() => {
    railToggleListeners.add(toggleRail);
    return () => {
      railToggleListeners.delete(toggleRail);
    };
  }, [toggleRail]);

  const setRightInspectorOpen = useCallback((next: boolean) => {
    setRightInspectorOpenState(next);
    writeStoredFlag(INSPECTOR_STORAGE_KEY, next);
  }, []);

  const toggleRightInspector = useCallback(() => {
    setRightInspectorOpenState((prev) => {
      const next = !prev;
      writeStoredFlag(INSPECTOR_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const toggleDetailDrawerPinned = useCallback(() => {
    setDetailDrawerPinned((prev) => {
      const next = !prev;
      writeStoredFlag(DETAIL_PINNED_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const toggleCompanionSidebarPinned = useCallback(() => {
    setCompanionSidebarPinned((prev) => {
      const next = !prev;
      writeStoredFlag(COMPANION_PINNED_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const detailTrackValue = useMemo<WorkbenchShellDetailTrackValue>(
    () => ({
      rightRailDocked,
      companionSplitOpen,
      companionFloatingWidth,
      activeDetailDrawerWidth,
    }),
    [activeDetailDrawerWidth, companionFloatingWidth, companionSplitOpen, rightRailDocked],
  );

  const contextValue = useMemo<WorkbenchShellContextValue>(
    () => ({
      provided: true,
      railCollapsed,
      railRestoredByPanelClose,
      isCompactViewport,
      workbenchWidth,
      workbenchColumnWidth,
      toggleRail,
      setRailCollapsed,
      setAutoCollapseRailForWidePanel,
      getRightInspectorOpen,
      toggleRightInspector,
      setRightInspectorOpen,
      setRightRailDocked,
      setCompanionSplitOpen,
      setCompanionFloatingWidth,
      setCompanionOverlayOpen,
      detailDrawerPinned,
      toggleDetailDrawerPinned,
      companionSidebarPinned,
      toggleCompanionSidebarPinned,
      setActiveDetailDrawerWidth,
      setLiveDetailDrawerWidth,
      setSuspendedDetailWidth,
      syncHomeRailChrome,
      syncLiveHomeRailWidth,
      syncCompanionSplitTrack,
      registerAssistantPageElement,
      detailSplitSlot,
      registerDetailSplitSlot,
      registerTopbarPinHubSlot,
      registerWorkbenchElement,
      registerColumnElement,
      registerRightRailDivider,
      setIsHomeSurface,
    }),
    [
      railCollapsed,
      railRestoredByPanelClose,
      isCompactViewport,
      workbenchWidth,
      workbenchColumnWidth,
      toggleRail,
      setRailCollapsed,
      setAutoCollapseRailForWidePanel,
      getRightInspectorOpen,
      toggleRightInspector,
      setRightInspectorOpen,
      setRightRailDocked,
      setCompanionSplitOpen,
      setCompanionFloatingWidth,
      setCompanionOverlayOpen,
      detailDrawerPinned,
      toggleDetailDrawerPinned,
      companionSidebarPinned,
      toggleCompanionSidebarPinned,
      setActiveDetailDrawerWidth,
      setLiveDetailDrawerWidth,
      setSuspendedDetailWidth,
      syncHomeRailChrome,
      syncLiveHomeRailWidth,
      syncCompanionSplitTrack,
      registerAssistantPageElement,
      detailSplitSlot,
      registerDetailSplitSlot,
      registerTopbarPinHubSlot,
      registerWorkbenchElement,
      registerColumnElement,
      registerRightRailDivider,
      setIsHomeSurface,
    ],
  );

  return (
    <WorkbenchShellContext.Provider value={contextValue}>
      <WorkbenchRightInspectorContext.Provider value={rightInspectorOpen}>
        <WorkbenchShellDetailTrackContext.Provider value={detailTrackValue}>
          <WorkbenchShellTopbarPinHubSlotContext.Provider value={topbarPinHubSlot}>
            {children}
          </WorkbenchShellTopbarPinHubSlotContext.Provider>
        </WorkbenchShellDetailTrackContext.Provider>
      </WorkbenchRightInspectorContext.Provider>
    </WorkbenchShellContext.Provider>
  );
}

interface ActiveLeftRailFlipEntry {
  readonly element: HTMLElement;
  readonly animation: Animation;
  readonly startX: number;
  readonly durationMs: number;
  readonly easing: string;
  readonly isBackdrop: boolean;
}

function readLeftRailEntryCurrentTx(entry: ActiveLeftRailFlipEntry): number {
  try {
    const timing = entry.animation.effect?.getComputedTiming?.();
    if (typeof timing?.progress === "number" && Number.isFinite(timing.progress)) {
      return entry.startX * (1 - timing.progress);
    }
  } catch {
    // Fall back to computed transform when getComputedTiming is unavailable.
  }
  return entry.isBackdrop ? readElementTranslateX(entry.element) : 0;
}

function WorkbenchLayoutInner({
  header,
  navigation,
  isHomeSurface = false,
  children,
  ...events
}: {
  header: ReactNode;
  navigation: ReactNode;
  isHomeSurface?: boolean;
  children: ReactNode;
} & Omit<HTMLAttributes<HTMLDivElement>, "children" | "className">) {
  const {
    railCollapsed,
    railRestoredByPanelClose,
    isCompactViewport,
    registerWorkbenchElement,
    registerColumnElement,
    registerDetailSplitSlot,
    registerRightRailDivider,
    setIsHomeSurface,
  } = useWorkbenchShell();
  useDesktopWindowChrome();

  const workbenchNodeRef = useRef<HTMLDivElement | null>(null);
  const columnNodeRef = useRef<HTMLDivElement | null>(null);
  const prevRailWidthRef = useRef<number | null>(null);
  const prevCollapsedRef = useRef(railCollapsed);
  const activeFlipAnimationsRef = useRef<ActiveLeftRailFlipEntry[]>([]);
  const activeFlipTransitionRef = useRef<SplitTransitionHandle | null>(null);
  const activeBlockingBackdropRef = useRef<HTMLElement | null>(null);
  const startingOwnTransitionRef = useRef(false);

  const clearFlipBlockingBackdrop = useCallback(() => {
    const backdrop = activeBlockingBackdropRef.current;
    if (backdrop) {
      delete backdrop.dataset.flipBlocking;
      activeBlockingBackdropRef.current = null;
    }
  }, []);

  const syncRailWidth = useCallback((rawWidth?: number) => {
    if (activeFlipAnimationsRef.current.length > 0) return;
    const navEl = workbenchNodeRef.current?.querySelector<HTMLElement>(
      ":scope > .dokod-primary-navigation",
    );
    if (!navEl) return;
    const width = Math.round(rawWidth ?? navEl.getBoundingClientRect().width);
    if (width > 0) {
      prevRailWidthRef.current = width;
    }
  }, []);

  const handleWorkbenchRef = useCallback(
    (element: HTMLDivElement | null) => {
      workbenchNodeRef.current = element;
      registerWorkbenchElement(element);
    },
    [registerWorkbenchElement],
  );

  const handleColumnRef = useCallback(
    (element: HTMLDivElement | null) => {
      columnNodeRef.current = element;
      registerColumnElement(element);
    },
    [registerColumnElement],
  );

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
              currentOffsets.set(entry.element, readLeftRailEntryCurrentTx(entry));
            }
          }
        }
        activeFlipAnimationsRef.current = [];
        for (const entry of existing) {
          entry.animation.onfinish = null;
          entry.animation.oncancel = null;
          try {
            entry.animation.cancel();
          } catch {
            // Ignore already-settled animations.
          }
        }
      }
      clearFlipBlockingBackdrop();
      if (!options?.captureCurrentTx) {
        syncRailWidth();
      }
      const handle = activeFlipTransitionRef.current;
      activeFlipTransitionRef.current = null;
      if (handle) {
        if (options?.finishTransition) handle.finish();
        else handle.cancel();
      }
      return currentOffsets;
    },
    [clearFlipBlockingBackdrop, syncRailWidth],
  );

  // A desktop window draws its own controls over the page and has no title bar
  // of its own, so the header row stays as the window's drag handle even when
  // the surface has nothing to put in it.
  const renderedHeader = header
    ? header
    : desktopWindowChromeBridge()
      ? <header className="dokod-topbar" />
      : null;
  const hasTopbar = Boolean(renderedHeader);

  useLayoutEffect(() => {
    setIsHomeSurface(isHomeSurface, hasTopbar);
  }, [hasTopbar, isHomeSurface, setIsHomeSurface]);

  // Keep `prevRailWidthRef` synced across responsive breakpoint changes (e.g.
  // 1280px -> 1920px changing `--dokod-rail-w` from 192px to 220px) so the next
  // collapse/expand computes an exact deltaX without a first-frame jump.
  useLayoutEffect(() => {
    const workbenchEl = workbenchNodeRef.current;
    const navEl = workbenchEl?.querySelector<HTMLElement>(":scope > .dokod-primary-navigation");
    if (!navEl) return;
    syncRailWidth();
    const handleResize = () => syncRailWidth();
    window.addEventListener("resize", handleResize, { passive: true });
    if (typeof ResizeObserver !== "function") {
      return () => window.removeEventListener("resize", handleResize);
    }
    const observer = new ResizeObserver(([entry]) => {
      syncRailWidth(entry?.contentRect.width);
    });
    observer.observe(navEl);
    return () => {
      window.removeEventListener("resize", handleResize);
      observer.disconnect();
    };
  }, [syncRailWidth]);

  // Coordinate concurrent left-rail and right-rail FLIP animations on shared
  // chat elements: if a concurrent split transition (e.g. right-rail auto-dock)
  // starts a replacing WAAPI transform while left-rail FLIP is in flight, re-stack
  // our remaining `composite: "add"` animations on top so both displacements sum.
  useLayoutEffect(() => {
    return subscribeSplitTransitionStart(() => {
      if (startingOwnTransitionRef.current) return;
      const batch = activeFlipAnimationsRef.current;
      if (batch.length === 0) return;
      for (let i = 0; i < batch.length; i += 1) {
        const entry = batch[i]!;
        if (entry.isBackdrop || !entry.element.isConnected) continue;
        if (typeof entry.element.animate !== "function") continue;
        const remainingTx = readLeftRailEntryCurrentTx(entry);
        if (Math.abs(remainingTx) < 0.5) continue;
        const rawElapsed = entry.animation.currentTime;
        const elapsed =
          typeof rawElapsed === "number" && Number.isFinite(rawElapsed) ? rawElapsed : 0;
        const remainingMs = Math.max(16, Math.round(entry.durationMs - elapsed));
        const prevOnFinish = entry.animation.onfinish;
        const prevOnCancel = entry.animation.oncancel;
        entry.animation.onfinish = null;
        entry.animation.oncancel = null;
        try {
          entry.animation.cancel();
        } catch {
          // Ignore already-settled animations.
        }
        try {
          const restacked = entry.element.animate(
            [
              { transform: `translate3d(${remainingTx.toFixed(2)}px, 0, 0)` },
              { transform: "translate3d(0, 0, 0)" },
            ],
            {
              duration: remainingMs,
              easing: entry.easing,
              fill: "none",
              composite: "add",
            },
          );
          if (prevOnFinish) restacked.onfinish = prevOnFinish;
          if (prevOnCancel) restacked.oncancel = prevOnCancel;
          batch[i] = {
            ...entry,
            animation: restacked,
            startX: remainingTx,
            durationMs: remainingMs,
          };
        } catch {
          // Skip if WAAPI is unavailable in the host environment.
        }
      }
    });
  }, []);

  useLayoutEffect(() => {
    const workbenchEl = workbenchNodeRef.current;
    const navEl = workbenchEl?.querySelector<HTMLElement>(":scope > .dokod-primary-navigation");
    const nextWidth = navEl ? Math.round(navEl.getBoundingClientRect().width) : 0;
    const prevWidth = prevRailWidthRef.current;
    const collapsedChanged = prevCollapsedRef.current !== railCollapsed;
    prevCollapsedRef.current = railCollapsed;
    if (nextWidth > 0) {
      prevRailWidthRef.current = nextWidth;
    }
    if (!collapsedChanged || prevWidth === null || nextWidth <= 0) {
      return;
    }

    if (railRestoredByPanelClose) {
      cancelActiveFlipAnimations({ finishTransition: true });
      if (columnNodeRef.current) settleClosedPanelLayout(columnNodeRef.current);
      return;
    }

    const flipPlan = resolveLeftRailFlipPlan({
      prevRailWidth: prevWidth,
      nextRailWidth: nextWidth,
      isCompactViewport,
      reducedMotion: prefersReducedMotion(),
      windowResizing:
        typeof document !== "undefined" &&
        document.documentElement.dataset.windowResizing === "true",
      resizingPane:
        typeof document !== "undefined" &&
        document.documentElement.dataset.resizingPane === "true",
    });

    if (!flipPlan) {
      if (activeFlipAnimationsRef.current.length > 0) {
        cancelActiveFlipAnimations({ finishTransition: true });
      }
      return;
    }

    const interruptedOffsets = cancelActiveFlipAnimations({
      captureCurrentTx: true,
    });

    const targets: Array<{
      readonly element: HTMLElement;
      readonly deltaX: number;
      readonly isBackdrop: boolean;
    }> = [];
    const backdrop = navEl?.querySelector<HTMLElement>(
      ":scope > .dokod-primary-navigation__backdrop",
    );
    if (backdrop) {
      targets.push({ element: backdrop, deltaX: flipPlan.deltaX, isBackdrop: true });
    }

    const columnEl = columnNodeRef.current;
    if (columnEl) {
      const isVisibleMainChatElement = (el: HTMLElement) =>
        el.closest(
          '[data-active="false"], [data-pane-hidden="true"], [data-companion-panel="true"], .dokod-detail-split-slot, [aria-hidden="true"]',
        ) === null;

      const chatSelectors = [
        ".chat-viewport > .chat-column",
        ".chat-dock > .chat-editor",
        ".chat-floating-bottom > .chat-floating-bottom__inner",
      ];
      for (const selector of chatSelectors) {
        const nodes = columnEl.querySelectorAll<HTMLElement>(selector);
        for (const node of nodes) {
          if (isVisibleMainChatElement(node)) {
            targets.push({ element: node, deltaX: flipPlan.centerDeltaX, isBackdrop: false });
          }
        }
      }
    }

    const started: ActiveLeftRailFlipEntry[] = [];
    for (const target of targets) {
      if (typeof target.element.animate !== "function") continue;
      const startX = computeInterruptedLeftRailFlipStartX(
        target.deltaX,
        interruptedOffsets.get(target.element) ?? 0,
      );
      if (startX === 0) continue;
      try {
        const animation = target.element.animate(
          [
            { transform: `translate3d(${startX.toFixed(2)}px, 0, 0)` },
            { transform: "translate3d(0, 0, 0)" },
          ],
          {
            duration: flipPlan.durationMs,
            easing: flipPlan.easing,
            fill: "none",
            ...(target.isBackdrop ? {} : { composite: "add" as const }),
          },
        );
        started.push({
          element: target.element,
          animation,
          startX,
          durationMs: flipPlan.durationMs,
          easing: flipPlan.easing,
          isBackdrop: target.isBackdrop,
        });
      } catch {
        // Skip targets if Web Animations API is unavailable in the host environment.
      }
    }

    if (started.length > 0) {
      if (flipPlan.direction === "close" && backdrop) {
        backdrop.dataset.flipBlocking = "true";
        activeBlockingBackdropRef.current = backdrop;
      }
      activeFlipAnimationsRef.current = started;
      startingOwnTransitionRef.current = true;
      let splitHandle: SplitTransitionHandle;
      try {
        splitHandle = beginSplitTransition(flipPlan.durationMs + 30);
      } finally {
        startingOwnTransitionRef.current = false;
      }
      activeFlipTransitionRef.current = splitHandle;
      const finishBatch = (finished: boolean) => {
        if (activeFlipAnimationsRef.current !== started) return;
        activeFlipAnimationsRef.current = [];
        clearFlipBlockingBackdrop();
        syncRailWidth();
        if (activeFlipTransitionRef.current === splitHandle) {
          activeFlipTransitionRef.current = null;
        }
        if (finished) splitHandle.finish();
        else splitHandle.cancel();
      };
      started[0]!.animation.onfinish = () => finishBatch(true);
      started[0]!.animation.oncancel = () => finishBatch(false);
    }
  }, [cancelActiveFlipAnimations, clearFlipBlockingBackdrop, isCompactViewport, railCollapsed, railRestoredByPanelClose, syncRailWidth]);

  useLayoutEffect(
    () => () => {
      cancelActiveFlipAnimations();
    },
    [cancelActiveFlipAnimations],
  );

  return (
    <div
      ref={handleWorkbenchRef}
      className="dokod-workbench"
      data-rail-collapsed={railCollapsed ? "true" : undefined}
      data-rail-restored={railRestoredByPanelClose ? "true" : undefined}
      {...events}
    >
      {navigation}
      <div
        ref={handleColumnRef}
        className="dokod-workbench-column"
        data-home-surface={isHomeSurface ? "true" : undefined}
        data-has-topbar={hasTopbar ? "true" : undefined}
      >
        {renderedHeader}
        <div className="dokod-workbench-body">
          {children}
        </div>
        <div ref={registerRightRailDivider} className="dokod-right-rail-divider" aria-hidden="true" />
        <div ref={registerDetailSplitSlot} className="dokod-detail-split-slot" />
      </div>
    </div>
  );
}

export function WorkbenchLayout(props: {
  header: ReactNode;
  navigation: ReactNode;
  isHomeSurface?: boolean;
  children: ReactNode;
} & Omit<HTMLAttributes<HTMLDivElement>, "children" | "className">) {
  const outer = useContext(WorkbenchShellContext);
  if (outer.provided) {
    return <WorkbenchLayoutInner {...props} />;
  }
  return (
    <WorkbenchShellProvider>
      <WorkbenchLayoutInner {...props} />
    </WorkbenchShellProvider>
  );
}
