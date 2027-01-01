export interface RevealViewportDatasetLike {
  readonly dataset?: {
    readonly chatProgrammaticGlide?: string;
    readonly chatRevealPin?: string;
  };
}

/**
 * Returns true while an explicit programmatic reveal glide is driving `viewport.scrollTop`.
 */
export function isProgrammaticRevealGlideActive(
  viewport: RevealViewportDatasetLike | null | undefined,
): boolean {
  return viewport?.dataset?.chatProgrammaticGlide === "true";
}

/**
 * Returns true while post-landing reveal pin stabilization owns `viewport.scrollTop`.
 */
export function isProgrammaticRevealPinActive(
  viewport: RevealViewportDatasetLike | null | undefined,
): boolean {
  return viewport?.dataset?.chatRevealPin === "true";
}

/**
 * Returns true across the full programmatic locate/reveal lifecycle (both glide and pin).
 */
export function isProgrammaticRevealActive(
  viewport: RevealViewportDatasetLike | null | undefined,
): boolean {
  return (
    isProgrammaticRevealGlideActive(viewport) ||
    isProgrammaticRevealPinActive(viewport)
  );
}

export type RevealScrollPlan =
  | { readonly mode: "none" }
  | {
      readonly mode: "instant";
      readonly destTop: number;
      readonly needsWrite: boolean;
    }
  | {
      readonly mode: "glide";
      readonly stageTop: number | null;
      readonly startTop: number;
      readonly destTop: number;
      readonly durationMs: number;
    };

/**
 * Plans scroll motion for a reveal target.
 *
 * When a virtual window switch occurred (`windowChanged === true`), the mounted
 * virtual slice switched into a brand-new coordinate system, so cross-window
 * jumps land cleanly in a single pass with zero coordinate subtraction or
 * rollback. Same-window glides always originate from live `currentScrollTop`
 * (never snapping back to a stale pre-wait offset).
 */
export function planRevealScrollMotion(input: {
  readonly currentScrollTop: number;
  readonly destTop: number;
  readonly maxScrollTop: number;
  readonly visibleSpanHeight: number;
  readonly animate: boolean;
  readonly reducedMotion: boolean;
  readonly windowChanged: boolean;
  readonly canAnimateFrame: boolean;
}): RevealScrollPlan {
  const maxScrollTop = Math.max(0, input.maxScrollTop);
  const clampedDest = Math.max(0, Math.min(maxScrollTop, input.destTop));
  const totalDelta = clampedDest - input.currentScrollTop;
  const absTotal = Math.abs(totalDelta);

  if (input.windowChanged) {
    return {
      mode: "instant",
      destTop: clampedDest,
      needsWrite: absTotal > 1,
    };
  }

  if (absTotal <= 1) {
    return { mode: "none" };
  }

  if (
    !input.animate ||
    input.reducedMotion ||
    input.visibleSpanHeight <= 0 ||
    !input.canAnimateFrame
  ) {
    return {
      mode: "instant",
      destTop: clampedDest,
      needsWrite: absTotal > 0.5,
    };
  }

  const direction = totalDelta < 0 ? -1 : 1;
  const maxContinuousSpan = input.visibleSpanHeight * 1.5;
  let stageTop: number | null = null;
  let startTop = input.currentScrollTop;
  if (absTotal > maxContinuousSpan) {
    const stageOffset = Math.min(260, Math.round(input.visibleSpanHeight * 0.34));
    stageTop = Math.max(
      0,
      Math.min(maxScrollTop, clampedDest - direction * stageOffset),
    );
    startTop = stageTop;
  }

  const glideDistance = Math.abs(clampedDest - startTop);
  if (glideDistance <= 1) {
    return {
      mode: "instant",
      destTop: clampedDest,
      needsWrite: absTotal > 0.5,
    };
  }

  const durationMs = Math.min(
    240,
    Math.max(150, Math.round(135 + Math.sqrt(glideDistance) * 3.5)),
  );
  return {
    mode: "glide",
    stageTop,
    startTop,
    destTop: clampedDest,
    durationMs,
  };
}

