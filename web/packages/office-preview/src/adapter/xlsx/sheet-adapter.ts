import type {
  SpreadsheetRenderCell,
  SpreadsheetRenderCellDataBar,
  SpreadsheetRenderCellDataValidation,
  SpreadsheetRenderCellLink,
  SpreadsheetRenderColumn,
  SpreadsheetRenderFreezePane,
  SpreadsheetRenderMerge,
  SpreadsheetRenderRow,
  SpreadsheetRenderSheet
} from "@dokod/office-render/xlsx/model";
import { numberFromString, truthyOoxml } from "../shared/ooxml-units";
import { cellKey, pointFromCellRef, rangeFromRef } from "./cell-ref";
import { displayTextFromCell } from "./cell-text";
import { applyComputedConditionalFormats } from "./conditional-format-adapter";
import { adaptAutoFilter, adaptTables } from "./decoration-adapter";
import {
  adaptXlsxObjects,
  type XlsxObjectAdapterOptions
} from "./object-adapter";
import type {
  OoxmlXlsxCell,
  OoxmlXlsxColumn,
  OoxmlXlsxConditionalColorScale,
  OoxmlXlsxConditionalDataBar,
  OoxmlXlsxDataValidation,
  OoxmlXlsxDifferentialFormat,
  OoxmlXlsxHyperlink,
  OoxmlXlsxRow,
  OoxmlXlsxSheet
} from "./ooxml-xlsx-types";
import { adaptXlsxSparklines } from "./sparkline-adapter";
import {
  cellStyleFromOoxml,
  colorFromXlsx,
  firstColor,
  mergeCellStyles,
  pointsToPx,
  richTextRunsFromCell,
  spreadsheetColumnWidthToPx
} from "./style-adapter";
import { styledEmptyCells } from "./styled-empty-cell-adapter";
import {
  cellStyleFromWorkbookStyleIndex,
  type XlsxWorkbookStyleTables
} from "./workbook-style-adapter";

const DEFAULT_COLUMN_WIDTH_PX = 64;
const DEFAULT_ROW_HEIGHT_PX = 20;
const MIN_VISIBLE_COLUMNS = 12;
const MIN_VISIBLE_ROWS = 24;

interface ValueBounds {
  max: number;
  min: number;
}

export interface XlsxSheetAdapterContext extends XlsxObjectAdapterOptions {
  date1904?: boolean;
  differentialFormats?: OoxmlXlsxDifferentialFormat[];
  styleTables?: XlsxWorkbookStyleTables;
}

