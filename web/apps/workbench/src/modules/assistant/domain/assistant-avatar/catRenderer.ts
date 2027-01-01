/*
 * Pure Canvas 2D vector renderer for Doko:
 * British Shorthair (英短) head + Short Tail (短尾) + Ultrabook Anodized Aluminum (轻薄本 阳极氧化铝),
 * adapting cleanly across all 6 color presets (ink adaptive light/dark + sky, lime, gold, amber, purple).
 * Zero WebGL contexts, zero DOM attribute churn, < 0.2 ms per frame.
 */

import { DEG, clamp, lerp } from "./math";
import { CAT_HEAD_PATH, CAT_PAW_PATH, computeShortTailSpine } from "./catGeometry";
import { type CatAvatarPose, type CatEyePose } from "./catChoreography";
import { AVATAR_COLOR_BY_ID, DEFAULT_AVATAR_COLOR, type AssistantAvatarColorDef, type AssistantAvatarColorId } from "./skins";

type RgbTuple = readonly [number, number, number];
type ColorStop = readonly [number, string];

function smoothstep01(x: number): number {
  const y = clamp(x, 0, 1);
  return y * y * (3 - 2 * y);
}

export function easeRange(a: number, b: number, x: number): number {
  return smoothstep01((x - a) / (b - a));
}

function parseHexRgb(hex: string): RgbTuple {
  const clean = hex.replace("#", "");
  if (clean.length === 3) {
    return [
      Number.parseInt(clean[0]! + clean[0]!, 16),
      Number.parseInt(clean[1]! + clean[1]!, 16),
      Number.parseInt(clean[2]! + clean[2]!, 16),
    ];
  }
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(rgb: RgbTuple): string {
  const byte = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0");
  return `#${byte(rgb[0])}${byte(rgb[1])}${byte(rgb[2])}`;
}

function shadeHex(a: string, b: string, t: number): string {
  const ra = parseHexRgb(a);
  const rb = parseHexRgb(b);
  return rgbToHex([lerp(ra[0], rb[0], t), lerp(ra[1], rb[1], t), lerp(ra[2], rb[2], t)]);
}

export function applyStops(grad: CanvasGradient, values: readonly (ColorStop | string)[]): CanvasGradient {
  const last = Math.max(1, values.length - 1);
  for (let i = 0; i < values.length; i += 1) {
    const entry = values[i]!;
    if (typeof entry === "string") {
      grad.addColorStop(i / last, entry);
    } else {
      grad.addColorStop(entry[0], entry[1]);
    }
  }
  return grad;
}

const GLOW_SPRITE_SIZE = 64;
const glowSpriteCache = new Map<string, HTMLCanvasElement>();

function getGlowSprite(colorHex: string): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const cached = glowSpriteCache.get(colorHex);
  if (cached) return cached;
  const sprite = document.createElement("canvas");
  sprite.width = GLOW_SPRITE_SIZE;
  sprite.height = GLOW_SPRITE_SIZE;
  const ctx = sprite.getContext("2d");
  if (!ctx) return null;
  const half = GLOW_SPRITE_SIZE * 0.5;
  const gr = applyStops(ctx.createRadialGradient(half, half, 0, half, half, half), [
    [0, colorHex],
    [0.38, `${colorHex}9d`],
    [0.72, `${colorHex}29`],
    [1, `${colorHex}00`],
  ]);
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, GLOW_SPRITE_SIZE, GLOW_SPRITE_SIZE);
  glowSpriteCache.set(colorHex, sprite);
  return sprite;
}

export function drawSoftGlow(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  colorHex: string,
  alpha = 1,
  angle = 0,
): void {
  const a = clamp(alpha, 0, 1);
  if (a <= 0.002) return;
  const sprite = getGlowSprite(colorHex);
  c.save();
  c.globalAlpha *= a;
  c.translate(x, y);
  if (angle) c.rotate(angle);
  if (sprite) {
    c.drawImage(sprite, -w, -h, w * 2, h * 2);
  } else {
    c.scale(w, h);
    const gr = applyStops(c.createRadialGradient(0, 0, 0, 0, 0, 1), [
      [0, colorHex],
      [0.38, `${colorHex}9d`],
      [0.72, `${colorHex}29`],
      [1, `${colorHex}00`],
    ]);
    c.fillStyle = gr;
    c.fillRect(-1, -1, 2, 2);
  }
  c.restore();
}

/* ---------------- Skin palettes for head, short tail, and typing paws ---------------- */

export interface CatSkinPalette {
  readonly headStops: readonly ColorStop[];
  readonly tailStops: readonly ColorStop[];
  readonly tailTipGlow: string;
  readonly tailRootShade: string;
  readonly pawStops: readonly ColorStop[];
  readonly eyeColor: string;
  readonly screenBounce: string;
  readonly shadowTint: string;
}

export const WHITE_HEX = "#ffffff";
const BLACK_HEX = "#0f0f10";
const INK_LIGHT_CORE = "#161618";
const INK_LIGHT_EDGE = "#2c2c31";
const INK_DARK_CORE = "#ededf2";
export const SKY_CORE = "#3552f1";
export const SKY_EDGE = "#64cff9";
const SCREEN_BOUNCE_COOL = "#8accff";
const SHADOW_NEUTRAL = "#6d83cb";
export const SHADOW_LAPTOP = "#5364a8";

function buildSmoothstepStops(coreHex: string, edgeHex: string, midStops?: readonly ColorStop[]): readonly ColorStop[] {
  if (midStops && midStops.length >= 3) {
    return midStops;
  }
  const c0 = parseHexRgb(coreHex);
  const c1 = parseHexRgb(edgeHex);
  const out: ColorStop[] = [];
  for (let i = 0; i <= 10; i += 1) {
    const u = i / 10;
    const k = smoothstep01((u * 1.108 - 0.03) / 1.078);
    out.push([u, rgbToHex([lerp(c0[0], c1[0], k), lerp(c0[1], c1[1], k), lerp(c0[2], c1[2], k)])]);
  }
  return out;
}

const skinPaletteCache = new Map<string, CatSkinPalette>();

