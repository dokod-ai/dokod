import type { XlsxCanvasFrame } from "./collect-engine";
import { xlsxSelectionIsVisible } from "./collect-engine";
import {
  isCellInRange,
  mergedCellRangeForPoint,
  type XlsxCellRect
} from "./layout";
import type { XlsxSelectionRange } from "./render-options";
import type {
  SpreadsheetViewportAreaRange,
  SpreadsheetViewportAreas
} from "./viewport-areas";

export interface XlsxSelectionRenderOptions {
  selection?: XlsxSelectionRange;
}

const GRIDLINE_COLOR = "#e3e6eb";
const HEADER_TEXT = "#3c4043";
const SELECTED_HEADER_BACKGROUND = "#e9eaed";
const SELECTION_COLOR = "#2f73ff";
const VALIDATION_BUTTON_BORDER = "#d0d5dd";
const VALIDATION_BUTTON_FILL = "#ffffff";
const VALIDATION_BUTTON_ICON = "#464d5a";
const CELL_ICON_MARGIN_Y = 2;

function clipToRect(ctx: CanvasRenderingContext2D, rect: XlsxCellRect): void {
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, Math.max(0, rect.width), Math.max(0, rect.height));
  ctx.clip();
}

function rectContainsRect(
  container: XlsxCellRect,
  target: XlsxCellRect
): boolean {
  return (
    target.x >= container.x &&
    target.y >= container.y &&
    target.x + target.width <= container.x + container.width &&
    target.y + target.height <= container.y + container.height
  );
}

function drawHorizontalLine(
  ctx: CanvasRenderingContext2D,
  y: number,
  x1: number,
  x2: number
): void {
  if (x2 <= x1) {
    return;
  }

  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
}

function drawVerticalLine(
  ctx: CanvasRenderingContext2D,
  x: number,
  y1: number,
  y2: number
): void {
  if (y2 <= y1) {
    return;
  }

  ctx.beginPath();
  ctx.moveTo(x, y1);
  ctx.lineTo(x, y2);
  ctx.stroke();
}

function drawSelectionBorder(
  ctx: CanvasRenderingContext2D,
  rect: XlsxCellRect,
  clipRect: XlsxCellRect
): void {
  const strokeRect = {
    height: Math.max(0, rect.height - 2),
    width: Math.max(0, rect.width - 2),
    x: rect.x + 1,
    y: rect.y + 1
  };
  if (strokeRect.width <= 0 || strokeRect.height <= 0) {
    return;
  }

  if (rectContainsRect(clipRect, strokeRect)) {
    ctx.strokeRect(
      strokeRect.x,
      strokeRect.y,
      strokeRect.width,
      strokeRect.height
    );
    return;
  }

  const left = strokeRect.x;
  const top = strokeRect.y;
  const right = strokeRect.x + strokeRect.width;
  const bottom = strokeRect.y + strokeRect.height;
  const clipLeft = clipRect.x;
  const clipTop = clipRect.y;
  const clipRight = clipRect.x + clipRect.width;
  const clipBottom = clipRect.y + clipRect.height;
  const visibleLeft = Math.max(left, clipLeft);
  const visibleRight = Math.min(right, clipRight);
  const visibleTop = Math.max(top, clipTop);
  const visibleBottom = Math.min(bottom, clipBottom);

  if (top >= clipTop && top <= clipBottom) {
    drawHorizontalLine(ctx, top, visibleLeft, visibleRight);
  }
  if (bottom >= clipTop && bottom <= clipBottom) {
    drawHorizontalLine(ctx, bottom, visibleLeft, visibleRight);
  }
  if (left >= clipLeft && left <= clipRight) {
    drawVerticalLine(ctx, left, visibleTop, visibleBottom);
  }
  if (right >= clipLeft && right <= clipRight) {
    drawVerticalLine(ctx, right, visibleTop, visibleBottom);
  }
}

