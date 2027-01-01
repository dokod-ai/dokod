import { pointsToPx } from "./units";

const CSS_LENGTH_PATTERN = /^\s*([+-]?(?:\d+|\d*\.\d+))\s*([a-z%]*)\s*$/iu;

export function vmlStyleProperty(
  style: string | undefined,
  property: string
): string | undefined {
  if (!style?.trim()) {
    return undefined;
  }

  const normalizedProperty = property.trim().toLowerCase();
  for (const declaration of style.split(";")) {
    const separatorIndex = declaration.indexOf(":");
    if (separatorIndex < 0) {
      continue;
    }

    const name = declaration.slice(0, separatorIndex).trim().toLowerCase();
    if (name !== normalizedProperty) {
      continue;
    }

    const value = declaration.slice(separatorIndex + 1).trim();
    return value ? value : undefined;
  }

  return undefined;
}

export function vmlCssLengthToPx(
  value: string | undefined
): number | undefined {
  const match = CSS_LENGTH_PATTERN.exec(value ?? "");
  if (!match) {
    return undefined;
  }

  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) {
    return undefined;
  }

  let px: number | undefined;
  switch ((match[2] || "px").toLowerCase()) {
    case "":
    case "px":
      px = amount;
      break;
    case "pt":
      px = pointsToPx(amount);
      break;
    case "pc":
      px = pointsToPx(amount * 12);
      break;
    case "in":
      px = amount * 96;
      break;
    case "cm":
      px = (amount * 96) / 2.54;
      break;
    case "mm":
      px = (amount * 96) / 25.4;
      break;
    default:
      return undefined;
  }

  return px === undefined ? undefined : Number(px.toFixed(4));
}

export function vmlShapeStyleLengthPx(
  style: string | undefined,
  property: "height" | "width"
): number | undefined {
  return vmlCssLengthToPx(vmlStyleProperty(style, property));
}

export function vmlShapeStyleHasAbsolutePosition(
  style: string | undefined
): boolean {
  const position = vmlStyleProperty(style, "position")?.toLowerCase();
  return position === "absolute" || position === "fixed";
}
