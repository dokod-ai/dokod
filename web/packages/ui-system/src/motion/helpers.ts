import * as React from "react";

export interface SpringConfig {
  /** Spring stiffness constant (higher = snappier response). */
  readonly stiffness: number;
  /** Damping ratio zeta (1.0 = critically damped; 0.65-0.85 = lively elastic). */
  readonly dampingRatio: number;
}

export const MOTION_SPRINGS = {
  /** Braun precision snap with near-zero overshoot. */
  mechanical: { stiffness: 420, dampingRatio: 0.96 },
  /** Precision detent: crisp arrival with subtle elastic micro-settle. */
  detent: { stiffness: 320, dampingRatio: 0.78 },
  /** Lively elastic response for sliding thumbs and morphing controls. */
  elastic: { stiffness: 260, dampingRatio: 0.68 },
} as const satisfies Record<string, SpringConfig>;

export type MotionSpringName = keyof typeof MOTION_SPRINGS;

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mql = window.matchMedia(REDUCED_MOTION_QUERY);
  if (typeof mql.addEventListener === "function") {
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }
  mql.addListener(onChange);
  return () => mql.removeListener(onChange);
}

/**
 * Reactive hook that tracks `(prefers-reduced-motion: reduce)` and updates
 * live whenever the OS accessibility preference toggles.
 */
export function usePrefersReducedMotion(): boolean {
  return React.useSyncExternalStore(
    subscribeReducedMotion,
    prefersReducedMotion,
    () => false
  );
}

export interface SpringBoxState {
  x: number;
  w: number;
  vx: number;
  vw: number;
}

/**
 * Animates a horizontal indicator element (e.g. SegmentBar sliding cap) toward
 * a live target box using a damped harmonic spring. Cancels cleanly and snaps
 * immediately when `prefers-reduced-motion: reduce` is active.
 */
export function animateSpringBox(options: {
  element: HTMLElement;
  state: SpringBoxState;
  readTarget: () => { x: number; w: number } | null;
  spring?: SpringConfig;
}): () => void {
  const { element, state, readTarget, spring = MOTION_SPRINGS.detent } = options;

  const snapToTarget = () => {
    const target = readTarget();
    if (!target) return;
    state.x = target.x;
    state.w = target.w;
    state.vx = 0;
    state.vw = 0;
    element.style.transform = `translate3d(${target.x}px, 0, 0)`;
    element.style.width = `${target.w}px`;
  };

  if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
    snapToTarget();
    return () => {};
  }

  const k = spring.stiffness;
  const c = 2 * Math.sqrt(k) * spring.dampingRatio;
  let rafId = 0;
  let lastTime = 0;
  let settledFrames = 0;

  const tick = (now: number) => {
    const target = readTarget();
    if (!target) return;
    const dt = lastTime ? Math.min(0.032, (now - lastTime) / 1000) : 1 / 60;
    lastTime = now;

    state.vx += (k * (target.x - state.x) - c * state.vx) * dt;
    state.vw += (k * (target.w - state.w) - c * state.vw) * dt;
    state.x += state.vx * dt;
    state.w += state.vw * dt;

    element.style.transform = `translate3d(${state.x.toFixed(2)}px, 0, 0)`;
    element.style.width = `${Math.max(0, state.w).toFixed(2)}px`;

    const isQuiet =
      Math.abs(target.x - state.x) < 0.18 &&
      Math.abs(target.w - state.w) < 0.18 &&
      Math.abs(state.vx) < 1.5 &&
      Math.abs(state.vw) < 1.5;

    settledFrames = isQuiet ? settledFrames + 1 : 0;
    if (settledFrames < 4) {
      rafId = requestAnimationFrame(tick);
    } else {
      snapToTarget();
    }
  };

  rafId = requestAnimationFrame(tick);
  return () => {
    if (rafId) cancelAnimationFrame(rafId);
  };
}
