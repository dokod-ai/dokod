import { useCallback, useEffect, useRef, type RefObject } from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { computeRevealScrollDelta, isRevealTargetConnected } from "./ConversationMessagesContext";
import { markProgrammaticLayoutScroll, yieldProgrammaticLayoutScroll } from "./layoutScrollLock";
import {
  isProgrammaticRevealActive,
  planRevealScrollMotion,
  runRevealScrollGlide,
  startRevealElementPin,
  type RevealPinCleanupReason,
} from "./revealScrollMotion";
import {
  computeEffectiveViewportRect,
  isTargetComfortablyVisibleInViewport,
  type RevealAlignmentOptions,
  type RevealGlideOutcome,
} from "./unreadAssistantReplyState";
import type { useTranscriptSlidingWindow } from "./useTranscriptSlidingWindow";
import { readChatDockRect } from "./useUnreadAssistantReplyShimmer";

function scheduleAfterNextPaint(callback: () => void): () => void {
  let frame = window.requestAnimationFrame(() => {
    frame = window.requestAnimationFrame(callback);
  });
  return () => window.cancelAnimationFrame(frame);
}

export function writeClampedScrollTop(viewport: HTMLElement, nextOffset: number): void {
  const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
  const clamped = Math.max(0, Math.min(maxScrollTop, nextOffset));
  if (Math.abs(viewport.scrollTop - clamped) > 0.5) {
    viewport.scrollTop = clamped;
  }
}

export function useTranscriptRevealCoordination() {
  const revealingScrollRef = useRef(false);
  const activeRevealGlideCleanupRef = useRef<(() => void) | null>(null);
  const activeRevealGlideNotifyLayoutShiftRef = useRef<(() => void) | null>(null);
  const revealPinCleanupRef = useRef<((reason?: RevealPinCleanupReason) => void) | null>(null);
  const isRevealScrollActive = useCallback(
    (viewport?: HTMLElement | null) =>
      revealingScrollRef.current ||
      activeRevealGlideCleanupRef.current !== null ||
      revealPinCleanupRef.current !== null ||
      isProgrammaticRevealActive(viewport),
    [],
  );
  const notifyRevealGlideLayoutShift = useCallback(() => {
    activeRevealGlideNotifyLayoutShiftRef.current?.();
  }, []);

  return {
    revealingScrollRef,
    activeRevealGlideCleanupRef,
    activeRevealGlideNotifyLayoutShiftRef,
    revealPinCleanupRef,
    isRevealScrollActive,
    notifyRevealGlideLayoutShift,
  };
}

type TranscriptRevealMotionOptions = Pick<
  ReturnType<typeof useTranscriptSlidingWindow>,
  "anchorHandleRef" | "ensureRowMounted" | "onProgrammaticScrollRef" | "recheckUnreadVisibilityRef"
> & {
  list: RefObject<HTMLDivElement | null>;
  coordination: ReturnType<typeof useTranscriptRevealCoordination>;
};

