import {
  type DrawingMlGeometryPathSource,
  drawingMlDrawCustomGeometryPath
} from "../../shared/drawingml-geometry";
import {
  drawingMlDrawPresetGeometryDecorations,
  drawingMlDrawPresetGeometryPath
} from "../../shared/drawingml-preset-geometry";
import {
  type DrawingMlVisualFill,
  type DrawingMlVisualLine,
  drawingMlVisualFillFromMetadata,
  drawingMlVisualGlow,
  drawingMlVisualLineFromMetadata,
  drawingMlVisualOuterShadow,
  drawingMlVisualSoftEdge
} from "../../shared/drawingml-visual";
import type {
  SpreadsheetRenderBorderSide,
  SpreadsheetRenderObject
} from "../model";
import { drawChart } from "./draw-chart";
import { drawShapeText } from "./draw-text";
import type { XlsxCellRect } from "./layout";
import type {
  XlsxSceneAutoFilterButton,
  XlsxSceneAutoFilterRange,
  XlsxSceneFreezeLine,
  XlsxSceneObject,
  XlsxSceneSparklineBar,
  XlsxSceneSparklineLine,
  XlsxSceneTable
} from "./scene";

export type XlsxCanvasImages = Record<string, CanvasImageSource>;

const TABLE_BORDER = "#5b9bd5";
const TABLE_FILL = "rgba(91, 155, 213, 0.10)";
const FILTER_BUTTON = "#667085";
const FILTER_RANGE_BORDER = "#5b9bd5";
const CHART_FILL = "#f8fafc";
const CHART_BORDER = "#98a2b3";
const FREEZE_LINE = "#98a2b3";
const TABLE_STYLE_ACCENTS = [
  "#5B9BD5",
  "#ED7D31",
  "#A5A5A5",
  "#FFC000",
  "#4472C4",
  "#70AD47"
];
const CELL_ICON_MARGIN_Y = 2;
const FILTER_BUTTON_ICON_SIZE = 20;

interface TablePalette {
  baseFill: string;
  border: string;
  headerFill: string;
  stripeFill: string;
}

function strokeBorder(
  ctx: CanvasRenderingContext2D,
  side: SpreadsheetRenderBorderSide | undefined,
  rect: XlsxCellRect
): void {
  if (!side) {
    return;
  }

  ctx.save();
  ctx.strokeStyle = side.color;
  if (side.style === "double") {
    strokeDoubleRectBorder(ctx, side, rect);
  } else {
    ctx.lineWidth = side.widthPx;
    ctx.setLineDash(dashPatternForBorderSide(side));
    ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
  }
  ctx.restore();
}

function strokeDoubleRectBorder(
  ctx: CanvasRenderingContext2D,
  side: SpreadsheetRenderBorderSide,
  rect: XlsxCellRect
): void {
  const offset = Math.max(1, side.widthPx);
  ctx.lineWidth = Math.max(1, Math.min(side.widthPx, 1.5));
  ctx.setLineDash([]);
  ctx.strokeRect(
    rect.x - offset,
    rect.y - offset,
    rect.width + offset * 2,
    rect.height + offset * 2
  );
  ctx.strokeRect(
    rect.x + offset,
    rect.y + offset,
    Math.max(0, rect.width - offset * 2),
    Math.max(0, rect.height - offset * 2)
  );
}

function dashPatternForBorderSide(side: SpreadsheetRenderBorderSide): number[] {
  switch (side.style) {
    case "dashDot":
      return [3, 3, 9, 3];
    case "dashDotDot":
      return [3, 3, 3, 3, 9, 3];
    case "dashed":
      return side.widthPx >= 2 ? [9, 3] : [3, 3];
    case "dotted":
      return [2, 2];
    case "hair":
      return [1, 1];
    default:
      return [];
  }
}

function insetRect(rect: XlsxCellRect, amount: number): XlsxCellRect {
  return {
    height: Math.max(0, rect.height - amount * 2),
    width: Math.max(0, rect.width - amount * 2),
    x: rect.x + amount,
    y: rect.y + amount
  };
}

function expandRect(rect: XlsxCellRect, amount: number): XlsxCellRect {
  return {
    height: rect.height + amount * 2,
    width: rect.width + amount * 2,
    x: rect.x - amount,
    y: rect.y - amount
  };
}

