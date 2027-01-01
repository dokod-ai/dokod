import type {
  SpreadsheetRenderCell,
  SpreadsheetRenderCellStyle,
  SpreadsheetRenderTextRun
} from "../model";
import {
  getCachedCellTextLayout,
  setCachedCellTextLayout
} from "./text-layout-cache";
import { measureCanvasTextWidth } from "./text-measure-cache";

export const CELL_PADDING_X = 4;
export const CELL_PADDING_Y = 3;
export const DEFAULT_TEXT_COLOR = "#111827";

export interface XlsxCellTextLine {
  lineHeightPx: number;
  runs: XlsxCellTextLineRun[];
  text: string;
  widthPx: number;
}

export interface XlsxCellTextLineRun {
  style: SpreadsheetRenderTextRun["style"];
  text: string;
  widthPx: number;
}

export interface XlsxCellTextLayout {
  blockHeightPx: number;
  lineHeightPx: number;
  lines: XlsxCellTextLine[];
}

export function fontSizeFromStyle(
  style: SpreadsheetRenderCellStyle | SpreadsheetRenderTextRun["style"]
): number {
  const baseSize = style.fontSizePx ?? 14;
  return style.verticalScript ? baseSize * 0.66 : baseSize;
}

export function fontFromStyle(
  style: SpreadsheetRenderCellStyle | SpreadsheetRenderTextRun["style"]
): string {
  const italic = style.italic ? "italic " : "";
  const weight = style.bold ? "700 " : "";
  const size = `${Math.round(fontSizeFromStyle(style))}px`;
  const family = style.fontFamily
    ? `"${style.fontFamily}", Calibri, Arial, sans-serif`
    : "Calibri, Arial, sans-serif";

  return `${italic}${weight}${size} ${family}`;
}

export function lineHeightFromStyle(
  style: SpreadsheetRenderCellStyle | SpreadsheetRenderTextRun["style"]
): number {
  return Math.max(12, Math.ceil(fontSizeFromStyle(style) * 1.25));
}

function textRunStyle(
  cellStyle: SpreadsheetRenderCellStyle,
  runStyle: SpreadsheetRenderTextRun["style"]
): SpreadsheetRenderTextRun["style"] {
  return { ...cellStyle, ...runStyle };
}

export function maxFontSizeFromCell(cell: SpreadsheetRenderCell): number {
  const runs = cell.richText?.filter((run) => run.text) ?? [];
  if (runs.length === 0) {
    return fontSizeFromStyle(cell.style);
  }

  return runs.reduce(
    (max, run) =>
      Math.max(max, fontSizeFromStyle(textRunStyle(cell.style, run.style))),
    fontSizeFromStyle(cell.style)
  );
}

export function estimatedSingleLineTextHeightPx(
  cell: SpreadsheetRenderCell
): number {
  return (
    Math.max(12, Math.ceil(maxFontSizeFromCell(cell) * 1.25)) +
    CELL_PADDING_Y * 2
  );
}

export function hasHardLineBreak(text: string): boolean {
  return /[\r\n]/u.test(text);
}

export function shouldLayoutAsMultiline(cell: SpreadsheetRenderCell): boolean {
  const text = cell.richText?.some((run) => run.text)
    ? cell.richText.map((run) => run.text).join("")
    : visiblePlainTextFromCell(cell);
  return Boolean(text && (cell.style.wrapText || hasHardLineBreak(text)));
}

export function hasCellText(cell: SpreadsheetRenderCell): boolean {
  return Boolean(
    visiblePlainTextFromCell(cell) || cell.richText?.some((run) => run.text)
  );
}

export function visiblePlainTextFromCell(cell: SpreadsheetRenderCell): string {
  return cell.formattedText || cell.link?.display || "";
}

function measureText(ctx: CanvasRenderingContext2D, text: string): number {
  return measureCanvasTextWidth(ctx, text);
}

function sameRunStyle(
  left: SpreadsheetRenderTextRun["style"],
  right: SpreadsheetRenderTextRun["style"]
): boolean {
  return (
    left.bold === right.bold &&
    left.color === right.color &&
    left.fontFamily === right.fontFamily &&
    left.fontSizePx === right.fontSizePx &&
    left.italic === right.italic &&
    left.strike === right.strike &&
    left.underline === right.underline &&
    left.verticalScript === right.verticalScript
  );
}

function styledRunsFromCell(
  cell: SpreadsheetRenderCell
): SpreadsheetRenderTextRun[] {
  const richRuns = cell.richText?.filter((run) => run.text) ?? [];
  if (richRuns.length > 0) {
    return richRuns;
  }

  return [{ style: {}, text: visiblePlainTextFromCell(cell) }];
}

function measureRunText(
  ctx: CanvasRenderingContext2D,
  cellStyle: SpreadsheetRenderCellStyle,
  runStyle: SpreadsheetRenderTextRun["style"],
  text: string
): number {
  ctx.font = fontFromStyle(textRunStyle(cellStyle, runStyle));
  return measureText(ctx, text);
}

function lineHeightForRuns(
  cellStyle: SpreadsheetRenderCellStyle,
  runs: XlsxCellTextLineRun[]
): number {
  if (runs.length === 0) {
    return lineHeightFromStyle(cellStyle);
  }

  return runs.reduce(
    (height, run) =>
      Math.max(height, lineHeightFromStyle(textRunStyle(cellStyle, run.style))),
    lineHeightFromStyle(cellStyle)
  );
}

