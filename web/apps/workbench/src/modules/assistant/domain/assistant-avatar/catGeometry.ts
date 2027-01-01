/*
 * Locked British Shorthair (英短) head silhouette, matching paw silhouette,
 * and 18-bone short-tail (短尾) spine kinematics. Pure math with zero DOM dependency.
 */

import { DEG, clamp, lerp } from "./math";

type CubicSegment = readonly [number, number, number, number, number, number];

function smoothstep01(x: number): number {
  const y = clamp(x, 0, 1);
  return y * y * (3 - 2 * y);
}

function easeRange(a: number, b: number, x: number): number {
  return smoothstep01((x - a) / (b - a));
}

function mirrorPath(topY: number, segments: readonly CubicSegment[]): string {
  let prevX = 0;
  let prevY = topY;
  const mirrored: CubicSegment[] = [];
  for (const [c1x, c1y, c2x, c2y, x, y] of segments) {
    mirrored.push([-c2x, c2y, -c1x, c1y, -prevX, prevY]);
    prevX = x;
    prevY = y;
  }
  const all = [...segments, ...mirrored.reverse()];
  return `M 0 ${topY} ${all.map((v) => `C ${v.join(" ")}`).join(" ")} Z`;
}

/** Locked British Shorthair (英短) cat head silhouette centered at (0, 0), bounds x:[-111,111] y:[-87,87]. */
export const CAT_HEAD_PATH = mirrorPath(-71, [
  [20, -71, 35, -68, 43, -66],
  [52, -64, 64, -87, 83, -87],
  [95, -87, 92, -59, 91, -45],
  [90, -33, 111, -22, 111, 10],
  [111, 62, 62, 87, 0, 87],
]);

/** Matching cat paw silhouette (~31.2 x 28.5 units) used when tapping the ultrabook keyboard. */
export const CAT_PAW_PATH = mirrorPath(-14.4, [
  [9, -14.4, 15.6, -7.7, 15.6, 1.9],
  [15.6, 9, 13.1, 12.54, 9.43, 12.54],
  [7.05, 12.54, 5.9, 11.32, 5.33, 10.17],
  [4.45, 12.75, 2.94, 14.1, 0, 14.1],
]);

type TailPoseName = "up" | "reach" | "curl" | "low" | "alert" | "flip" | "tuck";

const SHORT_TAIL_ANGLES: Readonly<Record<TailPoseName, readonly number[]>> = {
  up: [-22, -16, -2, 22, 52, 78, 86, 68, 44],
  reach: [-32, -26, -12, 4, 24, 48, 72, 92, 106],
  curl: [-28, -22, -8, 12, 38, 66, 88, 102, 104],
  low: [-34, -26, -12, 4, 22, 42, 56, 48, 30],
  alert: [-14, -6, 12, 36, 62, 82, 86, 72, 54],
  flip: [-16, -8, 8, 32, 60, 82, 74, 48, 22],
  tuck: [-40, -30, -12, 8, 36, 72, 108, 132, 146],
};

const LOOSE_TAIL_TRACK: readonly (readonly [number, TailPoseName])[] = [
  [0, "up"],
  [1.25, "reach"],
  [2.55, "curl"],
  [3.8, "low"],
  [5.25, "up"],
  [6.0, "flip"],
  [7.48, "curl"],
  [8.84, "up"],
];

const WORKING_TAIL_TRACK: readonly (readonly [number, TailPoseName])[] = [
  [0, "curl"],
  [1.3, "reach"],
  [1.95, "up"],
  [2.55, "flip"],
  [3.7, "low"],
  [4.7, "curl"],
];

function sampleTailTrack(
  track: readonly (readonly [number, TailPoseName])[],
  t: number,
  jointIndex: number,
): number {
  const period = track[track.length - 1]![0];
  const phase = ((t % period) + period) % period;
  let idx = 1;
  while (idx < track.length - 1 && phase > track[idx]![0]) {
    idx += 1;
  }
  const [t0, p0] = track[idx - 1]!;
  const [t1, p1] = track[idx]!;
  return lerp(
    SHORT_TAIL_ANGLES[p0][jointIndex]!,
    SHORT_TAIL_ANGLES[p1][jointIndex]!,
    easeRange(t0, t1, phase),
  );
}

export type TailStagedTriplet = readonly [number, number, number];

