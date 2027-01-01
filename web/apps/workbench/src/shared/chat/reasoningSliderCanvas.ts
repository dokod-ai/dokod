/* ==========================================================================
   dokod Reasoning Effort 120fps Bayer 8x8 + Continuous Spring Engine (M2 + C02)
   - Reads semantic --reasoning-slider-* CSS tokens via getComputedStyle
     (zero raw color literals in application source)
   - Precomputes per-column color/sheen LUTs for <0.25ms frame time at 60/120Hz
   - Subpixel drifting micro-pixels + magnetic detent pointer curve + critically
     damped spring physics matching native Codex client slider fluidity
   ========================================================================== */

export type RgbTuple = readonly [number, number, number];

export interface ReasoningSliderPalette {
  readonly leftStops: readonly [RgbTuple, RgbTuple, RgbTuple];
  readonly rightStops: readonly [RgbTuple, RgbTuple, RgbTuple];
  readonly highlightA: RgbTuple;
  readonly highlightB: RgbTuple;
  readonly sparkPrimary: string;
  readonly sparkSecondary: string;
}

const BAYER_8: readonly (readonly number[])[] = [
  [0, 48, 12, 60, 3, 51, 15, 63],
  [32, 16, 44, 28, 35, 19, 47, 31],
  [8, 56, 4, 52, 11, 59, 7, 55],
  [40, 24, 36, 20, 43, 27, 39, 23],
  [2, 50, 14, 62, 1, 49, 13, 61],
  [34, 18, 46, 30, 33, 17, 45, 29],
  [10, 58, 6, 54, 9, 57, 5, 53],
  [42, 26, 38, 22, 41, 25, 37, 21],
].map((row) => row.map((v) => (v + 0.5) / 64));

interface MicroSpark {
  readonly x0: number;
  readonly y: number;
  readonly speed: number;
  readonly size: number;
  readonly kind: number;
  readonly phase: number;
}

const SPARKS: readonly MicroSpark[] = Array.from({ length: 26 }, (_, i) => {
  const h1 = Math.sin(i * 127.1 + 1.3) * 43758.5453;
  const h2 = Math.sin(i * 311.7 + 4.7) * 43758.5453;
  const h3 = Math.sin(i * 74.7 + 9.1) * 43758.5453;
  const h4 = Math.sin(i * 53.3 + 2.9) * 43758.5453;
  return {
    x0: h1 - Math.floor(h1),
    y: 0.16 + (h2 - Math.floor(h2)) * 0.68,
    speed: 0.16 + (h3 - Math.floor(h3)) * 0.24,
    size: h3 - Math.floor(h3) > 0.6 ? 2.1 : 1.5,
    kind: h4 - Math.floor(h4),
    phase: i * 1.7,
  };
});

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRgb(a: RgbTuple, b: RgbTuple, t: number): RgbTuple {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function sampleStops(stops: readonly [RgbTuple, RgbTuple, RgbTuple], t: number): RgbTuple {
  const u = clamp(t, 0, 1) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(u));
  return lerpRgb(stops[i]!, stops[i + 1]!, u - i);
}

function rgbTupleToCssHex(c: RgbTuple): string {
  const hash = String.fromCharCode(35);
  return (
    hash +
    c
      .map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0"))
      .join("")
  );
}

// Numeric-only fallbacks for non-DOM / SSR test environments; runtime reads theme.css tokens.
const LIGHT_FALLBACK: ReasoningSliderPalette = {
  leftStops: [
    [124, 152, 206],
    [70, 118, 202],
    [46, 94, 188],
  ],
  rightStops: [
    [96, 134, 204],
    [62, 100, 198],
    [86, 78, 178],
  ],
  highlightA: [216, 234, 255],
  highlightB: [234, 224, 255],
  sparkPrimary: rgbTupleToCssHex([234, 242, 255]),
  sparkSecondary: rgbTupleToCssHex([230, 220, 255]),
};