function pushLineRun(
  ctx: CanvasRenderingContext2D,
  cellStyle: SpreadsheetRenderCellStyle,
  runs: XlsxCellTextLineRun[],
  runStyle: SpreadsheetRenderTextRun["style"],
  text: string
): void {
  if (!text) {
    return;
  }

  const last = runs[runs.length - 1];
  if (last && sameRunStyle(last.style, runStyle)) {
    last.text += text;
    last.widthPx += measureRunText(ctx, cellStyle, runStyle, text);
    return;
  }

  runs.push({
    style: runStyle,
    text,
    widthPx: measureRunText(ctx, cellStyle, runStyle, text)
  });
}

function lineFromRuns(
  cellStyle: SpreadsheetRenderCellStyle,
  runs: XlsxCellTextLineRun[]
): XlsxCellTextLine {
  const text = runs.map((run) => run.text).join("");
  return {
    lineHeightPx: lineHeightForRuns(cellStyle, runs),
    runs,
    text,
    widthPx: runs.reduce((width, run) => width + run.widthPx, 0)
  };
}

function splitLongToken(
  ctx: CanvasRenderingContext2D,
  cellStyle: SpreadsheetRenderCellStyle,
  runStyle: SpreadsheetRenderTextRun["style"],
  token: string,
  maxWidthPx: number
): string[] {
  const parts: string[] = [];
  let current = "";

  for (const char of token) {
    const candidate = current + char;
    if (
      current &&
      measureRunText(ctx, cellStyle, runStyle, candidate) > maxWidthPx
    ) {
      parts.push(current);
      current = char;
    } else {
      current = candidate;
    }
  }

  if (current) {
    parts.push(current);
  }

  return parts;
}

function layoutTextRuns(
  ctx: CanvasRenderingContext2D,
  cell: SpreadsheetRenderCell,
  maxWidthPx: number,
  wrap: boolean
): XlsxCellTextLine[] {
  const lines: XlsxCellTextLine[] = [];
  let currentRuns: XlsxCellTextLineRun[] = [];

  const flushLine = (): void => {
    lines.push(lineFromRuns(cell.style, currentRuns));
    currentRuns = [];
  };

  const appendToken = (
    rawToken: string,
    runStyle: SpreadsheetRenderTextRun["style"]
  ): void => {
    if (!rawToken) {
      return;
    }

    let token = rawToken;
    if (!token) {
      return;
    }

    if (!wrap || maxWidthPx <= 0) {
      pushLineRun(ctx, cell.style, currentRuns, runStyle, token);
      return;
    }

    while (token) {
      const currentWidth = currentRuns.reduce(
        (width, run) => width + run.widthPx,
        0
      );
      const tokenWidth = measureRunText(ctx, cell.style, runStyle, token);
      if (currentWidth + tokenWidth <= maxWidthPx) {
        pushLineRun(ctx, cell.style, currentRuns, runStyle, token);
        return;
      }

      if (currentRuns.length > 0) {
        flushLine();
        continue;
      }

      const parts = splitLongToken(
        ctx,
        cell.style,
        runStyle,
        token,
        maxWidthPx
      );
      if (parts.length <= 1) {
        pushLineRun(ctx, cell.style, currentRuns, runStyle, token);
        return;
      }

      for (const part of parts.slice(0, -1)) {
        pushLineRun(ctx, cell.style, currentRuns, runStyle, part);
        flushLine();
      }
      token = parts[parts.length - 1] ?? "";
    }
  };

  for (const sourceRun of styledRunsFromCell(cell)) {
    const paragraphs = sourceRun.text.replace(/\r\n?/gu, "\n").split("\n");
    paragraphs.forEach((paragraph, index) => {
      const tokens = paragraph.match(/\s+|\S+/gu) ?? [""];
      for (const token of tokens) {
        appendToken(token, sourceRun.style);
      }
      if (index < paragraphs.length - 1) {
        flushLine();
      }
    });
  }

  if (currentRuns.length > 0 || lines.length === 0) {
    flushLine();
  }

  return lines;
}

export function layoutCellPlainText(
  ctx: CanvasRenderingContext2D,
  cell: SpreadsheetRenderCell,
  cellWidthPx: number
): XlsxCellTextLayout {
  const cached = getCachedCellTextLayout(cell, cellWidthPx);
  if (cached) {
    return cached;
  }

  const alignmentIndentPx =
    cell.style.horizontalAlign === "center" ? 0 : (cell.style.indentPx ?? 0);
  const availableWidthPx = Math.max(
    0,
    cellWidthPx - CELL_PADDING_X * 2 - alignmentIndentPx
  );
  const lines = layoutTextRuns(
    ctx,
    cell,
    availableWidthPx,
    Boolean(cell.style.wrapText)
  );
  const lineHeightPx = lines.reduce(
    (height, line) => Math.max(height, line.lineHeightPx),
    lineHeightFromStyle(cell.style)
  );
  const layout = {
    blockHeightPx: lines.reduce(
      (height, line) => height + line.lineHeightPx,
      0
    ),
    lineHeightPx,
    lines
  };
  setCachedCellTextLayout(cell, cellWidthPx, layout);
  return layout;
}

export function measuredCellTextHeightPx(
  ctx: CanvasRenderingContext2D,
  cell: SpreadsheetRenderCell,
  cellWidthPx: number
): number {
  return (
    layoutCellPlainText(ctx, cell, cellWidthPx).blockHeightPx +
    CELL_PADDING_Y * 2
  );
}
