/**
 * Timing, dwell settlement, scroll-recovery, and shared tooltip rules governing
 * the Home Tasks rail hover experience.
 *
 * Row visual hover is handled directly in CSS with zero timer delay and zero
 * React state updates. This module governs the decoupled asynchronous layers so
 * fast sweeps across 30-100+ rows never trigger layout thrashing, accidental
 * unread dismissal, remote history/subscription bursts, or duplicate refreshes:
 *
 * - Tier 1 (In-memory Hover Peek Card): opens in 150ms and switches row-to-row
 *   in 45ms (`syncEnabled: false`), rendering only in-memory data.
 * - Tier 2 (Settled Dwell / Peek Entry): activates at 220ms dwell OR immediately
 *   when the pointer enters the open peek card, flipping `syncEnabled: true` and
 *   firing unread dismissal + preview refresh + prefetch at most once per
 *   unbroken hover session on that thread.
 * - Scroll Cooldown: timestamp-based suppression of peek/network timers while
 *   scrolling (no `pointer-events: none` DOM lock), with automatic recovery once
 *   the 160ms cooldown expires so hovering into a row during cooldown still
 *   opens its peek card and refreshes its preview.
 */

import { HOVER_OPEN_DELAY_MS } from "@dokod/ui-system/hover-timing";

export const TASK_PEEK_RAIL_OPEN_DELAY_MS = HOVER_OPEN_DELAY_MS;
export const TASK_PEEK_RAIL_SWITCH_DELAY_MS = 45;
export const TASK_PEEK_BRIDGE_SWITCH_DELAY_MS = 180;
export const TASK_PEEK_SCROLL_COOLDOWN_MS = 160;
export const TASK_HOVER_NETWORK_DWELL_MS = 220;
export const TASK_ROW_TOOLTIP_OPEN_DELAY_MS = HOVER_OPEN_DELAY_MS;

export interface TaskPeekOpenDelayInput {
  readonly openPeekThreadId: string | null;
  readonly isBridging: boolean;
}

export function resolveTaskPeekOpenDelayMs(input: TaskPeekOpenDelayInput): number {
  if (input.isBridging && input.openPeekThreadId !== null) {
    return TASK_PEEK_BRIDGE_SWITCH_DELAY_MS;
  }
  return input.openPeekThreadId === null
    ? TASK_PEEK_RAIL_OPEN_DELAY_MS
    : TASK_PEEK_RAIL_SWITCH_DELAY_MS;
}

export interface TaskPeekBridgeTrajectoryInput {
  readonly movingIntoPeek: boolean;
  readonly movingIntoOtherRow: boolean;
  readonly dx: number;
  readonly dy: number;
}

/**
 * Returns true when leaving a task row should hold the open left-side peek card
 * in bridge mode while the cursor crosses toward it.
 *
 * When crossing into another task row, require a genuinely horizontal-dominant
 * leftward vector (`|dx| >= |dy| * 1.25` and `dx <= -2`) so normal vertical or
 * slightly angled sweeps down the task list stay on the fast 45ms switch path.
 */
export function shouldEnterTaskPeekBridge(input: TaskPeekBridgeTrajectoryInput): boolean {
  if (input.movingIntoPeek) return true;
  if (input.dx > -2) return false;
  if (!input.movingIntoOtherRow) return true;
  return Math.abs(input.dx) >= Math.abs(input.dy) * 1.25;
}

export function isTaskRailScrollCoolingDown(
  nowMs: number,
  lastScrollAtMs: number,
): boolean {
  return lastScrollAtMs > 0 && nowMs - lastScrollAtMs < TASK_PEEK_SCROLL_COOLDOWN_MS;
}

export interface HomeTaskPeekState {
  readonly threadId: string | null;
  readonly syncEnabled: boolean;
}

export const CLOSED_HOME_TASK_PEEK_STATE: HomeTaskPeekState = Object.freeze({
  threadId: null,
  syncEnabled: false,
});

