/*
 * State-driven choreography and spring-physics director for Doko (British Shorthair + Short Tail + Ultrabook).
 * Rotates exclusively across the 26 user-curated motions based on real Assistant work activity,
 * ambient idle context, and interactive user gestures — with zero motion-picker UI exposed.
 */

import { DEG, TAU, clamp, hashCycleSeed, lerp } from "./math";
import { EYE_H, EYE_SPLIT, EYE_W, REST_GAZE, blinkScale, eyePoses, liveliness, untilBlink } from "./face";
import { PITCH_MAX, REST_PITCH, YAW_MAX } from "./gaze";
import { type TailStagedTriplet } from "./catGeometry";
import type { AssistantAvatarAmbientCycleMode, AssistantAvatarStateId, AssistantWorkActivity } from "./states";

/** Exact 26 user-curated motion IDs (7 cat + 5 native + 11 expressions + 3 playlist families). */
export type CuratedCatMotionId =
  // 7 Cat choreographies
  | "cat-idle"
  | "cat-listening"
  | "cat-work"
  | "cat-finish"
  | "cat-sleeping"
  | "cat-story"
  | "cat-hello"
  // 5 Native states
  | "wink"
  | "wide"
  | "done"
  | "listening"
  | "sleeping"
  // 11 Curated facial expressions (indices 0,1,2,3,4,5,8,9,10,13,15)
  | "face-0"
  | "face-1"
  | "face-2"
  | "face-3"
  | "face-4"
  | "face-5"
  | "face-8"
  | "face-9"
  | "face-10"
  | "face-13"
  | "face-15"
  // 3 Combined playlist labels
  | "mix-work"
  | "mix-hero"
  | "mix-chat";

/** All 26 curated motions kept for state-driven rotation. */
export const CURATED_CAT_MOTIONS: readonly CuratedCatMotionId[] = [
  "cat-idle",
  "cat-listening",
  "cat-work",
  "cat-finish",
  "cat-sleeping",
  "cat-story",
  "cat-hello",
  "wink",
  "wide",
  "done",
  "listening",
  "sleeping",
  "face-0",
  "face-1",
  "face-2",
  "face-3",
  "face-4",
  "face-5",
  "face-8",
  "face-9",
  "face-10",
  "face-13",
  "face-15",
  "mix-work",
  "mix-hero",
  "mix-chat",
];

type PlayableMotionId = Exclude<CuratedCatMotionId, "cat-story" | "mix-work" | "mix-hero" | "mix-chat">;

interface ExpressionEyeDef {
  readonly w: number;
  readonly h: number;
  readonly tilt: number;
  readonly open: number;
}

interface ExpressionDef {
  readonly gaze: { readonly yaw: number; readonly pitch: number; readonly roll: number };
  readonly split: number;
  readonly eyes: readonly [ExpressionEyeDef, ExpressionEyeDef];
  readonly overrideW?: number;
  readonly overrideOpen?: number;
  readonly overrideRoll?: number;
  readonly overrideY?: number;
  readonly joy?: number;
}

const eyeSpec = (w: number, h: number, tilt = 0, open = 1): ExpressionEyeDef => ({ w, h, tilt, open });
const eyePair = (w: number, h: number, tilt = 0, open = 1): readonly [ExpressionEyeDef, ExpressionEyeDef] => [
  eyeSpec(w, h, tilt, open),
  eyeSpec(w, h, -tilt, open),
];

/** Exact 11 starred facial expressions mapped faithfully from AVATAR_EXPRESSIONS + DokoMotion.custom. */
const CURATED_EXPRESSIONS: Readonly<Record<string, ExpressionDef>> = {
  "face-0": {
    // 自然 (neutre)
    gaze: { ...REST_GAZE },
    split: EYE_SPLIT,
    eyes: [eyeSpec(EYE_W, EYE_H), eyeSpec(EYE_W, EYE_H)],
  },
  "face-1": {
    // 专注 (attentif)
    gaze: { yaw: 4, pitch: 5, roll: -4 },
    split: 16,
    eyes: eyePair(0.21, 0.44),
  },
  "face-2": {
    // 开心 (heureux)
    gaze: { yaw: 5, pitch: 9, roll: 0 },
    split: 17,
    eyes: eyePair(0.27, 0.17, 14),
    joy: 0.95,
  },
  "face-3": {
    // 大笑 (hilare)
    gaze: { yaw: 4, pitch: 14, roll: 0 },
    split: 18,
    eyes: eyePair(0.34, 0.13, 20),
    joy: 1,
  },
  "face-4": {
    // 好奇 (curieux)
    gaze: { yaw: 16, pitch: -9, roll: -15 },
    split: 16.5,
    eyes: [eyeSpec(0.24, 0.46, -8), eyeSpec(0.2, 0.38, -8)],
  },
  "face-5": {
    // 兴奋 (excite)
    gaze: { yaw: 6, pitch: -14, roll: 0 },
    split: 19.5,
    eyes: eyePair(0.4, 0.56, -10),
    overrideW: 1.28,
    overrideOpen: 1.1,
  },
  "face-8": {
    // 疑惑 (mefiant)
    gaze: { yaw: 12, pitch: 6, roll: -6 },
    split: 16,
    eyes: [eyeSpec(0.21, 0.4), eyeSpec(0.22, 0.15)],
  },
  "face-9": {
    // 不解 (confus)
    gaze: { yaw: -14, pitch: 3, roll: 8 },
    split: 16.5,
    eyes: [eyeSpec(0.2, 0.44, -18), eyeSpec(0.28, 0.17, 14)],
  },
  "face-10": {
    // 害羞 (timide)
    gaze: { yaw: -19, pitch: -14, roll: -7 },
    split: 14,
    eyes: eyePair(0.17, 0.3),
  },
  "face-13": {
    // 吃惊 (effraye)
    gaze: { yaw: 2, pitch: -20, roll: 0 },
    split: 20.5,
    eyes: eyePair(0.4, 0.6),
    overrideW: 1.48,
    overrideOpen: 1.03,
    overrideRoll: -9,
    overrideY: 1,
  },
  "face-15": {
    // 困倦 (somnolent)
    gaze: { yaw: 6, pitch: -9, roll: -3 },
    split: 16,
    eyes: eyePair(0.2, 0.42, 0, 0.42),
  },
};

