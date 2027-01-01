export const JUMP_BACK_MIN_DISPLACEMENT_PX = 80;
export const JUMP_BACK_MAX_SAME_SCREEN_PX = 140;
export const JUMP_BACK_SAME_SCREEN_VIEWPORT_RATIO = 0.15;

/** Where the reader was before a jump: the message at the top of the view and how far its top sat from the view's top. */
export interface JumpBackPoint {
  readonly messageId: string;
  readonly offset: number;
  /** The reply was unfolded, so the offset only holds while it is unfolded. */
  readonly expanded: boolean;
  /** Earlier history slice the reader left from, or undefined when they left the live conversation. */
  readonly historyFocus?: string;
}

/** How far a view may move and still show the same screen. */
export function computeJumpBackSameScreenThresholdPx(viewportHeight: number): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) {
    return JUMP_BACK_MIN_DISPLACEMENT_PX;
  }
  return Math.max(
    JUMP_BACK_MIN_DISPLACEMENT_PX,
    Math.min(
      JUMP_BACK_MAX_SAME_SCREEN_PX,
      Math.round(viewportHeight * JUMP_BACK_SAME_SCREEN_VIEWPORT_RATIO),
    ),
  );
}

export interface JumpBackViewport {
  readonly offsetOf: (messageId: string) => number | null;
  readonly viewportHeight: number;
}

export const EMPTY_JUMP_BACK_POINTS: readonly JumpBackPoint[] = [];

export function isJumpBackPointInView(
  point: JumpBackPoint,
  offset: number | null,
  viewportHeight: number,
): boolean {
  return (
    offset !== null &&
    Math.abs(offset - point.offset) <= computeJumpBackSameScreenThresholdPx(viewportHeight)
  );
}

/** Drops top points the view has already returned to. */
export function settleJumpBackPoints(
  points: readonly JumpBackPoint[],
  view: JumpBackViewport,
): readonly JumpBackPoint[] {
  const newest = points.at(-1);
  if (!newest) return points;
  if (!isJumpBackPointInView(newest, view.offsetOf(newest.messageId), view.viewportHeight)) {
    return points;
  }
  return settleJumpBackPoints(points.slice(0, -1), view);
}

/**
 * Commits a captured departure after a jump has landed. A departure that is still on the same screen is dropped
 * immediately without hiding older off-screen points.
 */
export function commitJumpBackPoint(
  points: readonly JumpBackPoint[],
  departure: JumpBackPoint,
  view: JumpBackViewport,
): readonly JumpBackPoint[] {
  const settled = settleJumpBackPoints(points, view);
  if (isJumpBackPointInView(departure, view.offsetOf(departure.messageId), view.viewportHeight)) {
    return settled;
  }
  return [...settled, departure];
}
