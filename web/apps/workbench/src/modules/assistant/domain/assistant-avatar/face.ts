/*
 * 3D spherical eye projection and deterministic resting liveliness.
 * Adapted from bloub (MIT, Copyright (c) 2026 Jérémy Perret). See NOTICE.
 */

import { DEG, clamp, createRng, loopNoise } from "./math";

type Vec3 = [number, number, number];

/** Half-separation of eyes on the sphere in degrees (~31 deg total). */
export const EYE_SPLIT = 15.46;
/** Resting eye capsule dimensions in sphere-radius units. */
export const EYE_W = 0.186;
export const EYE_H = 0.412;

/** Measured resting head orientation (glancing up-right, slight tilt). */
export const REST_GAZE: HeadGaze = { yaw: 28.49, pitch: 28.62, roll: -13 };

export interface EyePose {
  x: number;
  y: number;
  /** 2x2 tangent matrix [a, b, c, d] in SVG matrix(a,b,c,d,e,f) convention. */
  a: number;
  b: number;
  c: number;
  d: number;
  /** Normal z-component: > 0 means front-facing. */
  depth: number;
}

export interface HeadGaze {
  /** Yaw in degrees; positive looks right. */
  yaw: number;
  /** Pitch in degrees; positive looks up. */
  pitch: number;
  /** Roll in degrees; head tilt. */
  roll: number;
}

function spin(u: Vec3, v: Vec3, angle: number): [Vec3, Vec3] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [
    [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s],
    [v[0] * c - u[0] * s, v[1] * c - u[1] * s, v[2] * c - u[2] * s],
  ];
}

/** Compute screen-space eye poses from head orientation on a sphere of radius `scale`. */
export function eyePoses(gaze: HeadGaze, scale: number, split = EYE_SPLIT): [EyePose, EyePose] {
  let f: Vec3 = [0, 0, 1];
  let right: Vec3 = [1, 0, 0];
  let down: Vec3 = [0, 1, 0];

  [f, right] = spin(f, right, gaze.yaw * DEG);
  [down, f] = spin(down, f, gaze.pitch * DEG);
  [right, down] = spin(right, down, gaze.roll * DEG);

  const build = (side: number): EyePose => {
    const [ef, er] = spin(f, right, split * side * DEG);
    return {
      x: ef[0] * scale,
      y: ef[1] * scale,
      a: er[0],
      b: er[1],
      c: down[0],
      d: down[1],
      depth: ef[2],
    };
  };

  return [build(-1), build(1)];
}

export interface Liveliness {
  dYaw: number;
  dPitch: number;
  dRoll: number;
  /** 1 = open, 0 = closed (vertical screen-space squash). */
  lid: number;
  driftX: number;
  driftY: number;
  breath: number;
}

const BLINK_RNG = createRng(0x5eed);
const BLINK_CYCLE = 900;
const BLINKS: number[] = (() => {
  const out: number[] = [];
  let t = 1.4;
  while (t < BLINK_CYCLE) {
    out.push(t);
    t += 1.9 + BLINK_RNG() * 2.7;
    if (BLINK_RNG() < 0.18) {
      out.push(t);
      t += 0.24;
    }
  }
  return out;
})();

const BLINK_DUR = 0.18;

function blinkLid(t: number): number {
  const wrapped = ((t % BLINK_CYCLE) + BLINK_CYCLE) % BLINK_CYCLE;
  for (let i = 0; i < BLINKS.length; i++) {
    const start = BLINKS[i]!;
    if (wrapped < start) break;
    const k = (wrapped - start) / BLINK_DUR;
    if (k >= 0 && k <= 1) {
      return k < 0.45 ? 1 - k / 0.45 : (k - 0.45) / 0.55;
    }
  }
  return 1;
}

/** Seconds until the next blink of `liveliness` begins. 0 during one. */
export function untilBlink(t: number): number {
  const wrapped = ((t % BLINK_CYCLE) + BLINK_CYCLE) % BLINK_CYCLE;
  const next = BLINKS.find((start) => wrapped <= start + BLINK_DUR) ?? BLINK_CYCLE;
  return Math.max(0, next - wrapped);
}

export interface LivelinessOptions {
  wander?: number;
  blink?: boolean;
  float?: boolean;
}

export function liveliness(t: number, opt: LivelinessOptions = {}): Liveliness {
  const { wander = 1, blink = true, float = true } = opt;
  return {
    dYaw: (loopNoise(t, 11.3, 0.4) * 5.5 + loopNoise(t, 3.7, 2.1) * 1.6) * wander,
    dPitch: (loopNoise(t, 9.1, 1.3) * 4.2 + loopNoise(t, 4.3, 0.7) * 1.3) * wander,
    dRoll: loopNoise(t, 13.7, 3.2) * 2.2 * wander,
    lid: blink ? blinkLid(t) : 1,
    driftX: float ? loopNoise(t, 7.9, 1.9) * 0.006 : 0,
    driftY: float ? loopNoise(t, 5.3, 0.3) * 0.007 : 0,
    breath: float ? 1 + Math.sin((t / 3.4) * Math.PI * 2) * 0.006 : 1,
  };
}

export function blinkScale(lid: number): number {
  return 0.06 + 0.94 * clamp(lid);
}
