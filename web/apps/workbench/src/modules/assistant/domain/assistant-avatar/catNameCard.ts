import { buildEyesFromRig, makeNeutralRig, type CatAvatarPose, type CatEyePose } from "./catChoreography";
import {
  LAPTOP_LO,
  LAPTOP_PAW_SHADOW,
  WHITE_HEX,
  applyStops,
  drawPaw,
  drawSoftGlow,
  easeRange,
  getHeadPath,
  type CatSkinPalette,
} from "./catRenderer";
import { DEG, lerp } from "./math";

const TAKE_OUT_MS = 620;
const PUT_AWAY_MS = 420;
/** How far out the card is when doko starts to nod and wink with it. */
const GREET_FROM = 0.82;
const GREET_MS = 750;
const FIRST_BLINK_MS = 2200;
const BLINK_EVERY_MS = 4300;
const BLINK_MS = 180;

const W = 118;
const H = 78;
const R = 12;
const PHOTO_W = 68;

const PAPER = ["#ffffff", "#f1f4fb", "#dbe3f1"];
const PAPER_EDGE = "#8f9db8";
const PHOTO_LIGHT = "#cbd8ee";
const PHOTO_DARK = "#34405c";
const LINES = "#8494b2";
const GLINT = ["#ffffff00", "#ffffffc0", "#ffffff00"];

export interface CatNameCard {
  /** Takes the card out or puts it away, from wherever it is now. Returns how many milliseconds that takes. */
  show(on: boolean): number;
  /**
   * Turns doko to the card and the user. `still` shows the card fully out or not at all, for an avatar that does not move.
   * Without `mayBlink` the eyes are open, for a frame that may stay up.
   */
  pose(pose: CatAvatarPose, still: boolean, mayBlink: boolean): CatAvatarPose;
  /** Draws the card, in the space of the scene, where the last `pose` holds it. Called before and after the head. */
  draw(c: CanvasRenderingContext2D, skin: CatSkinPalette, behindHead: boolean): void;
  /** How fast the rest of doko moves: 1 as usual, down to 0 once the card is held out. */
  pace(): number;
}

function bump(t: number, a: number, b: number, c: number, d: number): number {
  return easeRange(a, b, t) - easeRange(c, d, t);
}

function plate(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number | number[], fill: string | CanvasGradient): void {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
}

function drawHead(c: CanvasRenderingContext2D, x: number, scale: number, fill: string | CanvasGradient, eyes?: string): void {
  c.save();
  c.translate(x, 1);
  c.scale(scale, scale);
  c.fillStyle = fill;
  c.fill(getHeadPath());
  if (eyes) for (const side of [-1, 1]) plate(c, side * 27 - 11, -24, 22, 48, 11, eyes);
  c.restore();
}

/** `glint` runs from 0 to 1 as the light passes over the front. */
function drawFront(c: CanvasRenderingContext2D, skin: CatSkinPalette, glint: number): void {
  plate(c, -W / 2, -H / 2, W, H, R, applyStops(c.createLinearGradient(-W / 2, -H / 2, W / 2, H / 2), PAPER));
  // A white doko needs a dark photo, every other one a light photo.
  plate(c, -W / 2, -H / 2, PHOTO_W, H, [R, 0, 0, R], skin.eyeColor === WHITE_HEX ? PHOTO_LIGHT : PHOTO_DARK);
  drawHead(c, (PHOTO_W - W) / 2, 0.27, applyStops(c.createRadialGradient(0, 0, 0, 0, 0, 111), skin.headStops), skin.eyeColor);
  plate(c, 17, -17, 32, 9, 4.5, LINES);
  plate(c, 17, 0, 32, 7, 3.5, PAPER_EDGE);
  plate(c, 17, 14, 20, 7, 3.5, PAPER_EDGE);
  if (glint <= 0 || glint >= 1) return;
  const x = lerp(-100, 100, glint);
  plate(c, -W / 2, -H / 2, W, H, R, applyStops(c.createLinearGradient(x - 24, 0, x + 24, 10), GLINT));
}

function drawBack(c: CanvasRenderingContext2D, skin: CatSkinPalette): void {
  plate(c, -W / 2, -H / 2, W, H, R, applyStops(c.createLinearGradient(W / 2, H / 2, -W / 2, -H / 2), skin.headStops));
  drawHead(c, 0, 0.26, skin.eyeColor);
}