function resolveCatSkinPalette(color: AssistantAvatarColorDef, darkTheme: boolean): CatSkinPalette {
  const key = `${color.id}|${darkTheme ? "d" : "l"}`;
  const cached = skinPaletteCache.get(key);
  if (cached) return cached;

  let palette: CatSkinPalette;
  if (color.adaptive) {
    if (darkTheme) {
      // Adaptive Ink on dark surface: crisp luminous pearlescent white cat with obsidian eyes
      palette = {
        headStops: buildSmoothstepStops(INK_DARK_CORE, WHITE_HEX),
        tailStops: [
          [0, shadeHex(INK_DARK_CORE, BLACK_HEX, 0.14)],
          [0.32, INK_DARK_CORE],
          [0.72, shadeHex(INK_DARK_CORE, WHITE_HEX, 0.72)],
          [1, WHITE_HEX],
        ],
        tailTipGlow: WHITE_HEX,
        tailRootShade: shadeHex(INK_DARK_CORE, BLACK_HEX, 0.22),
        pawStops: [
          [0, shadeHex(INK_DARK_CORE, BLACK_HEX, 0.08)],
          [0.55, INK_DARK_CORE],
          [1, WHITE_HEX],
        ],
        eyeColor: BLACK_HEX,
        screenBounce: SCREEN_BOUNCE_COOL,
        shadowTint: BLACK_HEX,
      };
    } else {
      // Adaptive Ink on light surface: rich satin graphite-ink cat with crisp white eyes
      palette = {
        headStops: buildSmoothstepStops(INK_LIGHT_CORE, INK_LIGHT_EDGE),
        tailStops: [
          [0, BLACK_HEX],
          [0.35, INK_LIGHT_CORE],
          [0.72, shadeHex(INK_LIGHT_CORE, INK_LIGHT_EDGE, 0.78)],
          [1, shadeHex(INK_LIGHT_EDGE, WHITE_HEX, 0.08)],
        ],
        tailTipGlow: shadeHex(INK_LIGHT_EDGE, WHITE_HEX, 0.12),
        tailRootShade: BLACK_HEX,
        pawStops: [
          [0, INK_LIGHT_CORE],
          [0.55, INK_LIGHT_EDGE],
          [1, shadeHex(INK_LIGHT_EDGE, WHITE_HEX, 0.1)],
        ],
        eyeColor: WHITE_HEX,
        screenBounce: SCREEN_BOUNCE_COOL,
        shadowTint: INK_LIGHT_EDGE,
      };
    }
  } else if (color.id === "sky") {
    // Locked signature Doko "柔和渐变" cobalt -> luminous cyan
    palette = {
      headStops: buildSmoothstepStops(SKY_CORE, SKY_EDGE),
      tailStops: [
        [0, shadeHex(SKY_CORE, BLACK_HEX, 0.14)],
        [0.26, SKY_CORE],
        [0.58, shadeHex(SKY_CORE, SKY_EDGE, 0.56)],
        [0.84, shadeHex(SKY_CORE, SKY_EDGE, 0.86)],
        [1, SKY_EDGE],
      ],
      tailTipGlow: SKY_EDGE,
      tailRootShade: shadeHex(SKY_CORE, BLACK_HEX, 0.24),
      pawStops: [
        [0, SKY_CORE],
        [0.34, shadeHex(SKY_CORE, SKY_EDGE, 0.26)],
        [0.68, shadeHex(SKY_CORE, SKY_EDGE, 0.68)],
        [1, SKY_EDGE],
      ],
      eyeColor: WHITE_HEX,
      screenBounce: SCREEN_BOUNCE_COOL,
      shadowTint: SHADOW_NEUTRAL,
    };
  } else {
    // Derive cohesive soft gradient for lime, gold, amber, purple directly from skins.ts gradientStops
    const stops = color.gradientStops ?? [{ offset: "0%", color: color.staticHex }, { offset: "100%", color: color.staticHex }];
    const core = stops[0]!.color;
    const mid1 = stops[1]?.color ?? shadeHex(core, stops[stops.length - 1]!.color, 0.4);
    const mid2 = stops[2]?.color ?? shadeHex(core, stops[stops.length - 1]!.color, 0.76);
    const edge = stops[stops.length - 1]!.color;
    const parsed: ColorStop[] = stops.map((s) => [Number.parseFloat(s.offset) / 100, s.color]);
    palette = {
      headStops: buildSmoothstepStops(core, edge, parsed),
      tailStops: [
        [0, shadeHex(core, BLACK_HEX, 0.16)],
        [0.26, core],
        [0.58, mid1],
        [0.84, mid2],
        [1, edge],
      ],
      tailTipGlow: edge,
      tailRootShade: shadeHex(core, BLACK_HEX, 0.26),
      pawStops: [
        [0, core],
        [0.36, mid1],
        [0.7, mid2],
        [1, edge],
      ],
      eyeColor: color.staticEyeHex,
      screenBounce: SCREEN_BOUNCE_COOL,
      shadowTint: shadeHex(core, SHADOW_NEUTRAL, 0.5),
    };
  }

  skinPaletteCache.set(key, palette);
  return palette;
}

/* ---------------- Ultrabook Anodized Aluminum (轻薄本 阳极氧化铝) ---------------- */

interface LaptopPalette {
  readonly pearl: readonly string[];
  readonly rim: readonly string[];
  readonly deck: readonly string[];
  readonly flank: readonly string[];
  readonly edge: readonly string[];
  readonly key: readonly string[];
  readonly bed: readonly string[];
  readonly keywall: readonly string[];
  readonly pushed: string;
  readonly shade: string;
  readonly bounce: string;
  readonly ink: readonly string[];
  readonly warm: string;
}

const LAPTOP_BASE = "#293345";
const LAPTOP_HI = "#626d80";
export const LAPTOP_LO = "#111a2b";
export const LAPTOP_DOT = "#e1edff";
const LAPTOP_DARK_BLUE = "#384ad1";
const LAPTOP_DARK_HI = "#828dce";
const LAPTOP_DEEP_MIX = "#141537";
const LAPTOP_CYAN_BOUNCE = "#7cdcff";
const LAPTOP_KEY_PUSH = "#daf7ff";
export const LAPTOP_KEY_GLOW = "#b2eaff";
export const LAPTOP_PAW_SHADOW = "#273469";
const LAPTOP_LOGO_BACK = "#eef5ffaf";

function buildLaptopPalette(dark: boolean): LaptopPalette {
  const mid = dark ? shadeHex(LAPTOP_BASE, LAPTOP_DARK_BLUE, 0.2) : LAPTOP_BASE;
  const top = dark ? shadeHex(LAPTOP_HI, LAPTOP_DARK_HI, 0.21) : LAPTOP_HI;
  const deep = shadeHex(LAPTOP_LO, LAPTOP_DEEP_MIX, dark ? 0.39 : 0.26);
  const tone = (t: number) => shadeHex(mid, t < 0 ? deep : top, Math.abs(t));
  return {
    pearl: [0.95, 0.43, 0.025, -0.46, -0.32].map(tone),
    rim: [tone(0.37), top, shadeHex(top, WHITE_HEX, 0.36), shadeHex(top, WHITE_HEX, 0.67)],
    deck: [top, tone(0.46), tone(-0.2)],
    flank: [tone(-0.77), tone(-0.25), tone(0.64)],
    edge: [tone(0.1), tone(-0.16), tone(-0.28), tone(-0.75), tone(-0.96), tone(-0.38)],
    key: [tone(0.92), tone(0.35), tone(-0.09)],
    bed: [tone(-0.53), tone(-0.74), deep],
    keywall: [tone(-0.42), deep],
    pushed: LAPTOP_KEY_PUSH,
    shade: deep,
    bounce: shadeHex(top, LAPTOP_CYAN_BOUNCE, 0.54),
    ink: [shadeHex(LAPTOP_DOT, WHITE_HEX, 0.19), LAPTOP_DOT, shadeHex(LAPTOP_DOT, LAPTOP_LO, 0.17)],
    warm: top,
  };
}

