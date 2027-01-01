/**
 * Lightweight, DOM-free coordinator for workbench split-pane CSS transitions
 * (right rail expand/collapse, split detail drawer open/close).
 *
 * Keeping transition state in module memory avoids mutating root DOM attributes
 * (which would trigger full-tree style recalcs) while allowing ResizeObservers
 * and auxiliary visibility checks to skip per-frame forced reflows during the
 * ~180–240ms transition and flush once when layout settles.
 */

const startListeners = new Set<(token: number) => void>();
const endListeners = new Set<() => void>();
const activeTokens = new Map<number, number | null>();
let nextToken = 0;
let pendingEndFlush = false;

function notifyEndListeners(): void {
  pendingEndFlush = false;
  for (const listener of Array.from(endListeners)) {
    try {
      listener();
    } catch {
      // Keep remaining listeners running even if one observer throws.
    }
  }
}

function settleToken(token: number, shouldFlush: boolean): void {
  if (!activeTokens.has(token)) return;
  const timer = activeTokens.get(token) ?? null;
  activeTokens.delete(token);
  if (timer !== null && typeof window !== "undefined") {
    window.clearTimeout(timer);
  }
  if (shouldFlush) {
    pendingEndFlush = true;
  }
  if (activeTokens.size === 0) {
    if (pendingEndFlush) {
      notifyEndListeners();
    } else {
      pendingEndFlush = false;
    }
  }
}

export function isSplitTransitionActive(): boolean {
  return activeTokens.size > 0;
}

export interface SplitTransitionHandle {
  /** Monotonic identifier for this split transition. */
  readonly token: number;
  /** Completes this transition early (e.g. on `transitionend`) and flushes listeners once all active transitions settle. */
  readonly finish: () => void;
  /** Cancels this transition (e.g. superseded by a reverse toggle or unmount) without forcing a flush. */
  readonly cancel: () => void;
}

/**
 * Marks a split-pane transition active for up to `durationMs` (safety fallback
 * when `transitionend` is skipped or interrupted). Multiple concurrent
 * transitions (e.g. left-rail and right-rail FLIP) are reference-counted so
 * observers stay paused until every active transition settles.
 */
export function beginSplitTransition(durationMs: number): SplitTransitionHandle {
  if (durationMs <= 0 || typeof window === "undefined") {
    return { token: 0, finish: () => {}, cancel: () => {} };
  }
  const token = ++nextToken;
  const timer = window.setTimeout(() => {
    settleToken(token, true);
  }, durationMs);
  activeTokens.set(token, timer);
  for (const listener of Array.from(startListeners)) {
    try {
      listener(token);
    } catch {
      // Keep remaining start listeners running even if one throws.
    }
  }
  return {
    token,
    finish: () => {
      settleToken(token, true);
    },
    cancel: () => {
      settleToken(token, false);
    },
  };
}

export function subscribeSplitTransitionStart(
  listener: (token: number) => void,
): () => void {
  startListeners.add(listener);
  return () => {
    startListeners.delete(listener);
  };
}

export function subscribeSplitTransitionEnd(listener: () => void): () => void {
  endListeners.add(listener);
  return () => {
    endListeners.delete(listener);
  };
}
