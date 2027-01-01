export interface DockedRailClosingPhaseInput {
  readonly committedDockedRailOpen: boolean;
  readonly isDockedRailOpen: boolean;
  readonly railClosingActive: boolean;
  readonly parentVisible: boolean;
  readonly layoutReady: boolean;
  readonly isDetailDrawerSplit: boolean;
  readonly overlayOpen: boolean;
  readonly resizing: boolean;
  readonly reducedMotion: boolean;
}

/**
 * Resolves whether the docked right rail should render in its 160ms closing-overlay
 * phase during the very same React commit that collapses the rail, avoiding an
 * extra pre-paint `useLayoutEffect` -> `setState` commit.
 */
export function resolveDockedRailClosingPhase(
  input: DockedRailClosingPhaseInput,
): boolean {
  const canStayClosing =
    !input.isDockedRailOpen &&
    input.parentVisible &&
    !input.isDetailDrawerSplit &&
    !input.overlayOpen &&
    !input.resizing;
  if (!canStayClosing) {
    return false;
  }
  if (input.railClosingActive) {
    return true;
  }
  return (
    input.committedDockedRailOpen &&
    input.layoutReady &&
    !input.reducedMotion
  );
}

export interface DeferredVisibilitySyncHost {
  readonly requestFrame: (callback: () => void) => number;
  readonly cancelFrame: (handle: number) => void;
  readonly runTransition: (callback: () => void) => void;
  readonly getLatestVisible: () => boolean;
  readonly applyVisible: (updater: (current: boolean) => boolean) => void;
}

/**
 * Schedules a post-first-frame visibility update (both show and hide) so toggling
 * the right rail never synchronously re-renders the task/inbox subtree inside the
 * collapse/expand click commit.
 *
 * Cancelling the returned cleanup cancels both the pending frame callback and any
 * already-queued transition updater if the user rapidly reverses the toggle.
 */
export function scheduleDeferredVisibilitySync(
  currentDeferredVisible: boolean,
  targetVisible: boolean,
  host: DeferredVisibilitySyncHost,
): (() => void) | undefined {
  if (currentDeferredVisible === targetVisible) {
    return undefined;
  }
  let cancelled = false;
  const frameId = host.requestFrame(() => {
    if (cancelled || host.getLatestVisible() !== targetVisible) {
      return;
    }
    host.runTransition(() => {
      if (cancelled || host.getLatestVisible() !== targetVisible) {
        return;
      }
      host.applyVisible((current) => {
        const latest = host.getLatestVisible();
        if (cancelled || latest !== targetVisible) {
          return current;
        }
        return current === latest ? current : latest;
      });
    });
  });
  return () => {
    cancelled = true;
    host.cancelFrame(frameId);
  };
}

export const RIGHT_RAIL_CLOSE_DURATION_MS = 160;
export const RIGHT_RAIL_CLOSE_EASING = "cubic-bezier(0.23, 1, 0.32, 1)";
export const RIGHT_RAIL_OPEN_DURATION_MS = 200;
export const RIGHT_RAIL_OPEN_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
const FLIP_MIN_DELTA_PX = 0.5;

export interface RightRailFlipPlanInput {
  readonly prevTrack: number;
  readonly nextTrack: number;
  readonly parentVisible: boolean;
  readonly layoutReady: boolean;
  readonly resizing: boolean;
  readonly dragging: boolean;
  readonly isDetailDrawerSplit: boolean;
  readonly wasDetailDrawerSplit: boolean;
  readonly overlayOpen: boolean;
  readonly reducedMotion: boolean;
  readonly windowResizing: boolean;
}

export interface RightRailFlipPlan {
  readonly direction: "close" | "open";
  readonly trackDeltaX: number;
  readonly centerDeltaX: number;
  readonly durationMs: number;
  readonly easing: string;
}

/**
 * Computes the GPU-only WAAPI FLIP glide plan for the conversation column and
 * topbar chrome when the docked right rail toggles open/closed.
 *
 * Grid track width still commits in a single frame (zero multi-frame reflow),
 * while centered content starts visually at its pre-toggle horizontal position
 * (`translate3d(deltaX, 0, 0)`) and glides smoothly to `translate3d(0, 0, 0)`
 * in lockstep with the right rail's 160ms exit / 200ms enter curve.
 */
export function resolveRightRailFlipPlan(
  input: RightRailFlipPlanInput,
): RightRailFlipPlan | null {
  if (
    !input.parentVisible ||
    !input.layoutReady ||
    input.resizing ||
    input.dragging ||
    input.isDetailDrawerSplit ||
    input.wasDetailDrawerSplit ||
    input.overlayOpen ||
    input.reducedMotion ||
    input.windowResizing
  ) {
    return null;
  }
  const trackDeltaX = input.nextTrack - input.prevTrack;
  if (!Number.isFinite(trackDeltaX) || Math.abs(trackDeltaX) < 1) {
    return null;
  }
  const direction = trackDeltaX < 0 ? "close" : "open";
  return {
    direction,
    trackDeltaX,
    centerDeltaX: trackDeltaX / 2,
    durationMs:
      direction === "close"
        ? RIGHT_RAIL_CLOSE_DURATION_MS
        : RIGHT_RAIL_OPEN_DURATION_MS,
    easing:
      direction === "close"
        ? RIGHT_RAIL_CLOSE_EASING
        : RIGHT_RAIL_OPEN_EASING,
  };
}

/**
 * Combines a new FLIP displacement with an interrupted in-flight WAAPI
 * `translateX` so rapid collapse -> expand -> collapse reversals continue
 * seamlessly from the exact current visual position with zero jump.
 */
export function computeInterruptedFlipStartX(
  deltaX: number,
  currentTranslateX: number,
): number {
  const combined = deltaX + (Number.isFinite(currentTranslateX) ? currentTranslateX : 0);
  return Math.abs(combined) < FLIP_MIN_DELTA_PX ? 0 : combined;
}

