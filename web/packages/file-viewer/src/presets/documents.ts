import type { WorkspaceFileViewerRegistry } from "../core/fileViewerRegistry.ts";
import type { FileViewerContentEngine } from "../core/contentEngine.ts";

export function registerDocumentFileViewers(
  registry: WorkspaceFileViewerRegistry,
  load: (
    kind: "docx" | "xlsx" | "csv" | "tsv"
  ) => Promise<FileViewerContentEngine>
): void {
  for (const [kind, mime] of [
    [
      "docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ],
    [
      "xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    ],
    ["csv", "text/csv"],
    ["tsv", "text/tab-separated-values"]
  ] as const) {
    registry.register({
      id: `dokod.${kind}`,
      extensions: kind === "xlsx" ? ["xlsx", "xlsm"] : [kind],
      mimeTypes:
        kind === "xlsx"
          ? [mime, "application/vnd.ms-excel.sheet.macroenabled.12"]
          : [mime],
      priority: 300,
      capabilities: { readonly: true },
      renderer: {
        kind: "host",
        hostKind: "content",
        rendererId: `dokod.${kind}`,
        load: () => load(kind)
      }
    });
  }
}