export interface ActivityPlaylistSpec {
  /** Whether the anodized-aluminum ultrabook stays raised during this activity's work beats. */
  readonly keepLaptopUp: boolean;
  /** First motion entered immediately when this activity begins. */
  readonly lead: PlayableMotionId;
  readonly leadDuration: number;
  /** Non-repeating shuffled rotation pool drawn from the 26 curated motions. */
  readonly rotation: readonly PlayableMotionId[];
  /** Min/max dwell duration (seconds) per beat in the rotation pool. */
  readonly dwellRange: readonly [number, number];
}

/**
 * Assistant Character Performance Playlists ("助理角色表演展示"):
 * - Whenever ANY conversation or delegated task is actively running (`thinking`, `planning`,
 *   `searching`, `browsing`, `working`, `executing`, `editing`, `creating`, `orchestrating`, `responding`),
 *   Doko keeps the anodized-aluminum ultrabook continuously open and typing (`keepLaptopUp: true`)
 *   while acting out expressive curated reactions right at the desk.
 * - Only `waiting` (attentive listening), `done` (laptop closes + celebration), `attention`,
 *   `listening` and `speaking` (on a call), and `idle` (resting performance) stow the laptop.
 */
export const CAT_ACTIVITY_PLAYLISTS: Readonly<
  Record<Exclude<AssistantWorkActivity, "idle">, ActivityPlaylistSpec>
> = {
  working: {
    keepLaptopUp: true,
    lead: "cat-work",
    leadDuration: 3.0,
    rotation: ["face-1", "face-2", "cat-work", "face-4", "face-8", "face-5", "wink", "face-3", "face-0"],
    dwellRange: [2.2, 3.6],
  },
  browsing: {
    keepLaptopUp: true,
    lead: "cat-work",
    leadDuration: 4.7,
    rotation: ["cat-work"],
    dwellRange: [4.7, 4.7],
  },
  executing: {
    keepLaptopUp: true,
    lead: "cat-work",
    leadDuration: 3.0,
    rotation: ["face-1", "face-5", "cat-work", "face-4", "face-2", "wink", "face-8"],
    dwellRange: [2.2, 3.6],
  },
  editing: {
    keepLaptopUp: true,
    lead: "cat-work",
    leadDuration: 3.0,
    rotation: ["face-1", "face-8", "cat-work", "face-4", "face-2", "wink", "face-0"],
    dwellRange: [2.2, 3.6],
  },
  creating: {
    keepLaptopUp: true,
    lead: "cat-work",
    leadDuration: 2.8,
    rotation: ["face-5", "face-2", "cat-work", "face-4", "face-3", "face-1", "wink"],
    dwellRange: [2.2, 3.6],
  },
  orchestrating: {
    keepLaptopUp: true,
    lead: "cat-work",
    leadDuration: 2.8,
    rotation: ["face-1", "face-4", "face-5", "cat-work", "face-2", "face-8", "wink", "face-3", "wide"],
    dwellRange: [2.2, 3.6],
  },
  responding: {
    keepLaptopUp: true,
    lead: "cat-work",
    leadDuration: 2.6,
    rotation: ["face-2", "face-1", "cat-work", "wink", "face-5", "face-4", "face-0"],
    dwellRange: [2.0, 3.4],
  },
  thinking: {
    keepLaptopUp: true,
    lead: "cat-work",
    leadDuration: 2.6,
    rotation: ["face-1", "face-8", "cat-work", "face-9", "face-4", "face-5", "wink", "face-2"],
    dwellRange: [2.2, 3.6],
  },
  planning: {
    keepLaptopUp: true,
    lead: "face-1",
    leadDuration: 2.4,
    rotation: ["cat-work", "face-4", "face-8", "face-1", "face-9", "face-5", "face-2"],
    dwellRange: [2.2, 3.6],
  },
  searching: {
    keepLaptopUp: true,
    lead: "wide",
    leadDuration: 2.2,
    rotation: ["face-4", "cat-work", "wide", "face-1", "face-13", "face-5", "face-2"],
    dwellRange: [2.0, 3.4],
  },
  waiting: {
    keepLaptopUp: false,
    lead: "cat-listening",
    leadDuration: 3.4,
    rotation: ["cat-listening"],
    dwellRange: [2.6, 4.0],
  },
  done: {
    keepLaptopUp: false,
    lead: "cat-finish",
    leadDuration: 2.2,
    rotation: ["done", "face-2", "face-3"],
    dwellRange: [1.6, 2.2],
  },
  attention: {
    keepLaptopUp: false,
    lead: "face-13",
    leadDuration: 2.2,
    rotation: ["face-13", "wide", "face-9", "cat-listening"],
    dwellRange: [2.0, 2.6],
  },
  // Repeats before the lean of `cat-listening` eases off at 2.6 s, so the ear stays turned.
  listening: {
    keepLaptopUp: false,
    lead: "cat-listening",
    leadDuration: 2.6,
    rotation: ["cat-listening"],
    dwellRange: [2.6, 2.6],
  },
  speaking: {
    keepLaptopUp: false,
    lead: "face-2",
    leadDuration: 2.6,
    rotation: ["face-2"],
    dwellRange: [2.6, 2.6],
  },
};

/** Ambient resting rotation for hero & right-rail idle slots (`mix-hero`). */
export const CAT_HERO_IDLE_ROTATION: readonly PlayableMotionId[] = [
  "face-0",
  "face-2",
  "face-4",
  "wink",
  "cat-listening",
  "face-3",
  "face-10",
  "face-5",
  "wide",
  "cat-hello",
  "face-15",
  "cat-sleeping",
];

/** Quieter resting rotation for compact/chat or settings preview slots (`mix-chat`). */
export const CAT_COMPACT_IDLE_ROTATION: readonly PlayableMotionId[] = [
  "face-0",
  "face-2",
  "face-4",
  "wink",
  "face-10",
  "cat-hello",
  "face-1",
  "sleeping",
];

/** Friendly click reactions drawn strictly from the 26 curated motions. */
export const CAT_CLICK_REACTIONS: readonly PlayableMotionId[] = [
  "cat-hello",
  "face-2",
  "face-3",
  "face-10",
  "face-4",
  "wink",
];

/** Keyboard typing stroke timings (seconds within 4.7s beat cycle, 0 = left paw, 1 = right paw). */
const TYPING_STROKES: readonly (readonly [number, 0 | 1])[] = [
  [0.11, 0],
  [0.295, 1],
  [0.48, 0],
  [0.605, 1],
  [0.81, 0],
  [1.18, 1],
  [1.36, 0],
  [1.5, 1],
  [1.74, 0],
  [2.4, 1],
  [2.59, 0],
  [2.805, 1],
  [2.946, 0],
  [3.1, 1],
  [3.42, 0],
  [3.69, 1],
  [3.862, 0],
  [4.09, 1],
];

