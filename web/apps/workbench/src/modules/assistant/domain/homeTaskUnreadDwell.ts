import {
  computeEffectiveViewportRect,
  isRectQualifiedInViewport,
  type ViewportRectLike,
} from "../../../shared/chat/unreadAssistantReplyState";
import {
  encodeTaskReportRunToken,
  formatTaskReportRunsAttribute,
} from "../../../shared/chat/taskReportRunToken";

export { encodeTaskReportRunToken, formatTaskReportRunsAttribute };

/**
 * Dwell duration (ms) required in the conversation viewport before clearing a
 * completed task's right-rail unread indicator.
 */
export const HOME_TASK_UNREAD_DWELL_MS = 5_000;

export interface HomeTaskCompletionUnreadDecisionInput {
  readonly isSelected: boolean;
  readonly isTasksTabVisible: boolean;
  readonly isVisibleInChat: boolean;
}

export interface HomeTaskCompletionUnreadDecision {
  readonly includeTabDot: boolean;
  readonly includeBubbleHighlight: boolean;
}

/**
 * Decides which unread signals should be raised when a task finishes.
 *
 * Right-rail unread indicators (`includeTabDot` and per-row `unreadDone`) must
 * never be suppressed solely because the task's reply is currently exposed in
 * the conversation viewport; only actively viewing the task detail drawer
 * (`isSelected`), hovering the right-rail task row, or dwelling stably for 5s
 * on that run's conversation reply clears them.
 */
export function resolveHomeTaskCompletionUnreadOptions(
  input: HomeTaskCompletionUnreadDecisionInput,
): HomeTaskCompletionUnreadDecision | null {
  if (input.isSelected) return null;
  const includeTabDot = !input.isTasksTabVisible;
  const includeBubbleHighlight = !input.isVisibleInChat;
  if (!includeTabDot && !includeBubbleHighlight) return null;
  return { includeTabDot, includeBubbleHighlight };
}

/**
 * Whether a waiting Task seen for the first time as waiting started waiting while
 * the page watched. One whose activity predates the page's baseline, never seen
 * running, was only loaded now.
 */
export function startedWaitingSince(input: {
  readonly wasRunning: boolean;
  readonly lastActivityAt: string;
  readonly baselineAtMs: number;
}): boolean {
  return input.wasRunning || Date.parse(input.lastActivityAt) >= input.baselineAtMs - 2_000;
}

export function minVisibleReportFooterHeight(height: number): number {
  return Math.min(12, height * 0.5);
}

export interface TaskReportRectVisibilityInput {
  readonly containerRect: ViewportRectLike;
  readonly footerRect?: ViewportRectLike | null;
  readonly viewportRect: ViewportRectLike;
  readonly dockRect?: ViewportRectLike | null;
}

/**
 * Checks whether a task's associated report reply is readable inside the
 * unobscured conversation viewport (excluding the floating `.chat-dock`).
 */
export function isTaskReportRectVisibleInViewport(
  input: TaskReportRectVisibilityInput,
): boolean {
  const effectiveViewport = computeEffectiveViewportRect(
    input.viewportRect,
    input.dockRect ?? null,
  );
  if (
    !Number.isFinite(effectiveViewport.height) ||
    effectiveViewport.height <= 0 ||
    !Number.isFinite(effectiveViewport.width) ||
    effectiveViewport.width <= 0
  ) {
    return false;
  }
  if (isRectQualifiedInViewport(input.containerRect, effectiveViewport)) {
    return true;
  }
  const footer = input.footerRect;
  if (
    footer &&
    Number.isFinite(footer.height) &&
    footer.height > 0 &&
    Number.isFinite(footer.width) &&
    footer.width > 0
  ) {
    const visibleTop = Math.max(footer.top, effectiveViewport.top);
    const visibleBottom = Math.min(footer.bottom, effectiveViewport.bottom);
    const visibleLeft = Math.max(footer.left, effectiveViewport.left);
    const visibleRight = Math.min(footer.right, effectiveViewport.right);
    if (
      visibleRight > visibleLeft &&
      visibleBottom - visibleTop >= minVisibleReportFooterHeight(footer.height)
    ) {
      return true;
    }
  }
  return false;
}

export interface InertCheckableElementLike {
  readonly inert?: boolean;
  hasAttribute?(name: string): boolean;
  closest?(selector: string): unknown;
  readonly parentElement?: InertCheckableElementLike | null;
}

/**
 * Returns true when the conversation viewport (or any of its ancestors, e.g.
 * `<section class="dokod-assistant-conversation" inert>` under a narrow-layout
 * overlay drawer) is inert/obscured and must pause & reset dwell timers.
 */
