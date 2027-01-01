/** How far back the heading looks; shorter reads hand jitter, longer lags behind a turn. */
const HEADING_WINDOW_MS = 80;
/** Slack above and below the target, so a line that ends just past a corner still counts. */
const EDGE_SLACK_PX = 16;

/** A pointer that rests this long on the way has stopped heading for the target. */
export const POINTER_AIM_REST_MS = 90;

export interface PointerAim {
  move(x: number, y: number): void;
  /** Whether the current heading meets the near edge of `rect`, which lies on `side` of the pointer. */
  isToward(rect: Pick<DOMRect, "left" | "right" | "top" | "bottom">, side: "left" | "right"): boolean;
}

/**
 * Tells a pointer crossing a list on its way to the card beside it from one moving through the list, so the rows
 * it passes don't replace the card it is reaching for.
 */
export function createPointerAim(now: () => number = () => performance.now()): PointerAim {
  let points: { x: number; y: number; at: number }[] = [];
  return {
    move(x, y) {
      const at = now();
      points.push({ x, y, at });
      while (points.length > 2 && at - points[0]!.at > HEADING_WINDOW_MS) points.shift();
    },
    isToward(rect, side) {
      const from = points[0];
      const to = points[points.length - 1];
      if (!from || !to || from === to) return false;
      const edge = side === "left" ? rect.right : rect.left;
      const dx = to.x - from.x;
      if (side === "left" ? dx > -2 || to.x < edge : dx < 2 || to.x > edge) return false;
      const y = to.y + ((to.y - from.y) * (edge - to.x)) / dx;
      return y >= rect.top - EDGE_SLACK_PX && y <= rect.bottom + EDGE_SLACK_PX;
    },
  };
}
