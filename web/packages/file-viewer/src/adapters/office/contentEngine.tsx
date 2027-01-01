import type { FileViewerContentEngine } from "../../core/index.ts";
import { DocxRenderer } from "@dokod/office-render/docx";
import "@dokod/office-render/styles/docx.css";
import "@dokod/office-render/styles/xlsx.css";
import { createDelimitedWorkbook } from "./delimited-workbook.ts";
import type { SpreadsheetRenderWorkbook } from "@dokod/office-render/xlsx";
import { XlsxRenderer } from "@dokod/office-render/xlsx";
import { calculateXlsxFormulaEntries } from "@dokod/office-formula-calc/browser";
import { createOoxmlPreviewService } from "@dokod/office-preview";

export function createFileViewerOfficeEngine(
  kind: "docx" | "xlsx" | "csv" | "tsv",
  assets: { assetBaseUrl: string; calcAssetBaseUrl: string }
): FileViewerContentEngine {
  return {
    async open({ buffer, fileName, mimeType, signal }) {
      signal.throwIfAborted();
      if (kind === "csv" || kind === "tsv") {
        const workbook = createDelimitedWorkbook(
          buffer,
          kind === "csv" ? "," : "\t",
          fileName
        );
        signal.throwIfAborted();
        return {
          metadata: { kind: "spreadsheet" },
          render: ({ variant }) => renderWorkbook(workbook, variant),
          dispose() {}
        };
      }
      // Recalculate a preview copy on demand with the pinned formula engine
      // and reuse the unzipped entries directly. Download bytes stay original.
      const calculatedXlsx =
        kind === "xlsx"
          ? await calculateXlsxFormulaEntries(buffer, {
              calcAssetBaseUrl: assets.calcAssetBaseUrl,
              fflateAssetBaseUrl: assets.assetBaseUrl
            })
          : undefined;
      signal.throwIfAborted();
      const service = createOoxmlPreviewService({
        assetBaseUrl: assets.assetBaseUrl
      });
      const preview = await service.createPreview({
        bytes: buffer,
        entries: calculatedXlsx?.entries,
        name: fileName,
        extension: kind,
        mimeType
      });
      if (signal.aborted || preview.documentKind !== kind) {
        service.disposePreview(preview.resourceSessionId);
        signal.throwIfAborted();
        throw new Error(`Expected ${kind}, received ${preview.documentKind}`);
      }
      return {
        metadata: { kind: kind === "docx" ? "docx" : "spreadsheet" },
        render({ labels, variant }) {
          if (preview.documentKind === "docx")
            return (
              <div className="min-h-full bg-[var(--file-viewer-surface,var(--background-panel))] px-4 py-6">
                <DocxRenderer
                  document={preview.renderDocument}
                  maxPages={variant === "card" ? 1 : undefined}
                />
              </div>
            );
          if (preview.documentKind === "xlsx")
            return renderWorkbook(
              preview.renderWorkbook,
              variant,
              labels?.noSheets
            );
          throw new Error("Unsupported Office document");
        },
        dispose() {
          service.disposePreview(preview.resourceSessionId);
        }
      };
    }
  };
}

function renderWorkbook(
  workbook: SpreadsheetRenderWorkbook,
  variant: string | undefined,
  noSheetsLabel?: string
) {
  return (
    <section
      inert={variant === "card"}
      className="h-full min-h-0 bg-[var(--file-viewer-surface,var(--background-fronted))]"
    >
      <XlsxRenderer
        noSheetsLabel={noSheetsLabel}
        showStatusBar={variant !== "card"}
        workbook={
          variant === "card"
            ? {
                ...workbook,
                activeSheetIndex: 0,
                sheets: workbook.sheets.slice(0, 1)
              }
            : workbook
        }
      />
    </section>
  );
}
