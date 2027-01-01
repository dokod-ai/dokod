import type { FileViewerPresentationEngine } from "../../core/index.ts";
import { PptxSlideRenderer } from "@dokod/office-render/pptx";
import "@dokod/office-render/styles/pptx.css";
import { createPptxPreviewService } from "@dokod/office-preview";

/** The host supplies deployment paths; FileViewer owns engine construction. */
export function createFileViewerPresentationEngine(
  assetBaseUrl: string
): FileViewerPresentationEngine {
  return {
    async open({ buffer, fileName, mimeType, signal }) {
      signal.throwIfAborted();
      const service = createPptxPreviewService({ assetBaseUrl });
      const preview = await service.createPreview({
        bytes: buffer,
        name: fileName,
        mimeType,
        extension: "pptx"
      });
      if (signal.aborted) {
        service.disposePreview(preview.resourceSessionId);
        signal.throwIfAborted();
      }
      const presentation = preview.renderPresentation;
      const slides = presentation.slides.filter((slide) => !slide.hidden);
      let disposed = false;
      return {
        metadata: { kind: "presentation", pageCount: slides.length },
        pages: slides.map((slide) => ({
          id: slide.id,
          width: presentation.slideWidthPx,
          height: presentation.slideHeightPx
        })),
        renderPage(index) {
          if (disposed) throw new Error("Presentation is disposed");
          const slide = slides[index];
          if (!slide) throw new Error("Unknown presentation page");
          return (
            <PptxSlideRenderer
              slide={slide}
              width={presentation.slideWidthPx}
              height={presentation.slideHeightPx}
            />
          );
        },
        dispose() {
          disposed = true;
          service.disposePreview(preview.resourceSessionId);
        }
      };
    }
  };
}