function smoothstep01(x: number): number {
  const y = clamp(x, 0, 1);
  return y * y * (3 - 2 * y);
}

function easeRange(a: number, b: number, x: number): number {
  return smoothstep01((x - a) / (b - a));
}

function hitWindow(t: number, a: number, b: number, c: number, d: number): number {
  return easeRange(a, b, t) - easeRange(c, d, t);
}

function pulseWindow(t: number, a: number, b: number, c: number): number {
  return hitWindow(t, a, b, b, c);
}

function expApproach(dt: number, speed: number): number {
  return 1 - Math.exp(-speed * dt);
}

function switchDepth(beat: number, pawIndex: 0 | 1): number {
  let k = 0;
  for (let i = 0; i < TYPING_STROKES.length; i += 1) {
    const stroke = TYPING_STROKES[i]!;
    if (stroke[1] !== pawIndex) continue;
    const dt = beat - stroke[0];
    if (dt > -0.08 && dt < 0.139) {
      k = Math.max(k, easeRange(-0.073, 0, dt) * (1 - easeRange(0.018, 0.137, dt)));
    }
  }
  return k;
}

function shuffleBag(length: number, avoidFirst?: number): number[] {
  const bag = Array.from({ length }, (_, idx) => idx);
  for (let i = bag.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = bag[i]!;
    bag[i] = bag[j]!;
    bag[j] = tmp;
  }
  if (length > 1 && avoidFirst !== undefined && bag[0] === avoidFirst) {
    const swap = 1 + Math.floor(Math.random() * (length - 1));
    const tmp = bag[0]!;
    bag[0] = bag[swap]!;
    bag[swap] = tmp;
  }
  return bag;
}

export interface CatEyePose {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly x: number;
  readonly y: number;
  readonly tiltDeg: number;
  readonly w: number;
  readonly h: number;
  readonly joy: number;
  readonly alpha: number;
}

export interface CatAvatarPose {
  readonly browsing?: boolean;
  readonly time: number;
  readonly cx: number;
  readonly cy: number;
  readonly lean: number;
  readonly size: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly gx: number;
  readonly gy: number;
  readonly eyes: readonly [CatEyePose, CatEyePose];
  readonly front: boolean;
  readonly listen: number;
  readonly asleep: number;
  readonly smile: number;
  readonly doneTime: number;
  readonly beat: number;
  readonly tailState: readonly [TailStagedTriplet, TailStagedTriplet, TailStagedTriplet];
  readonly rise: number;
  readonly open: number;
  readonly hand: number;
  readonly tap: { readonly l: number; readonly r: number };
  /** How much of the right paw is at the keyboard while it does something else. All of it when not given. */
  readonly rightPaw?: number;
  readonly glow: number;
  readonly overshoot: number;
  readonly motionId: CuratedCatMotionId;
}

export interface FaceRig {
  yaw: number;
  pitch: number;
  roll: number;
  x: number;
  y: number;
  scale: number;
  openL: number;
  openR: number;
  wL: number;
  wR: number;
  tL: number;
  tR: number;
  split: number;
  joy: number;
}

export function makeNeutralRig(): FaceRig {
  return {
    yaw: 0,
    pitch: 0,
    roll: 0,
    x: 0,
    y: 0,
    scale: 1,
    openL: 1,
    openR: 1,
    wL: 1,
    wR: 1,
    tL: 0,
    tR: 0,
    split: 0,
    joy: 0,
  };
}

