import { themeColorSchemeKey } from "../shared/theme-colors";

const HIGHLIGHT_COLORS: Record<string, string> = {
  black: "#000000",
  blue: "#0000ff",
  cyan: "#00ffff",
  darkBlue: "#000080",
  darkCyan: "#008080",
  darkGray: "#808080",
  darkGreen: "#008000",
  darkMagenta: "#800080",
  darkRed: "#800000",
  darkYellow: "#808000",
  green: "#00ff00",
  lightGray: "#c0c0c0",
  magenta: "#ff00ff",
  red: "#ff0000",
  white: "#ffffff",
  yellow: "#ffff00"
};

export interface OoxmlThemeColorScheme {
  colorSchemeAccent1?: string;
  colorSchemeAccent2?: string;
  colorSchemeAccent3?: string;
  colorSchemeAccent4?: string;
  colorSchemeAccent5?: string;
  colorSchemeAccent6?: string;
  colorSchemeBackground1?: string;
  colorSchemeBackground2?: string;
  colorSchemeFollowedHyperlink?: string;
  colorSchemeHyperlink?: string;
  colorSchemeText1?: string;
  colorSchemeText2?: string;
}

function normalizedRgb(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized && /^[0-9a-f]{6}$/iu.test(normalized)
    ? normalized
    : undefined;
}

function twoDigitHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, "0");
}

function colorTransformPercent(value: string | undefined): number | undefined {
  const parsed = value?.trim() ? Number.parseInt(value.trim(), 10) : undefined;
  if (parsed === undefined || !Number.isFinite(parsed)) {
    return undefined;
  }

  return Math.max(0, Math.min(100000, parsed));
}

function transformChannelForDrawingMlTint(
  channel: number,
  tint: number
): number {
  return channel + (255 - channel) * (1 - tint / 100000);
}

function transformChannelForDrawingMlShade(
  channel: number,
  shade: number
): number {
  return channel * (shade / 100000);
}

function applyDrawingMlColorTransform(
  rgb: string,
  options: {
    luminanceModulation?: string | undefined;
    luminanceOffset?: string | undefined;
    shade?: string | undefined;
    tint?: string | undefined;
  }
): string {
  const tint = colorTransformPercent(options.tint);
  const shade =
    tint === undefined ? colorTransformPercent(options.shade) : undefined;
  const luminanceModulation = colorTransformPercent(
    options.luminanceModulation
  );
  const luminanceOffset = colorTransformPercent(options.luminanceOffset);

  if (
    tint === undefined &&
    shade === undefined &&
    luminanceModulation === undefined &&
    luminanceOffset === undefined
  ) {
    return rgb;
  }

  const transformChannel = (channel: number): number => {
    let transformed = channel;
    if (shade !== undefined) {
      transformed = transformChannelForDrawingMlShade(transformed, shade);
    } else if (tint !== undefined) {
      transformed = transformChannelForDrawingMlTint(transformed, tint);
    }
    if (luminanceModulation !== undefined) {
      transformed *= luminanceModulation / 100000;
    }
    if (luminanceOffset !== undefined) {
      transformed += 255 * (luminanceOffset / 100000);
    }
    return transformed;
  };

  const red = Number.parseInt(rgb.slice(0, 2), 16);
  const green = Number.parseInt(rgb.slice(2, 4), 16);
  const blue = Number.parseInt(rgb.slice(4, 6), 16);
  return `${twoDigitHex(transformChannel(red))}${twoDigitHex(transformChannel(green))}${twoDigitHex(transformChannel(blue))}`;
}

export function colorFromOoxml(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  if (!normalized || normalized === "auto" || normalized === "none") {
    return undefined;
  }

  if (normalizedRgb(normalized)) {
    return `#${normalized}`;
  }

  return HIGHLIGHT_COLORS[normalized] ?? undefined;
}

function drawingMlThemeColorFromOoxml(
  themeColor: string | undefined,
  scheme: OoxmlThemeColorScheme | undefined,
  options: {
    luminanceModulation?: string | undefined;
    luminanceOffset?: string | undefined;
    shade?: string | undefined;
    tint?: string | undefined;
  } = {}
): string | undefined {
  const key = themeColorSchemeKey(themeColor);
  const rgb = normalizedRgb(key ? scheme?.[key] : undefined);
  return rgb ? `#${applyDrawingMlColorTransform(rgb, options)}` : undefined;
}

export function drawingMlColorFromOoxml(
  value: string | undefined,
  themeColor: string | undefined,
  scheme: OoxmlThemeColorScheme | undefined,
  options: {
    luminanceModulation?: string | undefined;
    luminanceOffset?: string | undefined;
    shade?: string | undefined;
    tint?: string | undefined;
  } = {}
): string | undefined {
  return (
    drawingMlThemeColorFromOoxml(themeColor, scheme, options) ??
    colorFromOoxml(value)
  );
}

export function fillFromOoxml(value: string | undefined): string | undefined {
  return colorFromOoxml(value);
}
