import type { WorkspaceFileViewerRegistry } from "../core/fileViewerRegistry.ts";

export function registerTiffFileViewer(
  registry: WorkspaceFileViewerRegistry
): void {
  registry.register({
    id: "dokod.tiff",
    extensions: ["tif", "tiff"],
    mimeTypes: ["image/tiff", "image/tif", "image/x-tiff"],
    priority: 300,
    capabilities: { readonly: true, zoom: true },
    renderer: {
      kind: "host",
      hostKind: "presentation",
      rendererId: "dokod.tiff",
      load: async () => (await import("../tiff/engine.tsx")).tiffEngine
    }
  });
}