function clipToRect(ctx: CanvasRenderingContext2D, rect: XlsxCellRect): void {
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, Math.max(0, rect.width), Math.max(0, rect.height));
  ctx.clip();
}

export function drawSceneTables(
  ctx: CanvasRenderingContext2D,
  tables: XlsxSceneTable[]
): void {
  for (const {
    clipRect,
    columnStripeRects,
    headerRect,
    rect,
    stripeRects,
    table
  } of tables) {
    const palette = tablePalette(table.styleName);
    ctx.save();
    clipToRect(ctx, clipRect);
    ctx.fillStyle = palette.baseFill;
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    if (headerRect) {
      ctx.fillStyle = palette.headerFill;
      ctx.fillRect(
        headerRect.x,
        headerRect.y,
        headerRect.width,
        headerRect.height
      );
    }
    ctx.fillStyle = palette.stripeFill;
    for (const stripe of stripeRects) {
      ctx.fillRect(stripe.x, stripe.y, stripe.width, stripe.height);
    }
    for (const stripe of columnStripeRects) {
      ctx.fillRect(stripe.x, stripe.y, stripe.width, stripe.height);
    }
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(
      rect.x + 0.75,
      rect.y + 0.75,
      Math.max(0, rect.width - 1.5),
      Math.max(0, rect.height - 1.5)
    );
    ctx.restore();
  }
}

function tablePalette(styleName: string | undefined): TablePalette {
  const match = /^TableStyle(Light|Medium|Dark)(\d+)$/iu.exec(styleName ?? "");
  const category = match?.[1]?.toLowerCase();
  const number = match?.[2] ? Number.parseInt(match[2], 10) : 2;
  const accent =
    TABLE_STYLE_ACCENTS[Math.max(0, number - 2) % TABLE_STYLE_ACCENTS.length] ??
    TABLE_BORDER;

  switch (category) {
    case "dark":
      return {
        baseFill: rgba(accent, 0.12),
        border: accent,
        headerFill: darkenHex(accent, 0.35),
        stripeFill: rgba(accent, 0.22)
      };
    case "light":
      return {
        baseFill: rgba(accent, 0.035),
        border: rgba(accent, 0.72),
        headerFill: rgba(accent, 0.18),
        stripeFill: rgba(accent, 0.12)
      };
    case "medium":
    default:
      return {
        baseFill: TABLE_FILL,
        border: accent,
        headerFill: accent,
        stripeFill: rgba(accent, 0.18)
      };
  }
}

function rgba(hexColor: string, alpha: number): string {
  const rgb = hexToRgb(hexColor);
  return rgb
    ? `rgba(${rgb.red}, ${rgb.green}, ${rgb.blue}, ${alpha})`
    : TABLE_FILL;
}