export function isConversationViewportInert(
  viewport: InertCheckableElementLike | null | undefined,
): boolean {
  if (!viewport) return false;
  if (typeof viewport.closest === "function" && viewport.closest("[inert]")) {
    return true;
  }
  let current: InertCheckableElementLike | null | undefined = viewport;
  while (current) {
    if (current.inert === true || current.hasAttribute?.("inert") === true) {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

export interface ConversationResizeQueryableElementLike {
  readonly parentElement?: {
    querySelector?<T extends object = object>(selector: string): T | null;
  } | null;
  readonly firstElementChild?: object | null;
  querySelector?<T extends object = object>(selector: string): T | null;
}

/**
 * Collects all elements whose size changes can alter whether a task report
 * reply is unobscured inside `.chat-viewport`: the viewport itself, the
 * floating `.chat-dock`, and the scrollable inner content column (`.chat-column`
 * / `.chat-column__flow`, which resizes when images decode or markdown blocks
 * expand/collapse).
 */
export function collectConversationDwellResizeTargets<
  T extends ConversationResizeQueryableElementLike,
>(viewport: T | null | undefined): T[] {
  if (!viewport) return [];
  const targets: T[] = [];
  const seen = new Set<unknown>();
  const add = (node: unknown) => {
    if (!node || seen.has(node)) return;
    seen.add(node);
    targets.push(node as T);
  };
  add(viewport);
  add(viewport.parentElement?.querySelector?.(":scope > .chat-dock") ?? null);
  const column = viewport.querySelector?.(":scope > .chat-column") ?? null;
  const flow =
    viewport.querySelector?.(":scope > .chat-column > .chat-column__flow") ?? null;
  if (column) add(column);
  if (flow) add(flow);
  if (!column && !flow && viewport.firstElementChild) {
    add(viewport.firstElementChild);
  }
  return targets;
}

export interface WindowAttentionEventTargetLike {
  addEventListener(
    type: string,
    listener: () => void,
    options?: AddEventListenerOptions | boolean,
  ): void;
  removeEventListener(
    type: string,
    listener: () => void,
    options?: EventListenerOptions | boolean,
  ): void;
}

export interface AttachWindowAttentionListenersOptions {
  readonly win: WindowAttentionEventTargetLike;
  readonly doc: WindowAttentionEventTargetLike;
  readonly isAttentive: () => boolean;
  readonly onAttentionChange: (attentive: boolean) => void;
  readonly setTimeout?: (callback: () => void, ms: number) => number;
  readonly clearTimeout?: (timerId: number) => void;
}

export interface WindowAttentionMonitor {
  checkAttentive(): boolean;
  dispose(): void;
}

const CAPTURE_PASSIVE_LISTENER_OPTIONS: AddEventListenerOptions = {
  capture: true,
  passive: true,
};

/**
 * Tracks page visibility and window focus — including iframe focus transfers
 * (delayed 0ms blur settle check) and returning from another OS app when focus
 * was inside a same-page `<iframe>` (where top-level `window.focus` may not
 * fire, so the first pointer/wheel/keyboard/focusin interaction re-checks
 * attention once unfocused).
 */
export function attachWindowAttentionListeners(
  options: AttachWindowAttentionListenersOptions,
): WindowAttentionMonitor {
  const scheduleTimeout =
    options.setTimeout ??
    ((callback: () => void, ms: number) =>
      globalThis.setTimeout(callback, ms) as unknown as number);
  const cancelTimeout =
    options.clearTimeout ??
    ((timerId: number) => {
      globalThis.clearTimeout(timerId);
    });

  let lastAttentive = options.isAttentive();
  let blurCheckTimer: number | null = null;
  let disposed = false;

  const clearBlurCheckTimer = () => {
    if (blurCheckTimer !== null) {
      cancelTimeout(blurCheckTimer);
      blurCheckTimer = null;
    }
  };

  const applyAttention = (next: boolean) => {
    if (disposed) return;
    if (next === lastAttentive) return;
    lastAttentive = next;
    options.onAttentionChange(next);
  };

  const syncAttention = () => {
    clearBlurCheckTimer();
    if (disposed) return;
    applyAttention(options.isAttentive());
  };

  const handleWindowBlur = () => {
    if (disposed) return;
    if (!options.isAttentive()) {
      clearBlurCheckTimer();
      applyAttention(false);
      return;
    }
    clearBlurCheckTimer();
    blurCheckTimer = scheduleTimeout(() => {
      blurCheckTimer = null;
      syncAttention();
    }, 0);
  };

  const handlePotentialFocusReturn = () => {
    if (disposed || lastAttentive) return;
    syncAttention();
  };

  options.doc.addEventListener("visibilitychange", syncAttention);
  options.doc.addEventListener(
    "focusin",
    handlePotentialFocusReturn,
    CAPTURE_PASSIVE_LISTENER_OPTIONS,
  );
  options.win.addEventListener("focus", syncAttention);
  options.win.addEventListener("blur", handleWindowBlur);
  options.win.addEventListener(
    "pointerdown",
    handlePotentialFocusReturn,
    CAPTURE_PASSIVE_LISTENER_OPTIONS,
  );
  options.win.addEventListener(
    "pointermove",
    handlePotentialFocusReturn,
    CAPTURE_PASSIVE_LISTENER_OPTIONS,
  );
  options.win.addEventListener(
    "wheel",
    handlePotentialFocusReturn,
    CAPTURE_PASSIVE_LISTENER_OPTIONS,
  );
  options.win.addEventListener(
    "keydown",
    handlePotentialFocusReturn,
    CAPTURE_PASSIVE_LISTENER_OPTIONS,
  );
  options.win.addEventListener(
    "touchstart",
    handlePotentialFocusReturn,
    CAPTURE_PASSIVE_LISTENER_OPTIONS,
  );

  return {
    checkAttentive: () => {
      const next = options.isAttentive();
      lastAttentive = next;
      return next;
    },
    dispose: () => {
      disposed = true;
      clearBlurCheckTimer();
      options.doc.removeEventListener("visibilitychange", syncAttention);
      options.doc.removeEventListener("focusin", handlePotentialFocusReturn, {
        capture: true,
      });
      options.win.removeEventListener("focus", syncAttention);
      options.win.removeEventListener("blur", handleWindowBlur);
      options.win.removeEventListener("pointerdown", handlePotentialFocusReturn, {
        capture: true,
      });
      options.win.removeEventListener("pointermove", handlePotentialFocusReturn, {
        capture: true,
      });
      options.win.removeEventListener("wheel", handlePotentialFocusReturn, {
        capture: true,
      });
      options.win.removeEventListener("keydown", handlePotentialFocusReturn, {
        capture: true,
      });
      options.win.removeEventListener("touchstart", handlePotentialFocusReturn, {
        capture: true,
      });
    },
  };
}

export interface ConversationTaskDwellTarget {
  readonly threadId: string;
  readonly runId: string;
  readonly token: string;
}

export interface ConversationDwellDismissCheckInput {
  readonly target: ConversationTaskDwellTarget;
  readonly entry: {
    readonly status: "running" | "stopping" | "stopped" | "waiting" | "done" | "failed";
    readonly archived: boolean;
    readonly unreadDone: boolean;
    readonly peekRead: boolean;
    readonly completedRunId: string;
    readonly peekReadToken: string;
  } | null;
  readonly hasTabUnread: boolean;
}

export type ConversationDwellDismissAction =
  | { readonly kind: "none" }
  | { readonly kind: "mark-peek-read"; readonly token: string }
  | { readonly kind: "acknowledge-tab-unread" };

/**
 * Re-verifies the live task state right before a 5s conversation dwell callback
 * clears unread state, preventing an older run's visible report from clearing a
 * newer run's unread indicator.
 */
export function resolveConversationDwellDismissAction(
  input: ConversationDwellDismissCheckInput,
): ConversationDwellDismissAction {
  const { target, entry, hasTabUnread } = input;
  if (!entry || entry.archived) return { kind: "none" };
  if (entry.status !== "done" && entry.status !== "failed") return { kind: "none" };
  if (!target.runId || !entry.completedRunId || entry.completedRunId !== target.runId) {
    return { kind: "none" };
  }
  if (!target.token || entry.peekReadToken !== target.token) {
    return { kind: "none" };
  }
  const hasRowBlueDot = entry.status === "done" && entry.unreadDone && !entry.peekRead;
  if (!hasRowBlueDot && !hasTabUnread) {
    return { kind: "none" };
  }
  if (entry.status === "done" && entry.unreadDone) {
    return { kind: "mark-peek-read", token: entry.peekReadToken };
  }
  return { kind: "acknowledge-tab-unread" };
}

export interface ConversationTaskDwellControllerOptions {
  readonly dwellMs?: number;
  /** True only when the Home conversation is visible, non-inert, page is visible, and window is focused. */
  readonly isAttentionActive: () => boolean;
  /** True when the report reply matching `(target.threadId, target.runId)` is currently inside the readable viewport. */
  readonly isTaskReplyVisibleInViewport: (target: ConversationTaskDwellTarget) => boolean;
  /** Fired once when a task's matching report reply stays stably visible & attentive for `dwellMs` continuously. */
  readonly onDwellCompleted: (target: ConversationTaskDwellTarget) => void;
  readonly setTimeout?: (callback: () => void, ms: number) => number;
  readonly clearTimeout?: (timerId: number) => void;
}

export interface ConversationTaskDwellController {
  syncTargets(targets: readonly ConversationTaskDwellTarget[]): void;
  reconcile(): void;
  resetAll(): void;
  dispose(): void;
  getPendingTimerThreadIds(): ReadonlySet<string>;
}

/**
 * Coordinates independent per-task 5s continuous dwell timers for unread task
 * replies visible inside the active conversation viewport.
 *
 * - Each `threadId` owns its own timer strictly keyed by `(threadId, runId, token)`,
 *   so parallel tasks never overwrite or cancel each other, and an older run's
 *   reply can never clear a newer run's unread dot.
 * - Targets without a confirmed `runId` are conservatively ignored.
 * - Scrolling a reply out of the readable viewport, opening a covering overlay
 *   (`inert`), switching tabs, hiding the document, or blurring the window
 *   resets the affected timer(s) so a fresh continuous 5s dwell is required.
 */
export function createConversationTaskDwellController(
  options: ConversationTaskDwellControllerOptions,
): ConversationTaskDwellController {
  const dwellMs = Math.max(0, options.dwellMs ?? HOME_TASK_UNREAD_DWELL_MS);
  const scheduleTimeout =
    options.setTimeout ??
    ((callback: () => void, ms: number) =>
      globalThis.setTimeout(callback, ms) as unknown as number);
  const cancelTimeout =
    options.clearTimeout ??
    ((timerId: number) => {
      globalThis.clearTimeout(timerId);
    });

  const candidates = new Map<string, ConversationTaskDwellTarget>();
  const timers = new Map<
    string,
    { readonly runId: string; readonly token: string; readonly timerId: number }
  >();
  let disposed = false;

  const cancelTaskTimer = (threadId: string): void => {
    const active = timers.get(threadId);
    if (!active) return;
    cancelTimeout(active.timerId);
    timers.delete(threadId);
  };

  const resetAll = (): void => {
    for (const active of timers.values()) {
      cancelTimeout(active.timerId);
    }
    timers.clear();
  };

  const reconcile = (): void => {
    if (disposed) return;
    if (candidates.size === 0) {
      resetAll();
      return;
    }
    if (!options.isAttentionActive()) {
      resetAll();
      return;
    }
    for (const [threadId, target] of candidates) {
      const visible = options.isTaskReplyVisibleInViewport(target);
      if (!visible) {
        cancelTaskTimer(threadId);
        continue;
      }
      const existing = timers.get(threadId);
      if (
        existing &&
        existing.runId === target.runId &&
        existing.token === target.token
      ) {
        continue;
      }
      if (existing) {
        cancelTaskTimer(threadId);
      }
      const timerId = scheduleTimeout(() => {
        const current = timers.get(threadId);
        if (
          !current ||
          current.timerId !== timerId ||
          current.runId !== target.runId ||
          current.token !== target.token
        ) {
          return;
        }
        timers.delete(threadId);
        if (disposed) return;
        const liveCandidate = candidates.get(threadId);
        if (
          !liveCandidate ||
          liveCandidate.runId !== target.runId ||
          liveCandidate.token !== target.token
        ) {
          return;
        }
        if (!options.isAttentionActive()) return;
        if (!options.isTaskReplyVisibleInViewport(target)) return;
        candidates.delete(threadId);
        options.onDwellCompleted(target);
      }, dwellMs);
      timers.set(threadId, {
        runId: target.runId,
        token: target.token,
        timerId,
      });
    }
  };

  const syncTargets = (targets: readonly ConversationTaskDwellTarget[]): void => {
    if (disposed) return;
    const nextIds = new Set<string>();
    for (const target of targets) {
      const threadId = target.threadId.trim();
      const runId = target.runId.trim();
      const token = target.token.trim();
      if (!threadId || !runId || !token) continue;
      nextIds.add(threadId);
      const prev = candidates.get(threadId);
      if (!prev || prev.runId !== runId || prev.token !== token) {
        cancelTaskTimer(threadId);
        candidates.set(threadId, { threadId, runId, token });
      }
    }
    for (const existingId of [...candidates.keys()]) {
      if (!nextIds.has(existingId)) {
        cancelTaskTimer(existingId);
        candidates.delete(existingId);
      }
    }
    reconcile();
  };

  const dispose = (): void => {
    disposed = true;
    resetAll();
    candidates.clear();
  };

  return {
    syncTargets,
    reconcile,
    resetAll,
    dispose,
    getPendingTimerThreadIds: () => new Set(timers.keys()),
  };
}