export const ALUMINUM_LIGHT = buildLaptopPalette(false);
export const ALUMINUM_DARK = buildLaptopPalette(true);

let cachedHeadPath: Path2D | null = null;
let cachedPawPath: Path2D | null = null;
let cachedBrushedTile: HTMLCanvasElement | null = null;
let cachedHingeLayer: HTMLCanvasElement | null = null;
const brushedPatternByCtx = new WeakMap<CanvasRenderingContext2D, CanvasPattern>();
const SCRATCH_TAIL_PTS = new Float32Array(19 * 3);

export function getHeadPath(): Path2D {
  if (!cachedHeadPath) cachedHeadPath = new Path2D(CAT_HEAD_PATH);
  return cachedHeadPath;
}

function getPawPath(): Path2D {
  if (!cachedPawPath) cachedPawPath = new Path2D(CAT_PAW_PATH);
  return cachedPawPath;
}

function getBrushedMetalTile(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  if (cachedBrushedTile) return cachedBrushedTile;
  const tile = document.createElement("canvas");
  tile.width = 256;
  tile.height = 256;
  const ctx = tile.getContext("2d");
  if (!ctx) return null;
  let seed = 194;
  const rand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 1100; i += 1) {
    ctx.fillStyle = rand() > 0.48 ? WHITE_HEX : LAPTOP_LO;
    ctx.globalAlpha = rand() * 0.109;
    ctx.fillRect(rand() * 256, rand() * 256, rand() * 76, 0.62);
  }
  cachedBrushedTile = tile;
  return tile;
}

function getBrushedPattern(c: CanvasRenderingContext2D): CanvasPattern | null {
  const existing = brushedPatternByCtx.get(c);
  if (existing) return existing;
  const brushed = getBrushedMetalTile();
  if (!brushed) return null;
  const pattern = c.createPattern(brushed, "repeat");
  if (!pattern) return null;
  if (typeof DOMMatrix !== "undefined" && typeof pattern.setTransform === "function") {
    pattern.setTransform(new DOMMatrix().rotate(-28).scale(0.19));
  }
  brushedPatternByCtx.set(c, pattern);
  return pattern;
}

type Project2D = (x: number, y: number) => readonly [number, number];

function pointLine(
  c: CanvasRenderingContext2D,
  p0: readonly [number, number],
  p1: readonly [number, number],
  colors: readonly (ColorStop | string)[],
): CanvasGradient {
  return applyStops(c.createLinearGradient(p0[0], p0[1], p1[0], p1[1]), colors);
}

/** Trace a rounded projected rectangle directly onto a context or Path2D without extra allocations. */
function traceProjectedRect(
  target: CanvasRenderingContext2D | Path2D,
  project: Project2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const [sx, sy] = project(x + r, y);
  target.moveTo(sx, sy);
  const roundCorner = (a: number, b: number, da: number, db: number, ea: number, eb: number) => {
    const [lx, ly] = project(a + da, b + db);
    const [c1x, c1y] = project(a + 0.448 * da, b + 0.448 * db);
    const [c2x, c2y] = project(a + 0.448 * ea, b + 0.448 * eb);
    const [ex, ey] = project(a + ea, b + eb);
    target.lineTo(lx, ly);
    target.bezierCurveTo(c1x, c1y, c2x, c2y, ex, ey);
  };
  roundCorner(x + w, y, -r, 0, 0, r);
  roundCorner(x + w, y + h, 0, -r, -r, 0);
  roundCorner(x, y + h, r, 0, 0, -r);
  roundCorner(x, y, 0, r, r, 0);
  target.closePath();
}