function darkenHex(hexColor: string, amount: number): string {
  const rgb = hexToRgb(hexColor);
  if (!rgb) {
    return TABLE_BORDER;
  }
  const channel = (value: number) =>
    Math.round(Math.max(0, value * (1 - amount)))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(rgb.red)}${channel(rgb.green)}${channel(rgb.blue)}`;
}

function hexToRgb(
  hexColor: string
): { blue: number; green: number; red: number } | undefined {
  const match = /^#?([0-9a-f]{6})$/iu.exec(hexColor.trim());
  if (!match?.[1]) {
    return undefined;
  }

  return {
    blue: Number.parseInt(match[1].slice(4, 6), 16),
    green: Number.parseInt(match[1].slice(2, 4), 16),
    red: Number.parseInt(match[1].slice(0, 2), 16)
  };
}

export function drawSceneAutoFilterButtons(
  ctx: CanvasRenderingContext2D,
  buttons: XlsxSceneAutoFilterButton[]
): void {
  ctx.save();
  ctx.fillStyle = FILTER_BUTTON;
  for (const { clipRect, rect, verticalAlign } of buttons) {
    ctx.save();
    clipToRect(ctx, clipRect);
    const x = rect.x + rect.width - 13;
    const iconTop = cellIconTopY(rect, FILTER_BUTTON_ICON_SIZE, verticalAlign);
    const y = iconTop + FILTER_BUTTON_ICON_SIZE / 2 - 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 8, y);
    ctx.lineTo(x + 4, y + 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function cellIconTopY(
  rect: XlsxCellRect,
  iconHeight: number,
  verticalAlign: "bottom" | "middle" | "top" | undefined
): number {
  switch (verticalAlign) {
    case "top":
      return rect.y + CELL_ICON_MARGIN_Y;
    case "bottom":
      return rect.y + rect.height - CELL_ICON_MARGIN_Y - iconHeight;
    case "middle":
    default:
      return rect.y + (rect.height - iconHeight) / 2;
  }
}

export function drawSceneAutoFilterRanges(
  ctx: CanvasRenderingContext2D,
  ranges: XlsxSceneAutoFilterRange[]
): void {
  ctx.save();
  ctx.strokeStyle = FILTER_RANGE_BORDER;
  ctx.lineWidth = 1.5;
  for (const { clipRect, rect } of ranges) {
    ctx.save();
    clipToRect(ctx, clipRect);
    ctx.strokeRect(
      rect.x + 0.75,
      rect.y + 0.75,
      Math.max(0, rect.width - 1.5),
      Math.max(0, rect.height - 1.5)
    );
    ctx.restore();
  }
  ctx.restore();
}

export function drawSceneSparklineBars(
  ctx: CanvasRenderingContext2D,
  bars: XlsxSceneSparklineBar[]
): void {
  ctx.save();
  for (const bar of bars) {
    ctx.save();
    clipToRect(ctx, bar.clipRect);
    ctx.fillStyle = bar.color;
    ctx.fillRect(bar.x, bar.y, bar.width, bar.height);
    ctx.restore();
  }
  ctx.restore();
}

export function drawSceneSparklineLines(
  ctx: CanvasRenderingContext2D,
  lines: XlsxSceneSparklineLine[]
): void {
  ctx.save();
  for (const line of lines) {
    if (line.points.length === 0) {
      continue;
    }

    ctx.save();
    clipToRect(ctx, line.clipRect);
    ctx.strokeStyle = line.color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(line.points[0]!.x, line.points[0]!.y);
    for (const point of line.points.slice(1)) {
      ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

export function drawSceneObjects(
  ctx: CanvasRenderingContext2D,
  objects: XlsxSceneObject[],
  images: XlsxCanvasImages = {}
): void {
  for (const item of objects) {
    ctx.save();
    clipToRect(ctx, item.clipRect);
    drawObjectAtRect(ctx, item.object, item.rect, images);
    ctx.restore();
  }
}

function cropRatio(value: string | undefined): number {
  const parsed = value?.trim() ? Number(value) : 0;
  if (!Number.isFinite(parsed)) {
    return 0;
  }
  return Math.max(0, Math.min(0.999, parsed / 100000));
}

function imageCrop(
  metadata: Extract<SpreadsheetRenderObject, { kind: "image" }>["metadata"]
):
  | {
      bottom: number;
      left: number;
      right: number;
      top: number;
      visibleHeight: number;
      visibleWidth: number;
    }
  | undefined {
  const left = cropRatio(
    metadata?.imageCropLeft ?? metadata?.sourceRectangleLeft
  );
  const right = cropRatio(
    metadata?.imageCropRight ?? metadata?.sourceRectangleRight
  );
  const top = cropRatio(metadata?.imageCropTop ?? metadata?.sourceRectangleTop);
  const bottom = cropRatio(
    metadata?.imageCropBottom ?? metadata?.sourceRectangleBottom
  );
  if (left === 0 && right === 0 && top === 0 && bottom === 0) {
    return undefined;
  }

  const visibleWidth = 1 - left - right;
  const visibleHeight = 1 - top - bottom;
  return visibleWidth > 0 && visibleHeight > 0
    ? { bottom, left, right, top, visibleHeight, visibleWidth }
    : undefined;
}

function imageIntrinsicSize(
  image: CanvasImageSource
): { height: number; width: number } | undefined {
  const source = image as {
    height?: unknown;
    naturalHeight?: unknown;
    naturalWidth?: unknown;
    videoHeight?: unknown;
    videoWidth?: unknown;
    width?: unknown;
  };
  const width =
    typeof source.naturalWidth === "number" && source.naturalWidth > 0
      ? source.naturalWidth
      : typeof source.videoWidth === "number" && source.videoWidth > 0
        ? source.videoWidth
        : typeof source.width === "number" && source.width > 0
          ? source.width
          : undefined;
  const height =
    typeof source.naturalHeight === "number" && source.naturalHeight > 0
      ? source.naturalHeight
      : typeof source.videoHeight === "number" && source.videoHeight > 0
        ? source.videoHeight
        : typeof source.height === "number" && source.height > 0
          ? source.height
          : undefined;
  return width !== undefined && height !== undefined
    ? { height, width }
    : undefined;
}

function drawCroppedImage(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  rect: XlsxCellRect,
  metadata: Extract<SpreadsheetRenderObject, { kind: "image" }>["metadata"]
): void {
  const crop = imageCrop(metadata);
  const intrinsicSize = imageIntrinsicSize(image);
  if (!crop || !intrinsicSize) {
    ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height);
    return;
  }

  const sourceX = intrinsicSize.width * crop.left;
  const sourceY = intrinsicSize.height * crop.top;
  const sourceWidth = intrinsicSize.width * crop.visibleWidth;
  const sourceHeight = intrinsicSize.height * crop.visibleHeight;
  ctx.drawImage(
    image,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    rect.x,
    rect.y,
    rect.width,
    rect.height
  );
}

function drawShapeFillImage(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  rect: XlsxCellRect,
  fill: DrawingMlVisualFill
): void {
  const crop = fill.imageCrop;
  const intrinsicSize = imageIntrinsicSize(image);
  if (!crop || !intrinsicSize) {
    ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height);
    return;
  }

  const sourceX = intrinsicSize.width * crop.left;
  const sourceY = intrinsicSize.height * crop.top;
  const sourceWidth = intrinsicSize.width * crop.visibleWidth;
  const sourceHeight = intrinsicSize.height * crop.visibleHeight;
  ctx.drawImage(
    image,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    rect.x,
    rect.y,
    rect.width,
    rect.height
  );
}

function drawObjectAtRect(
  ctx: CanvasRenderingContext2D,
  object: SpreadsheetRenderObject,
  rect: XlsxCellRect,
  images: XlsxCanvasImages
): void {
  if (object.kind === "image") {
    const image = images[object.id];
    if (image) {
      drawCroppedImage(ctx, image, rect, object.metadata);
    } else {
      drawObjectPlaceholder(ctx, rect, object.title || object.alt || "Image");
    }
    strokeBorder(ctx, object.border, rect);
    return;
  }

  if (object.kind === "shape") {
    drawShapeObject(ctx, object, rect, images);
    return;
  }

  if (object.chart) {
    drawChart(ctx, object.chart, rect);
  } else {
    drawChartPlaceholder(ctx, rect, object.title || object.target || "Chart");
  }
}

function hasCustomPathCommands(
  customPaths: DrawingMlGeometryPathSource[] | undefined
): boolean {
  return Boolean(customPaths?.some((path) => path.commands?.length));
}

function beginShapePath(
  ctx: CanvasRenderingContext2D,
  preset: string | undefined,
  rect: XlsxCellRect,
  customPaths?: DrawingMlGeometryPathSource[],
  mode: "all" | "fill" | "stroke" = "all"
): void {
  ctx.beginPath();
  if (
    drawingMlDrawCustomGeometryPath(ctx, customPaths, rect, mode) ||
    hasCustomPathCommands(customPaths)
  ) {
    return;
  }
  if (drawingMlDrawPresetGeometryPath(ctx, preset, rect)) {
    return;
  }
  ctx.rect(rect.x, rect.y, Math.max(0, rect.width), Math.max(0, rect.height));
}

function isOpenShapePreset(preset: string | undefined): boolean {
  return preset === "line" || preset === "straightConnector1";
}

function strokeShapeBorder(
  ctx: CanvasRenderingContext2D,
  side: SpreadsheetRenderBorderSide | undefined,
  preset: string | undefined,
  rect: XlsxCellRect,
  customPaths?: DrawingMlGeometryPathSource[]
): void {
  if (!side) {
    return;
  }

  ctx.strokeStyle = side.color;
  if (side.style === "double") {
    if (!customPaths?.length && isOpenShapePreset(preset)) {
      strokeDoubleOpenShapeBorder(ctx, side, rect);
    } else {
      strokeDoubleClosedShapeBorder(ctx, side, preset, rect, customPaths);
    }
    return;
  }

  ctx.lineWidth = side.widthPx;
  ctx.setLineDash(dashPatternForBorderSide(side));
  ctx.stroke();
}

function strokeDoubleClosedShapeBorder(
  ctx: CanvasRenderingContext2D,
  side: SpreadsheetRenderBorderSide,
  preset: string | undefined,
  rect: XlsxCellRect,
  customPaths?: DrawingMlGeometryPathSource[]
): void {
  const offset = Math.max(1, side.widthPx);
  ctx.lineWidth = Math.max(1, Math.min(side.widthPx, 1.5));
  ctx.setLineDash([]);

  beginShapePath(ctx, preset, expandRect(rect, offset), customPaths, "stroke");
  ctx.stroke();
  beginShapePath(ctx, preset, insetRect(rect, offset), customPaths, "stroke");
  ctx.stroke();
}

function strokeDoubleOpenShapeBorder(
  ctx: CanvasRenderingContext2D,
  side: SpreadsheetRenderBorderSide,
  rect: XlsxCellRect
): void {
  const length = Math.hypot(rect.width, rect.height);
  if (length <= 0) {
    return;
  }

  const offset = Math.max(1, side.widthPx);
  const normalX = (-rect.height / length) * offset;
  const normalY = (rect.width / length) * offset;
  ctx.lineWidth = Math.max(1, Math.min(side.widthPx, 1.5));
  ctx.setLineDash([]);
  for (const direction of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(rect.x + normalX * direction, rect.y + normalY * direction);
    ctx.lineTo(
      rect.x + rect.width + normalX * direction,
      rect.y + rect.height + normalY * direction
    );
    ctx.stroke();
  }
}

function strokeShapeDecorations(
  ctx: CanvasRenderingContext2D,
  side: SpreadsheetRenderBorderSide | undefined,
  preset: string | undefined,
  rect: XlsxCellRect
): void {
  if (!side) {
    return;
  }

  const left = rect.x;
  const right = rect.x + rect.width;
  const top = rect.y;
  const bottom = rect.y + rect.height;
  const midX = rect.x + rect.width / 2;
  const midY = rect.y + rect.height / 2;

  ctx.save();
  ctx.strokeStyle = side.color;
  ctx.lineWidth = Math.max(1, Math.min(side.widthPx, 1.5));
  ctx.setLineDash(
    side.style === "double" ? [] : dashPatternForBorderSide(side)
  );
  ctx.beginPath();

  if (drawingMlDrawPresetGeometryDecorations(ctx, preset, rect)) {
    ctx.stroke();
    ctx.restore();
    return;
  }

  switch (preset) {
    case "flowChartSort":
      ctx.moveTo(left + rect.width * 0.25, midY);
      ctx.lineTo(right - rect.width * 0.25, midY);
      break;
    case "flowChartSummingJunction":
      ctx.moveTo(left + rect.width * 0.25, midY);
      ctx.lineTo(right - rect.width * 0.25, midY);
      ctx.moveTo(midX, top + rect.height * 0.25);
      ctx.lineTo(midX, bottom - rect.height * 0.25);
      break;
    case "flowChartOr":
      ctx.moveTo(left + rect.width * 0.25, top + rect.height * 0.25);
      ctx.lineTo(right - rect.width * 0.25, bottom - rect.height * 0.25);
      ctx.moveTo(right - rect.width * 0.25, top + rect.height * 0.25);
      ctx.lineTo(left + rect.width * 0.25, bottom - rect.height * 0.25);
      break;
    default:
      ctx.restore();
      return;
  }

  ctx.stroke();
  ctx.restore();
}

function colorWithOpacity(
  color: string | undefined,
  opacity: number | undefined
): string | undefined {
  if (!color || opacity === undefined) {
    return color;
  }
  const match = /^#([0-9a-f]{6})$/iu.exec(color);
  if (!match) {
    return color;
  }
  const hex = match[1] ?? "";
  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${Math.max(0, Math.min(1, opacity))})`;
}

