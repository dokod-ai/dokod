/*
 * Lightweight static British Shorthair (英短) SVG frame & data-URL generator.
 * Intentionally decoupled from the animated avatar engine so Workbench shell navigation icons
 * and compact avatars never pull animation tables or canvas shaders into the shell bundle.
 */

import { CAT_HEAD_PATH } from "./catGeometry";
import { EYE_H, EYE_W, eyePoses, type HeadGaze } from "./face";
import { r2 } from "./math";
import { AVATAR_COLOR_BY_ID, DEFAULT_AVATAR_COLOR, type AssistantAvatarGradientStop } from "./skins";

/** Resting sphere/head reference radius in viewBox units. */
const AVATAR_RADIUS = 100;
/** Full viewBox half-side. */
export const AVATAR_VIEWBOX_FULL = 158;
/** Tight viewBox half-side for compact inline SVG avatar slots (paired with overflow: visible). */
export const AVATAR_VIEWBOX_TIGHT = 114;
/**
 * Circular-safe viewBox half-side for standalone <img> data URLs.
 * British Shorthair ear tips sit at radius ~120.2 from (0, 0), so vb = 124 guarantees
 * ears are never clipped even inside `border-radius: 50%` circular <img> containers.
 */
const CAT_IMG_SAFE_VIEWBOX = 124;
/** Gentle cat-proportioned 3/4 resting gaze (avoids pushing eyes into the -71 crown). */
const CAT_REST_GAZE: HeadGaze = { yaw: 6, pitch: 3, roll: -4 };

const INK_DARK_FILL = "#ffffff";
const INK_DARK_EYE = "#141417";

function capsulePath(w: number, h: number): string {
  const hw = Math.max(w, 0.01) / 2;
  const hh = Math.max(h, 0.01) / 2;
  const r = Math.min(hw, hh);
  return (
    `M${r2(-hw)} ${r2(-hh + r)}` +
    `A${r2(r)} ${r2(r)} 0 0 1 ${r2(-hw + r)} ${r2(-hh)}` +
    `L${r2(hw - r)} ${r2(-hh)}` +
    `A${r2(r)} ${r2(r)} 0 0 1 ${r2(hw)} ${r2(-hh + r)}` +
    `L${r2(hw)} ${r2(hh - r)}` +
    `A${r2(r)} ${r2(r)} 0 0 1 ${r2(hw - r)} ${r2(hh)}` +
    `L${r2(-hw + r)} ${r2(hh)}` +
    `A${r2(r)} ${r2(r)} 0 0 1 ${r2(-hw)} ${r2(hh - r)}Z`
  );
}

interface RenderedEye {
  readonly d: string;
  readonly matrix: string;
  readonly alpha: number;
}

interface AssistantAvatarFrame {
  readonly bodyPath: string;
  readonly bodyAlpha: number;
  readonly eyes: readonly RenderedEye[];
}

const staticFrameCache = new Map<string, AssistantAvatarFrame>();

/** Deterministic frozen British Shorthair frame for static icons, nav glyphs, and reduced motion. */
export function sampleStaticAssistantFrame(opts: { frontFacing?: boolean } = {}): AssistantAvatarFrame {
  const frontFacing = Boolean(opts.frontFacing);
  const key = frontFacing ? "front" : "rest";
  const cached = staticFrameCache.get(key);
  if (cached) return cached;

  const gaze = frontFacing ? { yaw: 0, pitch: 0, roll: 0 } : CAT_REST_GAZE;
  const eyeD = capsulePath(EYE_W * AVATAR_RADIUS, EYE_H * AVATAR_RADIUS);
  const poses = eyePoses(gaze, AVATAR_RADIUS);
  const eyes: RenderedEye[] = poses.map((ep) => ({
    d: eyeD,
    matrix: `matrix(${r2(ep.a)} ${r2(ep.b)} ${r2(ep.c)} ${r2(ep.d)} ${r2(ep.x)} ${r2(ep.y)})`,
    alpha: ep.depth > 0 ? 1 : 0,
  }));

  const frame: AssistantAvatarFrame = {
    bodyPath: CAT_HEAD_PATH,
    bodyAlpha: 1,
    eyes,
  };
  staticFrameCache.set(key, frame);
  return frame;
}

