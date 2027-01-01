/*
 * Low-power tiered frame pacing, idle dormancy, and Canvas DPR utilities for Canvas 2D avatars.
 * Character-agnostic: owns scheduling and pixel budgets without coupling to any specific renderer.
 *
 * - Tiered frame pacing aligns each step (`calm` 12fps / `steady` 15fps / `transient` 24fps)
 *   with a single `setTimeout` followed by a single `requestAnimationFrame`, maintaining a 1:1
 *   rAF-to-paint ratio across 60Hz/90Hz/120Hz displays with zero skip-frame rAF spinning.
 * - Idle / waiting dormancy keeps avatars responsive right after mount, state transition, or
 *   interaction, then unsubscribes from rAF completely (0fps) after `idleSleepAfterMs` (7s) or
 *   `waitingSleepAfterMs` (3.4s) and wakes only for brief `setTimeout`-driven blink bursts,
 *   hover/pointer/click interactions, or state changes.
 */

export type AvatarFrameRateTier = "calm" | "steady" | "transient";
export type AvatarBaseFrameTier = Exclude<AvatarFrameRateTier, "transient">;

export const AVATAR_CALM_FPS = 12;
export const AVATAR_STEADY_FPS = 15;
export const AVATAR_TRANSIENT_FPS = 24;

export const AVATAR_FRAME_INTERVAL_BY_TIER_MS: Readonly<Record<AvatarFrameRateTier, number>> = {
  calm: 1000 / AVATAR_CALM_FPS, // 83.33ms — 12fps (exact 5x60Hz / 10x120Hz)
  steady: 1000 / AVATAR_STEADY_FPS, // 66.67ms — 15fps (exact 4x60Hz / 8x120Hz)
  transient: 1000 / AVATAR_TRANSIENT_FPS, // 41.67ms — 24fps on 120Hz, 20fps on 60Hz (zero skip-frame rAF)
};

export const AVATAR_TICK_MIN_INTERVAL_MS = AVATAR_FRAME_INTERVAL_BY_TIER_MS.steady;
export const AVATAR_RAF_LEAD_MS = 5;
export const AVATAR_MAX_DT_SECONDS = 0.12;

export const AVATAR_WAITING_SLEEP_AFTER_MS = 3_400;
export const AVATAR_WAITING_PULSE_BURST_MS = 450;
export const AVATAR_IDLE_SLEEP_AFTER_MS = 7_000;
export const AVATAR_IDLE_PULSE_MIN_MS = 9_000;
export const AVATAR_IDLE_PULSE_JITTER_MS = 5_000;
export const AVATAR_IDLE_PULSE_BURST_MS = 550;

export const AVATAR_TRANSITION_BOOST_MS = 1_200;
export const AVATAR_INTERACTION_BOOST_MS = 1_400;
export const AVATAR_POINTER_BOOST_MS = 800;

export const AVATAR_CANVAS_MAX_DPR = 2;
export const AVATAR_MAX_DIRECTOR_STEP_DT = 0.05;

/** Cap backing-store DPR so 3x+ HiDPI displays stay crisp without excessive pixel fill. */
export function resolveAvatarCanvasDpr(devicePixelRatio?: number): number {
  if (
    typeof devicePixelRatio !== "number" ||
    !Number.isFinite(devicePixelRatio) ||
    devicePixelRatio <= 0
  ) {
    return 1;
  }
  return Math.min(Math.max(1, devicePixelRatio), AVATAR_CANVAS_MAX_DPR);
}

/**
 * Substep larger low-FPS frame deltas (e.g. 12–15fps = 67–83ms) into <=50ms chunks so any
 * animation director with an internal ~50–60ms stability clamp preserves exact wall-clock speed.
 */
