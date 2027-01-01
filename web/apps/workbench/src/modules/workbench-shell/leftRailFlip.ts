export const LEFT_RAIL_CLOSE_DURATION_MS = 160;
export const LEFT_RAIL_CLOSE_EASING = "cubic-bezier(0.23, 1, 0.32, 1)";
export const LEFT_RAIL_OPEN_DURATION_MS = 200;
export const LEFT_RAIL_OPEN_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
const FLIP_MIN_DELTA_PX = 0.5;

export interface LeftRailFlipPlanInput {
  readonly prevRailWidth: number;
  readonly nextRailWidth: number;
  readonly isCompactViewport: boolean;
  readonly reducedMotion: boolean;
  readonly windowResizing: boolean;
  readonly resizingPane: boolean;
}

export interface LeftRailFlipPlan {
  readonly direction: "close" | "open";
  /** Horizontal shift from the new rail edge back to its pre-toggle position (`prev - next`). */
  readonly deltaX: number;
  /** Half-shift for horizontally centered content inside the main column. */
  readonly centerDeltaX: number;
  readonly durationMs: number;
  readonly easing: string;
}

/**
 * Computes the GPU-only WAAPI FLIP plan when the primary left navigation rail
 * expands or collapses. Layout width commits in a single frame (eliminating
 * per-frame full-page reflows and ResizeObserver cascades) while the rail
 * backdrop and centered conversation column glide via `transform: translate3d`.
 */
export function resolveLeftRailFlipPlan(
  input: LeftRailFlipPlanInput,
): LeftRailFlipPlan | null {
  if (
    input.isCompactViewport ||
    input.reducedMotion ||
    input.windowResizing ||
    input.resizingPane ||
    input.prevRailWidth <= 0 ||
    input.nextRailWidth <= 0
  ) {
    return null;
  }
  const deltaX = input.prevRailWidth - input.nextRailWidth;
  if (!Number.isFinite(deltaX) || Math.abs(deltaX) < 1) {
    return null;
  }
  const direction = deltaX > 0 ? "close" : "open";
  return {
    direction,
    deltaX,
    centerDeltaX: deltaX / 2,
    durationMs:
      direction === "close"
        ? LEFT_RAIL_CLOSE_DURATION_MS
        : LEFT_RAIL_OPEN_DURATION_MS,
    easing:
      direction === "close"
        ? LEFT_RAIL_CLOSE_EASING
        : LEFT_RAIL_OPEN_EASING,
  };
}

/**
 * Combines a new left-rail FLIP displacement with any in-flight `translateX`
 * captured before cancelling an interrupted toggle animation.
 */
export function computeInterruptedLeftRailFlipStartX(
  deltaX: number,
  currentTranslateX: number,
): number {
  const combined = deltaX + (Number.isFinite(currentTranslateX) ? currentTranslateX : 0);
  return Math.abs(combined) < FLIP_MIN_DELTA_PX ? 0 : combined;
}

/** Reads an element's current live horizontal `translateX` in CSS px. */
export function readElementTranslateX(element: HTMLElement): number {
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") {
    return 0;
  }
  const transform = window.getComputedStyle(element).transform;
  if (!transform || transform === "none") return 0;
  if (typeof DOMMatrixReadOnly === "function") {
    try {
      const tx = new DOMMatrixReadOnly(transform).m41;
      return Number.isFinite(tx) ? tx : 0;
    } catch {
      return 0;
    }
  }
  const match = transform.match(/^matrix\(([^)]+)\)$/);
  if (!match) return 0;
  const parts = match[1]!.split(",");
  const tx = Number.parseFloat(parts[4] ?? "0");
  return Number.isFinite(tx) ? tx : 0;
}
