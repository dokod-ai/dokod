import type { SpreadsheetRenderBorderSide } from "../model";
import type { XlsxCellRect } from "./layout";

const BORDER_ENDPOINT_JOIN_OFFSET_PX = 1;

export type BorderSideKind = "bottom" | "left" | "right" | "top";

export interface BorderLineAnchor {
  col: number;
  row: number;
  side: BorderSideKind;
}

export interface BorderLineCandidate {
  anchor: BorderLineAnchor;
  clipRect: XlsxCellRect;
  side: SpreadsheetRenderBorderSide;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

interface DoubleBorderLineSegment {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

export type DoubleBorderSegments = [
  DoubleBorderLineSegment,
  DoubleBorderLineSegment
];

/**
 * Sheet-aligned border style lookup.
 * - getHorizontalBorderStyle(topRow, col): bottom edge of cell (topRow, col)
 * - getVerticalBorderStyle(leftCol, row): right edge of cell (row, leftCol)
 */
export interface BorderStyleLookup {
  getDiagBorderStyle?(
    row: number,
    col: number,
    isDiagUp: boolean
  ): SpreadsheetRenderBorderSide["style"] | undefined;
  getHorizontalBorderStyle(
    topRow: number,
    col: number
  ): SpreadsheetRenderBorderSide["style"] | undefined;
  getVerticalBorderStyle(
    leftCol: number,
    row: number
  ): SpreadsheetRenderBorderSide["style"] | undefined;
}

function isDoubleStyle(
  style: SpreadsheetRenderBorderSide["style"] | undefined
): boolean {
  return style === "double";
}

function singleHorizontalStartOffset(
  lookup: BorderStyleLookup,
  col: number,
  row: number,
  isTop: boolean
): number {
  const left = isTop
    ? lookup.getHorizontalBorderStyle(row - 1, col - 1)
    : lookup.getHorizontalBorderStyle(row, col - 1);
  const top = isTop
    ? lookup.getVerticalBorderStyle(col - 1, row - 1)
    : lookup.getVerticalBorderStyle(col - 1, row);
  const bottom = isTop
    ? lookup.getVerticalBorderStyle(col - 1, row)
    : lookup.getVerticalBorderStyle(col - 1, row + 1);

  let flag = 0;
  if (isDoubleStyle(left)) {
    flag += 1;
  }
  if (isDoubleStyle(top)) {
    flag += 1;
  }
  if (isDoubleStyle(bottom)) {
    flag += 1;
  }
  if ((isDoubleStyle(top) || isDoubleStyle(bottom)) && flag === 1) {
    return -BORDER_ENDPOINT_JOIN_OFFSET_PX;
  }
  if (flag > 1) {
    return BORDER_ENDPOINT_JOIN_OFFSET_PX;
  }
  return 0;
}

function singleHorizontalEndOffset(
  lookup: BorderStyleLookup,
  col: number,
  row: number,
  isTop: boolean
): number {
  const right = isTop
    ? lookup.getHorizontalBorderStyle(row - 1, col + 1)
    : lookup.getHorizontalBorderStyle(row, col + 1);
  const top = isTop
    ? lookup.getVerticalBorderStyle(col, row - 1)
    : lookup.getVerticalBorderStyle(col, row);
  const bottom = isTop
    ? lookup.getVerticalBorderStyle(col, row)
    : lookup.getVerticalBorderStyle(col, row + 1);

  let flag = 0;
  if (isDoubleStyle(right)) {
    flag += 1;
  }
  if (isDoubleStyle(top)) {
    flag += 1;
  }
  if (isDoubleStyle(bottom)) {
    flag += 1;
  }
  if ((isDoubleStyle(top) || isDoubleStyle(bottom)) && flag === 1) {
    return BORDER_ENDPOINT_JOIN_OFFSET_PX;
  }
  if (flag > 1) {
    return -BORDER_ENDPOINT_JOIN_OFFSET_PX;
  }
  return 0;
}

function singleVerticalStartOffset(
  lookup: BorderStyleLookup,
  col: number,
  row: number,
  isLeft: boolean
): number {
  const top = isLeft
    ? lookup.getVerticalBorderStyle(col - 1, row - 1)
    : lookup.getVerticalBorderStyle(col, row - 1);
  const left = isLeft
    ? lookup.getHorizontalBorderStyle(row - 1, col - 1)
    : lookup.getHorizontalBorderStyle(row - 1, col);
  const right = isLeft
    ? lookup.getHorizontalBorderStyle(row - 1, col)
    : lookup.getHorizontalBorderStyle(row - 1, col + 1);

  let flag = 0;
  if (isDoubleStyle(top)) {
    flag += 1;
  }
  if (isDoubleStyle(left)) {
    flag += 1;
  }
  if (isDoubleStyle(right)) {
    flag += 1;
  }
  if ((isDoubleStyle(left) || isDoubleStyle(right)) && flag === 1) {
    return -BORDER_ENDPOINT_JOIN_OFFSET_PX;
  }
  if (flag > 1) {
    return BORDER_ENDPOINT_JOIN_OFFSET_PX;
  }
  return 0;
}

function singleVerticalEndOffset(
  lookup: BorderStyleLookup,
  col: number,
  row: number,
  isLeft: boolean
): number {
  const bottom = isLeft
    ? lookup.getVerticalBorderStyle(col - 1, row + 1)
    : lookup.getVerticalBorderStyle(col, row + 1);
  const left = isLeft
    ? lookup.getHorizontalBorderStyle(row, col - 1)
    : lookup.getHorizontalBorderStyle(row, col);
  const right = isLeft
    ? lookup.getHorizontalBorderStyle(row, col)
    : lookup.getHorizontalBorderStyle(row, col + 1);

  let flag = 0;
  if (isDoubleStyle(bottom)) {
    flag += 1;
  }
  if (isDoubleStyle(left)) {
    flag += 1;
  }
  if (isDoubleStyle(right)) {
    flag += 1;
  }
  if ((isDoubleStyle(left) || isDoubleStyle(right)) && flag === 1) {
    return BORDER_ENDPOINT_JOIN_OFFSET_PX;
  }
  if (flag > 1) {
    return -BORDER_ENDPOINT_JOIN_OFFSET_PX;
  }
  return 0;
}

export function borderWithAdjustedDoubleJoins(
  candidate: BorderLineCandidate,
  lookup: BorderStyleLookup
): BorderLineCandidate {
  if (candidate.side.style === "double") {
    return candidate;
  }

  const { col, row, side } = candidate.anchor;
  if (side === "top" || side === "bottom") {
    const isTop = side === "top";
    return {
      ...candidate,
      x1: candidate.x1 + singleHorizontalStartOffset(lookup, col, row, isTop),
      x2: candidate.x2 + singleHorizontalEndOffset(lookup, col, row, isTop)
    };
  }
  if (side === "left" || side === "right") {
    const isLeft = side === "left";
    return {
      ...candidate,
      y1: candidate.y1 + singleVerticalStartOffset(lookup, col, row, isLeft),
      y2: candidate.y2 + singleVerticalEndOffset(lookup, col, row, isLeft)
    };
  }

  return candidate;
}

function horizontalDoubleEndpointOffsets(
  above: boolean,
  below: boolean,
  endpoint: "end" | "start",
  hasNonEmptySingleNeighbor = false
): { lower: number; upper: number } {
  if (above && below) {
    const offset =
      endpoint === "start"
        ? BORDER_ENDPOINT_JOIN_OFFSET_PX
        : -BORDER_ENDPOINT_JOIN_OFFSET_PX;
    return { lower: offset, upper: offset };
  }
  if (above) {
    return endpoint === "start"
      ? {
          lower: -BORDER_ENDPOINT_JOIN_OFFSET_PX,
          upper: BORDER_ENDPOINT_JOIN_OFFSET_PX
        }
      : {
          lower: BORDER_ENDPOINT_JOIN_OFFSET_PX,
          upper: -BORDER_ENDPOINT_JOIN_OFFSET_PX
        };
  }
  if (below) {
    return endpoint === "start"
      ? {
          lower: BORDER_ENDPOINT_JOIN_OFFSET_PX,
          upper: -BORDER_ENDPOINT_JOIN_OFFSET_PX
        }
      : {
          lower: -BORDER_ENDPOINT_JOIN_OFFSET_PX,
          upper: BORDER_ENDPOINT_JOIN_OFFSET_PX
        };
  }
  // Sheet double horizontal start case 4: non-double but non-empty neighbors nudge both lines.
  if (endpoint === "start" && hasNonEmptySingleNeighbor) {
    return {
      lower: BORDER_ENDPOINT_JOIN_OFFSET_PX,
      upper: BORDER_ENDPOINT_JOIN_OFFSET_PX
    };
  }
  return { lower: 0, upper: 0 };
}

function verticalDoubleEndpointOffsets(
  left: boolean,
  right: boolean,
  endpoint: "end" | "start"
): { leftLine: number; rightLine: number } {
  if (left && right) {
    const offset =
      endpoint === "start"
        ? BORDER_ENDPOINT_JOIN_OFFSET_PX
        : -BORDER_ENDPOINT_JOIN_OFFSET_PX;
    return { leftLine: offset, rightLine: offset };
  }
  if (left) {
    return endpoint === "start"
      ? {
          leftLine: BORDER_ENDPOINT_JOIN_OFFSET_PX,
          rightLine: -BORDER_ENDPOINT_JOIN_OFFSET_PX
        }
      : {
          leftLine: -BORDER_ENDPOINT_JOIN_OFFSET_PX,
          rightLine: BORDER_ENDPOINT_JOIN_OFFSET_PX
        };
  }
  if (right) {
    return endpoint === "start"
      ? {
          leftLine: -BORDER_ENDPOINT_JOIN_OFFSET_PX,
          rightLine: BORDER_ENDPOINT_JOIN_OFFSET_PX
        }
      : {
          leftLine: BORDER_ENDPOINT_JOIN_OFFSET_PX,
          rightLine: -BORDER_ENDPOINT_JOIN_OFFSET_PX
        };
  }
  return { leftLine: 0, rightLine: 0 };
}

function horizontalDoubleJoins(
  lookup: BorderStyleLookup,
  col: number,
  row: number,
  isTop: boolean,
  endpoint: "end" | "start"
): { above: boolean; below: boolean; hasNonEmpty: boolean } {
  if (endpoint === "start") {
    const aboveStyle = isTop
      ? lookup.getVerticalBorderStyle(col - 1, row - 1)
      : lookup.getVerticalBorderStyle(col - 1, row);
    const belowStyle = isTop
      ? lookup.getVerticalBorderStyle(col - 1, row)
      : lookup.getVerticalBorderStyle(col - 1, row + 1);
    return {
      above: isDoubleStyle(aboveStyle),
      below: isDoubleStyle(belowStyle),
      hasNonEmpty: aboveStyle !== undefined || belowStyle !== undefined
    };
  }

  const aboveStyle = isTop
    ? lookup.getVerticalBorderStyle(col, row - 1)
    : lookup.getVerticalBorderStyle(col, row);
  const belowStyle = isTop
    ? lookup.getVerticalBorderStyle(col, row)
    : lookup.getVerticalBorderStyle(col, row + 1);
  return {
    above: isDoubleStyle(aboveStyle),
    below: isDoubleStyle(belowStyle),
    hasNonEmpty: aboveStyle !== undefined || belowStyle !== undefined
  };
}

function horizontalDoubleDiagOffsets(
  lookup: BorderStyleLookup,
  col: number,
  row: number,
  isTop: boolean,
  endpoint: "end" | "start"
): { lower: number; upper: number } {
  const getDiag = lookup.getDiagBorderStyle?.bind(lookup);
  if (!getDiag) {
    return { lower: 0, upper: 0 };
  }

  const diagUp = getDiag(row, col, true);
  const diagDown = getDiag(row, col, false);
  const nextDiagUp = getDiag(row + 1, col, true);
  const nextDiagDown = getDiag(row + 1, col, false);
  let inner = 0;
  let outer = 0;

  if (endpoint === "start") {
    if (
      (isTop && isDoubleStyle(diagDown)) ||
      (!isTop && isDoubleStyle(diagUp))
    ) {
      inner += 2;
    }
    if (
      (isTop && isDoubleStyle(nextDiagUp)) ||
      (!isTop && isDoubleStyle(nextDiagDown))
    ) {
      outer += 2;
    }
  } else {
    if (
      (isTop && isDoubleStyle(diagUp)) ||
      (!isTop && isDoubleStyle(diagDown))
    ) {
      inner -= 2;
    }
    if (
      (isTop && isDoubleStyle(nextDiagDown)) ||
      (!isTop && isDoubleStyle(nextDiagUp))
    ) {
      outer -= 2;
    }
  }

  // isTop: inner = lower, outer = upper; bottom: inner = upper, outer = lower
  return isTop
    ? { lower: inner, upper: outer }
    : { lower: outer, upper: inner };
}

function verticalDoubleJoins(
  lookup: BorderStyleLookup,
  col: number,
  row: number,
  isLeft: boolean,
  endpoint: "end" | "start"
): { left: boolean; right: boolean } {
  if (endpoint === "start") {
    const left = isLeft
      ? isDoubleStyle(lookup.getHorizontalBorderStyle(row - 1, col - 1))
      : isDoubleStyle(lookup.getHorizontalBorderStyle(row - 1, col));
    const right = isLeft
      ? isDoubleStyle(lookup.getHorizontalBorderStyle(row - 1, col))
      : isDoubleStyle(lookup.getHorizontalBorderStyle(row - 1, col + 1));
    return { left, right };
  }

  const left = isLeft
    ? isDoubleStyle(lookup.getHorizontalBorderStyle(row, col - 1))
    : isDoubleStyle(lookup.getHorizontalBorderStyle(row, col));
  const right = isLeft
    ? isDoubleStyle(lookup.getHorizontalBorderStyle(row, col))
    : isDoubleStyle(lookup.getHorizontalBorderStyle(row, col + 1));
  return { left, right };
}

export function doubleBorderSegmentsForCandidate(
  candidate: BorderLineCandidate,
  lookup: BorderStyleLookup
): DoubleBorderSegments | undefined {
  if (candidate.side.style !== "double") {
    return undefined;
  }

  const offset = Math.max(1, candidate.side.widthPx);
  const { col, row, side } = candidate.anchor;

  if (side === "top" || side === "bottom") {
    const isTop = side === "top";
    const startJoins = horizontalDoubleJoins(lookup, col, row, isTop, "start");
    const endJoins = horizontalDoubleJoins(lookup, col, row, isTop, "end");
    const startOffsets = horizontalDoubleEndpointOffsets(
      startJoins.above,
      startJoins.below,
      "start",
      !startJoins.above && !startJoins.below && startJoins.hasNonEmpty
    );
    const endOffsets = horizontalDoubleEndpointOffsets(
      endJoins.above,
      endJoins.below,
      "end"
    );
    const diagStart = horizontalDoubleDiagOffsets(
      lookup,
      col,
      row,
      isTop,
      "start"
    );
    const diagEnd = horizontalDoubleDiagOffsets(lookup, col, row, isTop, "end");
    return [
      {
        x1: candidate.x1 + startOffsets.upper + diagStart.upper,
        x2: candidate.x2 + endOffsets.upper + diagEnd.upper,
        y1: candidate.y1 - offset,
        y2: candidate.y2 - offset
      },
      {
        x1: candidate.x1 + startOffsets.lower + diagStart.lower,
        x2: candidate.x2 + endOffsets.lower + diagEnd.lower,
        y1: candidate.y1 + offset,
        y2: candidate.y2 + offset
      }
    ];
  }

  if (side === "left" || side === "right") {
    const isLeft = side === "left";
    const startJoins = verticalDoubleJoins(lookup, col, row, isLeft, "start");
    const endJoins = verticalDoubleJoins(lookup, col, row, isLeft, "end");
    const startOffsets = verticalDoubleEndpointOffsets(
      startJoins.left,
      startJoins.right,
      "start"
    );
    const endOffsets = verticalDoubleEndpointOffsets(
      endJoins.left,
      endJoins.right,
      "end"
    );
    return [
      {
        x1: candidate.x1 - offset,
        x2: candidate.x2 - offset,
        y1: candidate.y1 + startOffsets.leftLine,
        y2: candidate.y2 + endOffsets.leftLine
      },
      {
        x1: candidate.x1 + offset,
        x2: candidate.x2 + offset,
        y1: candidate.y1 + startOffsets.rightLine,
        y2: candidate.y2 + endOffsets.rightLine
      }
    ];
  }

  return undefined;
}