function fillProjectedRect(
  c: CanvasRenderingContext2D,
  project: Project2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string | CanvasGradient,
): void {
  c.beginPath();
  traceProjectedRect(c, project, x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
}

function drawProjectedSlab(
  c: CanvasRenderingContext2D,
  plane: (z: number) => Project2D,
  box: readonly [number, number, number, number, number],
  depth: number,
  bevel: number,
  side: CanvasGradient,
  cap: readonly string[],
  fill: CanvasGradient,
): Path2D {
  const [x, y, w, h, r] = box;
  const slice = (z: number, d: number, color: string | CanvasGradient) =>
    fillProjectedRect(c, plane(z), x + d, y + d, w - d * 2, h - d * 2, Math.max(0.02, r - d), color);
  const bottom = -depth;
  const lip = Math.min(bevel, depth * 0.45);
  for (let j = 0; j <= 2; j += 1) {
    const a = (j / 2) * Math.PI * 0.5;
    slice(bottom + lip * (1 - Math.cos(a)), lip * (1 - Math.sin(a)), side);
  }
  for (let i = 1; i <= 3; i += 1) {
    slice(lerp(bottom + lip, -lip, i / 3), 0, side);
  }
  for (let j = 0; j < cap.length; j += 1) {
    const a = ((j + 1) / (cap.length + 1)) * Math.PI * 0.5;
    slice(-lip * (1 - Math.sin(a)), lip * (1 - Math.cos(a)), cap[j]!);
  }
  // Only allocate a Path2D for the top face used as a clip mask
  const topFace = new Path2D();
  traceProjectedRect(topFace, plane(0), x + lip, y + lip, w - lip * 2, h - lip * 2, Math.max(0.02, r - lip));
  c.fillStyle = fill;
  c.fill(topFace);
  return topFace;
}

export function drawPaw(
  c: CanvasRenderingContext2D,
  angle: number,
  force: number,
  skin: CatSkinPalette,
): void {
  c.save();
  c.rotate(angle);
  c.scale(1 + 0.069 * force, 1 - 0.107 * force);
  c.fillStyle = applyStops(c.createRadialGradient(1.5, 14.5, 0, 1.5, 14.5, 28), skin.pawStops);
  c.fill(getPawPath());
  c.restore();
}

const BAKED_LAPTOP_MIN_X = -104;
const BAKED_LAPTOP_MIN_Y = -88;
const BAKED_LAPTOP_WIDTH = 172;
const BAKED_LAPTOP_HEIGHT = 126;
const BAKED_LAPTOP_MAX_CACHE = 6;

interface BakedUltrabookLayers {
  readonly baseBack: HTMLCanvasElement;
  readonly baseFront: HTMLCanvasElement;
  readonly lidStatic: HTMLCanvasElement;
  readonly lidFacePath: Path2D;
}

const bakedUltrabookCache = new Map<string, BakedUltrabookLayers>();

function createBakedLayerCanvas(pixelW: number, pixelH: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = pixelW;
  canvas.height = pixelH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  return [canvas, ctx];
}

function getSteadyUltrabookGeometry() {
  const width = 121;
  const depth = 75;
  const height = 75;
  const round = 10;
  const base = 8.5;
  const lid = 5.15;
  const w = width / 2;
  const yaw = 51.8 * DEG;
  const elev = 26.2 * DEG;
  const A = Math.sin(yaw);
  const B = Math.cos(yaw);
  const H = Math.sin(elev);
  const V = Math.cos(elev);
  const lidAngle = 108.4 * DEG;
  const sn = Math.sin(lidAngle);
  const cs = Math.cos(lidAngle);

  const xyz = (x: number, z: number, u: number): readonly [number, number] => {
    const dz = A * x + B * z;
    const scale = 565 / (565 + dz * V - u * H);
    return [(B * x - A * z) * scale, (-dz * H - u * V) * scale];
  };
  const deck = (h: number): Project2D => (x, z) => xyz(x, z, h);
  const screen = (d: number): Project2D => (x, y) =>
    xyz(x, y * cs - (d + 4.25) * sn, lid * 0.79 - 2.87 + y * sn + (d + 4.25) * cs);
  return { width, depth, height, round, base, lid, w, xyz, deck, screen, a: deck(0), s: screen(0) };
}

const STEADY_ULTRABOOK_GEOM = getSteadyUltrabookGeometry();

function getBakedUltrabookLayers(darkTheme: boolean, canvasScale: number): BakedUltrabookLayers | null {
  if (typeof document === "undefined" || typeof Path2D === "undefined") return null;
  const bakeScale = clamp(Math.ceil(canvasScale * 1.035 * 4) / 4, 0.5, 3);
  const key = `${darkTheme ? "d" : "l"}|${bakeScale.toFixed(2)}`;
  const cached = bakedUltrabookCache.get(key);
  if (cached) return cached;

  const pixelW = Math.max(1, Math.round(BAKED_LAPTOP_WIDTH * bakeScale));
  const pixelH = Math.max(1, Math.round(BAKED_LAPTOP_HEIGHT * bakeScale));
  const backPair = createBakedLayerCanvas(pixelW, pixelH);
  const frontPair = createBakedLayerCanvas(pixelW, pixelH);
  const lidPair = createBakedLayerCanvas(pixelW, pixelH);
  if (!backPair || !frontPair || !lidPair) return null;

  const [baseBack, backCtx] = backPair;
  const [baseFront, frontCtx] = frontPair;
  const [lidStatic, lidCtx] = lidPair;

  const L = darkTheme ? ALUMINUM_DARK : ALUMINUM_LIGHT;
  const { width, depth, height, round, base, lid, w, deck, screen, a, s } = STEADY_ULTRABOOK_GEOM;

  const setupLayerTransform = (ctx: CanvasRenderingContext2D) => {
    ctx.setTransform(bakeScale, 0, 0, bakeScale, -BAKED_LAPTOP_MIN_X * bakeScale, -BAKED_LAPTOP_MIN_Y * bakeScale);
  };

  // 1. Base back layer: slab + clip + hinge shadow + keyboard bed + back-right static keys (row=2, col>=5)
  setupLayerTransform(backCtx);
  const shell: readonly [number, number, number, number, number] = [-w, 0, width, depth, round];
  const edgeStops: ColorStop[] = [0, 0.18, 0.37, 0.44, 0.8, 1].map((off, i) => [off, L.edge[i]!]);
  const edge = pointLine(backCtx, a(-w, depth), a(w, 0), edgeStops);
  const deckFill = pointLine(backCtx, a(-w, depth), a(w, 5), L.deck);
  const table = drawProjectedSlab(backCtx, deck, shell, base, Math.min(2.7, base * 0.42), edge, L.rim, deckFill);

  backCtx.save();
  backCtx.clip(table);
  const [shx, shy] = a(0, 9);
  drawSoftGlow(backCtx, shx, shy, 96, 25, L.shade, 0.41, -0.48);
  fillProjectedRect(backCtx, a, -51.7, 12.9, 103.4, 47.7, 5.6, pointLine(backCtx, a(-52, 56), a(52, 9.6), L.bed));

  const backKeySide = pointLine(backCtx, a(-45, 46), a(44, 11), L.keywall);
  const backKeyTop = pointLine(backCtx, a(-43, 54), a(39, 26), L.key);
  const deckLow = deck(0.13);
  const deckRest = deck(2.2);
  for (let col = 6; col >= 5; col -= 1) {
    const x = -48.95 + col * 14.2;
    const z = 15.5 + 2 * 14.85;
    fillProjectedRect(backCtx, deckLow, x, z, 12.7, 12.74, 2.68, backKeySide);
    fillProjectedRect(backCtx, deckRest, x + 0.18, z + 0.18, 12.7 - 0.36, 12.22, 2.68, backKeyTop);
  }
  backCtx.restore();

  // 2. Base front layer: rows 1 & 0 static keys + static deck shade/bounce glows (clipped to table)
  setupLayerTransform(frontCtx);
  frontCtx.save();
  frontCtx.clip(table);
  const frontKeySide = pointLine(frontCtx, a(-45, 46), a(44, 11), L.keywall);
  const frontKeyTop = pointLine(frontCtx, a(-43, 54), a(39, 26), L.key);
  for (let row = 1; row >= 0; row -= 1) {
    for (let col = 6; col >= 0; col -= 1) {
      const x = -48.95 + col * 14.2;
      const z = 15.5 + row * 14.85;
      fillProjectedRect(frontCtx, deckLow, x, z, 12.7, 12.74, 2.68, frontKeySide);
      fillProjectedRect(frontCtx, deckRest, x + 0.18, z + 0.18, 12.7 - 0.36, 12.22, 2.68, frontKeyTop);
    }
  }
  const [d1x, d1y] = a(-31, 15);
  const [d2x, d2y] = a(-13, 46);
  drawSoftGlow(frontCtx, d1x, d1y, 67, 25, L.shade, 0.36, -0.47);
  drawSoftGlow(frontCtx, d2x, d2y, 56, 25, L.bounce, darkTheme ? 0.41 : 0.15, -0.47);
  frontCtx.restore();

  // 3. Lid static layer: anodized slab + static lighting + brushed metal + back emblem
  setupLayerTransform(lidCtx);
  const sideGrad = pointLine(lidCtx, s(-w, 0), s(-w, height), L.flank);
  const lidFill = pointLine(lidCtx, s(-w, height), s(w, 4), L.pearl);
  const lidFacePath = drawProjectedSlab(
    lidCtx,
    screen,
    [-w, 0, width, height, round],
    lid,
    Math.min(lid * 0.42, 2.6),
    sideGrad,
    L.rim,
    lidFill,
  );
  lidCtx.save();
  lidCtx.clip(lidFacePath);
  const [w1x, w1y] = s(w - 6, height - 1);
  const [b1x, b1y] = s(-w, 27);
  const [s1x, s1y] = s(-2, -3);
  drawSoftGlow(lidCtx, w1x, w1y, 56, 38, L.warm, darkTheme ? 0.45 : 0.27, -0.44);
  drawSoftGlow(lidCtx, b1x, b1y, 19, 69, L.bounce, 0.37, 0.28);
  drawSoftGlow(lidCtx, s1x, s1y, 62, 15, L.shade, 0.32, -0.46);

  const pattern = getBrushedPattern(lidCtx);
  if (pattern) {
    lidCtx.fillStyle = pattern;
    lidCtx.fillRect(-160, -210, 320, 420);
  }

  const ly = height * 0.51;
  const lr = 6.15;
  const [lpx, lpy] = s(0, ly);
  drawSoftGlow(
    lidCtx,
    lpx,
    lpy,
    13,
    13,
    darkTheme ? LAPTOP_CYAN_BOUNCE : SHADOW_LAPTOP,
    darkTheme ? 0.24 : 0.08,
  );
  fillProjectedRect(lidCtx, s, -lr, ly - lr - 0.67, lr * 2, lr * 2, lr * 0.55, LAPTOP_LOGO_BACK);
  fillProjectedRect(
    lidCtx,
    s,
    -lr,
    ly - lr,
    lr * 2,
    lr * 2,
    lr * 0.55,
    pointLine(lidCtx, s(-lr, ly + lr), s(lr, ly - lr), L.ink),
  );
  lidCtx.restore();

  if (bakedUltrabookCache.size >= BAKED_LAPTOP_MAX_CACHE) {
    const oldestKey = bakedUltrabookCache.keys().next().value;
    if (oldestKey !== undefined) bakedUltrabookCache.delete(oldestKey);
  }
  const baked: BakedUltrabookLayers = { baseBack, baseFront, lidStatic, lidFacePath };
  bakedUltrabookCache.set(key, baked);
  return baked;
}

function drawUltrabook(
  c: CanvasRenderingContext2D,
  pose: CatAvatarPose,
  skin: CatSkinPalette,
  darkTheme: boolean,
  canvasScale: number,
): void {
  const { rise, open, tap, hand, time: t } = pose;
  if (rise <= 0.001) return;

  const isSteadyOpen = rise >= 0.999 && open >= 0.999 && Math.abs(pose.overshoot) <= 0.001;
  const baked = isSteadyOpen ? getBakedUltrabookLayers(darkTheme, canvasScale) : null;
  if (baked) {
    const L = darkTheme ? ALUMINUM_DARK : ALUMINUM_LIGHT;
    const { height, w, xyz, deck, a, s } = STEADY_ULTRABOOK_GEOM;
    const strokeEnergy = tap.l + tap.r;

    c.save();
    c.translate(52, 95 + 0.52 * Math.sin(t * 2.45));
    c.scale(1.035, 1.035);

    // Baked static base back (chassis slab + keyboard bed + row 2 cols 5-6)
    c.drawImage(baked.baseBack, BAKED_LAPTOP_MIN_X, BAKED_LAPTOP_MIN_Y, BAKED_LAPTOP_WIDTH, BAKED_LAPTOP_HEIGHT);

    // Dynamic 2 interactive keys (row=2 col=1 wide spacebar + row=2 col=0 left key)
    const pawKeys = [
      { x: -48.95 + 1 * 14.2, z: 15.5 + 2 * 14.85, keyWidth: 55.3, paw: 1, push: tap.r, height: 2.2 - 1.71 * tap.r },
      { x: -48.95 + 0 * 14.2, z: 15.5 + 2 * 14.85, keyWidth: 12.7, paw: 0, push: tap.l, height: 2.2 - 1.71 * tap.l },
    ];
    const keySide = pointLine(c, a(-45, 46), a(44, 11), L.keywall);
    const keyTop = pointLine(c, a(-43, 54), a(39, 26), L.key);
    const deckLow = deck(0.13);
    for (const key of pawKeys) {
      fillProjectedRect(c, deckLow, key.x, key.z, key.keyWidth, 12.74, 2.68, keySide);
      if (key.push > 0.02) {
        fillProjectedRect(c, deck(key.height * 0.65), key.x, key.z, key.keyWidth, 12.65, 2.68, keySide);
      }
      fillProjectedRect(
        c,
        deck(key.height),
        key.x + 0.18,
        key.z + 0.18,
        key.keyWidth - 0.36,
        12.22,
        2.68,
        key.push > 0.35 ? L.pushed : keyTop,
      );
    }

    // Baked static base front (rows 1 & 0 keys + static deck lighting)
    c.drawImage(baked.baseFront, BAKED_LAPTOP_MIN_X, BAKED_LAPTOP_MIN_Y, BAKED_LAPTOP_WIDTH, BAKED_LAPTOP_HEIGHT);

    // Dynamic key-press glows
    if (tap.l > 0.002) {
      const [d3x, d3y] = a(-37, 53);
      drawSoftGlow(c, d3x, d3y, 21, 8, LAPTOP_KEY_GLOW, 0.33 * tap.l, -0.47);
    }
    if (tap.r > 0.002) {
      const [d4x, d4y] = a(3, 55);
      drawSoftGlow(c, d4x, d4y, 28, 12, LAPTOP_KEY_GLOW, 0.33 * tap.r, -0.47);
    }

    // Dynamic alternating typing paws
    if (hand > 0.005) {
      const pawPlacements = pawKeys.map((key) => {
        const press = key.push;
        const x = key.x + key.keyWidth * 0.5 + (key.paw ? 9.8 : 0);
        const z = key.z + 6.3 + (key.paw ? 4.75 : 0);
        const turn = key.paw ? 0.09 : -0.13;
        const off = key.paw * 1.7;
        const angle = turn + (1 - press) * 0.065 * Math.sin(t * 5.3 + off);
        const stand = (8.5 + 0.68 * Math.sin(t * 4.8 + off)) * (1 - press) + 10 * (1 - hand);
        const raised = xyz(x + 1.6 * (1 - press) * Math.sin(t * 5.2 + off), z, key.height + stand);
        const at = xyz(x, z, key.height);
        const scale = key.paw ? 0.83 : 0.96;
        const shown = key.paw ? hand * (pose.rightPaw ?? 1) : hand;
        drawSoftGlow(c, at[0], at[1], 18.6 - 5.7 * press, 7.2 - 3.7 * press, LAPTOP_PAW_SHADOW, (0.38 + 0.51 * press) * shown, -0.28);
        return { raised, angle, scale, press, shown };
      });
      for (const paw of pawPlacements) {
        const h = 14.1 * paw.scale * (1 - 0.107 * paw.press);
        c.save();
        c.globalAlpha *= paw.shown;
        c.translate(
          paw.raised[0] - 7 * (1 - hand) + h * Math.sin(paw.angle),
          paw.raised[1] - h * Math.cos(paw.angle),
        );
        c.scale(paw.scale, paw.scale);
        drawPaw(c, paw.angle, paw.press, skin);
        c.restore();
      }
    }

    // Baked static lid (anodized aluminum slab + brushed metal + back emblem)
    c.drawImage(baked.lidStatic, BAKED_LAPTOP_MIN_X, BAKED_LAPTOP_MIN_Y, BAKED_LAPTOP_WIDTH, BAKED_LAPTOP_HEIGHT);

    // Dynamic typing stroke highlights on lid
    if (strokeEnergy > 0.005) {
      c.save();
      c.clip(baked.lidFacePath);
      const [b1x, b1y] = s(-w, 27);
      drawSoftGlow(c, b1x, b1y, 19, 69, L.bounce, 0.076 * strokeEnergy, 0.28);
      if (darkTheme) {
        const [lpx, lpy] = s(0, height * 0.51);
        drawSoftGlow(c, lpx, lpy, 13, 13, LAPTOP_CYAN_BOUNCE, 0.23 * strokeEnergy);
      }
      c.restore();
    }

    c.restore();
    return;
  }

  const width = 121;
  const depth = 75;
  const height = 75;
  const round = 10;
  const base = 8.5;
  const lid = 5.15;
  const w = width / 2;
  const L = darkTheme ? ALUMINUM_DARK : ALUMINUM_LIGHT;

  const yaw = (51.8 - 7 * (1 - open)) * DEG;
  const elev = (26.2 + 3.4 * (1 - open)) * DEG;
  const A = Math.sin(yaw);
  const B = Math.cos(yaw);
  const H = Math.sin(elev);
  const V = Math.cos(elev);
  const lidAngle = (108.4 * open + pose.overshoot * 3) * DEG;
  const sn = Math.sin(lidAngle);
  const cs = Math.cos(lidAngle);

  const xyz = (x: number, z: number, u: number): readonly [number, number] => {
    const dz = A * x + B * z;
    const scale = 565 / (565 + dz * V - u * H);
    return [(B * x - A * z) * scale, (-dz * H - u * V) * scale];
  };

  const deck = (h: number): Project2D => (x, z) => xyz(x, z, h);
  const screen = (d: number): Project2D => (x, y) =>
    xyz(x, y * cs - (d + 4.25) * sn, lid * 0.79 - 2.87 + y * sn + (d + 4.25) * cs);
  const s = screen(0);
  const a = deck(0);
  const strokeEnergy = tap.l + tap.r;

  c.save();
  c.translate(52, 95 + (1 - rise) * 33 + 6.6 * Math.sin(Math.PI * open) + 0.52 * Math.sin(t * 2.45));
  c.scale(0.87 + 0.165 * rise, 0.87 + 0.165 * rise);

  const shell: readonly [number, number, number, number, number] = [-w, 0, width, depth, round];
  const edgeStops: ColorStop[] = [0, 0.18, 0.37, 0.44, 0.8, 1].map((off, i) => [off, L.edge[i]!]);
  const edge = pointLine(c, a(-w, depth), a(w, 0), edgeStops);
  const deckFill = pointLine(c, a(-w, depth), a(w, 5), L.deck);
  const table = drawProjectedSlab(c, deck, shell, base, Math.min(2.7, base * 0.42), edge, L.rim, deckFill);

  c.save();
  c.clip(table);
  const [shx, shy] = a(0, 9);
  drawSoftGlow(c, shx, shy, 96, 25, L.shade, 0.41, -0.48);

  const keys: { x: number; z: number; keyWidth: number; paw: number; push: number; height: number }[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 7; col += 1) {
      if (row === 2 && col > 1 && col < 5) continue;
      const wide = row === 2 && col === 1;
      const keyWidth = wide ? 55.3 : 12.7;
      const x = -48.95 + col * 14.2;
      const z = 15.5 + row * 14.85;
      const paw = row === 2 ? (col === 0 ? 0 : wide ? 1 : -1) : -1;
      const push = paw === 0 ? tap.l : paw === 1 ? tap.r : 0;
      keys.push({ x, z, keyWidth, paw, push, height: 2.2 - 1.71 * push });
    }
  }

  fillProjectedRect(c, a, -51.7, 12.9, 103.4, 47.7, 5.6, pointLine(c, a(-52, 56), a(52, 9.6), L.bed));
  const keySide = pointLine(c, a(-45, 46), a(44, 11), L.keywall);
  const keyTop = pointLine(c, a(-43, 54), a(39, 26), L.key);

  const deckLow = deck(0.13);
  for (let i = keys.length - 1; i >= 0; i -= 1) {
    const key = keys[i]!;
    fillProjectedRect(c, deckLow, key.x, key.z, key.keyWidth, 12.74, 2.68, keySide);
    if (key.push > 0.02) {
      fillProjectedRect(c, deck(key.height * 0.65), key.x, key.z, key.keyWidth, 12.65, 2.68, keySide);
    }
    fillProjectedRect(
      c,
      deck(key.height),
      key.x + 0.18,
      key.z + 0.18,
      key.keyWidth - 0.36,
      12.22,
      2.68,
      key.push > 0.35 ? L.pushed : keyTop,
    );
  }

  const [d1x, d1y] = a(-31, 15);
  const [d2x, d2y] = a(-13, 46);
  const [d3x, d3y] = a(-37, 53);
  const [d4x, d4y] = a(3, 55);
  drawSoftGlow(c, d1x, d1y, 67, 25, L.shade, 0.36, -0.47);
  drawSoftGlow(c, d2x, d2y, 56, 25, L.bounce, (darkTheme ? 0.41 : 0.15) * open, -0.47);
  drawSoftGlow(c, d3x, d3y, 21, 8, LAPTOP_KEY_GLOW, 0.33 * tap.l, -0.47);
  drawSoftGlow(c, d4x, d4y, 28, 12, LAPTOP_KEY_GLOW, 0.33 * tap.r, -0.47);
  c.restore();

  // Alternating matching-color cat paws tapping keys
  if (hand > 0.005) {
    const pawKeys = keys.filter((k) => k.paw >= 0).reverse();
    const pawPlacements = pawKeys.map((key) => {
      const press = key.push;
      const x = key.x + key.keyWidth * 0.5 + (key.paw ? 9.8 : 0);
      const z = key.z + 6.3 + (key.paw ? 4.75 : 0);
      const turn = key.paw ? 0.09 : -0.13;
      const off = key.paw * 1.7;
      const angle = turn + (1 - press) * 0.065 * Math.sin(t * 5.3 + off);
      const stand = (8.5 + 0.68 * Math.sin(t * 4.8 + off)) * (1 - press) + 10 * (1 - hand);
      const raised = xyz(x + 1.6 * (1 - press) * Math.sin(t * 5.2 + off), z, key.height + stand);
      const at = xyz(x, z, key.height);
      const scale = key.paw ? 0.83 : 0.96;
      const shown = key.paw ? hand * (pose.rightPaw ?? 1) : hand;
      drawSoftGlow(c, at[0], at[1], 18.6 - 5.7 * press, 7.2 - 3.7 * press, LAPTOP_PAW_SHADOW, (0.38 + 0.51 * press) * shown, -0.28);
      return { raised, angle, scale, press, shown };
    });
    for (const paw of pawPlacements) {
      const h = 14.1 * paw.scale * (1 - 0.107 * paw.press);
      c.save();
      c.globalAlpha *= paw.shown;
      c.translate(
        paw.raised[0] - 7 * (1 - hand) + h * Math.sin(paw.angle),
        paw.raised[1] - h * Math.cos(paw.angle),
      );
      c.scale(paw.scale, paw.scale);
      drawPaw(c, paw.angle, paw.press, skin);
      c.restore();
    }
  }

  // Ultrabook lid + brushed aluminum texture + back emblem
  const sideGrad = pointLine(c, s(-w, 0), s(-w, height), L.flank);
  const lidFill = pointLine(c, s(-w, height), s(w, 4), L.pearl);
  const face = drawProjectedSlab(
    c,
    screen,
    [-w, 0, width, height, round],
    lid,
    Math.min(lid * 0.42, 2.6),
    sideGrad,
    L.rim,
    lidFill,
  );

  c.save();
  c.clip(face);
  const [w1x, w1y] = s(w - 6, height - 1);
  const [b1x, b1y] = s(-w, 27);
  const [s1x, s1y] = s(-2, -3);
  drawSoftGlow(c, w1x, w1y, 56, 38, L.warm, darkTheme ? 0.45 : 0.27, -0.44);
  drawSoftGlow(c, b1x, b1y, 19, 69, L.bounce, 0.37 + 0.076 * strokeEnergy, 0.28);
  drawSoftGlow(c, s1x, s1y, 62, 15, L.shade, 0.32, -0.46);

  const pattern = getBrushedPattern(c);
  if (pattern) {
    c.fillStyle = pattern;
    c.fillRect(-160, -210, 320, 420);
  }

  const ly = height * 0.51;
  const lr = 6.15;
  const [lpx, lpy] = s(0, ly);
  drawSoftGlow(
    c,
    lpx,
    lpy,
    13,
    13,
    darkTheme ? LAPTOP_CYAN_BOUNCE : SHADOW_LAPTOP,
    darkTheme ? 0.24 + 0.23 * strokeEnergy : 0.08,
  );
  fillProjectedRect(c, s, -lr, ly - lr - 0.67, lr * 2, lr * 2, lr * 0.55, LAPTOP_LOGO_BACK);
  fillProjectedRect(
    c,
    s,
    -lr,
    ly - lr,
    lr * 2,
    lr * 2,
    lr * 0.55,
    pointLine(c, s(-lr, ly + lr), s(lr, ly - lr), L.ink),
  );
  c.restore();
  c.restore();
}

