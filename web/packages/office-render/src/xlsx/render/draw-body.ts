import type {
  SpreadsheetRenderBorderSide,
  SpreadsheetRenderCellStyle
} from "../model";
import type { DoubleBorderSegments } from "./border-joins";
import { createSheetBorderResolver } from "./border-resolver";
import {
  collectCellBorderSegments,
  projectBorderSegmentsToViewport
} from "./collect-borders";
import type { XlsxCanvasFrame } from "./collect-engine";
import {
  coverRectFromExtend,
  createSheetCoverAccessor
} from "./cover-accessor";
import { drawCellText, type XlsxCellTextClipOptions } from "./draw-text";
import type { XlsxCellRect } from "./layout";
import { type BatchedLineSegment, strokeBatchedLines } from "./line-batch";
import { createSheetParagraphAccessor } from "./paragraph-accessor";
import {
  shouldDrawDeferredFeature,
  type XlsxRenderDeferState
} from "./render-deferer";
import { prepareXlsxSheetAccessors } from "./sheet-accessors";

const COMMENT_INDICATOR_COLOR = "#cc0000";
const VALIDATION_ERROR_INDICATOR_COLOR = "#ff4419";
const DOUBLE_DIAGONAL_INTERSECTION_GAP_PX = 4;
const FILTER_BUTTON_TEXT_RESERVED_PX = 22;

interface StrokeBorderOptions {
  doubleCenterGapPx?: number;
  doubleSegments?: DoubleBorderSegments;
}

const BORDER_ENDPOINT_JOIN_OFFSET_PX = 1;

interface DoubleBorderLineSegment {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

function clipToRect(ctx: CanvasRenderingContext2D, rect: XlsxCellRect): void {
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, Math.max(0, rect.width), Math.max(0, rect.height));
  ctx.clip();
}

function clipRectKey(rect: XlsxCellRect): string {
  return `${rect.x}:${rect.y}:${rect.width}:${rect.height}`;
}

/** Clip once per unique pane clip rect instead of save/clip/restore per cell. */
function forEachSceneCellByClip(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame,
  draw: (item: (typeof frame.scene.cells)[number]) => void
): void {
  const groups = new Map<string, Array<(typeof frame.scene.cells)[number]>>();
  for (const item of frame.scene.cells) {
    const key = clipRectKey(item.clipRect);
    const group = groups.get(key);
    if (group) {
      group.push(item);
    } else {
      groups.set(key, [item]);
    }
  }

  for (const group of groups.values()) {
    const clipRect = group[0]?.clipRect;
    if (!clipRect) {
      continue;
    }
    ctx.save();
    clipToRect(ctx, clipRect);
    for (const item of group) {
      draw(item);
    }
    ctx.restore();
  }
}

