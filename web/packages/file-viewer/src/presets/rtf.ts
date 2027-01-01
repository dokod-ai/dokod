import type { WorkspaceFileViewerRegistry } from "../core/fileViewerRegistry.ts";
import { hasRtfSignature } from "../rtf/parseRtfStructure.ts";

export const WORKSPACE_RTF_RENDERER_ID = "dokod.rtf";

export function registerRtfFileViewer(
  registry: WorkspaceFileViewerRegistry
): void {
  registry.register({
    id: WORKSPACE_RTF_RENDERER_ID,
    extensions: ["rtf"],
    mimeTypes: ["application/rtf", "text/rtf"],
    priority: 300,
    capabilities: { readonly: true },
    probe: ({ bytes }) => bytes === undefined || hasRtfSignature(bytes),
    renderer: {
      kind: "host",
      hostKind: "content",
      rendererId: WORKSPACE_RTF_RENDERER_ID,
      load: async () => (await import("../rtf/engine.tsx")).rtfEngine,
    },
  });
}
