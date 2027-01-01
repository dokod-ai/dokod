import type { CatAvatarPose } from "./catChoreography";
import { lerp } from "./math";
import { AVATAR_COLOR_BY_ID } from "./skins";
import {
  type CatSkinPalette,
  type DrawHeadset,
  ALUMINUM_DARK,
  ALUMINUM_LIGHT,
  WHITE_HEX,
  LAPTOP_DOT,
  LAPTOP_KEY_GLOW,
  LAPTOP_LO,
  LAPTOP_PAW_SHADOW,
  SHADOW_LAPTOP,
  SKY_CORE,
  SKY_EDGE,
  applyStops,
  drawSoftGlow,
  drawPaw,
  drawShortTail,
  getHeadPath,
  easeRange,
} from "./catRenderer";

const coral = AVATAR_COLOR_BY_ID.get("amber")!.bodyFill;
const green = AVATAR_COLOR_BY_ID.get("lime")!.bodyFill;
const gold = AVATAR_COLOR_BY_ID.get("gold")!.bodyFill;

function rect(
  c: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number, r: number,
  fill: string | CanvasGradient,
): void {
  c.fillStyle = fill;
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}

// Repaint the stationary hardware only when the avatar's resolution or theme changes.
const backgrounds = new WeakMap<CanvasRenderingContext2D, {
  canvas: HTMLCanvasElement;
  dark: boolean;
  scale: number;
}>();

