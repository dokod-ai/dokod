import {
  createXlsxCanvasRenderController,
  type XlsxCanvasRenderController
} from "./canvas-render-controller";
import type { XlsxCanvasFrame } from "./collect-engine";
import type { XlsxCanvasImages } from "./draw-extras";
import type { XlsxSheetLayout, XlsxViewportTransform } from "./layout";
import type { XlsxSelectionRange } from "./render-options";
import { prepareXlsxSheetAccessors } from "./sheet-accessors";

export type XlsxPaintCollectMode = "full" | "scroll";

export interface XlsxPaintSessionInput {
  deferDecorations?: boolean;
  images: XlsxCanvasImages;
  layout: XlsxSheetLayout;
  selection: XlsxSelectionRange | undefined;
  viewport: XlsxViewportTransform;
}

/**
 * Sticky paint session: reuse controller/layout across scroll frames and ask the
 * collect engine for a SCROLL collect when the sheet layout has not changed.
 */
export class XlsxPaintSession {
  private controller: XlsxCanvasRenderController | undefined;
  private lastFrame: XlsxCanvasFrame | undefined;
  private lastLayout: XlsxSheetLayout | undefined;

  paint(
    baseContext: CanvasRenderingContext2D,
    interactionContext: CanvasRenderingContext2D,
    input: XlsxPaintSessionInput,
    mode: XlsxPaintCollectMode
  ): void {
    const layoutChanged = this.lastLayout !== input.layout;

    // Sheet calculateRange before collect/paint.
    prepareXlsxSheetAccessors(input.layout.resolvedSheet, baseContext);

    if (!this.controller || layoutChanged) {
      this.controller = createXlsxCanvasRenderController(input.layout, {
        deferDecorations: input.deferDecorations,
        images: input.images,
        selection: input.selection,
        viewport: input.viewport
      });
      this.lastFrame = undefined;
    } else {
      this.controller.updateOptions({
        deferDecorations: input.deferDecorations,
        images: input.images,
        selection: input.selection,
        viewport: input.viewport
      });
    }

    const frame =
      mode === "scroll" && this.lastFrame && !layoutChanged
        ? this.controller.collectFrameScroll(this.lastFrame, input.viewport)
        : this.controller.collectFrame();

    this.lastFrame = frame;
    this.lastLayout = input.layout;

    this.controller.renderBaseCanvas(baseContext, frame);
    this.controller.renderInteractionCanvas(interactionContext, frame);
  }
}

export function createXlsxPaintSession(): XlsxPaintSession {
  return new XlsxPaintSession();
}