function buildExpressionTarget(motionId: PlayableMotionId, localT: number): FaceRig {
  const q = makeNeutralRig();
  const expr = CURATED_EXPRESSIONS[motionId];
  if (expr) {
    const fade = motionId === "face-0" ? 0.09 : 0.58;
    q.yaw = expr.gaze.yaw * fade;
    q.pitch = expr.gaze.pitch * fade * 0.6;
    q.roll = expr.overrideRoll ?? (motionId === "face-0" ? -3.2 : expr.gaze.roll * 0.7);
    q.split = clamp(expr.split - EYE_SPLIT, -3, 3);
    const left = expr.eyes[0];
    const right = expr.eyes[1];
    q.openL = expr.overrideOpen ?? clamp((left.h / EYE_H) * left.open, 0.19, 1.15);
    q.openR = expr.overrideOpen ?? clamp((right.h / EYE_H) * right.open, 0.19, 1.15);
    q.wL = expr.overrideW ?? clamp(Math.pow(left.w / EYE_W, 0.73), 0.73, 1.52);
    q.wR = expr.overrideW ?? clamp(Math.pow(right.w / EYE_W, 0.73), 0.73, 1.52);
    q.tL = left.tilt;
    q.tR = right.tilt;
    if (expr.joy !== undefined) q.joy = expr.joy;
    if (expr.overrideY !== undefined) q.y = expr.overrideY;
    return q;
  }

  switch (motionId) {
    case "cat-idle": {
      const s = localT % 8.8;
      const peek = hitWindow(s, 0.76, 0.87, 1.49, 1.65);
      const gazeLeft = hitWindow(s, 3.7, 3.78, 4.46, 4.54);
      q.yaw = 1.2 + 11 * peek - 10 * gazeLeft;
      q.pitch = 1.5 + 2.4 * peek - 1.2 * gazeLeft;
      q.roll = -2.2 + 2.1 * peek;
      return q;
    }
    case "cat-listening":
    case "listening": {
      const listen = hitWindow(localT, 0.03, 0.28, 2.6, 3.3);
      const nod = pulseWindow(localT % 2.1, 0.8, 1.0, 1.35);
      q.yaw = -3 + 3.8 * listen;
      q.pitch = 2.5 + listen - nod * 5.2;
      q.roll = 5.5 + 4.5 * listen;
      q.x = 2.0 * listen;
      q.y = -1.8 * listen + 3.2 * nod;
      q.scale = 1.015 + 0.018 * listen;
      q.openL = 1.05 + 0.04 * listen;
      q.openR = 1.06;
      q.wL = 1.02;
      q.wR = 1.02;
      return q;
    }
    case "cat-work": {
      const s = localT % 4.7;
      const lookUp = hitWindow(s, 1.77, 2.03, 2.08, 2.38);
      const scan = 8.5 + 6.5 * ((s / 1.85) % 1) + 0.9 * Math.sin(localT * 8.13);
      q.yaw = lerp(scan, 2.5, lookUp);
      q.pitch = lerp(-12.5 - 1.6 * Math.sin(localT * 4.35), 2.5, lookUp);
      q.roll = lerp(5.2 + 0.8 * Math.sin(localT * 3.5), -1.5, lookUp);
      q.openL = lerp(0.86, 1.02, lookUp);
      q.openR = lerp(0.86, 1.02, lookUp);
      q.wL = 1.03;
      q.wR = 1.03;
      return q;
    }
    case "cat-finish": {
      const smile = hitWindow(localT, 0.08, 0.3, 1.65, 2.15);
      const hop = pulseWindow(localT, 0.25, 0.5, 0.98);
      q.yaw = 1.5;
      q.pitch = 4 * smile;
      q.roll = -7.5 * smile;
      q.y = -4.2 * hop;
      q.scale = 1 + 0.028 * hop;
      q.openL = 1.02;
      q.openR = lerp(1.0, 0.14, smile);
      q.tR = 8 * smile;
      return q;
    }
    case "done": {
      const nod = pulseWindow(localT, 0.1, 0.24, 0.48);
      const up = pulseWindow(localT, 0.34, 0.58, 1.18);
      const smile = hitWindow(localT, 0.03, 0.22, 1.35, 1.85);
      q.y = nod * 5 - up * 5.2;
      q.yaw = 1.2;
      q.pitch = 2 - 5.5 * nod + 2.5 * up;
      q.roll = -2 - 3.5 * up;
      q.scale = 1 + 0.03 * up - 0.015 * nod;
      q.openL = 1 - 0.72 * smile;
      q.openR = 1 - 0.72 * smile;
      q.wL = 1 + 0.42 * smile;
      q.wR = 1 + 0.42 * smile;
      q.joy = smile;
      return q;
    }
    case "wink": {
      const w = hitWindow(localT, 0.05, 0.16, 0.72, 0.96);
      q.yaw = 3 * w;
      q.pitch = 2 * w;
      q.roll = -7.2 * w;
      q.y = -2.2 * w;
      q.scale = 1 + 0.02 * w;
      q.openL = 1.02;
      q.openR = lerp(1, 0.13, w);
      q.tR = 9 * w;
      return q;
    }
    case "wide": {
      const w = hitWindow(localT, 0.06, 0.24, 1.75, 2.25);
      q.yaw = 1.5;
      q.pitch = 3.5 * w;
      q.roll = -2.5 * w;
      q.scale = 1 + 0.035 * w;
      q.openL = 1 + 0.13 * w;
      q.openR = 1 + 0.13 * w;
      q.wL = 1 + 0.38 * w;
      q.wR = 1 + 0.38 * w;
      q.split = 2.4 * w;
      return q;
    }
    case "cat-hello": {
      const w = hitWindow(localT, 0.06, 0.18, 0.78, 1.15);
      const hop = pulseWindow(localT, 0.08, 0.28, 0.65);
      q.yaw = 2 * w;
      q.pitch = 3.2 * w;
      q.roll = -6.8 * w;
      q.y = -4.5 * hop;
      q.scale = 1 + 0.03 * hop;
      q.openL = 1.04;
      q.openR = lerp(1, 0.14, w);
      q.tR = 8 * w;
      return q;
    }
    case "cat-sleeping":
    case "sleeping": {
      const sway = Math.sin(localT * 1.45);
      q.yaw = 2.5 * sway;
      q.pitch = -5.5 + 1.2 * Math.sin(localT * 1.1);
      q.roll = -6.8 + 1.5 * sway;
      q.y = 3.5 + 1.4 * Math.sin(localT * 1.8);
      q.scale = 0.985 + 0.012 * Math.sin(localT * 1.8);
      q.openL = 0.095;
      q.openR = 0.095;
      q.wL = 1.14;
      q.wR = 1.14;
      return q;
    }
    default:
      return q;
  }
}

export function buildEyesFromRig(rig: FaceRig, lid: number, extraRightClose: number): readonly [CatEyePose, CatEyePose] {
  const poses = eyePoses({ yaw: rig.yaw, pitch: rig.pitch, roll: 0 }, 100, EYE_SPLIT + rig.split);
  const buildOne = (index: 0 | 1): CatEyePose => {
    const pose = poses[index]!;
    const rawOpen = index === 0 ? rig.openL : rig.openR;
    const rawW = index === 0 ? rig.wL : rig.wR;
    const tiltDeg = index === 0 ? rig.tL : rig.tR;
    const closeMult = index === 1 ? 1 - extraRightClose : 1;
    const effectiveOpen = clamp(rawOpen * lid * closeMult, 0.075, 1.15);
    const w = 18.6 * rawW + Math.max(0, (1 - effectiveOpen) * 6);
    const h = Math.max(3.9, 41.0 * effectiveOpen);
    return {
      a: pose.a,
      b: pose.b,
      c: pose.c,
      d: pose.d,
      x: pose.x,
      y: pose.y,
      tiltDeg,
      w,
      h,
      joy: clamp(rig.joy, 0, 1),
      alpha: pose.depth > 0 ? 1 : 0,
    };
  };
  return [buildOne(0), buildOne(1)];
}

/** Resting frame. In the browser scene the right paw rests on the mouse. */
export function sampleStaticCatPose(opts: {
  readonly frontFacing?: boolean;
  readonly browsing?: boolean;
} = {}): CatAvatarPose {
  const frontFacing = opts.frontFacing ?? true;
  const rig = makeNeutralRig();
  if (!frontFacing) {
    rig.yaw = 4.2;
    rig.pitch = 2.6;
    rig.roll = -3.0;
  }
  const eyes = buildEyesFromRig(rig, 1, 0);
  const zeroTriplet: TailStagedTriplet = [0, 0, 0];
  return {
    time: 0,
    cx: 0,
    cy: 0,
    lean: frontFacing ? 0 : rig.roll * DEG,
    size: 1,
    scaleX: 1,
    scaleY: 1,
    gx: (eyes[0].x + eyes[1].x) * 0.005,
    gy: (eyes[0].y + eyes[1].y) * 0.005,
    eyes,
    front: frontFacing,
    listen: 0,
    asleep: 0,
    smile: 0,
    doneTime: 10,
    browsing: opts.browsing,
    beat: opts.browsing ? 2.4 : 0,
    tailState: [zeroTriplet, zeroTriplet, zeroTriplet],
    rise: 0,
    open: 0,
    hand: 0,
    tap: { l: 0, r: 0 },
    glow: 0,
    overshoot: 0,
    motionId: "cat-idle",
  };
}