function deskBackground(ctx: CanvasRenderingContext2D, dark: boolean): HTMLCanvasElement {
  const { width, height } = ctx.canvas;
  const transform = ctx.getTransform();
  const background = backgrounds.get(ctx);
  if (
    background && background.dark === dark && background.scale === transform.a &&
    background.canvas.width === width && background.canvas.height === height
  ) {
    return background.canvas;
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext("2d")!;
  c.setTransform(transform);
  const L = dark ? ALUMINUM_DARK : ALUMINUM_LIGHT;
  const metal = (h: number) => applyStops(c.createLinearGradient(0, 0, 0, h), L.pearl);

  drawSoftGlow(c, 0, 62, 210, 35, SHADOW_LAPTOP, 0.24);
  // The ultrabook now faces us. Project its screen and seven-column deck towards the cat.
  c.save();
  c.transform(1, -0.1, 0.13, 1, -198, -79);
  rect(c, -2, -2, 158, 102, 11, L.rim[2]!);
  rect(c, 0, 0, 155, 100, 10, metal(100));
  rect(c, 6, 6, 143, 89, 6, L.shade);
  const colors = [L.bounce, green, gold];
  for (const [i, width] of [68, 92, 44, 70].entries()) {
    rect(c, 16 + (i % 3) * 11, 18 + i * 14, width, 6, 3, colors[i % 3]!);
  }
  c.translate(0, 98);
  c.transform(1, 0, 0.48, 0.53, 0, 0);
  rect(c, 0, 3, 155, 86, 9, L.shade);
  rect(c, 0, 0, 155, 79, 8, applyStops(c.createLinearGradient(0, 0, 0, 79), L.deck));
  rect(c, 8, 4, 139, 52, 6, L.shade);
  for (let i = 0; i < 21; i++) {
    rect(c, 12 + (i % 7) * 19, 8 + Math.floor(i / 7) * 16, 16, 12, 3, L.key[0]!);
  }
  rect(c, 53, 60, 49, 16, 3, L.key[1]!);
  c.restore();

  drawMonitor(c, L);
  backgrounds.set(ctx, { canvas, dark, scale: transform.a });
  return canvas;
}

function drawMonitor(c: CanvasRenderingContext2D, L: typeof ALUMINUM_LIGHT): void {
  const metal = (h: number) => applyStops(c.createLinearGradient(0, 0, 0, h), L.pearl);
  // Monitor, stand and browser chrome.
  c.save();
  c.translate(3, -116);
  rect(c, 83, 121, 30, 47, 6, metal(168));
  rect(c, 52, 159, 92, 10, 5, applyStops(c.createLinearGradient(0, 159, 0, 169), L.deck));
  rect(c, -2, -2, 198, 140, 14, L.rim[2]!);
  rect(c, 0, 0, 194, 136, 13, metal(136));
  rect(c, 7, 7, 180, 119, 7, WHITE_HEX);
  rect(c, 7, 7, 180, 30, 7, LAPTOP_DOT);
  for (const [i, color] of [coral, gold, green].entries()) {
    rect(c, 15 + i * 13, 17, 9, 9, 5, color);
  }
  rect(c, 61, 13, 117, 17, 9, WHITE_HEX);
  rect(c, 70, 18, 7, 7, 4, L.bounce);
  c.restore();
}

/** Keep the native browser preview under its existing hover/click target. */
export function drawBrowserMonitor(c: CanvasRenderingContext2D, t: number, dark: boolean): void {
  const L = dark ? ALUMINUM_DARK : ALUMINUM_LIGHT;
  c.save();
  c.scale(.37, .37);
  drawMonitor(c, L);
  drawBrowserPage(c, L, t,
    easeRange(1.94, 2.46, t) - easeRange(3.12, 4.32, t),
    easeRange(2.49, 2.6, t) - easeRange(2.63, 2.79, t));
  c.restore();
}

function drawBrowserPage(
  c: CanvasRenderingContext2D,
  L: typeof ALUMINUM_LIGHT,
  t: number,
  aim: number,
  click: number,
): void {
  const travel = easeRange(0.25, 1.05, t) - easeRange(3.48, 4.51, t);
  c.save();
  c.translate(3, -116);
  const page = easeRange(2.65, 2.92, t) - easeRange(4.12, 4.45, t);
  rect(c, 83, 19, 62 + 21 * page, 5, 3, L.ink[2]!);

  // The click opens the thumbnail. Keep the second page visible above the right ear.
  c.save();
  c.translate(17, 48);
  c.scale(1 + 1.37 * page, 1);
  rect(c, 0, 0, 67, 66, 8, applyStops(c.createLinearGradient(0, 0, 0, 66), [SKY_EDGE, SKY_CORE]));
  c.fillStyle = LAPTOP_DOT;
  c.beginPath();
  c.moveTo(3, 55);
  c.lineTo(23, 35);
  c.lineTo(32, 44);
  c.lineTo(48, 24);
  c.lineTo(65, 55);
  c.fill();
  c.restore();
  rect(c, 31 + 108 * page, 59, 16, 16, 8, WHITE_HEX);
  c.save();
  c.globalAlpha = 1 - page;
  rect(c, 96, 50, 76, 10, 5, L.warm);
  rect(c, 96, 68, 54, 7, 4, L.ink[2]!);
  rect(c, 96, 87, 76, 25, 12, SKY_CORE);
  rect(c, 117, 97, 34, 5, 3, WHITE_HEX);
  c.restore();

  c.translate(66 + 47 * travel + 25 * aim + 19 * page, 54 + 13 * travel + 31 * aim - 15 * page);
  if (t > 2.58 && t < 2.99) {
    const ripple = (t - 2.58) / 0.41;
    c.globalAlpha = 1 - ripple;
    c.strokeStyle = SKY_EDGE;
    c.lineWidth = 5;
    c.beginPath();
    c.arc(0, 0, 8 + 23 * ripple, 0, 2 * Math.PI);
    c.stroke();
    c.globalAlpha = 1;
  }
  c.scale(1 - 0.24 * click, 1 - 0.24 * click);
  c.lineJoin = "round";
  c.lineWidth = 5;
  c.strokeStyle = WHITE_HEX;
  c.fillStyle = LAPTOP_LO;
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(5, 31);
  c.lineTo(12, 23);
  c.lineTo(20, 36);
  c.lineTo(27, 32);
  c.lineTo(19, 19);
  c.lineTo(30, 17);
  c.closePath();
  c.stroke();
  c.fill();
  c.restore();
}

/** Rear view of the same desk. One 4.7s typing beat drives the turn, mouse and page. */
export function drawBrowserDesk(
  c: CanvasRenderingContext2D,
  pose: CatAvatarPose,
  skin: CatSkinPalette,
  dark: boolean,
  drawHeadset?: DrawHeadset,
): void {
  const L = dark ? ALUMINUM_DARK : ALUMINUM_LIGHT;
  const t = pose.beat;
  const turn = easeRange(1.28, 1.92, t) - easeRange(3.82, 4.52, t);
  const reach = easeRange(1.49, 2.08, t) - easeRange(3.92, 4.61, t);
  const lift = Math.sin(turn * Math.PI);
  const click = easeRange(2.49, 2.6, t) - easeRange(2.63, 2.79, t);
  const desk = deskBackground(c, dark);
  c.save();
  c.resetTransform();
  c.drawImage(desk, 0, 0);
  c.restore();

  const typed = easeRange(0, 1.25, t) - easeRange(4.36, 4.7, t);
  c.save();
  c.transform(1, -0.1, 0.13, 1, -198, -79);
  rect(c, 27, 74, 10 + 52 * typed, 6, 3, green);
  rect(c, 43 + 52 * typed, 71, 4, 12, 1, L.pushed);
  c.restore();

  const aim = easeRange(1.94, 2.46, t) - easeRange(3.12, 4.32, t);
  drawBrowserPage(c, L, t, aim, click);

  const mouse = 117 + 12 * aim;
  rect(c, mouse - 18, 64, 36, 28, 14, L.shade);
  rect(c, mouse - 18, 58, 36, 30, 15, applyStops(c.createLinearGradient(0, 58, 0, 88), L.rim));
  rect(c, mouse - 2, 61, 4, 8, 2, L.shade);
  const paw = (x: number, y: number, press: number, angle: number) => {
    drawSoftGlow(c, x, y + 12, 27, 10, LAPTOP_PAW_SHADOW, 0.58);
    c.save();
    c.translate(x, y + 9 * press);
    drawPaw(c, Math.PI + angle, press, skin);
    c.restore();
  };
  const left = -133 + 109 * reach + 7 * pose.tap.r * (1 - reach);
  drawSoftGlow(c, left, 30, 36, 25, LAPTOP_KEY_GLOW, (1 - reach) * (0.52 + 0.4 * pose.tap.l));
  paw(left, 22 + 27 * reach, pose.tap.l * (1 - reach), -0.2);
  c.save();
  c.globalAlpha *= pose.rightPaw ?? 1;
  paw(lerp(-65, mouse, reach), 18 + 42 * reach - 23 * Math.sin(Math.PI * reach), lerp(pose.tap.r, click, reach), 0.2);
  c.restore();

  // Head leads the shoulders. The haunches stay planted while the short tail follows.
  const hip = -13 + 23 * reach;
  drawSoftGlow(c, hip, 126, 105, 13, skin.shadowTint, 0.28);
  drawShortTail(c, { ...pose, cx: hip - 7, cy: 73, size: 0.67, rise: 1, front: false }, skin);
  c.save();
  c.translate(hip, 89);
  rect(c, -60, -49, 120, 89, 42, applyStops(c.createRadialGradient(0, -18, 0, 0, -18, 73), skin.pawStops));
  drawSoftGlow(c, 0, -8, 62, 20, skin.tailRootShade, 0.52);
  c.restore();
  c.save();
  const bob = 2 * Math.sin(t * 6 * Math.PI / 4.7) + 2 * pose.tap.l * (1 - reach);
  c.translate(-32 + 65 * turn, 35 - 13 * turn - 10 * lift + bob + 3 * click);
  c.rotate(-0.14 + 0.29 * turn);
  c.scale(0.73 + 0.046 * lift, 0.74);
  const head = getHeadPath();
  c.fillStyle = applyStops(c.createRadialGradient(0, 10, 0, 0, 10, 112), skin.headStops);
  c.fill(head);
  c.save();
  c.clip(head);
  drawSoftGlow(c, -70 + 140 * turn, -76, 95, 56, skin.screenBounce, 0.42);
  c.restore();
  drawHeadset?.(c);
  c.restore();
}