function shapeFillStyle(
  ctx: CanvasRenderingContext2D,
  fill: DrawingMlVisualFill | undefined,
  fallbackColor: string | undefined,
  rect: XlsxCellRect
) {
  if (fill?.kind === "none") {
    return undefined;
  }
  if (fill?.kind === "gradient" && fill.stops?.length) {
    const angle = ((fill.angleDeg ?? 0) * Math.PI) / 180;
    const dx = Math.cos(angle) * rect.width;
    const dy = Math.sin(angle) * rect.height;
    const gradient = ctx.createLinearGradient(
      rect.x + rect.width / 2 - dx / 2,
      rect.y + rect.height / 2 - dy / 2,
      rect.x + rect.width / 2 + dx / 2,
      rect.y + rect.height / 2 + dy / 2
    );
    for (const stop of fill.stops) {
      gradient.addColorStop(
        stop.offset,
        colorWithOpacity(stop.color, stop.opacity) ?? stop.color
      );
    }
    return gradient;
  }
  if (fill?.kind === "pattern") {
    return (
      colorWithOpacity(
        fill.pattern?.foregroundColor ?? fill.color,
        fill.opacity
      ) ?? fallbackColor
    );
  }
  return colorWithOpacity(fill?.color, fill?.opacity) ?? fallbackColor;
}

