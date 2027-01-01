import type {
  SpreadsheetRenderBorderSide,
  SpreadsheetRenderCellStyle,
  SpreadsheetRenderDiagonalBorder,
  SpreadsheetRenderTextRun,
  SpreadsheetRenderTextStyle
} from "@dokod/office-render/xlsx/model";
import { numberFromString, truthyOoxml } from "../shared/ooxml-units";
import type {
  OoxmlXlsxCell,
  OoxmlXlsxDifferentialFormat,
  OoxmlXlsxRichTextRun
} from "./ooxml-xlsx-types";

const PX_PER_POINT = 96 / 72;

export function pointsToPx(value: string | undefined): number | undefined {
  const points = numberFromString(value);
  return points === undefined ? undefined : points * PX_PER_POINT;
}

export function spreadsheetColumnWidthToPx(
  value: string | undefined
): number | undefined {
  const width = numberFromString(value);
  if (width === undefined) {
    return undefined;
  }

  return Math.max(0, Math.round(width * 7 + 5));
}

export function colorFromXlsx(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  if (!normalized || normalized === "auto" || normalized === "none") {
    return undefined;
  }

  if (/^[0-9a-f]{8}$/iu.test(normalized)) {
    return `#${normalized.slice(2)}`;
  }

  if (/^[0-9a-f]{6}$/iu.test(normalized)) {
    return `#${normalized}`;
  }

  return undefined;
}

export function firstColor(
  ...values: Array<string | undefined>
): string | undefined {
  for (const value of values) {
    const color = colorFromXlsx(value);
    if (color) {
      return color;
    }
  }

  return undefined;
}

function borderWidthFromStyle(style: string | undefined): number | undefined {
  switch (style) {
    case "hair":
      return 0.5;
    case "medium":
    case "mediumDashDot":
    case "mediumDashDotDot":
    case "mediumDashed":
    case "slantDashDot":
      return 2;
    case "thick":
      return 3;
    case "dashDot":
    case "dashDotDot":
    case "dashed":
    case "dotted":
    case "double":
    case "thin":
      return 1;
    default:
      return undefined;
  }
}

function borderRenderStyleFromOoxml(
  style: string | undefined
): SpreadsheetRenderBorderSide["style"] | undefined {
  switch (style) {
    case "dashDot":
    case "mediumDashDot":
    case "slantDashDot":
      return "dashDot";
    case "dashDotDot":
    case "mediumDashDotDot":
      return "dashDotDot";
    case "dashed":
    case "mediumDashed":
      return "dashed";
    case "dotted":
      return "dotted";
    case "double":
      return "double";
    case "hair":
      return "hair";
    case "medium":
    case "thick":
    case "thin":
      return "solid";
    default:
      return undefined;
  }
}

export function borderSide(
  style: string | undefined,
  colorRgb: string | undefined,
  tintedRgb: string | undefined
): SpreadsheetRenderBorderSide | undefined {
  const widthPx = borderWidthFromStyle(style);
  if (widthPx === undefined) {
    return undefined;
  }

  return {
    color: firstColor(tintedRgb, colorRgb) ?? "#d7dce3",
    style: borderRenderStyleFromOoxml(style),
    widthPx
  };
}

export function diagonalBorderSide(
  style: string | undefined,
  colorRgb: string | undefined,
  tintedRgb: string | undefined,
  up: string | undefined,
  down: string | undefined
): SpreadsheetRenderDiagonalBorder | undefined {
  const side = borderSide(style, colorRgb, tintedRgb);
  if (!side || (!truthyOoxml(up) && !truthyOoxml(down))) {
    return undefined;
  }

  return {
    ...side,
    down: truthyOoxml(down),
    up: truthyOoxml(up)
  };
}

export function styleFromDifferentialFormat(
  format: OoxmlXlsxDifferentialFormat
): SpreadsheetRenderCellStyle {
  const fillPattern = format.fillPatternType?.trim();
  const foregroundFill = firstColor(
    format.fillForegroundThemeTintedRgb,
    format.fillForegroundRgb
  );
  const backgroundFill = firstColor(
    format.fillBackgroundThemeTintedRgb,
    format.fillBackgroundRgb
  );

  return {
    backgroundColor:
      fillPattern && fillPattern !== "none"
        ? (foregroundFill ?? backgroundFill)
        : undefined,
    borderBottom: borderSide(
      format.borderBottomStyle,
      format.borderBottomColorRgb,
      format.borderBottomColorThemeTintedRgb
    ),
    borderLeft: borderSide(
      format.borderLeftStyle,
      format.borderLeftColorRgb,
      format.borderLeftColorThemeTintedRgb
    ),
    borderRight: borderSide(
      format.borderRightStyle,
      format.borderRightColorRgb,
      format.borderRightColorThemeTintedRgb
    ),
    borderTop: borderSide(
      format.borderTopStyle,
      format.borderTopColorRgb,
      format.borderTopColorThemeTintedRgb
    ),
    bold: truthyOoxml(format.fontBold),
    color: firstColor(format.fontColorThemeTintedRgb, format.fontColorRgb),
    italic: truthyOoxml(format.fontItalic),
    strike: truthyOoxml(format.fontStrike),
    underline: truthyOoxml(format.fontUnderline)
  };
}

