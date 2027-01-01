/*
 * Pure math utilities for the animated Assistant character engine.
 * Adapted from bloub (MIT, Copyright (c) 2026 Jérémy Perret) and grok-bot-characters
 * (MIT, Copyright (c) 2026 Danny Wang). See NOTICE.
 */

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (v: number, lo = 0, hi = 1): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Periodic 1D noise looping seamlessly over `period`, for resting gaze drift. */
export function loopNoise(t: number, period: number, seed = 0): number {
  const p = (t / period) * TAU;
  return (
    0.55 * Math.sin(p + seed) +
    0.3 * Math.sin(2 * p + seed * 1.7 + 1.1) +
    0.15 * Math.sin(3 * p + seed * 2.3 + 2.4)
  );
}

/** Deterministic PRNG (mulberry32) so blink schedules and orbits stay pure. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Round to 2 decimal places to keep 60fps SVG path strings compact. */
export const r2 = (v: number): number => Math.round(v * 100) / 100;

/** Deterministic 0..1 hash from an arbitrary run/message seed for staggering sibling avatars. */
export function hashCycleSeed(seed?: string): number {
  if (!seed) return Math.random();
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10_000) / 10_000;
}