function shapeLineStyle(
  line: DrawingMlVisualLine | undefined,
  fallback: SpreadsheetRenderBorderSide | undefined
): SpreadsheetRenderBorderSide | undefined {
  if (!line?.color && !line?.widthPx && !line?.dash && !fallback) {
    return undefined;
  }
  return {
    color:
      colorWithOpacity(line?.color, line?.opacity) ??
      fallback?.color ??
      "#1f2937",
    style:
      line?.compound === "dbl" || line?.compound === "double"
        ? "double"
        : line?.dash === "dot" || line?.dash === "sysDot"
          ? "dotted"
          : line?.dash && line.dash !== "solid"
            ? "dashed"
            : (fallback?.style ?? "solid"),
    widthPx: line?.widthPx ?? fallback?.widthPx ?? 1
  };
}

interface ShapePaintOptions {
  border: SpreadsheetRenderBorderSide | undefined;
  customPaths: DrawingMlGeometryPathSource[] | undefined;
  fill: DrawingMlVisualFill | undefined;
  fillImage: CanvasImageSource | undefined;
  fillStyle: CanvasGradient | string | undefined;
  preset: string | undefined;
  rect: XlsxCellRect;
  strokeDecorations?: boolean;
}

function applyCanvasShadow(
  ctx: CanvasRenderingContext2D,
  shadow: {
    blurPx?: number;
    color?: string;
    offsetXPx?: number;
    offsetYPx?: number;
    opacity?: number;
  },
  fallbackColor: string,
  fallbackOpacity: number
): void {
  ctx.shadowColor =
    colorWithOpacity(
      shadow.color ?? fallbackColor,
      shadow.opacity ?? fallbackOpacity
    ) ?? fallbackColor;
  ctx.shadowBlur = shadow.blurPx ?? 0;
  ctx.shadowOffsetX = shadow.offsetXPx ?? 0;
  ctx.shadowOffsetY = shadow.offsetYPx ?? 0;
}

