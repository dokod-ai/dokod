import { type XlsxCanvasFrame } from "./collect-engine";
import { drawXlsxBodyCells } from "./draw-body";
import { drawXlsxGridlines, drawXlsxHeaders } from "./draw-chrome";
import {
  drawSceneAutoFilterButtons,
  drawSceneAutoFilterRanges,
  drawSceneFreezeLines,
  drawSceneObjects,
  drawSceneSparklineBars,
  drawSceneSparklineLines,
  drawSceneTables
} from "./draw-extras";
import type { XlsxCellRect } from "./layout";
import type { XlsxCanvasRenderOptions } from "./render-options";

function clipToRect(ctx: CanvasRenderingContext2D, rect: XlsxCellRect): void {
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, Math.max(0, rect.width), Math.max(0, rect.height));
  ctx.clip();
}

export function drawXlsxBaseFrame(
  ctx: CanvasRenderingContext2D,
  frame: XlsxCanvasFrame,
  options: XlsxCanvasRenderOptions = {}
): void {
  const { viewportAreas, scene } = frame;
  const width = viewportAreas.viewportWidthPx;
  const height = viewportAreas.viewportHeightPx;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  clipToRect(ctx, viewportAreas.bodyClipRect());
  drawXlsxGridlines(ctx, frame);
  drawSceneTables(ctx, scene.tables);
  drawSceneAutoFilterRanges(ctx, scene.autoFilterRanges);
  drawXlsxBodyCells(ctx, frame, { deferDecorations: options.deferDecorations });
  drawSceneSparklineBars(ctx, scene.sparklineBars);
  drawSceneSparklineLines(ctx, scene.sparklineLines);
  drawSceneAutoFilterButtons(ctx, scene.autoFilterButtons);
  drawSceneObjects(ctx, scene.objects, options.images);
  ctx.restore();
  drawXlsxHeaders(ctx, frame);
  drawSceneFreezeLines(ctx, scene.freezeLines);
}
