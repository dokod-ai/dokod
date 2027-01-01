import { runsBetweenBlanks } from "../../shared/chart-runs";
import { dateText } from "../../shared/date-text";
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
  SpreadsheetRenderChart,
  SpreadsheetRenderChartAxis,
  SpreadsheetRenderChartDataTable,
  SpreadsheetRenderChartLegend,
  SpreadsheetRenderChartManualLayout,
  SpreadsheetRenderChartPlot,
  SpreadsheetRenderChartSeries,
  SpreadsheetRenderChartShapeFormatting,
  SpreadsheetRenderChartValue
} from "../model";
import type { XlsxCellRect } from "./layout";

const AXIS_COLOR = "#667085";
const GRID_COLOR = "#d7dce3";
const TEXT_COLOR = "#344054";
const CHART_PALETTE = [
  "#4f81bd",
  "#c0504d",
  "#9bbb59",
  "#8064a2",
  "#4bacc6",
  "#f79646",
  "#92a9cf"
];

interface PlotArea {
  bottom: number;
  height: number;
  left: number;
  right: number;
  top: number;
  width: number;
}

interface ChartFrame {
  dataTableRect?: XlsxCellRect;
  legendRect?: XlsxCellRect;
  plotArea: PlotArea;
}

interface ChartLegendItem {
  color: string;
  text: string;
}

interface ChartLineStyle {
  color?: string;
  dashArray?: number[];
  hidden?: boolean;
  widthPx?: number;
}

