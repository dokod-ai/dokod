import type { SpreadsheetRenderWorkbook } from "@dokod/office-render/xlsx/model";
import { chartMapFromSummaries } from "./chart-adapter";
import { themeColorSchemeFromOoxml } from "../shared/theme-colors";
import { usesDate1904 } from "./cell-text";
import { arrayOfRecords, isRecord } from "./guards";
import type { OoxmlXlsxSheet, OoxmlXlsxWorkbook } from "./ooxml-xlsx-types";
import { adaptXlsxSheet } from "./sheet-adapter";

export interface AdaptOoxmlXlsxOptions {
  resolveResourceUrl?: (
    partPath: string,
    contentType?: string
  ) => string | undefined;
}

function activeSheetIndexFromWorkbook(model: OoxmlXlsxWorkbook): number {
  const selectedIndex = arrayOfRecords<OoxmlXlsxSheet>(model.sheets).findIndex(
    (sheet) =>
      sheet.sheetViewSummaries?.some((view) => view.tabSelected === "1")
  );

  return selectedIndex >= 0 ? selectedIndex : 0;
}

export function adaptOoxmlXlsxToRenderWorkbook(
  model: unknown,
  options: AdaptOoxmlXlsxOptions = {}
): SpreadsheetRenderWorkbook {
  if (!isRecord(model) || model.kind !== "workbook") {
    throw new Error("OOXML adapter expected a workbook model");
  }

  const parsed = model as OoxmlXlsxWorkbook;
  const workbook: OoxmlXlsxWorkbook = {
    ...parsed,
    themeColorScheme: themeColorSchemeFromOoxml(
      parsed.themeColors?.map(({ rgb, schemeName }) => ({
        name: schemeName,
        rgb
      }))
    )
  };
  const chartMap = chartMapFromSummaries(
    workbook.chartSummaries ?? [],
    workbook
  );
  const sheets = arrayOfRecords<OoxmlXlsxSheet>(workbook.sheets).map(
    (sheet, index) =>
      adaptXlsxSheet(sheet, index, {
        chartMap,
        date1904: usesDate1904(workbook),
        differentialFormats: workbook.differentialFormats ?? [],
        resolveResourceUrl: options.resolveResourceUrl,
        styleTables: workbook,
        themeColorScheme: workbook.themeColorScheme,
        themeFormatScheme: workbook.themeFormatScheme
      })
  );

  return {
    activeSheetIndex: Math.min(
      activeSheetIndexFromWorkbook(workbook),
      Math.max(0, sheets.length - 1)
    ),
    kind: "spreadsheet-render-workbook",
    sheets
  };
}
