import type { WorkspaceFileViewerRegistry } from "../core/index.ts";
import { mimeTypesFromExtensions, probePresetContent } from "./extensions.ts";
import { liteFileViewerExtensions } from "./presetManifests.generated.ts";

// These are readable source formats; MDX is shown as source, never evaluated.
const sourceExtensions = ["cxx", "kts", "lua", "pl", "mdx", "xhtml"] as const;
// JPEG XL has no JS fallback decoder in preset-lite; native JXL is routed directly
// via browser capability detection. HEIC/HEIF relies on heic2any's eval-based worker,
// which is blocked by strict CSP and hangs silently, so exclude them to degrade
// cleanly to the unsupported-preview / download state.
const excludedLiteExtensions: ReadonlySet<string> = new Set([
  "heic",
  "heif",
  "jxl"
]);
const supportedLiteExtensions = liteFileViewerExtensions.filter(
  (extension) => !excludedLiteExtensions.has(extension)
);
const extraLiteMimeTypes = ["image/vnd.microsoft.icon"] as const;

const loadLiteFileViewerRuntime = async (assetBaseUrl?: string) => {
  const { liteRenderers } = await import("@file-viewer/preset-lite");
  return {
    assetBaseUrl,
    preset: {
      ...liteRenderers,
      renderers: liteRenderers.renderers.map((renderer) => ({
        ...renderer,
        definitions: renderer.definitions?.map((definition) =>
          definition.id === "code"
            ? {
                ...definition,
                extensions: [
                  ...(definition.extensions ?? []),
                  ...sourceExtensions
                ]
              }
            : definition.id === "image"
              ? {
                  ...definition,
                  extensions: (definition.extensions ?? []).filter(
                    (extension) => !excludedLiteExtensions.has(extension)
                  )
                }
              : definition
        )
      }))
    }
  };
};

export function registerLiteFileViewers(
  registry: WorkspaceFileViewerRegistry,
  assetBaseUrl?: string
): void {
  registry.register({
    id: "flyfish.preset-lite",
    extensions: [...supportedLiteExtensions, ...sourceExtensions],
    mimeTypes: [
      ...mimeTypesFromExtensions(supportedLiteExtensions),
      ...extraLiteMimeTypes
    ],
    priority: 100,
    probe: probePresetContent,
    capabilities: { readonly: true },
    renderer: {
      kind: "flyfish",
      load: () => loadLiteFileViewerRuntime(assetBaseUrl),
      rendererId: "preset-lite"
    }
  });
}
