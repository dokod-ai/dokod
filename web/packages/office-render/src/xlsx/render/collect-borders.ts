import type {
  SpreadsheetRenderBorderSide,
  SpreadsheetRenderCell
} from "../model";
import {
  type BorderLineCandidate,
  borderWithAdjustedDoubleJoins,
  doubleBorderSegmentsForCandidate
} from "./border-joins";
import {
  GRID_BORDER_SIDE,
  type SheetBorderResolver
} from "./border-resolver";
import type { XlsxCellRect } from "./layout";
import type { BatchedLineSegment } from "./line-batch";

/**
 * Cell-local border segments produced at collect (sheet body-canvas renderBorder on cache miss).
 * Paint only translates by rect origin and strokes.
 */
export interface XlsxSceneBorderSegment {
  anchor: BorderLineCandidate["anchor"];
  side: SpreadsheetRenderBorderSide;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

function isGridDefaultBorder(side: SpreadsheetRenderBorderSide): boolean {
  return (
    side.color === GRID_BORDER_SIDE.color &&
    side.style === GRID_BORDER_SIDE.style &&
    side.widthPx === GRID_BORDER_SIDE.widthPx
  );
}

function borderCandidate(
  side: SpreadsheetRenderBorderSide | undefined,
  clipRect: XlsxCellRect,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  anchor: BorderLineCandidate["anchor"]
): BorderLineCandidate | undefined {
  if (!side) {
    return undefined;
  }
  return { anchor, clipRect, side, x1, x2, y1, y2 };
}

function toLocal(
  candidate: BorderLineCandidate,
  rect: XlsxCellRect
): BorderLineCandidate {
  return {
    ...candidate,
    x1: candidate.x1 - rect.x,
    x2: candidate.x2 - rect.x,
    y1: candidate.y1 - rect.y,
    y2: candidate.y2 - rect.y
  };
}

function pushSegments(
  out: XlsxSceneBorderSegment[],
  candidate: BorderLineCandidate | undefined,
  resolver: SheetBorderResolver,
  rect: XlsxCellRect
): void {
  if (!candidate || isGridDefaultBorder(candidate.side)) {
    return;
  }
  const local = toLocal(candidate, rect);
  const adjusted = borderWithAdjustedDoubleJoins(local, resolver);
  const doubles = doubleBorderSegmentsForCandidate(adjusted, resolver);
  if (doubles) {
    for (const segment of doubles) {
      out.push({
        anchor: adjusted.anchor,
        side: { ...adjusted.side, style: "solid" },
        x1: segment.x1,
        x2: segment.x2,
        y1: segment.y1,
        y2: segment.y2
      });
    }
    return;
  }
  out.push({
    anchor: adjusted.anchor,
    side: adjusted.side,
    x1: adjusted.x1,
    x2: adjusted.x2,
    y1: adjusted.y1,
    y2: adjusted.y2
  });
}

/**
 * Sheet TransformTable/body collect: owned edges + join adjustment → cell-local segments.
 * Cover suppress is already baked into resolver.showData.
 */
export function collectCellBorderSegments(
  cell: SpreadsheetRenderCell,
  rect: XlsxCellRect,
  clipRect: XlsxCellRect,
  resolver: SheetBorderResolver,
  hung?: {
    borderBottom?: SpreadsheetRenderBorderSide;
    borderRight?: SpreadsheetRenderBorderSide;
  }
): XlsxSceneBorderSegment[] {
  const merge = resolver.mergeContaining(cell.row, cell.col);
  if (
    (merge && (merge.row !== cell.row || merge.col !== cell.col)) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return [];
  }

  const colSpan = merge?.colSpan ?? 1;
  const rowSpan = merge?.rowSpan ?? 1;
  const rightCol = cell.col + colSpan - 1;
  const bottomRow = cell.row + rowSpan - 1;
  const resolved =
    resolver.getBorder(cell.row, cell.col) ??
    resolver.resolve(cell.row, cell.col);
  const right = hung?.borderRight ?? resolved.right;
  const bottom = hung?.borderBottom ?? resolved.bottom;
  const out: XlsxSceneBorderSegment[] = [];

  pushSegments(
    out,
    borderCandidate(
      right,
      clipRect,
      rect.x + rect.width,
      rect.y,
      rect.x + rect.width,
      rect.y + rect.height,
      {
        col: rightCol,
        row: cell.row,
        side: "right"
      }
    ),
    resolver,
    rect
  );
  pushSegments(
    out,
    borderCandidate(
      bottom,
      clipRect,
      rect.x,
      rect.y + rect.height,
      rect.x + rect.width,
      rect.y + rect.height,
      {
        col: cell.col,
        row: bottomRow,
        side: "bottom"
      }
    ),
    resolver,
    rect
  );

  if (cell.col > 0 && cell.style.borderLeft) {
    const owned = (
      resolver.getBorder(cell.row, cell.col - 1) ??
      resolver.resolve(cell.row, cell.col - 1)
    ).right;
    pushSegments(
      out,
      borderCandidate(
        owned,
        clipRect,
        rect.x,
        rect.y,
        rect.x,
        rect.y + rect.height,
        {
          col: cell.col - 1,
          row: cell.row,
          side: "right"
        }
      ),
      resolver,
      rect
    );
  }
  if (cell.row > 0 && cell.style.borderTop) {
    const owned = (
      resolver.getBorder(cell.row - 1, cell.col) ??
      resolver.resolve(cell.row - 1, cell.col)
    ).bottom;
    pushSegments(
      out,
      borderCandidate(
        owned,
        clipRect,
        rect.x,
        rect.y,
        rect.x + rect.width,
        rect.y,
        {
          col: cell.col,
          row: cell.row - 1,
          side: "bottom"
        }
      ),
      resolver,
      rect
    );
  }
  if (cell.row === 0 && cell.style.borderTop) {
    pushSegments(
      out,
      borderCandidate(
        cell.style.borderTop,
        clipRect,
        rect.x,
        rect.y,
        rect.x + rect.width,
        rect.y,
        {
          col: cell.col,
          row: cell.row,
          side: "top"
        }
      ),
      resolver,
      rect
    );
  }
  if (cell.col === 0 && cell.style.borderLeft) {
    pushSegments(
      out,
      borderCandidate(
        cell.style.borderLeft,
        clipRect,
        rect.x,
        rect.y,
        rect.x,
        rect.y + rect.height,
        {
          col: cell.col,
          row: cell.row,
          side: "left"
        }
      ),
      resolver,
      rect
    );
  }

  return out;
}

export function projectBorderSegmentsToViewport(
  segments: XlsxSceneBorderSegment[] | undefined,
  rect: XlsxCellRect
): BatchedLineSegment[] {
  if (!segments?.length) {
    return [];
  }
  return segments.map((segment) => ({
    side: segment.side,
    x1: rect.x + segment.x1,
    x2: rect.x + segment.x2,
    y1: rect.y + segment.y1,
    y2: rect.y + segment.y2
  }));
}
