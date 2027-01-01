import type { XlsxCanvasFrame } from "./collect-engine";
import type { XlsxCellRect } from "./layout";

const GRIDLINE_COLOR = "#e3e6eb";
const HEADER_BACKGROUND = "#f3f4f6";
const HEADER_TEXT = "#3c4043";
const HEADER_CORNER_TRIANGLE = "#c3c7cc";
const HEADER_OUTLINE = "#9aa0a6";

function clipToRect(ctx: CanvasRenderingContext2D, rect: XlsxCellRect): void {
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, Math.max(0, rect.width), Math.max(0, rect.height));
  ctx.clip();
}

export function drawXlsxGridlines(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame
): void {
  if (frame.scene.gridLines.length === 0) {
    return;
  }

  ctx.save();
  clipToRect(ctx, frame.viewportAreas.bodyClipRect());
  ctx.strokeStyle = GRIDLINE_COLOR;
  ctx.lineWidth = 1;
  for (const line of frame.scene.gridLines) {
    ctx.save();
    clipToRect(ctx, line.clipRect);
    ctx.beginPath();
    ctx.moveTo(line.fromX, line.fromY);
    ctx.lineTo(line.toX, line.toY);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

export function drawXlsxHeaders(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame
): void {
  const { headers } = frame.scene;
  if (!headers) {
    return;
  }

  ctx.save();
  ctx.fillStyle = HEADER_BACKGROUND;
  for (const rect of headers.backgroundRects) {
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  }
  ctx.fillStyle = HEADER_CORNER_TRIANGLE;
  ctx.beginPath();
  ctx.moveTo(headers.corner.triangle[0].x, headers.corner.triangle[0].y);
  ctx.lineTo(headers.corner.triangle[1].x, headers.corner.triangle[1].y);
  ctx.lineTo(headers.corner.triangle[2].x, headers.corner.triangle[2].y);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = GRIDLINE_COLOR;
  ctx.lineWidth = 1;
  ctx.font = "13px Arial, ui-sans-serif, system-ui, sans-serif";
  ctx.fillStyle = HEADER_TEXT;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";

  ctx.save();
  clipToRect(ctx, headers.columnClipRect);
  for (const column of headers.columns) {
    ctx.save();
    clipToRect(ctx, column.clipRect);
    drawColumnOutlineLevel(ctx, column.rect, column.outlineLevel);
    ctx.fillText(column.label, column.textX, column.textY);
    ctx.strokeRect(
      column.rect.x + 0.5,
      column.rect.y + 0.5,
      column.rect.width,
      column.rect.height
    );
    ctx.restore();
  }
  ctx.restore();

  ctx.save();
  clipToRect(ctx, headers.rowClipRect);
  for (const row of headers.rows) {
    ctx.save();
    clipToRect(ctx, row.clipRect);
    drawRowOutlineLevel(ctx, row.rect, row.outlineLevel);
    ctx.fillText(row.label, row.textX, row.textY);
    ctx.strokeRect(
      row.rect.x + 0.5,
      row.rect.y + 0.5,
      row.rect.width,
      row.rect.height
    );
    ctx.restore();
  }
  ctx.restore();

  ctx.fillStyle = HEADER_OUTLINE;
  for (const indicator of headers.hiddenIndicators) {
    ctx.save();
    clipToRect(ctx, indicator.clipRect);
    ctx.beginPath();
    ctx.moveTo(indicator.points[0].x, indicator.points[0].y);
    ctx.lineTo(indicator.points[1].x, indicator.points[1].y);
    ctx.lineTo(indicator.points[2].x, indicator.points[2].y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function outlineLevel(value: number | undefined): number {
  return value === undefined || !Number.isFinite(value)
    ? 0
    : Math.max(0, Math.floor(value));
}

function drawColumnOutlineLevel(
  ctx: CanvasRenderingContext2D,
  rect: XlsxCellRect,
  value: number | undefined
): void {
  const level = outlineLevel(value);
  if (level <= 0 || rect.width <= 0) {
    return;
  }

  ctx.save();
  ctx.fillStyle = HEADER_OUTLINE;
  const markerWidth = Math.min(rect.width - 6, Math.max(6, level * 4));
  ctx.fillRect(rect.x + 3, rect.y + 3, Math.max(0, markerWidth), 2);
  ctx.restore();
}

function drawRowOutlineLevel(
  ctx: CanvasRenderingContext2D,
  rect: XlsxCellRect,
  value: number | undefined
): void {
  const level = outlineLevel(value);
  if (level <= 0 || rect.height <= 0) {
    return;
  }

  ctx.save();
  ctx.fillStyle = HEADER_OUTLINE;
  const markerHeight = Math.min(rect.height - 6, Math.max(6, level * 4));
  ctx.fillRect(rect.x + 3, rect.y + 3, 2, Math.max(0, markerHeight));
  ctx.restore();
}