function mapExplicitStateToMotion(state: AssistantAvatarStateId): PlayableMotionId {
  switch (state) {
    case "wink":
      return "wink";
    case "wide":
      return "wide";
    case "done":
      return "done";
    case "listening":
      return "listening";
    case "sleeping":
      return "sleeping";
    case "thinking":
      return "cat-work";
    case "alert":
    case "exclaim":
    case "notify":
      return "face-13";
    case "sad":
      return "face-10";
    default:
      return "cat-idle";
  }
}

export interface CatDirectorConfig {
  readonly activity?: AssistantWorkActivity;
  readonly state?: AssistantAvatarStateId;
  readonly ambientCycle?: AssistantAvatarAmbientCycleMode | false;
  readonly idleMischief?: boolean;
  readonly cycleSeed?: string;
}

function typingTempoForMotion(motion: PlayableMotionId): number {
  switch (motion) {
    case "face-5":
    case "face-3":
      return 1.22;
    case "cat-work":
    case "face-1":
      return 1.06;
    case "face-2":
    case "wink":
    case "face-0":
    case "cat-hello":
      return 0.95;
    case "face-4":
    case "wide":
    case "face-13":
      return 0.74;
    case "face-8":
    case "face-9":
      return 0.56;
    default:
      return 0.9;
  }
}

function deskGazeBiasForMotion(motion: PlayableMotionId): number {
  switch (motion) {
    case "cat-work":
      return 0.88;
    case "face-1":
    case "face-0":
      return 0.52;
    default:
      // Expressive beats (smile, laugh, curious, puzzled, surprised, excited, wink, wide)
      // lift gently out of the keyboard so the expression reads unmistakably while paws keep typing.
      return 0.2;
  }
}

/**
 * Continuous spring-physics director driving Doko's British Shorthair head,
 * 18-bone short tail, anodized-aluminum ultrabook, and state-driven rotation
 * strictly across the 26 curated motions.
 */
export class CatAvatarDirector {
  private time = 0;
  private activity: AssistantWorkActivity = "idle";
  private explicitState: AssistantAvatarStateId = "idle";
  private ambientCycle: AssistantAvatarAmbientCycleMode | false = false;
  private idleMischief = false;
  private readonly seedFrac: number;

  private activeMotion: PlayableMotionId = "cat-idle";
  private motionStartTime = 0;
  private nextRotateAt = 0;
  private restingIdle = true;
  private activityBag: number[] = [];
  private activityLastIdx: number | undefined;
  private ambientBag: number[] = [];
  private ambientLastIdx: number | undefined;
  private attentionResting = false;
  private doneStage: "finish" | "celebrate" | "settled" = "settled";

  // Interactive reaction & micro-bounce state
  private reactionUntil = 0;
  private reactionCursor = 0;
  private bounceY = 0;
  private bounceVel = 0;
  private manualBlinkAt = -10;
  private manualWinkAt = -10;

  // Laptop kinematics (0 = stowed, 1 = open & typing)
  private laptopProgress = 0;
  private typingClock = 0;
  private typingTempo = 1;
  private take = 0;
  private finishMark = false;
  private doneFlickAt = -10;

  // Tail secondary motion weights [listen, asleep, smile]
  private listenWeight = 0;
  private asleepWeight = 0;
  private smileWeight = 0;
  private baseTail: [number, number, number] = [0, 0, 0];
  private midTail: [number, number, number] = [0, 0, 0];
  private tipTail: [number, number, number] = [0, 0, 0];

  // Pointer gaze
  private pointerActive = false;
  private pointerX = 0;
  private pointerY = 0;
  private pointerMix = 0;

  // Spring-damped facial & head rig
  private rig: FaceRig = makeNeutralRig();
  private rigVel: Record<"roll" | "x" | "y" | "scale", number> = {
    roll: 0,
    x: 0,
    y: 0,
    scale: 0,
  };
  private headLean = 0;

  constructor(config: CatDirectorConfig = {}) {
    this.seedFrac = hashCycleSeed(config.cycleSeed);
    this.configure(config, true);
  }

  /** Update mode/activity without resetting smooth spring continuity or laptop transition. */
  configure(config: CatDirectorConfig, initial = false): void {
    const nextActivity: AssistantWorkActivity = config.activity ?? "idle";
    const nextState: AssistantAvatarStateId = config.state ?? "idle";
    const nextAmbient: AssistantAvatarAmbientCycleMode | false = config.ambientCycle ?? false;
    const nextMischief = Boolean(config.idleMischief);

    const prevActivity = this.activity;
    const activityChanged = initial || nextActivity !== prevActivity;
    const stateChanged = initial || nextState !== this.explicitState;
    const ambientChanged = initial || nextAmbient !== this.ambientCycle || nextMischief !== this.idleMischief;

    this.activity = nextActivity;
    this.explicitState = nextState;
    this.ambientCycle = nextAmbient;
    this.idleMischief = nextMischief;

    if (!activityChanged && !stateChanged && !ambientChanged) return;

    this.reactionUntil = 0;
    if (nextActivity !== "idle") {
      const playlist = CAT_ACTIVITY_PLAYLISTS[nextActivity];
      const prevWasDesk =
        !initial &&
        prevActivity !== "idle" &&
        CAT_ACTIVITY_PLAYLISTS[prevActivity].keepLaptopUp;
      const stayingAtDesk = prevWasDesk && playlist.keepLaptopUp && this.laptopProgress > 0.5;

      this.activityBag = [];
      this.activityLastIdx = playlist.rotation.indexOf(this.activeMotion);
      this.attentionResting = false;
      this.doneStage = nextActivity === "done" ? "finish" : "settled";
      this.finishMark = false;

      if (stayingAtDesk) {
        // Already actively typing at the desk: preserve smooth expression continuity across rapid
        // tool/phase switches (thinking -> searching -> editing -> responding) instead of resetting
        // back to `cat-work` every switch.
        if (playlist.lead !== "cat-work" && playlist.lead !== this.activeMotion) {
          this.nextRotateAt = Math.min(this.nextRotateAt, this.time + 0.9);
        } else {
          this.nextRotateAt = Math.min(this.nextRotateAt, this.time + 2.4);
        }
        return;
      }

      this.activityLastIdx = playlist.rotation.indexOf(playlist.lead);
      this.enterMotion(playlist.lead, playlist.leadDuration);
      if (playlist.lead === "cat-work") {
        this.manualBlinkAt = this.time;
      }
      return;
    }

    if (nextState !== "idle") {
      this.enterMotion(mapExplicitStateToMotion(nextState), 9999);
      return;
    }

    // Idle with ambient or mischief rotation
    this.restingIdle = true;
    this.enterMotion("cat-idle", this.nextIdleRestDuration(initial));
  }

