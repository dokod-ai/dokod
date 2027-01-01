import type {
  SpreadsheetRenderCell,
  SpreadsheetRenderCellStyle,
  SpreadsheetRenderShapeText,
  SpreadsheetRenderTextRun
} from "../model";
import type { XlsxCellRect, XlsxSheetLayout } from "./layout";
import { createSheetMergeIndex } from "./merge-index";
import {
  CELL_PADDING_X,
  CELL_PADDING_Y,
  DEFAULT_TEXT_COLOR,
  fontFromStyle,
  fontSizeFromStyle,
  hasCellText,
  layoutCellPlainText,
  shouldLayoutAsMultiline,
  visiblePlainTextFromCell
} from "./text-layout";
import { measureCanvasTextWidth } from "./text-measure-cache";

const LINK_TEXT_COLOR = "#175ceb";

export interface XlsxCellTextClipOptions {
  allowOverflow?: boolean;
}

function textStyleForCell(
  cell: SpreadsheetRenderCell
): SpreadsheetRenderCellStyle {
  if (!cell.link) {
    return cell.style;
  }

  return {
    ...cell.style,
    color: cell.style.color ?? LINK_TEXT_COLOR,
    underline: cell.style.underline ?? true
  };
}

function textStyleForRun(
  cell: SpreadsheetRenderCell,
  runStyle: SpreadsheetRenderTextRun["style"]
): SpreadsheetRenderCellStyle {
  const style = { ...cell.style, ...runStyle };
  if (!cell.link) {
    return style;
  }

  return {
    ...style,
    color: style.color ?? LINK_TEXT_COLOR,
    underline: style.underline ?? true
  };
}

function baseTextY(
  rect: XlsxCellRect,
  style: SpreadsheetRenderCellStyle
): number {
  const fontSize = style.fontSizePx ?? 14;
  switch (style.verticalAlign) {
    case "top":
      return rect.y + CELL_PADDING_Y + fontSize;
    case "bottom":
      return rect.y + rect.height - CELL_PADDING_Y;
    case "middle":
    default:
      return rect.y + rect.height / 2 + fontSize / 2 - 2;
  }
}

function runTextY(
  rect: XlsxCellRect,
  cellStyle: SpreadsheetRenderCellStyle,
  runStyle: SpreadsheetRenderTextRun["style"]
): number {
  const y = baseTextY(rect, cellStyle);
  const fontSize = cellStyle.fontSizePx ?? 14;
  if (runStyle.verticalScript === "superscript") {
    return y - fontSize * 0.35;
  }
  if (runStyle.verticalScript === "subscript") {
    return y + fontSize * 0.18;
  }

  return y;
}

function runBaselineY(
  baseY: number,
  cellStyle: SpreadsheetRenderCellStyle,
  runStyle: SpreadsheetRenderTextRun["style"]
): number {
  const fontSize = fontSizeFromStyle({ ...cellStyle, ...runStyle });
  if (runStyle.verticalScript === "superscript") {
    return baseY - fontSize * 0.35;
  }
  if (runStyle.verticalScript === "subscript") {
    return baseY + fontSize * 0.18;
  }

  return baseY;
}

function textX(
  rect: XlsxCellRect,
  style: SpreadsheetRenderCellStyle,
  textWidth: number
): number {
  const indentPx = style.indentPx ?? 0;
  switch (style.horizontalAlign) {
    case "center":
      return rect.x + (rect.width - textWidth) / 2;
    case "right":
      return rect.x + rect.width - CELL_PADDING_X - indentPx - textWidth;
    default:
      return rect.x + CELL_PADDING_X + indentPx;
  }
}

function pointKey(row: number, col: number): string {
  return `${row}:${col}`;
}

function isInsideMerge(
  layout: XlsxSheetLayout,
  row: number,
  col: number
): boolean {
  return Boolean(
    createSheetMergeIndex(layout.resolvedSheet).containing(row, col)
  );
}

