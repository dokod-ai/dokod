import type {
  SpreadsheetRenderChart,
  SpreadsheetRenderChartAxis,
  SpreadsheetRenderChartCachedPoint,
  SpreadsheetRenderChartDataLabelPoint,
  SpreadsheetRenderChartDataLabels,
  SpreadsheetRenderChartDataTable,
  SpreadsheetRenderChartErrorBar,
  SpreadsheetRenderChartLegend,
  SpreadsheetRenderChartLegendEntry,
  SpreadsheetRenderChartManualLayout,
  SpreadsheetRenderChartMarker,
  SpreadsheetRenderChartPlot,
  SpreadsheetRenderChartSeries,
  SpreadsheetRenderChartShapeContainer,
  SpreadsheetRenderChartShapeFormatting,
  SpreadsheetRenderChartText,
  SpreadsheetRenderChartTextRun,
  SpreadsheetRenderChartTrendline,
  SpreadsheetRenderChartUpDownBars,
  SpreadsheetRenderChartValue,
  SpreadsheetRenderChartView3D,
  SpreadsheetRenderChartWall
} from "@dokod/office-render/xlsx/model";
import { dateText } from "@dokod/office-render/date-text";
import {
  drawingMlColorValue,
  drawingMlRenderMetadata,
  drawingMlResolvedColorRgb,
  drawingMlResolvedShapeFill,
  drawingMlResolvedShapeLine
} from "../shared/drawingml";
import { numberFromString, truthyOoxml } from "../shared/ooxml-units";
import { cellKey, pointFromCellRef, rangeFromRef } from "./cell-ref";
import { displayTextFromCell, usesDate1904 } from "./cell-text";
import type {
  OoxmlXlsxCell,
  OoxmlXlsxChartAxis,
  OoxmlXlsxChartCachedPoint,
  OoxmlXlsxChartDataLabelPoint,
  OoxmlXlsxChartDataLabels,
  OoxmlXlsxChartDataTable,
  OoxmlXlsxChartLegendEntry,
  OoxmlXlsxChartPlot,
  OoxmlXlsxChartSeries,
  OoxmlXlsxChartShape,
  OoxmlXlsxChartShapeContainer,
  OoxmlXlsxChartSummary,
  OoxmlXlsxChartText,
  OoxmlXlsxChartUpDownBars,
  OoxmlXlsxChartView3D,
  OoxmlXlsxChartWall,
  OoxmlXlsxRichTextRun,
  OoxmlXlsxRow,
  OoxmlXlsxSheet,
  OoxmlXlsxWorkbook
} from "./ooxml-xlsx-types";
import { colorFromXlsx } from "./style-adapter";

const DEFAULT_SERIES_COLORS = [
  "#4f81bd",
  "#c0504d",
  "#9bbb59",
  "#8064a2",
  "#4bacc6"
];

interface ChartAdapterContext {
  categoryAxisFormat?: string;
  date1904: boolean;
  workbook?: OoxmlXlsxWorkbook;
}

interface ParsedSheetRangeRef {
  rangeRef: string;
  sheetName?: string;
}

function layoutMode(value: string | undefined): "edge" | "factor" | undefined {
  switch (value) {
    case "edge":
      return "edge";
    case "factor":
      return "factor";
    default:
      return undefined;
  }
}

function layoutTarget(
  value: string | undefined
): "inner" | "outer" | undefined {
  switch (value) {
    case "inner":
      return "inner";
    case "outer":
      return "outer";
    default:
      return undefined;
  }
}

function manualLayoutFromFields(fields: {
  height?: string;
  heightMode?: string;
  target?: string;
  width?: string;
  widthMode?: string;
  x?: string;
  xMode?: string;
  y?: string;
  yMode?: string;
}): SpreadsheetRenderChartManualLayout | undefined {
  const layout: SpreadsheetRenderChartManualLayout = {
    height: numberFromString(fields.height),
    heightMode: layoutMode(fields.heightMode),
    target: layoutTarget(fields.target),
    width: numberFromString(fields.width),
    widthMode: layoutMode(fields.widthMode),
    x: numberFromString(fields.x),
    xMode: layoutMode(fields.xMode),
    y: numberFromString(fields.y),
    yMode: layoutMode(fields.yMode)
  };

  return Object.values(layout).some((value) => value !== undefined)
    ? layout
    : undefined;
}

function legendPosition(
  value: string | undefined
): SpreadsheetRenderChartLegend["position"] {
  switch (value) {
    case "b":
      return "bottom";
    case "l":
      return "left";
    case "r":
      return "right";
    case "t":
      return "top";
    case "tr":
      return "topRight";
    default:
      return undefined;
  }
}