/* ---------------- Short tail & British Shorthair head + eyes ---------------- */

export function drawShortTail(
  c: CanvasRenderingContext2D,
  pose: CatAvatarPose,
  skin: CatSkinPalette,
): void {
  const { pts, steps } = computeShortTailSpine(
    {
      time: pose.time,
      rise: pose.rise,
      beat: pose.beat,
      listen: pose.listen,
      asleep: pose.asleep,
      smile: pose.smile,
      doneTime: pose.doneTime,
      front: pose.front,
      tailState: pose.tailState,
    },
    SCRATCH_TAIL_PTS,
  );
  const last = steps * 3;

  c.save();
  c.translate(pose.cx + 1.5 * pose.rise, pose.cy);
  c.scale(pose.size * pose.scaleX, pose.size * pose.scaleY);

  let ex = 0;
  let ey = 0;
  const computeEdge = (j: number, sign: number): void => {
    const l = Math.max(0, j - 3);
    const r = Math.min(last, j + 3);
    const u = pts[r]! - pts[l]!;
    const v = pts[r + 1]! - pts[l + 1]!;
    const len = Math.hypot(u, v) || 1;
    const a = (sign * pts[j + 2]!) / len;
    ex = pts[j]! - a * v;
    ey = pts[j + 1]! + a * u;
  };

  c.beginPath();
  computeEdge(0, 1);
  c.moveTo(ex, ey);
  const trace = (start: number, dir: number, side: number) => {
    computeEdge(start, side);
    let px = ex;
    let py = ey;
    for (let i = 1; i <= steps; i += 1) {
      computeEdge(start + i * dir, side);
      c.quadraticCurveTo(px, py, (px + ex) * 0.5, (py + ey) * 0.5);
      px = ex;
      py = ey;
    }
    c.lineTo(px, py);
  };

  trace(0, 3, 1);
  const tipAng = Math.atan2(pts[last + 1]! - pts[last - 2]!, pts[last]! - pts[last - 3]!);
  c.arc(pts[last]!, pts[last + 1]!, pts[last + 2]!, tipAng + Math.PI * 0.5, tipAng - Math.PI * 0.5, true);
  trace(last, -3, -1);
  c.closePath();

  c.save();
  c.clip();
  const rx = pts[0]!;
  const ry = pts[1]!;
  const tx = pts[last]!;
  const ty = pts[last + 1]!;
  c.fillStyle = applyStops(c.createLinearGradient(rx + 8, ry + 10, tx, ty), skin.tailStops);
  c.fillRect(Math.min(rx, tx) - 42, Math.min(ry, ty) - 42, Math.abs(tx - rx) + 84, Math.abs(ty - ry) + 84);
  drawSoftGlow(c, tx, ty, 32, 32, skin.tailTipGlow, 0.88);
  drawSoftGlow(c, rx - 4, ry + 2, 34, 34, skin.tailRootShade, 0.42);
  c.restore();
  c.restore();
}

