import type { DocxRenderTextStyle } from "@dokod/office-render/docx/model";

const FALSE_TEXT_DECORATION_VALUES = new Set(["0", "false", "none", "off"]);
const FALSE_STRIKE_VALUES = new Set([
  ...FALSE_TEXT_DECORATION_VALUES,
  "nostrike"
]);
const DOUBLE_STRIKE_VALUES = new Set([
  "1",
  "true",
  "dstrike",
  "doublestrike",
  "dblstrike"
]);

export function underlineFromOoxml(
  value: string | undefined
): Pick<DocxRenderTextStyle, "underline" | "underlineStyle"> {
  const normalized = value?.trim();
  if (!normalized || FALSE_TEXT_DECORATION_VALUES.has(normalized)) {
    return {};
  }

  return {
    underline: true,
    underlineStyle: normalized
  };
}

export function strikeFromOoxml(
  value: string | undefined,
  doubleStrike?: string | undefined
): Pick<DocxRenderTextStyle, "strike" | "strikeStyle"> {
  const normalizedDoubleStrike = doubleStrike?.trim();
  if (
    normalizedDoubleStrike &&
    !FALSE_TEXT_DECORATION_VALUES.has(normalizedDoubleStrike.toLowerCase())
  ) {
    return {
      strike: true,
      strikeStyle: "double"
    };
  }

  const normalized = value?.trim();
  if (!normalized || FALSE_STRIKE_VALUES.has(normalized.toLowerCase())) {
    return {};
  }

  return {
    strike: true,
    strikeStyle: DOUBLE_STRIKE_VALUES.has(normalized.toLowerCase())
      ? "double"
      : normalized
  };
}
