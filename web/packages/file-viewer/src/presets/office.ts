import type { WorkspaceFileViewerRegistry } from "../core/index.ts";
import { mimeTypesFromExtensions, probePresetContent } from "./extensions.ts";
import { officeFileViewerExtensions } from "./presetManifests.generated.ts";

// preset-office routes ODP through @file-viewer/renderer-word's openDocument.js,
// which strips slide layouts and images into plain text. Exclude ODP so callers
// degrade cleanly to the unsupported-preview / download state.
const excludedOfficeExtensions: ReadonlySet<string> = new Set(["odp"]);
const supportedOfficeExtensions = officeFileViewerExtensions.filter(
  (extension) => !excludedOfficeExtensions.has(extension)
);

const loadOfficeFileViewerRuntime = async (assetBaseUrl?: string) => {
  const { officeRenderers } = await import("@file-viewer/preset-office");
  return {
    assetBaseUrl,
    preset: {
      ...officeRenderers,
      renderers: officeRenderers.renderers.map((renderer) => ({
        ...renderer,
        definitions: renderer.definitions?.map((definition) => ({
          ...definition,
          extensions: definition.extensions?.filter(
            (extension) => !excludedOfficeExtensions.has(extension)
          )
        }))
      }))
    }
  };
};

export function registerOfficeFileViewers(
  registry: WorkspaceFileViewerRegistry,
  assetBaseUrl?: string
): void {
  registry.register({
    id: "flyfish.preset-office",
    extensions: supportedOfficeExtensions,
    mimeTypes: mimeTypesFromExtensions(supportedOfficeExtensions),
    priority: 200,
    probe: probePresetContent,
    capabilities: { readonly: true, search: true, zoom: true },
    renderer: {
      kind: "flyfish",
      load: () => loadOfficeFileViewerRuntime(assetBaseUrl),
      rendererId: "preset-office"
    }
  });
}