function drawCatEye(c: CanvasRenderingContext2D, eye: CatEyePose, eyeColor: string): void {
  if (eye.alpha <= 0.005) return;
  c.save();
  c.globalAlpha *= clamp(eye.alpha, 0, 1);
  c.transform(eye.a, eye.b, eye.c, eye.d, eye.x, eye.y);
  if (eye.tiltDeg) c.rotate(eye.tiltDeg * DEG);
  c.fillStyle = eyeColor;
  c.strokeStyle = eyeColor;

  if (eye.joy > 0.01) {
    const t = eye.joy;
    const thick = Math.min(eye.w, eye.h) * (1 - t) + 9 * t;
    const half = (eye.w - thick) * 0.5 + 3 * t;
    const vert = (1 - t) * Math.max(0, (eye.h - eye.w) / 2);
    c.beginPath();
    c.moveTo(-half, 3 * t - vert);
    c.quadraticCurveTo(0, 3 * t - 18.7 * t, half, 3 * t + vert);
    c.lineWidth = thick;
    c.lineCap = "round";
    c.stroke();
  } else {
    const hw = eye.w * 0.5;
    const hh = eye.h * 0.5;
    const radius = Math.min(hw, hh);
    c.beginPath();
    if (typeof c.roundRect === "function") {
      c.roundRect(-hw, -hh, eye.w, eye.h, radius);
    } else {
      c.moveTo(-hw + radius, -hh);
      c.lineTo(hw - radius, -hh);
      c.arcTo(hw, -hh, hw, -hh + radius, radius);
      c.lineTo(hw, hh - radius);
      c.arcTo(hw, hh, hw - radius, hh, radius);
      c.lineTo(-hw + radius, hh);
      c.arcTo(-hw, hh, -hw, hh - radius, radius);
      c.lineTo(-hw, -hh + radius);
      c.arcTo(-hw, -hh, -hw + radius, -hh, radius);
      c.closePath();
    }
    c.fill();
  }
  c.restore();
}

