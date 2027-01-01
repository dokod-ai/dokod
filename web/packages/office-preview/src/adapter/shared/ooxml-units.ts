const EMU_PER_PX = 9_525;
const HALF_POINT_PER_PX = 1.5;
const POINT_PER_PX = 0.75;
const PT100_PER_PX = 75;
const TWIP_PER_PX = 15;
const WORD_SINGLE_LINE_HEIGHT = 1.2;
const WORD_SINGLE_LINE_SPACING = 240;

export type OoxmlUnit = "emu" | "halfPoint" | "pt100" | "twip";

export function numberFromString(
  value: string | number | undefined
): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (!value?.trim()) {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function truthyOoxml(value: string | undefined): boolean | undefined {
  if (!value?.trim()) {
    return undefined;
  }

  return !["0", "false", "none", "off"].includes(value.trim().toLowerCase());
}

export function ooxmlMeasureToPx(
  value: string | number | undefined,
  unit: OoxmlUnit
): number | undefined {
  const parsed = numberFromString(value);
  if (parsed === undefined) {
    return undefined;
  }

  switch (unit) {
    case "emu":
      return parsed / EMU_PER_PX;
    case "halfPoint":
      return parsed / HALF_POINT_PER_PX;
    case "pt100":
      return parsed / PT100_PER_PX;
    case "twip":
      return parsed / TWIP_PER_PX;
  }
}

export function emuToPx(
  value: string | number | undefined
): number | undefined {
  return ooxmlMeasureToPx(value, "emu");
}

export function halfPointsToPx(
  value: string | number | undefined
): number | undefined {
  return ooxmlMeasureToPx(value, "halfPoint");
}

export function pointsToPx(
  value: string | number | undefined
): number | undefined {
  const parsed = numberFromString(value);
  return parsed === undefined ? undefined : parsed / POINT_PER_PX;
}

export function pt100ToPx(
  value: string | number | undefined
): number | undefined {
  return ooxmlMeasureToPx(value, "pt100");
}

export function twipsToPx(
  value: string | number | undefined
): number | undefined {
  return ooxmlMeasureToPx(value, "twip");
}

export function wordAutoLineHeight(
  value: string | number | undefined,
  scale = 1
): number | undefined {
  const parsed = numberFromString(value);
  if (parsed === undefined) {
    return undefined;
  }

  return (parsed / WORD_SINGLE_LINE_SPACING) * WORD_SINGLE_LINE_HEIGHT * scale;
}

export function wordAnchorDistanceToPx(
  value: string | number | undefined
): number | undefined {
  return emuToPx(value);
}

export function wordAnchorPositionOffsetToPx(
  value: string | number | undefined
): number | undefined {
  return emuToPx(value);
}
