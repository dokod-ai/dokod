import { colorFromOoxml } from "./color";
import { numberFromString } from "./units";

const BORDER_STYLE_MAP: Record<string, string> = {
  dashed: "dashed",
  dashSmallGap: "dashed",
  dotted: "dotted",
  double: "double",
  nil: "none",
  none: "none",
  single: "solid",
  thick: "solid"
};

const CSS_PX_PER_POINT = 96 / 72;

function borderWidthPx(style: string, size: string | undefined): number {
  const eighthPoints = numberFromString(size) ?? 4;
  const widthPoints =
    Math.max(0, eighthPoints / 8) * (style === "thick" ? 2 : 1);
  const widthPx = widthPoints * CSS_PX_PER_POINT;
  return Math.max(1, Math.round(widthPx * 1000) / 1000);
}

export function borderFromOoxml(
  style: string | undefined,
  color: string | undefined,
  size: string | undefined
): string | undefined {
  const normalizedStyle = style?.trim();
  if (
    !normalizedStyle ||
    normalizedStyle === "none" ||
    normalizedStyle === "nil"
  ) {
    return undefined;
  }

  const width = borderWidthPx(normalizedStyle, size);
  const cssStyle = BORDER_STYLE_MAP[normalizedStyle] ?? "solid";
  const cssColor = colorFromOoxml(color) ?? "#aeb7c2";
  return `${width}px ${cssStyle} ${cssColor}`;
}