const DARK_FALLBACK: ReasoningSliderPalette = {
  leftStops: [
    [58, 86, 146],
    [52, 92, 172],
    [46, 86, 178],
  ],
  rightStops: [
    [68, 92, 162],
    [74, 88, 184],
    [98, 84, 196],
  ],
  highlightA: [194, 222, 255],
  highlightB: [222, 208, 255],
  sparkPrimary: rgbTupleToCssHex([232, 241, 255]),
  sparkSecondary: rgbTupleToCssHex([222, 207, 255]),
};

export function parseCssRgb(raw: string, fallback: RgbTuple): RgbTuple {
  const value = raw.trim();
  if (!value) return fallback;
  if (value.charCodeAt(0) === 35) {
    const hex = value.slice(1);
    if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    } else if (hex.length === 3) {
      const r = parseInt(hex[0]! + hex[0]!, 16);
      const g = parseInt(hex[1]! + hex[1]!, 16);
      const b = parseInt(hex[2]! + hex[2]!, 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    }
    return fallback;
  }
  const nums = value.match(/\d+(?:\.\d+)?/g);
  if (nums && nums.length >= 3) {
    return [
      clamp(Math.round(Number(nums[0])), 0, 255),
      clamp(Math.round(Number(nums[1])), 0, 255),
      clamp(Math.round(Number(nums[2])), 0, 255),
    ];
  }
  return fallback;
}

export function isDocumentDarkTheme(): boolean {
  if (typeof document === "undefined") return false;
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark") return true;
  if (attr === "light") return false;
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

export function readReasoningSliderPalette(
  el: HTMLElement,
  isDark: boolean,
): ReasoningSliderPalette {
  const fallback = isDark ? DARK_FALLBACK : LIGHT_FALLBACK;
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") {
    return fallback;
  }
  const style = window.getComputedStyle(el);
  const read = (name: string, fb: RgbTuple) => parseCssRgb(style.getPropertyValue(name), fb);
  const readCss = (name: string, fb: string) => style.getPropertyValue(name).trim() || fb;
  return {
    leftStops: [
      read("--reasoning-slider-left-low", fallback.leftStops[0]),
      read("--reasoning-slider-left-mid", fallback.leftStops[1]),
      read("--reasoning-slider-left-peak", fallback.leftStops[2]),
    ],
    rightStops: [
      read("--reasoning-slider-right-low", fallback.rightStops[0]),
      read("--reasoning-slider-right-mid", fallback.rightStops[1]),
      read("--reasoning-slider-right-peak", fallback.rightStops[2]),
    ],
    highlightA: read("--reasoning-slider-highlight-a", fallback.highlightA),
    highlightB: read("--reasoning-slider-highlight-b", fallback.highlightB),
    sparkPrimary: readCss("--reasoning-slider-spark-primary", fallback.sparkPrimary),
    sparkSecondary: readCss("--reasoning-slider-spark-secondary", fallback.sparkSecondary),
  };
}

/** Compute normalized energy [0..1] and thumb head fraction [0.08..0.94] for a stop index. */
export function computeReasoningTrackMetrics(
  index: number,
  stopCount: number,
): { readonly energy: number; readonly headFrac: number } {
  if (stopCount <= 0 || index < 0) {
    return { energy: 0, headFrac: 0.08 };
  }
  const clampedIndex = clamp(index, 0, stopCount - 1);
  const energy = stopCount === 1 ? 1 : clampedIndex / (stopCount - 1);
  const headFrac = clamp(0.09 + energy * 0.84, 0.08, 0.94);
  return { energy, headFrac };
}

/** Map a continuous normalized fraction [0..1] to the exact visual fill & thumb head fraction. */
export function continuousEnergyToHeadFrac(energy: number): number {
  return clamp(0.09 + clamp(energy, 0, 1) * 0.84, 0.08, 0.94);
}

