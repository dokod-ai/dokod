import { drawXlsxBaseFrame } from "./canvas-renderer";
import {
  createXlsxCollectEngine,
  type XlsxCanvasFrame,
  type XlsxCollectEngineOptions
} from "./collect-engine";
import {
  drawXlsxInteractionFrame,
  drawXlsxSelectionFrame
} from "./draw-selection";
import type { XlsxSheetLayout } from "./layout";
import type { XlsxCanvasRendererOptions } from "./render-options";

const VIEWPORT_BUFFER_PX = 160;

export class XlsxCanvasRenderer {
  private readonly collectEngine;
  private options: XlsxCanvasRendererOptions;

  constructor(
    layout: XlsxSheetLayout,
    options: XlsxCanvasRendererOptions = {}
  ) {
    this.options = options;
    this.collectEngine = createXlsxCollectEngine(layout, this.collectOptions());
  }

  updateOptions(options: XlsxCanvasRendererOptions): void {
    this.options = { ...this.options, ...options };
    this.collectEngine.updateOptions(this.collectOptions());
  }

  collectFrame(): XlsxCanvasFrame {
    return this.collectEngine.collectFrame();
  }

  collectFrameScroll(
    previous: XlsxCanvasFrame,
    viewport: NonNullable<XlsxCollectEngineOptions["viewport"]>
  ): XlsxCanvasFrame {
    return this.collectEngine.collectFrameScroll(previous, viewport);
  }

  renderBaseCanvas(
    ctx: CanvasRenderingContext2D,
    frame = this.collectFrame()
  ): void {
    drawXlsxBaseFrame(ctx, frame, this.options);
  }

  renderInteractionCanvas(
    ctx: CanvasRenderingContext2D,
    frame = this.collectFrame()
  ): void {
    drawXlsxInteractionFrame(ctx, frame, this.options);
  }

  renderCanvas(
    ctx: CanvasRenderingContext2D,
    frame = this.collectFrame()
  ): void {
    drawXlsxBaseFrame(ctx, frame, this.options);
    drawXlsxSelectionFrame(ctx, frame, this.options);
  }

  private collectOptions(): XlsxCollectEngineOptions {
    return {
      bufferPx: this.options.bufferPx ?? VIEWPORT_BUFFER_PX,
      viewport: this.options.viewport
    };
  }
}

export function createXlsxCanvasRenderer(
  layout: XlsxSheetLayout,
  options: XlsxCanvasRendererOptions = {}
): XlsxCanvasRenderer {
  return new XlsxCanvasRenderer(layout, options);
}
