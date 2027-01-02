export const CHOICE_HOVER_ENTER_DELAY_MS = 120;
export const CHOICE_HOVER_SWITCH_DELAY_MS = 120;
export const CHOICE_HOVER_WARM_WINDOW_MS = 320;
export const CHOICE_HOVER_CLEAR_DELAY_MS = 40;
/** How long an arrow waits after its quote or reply lights up. */
export const CHOICE_ARROW_REVEAL_DELAY_MS = 120;
/** While a quote card is open and the pointer may be crossing a choice on its way to the card. */
export const CHOICE_CARD_SWITCH_DELAY_MS = 60;

/** A pointer that stood still this long sets off anew. */
const TRAIL_REST_MS = 80;
/** Direction is read over this much travel. */
const TRAIL_SPAN_PX = 12;
/** More than the jitter of a hand. */
const TURN_MIN_PX = 3;
/** Share of the travel that has to lead away from the card. */
const LEAVING_RATIO = 0.35;
/** Getting this much closer to the card counts as still heading for it. Below one pixel, the
 * smallest step of a mouse. */
const APPROACH_STEP_PX = 0.5;

interface TrailPoint {
  readonly x: number;
  readonly y: number;
  /** Milliseconds, as in `Event.timeStamp`. */
  readonly at: number;
}

type CardBox = Pick<DOMRect, "left" | "top" | "right" | "bottom">;

/** The pointer as seen from the open quote card. */
export interface ChoiceCardApproach {
  readonly distance: number;
  readonly leaving: boolean;
}

export function distanceToCard(point: Pick<TrailPoint, "x" | "y">, card: CardBox): number {
  return Math.hypot(
    Math.max(card.left - point.x, 0, point.x - card.right),
    Math.max(card.top - point.y, 0, point.y - card.bottom),
  );
}

export interface ChoicePointerTrail {
  add: (point: TrailPoint) => void;
  clear: () => void;
  /** Whether the pointer got to `point`, not yet part of the trail, by leaving the card behind. */
  isLeaving: (point: TrailPoint, card: CardBox) => boolean;
}

export function createChoicePointerTrail(): ChoicePointerTrail {
  let points: TrailPoint[] = [];
  const travelled = (a: TrailPoint, b: TrailPoint) => Math.hypot(a.x - b.x, a.y - b.y);
  /** The part of the trail that still tells where a pointer now at `point` is going. */
  const recent = (point: TrailPoint) => {
    const last = points.at(-1);
    if (last && point.at - last.at >= TRAIL_REST_MS) return [last];
    const start = points.findLastIndex((past) => travelled(past, point) >= TRAIL_SPAN_PX);
    return start > 0 ? points.slice(start) : points;
  };

  return {
    add: (point) => {
      // Bound the trail even when the pointer jitters in a small area.
      points = [...recent(point).slice(-31), point];
    },
    clear: () => {
      points = [];
    },
    isLeaving: (point, card) => {
      const distance = distanceToCard(point, card);
      let nearest: TrailPoint | null = null;
      let nearestDistance = Infinity;
      let farthestSince = 0;
      for (const past of recent(point)) {
        const pastDistance = distanceToCard(past, card);
        if (pastDistance <= nearestDistance) {
          nearest = past;
          nearestDistance = pastDistance;
          farthestSince = 0;
        }
        farthestSince = Math.max(farthestSince, pastDistance);
      }
      if (!nearest) return false;
      const gained = distance - nearestDistance;
      const turnedBack = farthestSince - distance >= TURN_MIN_PX;
      return (
        !turnedBack &&
        gained >= TURN_MIN_PX &&
        gained >= LEAVING_RATIO * travelled(nearest, point)
      );
    },
  };
}

type TimerHandle = number;

export interface ChoiceHoverIntentOptions<TItem, TAnchor> {
  getKey: (item: TItem) => string;
  onActiveChange: (item: TItem | null, anchor: TAnchor | null) => void;
  enterDelayMs?: number;
  switchDelayMs?: number;
  cardSwitchDelayMs?: number;
  warmWindowMs?: number;
  clearDelayMs?: number;
  setTimeoutFn?: (fn: () => void, ms: number) => TimerHandle;
  clearTimeoutFn?: (handle: TimerHandle) => void;
  nowFn?: () => number;
}

export interface ChoiceHoverIntentController<TItem, TAnchor> {
  /** `approach` is given while a quote card is open: the card then stays until the next choice takes over. */
  pointerEnter: (item: TItem, anchor: TAnchor | null, approach?: ChoiceCardApproach) => void;
  /** Without a card, wait for rest. With a card, wait only while getting closer. */
  pointerMove: (cardDistance?: number) => void;
  pointerLeave: () => void;
  pointerDown: (item: TItem) => void;
  focus: (item: TItem, anchor: TAnchor | null) => void;
  blur: () => void;
  clearImmediately: (options?: { resetWarm?: boolean }) => void;
  dispose: () => void;
}

