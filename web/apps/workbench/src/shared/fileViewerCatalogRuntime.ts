import { fileViewerAssets } from "./fileViewerAssets";
import { createDefaultFileViewerCatalog } from "@dokod/file-viewer/presets";
import { preloadFileViewerRenderer } from "@dokod/file-viewer/react";

export const defaultFileViewerCatalog = createDefaultFileViewerCatalog(fileViewerAssets);

export function preloadDefaultFileViewerRenderer(
  fileName: string,
  mimeType?: string,
): void {
  preloadFileViewerRenderer(defaultFileViewerCatalog, fileName, mimeType);
}
