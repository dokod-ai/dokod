import { isWorkspaceHtmlFile } from "@dokod/file-viewer/core";
import { warmHtmlPreviewRuntime } from "./htmlPreview";

const DIRECT_RASTER_IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif|svg|bmp|ico|jxl)$/iu;
const DIRECT_RASTER_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/avif-sequence",
  "image/apng",
  "image/svg+xml",
  "image/bmp",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/jxl",
]);

type FileViewerCatalogRuntimeModule = typeof import("./fileViewerCatalogRuntime");

let catalogRuntimePromise: Promise<FileViewerCatalogRuntimeModule> | null = null;

export function loadFileViewerCatalogRuntime(): Promise<FileViewerCatalogRuntimeModule> {
  catalogRuntimePromise ??= import("./fileViewerCatalogRuntime").catch((error) => {
    catalogRuntimePromise = null;
    throw error;
  });
  return catalogRuntimePromise;
}

export function warmFileViewerForResource(fileName: string, mimeType?: string): void {
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (
    DIRECT_RASTER_IMAGE_MIMES.has(normalizedMime) ||
    (!normalizedMime && DIRECT_RASTER_IMAGE_EXT_RE.test(fileName)) ||
    (normalizedMime === "application/octet-stream" && DIRECT_RASTER_IMAGE_EXT_RE.test(fileName))
  ) {
    return;
  }
  if (isWorkspaceHtmlFile(fileName, mimeType)) {
    warmHtmlPreviewRuntime();
  }
  void loadFileViewerCatalogRuntime()
    .then((runtime) => {
      runtime.preloadDefaultFileViewerRenderer(fileName, mimeType);
    })
    .catch(() => {});
}
