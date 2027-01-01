import { Button } from "@dokod/ui-system/components/button";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import {
  type CSSProperties,
  type MouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import type {
  SpreadsheetRenderCell,
  SpreadsheetRenderCellLink,
  SpreadsheetRenderSheet,
  SpreadsheetRenderWorkbook
} from "../model";
import type { XlsxCanvasImages } from "../render/draw-extras";
import {
  createSheetLayout,
  mergedCellRangeForPoint,
  pointToCell,
  rectForCell,
  type XlsxCellRect,
  type XlsxGridPoint,
  type XlsxSheetLayout,
  type XlsxViewportTransform
} from "../render/layout";
import {
  createXlsxPaintSession,
  type XlsxPaintSession
} from "../render/paint-session";
import type {
  XlsxSelectionKind,
  XlsxSelectionRange
} from "../render/render-options";
import { createSpreadsheetViewportAreas } from "../render/viewport-areas";
import { xlsxHyperlinkHref } from "../../shared/hyperlink";
import { useXlsxImages } from "./use-xlsx-images";
import { useScrollableViewport } from "./use-xlsx-viewport";
import {
  columnResizeHit,
  MIN_COLUMN_WIDTH_PX,
  MIN_ROW_HEIGHT_PX,
  type ResizeDrag,
  rowResizeHit,
  type SheetDimensionOverrides,
  scrollOffsetForFreezeTopLeftCell,
  sheetWithViewSizing
} from "./xlsx-view-sizing";

export interface XlsxRendererSelection {
  col: number;
  colSpan: number;
  kind: XlsxSelectionKind;
  row: number;
  rowSpan: number;
  sheetId: string;
  sheetIndex: number;
  sheetName: string;
}

export interface XlsxRendererActiveSheet {
  sheetId: string;
  sheetIndex: number;
  sheetName: string;
}

export interface XlsxRendererGeometry {
  cellRect: (
    cell: Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan">
  ) => XlsxCellRect;
  cellRangeRects: (
    cell: Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan">
  ) => XlsxCellRect[];
  layout: XlsxSheetLayout;
  pointToCell: (point: { x: number; y: number }) => XlsxGridPoint | undefined;
  sheet: SpreadsheetRenderSheet;
  sheetId: string;
  sheetIndex: number;
  sheetName: string;
  viewport: XlsxViewportTransform;
}

export interface XlsxRendererFocusSelection {
  col: number;
  colSpan?: number;
  key: number | string;
  kind?: XlsxSelectionKind;
  row: number;
  rowSpan?: number;
  scrollIntoView?: boolean;
  sheetId?: string;
  sheetIndex?: number;
  sheetName?: string;
}

export interface XlsxRendererProps {
  /** Shown for a workbook without sheets. */
  noSheetsLabel?: string;
  showStatusBar?: boolean;
  focusSelection?: XlsxRendererFocusSelection | null;
  workbook: SpreadsheetRenderWorkbook;
  onActiveSheetChange?: (sheet: XlsxRendererActiveSheet) => void;
  onGeometryChange?: (geometry: XlsxRendererGeometry) => void;
  onSelectionChange?: (selection: XlsxRendererSelection | null) => void;
}

export interface XlsxHyperlinkOverlayItem {
  ariaLabel: string;
  cellId: string;
  href?: string;
  id: string;
  locationTarget?: XlsxHyperlinkLocationTarget;
  newWindow: boolean;
  rect: XlsxCellRect;
  title?: string;
}

export interface XlsxHyperlinkLocationTarget extends XlsxRendererSelection {}

interface XlsxSelectionDrag {
  anchor: XlsxSelectionRange;
  kind: XlsxSelectionKind;
}

const EMPTY_SHEET: SpreadsheetRenderSheet = {
  cellMap: {},
  cells: [],
  columnCount: 0,
  columns: [],
  defaultColumnWidthPx: 120,
  defaultRowHeightPx: 29,
  id: "__empty-xlsx-sheet",
  merges: [],
  name: "",
  objects: [],
  rowCount: 0,
  rows: [],
  showGridLines: true,
  showHeaders: true,
  sparklines: [],
  tables: []
};

const CELL_REF_PATTERN = /^\$?([A-Za-z]+)\$?([1-9][0-9]*)$/u;

export { xlsxHyperlinkHref };

export function xlsxActiveSheetIndex(
  workbook: Pick<SpreadsheetRenderWorkbook, "activeSheetIndex" | "sheets">
): number {
  const maxIndex = Math.max(0, workbook.sheets.length - 1);
  const requestedIndex = Number.isFinite(workbook.activeSheetIndex)
    ? Math.floor(workbook.activeSheetIndex)
    : 0;
  return Math.min(Math.max(0, requestedIndex), maxIndex);
}

export function xlsxActiveSheetStateKey(
  workbook: Pick<SpreadsheetRenderWorkbook, "activeSheetIndex" | "sheets">
): string {
  return `${xlsxActiveSheetIndex(workbook)}:${workbook.sheets.map((sheet) => sheet.id).join("\u0000")}`;
}

function columnLabelToIndex(label: string): number {
  let index = 0;
  for (const char of label.toUpperCase()) {
    index = index * 26 + char.charCodeAt(0) - 64;
  }

  return index - 1;
}

function cellRefToPoint(ref: string): XlsxGridPoint | undefined {
  const match = ref.match(CELL_REF_PATTERN);
  if (!match) {
    return undefined;
  }

  return {
    col: columnLabelToIndex(match[1] ?? ""),
    row: Number(match[2]) - 1
  };
}

function localRefText(ref: string): string {
  const bangIndex = ref.lastIndexOf("!");
  return (bangIndex >= 0 ? ref.slice(bangIndex + 1) : ref).replace(/\$/gu, "");
}

function cellRangeFromRef(
  ref: string
):
  | Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan">
  | undefined {
  const localRef = localRefText(ref);
  const colonIndex = localRef.indexOf(":");
  const startRef = colonIndex >= 0 ? localRef.slice(0, colonIndex) : localRef;
  const endRef = colonIndex >= 0 ? localRef.slice(colonIndex + 1) : startRef;
  const start = cellRefToPoint(startRef);
  const end = cellRefToPoint(endRef);
  if (!start || !end) {
    return undefined;
  }

  const col = Math.min(start.col, end.col);
  const row = Math.min(start.row, end.row);
  return {
    col,
    colSpan: Math.abs(end.col - start.col) + 1,
    row,
    rowSpan: Math.abs(end.row - start.row) + 1
  };
}

function cellRangesFromSqref(
  ref: string | undefined
): Array<Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan">> {
  return (ref ?? "")
    .trim()
    .split(/\s+/u)
    .map(cellRangeFromRef)
    .filter(
      (
        range
      ): range is Pick<
        SpreadsheetRenderCell,
        "col" | "colSpan" | "row" | "rowSpan"
      > => Boolean(range)
    );
}

