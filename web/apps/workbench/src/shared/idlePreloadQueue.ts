export interface IdlePreloadQueueOptions<T> {
  readonly items: readonly T[];
  readonly run: (item: T, signal: AbortSignal) => Promise<void> | void;
  readonly shouldSkip: () => boolean;
  /** Optional synchronous fast-skip predicate for items already loaded mid-queue (consumes no `stepGapMs` slot). */
  readonly shouldSkipItem?: (item: T) => boolean;
  /**
   * Optional predicate returning milliseconds to pause before starting the next item
   * (e.g. while the user is typing or composing in an IME). Returning `> 0` reschedules
   * gently instead of cancelling the queue.
   */
  readonly getDeferDelayMs?: () => number;
  readonly maxConcurrent?: number;
  readonly maxItems?: number;
  readonly initialDelayMs?: number;
  readonly stepGapMs?: number;
  /** Optional dynamic gap override between `completedItem` and the upcoming `nextItem`. */
  readonly getStepGapMs?: (nextItem: T, completedItem: T) => number;
  readonly idleTimeoutMs?: number;
  readonly idleFallbackDelayMs?: number;
  readonly signal?: AbortSignal;
  readonly scheduleIdle?: (cb: () => void, timeoutMs: number, fallbackDelayMs: number) => () => void;
  readonly setTimeoutFn?: typeof setTimeout;
  readonly clearTimeoutFn?: typeof clearTimeout;
}

export interface ObserveUserTypingActivityOptions {
  /** Quiet window in milliseconds after the last typing / IME event before idle pre-execution resumes. */
  readonly quietWindowMs?: number;
  readonly target?: Pick<EventTarget, "addEventListener" | "removeEventListener"> | null;
  readonly now?: () => number;
}

export interface UserTypingActivityTracker {
  getDeferDelayMs(): number;
  dispose(): void;
}

export interface IdlePreloadQueueHandle {
  cancel(): void;
  readonly cancelled: boolean;
  readonly startedCount: number;
  readonly completedCount: number;
}

function defaultScheduleIdle(
  cb: () => void,
  timeoutMs: number,
  fallbackDelayMs: number,
): () => void {
  if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(() => cb(), { timeout: timeoutMs });
    return () => window.cancelIdleCallback(id);
  }
  const timer = setTimeout(cb, fallbackDelayMs);
  return () => clearTimeout(timer);
}

/**
 * Low-concurrency, bounded background idle prefetch queue.
 *
 * - Enforces `maxItems` and `maxConcurrent` (default 1) so foreground traffic is never starved.
 * - Re-checks `shouldSkip()` (Save-Data / slow network) before starting and before every item.
 * - Immediately cancels remaining work and aborts the internal AbortSignal on cancel,
 *   parent signal abort, navigation, page hide, or account sign-out.
 */
export function startIdlePreloadQueue<T>(
  options: IdlePreloadQueueOptions<T>,
): IdlePreloadQueueHandle {
  const maxConcurrent = Math.max(1, options.maxConcurrent ?? 1);
  const maxItems = Math.max(0, options.maxItems ?? options.items.length);
  const initialDelayMs = Math.max(0, options.initialDelayMs ?? 1000);
  const stepGapMs = Math.max(0, options.stepGapMs ?? 200);
  const idleTimeoutMs = options.idleTimeoutMs ?? 2500;
  const idleFallbackDelayMs = options.idleFallbackDelayMs ?? 300;
  const scheduleIdle = options.scheduleIdle ?? defaultScheduleIdle;
  const setTimeoutFn: typeof setTimeout =
    options.setTimeoutFn ??
    (((...args: Parameters<typeof setTimeout>) =>
      globalThis.setTimeout(...args)) as typeof setTimeout);
  const clearTimeoutFn: typeof clearTimeout =
    options.clearTimeoutFn ??
    (((...args: Parameters<typeof clearTimeout>) => {
      globalThis.clearTimeout(...args);
    }) as typeof clearTimeout);

  const boundedItems = options.items.slice(0, maxItems);
  const controller = new AbortController();
  const cleanupHandles = new Set<() => void>();

  let cancelled = false;
  let nextIndex = 0;
  let activeCount = 0;
  let startedCount = 0;
  let completedCount = 0;

  const addCleanup = (fn: () => void) => {
    cleanupHandles.add(fn);
    return () => {
      cleanupHandles.delete(fn);
    };
  };

  const releaseCleanups = () => {
    for (const fn of [...cleanupHandles]) {
      fn();
    }
    cleanupHandles.clear();
  };

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    controller.abort();
    releaseCleanups();
  };

  if (options.signal) {
    if (options.signal.aborted) {
      cancel();
    } else {
      const onAbort = () => cancel();
      options.signal.addEventListener("abort", onAbort, { once: true });
      addCleanup(() => options.signal?.removeEventListener("abort", onAbort));
    }
  }

  const scheduleNextPump = (delayMs: number) => {
    if (cancelled || nextIndex >= boundedItems.length) return;
    if (options.shouldSkip()) {
      cancel();
      return;
    }
    const triggerIdle = () => {
      if (cancelled) return;
      if (options.shouldSkip()) {
        cancel();
        return;
      }
      const deferMs = Math.max(0, options.getDeferDelayMs?.() ?? 0);
      if (deferMs > 0) {
        scheduleNextPump(deferMs);
        return;
      }
      let releaseIdle: (() => void) | null = null;
      const cancelIdle = scheduleIdle(
        () => {
          releaseIdle?.();
          pump();
        },
        idleTimeoutMs,
        idleFallbackDelayMs,
      );
      releaseIdle = addCleanup(cancelIdle);
    };

    if (delayMs <= 0) {
      triggerIdle();
      return;
    }
    let releaseTimer: (() => void) | null = null;
    const timer = setTimeoutFn(() => {
      releaseTimer?.();
      triggerIdle();
    }, delayMs);
    releaseTimer = addCleanup(() => clearTimeoutFn(timer));
  };

  const pump = () => {
    let launchedInPump = 0;
    while (
      !cancelled &&
      activeCount < maxConcurrent &&
      launchedInPump < maxConcurrent &&
      nextIndex < boundedItems.length
    ) {
      if (options.shouldSkip()) {
        cancel();
        return;
      }
      const deferMs = Math.max(0, options.getDeferDelayMs?.() ?? 0);
      if (deferMs > 0) {
        if (activeCount === 0) {
          scheduleNextPump(deferMs);
        }
        return;
      }
      const item = boundedItems[nextIndex]!;
      nextIndex += 1;
      if (options.shouldSkipItem?.(item)) {
        continue;
      }
      activeCount += 1;
      launchedInPump += 1;
      startedCount += 1;

      const finishItem = () => {
        activeCount -= 1;
        completedCount += 1;
        if (!cancelled) {
          if (nextIndex < boundedItems.length) {
            const nextItem = boundedItems[nextIndex]!;
            const nextGapMs = Math.max(
              0,
              options.getStepGapMs ? options.getStepGapMs(nextItem, item) : stepGapMs,
            );
            scheduleNextPump(nextGapMs);
          } else if (activeCount === 0) {
            releaseCleanups();
          }
        }
      };

      try {
        const result = options.run(item, controller.signal);
        if (result && typeof (result as Promise<void>).then === "function") {
          void Promise.resolve(result).then(finishItem, finishItem);
        } else {
          finishItem();
        }
      } catch {
        finishItem();
      }
    }
    if (!cancelled && activeCount === 0 && nextIndex >= boundedItems.length) {
      releaseCleanups();
    }
  };

  if (!cancelled && boundedItems.length > 0 && !options.shouldSkip()) {
    scheduleNextPump(initialDelayMs);
  } else {
    releaseCleanups();
  }

  return {
    cancel,
    get cancelled() {
      return cancelled;
    },
    get startedCount() {
      return startedCount;
    },
    get completedCount() {
      return completedCount;
    },
  };
}

function isEditableTypingTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    closest?: (selector: string) => unknown;
  };
  if (el.isContentEditable === true) return true;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (typeof el.closest === "function") {
    return Boolean(
      el.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"], .ProseMirror, .xterm',
      ),
    );
  }
  return false;
}

/**
 * Tracks active typing and CJK IME composition so background module pre-execution
 * yields cleanly whenever the user is typing in the composer or any input field.
 */
export function observeUserTypingActivity(
  options: ObserveUserTypingActivityOptions = {},
): UserTypingActivityTracker {
  const quietWindowMs = Math.max(0, options.quietWindowMs ?? 800);
  const target =
    options.target !== undefined
      ? options.target
      : typeof document !== "undefined"
        ? document
        : null;
  const now = options.now ?? (() => Date.now());

  if (!target || quietWindowMs === 0) {
    return {
      getDeferDelayMs: () => 0,
      dispose: () => {},
    };
  }

  let composing = false;
  let lastActivityAt = -Infinity;
  let disposed = false;

  const onCompositionStart = () => {
    composing = true;
    lastActivityAt = now();
  };
  const onCompositionUpdate = () => {
    composing = true;
    lastActivityAt = now();
  };
  const onCompositionEnd = () => {
    composing = false;
    lastActivityAt = now();
  };
  const onInput = () => {
    lastActivityAt = now();
  };
  const onKeyDown = (event: Event) => {
    const kb = event as KeyboardEvent;
    if (kb.isComposing || kb.keyCode === 229 || isEditableTypingTarget(kb.target)) {
      lastActivityAt = now();
    }
  };

  const listenerOpts: AddEventListenerOptions = { capture: true, passive: true };
  target.addEventListener("compositionstart", onCompositionStart, listenerOpts);
  target.addEventListener("compositionupdate", onCompositionUpdate, listenerOpts);
  target.addEventListener("compositionend", onCompositionEnd, listenerOpts);
  target.addEventListener("beforeinput", onInput, listenerOpts);
  target.addEventListener("input", onInput, listenerOpts);
  target.addEventListener("keydown", onKeyDown, listenerOpts);

  return {
    getDeferDelayMs(): number {
      if (disposed) return 0;
      if (composing) return quietWindowMs;
      const elapsed = now() - lastActivityAt;
      if (elapsed < 0) return quietWindowMs;
      return elapsed < quietWindowMs ? quietWindowMs - elapsed : 0;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      composing = false;
      target.removeEventListener("compositionstart", onCompositionStart, true);
      target.removeEventListener("compositionupdate", onCompositionUpdate, true);
      target.removeEventListener("compositionend", onCompositionEnd, true);
      target.removeEventListener("beforeinput", onInput, true);
      target.removeEventListener("input", onInput, true);
      target.removeEventListener("keydown", onKeyDown, true);
    },
  };
}