interface ChartPoint extends SpreadsheetRenderChartValue {
  x: number;
  y: number;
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

function applyChartShadow(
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

function drawWithChartEffects(
  ctx: CanvasRenderingContext2D,
  metadata: SpreadsheetRenderChart["chartAreaDrawingMl"],
  draw: () => void
): void {
  const outerShadow = drawingMlVisualOuterShadow(metadata);
  const glow = drawingMlVisualGlow(metadata);
  const softEdge = drawingMlVisualSoftEdge(metadata);
  if (!outerShadow && !glow && !softEdge) {
    draw();
    return;
  }

  if (glow) {
    ctx.save();
    applyChartShadow(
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
    draw();
    ctx.restore();
  }
  if (outerShadow) {
    ctx.save();
    applyChartShadow(ctx, outerShadow, "#000000", 0.35);
    draw();
    ctx.restore();
  }

  ctx.save();
  if (softEdge?.radiusPx) {
    ctx.filter =
      ctx.filter && ctx.filter !== "none"
        ? `${ctx.filter} blur(${softEdge.radiusPx}px)`
        : `blur(${softEdge.radiusPx}px)`;
  }
  draw();
  ctx.restore();
}

function chartFillStyle(
  ctx: CanvasRenderingContext2D,
  fill: DrawingMlVisualFill | undefined,
  fallbackColor: string | undefined,
  rect: XlsxCellRect
): CanvasGradient | string | undefined {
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

function shapeFillStyle(
  ctx: CanvasRenderingContext2D,
  shape: SpreadsheetRenderChartShapeFormatting | undefined,
  fallbackColor: string | undefined,
  rect: XlsxCellRect
): CanvasGradient | string | undefined {
  return chartFillStyle(
    ctx,
    drawingMlVisualFillFromMetadata(shape?.drawingMl),
    shape?.backgroundColor ?? fallbackColor,
    rect
  );
}

function chartLineStyle(
  line: DrawingMlVisualLine | undefined,
  fallbackColor: string | undefined
): ChartLineStyle | undefined {
  if (!line && !fallbackColor) {
    return undefined;
  }
  return {
    color: colorWithOpacity(line?.color, line?.opacity) ?? fallbackColor,
    dashArray: line?.dashArray,
    widthPx: line?.widthPx
  };
}

function drawingMlLineNoFill(
  shape: SpreadsheetRenderChartShapeFormatting | undefined
): boolean {
  const fillType =
    shape?.drawingMl?.resolvedLine?.fill?.type ??
    shape?.drawingMl?.line?.fill?.type;
  return fillType === "none" || fillType === "noFill";
}

function shapeLineStyle(
  shape: SpreadsheetRenderChartShapeFormatting | undefined,
  fallbackColor: string | undefined
): ChartLineStyle | undefined {
  if (drawingMlLineNoFill(shape)) {
    return { hidden: true };
  }
  return chartLineStyle(
    drawingMlVisualLineFromMetadata(shape?.drawingMl),
    shape?.borderColor ?? fallbackColor
  );
}

function drawingMlLineStyle(
  metadata: SpreadsheetRenderChart["chartAreaDrawingMl"],
  fallbackColor: string | undefined
): ChartLineStyle | undefined {
  const fillType =
    metadata?.resolvedLine?.fill?.type ?? metadata?.line?.fill?.type;
  if (fillType === "none" || fillType === "noFill") {
    return { hidden: true };
  }
  return chartLineStyle(
    drawingMlVisualLineFromMetadata(metadata),
    fallbackColor
  );
}

function applyChartLineStyle(
  ctx: CanvasRenderingContext2D,
  line: ChartLineStyle | undefined,
  fallbackColor: string,
  fallbackWidth = 1
): boolean {
  if (line?.hidden) {
    return false;
  }
  const color = line?.color ?? fallbackColor;
  if (!color) {
    return false;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = line?.widthPx ?? fallbackWidth;
  (ctx as { setLineDash?: (segments: number[]) => void }).setLineDash?.(
    line?.dashArray ?? []
  );
  return true;
}

function seriesFillStyle(
  ctx: CanvasRenderingContext2D,
  series: SpreadsheetRenderChartSeries,
  rect: XlsxCellRect
): CanvasGradient | string | undefined {
  return shapeFillStyle(ctx, series.shape, series.color, rect);
}

function seriesLineStyle(
  series: SpreadsheetRenderChartSeries
): ChartLineStyle | undefined {
  return shapeLineStyle(series.shape, series.color);
}

function markerRadius(series: SpreadsheetRenderChartSeries): number {
  return Math.max(
    2,
    Math.min(8, (numberFromString(series.marker?.size) ?? 7) / 2)
  );
}

function drawMarkerPath(
  ctx: CanvasRenderingContext2D,
  symbol: string | undefined,
  x: number,
  y: number,
  radius: number
): boolean {
  switch (symbol) {
    case "dash":
      ctx.moveTo(x - radius, y);
      ctx.lineTo(x + radius, y);
      return false;
    case "diamond":
      ctx.moveTo(x, y - radius);
      ctx.lineTo(x + radius, y);
      ctx.lineTo(x, y + radius);
      ctx.lineTo(x - radius, y);
      ctx.closePath();
      return true;
    case "square":
      ctx.rect(x - radius, y - radius, radius * 2, radius * 2);
      return true;
    case "triangle":
      ctx.moveTo(x, y - radius);
      ctx.lineTo(x + radius, y + radius);
      ctx.lineTo(x - radius, y + radius);
      ctx.closePath();
      return true;
    case "x":
      ctx.moveTo(x - radius, y - radius);
      ctx.lineTo(x + radius, y + radius);
      ctx.moveTo(x + radius, y - radius);
      ctx.lineTo(x - radius, y + radius);
      return false;
    case "circle":
    default:
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      return true;
  }
}

function drawSeriesMarkers(
  ctx: CanvasRenderingContext2D,
  area: PlotArea,
  series: SpreadsheetRenderChartSeries,
  points: ChartPoint[]
): void {
  const marker = series.marker;
  if (!marker || marker.symbol === "none") {
    return;
  }

  const radius = markerRadius(series);
  const fill = shapeFillStyle(
    ctx,
    marker.shape,
    series.color,
    rectFromPlotArea(area)
  );
  const line = shapeLineStyle(marker.shape, series.color);
  drawWithChartEffects(ctx, marker.shape?.drawingMl, () => {
    for (const point of points) {
      ctx.beginPath();
      const closed = drawMarkerPath(
        ctx,
        marker.symbol,
        point.x,
        point.y,
        radius
      );
      if (closed && fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (applyChartLineStyle(ctx, line, series.color, 1)) {
        ctx.stroke();
      }
    }
  });
}

function trendlinePoints(
  points: ChartPoint[]
): { x1: number; x2: number; y1: number; y2: number } | undefined {
  if (points.length < 2) {
    return undefined;
  }

  const x1 = points[0]?.x ?? 0;
  const x2 = points[points.length - 1]?.x ?? x1;
  if (Math.abs(x2 - x1) < 0.000001) {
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
  return { x1, x2, y1: slope * x1 + intercept, y2: slope * x2 + intercept };
}

function drawSeriesTrendline(
  ctx: CanvasRenderingContext2D,
  series: SpreadsheetRenderChartSeries,
  points: ChartPoint[]
): void {
  if (!series.trendline) {
    return;
  }

  const trendline = trendlinePoints(points);
  if (!trendline) {
    return;
  }

  const line = shapeLineStyle(series.trendline.shape, series.color);
  drawWithChartEffects(ctx, series.trendline.shape?.drawingMl, () => {
    if (!applyChartLineStyle(ctx, line, series.color, 1.5)) {
      return;
    }
    ctx.beginPath();
    ctx.moveTo(trendline.x1, trendline.y1);
    ctx.lineTo(trendline.x2, trendline.y2);
    ctx.stroke();
  });
}

function drawSeriesErrorBars(
  ctx: CanvasRenderingContext2D,
  area: PlotArea,
  series: SpreadsheetRenderChartSeries,
  points: ChartPoint[]
): void {
  if (!series.errorBar) {
    return;
  }

  const horizontal = series.errorBar.direction === "x";
  const size = Math.max(
    4,
    Math.min(14, (horizontal ? area.width : area.height) * 0.08)
  );
  const cap = 4;
  const line = shapeLineStyle(series.errorBar.shape, "#475467");
  drawWithChartEffects(ctx, series.errorBar.shape?.drawingMl, () => {
    if (!applyChartLineStyle(ctx, line, "#475467", 1)) {
      return;
    }
    ctx.beginPath();
    for (const point of points) {
      if (horizontal) {
        ctx.moveTo(point.x - size, point.y);
        ctx.lineTo(point.x + size, point.y);
        if (!series.errorBar?.noEndCap) {
          ctx.moveTo(point.x - size, point.y - cap);
          ctx.lineTo(point.x - size, point.y + cap);
          ctx.moveTo(point.x + size, point.y - cap);
          ctx.lineTo(point.x + size, point.y + cap);
        }
      } else {
        ctx.moveTo(point.x, point.y - size);
        ctx.lineTo(point.x, point.y + size);
        if (!series.errorBar?.noEndCap) {
          ctx.moveTo(point.x - cap, point.y - size);
          ctx.lineTo(point.x + cap, point.y - size);
          ctx.moveTo(point.x - cap, point.y + size);
          ctx.lineTo(point.x + cap, point.y + size);
        }
      }
    }
    ctx.stroke();
  });
}

function dataTableShape(
  table: SpreadsheetRenderChartDataTable | undefined
): SpreadsheetRenderChartShapeFormatting | undefined {
  return table
    ? {
        backgroundColor: table.backgroundColor,
        borderColor: table.borderColor,
        drawingMl: table.drawingMl
      }
    : undefined;
}

function allValues(chart: SpreadsheetRenderChart): number[] {
  return cartesianPlots(chart).flatMap((plot) =>
    plot.series.flatMap((series) => numbers(seriesYValues(series)))
  );
}

function isCartesianPlot(plot: SpreadsheetRenderChartPlot): boolean {
  return plot.chartType !== "pie" && plot.chartType !== "doughnut";
}

function cartesianPlots(
  chart: SpreadsheetRenderChart
): SpreadsheetRenderChartPlot[] {
  return chart.plots.filter(isCartesianPlot);
}

function seriesYValues(
  series: SpreadsheetRenderChartSeries
): SpreadsheetRenderChartValue[] {
  return series.yValues?.length ? series.yValues : series.values;
}

function seriesXValues(
  series: SpreadsheetRenderChartSeries
): SpreadsheetRenderChartValue[] {
  return series.xValues?.length
    ? series.xValues
    : seriesYValues(series).map(({ index }) => ({ index, value: index + 1 }));
}

function seriesXYValues(
  series: SpreadsheetRenderChartSeries
): (SpreadsheetRenderChartValue & { xValue: number })[] {
  const xValues = new Map(
    seriesXValues(series).map(({ index, value }) => [index, value])
  );
  return seriesYValues(series).flatMap(({ index, value }) => {
    const xValue = xValues.get(index);
    return xValue === undefined ? [] : [{ index, value, xValue }];
  });
}

function numbers(values: SpreadsheetRenderChartValue[]): number[] {
  return values.map(({ value }) => value);
}

function axisRange(
  axis: SpreadsheetRenderChartAxis | undefined,
  values: number[],
  fallbackIncludeZero: boolean
): { max: number; min: number } {
  const logBase = axisLogBase(axis);
  const usableValues = values.filter((value) => !logBase || value > 0);
  const explicitRange = explicitAxisRange(axis, logBase);
  const fallbackRange =
    usableValues.length === 0
      ? logBase
        ? { max: logBase, min: 1 }
        : { max: 1, min: 0 }
      : (() => {
          const min =
            fallbackIncludeZero && !logBase
              ? Math.min(0, ...usableValues)
              : Math.min(...usableValues);
          const max =
            fallbackIncludeZero && !logBase
              ? Math.max(0, ...usableValues)
              : Math.max(...usableValues);
          return max === min
            ? { max: logBase ? max * logBase : max + 1, min }
            : { max, min };
        })();

  const min = explicitRange.min ?? fallbackRange.min;
  const max = explicitRange.max ?? fallbackRange.max;
  return max <= min ? { max: min + 1, min } : { max, min };
}

function valueRange(chart: SpreadsheetRenderChart): {
  max: number;
  min: number;
} {
  return axisRange(verticalAxisForChart(chart), allValues(chart), true);
}

function xValueRange(
  chart: SpreadsheetRenderChart,
  plot: SpreadsheetRenderChartPlot
): { max: number; min: number } {
  return axisRange(
    horizontalAxisForChart(chart),
    plot.series.flatMap((series) => numbers(seriesXValues(series))),
    false
  );
}

function numberFromString(value: string | undefined): number | undefined {
  if (!value?.trim()) {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function isHorizontalAxisCandidate(axis: SpreadsheetRenderChartAxis): boolean {
  return (
    axis.axisPosition === "b" ||
    axis.axisPosition === "t" ||
    axis.axisKind === "catAx" ||
    axis.axisKind === "dateAx"
  );
}

function isVerticalAxisCandidate(axis: SpreadsheetRenderChartAxis): boolean {
  return (
    axis.axisPosition === "l" ||
    axis.axisPosition === "r" ||
    axis.axisKind === "valAx" ||
    axis.axisKind === "serAx" ||
    axis.scalingMinimum !== undefined ||
    axis.scalingMaximum !== undefined
  );
}

function axisById(
  axes: SpreadsheetRenderChartAxis[] | undefined,
  axisId: string | undefined
): SpreadsheetRenderChartAxis | undefined {
  return axisId === undefined
    ? undefined
    : axes?.find((axis) => axis.axisId === axisId);
}

function horizontalAxisForChart(
  chart: SpreadsheetRenderChart
): SpreadsheetRenderChartAxis | undefined {
  return (
    chart.axes?.find(
      (axis) =>
        (axis.axisKind === "catAx" || axis.axisKind === "dateAx") &&
        axis.axisPosition === "b"
    ) ??
    chart.axes?.find(
      (axis) => axis.axisKind === "catAx" || axis.axisKind === "dateAx"
    ) ??
    chart.axes?.find(
      (axis) => axis.axisKind === "valAx" && axis.axisPosition === "b"
    ) ??
    chart.axes?.find((axis) => axis.axisPosition === "t") ??
    chart.axes?.find((axis) => axis.axisPosition === "b") ??
    chart.axes?.find(isHorizontalAxisCandidate)
  );
}

function verticalAxisForChart(
  chart: SpreadsheetRenderChart
): SpreadsheetRenderChartAxis | undefined {
  const horizontalAxis = horizontalAxisForChart(chart);
  const pairedAxis = axisById(chart.axes, horizontalAxis?.crossingAxisId);
  if (pairedAxis && isVerticalAxisCandidate(pairedAxis)) {
    return pairedAxis;
  }

  const reversePairedAxis =
    horizontalAxis?.axisId === undefined
      ? undefined
      : chart.axes?.find(
          (axis) =>
            axis.crossingAxisId === horizontalAxis.axisId &&
            isVerticalAxisCandidate(axis)
        );
  if (reversePairedAxis) {
    return reversePairedAxis;
  }

  return (
    chart.axes?.find((axis) => axis.axisPosition === "l") ??
    chart.axes?.find((axis) => axis.axisPosition === "r") ??
    chart.axes?.find(isVerticalAxisCandidate)
  );
}

function axisNumber(
  value: string | undefined,
  logBase: number | undefined
): number | undefined {
  const parsed = numberFromString(value);
  return parsed === undefined || (logBase && parsed <= 0) ? undefined : parsed;
}

function explicitAxisRange(
  axis: SpreadsheetRenderChartAxis | undefined,
  logBase: number | undefined
): { max?: number; min?: number } {
  return {
    max: axisNumber(axis?.scalingMaximum, logBase),
    min: axisNumber(axis?.scalingMinimum, logBase)
  };
}

function axisReversed(axis: SpreadsheetRenderChartAxis | undefined): boolean {
  return axis?.scalingOrientation === "maxMin";
}

function axisLogBase(
  axis: SpreadsheetRenderChartAxis | undefined
): number | undefined {
  const base = numberFromString(axis?.scalingLogBase);
  return base !== undefined && base > 0 && base !== 1 ? base : undefined;
}

function axisTitleText(
  axis: SpreadsheetRenderChartAxis | undefined
): string | undefined {
  const title = axis?.title?.trim();
  return title ? title : undefined;
}

function axisTickLabelsVisible(
  axis: SpreadsheetRenderChartAxis | undefined
): boolean {
  return Boolean(axis && axis.tickLabelPosition !== "none");
}

function valueAxisLabelSide(
  axis: SpreadsheetRenderChartAxis | undefined
): "left" | "right" {
  if (axis?.tickLabelPosition === "high") {
    return "right";
  }
  if (axis?.tickLabelPosition === "low") {
    return "left";
  }

  return axis?.axisPosition === "r" ? "right" : "left";
}

function categoryAxisLabelSide(
  axis: SpreadsheetRenderChartAxis | undefined
): "bottom" | "top" {
  if (axis?.tickLabelPosition === "high") {
    return "top";
  }
  if (axis?.tickLabelPosition === "low") {
    return "bottom";
  }

  return axis?.axisPosition === "t" ? "top" : "bottom";
}

function isHorizontalValueAxis(
  axis: SpreadsheetRenderChartAxis | undefined
): boolean {
  return axis?.axisKind === "valAx" || axis?.axisKind === "serAx";
}

function scaledValue(
  value: number,
  min: number,
  logBase: number | undefined
): number {
  if (!logBase) {
    return value;
  }

  return Math.log(Math.max(min, value)) / Math.log(logBase);
}

function yForValue(
  area: PlotArea,
  min: number,
  max: number,
  value: number,
  reverse = false,
  logBase?: number
): number {
  const scaledMin = scaledValue(min, min, logBase);
  const scaledMax = scaledValue(max, min, logBase);
  const ratio =
    (scaledValue(value, min, logBase) - scaledMin) /
    (scaledMax - scaledMin || 1);
  return reverse
    ? area.top + ratio * area.height
    : area.bottom - ratio * area.height;
}

function xForIndex(
  area: PlotArea,
  index: number,
  count: number,
  reverse = false
): number {
  if (count <= 1) {
    return area.left + area.width / 2;
  }

  const ratio = index / (count - 1);
  return reverse
    ? area.right - ratio * area.width
    : area.left + ratio * area.width;
}

function xForValue(
  area: PlotArea,
  min: number,
  max: number,
  value: number,
  reverse = false,
  logBase?: number
): number {
  const scaledMin = scaledValue(min, min, logBase);
  const scaledMax = scaledValue(max, min, logBase);
  const ratio =
    (scaledValue(value, min, logBase) - scaledMin) /
    (scaledMax - scaledMin || 1);
  return reverse
    ? area.right - ratio * area.width
    : area.left + ratio * area.width;
}

function pointCount(chart: SpreadsheetRenderChart): number {
  return Math.max(
    1,
    ...cartesianPlots(chart).flatMap((plot) =>
      plot.series.map((series) =>
        Math.max(
          (seriesYValues(series).at(-1)?.index ?? -1) + 1,
          series.categories.length
        )
      )
    )
  );
}

function categoryPlotArea(
  chart: SpreadsheetRenderChart,
  area: PlotArea
): PlotArea {
  if (!chart.plots.some((plot) => plot.chartType === "bar")) {
    return area;
  }

  const halfSlot = area.width / pointCount(chart) / 2;
  return {
    ...area,
    left: area.left + halfSlot,
    right: area.right - halfSlot,
    width: area.width - halfSlot * 2
  };
}

function primaryCategories(chart: SpreadsheetRenderChart): string[] {
  return (
    cartesianPlots(chart)
      .flatMap((plot) => plot.series)
      .find((series) => series.categories.length > 0)?.categories ?? []
  );
}

function hasCartesianPlots(chart: SpreadsheetRenderChart): boolean {
  return chart.plots.some(isCartesianPlot);
}

function chartTickValues(
  min: number,
  max: number,
  logBase: number | undefined,
  majorUnit?: string
): number[] {
  const unit = numberFromString(majorUnit);
  if (!logBase && unit !== undefined && unit > 0) {
    const values: number[] = [];
    const start = Math.ceil(min / unit) * unit;
    for (
      let value = start;
      value <= max + unit * 0.000001 && values.length < 32;
      value += unit
    ) {
      values.push(Math.abs(value) < unit * 0.000001 ? 0 : value);
    }
    if (!values.some((value) => Math.abs(value - min) < 0.000001)) {
      values.push(min);
    }
    if (!values.some((value) => Math.abs(value - max) < 0.000001)) {
      values.push(max);
    }
    return values
      .sort((left, right) => right - left)
      .filter(
        (value, index, sortedValues) =>
          sortedValues.findIndex(
            (item) => Math.abs(item - value) < 0.000001
          ) === index
      );
  }

  const middle = logBase
    ? Math.exp((Math.log(min) + Math.log(max)) / 2)
    : min < 0 && max > 0
      ? 0
      : min + (max - min) / 2;
  return [max, middle, min].filter(
    (value, index, values) =>
      values.findIndex((item) => Math.abs(item - value) < 0.000001) === index
  );
}

function chartMinorTickValues(
  min: number,
  max: number,
  logBase: number | undefined,
  minorUnit: string | undefined,
  majorValues: number[]
): number[] {
  const unit = numberFromString(minorUnit);
  if (logBase || unit === undefined || unit <= 0) {
    return [];
  }

  const values: number[] = [];
  const start = Math.ceil(min / unit) * unit;
  for (
    let value = start;
    value <= max + unit * 0.000001 && values.length < 128;
    value += unit
  ) {
    const normalizedValue = Math.abs(value) < unit * 0.000001 ? 0 : value;
    if (
      !majorValues.some(
        (majorValue) => Math.abs(majorValue - normalizedValue) < 0.000001
      )
    ) {
      values.push(normalizedValue);
    }
  }
  return values;
}

function chartGroupedNumberText(value: string): string {
  const [integerPart = "0", decimalPart] = value.split(".");
  const sign = integerPart.startsWith("-") ? "-" : "";
  const digits = sign ? integerPart.slice(1) : integerPart;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/gu, ",");
  return decimalPart === undefined
    ? `${sign}${grouped}`
    : `${sign}${grouped}.${decimalPart}`;
}

function chartFormatSections(formatCode: string): string[] {
  const sections: string[] = [];
  let current = "";
  let inBracket = false;
  let inQuote = false;

  for (let index = 0; index < formatCode.length; index += 1) {
    const char = formatCode[index] ?? "";
    if (char === "\\") {
      current += char + (formatCode[index + 1] ?? "");
      index += 1;
    } else if (char === '"') {
      inQuote = !inQuote;
      current += char;
    } else if (!inQuote && char === "[") {
      inBracket = true;
      current += char;
    } else if (!inQuote && char === "]") {
      inBracket = false;
      current += char;
    } else if (!inQuote && !inBracket && char === ";") {
      sections.push(current);
      current = "";
    } else {
      current += char;
    }
  }

  sections.push(current);
  return sections;
}

function chartFormatSectionCondition(
  section: string
): ((value: number) => boolean) | undefined {
  let rest = section.trimStart();
  while (rest.startsWith("[")) {
    const end = rest.indexOf("]");
    if (end < 0) {
      break;
    }

    const condition = /^(>=|<=|>|<|=)\s*(-?\d+(?:\.\d+)?)$/u.exec(
      rest.slice(1, end).trim()
    );
    if (!condition) {
      rest = rest.slice(end + 1).trimStart();
      continue;
    }

    const threshold = Number(condition[2]);
    if (!Number.isFinite(threshold)) {
      continue;
    }

    switch (condition[1]) {
      case ">=":
        return (value) => value >= threshold;
      case "<=":
        return (value) => value <= threshold;
      case ">":
        return (value) => value > threshold;
      case "<":
        return (value) => value < threshold;
      case "=":
        return (value) => value === threshold;
    }
  }

  return undefined;
}

function chartFormatSection(
  formatCode: string,
  value: number
): { negativeSection: boolean; section: string } {
  const sections = chartFormatSections(formatCode);
  const conditionedSection = sections.find((section) =>
    chartFormatSectionCondition(section)?.(value)
  );
  if (conditionedSection !== undefined) {
    return { negativeSection: false, section: conditionedSection };
  }

  if (value === 0 && sections[2] !== undefined) {
    return { negativeSection: false, section: sections[2] };
  }

  const negativeSection = value < 0 && sections[1] !== undefined;
  return {
    negativeSection,
    section: (negativeSection ? sections[1] : sections[0]) ?? formatCode
  };
}

function chartFormatLiteralFromBracket(content: string): string {
  if (!content.startsWith("$")) {
    return "";
  }

  return content.slice(1).split("-")[0] ?? "";
}

function chartNumberFormatWithoutBrackets(section: string): string {
  return section.replace(/\[[^\]]+\]/gu, "");
}

function chartVisibleFormatParts(
  formatCode: string,
  value: number
): {
  decimalMaxPlaces?: number;
  decimalRequiredPlaces: number;
  groupThousands: boolean;
  literalText?: string;
  negativeSection: boolean;
  percent: boolean;
  prefix: string;
  scaleDivisor: number;
  scientificDecimalPlaces?: number;
  scientificExponentDigits?: number;
  suffix: string;
} {
  const { negativeSection, section } = chartFormatSection(formatCode, value);
  const scientificMatch = chartNumberFormatWithoutBrackets(section).match(
    /[0#?](?:[0#?,]*)(?:\.([0#]+))?[eE][+-]([0#]+)/u
  );
  const tokens: Array<{ kind: "literal" | "number"; text: string }> = [];

  for (let index = 0; index < section.length; index += 1) {
    const char = section[index] ?? "";
    if (char === '"') {
      const end = section.indexOf('"', index + 1);
      const text =
        end < 0 ? section.slice(index + 1) : section.slice(index + 1, end);
      tokens.push({ kind: "literal", text });
      index = end < 0 ? section.length : end;
    } else if (char === "\\") {
      tokens.push({ kind: "literal", text: section[index + 1] ?? "" });
      index += 1;
    } else if (char === "_" || char === "*") {
      index += 1;
    } else if (char === "[") {
      const end = section.indexOf("]", index + 1);
      tokens.push({
        kind: "literal",
        text: chartFormatLiteralFromBracket(
          end < 0 ? "" : section.slice(index + 1, end)
        )
      });
      index = end < 0 ? section.length : end;
    } else if ("0#?.,%".includes(char)) {
      tokens.push({ kind: "number", text: char });
    } else {
      tokens.push({ kind: "literal", text: char });
    }
  }

  const firstNumber = tokens.findIndex(
    (token) => token.kind === "number" && /[0#?]/u.test(token.text)
  );
  let lastNumber = -1;
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    if (
      tokens[index]?.kind === "number" &&
      /[0#?]/u.test(tokens[index]?.text ?? "")
    ) {
      lastNumber = index;
      break;
    }
  }
  const numberPattern = tokens
    .filter((token) => token.kind === "number")
    .map((token) => token.text)
    .join("");
  const decimalPlacesMatch = numberPattern.match(/\.([0#]+)/u);
  const decimalPattern = decimalPlacesMatch?.[1];
  const scaleCommaCount =
    numberPattern.match(/[0#?](,+)(?:%|\.)?$/u)?.[1]?.length ?? 0;
  const literalText =
    firstNumber < 0
      ? tokens
          .filter((token) => token.kind === "literal")
          .map((token) => token.text)
          .join("")
      : undefined;
  const prefix =
    firstNumber < 0
      ? ""
      : tokens
          .slice(0, firstNumber)
          .filter((token) => token.kind === "literal")
          .map((token) => token.text)
          .join("");
  const suffix =
    lastNumber < 0
      ? ""
      : tokens
          .slice(lastNumber + 1)
          .filter((token) => token.kind === "literal")
          .map((token) => token.text)
          .join("");

  return {
    decimalMaxPlaces: decimalPattern?.length,
    decimalRequiredPlaces: decimalPattern?.replace(/#/gu, "").length ?? 0,
    groupThousands: numberPattern.includes(","),
    literalText,
    negativeSection,
    percent: numberPattern.includes("%"),
    prefix,
    scaleDivisor: 1000 ** scaleCommaCount,
    scientificDecimalPlaces: scientificMatch?.[1]?.length,
    scientificExponentDigits: scientificMatch?.[2]?.length,
    suffix
  };
}

function chartNumberText(
  value: number,
  numberFormatCode?: string,
  date1904?: boolean
): string {
  const date = dateText(value, numberFormatCode, date1904);
  if (date !== undefined) {
    return date;
  }
  const format =
    numberFormatCode && numberFormatCode !== "General"
      ? chartVisibleFormatParts(numberFormatCode, value)
      : undefined;
  if (format?.literalText) {
    return format.literalText;
  }

  const formattedValue =
    ((format?.negativeSection ? Math.abs(value) : value) /
      (format?.scaleDivisor ?? 1)) *
    (format?.percent ? 100 : 1);
  if (format?.scientificExponentDigits !== undefined) {
    const mantissa = formattedValue.toExponential(
      format.scientificDecimalPlaces ?? 0
    );
    const [, coefficient = "0", exponentSign = "+", exponentValue = "0"] =
      /^([^e]+)e([+-])(\d+)$/u.exec(mantissa) ?? [];
    return `${format.prefix}${coefficient}E${exponentSign}${exponentValue.padStart(format.scientificExponentDigits, "0")}${format.suffix}`;
  }

  if (
    format &&
    (format.decimalMaxPlaces !== undefined ||
      format.groupThousands ||
      format.percent ||
      format.prefix ||
      format.suffix)
  ) {
    const rounded =
      format.decimalMaxPlaces === undefined
        ? `${Math.round(formattedValue)}`
        : formattedValue
            .toFixed(format.decimalMaxPlaces)
            .replace(/(\.\d*?)0+$/u, (_match, decimals: string) =>
              decimals.padEnd(format.decimalRequiredPlaces + 1, "0")
            )
            .replace(/\.$/u, "");
    const grouped = format.groupThousands
      ? chartGroupedNumberText(rounded)
      : rounded;
    return `${format.prefix}${grouped}${format.percent ? "%" : ""}${format.suffix}`;
  }

  if (Math.abs(formattedValue) >= 100 || Number.isInteger(formattedValue)) {
    return `${Math.round(formattedValue)}`;
  }
  return `${Number(formattedValue.toPrecision(3))}`;
}

function chartShortLabelText(value: string): string {
  return value.length > 14 ? `${value.slice(0, 11)}...` : value;
}

function chartLabelStride(
  categories: string[],
  width: number,
  tickLabelSkip: string | undefined
): number {
  const maxLabels = Math.max(1, Math.floor(width / 54));
  const widthStride = Math.max(1, Math.ceil(categories.length / maxLabels));
  const skip = Math.max(1, Math.round(numberFromString(tickLabelSkip) ?? 1));
  return Math.max(widthStride, skip);
}

function chartTickMarkStride(tickMarkSkip: string | undefined): number {
  return Math.max(1, Math.round(numberFromString(tickMarkSkip) ?? 1));
}

function chartValueTickLine(
  axisX: number,
  axisSide: "left" | "right",
  tickMark: string | undefined
): { x1: number; x2: number } | undefined {
  if (!tickMark || tickMark === "none") {
    return undefined;
  }

  if (tickMark === "cross") {
    return { x1: axisX - 4, x2: axisX + 4 };
  }

  if (tickMark === "out") {
    return axisSide === "right"
      ? { x1: axisX, x2: axisX + 4 }
      : { x1: axisX, x2: axisX - 4 };
  }

  return axisSide === "right"
    ? { x1: axisX, x2: axisX - 4 }
    : { x1: axisX, x2: axisX + 4 };
}

function chartCategoryTickLine(
  axisY: number,
  axisSide: "bottom" | "top",
  tickMark: string | undefined
): { y1: number; y2: number } | undefined {
  if (!tickMark || tickMark === "none") {
    return undefined;
  }

  if (tickMark === "cross") {
    return { y1: axisY - 4, y2: axisY + 4 };
  }

  if (tickMark === "out") {
    return axisSide === "top"
      ? { y1: axisY, y2: axisY - 4 }
      : { y1: axisY, y2: axisY + 4 };
  }

  return axisSide === "top"
    ? { y1: axisY, y2: axisY + 4 }
    : { y1: axisY, y2: axisY - 4 };
}

function clampAxisValue(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function valueAxisCrossingValue(
  axis: SpreadsheetRenderChartAxis | undefined,
  min: number,
  max: number,
  logBase: number | undefined
): number {
  const explicitValue = axisNumber(axis?.crossesAt, logBase);
  if (explicitValue !== undefined) {
    return clampAxisValue(explicitValue, min, max);
  }

  if (axis?.crosses === "max") {
    return max;
  }

  if (axis?.crosses === "min" || logBase) {
    return min;
  }

  return clampAxisValue(0, min, max);
}

function chartXValueRange(chart: SpreadsheetRenderChart): {
  max: number;
  min: number;
} {
  return axisRange(
    horizontalAxisForChart(chart),
    cartesianPlots(chart).flatMap((plot) =>
      plot.series.flatMap((series) => numbers(seriesXValues(series)))
    ),
    false
  );
}

function valueAxisX(
  area: PlotArea,
  horizontalAxis: SpreadsheetRenderChartAxis | undefined,
  verticalAxis: SpreadsheetRenderChartAxis | undefined,
  count: number,
  reverseCategory: boolean,
  xRange: { max: number; min: number },
  xLogBase: number | undefined
): number {
  const explicitValue = axisNumber(horizontalAxis?.crossesAt, xLogBase);
  const horizontalIsValueAxis = horizontalAxis?.axisKind === "valAx";
  if (explicitValue !== undefined) {
    if (horizontalIsValueAxis) {
      return xForValue(
        area,
        xRange.min,
        xRange.max,
        clampAxisValue(explicitValue, xRange.min, xRange.max),
        reverseCategory,
        xLogBase
      );
    }

    return xForIndex(
      area,
      Math.max(0, Math.min(count - 1, Math.round(explicitValue) - 1)),
      count,
      reverseCategory
    );
  }

  if (horizontalAxis?.crosses === "max") {
    return xForIndex(area, count - 1, count, reverseCategory);
  }

  if (horizontalAxis?.crosses === "min") {
    return xForIndex(area, 0, count, reverseCategory);
  }

  return verticalAxis?.axisPosition === "r" ? area.right : area.left;
}

function clampRatio(value: number | undefined): number | undefined {
  return value === undefined || !Number.isFinite(value)
    ? undefined
    : Math.min(1, Math.max(0, value));
}

function manualLayoutPosition(
  targetStart: number,
  targetSize: number,
  fallbackStart: number,
  ratio: number | undefined,
  mode:
    | SpreadsheetRenderChartManualLayout["xMode"]
    | SpreadsheetRenderChartManualLayout["yMode"]
): number {
  if (ratio === undefined) {
    return fallbackStart;
  }

  const start = mode === "edge" ? targetStart : fallbackStart;
  return Math.max(
    targetStart,
    Math.min(targetStart + targetSize, start + targetSize * ratio)
  );
}

function rectFromManualLayout(
  rect: XlsxCellRect,
  layout: SpreadsheetRenderChartManualLayout | undefined,
  fallback: XlsxCellRect
): XlsxCellRect {
  if (!layout) {
    return fallback;
  }

  const targetRect = layout.target === "inner" ? fallback : rect;
  const xRatio = clampRatio(layout.x);
  const yRatio = clampRatio(layout.y);
  const widthRatio = clampRatio(layout.width);
  const heightRatio = clampRatio(layout.height);
  const x = manualLayoutPosition(
    targetRect.x,
    targetRect.width,
    fallback.x,
    xRatio,
    layout.xMode
  );
  const y = manualLayoutPosition(
    targetRect.y,
    targetRect.height,
    fallback.y,
    yRatio,
    layout.yMode
  );
  const width =
    widthRatio === undefined
      ? fallback.width
      : layout.widthMode === "edge"
        ? targetRect.x + targetRect.width * widthRatio - x
        : targetRect.width * widthRatio;
  const height =
    heightRatio === undefined
      ? fallback.height
      : layout.heightMode === "edge"
        ? targetRect.y + targetRect.height * heightRatio - y
        : targetRect.height * heightRatio;

  return {
    height: Math.max(1, Math.min(targetRect.y + targetRect.height - y, height)),
    width: Math.max(1, Math.min(targetRect.x + targetRect.width - x, width)),
    x,
    y
  };
}

function plotAreaFromRect(rect: XlsxCellRect): PlotArea {
  return {
    bottom: rect.y + rect.height,
    height: rect.height,
    left: rect.x,
    right: rect.x + rect.width,
    top: rect.y,
    width: rect.width
  };
}

function fallbackLegendRect(
  chart: SpreadsheetRenderChart,
  rect: XlsxCellRect
): XlsxCellRect | undefined {
  const position = effectiveLegendPosition(chart);
  if (!position) {
    return undefined;
  }

  switch (position) {
    case "left":
      return {
        height: Math.max(1, rect.height - 36),
        width: 58,
        x: rect.x + 8,
        y: rect.y + 26
      };
    case "right":
      return {
        height: Math.max(1, rect.height - 36),
        width: 58,
        x: rect.x + rect.width - 66,
        y: rect.y + 26
      };
    case "top":
      return {
        height: 22,
        width: Math.max(1, rect.width - 18),
        x: rect.x + 9,
        y: rect.y + (chart.title && !chart.titleOverlay ? 25 : 6)
      };
    case "topRight":
      return {
        height: 36,
        width: 72,
        x: rect.x + rect.width - 80,
        y: rect.y + 8
      };
    case "bottom":
      return {
        height: 22,
        width: Math.max(1, rect.width - 18),
        x: rect.x + 9,
        y: rect.y + rect.height - 25
      };
  }
}

function effectiveLegendPosition(
  chart: SpreadsheetRenderChart
): SpreadsheetRenderChartLegend["position"] | undefined {
  if (!chart.legend) {
    return undefined;
  }

  return chart.legend.position ?? "right";
}

function drawAxisTitles(
  ctx: CanvasRenderingContext2D,
  chart: SpreadsheetRenderChart,
  rect: XlsxCellRect,
  area: PlotArea,
  overlayTitles: boolean
): void {
  if (!hasCartesianPlots(chart)) {
    return;
  }

  const horizontalAxis = horizontalAxisForChart(chart);
  const verticalAxis = verticalAxisForChart(chart);
  const horizontalTitle = axisTitleText(horizontalAxis);
  const verticalTitle = axisTitleText(verticalAxis);
  if (!horizontalTitle && !verticalTitle) {
    return;
  }

  ctx.save();
  ctx.fillStyle = TEXT_COLOR;
  ctx.font = "11px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (
    horizontalTitle &&
    Boolean(horizontalAxis?.titleOverlay) === overlayTitles
  ) {
    const y =
      horizontalAxis?.axisPosition === "t"
        ? Math.max(rect.y + 9, area.top - 12)
        : Math.min(rect.y + rect.height - 9, area.bottom + 16);
    ctx.fillText(horizontalTitle, area.left + area.width / 2, y);
  }

  if (verticalTitle && Boolean(verticalAxis?.titleOverlay) === overlayTitles) {
    const x =
      verticalAxis?.axisPosition === "r"
        ? Math.min(rect.x + rect.width - 9, area.right + 16)
        : Math.max(rect.x + 9, area.left - 16);
    ctx.save();
    ctx.translate(x, area.top + area.height / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(verticalTitle, 0, 0);
    ctx.restore();
  }

  ctx.restore();
}

function drawChartTitle(
  ctx: CanvasRenderingContext2D,
  chart: SpreadsheetRenderChart,
  rect: XlsxCellRect
): void {
  if (!chart.title) {
    return;
  }

  ctx.save();
  ctx.fillStyle = TEXT_COLOR;
  ctx.font = "700 13px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(chart.title, rect.x + rect.width / 2, rect.y + 17);
  ctx.restore();
}

function drawAxisTickLabels(
  ctx: CanvasRenderingContext2D,
  chart: SpreadsheetRenderChart,
  area: PlotArea,
  min: number,
  max: number,
  reverseValueAxis: boolean,
  logBase: number | undefined,
  reverseCategoryAxis: boolean,
  axisX: number
): void {
  if (!hasCartesianPlots(chart)) {
    return;
  }

  const horizontalAxis = horizontalAxisForChart(chart);
  const verticalAxis = verticalAxisForChart(chart);
  const categories = primaryCategories(chart);
  const horizontalValueAxis = isHorizontalValueAxis(horizontalAxis);
  const showCategoryLabels =
    !horizontalValueAxis &&
    axisTickLabelsVisible(horizontalAxis) &&
    categories.length > 0;
  const showHorizontalValueLabels =
    horizontalValueAxis && axisTickLabelsVisible(horizontalAxis);
  const showValueLabels = axisTickLabelsVisible(verticalAxis);
  const showCategoryTicks =
    !horizontalValueAxis &&
    Boolean(
      chartCategoryTickLine(0, "bottom", horizontalAxis?.majorTickMark)
    ) &&
    categories.length > 0;
  const showHorizontalValueMajorTicks =
    horizontalValueAxis &&
    Boolean(chartCategoryTickLine(0, "bottom", horizontalAxis?.majorTickMark));
  const showHorizontalValueMinorTicks =
    horizontalValueAxis &&
    Boolean(
      chartCategoryTickLine(0, "bottom", horizontalAxis?.minorTickMark)
    ) &&
    Boolean(numberFromString(horizontalAxis?.minorUnit));
  const showValueMajorTicks = Boolean(
    chartValueTickLine(0, "left", verticalAxis?.majorTickMark)
  );
  const showValueMinorTicks =
    Boolean(chartValueTickLine(0, "left", verticalAxis?.minorTickMark)) &&
    Boolean(numberFromString(verticalAxis?.minorUnit));
  if (
    !showCategoryLabels &&
    !showHorizontalValueLabels &&
    !showValueLabels &&
    !showCategoryTicks &&
    !showHorizontalValueMajorTicks &&
    !showHorizontalValueMinorTicks &&
    !showValueMajorTicks &&
    !showValueMinorTicks
  ) {
    return;
  }

  ctx.save();
  ctx.fillStyle = TEXT_COLOR;
  ctx.font = "9px Arial, sans-serif";
  ctx.textBaseline = "middle";

  if (showValueLabels) {
    const valueTickSide = verticalAxis?.axisPosition === "r" ? "right" : "left";
    const valueLabelSide = valueAxisLabelSide(verticalAxis);
    const labelX =
      verticalAxis?.tickLabelPosition === "high" ||
      verticalAxis?.tickLabelPosition === "low"
        ? valueLabelSide === "right"
          ? area.right + 5
          : area.left - 5
        : valueLabelSide === "right"
          ? axisX + 5
          : axisX - 5;
    ctx.textAlign = valueLabelSide === "right" ? "left" : "right";
    const majorValues = chartTickValues(
      min,
      max,
      logBase,
      verticalAxis?.majorUnit
    );
    for (const value of chartMinorTickValues(
      min,
      max,
      logBase,
      verticalAxis?.minorUnit,
      majorValues
    )) {
      const y = yForValue(area, min, max, value, reverseValueAxis, logBase);
      const tickLine = chartValueTickLine(
        axisX,
        valueTickSide,
        verticalAxis?.minorTickMark
      );
      if (tickLine) {
        ctx.strokeStyle = AXIS_COLOR;
        ctx.beginPath();
        ctx.moveTo(tickLine.x1, y);
        ctx.lineTo(tickLine.x2, y);
        ctx.stroke();
      }
    }
    for (const value of majorValues) {
      const y = yForValue(area, min, max, value, reverseValueAxis, logBase);
      const tickLine = chartValueTickLine(
        axisX,
        valueTickSide,
        verticalAxis?.majorTickMark
      );
      if (tickLine) {
        ctx.strokeStyle = AXIS_COLOR;
        ctx.beginPath();
        ctx.moveTo(tickLine.x1, y);
        ctx.lineTo(tickLine.x2, y);
        ctx.stroke();
      }
      ctx.fillText(
        chartNumberText(value, verticalAxis?.numberFormatCode, chart.date1904),
        labelX,
        y + 3
      );
    }
  } else if (showValueMajorTicks || showValueMinorTicks) {
    const valueAxisRight = verticalAxis?.axisPosition === "r";
    const valueAxisSide = valueAxisRight ? "right" : "left";
    const majorValues = chartTickValues(
      min,
      max,
      logBase,
      verticalAxis?.majorUnit
    );
    for (const value of chartMinorTickValues(
      min,
      max,
      logBase,
      verticalAxis?.minorUnit,
      majorValues
    )) {
      const y = yForValue(area, min, max, value, reverseValueAxis, logBase);
      const tickLine = chartValueTickLine(
        axisX,
        valueAxisSide,
        verticalAxis?.minorTickMark
      );
      if (tickLine) {
        ctx.strokeStyle = AXIS_COLOR;
        ctx.beginPath();
        ctx.moveTo(tickLine.x1, y);
        ctx.lineTo(tickLine.x2, y);
        ctx.stroke();
      }
    }
    for (const value of majorValues) {
      const y = yForValue(area, min, max, value, reverseValueAxis, logBase);
      const tickLine = chartValueTickLine(
        axisX,
        valueAxisSide,
        verticalAxis?.majorTickMark
      );
      if (tickLine) {
        ctx.strokeStyle = AXIS_COLOR;
        ctx.beginPath();
        ctx.moveTo(tickLine.x1, y);
        ctx.lineTo(tickLine.x2, y);
        ctx.stroke();
      }
    }
  }

  if (
    showHorizontalValueLabels ||
    showHorizontalValueMajorTicks ||
    showHorizontalValueMinorTicks
  ) {
    const valueAxisTop = horizontalAxis?.axisPosition === "t";
    const valueAxisSide = valueAxisTop ? "top" : "bottom";
    const valueAxisY = valueAxisTop ? area.top : area.bottom;
    const valueLabelSide = categoryAxisLabelSide(horizontalAxis);
    const labelY = valueLabelSide === "top" ? area.top - 8 : area.bottom + 12;
    const xRange = chartXValueRange(chart);
    const xLogBase = axisLogBase(horizontalAxis);
    const majorValues = chartTickValues(
      xRange.min,
      xRange.max,
      xLogBase,
      horizontalAxis?.majorUnit
    );
    ctx.textAlign = "center";
    for (const value of chartMinorTickValues(
      xRange.min,
      xRange.max,
      xLogBase,
      horizontalAxis?.minorUnit,
      majorValues
    )) {
      const x = xForValue(
        area,
        xRange.min,
        xRange.max,
        value,
        reverseCategoryAxis,
        xLogBase
      );
      const tickLine = chartCategoryTickLine(
        valueAxisY,
        valueAxisSide,
        horizontalAxis?.minorTickMark
      );
      if (tickLine) {
        ctx.strokeStyle = AXIS_COLOR;
        ctx.beginPath();
        ctx.moveTo(x, tickLine.y1);
        ctx.lineTo(x, tickLine.y2);
        ctx.stroke();
      }
    }
    for (const value of majorValues) {
      const x = xForValue(
        area,
        xRange.min,
        xRange.max,
        value,
        reverseCategoryAxis,
        xLogBase
      );
      const tickLine = chartCategoryTickLine(
        valueAxisY,
        valueAxisSide,
        horizontalAxis?.majorTickMark
      );
      if (tickLine) {
        ctx.strokeStyle = AXIS_COLOR;
        ctx.beginPath();
        ctx.moveTo(x, tickLine.y1);
        ctx.lineTo(x, tickLine.y2);
        ctx.stroke();
      }
      if (showHorizontalValueLabels) {
        ctx.fillText(
          chartNumberText(
            value,
            horizontalAxis?.numberFormatCode,
            chart.date1904
          ),
          x,
          labelY
        );
      }
    }
  }

  if (showCategoryLabels || showCategoryTicks) {
    const categoryAxisTop = horizontalAxis?.axisPosition === "t";
    const categoryAxisSide = categoryAxisTop ? "top" : "bottom";
    const categoryAxisY = categoryAxisTop ? area.top : area.bottom;
    const categoryLabelSide = categoryAxisLabelSide(horizontalAxis);
    const labelY =
      categoryLabelSide === "top" ? area.top - 8 : area.bottom + 12;
    const labelStride = chartLabelStride(
      categories,
      area.width,
      horizontalAxis?.tickLabelSkip
    );
    const tickStride = chartTickMarkStride(horizontalAxis?.tickMarkSkip);
    const categoryArea = categoryPlotArea(chart, area);
    const count = pointCount(chart);
    ctx.textAlign = "center";
    categories.forEach((category, index) => {
      const x = xForIndex(categoryArea, index, count, reverseCategoryAxis);
      const tickLine =
        index % tickStride === 0
          ? chartCategoryTickLine(
              categoryAxisY,
              categoryAxisSide,
              horizontalAxis?.majorTickMark
            )
          : undefined;
      if (showCategoryTicks && tickLine) {
        ctx.strokeStyle = AXIS_COLOR;
        ctx.beginPath();
        ctx.moveTo(x, tickLine.y1);
        ctx.lineTo(x, tickLine.y2);
        ctx.stroke();
      }
      if (showCategoryLabels && index % labelStride === 0) {
        ctx.fillText(chartShortLabelText(category), x, labelY);
      }
    });
  }

  ctx.restore();
}

function drawAxisLines(
  ctx: CanvasRenderingContext2D,
  chart: SpreadsheetRenderChart,
  area: PlotArea,
  min: number,
  max: number,
  reverseValueAxis: boolean,
  logBase: number | undefined,
  baselineValue: number,
  axisX: number
): void {
  if (!hasCartesianPlots(chart)) {
    return;
  }

  const horizontalAxisY = yForValue(
    area,
    min,
    max,
    baselineValue,
    reverseValueAxis,
    logBase
  );
  const horizontalAxis = horizontalAxisForChart(chart);
  const verticalAxis = verticalAxisForChart(chart);
  const horizontalLine = shapeLineStyle(horizontalAxis?.axisLine, AXIS_COLOR);
  const verticalLine = shapeLineStyle(verticalAxis?.axisLine, AXIS_COLOR);

  ctx.save();
  if (applyChartLineStyle(ctx, verticalLine, AXIS_COLOR)) {
    ctx.beginPath();
    ctx.moveTo(axisX, area.top);
    ctx.lineTo(axisX, area.bottom);
    ctx.stroke();
  }
  if (applyChartLineStyle(ctx, horizontalLine, AXIS_COLOR)) {
    ctx.beginPath();
    ctx.moveTo(area.left, horizontalAxisY);
    ctx.lineTo(area.right, horizontalAxisY);
    ctx.stroke();
  }
  ctx.restore();
}

function rectFromPlotArea(area: PlotArea): XlsxCellRect {
  return { height: area.height, width: area.width, x: area.left, y: area.top };
}

function chartDataTableHeight(chart: SpreadsheetRenderChart): number {
  if (!chart.dataTable) {
    return 0;
  }
  const seriesCount = chart.plots.reduce(
    (count, plot) => count + plot.series.length,
    0
  );
  return Math.max(24, Math.min(70, 18 + Math.max(1, seriesCount) * 13));
}

function drawPlotGridlines(
  ctx: CanvasRenderingContext2D,
  chart: SpreadsheetRenderChart,
  area: PlotArea
): void {
  if (!hasCartesianPlots(chart)) {
    return;
  }

  const verticalAxis = verticalAxisForChart(chart);
  const { min, max } = valueRange(chart);
  const logBase = axisLogBase(verticalAxis);
  const reverseValueAxis = axisReversed(verticalAxis);

  ctx.save();
  const minorLine = shapeLineStyle(verticalAxis?.minorGridLine, GRID_COLOR);
  if (verticalAxis?.minorGridLines || verticalAxis?.minorGridLine) {
    if (applyChartLineStyle(ctx, minorLine, GRID_COLOR, 0.75)) {
      ctx.beginPath();
      for (const value of chartMinorTickValues(
        min,
        max,
        logBase,
        verticalAxis?.minorUnit,
        chartTickValues(min, max, logBase, verticalAxis?.majorUnit)
      )) {
        const y = yForValue(area, min, max, value, reverseValueAxis, logBase);
        ctx.moveTo(area.left, y);
        ctx.lineTo(area.right, y);
      }
      ctx.stroke();
    }
  }

  const majorLine = shapeLineStyle(verticalAxis?.majorGridLine, GRID_COLOR);
  if (applyChartLineStyle(ctx, majorLine, GRID_COLOR)) {
    ctx.beginPath();
    for (const value of chartTickValues(
      min,
      max,
      logBase,
      verticalAxis?.majorUnit
    )) {
      const y = yForValue(area, min, max, value, reverseValueAxis, logBase);
      ctx.moveTo(area.left, y);
      ctx.lineTo(area.right, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  chart: SpreadsheetRenderChart,
  rect: XlsxCellRect
): ChartFrame {
  ctx.save();
  drawWithChartEffects(ctx, chart.chartAreaDrawingMl, () => {
    const chartFill = chartFillStyle(
      ctx,
      drawingMlVisualFillFromMetadata(chart.chartAreaDrawingMl),
      chart.backgroundColor ?? "#ffffff",
      rect
    );
    if (chartFill) {
      ctx.fillStyle = chartFill;
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
    const chartLine = drawingMlLineStyle(
      chart.chartAreaDrawingMl,
      chart.borderColor ?? "#d9e2f3"
    );
    if (applyChartLineStyle(ctx, chartLine, "#d9e2f3")) {
      ctx.strokeRect(
        rect.x + 0.5,
        rect.y + 0.5,
        rect.width - 1,
        rect.height - 1
      );
    }
  });

  const titleHeight = chart.title && !chart.titleOverlay ? 24 : 10;
  const legendRect = rectFromManualLayout(
    rect,
    chart.legend?.layout,
    fallbackLegendRect(chart, rect) ?? { height: 0, width: 0, x: 0, y: 0 }
  );
  const hasLegendRect = legendRect.width > 0 && legendRect.height > 0;
  const reserveLegend = hasLegendRect && !chart.legend?.overlay;
  const legendPosition = effectiveLegendPosition(chart);
  const legendLeft =
    reserveLegend && legendPosition === "left" ? legendRect.width + 10 : 0;
  const legendRight =
    reserveLegend && legendPosition === "right" ? legendRect.width + 10 : 0;
  const legendTop =
    reserveLegend && legendPosition === "top" ? legendRect.height + 6 : 0;
  const legendBottom =
    reserveLegend && legendPosition === "bottom" ? legendRect.height + 6 : 0;
  const horizontalAxis = horizontalAxisForChart(chart);
  const verticalAxis = verticalAxisForChart(chart);
  const hasAxisTitles = hasCartesianPlots(chart);
  const reserveHorizontalAxisTitle =
    hasAxisTitles &&
    axisTitleText(horizontalAxis) &&
    !horizontalAxis?.titleOverlay;
  const reserveVerticalAxisTitle =
    hasAxisTitles && axisTitleText(verticalAxis) && !verticalAxis?.titleOverlay;
  const reserveHorizontalTickLabels =
    hasAxisTitles &&
    axisTickLabelsVisible(horizontalAxis) &&
    (isHorizontalValueAxis(horizontalAxis) ||
      primaryCategories(chart).length > 0);
  const reserveVerticalTickLabels =
    hasAxisTitles && axisTickLabelsVisible(verticalAxis);
  const horizontalTickLabelSide = categoryAxisLabelSide(horizontalAxis);
  const verticalTickLabelSide = valueAxisLabelSide(verticalAxis);
  const horizontalTickLabelTop =
    reserveHorizontalTickLabels && horizontalTickLabelSide === "top" ? 14 : 0;
  const horizontalTickLabelBottom =
    reserveHorizontalTickLabels && horizontalTickLabelSide === "bottom"
      ? 14
      : 0;
  const verticalTickLabelLeft =
    reserveVerticalTickLabels && verticalTickLabelSide === "left" ? 30 : 0;
  const verticalTickLabelRight =
    reserveVerticalTickLabels && verticalTickLabelSide === "right" ? 30 : 0;
  const horizontalAxisTitleTop =
    reserveHorizontalAxisTitle && horizontalAxis?.axisPosition === "t" ? 18 : 0;
  const horizontalAxisTitleBottom =
    reserveHorizontalAxisTitle && horizontalAxis?.axisPosition !== "t" ? 18 : 0;
  const verticalAxisTitleLeft =
    reserveVerticalAxisTitle && verticalAxis?.axisPosition !== "r" ? 18 : 0;
  const verticalAxisTitleRight =
    reserveVerticalAxisTitle && verticalAxis?.axisPosition === "r" ? 18 : 0;
  const dataTableHeight = chartDataTableHeight(chart);
  const dataTableGap = dataTableHeight ? 8 : 0;
  const fallbackPlotRect = {
    height: Math.max(
      24,
      rect.height -
        titleHeight -
        20 -
        legendTop -
        legendBottom -
        horizontalAxisTitleTop -
        horizontalAxisTitleBottom -
        horizontalTickLabelTop -
        horizontalTickLabelBottom -
        dataTableHeight -
        dataTableGap
    ),
    width: Math.max(
      24,
      rect.width -
        48 -
        legendLeft -
        legendRight -
        verticalAxisTitleLeft -
        verticalAxisTitleRight -
        verticalTickLabelLeft -
        verticalTickLabelRight
    ),
    x: rect.x + 34 + legendLeft + verticalAxisTitleLeft + verticalTickLabelLeft,
    y:
      rect.y +
      titleHeight +
      8 +
      legendTop +
      horizontalAxisTitleTop +
      horizontalTickLabelTop
  };
  fallbackPlotRect.height = Math.min(
    fallbackPlotRect.height,
    Math.max(
      24,
      rect.y +
        rect.height -
        22 -
        legendBottom -
        horizontalAxisTitleBottom -
        horizontalTickLabelBottom -
        dataTableHeight -
        dataTableGap -
        fallbackPlotRect.y
    )
  );
  fallbackPlotRect.width = Math.min(
    fallbackPlotRect.width,
    Math.max(
      24,
      rect.x +
        rect.width -
        14 -
        legendRight -
        verticalAxisTitleRight -
        verticalTickLabelRight -
        fallbackPlotRect.x
    )
  );
  const plotRect = rectFromManualLayout(
    rect,
    chart.plotLayout,
    fallbackPlotRect
  );
  const area = plotAreaFromRect(plotRect);
  const dataTableRect =
    chart.dataTable && dataTableHeight
      ? {
          height: dataTableHeight,
          width: area.width,
          x: area.left,
          y: Math.min(
            area.bottom + dataTableGap,
            rect.y + rect.height - legendBottom - dataTableHeight - 6
          )
        }
      : undefined;

  const plotAreaRect = rectFromPlotArea(area);
  drawWithChartEffects(ctx, chart.plotAreaDrawingMl, () => {
    const plotFill = chartFillStyle(
      ctx,
      drawingMlVisualFillFromMetadata(chart.plotAreaDrawingMl),
      chart.plotBackgroundColor ?? "#ffffff",
      plotAreaRect
    );
    if (plotFill) {
      ctx.fillStyle = plotFill;
      ctx.fillRect(area.left, area.top, area.width, area.height);
    }
    const plotLine = drawingMlLineStyle(chart.plotAreaDrawingMl, undefined);
    if (applyChartLineStyle(ctx, plotLine, "")) {
      ctx.strokeRect(
        area.left + 0.5,
        area.top + 0.5,
        area.width - 1,
        area.height - 1
      );
    }
  });
  drawPlotGridlines(ctx, chart, area);
  drawAxisTitles(ctx, chart, rect, area, false);
  ctx.restore();

  return {
    dataTableRect,
    legendRect: hasLegendRect ? legendRect : undefined,
    plotArea: area
  };
}

function drawBarPlot(
  ctx: CanvasRenderingContext2D,
  area: PlotArea,
  plot: SpreadsheetRenderChartPlot,
  min: number,
  max: number,
  count: number,
  reverse = false,
  logBase: number | undefined,
  reverseCategory = false,
  baselineValue = 0
): void {
  const seriesCount = Math.max(1, plot.series.length);
  const groupWidth = area.width / count;
  const barWidth = Math.max(4, (groupWidth * 0.62) / seriesCount);
  const zeroY = yForValue(area, min, max, baselineValue, reverse, logBase);

  plot.series.forEach((series, seriesIndex) => {
    const yValues = seriesYValues(series);
    const fill = seriesFillStyle(ctx, series, rectFromPlotArea(area));
    if (!fill) {
      return;
    }
    drawWithChartEffects(ctx, series.shape?.drawingMl, () => {
      ctx.fillStyle = fill;
      yValues.forEach(({ index, value }) => {
        const groupIndex = reverseCategory ? count - 1 - index : index;
        const groupLeft =
          area.left + groupIndex * groupWidth + groupWidth * 0.19;
        const x = groupLeft + seriesIndex * barWidth;
        const y = yForValue(area, min, max, value, reverse, logBase);
        ctx.fillRect(
          x,
          Math.min(y, zeroY),
          barWidth,
          Math.max(1, Math.abs(zeroY - y))
        );
      });
    });
  });
}

function drawLinePlot(
  ctx: CanvasRenderingContext2D,
  area: PlotArea,
  plot: SpreadsheetRenderChartPlot,
  min: number,
  max: number,
  count: number,
  reverse = false,
  logBase: number | undefined,
  reverseCategory = false,
  connectBlanks = false
): void {
  for (const series of plot.series) {
    const yValues = seriesYValues(series);
    if (yValues.length === 0) {
      continue;
    }

    const points = yValues.map<ChartPoint>(({ index, value }) => ({
      index,
      value,
      x: xForIndex(area, index, count, reverseCategory),
      y: yForValue(area, min, max, value, reverse, logBase)
    }));
    const line = seriesLineStyle(series);
    if (applyChartLineStyle(ctx, line, series.color, 2)) {
      drawWithChartEffects(ctx, series.shape?.drawingMl, () => {
        ctx.fillStyle = line?.color ?? series.color;
        ctx.beginPath();
        for (const run of runsBetweenBlanks(points, connectBlanks)) {
          run.forEach((point, index) => {
            if (index === 0) {
              ctx.moveTo(point.x, point.y);
            } else {
              ctx.lineTo(point.x, point.y);
            }
          });
        }
        ctx.stroke();
      });
    }
    drawSeriesTrendline(ctx, series, points);
    drawSeriesErrorBars(ctx, area, series, points);
    drawSeriesMarkers(ctx, area, series, points);
  }
}

function drawAreaPlot(
  ctx: CanvasRenderingContext2D,
  area: PlotArea,
  plot: SpreadsheetRenderChartPlot,
  min: number,
  max: number,
  count: number,
  reverse = false,
  logBase: number | undefined,
  reverseCategory = false,
  baselineValue = 0,
  connectBlanks = false
): void {
  const zeroY = yForValue(area, min, max, baselineValue, reverse, logBase);
  for (const series of plot.series) {
    const yValues = seriesYValues(series);
    if (yValues.length === 0) {
      continue;
    }

    const fill = seriesFillStyle(ctx, series, rectFromPlotArea(area));
    if (!fill) {
      continue;
    }
    drawWithChartEffects(ctx, series.shape?.drawingMl, () => {
      ctx.fillStyle = fill;
      ctx.globalAlpha = 0.28;
      ctx.beginPath();
      const xAt = (index: number) =>
        xForIndex(area, index, count, reverseCategory);
      // Like Excel, the area falls to the axis at a blank cell.
      const runs = runsBetweenBlanks(yValues, connectBlanks);
      runs.forEach((run, position) => {
        const first = run[0]!.index;
        const last = run.at(-1)!.index;
        ctx.moveTo(xAt(position === 0 ? first : first - 1), zeroY);
        for (const { index, value } of run) {
          ctx.lineTo(
            xAt(index),
            yForValue(area, min, max, value, reverse, logBase)
          );
        }
        ctx.lineTo(xAt(position === runs.length - 1 ? last : last + 1), zeroY);
        ctx.closePath();
      });
      ctx.fill();
      ctx.globalAlpha = 1;
    });
    drawLinePlot(
      ctx,
      area,
      { ...plot, series: [series] },
      min,
      max,
      count,
      reverse,
      logBase,
      reverseCategory,
      connectBlanks
    );
  }
}

function drawBubblePlot(
  ctx: CanvasRenderingContext2D,
  area: PlotArea,
  plot: SpreadsheetRenderChartPlot,
  min: number,
  max: number,
  reverse = false,
  logBase: number | undefined,
  xMin: number,
  xMax: number,
  reverseX = false,
  xLogBase?: number
): void {
  for (const series of plot.series) {
    const fill = seriesFillStyle(ctx, series, rectFromPlotArea(area));
    if (!fill) {
      continue;
    }
    drawWithChartEffects(ctx, series.shape?.drawingMl, () => {
      ctx.fillStyle = fill;
      for (const { value, xValue } of seriesXYValues(series)) {
        const x = xForValue(area, xMin, xMax, xValue, reverseX, xLogBase);
        const y = yForValue(area, min, max, value, reverse, logBase);
        ctx.globalAlpha = 0.75;
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    });
  }
}

function drawScatterPlot(
  ctx: CanvasRenderingContext2D,
  area: PlotArea,
  plot: SpreadsheetRenderChartPlot,
  min: number,
  max: number,
  reverse = false,
  logBase: number | undefined,
  xMin: number,
  xMax: number,
  reverseX = false,
  xLogBase?: number
): void {
  for (const series of plot.series) {
    const points = seriesXYValues(series).map<ChartPoint>(
      ({ index, value, xValue }) => ({
        index,
        value,
        x: xForValue(area, xMin, xMax, xValue, reverseX, xLogBase),
        y: yForValue(area, min, max, value, reverse, logBase)
      })
    );
    if (series.marker) {
      drawSeriesMarkers(ctx, area, series, points);
    } else {
      const fill = seriesFillStyle(ctx, series, rectFromPlotArea(area));
      if (!fill) {
        continue;
      }
      drawWithChartEffects(ctx, series.shape?.drawingMl, () => {
        ctx.fillStyle = fill;
        for (const point of points) {
          ctx.beginPath();
          ctx.arc(point.x, point.y, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      });
    }
    drawSeriesTrendline(ctx, series, points);
    drawSeriesErrorBars(ctx, area, series, points);
  }
}

function drawPiePlot(
  ctx: CanvasRenderingContext2D,
  area: PlotArea,
  plot: SpreadsheetRenderChartPlot,
  doughnut: boolean
): void {
  const series = plot.series.find((item) =>
    seriesYValues(item).some(({ value }) => value > 0)
  );
  if (!series) {
    return;
  }

  const values = seriesYValues(series).filter(({ value }) => value > 0);
  const total = values.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0) {
    return;
  }

  const cx = area.left + area.width / 2;
  const cy = area.top + area.height / 2;
  const radius = Math.max(4, Math.min(area.width, area.height) * 0.42);
  const firstSliceFill = seriesFillStyle(ctx, series, rectFromPlotArea(area));
  let startAngle = -Math.PI / 2;
  drawWithChartEffects(ctx, series.shape?.drawingMl, () => {
    startAngle = -Math.PI / 2;
    for (const item of values) {
      const endAngle = startAngle + (item.value / total) * Math.PI * 2;
      ctx.fillStyle =
        item.index === 0
          ? (firstSliceFill ?? series.color)
          : (CHART_PALETTE[item.index % CHART_PALETTE.length] ?? series.color);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, startAngle, endAngle);
      ctx.closePath();
      ctx.fill();
      startAngle = endAngle;
    }
  });

  if (doughnut) {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.48, 0, Math.PI * 2);
    ctx.fill();
  }
}

function chartLegendItems(chart: SpreadsheetRenderChart): ChartLegendItem[] {
  const piePlot = chart.plots.find(
    (plot) => plot.chartType === "pie" || plot.chartType === "doughnut"
  );
  const pieSeries = piePlot?.series.find(
    (series) =>
      series.categories.length > 0 &&
      seriesYValues(series).some(({ value }) => value > 0)
  );
  if (pieSeries) {
    return seriesYValues(pieSeries)
      .filter(({ value }) => value > 0)
      .map(({ index }) => ({
        color:
          index === 0
            ? pieSeries.color
            : (CHART_PALETTE[index % CHART_PALETTE.length] ?? pieSeries.color),
        text: pieSeries.categories[index] ?? ""
      }));
  }

  return chart.plots
    .flatMap((plot) => plot.series)
    .map((series) => ({
      color:
        drawingMlVisualFillFromMetadata(series.shape?.drawingMl)?.color ??
        series.shape?.backgroundColor ??
        series.color,
      text: series.name ?? ""
    }));
}

function drawLegend(
  ctx: CanvasRenderingContext2D,
  chart: SpreadsheetRenderChart,
  rect: XlsxCellRect
): void {
  if (!chart.legend) {
    return;
  }

  const items = chartLegendItems(chart);
  if (items.length === 0) {
    return;
  }

  const legendPosition = effectiveLegendPosition(chart);
  ctx.save();
  ctx.font = "10px Arial, sans-serif";
  ctx.textBaseline = "middle";
  const startX = rect.x + 6;
  const right = rect.x + rect.width - 4;
  const bottom = rect.y + rect.height - 4;
  const verticalLegend =
    legendPosition === "left" || legendPosition === "right";
  let x = startX;
  let y = rect.y + Math.min(rect.height - 6, 12);
  for (const item of items) {
    const itemWidth = 12 + ctx.measureText(item.text).width + 8;
    if (verticalLegend) {
      if (y > bottom) {
        break;
      }
    } else if (x + itemWidth > right && x > startX) {
      x = startX;
      y += 14;
      if (y > bottom) {
        break;
      }
    }

    ctx.fillStyle = item.color;
    ctx.fillRect(x, y - 4, 8, 8);
    ctx.fillStyle = TEXT_COLOR;
    ctx.fillText(item.text, x + 11, y);
    if (verticalLegend) {
      y += 14;
    } else {
      x += itemWidth;
    }
  }
  ctx.restore();
}

function chartDataTableRows(chart: SpreadsheetRenderChart): string[] {
  if (chart.dataTable?.text) {
    return [chart.dataTable.text];
  }
  const seriesRows = chart.plots
    .flatMap((plot) => plot.series)
    .slice(0, 4)
    .map((series) => {
      const values: string[] = [];
      for (const { index, value } of seriesYValues(series)) {
        if (index < 4) {
          values[index] = chartNumberText(value);
        }
      }
      return [series.name || "Series", ...values].join("  ");
    });
  if (seriesRows.length > 0) {
    return seriesRows;
  }
  const categories = primaryCategories(chart).slice(0, 4);
  return categories.length > 0 ? [categories.join("  ")] : [];
}

function drawChartDataTable(
  ctx: CanvasRenderingContext2D,
  chart: SpreadsheetRenderChart,
  rect: XlsxCellRect | undefined
): void {
  const table = chart.dataTable;
  if (!table || !rect || rect.width <= 0 || rect.height <= 0) {
    return;
  }

  const shape = dataTableShape(table);
  const fill = shapeFillStyle(ctx, shape, "#ffffff", rect);
  const line = shapeLineStyle(shape, "#aab4c0");
  const rows = chartDataTableRows(chart);

  ctx.save();
  drawWithChartEffects(ctx, table.drawingMl, () => {
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
    if (
      table.showOutline !== false &&
      applyChartLineStyle(ctx, line, "#aab4c0")
    ) {
      ctx.strokeRect(
        rect.x + 0.5,
        rect.y + 0.5,
        rect.width - 1,
        rect.height - 1
      );
    }
    if (applyChartLineStyle(ctx, line, "#aab4c0", 0.75)) {
      if (table.showHorizontalBorder) {
        const rowHeight = rect.height / Math.max(1, rows.length);
        ctx.beginPath();
        for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
          const y = rect.y + rowHeight * rowIndex;
          ctx.moveTo(rect.x, y);
          ctx.lineTo(rect.x + rect.width, y);
        }
        ctx.stroke();
      }
      if (table.showVerticalBorder && rows.length > 0) {
        const columnCount = Math.max(
          2,
          Math.min(5, (primaryCategories(chart).length || 3) + 1)
        );
        const columnWidth = rect.width / columnCount;
        ctx.beginPath();
        for (let columnIndex = 1; columnIndex < columnCount; columnIndex += 1) {
          const x = rect.x + columnWidth * columnIndex;
          ctx.moveTo(x, rect.y);
          ctx.lineTo(x, rect.y + rect.height);
        }
        ctx.stroke();
      }
    }
  });

  ctx.fillStyle = TEXT_COLOR;
  ctx.font = "9px Arial, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const rowHeight = rect.height / Math.max(1, rows.length);
  rows.forEach((row, index) => {
    ctx.fillText(
      chartShortLabelText(row),
      rect.x + 4,
      rect.y + rowHeight * index + rowHeight / 2
    );
  });
  ctx.restore();
}

function clipPlotArea(ctx: CanvasRenderingContext2D, area: PlotArea): void {
  ctx.beginPath();
  ctx.rect(area.left, area.top, area.width, area.height);
  ctx.clip();
}

export function drawChart(
  ctx: CanvasRenderingContext2D,
  chart: SpreadsheetRenderChart,
  rect: XlsxCellRect
): void {
  const frame = drawFrame(ctx, chart, rect);
  const area = frame.plotArea;
  const { min, max } = valueRange(chart);
  const horizontalAxis = horizontalAxisForChart(chart);
  const verticalAxis = verticalAxisForChart(chart);
  const reverseCategoryAxis = axisReversed(horizontalAxis);
  const reverseValueAxis = axisReversed(verticalAxis);
  const logBase = axisLogBase(verticalAxis);
  const baselineValue = valueAxisCrossingValue(verticalAxis, min, max, logBase);
  const connectBlanks = chart.displayBlanksAs === "span";
  const axisXRange = chartXValueRange(chart);
  const xLogBase = axisLogBase(horizontalAxis);
  const count = pointCount(chart);
  const axisX = valueAxisX(
    area,
    horizontalAxis,
    verticalAxis,
    count,
    reverseCategoryAxis,
    axisXRange,
    xLogBase
  );

  const categoryArea = categoryPlotArea(chart, area);

  ctx.save();
  clipPlotArea(ctx, area);
  for (const plot of chart.plots) {
    const xRange = xValueRange(chart, plot);
    switch (plot.chartType) {
      case "area":
        drawAreaPlot(
          ctx,
          categoryArea,
          plot,
          min,
          max,
          count,
          reverseValueAxis,
          logBase,
          reverseCategoryAxis,
          baselineValue,
          connectBlanks
        );
        break;
      case "bar":
        drawBarPlot(
          ctx,
          area,
          plot,
          min,
          max,
          count,
          reverseValueAxis,
          logBase,
          reverseCategoryAxis,
          baselineValue
        );
        break;
      case "bubble":
        drawBubblePlot(
          ctx,
          area,
          plot,
          min,
          max,
          reverseValueAxis,
          logBase,
          xRange.min,
          xRange.max,
          reverseCategoryAxis,
          xLogBase
        );
        break;
      case "doughnut":
        drawPiePlot(ctx, area, plot, true);
        break;
      case "line":
        drawLinePlot(
          ctx,
          categoryArea,
          plot,
          min,
          max,
          count,
          reverseValueAxis,
          logBase,
          reverseCategoryAxis,
          connectBlanks
        );
        break;
      case "pie":
        drawPiePlot(ctx, area, plot, false);
        break;
      case "scatter":
        drawScatterPlot(
          ctx,
          area,
          plot,
          min,
          max,
          reverseValueAxis,
          logBase,
          xRange.min,
          xRange.max,
          reverseCategoryAxis,
          xLogBase
        );
        break;
    }
  }
  ctx.restore();
  drawAxisLines(
    ctx,
    chart,
    area,
    min,
    max,
    reverseValueAxis,
    logBase,
    baselineValue,
    axisX
  );
  drawAxisTickLabels(
    ctx,
    chart,
    area,
    min,
    max,
    reverseValueAxis,
    logBase,
    reverseCategoryAxis,
    axisX
  );
  drawAxisTitles(ctx, chart, rect, area, true);
  drawChartDataTable(ctx, chart, frame.dataTableRect);
  drawChartTitle(ctx, chart, rect);
  drawLegend(
    ctx,
    chart,
    frame.legendRect ?? {
      height: 22,
      width: Math.max(1, rect.width - 18),
      x: rect.x + 9,
      y: rect.y + rect.height - 25
    }
  );
}
