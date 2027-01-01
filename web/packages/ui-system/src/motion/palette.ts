export const BENCHO_CHROMA_HUES = [
  "blue",
  "orchid",
  "orange",
  "amber",
  "green",
  "lemon",
  "red",
] as const;

export type BenchoChromaHue = (typeof BENCHO_CHROMA_HUES)[number];

/** Alias kept for ergonomic imports across Expressive components. */
export type ExpressiveHue = BenchoChromaHue;
export const EXPRESSIVE_HUES = BENCHO_CHROMA_HUES;

export interface ExpressiveHueTokens {
  /** Vivid pure Bencho chroma fill (used for data bars, 8px dots, and crisp icons). */
  readonly solid: string;
  /** High-contrast foreground text on solid fill. */
  readonly onSolid: string;
  /** Readable accent ink when used on text or icons. */
  readonly fg: string;
  /** Neutral Bencho monochrome chip wash (never muddy colored boxes). */
  readonly chipBg: string;
  /** Subtle desaturated fallback when a sibling item is dimmed during hover. */
  readonly dimmed: string;
}

export function getExpressiveHueTokens(hue: ExpressiveHue): ExpressiveHueTokens {
  return {
    solid: `var(--chroma-${hue})`,
    onSolid: `var(--chroma-${hue}-on-solid)`,
    fg: `var(--chroma-${hue}-fg)`,
    chipBg: "var(--ink-wash-6)",
    dimmed: `color-mix(in srgb, var(--chroma-${hue}) 26%, var(--card))`,
  };
}
