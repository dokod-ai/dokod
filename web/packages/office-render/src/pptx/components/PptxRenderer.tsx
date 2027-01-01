import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { useId, useMemo } from "react";
import { runsBetweenBlanks } from "../../shared/chart-runs";
import {
  type DrawingMlGeometryPathSource,
  drawingMlCustomGeometrySvgPaths,
  drawingMlCustomGeometryViewBox
} from "../../shared/drawingml-geometry";
import {
  drawingMlIsConnectorPreset,
  drawingMlPresetConnectorSvgPath,
  drawingMlPresetGeometryFillRule,
  drawingMlPresetGeometrySvgPath,
  drawingMlPresetTextInsets
} from "../../shared/drawingml-preset-geometry";
import {
  drawingMlVisualFill,
  drawingMlVisualFillFromMetadata,
  drawingMlVisualGlow,
  drawingMlVisualLineFromMetadata,
  drawingMlVisualOuterShadow,
  drawingMlVisualSoftEdge
} from "../../shared/drawingml-visual";
import { safeHyperlinkHref } from "../../shared/hyperlink";
import type {
  PptxRenderChart,
  PptxRenderChartShape,
  PptxRenderChartShapeFormatting,
  PptxRenderChartValue,
  PptxRenderFill,
  PptxRenderImageShape,
  PptxRenderLine,
  PptxRenderParagraph,
  PptxRenderShadow,
  PptxRenderSlide,
  PptxRenderShape,
  PptxRenderTableCellStyle,
  PptxRenderTableShape,
  PptxRenderTextRun,
  PptxRenderTextShape,
  PptxRenderTextTabStop
} from "../model";

const MIN_STROKE_WIDTH = 1;
const CHART_FALLBACK_COLORS = [
  "#4472C4",
  "#ED7D31",
  "#A5A5A5",
  "#FFC000",
  "#5B9BD5",
  "#70AD47"
];

function fillBaseColor(fill: PptxRenderFill | undefined): string {
  return (
    fill?.color ??
    fill?.pattern?.foregroundColor ??
    fill?.gradient?.stops?.[0]?.color ??
    "#d9e2f3"
  );
}

function fillSvgPaint(fill: PptxRenderFill | undefined, id: string): string {
  if (!fill || fill.type === "none") {
    return "transparent";
  }
  if (fill.type === "solid") {
    return fill.color ?? "transparent";
  }
  return `url(#${id})`;
}

export function chartSeriesSvgFill(
  fill: PptxRenderFill | undefined,
  id: string,
  fallbackColor: string
): string {
  return fillSvgPaint(fill ?? { color: fallbackColor, type: "solid" }, id);
}

function fillCssBackground(
  fill: PptxRenderFill | undefined
): React.CSSProperties {
  if (!fill || fill.type === "none") {
    return {};
  }
  if (fill.type === "solid") {
    return { backgroundColor: colorWithOpacity(fill.color, fill.opacity) };
  }
  if (fill.type === "gradient") {
    const color =
      colorWithOpacity(fillBaseColor(fill), fill.opacity) ??
      fillBaseColor(fill);
    return {
      backgroundImage: `linear-gradient(135deg, ${color}, rgb(255 255 255 / 0.35))`
    };
  }
  if (fill.type === "pattern") {
    const color =
      colorWithOpacity(
        fill.pattern?.foregroundColor ?? fill.color ?? "#94a3b8",
        fill.opacity
      ) ?? fillBaseColor(fill);
    return {
      backgroundImage: `repeating-linear-gradient(45deg, ${color} 0 1px, transparent 1px 6px)`
    };
  }
  if ((fill.type === "image" || fill.type === "texture") && fill.imageSrc) {
    return {
      backgroundImage: `url("${fill.imageSrc}")`,
      backgroundSize: "cover"
    };
  }
  return {};
}

function gradientVector(angleDeg: number): {
  x1: string;
  x2: string;
  y1: string;
  y2: string;
} {
  const radians = (angleDeg * Math.PI) / 180;
  const x = Math.cos(radians);
  const y = Math.sin(radians);
  return {
    x1: `${50 - x * 50}%`,
    x2: `${50 + x * 50}%`,
    y1: `${50 - y * 50}%`,
    y2: `${50 + y * 50}%`
  };
}

export function pptxImageFillPlacement(fill: PptxRenderFill): {
  height: number;
  preserveAspectRatio: string;
  width: number;
  x: number;
  y: number;
} {
  const crop = fill.imageCrop;
  if (!crop) {
    return {
      height: 1,
      preserveAspectRatio: "xMidYMid slice",
      width: 1,
      x: 0,
      y: 0
    };
  }

  return {
    height: 1 / crop.visibleHeight,
    preserveAspectRatio: "none",
    width: 1 / crop.visibleWidth,
    x: -crop.left / crop.visibleWidth,
    y: -crop.top / crop.visibleHeight
  };
}

function PptxFillDefs({
  fill,
  id
}: {
  fill: PptxRenderFill | undefined;
  id: string;
}) {
  if (!fill || fill.type === "none" || fill.type === "solid") {
    return null;
  }

  if (fill.type === "gradient") {
    const stops =
      fill.gradient?.stops && fill.gradient.stops.length > 0
        ? fill.gradient.stops
        : [
            { color: fillBaseColor(fill), offset: 0, opacity: fill.opacity },
            {
              color: "#ffffff",
              offset: 1,
              opacity: Math.min(1, (fill.opacity ?? 1) * 0.35)
            }
          ];
    const vector = gradientVector(fill.gradient?.angleDeg ?? 135);
    return (
      <linearGradient data-tsh-pptx-fill="gradient" id={id} {...vector}>
        {stops.map((stop) => (
          <stop
            key={`${stop.offset}-${stop.color}-${stop.opacity ?? "default"}`}
            offset={`${Math.max(0, Math.min(1, stop.offset)) * 100}%`}
            stopColor={stop.color}
            stopOpacity={stop.opacity}
          />
        ))}
      </linearGradient>
    );
  }

  if (fill.type === "pattern") {
    const foreground = fill.pattern?.foregroundColor ?? fill.color ?? "#94a3b8";
    const background = fill.pattern?.backgroundColor ?? "transparent";
    return (
      <pattern
        data-tsh-pptx-fill="pattern"
        height="8"
        id={id}
        patternUnits="userSpaceOnUse"
        width="8"
      >
        <rect fill={background} height="8" width="8" />
        <path
          d="M -2 8 L 8 -2 M 2 10 L 10 2"
          fill="none"
          opacity={fill.opacity}
          stroke={foreground}
          strokeWidth="1"
        />
      </pattern>
    );
  }

  if ((fill.type === "image" || fill.type === "texture") && fill.imageSrc) {
    const placement = pptxImageFillPlacement(fill);
    return (
      <pattern
        data-tsh-pptx-fill={fill.type}
        height="1"
        id={id}
        patternContentUnits="objectBoundingBox"
        width="1"
      >
        <image
          height={placement.height}
          href={fill.imageSrc}
          preserveAspectRatio={placement.preserveAspectRatio}
          width={placement.width}
          x={placement.x}
          y={placement.y}
        />
      </pattern>
    );
  }

  return (
    <pattern
      data-tsh-pptx-fill={fill.type}
      height="8"
      id={id}
      patternUnits="userSpaceOnUse"
      width="8"
    >
      <rect
        fill={fillBaseColor(fill)}
        height="8"
        opacity={fill.opacity ?? 0.35}
        width="8"
      />
      <path
        d="M0 0 H8 V8 H0 Z"
        fill="none"
        stroke={fillBaseColor(fill)}
        strokeWidth="1"
      />
    </pattern>
  );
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
  return `rgb(${red} ${green} ${blue} / ${opacity})`;
}

function lineArrowFromDrawingMl(
  value: string | undefined
): PptxRenderLine["endArrow"] | undefined {
  if (
    value === "arrow" ||
    value === "diamond" ||
    value === "oval" ||
    value === "stealth" ||
    value === "triangle"
  ) {
    return value;
  }
  return undefined;
}

function renderFillFromVisualFill(
  fill: ReturnType<typeof drawingMlVisualFillFromMetadata>,
  options: { imageSrc?: string } = {}
): PptxRenderFill | undefined {
  if (!fill) {
    return undefined;
  }

  switch (fill.kind) {
    case "none":
      return { type: "none" };
    case "gradient":
      return {
        ...(fill.color ? { color: fill.color } : {}),
        gradient: {
          angleDeg: fill.angleDeg,
          stops: fill.stops?.map((stop) => ({
            color: stop.color,
            offset: stop.offset,
            opacity: stop.opacity
          }))
        },
        ...(fill.opacity === undefined ? {} : { opacity: fill.opacity }),
        type: "gradient"
      };
    case "pattern":
      return {
        ...(fill.color ? { color: fill.color } : {}),
        ...(fill.opacity === undefined ? {} : { opacity: fill.opacity }),
        pattern: fill.pattern,
        type: "pattern"
      };
    case "image":
      return {
        ...(fill.color ? { color: fill.color } : {}),
        ...(fill.imageCrop ? { imageCrop: fill.imageCrop } : {}),
        ...(options.imageSrc ? { imageSrc: options.imageSrc } : {}),
        ...(fill.opacity === undefined ? {} : { opacity: fill.opacity }),
        type: "image"
      };
    case "solid":
    case "group":
    case "unknown":
      return fill.color
        ? {
            color: fill.color,
            ...(fill.opacity === undefined ? {} : { opacity: fill.opacity }),
            type: "solid"
          }
        : undefined;
    default:
      return undefined;
  }
}

function fillFromDrawingMl(shape: PptxRenderShape): PptxRenderFill | undefined {
  const fill =
    shape.type === "image"
      ? (drawingMlVisualFill(shape.drawingMl?.pictureFill) ??
        drawingMlVisualFillFromMetadata(shape.drawingMl))
      : drawingMlVisualFillFromMetadata(shape.drawingMl);
  return renderFillFromVisualFill(fill, {
    imageSrc: shape.type === "image" ? shape.src : undefined
  });
}

function fillFromDrawingMlMetadata(
  metadata: PptxRenderShape["drawingMl"]
): PptxRenderFill | undefined {
  return renderFillFromVisualFill(drawingMlVisualFillFromMetadata(metadata));
}

function lineFromDrawingMl(shape: PptxRenderShape): PptxRenderLine | undefined {
  const line = drawingMlVisualLineFromMetadata(shape.drawingMl);
  return renderLineFromVisualLine(line);
}

function renderLineFromVisualLine(
  line: ReturnType<typeof drawingMlVisualLineFromMetadata>
): PptxRenderLine | undefined {
  if (!line) {
    return undefined;
  }
  return {
    alignment: line.alignment,
    beginArrow: lineArrowFromDrawingMl(line.beginArrow),
    cap: line.cap,
    color: line.color,
    compound: line.compound,
    dash: line.dash,
    endArrow: lineArrowFromDrawingMl(line.endArrow),
    opacity: line.opacity,
    widthPx: line.widthPx
  };
}

function lineFromDrawingMlMetadata(
  metadata: PptxRenderShape["drawingMl"]
): PptxRenderLine | undefined {
  return renderLineFromVisualLine(drawingMlVisualLineFromMetadata(metadata));
}

function effectiveShapeFill(
  shape: PptxRenderShape
): PptxRenderFill | undefined {
  const fill = shape.fill;
  const drawingMlFill = fillFromDrawingMl(shape);
  if (
    fill &&
    drawingMlFill?.type === "image" &&
    fill.type === "image" &&
    !fill.imageSrc &&
    drawingMlFill.imageSrc
  ) {
    return { ...fill, imageSrc: drawingMlFill.imageSrc };
  }
  return fill ?? drawingMlFill;
}

function effectiveShapeLine(
  shape: PptxRenderShape
): PptxRenderLine | undefined {
  const line = shape.line;
  const drawingMlLine = lineFromDrawingMl(shape);
  if (!line) {
    return drawingMlLine;
  }
  if (!drawingMlLine) {
    return line;
  }
  return {
    alignment: line.alignment ?? drawingMlLine.alignment,
    beginArrow: line.beginArrow ?? drawingMlLine.beginArrow,
    cap: line.cap ?? drawingMlLine.cap,
    color: line.color ?? drawingMlLine.color,
    compound: line.compound ?? drawingMlLine.compound,
    dash: line.dash ?? drawingMlLine.dash,
    endArrow: line.endArrow ?? drawingMlLine.endArrow,
    opacity: line.opacity ?? drawingMlLine.opacity,
    widthPx: line.widthPx ?? drawingMlLine.widthPx
  };
}

function strokeWidth(line: PptxRenderLine | undefined): number {
  return Math.max(MIN_STROKE_WIDTH, line?.widthPx ?? MIN_STROKE_WIDTH);
}

function strokeDasharray(line: PptxRenderLine | undefined): string | undefined {
  const dash = line?.dash;
  if (!dash || dash === "solid") {
    return undefined;
  }

  const width = strokeWidth(line);
  switch (dash) {
    case "dot":
      return `${width} ${width * 3}`;
    case "sysDot":
      return `${width} ${width}`;
    case "dash":
      return `${width * 4} ${width * 3}`;
    case "sysDash":
      return `${width * 3} ${width}`;
    case "lgDash":
      return `${width * 8} ${width * 3}`;
    case "dashDot":
      return `${width * 4} ${width * 3} ${width} ${width * 3}`;
    case "lgDashDot":
      return `${width * 8} ${width * 3} ${width} ${width * 3}`;
    case "lgDashDotDot":
      return `${width * 8} ${width * 3} ${width} ${width * 3} ${width} ${width * 3}`;
    default:
      return `${width * 4} ${width * 3}`;
  }
}

function cssBorderStyle(
  line: PptxRenderLine | undefined
): React.CSSProperties["borderStyle"] | undefined {
  if (line?.compound === "dbl" || line?.compound === "double") {
    return "double";
  }
  const dash = line?.dash;
  if (!dash || dash === "solid") {
    return line ? "solid" : undefined;
  }
  return dash === "dot" || dash === "sysDot" ? "dotted" : "dashed";
}