function chartTextRunFromOoxml(
  run: OoxmlXlsxRichTextRun
): SpreadsheetRenderChartTextRun {
  return {
    bold: run.bold || undefined,
    colorRgb: run.colorRgb || undefined,
    colorTheme: run.colorTheme || undefined,
    colorThemeTintedRgb: run.colorThemeTintedRgb || undefined,
    colorTint: run.colorTint || undefined,
    fillType: run.fillType || undefined,
    fontName: run.fontName || undefined,
    fontSize: run.fontSize || undefined,
    italic: run.italic || undefined,
    properties: run.properties,
    raw: run.raw,
    source: run.source,
    strike: run.strike || undefined,
    text: run.text || undefined,
    underline: run.underline || undefined,
    vertAlign: run.vertAlign || undefined
  };
}

function chartTextFromOoxml(
  text: OoxmlXlsxChartText | null | undefined
): SpreadsheetRenderChartText | undefined {
  if (!text) {
    return undefined;
  }

  const chartText: SpreadsheetRenderChartText = {
    bodyProperties: text.bodyProperties,
    defaultRun: text.defaultRun
      ? chartTextRunFromOoxml(text.defaultRun)
      : undefined,
    defaultRunProperties: text.defaultRunProperties,
    raw: text.raw,
    richText: text.richText,
    runs: text.runs?.map(chartTextRunFromOoxml),
    source: text.source,
    text: text.text || undefined,
    textProperties: text.textProperties
  };

  return Object.values(chartText).some((value) => value !== undefined)
    ? chartText
    : undefined;
}

function chartCachedPointFromOoxml(
  point: OoxmlXlsxChartCachedPoint
): SpreadsheetRenderChartCachedPoint {
  return {
    index: point.index || undefined,
    raw: point.raw,
    source: point.source,
    value: point.value ?? undefined
  };
}

function chartCachedPointsFromOoxml(
  points: OoxmlXlsxChartCachedPoint[] | undefined
): SpreadsheetRenderChartCachedPoint[] | undefined {
  return points?.map(chartCachedPointFromOoxml);
}

function adaptChartAxis(
  axis: OoxmlXlsxChartAxis,
  context: ChartAdapterContext
): SpreadsheetRenderChartAxis {
  return {
    axisId: axis.axisId || undefined,
    axisKind: axis.axisKind || undefined,
    axisLine: chartShapeFormatting(axis.axisShape, context.workbook),
    axisPosition: axis.axisPosition || undefined,
    crossingAxisId: axis.crossingAxisId || undefined,
    crosses: axis.crosses || undefined,
    crossesAt: axis.crossesAt || undefined,
    delete: truthyOoxml(axis.delete),
    majorGridLine: chartShapeFormatting(axis.majorGridShape, context.workbook),
    majorGridLines: truthyOoxml(axis.majorGridLines),
    majorTickMark: axis.majorTickMark || undefined,
    majorUnit: axis.majorUnit || undefined,
    minorGridLine: chartShapeFormatting(axis.minorGridShape, context.workbook),
    minorGridLines: truthyOoxml(axis.minorGridLines),
    minorTickMark: axis.minorTickMark || undefined,
    minorUnit: axis.minorUnit || undefined,
    numberFormatCode: axis.numberFormatCode || undefined,
    numberFormatLinkedToSource: axis.numberFormatLinkedToSource || undefined,
    raw: axis.raw,
    scalingLogBase: axis.scalingLogBase || undefined,
    scalingMaximum: axis.scalingMaximum || undefined,
    scalingMinimum: axis.scalingMinimum || undefined,
    scalingOrientation: axis.scalingOrientation || undefined,
    tickLabelPosition: axis.tickLabelPosition || undefined,
    tickLabelSkip: axis.tickLabelSkip || undefined,
    tickMarkSkip: axis.tickMarkSkip || undefined,
    title: axis.title || undefined,
    source: axis.source,
    textProperties: chartTextFromOoxml(axis.textProperties),
    titleText: chartTextFromOoxml(axis.titleText),
    titleOverlay: truthyOoxml(axis.titleOverlay)
  };
}

function chartShapeFillColor(
  shape: OoxmlXlsxChartShape | null | undefined,
  workbook: OoxmlXlsxWorkbook | undefined
): string | undefined {
  return (
    colorFromXlsx(shape?.fillColorRgb) ??
    colorFromXlsx(
      drawingMlResolvedColorRgb(
        drawingMlResolvedShapeFill(
          shape ?? undefined,
          workbook?.themeFormatScheme
        )?.color,
        workbook?.themeColorScheme
      ) ??
        drawingMlColorValue(
          drawingMlResolvedShapeFill(
            shape ?? undefined,
            workbook?.themeFormatScheme
          )?.color
        )
    )
  );
}

