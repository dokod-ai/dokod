import {
  createXlsxCanvasRenderer,
  type XlsxCanvasRenderer
} from "./canvas-renderer-service";
import type { XlsxCanvasFrame } from "./collect-engine";
import type { XlsxSheetLayout, XlsxViewportTransform } from "./layout";
import type { XlsxCanvasRendererOptions } from "./render-options";

export enum XlsxCanvasRenderMode {
  FULL = "full",
  SCROLL = "scroll"
}

export class XlsxCanvasRenderController {
  readonly canvasRenderer: XlsxCanvasRenderer;
  private renderType = XlsxCanvasRenderMode.FULL;

  constructor(
    layout: XlsxSheetLayout,
    private options: XlsxCanvasRendererOptions = {}
  ) {
    this.canvasRenderer = createXlsxCanvasRenderer(layout, options);
  }

  updateOptions(options: XlsxCanvasRendererOptions): void {
    this.options = { ...this.options, ...options };
    this.canvasRenderer.updateOptions(this.options);
  }

  collectFrame(): XlsxCanvasFrame {
    this.renderType = XlsxCanvasRenderMode.FULL;
    return this.canvasRenderer.collectFrame();
  }

  collectFrameScroll(
    previous: XlsxCanvasFrame,
    viewport: XlsxViewportTransform
  ): XlsxCanvasFrame {
    this.renderType = XlsxCanvasRenderMode.SCROLL;
    this.updateOptions({ viewport });
    return this.canvasRenderer.collectFrameScroll(previous, viewport);
  }

  getCanvasRenderer(): XlsxCanvasRenderer {
    return this.canvasRenderer;
  }

  getRenderType(): XlsxCanvasRenderMode {
    return this.renderType;
  }

  renderBaseCanvas(
    ctx: CanvasRenderingContext2D,
    frame?: XlsxCanvasFrame
  ): void {
    this.canvasRenderer.renderBaseCanvas(ctx, frame);
  }

  renderInteractionCanvas(
    ctx: CanvasRenderingContext2D,
    frame?: XlsxCanvasFrame
  ): void {
    this.canvasRenderer.renderInteractionCanvas(ctx, frame);
  }

  renderCanvas(ctx: CanvasRenderingContext2D, frame?: XlsxCanvasFrame): void {
    this.canvasRenderer.renderCanvas(ctx, frame);
  }
}

export function createXlsxCanvasRenderController(
  layout: XlsxSheetLayout,
  options: XlsxCanvasRendererOptions = {}
): XlsxCanvasRenderController {
  return new XlsxCanvasRenderController(layout, options);
}