export function stepAvatarDirector(
  dir: { readonly step: (dt: number) => void },
  dt: number,
  maxStepDt = AVATAR_MAX_DIRECTOR_STEP_DT,
): void {
  if (!Number.isFinite(dt) || dt <= 0) {
    dir.step(0);
    return;
  }
  const limit = Number.isFinite(maxStepDt) && maxStepDt > 0 ? maxStepDt : AVATAR_MAX_DIRECTOR_STEP_DT;
  let remaining = dt;
  while (remaining > 1e-6) {
    const chunk = Math.min(remaining, limit);
    dir.step(chunk);
    remaining -= chunk;
  }
}

export interface AvatarFrameSubscriber {
  readonly onTick: (dt: number) => void;
  readonly onPause?: () => void;
  /** Optional dynamic minimum frame interval in ms; lowest active interval wins. */
  readonly getMinIntervalMs?: () => number;
}

export interface AvatarTimerEnv {
  readonly requestAnimationFrame: (cb: (nowMs: number) => void) => number;
  readonly cancelAnimationFrame: (id: number) => void;
  readonly setTimeout: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
  readonly now: () => number;
  readonly random?: () => number;
}

function defaultTimerEnv(): AvatarTimerEnv {
  return {
    requestAnimationFrame: (cb) => requestAnimationFrame(cb),
    cancelAnimationFrame: (id) => cancelAnimationFrame(id),
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (id) => clearTimeout(id),
    now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
    random: () => Math.random(),
  };
}

export interface AvatarFrameScheduler {
  subscribe(subscriber: AvatarFrameSubscriber): () => void;
  /** Re-evaluate a pending frame wait immediately when a subscriber changes FPS tier. */
  notifyCadenceChange(): void;
  /** Take the next frame right away, however long the current wait was meant to be. Its `dt` counts from here. */
  wake(): void;
  setSuspended(suspended: boolean, notifyPause?: boolean): void;
  readonly subscriberCount: number;
  readonly hasPendingRaf: boolean;
  readonly hasPendingDelay: boolean;
  stop(): void;
}

