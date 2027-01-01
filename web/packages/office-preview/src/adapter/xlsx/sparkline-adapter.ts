import type {
  SpreadsheetRenderCell,
  SpreadsheetRenderSparkline
} from "@dokod/office-render/xlsx/model";
import { numberFromString } from "../shared/ooxml-units";
import { cellKey, rangeFromRef } from "./cell-ref";
import type { OoxmlXlsxSparklineGroup } from "./ooxml-xlsx-types";
import { firstColor } from "./style-adapter";

function formulaRange(formula: string | undefined): string | undefined {
  const trimmed = formula?.trim();
  if (!trimmed) {
    return undefined;
  }

  return trimmed.includes("!")
    ? trimmed.slice(trimmed.lastIndexOf("!") + 1).replace(/\$/gu, "")
    : trimmed.replace(/\$/gu, "");
}

function numberFromCell(
  cell: SpreadsheetRenderCell | undefined
): number | undefined {
  if (!cell) {
    return undefined;
  }

  const parsed = numberFromString(cell.clipboardText.replace(/[$,%()]/gu, ""));
  if (parsed === undefined) {
    return undefined;
  }
  return cell.clipboardText.includes("(") ? -parsed : parsed;
}

function valuesForRange(
  rangeRef: string | undefined,
  cellMap: Record<string, SpreadsheetRenderCell>
): number[] {
  const range = rangeFromRef(rangeRef);
  if (!range) {
    return [];
  }

  const values: number[] = [];
  for (let row = range.row; row < range.row + range.rowSpan; row += 1) {
    for (let col = range.col; col < range.col + range.colSpan; col += 1) {
      const value = numberFromCell(cellMap[cellKey(row, col)]);
      if (value !== undefined) {
        values.push(value);
      }
    }
  }

  return values;
}

function sparklineType(
  value: string | undefined
): SpreadsheetRenderSparkline["type"] {
  switch (value) {
    case "column":
      return "column";
    case "stacked":
      return "stacked";
    default:
      return "line";
  }
}

export function adaptXlsxSparklines(
  groups: OoxmlXlsxSparklineGroup[],
  cellMap: Record<string, SpreadsheetRenderCell>
): SpreadsheetRenderSparkline[] {
  return groups.flatMap((group) =>
    (group.sparklines ?? []).flatMap((sparkline) => {
      const target = rangeFromRef(sparkline.sqref);
      if (!target) {
        return [];
      }

      return [
        {
          col: target.col,
          colSpan: target.colSpan,
          color: firstColor(
              group.colorSeriesThemeTintedRgb,
              group.colorSeriesRgb
            ) ?? "#5b9bd5",
          negativeColor: firstColor(
            group.colorNegativeThemeTintedRgb,
            group.colorNegativeRgb
          ),
          row: target.row,
          rowSpan: target.rowSpan,
          type: sparklineType(group.type),
          values: valuesForRange(formulaRange(sparkline.formula), cellMap)
        }
      ];
    })
  );
}
