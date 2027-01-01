import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import type { DokodTranscriptMessage } from "./conversation";
import { isProgrammaticRevealActive } from "./revealScrollMotion";
import {
  collectLoadedUnreadIdsAboveViewport,
  collectUnreadIdsBelowViewport,
  createThreadUnreadAssistantReplyTracker,
  createUnreadDigestPublishKey,
  createUnreadReplyViewportController,
  isDocumentWindowFocused,
  isElementOrAncestorInert,
  isUserAttentive,
  selectUnreadReplyReadTargetNode,
  selectUnreadReplyTargetNode,
  type ThreadUnreadAssistantReplyTracker,
  type UnreadAssistantDigest,
  type UnreadReplyViewportController,
  type UnreadShimmerIntersectionEntry,
  type UnreadShimmerObserverLike,
  type ViewportRectLike,
} from "./unreadAssistantReplyState";
import { normalizeMessageOrdinal, threadReadHighWaterStore } from "./threadReadPosition";

function escapeAttributeValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

function readDocumentHidden(): boolean {
  return typeof document !== "undefined" ? document.hidden : false;
}

export function readWindowFocused(): boolean {
  if (typeof document === "undefined") return true;
  const hasFocus =
    typeof document.hasFocus === "function" ? document.hasFocus() : true;
  return isDocumentWindowFocused({
    documentHidden: document.hidden,
    hasFocus,
  });
}

/** Outlasts the read dwell, so what a scroll brings into view can still be read once it stops. */
const READER_SCROLL_ATTENTION_MS = 1_000;
const readerScrolledAt = new WeakMap<Element, number>();

/** Records that the reader is scrolling this conversation. Never call it for scrolling done by the page. */
export function noteReaderScroll(viewport: Element): void {
  readerScrolledAt.set(viewport, performance.now());
}

/**
 * Whether the reader is looking at this conversation. macOS scrolls the window under the pointer
 * without focusing it, so having just scrolled here counts as much as window focus.
 */
export function isReaderAtConversation(viewport: Element | null): boolean {
  if (readWindowFocused()) return true;
  if (!viewport || readDocumentHidden()) return false;
  const scrolledAt = readerScrolledAt.get(viewport);
  return scrolledAt !== undefined && performance.now() - scrolledAt <= READER_SCROLL_ATTENTION_MS;
}

function resolveConversationViewport(
  listEl: HTMLDivElement | null,
): HTMLElement | null {
  return (
    listEl?.closest<HTMLElement>(".chat-viewport") ??
    listEl?.closest<HTMLElement>("[data-agent-conversation-host]") ??
    null
  );
}

export function readChatDockRect(viewport: HTMLElement): ViewportRectLike | null {
  const dockEl =
    viewport.parentElement?.querySelector<HTMLElement>(":scope > .chat-dock") ??
    null;
  if (!dockEl || dockEl.offsetHeight <= 0) return null;
  return dockEl.getBoundingClientRect();
}

/**
 * Resolves the scroll-alignment target inside a transcript row (preferring
 * non-empty `.chat-markdown`, falling back to `row` so truncated/pre-hydration
 * replies can still be scrolled into view).
 */
export function resolveUnreadReplyBodyElement(row: HTMLElement): HTMLElement {
  return selectUnreadReplyTargetNode(row, [
    row.querySelector<HTMLElement>(
      '[data-agent-quote-role="assistant"] > .chat-markdown',
    ),
    row.querySelector<HTMLElement>(".chat-markdown"),
  ]);
}

/**
 * Resolves the readable content target for unread dwell read-acknowledgement.
 * Returns `null` while `.chat-markdown` is empty or `data-body-truncated="true"`
 * has no rendered body text, preventing expand buttons or row padding from
 * advancing read state before actual content is visible.
 */
export function resolveUnreadReplyReadTargetElement(
  row: HTMLElement,
): HTMLElement | null {
  return selectUnreadReplyReadTargetNode(
    row,
    [
      row.querySelector<HTMLElement>(
        '[data-agent-quote-role="assistant"] > .chat-markdown',
      ),
      row.querySelector<HTMLElement>(".chat-markdown"),
    ],
    { bodyTruncated: row.getAttribute("data-body-truncated") === "true" },
  );
}