function chartShapeLineColor(
  shape: OoxmlXlsxChartShape | null | undefined,
  workbook: OoxmlXlsxWorkbook | undefined
): string | undefined {
  return (
    colorFromXlsx(shape?.lineColorRgb) ??
    colorFromXlsx(
      drawingMlResolvedColorRgb(
        drawingMlResolvedShapeLine(
          shape ?? undefined,
          workbook?.themeFormatScheme
        )?.fill?.color,
        workbook?.themeColorScheme
      ) ??
        drawingMlColorValue(
          drawingMlResolvedShapeLine(
            shape ?? undefined,
            workbook?.themeFormatScheme
          )?.fill?.color
        )
    )
  );
}

function chartShapeFormatting(
  shape: OoxmlXlsxChartShape | null | undefined,
  workbook: OoxmlXlsxWorkbook | undefined
): SpreadsheetRenderChartShapeFormatting | undefined {
  if (!shape) {
    return undefined;
  }

  const drawingMl = drawingMlRenderMetadata(shape, workbook);
  const formatting: SpreadsheetRenderChartShapeFormatting = {
    backgroundColor: chartShapeFillColor(shape, workbook),
    borderColor: chartShapeLineColor(shape, workbook),
    drawingMl,
    fillType: shape.fillType || undefined,
    lineAlignment: shape.lineAlignment || undefined,
    lineCap: shape.lineCap || undefined,
    lineCompound: shape.lineCompound || undefined,
    lineDash: shape.lineDash || undefined,
    lineFillType: shape.lineFillType || undefined,
    lineWidth: shape.lineWidth || undefined,
    raw: shape.raw,
    shadowAlignment: shape.shadowAlignment || undefined,
    shadowBlurRadius: shape.shadowBlurRadius || undefined,
    shadowColorAlpha: shape.shadowColorAlpha || undefined,
    shadowColorPreset: shape.shadowColorPreset || undefined,
    shadowColorRgb: shape.shadowColorRgb || undefined,
    shadowColorScheme: shape.shadowColorScheme || undefined,
    shadowDirection: shape.shadowDirection || undefined,
    shadowDistance: shape.shadowDistance || undefined,
    shadowRotationWithShape: shape.shadowRotationWithShape || undefined,
    source: drawingMl?.source ?? shape.source
  };

  return Object.values(formatting).some((value) => value !== undefined)
    ? formatting
    : undefined;
}

function chartDataLabelPointFromOoxml(
  point: OoxmlXlsxChartDataLabelPoint
): SpreadsheetRenderChartDataLabelPoint {
  return {
    delete: truthyOoxml(point.delete),
    index: point.index || undefined,
    layout: manualLayoutFromFields({
      height: point.layoutHeight,
      heightMode: point.layoutHeightMode,
      target: point.layoutTarget,
      width: point.layoutWidth,
      widthMode: point.layoutWidthMode,
      x: point.layoutX,
      xMode: point.layoutXMode,
      y: point.layoutY,
      yMode: point.layoutYMode
    }),
    numberFormatCode: point.numberFormatCode || undefined,
    numberFormatLinkedToSource: point.numberFormatLinkedToSource || undefined,
    position: point.position || undefined,
    raw: point.raw,
    separator: point.separator || undefined,
    showBubbleSize: truthyOoxml(point.showBubbleSize),
    showCategoryName: truthyOoxml(point.showCategoryName),
    showLegendKey: truthyOoxml(point.showLegendKey),
    showPercent: truthyOoxml(point.showPercent),
    showSeriesName: truthyOoxml(point.showSeriesName),
    showValue: truthyOoxml(point.showValue),
    source: point.source,
    text: point.text?.text || undefined,
    textDetails: chartTextFromOoxml(point.text),
    textProperties: chartTextFromOoxml(point.textProperties)
  };
}

function chartDataLabelsFromOoxml(
  dataLabels: OoxmlXlsxChartDataLabels | null | undefined
): SpreadsheetRenderChartDataLabels | undefined {
  if (!dataLabels) {
    return undefined;
  }

  return {
    numberFormatCode: dataLabels.numberFormatCode || undefined,
    numberFormatLinkedToSource:
      dataLabels.numberFormatLinkedToSource || undefined,
    points: dataLabels.points?.map(chartDataLabelPointFromOoxml),
    position: dataLabels.position || undefined,
    raw: dataLabels.raw,
    separator: dataLabels.separator || undefined,
    showBubbleSize: truthyOoxml(dataLabels.showBubbleSize),
    showCategoryName: truthyOoxml(dataLabels.showCategoryName),
    showLegendKey: truthyOoxml(dataLabels.showLegendKey),
    showPercent: truthyOoxml(dataLabels.showPercent),
    showSeriesName: truthyOoxml(dataLabels.showSeriesName),
    showValue: truthyOoxml(dataLabels.showValue),
    source: dataLabels.source,
    text: dataLabels.textProperties?.text || undefined,
    textProperties: chartTextFromOoxml(dataLabels.textProperties)
  };
}