function isOverflowBlocked(
  layout: XlsxSheetLayout,
  row: number,
  col: number
): boolean {
  const cell = layout.resolvedSheet.cellMap[pointKey(row, col)];
  if (cell && (hasCellText(cell) || cell.clipboardText || cell.formula)) {
    return true;
  }

  return isInsideMerge(layout, row, col);
}

function extendClipRight(
  layout: XlsxSheetLayout,
  row: number,
  startCol: number,
  requiredWidth: number
): number {
  let width = 0;
  for (
    let col = startCol;
    col < layout.resolvedSheet.columnCount && width < requiredWidth;
    col += 1
  ) {
    if (isOverflowBlocked(layout, row, col)) {
      break;
    }
    width += layout.resolvedSheet.columns[col]?.widthPx ?? 0;
  }

  return width;
}

function extendClipLeft(
  layout: XlsxSheetLayout,
  row: number,
  startCol: number,
  requiredWidth: number
): number {
  let width = 0;
  for (let col = startCol; col >= 0 && width < requiredWidth; col -= 1) {
    if (isOverflowBlocked(layout, row, col)) {
      break;
    }
    width += layout.resolvedSheet.columns[col]?.widthPx ?? 0;
  }

  return width;
}

function runWidth(
  ctx: CanvasRenderingContext2D,
  cellStyle: SpreadsheetRenderCellStyle,
  run: SpreadsheetRenderTextRun
): number {
  ctx.font = fontFromStyle({ ...cellStyle, ...run.style });
  return measureCanvasTextWidth(ctx, run.text);
}

function cellTextWidth(
  ctx: CanvasRenderingContext2D,
  cell: SpreadsheetRenderCell
): number {
  const runs = cell.richText?.filter((run) => run.text) ?? [];
  if (runs.length > 0) {
    return runs.reduce(
      (width, run) => width + runWidth(ctx, cell.style, run),
      0
    );
  }

  ctx.font = fontFromStyle(cell.style);
  return measureCanvasTextWidth(ctx, visiblePlainTextFromCell(cell));
}

export function cellTextClipRect(
  ctx: CanvasRenderingContext2D,
  layout: XlsxSheetLayout,
  cell: SpreadsheetRenderCell,
  rect: XlsxCellRect,
  options: XlsxCellTextClipOptions = {}
): XlsxCellRect {
  const horizontalAlign = cell.style.horizontalAlign ?? "left";
  // Keep fallback clip path aligned with RowCoverAccessor: no overflow from merge cells.
  if (
    options.allowOverflow === false ||
    shouldLayoutAsMultiline(cell) ||
    !hasCellText(cell) ||
    createSheetMergeIndex(layout.resolvedSheet).containing(cell.row, cell.col)
  ) {
    return rect;
  }

  ctx.save();
  const textWidth = cellTextWidth(ctx, cell);
  ctx.restore();

  const nextCol = cell.col + (cell.colSpan ?? 1);
  if (horizontalAlign === "center") {
    const overflowWidth = textWidth - rect.width;
    if (overflowWidth <= 0) {
      return rect;
    }
    const leftWidth = extendClipLeft(
      layout,
      cell.row,
      cell.col - 1,
      overflowWidth / 2
    );
    const rightWidth = extendClipRight(
      layout,
      cell.row,
      nextCol,
      overflowWidth / 2
    );
    return {
      ...rect,
      width: rect.width + leftWidth + rightWidth,
      x: rect.x - leftWidth
    };
  }

  const requiredWidth =
    CELL_PADDING_X + (cell.style.indentPx ?? 0) + textWidth + CELL_PADDING_X;
  const overflowWidth = requiredWidth - rect.width;
  if (overflowWidth <= 0) {
    return rect;
  }

  if (horizontalAlign === "right") {
    const leftWidth = extendClipLeft(
      layout,
      cell.row,
      cell.col - 1,
      overflowWidth
    );
    return {
      ...rect,
      width: rect.width + leftWidth,
      x: rect.x - leftWidth
    };
  }

  const rightWidth = extendClipRight(layout, cell.row, nextCol, overflowWidth);
  return { ...rect, width: rect.width + rightWidth };
}

