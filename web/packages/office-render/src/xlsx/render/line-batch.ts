import type { SpreadsheetRenderBorderSide } from "../model";
import type { XlsxCellRect } from "./layout";

const STROKE_BATCH_SIZE = 1000;

export interface BatchedLineSegment {
  side: SpreadsheetRenderBorderSide;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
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

function lineStyleHash(side: SpreadsheetRenderBorderSide): string {
  return `${side.style ?? "solid"}|${side.widthPx}|${side.color}`;
}

function styleHashPriority(hash: string): number {
  const style = hash.split("|")[0];
  switch (style) {
    case "hair":
      return 1;
    case "dashDot":
      return 2;
    case "dashDotDot":
      return 3;
    case "dotted":
      return 4;
    case "dashed":
      return 5;
    case "solid":
      return 6;
    case "double":
      return 13;
    default:
      return 0;
  }
}

function clipToRect(ctx: CanvasRenderingContext2D, rect: XlsxCellRect): void {
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, Math.max(0, rect.width), Math.max(0, rect.height));
  ctx.clip();
}

/**
 * Sheet LineRenderer idea: group by style hash, one path + stroke per batch,
 * with a half-pixel translate for crisp 1px lines.
 */
export function strokeBatchedLines(
  ctx: CanvasRenderingContext2D,
  segments: BatchedLineSegment[],
  clipRect?: XlsxCellRect
): void {
  if (segments.length === 0) {
    return;
  }

  const groups = new Map<string, BatchedLineSegment[]>();
  for (const segment of segments) {
    const hash = lineStyleHash(segment.side);
    const group = groups.get(hash);
    if (group) {
      group.push(segment);
    } else {
      groups.set(hash, [segment]);
    }
  }

  const hashes = [...groups.keys()].sort(
    (left, right) => styleHashPriority(left) - styleHashPriority(right)
  );

  ctx.save();
  if (clipRect) {
    clipToRect(ctx, clipRect);
  }
  // Sheet LineRenderer crisp-pixel bias; skip when the context is a test stub.
  if (typeof ctx.translate === "function") {
    ctx.translate(-0.5, -0.5);
  }

  for (const hash of hashes) {
    const group = groups.get(hash);
    const side = group?.[0]?.side;
    if (!group || !side) {
      continue;
    }

    ctx.strokeStyle = side.color;
    ctx.lineWidth = Math.max(1, side.widthPx);
    if (typeof ctx.setLineDash === "function") {
      ctx.setLineDash(dashPatternForBorderSide(side));
    }
    // Sheet LineRenderer: one beginPath, accumulate segments, stroke every ~1000.
    for (let index = 0; index < group.length; index += STROKE_BATCH_SIZE) {
      const chunk = group.slice(index, index + STROKE_BATCH_SIZE);
      ctx.beginPath();
      for (const segment of chunk) {
        ctx.moveTo(segment.x1, segment.y1);
        ctx.lineTo(segment.x2, segment.y2);
      }
      ctx.stroke();
    }
  }

  ctx.restore();
}