function drawCatHead(
  c: CanvasRenderingContext2D,
  pose: CatAvatarPose,
  skin: CatSkinPalette,
  drawHeadset?: DrawHeadset,
): void {
  const headPath = getHeadPath();
  c.save();
  c.translate(pose.cx, pose.cy);
  c.scale(pose.size * pose.scaleX, pose.size * pose.scaleY);
  c.rotate(pose.lean);

  const gcx = 2.4 + 6.4 * pose.gx;
  const gcy = 2.0 + 6.4 * pose.gy;
  c.fillStyle = applyStops(c.createRadialGradient(gcx, gcy, 0, gcx, gcy, 110.8), skin.headStops);
  c.fill(headPath);

  c.save();
  c.clip(headPath);
  if (pose.glow > 0.01) {
    drawSoftGlow(c, 39.1, 79.4, 56.2, 27, skin.screenBounce, pose.glow * 0.34);
  }
  drawCatEye(c, pose.eyes[0], skin.eyeColor);
  drawCatEye(c, pose.eyes[1], skin.eyeColor);
  c.restore();
  drawHeadset?.(c);
  c.restore();
}

/** Draws in the space of the head, right after it, so it moves with the head and stays behind the laptop. */
export type DrawHeadset = (c: CanvasRenderingContext2D) => void;