  private nextIdleRestDuration(initial: boolean): number {
    if (this.ambientCycle === "hero") {
      return initial ? 1.8 + this.seedFrac * 1.1 : 2.6 + Math.random() * 2.2;
    }
    if (this.ambientCycle === "chat-latest") {
      return initial ? 2.2 + this.seedFrac * 1.4 : 3.2 + Math.random() * 2.4;
    }
    if (this.ambientCycle === "chat-history") {
      return initial ? 3.0 + this.seedFrac * 6.0 : 6.0 + Math.random() * 5.0;
    }
    if (this.idleMischief) {
      return initial ? 2.4 + this.seedFrac * 1.2 : 4.2 + Math.random() * 3.8;
    }
    return 9999;
  }

  private enterMotion(motion: PlayableMotionId, duration: number): void {
    const prev = this.activeMotion;
    this.activeMotion = motion;
    this.motionStartTime = this.time;
    this.nextRotateAt = this.time + duration;
    if (motion === "cat-hello" || motion === "cat-finish" || motion === "done") {
      this.doneFlickAt = this.time;
    }
    if (prev !== motion && this.laptopProgress > 0.5) {
      // Subtle desk micro-acting cues so expression transitions feel alive while typing
      if (motion === "face-5") this.triggerBounce(0.22);
      else if (motion === "face-13") this.triggerBounce(0.26);
      else if (motion === "face-2" || motion === "face-3") {
        this.doneFlickAt = this.time;
        this.triggerBounce(0.16);
      } else if (motion === "face-4" || motion === "face-8" || motion === "face-9") {
        this.triggerBlink();
      }
    }
  }

  setPointerTarget(nx: number, ny: number, active: boolean): void {
    this.pointerActive = active;
    if (active) {
      this.pointerX = clamp(nx, -1, 1);
      this.pointerY = clamp(ny, -1, 1);
    }
  }

  triggerBounce(strength = 0.42): void {
    this.bounceVel = clamp(this.bounceVel - 140 * clamp(strength, 0.1, 1), -170, 140);
  }

  triggerBlink(): void {
    this.manualBlinkAt = this.time;
  }

  triggerColorSwitch(): void {
    this.triggerBounce(0.5);
    this.triggerBlink();
  }

  triggerHoverIntro(): void {
    this.triggerBlink();
    this.triggerBounce(0.36);
  }

  triggerClickReaction(): void {
    const reaction = CAT_CLICK_REACTIONS[this.reactionCursor % CAT_CLICK_REACTIONS.length]!;
    this.reactionCursor += 1;
    this.enterMotion(reaction, reaction === "cat-hello" ? 1.55 : 1.9);
    this.reactionUntil = this.time + (reaction === "cat-hello" ? 1.55 : 1.9);
    this.doneFlickAt = this.time;
    this.triggerBounce(this.isLaptopDesired() ? 0.22 : 0.44);
    if (reaction === "cat-hello" || reaction === "wink") {
      this.manualWinkAt = this.time;
    }
  }

  private isLaptopDesired(): boolean {
    if (this.reactionUntil > this.time) {
      // Keep laptop up if actively working so clicking doesn't drop the desk mid-task
      return this.activity !== "idle" && CAT_ACTIVITY_PLAYLISTS[this.activity].keepLaptopUp;
    }
    if (this.activeMotion === "cat-work") return true;
    if (this.activity !== "idle" && CAT_ACTIVITY_PLAYLISTS[this.activity].keepLaptopUp) {
      return true;
    }
    return false;
  }

  private advanceScheduler(): void {
    // 1. Finish click reaction and resume current activity/idle loop
    if (this.reactionUntil > 0 && this.time >= this.reactionUntil) {
      this.reactionUntil = 0;
      if (this.activity !== "idle") {
        const playlist = CAT_ACTIVITY_PLAYLISTS[this.activity];
        this.enterMotion(playlist.lead, playlist.leadDuration);
      } else if (this.explicitState !== "idle") {
        this.enterMotion(mapExplicitStateToMotion(this.explicitState), 9999);
      } else {
        this.restingIdle = true;
        this.enterMotion("cat-idle", this.nextIdleRestDuration(false));
      }
      return;
    }

    if (this.reactionUntil > this.time || this.time < this.nextRotateAt) return;

    // 2. Active semantic work activity rotation
    if (this.activity !== "idle") {
      const playlist = CAT_ACTIVITY_PLAYLISTS[this.activity];
      if (this.activity === "done") {
        if (this.doneStage === "finish") {
          this.doneStage = "celebrate";
          const next = playlist.rotation[Math.floor(Math.random() * playlist.rotation.length)]!;
          this.enterMotion(next, 1.85);
        } else {
          this.doneStage = "settled";
          this.enterMotion("cat-idle", 9999);
        }
        return;
      }

      if (this.activity === "attention") {
        if (!this.attentionResting) {
          this.attentionResting = true;
          this.enterMotion("cat-idle", 5.5 + Math.random() * 3.5);
        } else {
          this.attentionResting = false;
          const cue = playlist.rotation[Math.floor(Math.random() * playlist.rotation.length)]!;
          this.enterMotion(cue, 2.2);
        }
        return;
      }

      if (this.activityBag.length === 0) {
        this.activityBag = shuffleBag(playlist.rotation.length, this.activityLastIdx);
      }
      const nextIdx = this.activityBag.pop()!;
      this.activityLastIdx = nextIdx;
      const nextMotion = playlist.rotation[nextIdx]!;
      const [minD, maxD] = playlist.dwellRange;
      const dur =
        nextMotion === "cat-work"
          ? maxD + 0.6
          : minD + Math.random() * (maxD - minD);
      this.enterMotion(nextMotion, dur);
      return;
    }

    // 3. Idle ambient / mischief rotation strictly from curated motions
    if (this.explicitState === "idle" && (this.ambientCycle || this.idleMischief)) {
      if (this.restingIdle) {
        const pool =
          this.ambientCycle === "hero" ? CAT_HERO_IDLE_ROTATION : CAT_COMPACT_IDLE_ROTATION;
        if (this.ambientBag.length === 0) {
          this.ambientBag = shuffleBag(pool.length, this.ambientLastIdx);
        }
        const nextIdx = this.ambientBag.pop()!;
        this.ambientLastIdx = nextIdx;
        const beat = pool[nextIdx]!;
        this.restingIdle = false;
        const duration =
          beat === "cat-sleeping" || beat === "sleeping"
            ? 4.4
            : beat === "cat-listening"
              ? 3.2
              : beat === "cat-hello" || beat === "wink"
                ? 1.75
                : 2.6 + Math.random() * 1.1;
        this.enterMotion(beat, duration);
        if (beat === "cat-hello") {
          this.triggerBounce(0.32);
        }
      } else {
        this.restingIdle = true;
        this.enterMotion("cat-idle", this.nextIdleRestDuration(false));
      }
    }
  }

