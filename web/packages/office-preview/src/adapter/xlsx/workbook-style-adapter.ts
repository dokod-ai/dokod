import type { SpreadsheetRenderCellStyle } from "@dokod/office-render/xlsx/model";
import { numberFromString, truthyOoxml } from "../shared/ooxml-units";
import type {
  OoxmlXlsxBorder,
  OoxmlXlsxCellStyle,
  OoxmlXlsxFill,
  OoxmlXlsxFont
} from "./ooxml-xlsx-types";
import {
  borderSide,
  diagonalBorderSide,
  firstColor,
  horizontalAlign,
  pointsToPx,
  verticalAlign
} from "./style-adapter";

export interface XlsxWorkbookStyleTables {
  borders?: OoxmlXlsxBorder[];
  cellStyles?: OoxmlXlsxCellStyle[];
  fills?: OoxmlXlsxFill[];
  fonts?: OoxmlXlsxFont[];
}

function indexFromString(value: string | undefined): number | undefined {
  const parsed = numberFromString(value);
  return parsed === undefined ? undefined : Math.max(0, Math.round(parsed));
}

function itemById<T>(
  items: T[] | undefined,
  id: string | undefined
): T | undefined {
  const index = indexFromString(id);
  return index === undefined ? undefined : items?.[index];
}

function hasRenderStyle(style: SpreadsheetRenderCellStyle): boolean {
  return Boolean(
    style.backgroundColor ||
    style.borderBottom ||
    style.borderDiagonal ||
    style.borderLeft ||
    style.borderRight ||
    style.borderTop ||
    style.bold ||
    style.color ||
    style.fontFamily ||
    style.fontSizePx ||
    style.horizontalAlign ||
    style.indentPx ||
    style.italic ||
    style.strike ||
    style.underline ||
    style.verticalAlign ||
    style.wrapText
  );
}

export function cellStyleFromWorkbookStyleIndex(
  styleIndex: string | undefined,
  tables: XlsxWorkbookStyleTables
): SpreadsheetRenderCellStyle | undefined {
  const style = itemById(tables.cellStyles, styleIndex);
  if (!style) {
    return undefined;
  }

  const fill = itemById(tables.fills, style.fillId);
  const font = itemById(tables.fonts, style.fontId);
  const border = itemById(tables.borders, style.borderId);
  const fillPattern = fill?.patternType?.trim();
  const foregroundFill = firstColor(
    fill?.foregroundThemeTintedRgb,
    fill?.foregroundRgb
  );
  const backgroundFill = firstColor(
    fill?.backgroundThemeTintedRgb,
    fill?.backgroundRgb
  );
  const applyFill =
    truthyOoxml(style.applyFill) || indexFromString(style.fillId) !== undefined;
  const applyFont =
    truthyOoxml(style.applyFont) || indexFromString(style.fontId) !== undefined;
  const applyBorder =
    truthyOoxml(style.applyBorder) ||
    indexFromString(style.borderId) !== undefined;
  const applyAlignment =
    truthyOoxml(style.applyAlignment) ||
    Boolean(
      style.horizontalAlignment ||
      style.verticalAlignment ||
      style.wrapText ||
      style.indent
    );

  const renderStyle: SpreadsheetRenderCellStyle = {
    backgroundColor:
      applyFill && fillPattern && fillPattern !== "none"
        ? (foregroundFill ?? backgroundFill)
        : undefined,
    borderBottom: applyBorder
      ? borderSide(
          border?.bottomStyle,
          border?.bottomColorRgb,
          border?.bottomColorThemeTintedRgb
        )
      : undefined,
    borderDiagonal: applyBorder
      ? diagonalBorderSide(
          border?.diagonalStyle,
          border?.diagonalColorRgb,
          border?.diagonalColorThemeTintedRgb,
          border?.diagonalUp,
          border?.diagonalDown
        )
      : undefined,
    borderLeft: applyBorder
      ? borderSide(
          border?.leftStyle,
          border?.leftColorRgb,
          border?.leftColorThemeTintedRgb
        )
      : undefined,
    borderRight: applyBorder
      ? borderSide(
          border?.rightStyle,
          border?.rightColorRgb,
          border?.rightColorThemeTintedRgb
        )
      : undefined,
    borderTop: applyBorder
      ? borderSide(
          border?.topStyle,
          border?.topColorRgb,
          border?.topColorThemeTintedRgb
        )
      : undefined,
    bold: applyFont ? truthyOoxml(font?.bold) : undefined,
    color: applyFont
      ? firstColor(font?.colorThemeTintedRgb, font?.colorRgb)
      : undefined,
    fontFamily: applyFont ? font?.name || undefined : undefined,
    fontSizePx: applyFont ? pointsToPx(font?.size) : undefined,
    horizontalAlign: applyAlignment
      ? horizontalAlign(style.horizontalAlignment)
      : undefined,
    indentPx: applyAlignment
      ? (numberFromString(style.indent) ?? 0) * 9
      : undefined,
    italic: applyFont ? truthyOoxml(font?.italic) : undefined,
    strike: applyFont ? truthyOoxml(font?.strike) : undefined,
    underline: applyFont ? truthyOoxml(font?.underline) : undefined,
    verticalAlign: applyAlignment
      ? verticalAlign(style.verticalAlignment)
      : undefined,
    wrapText: applyAlignment ? truthyOoxml(style.wrapText) : undefined
  };

  return hasRenderStyle(renderStyle) ? renderStyle : undefined;
}