/** Draws in the space of the scene, once behind the head and once in front of it, behind the laptop. */
export type DrawNameCard = (c: CanvasRenderingContext2D, skin: CatSkinPalette, behindHead: boolean) => void;

export interface RenderCatCanvasOptions {
  readonly browserDesk?: typeof import("./browserDesk").drawBrowserDesk;
  readonly drawHeadset?: DrawHeadset;
  readonly drawNameCard?: DrawNameCard;
  readonly colorId?: AssistantAvatarColorId;
  readonly darkTheme?: boolean;
  readonly viewBoxMode?: "tight" | "full";
  readonly showTail?: boolean;
  readonly showShadow?: boolean;
  /**
   * Logical reference dimension in backing pixels (`size * dpr`) when rendering onto an
   * oversized bleed canvas so the cat head stays bold while the short tail and ultrabook
   * have generous room without ever clipping against canvas edges.
   */
  readonly referencePx?: number;
}

/** Paint a complete HiDPI frame of Doko (British Shorthair + Short Tail + Ultrabook) onto a Canvas 2D surface. */
export function renderCatAvatarCanvas(
  canvas: HTMLCanvasElement,
  pose: CatAvatarPose,
  opts: RenderCatCanvasOptions = {},
): void {
  const c = canvas.getContext("2d");
  if (!c) return;

  const width = canvas.width;
  const height = canvas.height;
  if (width <= 0 || height <= 0) return;

  const color = AVATAR_COLOR_BY_ID.get(opts.colorId ?? DEFAULT_AVATAR_COLOR) ?? AVATAR_COLOR_BY_ID.get(DEFAULT_AVATAR_COLOR)!;
  const darkTheme = Boolean(opts.darkTheme);
  const skin = resolveCatSkinPalette(color, darkTheme);
  const showTail = opts.showTail ?? true;
  const showShadow = opts.showShadow ?? true;

  // Keep camera span constant across rest and typing on bleed canvases so opening/closing the
  // ultrabook never causes a jarring head-size zoom pop.
  const hasBleedCanvas = opts.referencePx !== undefined && opts.referencePx > 0;
  const span = hasBleedCanvas
    ? opts.viewBoxMode === "full"
      ? 266
      : 262
    : 372;

  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, width, height);

  c.save();
  c.translate(width * 0.5, height * 0.5);
  const refPx = hasBleedCanvas ? opts.referencePx! : Math.min(width, height);
  const scale = refPx / span;
  c.scale(scale, scale);

  if (pose.browsing && opts.browserDesk) {
    opts.browserDesk(c, pose, skin, darkTheme, opts.drawHeadset);
    opts.drawNameCard?.(c, skin, false);
    c.restore();
    return;
  }

  // Gentle optical centering for the left-side short tail, pulling left slightly when laptop rises on right
  if (showTail) {
    c.translate(11 - 12 * pose.rise, 1 - 3 * pose.rise);
  } else {
    c.translate(-14 * pose.rise, -4 * pose.rise);
  }

  if (showShadow) {
    c.save();
    const b = 1 + pose.cy * 0.002;
    drawSoftGlow(c, pose.front ? 0 : -4, 108 + pose.rise * 18, 88 * b, 9.6 * b, skin.shadowTint, darkTheme ? 0.14 : 0.155);
    if (pose.rise > 0.01) {
      drawSoftGlow(c, 34, 132, 76, 6.5, SHADOW_LAPTOP, pose.rise * (darkTheme ? 0.12 : 0.155));
    }
    c.restore();
  }

  if (showTail) {
    drawShortTail(c, pose, skin);
  }

  opts.drawNameCard?.(c, skin, true);
  drawCatHead(c, pose, skin, opts.drawHeadset);
  opts.drawNameCard?.(c, skin, false);

  if (pose.rise > 0.001) {
    if (pose.rise >= 0.58) {
      drawUltrabook(c, pose, skin, darkTheme, scale);
    } else if (typeof document !== "undefined") {
      if (!cachedHingeLayer) cachedHingeLayer = document.createElement("canvas");
      if (cachedHingeLayer.width !== width || cachedHingeLayer.height !== height) {
        cachedHingeLayer.width = width;
        cachedHingeLayer.height = height;
      }
      const layer = cachedHingeLayer.getContext("2d");
      if (layer) {
        layer.setTransform(1, 0, 0, 1, 0, 0);
        layer.clearRect(0, 0, width, height);
        layer.setTransform(c.getTransform());
        drawUltrabook(layer, pose, skin, darkTheme, scale);
        c.save();
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.globalAlpha = easeRange(0, 0.58, pose.rise);
        c.drawImage(cachedHingeLayer, 0, 0);
        c.restore();
      }
    }
  }

  c.restore();
}
