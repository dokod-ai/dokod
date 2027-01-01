export interface DrawingMlVisualAttribute {
  name?: string;
  value?: string;
}

export interface DrawingMlVisualColorSource {
  preset?: string;
  rgb?: string;
  scheme?: string;
  system?: string;
  systemLast?: string;
  transforms?: DrawingMlVisualAttribute[];
  value?: string;
}

export interface DrawingMlVisualGradientStopSource {
  color?: DrawingMlVisualColorSource;
  position?: string;
}

export interface DrawingMlVisualBlipFillSource {
  embedRelationshipId?: string;
  linkRelationshipId?: string;
  sourceRectangleBottom?: string;
  sourceRectangleLeft?: string;
  sourceRectangleRight?: string;
  sourceRectangleTop?: string;
}

export interface DrawingMlVisualFillSource {
  blip?: DrawingMlVisualBlipFillSource;
  color?: DrawingMlVisualColorSource;
  gradientAngle?: string;
  gradientStops?: DrawingMlVisualGradientStopSource[];
  patternBackgroundColor?: DrawingMlVisualColorSource;
  patternForegroundColor?: DrawingMlVisualColorSource;
  patternPreset?: string;
  type?: string;
}

export interface DrawingMlVisualLineEndSource {
  type?: string;
}

export interface DrawingMlVisualLineDashStopSource {
  dash?: string;
  space?: string;
}

export interface DrawingMlVisualLineSource {
  alignment?: string;
  cap?: string;
  compound?: string;
  customDash?: DrawingMlVisualLineDashStopSource[];
  fill?: DrawingMlVisualFillSource;
  headEnd?: DrawingMlVisualLineEndSource;
  presetDash?: string;
  tailEnd?: DrawingMlVisualLineEndSource;
  width?: string;
}

export interface DrawingMlVisualShadowSource {
  blurRadius?: string;
  color?: DrawingMlVisualColorSource;
  direction?: string;
  distance?: string;
}

export interface DrawingMlVisualGlowSource {
  color?: DrawingMlVisualColorSource;
  radius?: string;
}

export interface DrawingMlVisualSoftEdgeSource {
  radius?: string;
}

export interface DrawingMlVisualEffectPropertiesSource {
  glow?: DrawingMlVisualGlowSource;
  outerShadow?: DrawingMlVisualShadowSource;
  softEdge?: DrawingMlVisualSoftEdgeSource;
}

export interface DrawingMlVisualMetadataSource {
  effectProperties?: DrawingMlVisualEffectPropertiesSource;
  fill?: DrawingMlVisualFillSource;
  line?: DrawingMlVisualLineSource;
  pictureFill?: DrawingMlVisualFillSource;
  resolvedFill?: DrawingMlVisualFillSource;
  resolvedLine?: DrawingMlVisualLineSource;
}

export interface DrawingMlVisualColor {
  color: string;
  opacity?: number;
}

export interface DrawingMlVisualGradientStop extends DrawingMlVisualColor {
  offset: number;
}

export interface DrawingMlVisualImageCrop {
  bottom: number;
  left: number;
  right: number;
  top: number;
  visibleHeight: number;
  visibleWidth: number;
}

export interface DrawingMlVisualFill {
  angleDeg?: number;
  color?: string;
  imageCrop?: DrawingMlVisualImageCrop;
  imageRelationshipId?: string;
  kind:
    | "gradient"
    | "group"
    | "image"
    | "none"
    | "pattern"
    | "solid"
    | "unknown";
  opacity?: number;
  pattern?: {
    backgroundColor?: string;
    foregroundColor?: string;
    preset?: string;
  };
  stops?: DrawingMlVisualGradientStop[];
}

export interface DrawingMlVisualLine {
  alignment?: string;
  beginArrow?: string;
  cap?: CanvasLineCap;
  color?: string;
  compound?: string;
  dash?: string;
  dashArray?: number[];
  endArrow?: string;
  opacity?: number;
  widthPx?: number;
}