export interface ShortTailInput {
  readonly time: number;
  readonly rise: number;
  readonly beat: number;
  readonly listen: number;
  readonly asleep: number;
  readonly smile: number;
  readonly doneTime: number;
  readonly front?: boolean;
  readonly tailState?: readonly [TailStagedTriplet, TailStagedTriplet, TailStagedTriplet];
}

export interface ShortTailSpine {
  /** Flat [x, y, radius] triples for steps + 1 spine stations. */
  readonly pts: Float32Array;
  readonly steps: number;
}

const SHORT_TAIL_STEPS = 18;
const SHORT_TAIL_STEP_LEN = 6.15;
const SCRATCH_ANGLES = new Float64Array(9);

/** Compute the 18-bone British Shorthair short-tail spine tucked behind the lower-left cheek. */
export function computeShortTailSpine(
  input: ShortTailInput,
  outPts?: Float32Array,
): ShortTailSpine {
  const { time: t, rise: w, beat: clock, front = false } = input;
  const angles = SCRATCH_ANGLES;

  for (let j = 0; j < 9; j += 1) {
    const s = j / 8;
    const delay = 0.22 * s * s;
    let listenVal = input.listen;
    let asleepVal = input.asleep;
    let smileVal = input.smile;
    if (input.tailState) {
      const q = j < 4 ? 0 : 1;
      const frac = 2 * s - q;
      const a0 = input.tailState[q]!;
      const a1 = input.tailState[q + 1]!;
      listenVal = lerp(a0[0], a1[0], frac);
      asleepVal = lerp(a0[1], a1[1], frac);
      smileVal = lerp(a0[2], a1[2], frac);
    }

    let angle = sampleTailTrack(LOOSE_TAIL_TRACK, t - delay, j);
    angle = lerp(angle, sampleTailTrack(WORKING_TAIL_TRACK, clock - delay, j), w);
    angle = lerp(
      angle,
      SHORT_TAIL_ANGLES.alert[j]! + 12 * s * s * Math.sin(3.9 * (t - delay)),
      listenVal,
    );

    const flickAge = Math.max(0, input.doneTime - delay);
    const settle = easeRange(0.1, 0.78, flickAge);
    angle = lerp(
      angle,
      lerp(SHORT_TAIL_ANGLES.flip[j]!, SHORT_TAIL_ANGLES.curl[j]!, settle),
      smileVal * (1 - easeRange(0.8, 1.72, flickAge)),
    );

    const flick = Math.pow(Math.max(0, Math.sin(t * 1.65 - 0.35)), 6) * Math.sin((t - delay) * 9.2);
    angle += (2.2 + 5.5 * s) * Math.sin(2.5 * t - 3.4 * s) + s * s * flick * 24;
    angle = lerp(
      angle,
      SHORT_TAIL_ANGLES.tuck[j]! + (1 + 5 * s * s) * Math.sin(2.4 * t - 1.8 * s),
      asleepVal,
    );

    angles[j] = front ? SHORT_TAIL_ANGLES.up[j]! : angle;
  }

  const needed = (SHORT_TAIL_STEPS + 1) * 3;
  const pts = outPts && outPts.length >= needed ? outPts : new Float32Array(needed);
  const rootAsleep = input.tailState ? input.tailState[0][1] : input.asleep;
  let x = -64;
  let y = 50 + 4 * w + 5 * rootAsleep;

  for (let i = 0; i <= SHORT_TAIL_STEPS; i += 1) {
    const s = i / SHORT_TAIL_STEPS;
    const radius = 14.6 - 3.2 * s + 2.1 * easeRange(0.55, 1, s);
    pts[3 * i] = x;
    pts[3 * i + 1] = y;
    pts[3 * i + 2] = radius;
    if (i === SHORT_TAIL_STEPS) break;

    const z = (i + 0.5) / (SHORT_TAIL_STEPS / 8);
    const j = Math.min(7, Math.floor(z));
    const u = z - j;
    const a = angles[Math.max(0, j - 1)]!;
    const b = angles[j]!;
    const c = angles[j + 1]!;
    const d = angles[Math.min(j + 2, 8)]!;
    const theta =
      (b +
        0.5 *
          u *
          (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)))) *
      DEG;
    x -= SHORT_TAIL_STEP_LEN * Math.cos(theta);
    y -= SHORT_TAIL_STEP_LEN * Math.sin(theta);
  }

  return { pts, steps: SHORT_TAIL_STEPS };
}