export const REVEAL_GLIDE_FINAL_TOLERANCE_PX = 1.5;
export const REVEAL_GLIDE_RETARGET_EXTEND_THRESHOLD_PX = 12;
export const REVEAL_GLIDE_RETARGET_EXTEND_MS = 110;
export const REVEAL_GLIDE_RETARGET_MAX_MS = 220;
export const MAX_REVEAL_GLIDE_RETARGETS = 3;
export const REVEAL_PIN_DRIFT_TOLERANCE_PX = 3;
export const POST_HYDRATE_DRIFT_TOLERANCE_PX = 16;

export function computeRevealGlideRetargetDuration(distancePx: number): number {
  const absDistance = Math.abs(distancePx);
  return Math.min(
    REVEAL_GLIDE_RETARGET_MAX_MS,
    Math.max(
      REVEAL_GLIDE_RETARGET_EXTEND_MS,
      Math.round(90 + Math.sqrt(absDistance) * 4),
    ),
  );
}

/**
 * Decides whether a mid-glide or final-frame destination change should re-curve
 * the remaining animation instead of compressing a large shift into the last few
 * frames of the ease-out tail.
 *
 * Compares live remaining distance (`liveDestTop - currentScrollTop`) against the
 * expected remaining distance (`prevDestTop - lastScrollTop`) so pure coordinate
 * shifts (e.g. synchronous head-prepend anchor compensation shifting both scrollTop
 * and destTop by the same offset) continue smoothly without resetting the curve.
 */
export function evaluateRevealGlideRetarget(input: {
  readonly currentScrollTop: number;
  readonly lastScrollTop: number;
  readonly prevDestTop: number;
  readonly liveDestTop: number;
  readonly elapsedMs: number;
  readonly durationMs: number;
  readonly prevEased: number;
  readonly retargetCount: number;
}): {
  readonly shouldRetarget: boolean;
  readonly nextDurationMs: number;
} {
  if (input.retargetCount >= MAX_REVEAL_GLIDE_RETARGETS) {
    return { shouldRetarget: false, nextDurationMs: input.durationMs };
  }
  const actualRemaining = input.liveDestTop - input.currentScrollTop;
  const absActualRemaining = Math.abs(actualRemaining);
  if (absActualRemaining <= REVEAL_GLIDE_RETARGET_EXTEND_THRESHOLD_PX) {
    return { shouldRetarget: false, nextDurationMs: input.durationMs };
  }
  const progress =
    input.durationMs > 0
      ? Math.min(1, Math.max(0, input.elapsedMs / input.durationMs))
      : 1;
  const nextDurationMs = computeRevealGlideRetargetDuration(absActualRemaining);
  if (progress >= 1) {
    return { shouldRetarget: true, nextDurationMs };
  }
  const expectedRemaining = input.prevDestTop - input.lastScrollTop;
  const targetShiftPx = Math.abs(actualRemaining - expectedRemaining);
  if (targetShiftPx <= REVEAL_GLIDE_RETARGET_EXTEND_THRESHOLD_PX) {
    return { shouldRetarget: false, nextDurationMs: input.durationMs };
  }
  const remainingMs = Math.max(0, input.durationMs - input.elapsedMs);
  const directionFlipped =
    expectedRemaining !== 0 &&
    Math.sign(actualRemaining) !== Math.sign(expectedRemaining);
  if (directionFlipped || remainingMs < nextDurationMs || input.prevEased >= 0.5) {
    return { shouldRetarget: true, nextDurationMs };
  }
  return { shouldRetarget: false, nextDurationMs: input.durationMs };
}

export function computeRevealGlideEase(progress: number): number {
  const clamped = Math.max(0, Math.min(1, progress));
  return 1 - Math.pow(1 - clamped, 3.6);
}

export interface RevealGlideStepInput {
  readonly currentScrollTop: number;
  readonly destTop: number;
  readonly prevEased: number;
  readonly progress: number;
}

export interface RevealGlideStepResult {
  readonly eased: number;
  readonly nextScrollTop: number;
  readonly shouldWrite: boolean;
  readonly done: boolean;
}

/**
 * Advances a programmatic reveal glide incrementally from `currentScrollTop`
 * toward `destTop`. Identical to `start + (dest - start) * eased` when `destTop`
 * is static, while converging smoothly without overshoot or final-frame snapback
 * when layout changes update `destTop` mid-glide.
 */