function clampedFraction(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function stripSheetName(ref: string | undefined): string | undefined {
  if (!ref) {
    return undefined;
  }
  const bangIndex = ref.lastIndexOf("!");
  return bangIndex >= 0 ? ref.slice(bangIndex + 1) : ref;
}

function rangeFromLooseRef(ref: string | undefined) {
  return rangeFromRef(stripSheetName(ref)?.replace(/\$/gu, ""));
}

function rangesFromSqref(sqref: string | undefined) {
  return (
    sqref?.split(/\s+/u).flatMap((ref) => {
      const range = rangeFromLooseRef(ref);
      return range ? [range] : [];
    }) ?? []
  );
}

function rangeContainsPoint(
  range: { col: number; colSpan: number; row: number; rowSpan: number },
  point: { col: number; row: number }
): boolean {
  return (
    point.row >= range.row &&
    point.row < range.row + range.rowSpan &&
    point.col >= range.col &&
    point.col < range.col + range.colSpan
  );
}

function rowIndex(row: OoxmlXlsxRow, fallbackIndex: number): number {
  const parsed = numberFromString(row.index);
  return parsed === undefined
    ? fallbackIndex
    : Math.max(0, Math.round(parsed) - 1);
}

function columnSpanFromDefinition(
  column: OoxmlXlsxColumn
): { max: number; min: number } | undefined {
  const min = numberFromString(column.min);
  const max = numberFromString(column.max);
  if (min === undefined || max === undefined) {
    return undefined;
  }

  return {
    max: Math.max(0, Math.round(max) - 1),
    min: Math.max(0, Math.round(min) - 1)
  };
}

function dimensionsFromSheet(
  sheet: OoxmlXlsxSheet,
  cells: SpreadsheetRenderCell[],
  merges: SpreadsheetRenderMerge[]
): { colCount: number; rowCount: number } {
  const dimension = rangeFromRef(sheet.dimension?.ref);
  const dimensionRows = dimension ? dimension.row + dimension.rowSpan : 0;
  const dimensionColumns = dimension ? dimension.col + dimension.colSpan : 0;
  const cellRows = cells.reduce(
    (max, cell) => Math.max(max, cell.row + (cell.rowSpan ?? 1)),
    0
  );
  const cellColumns = cells.reduce(
    (max, cell) => Math.max(max, cell.col + (cell.colSpan ?? 1)),
    0
  );
  const mergeRows = merges.reduce(
    (max, merge) => Math.max(max, merge.row + merge.rowSpan),
    0
  );
  const mergeColumns = merges.reduce(
    (max, merge) => Math.max(max, merge.col + merge.colSpan),
    0
  );
  const drawingRows = (sheet.drawingObjects ?? []).reduce((max, object) => {
    const fromRow = numberFromString(object.fromRow);
    const toRow = numberFromString(object.toRow);
    return Math.max(
      max,
      fromRow === undefined ? 0 : fromRow + 1,
      toRow === undefined ? 0 : toRow + 1
    );
  }, 0);
  const drawingColumns = (sheet.drawingObjects ?? []).reduce((max, object) => {
    const fromCol = numberFromString(object.fromCol);
    const toCol = numberFromString(object.toCol);
    return Math.max(
      max,
      fromCol === undefined ? 0 : fromCol + 1,
      toCol === undefined ? 0 : toCol + 1
    );
  }, 0);

  return {
    colCount: Math.max(
      MIN_VISIBLE_COLUMNS,
      dimensionColumns,
      cellColumns,
      mergeColumns,
      drawingColumns
    ),
    rowCount: Math.max(
      MIN_VISIBLE_ROWS,
      dimensionRows,
      cellRows,
      mergeRows,
      drawingRows
    )
  };
}

function linkFromOoxml(
  link: OoxmlXlsxHyperlink | undefined,
  point: { col: number; row: number }
): SpreadsheetRenderCellLink | undefined {
  return link
    ? {
        display: link.display || undefined,
        id: link.relationshipId || `link-${point.row}-${point.col}`,
        location: link.location || undefined,
        ref: link.ref,
        target: link.target || undefined,
        tooltip: link.tooltip || undefined
      }
    : undefined;
}

function dataValidationFromOoxml(
  dataValidation: OoxmlXlsxDataValidation,
  ruleId: string
): SpreadsheetRenderCellDataValidation {
  return {
    result: true,
    rule: {
      allowBlank: dataValidation.allowBlank,
      error: dataValidation.error,
      errorStyle: dataValidation.errorStyle,
      formula1: dataValidation.formula1,
      formula2: dataValidation.formula2,
      prompt: dataValidation.prompt,
      showDropDown: dataValidation.showDropDown,
      showErrorMessage: dataValidation.showErrorMessage,
      showInputMessage: dataValidation.showInputMessage,
      title: dataValidation.promptTitle || dataValidation.errorTitle,
      type: dataValidation.type
    },
    ruleId
  };
}

function colorFromDataBar(dataBar: OoxmlXlsxConditionalDataBar): string {
  return (
    firstColor(dataBar.color?.themeTintedRgb, dataBar.color?.rgb) ?? "#638ec6"
  );
}

function hexToRgb(
  color: string
): { blue: number; green: number; red: number } | undefined {
  const match = /^#?([0-9a-f]{6})$/iu.exec(color);
  if (!match?.[1]) {
    return undefined;
  }

  return {
    blue: Number.parseInt(match[1].slice(4, 6), 16),
    green: Number.parseInt(match[1].slice(2, 4), 16),
    red: Number.parseInt(match[1].slice(0, 2), 16)
  };
}

function rgbToHex(color: { blue: number; green: number; red: number }): string {
  const channel = (value: number) =>
    Math.round(Math.min(255, Math.max(0, value)))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${channel(color.red)}${channel(color.green)}${channel(color.blue)}`;
}

function interpolateColor(
  fromColor: string,
  toColor: string,
  fraction: number
): string | undefined {
  const from = hexToRgb(fromColor);
  const to = hexToRgb(toColor);
  if (!from || !to) {
    return undefined;
  }

  const clamped = clampedFraction(fraction);
  return rgbToHex({
    blue: from.blue + (to.blue - from.blue) * clamped,
    green: from.green + (to.green - from.green) * clamped,
    red: from.red + (to.red - from.red) * clamped
  });
}

function cfvoValue(
  cfvo: { type?: string; value?: string } | undefined,
  { max, min }: ValueBounds,
  fallback: number
): number {
  switch (cfvo?.type) {
    case "min":
      return min;
    case "max":
      return max;
    case "num":
      return numberFromString(cfvo.value) ?? fallback;
    case "percent": {
      const percent = numberFromString(cfvo.value);
      return percent === undefined
        ? fallback
        : min + (max - min) * (percent / 100);
    }
    default:
      return fallback;
  }
}

function colorScaleEntries(
  colorScale: OoxmlXlsxConditionalColorScale,
  bounds: ValueBounds
): Array<{ color: string; value: number }> {
  return (colorScale.valueObjects ?? [])
    .map((cfvo, index) => {
      const source = colorScale.colors?.[index];
      const color = firstColor(source?.themeTintedRgb, source?.rgb);
      return color
        ? {
            color,
            value: cfvoValue(
              cfvo,
              bounds,
              index === 0 ? bounds.min : bounds.max
            )
          }
        : undefined;
    })
    .filter(
      (entry): entry is { color: string; value: number } =>
        entry !== undefined && Number.isFinite(entry.value)
    )
    .sort((a, b) => a.value - b.value);
}

function colorScaleColorForValue(
  entries: ReturnType<typeof colorScaleEntries>,
  value: number
): string | undefined {
  if (entries.length < 2) {
    return undefined;
  }
  if (value <= entries[0]!.value) {
    return entries[0]!.color;
  }
  const lastEntry = entries[entries.length - 1]!;
  if (value >= lastEntry.value) {
    return lastEntry.color;
  }

  for (let index = 1; index < entries.length; index += 1) {
    const lower = entries[index - 1]!;
    const upper = entries[index]!;
    if (value > upper.value) {
      continue;
    }
    if (lower.value === upper.value) {
      return upper.color;
    }
    return interpolateColor(
      lower.color,
      upper.color,
      (value - lower.value) / (upper.value - lower.value)
    );
  }

  return lastEntry.color;
}

function dataBarForValue(
  dataBar: OoxmlXlsxConditionalDataBar,
  ruleId: string,
  value: number,
  bounds: ValueBounds
): SpreadsheetRenderCellDataBar | undefined {
  const firstCfvo = dataBar.valueObjects?.[0];
  const secondCfvo = dataBar.valueObjects?.[1];
  let lower = cfvoValue(firstCfvo, bounds, bounds.min);
  let upper = cfvoValue(secondCfvo, bounds, bounds.max);
  if (!Number.isFinite(lower) || !Number.isFinite(upper) || lower === upper) {
    return undefined;
  }
  if (lower > upper) {
    [lower, upper] = [upper, lower];
  }

  const minLength = clampedFraction(
    (numberFromString(dataBar.minLength) ?? 10) / 100
  );
  const maxLength = clampedFraction(
    (numberFromString(dataBar.maxLength) ?? 90) / 100
  );
  const span = upper - lower;
  const positiveColor = colorFromDataBar(dataBar);
  const negativeColor = positiveColor;
  const hideData = dataBar.showValue === "0" || dataBar.showValue === "false";
  if (upper <= 0) {
    const rawLength = clampedFraction(
      (Math.min(0, Math.max(lower, value)) - upper) / (lower - upper)
    );
    return {
      direction: -1,
      hideData,
      length: minLength + rawLength * (maxLength - minLength),
      negativeColor,
      positiveColor,
      ruleId,
      zeroPoint: 1
    };
  }
  if (lower >= 0) {
    const rawLength = clampedFraction(
      (Math.min(upper, Math.max(0, value)) - lower) / span
    );
    return {
      direction: 1,
      hideData,
      length: minLength + rawLength * (maxLength - minLength),
      negativeColor,
      positiveColor,
      ruleId,
      zeroPoint: 0
    };
  }

  const zeroPoint = clampedFraction(Math.abs(lower) / span);
  if (value < 0) {
    const rawLength = clampedFraction(
      Math.abs(Math.max(lower, value) / lower) * zeroPoint
    );
    return {
      direction: -1,
      hideData,
      length: minLength + rawLength * (maxLength - minLength),
      negativeColor,
      positiveColor,
      ruleId,
      zeroPoint
    };
  }
  const rawLength = clampedFraction(
    (Math.min(upper, value) / upper) * (1 - zeroPoint)
  );
  return {
    direction: 1,
    hideData,
    length: minLength + rawLength * (maxLength - minLength),
    negativeColor,
    positiveColor,
    ruleId,
    zeroPoint
  };
}

function adaptCell(
  cell: OoxmlXlsxCell,
  fallbackRow: number,
  fallbackColumn: number,
  options: {
    date1904: boolean;
    dataBar?: SpreadsheetRenderCellDataBar;
    dataValidation?: SpreadsheetRenderCellDataValidation;
    hasComment: boolean;
    hyperlink?: OoxmlXlsxHyperlink;
    merge?: SpreadsheetRenderMerge;
  }
): SpreadsheetRenderCell | null {
  const point = pointFromCellRef(cell.ref) ?? {
    col: fallbackColumn,
    row: fallbackRow
  };
  const displayText = displayTextFromCell(cell, options.date1904);

  return {
    col: point.col,
    colSpan: options.merge?.colSpan,
    commentIds: options.hasComment
      ? [`comment-${point.row}-${point.col}`]
      : undefined,
    clipboardText: displayText,
    dataBar: options.dataBar,
    dataValidation: options.dataValidation,
    formattedText: displayText,
    formula: cell.formula || undefined,
    id: cell.ref || `${point.row}:${point.col}`,
    link: linkFromOoxml(options.hyperlink, point),
    richText: richTextRunsFromCell(cell),
    row: point.row,
    rowSpan: options.merge?.rowSpan,
    style: cellStyleFromOoxml(cell)
  };
}

function adaptMerges(sheet: OoxmlXlsxSheet): SpreadsheetRenderMerge[] {
  return (sheet.merges ?? []).flatMap((merge) => {
    const range = rangeFromRef(merge.ref);
    if (!range || (range.colSpan === 1 && range.rowSpan === 1)) {
      return [];
    }

    return [
      {
        col: range.col,
        colSpan: range.colSpan,
        ref: merge.ref ?? "",
        row: range.row,
        rowSpan: range.rowSpan
      }
    ];
  });
}

function mergeByOrigin(
  merges: SpreadsheetRenderMerge[]
): Map<string, SpreadsheetRenderMerge> {
  const map = new Map<string, SpreadsheetRenderMerge>();
  for (const merge of merges) {
    map.set(cellKey(merge.row, merge.col), merge);
  }

  return map;
}

function hyperlinksByKey(
  sheet: OoxmlXlsxSheet
): Map<string, OoxmlXlsxHyperlink> {
  const map = new Map<string, OoxmlXlsxHyperlink>();
  const points = [...sourceCellsByKey(sheet.rows ?? []).keys()].map((key) => {
    const [row, col] = key.split(":").map(Number);
    return { col: col!, key, row: row! };
  });
  for (const hyperlink of sheet.hyperlinkRefs ?? []) {
    for (const range of rangesFromSqref(hyperlink.ref)) {
      if (range.rowSpan === 1 && range.colSpan === 1) {
        map.set(cellKey(range.row, range.col), hyperlink);
        continue;
      }
      for (const point of points) {
        if (rangeContainsPoint(range, point)) {
          map.set(point.key, hyperlink);
        }
      }
    }
  }
  return map;
}

function commentedCellKeys(sheet: OoxmlXlsxSheet): Set<string> {
  return new Set(
    (sheet.comments ?? []).flatMap((comment) => {
      const range = rangeFromLooseRef(comment.ref);
      return range ? [cellKey(range.row, range.col)] : [];
    })
  );
}

interface DataValidationEntry {
  dataValidation: SpreadsheetRenderCellDataValidation;
  ranges: ReturnType<typeof rangesFromSqref>;
}

function dataValidationEntries(sheet: OoxmlXlsxSheet): DataValidationEntry[] {
  return (sheet.dataValidationRules ?? []).map((dataValidation, index) => ({
    dataValidation: dataValidationFromOoxml(
      dataValidation,
      `dv-${sheet.id ?? ""}-${index}`
    ),
    ranges: rangesFromSqref(dataValidation.sqref)
  }));
}

function sourceCellValue(cell: OoxmlXlsxCell): number | undefined {
  return (
    numberFromString(cell.value) ??
    numberFromString(cell.displayText) ??
    numberFromString(cell.formattedText)
  );
}

function sourceCellsByKey(rows: OoxmlXlsxRow[]): Map<string, OoxmlXlsxCell> {
  const map = new Map<string, OoxmlXlsxCell>();
  rows.forEach((row, rowFallbackIndex) => {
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

function numericCellsInRanges(
  sourceCells: Map<string, OoxmlXlsxCell>,
  ranges: ReturnType<typeof rangesFromSqref>
): { bounds: ValueBounds; cells: Array<{ key: string; value: number }> } {
  const bounds = { max: -Infinity, min: Infinity };
  const cells: Array<{ key: string; value: number }> = [];
  for (const [key, cell] of sourceCells) {
    const [rowText, colText] = key.split(":");
    const row = Number(rowText);
    const col = Number(colText);
    const value = sourceCellValue(cell);
    if (
      value !== undefined &&
      ranges.some((range) => rangeContainsPoint(range, { col, row }))
    ) {
      bounds.max = Math.max(bounds.max, value);
      bounds.min = Math.min(bounds.min, value);
      cells.push({ key, value });
    }
  }
  return { bounds, cells };
}

function conditionalRules(sheet: OoxmlXlsxSheet) {
  return (sheet.conditionalFormattingRules ?? []).flatMap(({ rules, sqref }) => {
    const ranges = rangesFromSqref(sqref);
    return (rules ?? []).map((rule) => ({ ranges, rule }));
  });
}

function dataBarsByKey(
  sheet: OoxmlXlsxSheet
): Map<string, SpreadsheetRenderCellDataBar> {
  const map = new Map<string, SpreadsheetRenderCellDataBar>();
  const sourceCells = sourceCellsByKey(sheet.rows ?? []);
  conditionalRules(sheet).forEach(({ ranges, rule }, index) => {
    if (!rule.dataBarSummary) {
      return;
    }
    const { bounds, cells } = numericCellsInRanges(sourceCells, ranges);
    for (const { key, value } of cells) {
      const dataBar = dataBarForValue(
        rule.dataBarSummary,
        `data-bar-${sheet.id ?? ""}-${index}`,
        value,
        bounds
      );
      if (dataBar) {
        map.set(key, dataBar);
      }
    }
  });
  return map;
}

function conditionalColorScaleBackgroundsByKey(
  sheet: OoxmlXlsxSheet
): Map<string, string> {
  const map = new Map<string, string>();
  const sourceCells = sourceCellsByKey(sheet.rows ?? []);
  for (const { ranges, rule } of conditionalRules(sheet)) {
    if (!rule.colorScaleSummary) {
      continue;
    }
    const { bounds, cells } = numericCellsInRanges(sourceCells, ranges);
    const entries = colorScaleEntries(rule.colorScaleSummary, bounds);
    for (const { key, value } of cells) {
      const color = colorScaleColorForValue(entries, value);
      if (color) {
        map.set(key, color);
      }
    }
  }
  return map;
}

function applyConditionalColorScales(
  cells: SpreadsheetRenderCell[],
  sheet: OoxmlXlsxSheet
): SpreadsheetRenderCell[] {
  const backgroundByKey = conditionalColorScaleBackgroundsByKey(sheet);
  if (backgroundByKey.size === 0) {
    return cells;
  }

  return cells.map((cell) => {
    const backgroundColor = backgroundByKey.get(cellKey(cell.row, cell.col));
    return backgroundColor
      ? {
          ...cell,
          style: {
            ...cell.style,
            backgroundColor
          }
        }
      : cell;
  });
}

function isCoveredByMerge(
  point: { col: number; row: number },
  merges: SpreadsheetRenderMerge[]
): boolean {
  return merges.some(
    (merge) =>
      (point.row !== merge.row || point.col !== merge.col) &&
      point.row >= merge.row &&
      point.row < merge.row + merge.rowSpan &&
      point.col >= merge.col &&
      point.col < merge.col + merge.colSpan
  );
}

function adaptCells(
  sheet: OoxmlXlsxSheet,
  merges: SpreadsheetRenderMerge[],
  date1904: boolean
): SpreadsheetRenderCell[] {
  const mergeOrigins = mergeByOrigin(merges);
  const commentedCells = commentedCellKeys(sheet);
  const dataBarByKey = dataBarsByKey(sheet);
  const dataValidations = dataValidationEntries(sheet);
  const hyperlinkByKey = hyperlinksByKey(sheet);
  const cells: SpreadsheetRenderCell[] = [];

  (sheet.rows ?? []).forEach((row, rowFallbackIndex) => {
    const resolvedRowIndex = rowIndex(row, rowFallbackIndex);
    (row.cells ?? []).forEach((cell, colFallbackIndex) => {
      const point = pointFromCellRef(cell.ref) ?? {
        col: colFallbackIndex,
        row: resolvedRowIndex
      };
      if (isCoveredByMerge(point, merges)) {
        return;
      }
      const key = cellKey(point.row, point.col);
      const adapted = adaptCell(cell, resolvedRowIndex, colFallbackIndex, {
        date1904,
        dataBar: dataBarByKey.get(key),
        dataValidation: dataValidations.find(({ ranges }) =>
          ranges.some((range) => rangeContainsPoint(range, point))
        )?.dataValidation,
        hasComment: commentedCells.has(key),
        hyperlink: hyperlinkByKey.get(key),
        merge: mergeOrigins.get(key)
      });
      if (adapted) {
        cells.push(adapted);
      }
    });
  });

  return cells;
}

function adaptRows(
  rows: OoxmlXlsxRow[],
  rowCount: number,
  defaultRowHeightPx: number,
  styleTables: XlsxWorkbookStyleTables = {}
): SpreadsheetRenderRow[] {
  const rowByIndex = new Map<number, OoxmlXlsxRow>();
  rows.forEach((row, fallbackIndex) => {
    rowByIndex.set(rowIndex(row, fallbackIndex), row);
  });

  const renderedRows: SpreadsheetRenderRow[] = [];
  let yPx = 0;
  for (let index = 0; index < rowCount; index += 1) {
    const row = rowByIndex.get(index);
    const hidden = truthyOoxml(row?.hidden) ?? false;
    const heightPx = hidden
      ? 0
      : (pointsToPx(row?.height) ?? defaultRowHeightPx);
    renderedRows.push({
      customHeight: truthyOoxml(row?.customHeight) ?? false,
      hidden,
      index,
      outlineLevel: numberFromString(row?.outlineLevel),
      style: cellStyleFromWorkbookStyleIndex(row?.styleIndex, styleTables),
      yPx,
      heightPx
    });
    yPx += heightPx;
  }

  return renderedRows;
}

function adaptColumns(
  columns: OoxmlXlsxColumn[],
  colCount: number,
  defaultColumnWidthPx: number,
  styleTables: XlsxWorkbookStyleTables = {}
): SpreadsheetRenderColumn[] {
  const columnByIndex = new Map<number, OoxmlXlsxColumn>();
  for (const column of columns) {
    const span = columnSpanFromDefinition(column);
    if (!span) {
      continue;
    }
    for (let index = span.min; index <= span.max; index += 1) {
      columnByIndex.set(index, column);
    }
  }

  const renderedColumns: SpreadsheetRenderColumn[] = [];
  let xPx = 0;
  for (let index = 0; index < colCount; index += 1) {
    const column = columnByIndex.get(index);
    const hidden = truthyOoxml(column?.hidden) ?? false;
    const widthPx = hidden
      ? 0
      : (spreadsheetColumnWidthToPx(column?.width) ?? defaultColumnWidthPx);
    renderedColumns.push({
      customWidth:
        truthyOoxml(column?.customWidth) || column?.width !== undefined,
      hidden,
      index,
      outlineLevel: numberFromString(column?.outlineLevel),
      style: cellStyleFromWorkbookStyleIndex(column?.styleIndex, styleTables),
      widthPx,
      xPx
    });
    xPx += widthPx;
  }

  return renderedColumns;
}

function applyDimensionStyles(
  cells: SpreadsheetRenderCell[],
  rows: SpreadsheetRenderRow[],
  columns: SpreadsheetRenderColumn[]
): SpreadsheetRenderCell[] {
  return cells.map((cell) => {
    const rowStyle = rows[cell.row]?.style;
    const columnStyle = columns[cell.col]?.style;
    if (!rowStyle && !columnStyle) {
      return cell;
    }

    return {
      ...cell,
      style: mergeCellStyles(
        mergeCellStyles(columnStyle ?? {}, rowStyle ?? {}),
        cell.style
      )
    };
  });
}

function freezePaneFromSheet(
  sheet: OoxmlXlsxSheet
): SpreadsheetRenderFreezePane | undefined {
  const pane = sheet.sheetViewSummaries?.[0]?.pane;
  if (!pane || pane.state !== "frozen") {
    return undefined;
  }

  return {
    colCount: Math.max(0, Math.round(numberFromString(pane.xSplit) ?? 0)),
    rowCount: Math.max(0, Math.round(numberFromString(pane.ySplit) ?? 0)),
    topLeftCell: pane.topLeftCell || undefined
  };
}

function cellMapFromCells(
  cells: SpreadsheetRenderCell[]
): Record<string, SpreadsheetRenderCell> {
  const map: Record<string, SpreadsheetRenderCell> = {};
  for (const cell of cells) {
    map[cellKey(cell.row, cell.col)] = cell;
  }

  return map;
}

export function adaptXlsxSheet(
  sheet: OoxmlXlsxSheet,
  index: number,
  context: XlsxSheetAdapterContext = {}
): SpreadsheetRenderSheet {
  const merges = adaptMerges(sheet);
  const cells = applyComputedConditionalFormats(
    applyConditionalColorScales(
      adaptCells(sheet, merges, context.date1904 ?? false),
      sheet
    ),
    sheet.computedConditionalFormats ?? [],
    context.differentialFormats ?? []
  );
  const { colCount, rowCount } = dimensionsFromSheet(sheet, cells, merges);
  const defaultColumnWidthPx =
    spreadsheetColumnWidthToPx(sheet.defaultColWidth) ??
    DEFAULT_COLUMN_WIDTH_PX;
  const defaultRowHeightPx =
    pointsToPx(sheet.defaultRowHeight) ?? DEFAULT_ROW_HEIGHT_PX;
  const sheetView = sheet.sheetViewSummaries?.[0];
  const rows = adaptRows(
    sheet.rows ?? [],
    rowCount,
    defaultRowHeightPx,
    context.styleTables
  );
  const columns = adaptColumns(
    sheet.columnDefinitions ?? [],
    colCount,
    defaultColumnWidthPx,
    context.styleTables
  );
  const styledCells = applyDimensionStyles(cells, rows, columns);
  const allCells = [
    ...styledEmptyCells(rows, columns, styledCells),
    ...styledCells
  ];
  const cellMap = cellMapFromCells(allCells);

  return {
    autoFilter: adaptAutoFilter(sheet.autoFilterSummary),
    cellMap,
    cells: allCells,
    columnCount: colCount,
    columns,
    defaultColumnWidthPx,
    defaultRowHeightPx,
    freeze: freezePaneFromSheet(sheet),
    id: sheet.id || `sheet-${index + 1}`,
    merges,
    name: sheet.name || `Sheet ${index + 1}`,
    objects: adaptXlsxObjects(sheet.drawingObjects ?? [], context),
    rowCount,
    rows,
    showGridLines: truthyOoxml(sheetView?.showGridLines) ?? true,
    showHeaders: truthyOoxml(sheetView?.showRowColHeaders) ?? true,
    sparklines: adaptXlsxSparklines(sheet.sparklineGroups ?? [], cellMap),
    tabColor:
      colorFromXlsx(sheet.sheetTabColorThemeTintedRgb) ??
      colorFromXlsx(sheet.sheetTabColorRgb),
    tables: adaptTables(sheet.tableDefinitions ?? [])
  };
}