const CAPTURE_PASSIVE_LISTENER_OPTIONS: AddEventListenerOptions = {
  capture: true,
  passive: true,
};

export interface UnreadAssistantReplyShimmerHandle {
  readonly recheck: () => void;
  readonly onUserDownwardScroll: (event: { readonly reachedLiveBottom: boolean }) => void;
  readonly acknowledgeLoadedUnreads: () => void;
  readonly markAllRepliesRead: (through?: number) => void;
}

export interface UnreadLiveScrollState {
  readonly mode: "following" | "detached";
  readonly isAtLiveBottom: boolean;
  readonly isChasing: boolean;
  readonly isTopAnchored: boolean;
  readonly isUserInteracting: boolean;
  readonly hasLaterRows: boolean;
  readonly scrolledPastScreen: boolean;
}

export interface UseUnreadAssistantReplyShimmerOptions {
  readonly enabled: boolean;
  readonly threadId: string;
  readonly messages: readonly DokodTranscriptMessage[];
  readonly rawMessages: readonly DokodTranscriptMessage[];
  readonly silentRunIds?: readonly string[];
  readonly focusedMatterByInputId?: Readonly<Record<string, string>>;
  readonly readAboveOnly?: boolean;
  readonly isAtLiveBottom: boolean;
  /** True while smooth bottom-chasing is actively converging toward the live end. */
  readonly isChasingLiveBottom?: boolean;
  /**
   * Synchronous live getter reading the latest scroll host state and DOM viewport
   * geometry at effect execution time, avoiding stale render-captured booleans
   * when new messages and height growth land in the same React commit.
   */
  readonly getLiveScrollState?: () => UnreadLiveScrollState;
  readonly baselineReady: boolean;
  readonly hasMoreOlder?: boolean;
  readonly historyFocused?: boolean;
  readonly followEndMode: "following" | "detached" | undefined;
  readonly paneVisible: boolean;
  readonly listRef: RefObject<HTMLDivElement | null>;
  readonly rowIndexByMessageId: ReadonlyMap<string, number>;
  readonly windowStart: number;
  readonly windowEnd: number;
  readonly onUnreadDigestChange?: (
    digest: UnreadAssistantDigest,
    threadId: string,
    baselineReady: boolean,
  ) => void;
}

const EMPTY_DIGEST: UnreadAssistantDigest = {
  count: 0,
  overflowed: false,
  maxCount: 32,
  firstUnreadId: null,
  unreadIds: [],
  belowUnreadIds: [],
};