export function stepRevealGlideFrame(
  input: RevealGlideStepInput,
): RevealGlideStepResult {
  const clampedProgress = Math.max(0, Math.min(1, input.progress));
  const eased = computeRevealGlideEase(clampedProgress);
  if (clampedProgress >= 1) {
    const delta = Math.abs(input.destTop - input.currentScrollTop);
    return {
      eased: 1,
      nextScrollTop: input.destTop,
      shouldWrite: delta > REVEAL_GLIDE_FINAL_TOLERANCE_PX,
      done: true,
    };
  }
  const prevEased = Math.max(0, Math.min(0.999999, input.prevEased));
  const remainingEase = Math.max(1e-6, 1 - prevEased);
  const stepAlpha = Math.max(0, Math.min(1, (eased - prevEased) / remainingEase));
  const nextScrollTop =
    input.currentScrollTop + (input.destTop - input.currentScrollTop) * stepAlpha;
  return {
    eased,
    nextScrollTop,
    shouldWrite: Math.abs(nextScrollTop - input.currentScrollTop) > 0.25,
    done: false,
  };
}

/**
 * Computes whether a post-landing reveal pin should adjust `scrollTop` after a
 * ResizeObserver notification. Ignores sub-threshold layout jitter and adopts
 * boundary-clamped offsets so subsequent resizes do not repeatedly write.
 */
export function computeRevealPinAdjustment(input: {
  readonly currentScrollTop: number;
  readonly maxScrollTop: number;
  readonly currentTargetOffsetTop: number;
  readonly pinnedOffsetTop: number;
  readonly tolerancePx?: number;
}): {
  readonly shouldWrite: boolean;
  readonly nextScrollTop: number;
  readonly nextPinnedOffsetTop: number;
} {
  const tolerance = input.tolerancePx ?? REVEAL_PIN_DRIFT_TOLERANCE_PX;
  const maxScrollTop = Math.max(0, input.maxScrollTop);
  const drift = input.currentTargetOffsetTop - input.pinnedOffsetTop;
  if (Math.abs(drift) <= tolerance) {
    return {
      shouldWrite: false,
      nextScrollTop: input.currentScrollTop,
      nextPinnedOffsetTop: input.pinnedOffsetTop,
    };
  }
  const clampedNext = Math.max(
    0,
    Math.min(maxScrollTop, input.currentScrollTop + drift),
  );
  const appliedDelta = clampedNext - input.currentScrollTop;
  if (Math.abs(appliedDelta) <= tolerance) {
    return {
      shouldWrite: false,
      nextScrollTop: input.currentScrollTop,
      nextPinnedOffsetTop: input.currentTargetOffsetTop,
    };
  }
  const residualDrift = drift - appliedDelta;
  const nextPinnedOffsetTop =
    Math.abs(residualDrift) > 0.5
      ? input.pinnedOffsetTop + residualDrift
      : input.pinnedOffsetTop;
  return {
    shouldWrite: true,
    nextScrollTop: clampedNext,
    nextPinnedOffsetTop,
  };
}

/**
 * Decides whether completing full-body hydration for an already-revealed message
 * requires a follow-up alignment pass. Avoids conflicting second reveals when
 * the target remained within tolerance (e.g., top-aligned reply expanding downward).
 */
export function shouldRunPostHydrateReveal(input: {
  readonly revealDeltaPx: number;
  readonly comfortablyVisible: boolean;
  readonly hasExplicitAlignmentOrSubtarget: boolean;
  readonly tolerancePx?: number;
}): boolean {
  const tolerance = input.tolerancePx ?? POST_HYDRATE_DRIFT_TOLERANCE_PX;
  if (Math.abs(input.revealDeltaPx) <= tolerance) {
    return false;
  }
  if (!input.hasExplicitAlignmentOrSubtarget && input.comfortablyVisible) {
    return false;
  }
  return true;
}