export function useTranscriptRevealMotion({
  list,
  coordination: {
    revealingScrollRef,
    activeRevealGlideCleanupRef,
    activeRevealGlideNotifyLayoutShiftRef,
    revealPinCleanupRef,
  },
  anchorHandleRef,
  ensureRowMounted,
  onProgrammaticScrollRef,
  recheckUnreadVisibilityRef,
}: TranscriptRevealMotionOptions) {
  const revealHighlightRef = useRef<{
    row: HTMLElement;
    cleanup: () => void;
  } | null>(null);
  const clearRevealHighlight = useCallback(() => {
    const active = revealHighlightRef.current;
    if (!active) return;
    revealHighlightRef.current = null;
    active.cleanup();
    active.row.removeAttribute("data-chat-reveal-highlight");
  }, []);
  const flashRevealHighlight = useCallback(
    (
      row: HTMLElement,
      options?: {
        readonly viewport?: HTMLElement | null;
        readonly waitForPaint?: boolean;
      },
    ) => {
      const wasHighlighted = row.hasAttribute("data-chat-reveal-highlight");
      clearRevealHighlight();

      const viewport = options?.viewport ?? null;

      let disposed = false;
      let raf1: number | null = null;
      let cancelPaintWait: (() => void) | null = null;
      let clearTimer: number | null = null;
      let visibilityTimeout: number | null = null;
      let observer: IntersectionObserver | null = null;

      const stopWaiters = () => {
        if (raf1 !== null) {
          window.cancelAnimationFrame(raf1);
          raf1 = null;
        }
        cancelPaintWait?.();
        cancelPaintWait = null;
        if (visibilityTimeout !== null) {
          window.clearTimeout(visibilityTimeout);
          visibilityTimeout = null;
        }
        if (observer) {
          observer.disconnect();
          observer = null;
        }
      };

      const cleanup = () => {
        disposed = true;
        stopWaiters();
        if (clearTimer !== null) {
          window.clearTimeout(clearTimer);
          clearTimer = null;
        }
      };

      revealHighlightRef.current = { row, cleanup };

      const isVisibleNow = (): boolean => {
        if (!row.isConnected) return false;
        const rect = row.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        if (viewport && viewport.isConnected) {
          const vpRect = computeEffectiveViewportRect(
            viewport.getBoundingClientRect(),
            readChatDockRect(viewport),
          );
          if (vpRect.width <= 0 || vpRect.height <= 0) return false;
          const visibleHeight =
            Math.min(rect.bottom, vpRect.bottom) - Math.max(rect.top, vpRect.top);
          return visibleHeight >= Math.min(24, rect.height * 0.25);
        }
        return rect.bottom > 0 && rect.top < window.innerHeight;
      };

      const startSweep = () => {
        if (disposed || !row.isConnected) return;
        stopWaiters();
        const apply = () => {
          if (disposed || !row.isConnected) return;
          row.removeAttribute("data-unread-shimmer");
          row.setAttribute("data-chat-reveal-highlight", "true");
          clearTimer = window.setTimeout(() => {
            row.removeAttribute("data-chat-reveal-highlight");
            if (revealHighlightRef.current?.row === row) {
              revealHighlightRef.current = null;
            }
          }, 2000);
        };
        if (wasHighlighted) {
          raf1 = window.requestAnimationFrame(() => {
            raf1 = null;
            apply();
          });
          return;
        }
        apply();
      };

      const waitUntilVisibleThenSweep = () => {
        if (disposed || !row.isConnected) return;
        if (isVisibleNow()) {
          if (options?.waitForPaint) {
            cancelPaintWait = scheduleAfterNextPaint(() => {
              cancelPaintWait = null;
              startSweep();
            });
          } else {
            startSweep();
          }
          return;
        }
        if (typeof IntersectionObserver === "undefined") {
          startSweep();
          return;
        }
        observer = new IntersectionObserver(
          (entries) => {
            if (disposed) return;
            const entry = entries.find((item) => item.target === row);
            if (!entry || !entry.isIntersecting) return;
            raf1 = window.requestAnimationFrame(() => {
              raf1 = null;
              startSweep();
            });
          },
          {
            root: viewport && viewport.isConnected ? viewport : null,
            threshold: 0.1,
          },
        );
        observer.observe(row);
        visibilityTimeout = window.setTimeout(() => {
          if (revealHighlightRef.current?.row === row) {
            clearRevealHighlight();
          }
        }, 5000);
      };

      waitUntilVisibleThenSweep();
    },
    [clearRevealHighlight],
  );
  useEffect(() => clearRevealHighlight, [clearRevealHighlight]);
  const cancelActiveRevealGlide = useCallback(() => {
    activeRevealGlideCleanupRef.current?.();
  }, []);
  const clearRevealPin = useCallback(
    (reason: RevealPinCleanupReason = "release") => {
      cancelActiveRevealGlide();
      revealPinCleanupRef.current?.(reason);
    },
    [cancelActiveRevealGlide],
  );
  useEffect(() => () => clearRevealPin("superseded"), [clearRevealPin]);
  const pinRevealedElement = useCallback(
    (viewport: HTMLElement, target: HTMLElement | Range): boolean => {
      clearRevealPin("superseded");
      const container = list.current;
      if (!container) return false;
      let handle: ReturnType<typeof startRevealElementPin> = null;
      const stopPin = (reason: RevealPinCleanupReason = "release") => {
        handle?.stop(reason);
      };
      revealPinCleanupRef.current = stopPin;
      handle = startRevealElementPin({
        viewport,
        container,
        target,
        isTargetConnected: isRevealTargetConnected,
        observeTarget: target instanceof HTMLElement,
        durationMs: 280,
        onWriteScrollTop: (nextScrollTop) => {
          revealingScrollRef.current = true;
          try {
            viewport.scrollTop = nextScrollTop;
            markProgrammaticLayoutScroll(viewport, viewport.scrollTop);
            onProgrammaticScrollRef.current?.();
          } finally {
            revealingScrollRef.current = false;
          }
        },
        isOwned: () => revealPinCleanupRef.current === stopPin,
        onStop: (reason) => {
          if (revealPinCleanupRef.current === stopPin) {
            revealPinCleanupRef.current = null;
          }
          anchorHandleRef.current?.refreshAnchor();
          if (reason === "release" && !isProgrammaticRevealActive(viewport)) {
            recheckUnreadVisibilityRef.current();
          }
        },
      });
      if (!handle) {
        if (revealPinCleanupRef.current === stopPin) {
          revealPinCleanupRef.current = null;
        }
        return false;
      }
      return true;
    },
    [clearRevealPin],
  );
  const jumpToRowBeforePaint = useCallback(
    (
      viewport: HTMLElement,
      visibleIndex: number,
      selector?: string,
      alignment?: RevealAlignmentOptions,
      locate?: (row: HTMLElement) => HTMLElement | Range | null,
      options?: { readonly alignImmediately?: boolean },
    ): boolean => {
      yieldProgrammaticLayoutScroll(viewport);
      clearRevealPin("superseded");
      revealingScrollRef.current = true;
      try {
        const windowChanged = ensureRowMounted(visibleIndex);
        if (windowChanged || options?.alignImmediately) {
          const mounted =
            (selector
              ? list.current?.querySelector<HTMLElement>(selector) ??
                list.current?.parentElement?.querySelector<HTMLElement>(selector)
              : null) ??
            list.current?.querySelector<HTMLElement>(
              `:scope > [data-index="${visibleIndex}"]`,
            );
          if (mounted) {
            const target = locate?.(mounted) ?? mounted;
            const delta = computeRevealScrollDelta(viewport, target, alignment);
            writeClampedScrollTop(viewport, viewport.scrollTop + delta);
            markProgrammaticLayoutScroll(viewport, viewport.scrollTop);
            onProgrammaticScrollRef.current?.();
          }
        }
        return windowChanged;
      } finally {
        revealingScrollRef.current = false;
      }
    },
    [clearRevealPin, ensureRowMounted],
  );
  const glideToRevealedTarget = useCallback(
    async (
      viewport: HTMLElement,
      resolveTarget: () => HTMLElement | Range | null,
      signal: AbortSignal,
      options: {
        readonly alreadyMounted: boolean;
        readonly windowChanged?: boolean;
        readonly animate: boolean;
        readonly align?: "center" | "top";
        readonly topOffset?: number;
        readonly bottomClearance?: number;
      },
    ): Promise<RevealGlideOutcome> => {
      yieldProgrammaticLayoutScroll(viewport);
      clearRevealPin("superseded");
      if (signal.aborted) {
        if (!isProgrammaticRevealActive(viewport)) {
          recheckUnreadVisibilityRef.current();
        }
        return "cancelled";
      }
      const initialTarget = resolveTarget();
      if (!isRevealTargetConnected(initialTarget)) return "none";
      const alignment: RevealAlignmentOptions | undefined =
        options.align || options.topOffset !== undefined || options.bottomClearance !== undefined
          ? { align: options.align, topOffset: options.topOffset, bottomClearance: options.bottomClearance }
          : undefined;
      const effectiveVpRect = computeEffectiveViewportRect(
        viewport.getBoundingClientRect(),
        readChatDockRect(viewport),
      );
      const targetRect = initialTarget.getBoundingClientRect();
      if (
        options.alreadyMounted &&
        !options.windowChanged &&
        isTargetComfortablyVisibleInViewport(effectiveVpRect, targetRect)
      ) {
        return "none";
      }
      const computeClampedDestTop = (target: HTMLElement | Range) => {
        const delta = computeRevealScrollDelta(viewport, target, alignment);
        const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
        return {
          destTop: Math.max(0, Math.min(maxScrollTop, viewport.scrollTop + delta)),
          maxScrollTop,
        };
      };
      const destination = computeClampedDestTop(initialTarget);
      const visibleSpanHeight =
        effectiveVpRect.height > 0 ? effectiveVpRect.height : viewport.clientHeight;
      const plan = planRevealScrollMotion({
        currentScrollTop: viewport.scrollTop,
        ...destination,
        visibleSpanHeight,
        animate: options.animate,
        reducedMotion: prefersReducedMotion(),
        windowChanged: Boolean(options.windowChanged),
        canAnimateFrame: typeof requestAnimationFrame === "function",
      });
      if (plan.mode === "none") {
        return "none";
      }
      if (plan.mode === "instant") {
        if (plan.needsWrite) {
          revealingScrollRef.current = true;
          try {
            writeClampedScrollTop(viewport, plan.destTop);
            markProgrammaticLayoutScroll(viewport, viewport.scrollTop);
          } finally {
            revealingScrollRef.current = false;
          }
        }
        onProgrammaticScrollRef.current?.();
        anchorHandleRef.current?.refreshAnchor();
        return "instant";
      }

      if (plan.stageTop !== null) {
        revealingScrollRef.current = true;
        try {
          writeClampedScrollTop(viewport, plan.stageTop);
        } finally {
          revealingScrollRef.current = false;
        }
      }

      let runner: ReturnType<typeof runRevealScrollGlide> | null = null;
      let finished = false;
      const cancelGlide = () => runner?.cancel("superseded");
      activeRevealGlideCleanupRef.current = cancelGlide;
      runner = runRevealScrollGlide({
        viewport,
        container: list.current,
        initialTarget,
        initialDestTop: plan.destTop,
        initialDurationMs: plan.durationMs,
        signal,
        isTargetConnected: isRevealTargetConnected,
        resolveTarget,
        computeDestTop: (liveTarget) => computeClampedDestTop(liveTarget).destTop,
        onWriteScrollTop: (nextScrollTop) => {
          revealingScrollRef.current = true;
          try {
            viewport.scrollTop = nextScrollTop;
          } finally {
            revealingScrollRef.current = false;
          }
        },
        isOwned: () => activeRevealGlideCleanupRef.current === cancelGlide,
        onFinish: (_outcome, reason) => {
          finished = true;
          if (activeRevealGlideCleanupRef.current === cancelGlide) {
            activeRevealGlideCleanupRef.current = null;
          }
          if (
            runner &&
            activeRevealGlideNotifyLayoutShiftRef.current ===
              runner.notifyLayoutShift
          ) {
            activeRevealGlideNotifyLayoutShiftRef.current = null;
          }
          if (reason === "smooth") {
            markProgrammaticLayoutScroll(viewport, viewport.scrollTop);
            onProgrammaticScrollRef.current?.();
            anchorHandleRef.current?.refreshAnchor();
          } else if (reason === "user") {
            yieldProgrammaticLayoutScroll(viewport);
            onProgrammaticScrollRef.current?.();
            anchorHandleRef.current?.refreshAnchor();
            if (!isProgrammaticRevealActive(viewport)) {
              recheckUnreadVisibilityRef.current();
            }
          } else if (reason === "abort") {
            yieldProgrammaticLayoutScroll(viewport);
            if (!isProgrammaticRevealActive(viewport)) {
              onProgrammaticScrollRef.current?.();
              recheckUnreadVisibilityRef.current();
            }
          }
        },
      });
      if (!finished) {
        activeRevealGlideNotifyLayoutShiftRef.current = runner.notifyLayoutShift;
      }
      return runner.promise;
    },
    [clearRevealPin],
  );

  return {
    clearRevealPin,
    flashRevealHighlight,
    pinRevealedElement,
    jumpToRowBeforePaint,
    glideToRevealedTarget,
  };
}
