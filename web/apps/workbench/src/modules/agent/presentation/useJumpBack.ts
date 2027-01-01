import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { isProgrammaticRevealGlideActive } from "../../../shared/chat/revealScrollMotion";
import { captureViewportScrollAnchor } from "../../../shared/chat/threadScrollStorage";
import {
  computeEffectiveViewportRect,
  isTargetComfortablyVisibleInViewport,
} from "../../../shared/chat/unreadAssistantReplyState";
import { readChatDockRect } from "../../../shared/chat/useUnreadAssistantReplyShimmer";
import {
  EMPTY_JUMP_BACK_POINTS,
  commitJumpBackPoint,
  settleJumpBackPoints,
  type JumpBackPoint,
} from "../domain/jumpBackState";
import { createFrameCoalescer } from "../domain/scrollHotPath";

const COLLAPSED_REPLY_SELECTOR =
  '.chat-markdown-collapsible[data-collapsed="true"], .chat-markdown-collapsible[data-reply-collapsed="true"]';

function isCollapsed(row: HTMLElement): boolean {
  return row.querySelector(COLLAPSED_REPLY_SELECTOR) !== null;
}

function findMessage(viewport: HTMLElement, messageId: string): HTMLElement | null {
  return viewport.querySelector<HTMLElement>(`[data-chat-message="${CSS.escape(messageId)}"]`);
}

/** Jump targets are messages, attachments between them, or interaction cards; their IDs never collide. */
function findJumpTarget(viewport: HTMLElement, targetId: string): HTMLElement | null {
  const id = CSS.escape(targetId);
  return viewport.querySelector<HTMLElement>(
    `[data-chat-message="${id}"], [data-chat-attachment="${id}"], [data-agent-interaction-id="${id}"]`,
  );
}

export interface JumpBack {
  /** The reader jumped away and the place they left is off screen. */
  readonly available: boolean;
  /** Notes where the reader is when they ask for a jump. */
  capture(
    targetId?: string,
    locate?: (row: HTMLElement) => HTMLElement | Range | null,
  ): void;
  /** The view arrived somewhere. After a jump, the noted place is committed only if it is now off screen. */
  land(): void;
  /** Forgets the noted place: the next landing leaves no way back. */
  discard(): void;
  /** Reads the newest way back without removing it. */
  peek(): JumpBackPoint | null;
  /** Removes the newest way back once returning to it has succeeded. */
  consume(point: JumpBackPoint): void;
  clear(): void;
}

export function useJumpBack({
  threadId,
  viewportRef,
  acceptedInputRevision,
  atLiveBottom,
  historyFocus,
  isEndOnScreen,
}: {
  readonly threadId: string;
  readonly viewportRef: RefObject<HTMLElement | null>;
  readonly acceptedInputRevision: number;
  readonly atLiveBottom: boolean;
  readonly historyFocus: string | undefined;
  /** The down button already leads back to the end, so a jump from there needs no way back of its own. */
  readonly isEndOnScreen: () => boolean;
}): JumpBack {
  const [points, setPoints] = useState<readonly JumpBackPoint[]>(EMPTY_JUMP_BACK_POINTS);
  const pointsRef = useRef(points);
  const departureRef = useRef<JumpBackPoint | null>(null);
  const userScrolledRef = useRef(false);
  const atLiveBottomRef = useRef(atLiveBottom);
  atLiveBottomRef.current = atLiveBottom;
  const historyFocusRef = useRef(historyFocus);
  historyFocusRef.current = historyFocus;
  const isEndOnScreenRef = useRef(isEndOnScreen);
  isEndOnScreenRef.current = isEndOnScreen;

  const update = useCallback((next: readonly JumpBackPoint[]) => {
    if (next === pointsRef.current) return;
    pointsRef.current = next;
    setPoints(next);
  }, []);

  const readView = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport || viewport.clientHeight <= 0) return null;
    const top = viewport.getBoundingClientRect().top;
    return {
      offsetOf: (messageId: string) => {
        const row = findMessage(viewport, messageId);
        return row ? row.getBoundingClientRect().top - top : null;
      },
      viewportHeight: viewport.clientHeight,
    };
  }, [viewportRef]);

  const settle = useCallback(() => {
    const view = readView();
    if (!view) return;
    update(settleJumpBackPoints(pointsRef.current, view));
  }, [readView, update]);

  const capture = useCallback(
    (
      targetId?: string,
      locate?: (row: HTMLElement) => HTMLElement | Range | null,
    ) => {
      departureRef.current = null;
      const viewport = viewportRef.current;
      if (!viewport || isEndOnScreenRef.current()) return;
      const targetRow = targetId ? findJumpTarget(viewport, targetId) : null;
      const target = targetRow ? (locate?.(targetRow) ?? targetRow) : null;
      if (
        targetRow &&
        target &&
        !isCollapsed(targetRow) &&
        isTargetComfortablyVisibleInViewport(
          computeEffectiveViewportRect(viewport.getBoundingClientRect(), readChatDockRect(viewport)),
          target.getBoundingClientRect(),
        )
      ) {
        return;
      }
      const anchor = captureViewportScrollAnchor(viewport);
      const row = anchor && findMessage(viewport, anchor.messageId);
      if (anchor && row) {
        departureRef.current = {
          ...anchor,
          expanded: !isCollapsed(row),
          ...(historyFocusRef.current ? { historyFocus: historyFocusRef.current } : {}),
        };
      }
    },
    [viewportRef],
  );

  const discard = useCallback(() => {
    departureRef.current = null;
  }, []);

  const land = useCallback(() => {
    const departure = departureRef.current;
    departureRef.current = null;
    userScrolledRef.current = false;
    const view = readView();
    if (!view) return;
    update(
      departure
        ? commitJumpBackPoint(pointsRef.current, departure, view)
        : settleJumpBackPoints(pointsRef.current, view),
    );
  }, [readView, update]);

  const peek = useCallback(() => pointsRef.current.at(-1) ?? null, []);

  const consume = useCallback(
    (point: JumpBackPoint) => {
      departureRef.current = null;
      if (pointsRef.current.at(-1) === point) {
        update(pointsRef.current.slice(0, -1));
      }
    },
    [update],
  );

  const clear = useCallback(() => {
    departureRef.current = null;
    update(EMPTY_JUMP_BACK_POINTS);
  }, [update]);

  useLayoutEffect(() => clear(), [acceptedInputRevision, clear, threadId]);
  useLayoutEffect(() => {
    // Scrolling down to the end is moving on. A jump that lands there is not.
    if (atLiveBottom && userScrolledRef.current) clear();
  }, [atLiveBottom, clear]);

  const active = points.length > 0;
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!active || !viewport) return;
    const frame = createFrameCoalescer(settle);
    const onScroll = () => {
      // A glide passes over places without stopping there; its landing settles the stack.
      if (isProgrammaticRevealGlideActive(viewport)) return;
      if (atLiveBottomRef.current && userScrolledRef.current) {
        clear();
        return;
      }
      frame.schedule();
    };
    const onUserScroll = () => {
      userScrolledRef.current = true;
    };
    const passive = { passive: true } as const;
    const intents = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    viewport.addEventListener("scroll", onScroll, passive);
    for (const intent of intents) viewport.addEventListener(intent, onUserScroll, passive);
    onScroll();
    return () => {
      frame.cancel();
      viewport.removeEventListener("scroll", onScroll);
      for (const intent of intents) viewport.removeEventListener(intent, onUserScroll);
    };
  }, [active, clear, settle, viewportRef]);

  return { available: active, capture, land, discard, peek, consume, clear };
}