export interface DrawingMlVisualShadow {
  blurPx?: number;
  color?: string;
  offsetXPx?: number;
  offsetYPx?: number;
  opacity?: number;
}

export interface DrawingMlVisualGlow {
  color?: string;
  opacity?: number;
  radiusPx?: number;
}

export interface DrawingMlVisualSoftEdge {
  radiusPx?: number;
}

const PRESET_COLORS: Record<string, string> = {
  aliceBlue: "#F0F8FF",
  black: "#000000",
  blue: "#0000FF",
  cyan: "#00FFFF",
  dkBlue: "#00008B",
  dkCyan: "#008B8B",
  dkGray: "#A9A9A9",
  dkGreen: "#006400",
  dkMagenta: "#8B008B",
  dkRed: "#8B0000",
  dkYellow: "#808000",
  gray: "#808080",
  green: "#008000",
  ltBlue: "#ADD8E6",
  ltCyan: "#E0FFFF",
  ltGray: "#D3D3D3",
  ltGreen: "#90EE90",
  ltMagenta: "#FF77FF",
  ltRed: "#FF6666",
  ltYellow: "#FFFFE0",
  magenta: "#FF00FF",
  red: "#FF0000",
  transparent: "transparent",
  white: "#FFFFFF",
  yellow: "#FFFF00"
};

function finiteNumber(value: string | number | undefined): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (!value?.trim()) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function definedEntries<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entryValue]) => entryValue !== undefined)
  ) as T;
}

export function drawingMlEmuToPx(
  value: string | number | undefined
): number | undefined {
  const emu = finiteNumber(value);
  return emu === undefined ? undefined : emu / 9525;
}

export function drawingMlAngleToDegrees(
  value: string | number | undefined
): number | undefined {
  const angle = finiteNumber(value);
  return angle === undefined ? undefined : angle / 60000;
}

function percent100000(value: string | number | undefined): number | undefined {
  const parsed = finiteNumber(value);
  return parsed === undefined ? undefined : parsed / 100000;
}

function clampOpacity(value: number | undefined): number | undefined {
  return value === undefined ? undefined : Math.max(0, Math.min(1, value));
}

function transformValue(
  transforms: DrawingMlVisualAttribute[] | undefined,
  name: string
): string | undefined {
  return transforms?.find((transform) => transform.name === name)?.value;
}

export function drawingMlVisualColor(
  color: DrawingMlVisualColorSource | undefined
): DrawingMlVisualColor | undefined {
  const raw =
    color?.rgb ??
    color?.value ??
    color?.systemLast ??
    color?.system ??
    color?.preset;
  const normalized = raw?.trim();
  if (!normalized) {
    return undefined;
  }

  const cssColor =
    /^[0-9a-f]{6}$/iu.test(normalized) || /^[0-9a-f]{8}$/iu.test(normalized)
      ? `#${normalized.slice(-6)}`
      : (PRESET_COLORS[normalized] ?? normalized);
  const alpha = percent100000(transformValue(color?.transforms, "alpha"));
  const alphaMod = percent100000(transformValue(color?.transforms, "alphaMod"));
  const alphaOff = percent100000(transformValue(color?.transforms, "alphaOff"));
  const opacity = clampOpacity(
    (alpha ?? 1) * (alphaMod ?? 1) + (alphaOff ?? 0)
  );

  return {
    color: cssColor,
    ...(opacity === undefined || opacity === 1 ? {} : { opacity })
  };
}

function visualFillKind(
  type: string | undefined,
  fill: DrawingMlVisualFillSource
): DrawingMlVisualFill["kind"] {
  switch (type) {
    case "none":
    case "noFill":
      return "none";
    case "blip":
    case "blipFill":
      return "image";
    case "gradFill":
    case "gradient":
      return "gradient";
    case "grpFill":
      return "group";
    case "pattFill":
    case "pattern":
      return "pattern";
    case "solid":
    case "solidFill":
    case "":
    case undefined:
      return fill.blip ? "image" : "solid";
    default:
      return fill.color ||
        fill.patternForegroundColor ||
        fill.patternBackgroundColor
        ? "solid"
        : "unknown";
  }
}