function drawTextDecoration(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  style: SpreadsheetRenderCellStyle | SpreadsheetRenderTextRun["style"]
): void {
  if (!style.underline && !style.strike) {
    return;
  }

  const fontSize = fontSizeFromStyle(style);
  ctx.save();
  ctx.strokeStyle = style.color ?? DEFAULT_TEXT_COLOR;
  ctx.lineWidth = Math.max(1, fontSize / 14);
  if (style.underline) {
    ctx.beginPath();
    ctx.moveTo(x, y + 2);
    ctx.lineTo(x + width, y + 2);
    ctx.stroke();
  }
  if (style.strike) {
    ctx.beginPath();
    ctx.moveTo(x, y - fontSize * 0.32);
    ctx.lineTo(x + width, y - fontSize * 0.32);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSingleText(
  ctx: CanvasRenderingContext2D,
  cell: SpreadsheetRenderCell,
  rect: XlsxCellRect
): void {
  const text = visiblePlainTextFromCell(cell);
  if (!text) {
    return;
  }

  const style = textStyleForCell(cell);
  ctx.font = fontFromStyle(style);
  ctx.fillStyle = style.color ?? DEFAULT_TEXT_COLOR;
  const textWidth = measureCanvasTextWidth(ctx, text);
  const x = textX(rect, cell.style, textWidth);
  const y = baseTextY(rect, style);
  ctx.fillText(text, x, y);
  drawTextDecoration(ctx, x, y, textWidth, style);
}

function maxFontSizeFromLine(
  cellStyle: SpreadsheetRenderCellStyle,
  line: ReturnType<typeof layoutCellPlainText>["lines"][number]
): number {
  return line.runs.reduce(
    (fontSize, run) =>
      Math.max(fontSize, fontSizeFromStyle({ ...cellStyle, ...run.style })),
    fontSizeFromStyle(cellStyle)
  );
}

function multilineVerticalAlign(
  cell: SpreadsheetRenderCell,
  contentHeight: number,
  blockHeight: number
): SpreadsheetRenderCellStyle["verticalAlign"] {
  const isMergedCell = (cell.rowSpan ?? 1) > 1 || (cell.colSpan ?? 1) > 1;
  if ((cell.style.wrapText || isMergedCell) && blockHeight > contentHeight) {
    return "top";
  }

  return cell.style.verticalAlign;
}

function drawMultilineText(
  ctx: CanvasRenderingContext2D,
  cell: SpreadsheetRenderCell,
  rect: XlsxCellRect,
  precomputedLayout?: ReturnType<typeof layoutCellPlainText>
): void {
  const layout =
    precomputedLayout ?? layoutCellPlainText(ctx, cell, rect.width);
  const contentHeight = Math.max(0, rect.height - CELL_PADDING_Y * 2);
  const verticalAlign = multilineVerticalAlign(
    cell,
    contentHeight,
    layout.blockHeightPx
  );
  let currentTopOffset =
    verticalAlign === "bottom"
      ? rect.y + rect.height - CELL_PADDING_Y - layout.blockHeightPx
      : verticalAlign === "middle"
        ? rect.y +
          CELL_PADDING_Y +
          Math.max(0, (contentHeight - layout.blockHeightPx) / 2)
        : rect.y + CELL_PADDING_Y;

  for (const line of layout.lines) {
    const x = textX(rect, cell.style, line.widthPx);
    const fontSize = maxFontSizeFromLine(cell.style, line);
    const baseY =
      currentTopOffset +
      Math.max(fontSize, (line.lineHeightPx + fontSize) / 2 - 2);
    let runX = x;
    for (const run of line.runs) {
      const style = textStyleForRun(cell, run.style);
      const y = runBaselineY(baseY, cell.style, run.style);
      ctx.font = fontFromStyle(style);
      ctx.fillStyle = style.color ?? cell.style.color ?? DEFAULT_TEXT_COLOR;
      ctx.fillText(run.text, runX, y);
      drawTextDecoration(ctx, runX, y, run.widthPx, style);
      runX += run.widthPx;
    }
    currentTopOffset += line.lineHeightPx;
  }
}

function drawRichText(
  ctx: CanvasRenderingContext2D,
  cell: SpreadsheetRenderCell,
  rect: XlsxCellRect
): void {
  const runs = cell.richText?.filter((run) => run.text) ?? [];
  if (runs.length === 0) {
    drawSingleText(ctx, cell, rect);
    return;
  }

  const totalWidth = runs.reduce(
    (width, run) => width + runWidth(ctx, cell.style, run),
    0
  );
  let x = textX(rect, cell.style, totalWidth);
  for (const run of runs) {
    const style = textStyleForRun(cell, run.style);
    ctx.font = fontFromStyle(style);
    ctx.fillStyle = style.color ?? cell.style.color ?? DEFAULT_TEXT_COLOR;
    const y = runTextY(rect, cell.style, run.style);
    const width = measureCanvasTextWidth(ctx, run.text);
    ctx.fillText(run.text, x, y);
    drawTextDecoration(ctx, x, y, width, style);
    x += width;
  }
}

export function drawCellText(
  ctx: CanvasRenderingContext2D,
  layout: XlsxSheetLayout,
  cell: SpreadsheetRenderCell,
  rect: XlsxCellRect,
  options: XlsxCellTextClipOptions = {},
  precomputedClipRect?: XlsxCellRect,
  precomputedTextLayout?: ReturnType<typeof layoutCellPlainText>
): void {
  const clipRect =
    precomputedClipRect ?? cellTextClipRect(ctx, layout, cell, rect, options);
  ctx.save();
  ctx.beginPath();
  ctx.rect(
    clipRect.x + 2,
    clipRect.y + 1,
    Math.max(0, clipRect.width - 4),
    Math.max(0, clipRect.height - 2)
  );
  ctx.clip();
  ctx.textBaseline = "alphabetic";
  if (shouldLayoutAsMultiline(cell)) {
    drawMultilineText(ctx, cell, rect, precomputedTextLayout);
  } else {
    drawRichText(ctx, cell, rect);
  }
  ctx.restore();
}

/** Each paragraph of a shape is drawn like the text of a wrapped cell. */
export function drawShapeText(
  ctx: CanvasRenderingContext2D,
  text: SpreadsheetRenderShapeText,
  rect: XlsxCellRect
): void {
  const width = Math.max(
    0,
    rect.width - text.insetLeftPx - text.insetRightPx + CELL_PADDING_X * 2
  );
  const paragraphs = text.paragraphs.map(({ horizontalAlign, runs }) => {
    const cell: SpreadsheetRenderCell = {
      clipboardText: "",
      col: 0,
      formattedText: "",
      id: "",
      richText: runs,
      row: 0,
      style: {
        fontSizePx: runs[0]?.style.fontSizePx,
        horizontalAlign,
        verticalAlign: "top",
        wrapText: text.wrapText
      }
    };
    return { cell, layout: layoutCellPlainText(ctx, cell, width) };
  });
  const height = paragraphs.reduce(
    (total, { layout }) => total + layout.blockHeightPx,
    0
  );
  const free = Math.max(
    0,
    rect.height - text.insetTopPx - text.insetBottomPx - height
  );
  let y =
    rect.y +
    text.insetTopPx +
    (text.verticalAlign === "middle"
      ? free / 2
      : text.verticalAlign === "bottom"
        ? free
        : 0);
  ctx.textBaseline = "alphabetic";
  for (const { cell, layout } of paragraphs) {
    drawMultilineText(
      ctx,
      cell,
      {
        height: layout.blockHeightPx,
        width,
        x: rect.x + text.insetLeftPx - CELL_PADDING_X,
        y: y - CELL_PADDING_Y
      },
      layout
    );
    y += layout.blockHeightPx;
  }
}
