import { useEffect, useRef, type RefObject } from "react";

export interface UseVisibleIntervalOptions {
  /** Optional element ref to pause when offscreen or inside an `[inert]`/`[aria-hidden="true"]` ancestor. */
  readonly elementRef?: RefObject<Element | null>;
  /** When false, pauses the interval. Defaults to true. */
  readonly enabled?: boolean;
  /** Fire callback immediately when returning from hidden/offscreen state. Defaults to true. */
  readonly immediateOnResume?: boolean;
}

function isDocumentVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState === "visible";
}

function isElementInertOrHidden(el: Element | null): boolean {
  if (!el) return false;
  return Boolean(el.closest("[inert], [aria-hidden='true']"));
}

/**
 * Visibility-aware interval hook modeled on AssistantAvatar's background pause.
 * Suspends firing while the browser tab is hidden or the tracked element is
 * offscreen/inert (such as keep-alive background panes), and immediately
 * reconciles on resume so elapsed timers stay accurate without background CPU wakeups.
 */
export function useVisibleInterval(
  callback: () => void,
  delayMs: number | null,
  options?: UseVisibleIntervalOptions,
): void {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  const elementRef = options?.elementRef;
  const enabled = options?.enabled ?? true;
  const immediateOnResume = options?.immediateOnResume ?? true;

  useEffect(() => {
    if (!enabled || delayMs === null || delayMs <= 0 || typeof window === "undefined") return;

    let disposed = false;
    let docVisible = isDocumentVisible();
    let inViewport = true;
    let timerId: number | null = null;
    let wasPaused = !docVisible;
    const observedNode = elementRef?.current ?? null;

    const shouldRun = (): boolean => {
      if (!docVisible || !inViewport) return false;
      if (observedNode && isElementInertOrHidden(observedNode)) return false;
      return true;
    };

    const stop = () => {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
    };

    const start = (resumed: boolean) => {
      if (disposed || timerId !== null) return;
      try {
        if (resumed && immediateOnResume) {
          callbackRef.current();
          if (disposed || !shouldRun()) {
            wasPaused = !disposed;
            return;
          }
        }
      } finally {
        if (!disposed && timerId === null && shouldRun()) {
          timerId = window.setInterval(() => {
            if (!shouldRun()) {
              stop();
              wasPaused = true;
              return;
            }
            callbackRef.current();
          }, delayMs);
        }
      }
    };

    const sync = () => {
      if (disposed) return;
      if (shouldRun()) {
        const resumed = wasPaused;
        wasPaused = false;
        start(resumed);
      } else {
        wasPaused = true;
        stop();
      }
    };

    const onVisibilityChange = () => {
      docVisible = isDocumentVisible();
      sync();
    };

    let intersectionObserver: IntersectionObserver | null = null;
    let mutationObserver: MutationObserver | null = null;
    if (observedNode && typeof IntersectionObserver !== "undefined") {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1];
          if (!entry) return;
          inViewport = entry.isIntersecting;
          sync();
        },
        { threshold: 0 },
      );
      intersectionObserver.observe(observedNode);
    }
    if (observedNode && typeof MutationObserver !== "undefined") {
      // Mirror isElementInertOrHidden symmetrically: toggling inert or aria-hidden
      // (e.g. keep-alive panes, inactive rail tabs, Radix menus/dialogs) does not change
      // viewport intersection, so watch ancestor attributes to resume immediately when cleared.
      mutationObserver = new MutationObserver(sync);
      for (let current: Element | null = observedNode; current; current = current.parentElement) {
        mutationObserver.observe(current, {
          attributes: true,
          attributeFilter: ["inert", "aria-hidden"],
        });
      }
    }

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    sync();

    return () => {
      disposed = true;
      stop();
      intersectionObserver?.disconnect();
      mutationObserver?.disconnect();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
  }, [delayMs, elementRef, enabled, immediateOnResume]);
}

/** Subscribes to `document.visibilitychange` for non-React services. */
export function observeDocumentVisibility(onChange: (visible: boolean) => void): () => void {
  if (typeof document === "undefined") return () => {};
  const handler = () => onChange(document.visibilityState === "visible");
  document.addEventListener("visibilitychange", handler);
  return () => document.removeEventListener("visibilitychange", handler);
}
