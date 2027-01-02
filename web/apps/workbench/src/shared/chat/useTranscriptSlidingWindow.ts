import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import type { ChatCollapsibleMotionBridge } from "./ChatMarkdown";
import type { ConversationMessagesProps } from "./ConversationMessagesContext";
import type { TranscriptScrollAnchorHandle } from "./ConversationMessagesInsertFlipBoundary";
import type { DokodTranscriptMessage } from "./conversation";
import { isProgrammaticLayoutScroll, yieldProgrammaticLayoutScroll } from "./layoutScrollLock";
import {
  STALLED_LOCAL_WINDOW_EDGE_PX,
  TRANSCRIPT_FILL_STEP_ROWS,
  TRANSCRIPT_FIRST_FRAME_ROWS,
  TRANSCRIPT_FEW_FIRST_FRAME_ROWS,
  TRANSCRIPT_MAX_WINDOW_ROWS,
  TRANSCRIPT_WINDOW_EDGE_PX,
  createInitialWindow,
  createTailWindow,
  expandWindowEarlier,
  expandWindowLater,
  focusWindowOnIndex,
  hasScrollableDescendantInDirection,
  isInteractiveKeyTargetForEdgeExpand,
  mergeRowRanges,
  needsTranscriptWindowReconciliation,
  readSelectionRowRange,
  readVisibleRowRange,
  reconcileTranscriptWindow,
  resolveLocalWindowEdgeExpandDirection,
  resolveWindowBounds,
  shiftWindowAfterHeadRemoval,
  shiftWindowAfterPrepend,
  windowsEqual,
  type TranscriptWindow,
} from "./transcriptWindow";
import type { ConversationMessageRow } from "./useTranscriptRows";
import { useUnreadAssistantReplyShimmer } from "./useUnreadAssistantReplyShimmer";

type TranscriptSlidingWindowOptions = Pick<
  ConversationMessagesProps,
  | "followEndMode"
  | "historyFocused"
  | "silentUnreadRunIds"
  | "focusedMatterByInputId"
  | "readAboveOnly"
  | "fillGradually"
  | "fewRowsFirst"
  | "isAtLiveBottom"
  | "isChasingLiveBottom"
  | "getLiveScrollState"
  | "hasMoreHistory"
  | "onUnreadDigestChange"
  | "onUserCollapseToggleStart"
  | "onProgrammaticScroll"
> & {
  threadId: string;
  messages: readonly DokodTranscriptMessage[];
  rawMessages: readonly DokodTranscriptMessage[];
  rows: readonly ConversationMessageRow[];
  committedRowsRef: RefObject<readonly ConversationMessageRow[]>;
  list: RefObject<HTMLDivElement | null>;
  host: () => HTMLElement | null;
  paneVisible: boolean;
  baselineReady: boolean;
  isRevealScrollActive: (viewport?: HTMLElement | null) => boolean;
  notifyRevealGlideLayoutShift: () => void;
};