function seriesShape(
  series: OoxmlXlsxChartSeries
): OoxmlXlsxChartShape | undefined {
  if (
    !series.fillColorRgb &&
    !series.fillColorScheme &&
    !series.fillType &&
    !series.lineAlignment &&
    !series.lineCap &&
    !series.lineColorRgb &&
    !series.lineColorScheme &&
    !series.lineCompound &&
    !series.lineDash &&
    !series.lineFillType &&
    !series.lineWidth
  ) {
    return series.shape ?? undefined;
  }

  return {
    fillColorRgb: series.fillColorRgb,
    fillColorScheme: series.fillColorScheme,
    fillType: series.fillType,
    lineAlignment: series.lineAlignment,
    lineCap: series.lineCap,
    lineColorRgb: series.lineColorRgb,
    lineColorScheme: series.lineColorScheme,
    lineCompound: series.lineCompound,
    lineDash: series.lineDash,
    lineFillType: series.lineFillType,
    lineWidth: series.lineWidth
  };
}

function markerShape(
  series: OoxmlXlsxChartSeries
): OoxmlXlsxChartShape | undefined {
  if (
    !series.markerFillColorRgb &&
    !series.markerFillColorScheme &&
    !series.markerFillType &&
    !series.markerLineAlignment &&
    !series.markerLineCap &&
    !series.markerLineColorRgb &&
    !series.markerLineColorScheme &&
    !series.markerLineCompound &&
    !series.markerLineDash &&
    !series.markerLineFillType &&
    !series.markerLineWidth
  ) {
    return undefined;
  }

  return {
    fillColorRgb: series.markerFillColorRgb,
    fillColorScheme: series.markerFillColorScheme,
    fillType: series.markerFillType,
    lineAlignment: series.markerLineAlignment,
    lineCap: series.markerLineCap,
    lineColorRgb: series.markerLineColorRgb,
    lineColorScheme: series.markerLineColorScheme,
    lineCompound: series.markerLineCompound,
    lineDash: series.markerLineDash,
    lineFillType: series.markerLineFillType,
    lineWidth: series.markerLineWidth
  };
}

function markerFromOoxml(
  series: OoxmlXlsxChartSeries,
  workbook: OoxmlXlsxWorkbook | undefined
): SpreadsheetRenderChartMarker | undefined {
  const marker: SpreadsheetRenderChartMarker = {
    shape: chartShapeFormatting(markerShape(series), workbook),
    size: series.markerSize || undefined,
    symbol: series.markerSymbol || undefined
  };

  return Object.values(marker).some((value) => value !== undefined)
    ? marker
    : undefined;
}

function trendlineFromOoxml(
  series: OoxmlXlsxChartSeries,
  workbook: OoxmlXlsxWorkbook | undefined
): SpreadsheetRenderChartTrendline | undefined {
  const trendline: SpreadsheetRenderChartTrendline = {
    backward: series.trendlineBackward || undefined,
    displayEquation: truthyOoxml(series.trendlineDisplayEquation),
    displayRSquared: truthyOoxml(series.trendlineDisplayRSquared),
    forward: series.trendlineForward || undefined,
    intercept: series.trendlineIntercept || undefined,
    name: series.trendlineName || undefined,
    order: series.trendlineOrder || undefined,
    period: series.trendlinePeriod || undefined,
    shape: chartShapeFormatting(series.trendlineShape, workbook),
    type: series.trendlineType || undefined
  };

  return Object.values(trendline).some((value) => value !== undefined)
    ? trendline
    : undefined;
}

function errorBarFromOoxml(
  series: OoxmlXlsxChartSeries,
  workbook: OoxmlXlsxWorkbook | undefined
): SpreadsheetRenderChartErrorBar | undefined {
  const errorBar: SpreadsheetRenderChartErrorBar = {
    direction: series.errorBarDirection || undefined,
    noEndCap: truthyOoxml(series.errorBarNoEndCap),
    shape: chartShapeFormatting(series.errorBarShape, workbook),
    type: series.errorBarType || undefined,
    value: series.errorBarValue || undefined,
    valueType: series.errorBarValueType || undefined
  };

  return Object.values(errorBar).some((value) => value !== undefined)
    ? errorBar
    : undefined;
}

function chartShapeContainerFromOoxml(
  container: OoxmlXlsxChartShapeContainer | null | undefined,
  workbook: OoxmlXlsxWorkbook | undefined
): SpreadsheetRenderChartShapeContainer | undefined {
  if (!container) {
    return undefined;
  }

  return {
    shape: chartShapeFormatting(container.shape, workbook),
    raw: container.raw,
    source: container.source
  };
}

