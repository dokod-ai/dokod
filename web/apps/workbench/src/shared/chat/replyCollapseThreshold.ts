export const DEFAULT_CHAT_VIEWPORT_HEIGHT = 800;
export const SHORT_VIEWPORT_BREAKPOINT = 650;
export const MIN_COLLAPSE_HIDDEN_SAVINGS = 160;

export interface AdaptiveReplyCollapseMetrics {
  /** Exposed height (px) when a long assistant reply is collapsed. */
  readonly collapsedHeight: number;
  /** Viewport-scaled trigger floor (px) below which replies stay fully expanded. */
  readonly triggerHeight: number;
  /** Minimum hidden height savings (px) required before drawing a collapse mask. */
  readonly minHiddenSavings: number;
  /** Effective collapse threshold: `max(triggerHeight, collapsedHeight + minHiddenSavings)`. */
  readonly threshold: number;
}

function clamp(min: number, value: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Computes viewport-adaptive long-reply collapse metrics so short/medium replies
 * (e.g. 10–14 lines of text or a compact update with a small image) stay expanded
 * without showing a redundant "Expand" button.
 */
export function resolveAdaptiveReplyCollapseMetrics(
  viewportHeight: number | null | undefined,
): AdaptiveReplyCollapseMetrics {
  const vh =
    typeof viewportHeight === "number" && Number.isFinite(viewportHeight) && viewportHeight > 0
      ? viewportHeight
      : DEFAULT_CHAT_VIEWPORT_HEIGHT;

  let triggerHeight: number;
  let collapsedHeight: number;
  if (vh >= SHORT_VIEWPORT_BREAKPOINT) {
    triggerHeight = clamp(420, Math.round(vh * 0.55), 640);
    collapsedHeight = clamp(260, Math.round(vh * 0.34), 380);
  } else {
    triggerHeight = Math.min(420, Math.max(280, Math.round(vh * 0.65)));
    collapsedHeight = Math.min(260, Math.max(180, Math.round(vh * 0.42)));
  }

  const threshold = Math.max(triggerHeight, collapsedHeight + MIN_COLLAPSE_HIDDEN_SAVINGS);
  return {
    collapsedHeight,
    triggerHeight,
    minHiddenSavings: MIN_COLLAPSE_HIDDEN_SAVINGS,
    threshold,
  };
}

export function shouldCollapseReplyHeight(
  scrollHeight: number,
  metrics: AdaptiveReplyCollapseMetrics,
): boolean {
  return Number.isFinite(scrollHeight) && scrollHeight >= metrics.threshold;
}

/**
 * Keeps the latest assistant reply protected from auto-collapse even after the user
 * submits a new question and before the next assistant reply has started streaming.
 */
export function resolveProtectedLatestReplyId(
  latestAutoExpandedReplyId: string | null,
  latestAnyReplyId: string | null,
): string | null {
  return latestAutoExpandedReplyId ?? latestAnyReplyId;
}

/** A reply's own default wins; otherwise every reply but the latest opens folded. */
export function replyOpensFolded(isLatest: boolean, foldDefault: boolean | undefined): boolean {
  return foldDefault ?? !isLatest;
}

interface ViewportHeightSubscriberEntry {
  readonly listeners: Set<(height: number) => void>;
  readonly observer: ResizeObserver | null;
  timer: number | null;
  lastHeight: number;
}

const VIEWPORT_RESIZE_DEBOUNCE_MS = 180;
const viewportObserverRegistry = new WeakMap<HTMLElement, ViewportHeightSubscriberEntry>();
const windowListeners = new Set<(height: number) => void>();
let windowResizeTimer: number | null = null;
let windowListenerBound = false;

function handleWindowResize() {
  if (windowResizeTimer !== null) window.clearTimeout(windowResizeTimer);
  windowResizeTimer = window.setTimeout(() => {
    windowResizeTimer = null;
    const nextHeight =
      typeof window !== "undefined" && window.innerHeight > 0
        ? Math.round(window.innerHeight)
        : DEFAULT_CHAT_VIEWPORT_HEIGHT;
    for (const listener of windowListeners) {
      listener(nextHeight);
    }
  }, VIEWPORT_RESIZE_DEBOUNCE_MS);
}

/**
 * Shares a single debounced `ResizeObserver` per `.chat-viewport` across all mounted
 * collapsible replies, eliminating per-message ResizeObserver proliferation.
 */
export function subscribeChatViewportHeight(
  viewport: HTMLElement | null,
  listener: (height: number) => void,
): () => void {
  if (typeof window === "undefined") return () => undefined;
  if (!viewport) {
    windowListeners.add(listener);
    if (!windowListenerBound) {
      windowListenerBound = true;
      window.addEventListener("resize", handleWindowResize, { passive: true });
    }
    return () => {
      windowListeners.delete(listener);
      if (windowListeners.size === 0 && windowListenerBound) {
        windowListenerBound = false;
        window.removeEventListener("resize", handleWindowResize);
        if (windowResizeTimer !== null) {
          window.clearTimeout(windowResizeTimer);
          windowResizeTimer = null;
        }
      }
    };
  }

  let entry = viewportObserverRegistry.get(viewport);
  if (!entry) {
    const stored: {
      readonly listeners: Set<(height: number) => void>;
      observer: ResizeObserver | null;
      timer: number | null;
      lastHeight: number;
    } = {
      listeners: new Set<(height: number) => void>(),
      observer: null,
      timer: null,
      lastHeight: viewport.clientHeight > 0 ? Math.round(viewport.clientHeight) : 0,
    };
    if (typeof ResizeObserver !== "undefined") {
      stored.observer = new ResizeObserver(() => {
        if (stored.timer !== null) window.clearTimeout(stored.timer);
        stored.timer = window.setTimeout(() => {
          stored.timer = null;
          const nextHeight =
            viewport.clientHeight > 0
              ? Math.round(viewport.clientHeight)
              : typeof window !== "undefined" && window.innerHeight > 0
                ? Math.round(window.innerHeight)
                : DEFAULT_CHAT_VIEWPORT_HEIGHT;
          if (Math.abs(nextHeight - stored.lastHeight) < 2) return;
          stored.lastHeight = nextHeight;
          for (const fn of stored.listeners) {
            fn(nextHeight);
          }
        }, VIEWPORT_RESIZE_DEBOUNCE_MS);
      });
      stored.observer.observe(viewport);
    }
    entry = stored;
    viewportObserverRegistry.set(viewport, entry);
  }
  entry.listeners.add(listener);
  return () => {
    const current = viewportObserverRegistry.get(viewport);
    if (!current) return;
    current.listeners.delete(listener);
    if (current.listeners.size === 0) {
      if (current.timer !== null) {
        window.clearTimeout(current.timer);
        current.timer = null;
      }
      current.observer?.disconnect();
      viewportObserverRegistry.delete(viewport);
    }
  };
}
