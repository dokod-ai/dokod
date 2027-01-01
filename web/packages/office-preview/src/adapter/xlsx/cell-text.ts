import { dateText } from "@dokod/office-render/date-text";
import { numberFromString, truthyOoxml } from "../shared/ooxml-units";
import type { OoxmlXlsxCell, OoxmlXlsxWorkbook } from "./ooxml-xlsx-types";

export function usesDate1904(workbook: OoxmlXlsxWorkbook | undefined): boolean {
  return truthyOoxml(workbook?.workbookPropertiesSummary?.date1904) ?? false;
}

export function displayTextFromCell(
  cell: OoxmlXlsxCell,
  date1904: boolean
): string {
  const text =
    cell.displayText ||
    cell.formattedText ||
    cell.inlineText ||
    cell.value ||
    "";
  // The converter leaves a date without a year or a day as its number.
  const isUnformattedNumber =
    text === cell.value && (!cell.cellType || cell.cellType === "n");
  return (
    (isUnformattedNumber &&
      dateText(numberFromString(text), cell.numberFormatCode, date1904)) ||
    text
  );
}
