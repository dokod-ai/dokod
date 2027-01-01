import { CatAvatarDirector, type CatAvatarPose } from "./catChoreography";
import { easeRange } from "./catRenderer";
import type { AssistantWorkActivity } from "./states";

const PUT_ON_MS = 420;
const TAKE_OFF_MS = 320;
const RESTING_POSE_STEPS = 48;

const EDGE_LIGHT = "#303749";
const EDGE_DARK = "#444d5d";

export interface CatHeadset {
  /** Puts it on or takes it off, from wherever it is now. Returns how many milliseconds that takes. */
  wear(on: boolean): number;
  /** Draws it on a head at the origin. `still` draws it fully on or not at all, for an avatar that does not move. */
  draw(c: CanvasRenderingContext2D, dark: boolean, still: boolean): void;
  /** The frame that stands for an activity while the avatar does not move. */
  restPose(activity: AssistantWorkActivity): CatAvatarPose;
}

function ramp(
  c: CanvasRenderingContext2D,
  x0: number, y0: number, x1: number, y1: number,
  colors: readonly string[],
): CanvasGradient {
  const gradient = c.createLinearGradient(x0, y0, x1, y1);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

function plate(
  c: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number, r: number,
  fill: string | CanvasGradient,
  stroke?: string,
): void {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
  if (!stroke) return;
  c.strokeStyle = stroke;
  c.lineWidth = 1.3;
  c.stroke();
}

function drawHeadset(c: CanvasRenderingContext2D, edge: string): void {
  const band = new Path2D("M-93 -62 C-86 -98 -48 -113 0 -113 C48 -113 86 -98 93 -62");
  const across = (...colors: string[]) => ramp(c, -93, 0, 93, 0, colors);
  c.lineCap = "round";
  c.lineJoin = "round";
  for (const [width, stroke] of [
    [12, edge],
    [8, across("#77859c", "#c8d5e7", "#e2e9f4", "#b2bed3", "#768499")],
    [3, across("#d6e0ee", "#f1f4fc", "#b1bed2", "#93a1b6")],
  ] as const) {
    c.lineWidth = width;
    c.strokeStyle = stroke;
    c.stroke(band);
  }
  for (const side of [-1, 1]) {
    c.save();
    c.scale(side, 1);
    // Over the outer half of the cat ear, whose tip (83, -87) stays in sight.
    c.translate(91, -53);
    c.rotate(-0.25);
    c.scale(0.9, 0.9);
    plate(c, -18, -35, 32, 74, 15, ramp(c, 0, -36, 0, 40, ["#748096", "#34394b", "#151d2c"]), "#192031");
    plate(c, -9, -32, 27, 68, 13, ramp(c, -11, 2, 17, 5, ["#72819d", "#e0e7f4", "#a6b5cf", "#586984"]), "#45526d");
    plate(c, 0, -26, 20, 54, 10, ramp(c, 0, -26, 0, 29, ["#e7edfa", "#a9b8cf", "#7989a1"]), "#62738f");
    plate(c, 6, -8, 6, 16, 3, "#3b6cc8");
    c.restore();
  }
}

/** The headset doko wears on a call, and while the user points at the button that starts one. */
export function createCatHeadset(): CatHeadset {
  let worn = false;
  let turnedAt = -Infinity;
  let turnedFrom = 0;
  // From 0, off, to 1, on. Turning around halfway goes on from there.
  const progress = () => {
    const elapsed = performance.now() - turnedAt;
    return Math.min(1, Math.max(0, turnedFrom + (worn ? elapsed / PUT_ON_MS : -elapsed / TAKE_OFF_MS)));
  };
  return {
    wear(on) {
      if (on !== worn) {
        turnedFrom = progress();
        turnedAt = performance.now();
        worn = on;
      }
      return on ? (1 - progress()) * PUT_ON_MS : progress() * TAKE_OFF_MS;
    },
    draw(c, dark, still) {
      const on = still ? Number(worn) : easeRange(0, 1, progress());
      if (on === 0) return;
      c.save();
      c.translate(0, (on - 1) * 34);
      c.globalAlpha = on;
      drawHeadset(c, dark ? EDGE_DARK : EDGE_LIGHT);
      c.restore();
    },
    restPose(activity) {
      const director = new CatAvatarDirector({ activity });
      for (let i = 0; i < RESTING_POSE_STEPS; i += 1) director.step(1 / 60);
      return director.sample({ forceEyesOpen: true });
    },
  };
}
