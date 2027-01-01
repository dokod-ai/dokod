export interface FrameScheduler {
  readonly requestFrame: (cb: () => void) => number;
  readonly cancelFrame: (id: number) => void;
}

const DEFAULT_FRAME_SCHEDULER: FrameScheduler = {
  requestFrame: (cb) => window.requestAnimationFrame(cb),
  cancelFrame: (id) => window.cancelAnimationFrame(id),
};

export interface FrameCoalescer {
  schedule(): void;
  cancel(): void;
  isPending(): boolean;
}

/**
 * Coalesces repeated hot-path triggers (scroll / ResizeObserver bursts) into at
 * most one callback execution per animation frame.
 */
export function createFrameCoalescer(
  run: () => void,
  scheduler: FrameScheduler = DEFAULT_FRAME_SCHEDULER,
): FrameCoalescer {
  let frameId: number | null = null;
  return {
    schedule() {
      if (frameId !== null) return;
      frameId = scheduler.requestFrame(() => {
        frameId = null;
        run();
      });
    },
    cancel() {
      if (frameId === null) return;
      scheduler.cancelFrame(frameId);
      frameId = null;
    },
    isPending() {
      return frameId !== null;
    },
  };
}

export function shouldTrackFollowingUserAnchor(input: {
  readonly mode: "following" | "detached";
  readonly bottomPinned: boolean;
  readonly followTarget: "newest-run" | "bottom";
  readonly clampedByShrink?: boolean;
}): boolean {
  return (
    input.mode === "following" &&
    !input.bottomPinned &&
    input.followTarget === "newest-run" &&
    !input.clampedByShrink
  );
}

/**
 * Resolves whether the scroll-to-bottom indicator should show without calling
 * `isTopAnchored()` (which performs `getBoundingClientRect` reads) whenever the
 * mode is detached, bottom-pinned, targeting bottom, or within ~0.75 screen of bottom.
 */
export function resolveScrolledPastScreen(input: {
  readonly isSmoothJumping: boolean;
  readonly hasLaterRows: boolean;
  readonly mode: "following" | "detached";
  readonly bottomPinned: boolean;
  readonly followTarget: "newest-run" | "bottom";
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly isTopAnchored: () => boolean;
}): boolean {
  if (input.isSmoothJumping) return false;
  if (input.hasLaterRows) return true;
  if (input.clientHeight <= 0) return false;
  const distance = input.scrollHeight - input.scrollTop - input.clientHeight;
  const threshold = Math.max(320, Math.min(560, input.clientHeight * 0.75));
  if (input.mode === "following") {
    if (input.bottomPinned || input.followTarget !== "newest-run" || distance <= threshold) {
      return false;
    }
    return input.isTopAnchored();
  }
  return distance > threshold;
}

export const BOTTOM_AT_END_TOLERANCE_PX = 4;

/**
 * Returns true only when following has genuinely converged at the live tail
 * bottom (not mid-chase, not smooth-jumping, not top-anchored, and within
 * bottom tolerance). Prevents unread tracking from prematurely advancing read
 * ordinals while a smooth chase or touch hold is still above the bottom.
 */
export function resolveIsAtLiveBottom(input: {
  readonly mode: "following" | "detached";
  readonly isChasing: boolean;
  readonly isSmoothJumping: boolean;
  readonly hasLaterRows: boolean;
  readonly isTopAnchored: boolean;
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}): boolean {
  if (
    input.mode !== "following" ||
    input.isChasing ||
    input.isSmoothJumping ||
    input.hasLaterRows ||
    input.isTopAnchored
  ) {
    return false;
  }
  if (input.clientHeight <= 0) return false;
  const distance = input.scrollHeight - input.scrollTop - input.clientHeight;
  return distance <= BOTTOM_AT_END_TOLERANCE_PX;
}

/**
 * Normalizes a WheelEvent axis delta into CSS pixels across DOM_DELTA_PIXEL (0),
 * DOM_DELTA_LINE (1), and DOM_DELTA_PAGE (2) modes so single-notch line/page
 * wheel inputs are never dropped by pixel thresholds.
 */
export function normalizeWheelDeltaPx(
  delta: number,
  deltaMode: number | undefined,
  viewportHeight: number,
): number {
  if (!Number.isFinite(delta) || delta === 0) return 0;
  if (deltaMode === 1) return delta * 16;
  if (deltaMode === 2) return delta * Math.max(viewportHeight, 100);
  return delta;
}