export function useUnreadAssistantReplyShimmer({
  enabled,
  threadId,
  messages,
  rawMessages,
  silentRunIds,
  focusedMatterByInputId,
  readAboveOnly = false,
  isAtLiveBottom,
  isChasingLiveBottom = false,
  getLiveScrollState,
  baselineReady,
  hasMoreOlder = false,
  historyFocused = false,
  followEndMode,
  paneVisible,
  listRef,
  rowIndexByMessageId,
  windowStart,
  windowEnd,
  onUnreadDigestChange,
}: UseUnreadAssistantReplyShimmerOptions): UnreadAssistantReplyShimmerHandle {
  const onUnreadDigestChangeRef = useRef(onUnreadDigestChange);
  onUnreadDigestChangeRef.current = onUnreadDigestChange;
  const getLiveScrollStateRef = useRef(getLiveScrollState);
  getLiveScrollStateRef.current = getLiveScrollState;
  const lastPublishedDigestKeyRef = useRef<string>("");
  const publishDigest = (
    targetThreadId: string,
    digest: UnreadAssistantDigest,
    confirmedBaseline: boolean,
    belowUnreadIds: readonly string[] = [],
  ) => {
    const resolved: UnreadAssistantDigest = { ...digest, belowUnreadIds };
    const nextKey = `${confirmedBaseline}:${createUnreadDigestPublishKey(targetThreadId, resolved)}`;
    if (nextKey === lastPublishedDigestKeyRef.current) return;
    lastPublishedDigestKeyRef.current = nextKey;
    onUnreadDigestChangeRef.current?.(resolved, targetThreadId, confirmedBaseline);
  };
  const [documentHidden, setDocumentHidden] = useState<boolean>(readDocumentHidden);
  const [windowFocused, setWindowFocused] = useState<boolean>(readWindowFocused);
  const [viewportInert, setViewportInert] = useState<boolean>(false);
  const windowFocusedRef = useRef<boolean>(windowFocused);
  windowFocusedRef.current = windowFocused;
  const viewportInertRef = useRef<boolean>(viewportInert);
  viewportInertRef.current = viewportInert;

  useEffect(() => {
    if (!enabled || typeof document === "undefined") return;
    let blurCheckTimer: number | null = null;

    const clearBlurCheckTimer = () => {
      if (blurCheckTimer !== null && typeof window !== "undefined") {
        window.clearTimeout(blurCheckTimer);
        blurCheckTimer = null;
      }
    };

    const applyVisibilityAndFocus = (hidden: boolean, focused: boolean) => {
      if (hidden) {
        wasBlurredInViewRef.current = false;
        pendingWindowRefocusConvergeRef.current = false;
      } else if (!focused) {
        wasBlurredInViewRef.current = paneVisibleRef.current && !viewportInertRef.current;
      } else if (wasBlurredInViewRef.current) {
        wasBlurredInViewRef.current = false;
        pendingWindowRefocusConvergeRef.current = true;
      }
      windowFocusedRef.current = focused;
      setDocumentHidden(hidden);
      setWindowFocused(focused);
    };

    const syncVisibilityAndFocus = () => {
      clearBlurCheckTimer();
      const hidden = document.hidden;
      const focused = readWindowFocused();
      applyVisibilityAndFocus(hidden, focused);
    };

    const handleWindowFocus = () => {
      clearBlurCheckTimer();
      const hidden = document.hidden;
      applyVisibilityAndFocus(hidden, !hidden);
    };

    const handleWindowBlur = () => {
      if (document.hidden) {
        clearBlurCheckTimer();
        applyVisibilityAndFocus(true, false);
        return;
      }
      // If `document.hasFocus()` already flipped to false, update immediately so
      // replies arriving before the next task cannot slip through as focused.
      if (!readWindowFocused()) {
        clearBlurCheckTimer();
        applyVisibilityAndFocus(false, false);
        return;
      }
      // Otherwise `blur` may be a focus transfer into a same-page `<iframe>`
      // (where top-level `document.hasFocus()` stays true) or a browser that
      // updates `hasFocus()` on the next task; re-check once after settling.
      if (typeof window === "undefined") {
        syncVisibilityAndFocus();
        return;
      }
      clearBlurCheckTimer();
      blurCheckTimer = window.setTimeout(() => {
        blurCheckTimer = null;
        syncVisibilityAndFocus();
      }, 0);
    };

    // When focus was inside a same-page `<iframe>`, switching back from another
    // app may not emit a top-level `window` `focus` event; refresh on the first
    // interaction or focusin once unfocused.
    const handlePotentialFocusReturn = () => {
      if (windowFocusedRef.current && !document.hidden) return;
      syncVisibilityAndFocus();
    };

    syncVisibilityAndFocus();

    document.addEventListener("visibilitychange", syncVisibilityAndFocus);
    document.addEventListener(
      "focusin",
      handlePotentialFocusReturn,
      CAPTURE_PASSIVE_LISTENER_OPTIONS,
    );
    if (typeof window !== "undefined") {
      window.addEventListener("focus", handleWindowFocus);
      window.addEventListener("blur", handleWindowBlur);
    }
    return () => {
      clearBlurCheckTimer();
      document.removeEventListener("visibilitychange", syncVisibilityAndFocus);
      document.removeEventListener(
        "focusin",
        handlePotentialFocusReturn,
        CAPTURE_PASSIVE_LISTENER_OPTIONS,
      );
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", handleWindowFocus);
        window.removeEventListener("blur", handleWindowBlur);
      }
    };
  }, [enabled]);

  const hasMessages = messages.length > 0;
  useEffect(() => {
    if (!enabled || typeof MutationObserver === "undefined") {
      viewportInertRef.current = false;
      setViewportInert(false);
      return;
    }
    const anchor =
      resolveConversationViewport(listRef.current) ?? listRef.current;
    if (!anchor) return;
    const syncInert = () => {
      const nextInert = isElementOrAncestorInert(anchor);
      if (nextInert !== viewportInertRef.current) {
        viewportInertRef.current = nextInert;
        setViewportInert(nextInert);
        if (nextInert) {
          controllerRef.current?.tearDown(false);
        }
      }
    };
    syncInert();
    const observer = new MutationObserver(syncInert);
    let current: HTMLElement | null = anchor;
    while (current) {
      observer.observe(current, {
        attributes: true,
        attributeFilter: ["inert"],
      });
      current = current.parentElement;
    }
    return () => {
      observer.disconnect();
    };
  }, [enabled, hasMessages, listRef, paneVisible, threadId]);

  const trackerRef = useRef<{
    threadId: string;
    tracker: ThreadUnreadAssistantReplyTracker;
  } | null>(null);

  const prevThreadIdRef = useRef<string>(threadId);
  const wasBlurredInViewRef = useRef<boolean>(false);
  const pendingWindowRefocusConvergeRef = useRef<boolean>(false);
  const pendingDownwardScrollRef = useRef<{ readonly reachedLiveBottom: boolean } | null>(
    null,
  );
  const pendingJumpToBottomConvergeRef = useRef<boolean>(false);
  const [observedViewport, setObservedViewport] = useState<HTMLElement | null>(null);
  const recheckVisibilityRef = useRef<(() => void) | null>(null);
  const scheduleRecheckRef = useRef<(() => void) | null>(null);
  const markAllRepliesReadRef = useRef<(through?: number) => void>(() => {});
  const [unreadRevision, setUnreadRevision] = useState(0);
  useEffect(() => {
    if (!enabled || !paneVisible) return;
    return threadReadHighWaterStore.subscribeUnreadReplies?.((id) => {
      if (id === threadId) setUnreadRevision((revision) => revision + 1);
    });
  }, [enabled, paneVisible, threadId]);
  const acknowledgeLoadedUnreadsRef = useRef<() => void>(() => {});
  const paneVisibleRef = useRef<boolean>(paneVisible);
  paneVisibleRef.current = paneVisible;

  const checkLiveUserAttentiveRef = useRef<() => boolean>(() => false);
  checkLiveUserAttentiveRef.current = () => {
    const anchor =
      resolveConversationViewport(listRef.current) ?? listRef.current;
    const liveInert = isElementOrAncestorInert(anchor);
    if (liveInert) {
      if (!viewportInertRef.current) {
        viewportInertRef.current = true;
        setViewportInert(true);
      }
      return false;
    }
    if (viewportInertRef.current) {
      viewportInertRef.current = false;
      setViewportInert(false);
    }
    if (!readWindowFocused()) {
      if (windowFocusedRef.current) {
        windowFocusedRef.current = false;
        setWindowFocused(false);
      }
      return paneVisibleRef.current && isReaderAtConversation(anchor);
    }
    return paneVisibleRef.current && !viewportInertRef.current && windowFocusedRef.current;
  };

  const onUnreadChangedRef = useRef<
    (tracker: ThreadUnreadAssistantReplyTracker) => void
  >(() => {});

  const controllerRef = useRef<UnreadReplyViewportController<HTMLElement> | null>(
    null,
  );
  if (!controllerRef.current) {
    controllerRef.current = createUnreadReplyViewportController<HTMLElement>({
      checkUserAttentive: () => checkLiveUserAttentiveRef.current(),
      createObserver: (callback, observerOptions): UnreadShimmerObserverLike | null => {
        if (typeof IntersectionObserver === "undefined") return null;
        const io = new IntersectionObserver(
          (entries) => {
            callback(entries as unknown as readonly UnreadShimmerIntersectionEntry[]);
          },
          {
            root: observerOptions.root,
            rootMargin: observerOptions.rootMargin,
            threshold: [...observerOptions.threshold],
          },
        );
        return {
          observe: (target) => io.observe(target as unknown as Element),
          unobserve: (target) => io.unobserve(target as unknown as Element),
          disconnect: () => io.disconnect(),
        };
      },
      getDockRect: readChatDockRect,
      isProgrammaticRevealActive,
      onUnreadChanged: (tracker) => onUnreadChangedRef.current(tracker),
      prefersReducedMotion,
      setTimeout: (callback, ms) => window.setTimeout(callback, ms),
      clearTimeout: (timerId) => window.clearTimeout(timerId),
    });
  }

  // Tear down all state on thread change, disable, or unmount.
  useEffect(() => {
    const controller = controllerRef.current!;
    const resetPending = () => {
      lastPublishedDigestKeyRef.current = "";
      wasBlurredInViewRef.current = false;
      pendingWindowRefocusConvergeRef.current = false;
      pendingDownwardScrollRef.current = null;
      pendingJumpToBottomConvergeRef.current = false;
      recheckVisibilityRef.current = null;
    };
    resetPending();
    setObservedViewport(null);
    if (!enabled || !threadId) {
      trackerRef.current = null;
      acknowledgeLoadedUnreadsRef.current = () => {};
      markAllRepliesReadRef.current = () => {};
      controller.tearDown(true);
      publishDigest(threadId, EMPTY_DIGEST, false);
      return;
    }
    if (trackerRef.current?.threadId !== threadId) {
      controller.tearDown(true);
      trackerRef.current = {
        threadId,
        tracker: createThreadUnreadAssistantReplyTracker({ threadId }),
      };
    }
    return () => {
      resetPending();
      controller.tearDown(true);
    };
  }, [enabled, threadId]);

  useEffect(() => {
    const controller = controllerRef.current!;
    const threadChanged = prevThreadIdRef.current !== threadId;
    prevThreadIdRef.current = threadId;
    // Read live focus/visibility/inert synchronously so replies arriving right
    // after `blur` or overlay `inert` cannot slip through against stale React state.
    const liveDocumentHidden = enabled ? readDocumentHidden() : documentHidden;
    const liveWindowFocused = enabled ? readWindowFocused() : windowFocused;
    const liveViewportInert = enabled
      ? isElementOrAncestorInert(
          resolveConversationViewport(listRef.current) ?? listRef.current,
        )
      : false;
    if (enabled) {
      if (liveDocumentHidden !== documentHidden) {
        setDocumentHidden(liveDocumentHidden);
      }
      if (liveWindowFocused !== windowFocused) {
        windowFocusedRef.current = liveWindowFocused;
        setWindowFocused(liveWindowFocused);
      }
      if (liveViewportInert !== viewportInert) {
        viewportInertRef.current = liveViewportInert;
        setViewportInert(liveViewportInert);
      }
    }
    const isPresent =
      enabled &&
      isUserAttentive({
        paneVisible,
        documentHidden: liveDocumentHidden,
        hasFocus: liveWindowFocused,
        viewportInert: liveViewportInert,
      });
    if (!enabled || !threadId) {
      wasBlurredInViewRef.current = false;
      pendingWindowRefocusConvergeRef.current = false;
      controller.tearDown(true);
      return;
    }

    if (threadChanged || trackerRef.current?.threadId !== threadId) {
      wasBlurredInViewRef.current = false;
      pendingWindowRefocusConvergeRef.current = false;
      controller.tearDown(true);
      trackerRef.current = {
        threadId,
        tracker: createThreadUnreadAssistantReplyTracker({ threadId }),
      };
    }

    const tracker = trackerRef.current.tracker;
    const listEl = listRef.current;
    const viewport = resolveConversationViewport(listEl);
    // Scrolling here without window focus lets replies on screen be read. Replies that
    // arrive then still start unread, so only `isPresent` consumes them on arrival.
    const isReading =
      isPresent ||
      isUserAttentive({
        paneVisible,
        documentHidden: liveDocumentHidden,
        hasFocus: isReaderAtConversation(viewport),
        viewportInert: liveViewportInert,
      });

    let loadedMinOrdinal = 0;
    let loadedMaxOrdinal = 0;
    let loadedMetadataReady = false;
    const loadedMessageIds = new Set<string>();
    const ensureLoadedMetadata = () => {
      if (loadedMetadataReady) return;
      loadedMetadataReady = true;
      for (const msg of rawMessages) {
        if (msg.threadId && msg.threadId !== threadId) {
          continue;
        }
        loadedMessageIds.add(msg.id);
        const ord = normalizeMessageOrdinal(msg.ordinal);
        if (ord <= 0) continue;
        if (loadedMinOrdinal === 0 || ord < loadedMinOrdinal) {
          loadedMinOrdinal = ord;
        }
        if (ord > loadedMaxOrdinal) {
          loadedMaxOrdinal = ord;
        }
      }
    };

    const readRowRect = (id: string): ViewportRectLike | null => {
      if (!listEl) return null;
      const escaped = escapeAttributeValue(id);
      const row = listEl.querySelector<HTMLElement>(
        `.chat-row[data-chat-message="${escaped}"]`,
      );
      if (!row) return null;
      const targetRect = resolveUnreadReplyBodyElement(row).getBoundingClientRect();
      return targetRect.height > 0 ? targetRect : row.getBoundingClientRect();
    };

    const resolveLiveFollowFlags = () => {
      const live = getLiveScrollStateRef.current?.();
      if (live) {
        const liveMode: "following" | "detached" = historyFocused
          ? "detached"
          : live.mode;
        const liveAtBottom =
          liveMode === "following" &&
          live.isAtLiveBottom &&
          !live.isTopAnchored &&
          !live.scrolledPastScreen &&
          !historyFocused;
        // While still in `following` mode (including smooth chasing, temporary
        // stationary touch/pointer holds, or pre-ResizeObserver live growth) and
        // neither top-anchored nor viewing an earlier slice, suppress downward
        // unread jump pills so they never flash during normal live following.
        const liveFollowingTail =
          liveMode === "following" &&
          !live.isTopAnchored &&
          !live.hasLaterRows &&
          !historyFocused;
        return { liveMode, liveAtBottom, liveFollowingTail };
      }
      const liveMode = historyFocused ? ("detached" as const) : followEndMode;
      const liveAtBottom =
        liveMode === "following" && isAtLiveBottom && !historyFocused;
      const liveFollowingTail =
        liveMode === "following" &&
        (isAtLiveBottom || isChasingLiveBottom) &&
        !historyFocused;
      return { liveMode, liveAtBottom, liveFollowingTail };
    };

    const computeBelowUnreadIds = (
      currentDigest: UnreadAssistantDigest,
    ): readonly string[] => {
      if (currentDigest.count === 0) return [];
      const vpRect = viewport ? viewport.getBoundingClientRect() : null;
      const dockRect = viewport ? readChatDockRect(viewport) : null;
      ensureLoadedMetadata();
      const { liveFollowingTail } = resolveLiveFollowFlags();
      return collectUnreadIdsBelowViewport({
        digest: currentDigest,
        historyFocused,
        isFollowingLiveTail: liveFollowingTail,
        viewportRect: vpRect,
        dockRect,
        windowEnd,
        getRowRect: readRowRect,
        getRowIndex: (id) => rowIndexByMessageId.get(id),
        getUnreadOrdinal: (id) => tracker.getUnreadOrdinal(id),
        loadedMinOrdinal,
        loadedMaxOrdinal,
      });
    };

    const convergeLoadedUnreadsNow = (): number => {
      const digest = tracker.getDigest();
      if (digest.count === 0) return 0;
      ensureLoadedMetadata();
      const loadedUnreads = digest.unreadIds.filter((id) => loadedMessageIds.has(id));
      return loadedUnreads.length > 0 ? tracker.markManyRead(loadedUnreads) : 0;
    };

    const flushPendingDownwardScroll = (liveAttentive: boolean): number => {
      const pending = pendingDownwardScrollRef.current;
      pendingDownwardScrollRef.current = null;
      if (!pending || !liveAttentive) return 0;
      if (pending.reachedLiveBottom && !historyFocused) {
        return convergeLoadedUnreadsNow();
      }
      if (!viewport) return 0;
      const passedAbove = collectLoadedUnreadIdsAboveViewport({
        digest: tracker.getDigest(),
        viewportRect: viewport.getBoundingClientRect(),
        dockRect: readChatDockRect(viewport),
        windowStart,
        getRowRect: readRowRect,
        getRowIndex: (id) => rowIndexByMessageId.get(id),
      });
      return passedAbove.length > 0 ? tracker.markManyRead(passedAbove) : 0;
    };

    // Reading live scroll geometry can force layout. A resumed pane needs dwell
    // for catch-up replies, so only measure if this sync actually needs it.
    let followFlags: ReturnType<typeof resolveLiveFollowFlags> | undefined;
    const currentFollow = () => (followFlags ??= resolveLiveFollowFlags());
    const silentRuns = silentRunIds?.length ? new Set(silentRunIds) : undefined;
    tracker.sync({
      messages,
      rawMessages,
      silentRunIds: silentRuns,
      focusedMatterByInputId,
      readAboveOnly,
      paneVisible,
      baselineReady,
      get isActivelyFollowing() {
        return isPresent && !historyFocused && !readAboveOnly && currentFollow().liveAtBottom;
      },
      historyFocused,
      hasMoreOlder,
    });

    if (pendingJumpToBottomConvergeRef.current && !historyFocused) {
      const { liveMode } = currentFollow();
      if (baselineReady && liveMode === "following" && isPresent) {
        pendingJumpToBottomConvergeRef.current = false;
        convergeLoadedUnreadsNow();
      } else if (liveMode === "detached") {
        pendingJumpToBottomConvergeRef.current = false;
      }
    }

    // Replies that arrived while the conversation was unobstructed in an
    // unfocused window went past on screen; mark them read once focus returns
    // at live bottom. Never acknowledge while hidden, inert, or away from bottom.
    if (!paneVisible || liveDocumentHidden || liveViewportInert || readAboveOnly) {
      wasBlurredInViewRef.current = false;
      pendingWindowRefocusConvergeRef.current = false;
    } else if (pendingWindowRefocusConvergeRef.current) {
      pendingWindowRefocusConvergeRef.current = false;
      if (isPresent && !historyFocused && currentFollow().liveAtBottom) {
        convergeLoadedUnreadsNow();
      }
    }

    if (!readAboveOnly) {
      flushPendingDownwardScroll(isReading);
    }
    const confirmedBaseline = baselineReady && paneVisible && !historyFocused;
    const initialDigest = tracker.getDigest();
    publishDigest(threadId, initialDigest, confirmedBaseline, computeBelowUnreadIds(initialDigest));

    const publishLiveDigest = (liveTracker: ThreadUnreadAssistantReplyTracker) => {
      const liveDigest = liveTracker.getDigest();
      publishDigest(threadId, liveDigest, confirmedBaseline, computeBelowUnreadIds(liveDigest));
      if (liveDigest.count === 0) setObservedViewport(null);
    };
    onUnreadChangedRef.current = publishLiveDigest;

    const resolveReadMessageDom = (id: string) => {
      if (!listEl) return null;
      const escaped = escapeAttributeValue(id);
      const row = listEl.querySelector<HTMLElement>(
        `.chat-row[data-assistant-markdown="true"][data-chat-message="${escaped}"]`,
      );
      if (!row) return null;
      const target = resolveUnreadReplyReadTargetElement(row);
      if (!target) return null;
      return { row, target };
    };

    markAllRepliesReadRef.current = (through) => {
      pendingJumpToBottomConvergeRef.current = false;
      pendingDownwardScrollRef.current = null;
      tracker.markAllRead(through);
      controller.tearDown(true);
      publishLiveDigest(tracker);
    };

    acknowledgeLoadedUnreadsRef.current = () => {
      if (!checkLiveUserAttentiveRef.current()) return;
      if (historyFocused) {
        pendingJumpToBottomConvergeRef.current = true;
        return;
      }
      pendingJumpToBottomConvergeRef.current = false;
      pendingDownwardScrollRef.current = null;
      if (convergeLoadedUnreadsNow() <= 0) return;
      controller.sync({
        tracker,
        isUserAttentive: true,
        viewport: listEl && viewport ? viewport : null,
        resolveMessageDom: resolveReadMessageDom,
      });
      publishLiveDigest(tracker);
    };

    controller.sync({
      tracker,
      isUserAttentive: isReading,
      viewport: listEl && viewport ? viewport : null,
      resolveMessageDom: resolveReadMessageDom,
    });

    const observe = paneVisible && viewport && tracker.getUnreadIds().size > 0;
    setObservedViewport(observe ? viewport : null);
    recheckVisibilityRef.current = observe ? () => {
      const liveAttentive = checkLiveUserAttentiveRef.current();
      flushPendingDownwardScroll(liveAttentive);
      // Re-sync observer rootMargin/bindings in case viewport or dock height
      // changed or truncated reply bodies finished rendering, then recheck.
      controller.sync({
        tracker,
        isUserAttentive: liveAttentive,
        viewport: listEl && viewport ? viewport : null,
        resolveMessageDom: resolveReadMessageDom,
      });
      const notified = controller.recheck();
      if (!notified) {
        publishLiveDigest(tracker);
      }
    } : null;
  }, [
    baselineReady,
    documentHidden,
    enabled,
    followEndMode,
    hasMoreOlder,
    historyFocused,
    isAtLiveBottom,
    isChasingLiveBottom,
    listRef,
    messages,
    rawMessages,
    silentRunIds,
    focusedMatterByInputId,
    readAboveOnly,
    paneVisible,
    rowIndexByMessageId,
    threadId,
    unreadRevision,
    viewportInert,
    windowEnd,
    windowFocused,
    windowStart,
  ]);

  useEffect(() => {
    const viewport = observedViewport;
    if (!viewport || !paneVisible || !enabled) return;
    // While unread replies remain, keep both the replies below the viewport and live
    // effective-viewport read qualification synchronized with scroll gestures,
    // viewport height changes, and floating composer `.chat-dock` resizes
    // (coalesced to rAF; detached immediately as soon as unread drains to 0).
    let visibilityRaf: number | null = null;
    let listenersAttached = true;
    const scheduleVisibilityRecheck = () => {
      if (!listenersAttached || visibilityRaf !== null) return;
      if (isProgrammaticRevealActive(viewport)) return;
      visibilityRaf = window.requestAnimationFrame(() => {
        visibilityRaf = null;
        if (!listenersAttached) return;
        if (isProgrammaticRevealActive(viewport)) {
          pendingDownwardScrollRef.current = null;
          return;
        }
        recheckVisibilityRef.current?.();
      });
    };
    scheduleRecheckRef.current = scheduleVisibilityRecheck;
    viewport.addEventListener("scroll", scheduleVisibilityRecheck, { passive: true });
    window.addEventListener("resize", scheduleVisibilityRecheck, { passive: true });
    const dockEl =
      viewport.parentElement?.querySelector<HTMLElement>(":scope > .chat-dock") ??
      null;
    const sizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(scheduleVisibilityRecheck)
        : null;
    if (sizeObserver) {
      // The list grows with streamed text. Only viewport and dock sizes
      // change the effective reading area.
      sizeObserver.observe(viewport);
      if (dockEl) {
        sizeObserver.observe(dockEl);
      }
    }
    return () => {
      if (!listenersAttached) return;
      listenersAttached = false;
      if (scheduleRecheckRef.current === scheduleVisibilityRecheck) {
        scheduleRecheckRef.current = null;
      }
      if (visibilityRaf !== null) {
        window.cancelAnimationFrame(visibilityRaf);
        visibilityRaf = null;
      }
      viewport.removeEventListener("scroll", scheduleVisibilityRecheck);
      window.removeEventListener("resize", scheduleVisibilityRecheck);
      sizeObserver?.disconnect();
    };
  }, [enabled, observedViewport, paneVisible, threadId]);

  const recheck = useCallback(() => {
    controllerRef.current?.recheck();
  }, []);
  const onUserDownwardScroll = useCallback(
    (event: { readonly reachedLiveBottom: boolean }) => {
      const activeTracker = trackerRef.current?.tracker;
      if (!activeTracker || activeTracker.getUnreadIds().size === 0) return;
      const prev = pendingDownwardScrollRef.current;
      pendingDownwardScrollRef.current = {
        reachedLiveBottom: Boolean(prev?.reachedLiveBottom || event.reachedLiveBottom),
      };
      scheduleRecheckRef.current?.();
    },
    [],
  );
  const acknowledgeLoadedUnreads = useCallback(() => {
    acknowledgeLoadedUnreadsRef.current();
  }, []);

  const markAllRepliesRead = useCallback((through?: number) => {
    markAllRepliesReadRef.current(through);
  }, []);

  return useMemo(
    () => ({ recheck, onUserDownwardScroll, acknowledgeLoadedUnreads, markAllRepliesRead }),
    [acknowledgeLoadedUnreads, markAllRepliesRead, onUserDownwardScroll, recheck],
  );
}
