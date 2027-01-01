import {
  ASSISTANT_SYNC_INDICATOR_ANTI_FLASH_MS,
  ASSISTANT_SYNC_INDICATOR_MIN_DWELL_MS,
} from "../../../shared/assistantLastScreenCacheSchema";

export interface SyncIndicatorClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(handle: ReturnType<typeof setTimeout>): void;
}

const defaultClock: SyncIndicatorClock = {
  now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};

/**
 * Governs the topbar sync micro-status visibility with:
 * - `antiFlashMs` (120ms): fast network responses never flash the indicator.
 * - `minDwellMs` (450ms): once shown, stays visible long enough to avoid flicker.
 */
export class SyncIndicatorTimingController {
  private visible = false;
  private syncing = false;
  private shownAtMs = 0;
  private showTimer: ReturnType<typeof setTimeout> | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly onVisibilityChange: (visible: boolean) => void;
  private readonly options: {
    readonly antiFlashMs?: number;
    readonly minDwellMs?: number;
    readonly clock?: SyncIndicatorClock;
  };

  constructor(
    onVisibilityChange: (visible: boolean) => void,
    options: {
      readonly antiFlashMs?: number;
      readonly minDwellMs?: number;
      readonly clock?: SyncIndicatorClock;
    } = {},
  ) {
    this.onVisibilityChange = onVisibilityChange;
    this.options = options;
  }

  private get antiFlashMs(): number {
    return this.options.antiFlashMs ?? ASSISTANT_SYNC_INDICATOR_ANTI_FLASH_MS;
  }

  private get minDwellMs(): number {
    return this.options.minDwellMs ?? ASSISTANT_SYNC_INDICATOR_MIN_DWELL_MS;
  }

  private get clock(): SyncIndicatorClock {
    return this.options.clock ?? defaultClock;
  }

  private clearTimers(): void {
    if (this.showTimer !== null) {
      this.clock.clearTimeout(this.showTimer);
      this.showTimer = null;
    }
    if (this.hideTimer !== null) {
      this.clock.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private setVisible(next: boolean): void {
    if (this.visible === next) return;
    this.visible = next;
    this.onVisibilityChange(next);
  }

  beginSync(): void {
    if (this.syncing) return;
    this.syncing = true;
    if (this.hideTimer !== null) {
      this.clock.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.visible) return;
    if (this.antiFlashMs <= 0) {
      this.shownAtMs = this.clock.now();
      this.setVisible(true);
      return;
    }
    this.showTimer = this.clock.setTimeout(() => {
      this.showTimer = null;
      if (!this.syncing) return;
      this.shownAtMs = this.clock.now();
      this.setVisible(true);
    }, this.antiFlashMs);
  }

  endSync(): void {
    if (!this.syncing) return;
    this.syncing = false;
    if (this.showTimer !== null) {
      this.clock.clearTimeout(this.showTimer);
      this.showTimer = null;
    }
    if (!this.visible) return;
    const elapsed = Math.max(0, this.clock.now() - this.shownAtMs);
    const remaining = this.minDwellMs - elapsed;
    if (remaining <= 0) {
      this.setVisible(false);
      return;
    }
    this.hideTimer = this.clock.setTimeout(() => {
      this.hideTimer = null;
      if (!this.syncing) {
        this.setVisible(false);
      }
    }, remaining);
  }

  resetImmediate(): void {
    this.syncing = false;
    this.clearTimers();
    this.setVisible(false);
  }

  dispose(): void {
    this.syncing = false;
    this.clearTimers();
  }
}