export function useTranscriptSlidingWindow({
  threadId,
  messages,
  rawMessages,
  rows,
  committedRowsRef,
  list,
  host,
  paneVisible,
  baselineReady,
  followEndMode,
  historyFocused,
  silentUnreadRunIds,
  focusedMatterByInputId,
  readAboveOnly,
  fillGradually = false,
  fewRowsFirst = false,
  isAtLiveBottom,
  isChasingLiveBottom,
  getLiveScrollState,
  hasMoreHistory,
  onUnreadDigestChange,
  onUserCollapseToggleStart,
  onProgrammaticScroll,
  isRevealScrollActive,
  notifyRevealGlideLayoutShift,
}: TranscriptSlidingWindowOptions) {
  const [firstFrameRows] = useState(fewRowsFirst ? TRANSCRIPT_FEW_FIRST_FRAME_ROWS : TRANSCRIPT_FIRST_FRAME_ROWS);
  const pendingLocalEdgeExpandRef = useRef({ earlier: false, later: false });
  const followEndModeRef = useRef(followEndMode);
  followEndModeRef.current = followEndMode;
  const onUserCollapseToggleStartRef = useRef(onUserCollapseToggleStart);
  onUserCollapseToggleStartRef.current = onUserCollapseToggleStart;
  const onProgrammaticScrollRef = useRef(onProgrammaticScroll);
  onProgrammaticScrollRef.current = onProgrammaticScroll;
  const anchorHandleRef = useRef<TranscriptScrollAnchorHandle | null>(null);

  const [windowState, setWindowState] = useState<{
    readonly threadId: string;
    readonly window: TranscriptWindow;
    readonly jumpRevision: number;
    readonly hydrated: boolean;
  }>(() => ({
    threadId,
    window: createInitialWindow(rows.length, firstFrameRows),
    jumpRevision: 0,
    hydrated: rows.length <= firstFrameRows,
  }));
  const windowTrackRef = useRef<{
    threadId: string;
    headKey: string | null;
    rowCount: number;
  }>({
    threadId,
    headKey: rows[0]?.key ?? null,
    rowCount: rows.length,
  });

  let activeWindowState = windowState;
  const currentHeadKey = rows[0]?.key ?? null;
  const tracked = windowTrackRef.current;
  if (windowState.threadId !== threadId) {
    activeWindowState = {
      threadId,
      window: createInitialWindow(rows.length, firstFrameRows),
      jumpRevision: windowState.jumpRevision + 1,
      hydrated: rows.length <= firstFrameRows,
    };
    windowTrackRef.current = {
      threadId,
      headKey: currentHeadKey,
      rowCount: rows.length,
    };
    setWindowState(activeWindowState);
  } else if (tracked.threadId === threadId && tracked.rowCount === 0 && rows.length > 0) {
    activeWindowState = {
      ...windowState,
      window: createInitialWindow(rows.length, firstFrameRows),
      jumpRevision: windowState.jumpRevision + 1,
      hydrated: rows.length <= firstFrameRows,
    };
    windowTrackRef.current = {
      threadId,
      headKey: currentHeadKey,
      rowCount: rows.length,
    };
    setWindowState(activeWindowState);
  } else if (
    tracked.threadId === threadId &&
    tracked.headKey !== null &&
    rows.length > tracked.rowCount &&
    currentHeadKey !== tracked.headKey
  ) {
    const prependedCount = rows.findIndex((r) => r.key === tracked.headKey);
    if (prependedCount > 0) {
      activeWindowState = {
        ...windowState,
        window: shiftWindowAfterPrepend(
          windowState.window,
          prependedCount,
          rows.length,
          { holdRange: readSelectionRowRange(list.current) },
        ),
      };
      windowTrackRef.current = {
        threadId,
        headKey: currentHeadKey,
        rowCount: rows.length,
      };
      setWindowState(activeWindowState);
    }
  } else if (
    tracked.threadId === threadId &&
    !historyFocused &&
    rows.length < tracked.rowCount &&
    currentHeadKey !== null &&
    currentHeadKey !== tracked.headKey &&
    committedRowsRef.current.findIndex((r) => r.key === currentHeadKey) > 0
  ) {
    const firstDrawnKey = committedRowsRef.current[windowState.window.start]?.key;
    activeWindowState = {
      ...windowState,
      window: shiftWindowAfterHeadRemoval(
        windowState.window,
        rows.findIndex((r) => r.key === firstDrawnKey),
        rows.length,
      ),
    };
    windowTrackRef.current = {
      threadId,
      headKey: currentHeadKey,
      rowCount: rows.length,
    };
    setWindowState(activeWindowState);
  }

  const windowBounds = resolveWindowBounds(activeWindowState.window, rows.length);
  const windowStateRef = useRef(activeWindowState);
  windowStateRef.current = activeWindowState;
  const windowBoundsRef = useRef(windowBounds);
  windowBoundsRef.current = windowBounds;
  useLayoutEffect(() => {
    pendingLocalEdgeExpandRef.current = { earlier: false, later: false };
  }, [activeWindowState.window]);

  const rowIndexByMessageId = useMemo(() => {
    const map = new Map<string, number>();
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const row = rows[rowIndex]!;
      if (row.kind === "message") {
        const id = messages[row.index]?.id;
        if (id) map.set(id, rowIndex);
      } else if (
        row.kind === "tool-group" ||
        row.kind === "live-work" ||
        row.kind === "memory-sync"
      ) {
        for (const msgIdx of row.indices) {
          const id = messages[msgIdx]?.id;
          if (id) map.set(id, rowIndex);
        }
      }
    }
    return map;
  }, [messages, rows]);

  const {
    recheck: recheckUnreadVisibility,
    onUserDownwardScroll,
    acknowledgeLoadedUnreads,
    markAllRepliesRead,
  } = useUnreadAssistantReplyShimmer({
    enabled: followEndMode !== undefined,
    threadId,
    messages,
    rawMessages,
    silentRunIds: silentUnreadRunIds,
    focusedMatterByInputId,
    readAboveOnly,
    isAtLiveBottom: Boolean(isAtLiveBottom),
    isChasingLiveBottom: Boolean(isChasingLiveBottom),
    getLiveScrollState,
    baselineReady,
    hasMoreOlder: Boolean(hasMoreHistory),
    historyFocused: Boolean(historyFocused),
    followEndMode,
    paneVisible,
    listRef: list,
    rowIndexByMessageId,
    windowStart: windowBounds.start,
    windowEnd: windowBounds.end,
    onUnreadDigestChange,
  });
  const recheckUnreadVisibilityRef = useRef(recheckUnreadVisibility);
  recheckUnreadVisibilityRef.current = recheckUnreadVisibility;

  const isWindowDetached = useCallback((viewport: HTMLElement | null): boolean => {
    if (followEndModeRef.current === "detached") return true;
    if (followEndModeRef.current === "following") return false;
    return (
      Boolean(viewport) &&
      viewport!.clientHeight > 0 &&
      viewport!.scrollHeight - viewport!.scrollTop - viewport!.clientHeight >=
        viewport!.clientHeight
    );
  }, []);

  const computeReconciledWindow = useCallback(
    (win: TranscriptWindow, totalRows: number): TranscriptWindow => {
      if (!needsTranscriptWindowReconciliation(win, totalRows)) {
        return win;
      }
      const bounds = resolveWindowBounds(win, totalRows);
      if (bounds.end - bounds.start <= TRANSCRIPT_MAX_WINDOW_ROWS) {
        return reconcileTranscriptWindow(win, totalRows, {
          detached: followEndModeRef.current === "detached",
        });
      }
      const viewport = host();
      if (isRevealScrollActive(viewport)) {
        return win;
      }
      const selectionRange = readSelectionRowRange(list.current);
      const visibleRange = readVisibleRowRange(list.current, viewport);
      return reconcileTranscriptWindow(win, totalRows, {
        detached: isWindowDetached(viewport),
        holdRange: mergeRowRanges(visibleRange, selectionRange),
      });
    },
    [host, isRevealScrollActive, isWindowDetached, list],
  );

  useLayoutEffect(() => {
    const cur = windowStateRef.current;
    if (cur.threadId !== threadId) return;
    windowTrackRef.current = {
      threadId,
      headKey: rows[0]?.key ?? null,
      rowCount: rows.length,
    };
    const reconciled = computeReconciledWindow(cur.window, rows.length);
    if (!windowsEqual(reconciled, cur.window)) {
      setWindowState((prev) => {
        if (prev.threadId !== threadId) return prev;
        const next = computeReconciledWindow(prev.window, committedRowsRef.current.length);
        if (windowsEqual(next, prev.window)) return prev;
        return {
          ...prev,
          window: next,
        };
      });
    }
  }, [threadId, computeReconciledWindow, followEndMode, rows, committedRowsRef]);

  const windowOversized = windowBounds.end - windowBounds.start > TRANSCRIPT_MAX_WINDOW_ROWS;
  useEffect(() => {
    if (!paneVisible || !windowOversized) return;
    let rafId: number | null = null;
    const tightenAfterSelectionChange = () => {
      rafId = null;
      const cur = windowStateRef.current;
      if (cur.threadId !== threadId) return;
      const next = computeReconciledWindow(cur.window, committedRowsRef.current.length);
      if (windowsEqual(next, cur.window)) return;
      startTransition(() => {
        setWindowState((prev) => {
          if (prev.threadId !== cur.threadId) return prev;
          const reconciled = computeReconciledWindow(
            prev.window,
            committedRowsRef.current.length,
          );
          if (windowsEqual(reconciled, prev.window)) return prev;
          return { ...prev, window: reconciled };
        });
      });
    };
    const scheduleTighten = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(tightenAfterSelectionChange);
    };
    document.addEventListener("selectionchange", scheduleTighten);
    scheduleTighten();
    return () => {
      document.removeEventListener("selectionchange", scheduleTighten);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [threadId, computeReconciledWindow, paneVisible, windowOversized, committedRowsRef]);

  useEffect(() => {
    if (!paneVisible || fillGradually) return;
    if (activeWindowState.hydrated) return;
    if (rows.length <= firstFrameRows) return;
    const raf = window.requestAnimationFrame(() => {
      startTransition(() => {
        setWindowState((prev) => {
          if (prev.threadId !== threadId || prev.hydrated) return prev;
          const target = createTailWindow(committedRowsRef.current.length);
          const nextWindow =
            prev.window.end === null && target.start < prev.window.start
              ? target
              : prev.window;
          return {
            ...prev,
            window: nextWindow,
            hydrated: true,
          };
        });
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeWindowState.hydrated, threadId, paneVisible, rows.length, firstFrameRows, committedRowsRef, fillGradually]);

  const windowStart = activeWindowState.window.start;
  const fillStep = useCallback(() => {
    setWindowState((prev) => {
      if (prev.threadId !== threadId || prev.hydrated) return prev;
      const target = createTailWindow(committedRowsRef.current.length).start;
      const start = Math.max(target, prev.window.start - TRANSCRIPT_FILL_STEP_ROWS);
      const grows = prev.window.end === null && start < prev.window.start;
      return {
        ...prev,
        window: grows ? { start, end: null } : prev.window,
        hydrated: !grows || start === target,
      };
    });
  }, [committedRowsRef, threadId]);
  // Rows added above a transcript shorter than its viewport would push it down, so those come before the paint.
  useLayoutEffect(() => {
    if (!fillGradually || !paneVisible || activeWindowState.hydrated) return;
    const viewport = host();
    if (viewport && viewport.clientHeight > 0 && viewport.scrollHeight <= viewport.clientHeight) fillStep();
  }, [activeWindowState.hydrated, windowStart, paneVisible, rows.length, fillGradually, fillStep, host]);
  useEffect(() => {
    if (!fillGradually || !paneVisible || activeWindowState.hydrated) return;
    if (rows.length <= firstFrameRows) return;
    let cancelled = false;
    let cancelIdle = () => {};
    const grow = () => startTransition(fillStep);
    const raf = window.requestAnimationFrame(() => {
      const motion = host()?.closest('[data-slot="dialog-content"]')?.getAnimations() ?? [];
      void Promise.allSettled(motion.map((animation) => animation.finished)).then(() => {
        if (cancelled) return;
        if (typeof window.requestIdleCallback === "function") {
          const id = window.requestIdleCallback(grow, { timeout: 300 });
          cancelIdle = () => window.cancelIdleCallback(id);
        } else {
          const timer = window.setTimeout(grow, 32);
          cancelIdle = () => window.clearTimeout(timer);
        }
      });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
      cancelIdle();
    };
  }, [activeWindowState.hydrated, windowStart, paneVisible, rows.length, firstFrameRows, fillGradually, fillStep, host]);

  const expandLocalWindowCoalesced = useCallback(
    (direction: "earlier" | "later"): boolean => {
      if (pendingLocalEdgeExpandRef.current[direction]) return false;
      const total = committedRowsRef.current.length;
      const cur = windowStateRef.current;
      const bounds = resolveWindowBounds(cur.window, total);
      if (direction === "earlier" ? bounds.earlierCount <= 0 : bounds.laterCount <= 0) {
        return false;
      }
      pendingLocalEdgeExpandRef.current[direction] = true;
      const holdRange = readSelectionRowRange(list.current);
      const preserveLiveTail = !isWindowDetached(host());
      startTransition(() => {
        setWindowState((prev) => {
          if (prev.threadId !== cur.threadId) return prev;
          const next =
            direction === "earlier"
              ? expandWindowEarlier(prev.window, committedRowsRef.current.length, {
                  holdRange,
                  preserveLiveTail,
                })
              : expandWindowLater(prev.window, committedRowsRef.current.length, {
                  holdRange,
                });
          if (windowsEqual(next, prev.window)) {
            pendingLocalEdgeExpandRef.current[direction] = false;
            return prev;
          }
          return { ...prev, window: next, hydrated: true };
        });
      });
      return true;
    },
    [host, isWindowDetached, list, committedRowsRef],
  );

  useEffect(() => {
    if (!paneVisible) return;
    const viewport = host();
    if (!viewport) return;
    let rafId: number | null = null;
    let suppressScrollCheckRafId: number | null = null;
    let suppressScrollCheck = false;
    const isScrollEdgeCheckBlocked = () =>
      suppressScrollCheck ||
      isRevealScrollActive(viewport) ||
      isProgrammaticLayoutScroll(viewport, viewport.scrollTop);
    const checkEdges = () => {
      rafId = null;
      if (!windowStateRef.current.hydrated || isScrollEdgeCheckBlocked()) return;
      if (viewport.clientHeight <= 0) return;
      const total = committedRowsRef.current.length;
      const cur = windowStateRef.current;
      const bounds = resolveWindowBounds(cur.window, total);
      const distanceFromTop = viewport.scrollTop;
      const distanceFromBottom =
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
      if (bounds.earlierCount > 0 && distanceFromTop < TRANSCRIPT_WINDOW_EDGE_PX) {
        expandLocalWindowCoalesced("earlier");
      } else if (
        bounds.laterCount > 0 &&
        distanceFromBottom < TRANSCRIPT_WINDOW_EDGE_PX
      ) {
        expandLocalWindowCoalesced("later");
      } else if (bounds.laterCount === 0 && cur.window.end !== null) {
        startTransition(() => {
          setWindowState((prev) => {
            if (prev.threadId !== cur.threadId || prev.window.end === null) return prev;
            const prevBounds = resolveWindowBounds(
              prev.window,
              committedRowsRef.current.length,
            );
            if (prevBounds.laterCount > 0) return prev;
            return {
              ...prev,
              window: { start: prevBounds.start, end: null },
              hydrated: true,
            };
          });
        });
      }
    };
    const onScroll = () => {
      if (isScrollEdgeCheckBlocked()) return;
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(checkEdges);
    };
    const handleExplicitEdgeIntent = (intent: "up" | "down") => {
      const total = committedRowsRef.current.length;
      const bounds = resolveWindowBounds(windowStateRef.current.window, total);
      const direction = resolveLocalWindowEdgeExpandDirection({
        scrollTop: viewport.scrollTop,
        scrollHeight: viewport.scrollHeight,
        clientHeight: viewport.clientHeight,
        earlierCount: bounds.earlierCount,
        laterCount: bounds.laterCount,
        edgeThresholdPx: STALLED_LOCAL_WINDOW_EDGE_PX,
        intent,
      });
      if (!direction) return;
      yieldProgrammaticLayoutScroll(viewport);
      if (expandLocalWindowCoalesced(direction)) {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        suppressScrollCheck = true;
        if (suppressScrollCheckRafId !== null) {
          window.cancelAnimationFrame(suppressScrollCheckRafId);
        }
        suppressScrollCheckRafId = window.requestAnimationFrame(() => {
          suppressScrollCheckRafId = null;
          suppressScrollCheck = false;
        });
      }
    };
    const onWheel = (event: WheelEvent) => {
      const intent =
        event.deltaY < 0 ? "up" : event.deltaY > 0 ? "down" : null;
      if (!intent) return;
      if (hasScrollableDescendantInDirection(event.target, viewport, intent)) {
        return;
      }
      handleExplicitEdgeIntent(intent);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) {
        return;
      }
      if (isInteractiveKeyTargetForEdgeExpand(event.target)) {
        return;
      }
      if (
        event.key === "ArrowUp" ||
        event.key === "Home" ||
        event.key === "PageUp" ||
        (event.key === " " && event.shiftKey)
      ) {
        handleExplicitEdgeIntent("up");
      } else if (
        event.key === "ArrowDown" ||
        event.key === "End" ||
        event.key === "PageDown" ||
        (event.key === " " && !event.shiftKey)
      ) {
        handleExplicitEdgeIntent("down");
      }
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    viewport.addEventListener("wheel", onWheel, { passive: true });
    viewport.addEventListener("keydown", onKeyDown);
    return () => {
      viewport.removeEventListener("scroll", onScroll);
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("keydown", onKeyDown);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (suppressScrollCheckRafId !== null) {
        window.cancelAnimationFrame(suppressScrollCheckRafId);
      }
    };
  }, [threadId, expandLocalWindowCoalesced, host, isRevealScrollActive, paneVisible, committedRowsRef]);

  const ensureRowMounted = useCallback(
    (targetRowIndex: number): boolean => {
      const total = committedRowsRef.current.length;
      if (targetRowIndex < 0 || targetRowIndex >= total) return false;
      const cur = windowStateRef.current;
      const next = focusWindowOnIndex(cur.window, targetRowIndex, total);
      if (windowsEqual(next, cur.window)) return false;
      flushSync(() => {
        setWindowState((prev) => ({
          ...prev,
          window: next,
          jumpRevision: prev.jumpRevision + 1,
          hydrated: true,
        }));
      });
      return true;
    },
    [committedRowsRef],
  );

  const collapsibleMotionBridge = useMemo<ChatCollapsibleMotionBridge>(
    () => ({
      onUserToggleStart: () => {
        anchorHandleRef.current?.notifyManualToggleStart();
        onUserCollapseToggleStartRef.current?.();
      },
      syncProgrammaticScroll: () => {
        onProgrammaticScrollRef.current?.();
        anchorHandleRef.current?.refreshAnchor();
      },
    }),
    [],
  );

  const syncProgrammaticScrollForInsert = useCallback(() => {
    notifyRevealGlideLayoutShift();
    onProgrammaticScrollRef.current?.();
  }, [notifyRevealGlideLayoutShift]);

  return {
    setWindowState,
    windowJumpRevision: activeWindowState.jumpRevision,
    filling: fillGradually && !activeWindowState.hydrated,
    windowBounds,
    windowStateRef,
    windowBoundsRef,
    recheckUnreadVisibilityRef,
    onUserDownwardScroll,
    acknowledgeLoadedUnreads,
    markAllRepliesRead,
    ensureRowMounted,
    collapsibleMotionBridge,
    anchorHandleRef,
    onProgrammaticScrollRef,
    syncProgrammaticScrollForInsert,
  };
}