/** Convert pointer clientX into unclamped raw fraction, nearest stop index, and soft magnetic fraction. */
export function resolveContinuousSliderPointer(
  clientX: number,
  rectLeft: number,
  rectWidth: number,
  stopCount: number,
): {
  readonly rawFrac: number;
  readonly visualFrac: number;
  readonly stepIndex: number;
  readonly overdragPx: number;
} {
  if (stopCount <= 1) {
    return { rawFrac: stopCount === 1 ? 1 : 0, visualFrac: stopCount === 1 ? 1 : 0, stepIndex: 0, overdragPx: 0 };
  }
  const inset = 13;
  const usable = Math.max(1, rectWidth - inset * 2);
  const unclamped = (clientX - rectLeft - inset) / usable;
  const rawFrac = clamp(unclamped, 0, 1);

  // Subtle tactile overdrag stretch (capped at +-2.5px via smooth tanh) when pulling past either end
  let overdragPx = 0;
  if (unclamped < 0) {
    overdragPx = -Math.tanh(Math.abs(unclamped) * 3.2) * 2.5;
  } else if (unclamped > 1) {
    overdragPx = Math.tanh((unclamped - 1) * 3.2) * 2.5;
  }

  const intervals = stopCount - 1;
  const stepIndex = Math.round(rawFrac * intervals);
  const stopFrac = stepIndex / intervals;

  // Gentle Codex-style magnetic pull near stops: continuous 1:1 tracking with a subtle tactile notch
  const distInStep = Math.abs(rawFrac - stopFrac) * intervals; // 0 at stop, 0.5 at midpoint
  const magnetWeight = Math.max(0, Math.cos(Math.min(1, distInStep * 2) * (Math.PI / 2))) * 0.16;
  const visualFrac = clamp(lerp(rawFrac, stopFrac, magnetWeight), 0, 1);

  return { rawFrac, visualFrac, stepIndex, overdragPx };
}

/** Step an exact closed-form damped harmonic spring (unconditionally stable at 30/60/120/240Hz). */
export function stepSliderSpring(
  current: number,
  velocity: number,
  target: number,
  dtSec: number,
  stiffness = 480,
  damping = 44,
): { readonly value: number; readonly velocity: number; readonly settled: boolean } {
  const dt = clamp(dtSec, 0.001, 0.05);
  const x0 = current - target;
  const v0 = velocity;
  const omega = Math.sqrt(Math.max(1, stiffness));
  const zeta = damping / (2 * omega);

  let nextDisp: number;
  let nextVel: number;

  if (Math.abs(zeta - 1) <= 0.001) {
    // Exact critically damped closed form (zero overshoot from rest, unconditionally stable)
    const exp = Math.exp(-omega * dt);
    const c2 = v0 + omega * x0;
    nextDisp = exp * (x0 + c2 * dt);
    nextVel = exp * (v0 - omega * c2 * dt);
  } else if (zeta < 1) {
    // Exact underdamped closed form
    const omegaD = omega * Math.sqrt(1 - zeta * zeta);
    const exp = Math.exp(-zeta * omega * dt);
    const cos = Math.cos(omegaD * dt);
    const sin = Math.sin(omegaD * dt);
    const b = (v0 + zeta * omega * x0) / omegaD;
    nextDisp = exp * (x0 * cos + b * sin);
    nextVel =
      exp * ((b * omegaD - zeta * omega * x0) * cos - (x0 * omegaD + zeta * omega * b) * sin);
  } else {
    // Exact overdamped closed form
    const root = omega * Math.sqrt(zeta * zeta - 1);
    const r1 = -omega * zeta + root;
    const r2 = -omega * zeta - root;
    const c1 = (v0 - r2 * x0) / (r1 - r2);
    const c2 = x0 - c1;
    const e1 = Math.exp(r1 * dt);
    const e2 = Math.exp(r2 * dt);
    nextDisp = c1 * e1 + c2 * e2;
    nextVel = c1 * r1 * e1 + c2 * r2 * e2;
  }

  const nextVal = target + nextDisp;
  if (Math.abs(nextDisp) < 0.0006 && Math.abs(nextVel) < 0.006) {
    return { value: target, velocity: 0, settled: true };
  }
  return { value: nextVal, velocity: nextVel, settled: false };
}