function renderStandaloneCatSvg(opts: {
  colorHex: string;
  eyeHex: string;
  gradientStops?: readonly AssistantAvatarGradientStop[];
  size?: number;
  viewBoxMode?: "tight" | "full";
  frontFacing?: boolean;
}): string {
  const frame = sampleStaticAssistantFrame({ frontFacing: opts.frontFacing });
  const vb = opts.viewBoxMode === "full" ? AVATAR_VIEWBOX_FULL : CAT_IMG_SAFE_VIEWBOX;
  const size = opts.size ?? 64;

  const defs: string[] = [`<clipPath id="b"><path d="${frame.bodyPath}"/></clipPath>`];
  const bodyGradId = opts.gradientStops?.length
    ? `body-grad-${opts.gradientStops.map((s) => s.color.replace(/[^0-9a-zA-Z]/g, "")).join("-")}`
    : null;
  const bodyFill = bodyGradId ? `url(#${bodyGradId})` : opts.colorHex;
  if (bodyGradId && opts.gradientStops?.length) {
    const stops = opts.gradientStops
      .map((s) => `<stop offset="${s.offset}" stop-color="${s.color}"/>`)
      .join("");
    defs.push(
      `<radialGradient id="${bodyGradId}" cx="50%" cy="50%" r="52%" fx="50%" fy="50%">${stops}</radialGradient>`,
    );
  }

  const eyesSvg = frame.eyes
    .map(
      (e) =>
        `<path d="${e.d}" transform="${e.matrix}" opacity="${e.alpha.toFixed(3)}" fill="${opts.eyeHex}"/>`,
    )
    .join("");

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-vb} ${-vb} ${vb * 2} ${vb * 2}" width="${size}" height="${size}">` +
    `<defs>${defs.join("")}</defs>` +
    `<g opacity="${frame.bodyAlpha}">` +
    `<path d="${frame.bodyPath}" fill="${bodyFill}"/>` +
    `<g clip-path="url(#b)">${eyesSvg}</g>` +
    `</g>` +
    `</svg>`
  );
}

const svgDataUrlCache = new Map<string, string>();

function isDarkDocumentTheme(): boolean {
  if (typeof document === "undefined") return false;
  const theme = document.documentElement.getAttribute("data-theme");
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

/** Static SVG data URL for <img> consumers matching the locked British Shorthair silhouette. */
export function renderStaticAssistantSvgDataUrl(opts: {
  colorId?: string;
  frontFacing?: boolean;
  darkTheme?: boolean;
} = {}): string {
  const colorId = opts.colorId ?? DEFAULT_AVATAR_COLOR;
  const frontFacing = Boolean(opts.frontFacing);
  const darkTheme = opts.darkTheme ?? isDarkDocumentTheme();
  const color = AVATAR_COLOR_BY_ID.get(colorId) ?? AVATAR_COLOR_BY_ID.get(DEFAULT_AVATAR_COLOR)!;
  const darkAdaptive = Boolean(color.adaptive && darkTheme);
  const key = `${color.id}|${darkAdaptive ? "dark" : "light"}|${frontFacing ? "front" : "rest"}`;
  const cached = svgDataUrlCache.get(key);
  if (cached) return cached;

  const svg = renderStandaloneCatSvg({
    colorHex: darkAdaptive ? INK_DARK_FILL : color.staticHex,
    eyeHex: darkAdaptive ? INK_DARK_EYE : color.staticEyeHex,
    gradientStops: color.gradientStops,
    size: 64,
    viewBoxMode: "tight",
    frontFacing,
  });
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  svgDataUrlCache.set(key, url);
  return url;
}
