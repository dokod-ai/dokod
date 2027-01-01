import type { FileViewerPresentation } from "../core/presentationEngine.ts";
import { FileViewerSession } from "./fileViewerSession.ts";

export class PresentationSession extends FileViewerSession<FileViewerPresentation> {
  constructor() {
    super((document) => {
      if (
        !document.pages.length ||
        document.pages.some(
          (page) =>
            !Number.isFinite(page.width) ||
            !Number.isFinite(page.height) ||
            page.width <= 0 ||
            page.height <= 0
        )
      )
        throw new Error("Presentation has no valid visible pages");
    });
  }
}
