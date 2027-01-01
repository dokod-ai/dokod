import type { WorkspaceFileViewerRegistry } from "../core/index.ts";

export const WORKSPACE_ARCHIVE_RENDERER_ID = "dokod.archive";

export function registerArchiveFileViewers(
  registry: WorkspaceFileViewerRegistry
): void {
  registry.register({
    id: WORKSPACE_ARCHIVE_RENDERER_ID,
    extensions: ["zip"],
    mimeTypes: ["application/zip", "application/x-zip-compressed"],
    priority: 300,
    capabilities: { readonly: true },
    probe: ({ bytes }) =>
      bytes === undefined ||
      (bytes.byteLength >= 4 &&
        bytes[0] === 0x50 &&
        bytes[1] === 0x4b &&
        [0x03, 0x05, 0x07].includes(bytes[2] ?? -1) &&
        [0x04, 0x06, 0x08].includes(bytes[3] ?? -1)),
    renderer: {
      hostKind: "archive",
      kind: "host",
      rendererId: WORKSPACE_ARCHIVE_RENDERER_ID
    }
  });
}