function effectClipRect(
  rect: XlsxCellRect,
  effects: Array<
    | {
        blurPx?: number;
        offsetXPx?: number;
        offsetYPx?: number;
        radiusPx?: number;
      }
    | undefined
  >
): XlsxCellRect {
  const padding = Math.max(
    0,
    ...effects.map((effect) => {
      const blur = effect?.blurPx ?? effect?.radiusPx ?? 0;
      return (
        blur +
        Math.max(
          Math.abs(effect?.offsetXPx ?? 0),
          Math.abs(effect?.offsetYPx ?? 0)
        )
      );
    })
  );
  return padding > 0 ? expandRect(rect, padding) : rect;
}

function drawShapePaint(
  ctx: CanvasRenderingContext2D,
  options: ShapePaintOptions
): void {
  const { border, customPaths, fill, fillImage, fillStyle, preset, rect } =
    options;
  beginShapePath(ctx, preset, rect, customPaths, "fill");
  if (fillImage && fill) {
    ctx.save();
    ctx.clip();
    drawShapeFillImage(ctx, fillImage, rect, fill);
    ctx.restore();
  } else if (fillStyle) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }
  if (border) {
    beginShapePath(ctx, preset, rect, customPaths, "stroke");
    strokeShapeBorder(ctx, border, preset, rect, customPaths);
    if (options.strokeDecorations && !customPaths?.length) {
      strokeShapeDecorations(ctx, border, preset, rect);
    }
  }
}