export function shapeBoxStyle(shape: PptxRenderShape): React.CSSProperties {
  const fill = effectiveShapeFill(shape);
  const line = effectiveShapeLine(shape);
  return {
    ...fillCssBackground(fill),
    borderColor: colorWithOpacity(line?.color, line?.opacity),
    borderStyle: cssBorderStyle(line),
    borderWidth: line ? strokeWidth(line) : undefined
  };
}

function shadowFilter(
  shadow: PptxRenderShadow | undefined
): string | undefined {
  if (!shadow) {
    return undefined;
  }
  const color =
    colorWithOpacity(shadow.color ?? "#000000", shadow.opacity ?? 0.35) ??
    "rgb(0 0 0 / 0.35)";
  return `drop-shadow(${shadow.offsetXPx ?? 0}px ${shadow.offsetYPx ?? 0}px ${shadow.blurPx ?? 0}px ${color})`;
}

function drawingMlEffectFilter(
  metadata: PptxRenderShape["drawingMl"],
  legacyShadow?: PptxRenderShadow
): string | undefined {
  const filters: string[] = [];
  const shadow = drawingMlVisualOuterShadow(metadata);
  if (shadow) {
    const color =
      colorWithOpacity(shadow.color ?? "#000000", shadow.opacity ?? 0.35) ??
      "rgb(0 0 0 / 0.35)";
    filters.push(
      `drop-shadow(${shadow.offsetXPx ?? 0}px ${shadow.offsetYPx ?? 0}px ${shadow.blurPx ?? 0}px ${color})`
    );
  } else {
    const legacyShadowFilter = shadowFilter(legacyShadow);
    if (legacyShadowFilter) {
      filters.push(legacyShadowFilter);
    }
  }

  const glow = drawingMlVisualGlow(metadata);
  if (glow) {
    const color =
      colorWithOpacity(glow.color ?? "#ffffff", glow.opacity ?? 0.65) ??
      "rgb(255 255 255 / 0.65)";
    filters.push(`drop-shadow(0px 0px ${glow.radiusPx ?? 0}px ${color})`);
  }

  const softEdge = drawingMlVisualSoftEdge(metadata);
  if (softEdge?.radiusPx) {
    filters.push(`blur(${softEdge.radiusPx}px)`);
  }

  return filters.length ? filters.join(" ") : undefined;
}

function shapeEffectFilter(shape: PptxRenderShape): string | undefined {
  return drawingMlEffectFilter(shape.drawingMl, shape.shadow);
}

export function chartShapeEffectFilter(
  formatting: PptxRenderChartShapeFormatting | undefined
): string | undefined {
  return drawingMlEffectFilter(formatting?.drawingMl);
}

function shapeTransform(shape: PptxRenderShape): string | undefined {
  const transforms: string[] = [];
  const rotation = shape.rect.rotationDeg ?? 0;
  if (rotation) {
    transforms.push(`rotate(${rotation}deg)`);
  }
  if (shape.flipHorizontal || shape.flipVertical) {
    transforms.push(
      `scale(${shape.flipHorizontal ? -1 : 1}, ${shape.flipVertical ? -1 : 1})`
    );
  }
  return transforms.length > 0 ? transforms.join(" ") : undefined;
}

function textAlign(
  alignment: PptxRenderParagraph["alignment"]
): "center" | "justify" | "left" | "right" | undefined {
  return alignment;
}

function textVerticalJustify(
  anchor: PptxRenderTextShape["verticalAnchor"]
): "center" | "flex-end" | "flex-start" | undefined {
  if (anchor === "bottom") {
    return "flex-end";
  }
  if (anchor === "middle") {
    return "center";
  }
  if (anchor === "top") {
    return "flex-start";
  }
  return undefined;
}

function textWritingMode(
  verticalText: string | undefined
): React.CSSProperties["writingMode"] | undefined {
  if (!verticalText || verticalText === "horz") {
    return undefined;
  }
  return verticalText === "vert270" ? "vertical-lr" : "vertical-rl";
}

function textOverflowStyle(
  shape: PptxRenderTextShape
): React.CSSProperties["overflow"] | undefined {
  return shape.horizontalOverflow === "overflow" ||
    shape.verticalOverflow === "overflow"
    ? "visible"
    : undefined;
}

function tableVerticalAlign(
  anchor: "bottom" | "middle" | "top" | undefined
): "bottom" | "middle" | "top" | undefined {
  if (anchor === "bottom") {
    return "bottom";
  }
  if (anchor === "middle") {
    return "middle";
  }
  if (anchor === "top") {
    return "top";
  }
  return undefined;
}

function drawingMlNoFill(fillType: string | undefined): boolean {
  return fillType === "none" || fillType === "noFill";
}

export function tableCellBackgroundColor(
  style: PptxRenderTableCellStyle | undefined,
  styledBackgroundColor: string | undefined
): string | undefined {
  if (drawingMlNoFill(style?.backgroundFillType)) {
    return styledBackgroundColor;
  }
  return (
    colorWithOpacity(style?.backgroundColor, style?.backgroundOpacity) ??
    styledBackgroundColor
  );
}

function cellBorderColor(
  line: (PptxRenderLine & { fillType?: string }) | undefined,
  fallbackColor: string | undefined,
  fallbackOpacity: number | undefined
): string | undefined {
  if (drawingMlNoFill(line?.fillType)) {
    return undefined;
  }
  return colorWithOpacity(
    line?.color ?? fallbackColor,
    line?.opacity ?? fallbackOpacity
  );
}

export function tableCellBorderStyle(
  line: (PptxRenderLine & { fillType?: string }) | undefined,
  fallbackColor: string | undefined
): "dashed" | "dotted" | "double" | "solid" | undefined {
  if (drawingMlNoFill(line?.fillType)) {
    return undefined;
  }
  if (!line) {
    return fallbackColor ? "solid" : undefined;
  }
  if (
    !line.alignment &&
    !line.cap &&
    !line.color &&
    !line.compound &&
    !line.dash &&
    line.opacity === undefined &&
    line.widthPx === undefined
  ) {
    return fallbackColor ? "solid" : undefined;
  }
  if (line.compound === "dbl" || line.compound === "double") {
    return "double";
  }
  return line.dash === "dot" || line.dash === "sysDot"
    ? "dotted"
    : line.dash && line.dash !== "solid"
      ? "dashed"
      : "solid";
}

const cellBorderStyle = tableCellBorderStyle;

function cellBorderWidth(
  line: (PptxRenderLine & { fillType?: string }) | undefined
): number | undefined {
  if (drawingMlNoFill(line?.fillType)) {
    return undefined;
  }
  if (
    !line ||
    (!line.alignment &&
      !line.cap &&
      !line.color &&
      !line.compound &&
      !line.dash &&
      line.opacity === undefined &&
      line.widthPx === undefined)
  ) {
    return undefined;
  }
  return strokeWidth(line);
}