function visualBlipSourceRectangle(
  blip: DrawingMlVisualBlipFillSource | undefined
): DrawingMlVisualImageCrop | undefined {
  const left = percent100000(blip?.sourceRectangleLeft) ?? 0;
  const right = percent100000(blip?.sourceRectangleRight) ?? 0;
  const top = percent100000(blip?.sourceRectangleTop) ?? 0;
  const bottom = percent100000(blip?.sourceRectangleBottom) ?? 0;
  if (left === 0 && right === 0 && top === 0 && bottom === 0) {
    return undefined;
  }

  const clampedLeft = Math.max(0, Math.min(0.999, left));
  const clampedRight = Math.max(0, Math.min(0.999, right));
  const clampedTop = Math.max(0, Math.min(0.999, top));
  const clampedBottom = Math.max(0, Math.min(0.999, bottom));
  const visibleWidth = 1 - clampedLeft - clampedRight;
  const visibleHeight = 1 - clampedTop - clampedBottom;
  return visibleWidth > 0 && visibleHeight > 0
    ? {
        bottom: clampedBottom,
        left: clampedLeft,
        right: clampedRight,
        top: clampedTop,
        visibleHeight,
        visibleWidth
      }
    : undefined;
}

export function drawingMlVisualFill(
  fill: DrawingMlVisualFillSource | undefined
): DrawingMlVisualFill | undefined {
  if (!fill) {
    return undefined;
  }

  const kind = visualFillKind(fill.type, fill);
  if (kind === "none") {
    return { kind };
  }

  const color = drawingMlVisualColor(fill.color);
  if (kind === "gradient") {
    const stops = (fill.gradientStops ?? []).flatMap((stop) => {
      const stopColor = drawingMlVisualColor(stop.color);
      const offset = percent100000(stop.position);
      return stopColor && offset !== undefined
        ? [{ ...stopColor, offset: Math.max(0, Math.min(1, offset)) }]
        : [];
    });
    return {
      angleDeg: drawingMlAngleToDegrees(fill.gradientAngle),
      ...(color ? { color: color.color, opacity: color.opacity } : {}),
      kind,
      ...(stops.length ? { stops } : {})
    };
  }

  if (kind === "pattern") {
    const foreground =
      drawingMlVisualColor(fill.patternForegroundColor) ?? color;
    const background = drawingMlVisualColor(fill.patternBackgroundColor);
    return {
      ...(foreground
        ? { color: foreground.color, opacity: foreground.opacity }
        : {}),
      kind,
      pattern: {
        backgroundColor: background?.color,
        foregroundColor: foreground?.color,
        preset: fill.patternPreset || undefined
      }
    };
  }

  if (kind === "image") {
    const imageCrop = visualBlipSourceRectangle(fill.blip);
    return {
      ...(color ? { color: color.color, opacity: color.opacity } : {}),
      ...(imageCrop ? { imageCrop } : {}),
      imageRelationshipId:
        fill.blip?.embedRelationshipId ?? fill.blip?.linkRelationshipId,
      kind
    };
  }

  return color
    ? { color: color.color, kind, opacity: color.opacity }
    : { kind };
}

export function drawingMlVisualFillFromMetadata(
  metadata: DrawingMlVisualMetadataSource | undefined
): DrawingMlVisualFill | undefined {
  return drawingMlVisualFill(metadata?.resolvedFill ?? metadata?.fill);
}

function visualArrowType(value: string | undefined): string | undefined {
  return value && value !== "none" ? value : undefined;
}

function visualLineCap(value: string | undefined): CanvasLineCap | undefined {
  switch (value) {
    case "rnd":
    case "round":
      return "round";
    case "sq":
    case "square":
      return "square";
    case "flat":
      return "butt";
    default:
      return undefined;
  }
}