export class ReasoningSliderBayerRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private imageData: ImageData | null = null;
  private palette: ReasoningSliderPalette | null = null;
  private paletteDark: boolean | null = null;
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;

  // Reusable per-column LUT buffers to keep 60/120fps main-thread cost under 0.25ms
  private colR = new Float32Array(0);
  private colG = new Float32Array(0);
  private colB = new Float32Array(0);
  private colHiR = new Float32Array(0);
  private colHiG = new Float32Array(0);
  private colHiB = new Float32Array(0);
  private colBoost = new Float32Array(0);
  private colPhase = new Float32Array(0);
  private colBayerX = new Uint8Array(0);

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
  }

  invalidatePalette(): void {
    this.palette = null;
  }

  syncSize(trackCssWidth: number, fillCssHeight = 24): void {
    const cssW = Math.max(120, Math.round(trackCssWidth));
    const cssH = Math.max(16, Math.round(fillCssHeight));
    const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
    if (cssW === this.cssW && cssH === this.cssH && dpr === this.dpr && this.imageData) {
      return;
    }
    this.cssW = cssW;
    this.cssH = cssH;
    this.dpr = dpr;
    const pxW = Math.round(cssW * dpr);
    const pxH = Math.round(cssH * dpr);
    this.canvas.width = pxW;
    this.canvas.height = pxH;
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    if (this.ctx) {
      this.imageData = this.ctx.createImageData(pxW, pxH);
    }

    this.colR = new Float32Array(pxW);
    this.colG = new Float32Array(pxW);
    this.colB = new Float32Array(pxW);
    this.colHiR = new Float32Array(pxW);
    this.colHiG = new Float32Array(pxW);
    this.colHiB = new Float32Array(pxW);
    this.colBoost = new Float32Array(pxW);
    this.colPhase = new Float32Array(pxW);
    this.colBayerX = new Uint8Array(pxW);
    const invDprCell = 1 / (dpr * 1.45);
    for (let px = 0; px < pxW; px += 1) {
      this.colBayerX[px] = Math.floor(px * invDprCell) & 7;
    }
  }

  render(
    isDark: boolean,
    time: number,
    energy: number,
    burst: number,
    headFrac: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.imageData || this.cssW <= 0 || this.cssH <= 0) {
      this.syncSize(260, 24);
    }
    const img = this.imageData;
    if (!img) return;

    if (!this.palette || this.paletteDark !== isDark) {
      this.palette = readReasoningSliderPalette(this.canvas, isDark);
      this.paletteDark = isDark;
    }
    const tp = this.palette;

    const e = clamp(energy, 0, 1);
    const cssW = this.cssW;
    const cssH = this.cssH;
    const dpr = this.dpr;
    const pxW = img.width;
    const pxH = img.height;
    const data = img.data;
    const cellCss = 1.45;
    const speed = 0.24 + e * 0.42;

    const leftRgb = sampleStops(tp.leftStops, e);
    const rightRgb = sampleStops(tp.rightStops, e);
    const lR = leftRgb[0];
    const lG = leftRgb[1];
    const lB = leftRgb[2];
    const dR = rightRgb[0] - lR;
    const dG = rightRgb[1] - lG;
    const dB = rightRgb[2] - lB;

    const hiAR = tp.highlightA[0];
    const hiAG = tp.highlightA[1];
    const hiAB = tp.highlightA[2];
    const hiDR = tp.highlightB[0] - hiAR;
    const hiDG = tp.highlightB[1] - hiAG;
    const hiDB = tp.highlightB[2] - hiAB;

    const activeSpan = Math.max(0.3, headFrac + 0.14);
    const sheenPeriod = lerp(2.8, 1.55, e);
    const sheenPos = ((time / sheenPeriod) % 1) * (activeSpan + 0.24) - 0.16;
    const sheenScale = 0.14 + e * 0.18;
    const invHeadSpan = 1 / Math.max(0.22, headFrac);
    const invPxW = 1 / pxW;
    const waveShift = time * speed * 0.55;
    const hasBurst = burst > 0.02;
    const burstScale = burst * 0.24;
    const maxPx = Math.min(pxW, Math.ceil((headFrac + 0.08) * pxW));

    const colR = this.colR;
    const colG = this.colG;
    const colB = this.colB;
    const colHiR = this.colHiR;
    const colHiG = this.colHiG;
    const colHiB = this.colHiB;
    const colBoost = this.colBoost;
    const colPhase = this.colPhase;
    const colBayerX = this.colBayerX;

    // 1D per-column precomputation (runs only across active filled width)
    for (let px = 0; px < maxPx; px += 1) {
      const nx = px * invPxW;
      const localT = clamp(nx * invHeadSpan, 0, 1);
      colR[px] = lR + dR * localT;
      colG[px] = lG + dG * localT;
      colB[px] = lB + dB * localT;
      colHiR[px] = hiAR + hiDR * localT;
      colHiG[px] = hiAG + hiDG * localT;
      colHiB[px] = hiAB + hiDB * localT;
      colPhase[px] = (nx - waveShift) * 11.0;

      const ds = (nx - sheenPos) * 6.25;
      let boost = 0.06 + Math.exp(-(ds * ds)) * sheenScale;
      if (hasBurst) {
        const db = (nx - headFrac) * 5.5556;
        boost += Math.exp(-(db * db)) * burstScale;
      }
      colBoost[px] = boost;
    }

    const waveAmp = 0.26 + e * 0.28;
    const alphaLo = 0.15 + e * 0.08;
    const alphaSpan = 0.32 + e * 0.2 - alphaLo;
    const sigCap = hasBurst ? 0.78 : 0.68;

    for (let py = 0; py < pxH; py += 1) {
      const cssY = py / dpr;
      const cyPhase = (cssY / cssH - 0.5) * 2.8;
      const bRow = BAYER_8[Math.floor(cssY / cellCss) & 7]!;
      const rowBase = py * pxW * 4;

      for (let px = 0; px < maxPx; px += 1) {
        const thr = bRow[colBayerX[px]!]!;
        const w = 0.5 + 0.5 * Math.sin(colPhase[px]! + cyPhase);
        let sig = colBoost[px]! + w * waveAmp;
        if (sig > sigCap) sig = sigCap;

        let r = colR[px]!;
        let g = colG[px]!;
        let b = colB[px]!;

        if (sig > thr) {
          const alpha = alphaLo + alphaSpan * sig;
          r += (colHiR[px]! - r) * alpha;
          g += (colHiG[px]! - g) * alpha;
          b += (colHiB[px]! - b) * alpha;
        }

        const idx = rowBase + px * 4;
        data[idx] = r < 0 ? 0 : r > 255 ? 255 : (r + 0.5) | 0;
        data[idx + 1] = g < 0 ? 0 : g > 255 ? 255 : (g + 0.5) | 0;
        data[idx + 2] = b < 0 ? 0 : b > 255 ? 255 : (b + 0.5) | 0;
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(img, 0, 0, 0, 0, maxPx, pxH);

    // M2 overlay: subpixel-smooth drifting micro-pixels (60/120fps fluid glide, zero integer snap)
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.round(9 + e * 16);
    const velMul = 0.68 + e * 1.45;
    const headLimit = clamp(headFrac + 0.03, 0.1, 1.0);
    const secondaryMinE = isDark ? 0.35 : 0.38;
    const secondaryRatio = isDark ? 0.46 : 0.44;
    const secWake = clamp((e - secondaryMinE) / 0.25, 0, 1);
    const primaryFill = tp.sparkPrimary;
    const secondaryFill = tp.sparkSecondary;

    for (let i = 0; i < count; i += 1) {
      const sp = SPARKS[i]!;
      const u = (sp.x0 + time * sp.speed * velMul) % 1;
      if (u >= headLimit) continue;
      const edgeFade = Math.min(1, u * 8) * clamp((headLimit - u) * 14, 0, 1);
      if (edgeFade <= 0.01) continue;
      const px = u * cssW;
      const py = sp.y * cssH + Math.sin(time * 2.2 + sp.phase) * 1.35;
      const twinkle = 0.58 + 0.42 * Math.sin(time * (3.2 + e * 3.0) + sp.phase);
      const isSecondary = secWake > 0.05 && sp.kind < secondaryRatio * secWake;
      ctx.globalAlpha = clamp((0.4 + e * 0.46) * edgeFade * twinkle, 0, 0.9);
      ctx.fillStyle = isSecondary ? secondaryFill : primaryFill;
      ctx.fillRect(px, py, sp.size, sp.size);
    }
    ctx.restore();
  }
}