function splitRangeAtIndex(
  start: number,
  span: number,
  splitIndex: number
): Array<{ start: number; span: number }> {
  const end = start + span;
  if (span <= 0) {
    return [];
  }
  if (splitIndex <= start || splitIndex >= end) {
    return [{ span, start }];
  }

  return [
    { span: splitIndex - start, start },
    { span: end - splitIndex, start: splitIndex }
  ];
}

function splitCellRangeForFreeze(
  layout: XlsxSheetLayout,
  range: Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan">
): Array<Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan">> {
  const colSegments = splitRangeAtIndex(
    range.col,
    range.colSpan ?? 1,
    layout.resolvedSheet.freeze?.colCount ?? 0
  );
  const rowSegments = splitRangeAtIndex(
    range.row,
    range.rowSpan ?? 1,
    layout.resolvedSheet.freeze?.rowCount ?? 0
  );
  return colSegments.flatMap((colSegment) =>
    rowSegments.map((rowSegment) => ({
      col: colSegment.start,
      colSpan: colSegment.span,
      row: rowSegment.start,
      rowSpan: rowSegment.span
    }))
  );
}

function normalizeQuotedSheetName(value: string): string {
  return value
    .trim()
    .replace(/^'/u, "")
    .replace(/'$/u, "")
    .replace(/''/gu, "'");
}

export function xlsxHyperlinkLocationTarget(
  link: SpreadsheetRenderCellLink,
  workbook: Pick<SpreadsheetRenderWorkbook, "sheets">,
  activeSheetIndex: number
): XlsxHyperlinkLocationTarget | undefined {
  const location = link.location?.trim().replace(/^#/u, "");
  if (!location) {
    return undefined;
  }

  const bangIndex = location.lastIndexOf("!");
  const sheetName =
    bangIndex >= 0
      ? normalizeQuotedSheetName(location.slice(0, bangIndex))
      : undefined;
  const ref = (
    bangIndex >= 0 ? location.slice(bangIndex + 1) : location
  ).replace(/\$/gu, "");
  const point = cellRefToPoint(ref);
  if (!point) {
    return undefined;
  }

  const sheetIndex =
    sheetName === undefined
      ? activeSheetIndex
      : workbook.sheets.findIndex(
          (sheet) => sheet.name === sheetName || sheet.id === sheetName
        );
  const sheet = workbook.sheets[sheetIndex];
  if (!sheet || sheetIndex < 0) {
    return undefined;
  }

  return {
    col: point.col,
    colSpan: 1,
    kind: "cell",
    row: point.row,
    rowSpan: 1,
    sheetId: sheet.id,
    sheetIndex,
    sheetName: sheet.name
  };
}

function xlsxHyperlinkTooltip(cell: SpreadsheetRenderCell): string | undefined {
  const link = cell.link;
  const candidate = link?.tooltip ?? link?.target ?? link?.location;
  if (!candidate) return undefined;
  const visibleText = cell.formattedText?.trim();
  if (visibleText && candidate.trim() === visibleText) {
    return undefined;
  }
  return candidate;
}

function xlsxHyperlinkOpensNewWindow(href: string | undefined): boolean {
  return Boolean(
    href &&
    !href.toLowerCase().startsWith("mailto:") &&
    !href.toLowerCase().startsWith("tel:")
  );
}

export function xlsxSheetTabStyle(
  sheet: Pick<SpreadsheetRenderSheet, "tabColor">
): CSSProperties | undefined {
  return sheet.tabColor ? { borderTopColor: sheet.tabColor } : undefined;
}

function xlsxHyperlinkRects(
  layout: XlsxSheetLayout,
  viewport: XlsxViewportTransform,
  link: SpreadsheetRenderCellLink,
  fallbackCell: Pick<
    SpreadsheetRenderCell,
    "col" | "colSpan" | "row" | "rowSpan"
  >
): Array<{ clipRect: XlsxCellRect; rect: XlsxCellRect }> {
  const viewportAreas = createSpreadsheetViewportAreas(layout, viewport);
  const ranges = cellRangesFromSqref(link.ref);
  const rectRanges =
    ranges.length > 0
      ? ranges.flatMap((range) => {
          const explicitSingleCell =
            (range.colSpan ?? 1) === 1 && (range.rowSpan ?? 1) === 1;
          return splitCellRangeForFreeze(
            layout,
            explicitSingleCell ? mergedCellRangeForPoint(layout, range) : range
          );
        })
      : [fallbackCell];
  return rectRanges.map((range) => ({
    clipRect: viewportAreas.paneClipRect(range),
    rect: rectForCell(layout, range, viewport)
  }));
}

function intersectRect(
  rect: XlsxCellRect,
  clipRect: XlsxCellRect
): XlsxCellRect | undefined {
  const left = Math.max(rect.x, clipRect.x);
  const top = Math.max(rect.y, clipRect.y);
  const right = Math.min(rect.x + rect.width, clipRect.x + clipRect.width);
  const bottom = Math.min(rect.y + rect.height, clipRect.y + clipRect.height);
  if (right <= left || bottom <= top) {
    return undefined;
  }

  return {
    height: bottom - top,
    width: right - left,
    x: left,
    y: top
  };
}

export function xlsxHyperlinkOverlayItems(
  layout: XlsxSheetLayout,
  viewport: XlsxViewportTransform,
  workbook?: Pick<SpreadsheetRenderWorkbook, "sheets">,
  activeSheetIndex = 0
): XlsxHyperlinkOverlayItem[] {
  const seen = new Set<string>();
  return layout.resolvedSheet.cells
    .flatMap((cell) => {
      if (!cell.link) {
        return [];
      }

      const href = xlsxHyperlinkHref(cell.link);
      const locationTarget = workbook
        ? xlsxHyperlinkLocationTarget(cell.link, workbook, activeSheetIndex)
        : undefined;
      const ariaLabel =
        cell.link.tooltip ??
        cell.link.display ??
        cell.link.target ??
        cell.link.location ??
        cell.formattedText ??
        "Hyperlink";
      const title = xlsxHyperlinkTooltip(cell);
      return xlsxHyperlinkRects(
        layout,
        viewport,
        cell.link,
        mergedCellRangeForPoint(layout, cell)
      )
        .map(({ clipRect, rect }) => intersectRect(rect, clipRect))
        .filter((rangeRect): rangeRect is XlsxCellRect => Boolean(rangeRect))
        .map((rangeRect) => {
          const id = `${href ?? locationTarget?.sheetId ?? cell.id}:${rangeRect.x}:${rangeRect.y}:${rangeRect.width}:${rangeRect.height}`;
          return {
            ariaLabel,
            cellId: cell.id,
            href,
            id,
            locationTarget,
            newWindow: xlsxHyperlinkOpensNewWindow(href),
            rect: rangeRect,
            title
          };
        });
    })
    .filter((item) => {
      if (seen.has(item.id)) {
        return false;
      }
      seen.add(item.id);
      return true;
    });
}

function spanWidth(
  columns: SpreadsheetRenderSheet["columns"],
  col: number,
  span: number
): number {
  let width = 0;
  for (let index = col; index < col + span; index += 1) {
    width += columns[index]?.widthPx ?? 0;
  }

  return width;
}

function spanHeight(
  rows: SpreadsheetRenderSheet["rows"],
  row: number,
  span: number
): number {
  let height = 0;
  for (let index = row; index < row + span; index += 1) {
    height += rows[index]?.heightPx ?? 0;
  }

  return height;
}

function scrollOffsetForCellPoint(
  layout: XlsxSheetLayout,
  point: XlsxGridPoint
): { left: number; top: number } {
  const frozenWidth = spanWidth(
    layout.resolvedSheet.columns,
    0,
    layout.resolvedSheet.freeze?.colCount ?? 0
  );
  const frozenHeight = spanHeight(
    layout.resolvedSheet.rows,
    0,
    layout.resolvedSheet.freeze?.rowCount ?? 0
  );
  const column = layout.resolvedSheet.columns[point.col];
  const row = layout.resolvedSheet.rows[point.row];

  return {
    left: Math.max(0, (column?.xPx ?? 0) - frozenWidth),
    top: Math.max(0, (row?.yPx ?? 0) - frozenHeight)
  };
}

function cellPointIsVisible(
  layout: XlsxSheetLayout,
  point: XlsxGridPoint,
  viewport: XlsxViewportTransform
): boolean {
  const rect = rectForCell(layout, point, viewport);
  const centerX = rect.x + Math.max(1, rect.width / 2);
  const centerY = rect.y + Math.max(1, rect.height / 2);
  return (
    centerX >= layout.rowHeaderWidthPx &&
    centerY >= layout.columnHeaderHeightPx &&
    centerX <= viewport.viewportWidthPx &&
    centerY <= viewport.viewportHeightPx
  );
}

function sheetDimensionSelection(
  layout: XlsxSheetLayout
): Pick<XlsxSelectionRange, "colSpan" | "rowSpan"> {
  return {
    colSpan: Math.max(1, layout.resolvedSheet.columnCount),
    rowSpan: Math.max(1, layout.resolvedSheet.rowCount)
  };
}

function rawIndexAtOffset<T extends { hidden?: boolean; index: number }>(
  items: T[],
  offset: number,
  itemStart: (item: T) => number,
  itemSize: (item: T) => number
): number | undefined {
  for (const item of items) {
    if (item.hidden) {
      continue;
    }

    const start = itemStart(item);
    if (offset >= start && offset < start + itemSize(item)) {
      return item.index;
    }
  }

  return undefined;
}

function rawColumnFromCanvasX(
  layout: XlsxSheetLayout,
  x: number,
  viewport: XlsxViewportTransform
): number | undefined {
  if (x < layout.rowHeaderWidthPx) {
    return undefined;
  }

  const frozenWidth = spanWidth(
    layout.resolvedSheet.columns,
    0,
    layout.resolvedSheet.freeze?.colCount ?? 0
  );
  const bodyX = x - layout.rowHeaderWidthPx;
  const gridX = bodyX >= frozenWidth ? bodyX + viewport.scrollLeftPx : bodyX;
  return rawIndexAtOffset(
    layout.resolvedSheet.columns,
    gridX,
    (column) => column.xPx,
    (column) => column.widthPx
  );
}

function rawRowFromCanvasY(
  layout: XlsxSheetLayout,
  y: number,
  viewport: XlsxViewportTransform
): number | undefined {
  if (y < layout.columnHeaderHeightPx) {
    return undefined;
  }

  const frozenHeight = spanHeight(
    layout.resolvedSheet.rows,
    0,
    layout.resolvedSheet.freeze?.rowCount ?? 0
  );
  const bodyY = y - layout.columnHeaderHeightPx;
  const gridY = bodyY >= frozenHeight ? bodyY + viewport.scrollTopPx : bodyY;
  return rawIndexAtOffset(
    layout.resolvedSheet.rows,
    gridY,
    (row) => row.yPx,
    (row) => row.heightPx
  );
}

function selectionFromCanvasPoint(
  layout: XlsxSheetLayout,
  x: number,
  y: number,
  viewport: XlsxViewportTransform
): XlsxSelectionRange | undefined {
  const sheetSize = sheetDimensionSelection(layout);
  if (
    layout.resolvedSheet.showHeaders &&
    x < layout.rowHeaderWidthPx &&
    y < layout.columnHeaderHeightPx
  ) {
    return { col: 0, kind: "sheet", row: 0, ...sheetSize };
  }

  if (layout.resolvedSheet.showHeaders && x < layout.rowHeaderWidthPx) {
    const row = rawRowFromCanvasY(layout, y, viewport);
    return row === undefined
      ? undefined
      : { col: 0, colSpan: sheetSize.colSpan, kind: "row", row, rowSpan: 1 };
  }

  if (layout.resolvedSheet.showHeaders && y < layout.columnHeaderHeightPx) {
    const col = rawColumnFromCanvasX(layout, x, viewport);
    return col === undefined
      ? undefined
      : { col, colSpan: 1, kind: "column", row: 0, rowSpan: sheetSize.rowSpan };
  }

  const point = pointToCell(layout, x, y, viewport);
  if (!point) {
    return undefined;
  }

  return {
    ...mergedCellRangeForPoint(layout, point),
    kind: "cell"
  };
}

function dragFocusSelectionFromCanvasPoint(
  layout: XlsxSheetLayout,
  x: number,
  y: number,
  viewport: XlsxViewportTransform,
  kind: XlsxSelectionKind
): XlsxSelectionRange | undefined {
  const sheetSize = sheetDimensionSelection(layout);
  if (kind === "column") {
    const col = rawColumnFromCanvasX(layout, x, viewport);
    return col === undefined
      ? undefined
      : { col, colSpan: 1, kind: "column", row: 0, rowSpan: sheetSize.rowSpan };
  }
  if (kind === "row") {
    const row = rawRowFromCanvasY(layout, y, viewport);
    return row === undefined
      ? undefined
      : { col: 0, colSpan: sheetSize.colSpan, kind: "row", row, rowSpan: 1 };
  }
  return selectionFromCanvasPoint(layout, x, y, viewport);
}

function rangeFromDragAnchor(
  layout: XlsxSheetLayout,
  anchor: XlsxSelectionRange,
  focus: XlsxSelectionRange
): XlsxSelectionRange {
  const sheetSize = sheetDimensionSelection(layout);
  if (anchor.kind === "sheet") {
    return { col: 0, kind: "sheet", row: 0, ...sheetSize };
  }

  if (anchor.kind === "row") {
    const startRow = Math.min(anchor.row, focus.row);
    const endRow = Math.max(
      anchor.row + (anchor.rowSpan ?? 1) - 1,
      focus.row + (focus.rowSpan ?? 1) - 1
    );
    return {
      col: 0,
      colSpan: sheetSize.colSpan,
      kind: "row",
      row: startRow,
      rowSpan: endRow - startRow + 1
    };
  }

  if (anchor.kind === "column") {
    const startCol = Math.min(anchor.col, focus.col);
    const endCol = Math.max(
      anchor.col + (anchor.colSpan ?? 1) - 1,
      focus.col + (focus.colSpan ?? 1) - 1
    );
    return {
      col: startCol,
      colSpan: endCol - startCol + 1,
      kind: "column",
      row: 0,
      rowSpan: sheetSize.rowSpan
    };
  }

  const startCol = Math.min(anchor.col, focus.col);
  const startRow = Math.min(anchor.row, focus.row);
  const endCol = Math.max(
    anchor.col + (anchor.colSpan ?? 1) - 1,
    focus.col + (focus.colSpan ?? 1) - 1
  );
  const endRow = Math.max(
    anchor.row + (anchor.rowSpan ?? 1) - 1,
    focus.row + (focus.rowSpan ?? 1) - 1
  );
  return {
    col: startCol,
    colSpan: endCol - startCol + 1,
    kind: startCol === endCol && startRow === endRow ? "cell" : "range",
    row: startRow,
    rowSpan: endRow - startRow + 1
  };
}

function rendererSelectionFromRange(
  range: XlsxSelectionRange,
  sheet: Pick<SpreadsheetRenderSheet, "id" | "name">,
  sheetIndex: number
): XlsxRendererSelection {
  return {
    col: range.col,
    colSpan: Math.max(1, range.colSpan ?? 1),
    kind:
      range.kind ??
      ((range.colSpan ?? 1) > 1 || (range.rowSpan ?? 1) > 1 ? "range" : "cell"),
    row: range.row,
    rowSpan: Math.max(1, range.rowSpan ?? 1),
    sheetId: sheet.id,
    sheetIndex,
    sheetName: sheet.name
  };
}

function focusSelectionSheetIndex(
  workbook: SpreadsheetRenderWorkbook,
  focusSelection: XlsxRendererFocusSelection
): number {
  const byIdentity = workbook.sheets.findIndex(
    (candidate) =>
      (focusSelection.sheetId !== undefined &&
        candidate.id === focusSelection.sheetId) ||
      (focusSelection.sheetName !== undefined &&
        candidate.name === focusSelection.sheetName)
  );
  if (byIdentity >= 0) {
    return byIdentity;
  }

  if (focusSelection.sheetIndex !== undefined) {
    return xlsxActiveSheetIndex({
      activeSheetIndex: focusSelection.sheetIndex,
      sheets: workbook.sheets
    });
  }

  return xlsxActiveSheetIndex(workbook);
}

function useTextMeasureContext(): CanvasRenderingContext2D | undefined {
  return useMemo(() => {
    if (typeof document === "undefined") {
      return undefined;
    }

    return document.createElement("canvas").getContext("2d") ?? undefined;
  }, []);
}

function resizeCanvasToViewport(
  canvas: HTMLCanvasElement,
  viewport: XlsxViewportTransform
): number {
  const ratio = window.devicePixelRatio || 1;
  const width = Math.max(1, Math.ceil(viewport.viewportWidthPx * ratio));
  const height = Math.max(1, Math.ceil(viewport.viewportHeightPx * ratio));
  // Setting canvas.width/height clears the buffer even when unchanged; skip no-ops.
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  const styleWidth = `${viewport.viewportWidthPx}px`;
  const styleHeight = `${viewport.viewportHeightPx}px`;
  if (canvas.style.width !== styleWidth) {
    canvas.style.width = styleWidth;
  }
  if (canvas.style.height !== styleHeight) {
    canvas.style.height = styleHeight;
  }

  return ratio;
}

function paintXlsxCanvases(options: {
  baseCanvas: HTMLCanvasElement | null;
  deferDecorations?: boolean;
  images: XlsxCanvasImages;
  interactionCanvas: HTMLCanvasElement | null;
  layout: ReturnType<typeof createSheetLayout>;
  mode?: "full" | "scroll";
  selection: XlsxSelectionRange | undefined;
  session: XlsxPaintSession;
  viewport: XlsxViewportTransform;
}): void {
  const {
    baseCanvas,
    deferDecorations = false,
    images,
    interactionCanvas,
    layout,
    mode = "full",
    selection,
    session,
    viewport
  } = options;
  if (!baseCanvas || !interactionCanvas) {
    return;
  }

  const ratio = resizeCanvasToViewport(baseCanvas, viewport);
  resizeCanvasToViewport(interactionCanvas, viewport);
  const baseContext = baseCanvas.getContext("2d");
  const interactionContext = interactionCanvas.getContext("2d");
  if (!baseContext || !interactionContext) {
    return;
  }

  baseContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  interactionContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  session.paint(
    baseContext,
    interactionContext,
    { deferDecorations, images, layout, selection, viewport },
    mode
  );
}

export function XlsxRenderer({
  noSheetsLabel = "No sheets",
  showStatusBar = true,
  focusSelection,
  workbook,
  onActiveSheetChange,
  onGeometryChange,
  onSelectionChange
}: XlsxRendererProps) {
  const initialSheetIndex = xlsxActiveSheetIndex(workbook);
  const [activeSheetStateIndex, setActiveSheetIndex] =
    useState(initialSheetIndex);
  const activeSheetStateKey = xlsxActiveSheetStateKey(workbook);
  const activeSheetIndex = xlsxActiveSheetIndex({
    activeSheetIndex: activeSheetStateIndex,
    sheets: workbook.sheets
  });
  const [selection, setSelection] = useState<XlsxSelectionRange | undefined>({
    col: 0,
    kind: "cell",
    row: 0
  });
  const [columnWidthsBySheet, setColumnWidthsBySheet] =
    useState<SheetDimensionOverrides>({});
  const [rowHeightsBySheet, setRowHeightsBySheet] =
    useState<SheetDimensionOverrides>({});
  const [resizeDrag, setResizeDrag] = useState<ResizeDrag | undefined>();
  const [selectionDrag, setSelectionDrag] = useState<
    XlsxSelectionDrag | undefined
  >();
  const [resizeCursor, setResizeCursor] = useState<
    "col-resize" | "default" | "row-resize"
  >("default");
  const suppressClickRef = useRef(false);
  const lastActiveSheetStateKeyRef = useRef(activeSheetStateKey);
  const lastAppliedTopLeftCellKeyRef = useRef<string | undefined>(undefined);
  const lastAppliedFocusSelectionKeyRef = useRef<
    XlsxRendererFocusSelection["key"] | undefined
  >(undefined);
  const pendingHyperlinkTargetRef = useRef<
    XlsxHyperlinkLocationTarget | undefined
  >(undefined);
  const rendererRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const interactionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintSessionRef = useRef<XlsxPaintSession>(createXlsxPaintSession());
  const textMeasureContext = useTextMeasureContext();
  const activeSheet = workbook.sheets[activeSheetIndex] ?? workbook.sheets[0];
  const sheet = activeSheet ?? EMPTY_SHEET;
  const viewSheet = useMemo(
    () =>
      sheetWithViewSizing(sheet, {
        columnWidths: columnWidthsBySheet[sheet.id],
        rowHeights: rowHeightsBySheet[sheet.id],
        textMeasureContext
      }),
    [columnWidthsBySheet, rowHeightsBySheet, sheet, textMeasureContext]
  );
  const images = useXlsxImages(sheet);
  const paintModelRef = useRef({
    images,
    layout: undefined as ReturnType<typeof createSheetLayout> | undefined,
    selection,
    viewportHeightPx: 0,
    viewportWidthPx: 0
  });

  const paintForScrollOffset = useCallback(
    (
      offset: { left: number; top: number },
      deferDecorations: boolean
    ): void => {
      const model = paintModelRef.current;
      if (!model.layout) {
        return;
      }
      paintXlsxCanvases({
        baseCanvas: baseCanvasRef.current,
        deferDecorations,
        images: model.images,
        interactionCanvas: interactionCanvasRef.current,
        layout: model.layout,
        mode: "scroll",
        selection: model.selection,
        session: paintSessionRef.current,
        viewport: {
          scrollLeftPx: offset.left,
          scrollTopPx: offset.top,
          viewportHeightPx: model.viewportHeightPx,
          viewportWidthPx: model.viewportWidthPx
        }
      });
    },
    []
  );

  const {
    scrollOffset,
    scrollOffsetRef,
    viewportRef: scrollRef,
    viewportSize
  } = useScrollableViewport(
    (offset) => paintForScrollOffset(offset, true),
    (offset) => paintForScrollOffset(offset, false)
  );

  const layout = useMemo(
    () =>
      createSheetLayout(viewSheet, {
        minHeightPx: viewportSize.height,
        minWidthPx: viewportSize.width
      }),
    [viewSheet, viewportSize.height, viewportSize.width]
  );
  const liveViewport = useMemo<XlsxViewportTransform>(
    () => ({
      scrollLeftPx: scrollOffsetRef.current.left,
      scrollTopPx: scrollOffsetRef.current.top,
      viewportHeightPx: viewportSize.height,
      viewportWidthPx: viewportSize.width
    }),
    [
      scrollOffset.left,
      scrollOffset.top,
      scrollOffsetRef,
      viewportSize.height,
      viewportSize.width
    ]
  );
  // Settled scroll offset drives React-owned overlays/geometry; live ref drives paint + hit testing.
  const viewport = useMemo<XlsxViewportTransform>(
    () => ({
      scrollLeftPx: scrollOffset.left,
      scrollTopPx: scrollOffset.top,
      viewportHeightPx: viewportSize.height,
      viewportWidthPx: viewportSize.width
    }),
    [
      scrollOffset.left,
      scrollOffset.top,
      viewportSize.height,
      viewportSize.width
    ]
  );
  paintModelRef.current = {
    images,
    layout,
    selection,
    viewportHeightPx: viewportSize.height,
    viewportWidthPx: viewportSize.width
  };

  useEffect(() => {
    paintXlsxCanvases({
      baseCanvas: baseCanvasRef.current,
      images,
      interactionCanvas: interactionCanvasRef.current,
      layout,
      mode: "full",
      selection,
      session: paintSessionRef.current,
      viewport: liveViewport
    });
  }, [images, layout, liveViewport, selection]);

  const hyperlinkOverlays = useMemo(
    () =>
      xlsxHyperlinkOverlayItems(layout, viewport, workbook, activeSheetIndex),
    [activeSheetIndex, layout, viewport, workbook]
  );
  const geometry = useMemo<XlsxRendererGeometry>(
    () => ({
      cellRect: (cell) => rectForCell(layout, cell, viewport),
      cellRangeRects: (cell) =>
        splitCellRangeForFreeze(layout, cell).map((range) =>
          rectForCell(layout, range, viewport)
        ),
      layout,
      pointToCell: (point) => pointToCell(layout, point.x, point.y, viewport),
      sheet: viewSheet,
      sheetId: sheet.id,
      sheetIndex: activeSheetIndex,
      sheetName: sheet.name,
      viewport
    }),
    [activeSheetIndex, layout, sheet.id, sheet.name, viewSheet, viewport]
  );

  useEffect(() => {
    onGeometryChange?.(geometry);
  }, [geometry, onGeometryChange]);

  useEffect(() => {
    if (
      !focusSelection ||
      lastAppliedFocusSelectionKeyRef.current === focusSelection.key
    ) {
      return;
    }

    const targetSheetIndex = focusSelectionSheetIndex(workbook, focusSelection);
    if (targetSheetIndex !== activeSheetIndex) {
      setActiveSheetIndex(targetSheetIndex);
      return;
    }

    lastAppliedFocusSelectionKeyRef.current = focusSelection.key;
    const point: XlsxSelectionRange = {
      col: focusSelection.col,
      colSpan: Math.max(1, focusSelection.colSpan ?? 1),
      kind:
        focusSelection.kind ??
        ((focusSelection.colSpan ?? 1) > 1 || (focusSelection.rowSpan ?? 1) > 1
          ? "range"
          : "cell"),
      row: focusSelection.row,
      rowSpan: Math.max(1, focusSelection.rowSpan ?? 1)
    };
    setSelection(point);

    const element = scrollRef.current;
    if (
      !element ||
      focusSelection.scrollIntoView === false ||
      cellPointIsVisible(layout, point, viewport)
    ) {
      return;
    }

    const offset = scrollOffsetForCellPoint(layout, point);
    element.scrollTo({ left: offset.left, top: offset.top });
  }, [activeSheetIndex, focusSelection, layout, scrollRef, viewport, workbook]);

  useEffect(() => {
    if (lastActiveSheetStateKeyRef.current === activeSheetStateKey) {
      return;
    }

    lastActiveSheetStateKeyRef.current = activeSheetStateKey;
    setActiveSheetIndex(xlsxActiveSheetIndex(workbook));
    setSelection({ col: 0, kind: "cell", row: 0 });
  }, [activeSheetStateKey, workbook]);

  useEffect(() => {
    const topLeftCellKey = `${sheet.id}:${sheet.freeze?.colCount ?? 0}:${sheet.freeze?.rowCount ?? 0}:${sheet.freeze?.topLeftCell ?? ""}`;
    if (lastAppliedTopLeftCellKeyRef.current === topLeftCellKey) {
      return;
    }

    const element = scrollRef.current;
    if (!element) {
      return;
    }

    lastAppliedTopLeftCellKeyRef.current = topLeftCellKey;
    const offset = scrollOffsetForFreezeTopLeftCell(layout);
    element.scrollTo({ left: offset.left, top: offset.top });
  }, [
    layout,
    scrollRef,
    sheet.freeze?.colCount,
    sheet.freeze?.rowCount,
    sheet.freeze?.topLeftCell,
    sheet.id
  ]);

  useEffect(() => {
    const pendingTarget = pendingHyperlinkTargetRef.current;
    const element = scrollRef.current;
    if (!pendingTarget || !element || pendingTarget.sheetId !== sheet.id) {
      return;
    }

    pendingHyperlinkTargetRef.current = undefined;
    const offset = scrollOffsetForCellPoint(layout, pendingTarget);
    element.scrollTo({ left: offset.left, top: offset.top });
  }, [layout, scrollRef, sheet.id]);

  useEffect(() => {
    if (!resizeDrag) {
      return;
    }

    const handleMouseMove = (event: globalThis.MouseEvent): void => {
      suppressClickRef.current = true;
      if (resizeDrag.kind === "column") {
        const width = Math.max(
          MIN_COLUMN_WIDTH_PX,
          resizeDrag.startSize + event.clientX - resizeDrag.startClient
        );
        setColumnWidthsBySheet((current) => ({
          ...current,
          [sheet.id]: {
            ...current[sheet.id],
            [resizeDrag.index]: width
          }
        }));
        return;
      }

      const height = Math.max(
        MIN_ROW_HEIGHT_PX,
        resizeDrag.startSize + event.clientY - resizeDrag.startClient
      );
      setRowHeightsBySheet((current) => ({
        ...current,
        [sheet.id]: {
          ...current[sheet.id],
          [resizeDrag.index]: height
        }
      }));
    };

    const handleMouseUp = (): void => setResizeDrag(undefined);

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [resizeDrag, sheet.id]);

  const hitTestViewport = useCallback((): XlsxViewportTransform => {
    return {
      scrollLeftPx: scrollOffsetRef.current.left,
      scrollTopPx: scrollOffsetRef.current.top,
      viewportHeightPx: viewportSize.height,
      viewportWidthPx: viewportSize.width
    };
  }, [scrollOffsetRef, viewportSize.height, viewportSize.width]);

  useEffect(() => {
    if (!selectionDrag) {
      return;
    }

    const handleMouseMove = (event: globalThis.MouseEvent): void => {
      const canvas = interactionCanvasRef.current;
      if (!canvas) {
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const focus = dragFocusSelectionFromCanvasPoint(
        layout,
        event.clientX - rect.left,
        event.clientY - rect.top,
        hitTestViewport(),
        selectionDrag.kind
      );
      if (!focus) {
        return;
      }

      const nextSelection = rangeFromDragAnchor(
        layout,
        selectionDrag.anchor,
        focus
      );
      setSelection(nextSelection);
      onSelectionChange?.(
        rendererSelectionFromRange(nextSelection, sheet, activeSheetIndex)
      );
    };

    const handleMouseUp = (): void => setSelectionDrag(undefined);

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [
    activeSheetIndex,
    hitTestViewport,
    layout,
    onSelectionChange,
    selectionDrag,
    sheet
  ]);

  const activeSheetId = activeSheet?.id;
  useEffect(() => {
    if (!activeSheetId) {
      return;
    }

    const root = rendererRef.current;
    const scroll = scrollRef.current;
    if (!root || !scroll) {
      return;
    }

    const onWheel = (event: globalThis.WheelEvent): void => {
      if (!event.cancelable) {
        return;
      }

      // Non-passive capture listener: React onWheel is passive, so preventDefault was a no-op
      // and trackpad horizontal swipes became browser back/forward (see ai-office sheet preview).
      event.preventDefault();
      scroll.scrollBy({
        left: event.deltaX + (event.shiftKey ? event.deltaY : 0),
        top: event.shiftKey ? 0 : event.deltaY
      });
    };

    root.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => root.removeEventListener("wheel", onWheel, { capture: true });
  }, [activeSheetId, scrollRef]);

  if (!activeSheet) {
    return <div className="tsh-xlsx-empty">{noSheetsLabel}</div>;
  }

  const handleCanvasClick = (event: MouseEvent<HTMLCanvasElement>): void => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const nextSelection = selectionFromCanvasPoint(
      layout,
      event.clientX - rect.left,
      event.clientY - rect.top,
      hitTestViewport()
    );
    setSelection(nextSelection);
    onSelectionChange?.(
      nextSelection
        ? rendererSelectionFromRange(nextSelection, sheet, activeSheetIndex)
        : null
    );
  };

  const handleCanvasMouseDown = (
    event: MouseEvent<HTMLCanvasElement>
  ): void => {
    if (event.button !== 0) {
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const currentViewport = hitTestViewport();
    const columnIndex = columnResizeHit(layout, x, y, currentViewport);
    if (columnIndex !== undefined) {
      event.preventDefault();
      setResizeDrag({
        index: columnIndex,
        kind: "column",
        startClient: event.clientX,
        startSize:
          layout.resolvedSheet.columns[columnIndex]?.widthPx ??
          MIN_COLUMN_WIDTH_PX
      });
      return;
    }

    const rowIndex = rowResizeHit(layout, x, y, currentViewport);
    if (rowIndex !== undefined) {
      event.preventDefault();
      setResizeDrag({
        index: rowIndex,
        kind: "row",
        startClient: event.clientY,
        startSize:
          layout.resolvedSheet.rows[rowIndex]?.heightPx ?? MIN_ROW_HEIGHT_PX
      });
      return;
    }

    event.preventDefault();
    const nextSelection = selectionFromCanvasPoint(
      layout,
      x,
      y,
      currentViewport
    );
    setSelection(nextSelection);
    setSelectionDrag(
      nextSelection
        ? { anchor: nextSelection, kind: nextSelection.kind ?? "cell" }
        : undefined
    );
    suppressClickRef.current = true;
    onSelectionChange?.(
      nextSelection
        ? rendererSelectionFromRange(nextSelection, sheet, activeSheetIndex)
        : null
    );
  };

  const handleCanvasMouseMove = (
    event: MouseEvent<HTMLCanvasElement>
  ): void => {
    if (resizeDrag) {
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const currentViewport = hitTestViewport();
    if (columnResizeHit(layout, x, y, currentViewport) !== undefined) {
      setResizeCursor("col-resize");
    } else if (rowResizeHit(layout, x, y, currentViewport) !== undefined) {
      setResizeCursor("row-resize");
    } else {
      setResizeCursor("default");
    }
  };

  const handleHyperlinkLocation = (
    target: XlsxHyperlinkLocationTarget
  ): void => {
    pendingHyperlinkTargetRef.current = target;
    setActiveSheetIndex(target.sheetIndex);
    setSelection({
      col: target.col,
      colSpan: target.colSpan,
      kind: target.kind,
      row: target.row,
      rowSpan: target.rowSpan
    });
    if (target.sheetIndex !== activeSheetIndex) {
      onActiveSheetChange?.({
        sheetId: target.sheetId,
        sheetIndex: target.sheetIndex,
        sheetName: target.sheetName
      });
    }
    onSelectionChange?.(target);
  };

  return (
    <div className="tsh-xlsx-renderer" ref={rendererRef}>
      <div className="tsh-xlsx-canvas-viewport">
        <div className="tsh-xlsx-canvas-scroll" ref={scrollRef}>
          <div
            className="tsh-xlsx-scroll-space"
            style={{ height: layout.heightPx, width: layout.widthPx }}
          />
        </div>
        <canvas
          className="tsh-xlsx-canvas tsh-xlsx-base-canvas"
          ref={baseCanvasRef}
        />
        <canvas
          className="tsh-xlsx-canvas tsh-xlsx-interaction-canvas"
          onClick={handleCanvasClick}
          onMouseDown={handleCanvasMouseDown}
          onMouseLeave={() => setResizeCursor("default")}
          onMouseMove={handleCanvasMouseMove}
          ref={interactionCanvasRef}
          style={{
            cursor: resizeDrag
              ? `${resizeDrag.kind === "column" ? "col" : "row"}-resize`
              : resizeCursor
          }}
        />
        {hyperlinkOverlays.length > 0 ? (
          <div className="tsh-xlsx-link-layer">
            {hyperlinkOverlays.map((item) => {
              const link = (
                <a
                  aria-disabled={item.href ? undefined : true}
                  aria-label={item.ariaLabel}
                  className="tsh-xlsx-link-hit"
                  href={item.href ?? "#"}
                  key={item.title ? undefined : item.id}
                  onClick={
                    item.locationTarget
                      ? (event) => {
                          event.preventDefault();
                          handleHyperlinkLocation(item.locationTarget!);
                        }
                      : item.href
                        ? undefined
                        : (event) => event.preventDefault()
                  }
                  rel={item.newWindow ? "noreferrer" : undefined}
                  style={
                    {
                      height: item.rect.height,
                      left: item.rect.x,
                      top: item.rect.y,
                      width: item.rect.width
                    } satisfies CSSProperties
                  }
                  target={item.newWindow ? "_blank" : undefined}
                >
                  <span className="tsh-xlsx-link-label">{item.ariaLabel}</span>
                </a>
              );
              return item.title ? (
                <QuickTooltip key={item.id} label={item.title}>
                  {link}
                </QuickTooltip>
              ) : (
                link
              );
            })}
          </div>
        ) : null}
      </div>
      {showStatusBar && (
        <div className="tsh-xlsx-statusbar">
          <div className="tsh-xlsx-tabs">
            {workbook.sheets.map((item, index) => (
              <Button variant="ghost"
                className={
                  index === activeSheetIndex
                    ? "tsh-xlsx-tab tsh-xlsx-tab-active"
                    : "tsh-xlsx-tab"
                }
                key={item.id}
                onClick={() => {
                  setActiveSheetIndex(index);
                  const nextSelection: XlsxSelectionRange = {
                    col: 0,
                    kind: "cell",
                    row: 0
                  };
                  setSelection(nextSelection);
                  onActiveSheetChange?.({
                    sheetId: item.id,
                    sheetIndex: index,
                    sheetName: item.name
                  });
                  onSelectionChange?.({
                    col: 0,
                    colSpan: 1,
                    kind: "cell",
                    row: 0,
                    rowSpan: 1,
                    sheetId: item.id,
                    sheetIndex: index,
                    sheetName: item.name
                  });
                }}
                style={xlsxSheetTabStyle(item)}
                type="button"
              >
                {item.name}
              </Button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
