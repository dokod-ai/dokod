export type ImageAnnotationTool = "pen" | "arrow" | "rect" | "text";

/** Normalized [0..1] coordinates relative to the natural image dimensions. */
export interface ImageAnnotationPoint {
  readonly x: number;
  readonly y: number;
}

export interface PenAnnotation {
  readonly id: string;
  readonly kind: "pen";
  readonly color: string;
  readonly points: readonly ImageAnnotationPoint[];
}

export interface ArrowAnnotation {
  readonly id: string;
  readonly kind: "arrow";
  readonly color: string;
  readonly start: ImageAnnotationPoint;
  readonly end: ImageAnnotationPoint;
}

export interface RectAnnotation {
  readonly id: string;
  readonly kind: "rect";
  readonly color: string;
  readonly start: ImageAnnotationPoint;
  readonly end: ImageAnnotationPoint;
}

export interface TextAnnotation {
  readonly id: string;
  readonly kind: "text";
  readonly color: string;
  readonly position: ImageAnnotationPoint;
  readonly text: string;
}

export type ImageAnnotationItem =
  | PenAnnotation
  | ArrowAnnotation
  | RectAnnotation
  | TextAnnotation;

export interface ImageAnnotationSwatch {
  readonly id: "crimson" | "terracotta" | "cobalt" | "sage" | "orchid" | "ink" | "chalk";
  readonly hex: string;
  /** True when the color itself is dark and needs a light outline halo for legibility. */
  readonly dark: boolean;
}

/**
 * Low-saturation annotation palette calibrated to @dokod/ui-system Bencho chroma
 * so marks read cleanly on screenshots without neon visual noise.
 */
export const IMAGE_ANNOTATION_SWATCHES: readonly ImageAnnotationSwatch[] = [
  { id: "crimson", hex: "#C24D4F", dark: false },
  { id: "terracotta", hex: "#C77542", dark: false },
  { id: "cobalt", hex: "#3B6CC8", dark: false },
  { id: "sage", hex: "#3F8C5E", dark: false },
  { id: "orchid", hex: "#9D70B5", dark: false },
  { id: "ink", hex: "#1D1D1F", dark: true },
  { id: "chalk", hex: "#F5F5F7", dark: false },
] as const;

export const DEFAULT_ANNOTATION_COLOR = IMAGE_ANNOTATION_SWATCHES[0]!.hex;

export function isDarkAnnotationColor(hex: string): boolean {
  const normalized = hex.trim().toLowerCase();
  const match = IMAGE_ANNOTATION_SWATCHES.find((swatch) => swatch.hex.toLowerCase() === normalized);
  if (match) return match.dark;
  const raw = normalized.replace(/^#/, "");
  if (raw.length !== 6) return false;
  const r = Number.parseInt(raw.slice(0, 2), 16);
  const g = Number.parseInt(raw.slice(2, 4), 16);
  const b = Number.parseInt(raw.slice(4, 6), 16);
  if (![r, g, b].every(Number.isFinite)) return false;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance < 0.34;
}