function upDownBarsFromOoxml(
  upDownBars: OoxmlXlsxChartUpDownBars | null | undefined,
  workbook: OoxmlXlsxWorkbook | undefined
): SpreadsheetRenderChartUpDownBars | undefined {
  if (!upDownBars) {
    return undefined;
  }

  return {
    downBars: chartShapeContainerFromOoxml(upDownBars.downBars, workbook),
    gapWidth: upDownBars.gapWidth || undefined,
    raw: upDownBars.raw,
    source: upDownBars.source,
    upBars: chartShapeContainerFromOoxml(upDownBars.upBars, workbook)
  };
}

function legendEntryFromOoxml(
  entry: OoxmlXlsxChartLegendEntry
): SpreadsheetRenderChartLegendEntry {
  return {
    delete: truthyOoxml(entry.delete),
    index: entry.index || undefined,
    raw: entry.raw,
    source: entry.source,
    text: entry.textProperties?.text || undefined
  };
}

function view3DFromOoxml(
  view3D: OoxmlXlsxChartView3D | null | undefined
): SpreadsheetRenderChartView3D | undefined {
  if (!view3D) {
    return undefined;
  }

  return {
    depthPercent: view3D.depthPercent || undefined,
    heightPercent: view3D.heightPercent || undefined,
    perspective: view3D.perspective || undefined,
    raw: view3D.raw,
    rightAngleAxes: truthyOoxml(view3D.rightAngleAxes),
    rotationX: view3D.rotationX || undefined,
    rotationY: view3D.rotationY || undefined,
    source: view3D.source
  };
}

function wallFromOoxml(
  wall: OoxmlXlsxChartWall | null | undefined,
  workbook: OoxmlXlsxWorkbook | undefined
): SpreadsheetRenderChartWall | undefined {
  if (!wall) {
    return undefined;
  }

  return {
    raw: wall.raw,
    shape: chartShapeFormatting(wall.shape, workbook),
    source: wall.source,
    thickness: wall.thickness || undefined
  };
}

function adaptChartDataTable(
  dataTable: OoxmlXlsxChartDataTable | null | undefined,
  workbook: OoxmlXlsxWorkbook | undefined
): SpreadsheetRenderChartDataTable | undefined {
  if (!dataTable) {
    return undefined;
  }

  return {
    ...chartShapeFormatting(dataTable.shape, workbook),
    raw: dataTable.raw,
    showHorizontalBorder: truthyOoxml(dataTable.showHorizontalBorder),
    showKeys: truthyOoxml(dataTable.showKeys),
    showOutline: truthyOoxml(dataTable.showOutline),
    showVerticalBorder: truthyOoxml(dataTable.showVerticalBorder),
    source: dataTable.source,
    text: dataTable.textProperties?.text || undefined,
    textProperties: chartTextFromOoxml(dataTable.textProperties)
  };
}