export interface RevealRectLike {
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface RevealViewportControlLike {
  scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly dataset: Record<string, string | undefined>;
  getBoundingClientRect(): RevealRectLike;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
}

export interface RevealTargetLike {
  getBoundingClientRect(): RevealRectLike;
}

export interface RevealResizeObserverLike {
  observe(target: unknown): void;
  disconnect(): void;
}

export type RevealPinCleanupReason = "release" | "superseded";

export interface RevealPinHandle {
  readonly stop: (reason?: RevealPinCleanupReason) => void;
}

/**
 * Pins a landed reveal target in place for a short stabilization window so
 * late layout growth above the target does not shift it out from under the
 * user's eyes.
 *
 * Compensation runs synchronously inside the ResizeObserver callback (before
 * paint) so there is never a visible 1-frame jump or a pending rAF cancelled
 * when the pin timer expires.
 */
export function startRevealElementPin<
  TViewport extends RevealViewportControlLike,
  TTarget extends RevealTargetLike,
>(options: {
  readonly viewport: TViewport;
  readonly container: unknown;
  readonly target: TTarget;
  readonly isTargetConnected: (target: TTarget) => boolean;
  readonly observeTarget?: boolean;
  readonly durationMs?: number;
  readonly createResizeObserver?: (
    callback: () => void,
  ) => RevealResizeObserverLike | null;
  readonly setTimeout?: (callback: () => void, ms: number) => number;
  readonly clearTimeout?: (id: number) => void;
  readonly onWriteScrollTop: (nextScrollTop: number) => void;
  readonly isOwned?: () => boolean;
  readonly onStop?: (reason: RevealPinCleanupReason) => void;
}): RevealPinHandle | null {
  const { viewport, container, target } = options;
  if (!container || !options.isTargetConnected(target)) return null;

  const vpRect = viewport.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  if (vpRect.height <= 0 || (targetRect.width <= 0 && targetRect.height <= 0)) {
    return null;
  }

  const createResizeObserver =
    options.createResizeObserver ??
    ((callback: () => void): RevealResizeObserverLike | null => {
      if (typeof ResizeObserver === "undefined") return null;
      const ro = new ResizeObserver(callback);
      return {
        observe: (el) => ro.observe(el as Element),
        disconnect: () => ro.disconnect(),
      };
    });
  const scheduleTimeout =
    options.setTimeout ??
    ((callback: () => void, ms: number) => window.setTimeout(callback, ms));
  const cancelTimeout =
    options.clearTimeout ?? ((id: number) => window.clearTimeout(id));

  const observer = createResizeObserver(() => {
    try {
      reconcilePin();
    } catch (error) {
      stop("release");
      throw error;
    }
  });
  if (!observer) return null;

  let pinnedTop = targetRect.top - vpRect.top;
  let active = true;
  let timer: number | null = null;

  const stop = (reason: RevealPinCleanupReason = "release") => {
    if (!active) return;
    active = false;
    if (timer !== null) {
      cancelTimeout(timer);
      timer = null;
    }
    observer.disconnect();
    viewport.removeEventListener("wheel", cancelOnUserInput);
    viewport.removeEventListener("pointerdown", cancelOnUserInput);
    viewport.removeEventListener("touchstart", cancelOnUserInput);
    viewport.removeEventListener("keydown", cancelOnUserInput);
    if (!options.isOwned || options.isOwned()) {
      delete viewport.dataset.chatRevealPin;
    }
    options.onStop?.(reason);
  };

  const cancelOnUserInput = () => stop("release");

  const reconcilePin = () => {
    if (!active) return;
    if (!options.isTargetConnected(target)) {
      stop("release");
      return;
    }
    const curVpRect = viewport.getBoundingClientRect();
    const curTargetRect = target.getBoundingClientRect();
    if (curTargetRect.width <= 0 && curTargetRect.height <= 0) {
      stop("release");
      return;
    }
    const maxScrollTop = Math.max(
      0,
      viewport.scrollHeight - viewport.clientHeight,
    );
    const adjustment = computeRevealPinAdjustment({
      currentScrollTop: viewport.scrollTop,
      maxScrollTop,
      currentTargetOffsetTop: curTargetRect.top - curVpRect.top,
      pinnedOffsetTop: pinnedTop,
    });
    pinnedTop = adjustment.nextPinnedOffsetTop;
    if (!adjustment.shouldWrite) return;
    options.onWriteScrollTop(adjustment.nextScrollTop);
  };

  viewport.dataset.chatRevealPin = "true";
  try {
    observer.observe(container);
    if (options.observeTarget) {
      observer.observe(target);
    }
    viewport.addEventListener("wheel", cancelOnUserInput, { passive: true });
    viewport.addEventListener("pointerdown", cancelOnUserInput, { passive: true });
    viewport.addEventListener("touchstart", cancelOnUserInput, { passive: true });
    viewport.addEventListener("keydown", cancelOnUserInput);
    timer = scheduleTimeout(() => stop("release"), options.durationMs ?? 280);
  } catch (error) {
    stop("release");
    throw error;
  }

  return { stop };
}

export type RevealGlideFinishReason = "smooth" | "user" | "abort" | "superseded";

export interface RevealGlideRunnerHandle {
  readonly promise: Promise<"smooth" | "cancelled">;
  readonly cancel: (reason?: "superseded" | "abort") => void;
  readonly notifyLayoutShift: () => void;
}

/**
 * Runs a smooth programmatic reveal glide with:
 * - Fresh target re-resolution on layout changes and on the final frame (so
 *   truncated replies that hydrate mid-glide converge on the newly mounted
 *   search hit or quote fragment instead of stopping at the row top);
 * - Mid-glide and final-frame retarget re-curving (so large late target shifts
 *   do not compress into a single-frame jump);
 * - Guaranteed `try/finally` cleanup of `dataset.chatProgrammaticGlide`,
 *   observers, and listeners even if a frame callback throws.
 */
export function runRevealScrollGlide<
  TViewport extends RevealViewportControlLike,
  TTarget,
>(options: {
  readonly viewport: TViewport;
  readonly container: unknown;
  readonly initialTarget: TTarget;
  readonly initialDestTop: number;
  readonly initialDurationMs: number;
  readonly signal: AbortSignal;
  readonly isTargetConnected: (target: TTarget | null) => target is TTarget;
  readonly resolveTarget: () => TTarget | null;
  readonly computeDestTop: (target: TTarget) => number;
  readonly onWriteScrollTop: (nextScrollTop: number) => void;
  readonly isOwned?: () => boolean;
  readonly onFinish: (
    outcome: "smooth" | "cancelled",
    reason: RevealGlideFinishReason,
  ) => void;
  readonly requestAnimationFrame?: (callback: (now: number) => void) => number;
  readonly cancelAnimationFrame?: (id: number) => void;
  readonly now?: () => number;
  readonly createResizeObserver?: (
    callback: () => void,
  ) => RevealResizeObserverLike | null;
}): RevealGlideRunnerHandle {
  const { viewport, container, signal } = options;
  const scheduleFrame =
    options.requestAnimationFrame ??
    ((cb: (now: number) => void) => window.requestAnimationFrame(cb));
  const cancelFrame =
    options.cancelAnimationFrame ??
    ((id: number) => window.cancelAnimationFrame(id));
  const readNow = options.now ?? (() => performance.now());
  const createResizeObserver =
    options.createResizeObserver ??
    ((callback: () => void): RevealResizeObserverLike | null => {
      if (!container || typeof ResizeObserver === "undefined") return null;
      const ro = new ResizeObserver(callback);
      return {
        observe: (el) => ro.observe(el as Element),
        disconnect: () => ro.disconnect(),
      };
    });

  let settled = false;
  let rafId: number | null = null;
  let cachedTarget: TTarget | null = options.initialTarget;
  let destTop = options.initialDestTop;
  let durationMs = options.initialDurationMs;
  let startedAt = readNow();
  let prevEased = 0;
  let lastScrollTop = viewport.scrollTop;
  let layoutDirty = false;
  let retargetCount = 0;
  let resolvePromise!: (outcome: "smooth" | "cancelled") => void;

  const promise = new Promise<"smooth" | "cancelled">((resolve) => {
    resolvePromise = resolve;
  });

  let initialResizeObservation = true;
  const glideResizeObserver = container
    ? createResizeObserver(() => {
        if (initialResizeObservation) {
          initialResizeObservation = false;
          return;
        }
        layoutDirty = true;
      })
    : null;
  glideResizeObserver?.observe(container);

  const measureLiveDestTop = (forceResolve: boolean): number | null => {
    const freshTarget = forceResolve ? options.resolveTarget() : null;
    const liveTarget = options.isTargetConnected(freshTarget)
      ? freshTarget
      : options.isTargetConnected(cachedTarget)
        ? cachedTarget
        : options.resolveTarget();
    cachedTarget = liveTarget;
    if (!options.isTargetConnected(liveTarget)) {
      return null;
    }
    return options.computeDestTop(liveTarget);
  };

  const finish = (
    outcome: "smooth" | "cancelled",
    reason: RevealGlideFinishReason,
  ) => {
    if (settled) return;
    settled = true;
    if (rafId !== null) {
      cancelFrame(rafId);
      rafId = null;
    }
    glideResizeObserver?.disconnect();
    viewport.removeEventListener("wheel", onUserInterrupt);
    viewport.removeEventListener("touchstart", onUserInterrupt);
    viewport.removeEventListener("pointerdown", onUserInterrupt);
    viewport.removeEventListener("keydown", onUserInterrupt);
    signal.removeEventListener("abort", onAbort);
    if (!options.isOwned || options.isOwned()) {
      delete viewport.dataset.chatProgrammaticGlide;
    }
    options.onFinish(outcome, reason);
    resolvePromise(outcome);
  };

  const cancel = (reason: "superseded" | "abort" = "superseded") =>
    finish("cancelled", reason);
  const onUserInterrupt = () => finish("cancelled", "user");
  const onAbort = () => finish("cancelled", "abort");
  const notifyLayoutShift = () => {
    if (!settled) {
      layoutDirty = true;
    }
  };

  viewport.dataset.chatProgrammaticGlide = "true";
  viewport.addEventListener("wheel", onUserInterrupt, { passive: true });
  viewport.addEventListener("touchstart", onUserInterrupt, { passive: true });
  viewport.addEventListener("pointerdown", onUserInterrupt, { passive: true });
  viewport.addEventListener("keydown", onUserInterrupt);

  if (signal.aborted) {
    finish("cancelled", "abort");
    return { promise, cancel, notifyLayoutShift };
  }
  signal.addEventListener("abort", onAbort, { once: true });

  const step = (now: number) => {
    if (settled) return;
    if (signal.aborted) {
      finish("cancelled", "abort");
      return;
    }
    let scheduledNext = false;
    try {
      const elapsed = Math.max(0, now - startedAt);
      const progress = durationMs > 0 ? Math.min(1, elapsed / durationMs) : 1;

      // Re-resolve the live target on layout shifts and once on the final frame
      // so replies that hydrate or expand mid-glide land on the latest subtarget
      // (search hit / quote fragment) rather than a stale fallback container.
      if (layoutDirty || progress >= 1) {
        layoutDirty = false;
        const liveDestTop = measureLiveDestTop(true);
        if (liveDestTop !== null) {
          const retarget = evaluateRevealGlideRetarget({
            currentScrollTop: viewport.scrollTop,
            lastScrollTop,
            prevDestTop: destTop,
            liveDestTop,
            elapsedMs: elapsed,
            durationMs,
            prevEased,
            retargetCount,
          });
          destTop = liveDestTop;
          if (retarget.shouldRetarget) {
            retargetCount += 1;
            startedAt = now;
            durationMs = retarget.nextDurationMs;
            prevEased = 0;
            lastScrollTop = viewport.scrollTop;
            rafId = scheduleFrame(step);
            scheduledNext = true;
            return;
          }
        }
      }

      const frame = stepRevealGlideFrame({
        currentScrollTop: viewport.scrollTop,
        destTop,
        prevEased,
        progress,
      });
      prevEased = frame.eased;
      if (frame.shouldWrite) {
        options.onWriteScrollTop(frame.nextScrollTop);
      }
      lastScrollTop = viewport.scrollTop;

      if (frame.done) {
        finish("smooth", "smooth");
        return;
      }
      rafId = scheduleFrame(step);
      scheduledNext = true;
    } finally {
      if (!settled && !scheduledNext) {
        finish("cancelled", "abort");
      }
    }
  };

  try {
    rafId = scheduleFrame(step);
  } catch (error) {
    finish("cancelled", "abort");
    throw error;
  }

  return { promise, cancel, notifyLayoutShift };
}