function drawShapeObject(
  ctx: CanvasRenderingContext2D,
  object: Extract<SpreadsheetRenderObject, { kind: "shape" }>,
  rect: XlsxCellRect,
  images: XlsxCanvasImages
): void {
  const fill = drawingMlVisualFillFromMetadata(object.drawingMl);
  const line = drawingMlVisualLineFromMetadata(object.drawingMl);
  const fillImage =
    fill?.kind === "image" && object.fillImageSrc
      ? images[object.id]
      : undefined;
  const fillStyle = shapeFillStyle(ctx, fill, object.fillColor, rect);
  const border = shapeLineStyle(line, object.border);
  const customPaths = object.geometry?.customPaths?.length
    ? object.geometry.customPaths
    : object.drawingMl?.geometry?.paths;
  const preset = object.geometry?.preset;
  const paintOptions: ShapePaintOptions = {
    border,
    customPaths,
    fill,
    fillImage,
    fillStyle,
    preset,
    rect
  };
  const outerShadow = drawingMlVisualOuterShadow(object.drawingMl);
  const glow = drawingMlVisualGlow(object.drawingMl);
  const softEdge = drawingMlVisualSoftEdge(object.drawingMl);
  const effectsClipRect = effectClipRect(rect, [outerShadow, glow, softEdge]);

  if (glow) {
    ctx.save();
    clipToRect(ctx, effectsClipRect);
    applyCanvasShadow(
      ctx,
      {
        blurPx: glow.radiusPx,
        color: glow.color,
        offsetXPx: 0,
        offsetYPx: 0,
        opacity: glow.opacity
      },
      "#ffffff",
      0.65
    );
    drawShapePaint(ctx, paintOptions);
    ctx.restore();
  }

  if (outerShadow) {
    ctx.save();
    clipToRect(ctx, effectsClipRect);
    applyCanvasShadow(ctx, outerShadow, "#000000", 0.35);
    drawShapePaint(ctx, paintOptions);
    ctx.restore();
  }

  ctx.save();
  clipToRect(ctx, rect);
  if (softEdge?.radiusPx) {
    ctx.filter =
      ctx.filter && ctx.filter !== "none"
        ? `${ctx.filter} blur(${softEdge.radiusPx}px)`
        : `blur(${softEdge.radiusPx}px)`;
  }
  if (line?.cap) {
    ctx.lineCap = line.cap;
  }
  drawShapePaint(ctx, { ...paintOptions, strokeDecorations: true });
  ctx.restore();
  if (object.text) {
    ctx.save();
    clipToRect(ctx, rect);
    drawShapeText(ctx, object.text, rect);
    ctx.restore();
  }
}

function drawObjectPlaceholder(
  ctx: CanvasRenderingContext2D,
  rect: XlsxCellRect,
  label: string
): void {
  ctx.save();
  clipToRect(ctx, rect);
  ctx.fillStyle = CHART_FILL;
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.strokeStyle = CHART_BORDER;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1);
  ctx.fillStyle = "#667085";
  ctx.font = "12px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText(label, rect.x + 8, rect.y + 18, Math.max(0, rect.width - 16));
  ctx.restore();
}

function drawChartPlaceholder(
  ctx: CanvasRenderingContext2D,
  rect: XlsxCellRect,
  label: string
): void {
  drawObjectPlaceholder(ctx, rect, label);
  ctx.save();
  clipToRect(ctx, rect);
  ctx.strokeStyle = "#5b9bd5";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(rect.x + 14, rect.y + rect.height - 18);
  ctx.lineTo(rect.x + rect.width * 0.35, rect.y + rect.height * 0.45);
  ctx.lineTo(rect.x + rect.width * 0.6, rect.y + rect.height * 0.65);
  ctx.lineTo(rect.x + rect.width - 16, rect.y + 24);
  ctx.stroke();
  ctx.restore();
}

export function drawSceneFreezeLines(
  ctx: CanvasRenderingContext2D,
  lines: XlsxSceneFreezeLine[]
): void {
  if (lines.length === 0) {
    return;
  }

  ctx.save();
  ctx.strokeStyle = FREEZE_LINE;
  ctx.lineWidth = 2;
  for (const line of lines) {
    ctx.beginPath();
    ctx.moveTo(line.fromX, line.fromY);
    ctx.lineTo(line.toX, line.toY);
    ctx.stroke();
  }
  ctx.restore();
}