function numberFromPoint(point: OoxmlXlsxChartCachedPoint): number | undefined {
  const parsed = Number(point.value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function valuesFromPoints(
  points: OoxmlXlsxChartCachedPoint[] | undefined
): SpreadsheetRenderChartValue[] {
  return (points ?? []).flatMap((point) => {
    const value = numberFromPoint(point);
    return value === undefined ? [] : [{ index: Number(point.index), value }];
  });
}

function labelsByIndex(labels: { index: number; label: string }[]): string[] {
  const slots: string[] = [];
  for (const { index, label } of labels) {
    slots[index] = label;
  }
  return Array.from(slots, (label) => label ?? "");
}

function labelsFromPoints(
  points: OoxmlXlsxChartCachedPoint[] | undefined
): string[] {
  return labelsByIndex(
    (points ?? []).map((point) => ({
      index: Number(point.index),
      label: point.value ?? ""
    }))
  );
}

function numberFromCell(cell: OoxmlXlsxCell): number | undefined {
  return (
    numberFromString(cell.value) ??
    numberFromString(cell.displayText) ??
    numberFromString(cell.formattedText)
  );
}

function rowIndex(row: OoxmlXlsxRow, fallbackIndex: number): number {
  const parsed = numberFromString(row.index);
  return parsed === undefined
    ? fallbackIndex
    : Math.max(0, Math.round(parsed) - 1);
}

function parseSheetRangeRef(
  ref: string | undefined
): ParsedSheetRangeRef | undefined {
  if (!ref?.trim()) {
    return undefined;
  }

  const trimmed = ref.trim();
  const separatorIndex = trimmed.lastIndexOf("!");
  const rawSheetName =
    separatorIndex >= 0 ? trimmed.slice(0, separatorIndex) : undefined;
  const rawRangeRef =
    separatorIndex >= 0 ? trimmed.slice(separatorIndex + 1) : trimmed;
  const rangeRef = rawRangeRef.replace(/\$/g, "");
  if (!rangeFromRef(rangeRef)) {
    return undefined;
  }

  const sheetName =
    rawSheetName?.startsWith("'") && rawSheetName.endsWith("'")
      ? rawSheetName.slice(1, -1).replace(/''/g, "'")
      : rawSheetName;

  return { rangeRef, sheetName };
}

function sheetForRef(
  context: ChartAdapterContext,
  parsedRef: ParsedSheetRangeRef
): OoxmlXlsxSheet | undefined {
  const sheets = context.workbook?.sheets ?? [];
  if (parsedRef.sheetName) {
    return sheets.find((sheet) => sheet.name === parsedRef.sheetName);
  }

  return sheets[0];
}

function cellMapFromSheet(sheet: OoxmlXlsxSheet): Map<string, OoxmlXlsxCell> {
  const map = new Map<string, OoxmlXlsxCell>();
  (sheet.rows ?? []).forEach((row, rowFallbackIndex) => {
    const resolvedRowIndex = rowIndex(row, rowFallbackIndex);
    (row.cells ?? []).forEach((cell, colFallbackIndex) => {
      const point = pointFromCellRef(cell.ref) ?? {
        col: colFallbackIndex,
        row: resolvedRowIndex
      };
      map.set(cellKey(point.row, point.col), cell);
    });
  });

  return map;
}

function cellsFromRange(
  context: ChartAdapterContext,
  ref: string | undefined
): { cell: OoxmlXlsxCell; index: number }[] {
  const parsedRef = parseSheetRangeRef(ref);
  if (!parsedRef) {
    return [];
  }

  const sheet = sheetForRef(context, parsedRef);
  const range = rangeFromRef(parsedRef.rangeRef);
  if (!sheet || !range) {
    return [];
  }

  const cellMap = cellMapFromSheet(sheet);
  const cells: { cell: OoxmlXlsxCell; index: number }[] = [];
  // A two-level label range lists the outer level first, so the inner label wins.
  const vertical = range.rowSpan >= range.colSpan;
  for (let row = range.row; row < range.row + range.rowSpan; row += 1) {
    for (let col = range.col; col < range.col + range.colSpan; col += 1) {
      const cell = cellMap.get(cellKey(row, col));
      if (cell) {
        cells.push({
          cell,
          index: vertical ? row - range.row : col - range.col
        });
      }
    }
  }

  return cells;
}

function categoryLabels(
  series: OoxmlXlsxChartSeries,
  context: ChartAdapterContext
): string[] {
  const { categoryAxisFormat, date1904 } = context;
  const cached = labelsFromPoints(series.categoryValues);
  if (cached.length === 0) {
    return labelsByIndex(
      cellsFromRange(context, series.categoryRef).map(({ cell, index }) => ({
        index,
        label:
          dateText(
            numberFromString(cell.value),
            categoryAxisFormat,
            date1904
          ) ?? displayTextFromCell(cell, date1904)
      }))
    );
  }

  if (cached.every((label) => numberFromString(label) === undefined)) {
    return cached;
  }
  // Some writers save the format "General" for dates, the cells have the real one.
  const cellFormat = cellsFromRange(context, series.categoryRef)[0]?.cell
    .numberFormatCode;
  return cached.map((label) => {
    const serial = numberFromString(label);
    return (
      dateText(serial, categoryAxisFormat, date1904) ??
      dateText(serial, series.categoryFormatCode, date1904) ??
      dateText(serial, cellFormat, date1904) ??
      label
    );
  });
}

function valuesFromRange(
  context: ChartAdapterContext,
  ref: string | undefined
): SpreadsheetRenderChartValue[] {
  return cellsFromRange(context, ref).flatMap(({ cell, index }) => {
    const value = numberFromCell(cell);
    return value === undefined ? [] : [{ index, value }];
  });
}

function chartTypeFromOoxml(
  value: string | undefined
): SpreadsheetRenderChartPlot["chartType"] | undefined {
  switch (value) {
    case "areaChart":
      return "area";
    case "barChart":
      return "bar";
    case "bubbleChart":
      return "bubble";
    case "doughnutChart":
      return "doughnut";
    case "lineChart":
      return "line";
    case "pieChart":
      return "pie";
    case "scatterChart":
      return "scatter";
    default:
      return undefined;
  }
}

function adaptSeries(
  series: OoxmlXlsxChartSeries,
  index: number,
  chartType: SpreadsheetRenderChartPlot["chartType"],
  context: ChartAdapterContext
): SpreadsheetRenderChartSeries {
  const yValues = valuesFromPoints(series.yValues);
  const values = valuesFromPoints(series.values);
  const resolvedYValues =
    yValues.length > 0 ? yValues : valuesFromRange(context, series.yValueRef);
  const resolvedValues =
    values.length > 0 ? values : valuesFromRange(context, series.valueRef);
  const xValues = valuesFromPoints(series.xValues);

  return {
    bubbleSizeFormatCode: series.bubbleSizeFormatCode || undefined,
    bubbleSizePointCount: series.bubbleSizePointCount || undefined,
    bubbleSizeRef: series.bubbleSizeRef || undefined,
    bubbleSizes: chartCachedPointsFromOoxml(series.bubbleSizes),
    categories: categoryLabels(series, context),
    categoryFormatCode: series.categoryFormatCode || undefined,
    categoryPointCount: series.categoryPointCount || undefined,
    categoryPoints: chartCachedPointsFromOoxml(series.categoryValues),
    categoryRef: series.categoryRef || undefined,
    color:
      colorFromXlsx(series.fillColorRgb) ??
      colorFromXlsx(series.lineColorRgb) ??
      DEFAULT_SERIES_COLORS[index % DEFAULT_SERIES_COLORS.length] ??
      "#4f81bd",
    dataLabels: chartDataLabelsFromOoxml(series.dataLabels),
    errorBar: errorBarFromOoxml(series, context.workbook),
    index: series.index || undefined,
    invertIfNegative: truthyOoxml(series.invertIfNegative),
    marker: markerFromOoxml(series, context.workbook),
    name: series.name || undefined,
    order: series.order || undefined,
    raw: series.raw,
    shape: chartShapeFormatting(seriesShape(series), context.workbook),
    shapeProperties: series.shapeProperties,
    smooth: truthyOoxml(series.smooth),
    source: series.source,
    trendline: trendlineFromOoxml(series, context.workbook),
    valueFormatCode: series.valueFormatCode || undefined,
    valuePointCount: series.valuePointCount || undefined,
    valuePoints: chartCachedPointsFromOoxml(series.values),
    valueRef: series.valueRef || undefined,
    values:
      (chartType === "bubble" || chartType === "scatter") &&
      resolvedYValues.length > 0
        ? resolvedYValues
        : resolvedValues,
    xValueFormatCode: series.xValueFormatCode || undefined,
    xValuePointCount: series.xValuePointCount || undefined,
    xValueRef: series.xValueRef || undefined,
    xValues:
      xValues.length > 0 ? xValues : valuesFromRange(context, series.xValueRef),
    xValuePoints: chartCachedPointsFromOoxml(series.xValues),
    yValueFormatCode: series.yValueFormatCode || undefined,
    yValuePointCount: series.yValuePointCount || undefined,
    yValueRef: series.yValueRef || undefined,
    yValues: resolvedYValues,
    yValuePoints: chartCachedPointsFromOoxml(series.yValues)
  };
}

function adaptPlot(
  plot: OoxmlXlsxChartPlot,
  seriesOffset: number,
  context: ChartAdapterContext
): SpreadsheetRenderChartPlot | null {
  const chartType = chartTypeFromOoxml(plot.chartType);
  if (!chartType) {
    return null;
  }

  const series = (plot.series ?? []).map((item, seriesIndex) =>
    adaptSeries(item, seriesOffset + seriesIndex, chartType, context)
  );
  if (series.length === 0) {
    return null;
  }

  return {
    axisIds: plot.axisIds,
    barDirection: plot.barDirection || undefined,
    bubbleScale: plot.bubbleScale || undefined,
    chartType,
    dataLabels: chartDataLabelsFromOoxml(plot.dataLabels),
    dropLines: chartShapeContainerFromOoxml(plot.dropLines, context.workbook),
    firstSliceAngle: plot.firstSliceAngle || undefined,
    gapWidth: plot.gapWidth || undefined,
    grouping: plot.grouping || undefined,
    highLowLines: chartShapeContainerFromOoxml(
      plot.highLowLines,
      context.workbook
    ),
    holeSize: plot.holeSize || undefined,
    overlap: plot.overlap || undefined,
    radarStyle: plot.radarStyle || undefined,
    raw: plot.raw,
    scatterStyle: plot.scatterStyle || undefined,
    series,
    seriesLines: chartShapeContainerFromOoxml(
      plot.seriesLines,
      context.workbook
    ),
    showNegativeBubbles: truthyOoxml(plot.showNegativeBubbles),
    sizeRepresents: plot.sizeRepresents || undefined,
    source: plot.source,
    upDownBars: upDownBarsFromOoxml(plot.upDownBars, context.workbook),
    varyColors: truthyOoxml(plot.varyColors)
  };
}

export function chartMapFromSummaries(
  summaries: OoxmlXlsxChartSummary[],
  workbook?: OoxmlXlsxWorkbook
): Map<string, SpreadsheetRenderChart> {
  const map = new Map<string, SpreadsheetRenderChart>();
  const date1904 = usesDate1904(workbook);

  for (const summary of summaries) {
    if (!summary.partPath) {
      continue;
    }
    const context: ChartAdapterContext = {
      categoryAxisFormat: summary.axes?.find(
        (axis) =>
          (axis.axisKind === "catAx" || axis.axisKind === "dateAx") &&
          !truthyOoxml(axis.numberFormatLinkedToSource)
      )?.numberFormatCode,
      date1904,
      workbook
    };

    let seriesCount = 0;
    const plots = (summary.plots ?? []).flatMap((plot) => {
      const adapted = adaptPlot(plot, seriesCount, context);
      seriesCount += plot.series?.length ?? 0;
      return adapted ? [adapted] : [];
    });
    if (plots.length === 0 && summary.series?.length) {
      const chartType = chartTypeFromOoxml(summary.chartType) ?? "bar";
      plots.push({
        chartType,
        series: summary.series.map((series, index) =>
          adaptSeries(series, index, chartType, context)
        )
      });
    }

    map.set(summary.partPath, {
      axes: summary.axes?.map((axis) => adaptChartAxis(axis, context)),
      axisIds: summary.axisIds,
      autoTitleDeleted: truthyOoxml(summary.autoTitleDeleted),
      backWall: wallFromOoxml(summary.backWall, workbook),
      backgroundColor: chartShapeFillColor(summary.chartAreaShape, workbook),
      barDirection: summary.barDirection || undefined,
      borderColor: chartShapeLineColor(summary.chartAreaShape, workbook),
      chartAreaDrawingMl: drawingMlRenderMetadata(
        summary.chartAreaShape ?? undefined,
        workbook
      ),
      dataTable: adaptChartDataTable(summary.dataTable, workbook),
      date1904,
      displayBlanksAs: summary.displayBlanksAs || undefined,
      externalDataRelationshipId:
        summary.externalDataRelationshipId || undefined,
      firstSliceAngle: summary.firstSliceAngle || undefined,
      floor: wallFromOoxml(summary.floor, workbook),
      gapWidth: summary.gapWidth || undefined,
      grouping: summary.grouping || undefined,
      holeSize: summary.holeSize || undefined,
      kind: "spreadsheet-render-chart",
      legend: {
        layout: manualLayoutFromFields({
          height: summary.legendLayoutHeight,
          heightMode: summary.legendLayoutHeightMode,
          target: summary.legendLayoutTarget,
          width: summary.legendLayoutWidth,
          widthMode: summary.legendLayoutWidthMode,
          x: summary.legendLayoutX,
          xMode: summary.legendLayoutXMode,
          y: summary.legendLayoutY,
          yMode: summary.legendLayoutYMode
        }),
        overlay: truthyOoxml(summary.legendOverlay),
        position: legendPosition(summary.legendPosition),
        text: summary.legendTextProperties?.text || undefined,
        textProperties: chartTextFromOoxml(summary.legendTextProperties)
      },
      legendEntries: summary.legendEntries?.map(legendEntryFromOoxml),
      overlap: summary.overlap || undefined,
      partPath: summary.partPath,
      plotAreaDrawingMl: drawingMlRenderMetadata(
        summary.plotAreaShape ?? undefined,
        workbook
      ),
      plotBackgroundColor: chartShapeFillColor(summary.plotAreaShape, workbook),
      plotDataLabels: chartDataLabelsFromOoxml(summary.plotDataLabels),
      plotLayout: manualLayoutFromFields({
        height: summary.plotLayoutHeight,
        heightMode: summary.plotLayoutHeightMode,
        target: summary.plotLayoutTarget,
        width: summary.plotLayoutWidth,
        widthMode: summary.plotLayoutWidthMode,
        x: summary.plotLayoutX,
        xMode: summary.plotLayoutXMode,
        y: summary.plotLayoutY,
        yMode: summary.plotLayoutYMode
      }),
      plotVisibleOnly: truthyOoxml(summary.plotVisibleOnly),
      plots,
      raw: summary.raw,
      sideWall: wallFromOoxml(summary.sideWall, workbook),
      source: summary.source,
      style: summary.style || undefined,
      title: summary.title || undefined,
      titleText: chartTextFromOoxml(summary.titleText),
      titleOverlay: truthyOoxml(summary.titleOverlay),
      varyColors: truthyOoxml(summary.varyColors),
      view3D: view3DFromOoxml(summary.view3D)
    });
  }

  return map;
}
