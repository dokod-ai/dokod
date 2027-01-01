/*
 * Curated Bencho-style luminous circular orb color palette (6 presets).
 */

export type AssistantAvatarColorId =
  | "ink"
  | "sky"
  | "lime"
  | "gold"
  | "amber"
  | "purple";

export interface AssistantAvatarGradientStop {
  readonly offset: string;
  readonly color: string;
}

export interface AssistantAvatarColorDef {
  readonly id: AssistantAvatarColorId;
  readonly bodyFill: string;
  readonly eyeFill: string;
  readonly swatch: string;
  readonly staticHex: string;
  readonly staticEyeHex: string;
  readonly gradientStops?: readonly AssistantAvatarGradientStop[];
  readonly adaptive?: boolean;
}

function orbColor(
  id: Exclude<AssistantAvatarColorId, "ink">,
  stops: readonly AssistantAvatarGradientStop[],
  accentHex: string,
): AssistantAvatarColorDef {
  const cssStops = stops.map((stop) => `${stop.color} ${stop.offset}`).join(", ");
  return {
    id,
    bodyFill: accentHex,
    eyeFill: "#ffffff",
    swatch: `radial-gradient(circle, ${cssStops})`,
    staticHex: accentHex,
    staticEyeHex: "#ffffff",
    gradientStops: stops,
  };
}

export const AVATAR_COLORS: readonly AssistantAvatarColorDef[] = [
  {
    id: "ink",
    bodyFill: "var(--assistant-avatar-ink, #1d1d1f)",
    eyeFill: "var(--assistant-avatar-ink-eye, #ffffff)",
    swatch: "var(--assistant-avatar-ink, #1d1d1f)",
    staticHex: "#1d1d1f",
    staticEyeHex: "#ffffff",
    adaptive: true,
  },
  orbColor(
    "sky",
    [
      { offset: "0%", color: "#3d5def" },
      { offset: "40%", color: "#5288f0" },
      { offset: "76%", color: "#65b9f1" },
      { offset: "100%", color: "#72cdf1" },
    ],
    "#5288f0",
  ),
  orbColor(
    "lime",
    [
      { offset: "0%", color: "#12b5a0" },
      { offset: "40%", color: "#43c995" },
      { offset: "76%", color: "#8ddc86" },
      { offset: "100%", color: "#b0e67e" },
    ],
    "#43c995",
  ),
  orbColor(
    "gold",
    [
      { offset: "0%", color: "#e8850c" },
      { offset: "40%", color: "#f5aa28" },
      { offset: "76%", color: "#fad055" },
      { offset: "100%", color: "#fce88b" },
    ],
    "#f5aa28",
  ),
  orbColor(
    "amber",
    [
      { offset: "0%", color: "#f03d97" },
      { offset: "40%", color: "#f55c8b" },
      { offset: "76%", color: "#fa8679" },
      { offset: "100%", color: "#fb9d72" },
    ],
    "#f55c8b",
  ),
  orbColor(
    "purple",
    [
      { offset: "0%", color: "#8b3bef" },
      { offset: "40%", color: "#af58dd" },
      { offset: "76%", color: "#d87cc5" },
      { offset: "100%", color: "#ea91bc" },
    ],
    "#af58dd",
  ),
];

export const AVATAR_COLOR_BY_ID = new Map<string, AssistantAvatarColorDef>(AVATAR_COLORS.map((c) => [c.id, c]));
export const DEFAULT_AVATAR_COLOR: AssistantAvatarColorId = "ink";