function paneClipRectForAreaRange(
  viewportAreas: SpreadsheetViewportAreas,
  areaRange: SpreadsheetViewportAreaRange
): XlsxCellRect {
  return {
    height:
      areaRange.rowArea === "frozen"
        ? viewportAreas.frozenRowHeightPx
        : Math.max(
            0,
            viewportAreas.viewportHeightPx -
              viewportAreas.layout.columnHeaderHeightPx -
              viewportAreas.frozenRowHeightPx
          ),
    width:
      areaRange.colArea === "frozen"
        ? viewportAreas.frozenColumnWidthPx
        : Math.max(
            0,
            viewportAreas.viewportWidthPx -
              viewportAreas.layout.rowHeaderWidthPx -
              viewportAreas.frozenColumnWidthPx
          ),
    x:
      areaRange.colArea === "frozen"
        ? viewportAreas.layout.rowHeaderWidthPx
        : viewportAreas.layout.rowHeaderWidthPx +
          viewportAreas.frozenColumnWidthPx,
    y:
      areaRange.rowArea === "frozen"
        ? viewportAreas.layout.columnHeaderHeightPx
        : viewportAreas.layout.columnHeaderHeightPx +
          viewportAreas.frozenRowHeightPx
  };
}

function normalizedSelectionRange(
  frame: XlsxCanvasFrame,
  selection: XlsxSelectionRange
): XlsxSelectionRange {
  if (
    (selection.colSpan ?? 1) > 1 ||
    (selection.rowSpan ?? 1) > 1 ||
    selection.kind
  ) {
    return {
      col: selection.col,
      colSpan: Math.max(1, selection.colSpan ?? 1),
      kind: selection.kind ?? "range",
      row: selection.row,
      rowSpan: Math.max(1, selection.rowSpan ?? 1)
    };
  }

  return {
    ...mergedCellRangeForPoint(frame.layout, selection),
    kind: "cell"
  };
}

function drawSelection(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame,
  selection: XlsxSelectionRange | undefined
): void {
  if (!selection) {
    return;
  }

  const range = normalizedSelectionRange(frame, selection);
  const visibleAreaRanges = frame.viewportAreas.areaRanges.filter((areaRange) =>
    isCellInRange(range, areaRange.range)
  );
  if (visibleAreaRanges.length === 0) {
    return;
  }

  for (const areaRange of visibleAreaRanges) {
    const rect = frame.renderGeometry.cellRectInPane(range, {
      colArea: areaRange.colArea,
      rowArea: areaRange.rowArea
    });
    if (rect.width <= 0 || rect.height <= 0) {
      continue;
    }

    ctx.save();
    const clipRect = paneClipRectForAreaRange(frame.viewportAreas, areaRange);
    clipToRect(ctx, clipRect);
    ctx.fillStyle = "rgba(47, 115, 255, 0.08)";
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    ctx.strokeStyle = SELECTION_COLOR;
    ctx.lineWidth = 2;
    drawSelectionBorder(ctx, rect, clipRect);
    ctx.restore();
  }

  const handleRect = frame.renderGeometry.cellRectInPane(range, {
    colArea: frame.viewportAreas.isFrozenColumn(
      range.col + (range.colSpan ?? 1) - 1
    )
      ? "frozen"
      : "flow",
    rowArea: frame.viewportAreas.isFrozenRow(
      range.row + (range.rowSpan ?? 1) - 1
    )
      ? "frozen"
      : "flow"
  });
  ctx.save();
  clipToRect(
    ctx,
    frame.viewportAreas.paneClipRect({
      col: range.col + (range.colSpan ?? 1) - 1,
      row: range.row + (range.rowSpan ?? 1) - 1
    })
  );
  ctx.fillStyle = SELECTION_COLOR;
  ctx.fillRect(
    handleRect.x + handleRect.width - 4,
    handleRect.y + handleRect.height - 4,
    6,
    6
  );
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1;
  ctx.strokeRect(
    handleRect.x + handleRect.width - 4.5,
    handleRect.y + handleRect.height - 4.5,
    7,
    7
  );
  ctx.restore();
}