function strokeBorder(
  ctx: CanvasRenderingContext2D,
  side: SpreadsheetRenderBorderSide | undefined,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  options: StrokeBorderOptions = {}
): void {
  if (!side) {
    return;
  }

  const dash = dashPatternForBorderSide(side);
  ctx.save();
  ctx.strokeStyle = side.color;
  if (side.style === "double") {
    strokeDoubleBorder(
      ctx,
      side,
      x1,
      y1,
      x2,
      y2,
      options.doubleCenterGapPx ?? 0,
      options.doubleSegments
    );
  } else {
    ctx.lineWidth = side.widthPx;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.restore();
}

function dashPatternForBorderSide(side: SpreadsheetRenderBorderSide): number[] {
  switch (side.style) {
    case "hair":
      return [1, 1];
    case "dotted":
      return [2, 2];
    case "dashDotDot":
      return [3, 3, 3, 3, 9, 3];
    case "dashDot":
      return [3, 3, 9, 3];
    case "dashed":
      return side.widthPx >= 2 ? [9, 3] : [3, 3];
    default:
      return [];
  }
}

function strokeLineWithCenterGap(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  gapPx: number
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  if (length <= 0) {
    return;
  }
  if (gapPx <= 0 || length <= gapPx) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    return;
  }

  const unitX = dx / length;
  const unitY = dy / length;
  const centerX = (x1 + x2) / 2;
  const centerY = (y1 + y2) / 2;
  const halfGap = gapPx / 2;
  const firstEndX = centerX - unitX * halfGap;
  const firstEndY = centerY - unitY * halfGap;
  const secondStartX = centerX + unitX * halfGap;
  const secondStartY = centerY + unitY * halfGap;

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(firstEndX, firstEndY);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(secondStartX, secondStartY);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function strokeDoubleBorder(
  ctx: CanvasRenderingContext2D,
  side: SpreadsheetRenderBorderSide,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  centerGapPx: number,
  segments?: DoubleBorderSegments
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  if (length <= 0) {
    return;
  }

  const offset = Math.max(1, side.widthPx);
  const normalX = (-dy / length) * offset;
  const normalY = (dx / length) * offset;
  ctx.lineWidth = Math.max(1, Math.min(side.widthPx, 1.5));
  ctx.setLineDash([]);
  if (segments) {
    for (const segment of segments) {
      strokeLineWithCenterGap(
        ctx,
        segment.x1,
        segment.y1,
        segment.x2,
        segment.y2,
        centerGapPx
      );
    }
    return;
  }
  for (const direction of [-1, 1]) {
    strokeLineWithCenterGap(
      ctx,
      x1 + normalX * direction,
      y1 + normalY * direction,
      x2 + normalX * direction,
      y2 + normalY * direction,
      centerGapPx
    );
  }
}

function drawCellBackground(
  ctx: CanvasRenderingContext2D,
  rect: XlsxCellRect,
  style: SpreadsheetRenderCellStyle,
  fillDefault = false
): void {
  const backgroundColor =
    style.backgroundColor ?? (fillDefault ? "#ffffff" : undefined);
  if (!backgroundColor) {
    return;
  }

  ctx.fillStyle = backgroundColor;
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
}

function hasExpandedCoverRect(
  rect: XlsxCellRect,
  coverRect: XlsxCellRect
): boolean {
  return (
    coverRect.x < rect.x ||
    coverRect.y < rect.y ||
    coverRect.x + coverRect.width > rect.x + rect.width ||
    coverRect.y + coverRect.height > rect.y + rect.height
  );
}

function intersectRect(
  left: XlsxCellRect,
  right: XlsxCellRect
): XlsxCellRect | undefined {
  const x = Math.max(left.x, right.x);
  const y = Math.max(left.y, right.y);
  const maxX = Math.min(left.x + left.width, right.x + right.width);
  const maxY = Math.min(left.y + left.height, right.y + right.height);
  if (maxX <= x || maxY <= y) {
    return undefined;
  }

  return {
    height: maxY - y,
    width: maxX - x,
    x,
    y
  };
}

interface XlsxCellTextCover {
  coverRect: XlsxCellRect;
  options: XlsxCellTextClipOptions;
  textRect: XlsxCellRect;
}

function cellTextCoverKey(
  cell: { col: number; row: number },
  rect: XlsxCellRect
): string {
  return `${cell.row}:${cell.col}:${rect.x}:${rect.y}:${rect.width}:${rect.height}`;
}

function ensureSceneCellPayloads(frame: XlsxCanvasFrame): void {
  const sheet = frame.layout.resolvedSheet;
  const coverAccessor = createSheetCoverAccessor(sheet);
  const paragraph = createSheetParagraphAccessor(sheet);
  const resolver = createSheetBorderResolver(sheet);
  // Collect-before-measure leaves segments without cover suppress — rebuild once.
  const refreshBorders =
    coverAccessor.isComputed &&
    frame.scene.cells.some(
      (cell) => !cell.borderSegments || cell.coverExtend === undefined
    );

  for (const sceneCell of frame.scene.cells) {
    if (coverAccessor.isComputed) {
      sceneCell.coverExtend = coverAccessor.getCoverExtend(
        sceneCell.cell.row,
        sceneCell.cell.col
      );
      const borders = resolver.getBorder(
        sceneCell.cell.row,
        sceneCell.cell.col
      );
      sceneCell.borderRight = borders?.right;
      sceneCell.borderBottom = borders?.bottom;
    }
    if (paragraph.isComputed && !sceneCell.textLayout) {
      sceneCell.textLayout = paragraph.getParagraph(
        sceneCell.cell.row,
        sceneCell.cell.col
      );
    }
    if (refreshBorders || !sceneCell.borderSegments) {
      sceneCell.borderSegments = collectCellBorderSegments(
        sceneCell.cell,
        sceneCell.rect,
        sceneCell.clipRect,
        resolver,
        {
          borderBottom: sceneCell.borderBottom,
          borderRight: sceneCell.borderRight
        }
      );
    }
  }
}

function prepareCellTextCovers(
  frame: XlsxCanvasFrame
): Map<string, XlsxCellTextCover> {
  const coverAccessor = createSheetCoverAccessor(frame.layout.resolvedSheet);
  const covers = new Map<string, XlsxCellTextCover>();
  for (const sceneCell of frame.scene.cells) {
    const { cell, rect } = sceneCell;
    const textRect = textRectForCell(frame, cell, rect);
    const options = textClipOptionsForCell(frame, cell);
    const extend =
      options.allowOverflow === false
        ? { leftPx: 0, rightPx: 0 }
        : (sceneCell.coverExtend ??
          coverAccessor.getCoverExtend(cell.row, cell.col));
    sceneCell.coverExtend = extend;
    covers.set(cellTextCoverKey(cell, rect), {
      coverRect: coverRectFromExtend(textRect, extend),
      options,
      textRect
    });
  }
  return covers;
}

function horizontalCoverStrips(
  sourceRect: XlsxCellRect,
  coverRect: XlsxCellRect
): XlsxCellRect[] {
  const top = coverRect.y + 1;
  const height = Math.max(0, coverRect.height - 2);
  const strips: XlsxCellRect[] = [];
  if (coverRect.x < sourceRect.x) {
    strips.push({
      height,
      width: sourceRect.x - coverRect.x,
      x: coverRect.x,
      y: top
    });
  }

  const sourceRight = sourceRect.x + sourceRect.width;
  const coverRight = coverRect.x + coverRect.width;
  if (coverRight > sourceRight) {
    strips.push({
      height,
      width: coverRight - sourceRight,
      x: sourceRight,
      y: top
    });
  }

  return strips;
}

function drawCoverStripBackground(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame,
  strip: XlsxCellRect,
  sourceRow: number
): void {
  drawCellBackground(ctx, strip, {}, true);
  // Same-row only — sheet cover is row-scoped; avoid O(covers × all scene cells).
  for (const { cell, rect } of frame.scene.cells) {
    if (cell.row !== sourceRow) {
      continue;
    }
    const coveredRect = intersectRect(strip, rect);
    if (!coveredRect) {
      continue;
    }
    drawCellBackground(ctx, coveredRect, cell.style);
  }
}

function hasDoubleBorder(
  side: SpreadsheetRenderBorderSide | undefined
): boolean {
  return side?.style === "double";
}

function singleDiagonalLine(
  rect: XlsxCellRect,
  style: SpreadsheetRenderCellStyle,
  isUp: boolean
): DoubleBorderLineSegment {
  if (isUp) {
    return {
      x1:
        rect.x +
        (hasDoubleBorder(style.borderLeft)
          ? BORDER_ENDPOINT_JOIN_OFFSET_PX
          : 0),
      x2:
        rect.x +
        rect.width -
        (hasDoubleBorder(style.borderRight)
          ? BORDER_ENDPOINT_JOIN_OFFSET_PX
          : 0),
      y1:
        rect.y +
        rect.height -
        (hasDoubleBorder(style.borderBottom)
          ? BORDER_ENDPOINT_JOIN_OFFSET_PX
          : 0),
      y2:
        rect.y +
        (hasDoubleBorder(style.borderTop) ? BORDER_ENDPOINT_JOIN_OFFSET_PX : 0)
    };
  }

  return {
    x1:
      rect.x +
      (hasDoubleBorder(style.borderLeft) ? BORDER_ENDPOINT_JOIN_OFFSET_PX : 0),
    x2:
      rect.x +
      rect.width -
      (hasDoubleBorder(style.borderRight) ? BORDER_ENDPOINT_JOIN_OFFSET_PX : 0),
    y1:
      rect.y +
      (hasDoubleBorder(style.borderTop) ? BORDER_ENDPOINT_JOIN_OFFSET_PX : 0),
    y2:
      rect.y +
      rect.height -
      (hasDoubleBorder(style.borderBottom) ? BORDER_ENDPOINT_JOIN_OFFSET_PX : 0)
  };
}

function doubleDiagonalSegments(
  rect: XlsxCellRect,
  style: SpreadsheetRenderCellStyle,
  isUp: boolean
): DoubleBorderSegments {
  if (isUp) {
    const upper: DoubleBorderLineSegment = {
      x1: rect.x,
      x2: rect.x + rect.width - 2,
      y1: rect.y + rect.height - 2,
      y2: rect.y
    };
    const lower: DoubleBorderLineSegment = {
      x1: rect.x + 2,
      x2: rect.x + rect.width,
      y1: rect.y + rect.height,
      y2: rect.y + 2
    };
    if (hasDoubleBorder(style.borderLeft)) {
      upper.x1 += 1;
      upper.y1 -= 1;
    }
    if (hasDoubleBorder(style.borderBottom)) {
      lower.x1 += 1.5;
      lower.y1 -= 1;
    }
    if (hasDoubleBorder(style.borderTop)) {
      upper.x2 -= 1.5;
      upper.y2 += 1;
    }
    if (hasDoubleBorder(style.borderRight)) {
      lower.x2 -= 1;
      lower.y2 += 1;
    }
    return [upper, lower];
  }

  const upper: DoubleBorderLineSegment = {
    x1: rect.x + 2,
    x2: rect.x + rect.width,
    y1: rect.y,
    y2: rect.y + rect.height - 2
  };
  const lower: DoubleBorderLineSegment = {
    x1: rect.x,
    x2: rect.x + rect.width - 2,
    y1: rect.y + 2,
    y2: rect.y + rect.height
  };
  if (hasDoubleBorder(style.borderTop)) {
    upper.x1 += 1.5;
    upper.y1 += 1;
  }
  if (hasDoubleBorder(style.borderLeft)) {
    lower.x1 += 1;
    lower.y1 += 1;
  }
  if (hasDoubleBorder(style.borderRight)) {
    upper.x2 -= 1;
    upper.y2 -= 1;
  }
  if (hasDoubleBorder(style.borderBottom)) {
    lower.x2 -= 1.5;
    lower.y2 -= 1;
  }
  return [upper, lower];
}

function strokeDiagonalBorder(
  ctx: CanvasRenderingContext2D,
  rect: XlsxCellRect,
  style: SpreadsheetRenderCellStyle,
  isUp: boolean,
  doubleCenterGapPx: number
): void {
  const diagonal = style.borderDiagonal;
  if (!diagonal) {
    return;
  }

  const line = singleDiagonalLine(rect, style, isUp);
  strokeBorder(ctx, diagonal, line.x1, line.y1, line.x2, line.y2, {
    doubleCenterGapPx,
    doubleSegments:
      diagonal.style === "double"
        ? doubleDiagonalSegments(rect, style, isUp)
        : undefined
  });
}

function drawCellDiagonalBorders(
  ctx: CanvasRenderingContext2D,
  rect: XlsxCellRect,
  style: SpreadsheetRenderCellStyle
): void {
  const diagonal = style.borderDiagonal;
  const doubleIntersectionGap =
    diagonal?.style === "double" && diagonal.down && diagonal.up
      ? DOUBLE_DIAGONAL_INTERSECTION_GAP_PX
      : 0;
  if (diagonal?.down) {
    strokeDiagonalBorder(ctx, rect, style, false, doubleIntersectionGap);
  }
  if (diagonal?.up) {
    strokeDiagonalBorder(ctx, rect, style, true, doubleIntersectionGap);
  }
}

function drawCellCommentIndicator(
  ctx: CanvasRenderingContext2D,
  rect: XlsxCellRect
): void {
  const width = Math.min(6, Math.max(0, rect.width - 4));
  const height = Math.min(6, Math.max(0, rect.height - 2));
  if (width <= 0 || height <= 0) {
    return;
  }

  const right = rect.x + rect.width - 2;
  const left = right - width;
  const top = rect.y + 1;
  const bottom = top + height;

  ctx.fillStyle = COMMENT_INDICATOR_COLOR;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(right, top);
  ctx.lineTo(right, bottom);
  ctx.closePath();
  ctx.fill();
}

function drawCellValidationErrorIndicator(
  ctx: CanvasRenderingContext2D,
  rect: XlsxCellRect
): void {
  const size = Math.min(
    6,
    Math.max(0, Math.min(rect.width - 2, rect.height - 2))
  );
  if (size <= 0) {
    return;
  }

  const left = rect.x + 1;
  const top = rect.y + 1;

  ctx.fillStyle = VALIDATION_ERROR_INDICATOR_COLOR;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(left + size, top);
  ctx.lineTo(left, top + size);
  ctx.closePath();
  ctx.fill();
}

function drawCellDataBar(
  ctx: CanvasRenderingContext2D,
  cell: {
    dataBar?: {
      direction: -1 | 1;
      length: number;
      negativeColor: string;
      positiveColor: string;
      zeroPoint: number;
    };
  },
  rect: XlsxCellRect
): void {
  const dataBar = cell.dataBar;
  if (!dataBar || dataBar.length <= 0 || rect.width <= 0 || rect.height <= 0) {
    return;
  }

  const zeroPoint = Math.min(1, Math.max(0, dataBar.zeroPoint));
  const length = Math.min(1, Math.max(0, dataBar.length));
  const zeroX = rect.x + rect.width * zeroPoint;
  const width = rect.width * length;
  const x = dataBar.direction < 0 ? zeroX - width : zeroX;
  const left = Math.max(rect.x, Math.min(rect.x + rect.width, x));
  const right = Math.max(rect.x, Math.min(rect.x + rect.width, x + width));
  if (right <= left) {
    return;
  }

  ctx.fillStyle =
    dataBar.direction < 0 ? dataBar.negativeColor : dataBar.positiveColor;
  ctx.fillRect(left, rect.y, right - left, rect.height);
}

export function drawXlsxMergeBackplates(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame
): void {
  for (const backplate of frame.scene.mergeBackplates) {
    ctx.save();
    clipToRect(ctx, backplate.clipRect);
    drawCellBackground(
      ctx,
      backplate.rect,
      backplate.sourceCell?.style ?? {},
      true
    );
    ctx.restore();
  }
}

export function drawXlsxCellBackgrounds(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame
): void {
  // Batch same-color fills within each pane clip (sheet GraphicsCollector idea).
  const byClip = new Map<
    string,
    { clipRect: XlsxCellRect; fills: Map<string, XlsxCellRect[]> }
  >();
  for (const item of frame.scene.cells) {
    const color = item.cell.style.backgroundColor;
    if (!color) {
      continue;
    }
    const key = clipRectKey(item.clipRect);
    let group = byClip.get(key);
    if (!group) {
      group = { clipRect: item.clipRect, fills: new Map() };
      byClip.set(key, group);
    }
    const rects = group.fills.get(color) ?? [];
    rects.push(item.rect);
    group.fills.set(color, rects);
  }

  for (const group of byClip.values()) {
    ctx.save();
    clipToRect(ctx, group.clipRect);
    for (const [color, rects] of group.fills) {
      ctx.fillStyle = color;
      for (const rect of rects) {
        ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      }
    }
    ctx.restore();
  }
}

export function drawXlsxCellCoverBackgrounds(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame,
  textCovers: Map<string, XlsxCellTextCover>
): void {
  forEachSceneCellByClip(ctx, frame, ({ cell, rect }) => {
    const cover = textCovers.get(cellTextCoverKey(cell, rect));
    if (!cover || !hasExpandedCoverRect(rect, cover.coverRect)) {
      return;
    }
    for (const strip of horizontalCoverStrips(rect, cover.coverRect)) {
      drawCoverStripBackground(ctx, frame, strip, cell.row);
    }
  });
}

export function drawXlsxCellTexts(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame,
  textCovers: Map<string, XlsxCellTextCover>
): void {
  // Draw in font/color runs so identical plain cells share style setup more often.
  const items = frame.scene.cells
    .filter((item) => !item.cell.dataBar?.hideData)
    .slice()
    .sort((left, right) => {
      const leftStyle = `${left.cell.style.fontFamily ?? ""}|${left.cell.style.fontSizePx ?? ""}|${left.cell.style.bold ? 1 : 0}|${left.cell.style.color ?? ""}`;
      const rightStyle = `${right.cell.style.fontFamily ?? ""}|${right.cell.style.fontSizePx ?? ""}|${right.cell.style.bold ? 1 : 0}|${right.cell.style.color ?? ""}`;
      return leftStyle < rightStyle ? -1 : leftStyle > rightStyle ? 1 : 0;
    });

  const byClip = new Map<string, typeof items>();
  for (const item of items) {
    const key = clipRectKey(item.clipRect);
    const group = byClip.get(key) ?? [];
    group.push(item);
    byClip.set(key, group);
  }

  for (const group of byClip.values()) {
    const clipRect = group[0]?.clipRect;
    if (!clipRect) {
      continue;
    }
    ctx.save();
    clipToRect(ctx, clipRect);
    for (const item of group) {
      const { cell, rect } = item;
      const cover = textCovers.get(cellTextCoverKey(cell, rect));
      drawCellText(
        ctx,
        frame.layout,
        cell,
        cover?.textRect ?? textRectForCell(frame, cell, rect),
        cover?.options,
        cover?.coverRect,
        item.textLayout
      );
    }
    ctx.restore();
  }
}

function hasFilterButton(
  frame: XlsxCanvasFrame,
  cell: { col: number; row: number }
): boolean {
  return frame.scene.autoFilterButtons.some(
    (button) => button.row === cell.row && button.col === cell.col
  );
}

function textRectForCell(
  frame: XlsxCanvasFrame,
  cell: { col: number; row: number },
  rect: XlsxCellRect
): XlsxCellRect {
  if (
    !hasFilterButton(frame, cell) ||
    rect.width <= FILTER_BUTTON_TEXT_RESERVED_PX
  ) {
    return rect;
  }

  return {
    ...rect,
    width: Math.max(0, rect.width - FILTER_BUTTON_TEXT_RESERVED_PX)
  };
}

function textClipOptionsForCell(
  frame: XlsxCanvasFrame,
  cell: { col: number; row: number }
): XlsxCellTextClipOptions {
  return hasFilterButton(frame, cell) ? { allowOverflow: false } : {};
}

export function drawXlsxCellDataBars(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame
): void {
  forEachSceneCellByClip(ctx, frame, ({ cell, rect }) => {
    if (!cell.dataBar) {
      return;
    }
    drawCellDataBar(ctx, cell, rect);
  });
}

export function drawXlsxCellBorderLines(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame
): void {
  for (const { cell, clipRect, rect } of frame.scene.cells) {
    const diagonal = cell.style.borderDiagonal;
    if (!diagonal?.up && !diagonal?.down) {
      continue;
    }
    ctx.save();
    clipToRect(ctx, clipRect);
    drawCellDiagonalBorders(ctx, rect, cell.style);
    ctx.restore();
  }

  // Sheet body paint: stroke join-adjusted segments collected off the paint path.
  // Dedupe shared edges by anchor (double borders keep both rails from the first owner).
  const seenAnchors = new Set<string>();
  const segmentsByClip = new Map<
    string,
    { clipRect: XlsxCellRect; segments: BatchedLineSegment[] }
  >();
  for (const sceneCell of frame.scene.cells) {
    if (!sceneCell.borderSegments?.length) {
      continue;
    }
    const clipKey = clipRectKey(sceneCell.clipRect);
    const bucket = segmentsByClip.get(clipKey) ?? {
      clipRect: sceneCell.clipRect,
      segments: []
    };
    const byAnchor = new Map<string, typeof sceneCell.borderSegments>();
    for (const segment of sceneCell.borderSegments) {
      const anchorKey = `${segment.anchor.side}:${segment.anchor.row}:${segment.anchor.col}`;
      const group = byAnchor.get(anchorKey) ?? [];
      group.push(segment);
      byAnchor.set(anchorKey, group);
    }
    for (const [anchorKey, group] of byAnchor) {
      if (seenAnchors.has(anchorKey)) {
        continue;
      }
      seenAnchors.add(anchorKey);
      bucket.segments.push(
        ...projectBorderSegmentsToViewport(group, sceneCell.rect)
      );
    }
    if (bucket.segments.length > 0) {
      segmentsByClip.set(clipKey, bucket);
    }
  }

  for (const { clipRect, segments } of segmentsByClip.values()) {
    strokeBatchedLines(ctx, segments, clipRect);
  }
}

export function drawXlsxCellCommentIndicators(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame
): void {
  forEachSceneCellByClip(ctx, frame, ({ cell, rect }) => {
    if (!cell.commentIds?.length) {
      return;
    }
    drawCellCommentIndicator(ctx, rect);
  });
}

export function drawXlsxCellValidationErrorIndicators(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame
): void {
  forEachSceneCellByClip(ctx, frame, ({ cell, rect }) => {
    if (cell.dataValidation?.result !== false) {
      return;
    }
    drawCellValidationErrorIndicator(ctx, rect);
  });
}

export function drawXlsxBodyCells(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame,
  deferState: XlsxRenderDeferState = {}
): void {
  prepareXlsxSheetAccessors(frame.layout.resolvedSheet, ctx);
  ensureSceneCellPayloads(frame);
  const textCovers = prepareCellTextCovers(frame);
  drawXlsxMergeBackplates(ctx, frame);
  drawXlsxCellBackgrounds(ctx, frame);
  drawXlsxCellCoverBackgrounds(ctx, frame, textCovers);
  drawXlsxCellDataBars(ctx, frame);
  drawXlsxCellTexts(ctx, frame, textCovers);
  drawXlsxCellBorderLines(ctx, frame);
  if (shouldDrawDeferredFeature(deferState, "validationError")) {
    drawXlsxCellValidationErrorIndicators(ctx, frame);
  }
  if (shouldDrawDeferredFeature(deferState, "comment")) {
    drawXlsxCellCommentIndicators(ctx, frame);
  }
}
