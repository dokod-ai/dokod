export const CHOICE_HOVER_ENTER_DELAY_MS = 120;
export const CHOICE_HOVER_SWITCH_DELAY_MS = 120;
export const CHOICE_HOVER_WARM_WINDOW_MS = 320;
export const CHOICE_HOVER_CLEAR_DELAY_MS = 40;
/** How long an arrow waits after its quote or reply lights up. */
export const CHOICE_ARROW_REVEAL_DELAY_MS = 120;

type TimerHandle = number;

export interface ChoiceHoverIntentOptions<TItem, TAnchor> {
  getKey: (item: TItem) => string;
  onActiveChange: (item: TItem | null, anchor: TAnchor | null) => void;
  enterDelayMs?: number;
  switchDelayMs?: number;
  warmWindowMs?: number;
  clearDelayMs?: number;
  setTimeoutFn?: (fn: () => void, ms: number) => TimerHandle;
  clearTimeoutFn?: (handle: TimerHandle) => void;
  nowFn?: () => number;
}

export interface ChoiceHoverIntentController<TItem, TAnchor> {
  pointerEnter: (item: TItem, anchor: TAnchor | null) => void;
  /** Holds a pending choice back until the pointer rests on it. */
  pointerMove: () => void;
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
  warmWindowMs = CHOICE_HOVER_WARM_WINDOW_MS,
  clearDelayMs = CHOICE_HOVER_CLEAR_DELAY_MS,
  setTimeoutFn = (fn, ms) => window.setTimeout(fn, ms),
  clearTimeoutFn = (handle) => window.clearTimeout(handle),
  nowFn = () => Date.now(),
}: ChoiceHoverIntentOptions<TItem, TAnchor>): ChoiceHoverIntentController<TItem, TAnchor> {
  let active: { key: string; item: TItem; anchor: TAnchor | null } | null = null;
  let pending: { key: string; item: TItem; anchor: TAnchor | null } | null = null;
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

  const pointerEnter = (item: TItem, anchor: TAnchor | null) => {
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
    if (active !== null) {
      setActive(null);
    }

    pending = { key, item, anchor };
    scheduleEnter(isWarm ? switchDelayMs : enterDelayMs);
  };

  const pointerMove = () => {
    if (enterTimer === null) return;
    clearTimeoutFn(enterTimer);
    scheduleEnter(switchDelayMs);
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
