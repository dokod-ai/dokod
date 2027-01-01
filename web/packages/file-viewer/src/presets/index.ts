import { createWorkspaceFileViewerRegistry } from "../core/index.ts";
import { registerTiffFileViewer } from "./tiff.ts";
import { registerRtfFileViewer } from "./rtf.ts";
import { registerArchiveFileViewers } from "./archive.ts";
import { registerLiteFileViewers } from "./lite.ts";
import { registerOfficeFileViewers } from "./office.ts";
import { registerDocumentFileViewers } from "./documents.ts";
import { registerPresentationFileViewer } from "./presentation.ts";

export interface FileViewerPresetOptions {
  readonly flyfishEnabled?: boolean;
  readonly assetBaseUrl?: string;
  readonly officeAssets?: {
    readonly assetBaseUrl: string;
    readonly calcAssetBaseUrl: string;
  };
}

/** Default product composition. Consumers can create their own registry instead. */
export function createDefaultWorkspaceFileViewerCatalog(
  options: FileViewerPresetOptions = {}
) {
  const registry = createWorkspaceFileViewerRegistry();
  registerDefaultFileViewers(registry, options);
  return registry.seal();
}

export const createDefaultFileViewerCatalog =
  createDefaultWorkspaceFileViewerCatalog;

/** Hosts supply deployment paths; this package owns the shared engine recipe. */
export function registerDefaultFileViewers(
  registry: import("../core/index.ts").WorkspaceFileViewerRegistry,
  options: FileViewerPresetOptions = {}
): void {
  const officeAssets = options.officeAssets;
  if (officeAssets) {
    registerDocumentFileViewers(registry, async (kind) => {
      const { createFileViewerOfficeEngine } =
        await import("../adapters/office/contentEngine.tsx");
      return createFileViewerOfficeEngine(kind, officeAssets);
    });
    registerPresentationFileViewer(registry, async () => {
      const { createFileViewerPresentationEngine } =
        await import("../adapters/office/presentationEngine.tsx");
      return createFileViewerPresentationEngine(officeAssets.assetBaseUrl);
    });
  }
  registerArchiveFileViewers(registry);
  registerTiffFileViewer(registry);
  registerRtfFileViewer(registry);
  if (options.flyfishEnabled !== false) {
    registerLiteFileViewers(registry, options.assetBaseUrl);
    registerOfficeFileViewers(registry, options.assetBaseUrl);
  }
}