  private stepSpring(key: "roll" | "x" | "y" | "scale", target: number, dt: number, omega: number, zeta: number): void {
    let v = this.rigVel[key];
    let x = this.rig[key];
    const substeps = Math.max(1, Math.ceil(dt * 90));
    const h = dt / substeps;
    for (let i = 0; i < substeps; i += 1) {
      v += h * (omega * omega * (target - x) - 2 * zeta * omega * v);
      x += h * v;
    }
    this.rigVel[key] = v;
    this.rig[key] = x;
  }

  step(dtRaw: number): void {
    const dt = clamp(dtRaw, 0, 0.06);
    if (dt <= 0) return;

    this.time += dt;
    this.advanceScheduler();

    // Laptop open / close envelope with expression-modulated typing cadence
    const prevProgress = this.laptopProgress;
    const laptopDesired = this.isLaptopDesired();
    this.laptopProgress = clamp(
      this.laptopProgress + dt * (laptopDesired ? 1 / 0.805 : -1 / 0.726),
      0,
      1,
    );
    const readyToType = laptopDesired && this.laptopProgress > 0.94;
    this.typingTempo = lerp(
      this.typingTempo,
      typingTempoForMotion(this.activeMotion),
      expApproach(dt, 4.5),
    );
    if (laptopDesired && this.laptopProgress > 0.905) {
      this.typingClock += dt * this.typingTempo;
    } else if (!laptopDesired && prevProgress > 0 && this.laptopProgress === 0) {
      this.typingClock = 0;
    }
    this.take = lerp(this.take, readyToType ? 1 : 0, expApproach(dt, 26));

    // Celebratory bounce right as laptop finishes closing in `cat-finish`
    const finishingClose = this.activeMotion === "cat-finish" && this.laptopProgress < 0.3;
    if (finishingClose && !this.finishMark) {
      this.finishMark = true;
      this.doneFlickAt = this.time;
      this.triggerBounce(0.46);
    }

    // Bounce spring
    const bounceSub = Math.max(1, Math.ceil(dt * 90));
    const bh = dt / bounceSub;
    for (let i = 0; i < bounceSub; i += 1) {
      this.bounceVel += bh * (-210 * this.bounceY - 17 * this.bounceVel);
      this.bounceY += bh * this.bounceVel;
    }

    // Tail emotion weights & staged base -> mid -> tip inertia (also layered subtly during desk work)
    const isListening = this.activeMotion === "cat-listening" || this.activeMotion === "listening";
    const isAlertAtDesk =
      this.laptopProgress >= 0.36 &&
      (this.activeMotion === "face-4" || this.activeMotion === "wide" || this.activeMotion === "face-13");
    const isSleeping = this.activeMotion === "cat-sleeping" || this.activeMotion === "sleeping";
    const isJoyful =
      finishingClose ||
      this.activeMotion === "done" ||
      this.activeMotion === "cat-hello" ||
      this.activeMotion === "face-2" ||
      this.activeMotion === "face-3" ||
      (this.laptopProgress >= 0.36 && (this.activeMotion === "face-5" || this.activeMotion === "wink"));

    const listenTarget = isListening && this.laptopProgress < 0.36 ? 1 : isAlertAtDesk ? 0.42 : 0;
    const smileTarget = isJoyful ? (this.laptopProgress >= 0.36 ? 0.52 : 1) : 0;
    this.listenWeight = lerp(this.listenWeight, listenTarget, expApproach(dt, 8.6));
    this.asleepWeight = lerp(this.asleepWeight, isSleeping && this.laptopProgress < 0.36 ? 1 : 0, expApproach(dt, 5.5));
    this.smileWeight = lerp(this.smileWeight, smileTarget, expApproach(dt, 8.5));

    const followTripletInPlace = (
      cur: [number, number, number],
      n0: number,
      n1: number,
      n2: number,
      speed: number,
    ): void => {
      const k = expApproach(dt, speed);
      cur[0] = lerp(cur[0], n0, k);
      cur[1] = lerp(cur[1], n1, k);
      cur[2] = lerp(cur[2], n2, k);
    };
    followTripletInPlace(this.baseTail, this.listenWeight, this.asleepWeight, this.smileWeight, 11);
    followTripletInPlace(this.midTail, this.baseTail[0], this.baseTail[1], this.baseTail[2], 16);
    followTripletInPlace(this.tipTail, this.midTail[0], this.midTail[1], this.midTail[2], 14);

    // Facial & head rig target for the active curated motion
    const localT = Math.max(0, this.time - this.motionStartTime);
    const target = buildExpressionTarget(this.activeMotion, localT);

    const wanderWeight =
      this.laptopProgress > 0.5 ? 0.16 : isSleeping ? 0.08 : 0.48;
    const live = liveliness(this.time, { wander: wanderWeight });

    // Smooth pointer gaze blending
    this.pointerMix = lerp(
      this.pointerMix,
      this.pointerActive && !isSleeping ? 1 : 0,
      expApproach(dt, this.pointerActive ? 14 : 6),
    );
    const ptrYaw = this.pointerX * YAW_MAX * 0.42;
    const ptrPitch = (REST_PITCH - this.pointerY * PITCH_MAX) * 0.34;
    const ptrAuthority =
      this.pointerMix *
      (this.laptopProgress > 0.45 ? 0.38 : this.activeMotion === "done" || this.activeMotion === "cat-finish" ? 0.35 : 0.92);

    // While laptop is raised, smoothly blend between keyboard scanning (`cat-work`) and clear expressive acting beats
    const laptopBias = easeRange(0.35, 0.95, this.laptopProgress) * deskGazeBiasForMotion(this.activeMotion);
    const beat = this.typingClock % 4.7;
    const lookUp = readyToType ? hitWindow(beat, 1.77, 2.03, 2.08, 2.38) : 0;
    const typingYaw = 7.5 + 5.8 * ((beat / 1.85) % 1) + 0.8 * Math.sin(this.time * 8.13);
    const typingPitch = -11.2 - 1.5 * Math.sin(this.time * 4.35 - 0.3);

    const desiredYaw = clamp(
      lerp(
        lerp(target.yaw + live.dYaw, lerp(typingYaw, 2.2, lookUp), laptopBias),
        ptrYaw,
        ptrAuthority,
      ),
      -18,
      18,
    );
    const desiredPitch = clamp(
      lerp(
        lerp(target.pitch + live.dPitch * 0.6, lerp(typingPitch, 2.5, lookUp), laptopBias),
        ptrPitch,
        ptrAuthority,
      ),
      -15,
      11,
    );
    const desiredRoll =
      target.roll +
      live.dRoll * (1 - ptrAuthority) * 0.7 +
      ptrYaw * 0.14 * ptrAuthority;
    const desiredX = target.x + desiredYaw * 0.14 + live.driftX * 130;
    const desiredY = target.y + live.driftY * 110 - desiredPitch * 0.18;
    const desiredScale = target.scale * live.breath;

    const kGaze = expApproach(dt, 20);
    const kEye = expApproach(dt, 18);
    this.rig.yaw = lerp(this.rig.yaw, desiredYaw, kGaze);
    this.rig.pitch = lerp(this.rig.pitch, desiredPitch, kGaze);
    this.rig.openL = lerp(this.rig.openL, target.openL, kEye);
    this.rig.openR = lerp(this.rig.openR, target.openR, kEye);
    this.rig.wL = lerp(this.rig.wL, target.wL, kEye);
    this.rig.wR = lerp(this.rig.wR, target.wR, kEye);
    this.rig.tL = lerp(this.rig.tL, target.tL, kEye);
    this.rig.tR = lerp(this.rig.tR, target.tR, kEye);
    this.rig.split = lerp(this.rig.split, target.split, kEye);
    this.rig.joy = lerp(this.rig.joy, target.joy, kEye);

    this.stepSpring("roll", desiredRoll, dt, 15, 0.76);
    this.stepSpring("x", desiredX, dt, 18, 0.76);
    this.stepSpring("y", desiredY, dt, 18, 0.76);
    this.stepSpring("scale", desiredScale, dt, 18, 0.76);

    const hLaptop = easeRange(0, 0.7, this.laptopProgress);
    const restLean = 0.024 + 0.022 * Math.sin(this.time * 1.48) - 0.08 * this.listenWeight - 0.14 * this.smileWeight - 0.1 * this.asleepWeight;
    const workLean = 0.095 + 0.015 * Math.sin(this.typingClock * 3.5) - 0.055 * lookUp;
    const targetLean = lerp(restLean, workLean, hLaptop) + this.rig.roll * DEG * 0.72;
    this.headLean = lerp(this.headLean, targetLean, expApproach(dt, 10));
  }