function pointKey(row: number, col: number): string {
  return `${row}:${col}`;
}

function truthyOoxml(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

function hasVisibleValidationListButton(
  frame: XlsxCanvasFrame,
  selection: XlsxSelectionRange
): boolean {
  if (selection.kind && selection.kind !== "cell") {
    return false;
  }
  const range = normalizedSelectionRange(frame, selection);
  const cell =
    frame.layout.resolvedSheet.cellMap[pointKey(range.row, range.col)];
  const rule = cell?.dataValidation?.rule;
  return (
    rule?.type === "list" &&
    Boolean(rule.formula1) &&
    !truthyOoxml(rule.showDropDown)
  );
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

function drawValidationListButton(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame,
  selection: XlsxSelectionRange | undefined
): void {
  if (!selection || !hasVisibleValidationListButton(frame, selection)) {
    return;
  }

  const range = normalizedSelectionRange(frame, selection);
  const rect = frame.renderGeometry.cellRect(range);
  if (rect.width <= 0 || rect.height <= 0) {
    return;
  }

  const cell =
    frame.layout.resolvedSheet.cellMap[pointKey(range.row, range.col)];
  const size = Math.min(20, Math.max(12, rect.height - 4));
  const x = rect.x + rect.width - size - 6;
  const y = cellIconTopY(rect, size, cell?.style.verticalAlign);

  ctx.save();
  clipToRect(
    ctx,
    frame.viewportAreas.paneClipRect({ col: range.col, row: range.row })
  );
  ctx.fillStyle = VALIDATION_BUTTON_FILL;
  ctx.strokeStyle = VALIDATION_BUTTON_BORDER;
  ctx.lineWidth = 1;
  ctx.fillRect(x, y, size, size);
  ctx.strokeRect(
    x + 0.5,
    y + 0.5,
    Math.max(0, size - 1),
    Math.max(0, size - 1)
  );

  const iconWidth = Math.min(8, size - 8);
  const iconX = x + (size - iconWidth) / 2;
  const iconY = y + size / 2 - 1;
  ctx.fillStyle = VALIDATION_BUTTON_ICON;
  ctx.beginPath();
  ctx.moveTo(iconX, iconY);
  ctx.lineTo(iconX + iconWidth, iconY);
  ctx.lineTo(iconX + iconWidth / 2, iconY + Math.max(4, iconWidth * 0.6));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function visibleSelectionRange(
  frame: XlsxCanvasFrame,
  range: XlsxSelectionRange
): XlsxSelectionRange | undefined {
  const intersections = frame.viewportAreas.areaRanges.flatMap((areaRange) => {
    const startCol = Math.max(range.col, areaRange.range.startCol);
    const endCol = Math.min(
      range.col + (range.colSpan ?? 1) - 1,
      areaRange.range.endCol
    );
    const startRow = Math.max(range.row, areaRange.range.startRow);
    const endRow = Math.min(
      range.row + (range.rowSpan ?? 1) - 1,
      areaRange.range.endRow
    );
    return startCol <= endCol && startRow <= endRow
      ? [{ endCol, endRow, startCol, startRow }]
      : [];
  });
  if (!intersections.length) {
    return undefined;
  }

  const startCol = Math.min(...intersections.map((range) => range.startCol));
  const endCol = Math.max(...intersections.map((range) => range.endCol));
  const startRow = Math.min(...intersections.map((range) => range.startRow));
  const endRow = Math.max(...intersections.map((range) => range.endRow));
  return {
    col: startCol,
    colSpan: endCol - startCol + 1,
    row: startRow,
    rowSpan: endRow - startRow + 1
  };
}

function drawSelectionHeaders(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame,
  selection: XlsxSelectionRange | undefined
): void {
  const { viewportAreas, layout, renderGeometry } = frame;
  if (!selection || !layout.resolvedSheet.showHeaders) {
    return;
  }

  const range = normalizedSelectionRange(frame, selection);
  const visibleRange = visibleSelectionRange(frame, range);
  if (!visibleRange) {
    return;
  }
  if ((range.colSpan ?? 1) <= 0 || (range.rowSpan ?? 1) <= 0) {
    return;
  }

  ctx.save();
  ctx.fillStyle = SELECTED_HEADER_BACKGROUND;
  ctx.strokeStyle = GRIDLINE_COLOR;
  ctx.lineWidth = 1;
  ctx.font = "13px Arial, ui-sans-serif, system-ui, sans-serif";
  ctx.fillStyle = SELECTED_HEADER_BACKGROUND;
  const highlightColumns = range.kind !== "row";
  const highlightRows = range.kind !== "column";
  for (
    let col = visibleRange.col;
    highlightColumns && col < visibleRange.col + (visibleRange.colSpan ?? 1);
    col += 1
  ) {
    const rect = renderGeometry.cellRect({ col, row: range.row });
    ctx.save();
    clipToRect(ctx, viewportAreas.columnHeaderClipRect(col));
    ctx.fillRect(rect.x, 0, rect.width, layout.columnHeaderHeightPx);
    ctx.strokeRect(rect.x + 0.5, 0.5, rect.width, layout.columnHeaderHeightPx);
    ctx.restore();
  }
  for (
    let row = visibleRange.row;
    highlightRows && row < visibleRange.row + (visibleRange.rowSpan ?? 1);
    row += 1
  ) {
    const rect = renderGeometry.cellRect({ col: range.col, row });
    ctx.save();
    clipToRect(ctx, viewportAreas.rowHeaderClipRect(row));
    ctx.fillRect(0, rect.y, layout.rowHeaderWidthPx, rect.height);
    ctx.strokeRect(0.5, rect.y + 0.5, layout.rowHeaderWidthPx, rect.height);
    ctx.restore();
  }

  ctx.fillStyle = HEADER_TEXT;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  for (
    let col = visibleRange.col;
    highlightColumns && col < visibleRange.col + (visibleRange.colSpan ?? 1);
    col += 1
  ) {
    const rect = renderGeometry.cellRect({ col, row: range.row });
    ctx.save();
    clipToRect(ctx, viewportAreas.columnHeaderClipRect(col));
    ctx.fillText(
      renderGeometry.colContent(col),
      rect.x + rect.width / 2,
      layout.columnHeaderHeightPx / 2
    );
    ctx.restore();
  }
  for (
    let row = visibleRange.row;
    highlightRows && row < visibleRange.row + (visibleRange.rowSpan ?? 1);
    row += 1
  ) {
    const rect = renderGeometry.cellRect({ col: range.col, row });
    ctx.save();
    clipToRect(ctx, viewportAreas.rowHeaderClipRect(row));
    ctx.fillText(
      renderGeometry.rowContent(row),
      layout.rowHeaderWidthPx / 2,
      rect.y + rect.height / 2
    );
    ctx.restore();
  }
  ctx.restore();
}

export function drawXlsxInteractionFrame(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame,
  options: XlsxSelectionRenderOptions = {}
): void {
  const width = frame.viewportAreas.viewportWidthPx;
  const height = frame.viewportAreas.viewportHeightPx;

  ctx.clearRect(0, 0, width, height);
  drawXlsxSelectionFrame(ctx, frame, options);
}

export function drawXlsxSelectionFrame(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame,
  options: XlsxSelectionRenderOptions = {}
): void {
  if (xlsxSelectionIsVisible(options.selection, frame.ranges)) {
    drawSelectionHeaders(ctx, frame, options.selection);
    drawSelection(ctx, frame, options.selection);
    drawValidationListButton(ctx, frame, options.selection);
  }
}