export function createAvatarFrameScheduler(
  opts: {
    readonly env?: AvatarTimerEnv;
    readonly minIntervalMs?: number;
    readonly isSuspended?: () => boolean;
    readonly onSubscribersChange?: (count: number) => void;
  } = {},
): AvatarFrameScheduler {
  const env = opts.env ?? defaultTimerEnv();
  const minIntervalMs = opts.minIntervalMs ?? AVATAR_TICK_MIN_INTERVAL_MS;
  const subscribers = new Set<AvatarFrameSubscriber>();

  let rafId = 0;
  let delayTimer: ReturnType<typeof setTimeout> | null = null;
  let lastTickMs: number | null = null;
  let wokenAtMs: number | null = null;
  let scheduledIntervalMs: number | null = null;
  let manualSuspended = false;

  const isSuspended = (): boolean => manualSuspended || Boolean(opts.isSuspended?.());

  const resolveMinIntervalMs = (): number => {
    let effective = Infinity;
    for (const subscriber of subscribers) {
      const requested = subscriber.getMinIntervalMs?.();
      const candidate =
        typeof requested === "number" && Number.isFinite(requested) && requested > 0
          ? requested
          : minIntervalMs;
      if (candidate < effective) {
        effective = candidate;
      }
    }
    return Number.isFinite(effective) ? effective : minIntervalMs;
  };

  const cancelScheduled = () => {
    if (delayTimer !== null) {
      env.clearTimeout(delayTimer);
      delayTimer = null;
    }
    if (rafId) {
      env.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastTickMs = null;
    wokenAtMs = null;
    scheduledIntervalMs = null;
  };

  const canSchedule = (): boolean =>
    subscribers.size > 0 &&
    !isSuspended() &&
    typeof env.requestAnimationFrame === "function";

  const scheduleNext = (waitMs: number, intervalMs: number) => {
    if (rafId || delayTimer !== null || !canSchedule()) return;
    scheduledIntervalMs = intervalMs;
    if (waitMs <= AVATAR_RAF_LEAD_MS) {
      rafId = env.requestAnimationFrame(tick);
      return;
    }
    const sleepMs = Math.max(1, Math.floor(waitMs - AVATAR_RAF_LEAD_MS));
    delayTimer = env.setTimeout(() => {
      delayTimer = null;
      if (!rafId && canSchedule()) {
        rafId = env.requestAnimationFrame(tick);
      }
    }, sleepMs);
  };

  const startIfActive = () => {
    if (rafId || delayTimer !== null || !canSchedule()) return;
    lastTickMs = null;
    scheduledIntervalMs = null;
    rafId = env.requestAnimationFrame(tick);
  };

  const reschedulePendingDelay = () => {
    if (!canSchedule() || rafId !== 0 || delayTimer === null || lastTickMs === null) return;
    const nextIntervalMs = resolveMinIntervalMs();
    const elapsed = Math.max(0, env.now() - lastTickMs);
    const remaining = Math.max(0, nextIntervalMs - elapsed);
    env.clearTimeout(delayTimer);
    delayTimer = null;
    scheduleNext(remaining, nextIntervalMs);
  };

  const tick = (nowMs: number) => {
    rafId = 0;
    if (!canSchedule()) {
      lastTickMs = null;
      scheduledIntervalMs = null;
      return;
    }
    const activeIntervalMs = resolveMinIntervalMs();
    const gateIntervalMs =
      scheduledIntervalMs !== null ? Math.min(scheduledIntervalMs, activeIntervalMs) : activeIntervalMs;
    if (lastTickMs !== null) {
      const elapsed = nowMs - lastTickMs;
      if (elapsed < gateIntervalMs - 2) {
        scheduleNext(activeIntervalMs - elapsed, activeIntervalMs);
        return;
      }
    }
    const sinceMs = lastTickMs ?? wokenAtMs;
    const dt =
      sinceMs !== null
        ? Math.min(Math.max(0, (nowMs - sinceMs) / 1000), AVATAR_MAX_DT_SECONDS)
        : 0;
    lastTickMs = nowMs;
    wokenAtMs = null;
    scheduledIntervalMs = null;
    for (const subscriber of [...subscribers]) {
      subscriber.onTick(dt);
    }
    if (canSchedule()) {
      const nextIntervalMs = resolveMinIntervalMs();
      const workMs = Math.max(0, env.now() - nowMs);
      scheduleNext(Math.max(0, nextIntervalMs - workMs), nextIntervalMs);
    } else {
      lastTickMs = null;
      scheduledIntervalMs = null;
    }
  };

  return {
    subscribe(subscriber: AvatarFrameSubscriber): () => void {
      subscribers.add(subscriber);
      opts.onSubscribersChange?.(subscribers.size);
      if (rafId === 0 && delayTimer === null) {
        startIfActive();
      } else {
        reschedulePendingDelay();
      }
      return () => {
        if (!subscribers.delete(subscriber)) return;
        opts.onSubscribersChange?.(subscribers.size);
        if (subscribers.size === 0) {
          cancelScheduled();
        }
      };
    },
    notifyCadenceChange(): void {
      reschedulePendingDelay();
    },
    wake(): void {
      if (delayTimer === null && rafId === 0) return;
      cancelScheduled();
      startIfActive();
      wokenAtMs = env.now();
    },
    setSuspended(suspended: boolean, notifyPause = false): void {
      manualSuspended = suspended;
      if (suspended || isSuspended()) {
        cancelScheduled();
        if (notifyPause) {
          for (const subscriber of [...subscribers]) {
            subscriber.onPause?.();
          }
        }
      } else {
        startIfActive();
      }
    },
    get subscriberCount(): number {
      return subscribers.size;
    },
    get hasPendingRaf(): boolean {
      return rafId !== 0;
    },
    get hasPendingDelay(): boolean {
      return delayTimer !== null;
    },
    stop(): void {
      cancelScheduled();
    },
  };
}

export interface AvatarCadenceController {
  setBaseTier(tier: AvatarBaseFrameTier): void;
  setPulseActive(active: boolean): void;
  /** Temporarily boost to the transient FPS tier without creating extra timers. */
  boostTransient(durationMs?: number): void;
  readonly tier: AvatarFrameRateTier;
  getMinIntervalMs(): number;
  reset(): void;
}

function tierRank(tier: AvatarFrameRateTier): number {
  return tier === "transient" ? 2 : tier === "steady" ? 1 : 0;
}

export function createAvatarCadenceController(
  opts: {
    readonly env?: Pick<AvatarTimerEnv, "now">;
    readonly baseTier?: AvatarBaseFrameTier;
    readonly onEscalate?: () => void;
  } = {},
): AvatarCadenceController {
  const env = opts.env ?? defaultTimerEnv();
  let baseTier: AvatarBaseFrameTier = opts.baseTier ?? "calm";
  let pulseActive = false;
  let boostUntilMs = -Infinity;

  const resolveTier = (): AvatarFrameRateTier => {
    if (pulseActive || env.now() < boostUntilMs) {
      return "transient";
    }
    return baseTier;
  };

  return {
    setBaseTier(next: AvatarBaseFrameTier): void {
      if (next === baseTier) return;
      const prevTier = resolveTier();
      baseTier = next;
      if (tierRank(resolveTier()) > tierRank(prevTier)) {
        opts.onEscalate?.();
      }
    },
    setPulseActive(active: boolean): void {
      if (active === pulseActive) return;
      const prevTier = resolveTier();
      pulseActive = active;
      if (tierRank(resolveTier()) > tierRank(prevTier)) {
        opts.onEscalate?.();
      }
    },
    boostTransient(durationMs = AVATAR_TRANSITION_BOOST_MS): void {
      if (!Number.isFinite(durationMs) || durationMs <= 0) return;
      const prevTier = resolveTier();
      const targetUntil = env.now() + durationMs;
      if (targetUntil > boostUntilMs) {
        boostUntilMs = targetUntil;
      }
      if (tierRank(resolveTier()) > tierRank(prevTier)) {
        opts.onEscalate?.();
      }
    },
    get tier(): AvatarFrameRateTier {
      return resolveTier();
    },
    getMinIntervalMs(): number {
      return AVATAR_FRAME_INTERVAL_BY_TIER_MS[resolveTier()];
    },
    reset(): void {
      pulseActive = false;
      boostUntilMs = -Infinity;
    },
  };
}

export interface IdleDormancyController {
  /** null keeps active work continuously animated. */
  sync(input: {
    readonly activeAnimation: boolean;
    readonly mode: "idle" | "waiting" | null;
    readonly ambientPulses: boolean;
  }): void;
  /** Wake the avatar immediately (user hover/click/pointer/color interaction) and reset the sleep countdown. */
  noteInteraction(): void;
  /**
   * Freeze the pre-sleep countdown while the frame scheduler is suspended (e.g. typing, scrolling,
   * hidden tab) so state transitions still get full active playback time after resuming.
   */
  setSuspended(suspended: boolean): void;
  /** Whether the avatar should currently subscribe to the rAF frame loop. */
  readonly shouldRunFrames: boolean;
  /** Whether the avatar is currently in static dormancy (excluding active micro-pulse bursts). */
  readonly isDormant: boolean;
  /** Whether a brief dormant blink/micro-motion pulse burst is currently active. */
  readonly isPulseBurstActive: boolean;
  dispose(): void;
}

export function createIdleDormancyController(opts: {
  readonly env?: Pick<AvatarTimerEnv, "setTimeout" | "clearTimeout" | "now" | "random">;
  readonly idleSleepAfterMs?: number;
  readonly waitingSleepAfterMs?: number;
  readonly pulseMinMs?: number;
  readonly pulseJitterMs?: number;
  readonly pulseBurstMs?: number;
  readonly waitingPulseBurstMs?: number;
  readonly isSuspended?: () => boolean;
  readonly canStartPulse?: () => boolean;
  readonly onShouldRunFramesChange: (running: boolean) => void;
  readonly onPulseStart?: () => void;
  readonly onPulseEnd?: () => void;
  readonly onEnterDormancy?: () => void;
}): IdleDormancyController {
  const env = opts.env ?? defaultTimerEnv();
  const idleSleepAfterMs = opts.idleSleepAfterMs ?? AVATAR_IDLE_SLEEP_AFTER_MS;
  const waitingSleepAfterMs = opts.waitingSleepAfterMs ?? AVATAR_WAITING_SLEEP_AFTER_MS;
  const pulseMinMs = opts.pulseMinMs ?? AVATAR_IDLE_PULSE_MIN_MS;
  const pulseJitterMs = opts.pulseJitterMs ?? AVATAR_IDLE_PULSE_JITTER_MS;
  const pulseBurstMs = opts.pulseBurstMs ?? AVATAR_IDLE_PULSE_BURST_MS;
  const waitingPulseBurstMs = opts.waitingPulseBurstMs ?? AVATAR_WAITING_PULSE_BURST_MS;

  let activeAnimation = false;
  let mode: "idle" | "waiting" | null = null;
  let ambientPulses = false;
  let dormant = false;
  let pulseBurstActive = false;
  let suspended = Boolean(opts.isSuspended?.());
  let pausedAtMs: number | null = suspended ? env.now() : null;
  let lastInteractionMs = env.now();
  let lastEmittedRunning = false;

  let sleepTimer: ReturnType<typeof setTimeout> | null = null;
  let pulseWaitTimer: ReturnType<typeof setTimeout> | null = null;
  let pulseBurstTimer: ReturnType<typeof setTimeout> | null = null;

  const isEffectivelySuspended = (): boolean => suspended || Boolean(opts.isSuspended?.());

  const clearSleepTimer = () => {
    if (sleepTimer !== null) {
      env.clearTimeout(sleepTimer);
      sleepTimer = null;
    }
  };

  const clearPulseTimers = () => {
    if (pulseWaitTimer !== null) {
      env.clearTimeout(pulseWaitTimer);
      pulseWaitTimer = null;
    }
    if (pulseBurstTimer !== null) {
      env.clearTimeout(pulseBurstTimer);
      pulseBurstTimer = null;
    }
    if (pulseBurstActive) {
      pulseBurstActive = false;
      opts.onPulseEnd?.();
    }
  };

  const computeRunning = (): boolean =>
    activeAnimation && (!mode || !dormant || pulseBurstActive);

  const emitIfChanged = () => {
    const next = computeRunning();
    if (next !== lastEmittedRunning) {
      lastEmittedRunning = next;
      opts.onShouldRunFramesChange(next);
    }
  };

  const scheduleNextPulse = () => {
    if (!activeAnimation || !mode || !dormant || !ambientPulses) return;
    if (pulseWaitTimer !== null || pulseBurstTimer !== null) return;
    const rand = opts.env?.random ? opts.env.random() : Math.random();
    const waitMs = Math.round(pulseMinMs + Math.max(0, Math.min(1, rand)) * pulseJitterMs);
    pulseWaitTimer = env.setTimeout(() => {
      pulseWaitTimer = null;
      if (!activeAnimation || !mode || !dormant || !ambientPulses) return;
      if (isEffectivelySuspended() || (opts.canStartPulse && !opts.canStartPulse())) {
        scheduleNextPulse();
        return;
      }
      pulseBurstActive = true;
      opts.onPulseStart?.();
      emitIfChanged();
      pulseBurstTimer = env.setTimeout(
        () => {
          pulseBurstTimer = null;
          if (pulseBurstActive) {
            pulseBurstActive = false;
            opts.onPulseEnd?.();
          }
          opts.onEnterDormancy?.();
          emitIfChanged();
          scheduleNextPulse();
        },
        mode === "waiting" ? waitingPulseBurstMs : pulseBurstMs,
      );
    }, waitMs);
  };

  const scheduleSleepCheck = () => {
    clearSleepTimer();
    if (!activeAnimation || !mode || dormant) return;
    if (isEffectivelySuspended()) {
      if (pausedAtMs === null) {
        pausedAtMs = env.now();
      }
      return;
    }
    const sleepAfterMs = mode === "waiting" ? waitingSleepAfterMs : idleSleepAfterMs;
    const elapsed = env.now() - lastInteractionMs;
    const remaining = Math.max(0, sleepAfterMs - elapsed);
    sleepTimer = env.setTimeout(() => {
      sleepTimer = null;
      if (!activeAnimation || !mode || dormant) return;
      if (isEffectivelySuspended()) {
        if (pausedAtMs === null) {
          pausedAtMs = env.now();
        }
        return;
      }
      const sinceLast = env.now() - lastInteractionMs;
      if (sinceLast < sleepAfterMs - 50) {
        scheduleSleepCheck();
        return;
      }
      dormant = true;
      opts.onEnterDormancy?.();
      emitIfChanged();
      scheduleNextPulse();
    }, remaining);
  };

  return {
    sync(input) {
      const wasActive = activeAnimation;
      const previousMode = mode;
      activeAnimation = input.activeAnimation;
      mode = input.mode;
      ambientPulses = mode === "waiting" || input.ambientPulses;

      if (!activeAnimation) {
        clearSleepTimer();
        dormant = false;
        clearPulseTimers();
        pausedAtMs = isEffectivelySuspended() ? env.now() : null;
        emitIfChanged();
        return;
      }

      if (!mode) {
        // Active work, explicit non-idle state, or hovered -> stay continuously awake.
        clearSleepTimer();
        dormant = false;
        clearPulseTimers();
        lastInteractionMs = env.now();
        pausedAtMs = isEffectivelySuspended() ? env.now() : null;
        emitIfChanged();
        return;
      }

      if (!wasActive || previousMode !== mode) {
        dormant = false;
        clearPulseTimers();
        lastInteractionMs = env.now();
        if (isEffectivelySuspended()) {
          pausedAtMs = env.now();
        }
      }

      if (dormant) {
        if (ambientPulses) {
          scheduleNextPulse();
        } else {
          clearPulseTimers();
        }
      } else {
        scheduleSleepCheck();
      }
      emitIfChanged();
    },
    noteInteraction() {
      const now = env.now();
      lastInteractionMs = now;
      if (isEffectivelySuspended()) {
        pausedAtMs = now;
      }
      if (!activeAnimation || !mode) return;
      if (dormant) {
        dormant = false;
        clearPulseTimers();
        emitIfChanged();
      }
      if (sleepTimer === null) {
        scheduleSleepCheck();
      }
    },
    setSuspended(nextSuspended: boolean) {
      if (nextSuspended) {
        if (suspended) return;
        suspended = true;
        if (pausedAtMs === null) {
          pausedAtMs = env.now();
        }
        clearSleepTimer();
        return;
      }
      if (!suspended && pausedAtMs === null) return;
      suspended = false;
      if (pausedAtMs !== null) {
        const pausedDuration = Math.max(0, env.now() - pausedAtMs);
        lastInteractionMs += pausedDuration;
        pausedAtMs = null;
      }
      if (activeAnimation && mode && !dormant) {
        scheduleSleepCheck();
      }
    },
    get shouldRunFrames(): boolean {
      return computeRunning();
    },
    get isDormant(): boolean {
      return dormant && !pulseBurstActive;
    },
    get isPulseBurstActive(): boolean {
      return pulseBurstActive;
    },
    dispose() {
      clearSleepTimer();
      activeAnimation = false;
      dormant = false;
      clearPulseTimers();
      suspended = false;
      pausedAtMs = null;
      lastEmittedRunning = false;
    },
  };
}
