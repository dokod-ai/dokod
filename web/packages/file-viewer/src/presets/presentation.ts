import type { FileViewerPresentationEngine } from "../core/presentationEngine.ts";
import type { WorkspaceFileViewerRegistry } from "../core/fileViewerRegistry.ts";

export function registerPresentationFileViewer(
  registry: WorkspaceFileViewerRegistry,
  load: () => Promise<FileViewerPresentationEngine>
): void {
  registry.register({
    id: "dokod.presentation",
    extensions: ["pptx"],
    mimeTypes: [
      "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    ],
    priority: 300,
    capabilities: { readonly: true, zoom: true },
    renderer: {
      kind: "host",
      hostKind: "presentation",
      rendererId: "dokod.presentation",
      load
    }
  });
}