  /**
   * Seconds in which a resting cat neither blinks nor turns to another motion by itself.
   * 0 while a blink, a wink or a bounce is still being played. A picture that does not
   * show the blinks need not wait for them.
   */
  quietFor(showsBlinks = true): number {
    if (
      (showsBlinks && this.time - this.manualBlinkAt < 0.16) ||
      this.time - this.manualWinkAt < 0.34 ||
      Math.abs(this.bounceY) > 0.01 ||
      Math.abs(this.bounceVel) > 0.1
    ) {
      return 0;
    }
    return Math.max(0, Math.min(this.nextRotateAt - this.time, showsBlinks ? untilBlink(this.time) : Infinity));
  }

  sample(opts?: { readonly forceEyesOpen?: boolean }): CatAvatarPose {
    const headShift = easeRange(0.012, 0.7, this.laptopProgress);
    const rise = easeRange(0.079, 0.663, this.laptopProgress);
    const open = easeRange(0.222, 0.947, this.laptopProgress);
    const hand = easeRange(0.72, 0.97, this.laptopProgress);
    const browsing = this.activity === "browsing";
    const beat = (browsing ? this.time : this.typingClock) % 4.7;
    const take = browsing ? 1 : this.take;
    const tap = {
      l: switchDepth(beat, 0) * take,
      r: switchDepth(beat, 1) * take,
    };

    const live = liveliness(this.time, { wander: 0, blink: true, float: false });
    const manualBlink = 1 - pulseWindow(this.time - this.manualBlinkAt, 0, 0.064, 0.16);
    const manualWink = hitWindow(this.time - this.manualWinkAt, 0.02, 0.09, 0.18, 0.34);
    const isSleeping = this.activeMotion === "cat-sleeping" || this.activeMotion === "sleeping";
    const lid =
      isSleeping || opts?.forceEyesOpen
        ? 1
        : blinkScale(Math.min(live.lid, manualBlink));
    const eyes = buildEyesFromRig(this.rig, lid, manualWink * 0.88);

    const bob = 2.0 * Math.sin((this.time * TAU) / 4 + 0.3) + 0.25 * Math.sin((this.time * TAU) / 1.5);
    const nod =
      this.listenWeight * (0.8 + 2.4 * Math.sin((this.time - this.motionStartTime) * 5.2)) +
      0.66 * (tap.l + tap.r);

    const bounceRatio = clamp(this.bounceY / 28, -0.35, 0.35);
    const scaleX = 1 + bounceRatio * 0.12;
    const scaleY = 1 - bounceRatio * 0.14;

    return {
      browsing,
      time: this.time,
      cx: 1.0 * Math.sin((this.time * TAU) / 6) + this.rig.x * (1 - 0.6 * headShift) - 10.75 * headShift,
      cy: -1.8 + bob + nod + this.rig.y * (1 - 0.55 * headShift) + this.bounceY - 20.4 * headShift + 3.2 * this.asleepWeight,
      lean: this.headLean,
      size: (0.988 + 0.015 * this.listenWeight - 0.045 * headShift - 0.012 * this.asleepWeight) * this.rig.scale,
      scaleX,
      scaleY,
      gx: (eyes[0].x + eyes[1].x) * 0.005,
      gy: (eyes[0].y + eyes[1].y) * 0.005,
      eyes,
      front: false,
      listen: this.listenWeight,
      asleep: this.asleepWeight,
      smile: this.smileWeight,
      doneTime: this.time - this.doneFlickAt,
      beat,
      tailState: [this.baseTail, this.midTail, this.tipTail],
      rise,
      open,
      hand,
      tap,
      glow: easeRange(0.28, 0.98, open) * (0.88 + 0.08 * (tap.r + tap.l)),
      overshoot: Math.sin(easeRange(0.72, 1, this.laptopProgress) * Math.PI),
      motionId: this.activeMotion,
    };
  }
}