/** The name card doko holds out while the user points at the button that opens its settings. */
export function createCatNameCard(): CatNameCard {
  let shown = false;
  let at = 0;
  // From 0, away, to 1, held out. Turning around halfway goes on from there.
  let out = 0;
  // The nod and the wink play once, stop where they are when the card goes, and start over with the next one.
  let greeted = 0;
  let held = 0;
  let last: CatAvatarPose | undefined;

  const advance = () => {
    const now = performance.now();
    const elapsed = now - at;
    at = now;
    if (!shown) {
      out = Math.max(0, out - elapsed / PUT_AWAY_MS);
      held = 0;
      if (out === 0) greeted = 0;
      return;
    }
    const greeting = greeted + Math.max(0, elapsed - Math.max(0, GREET_FROM - out) * TAKE_OUT_MS);
    out = Math.min(1, out + elapsed / TAKE_OUT_MS);
    greeted = Math.min(GREET_MS, greeting);
    held += greeting - greeted;
  };

  return {
    show(on) {
      advance();
      shown = on;
      if (!on) return out * PUT_AWAY_MS;
      return Math.max((1 - out) * TAKE_OUT_MS, Math.max(0, GREET_FROM - out) * TAKE_OUT_MS + GREET_MS - greeted);
    },
    pose(pose, still, mayBlink) {
      advance();
      if (still) {
        out = Number(shown);
        greeted = shown ? GREET_MS : 0;
      }
      last = pose;
      if (out === 0) return pose;
      const t = greeted / 1000;
      const turned = easeRange(0.05, 0.75, out);
      const toUser = easeRange(0.6, 0.95, out);
      const wink = bump(t, 0.18, 0.28, 0.46, 0.6);
      const lid = !mayBlink || held < FIRST_BLINK_MS ? 1 : Math.min(1, Math.abs(((held - FIRST_BLINK_MS) % BLINK_EVERY_MS) / (BLINK_MS / 2) - 1));
      const target = buildEyesFromRig(
        {
          ...makeNeutralRig(),
          yaw: lerp(15, 3, toUser),
          pitch: lerp(-3, 3, toUser),
          openL: 1.04,
          openR: lerp(1.04, 0.13, wink),
          wL: 1.04,
          wR: 1.04,
          tR: 7 * wink,
        },
        Math.max(0.1, lid),
        0,
      );
      const eye = (index: 0 | 1): CatEyePose => {
        const from = pose.eyes[index];
        const to = target[index];
        const mix = (key: keyof CatEyePose) => lerp(from[key], to[key], turned);
        return {
          a: mix("a"), b: mix("b"), c: mix("c"), d: mix("d"), x: mix("x"), y: mix("y"),
          tiltDeg: mix("tiltDeg"), w: mix("w"), h: mix("h"), joy: mix("joy"), alpha: mix("alpha"),
        };
      };
      const eyes = [eye(0), eye(1)] as const;
      const typing = 1 - easeRange(0, 0.3, out);
      last = {
        ...pose,
        eyes,
        gx: (eyes[0].x + eyes[1].x) * 0.005,
        gy: (eyes[0].y + eyes[1].y) * 0.005,
        lean: lerp(pose.lean, lerp(6, -5, toUser) * DEG, turned),
        cy: pose.cy - 3 * bump(t, 0.02, 0.2, 0.3, 0.55),
        tap: { l: pose.tap.l * typing, r: pose.tap.r * typing },
        rightPaw: 1 - easeRange(0, 0.22, out),
      };
      return last;
    },
    draw(c, skin, behindHead) {
      if (!last || out === 0) return;
      const flip = (1 - easeRange(0.42, 1, out)) * Math.PI;
      const front = Math.cos(flip) >= 0;
      // It comes from behind the laptop. Without one it comes from behind doko's back, and passes to the front edge-on.
      const desk = last.browsing ? 0 : last.rise;
      if (behindHead !== (!front && desk < 0.5 && !last.browsing)) return;
      const up = easeRange(0, 0.62, out);
      const t = greeted / 1000;
      const nod = bump(t, 0.02, 0.2, 0.3, 0.55);
      const size = lerp(0.5, 1, easeRange(0, 0.8, up)) * (1 + 0.05 * nod);
      c.save();
      c.globalAlpha *= easeRange(0, 0.25, up);
      c.translate(
        lerp(lerp(44, 74, desk), lerp(132, 138, desk), up),
        lerp(lerp(40, 74, desk), lerp(22, 2, desk), up) + last.cy * 0.5 - 4 * nod,
      );
      c.rotate(lerp(-0.35, 0.1, up) - 0.05 * nod);
      c.scale(size, size);
      drawSoftGlow(c, 2, 8, 74, 52, LAPTOP_LO, 0.34 * Math.abs(Math.cos(flip)));
      c.save();
      c.transform((front ? 1 : -1) * Math.max(0.05, Math.abs(Math.cos(flip))), 0.16 * Math.sin(flip), 0, 1, 0, 0);
      plate(c, -W / 2 - 1.5, -H / 2 - 1.5, W + 3, H + 6, R + 1.5, PAPER_EDGE);
      if (front) drawFront(c, skin, easeRange(0.05, 0.6, t));
      else drawBack(c, skin);
      c.restore();
      drawSoftGlow(c, -20, H / 2 - 2, 20, 15, LAPTOP_PAW_SHADOW, 0.4);
      c.translate(-20, H / 2 + 4);
      drawPaw(c, 172 * DEG, 0, skin);
      c.restore();
    },
    pace() {
      const pace = Math.exp(-held / 200);
      return pace < 0.02 ? 0 : pace;
    },
  };
}