export function createChoiceHoverIntentController<TItem, TAnchor>({
  getKey,
  onActiveChange,
  enterDelayMs = CHOICE_HOVER_ENTER_DELAY_MS,
  switchDelayMs = CHOICE_HOVER_SWITCH_DELAY_MS,
  cardSwitchDelayMs = CHOICE_CARD_SWITCH_DELAY_MS,
  warmWindowMs = CHOICE_HOVER_WARM_WINDOW_MS,
  clearDelayMs = CHOICE_HOVER_CLEAR_DELAY_MS,
  setTimeoutFn = (fn, ms) => window.setTimeout(fn, ms),
  clearTimeoutFn = (handle) => window.clearTimeout(handle),
  nowFn = () => Date.now(),
}: ChoiceHoverIntentOptions<TItem, TAnchor>): ChoiceHoverIntentController<TItem, TAnchor> {
  let active: { key: string; item: TItem; anchor: TAnchor | null } | null = null;
  let pending: { key: string; item: TItem; anchor: TAnchor | null } | null = null;
  let pendingCardDistance = 0;
  let enterTimer: TimerHandle | null = null;
  let clearTimer: TimerHandle | null = null;
  let lastActiveAt: number | null = null;
  let suppressedFocusKey: string | null = null;

  const cancelEnterTimer = () => {
    if (enterTimer !== null) {
      clearTimeoutFn(enterTimer);
      enterTimer = null;
    }
    pending = null;
  };

  const cancelClearTimer = () => {
    if (clearTimer !== null) {
      clearTimeoutFn(clearTimer);
      clearTimer = null;
    }
  };

  const setActive = (
    next: { key: string; item: TItem; anchor: TAnchor | null } | null,
  ) => {
    if (next === null) {
      if (active === null) return;
      active = null;
      lastActiveAt = nowFn();
      onActiveChange(null, null);
      return;
    }
    active = next;
    lastActiveAt = nowFn();
    onActiveChange(next.item, next.anchor);
  };

  const scheduleClear = () => {
    if (active === null) return;
    cancelClearTimer();
    clearTimer = setTimeoutFn(() => {
      clearTimer = null;
      setActive(null);
    }, clearDelayMs);
  };

  const scheduleEnter = (delayMs: number) => {
    enterTimer = setTimeoutFn(() => {
      enterTimer = null;
      const target = pending;
      pending = null;
      if (target) {
        setActive(target);
      }
    }, delayMs);
  };

  const pointerEnter = (item: TItem, anchor: TAnchor | null, approach?: ChoiceCardApproach) => {
    const key = getKey(item);
    if (active?.key === key) {
      cancelEnterTimer();
      cancelClearTimer();
      const anchorChanged = active.anchor !== anchor;
      active = { key, item, anchor };
      if (anchorChanged) {
        onActiveChange(item, anchor);
      }
      return;
    }

    if (pending?.key === key && enterTimer !== null) {
      pending = { key, item, anchor };
      return;
    }

    const isWarm =
      active !== null ||
      (lastActiveAt !== null && nowFn() - lastActiveAt <= warmWindowMs);

    cancelClearTimer();
    cancelEnterTimer();
    if (approach) {
      if (approach.leaving) {
        setActive({ key, item, anchor });
      } else {
        pending = { key, item, anchor };
        pendingCardDistance = approach.distance;
        scheduleEnter(cardSwitchDelayMs);
      }
      return;
    }
    pendingCardDistance = 0;
    if (active !== null) {
      setActive(null);
    }

    pending = { key, item, anchor };
    scheduleEnter(isWarm ? switchDelayMs : enterDelayMs);
  };

  const pointerMove = (cardDistance?: number) => {
    if (enterTimer === null) return;
    if (cardDistance !== undefined) {
      if (cardDistance > pendingCardDistance - APPROACH_STEP_PX) return;
      pendingCardDistance = cardDistance;
    }
    clearTimeoutFn(enterTimer);
    scheduleEnter(cardDistance === undefined ? switchDelayMs : cardSwitchDelayMs);
  };

  const pointerLeave = () => {
    suppressedFocusKey = null;
    cancelEnterTimer();
    scheduleClear();
  };

  const pointerDown = (item: TItem) => {
    suppressedFocusKey = getKey(item);
    cancelEnterTimer();
  };

  const focus = (item: TItem, anchor: TAnchor | null) => {
    const key = getKey(item);
    if (suppressedFocusKey === key) {
      suppressedFocusKey = null;
      return;
    }
    suppressedFocusKey = null;
    cancelEnterTimer();
    cancelClearTimer();
    if (active?.key === key && active.anchor === anchor) {
      return;
    }
    setActive({ key, item, anchor });
  };

  const blur = () => {
    suppressedFocusKey = null;
    cancelEnterTimer();
    scheduleClear();
  };

  const clearImmediately = (options?: { resetWarm?: boolean }) => {
    suppressedFocusKey = null;
    cancelEnterTimer();
    cancelClearTimer();
    setActive(null);
    if (options?.resetWarm) {
      lastActiveAt = null;
    }
  };

  const dispose = () => {
    clearImmediately({ resetWarm: true });
  };

  return {
    pointerEnter,
    pointerMove,
    pointerLeave,
    pointerDown,
    focus,
    blur,
    clearImmediately,
    dispose,
  };
}