export interface PptxTableCellDiagonalBorderLine {
  cap?: "butt" | "round" | "square";
  dashArray?: string;
  key: "diagonalBlToTr" | "diagonalTlToBr";
  stroke: string;
  width: number;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

function svgLineCap(
  value: string | undefined
): "butt" | "round" | "square" | undefined {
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

export function tableCellDiagonalBorderLines(
  style: PptxRenderTableCellStyle | undefined
): PptxTableCellDiagonalBorderLine[] {
  const diagonalBlToTr = style?.borders?.diagonalBlToTr;
  const diagonalTlToBr = style?.borders?.diagonalTlToBr;
  const lines: PptxTableCellDiagonalBorderLine[] = [];
  const blToTrColor = cellBorderColor(
    diagonalBlToTr,
    style?.borderColor,
    style?.borderOpacity
  );
  if (
    diagonalBlToTr &&
    blToTrColor &&
    cellBorderStyle(diagonalBlToTr, style?.borderColor)
  ) {
    lines.push({
      cap: svgLineCap(diagonalBlToTr.cap),
      dashArray: strokeDasharray(diagonalBlToTr),
      key: "diagonalBlToTr",
      stroke: blToTrColor,
      width: strokeWidth(diagonalBlToTr),
      x1: 0,
      x2: 100,
      y1: 100,
      y2: 0
    });
  }

  const tlToBrColor = cellBorderColor(
    diagonalTlToBr,
    style?.borderColor,
    style?.borderOpacity
  );
  if (
    diagonalTlToBr &&
    tlToBrColor &&
    cellBorderStyle(diagonalTlToBr, style?.borderColor)
  ) {
    lines.push({
      cap: svgLineCap(diagonalTlToBr.cap),
      dashArray: strokeDasharray(diagonalTlToBr),
      key: "diagonalTlToBr",
      stroke: tlToBrColor,
      width: strokeWidth(diagonalTlToBr),
      x1: 0,
      x2: 100,
      y1: 0,
      y2: 100
    });
  }

  return lines;
}

function PptxTableCellDiagonalBorders({
  style
}: {
  style: PptxRenderTableCellStyle | undefined;
}) {
  const lines = tableCellDiagonalBorderLines(style);
  if (!lines.length) {
    return null;
  }

  return (
    <svg
      aria-hidden="true"
      className="tsh-pptx-table-cell-diagonal-borders"
      focusable="false"
      preserveAspectRatio="none"
      viewBox="0 0 100 100"
    >
      {lines.map((line) => (
        <line
          data-tsh-pptx-table-cell-diagonal-border={line.key}
          key={line.key}
          stroke={line.stroke}
          strokeDasharray={line.dashArray}
          strokeLinecap={line.cap ?? "butt"}
          strokeWidth={line.width}
          vectorEffect="non-scaling-stroke"
          x1={line.x1}
          x2={line.x2}
          y1={line.y1}
          y2={line.y2}
        />
      ))}
    </svg>
  );
}

interface TableCellVisualLayout {
  endColumn: number;
  startColumn: number;
  totalColumns: number;
}

function tableRowVisualLayouts(
  shape: PptxRenderTableShape
): TableCellVisualLayout[][] {
  const rowLayouts = shape.rows.map((row) => {
    let currentColumn = 0;
    return row.cells.map((cell) => {
      if (cell.hidden) {
        return {
          endColumn: currentColumn,
          startColumn: currentColumn,
          totalColumns: 0
        };
      }

      const startColumn = currentColumn;
      const span = Math.max(1, cell.colSpan ?? 1);
      currentColumn += span;
      return { endColumn: currentColumn - 1, startColumn, totalColumns: 0 };
    });
  });
  const totalColumns = Math.max(
    0,
    ...rowLayouts.flatMap((row) => row.map((layout) => layout.endColumn + 1))
  );
  return rowLayouts.map((row) =>
    row.map((layout) => ({ ...layout, totalColumns }))
  );
}

function tableStyleTokens(
  shape: PptxRenderTableShape,
  rowIndex: number,
  cellLayout: TableCellVisualLayout
): string[] {
  const style = shape.tableStyle;
  if (!style) {
    return [];
  }

  const tokens: string[] = [];
  if (style.firstRow && rowIndex === 0) {
    tokens.push("firstRow");
  }
  if (style.lastRow && rowIndex === shape.rows.length - 1) {
    tokens.push("lastRow");
  }
  if (style.firstColumn && cellLayout.startColumn === 0) {
    tokens.push("firstColumn");
  }
  if (
    style.lastColumn &&
    cellLayout.totalColumns > 0 &&
    cellLayout.endColumn === cellLayout.totalColumns - 1
  ) {
    tokens.push("lastColumn");
  }
  if (style.bandedRows && rowIndex % 2 === 1) {
    tokens.push("bandedRow");
  }
  if (style.bandedColumns && cellLayout.startColumn % 2 === 1) {
    tokens.push("bandedColumn");
  }
  return tokens;
}

function tableStyleBackground(tokens: string[]): string | undefined {
  if (tokens.includes("firstRow") || tokens.includes("lastRow")) {
    return "#D9EAF7";
  }
  if (tokens.includes("firstColumn") || tokens.includes("lastColumn")) {
    return "#EAF2F8";
  }
  if (tokens.includes("bandedRow") || tokens.includes("bandedColumn")) {
    return "#F6F9FD";
  }
  return undefined;
}

function tableStyleFontWeight(
  tokens: string[]
): React.CSSProperties["fontWeight"] | undefined {
  return tokens.includes("firstRow") ||
    tokens.includes("lastRow") ||
    tokens.includes("firstColumn") ||
    tokens.includes("lastColumn")
    ? 600
    : undefined;
}

function pointsPath(points: Array<[number, number]>): string {
  return `${points.map(([x, y], index) => `${index === 0 ? "M" : "L"} ${x} ${y}`).join(" ")} Z`;
}

function safeSvgId(value: string): string {
  return value.replace(/[^a-z0-9_-]+/giu, "-");
}

function fillRuleForPreset(preset: string): "evenodd" | "nonzero" {
  return drawingMlPresetGeometryFillRule(preset);
}

function PptxLineMarkers({ shape }: { shape: PptxRenderShape }) {
  const line = effectiveShapeLine(shape);
  if (!line?.beginArrow && !line?.endArrow) {
    return null;
  }

  const color =
    colorWithOpacity(line.color ?? "#111827", line.opacity) ?? "#111827";
  const markerBaseId = safeSvgId(shape.id);
  return (
    <>
      {line.beginArrow ? (
        <PptxLineMarker
          color={color}
          id={`${markerBaseId}-line-start`}
          kind={line.beginArrow}
        />
      ) : null}
      {line.endArrow ? (
        <PptxLineMarker
          color={color}
          id={`${markerBaseId}-line-end`}
          kind={line.endArrow}
        />
      ) : null}
    </>
  );
}

function PptxLineMarker({
  color,
  id,
  kind
}: {
  color: string;
  id: string;
  kind: NonNullable<PptxRenderLine["endArrow"]>;
}) {
  if (kind === "oval") {
    return (
      <marker
        id={id}
        markerHeight="8"
        markerUnits="strokeWidth"
        markerWidth="8"
        orient="auto-start-reverse"
        refX="7"
        refY="4"
      >
        <circle cx="4" cy="4" fill={color} r="3" />
      </marker>
    );
  }

  const markerPath =
    kind === "diamond"
      ? "M 0 4 L 4 0 L 8 4 L 4 8 Z"
      : kind === "stealth"
        ? "M 0 0 L 8 4 L 0 8 L 2.4 4 Z"
        : "M 0 0 L 8 4 L 0 8 Z";
  return (
    <marker
      id={id}
      markerHeight="8"
      markerUnits="strokeWidth"
      markerWidth="8"
      orient="auto-start-reverse"
      refX="7"
      refY="4"
    >
      <path d={markerPath} fill={color} />
    </marker>
  );
}

function scaledFontSize(
  fontSizePx: number | undefined,
  fontScale: number | undefined
): number | undefined {
  if (fontSizePx === undefined || fontScale === undefined) {
    return fontSizePx;
  }
  return fontSizePx * fontScale;
}

function paragraphFontSize(
  paragraph: PptxRenderParagraph,
  fontScale: number | undefined
): number | string | undefined {
  const fontSizes = paragraph.runs.flatMap((run) => {
    const fontSize = scaledFontSize(run.style.fontSizePx, fontScale);
    return fontSize === undefined ? [] : [fontSize];
  });
  if (fontSizes.length > 0) {
    return Math.max(...fontSizes);
  }
  return fontScale === undefined ? undefined : `${fontScale}em`;
}

function reducedLineHeight(
  lineHeight: number | string | undefined,
  lineSpacingReduction: number | undefined
): number | string | undefined {
  if (lineSpacingReduction === undefined || lineSpacingReduction <= 0) {
    return lineHeight;
  }

  const scale = Math.max(0.1, 1 - lineSpacingReduction);
  if (typeof lineHeight === "number") {
    return lineHeight * scale;
  }
  if (typeof lineHeight === "string" && lineHeight.endsWith("px")) {
    const px = Number(lineHeight.slice(0, -2));
    return Number.isFinite(px) ? `${px * scale}px` : lineHeight;
  }
  return scale;
}

function numericLineHeight(
  lineHeight: number | string | undefined,
  fontSizePx: number
): number {
  if (typeof lineHeight === "number") {
    return lineHeight <= 4 ? fontSizePx * lineHeight : lineHeight;
  }
  if (typeof lineHeight === "string" && lineHeight.endsWith("px")) {
    const px = Number(lineHeight.slice(0, -2));
    return Number.isFinite(px) ? px : fontSizePx * 1.1;
  }
  return fontSizePx * 1.1;
}

function paragraphEstimatedHeight(
  paragraph: PptxRenderParagraph,
  fontScale: number | undefined,
  lineSpacingReduction: number | undefined
): number {
  const fontSize = paragraphFontSize(paragraph, fontScale);
  const fontSizePx =
    typeof fontSize === "number" && Number.isFinite(fontSize) ? fontSize : 24;
  const lineHeight = numericLineHeight(
    reducedLineHeight(paragraph.lineHeight, lineSpacingReduction),
    fontSizePx
  );
  return (
    Math.max(fontSizePx, lineHeight) +
    (paragraph.marginTopPx ?? 0) +
    (paragraph.marginBottomPx ?? 0)
  );
}

function textShapeHasVisibleText(shape: PptxRenderTextShape): boolean {
  return shape.paragraphs.some((paragraph) =>
    paragraph.runs.some((run) => run.text.length > 0)
  );
}

function autofitTextShapeMinHeight(shape: PptxRenderShape): number | undefined {
  if (
    shape.type !== "text" ||
    shape.autofit?.type !== "shape" ||
    shape.rect.heightPx > 1 ||
    !textShapeHasVisibleText(shape)
  ) {
    return undefined;
  }
  const contentHeight = shape.paragraphs.reduce(
    (height, paragraph) =>
      height +
      paragraphEstimatedHeight(
        paragraph,
        shape.autofit?.fontScale,
        shape.autofit?.lineSpacingReduction
      ),
    0
  );
  const insetHeight =
    (shape.textInsets?.topPx ?? 0) + (shape.textInsets?.bottomPx ?? 0);
  return Math.max(1, contentHeight + insetHeight);
}

function tabStopWidth(
  tabStops: PptxRenderTextTabStop[] | undefined,
  tabIndex: number
): number | string {
  const tabStop = tabStops?.[tabIndex];
  const position = tabStop?.positionPx;
  if (position === undefined) {
    return "2em";
  }

  const previousPosition =
    tabIndex > 0 ? tabStops?.[tabIndex - 1]?.positionPx : 0;
  const width = position - (previousPosition ?? 0);
  return width > 0 ? width : "2em";
}

function textRunStyle(
  run: PptxRenderTextRun,
  fontScale: number | undefined
): React.CSSProperties {
  return {
    color: run.style.color,
    fontFamily: run.style.fontFamily,
    fontSize: scaledFontSize(run.style.fontSizePx, fontScale),
    fontStyle: run.style.italic ? "italic" : undefined,
    fontWeight: run.style.bold ? 700 : undefined,
    fontVariantCaps: run.style.fontVariantCaps,
    letterSpacing: run.style.letterSpacingPx,
    opacity: run.style.opacity,
    textDecoration:
      [
        run.style.underline ? "underline" : "",
        run.style.strike ? "line-through" : ""
      ]
        .filter(Boolean)
        .join(" ") || undefined,
    textTransform: run.style.textTransform,
    verticalAlign:
      run.style.baselineShiftPercent === undefined ||
      run.style.baselineShiftPercent === 0
        ? undefined
        : `${run.style.baselineShiftPercent}%`
  };
}

type TextRunPart =
  | { kind: "tab"; offset: number }
  | { kind: "text"; offset: number; text: string };

function textRunParts(text: string): TextRunPart[] {
  const parts: TextRunPart[] = [];
  let start = 0;
  while (start <= text.length) {
    const tabOffset = text.indexOf("\t", start);
    if (tabOffset === -1) {
      const remaining = text.slice(start);
      if (remaining) {
        parts.push({ kind: "text", offset: start, text: remaining });
      }
      break;
    }

    const segment = text.slice(start, tabOffset);
    if (segment) {
      parts.push({ kind: "text", offset: start, text: segment });
    }
    parts.push({ kind: "tab", offset: tabOffset });
    start = tabOffset + 1;
  }
  return parts;
}

function PptxTextRunPartRenderer({
  fontScale,
  part,
  run
}: {
  fontScale?: number;
  part: Extract<TextRunPart, { kind: "text" }>;
  run: PptxRenderTextRun;
}) {
  const style = textRunStyle(run, fontScale);
  const title = run.hyperlink?.tooltip ?? run.hyperlink?.action;
  const href = safeHyperlinkHref(run.hyperlink?.action);
  if (run.hyperlink) {
    const link = (
      <a
        className="tsh-pptx-hyperlink"
        data-tsh-pptx-hyperlink-action={run.hyperlink.action}
        data-tsh-pptx-hyperlink-relationship-id={run.hyperlink.relationshipId}
        href={href}
        rel={href ? "noreferrer" : undefined}
        role={href ? undefined : "link"}
        style={style}
        target={href ? "_blank" : undefined}
      >
        {part.text}
      </a>
    );
    return title ? (
      <QuickTooltip key={`${run.id}-text-${part.offset}`} label={title}>
        {link}
      </QuickTooltip>
    ) : (
      <a
        className="tsh-pptx-hyperlink"
        data-tsh-pptx-hyperlink-action={run.hyperlink.action}
        data-tsh-pptx-hyperlink-relationship-id={run.hyperlink.relationshipId}
        href={href}
        key={`${run.id}-text-${part.offset}`}
        rel={href ? "noreferrer" : undefined}
        role={href ? undefined : "link"}
        style={style}
        target={href ? "_blank" : undefined}
      >
        {part.text}
      </a>
    );
  }

  return (
    <span key={`${run.id}-text-${part.offset}`} style={style}>
      {part.text}
    </span>
  );
}

function PptxParagraphRenderer({
  fontScale,
  lineSpacingReduction,
  paragraph
}: {
  fontScale?: number;
  lineSpacingReduction?: number;
  paragraph: PptxRenderParagraph;
}) {
  let tabIndex = 0;
  return (
    <p
      className="tsh-pptx-paragraph"
      style={{
        fontSize: paragraphFontSize(paragraph, fontScale),
        lineHeight: reducedLineHeight(
          paragraph.lineHeight,
          lineSpacingReduction
        ),
        marginBottom: paragraph.marginBottomPx,
        marginLeft: paragraph.marginLeftPx,
        marginTop: paragraph.marginTopPx,
        textAlign: textAlign(paragraph.alignment),
        textIndent: paragraph.textIndentPx
      }}
    >
      {paragraph.bullet ? (
        <span
          className="tsh-pptx-bullet"
          style={{
            fontFamily: paragraph.bullet.fontFamily,
            fontSize: paragraph.bullet.fontSize
          }}
        >
          {paragraph.bullet.character ?? "\u2022"}
        </span>
      ) : null}
      {paragraph.runs.flatMap((run) =>
        textRunParts(run.text).map((part) => {
          if (part.kind === "tab") {
            const currentTabIndex = tabIndex;
            const tabStop = paragraph.tabStops?.[currentTabIndex];
            tabIndex += 1;
            return (
              <span
                aria-hidden="true"
                className="tsh-pptx-tab"
                data-tsh-pptx-tab-align={tabStop?.alignment}
                data-tsh-pptx-tab-index={currentTabIndex}
                key={`${run.id}-tab-${part.offset}`}
                style={{
                  width: tabStopWidth(paragraph.tabStops, currentTabIndex)
                }}
              />
            );
          }
          return (
            <PptxTextRunPartRenderer
              fontScale={fontScale}
              key={`${run.id}-text-${part.offset}`}
              part={part}
              run={run}
            />
          );
        })
      )}
    </p>
  );
}

export function pptxShapeFrameSize(shape: PptxRenderShape): {
  height: number;
  width: number;
} {
  const preset = shape.geometry?.preset ?? "rect";
  const minSize = drawingMlIsConnectorPreset(preset) ? 1 : 0;
  return {
    height: Math.max(
      minSize,
      autofitTextShapeMinHeight(shape) ?? shape.rect.heightPx
    ),
    width: Math.max(minSize, shape.rect.widthPx)
  };
}

function PptxShapeFrame({
  shape,
  children
}: {
  children?: React.ReactNode;
  shape: PptxRenderShape;
}) {
  const size = pptxShapeFrameSize(shape);
  return (
    <div
      className="tsh-pptx-shape"
      style={{
        height: size.height,
        left: shape.rect.xPx,
        top: shape.rect.yPx,
        transform: shapeTransform(shape),
        width: size.width
      }}
    >
      {children}
    </div>
  );
}

function isChildRectInGroupAbsoluteSpace(
  parent: PptxRenderShape,
  child: PptxRenderShape
): boolean {
  const parentRight = parent.rect.xPx + parent.rect.widthPx;
  const parentBottom = parent.rect.yPx + parent.rect.heightPx;
  const childRight = child.rect.xPx + child.rect.widthPx;
  const childBottom = child.rect.yPx + child.rect.heightPx;
  return (
    child.rect.xPx >= parent.rect.xPx &&
    child.rect.yPx >= parent.rect.yPx &&
    childRight <= parentRight &&
    childBottom <= parentBottom
  );
}

function offsetShapeRect<T extends PptxRenderShape>(
  shape: T,
  offsetX: number,
  offsetY: number
): T {
  return {
    ...shape,
    ...(shape.type === "group"
      ? {
          children: shape.children.map((child) =>
            offsetShapeRect(child, offsetX, offsetY)
          )
        }
      : {}),
    rect: {
      ...shape.rect,
      xPx: shape.rect.xPx - offsetX,
      yPx: shape.rect.yPx - offsetY
    }
  };
}

function shapeWithLocalGroupRect<T extends PptxRenderShape>(
  parent: PptxRenderShape,
  child: T
): T {
  return isChildRectInGroupAbsoluteSpace(parent, child)
    ? offsetShapeRect(child, parent.rect.xPx, parent.rect.yPx)
    : child;
}

function PptxShapeSvg({ shape }: { shape: PptxRenderShape }) {
  const preset = shape.geometry?.preset ?? "rect";
  const fill = effectiveShapeFill(shape);
  const line = effectiveShapeLine(shape);
  const stroke = line?.color ?? "transparent";
  const width = Math.max(1, shape.rect.widthPx);
  const height = Math.max(1, shape.rect.heightPx);
  const customPaths = shapeCustomGeometryPaths(shape);
  const customViewBox = drawingMlCustomGeometryViewBox(customPaths);
  const customSvgPaths = customViewBox
    ? drawingMlCustomGeometrySvgPaths(customPaths, { viewBox: customViewBox })
    : [];
  const connectorPath = drawingMlPresetConnectorSvgPath(
    preset,
    width,
    height,
    shape.rect.widthPx,
    shape.rect.heightPx
  );
  const presetPath =
    customSvgPaths.length || connectorPath
      ? undefined
      : drawingMlPresetGeometrySvgPath(preset, width, height);
  const fillId = `${safeSvgId(shape.id)}-fill`;
  const common = {
    fill: fillSvgPaint(fill, fillId),
    fillRule: fillRuleForPreset(preset),
    fillOpacity: fill?.type === "solid" ? fill.opacity : undefined,
    stroke,
    strokeDasharray: strokeDasharray(line),
    strokeOpacity: line?.opacity,
    strokeWidth: strokeWidth(line)
  };

  return (
    <svg
      aria-hidden="true"
      className="tsh-pptx-shape-geometry"
      focusable="false"
      style={{ filter: shapeEffectFilter(shape) }}
      viewBox={
        customViewBox
          ? `0 0 ${customViewBox.width} ${customViewBox.height}`
          : `0 0 ${width} ${height}`
      }
    >
      <defs>
        <PptxFillDefs fill={fill} id={fillId} />
        <PptxLineMarkers shape={shape} />
      </defs>
      {customSvgPaths.length ? (
        customSvgPaths.map((path) => (
          <path
            {...common}
            d={path.d}
            fill={path.fill ? common.fill : "none"}
            key={`custom-${path.d}`}
            stroke={path.stroke ? stroke : "none"}
            vectorEffect="non-scaling-stroke"
          />
        ))
      ) : preset === "ellipse" ? (
        <ellipse
          {...common}
          cx={width / 2}
          cy={height / 2}
          rx={width / 2}
          ry={height / 2}
        />
      ) : connectorPath ? (
        <path
          {...common}
          d={connectorPath}
          fill="none"
          markerEnd={
            line?.endArrow ? `url(#${safeSvgId(shape.id)}-line-end)` : undefined
          }
          markerStart={
            line?.beginArrow
              ? `url(#${safeSvgId(shape.id)}-line-start)`
              : undefined
          }
        />
      ) : presetPath ? (
        <path {...common} d={presetPath} />
      ) : (
        <rect
          {...common}
          height={height}
          rx={preset === "roundRect" ? Math.min(width, height) * 0.08 : 0}
          width={width}
          x={0}
          y={0}
        />
      )}
    </svg>
  );
}

function shapeCustomGeometryPaths(
  shape: PptxRenderShape
): DrawingMlGeometryPathSource[] | undefined {
  return shape.geometry?.customPaths?.length
    ? shape.geometry.customPaths
    : shape.drawingMl?.geometry?.paths;
}

export interface PptxChartValueScale {
  max: number;
  min: number;
  range: number;
}

export interface PptxChartGridlineLine {
  dashArray?: string;
  key: string;
  kind: "major" | "minor";
  stroke: string;
  width: number;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

type ChartPoint = PptxRenderChartValue & { x: number; y: number };

function chartValueScale(chart: PptxRenderChart): PptxChartValueScale {
  const values = chart.series
    .flatMap((series) => series.values)
    .map(({ value }) => value);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const range = Math.max(1, max - min);
  return { max, min, range };
}

function chartValueY(
  value: number,
  scale: PptxChartValueScale,
  top: number,
  plotHeight: number
): number {
  return top + ((scale.max - value) / scale.range) * plotHeight;
}

function chartTickValues(scale: PptxChartValueScale): number[] {
  const middle =
    scale.min < 0 && scale.max > 0 ? 0 : scale.min + scale.range / 2;
  return [scale.max, middle, scale.min].filter(
    (value, index, values) =>
      values.findIndex((item) => Math.abs(item - value) < 0.000001) === index
  );
}

function chartMinorTickValues(scale: PptxChartValueScale): number[] {
  const majorTicks = chartTickValues(scale).sort((left, right) => right - left);
  return majorTicks.slice(0, -1).flatMap((value, index) => {
    const nextValue = majorTicks[index + 1];
    return nextValue === undefined ? [] : [(value + nextValue) / 2];
  });
}

function chartGroupedNumberText(value: string): string {
  const [integerPart = "0", decimalPart] = value.split(".");
  const sign = integerPart?.startsWith("-") ? "-" : "";
  const digits = sign ? integerPart.slice(1) : integerPart;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/gu, ",");
  return decimalPart === undefined
    ? `${sign}${grouped}`
    : `${sign}${grouped}.${decimalPart}`;
}

function chartNumberText(value: number, numberFormatCode?: string): string {
  const formatCode =
    numberFormatCode?.split(";")[value < 0 ? 1 : 0] ?? numberFormatCode;
  const normalizedFormat = formatCode
    ?.replace(/\\./gu, "")
    .replace(/\[[^\]]+\]/gu, "");
  const decimalPlacesMatch = normalizedFormat?.match(/\.([0#]+)/u);
  const decimalPlaces = decimalPlacesMatch?.[1]?.length;
  const isPercent = normalizedFormat?.includes("%") ?? false;
  const formattedValue = isPercent ? value * 100 : value;

  if (
    normalizedFormat &&
    (decimalPlaces !== undefined || normalizedFormat.includes(",") || isPercent)
  ) {
    const rounded =
      decimalPlaces === undefined
        ? `${Math.round(formattedValue)}`
        : formattedValue.toFixed(decimalPlaces);
    const grouped = normalizedFormat.includes(",")
      ? chartGroupedNumberText(rounded)
      : rounded;
    return isPercent ? `${grouped}%` : grouped;
  }

  if (Math.abs(formattedValue) >= 100 || Number.isInteger(formattedValue)) {
    return `${Math.round(formattedValue)}`;
  }
  return `${Math.round(formattedValue * 10) / 10}`;
}

function chartShortLabelText(value: string): string {
  return value.length > 14 ? `${value.slice(0, 11)}...` : value;
}

function chartCategoryCount(chart: PptxRenderChart): number {
  return Math.max(
    1,
    chart.categories.length,
    ...chart.series.map(({ values }) => (values.at(-1)?.index ?? 0) + 1)
  );
}

function chartLabelStride(categories: string[], plotWidth: number): number {
  const maxLabels = Math.max(1, Math.floor(plotWidth / 54));
  return Math.max(1, Math.ceil(categories.length / maxLabels));
}

function pieSliceColor(chart: PptxRenderChart, valueIndex: number): string {
  const series = chartOrderedSeries(chart)[valueIndex];
  return series
    ? chartSeriesColor(series)
    : (CHART_FALLBACK_COLORS[valueIndex % CHART_FALLBACK_COLORS.length] ??
        "#4472C4");
}

function pieSliceFill(
  chart: PptxRenderChart,
  valueIndex: number
): PptxRenderFill {
  const series = chartOrderedSeries(chart)[valueIndex];
  return series
    ? chartSeriesFill(series)
    : {
        color:
          CHART_FALLBACK_COLORS[valueIndex % CHART_FALLBACK_COLORS.length] ??
          "#4472C4",
        type: "solid"
      };
}

function isPieLikeChart(chart: PptxRenderChart): boolean {
  return chart.chartType === "doughnut" || chart.chartType === "pie";
}

function chartOrderedSeries(chart: PptxRenderChart): PptxRenderChart["series"] {
  return chart.series
    .map((series, originalIndex) => ({ originalIndex, series }))
    .sort((left, right) => {
      const leftOrder =
        left.series.order ?? left.series.index ?? left.originalIndex;
      const rightOrder =
        right.series.order ?? right.series.index ?? right.originalIndex;
      return leftOrder - rightOrder || left.originalIndex - right.originalIndex;
    })
    .map(({ series }) => series);
}

function chartShapeFill(
  formatting: PptxRenderChartShapeFormatting | undefined,
  fallbackColor?: string
): PptxRenderFill | undefined {
  const drawingMlFill = fillFromDrawingMlMetadata(formatting?.drawingMl);
  if (drawingMlFill) {
    return drawingMlFill;
  }
  const color = formatting?.backgroundColor ?? fallbackColor;
  return color ? { color, type: "solid" } : undefined;
}

function drawingMlLineIsNoFill(
  metadata: PptxRenderShape["drawingMl"]
): boolean {
  const fillType =
    metadata?.resolvedLine?.fill?.type ?? metadata?.line?.fill?.type;
  return drawingMlNoFill(fillType);
}

function chartShapeLineNoFill(
  formatting: PptxRenderChartShapeFormatting | undefined
): boolean {
  return drawingMlLineIsNoFill(formatting?.drawingMl);
}

export function chartShapeLine(
  formatting: PptxRenderChartShapeFormatting | undefined,
  fallbackColor?: string
): PptxRenderLine | undefined {
  if (chartShapeLineNoFill(formatting)) {
    return undefined;
  }
  const drawingMlLine = lineFromDrawingMlMetadata(formatting?.drawingMl);
  if (drawingMlLine) {
    return drawingMlLine;
  }
  const color = formatting?.borderColor ?? fallbackColor;
  return color ? { color, widthPx: 1 } : undefined;
}

function chartLineStroke(
  line: PptxRenderLine | undefined,
  fallbackColor?: string
): string | undefined {
  return colorWithOpacity(line?.color ?? fallbackColor, line?.opacity);
}

function chartLineStrokeWidth(
  line: PptxRenderLine | undefined,
  fallbackWidth = 1
): number {
  return line ? strokeWidth(line) : fallbackWidth;
}

function chartSeriesFill(
  series: PptxRenderChart["series"][number]
): PptxRenderFill {
  return (
    chartShapeFill(series.shape, series.color) ?? {
      color: series.color,
      type: "solid"
    }
  );
}

function chartFillColor(
  fill: PptxRenderFill | undefined,
  fallbackColor: string
): string {
  if (!fill || fill.type === "none") {
    return "transparent";
  }
  return colorWithOpacity(fillBaseColor(fill), fill.opacity) ?? fallbackColor;
}

function chartSeriesColor(series: PptxRenderChart["series"][number]): string {
  return chartFillColor(chartSeriesFill(series), series.color);
}

function chartSeriesLine(
  series: PptxRenderChart["series"][number]
): PptxRenderLine | undefined {
  return chartShapeLine(series.shape, series.color);
}

function chartSeriesFillId(chartId: string, seriesIndex: number): string {
  return `${safeSvgId(chartId)}-series-${seriesIndex}-fill`;
}

export function chartMarkerFill(
  series: PptxRenderChart["series"][number]
): PptxRenderFill {
  return (
    chartShapeFill(series.marker?.shape, chartSeriesColor(series)) ??
    chartSeriesFill(series)
  );
}

export function chartMarkerLine(
  series: PptxRenderChart["series"][number]
): PptxRenderLine | undefined {
  if (chartShapeLineNoFill(series.marker?.shape)) {
    return undefined;
  }
  return (
    chartShapeLine(series.marker?.shape, chartSeriesColor(series)) ??
    chartSeriesLine(series)
  );
}

export function chartTrendlineLine(
  series: PptxRenderChart["series"][number]
): PptxRenderLine | undefined {
  if (chartShapeLineNoFill(series.trendline?.shape)) {
    return undefined;
  }
  return (
    chartShapeLine(series.trendline?.shape, chartSeriesColor(series)) ??
    chartSeriesLine(series)
  );
}

export function chartErrorBarLine(
  series: PptxRenderChart["series"][number]
): PptxRenderLine | undefined {
  if (chartShapeLineNoFill(series.errorBars?.shape)) {
    return undefined;
  }
  return (
    chartShapeLine(series.errorBars?.shape, "#475467") ??
    chartSeriesLine(series)
  );
}

function chartMarkerFillId(chartId: string, seriesIndex: number): string {
  return `${safeSvgId(chartId)}-series-${seriesIndex}-marker-fill`;
}

function chartSeriesRenderKey(
  series: PptxRenderChart["series"][number],
  kind: string
): string {
  return `${kind}-${series.order ?? ""}-${series.index ?? ""}-${series.name ?? ""}-${series.color}-${series.values.map(({ value }) => value).join(",")}`;
}

function chartLegendItems(
  chart: PptxRenderChart
): Array<{ color: string; id: string; label: string }> {
  if (chart.chartType === "unknown") {
    return [];
  }

  if (isPieLikeChart(chart)) {
    const values = chartOrderedSeries(chart)[0]?.values ?? [];
    return values.map(({ index: valueIndex, value }) => {
      const color = pieSliceColor(chart, valueIndex);
      const label = chart.categories[valueIndex] || `Slice ${valueIndex + 1}`;
      return {
        color,
        id: `${label}-${value}-${color}`,
        label
      };
    });
  }

  return chartOrderedSeries(chart).map((series) => ({
    color: chartSeriesColor(series),
    id: `${series.name ?? "series"}-${chartSeriesColor(series)}`,
    label: series.name || "Series"
  }));
}

/** The x of each scatter point, undefined for a blank cell. */
function chartScatterXValues(
  categories: string[]
): (number | undefined)[] | undefined {
  const values = categories.map((category) =>
    category === "" ? undefined : Number(category)
  );
  return values.some((value) => value !== undefined) &&
    values.every((value) => value === undefined || Number.isFinite(value))
    ? values
    : undefined;
}

function chartDataLabels(
  chart: PptxRenderChart,
  series: PptxRenderChart["series"][number]
) {
  return series.dataLabels ?? chart.plotDataLabels;
}

function chartMarkerRadius(series: PptxRenderChart["series"][number]): number {
  return Math.max(2, Math.min(8, (series.marker?.size ?? 6) / 2));
}

function chartStarMarkerPath(x: number, y: number, radius: number): string {
  const vertices: Array<[number, number]> = [];
  for (let index = 0; index < 10; index += 1) {
    const angle = -Math.PI / 2 + (Math.PI * index) / 5;
    const pointRadius = index % 2 === 0 ? radius : radius * 0.42;
    vertices.push([
      x + Math.cos(angle) * pointRadius,
      y + Math.sin(angle) * pointRadius
    ]);
  }
  return pointsPath(vertices);
}

function chartMarkerPath(
  symbol: string | undefined,
  x: number,
  y: number,
  radius: number
): string | undefined {
  switch (symbol) {
    case "dash":
      return `M ${x - radius} ${y} H ${x + radius}`;
    case "diamond":
      return pointsPath([
        [x, y - radius],
        [x + radius, y],
        [x, y + radius],
        [x - radius, y]
      ]);
    case "square":
      return `M ${x - radius} ${y - radius} H ${x + radius} V ${y + radius} H ${x - radius} Z`;
    case "triangle":
      return pointsPath([
        [x, y - radius],
        [x + radius, y + radius],
        [x - radius, y + radius]
      ]);
    case "plus":
      return `M ${x - radius} ${y} H ${x + radius} M ${x} ${y - radius} V ${y + radius}`;
    case "star":
      return chartStarMarkerPath(x, y, radius);
    case "x":
      return `M ${x - radius} ${y - radius} L ${x + radius} ${y + radius} M ${x + radius} ${y - radius} L ${x - radius} ${y + radius}`;
    default:
      return undefined;
  }
}

function PptxChartMarker({
  fillId,
  point,
  series
}: {
  fillId: string;
  point: ChartPoint;
  series: PptxRenderChart["series"][number];
}) {
  if (series.marker?.symbol === "none") {
    return null;
  }

  const radius = chartMarkerRadius(series);
  const markerPath = chartMarkerPath(
    series.marker?.symbol,
    point.x,
    point.y,
    radius
  );
  const fill = chartMarkerFill(series);
  const fillColor = chartFillColor(fill, chartSeriesColor(series));
  const line = chartMarkerLine(series);
  const stroke = line ? chartLineStroke(line, fillColor) : undefined;
  const strokeWidthValue = chartLineStrokeWidth(line, 1);
  const filter = chartShapeEffectFilter(series.marker?.shape);
  if (markerPath) {
    const isOpenMarker =
      series.marker?.symbol === "dash" ||
      series.marker?.symbol === "plus" ||
      series.marker?.symbol === "x";
    return (
      <path
        d={markerPath}
        data-tsh-pptx-chart-marker={series.marker?.symbol}
        fill={
          isOpenMarker
            ? "none"
            : chartSeriesSvgFill(fill, fillId, chartSeriesColor(series))
        }
        fillOpacity={
          !isOpenMarker && fill.type === "solid" ? fill.opacity : undefined
        }
        stroke={stroke ?? "none"}
        strokeDasharray={strokeDasharray(line)}
        strokeWidth={
          isOpenMarker ? Math.max(1.5, strokeWidthValue) : strokeWidthValue
        }
        style={{ filter }}
      />
    );
  }

  return (
    <circle
      cx={point.x}
      cy={point.y}
      data-tsh-pptx-chart-marker={series.marker?.symbol ?? "circle"}
      fill={chartSeriesSvgFill(fill, fillId, chartSeriesColor(series))}
      fillOpacity={fill.type === "solid" ? fill.opacity : undefined}
      r={radius}
      stroke={stroke ?? "none"}
      strokeDasharray={strokeDasharray(line)}
      strokeWidth={strokeWidthValue}
      style={{ filter }}
    />
  );
}

function chartDataLabelText(
  chart: PptxRenderChart,
  series: PptxRenderChart["series"][number],
  value: number,
  valueIndex: number
): string | undefined {
  const labels = chartDataLabels(chart, series);
  if (
    !labels?.showValue &&
    !labels?.showCategoryName &&
    !labels?.showSeriesName
  ) {
    return undefined;
  }
  const parts = [
    labels.showSeriesName ? series.name : undefined,
    labels.showCategoryName ? chart.categories[valueIndex] : undefined,
    labels.showValue ? `${value}` : undefined
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(labels.separator || " ") : undefined;
}

function chartDataLabelPosition(
  chart: PptxRenderChart,
  series: PptxRenderChart["series"][number]
): string | undefined {
  return chartDataLabels(chart, series)?.position;
}

function pieDataLabelRadius(position: string | undefined): number {
  switch (position) {
    case "ctr":
      return 0.42;
    case "inEnd":
      return 0.72;
    case "outEnd":
      return 1.08;
    default:
      return 0.68;
  }
}

function pieDataLabelAnchor(
  position: string | undefined,
  angle: number
): "end" | "middle" | "start" {
  if (position !== "outEnd") {
    return "middle";
  }

  return Math.cos(angle) >= 0 ? "start" : "end";
}

function pointDataLabelAnchor(
  position: string | undefined
): "end" | "middle" | "start" {
  if (position === "l") {
    return "end";
  }
  if (position === "r") {
    return "start";
  }
  return "middle";
}

function pointDataLabelOffset(position: string | undefined): {
  dx: number;
  dy: number;
} {
  switch (position) {
    case "b":
      return { dx: 0, dy: 12 };
    case "ctr":
      return { dx: 0, dy: 3 };
    case "l":
      return { dx: -6, dy: 3 };
    case "r":
      return { dx: 6, dy: 3 };
    default:
      return { dx: 0, dy: -6 };
  }
}

function barDataLabelY(
  position: string | undefined,
  value: number,
  valueY: number,
  zeroY: number
): number {
  const top = Math.min(valueY, zeroY);
  const bottom = Math.max(valueY, zeroY);
  switch (position) {
    case "ctr":
      return (top + bottom) / 2 + 3;
    case "inBase":
      return value >= 0 ? zeroY - 3 : zeroY + 9;
    case "inEnd":
      return value >= 0 ? top + 9 : bottom - 3;
    default:
      return value >= 0 ? top - 3 : bottom + 9;
  }
}

function chartAxis(
  chart: PptxRenderChart,
  axisKind: "cat" | "val" | "x" | "y"
): NonNullable<PptxRenderChart["axes"]>[number] | undefined {
  return chart.axes?.find((axis) => axis.axisKind === axisKind);
}

function chartAxisTitle(
  chart: PptxRenderChart,
  axisKind: "cat" | "val" | "x" | "y"
): string | undefined {
  return chartAxis(chart, axisKind)?.title;
}

function chartAxisPosition(
  chart: PptxRenderChart,
  axisKind: "cat" | "val" | "x" | "y"
): string | undefined {
  return chartAxis(chart, axisKind)?.position;
}

function chartAxisTickLabelsVisible(
  chart: PptxRenderChart,
  axisKind: "cat" | "val" | "x" | "y"
): boolean {
  return chartAxis(chart, axisKind)?.tickLabelPosition !== "none";
}

function chartValueTickLine(
  axisX: number,
  axisSide: "left" | "right",
  majorTickMark: string | undefined
): { x1: number; x2: number } | undefined {
  if (majorTickMark === "none") {
    return undefined;
  }

  if (majorTickMark === "cross") {
    return { x1: axisX - 4, x2: axisX + 4 };
  }

  if (majorTickMark === "out") {
    return axisSide === "right"
      ? { x1: axisX, x2: axisX + 4 }
      : { x1: axisX, x2: axisX - 4 };
  }

  return axisSide === "right"
    ? { x1: axisX, x2: axisX - 4 }
    : { x1: axisX, x2: axisX + 4 };
}

function chartCategoryAxisSide(chart: PptxRenderChart): "bottom" | "top" {
  const position = chartAxisPosition(
    chart,
    chart.chartType === "scatter" ? "x" : "cat"
  );
  return position === "t" || position === "top" ? "top" : "bottom";
}

function chartValueAxisSide(chart: PptxRenderChart): "left" | "right" {
  const position = chartAxisPosition(
    chart,
    chart.chartType === "scatter" ? "y" : "val"
  );
  return position === "r" || position === "right" ? "right" : "left";
}

function chartValueTicks(
  scale: PptxChartValueScale,
  left: number,
  top: number,
  plotHeight: number,
  plotWidth: number,
  axisSide: "left" | "right",
  showLabels: boolean,
  numberFormatCode?: string,
  majorTickMark?: string,
  axisLine?: PptxRenderLine
) {
  const axisX = axisSide === "right" ? left + plotWidth : left;
  const textAnchor = axisSide === "right" ? "start" : "end";
  const textX = axisSide === "right" ? axisX + 3 : axisX - 3;
  const tickStroke = chartLineStroke(axisLine, "#eef1f5") ?? "#eef1f5";
  return chartTickValues(scale).map((value) => {
    const y = chartValueY(value, scale, top, plotHeight);
    const tickLine = chartValueTickLine(axisX, axisSide, majorTickMark);
    return (
      <g key={`tick-${value}`}>
        {tickLine ? (
          <line
            stroke={tickStroke}
            strokeDasharray={strokeDasharray(axisLine)}
            strokeWidth={chartLineStrokeWidth(axisLine, 1)}
            x1={tickLine.x1}
            x2={tickLine.x2}
            y1={y}
            y2={y}
          />
        ) : null}
        {showLabels ? (
          <text
            fill="#667085"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
            fontSize="8"
            textAnchor={textAnchor}
            x={textX}
            y={y + 3}
          >
            {chartNumberText(value, numberFormatCode)}
          </text>
        ) : null}
      </g>
    );
  });
}

export function pptxChartValueGridlineLines({
  gridLine,
  kind,
  left,
  plotHeight,
  plotWidth,
  scale,
  top,
  visible = true
}: {
  gridLine?: PptxRenderLine;
  kind: "major" | "minor";
  left: number;
  plotHeight: number;
  plotWidth: number;
  scale: PptxChartValueScale;
  top: number;
  visible?: boolean;
}): PptxChartGridlineLine[] {
  if (!visible) {
    return [];
  }
  const values =
    kind === "minor" ? chartMinorTickValues(scale) : chartTickValues(scale);
  const stroke = chartLineStroke(gridLine, "#eef1f5") ?? "#eef1f5";
  return values.map((value) => {
    const y = chartValueY(value, scale, top, plotHeight);
    return {
      dashArray: strokeDasharray(gridLine),
      key: `${kind}-gridline-${value}`,
      kind,
      stroke,
      width: chartLineStrokeWidth(gridLine, 1),
      x1: left,
      x2: left + plotWidth,
      y1: y,
      y2: y
    };
  });
}

function chartValueGridlines(
  scale: PptxChartValueScale,
  left: number,
  top: number,
  plotHeight: number,
  plotWidth: number,
  majorGridLine?: PptxRenderLine,
  minorGridLine?: PptxRenderLine,
  majorGridLineVisible = true
) {
  const lines = [
    ...(minorGridLine
      ? pptxChartValueGridlineLines({
          gridLine: minorGridLine,
          kind: "minor",
          left,
          plotHeight,
          plotWidth,
          scale,
          top
        })
      : []),
    ...pptxChartValueGridlineLines({
      gridLine: majorGridLine,
      kind: "major",
      left,
      plotHeight,
      plotWidth,
      scale,
      top,
      visible: majorGridLineVisible
    })
  ];
  return lines.map((line) => (
    <line
      data-tsh-pptx-chart-gridline={
        line.kind === "minor" ? "value-minor" : "value"
      }
      key={line.key}
      stroke={line.stroke}
      strokeDasharray={line.dashArray}
      strokeWidth={line.width}
      x1={line.x1}
      x2={line.x2}
      y1={line.y1}
      y2={line.y2}
    />
  ));
}

function chartLegendPosition(
  chart: PptxRenderChart
): "bottom" | "left" | "right" | "top" | undefined {
  const position = chart.legend?.position;
  if (position === "none") {
    return undefined;
  }
  if (position === "l" || position === "left") {
    return "left";
  }
  if (position === "r" || position === "right") {
    return "right";
  }
  if (position === "t" || position === "top") {
    return "top";
  }
  return position ? "bottom" : undefined;
}

function chartLegendColumns(width: number): number {
  return Math.max(1, Math.floor((width - 24) / 86));
}

function chartLegendRows(width: number, itemCount: number): number {
  return Math.max(1, Math.ceil(itemCount / chartLegendColumns(width)));
}

interface ChartPlotArea {
  height: number;
  labelHeight: number;
  left: number;
  top: number;
  width: number;
}

function chartPlotArea(
  chart: PptxRenderChart,
  width: number,
  height: number,
  showLegend: boolean,
  legendItemCount = 0
): ChartPlotArea {
  const legendPosition =
    showLegend && !chart.legend?.overlay
      ? chartLegendPosition(chart)
      : undefined;
  const legendRows =
    legendPosition === "top" || legendPosition === "bottom"
      ? chartLegendRows(width, legendItemCount)
      : 1;
  const categoryAxisTitle = chartAxisTitle(
    chart,
    chart.chartType === "scatter" ? "x" : "cat"
  );
  const valueAxisTitle = chartAxisTitle(
    chart,
    chart.chartType === "scatter" ? "y" : "val"
  );
  const categoryTickLabelsVisible = chartAxisTickLabelsVisible(
    chart,
    chart.chartType === "scatter" ? "x" : "cat"
  );
  const categoryAxisSide = chartCategoryAxisSide(chart);
  const valueAxisSide = chartValueAxisSide(chart);
  const labelHeight =
    isPieLikeChart(chart) ||
    chart.categories.length === 0 ||
    !categoryTickLabelsVisible
      ? 0
      : 14;
  const categoryAxisSpace = labelHeight + (categoryAxisTitle ? 12 : 0);
  const valueAxisTitleSpace = valueAxisTitle ? 14 : 0;
  const left =
    18 +
    (valueAxisSide === "left" ? valueAxisTitleSpace : 0) +
    (legendPosition === "left" ? 74 : 0);
  const right =
    18 +
    (valueAxisSide === "right" ? valueAxisTitleSpace : 0) +
    (legendPosition === "right" ? 82 : 0);
  const top =
    24 +
    (categoryAxisSide === "top" ? categoryAxisSpace : 0) +
    (legendPosition === "top" ? 8 + legendRows * 13 : 0);
  const bottom =
    20 +
    (categoryAxisSide === "bottom" ? categoryAxisSpace : 0) +
    (legendPosition === "bottom" ? 6 + legendRows * 13 : 0);
  return {
    height: Math.max(1, height - top - bottom),
    labelHeight,
    left,
    top,
    width: Math.max(1, width - left - right)
  };
}

function chartLegendPositionForItem(
  chart: PptxRenderChart,
  width: number,
  height: number,
  itemIndex: number
): { markerX: number; markerY: number; textX: number; textY: number } {
  const position = chartLegendPosition(chart) ?? "bottom";
  if (position === "right") {
    const markerY = 30 + itemIndex * 13;
    return {
      markerX: Math.max(24, width - 74),
      markerY,
      textX: Math.max(35, width - 63),
      textY: markerY + 6
    };
  }
  if (position === "left") {
    const markerY = 30 + itemIndex * 13;
    return { markerX: 14, markerY, textX: 25, textY: markerY + 6 };
  }
  if (position === "top") {
    const columns = chartLegendColumns(width);
    const column = itemIndex % columns;
    const row = Math.floor(itemIndex / columns);
    const markerY = 24 + row * 13;
    return {
      markerX: 24 + column * 86,
      markerY,
      textX: 35 + column * 86,
      textY: markerY + 6
    };
  }
  const columns = chartLegendColumns(width);
  const column = itemIndex % columns;
  const row = Math.floor(itemIndex / columns);
  const markerY = height - 13 - row * 13;
  return {
    markerX: 24 + column * 86,
    markerY,
    textX: 35 + column * 86,
    textY: markerY + 6
  };
}

function trendlinePath(points: ChartPoint[]): string | undefined {
  if (points.length < 2) {
    return undefined;
  }

  const firstX = points[0]?.x ?? 0;
  const lastX = points[points.length - 1]?.x ?? firstX;
  if (Math.abs(lastX - firstX) < 0.000001) {
    return undefined;
  }

  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const denominator = points.reduce(
    (sum, point) => sum + (point.x - meanX) ** 2,
    0
  );
  if (denominator <= 0) {
    return undefined;
  }

  const slope =
    points.reduce(
      (sum, point) => sum + (point.x - meanX) * (point.y - meanY),
      0
    ) / denominator;
  const intercept = meanY - slope * meanX;
  return `M ${firstX} ${slope * firstX + intercept} L ${lastX} ${slope * lastX + intercept}`;
}

function PptxChartTrendline({
  points,
  series
}: {
  points: ChartPoint[];
  series: PptxRenderChart["series"][number];
}) {
  const trendline = series.trendline;
  const path = trendline ? trendlinePath(points) : undefined;
  if (!path) {
    return null;
  }
  const line = chartTrendlineLine(series);
  if (!line) {
    return null;
  }
  const stroke =
    chartLineStroke(line, chartSeriesColor(series)) ?? chartSeriesColor(series);

  return (
    <path
      d={path}
      data-tsh-pptx-chart-trendline={trendline?.type ?? "linear"}
      fill="none"
      opacity="0.75"
      stroke={stroke}
      strokeDasharray={strokeDasharray(line) ?? "5 3"}
      strokeWidth={Math.max(1.5, chartLineStrokeWidth(line, 1.5))}
      style={{ filter: chartShapeEffectFilter(trendline?.shape) }}
    />
  );
}

function PptxChartErrorBars({
  points,
  plotHeight,
  plotWidth,
  series
}: {
  plotHeight: number;
  plotWidth: number;
  points: ChartPoint[];
  series: PptxRenderChart["series"][number];
}) {
  if (!series.errorBars) {
    return null;
  }

  const isHorizontal = series.errorBars.direction === "x";
  const size = Math.max(
    4,
    Math.min(14, (isHorizontal ? plotWidth : plotHeight) * 0.08)
  );
  const cap = 4;
  const line = chartErrorBarLine(series);
  if (!line) {
    return null;
  }
  const stroke = chartLineStroke(line, "#475467") ?? "#475467";
  const strokeWidthValue = chartLineStrokeWidth(line, 1);
  return (
    <g
      data-tsh-pptx-chart-error-bar={series.errorBars.type ?? "errorBar"}
      style={{ filter: chartShapeEffectFilter(series.errorBars.shape) }}
    >
      {points.map((point) =>
        isHorizontal ? (
          <g key={`${series.name ?? series.color}-${point.index}-x-error`}>
            <line
              stroke={stroke}
              strokeDasharray={strokeDasharray(line)}
              strokeWidth={strokeWidthValue}
              x1={point.x - size}
              x2={point.x + size}
              y1={point.y}
              y2={point.y}
            />
            {series.errorBars?.endStyle !== "noCap" ? (
              <>
                <line
                  stroke={stroke}
                  strokeDasharray={strokeDasharray(line)}
                  strokeWidth={strokeWidthValue}
                  x1={point.x - size}
                  x2={point.x - size}
                  y1={point.y - cap}
                  y2={point.y + cap}
                />
                <line
                  stroke={stroke}
                  strokeDasharray={strokeDasharray(line)}
                  strokeWidth={strokeWidthValue}
                  x1={point.x + size}
                  x2={point.x + size}
                  y1={point.y - cap}
                  y2={point.y + cap}
                />
              </>
            ) : null}
          </g>
        ) : (
          <g key={`${series.name ?? series.color}-${point.index}-y-error`}>
            <line
              stroke={stroke}
              strokeDasharray={strokeDasharray(line)}
              strokeWidth={strokeWidthValue}
              x1={point.x}
              x2={point.x}
              y1={point.y - size}
              y2={point.y + size}
            />
            {series.errorBars?.endStyle !== "noCap" ? (
              <>
                <line
                  stroke={stroke}
                  strokeDasharray={strokeDasharray(line)}
                  strokeWidth={strokeWidthValue}
                  x1={point.x - cap}
                  x2={point.x + cap}
                  y1={point.y - size}
                  y2={point.y - size}
                />
                <line
                  stroke={stroke}
                  strokeDasharray={strokeDasharray(line)}
                  strokeWidth={strokeWidthValue}
                  x1={point.x - cap}
                  x2={point.x + cap}
                  y1={point.y + size}
                  y2={point.y + size}
                />
              </>
            ) : null}
          </g>
        )
      )}
    </g>
  );
}

function PptxChartPlot({
  chart,
  height,
  plotAreaFill,
  plotAreaFillId,
  plotAreaLine,
  shapeId,
  showLegend,
  width
}: {
  chart: PptxRenderChart;
  height: number;
  plotAreaFill?: PptxRenderFill;
  plotAreaFillId: string;
  plotAreaLine?: PptxRenderLine;
  shapeId: string;
  showLegend: boolean;
  width: number;
}) {
  if (chart.chartType === "unknown") {
    return null;
  }

  const legendItemCount = chartLegendItems(chart).length;
  const scale = chartValueScale(chart);
  const plotArea = chartPlotArea(
    chart,
    width,
    height,
    showLegend,
    legendItemCount
  );
  const plotHeight = plotArea.height;
  const plotWidth = plotArea.width;
  const left = plotArea.left;
  const top = plotArea.top;
  const categoryAxisKind = chart.chartType === "scatter" ? "x" : "cat";
  const valueAxisKind = chart.chartType === "scatter" ? "y" : "val";
  const categoryAxis = chartAxis(chart, categoryAxisKind);
  const categoryAxisSide = chartCategoryAxisSide(chart);
  const valueAxisSide = chartValueAxisSide(chart);
  const categoryTickLabelsVisible = chartAxisTickLabelsVisible(
    chart,
    categoryAxisKind
  );
  const valueAxis = chartAxis(chart, valueAxisKind);
  const categoryAxisLineHidden = chartShapeLineNoFill(categoryAxis?.axisLine);
  const valueAxisLineHidden = chartShapeLineNoFill(valueAxis?.axisLine);
  const majorGridLineHidden = chartShapeLineNoFill(valueAxis?.majorGridLine);
  const minorGridLineHidden = chartShapeLineNoFill(valueAxis?.minorGridLine);
  const categoryAxisLine = categoryAxisLineHidden
    ? undefined
    : chartShapeLine(categoryAxis?.axisLine, "#d7dce3");
  const valueAxisLine = valueAxisLineHidden
    ? undefined
    : chartShapeLine(valueAxis?.axisLine, "#d7dce3");
  const majorGridLine = majorGridLineHidden
    ? undefined
    : chartShapeLine(valueAxis?.majorGridLine, "#eef1f5");
  const minorGridLine =
    !minorGridLineHidden && valueAxis?.minorGridLine
      ? chartShapeLine(valueAxis.minorGridLine, "#eef1f5")
      : undefined;
  const valueTickLabelsVisible = valueAxis?.tickLabelPosition !== "none";
  const valueAxisX = valueAxisSide === "right" ? left + plotWidth : left;
  const zeroY = chartValueY(0, scale, top, plotHeight);
  const labelY = categoryAxisSide === "top" ? top - 8 : top + plotHeight + 11;
  const categoryCount = chartCategoryCount(chart);
  const labelStride = chartLabelStride(chart.categories, plotWidth);
  const orderedSeries = chartOrderedSeries(chart);
  const plotAreaEffectFilter = drawingMlEffectFilter(chart.plotAreaDrawingMl);
  const plotAreaRect = (
    <g style={{ filter: plotAreaEffectFilter }}>
      {plotAreaFill ? (
        <rect
          data-tsh-pptx-chart-plot-area-fill="true"
          fill={fillSvgPaint(plotAreaFill, plotAreaFillId)}
          fillOpacity={
            plotAreaFill.type === "solid" ? plotAreaFill.opacity : undefined
          }
          height={plotHeight}
          width={plotWidth}
          x={left}
          y={top}
        />
      ) : null}
      {plotAreaLine ? (
        <rect
          data-tsh-pptx-chart-plot-area-line="true"
          fill="none"
          height={plotHeight}
          stroke={chartLineStroke(plotAreaLine, "transparent")}
          strokeDasharray={strokeDasharray(plotAreaLine)}
          strokeOpacity={plotAreaLine.opacity}
          strokeWidth={chartLineStrokeWidth(plotAreaLine, 1)}
          width={plotWidth}
          x={left}
          y={top}
        />
      ) : null}
    </g>
  );

  if (isPieLikeChart(chart)) {
    const values = orderedSeries[0]?.values ?? [];
    const series = orderedSeries[0];
    const total =
      values.reduce((sum, { value }) => sum + Math.max(0, value), 0) || 1;
    const centerX = width / 2;
    const centerY = top + plotHeight / 2;
    const radius = Math.max(1, Math.min(plotWidth, plotHeight) / 2);
    const innerRadius = chart.chartType === "doughnut" ? radius * 0.52 : 0;
    let startAngle = -Math.PI / 2;
    return (
      <>
        {plotAreaRect}
        {values.map(({ index: valueIndex, value }) => {
          const angle = (Math.max(0, value) / total) * Math.PI * 2;
          const endAngle = startAngle + angle;
          const x1 = centerX + Math.cos(startAngle) * radius;
          const y1 = centerY + Math.sin(startAngle) * radius;
          const x2 = centerX + Math.cos(endAngle) * radius;
          const y2 = centerY + Math.sin(endAngle) * radius;
          const innerX1 = centerX + Math.cos(startAngle) * innerRadius;
          const innerY1 = centerY + Math.sin(startAngle) * innerRadius;
          const innerX2 = centerX + Math.cos(endAngle) * innerRadius;
          const innerY2 = centerY + Math.sin(endAngle) * innerRadius;
          const largeArc = angle > Math.PI ? 1 : 0;
          const path =
            chart.chartType === "doughnut"
              ? `M ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} L ${innerX2} ${innerY2} A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${innerX1} ${innerY1} Z`
              : `M ${centerX} ${centerY} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z`;
          const label = series
            ? chartDataLabelText(chart, series, value, valueIndex)
            : undefined;
          const labelPosition = series
            ? chartDataLabelPosition(chart, series)
            : undefined;
          const labelAngle = startAngle + angle / 2;
          const labelRadius = pieDataLabelRadius(labelPosition);
          const labelX = centerX + Math.cos(labelAngle) * radius * labelRadius;
          const labelY = centerY + Math.sin(labelAngle) * radius * labelRadius;
          const leaderLineStartX =
            centerX + Math.cos(labelAngle) * radius * 0.84;
          const leaderLineStartY =
            centerY + Math.sin(labelAngle) * radius * 0.84;
          const leaderLineEndX =
            centerX +
            Math.cos(labelAngle) * radius * Math.min(labelRadius, 1.02);
          const leaderLineEndY =
            centerY +
            Math.sin(labelAngle) * radius * Math.min(labelRadius, 1.02);
          const sliceFill = pieSliceFill(chart, valueIndex);
          startAngle = endAngle;
          return (
            <g
              key={`${x1}-${y1}-${value}`}
              style={{
                filter: series
                  ? chartShapeEffectFilter(series.shape)
                  : undefined
              }}
            >
              <path
                d={path}
                data-tsh-pptx-chart-slice={chart.chartType}
                fill={chartSeriesSvgFill(
                  sliceFill,
                  chartSeriesFillId(shapeId, valueIndex),
                  pieSliceColor(chart, valueIndex)
                )}
                fillOpacity={
                  sliceFill.type === "solid" ? sliceFill.opacity : undefined
                }
              />
              {label && labelPosition === "outEnd" ? (
                <line
                  data-tsh-pptx-chart-leader-line="outEnd"
                  stroke="#98a2b3"
                  strokeWidth="1"
                  x1={leaderLineStartX}
                  x2={leaderLineEndX}
                  y1={leaderLineStartY}
                  y2={leaderLineEndY}
                />
              ) : null}
              {label ? (
                <text
                  data-tsh-pptx-chart-data-label-position={labelPosition}
                  fill="#344054"
                  fontFamily="ui-sans-serif, system-ui, sans-serif"
                  fontSize="8"
                  textAnchor={pieDataLabelAnchor(labelPosition, labelAngle)}
                  x={labelX}
                  y={labelY}
                >
                  {label}
                </text>
              ) : null}
            </g>
          );
        })}
      </>
    );
  }

  if (
    chart.chartType === "line" ||
    chart.chartType === "area" ||
    chart.chartType === "scatter"
  ) {
    const categoryStep = plotWidth / Math.max(1, categoryCount - 1);
    const scatterXValues =
      chart.chartType === "scatter"
        ? chartScatterXValues(chart.categories)
        : undefined;
    const filledXValues =
      scatterXValues?.filter((value) => value !== undefined) ?? [];
    const scatterMinX = Math.min(...filledXValues);
    const scatterRangeX = Math.max(1, Math.max(...filledXValues) - scatterMinX);
    const xForPoint = (pointIndex: number) => {
      if (!scatterXValues) {
        return left + categoryStep * pointIndex;
      }
      const value = scatterXValues[pointIndex];
      return value === undefined
        ? undefined
        : left + ((value - scatterMinX) / scatterRangeX) * plotWidth;
    };
    return (
      <>
        {plotAreaRect}
        {chartValueGridlines(
          scale,
          left,
          top,
          plotHeight,
          plotWidth,
          majorGridLine,
          minorGridLine,
          !majorGridLineHidden
        )}
        {valueAxisLineHidden ? null : (
          <line
            stroke={chartLineStroke(valueAxisLine, "#d7dce3")}
            strokeDasharray={strokeDasharray(valueAxisLine)}
            strokeOpacity={valueAxisLine?.opacity}
            strokeWidth={chartLineStrokeWidth(valueAxisLine, 1)}
            x1={valueAxisX}
            x2={valueAxisX}
            y1={top}
            y2={top + plotHeight}
          />
        )}
        {categoryAxisLineHidden ? null : (
          <line
            stroke={chartLineStroke(categoryAxisLine, "#d7dce3")}
            strokeDasharray={strokeDasharray(categoryAxisLine)}
            strokeOpacity={categoryAxisLine?.opacity}
            strokeWidth={chartLineStrokeWidth(categoryAxisLine, 1)}
            x1={left}
            x2={left + plotWidth}
            y1={zeroY}
            y2={zeroY}
          />
        )}
        {chartValueTicks(
          scale,
          left,
          top,
          plotHeight,
          plotWidth,
          valueAxisSide,
          valueTickLabelsVisible,
          valueAxis?.numberFormatCode,
          valueAxis?.majorTickMark,
          valueAxisLine
        )}
        {orderedSeries.map((series, seriesRenderIndex) => {
          const seriesFill = chartSeriesFill(series);
          const seriesColor = chartFillColor(seriesFill, series.color);
          const seriesLine = chartSeriesLine(series);
          const seriesStroke =
            chartLineStroke(seriesLine, seriesColor) ?? seriesColor;
          const seriesFillId = chartSeriesFillId(shapeId, seriesRenderIndex);
          const points = series.values.flatMap(({ index, value }) => {
            const x = xForPoint(index);
            const y = chartValueY(value, scale, top, plotHeight);
            return x === undefined ? [] : [{ index, value, x, y }];
          });
          const runs = runsBetweenBlanks(
            points,
            chart.displayBlanksAs === "span"
          );
          const runPaths = runs.map((run) =>
            run.map(({ x, y }) => `${x} ${y}`).join(" L ")
          );
          const line = runPaths.map((path) => `M ${path}`).join(" ");
          // Like PowerPoint, the area falls to the axis at a blank cell.
          const area =
            chart.chartType === "area"
              ? runs
                  .map((run, runIndex) => {
                    const start = run[0]!.index - (runIndex === 0 ? 0 : 1);
                    const end =
                      run.at(-1)!.index + (runIndex === runs.length - 1 ? 0 : 1);
                    return `M ${xForPoint(start)} ${zeroY} L ${runPaths[runIndex]} L ${xForPoint(end)} ${zeroY} Z`;
                  })
                  .join(" ")
              : "";
          return (
            <g
              data-tsh-pptx-chart-series-index={series.index}
              data-tsh-pptx-chart-series-order={series.order}
              key={series.name ?? series.color}
              style={{ filter: chartShapeEffectFilter(series.shape) }}
            >
              {area ? (
                <path
                  d={area}
                  fill={chartSeriesSvgFill(
                    seriesFill,
                    seriesFillId,
                    series.color
                  )}
                  opacity={(seriesFill.opacity ?? 1) * 0.18}
                />
              ) : null}
              {chart.chartType === "scatter" ? null : (
                <path
                  d={line}
                  fill="none"
                  stroke={seriesStroke}
                  strokeDasharray={strokeDasharray(seriesLine)}
                  strokeOpacity={seriesLine?.opacity}
                  strokeWidth={chartLineStrokeWidth(seriesLine, 2)}
                />
              )}
              <PptxChartTrendline points={points} series={series} />
              <PptxChartErrorBars
                plotHeight={plotHeight}
                plotWidth={plotWidth}
                points={points}
                series={series}
              />
              {points.map((point) => (
                <g key={`${series.name ?? series.color}-${point.x}-${point.y}`}>
                  <PptxChartMarker
                    fillId={chartMarkerFillId(shapeId, seriesRenderIndex)}
                    point={point}
                    series={series}
                  />
                  {(() => {
                    const dataLabel = chartDataLabelText(
                      chart,
                      series,
                      point.value,
                      point.index
                    );
                    const labelPosition = chartDataLabelPosition(chart, series);
                    const labelOffset = pointDataLabelOffset(labelPosition);
                    return dataLabel ? (
                      <text
                        data-tsh-pptx-chart-data-label-position={labelPosition}
                        fill="#344054"
                        fontFamily="ui-sans-serif, system-ui, sans-serif"
                        fontSize="8"
                        textAnchor={pointDataLabelAnchor(labelPosition)}
                        x={point.x + labelOffset.dx}
                        y={point.y + labelOffset.dy}
                      >
                        {dataLabel}
                      </text>
                    ) : null;
                  })()}
                </g>
              ))}
            </g>
          );
        })}
        {categoryTickLabelsVisible
          ? chart.categories.map((category, categoryIndex) => {
              const x = xForPoint(categoryIndex);
              return categoryIndex % labelStride === 0 ? (
                <text
                  fill="#667085"
                  fontFamily="ui-sans-serif, system-ui, sans-serif"
                  fontSize="9"
                  key={`${category}-${x}`}
                  textAnchor="middle"
                  x={x}
                  y={labelY}
                >
                  {chartShortLabelText(category)}
                </text>
              ) : null;
            })
          : null}
      </>
    );
  }

  const gap = 5;
  const seriesCount = Math.max(1, orderedSeries.length);
  const groupWidth =
    categoryCount > 0
      ? Math.max(
          4,
          (plotWidth - gap * Math.max(0, categoryCount - 1)) / categoryCount
        )
      : 0;
  const barWidth = Math.max(2, groupWidth / seriesCount);
  return (
    <>
      {plotAreaRect}
      {chartValueGridlines(
        scale,
        left,
        top,
        plotHeight,
        plotWidth,
        majorGridLine,
        minorGridLine,
        !majorGridLineHidden
      )}
      {valueAxisLineHidden ? null : (
        <line
          stroke={chartLineStroke(valueAxisLine, "#d7dce3")}
          strokeDasharray={strokeDasharray(valueAxisLine)}
          strokeOpacity={valueAxisLine?.opacity}
          strokeWidth={chartLineStrokeWidth(valueAxisLine, 1)}
          x1={valueAxisX}
          x2={valueAxisX}
          y1={top}
          y2={top + plotHeight}
        />
      )}
      {categoryAxisLineHidden ? null : (
        <line
          stroke={chartLineStroke(categoryAxisLine, "#d7dce3")}
          strokeDasharray={strokeDasharray(categoryAxisLine)}
          strokeOpacity={categoryAxisLine?.opacity}
          strokeWidth={chartLineStrokeWidth(categoryAxisLine, 1)}
          x1={left}
          x2={left + plotWidth}
          y1={zeroY}
          y2={zeroY}
        />
      )}
      {chartValueTicks(
        scale,
        left,
        top,
        plotHeight,
        plotWidth,
        valueAxisSide,
        valueTickLabelsVisible,
        valueAxis?.numberFormatCode,
        valueAxis?.majorTickMark,
        valueAxisLine
      )}
      {orderedSeries.flatMap((series, seriesIndex) =>
        series.values.map(({ index: valueIndex, value }) => {
          const seriesFill = chartSeriesFill(series);
          const seriesLine = chartSeriesLine(series);
          const seriesFillId = chartSeriesFillId(shapeId, seriesIndex);
          const dataLabel = chartDataLabelText(
            chart,
            series,
            value,
            valueIndex
          );
          const labelPosition = chartDataLabelPosition(chart, series);
          const valueY = chartValueY(value, scale, top, plotHeight);
          const barHeight = Math.abs(valueY - zeroY);
          const x =
            left + valueIndex * (groupWidth + gap) + seriesIndex * barWidth;
          const point = {
            index: valueIndex,
            value,
            x: x + Math.max(1, barWidth - 1) / 2,
            y: valueY
          };
          return (
            <g
              data-tsh-pptx-chart-series-index={series.index}
              data-tsh-pptx-chart-series-order={series.order}
              key={`${series.name ?? series.color}-${valueIndex}`}
              style={{ filter: chartShapeEffectFilter(series.shape) }}
            >
              <rect
                fill={chartSeriesSvgFill(
                  seriesFill,
                  seriesFillId,
                  series.color
                )}
                fillOpacity={
                  seriesFill.type === "solid" ? seriesFill.opacity : undefined
                }
                height={barHeight}
                stroke={chartLineStroke(seriesLine)}
                strokeDasharray={strokeDasharray(seriesLine)}
                strokeOpacity={seriesLine?.opacity}
                strokeWidth={
                  seriesLine ? chartLineStrokeWidth(seriesLine, 1) : undefined
                }
                width={Math.max(1, barWidth - 1)}
                x={x}
                y={Math.min(valueY, zeroY)}
              />
              <PptxChartErrorBars
                plotHeight={plotHeight}
                plotWidth={plotWidth}
                points={[point]}
                series={series}
              />
              {dataLabel ? (
                <text
                  data-tsh-pptx-chart-data-label-position={labelPosition}
                  fill="#344054"
                  fontFamily="ui-sans-serif, system-ui, sans-serif"
                  fontSize="8"
                  textAnchor="middle"
                  x={x + Math.max(1, barWidth - 1) / 2}
                  y={barDataLabelY(labelPosition, value, valueY, zeroY)}
                >
                  {dataLabel}
                </text>
              ) : null}
            </g>
          );
        })
      )}
      {orderedSeries.map((series, seriesIndex) => {
        const points = series.values.map(({ index: valueIndex, value }) => {
          const x =
            left + valueIndex * (groupWidth + gap) + seriesIndex * barWidth;
          return {
            index: valueIndex,
            value,
            x: x + Math.max(1, barWidth - 1) / 2,
            y: chartValueY(value, scale, top, plotHeight)
          };
        });
        return (
          <PptxChartTrendline
            key={`${series.name ?? series.color}-trendline`}
            points={points}
            series={series}
          />
        );
      })}
      {categoryTickLabelsVisible
        ? chart.categories.map((category, categoryIndex) => {
            const x =
              left + categoryIndex * (groupWidth + gap) + groupWidth / 2;
            return categoryIndex % labelStride === 0 ? (
              <text
                fill="#667085"
                fontFamily="ui-sans-serif, system-ui, sans-serif"
                fontSize="9"
                key={`${category}-${x}`}
                textAnchor="middle"
                x={x}
                y={labelY}
              >
                {chartShortLabelText(category)}
              </text>
            ) : null;
          })
        : null}
    </>
  );
}

function PptxChartShapeRenderer({ shape }: { shape: PptxRenderChartShape }) {
  const width = Math.max(1, shape.rect.widthPx);
  const height = Math.max(1, shape.rect.heightPx);
  const fill =
    fillFromDrawingMlMetadata(shape.chart.chartAreaDrawingMl) ??
    effectiveShapeFill(shape);
  const line =
    lineFromDrawingMlMetadata(shape.chart.chartAreaDrawingMl) ??
    effectiveShapeLine(shape);
  const plotAreaFill = fillFromDrawingMlMetadata(shape.chart.plotAreaDrawingMl);
  const plotAreaLine = lineFromDrawingMlMetadata(shape.chart.plotAreaDrawingMl);
  const stroke = line?.color ?? "transparent";
  const fillId = `${safeSvgId(shape.id)}-chart-area-fill`;
  const plotAreaFillId = `${safeSvgId(shape.id)}-plot-area-fill`;
  const legendItems = chartLegendItems(shape.chart);
  const showLegend =
    shape.chart.legend?.position !== "none" && legendItems.length > 0;
  const plotArea = chartPlotArea(
    shape.chart,
    width,
    height,
    showLegend,
    legendItems.length
  );
  const categoryAxisTitle = chartAxisTitle(
    shape.chart,
    shape.chart.chartType === "scatter" ? "x" : "cat"
  );
  const valueAxisTitle = chartAxisTitle(
    shape.chart,
    shape.chart.chartType === "scatter" ? "y" : "val"
  );
  const categoryAxisSide = chartCategoryAxisSide(shape.chart);
  const valueAxisSide = chartValueAxisSide(shape.chart);
  const categoryAxisTitleY =
    categoryAxisSide === "top"
      ? plotArea.top - plotArea.labelHeight - 7
      : plotArea.top + plotArea.height + plotArea.labelHeight + 21;
  const valueAxisTitleX =
    valueAxisSide === "right"
      ? plotArea.left + plotArea.width + 18
      : plotArea.left - 18;
  const valueAxisTitleY = plotArea.top + plotArea.height / 2;
  const chartAreaEffectFilter = drawingMlEffectFilter(
    shape.chart.chartAreaDrawingMl
  );

  return (
    <PptxShapeFrame shape={shape}>
      <div
        className="tsh-pptx-chart"
        style={{ filter: shapeEffectFilter(shape) }}
      >
        <svg
          aria-label={shape.chart.title || shape.name || "chart"}
          className="tsh-pptx-chart-svg"
          role="img"
          viewBox={`0 0 ${width} ${height}`}
        >
          <defs>
            <PptxFillDefs fill={fill} id={fillId} />
            <PptxFillDefs fill={plotAreaFill} id={plotAreaFillId} />
            {chartOrderedSeries(shape.chart).map((series, seriesIndex) => (
              <PptxFillDefs
                fill={chartSeriesFill(series)}
                id={chartSeriesFillId(shape.id, seriesIndex)}
                key={chartSeriesRenderKey(series, "series-fill")}
              />
            ))}
            {chartOrderedSeries(shape.chart).map((series, seriesIndex) => (
              <PptxFillDefs
                fill={chartMarkerFill(series)}
                id={chartMarkerFillId(shape.id, seriesIndex)}
                key={chartSeriesRenderKey(series, "series-marker-fill")}
              />
            ))}
          </defs>
          <rect
            fill={fillSvgPaint(fill, fillId)}
            fillOpacity={fill?.type === "solid" ? fill.opacity : undefined}
            height={height}
            rx="4"
            stroke={stroke}
            strokeDasharray={strokeDasharray(line)}
            strokeOpacity={line?.opacity}
            strokeWidth={line ? strokeWidth(line) : 0}
            style={{ filter: chartAreaEffectFilter }}
            width={width}
          />
          <PptxChartPlot
            chart={shape.chart}
            height={height}
            plotAreaFill={plotAreaFill}
            plotAreaFillId={plotAreaFillId}
            plotAreaLine={plotAreaLine}
            shapeId={shape.id}
            showLegend={showLegend}
            width={width}
          />
          {showLegend
            ? legendItems.map((item, itemIndex) => {
                const legendPosition = chartLegendPositionForItem(
                  shape.chart,
                  width,
                  height,
                  itemIndex
                );
                return (
                  <g key={item.id}>
                    <rect
                      fill={item.color}
                      height="7"
                      width="7"
                      x={legendPosition.markerX}
                      y={legendPosition.markerY}
                    />
                    <text
                      fill="#475467"
                      fontFamily="ui-sans-serif, system-ui, sans-serif"
                      fontSize="9"
                      x={legendPosition.textX}
                      y={legendPosition.textY}
                    >
                      {item.label}
                    </text>
                  </g>
                );
              })
            : null}
          {categoryAxisTitle ? (
            <text
              fill="#475467"
              fontFamily="ui-sans-serif, system-ui, sans-serif"
              fontSize="9"
              textAnchor="middle"
              x={plotArea.left + plotArea.width / 2}
              y={categoryAxisTitleY}
            >
              {categoryAxisTitle}
            </text>
          ) : null}
          {valueAxisTitle ? (
            <text
              fill="#475467"
              fontFamily="ui-sans-serif, system-ui, sans-serif"
              fontSize="9"
              textAnchor="middle"
              transform={`rotate(${valueAxisSide === "right" ? 90 : -90} ${valueAxisTitleX} ${valueAxisTitleY})`}
              x={valueAxisTitleX}
              y={valueAxisTitleY}
            >
              {valueAxisTitle}
            </text>
          ) : null}
          {shape.chart.title ? (
            <text
              fill="#344054"
              fontFamily="ui-sans-serif, system-ui, sans-serif"
              fontSize="14"
              fontWeight="600"
              textAnchor="middle"
              x={width / 2}
              y="17"
            >
              {shape.chart.title}
            </text>
          ) : null}
        </svg>
      </div>
    </PptxShapeFrame>
  );
}

function imageCropSvgPlacement(
  shape: PptxRenderImageShape,
  width: number,
  height: number
) {
  const left = shape.crop?.leftPct ?? 0;
  const top = shape.crop?.topPct ?? 0;
  const right = shape.crop?.rightPct ?? 0;
  const bottom = shape.crop?.bottomPct ?? 0;
  const visibleWidth = Math.max(1, 100 - left - right);
  const visibleHeight = Math.max(1, 100 - top - bottom);
  return {
    height: (height * 100) / visibleHeight,
    width: (width * 100) / visibleWidth,
    x: (-left * width) / visibleWidth,
    y: (-top * height) / visibleHeight
  };
}

function ImagePresetGeometry({
  customPaths,
  fill,
  fillOpacity,
  height,
  preset,
  stroke,
  strokeDasharray,
  strokeOpacity,
  strokeWidth,
  width
}: {
  customPaths?: DrawingMlGeometryPathSource[];
  fill: string;
  fillOpacity?: number;
  height: number;
  preset: string;
  stroke: string;
  strokeDasharray?: string;
  strokeOpacity?: number;
  strokeWidth?: number;
  width: number;
}) {
  const connectorPath = drawingMlPresetConnectorSvgPath(
    preset,
    width,
    height,
    width,
    height
  );
  const presetPath = drawingMlPresetGeometrySvgPath(preset, width, height);
  const customViewBox = drawingMlCustomGeometryViewBox(customPaths);
  const customSvgPaths = customViewBox
    ? drawingMlCustomGeometrySvgPaths(customPaths, {
        target: { height, width, x: 0, y: 0 },
        viewBox: customViewBox
      })
    : [];
  const common = {
    fill,
    fillOpacity,
    fillRule: fillRuleForPreset(preset),
    stroke,
    strokeDasharray,
    strokeOpacity,
    strokeWidth
  };

  if (customSvgPaths.length) {
    return (
      <>
        {customSvgPaths.map((path) => (
          <path
            {...common}
            d={path.d}
            fill={path.fill ? fill : "none"}
            key={`custom-image-${path.d}`}
            stroke={path.stroke ? stroke : "none"}
          />
        ))}
      </>
    );
  }
  if (preset === "ellipse") {
    return (
      <ellipse
        {...common}
        cx={width / 2}
        cy={height / 2}
        rx={width / 2}
        ry={height / 2}
      />
    );
  }
  if (connectorPath || presetPath) {
    return <path {...common} d={connectorPath ?? presetPath} />;
  }
  return <rect {...common} height={height} width={width} x={0} y={0} />;
}

function PptxImageShapeRenderer({ shape }: { shape: PptxRenderImageShape }) {
  const width = Math.max(1, shape.rect.widthPx);
  const height = Math.max(1, shape.rect.heightPx);
  const preset = shape.geometry?.preset ?? "rect";
  const customPaths = shapeCustomGeometryPaths(shape);
  const clipId = `${safeSvgId(shape.id)}-image-clip`;
  const fillId = `${safeSvgId(shape.id)}-fill`;
  const imagePlacement = imageCropSvgPlacement(shape, width, height);
  const fill = effectiveShapeFill(shape);
  const line = effectiveShapeLine(shape);
  const stroke = line?.color ?? "transparent";
  const strokeCommon = {
    stroke,
    strokeDasharray: strokeDasharray(line),
    strokeOpacity: line?.opacity,
    strokeWidth: strokeWidth(line)
  };

  return (
    <PptxShapeFrame shape={shape}>
      {shape.src ? (
        <svg
          aria-label={shape.alt ?? shape.name}
          className="tsh-pptx-image-svg"
          focusable="false"
          preserveAspectRatio="none"
          role={shape.alt || shape.name ? "img" : undefined}
          style={{ filter: shapeEffectFilter(shape) }}
          viewBox={`0 0 ${width} ${height}`}
        >
          <defs>
            <PptxFillDefs fill={fill} id={fillId} />
            <clipPath clipPathUnits="userSpaceOnUse" id={clipId}>
              <ImagePresetGeometry
                customPaths={customPaths}
                fill="#fff"
                height={height}
                preset={preset}
                stroke="none"
                width={width}
              />
            </clipPath>
          </defs>
          <ImagePresetGeometry
            customPaths={customPaths}
            fill={fillSvgPaint(fill, fillId)}
            fillOpacity={fill?.type === "solid" ? fill.opacity : undefined}
            height={height}
            preset={preset}
            stroke="none"
            width={width}
          />
          <image
            clipPath={`url(#${clipId})`}
            height={imagePlacement.height}
            href={shape.src}
            preserveAspectRatio="none"
            width={imagePlacement.width}
            x={imagePlacement.x}
            y={imagePlacement.y}
          />
          <ImagePresetGeometry
            customPaths={customPaths}
            fill="none"
            height={height}
            preset={preset}
            width={width}
            {...strokeCommon}
          />
        </svg>
      ) : (
        <div
          className="tsh-pptx-placeholder"
          style={{
            ...shapeBoxStyle(shape),
            filter: shapeEffectFilter(shape)
          }}
        >
          {shape.alt || shape.name || "image"}
        </div>
      )}
    </PptxShapeFrame>
  );
}

function PptxTextShapeRenderer({ shape }: { shape: PptxRenderTextShape }) {
  const { heightPx, widthPx } = shape.rect;
  const [top, right, bottom, left] = drawingMlPresetTextInsets(
    shape.geometry?.preset
  );
  const { bottomPx = 0, leftPx = 0, rightPx = 0, topPx = 0 } =
    shape.textInsets ?? {};
  return (
    <PptxShapeFrame shape={shape}>
      <PptxShapeSvg shape={shape} />
      <div
        className="tsh-pptx-text"
        style={{
          alignItems: shape.textAnchorCenter ? "center" : undefined,
          justifyContent: textVerticalJustify(shape.verticalAnchor),
          overflow: textOverflowStyle(shape),
          overflowWrap: shape.wrap === "none" ? undefined : "anywhere",
          paddingBottom: bottomPx + bottom * heightPx,
          paddingLeft: leftPx + left * widthPx,
          paddingRight: rightPx + right * widthPx,
          paddingTop: topPx + top * heightPx,
          transform: shape.textRotationDeg
            ? `rotate(${shape.textRotationDeg}deg)`
            : undefined,
          whiteSpace: shape.wrap === "none" ? "pre" : undefined,
          writingMode: textWritingMode(shape.verticalText)
        }}
      >
        {shape.paragraphs.map((paragraph) => (
          <PptxParagraphRenderer
            fontScale={shape.autofit?.fontScale}
            key={paragraph.id}
            lineSpacingReduction={shape.autofit?.lineSpacingReduction}
            paragraph={paragraph}
          />
        ))}
      </div>
    </PptxShapeFrame>
  );
}

function PptxTableShapeRenderer({ shape }: { shape: PptxRenderTableShape }) {
  let columnEndPx = 0;
  const visualLayouts = tableRowVisualLayouts(shape);
  const surfaceFill = shape.tableFill ?? shape.fill;
  return (
    <PptxShapeFrame shape={shape}>
      <table
        className="tsh-pptx-table"
        style={{
          ...shapeBoxStyle(shape),
          ...fillCssBackground(surfaceFill),
          filter: shapeEffectFilter(shape)
        }}
      >
        {shape.columnWidthsPx && shape.columnWidthsPx.length > 0 ? (
          <colgroup>
            {shape.columnWidthsPx.map((widthPx) => {
              columnEndPx += widthPx;
              return (
                <col
                  key={`${columnEndPx}-${widthPx}`}
                  style={{ width: widthPx }}
                />
              );
            })}
          </colgroup>
        ) : null}
        <tbody>
          {shape.rows.map((row, rowIndex) => (
            <tr key={row.id} style={{ height: row.heightPx }}>
              {row.cells.map((cell, cellIndex) => {
                const styleTokens = tableStyleTokens(
                  shape,
                  rowIndex,
                  visualLayouts[rowIndex]?.[cellIndex] ?? {
                    endColumn: 0,
                    startColumn: 0,
                    totalColumns: 0
                  }
                );
                const styledBackgroundColor = tableStyleBackground(styleTokens);
                return cell.hidden ? null : (
                  <td
                    colSpan={cell.colSpan}
                    data-tsh-pptx-table-style={
                      styleTokens.length > 0 ? styleTokens.join(" ") : undefined
                    }
                    key={cell.id}
                    rowSpan={cell.rowSpan}
                    style={{
                      backgroundColor: tableCellBackgroundColor(
                        cell.style,
                        styledBackgroundColor
                      ),
                      borderColor: colorWithOpacity(
                        cell.style?.borderColor,
                        cell.style?.borderOpacity
                      ),
                      borderBottomColor: cellBorderColor(
                        cell.style?.borders?.bottom,
                        cell.style?.borderColor,
                        cell.style?.borderOpacity
                      ),
                      borderBottomStyle: cellBorderStyle(
                        cell.style?.borders?.bottom,
                        cell.style?.borderColor
                      ),
                      borderBottomWidth: cellBorderWidth(
                        cell.style?.borders?.bottom
                      ),
                      borderLeftColor: cellBorderColor(
                        cell.style?.borders?.left,
                        cell.style?.borderColor,
                        cell.style?.borderOpacity
                      ),
                      borderLeftStyle: cellBorderStyle(
                        cell.style?.borders?.left,
                        cell.style?.borderColor
                      ),
                      borderLeftWidth: cellBorderWidth(
                        cell.style?.borders?.left
                      ),
                      borderRightColor: cellBorderColor(
                        cell.style?.borders?.right,
                        cell.style?.borderColor,
                        cell.style?.borderOpacity
                      ),
                      borderRightStyle: cellBorderStyle(
                        cell.style?.borders?.right,
                        cell.style?.borderColor
                      ),
                      borderRightWidth: cellBorderWidth(
                        cell.style?.borders?.right
                      ),
                      borderTopColor: cellBorderColor(
                        cell.style?.borders?.top,
                        cell.style?.borderColor,
                        cell.style?.borderOpacity
                      ),
                      borderTopStyle: cellBorderStyle(
                        cell.style?.borders?.top,
                        cell.style?.borderColor
                      ),
                      borderTopWidth: cellBorderWidth(cell.style?.borders?.top),
                      fontWeight: tableStyleFontWeight(styleTokens),
                      position: "relative",
                      paddingBottom: cell.textInsets?.bottomPx,
                      paddingLeft: cell.textInsets?.leftPx,
                      paddingRight: cell.textInsets?.rightPx,
                      paddingTop: cell.textInsets?.topPx,
                      overflow:
                        cell.horizontalOverflow === "overflow" ||
                        cell.verticalOverflow === "overflow"
                          ? "visible"
                          : undefined,
                      textAlign: cell.anchorCenter ? "center" : undefined,
                      verticalAlign: tableVerticalAlign(cell.verticalAnchor),
                      writingMode: textWritingMode(cell.verticalText)
                    }}
                  >
                    <PptxTableCellDiagonalBorders style={cell.style} />
                    <div className="tsh-pptx-table-cell-content">
                      {cell.paragraphs.length > 0 ? (
                        cell.paragraphs.map((paragraph) => (
                          <PptxParagraphRenderer
                            key={paragraph.id}
                            paragraph={paragraph}
                          />
                        ))
                      ) : (
                        <span>{cell.text}</span>
                      )}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </PptxShapeFrame>
  );
}

function PptxShapeRenderer({ shape }: { shape: PptxRenderShape }) {
  if (shape.type === "group") {
    return (
      <PptxShapeFrame shape={shape}>
        {shape.children.map((child) => {
          const localChild = shapeWithLocalGroupRect(shape, child);
          return <PptxShapeRenderer key={localChild.id} shape={localChild} />;
        })}
      </PptxShapeFrame>
    );
  }

  if (shape.type === "image") {
    return <PptxImageShapeRenderer shape={shape} />;
  }

  if (shape.type === "chart") {
    return <PptxChartShapeRenderer shape={shape} />;
  }

  if (shape.type === "table") {
    return <PptxTableShapeRenderer shape={shape} />;
  }

  return <PptxTextShapeRenderer shape={shape} />;
}

export function PptxSlideRenderer({
  slide,
  width,
  height
}: {
  slide: PptxRenderSlide;
  width: number;
  height: number;
}) {
  const namespace = useId();
  const shapes = useMemo(() => {
    const scopeShape = (shape: PptxRenderShape): PptxRenderShape =>
      shape.type === "group"
        ? {
            ...shape,
            id: `${namespace}-${shape.id}`,
            children: shape.children.map(scopeShape)
          }
        : { ...shape, id: `${namespace}-${shape.id}` };
    return slide.shapes.map(scopeShape);
  }, [slide, namespace]);
  return (
    <section
      aria-label={slide.name}
      className="tsh-pptx-slide"
      style={{
        backgroundColor: slide.backgroundColor ?? "#fff",
        width,
        height
      }}
    >
      {slide.backgroundImageSrc ? (
        <img
          alt=""
          aria-hidden="true"
          className="tsh-pptx-slide-background"
          src={slide.backgroundImageSrc}
        />
      ) : null}
      {shapes.map((shape) => (
        <PptxShapeRenderer key={shape.id} shape={shape} />
      ))}
    </section>
  );
}