export function drawingMlLineDashArray(
  dash: string | undefined,
  widthPx = 1
): number[] | undefined {
  switch (dash) {
    case "dot":
      return [widthPx, widthPx * 3];
    case "sysDot":
      return [widthPx, widthPx];
    case "dash":
      return [widthPx * 4, widthPx * 3];
    case "sysDash":
      return [widthPx * 3, widthPx];
    case "lgDash":
      return [widthPx * 8, widthPx * 3];
    case "dashDot":
      return [widthPx * 4, widthPx * 3, widthPx, widthPx * 3];
    case "lgDashDot":
      return [widthPx * 8, widthPx * 3, widthPx, widthPx * 3];
    case "lgDashDotDot":
      return [
        widthPx * 8,
        widthPx * 3,
        widthPx,
        widthPx * 3,
        widthPx,
        widthPx * 3
      ];
    default:
      return undefined;
  }
}

export function drawingMlVisualLine(
  line: DrawingMlVisualLineSource | undefined
): DrawingMlVisualLine | undefined {
  if (!line || line.fill?.type === "none" || line.fill?.type === "noFill") {
    return undefined;
  }

  const fill = drawingMlVisualFill(line.fill);
  const widthPx = drawingMlEmuToPx(line.width);
  const dash = line.presetDash || line.customDash?.[0]?.dash || undefined;
  const visualLine = {
    alignment: line.alignment || undefined,
    beginArrow: visualArrowType(line.headEnd?.type),
    cap: visualLineCap(line.cap),
    color: fill?.color,
    compound: line.compound || undefined,
    dash,
    dashArray: drawingMlLineDashArray(dash, widthPx ?? 1),
    endArrow: visualArrowType(line.tailEnd?.type),
    opacity: fill?.opacity,
    widthPx
  };

  return Object.values(visualLine).some((value) => value !== undefined)
    ? definedEntries(visualLine)
    : undefined;
}

export function drawingMlVisualLineFromMetadata(
  metadata: DrawingMlVisualMetadataSource | undefined
): DrawingMlVisualLine | undefined {
  return drawingMlVisualLine(metadata?.resolvedLine ?? metadata?.line);
}

export function drawingMlVisualOuterShadow(
  metadata: DrawingMlVisualMetadataSource | undefined
): DrawingMlVisualShadow | undefined {
  const shadow = metadata?.effectProperties?.outerShadow;
  if (!shadow) {
    return undefined;
  }

  const color = drawingMlVisualColor(shadow.color);
  const distancePx = drawingMlEmuToPx(shadow.distance);
  const blurPx = drawingMlEmuToPx(shadow.blurRadius);
  if (!color && distancePx === undefined && blurPx === undefined) {
    return undefined;
  }

  const directionDeg = drawingMlAngleToDegrees(shadow.direction) ?? 45;
  const radians = (directionDeg * Math.PI) / 180;
  return definedEntries({
    blurPx,
    color: color?.color,
    offsetXPx:
      distancePx === undefined ? undefined : Math.cos(radians) * distancePx,
    offsetYPx:
      distancePx === undefined ? undefined : Math.sin(radians) * distancePx,
    opacity: color?.opacity
  });
}

export function drawingMlVisualGlow(
  metadata: DrawingMlVisualMetadataSource | undefined
): DrawingMlVisualGlow | undefined {
  const glow = metadata?.effectProperties?.glow;
  if (!glow) {
    return undefined;
  }
  const color = drawingMlVisualColor(glow.color);
  const radiusPx = drawingMlEmuToPx(glow.radius);
  return color || radiusPx !== undefined
    ? definedEntries({ color: color?.color, opacity: color?.opacity, radiusPx })
    : undefined;
}

export function drawingMlVisualSoftEdge(
  metadata: DrawingMlVisualMetadataSource | undefined
): DrawingMlVisualSoftEdge | undefined {
  const radiusPx = drawingMlEmuToPx(
    metadata?.effectProperties?.softEdge?.radius
  );
  return radiusPx === undefined ? undefined : { radiusPx };
}
