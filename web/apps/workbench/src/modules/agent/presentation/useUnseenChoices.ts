import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { ObserveChoices } from "../../../shared/chat/choicesVisibility";
import type { DokodTranscriptMessage } from "../../../shared/chat/conversation";
import { isProgrammaticRevealActive } from "../../../shared/chat/revealScrollMotion";
import { captureViewportScrollAnchor } from "../../../shared/chat/threadScrollStorage";
import {
  UNREAD_SHIMMER_DWELL_MS,
  computeEffectiveViewportRect,
  isElementOrAncestorInert,
  isRectQualifiedInViewport,
  isUserAttentive,
  type ViewportRectLike,
} from "../../../shared/chat/unreadAssistantReplyState";
import { threadReadHighWaterStore } from "../../../shared/chat/threadReadPosition";
import {
  isReaderAtConversation,
  readChatDockRect,
  readWindowFocused,
} from "../../../shared/chat/useUnreadAssistantReplyShimmer";
import {
  readDismissedChoiceCues,
  recordDismissedChoiceCues,
} from "../domain/dismissedChoiceCues";
import {
  captureOpenedReadPosition,
  resolveAnchorChoicePosition,
  resolveUnseenChoices,
  type OpenedReadPosition,
  type UnseenChoiceChannelReply,
  type UnseenChoicePosition,
} from "../domain/unseenChoices";

interface UnseenChoicesInput {
  readonly threadId: string;
  /** True once the conversation's authoritative live snapshot is ready (never on disk cache or history slices). */
  readonly baselineReady: boolean;
  readonly visible: boolean;
  /** Replies whose choices can still be picked. */
  readonly openChoiceIds: readonly string[];
  readonly messages: readonly DokodTranscriptMessage[];
  /** Unfiltered transcript messages (still containing `router_reply` references). */
  readonly rawMessages?: readonly DokodTranscriptMessage[];
  readonly channelReplies: readonly UnseenChoiceChannelReply[];
  readonly viewportRef: RefObject<HTMLElement | null>;
  /** The view keeps up with the end by itself, so what is just below it is about to show. */
  readonly isFollowingTail: () => boolean;
}

export interface OffScreenChoices {
  readonly id: string;
  readonly side: "above" | "below";
}

const NO_IDS: ReadonlySet<string> = new Set();
const NOWHERE: ReadonlyMap<string, OffScreenChoices["side"]> = new Map();
const NONE: readonly UnseenChoicePosition[] = [];
/** A group this close to the height of the view lands at its start, with its end possibly cut off. */
const TALL_GROUP_ALLOWANCE_PX = 72;
const IO_THRESHOLDS = [0, 0.35, 1];
const REVEAL_ATTRS = ["data-chat-programmatic-glide", "data-chat-reveal-pin"];
const CAPTURE_PASSIVE: AddEventListenerOptions = { capture: true, passive: true };

function sameSideMap(
  a: ReadonlyMap<string, OffScreenChoices["side"]>,
  b: ReadonlyMap<string, OffScreenChoices["side"]>,
): boolean {
  if (a.size !== b.size) return false;
  for (const [id, side] of b) {
    if (a.get(id) !== side) return false;
  }
  return true;
}

function findChatDock(viewport: HTMLElement): HTMLElement | null {
  return viewport.parentElement?.querySelector<HTMLElement>(":scope > .chat-dock") ?? null;
}

function findFloatingBottom(viewport: HTMLElement): HTMLElement | null {
  return viewport.parentElement?.querySelector<HTMLElement>(":scope > .chat-floating-bottom") ?? null;
}

function readFloatingNavButtonRects(viewport: HTMLElement): readonly ViewportRectLike[] {
  const buttons = viewport.parentElement?.querySelectorAll<HTMLElement>(
    ":scope > .chat-floating-bottom .chat-floating-nav button",
  );
  if (!buttons || buttons.length === 0) return [];
  const rects: ViewportRectLike[] = [];
  for (const button of buttons) {
    const rect = button.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) rects.push(rect);
  }
  return rects;
}

/** Trims only the bottom portion physically covered by horizontally overlapping floating nav pills. */
function trimViewportByOverlappingPills(
  base: ViewportRectLike,
  targetRect: ViewportRectLike,
  pillRects: readonly ViewportRectLike[],
): ViewportRectLike {
  if (pillRects.length === 0) return base;
  let bottom = base.bottom;
  for (const pill of pillRects) {
    if (pill.left >= targetRect.right || pill.right <= targetRect.left) continue;
    if (pill.top < bottom && pill.bottom > base.top) {
      bottom = Math.min(bottom, pill.top);
    }
  }
  if (bottom === base.bottom) return base;
  const clampedBottom = Math.max(base.top, bottom);
  // `base` may be a DOMRect, whose fields a spread would lose.
  return {
    top: base.top,
    left: base.left,
    right: base.right,
    width: base.width,
    bottom: clampedBottom,
    height: Math.max(0, clampedBottom - base.top),
  };
}