export function mergeCellStyles(
  base: SpreadsheetRenderCellStyle,
  overlay: SpreadsheetRenderCellStyle
): SpreadsheetRenderCellStyle {
  return {
    ...base,
    ...Object.fromEntries(
      Object.entries(overlay).filter(([, value]) => value !== undefined)
    )
  };
}

export function horizontalAlign(
  value: string | undefined
): SpreadsheetRenderCellStyle["horizontalAlign"] {
  switch (value) {
    case "center":
    case "centerContinuous":
      return "center";
    case "right":
      return "right";
    case "left":
      return "left";
    default:
      return undefined;
  }
}

export function verticalAlign(
  value: string | undefined
): SpreadsheetRenderCellStyle["verticalAlign"] {
  switch (value) {
    case "bottom":
      return "bottom";
    case "center":
      return "middle";
    default:
      return "top";
  }
}

function textStyleFromRun(
  run: OoxmlXlsxRichTextRun
): SpreadsheetRenderTextStyle {
  return {
    bold: truthyOoxml(run.bold),
    color: firstColor(run.colorThemeTintedRgb, run.colorRgb),
    fontFamily: run.fontName || undefined,
    fontSizePx: pointsToPx(run.fontSize),
    italic: truthyOoxml(run.italic),
    strike: truthyOoxml(run.strike),
    underline: truthyOoxml(run.underline),
    verticalScript:
      run.vertAlign === "superscript"
        ? "superscript"
        : run.vertAlign === "subscript"
          ? "subscript"
          : undefined
  };
}

function defaultHorizontalAlign(
  cell: OoxmlXlsxCell
): SpreadsheetRenderCellStyle["horizontalAlign"] {
  switch (cell.cellType) {
    case "b":
      return "center";
    case "inlineStr":
    case "s":
    case "str":
      return "left";
    default:
      return cell.value?.trim() && Number.isFinite(Number(cell.value))
        ? "right"
        : "left";
  }
}

export function richTextRunsFromCell(
  cell: OoxmlXlsxCell
): SpreadsheetRenderTextRun[] | undefined {
  const runs = cell.richTextRunSummaries?.filter((run) => run.text) ?? [];
  if (runs.length === 0) {
    return undefined;
  }

  return runs.map((run) => ({
    style: textStyleFromRun(run),
    text: run.text ?? ""
  }));
}

export function cellStyleFromOoxml(
  cell: OoxmlXlsxCell
): SpreadsheetRenderCellStyle {
  const fillPattern = cell.resolvedFillPatternType?.trim();
  const foregroundFill = firstColor(
    cell.resolvedFillForegroundThemeTintedRgb,
    cell.resolvedFillForegroundRgb
  );
  const backgroundFill = firstColor(
    cell.resolvedFillBackgroundThemeTintedRgb,
    cell.resolvedFillBackgroundRgb
  );

  return {
    backgroundColor:
      fillPattern && fillPattern !== "none"
        ? (foregroundFill ?? backgroundFill)
        : undefined,
    borderBottom: borderSide(
      cell.resolvedBorderBottomStyle,
      cell.resolvedBorderBottomColorRgb,
      cell.resolvedBorderBottomColorThemeTintedRgb
    ),
    borderDiagonal: diagonalBorderSide(
      cell.resolvedBorderDiagonalStyle,
      cell.resolvedBorderDiagonalColorRgb,
      cell.resolvedBorderDiagonalColorThemeTintedRgb,
      cell.resolvedBorderDiagonalUp,
      cell.resolvedBorderDiagonalDown
    ),
    borderLeft: borderSide(
      cell.resolvedBorderLeftStyle,
      cell.resolvedBorderLeftColorRgb,
      cell.resolvedBorderLeftColorThemeTintedRgb
    ),
    borderRight: borderSide(
      cell.resolvedBorderRightStyle,
      cell.resolvedBorderRightColorRgb,
      cell.resolvedBorderRightColorThemeTintedRgb
    ),
    borderTop: borderSide(
      cell.resolvedBorderTopStyle,
      cell.resolvedBorderTopColorRgb,
      cell.resolvedBorderTopColorThemeTintedRgb
    ),
    bold: truthyOoxml(cell.resolvedFontBold),
    color: firstColor(
      cell.resolvedFontColorThemeTintedRgb,
      cell.resolvedFontColorRgb
    ),
    fontFamily: cell.resolvedFontName || undefined,
    fontSizePx: pointsToPx(cell.resolvedFontSize),
    horizontalAlign:
      horizontalAlign(cell.horizontalAlignment) ?? defaultHorizontalAlign(cell),
    indentPx: (numberFromString(cell.indent) ?? 0) * 9,
    italic: truthyOoxml(cell.resolvedFontItalic),
    strike: truthyOoxml(cell.resolvedFontStrike),
    underline: truthyOoxml(cell.resolvedFontUnderline),
    verticalAlign: verticalAlign(cell.verticalAlignment),
    wrapText: truthyOoxml(cell.wrapText)
  };
}