export interface HomeTaskPeekController {
  get(): HomeTaskPeekState;
  getThreadId(): string | null;
  set(next: HomeTaskPeekState | ((prev: HomeTaskPeekState) => HomeTaskPeekState)): void;
  subscribe(listener: () => void): () => void;
}

export function createHomeTaskPeekController(): HomeTaskPeekController {
  let current: HomeTaskPeekState = CLOSED_HOME_TASK_PEEK_STATE;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    getThreadId: () => current.threadId,
    set: (next) => {
      const resolved = typeof next === "function" ? next(current) : next;
      const normalized =
        resolved.threadId === null
          ? CLOSED_HOME_TASK_PEEK_STATE
          : { threadId: resolved.threadId, syncEnabled: Boolean(resolved.syncEnabled) };
      if (
        normalized.threadId === current.threadId &&
        normalized.syncEnabled === current.syncEnabled
      ) {
        return;
      }
      current = normalized;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export interface HoverPoint {
  readonly x: number;
  readonly y: number;
}

export interface HomeTaskHoverTimerApi {
  now(): number;
  setTimeout(callback: () => void, delayMs: number): number;
  clearTimeout(handle: number): void;
}

const DEFAULT_TIMER_API: HomeTaskHoverTimerApi = {
  now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
  setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
  clearTimeout: (handle) => window.clearTimeout(handle),
};

export interface HomeTaskHoverCoordinatorOptions {
  readonly peekController: HomeTaskPeekController;
  readonly timers?: HomeTaskHoverTimerApi;
  readonly canOpenPeek: () => boolean;
  readonly canSettleDwell?: () => boolean;
  readonly isAnchorValid?: (threadId: string) => boolean;
  readonly onBeforeOpen?: (threadId: string, isBridging: boolean) => void;
  readonly onPeekOpened?: (threadId: string) => void;
  readonly onDwellSettled: (threadId: string) => void;
}

export interface HomeTaskHoverCoordinator {
  requestOpen(
    threadId: string,
    options?: {
      readonly ownerId?: string;
      readonly isBridging?: boolean;
      readonly pointer?: HoverPoint;
    },
  ): void;
  enterPeek(threadId: string): void;
  cancelPendingOpen(threadId?: string, ownerId?: string, clearDwell?: boolean): void;
  leaveRow(threadId: string, movingIntoPeek: boolean): void;
  clearDwell(onlyThreadId?: string): void;
  notifyScroll(): void;
  cancelScrollRecovery(): void;
  hasPendingScrollRecovery(): boolean;
  tryRecoverPostScrollHover(threadId: string, pointer: HoverPoint): void;
  isCoolingDownFromScroll(): boolean;
  hasPendingOpen(): boolean;
  closePeek(onlyThreadId?: string): void;
  restoreSuspendedPeek(threadId: string): void;
  suppressUntilMove(point: HoverPoint | null): void;
  clearSuppressionIfMoved(point: HoverPoint): boolean;
  clearSuppression(): void;
  dispose(): void;
}

export function createHomeTaskHoverCoordinator(
  options: HomeTaskHoverCoordinatorOptions,
): HomeTaskHoverCoordinator {
  const {
    peekController,
    canOpenPeek,
    onBeforeOpen,
    onPeekOpened,
    onDwellSettled,
  } = options;
  const timers = options.timers ?? DEFAULT_TIMER_API;
  const canSettleDwell = options.canSettleDwell ?? canOpenPeek;
  const isAnchorValid = options.isAnchorValid ?? (() => true);

  let peekOpenTimer: number | null = null;
  let pendingPeekThreadId: string | null = null;
  let pendingPeekOwnerId: string | null = null;

  let dwellTimer: number | null = null;
  let pendingDwellThreadId: string | null = null;
  let settledThreadId: string | null = null;
  /** A row whose dwell ran out before its card appeared. */
  let dwelledThreadId: string | null = null;

  let lastScrollAt = 0;
  let scrollCooldownTimer: number | null = null;
  let scrollPendingReopen = false;
  let deferredPostScrollHover: {
    readonly threadId: string;
    readonly ownerId?: string;
    readonly pointer?: HoverPoint;
  } | null = null;

  let suppressPeekAt: HoverPoint | null = null;

  const clearPendingOpenInternal = (threadId?: string, ownerId?: string) => {
    if (
      deferredPostScrollHover !== null &&
      (threadId === undefined || deferredPostScrollHover.threadId === threadId) &&
      (ownerId === undefined || deferredPostScrollHover.ownerId === ownerId)
    ) {
      deferredPostScrollHover = null;
    }
    if (
      threadId !== undefined &&
      pendingPeekThreadId !== null &&
      pendingPeekThreadId !== threadId
    ) {
      return;
    }
    if (
      ownerId !== undefined &&
      pendingPeekOwnerId !== null &&
      pendingPeekOwnerId !== ownerId
    ) {
      return;
    }
    if (peekOpenTimer !== null) {
      timers.clearTimeout(peekOpenTimer);
      peekOpenTimer = null;
    }
    pendingPeekThreadId = null;
    pendingPeekOwnerId = null;
  };

  const clearDwellInternal = (onlyThreadId?: string) => {
    if (
      onlyThreadId !== undefined &&
      pendingDwellThreadId !== null &&
      pendingDwellThreadId !== onlyThreadId
    ) {
      return;
    }
    if (dwellTimer !== null) {
      timers.clearTimeout(dwellTimer);
      dwellTimer = null;
    }
    pendingDwellThreadId = null;
    if (onlyThreadId === undefined || dwelledThreadId === onlyThreadId) {
      dwelledThreadId = null;
    }
  };

  const clearScrollCooldownTimer = () => {
    if (scrollCooldownTimer !== null) {
      timers.clearTimeout(scrollCooldownTimer);
      scrollCooldownTimer = null;
    }
  };

  const settleThread = (threadId: string) => {
    if (!threadId) return;
    if (settledThreadId === threadId) {
      // Already settled in this unbroken hover/peek session: ensure syncEnabled is
      // reflected on the active peek without firing duplicate side effects.
      if (peekController.getThreadId() === threadId && !peekController.get().syncEnabled) {
        peekController.set({ threadId, syncEnabled: true });
      }
      return;
    }
    settledThreadId = threadId;
    if (peekController.getThreadId() === threadId) {
      peekController.set({ threadId, syncEnabled: true });
    }
    onDwellSettled(threadId);
  };

  const scheduleDwell = (threadId: string) => {
    if (!threadId) return;
    if (settledThreadId === threadId) return;
    if (pendingDwellThreadId === threadId && dwellTimer !== null) {
      return;
    }
    clearDwellInternal();
    pendingDwellThreadId = threadId;
    dwellTimer = timers.setTimeout(() => {
      dwellTimer = null;
      pendingDwellThreadId = null;
      if (!canSettleDwell() || isTaskRailScrollCoolingDown(timers.now(), lastScrollAt)) {
        return;
      }
      if (peekController.getThreadId() !== threadId) {
        // Nothing is fetched or marked read until the card is on screen.
        if (pendingPeekThreadId === threadId) dwelledThreadId = threadId;
        return;
      }
      settleThread(threadId);
    }, TASK_HOVER_NETWORK_DWELL_MS);
  };

  const clearSuppressionIfMovedInternal = (point: HoverPoint): boolean => {
    if (suppressPeekAt === null) return false;
    if (Math.hypot(point.x - suppressPeekAt.x, point.y - suppressPeekAt.y) >= 3) {
      suppressPeekAt = null;
      return true;
    }
    return false;
  };

  const requestOpen: HomeTaskHoverCoordinator["requestOpen"] = (threadId, opts) => {
    if (!threadId || !canOpenPeek()) {
      return;
    }
    const pointer = opts?.pointer;
    if (suppressPeekAt !== null) {
      if (!pointer || !clearSuppressionIfMovedInternal(pointer)) {
        return;
      }
    }
    if (isTaskRailScrollCoolingDown(timers.now(), lastScrollAt)) {
      deferredPostScrollHover = {
        threadId,
        ownerId: opts?.ownerId,
        pointer,
      };
      return;
    }
    deferredPostScrollHover = null;
    scrollPendingReopen = false;

    const currentPeek = peekController.get();
    const openPeekThreadId = currentPeek.threadId;
    if (openPeekThreadId === threadId) {
      onBeforeOpen?.(threadId, false);
      scheduleDwell(threadId);
      return;
    }

    const isBridging = Boolean(opts?.isBridging && openPeekThreadId !== null);
    onBeforeOpen?.(threadId, isBridging);
    clearPendingOpenInternal();
    scheduleDwell(threadId);

    const delayMs = resolveTaskPeekOpenDelayMs({
      openPeekThreadId,
      isBridging,
    });
    pendingPeekThreadId = threadId;
    pendingPeekOwnerId = opts?.ownerId ?? null;
    peekOpenTimer = timers.setTimeout(() => {
      peekOpenTimer = null;
      pendingPeekThreadId = null;
      pendingPeekOwnerId = null;
      if (!canOpenPeek() || isTaskRailScrollCoolingDown(timers.now(), lastScrollAt)) {
        return;
      }
      onPeekOpened?.(threadId);
      if (settledThreadId !== threadId) {
        settledThreadId = null;
      }
      peekController.set({
        threadId,
        syncEnabled: settledThreadId === threadId,
      });
      if (dwelledThreadId === threadId) {
        dwelledThreadId = null;
        if (canSettleDwell()) settleThread(threadId);
      }
    }, delayMs);
  };

  return {
    requestOpen,

    enterPeek(threadId) {
      clearPendingOpenInternal();
      clearDwellInternal();
      deferredPostScrollHover = null;
      scrollPendingReopen = false;
      if (!threadId || peekController.getThreadId() !== threadId) {
        return;
      }
      settleThread(threadId);
    },

    cancelPendingOpen(threadId, ownerId, clearDwell = false) {
      clearPendingOpenInternal(threadId, ownerId);
      if (clearDwell) {
        clearDwellInternal(threadId);
      }
    },

    leaveRow(threadId, movingIntoPeek) {
      clearPendingOpenInternal(threadId);
      if (!movingIntoPeek) {
        clearDwellInternal(threadId);
      }
    },

    clearDwell(onlyThreadId) {
      clearDwellInternal(onlyThreadId);
    },

    notifyScroll() {
      lastScrollAt = timers.now();
      clearDwellInternal();
      deferredPostScrollHover = null;
      scrollPendingReopen = true;
      clearScrollCooldownTimer();
      scrollCooldownTimer = timers.setTimeout(() => {
        scrollCooldownTimer = null;
        // The full cooldown window elapsed without another scroll event; reset
        // lastScrollAt to prevent sub-millisecond timer jitter from re-deferring.
        lastScrollAt = 0;
        const deferred = deferredPostScrollHover;
        deferredPostScrollHover = null;
        if (!deferred) return;
        scrollPendingReopen = false;
        if (!isAnchorValid(deferred.threadId)) return;
        requestOpen(deferred.threadId, {
          ownerId: deferred.ownerId,
          pointer: deferred.pointer,
        });
      }, TASK_PEEK_SCROLL_COOLDOWN_MS);
    },

    cancelScrollRecovery() {
      clearScrollCooldownTimer();
      deferredPostScrollHover = null;
      scrollPendingReopen = false;
      lastScrollAt = 0;
    },

    hasPendingScrollRecovery() {
      return scrollPendingReopen;
    },

    tryRecoverPostScrollHover(threadId, pointer) {
      if (!scrollPendingReopen) return;
      if (isTaskRailScrollCoolingDown(timers.now(), lastScrollAt)) return;
      if (suppressPeekAt !== null && !clearSuppressionIfMovedInternal(pointer)) {
        return;
      }
      scrollPendingReopen = false;
      if (peekController.getThreadId() === null && peekOpenTimer === null) {
        requestOpen(threadId, { pointer });
      }
    },

    isCoolingDownFromScroll() {
      return isTaskRailScrollCoolingDown(timers.now(), lastScrollAt);
    },

    hasPendingOpen() {
      return peekOpenTimer !== null;
    },

    closePeek(onlyThreadId) {
      const activeId = peekController.getThreadId();
      if (onlyThreadId !== undefined && activeId !== onlyThreadId) {
        return;
      }
      clearPendingOpenInternal();
      clearDwellInternal();
      settledThreadId = null;
      peekController.set(CLOSED_HOME_TASK_PEEK_STATE);
    },

    restoreSuspendedPeek(threadId) {
      clearPendingOpenInternal();
      clearDwellInternal();
      settledThreadId = threadId;
      peekController.set({ threadId, syncEnabled: true });
    },

    suppressUntilMove(point) {
      suppressPeekAt = point ? { x: point.x, y: point.y } : null;
    },

    clearSuppressionIfMoved(point) {
      return clearSuppressionIfMovedInternal(point);
    },

    clearSuppression() {
      suppressPeekAt = null;
    },

    dispose() {
      clearPendingOpenInternal();
      clearDwellInternal();
      clearScrollCooldownTimer();
      deferredPostScrollHover = null;
      scrollPendingReopen = false;
      lastScrollAt = 0;
      settledThreadId = null;
    },
  };
}

export type HomeTaskRowTooltipAlign = "start" | "center" | "end";

export interface HomeTaskRowTooltipAnchorLike {
  readonly isConnected: boolean;
  readonly dataset: {
    readonly taskRowTooltip?: string;
    readonly taskRowTooltipAlign?: string;
    readonly taskRowTooltipKind?: string;
    readonly taskRowTooltipOnce?: string;
    readonly stopping?: string;
  };
  matches?(selector: string): boolean;
  querySelector?<T extends HomeTaskRowTooltipAnchorLike = HomeTaskRowTooltipAnchorLike>(
    selector: string,
  ): T | null;
  getAttribute?(name: string): string | null;
  hasAttribute?(name: string): boolean;
}

export interface HomeTaskRowTooltipVisitScope {
  canShow(key: string): boolean;
  markShown(key: string): void;
}

export interface HomeTaskRowTooltipTarget<
  TAnchor extends HomeTaskRowTooltipAnchorLike = HTMLElement,
> {
  readonly label: string;
  readonly anchorElement: TAnchor;
  readonly align: HomeTaskRowTooltipAlign;
}

export interface HomeTaskRowTooltipController<
  TAnchor extends HomeTaskRowTooltipAnchorLike = HTMLElement,
> {
  get(): HomeTaskRowTooltipTarget<TAnchor> | null;
  set(next: HomeTaskRowTooltipTarget<TAnchor> | null): void;
  subscribe(listener: () => void): () => void;
}

export function createHomeTaskRowTooltipController<
  TAnchor extends HomeTaskRowTooltipAnchorLike = HTMLElement,
>(): HomeTaskRowTooltipController<TAnchor> {
  let current: HomeTaskRowTooltipTarget<TAnchor> | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (next) => {
      if (
        next === current ||
        (next !== null &&
          current !== null &&
          next.anchorElement === current.anchorElement &&
          next.label === current.label &&
          next.align === current.align)
      ) {
        return;
      }
      current = next;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function parseTooltipAlign(raw?: string): HomeTaskRowTooltipAlign {
  return raw === "start" || raw === "end" ? raw : "center";
}

export interface HomeTaskRowTooltipSession<
  TAnchor extends HomeTaskRowTooltipAnchorLike = HTMLElement,
> {
  readonly controller: HomeTaskRowTooltipController<TAnchor>;
  getAnchor(): TAnchor | null;
  schedule(anchor: TAnchor, immediate?: boolean): void;
  syncFromAnchor(): void;
  clear(): void;
  clearIfAnchorMatches(predicate: (anchor: TAnchor) => boolean): void;
  handleEscape(): boolean;
}

function isControlDisabledOrBusy(node: HomeTaskRowTooltipAnchorLike): boolean {
  return (
    node.getAttribute?.("aria-busy") === "true" ||
    node.getAttribute?.("aria-disabled") === "true" ||
    node.hasAttribute?.("disabled") === true
  );
}

function isVolatileRowTooltipAnchor(anchor: HomeTaskRowTooltipAnchorLike): boolean {
  if (anchor.dataset.taskRowTooltipOnce === "false") return true;
  if (anchor.dataset.stopping === "true") return true;
  if (isControlDisabledOrBusy(anchor)) return true;
  const control =
    anchor.matches?.(TOOLTIP_CONTROL_SELECTOR)
      ? anchor
      : anchor.querySelector?.(TOOLTIP_CONTROL_SELECTOR);
  return Boolean(control && isControlDisabledOrBusy(control));
}

export function createHomeTaskRowTooltipSession<
  TAnchor extends HomeTaskRowTooltipAnchorLike = HTMLElement,
>(options: {
  readonly controller?: HomeTaskRowTooltipController<TAnchor>;
  readonly timers?: Pick<HomeTaskHoverTimerApi, "setTimeout" | "clearTimeout">;
  readonly isPeekBridgeActive?: () => boolean;
  readonly getTooltipVisitScope?: () => HomeTaskRowTooltipVisitScope | null;
} = {}): HomeTaskRowTooltipSession<TAnchor> {
  const controller = options.controller ?? createHomeTaskRowTooltipController<TAnchor>();
  const timers = options.timers ?? DEFAULT_TIMER_API;
  const isPeekBridgeActive = options.isPeekBridgeActive ?? (() => false);
  const getTooltipVisitScope = options.getTooltipVisitScope;

  let timerId: number | null = null;
  let activeAnchor: TAnchor | null = null;
  let activeImmediate = false;

  const resolveOnceKey = (anchor: TAnchor, label: string): string | null =>
    isVolatileRowTooltipAnchor(anchor) ? null : label;

  const cancelTimer = () => {
    if (timerId !== null) {
      timers.clearTimeout(timerId);
      timerId = null;
    }
  };

  const clear = () => {
    cancelTimer();
    activeAnchor = null;
    activeImmediate = false;
    controller.set(null);
  };

  const updateOpenTooltip = (
    anchor: TAnchor,
    label: string,
    align: HomeTaskRowTooltipAlign,
  ) => {
    const current = controller.get();
    if (current?.anchorElement !== anchor) return;
    if (current.label === label) {
      if (current.align !== align) {
        controller.set({ label, anchorElement: anchor, align });
      }
      return;
    }
    if (!activeImmediate) {
      const onceKey = resolveOnceKey(anchor, label);
      const visitScope = onceKey ? getTooltipVisitScope?.() ?? null : null;
      if (onceKey && visitScope) {
        if (!visitScope.canShow(onceKey)) {
          clear();
          return;
        }
        controller.set({ label, anchorElement: anchor, align });
        visitScope.markShown(onceKey);
        return;
      }
    }
    controller.set({ label, anchorElement: anchor, align });
  };

  return {
    controller,

    getAnchor() {
      return activeAnchor;
    },

    schedule(anchor, immediate = false) {
      if (!anchor.isConnected) {
        clear();
        return;
      }
      const label = anchor.dataset.taskRowTooltip;
      if (!label) {
        clear();
        return;
      }
      if (anchor.dataset.taskRowTooltipKind === "locate" && isPeekBridgeActive()) {
        clear();
        return;
      }
      const align = parseTooltipAlign(anchor.dataset.taskRowTooltipAlign);
      if (activeAnchor === anchor) {
        if (controller.get()?.anchorElement === anchor) {
          if (immediate) activeImmediate = true;
          updateOpenTooltip(anchor, label, align);
          return;
        }
        if (!immediate && timerId !== null) {
          return;
        }
      }
      if (!immediate) {
        const onceKey = resolveOnceKey(anchor, label);
        const visitScope = onceKey ? getTooltipVisitScope?.() ?? null : null;
        if (onceKey && visitScope && !visitScope.canShow(onceKey)) {
          clear();
          return;
        }
      }
      cancelTimer();
      activeAnchor = anchor;
      activeImmediate = immediate;
      if (immediate) {
        controller.set({ label, anchorElement: anchor, align });
        return;
      }
      timerId = timers.setTimeout(() => {
        timerId = null;
        if (activeAnchor !== anchor) return;
        if (
          !anchor.isConnected ||
          (anchor.dataset.taskRowTooltipKind === "locate" && isPeekBridgeActive())
        ) {
          clear();
          return;
        }
        const liveLabel = anchor.dataset.taskRowTooltip;
        if (!liveLabel) {
          clear();
          return;
        }
        const liveOnceKey = resolveOnceKey(anchor, liveLabel);
        const liveVisitScope = liveOnceKey ? getTooltipVisitScope?.() ?? null : null;
        if (liveOnceKey && liveVisitScope && !liveVisitScope.canShow(liveOnceKey)) {
          clear();
          return;
        }
        controller.set({
          label: liveLabel,
          anchorElement: anchor,
          align: parseTooltipAlign(anchor.dataset.taskRowTooltipAlign),
        });
        if (liveOnceKey && liveVisitScope) {
          liveVisitScope.markShown(liveOnceKey);
        }
      }, TASK_ROW_TOOLTIP_OPEN_DELAY_MS);
    },

    syncFromAnchor() {
      if (!activeAnchor) {
        if (controller.get() !== null) {
          controller.set(null);
        }
        return;
      }
      if (!activeAnchor.isConnected) {
        clear();
        return;
      }
      const liveLabel = activeAnchor.dataset.taskRowTooltip;
      if (!liveLabel) {
        clear();
        return;
      }
      updateOpenTooltip(
        activeAnchor,
        liveLabel,
        parseTooltipAlign(activeAnchor.dataset.taskRowTooltipAlign),
      );
    },

    clear,

    clearIfAnchorMatches(predicate) {
      if (!activeAnchor) return;
      if (!activeAnchor.isConnected || predicate(activeAnchor)) {
        clear();
      }
    },

    handleEscape() {
      const wasVisible = controller.get() !== null;
      if (!wasVisible && activeAnchor === null) {
        return false;
      }
      clear();
      return wasVisible;
    },
  };
}

export interface TooltipDescribedControlLike {
  matches(selector: string): boolean;
  querySelector<T extends TooltipDescribedControlLike = TooltipDescribedControlLike>(
    selector: string,
  ): T | null;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

const TOOLTIP_CONTROL_SELECTOR =
  'button, [role="button"], a[href], input, textarea, select, [tabindex]';

export function resolveTooltipDescribedControl<T extends TooltipDescribedControlLike>(
  anchor: T,
): T {
  if (anchor.matches(TOOLTIP_CONTROL_SELECTOR)) {
    return anchor;
  }
  return anchor.querySelector<T>(TOOLTIP_CONTROL_SELECTOR) ?? anchor;
}

export function applyTooltipAriaDescribedBy<T extends TooltipDescribedControlLike>(
  anchor: T,
  tooltipId: string,
): () => void {
  const control = resolveTooltipDescribedControl(anchor);
  const existing = (control.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(Boolean);
  if (!existing.includes(tooltipId)) {
    control.setAttribute("aria-describedby", [...existing, tooltipId].join(" "));
  }
  return () => {
    const remaining = (control.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .filter((id) => id !== tooltipId);
    if (remaining.length > 0) {
      control.setAttribute("aria-describedby", remaining.join(" "));
    } else {
      control.removeAttribute("aria-describedby");
    }
  };
}

/**
 * Computes the invisible hover-bridge width for `TaskPeekOverlay`.
 * Right-rail peeks placed to the left omit the bridge (matching `HomeTaskRailPeekHost`)
 * so the portal does not swallow pointer events over leading row controls such as the locate button.
 */
export function resolveTaskPeekOverlayBridgeWidth(
  placementMode: "palette" | "conversation" | "rail",
  placement: { readonly side: "left" | "right" | "top" | "bottom"; readonly sideOffset: number },
): string {
  if (placementMode === "rail" && placement.side === "left") {
    return "0px";
  }
  return `${Math.max(8, placement.sideOffset + 2)}px`;
}
