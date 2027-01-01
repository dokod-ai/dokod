import { shouldSkipBackgroundPreload } from "./fileContentPreloadCache";

export const HOVER_PREFETCH_DELAY_MS = 120;
export const HOVER_PREFETCH_SCROLL_SUPPRESS_MS = 200;
export const HOVER_PREFETCH_MAX_CONCURRENT = 2;
export const HOVER_PREFETCH_BUDGET_WINDOW_MS = 10_000;
export const HOVER_PREFETCH_BUDGET_MAX_INTENTS = 8;

export interface HoverPrefetchOptions {
  readonly delayMs?: number;
  readonly scrollSuppressMs?: number;
  readonly maxConcurrent?: number;
  readonly budgetWindowMs?: number;
  readonly budgetMaxIntents?: number;
  readonly now?: () => number;
  readonly shouldSkip?: () => boolean;
}

export function isMouseHoverPointer(event: {
  readonly pointerType: string;
  readonly buttons: number;
}): boolean {
  return event.pointerType === "mouse" && event.buttons === 0;
}

function defaultShouldSkip(): boolean {
  if (typeof document !== "undefined" && document.hidden) return true;
  return shouldSkipBackgroundPreload();
}

/**
 * Shared hover-intent scheduler for read-only Matter and Task prefetching.
 *
 * - Delays hover prefetch by `delayMs` (120ms) and cancels the pending timer on
 *   pointer leave without aborting requests already in flight.
 * - Suppresses hover prefetches briefly during scroll (`scrollSuppressMs`).
 * - Caps concurrent hover-dispatched reads (`maxConcurrent`) and applies a
 *   sliding-window budget (`budgetMaxIntents` per `budgetWindowMs`).
 * - Immediate intents (`now()`, e.g. `pointerdown` / keyboard `focus`) cancel
 *   any queued hover timer for the same key and run immediately without being
 *   blocked by hover concurrency or budget limits.
 * - Strictly read-only: callers must only pass read-only prefetch callbacks
 *   that never wake or extend sandboxes.
 */
export class HoverPrefetcher {
  private readonly delayMs: number;
  private readonly scrollSuppressMs: number;
  private readonly maxConcurrent: number;
  private readonly budgetWindowMs: number;
  private readonly budgetMaxIntents: number;
  private readonly clock: () => number;
  private readonly shouldSkip: () => boolean;

  private pendingKey = "";
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private lastScrollAt = -Infinity;
  private activeCount = 0;
  private readonly intentTimestamps: number[] = [];
  private disposed = false;

  constructor(options: HoverPrefetchOptions = {}) {
    this.delayMs = options.delayMs ?? HOVER_PREFETCH_DELAY_MS;
    this.scrollSuppressMs = options.scrollSuppressMs ?? HOVER_PREFETCH_SCROLL_SUPPRESS_MS;
    this.maxConcurrent = options.maxConcurrent ?? HOVER_PREFETCH_MAX_CONCURRENT;
    this.budgetWindowMs = options.budgetWindowMs ?? HOVER_PREFETCH_BUDGET_WINDOW_MS;
    this.budgetMaxIntents = options.budgetMaxIntents ?? HOVER_PREFETCH_BUDGET_MAX_INTENTS;
    this.clock = options.now ?? (() => Date.now());
    this.shouldSkip = options.shouldSkip ?? defaultShouldSkip;
  }

  noteScroll(): void {
    this.lastScrollAt = this.clock();
    this.cancel();
  }

  schedule(key: string, run: () => Promise<unknown>): void {
    if (this.disposed || !key) return;
    if (this.shouldSkip()) return;
    if (this.clock() - this.lastScrollAt < this.scrollSuppressMs) return;
    this.cancel();
    this.pendingKey = key;
    this.pendingTimer = setTimeout(() => {
      this.pendingTimer = null;
      this.pendingKey = "";
      this.fireHover(run);
    }, this.delayMs);
  }

  cancel(key?: string): void {
    if (key !== undefined && this.pendingKey !== key) return;
    if (this.pendingTimer !== null) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.pendingKey = "";
  }

  now(key: string, run: () => Promise<unknown>): void {
    if (this.disposed) return;
    if (key) this.cancel(key);
    try {
      void Promise.resolve(run()).catch(() => {
        // Silent prefetch isolation.
      });
    } catch {
      // Silent prefetch isolation.
    }
  }

  dispose(): void {
    this.disposed = true;
    this.cancel();
    this.intentTimestamps.length = 0;
  }

  private fireHover(run: () => Promise<unknown>): void {
    if (this.disposed || this.shouldSkip()) return;
    const now = this.clock();
    if (now - this.lastScrollAt < this.scrollSuppressMs) return;
    if (this.activeCount >= this.maxConcurrent) return;
    this.pruneBudget(now);
    if (this.intentTimestamps.length >= this.budgetMaxIntents) return;
    this.intentTimestamps.push(now);

    this.activeCount += 1;
    let settled = false;
    const release = () => {
      if (settled) return;
      settled = true;
      this.activeCount = Math.max(0, this.activeCount - 1);
    };
    try {
      void Promise.resolve(run()).then(release, release);
    } catch {
      release();
    }
  }

  private pruneBudget(now: number): void {
    const cutoff = now - this.budgetWindowMs;
    let drop = 0;
    while (drop < this.intentTimestamps.length && this.intentTimestamps[drop]! <= cutoff) {
      drop += 1;
    }
    if (drop > 0) this.intentTimestamps.splice(0, drop);
  }
}

let sharedPrefetcher: HoverPrefetcher | null = null;
let scrollListenersBound = false;

export function getHoverPrefetcher(): HoverPrefetcher {
  if (!sharedPrefetcher) {
    sharedPrefetcher = new HoverPrefetcher();
  }
  if (!scrollListenersBound && typeof window !== "undefined") {
    scrollListenersBound = true;
    const onScroll = () => sharedPrefetcher?.noteScroll();
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("wheel", onScroll, { passive: true, capture: true });
  }
  return sharedPrefetcher;
}