/** Whether all the buttons show, or as much as unread replies need when the group is too tall to fit. */
function areChoicesInView(
  rect: ViewportRectLike,
  view: ViewportRectLike,
  pillRects: readonly ViewportRectLike[],
): boolean {
  if (!isRectQualifiedInViewport(rect, trimViewportByOverlappingPills(view, rect, pillRects))) return false;
  if (rect.height + TALL_GROUP_ALLOWANCE_PX > view.height) return true;
  return rect.top >= view.top - 1 && rect.bottom <= view.bottom + 1;
}

/**
 * The choices the reader has yet to see and that are off screen now, earliest on screen first.
 * Seen means the whole group of buttons stayed on screen for the same dwell as unread replies;
 * reading the text above them is not enough.
 */
export function useUnseenChoices(input: UnseenChoicesInput) {
  const { threadId, baselineReady, visible, openChoiceIds, messages, rawMessages, channelReplies, viewportRef } = input;
  const opened = useRef<{ readonly threadId: string; readonly position: OpenedReadPosition } | null>(null);
  if (threadId && baselineReady && visible && opened.current?.threadId !== threadId) {
    opened.current = {
      threadId,
      position: captureOpenedReadPosition(
        messages,
        channelReplies,
        threadReadHighWaterStore.readState?.(threadId),
        rawMessages,
      ),
    };
  }
  const position = opened.current?.threadId === threadId ? opened.current.position : null;
  const [seen, setSeen] = useState<{ readonly threadId: string; readonly ids: ReadonlySet<string> }>();
  const seenIds = seen?.threadId === threadId ? seen.ids : NO_IDS;
  const [dismissedTick, setDismissedTick] = useState(0);
  const dismissedIds = useMemo(
    () => (threadId ? readDismissedChoiceCues(threadId) : NO_IDS),
    [dismissedTick, threadId],
  );
  const effectiveSeenIds = useMemo(() => {
    if (dismissedIds.size === 0) return seenIds;
    if (seenIds.size === 0) return dismissedIds;
    const merged = new Set(seenIds);
    for (const id of dismissedIds) merged.add(id);
    return merged;
  }, [dismissedIds, seenIds]);
  const unseen = useMemo(
    () =>
      position
        ? resolveUnseenChoices({
            openChoiceIds,
            opened: position,
            messages,
            rawMessages,
            channelReplies,
            seenIds: effectiveSeenIds,
          })
        : NONE,
    [channelReplies, effectiveSeenIds, messages, openChoiceIds, position, rawMessages],
  );
  const [offScreenState, setOffScreenState] = useState<{
    readonly threadId: string;
    readonly sides: ReadonlyMap<string, OffScreenChoices["side"]>;
  }>({ threadId: "", sides: NOWHERE });
  const offScreenMap = offScreenState.threadId === threadId ? offScreenState.sides : NOWHERE;

  const markSeen = useCallback(
    (messageId: string) => {
      if (!threadId || !messageId) return;
      setSeen((prev) => {
        const current = prev?.threadId === threadId ? prev.ids : NO_IDS;
        if (current.has(messageId)) return prev;
        return { threadId, ids: new Set(current).add(messageId) };
      });
    },
    [threadId],
  );

  const dismiss = useCallback(
    (messageIds: readonly string[]) => {
      if (!threadId || messageIds.length === 0) return;
      if (recordDismissedChoiceCues(threadId, messageIds)) {
        setDismissedTick((tick) => tick + 1);
      }
    },
    [threadId],
  );

  const latest = useRef({ unseen, visible, messages, channelReplies, isFollowingTail: input.isFollowingTail });
  const scheduleRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    latest.current = { unseen, visible, messages, channelReplies, isFollowingTail: input.isFollowingTail };
  });
  useLayoutEffect(() => scheduleRef.current(), [unseen, visible]);

  const elements = useRef(new Map<string, HTMLElement>());
  const observe = useMemo<ObserveChoices>(
    () => (messageId, element) => {
      elements.current.set(messageId, element);
      scheduleRef.current();
      return () => {
        if (elements.current.get(messageId) !== element) return;
        elements.current.delete(messageId);
        scheduleRef.current();
      };
    },
    [],
  );

  useEffect(() => {
    if (!threadId) return;
    let frame: number | null = null;
    let blurTimer: number | null = null;
    let boundViewport: HTMLElement | null = null;
    let boundDock: HTMLElement | null = null;
    let boundFloating: HTMLElement | null = null;
    let io: IntersectionObserver | null = null;
    let ro: ResizeObserver | null = null;
    let revealMo: MutationObserver | null = null;
    let inertMo: MutationObserver | null = null;
    const observedElements = new Set<HTMLElement>();
    const dwellTimers = new Map<string, number>();

    const clearBlurTimer = () => {
      if (blurTimer !== null) {
        window.clearTimeout(blurTimer);
        blurTimer = null;
      }
    };
    const clearDwell = (id: string) => {
      const timer = dwellTimers.get(id);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        dwellTimers.delete(id);
      }
    };
    const clearAllDwells = () => {
      for (const timer of dwellTimers.values()) window.clearTimeout(timer);
      dwellTimers.clear();
    };
    const setOffScreenSides = (next: ReadonlyMap<string, OffScreenChoices["side"]>) => {
      setOffScreenState((prev) =>
        prev.threadId === threadId && sameSideMap(prev.sides, next) ? prev : { threadId, sides: next },
      );
    };
    const readAttentive = (viewport: HTMLElement | null) =>
      isUserAttentive({
        paneVisible: latest.current.visible,
        documentHidden: document.hidden,
        hasFocus: isReaderAtConversation(viewport),
        viewportInert: isElementOrAncestorInert(viewport),
      });

    const unbindViewport = () => {
      if (boundViewport) {
        boundViewport.removeEventListener("scroll", onScroll);
        boundViewport = null;
      }
      boundDock = null;
      boundFloating = null;
      io?.disconnect();
      io = null;
      observedElements.clear();
      ro?.disconnect();
      ro = null;
      revealMo?.disconnect();
      revealMo = null;
      inertMo?.disconnect();
      inertMo = null;
      clearAllDwells();
    };

    const syncViewportBindings = (viewport: HTMLElement | null) => {
      if (viewport !== boundViewport) {
        unbindViewport();
        if (!viewport) return;
        boundViewport = viewport;
        viewport.addEventListener("scroll", onScroll, { passive: true });
        if (typeof IntersectionObserver !== "undefined") {
          io = new IntersectionObserver(
            () => {
              if (latest.current.unseen.length > 0) schedule();
            },
            { root: viewport, threshold: IO_THRESHOLDS },
          );
        }
        if (typeof ResizeObserver !== "undefined") {
          ro = new ResizeObserver(() => {
            if (latest.current.unseen.length > 0) schedule();
          });
          ro.observe(viewport);
        }
        if (typeof MutationObserver !== "undefined") {
          revealMo = new MutationObserver(() => {
            if (isProgrammaticRevealActive(viewport)) clearAllDwells();
            if (latest.current.unseen.length > 0) schedule();
          });
          revealMo.observe(viewport, { attributes: true, attributeFilter: REVEAL_ATTRS });

          inertMo = new MutationObserver(onAttentionChange);
          let ancestor: HTMLElement | null = viewport;
          while (ancestor) {
            inertMo.observe(ancestor, { attributes: true, attributeFilter: ["inert"] });
            ancestor = ancestor.parentElement;
          }
        }
      }
      if (viewport && ro) {
        const dock = findChatDock(viewport);
        if (dock !== boundDock) {
          if (boundDock) ro.unobserve(boundDock);
          boundDock = dock;
          if (dock) ro.observe(dock);
        }
        const floating = findFloatingBottom(viewport);
        if (floating !== boundFloating) {
          if (boundFloating) ro.unobserve(boundFloating);
          boundFloating = floating;
          if (floating) ro.observe(floating);
        }
      }
    };

    const syncObservedElements = (entries: readonly UnseenChoicePosition[]) => {
      if (!io) return;
      const wanted = new Set<HTMLElement>();
      for (const { id } of entries) {
        const el = elements.current.get(id);
        if (el?.isConnected) wanted.add(el);
      }
      for (const el of observedElements) {
        if (!wanted.has(el)) {
          io.unobserve(el);
          observedElements.delete(el);
        }
      }
      for (const el of wanted) {
        if (!observedElements.has(el)) {
          io.observe(el);
          observedElements.add(el);
        }
      }
    };

    const check = () => {
      frame = null;
      const viewport = viewportRef.current;
      syncViewportBindings(viewport);
      const entries = latest.current.unseen;
      syncObservedElements(entries);

      if (entries.length === 0) {
        clearAllDwells();
        setOffScreenSides(NOWHERE);
        return;
      }
      if (!viewport || !latest.current.visible) {
        clearAllDwells();
        return;
      }

      const activeIds = new Set(entries.map((entry) => entry.id));
      for (const id of dwellTimers.keys()) {
        if (!activeIds.has(id)) clearDwell(id);
      }

      const baseView = computeEffectiveViewportRect(
        viewport.getBoundingClientRect(),
        readChatDockRect(viewport),
      );
      const pillRects = readFloatingNavButtonRects(viewport);
      const followingTail = latest.current.isFollowingTail();
      const attentive = readAttentive(viewport);
      const revealing = isProgrammaticRevealActive(viewport);
      if (!attentive || revealing) clearAllDwells();

      let anchorPos: { readonly index: number; readonly slot: -1 | 0 | 1 } | null | undefined;
      const resolveAnchorPosition = () => {
        if (anchorPos !== undefined) return anchorPos;
        const anchorId = captureViewportScrollAnchor(viewport)?.messageId;
        anchorPos = anchorId
          ? resolveAnchorChoicePosition(anchorId, latest.current.messages, latest.current.channelReplies)
          : null;
        return anchorPos;
      };

      const nextOffScreen = new Map<string, OffScreenChoices["side"]>();
      for (const entry of entries) {
        const { id } = entry;
        const el = elements.current.get(id);
        const rect = el?.isConnected ? el.getBoundingClientRect() : null;
        if (!rect) {
          clearDwell(id);
          const anchor = resolveAnchorPosition();
          const below =
            anchor !== null &&
            (entry.index > anchor.index || (entry.index === anchor.index && entry.slot > anchor.slot));
          if (!(followingTail && (below || anchor === null))) {
            nextOffScreen.set(id, below ? "below" : "above");
          }
          continue;
        }
        if (areChoicesInView(rect, baseView, pillRects)) {
          if (attentive && !revealing && !dwellTimers.has(id)) {
            const target = el!;
            dwellTimers.set(
              id,
              window.setTimeout(() => {
                dwellTimers.delete(id);
                const liveViewport = viewportRef.current;
                if (
                  !liveViewport ||
                  !target.isConnected ||
                  !readAttentive(liveViewport) ||
                  isProgrammaticRevealActive(liveViewport)
                ) {
                  return;
                }
                const liveTargetRect = target.getBoundingClientRect();
                const liveBaseView = computeEffectiveViewportRect(
                  liveViewport.getBoundingClientRect(),
                  readChatDockRect(liveViewport),
                );
                if (areChoicesInView(liveTargetRect, liveBaseView, readFloatingNavButtonRects(liveViewport))) {
                  markSeen(id);
                }
              }, UNREAD_SHIMMER_DWELL_MS),
            );
          }
          continue;
        }
        clearDwell(id);
        const below = rect.bottom > trimViewportByOverlappingPills(baseView, rect, pillRects).bottom;
        if (!(followingTail && below)) {
          nextOffScreen.set(id, below ? "below" : "above");
        }
      }
      setOffScreenSides(nextOffScreen.size > 0 ? nextOffScreen : NOWHERE);
    };

    const schedule = () => {
      frame ??= window.requestAnimationFrame(check);
    };
    const onScroll = () => {
      if (latest.current.unseen.length > 0) schedule();
    };
    const onAttentionChange = () => {
      clearBlurTimer();
      if (!readAttentive(viewportRef.current)) clearAllDwells();
      if (latest.current.unseen.length > 0) schedule();
    };
    const onWindowBlur = () => {
      if (!document.hidden && readWindowFocused()) {
        clearBlurTimer();
        blurTimer = window.setTimeout(() => {
          blurTimer = null;
          onAttentionChange();
        }, 0);
        return;
      }
      onAttentionChange();
    };
    const onFocusIn = () => {
      if (latest.current.unseen.length > 0) schedule();
    };

    scheduleRef.current = schedule;
    schedule();
    window.addEventListener("resize", onScroll);
    window.addEventListener("focus", onAttentionChange);
    window.addEventListener("blur", onWindowBlur);
    document.addEventListener("visibilitychange", onAttentionChange);
    document.addEventListener("focusin", onFocusIn, CAPTURE_PASSIVE);
    return () => {
      scheduleRef.current = () => {};
      clearBlurTimer();
      if (frame !== null) window.cancelAnimationFrame(frame);
      unbindViewport();
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("focus", onAttentionChange);
      window.removeEventListener("blur", onWindowBlur);
      document.removeEventListener("visibilitychange", onAttentionChange);
      document.removeEventListener("focusin", onFocusIn, CAPTURE_PASSIVE);
    };
  }, [markSeen, threadId, viewportRef]);

  const offScreen = useMemo<readonly OffScreenChoices[]>(
    () => unseen.flatMap(({ id }) => (offScreenMap.has(id) ? [{ id, side: offScreenMap.get(id)! }] : [])),
    [offScreenMap, unseen],
  );
  return { unseen, offScreen, observe, markSeen, dismiss };
}
