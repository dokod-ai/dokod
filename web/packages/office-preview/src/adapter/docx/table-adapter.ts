import type {
  DocxRenderBlock,
  DocxRenderBoxEdges,
  DocxRenderTable,
  DocxRenderTableCell,
  DocxRenderTableCellStyle,
  DocxRenderTableColumn,
  DocxRenderTableFloatingPosition,
  DocxRenderTableRow,
  DocxRenderTableStyle,
  DocxRenderTableWidth
} from "@dokod/office-render/docx/model";
import type { DocxBlockAdapterContext } from "./block-adapter";
import { borderFromOoxml } from "./border";
import { fillFromOoxml } from "./color";
import type {
  OoxmlDocxBlock,
  OoxmlDocxTable,
  OoxmlDocxTableCell,
  OoxmlDocxTableRow,
  OoxmlDocxTableStyleRegion
} from "./ooxml-docx-types";
import {
  docxStyleChainFromDefinitions,
  mergeParagraphProperties,
  mergeRunProperties,
  type OoxmlDefaultParagraphProperties,
  type OoxmlDefaultRunProperties,
  ooxmlProperty,
  paragraphPropertiesFromOoxml,
  runPropertiesFromOoxml
} from "./style-defaults";
import { numberFromString, truthyOoxml, twipsToPx } from "./units";

type AdaptBlocks = (
  blocks: OoxmlDocxBlock[],
  context: DocxBlockAdapterContext
) => DocxRenderBlock[];

const WORD_DEFAULT_CELL_MARGIN_HORIZONTAL_TWIPS = 108;
type TableBorderSide =
  | "Bottom"
  | "InsideH"
  | "InsideV"
  | "Left"
  | "Right"
  | "Top";
type CellBorderSide = "Bottom" | "Left" | "Right" | "Top";
type RawBorderSide = TableBorderSide | CellBorderSide;

interface TableCellPlacement {
  cell: OoxmlDocxTableCell;
  cellIndex: number;
  colSpan: number;
  gridStart: number;
}

interface TableStyleRegionMatchContext {
  cell?: OoxmlDocxTableCell;
  cellCount: number;
  cellIndex: number;
  row?: OoxmlDocxTableRow;
  rowCount: number;
  rowIndex: number;
  table: OoxmlDocxTable;
}

function sourceId(
  prefix: string,
  source: { nodePath?: string; packagePath?: string } | undefined,
  fallback: number
): string {
  return `${prefix}-${source?.packagePath ?? "part"}-${source?.nodePath ?? fallback}`.replace(
    /[^a-z0-9_-]+/giu,
    "-"
  );
}

function pctWidthToPercent(value: string | undefined): number | undefined {
  const pct = numberFromString(value);
  if (pct === undefined) {
    return undefined;
  }

  return Math.max(0, Math.min(100, pct / 50));
}

function widthFromOoxml(
  value: string | undefined,
  type: string | undefined
): DocxRenderTableWidth | undefined {
  const widthType = type || (value ? "dxa" : undefined);
  if (!widthType) {
    return undefined;
  }

  if (widthType === "pct") {
    return {
      percent: pctWidthToPercent(value),
      type: "pct",
      value
    };
  }

  if (widthType === "dxa") {
    return {
      px: twipsToPx(value),
      type: "dxa",
      value
    };
  }

  return {
    type: widthType,
    value
  };
}

function widthTwipsFromOoxml(
  value: string | undefined,
  type: string | undefined
): number | undefined {
  const widthType = type || (value ? "dxa" : undefined);
  if (widthType !== "dxa") {
    return undefined;
  }

  const width = numberFromString(value);
  return width !== undefined && width > 0 ? width : undefined;
}

function tableIndentPx(
  value: string | undefined,
  type: string | undefined
): number | undefined {
  const indentType = type || (value ? "dxa" : undefined);
  return indentType === "dxa" ? twipsToPx(value) : undefined;
}

function tableCellMarginPx(
  tableProperties: Record<string, unknown> | undefined,
  side: "bottom" | "left" | "right" | "top"
): number | undefined {
  for (const sideKey of rawBoxSideKeys(side)) {
    const width = tablePropertyString(tableProperties, [
      "tblCellMar",
      sideKey,
      "w"
    ]);
    const widthType =
      tablePropertyString(tableProperties, ["tblCellMar", sideKey, "type"]) ||
      (width ? "dxa" : undefined);
    if (width && widthType === "dxa") {
      return twipsToPx(width);
    }
  }
  return undefined;
}

function tableColumnTwipsFromRows(table: OoxmlDocxTable): number[] {
  const widths: number[] = [];

  const applyWidth = (
    gridStart: number,
    span: number,
    widthTwips: number | undefined
  ) => {
    if (span <= 0 || widthTwips === undefined) {
      return;
    }

    const widthPerColumn = widthTwips / span;
    for (let offset = 0; offset < span; offset += 1) {
      const columnIndex = gridStart + offset;
      widths[columnIndex] = Math.max(widths[columnIndex] ?? 0, widthPerColumn);
    }
  };

  for (const row of table.rows ?? []) {
    let gridStart = 0;
    const beforeSpan = rowGridBefore(row);
    applyWidth(
      gridStart,
      beforeSpan,
      widthTwipsFromOoxml(
        ooxmlProperty(row.properties, "wBefore", "w"),
        ooxmlProperty(row.properties, "wBefore", "type")
      )
    );
    gridStart += beforeSpan;

    for (const cell of row.cells ?? []) {
      const span = gridSpan(cell);
      applyWidth(
        gridStart,
        span,
        widthTwipsFromOoxml(cell.width, cell.widthType)
      );
      gridStart += span;
    }

    applyWidth(
      gridStart,
      rowGridAfter(row),
      widthTwipsFromOoxml(
        ooxmlProperty(row.properties, "wAfter", "w"),
        ooxmlProperty(row.properties, "wAfter", "type")
      )
    );
  }

  return widths.map((width) => Math.round(width));
}

function tableColumnTwips(table: OoxmlDocxTable): number[] {
  const gridWidths = (table.gridColumns ?? []).map((width) =>
    Math.max(0, Math.round(numberFromString(width) ?? 0))
  );
  const inferredWidths = tableColumnTwipsFromRows(table);
  const columnCount = Math.max(gridWidths.length, inferredWidths.length);

  return Array.from({ length: columnCount }, (_, columnIndex) => {
    const gridWidth = gridWidths[columnIndex];
    return gridWidth && gridWidth > 0
      ? gridWidth
      : (inferredWidths[columnIndex] ?? 0);
  });
}

function tableGridWidth(
  table: OoxmlDocxTable
): DocxRenderTableWidth | undefined {
  const widthTwips = tableColumnTwips(table).reduce(
    (sum, width) => sum + width,
    0
  );
  if (widthTwips <= 0) {
    return undefined;
  }

  return {
    px: twipsToPx(widthTwips),
    type: "dxa",
    value: String(widthTwips)
  };
}

function tableColumnsFromOoxml(table: OoxmlDocxTable): DocxRenderTableColumn[] {
  return tableColumnTwips(table)
    .map((width, columnIndex) => ({
      id: sourceId("col", table.source, columnIndex),
      width: width > 0 ? widthFromOoxml(String(width), "dxa") : undefined,
      widthPx: width > 0 ? twipsToPx(width) : undefined
    }))
    .filter(
      (column) => column.width !== undefined || column.widthPx !== undefined
    );
}

function tableAlignment(
  value: string | undefined
): DocxRenderTableStyle["alignment"] {
  switch (value) {
    case "center":
      return "center";
    case "right":
      return "right";
    default:
      return "left";
  }
}

function tableLayout(
  value: string | undefined
): DocxRenderTableStyle["layout"] {
  return value?.trim() === "fixed" ? "fixed" : "auto";
}

const DEFAULT_DOCX_TABLE_LOOK = 0x4a0;
const EXPLICIT_TABLE_LOOK_DEFAULT = true;

function ooxmlBoolean(
  value: string | undefined,
  defaultValue: boolean
): boolean {
  if (value === undefined) {
    return defaultValue;
  }
  return truthyOoxml(value) ?? defaultValue;
}

function tableHasExplicitLookAttributes(table: OoxmlDocxTable): boolean {
  return (
    table.lookFirstColumn !== undefined ||
    table.lookFirstRow !== undefined ||
    table.lookLastColumn !== undefined ||
    table.lookLastRow !== undefined ||
    table.lookNoHBand !== undefined ||
    table.lookNoVBand !== undefined
  );
}

function tableLookValue(table: OoxmlDocxTable): number {
  if (tableHasExplicitLookAttributes(table)) {
    let value = 0;
    if (ooxmlBoolean(table.lookFirstRow, EXPLICIT_TABLE_LOOK_DEFAULT)) {
      value |= 0x020;
    }
    if (ooxmlBoolean(table.lookLastRow, EXPLICIT_TABLE_LOOK_DEFAULT)) {
      value |= 0x040;
    }
    if (ooxmlBoolean(table.lookFirstColumn, EXPLICIT_TABLE_LOOK_DEFAULT)) {
      value |= 0x080;
    }
    if (ooxmlBoolean(table.lookLastColumn, EXPLICIT_TABLE_LOOK_DEFAULT)) {
      value |= 0x100;
    }
    if (ooxmlBoolean(table.lookNoHBand, EXPLICIT_TABLE_LOOK_DEFAULT)) {
      value |= 0x200;
    }
    if (ooxmlBoolean(table.lookNoVBand, EXPLICIT_TABLE_LOOK_DEFAULT)) {
      value |= 0x400;
    }
    return value;
  }

  const normalized = table.look?.trim();
  if (!normalized) {
    return DEFAULT_DOCX_TABLE_LOOK;
  }

  const parsed = Number.parseInt(normalized, 16);
  return Number.isFinite(parsed) ? parsed : DEFAULT_DOCX_TABLE_LOOK;
}

function tableLookString(table: OoxmlDocxTable): string | undefined {
  if (!table.look && !tableHasExplicitLookAttributes(table)) {
    return undefined;
  }
  return tableLookValue(table).toString(16).toUpperCase().padStart(4, "0");
}

function tableLookEnables(
  table: OoxmlDocxTable,
  regionType: string | undefined
): boolean {
  const look = tableLookValue(table);

  switch (regionType) {
    case "firstRow":
      return (look & 0x020) !== 0;
    case "lastRow":
      return (look & 0x040) !== 0;
    case "firstCol":
    case "firstColumn":
      return (look & 0x080) !== 0;
    case "lastCol":
    case "lastColumn":
      return (look & 0x100) !== 0;
    case "band1Horz":
    case "band2Horz":
      return (look & 0x200) === 0;
    case "band1Vert":
    case "band2Vert":
      return (look & 0x400) === 0;
    case "nwCell":
      return (look & 0x020) !== 0 && (look & 0x080) !== 0;
    case "neCell":
      return (look & 0x020) !== 0 && (look & 0x100) !== 0;
    case "swCell":
      return (look & 0x040) !== 0 && (look & 0x080) !== 0;
    case "seCell":
      return (look & 0x040) !== 0 && (look & 0x100) !== 0;
    default:
      return true;
  }
}

function tableStyleRegionsFromOoxml(
  table: OoxmlDocxTable,
  context: DocxBlockAdapterContext
): OoxmlDocxTableStyleRegion[] {
  return docxStyleChainFromDefinitions({
    resolvedStyleChain: table.resolvedStyleChain,
    styleDefinitions: context.styleDefinitions,
    styleId: table.styleId
  }).flatMap((style) => style.tableStyleRegions ?? []);
}

function mergeOoxmlRecords(
  ...records: Array<Record<string, unknown> | null | undefined>
): Record<string, unknown> | undefined {
  const result: Record<string, unknown> = {};
  for (const record of records) {
    for (const [key, value] of Object.entries(record ?? {})) {
      if (value === undefined) {
        continue;
      }
      const currentRecord = recordFromUnknown(result[key]);
      const nextRecord = recordFromUnknown(value);
      result[key] =
        currentRecord && nextRecord
          ? mergeOoxmlRecords(currentRecord, nextRecord)
          : value;
    }
  }
  return Object.values(result).some((value) => value !== undefined)
    ? result
    : undefined;
}

function tableStylePropertiesFromOoxml(
  table: OoxmlDocxTable,
  context: DocxBlockAdapterContext
): Record<string, unknown> | undefined {
  return mergeOoxmlRecords(
    ...docxStyleChainFromDefinitions({
      resolvedStyleChain: table.resolvedStyleChain,
      styleDefinitions: context.styleDefinitions,
      styleId: table.styleId
    }).map((style) => style.tableProperties)
  );
}

function tableBandSize(value: string | undefined): number {
  const parsed = numberFromString(value);
  return parsed === undefined || parsed < 1
    ? 1
    : Math.max(1, Math.floor(parsed));
}

function isBand(index: number, bandSize: number, odd: boolean): boolean {
  return Math.floor(index / bandSize) % 2 === (odd ? 0 : 1);
}

function tableBandIndex(index: number, hasLeadingStyle: boolean): number {
  return Math.max(0, hasLeadingStyle ? index - 1 : index);
}

function tableHorizontalBandMatches(
  table: OoxmlDocxTable,
  rowIndex: number,
  odd: boolean
): boolean {
  return isBand(
    tableBandIndex(rowIndex, (tableLookValue(table) & 0x020) !== 0),
    tableBandSize(table.styleRowBandSize),
    odd
  );
}

function tableVerticalBandMatches(
  table: OoxmlDocxTable,
  cellIndex: number,
  odd: boolean
): boolean {
  return isBand(
    tableBandIndex(cellIndex, (tableLookValue(table) & 0x080) !== 0),
    tableBandSize(table.styleColumnBandSize),
    odd
  );
}

const CONDITIONAL_STYLE_BITS = [
  ["firstRow", 0x800],
  ["lastRow", 0x400],
  ["firstColumn", 0x200],
  ["lastColumn", 0x100],
  ["oddVBand", 0x080],
  ["evenVBand", 0x040],
  ["oddHBand", 0x020],
  ["evenHBand", 0x010],
  ["firstRowLastColumn", 0x008],
  ["firstRowFirstColumn", 0x004],
  ["lastRowLastColumn", 0x002],
  ["lastRowFirstColumn", 0x001]
] as const;

// The bits come as twelve binary digits, as one attribute each, or both.
function conditionalStyleMask(
  properties: Record<string, unknown> | null | undefined
): number | undefined {
  if (!properties?.cnfStyle) {
    return undefined;
  }
  const digits = ooxmlProperty(properties, "cnfStyle", "val");
  let mask = digits ? Number.parseInt(digits, 2) || 0 : undefined;
  for (const [name, bit] of CONDITIONAL_STYLE_BITS) {
    const value = ooxmlProperty(properties, "cnfStyle", name);
    if (value !== undefined) {
      mask = truthyOoxml(value) ? (mask ?? 0) | bit : (mask ?? 0) & ~bit;
    }
  }
  return mask;
}

function conditionalStyleRegionBit(
  regionType: string | undefined
): number | undefined {
  switch (regionType) {
    case "swCell":
      return 0x001;
    case "seCell":
      return 0x002;
    case "nwCell":
      return 0x004;
    case "neCell":
      return 0x008;
    case "firstRow":
      return 0x800;
    case "lastRow":
      return 0x400;
    case "firstCol":
    case "firstColumn":
      return 0x200;
    case "lastCol":
    case "lastColumn":
      return 0x100;
    case "band1Vert":
      return 0x080;
    case "band2Vert":
      return 0x040;
    case "band1Horz":
      return 0x020;
    case "band2Horz":
      return 0x010;
    default:
      return undefined;
  }
}

function conditionalStyleRegionGroupMask(
  regionType: string | undefined
): number | undefined {
  switch (regionType) {
    case "swCell":
    case "seCell":
    case "nwCell":
    case "neCell":
      return 0x00f;
    case "firstRow":
    case "lastRow":
    case "band1Horz":
    case "band2Horz":
      return 0xc30;
    case "firstCol":
    case "firstColumn":
    case "lastCol":
    case "lastColumn":
    case "band1Vert":
    case "band2Vert":
      return 0x3c0;
    default:
      return undefined;
  }
}

function conditionalStyleRegionMatch(
  regionType: string | undefined,
  context: TableStyleRegionMatchContext
): boolean | undefined {
  const bit = conditionalStyleRegionBit(regionType);
  if (bit === undefined) {
    return undefined;
  }
  const groupMask = conditionalStyleRegionGroupMask(regionType);
  const rowMask = conditionalStyleMask(context.row?.properties);
  const cellMask = conditionalStyleMask(context.cell?.properties);
  const hasConditionalMask = rowMask !== undefined || cellMask !== undefined;
  const combinedMask = (rowMask ?? 0) | (cellMask ?? 0);

  if (hasConditionalMask) {
    switch (regionType) {
      case "nwCell":
        return (
          (combinedMask & 0x004) !== 0 ||
          ((combinedMask & 0x800) !== 0 && (combinedMask & 0x200) !== 0)
        );
      case "neCell":
        return (
          (combinedMask & 0x008) !== 0 ||
          ((combinedMask & 0x800) !== 0 && (combinedMask & 0x100) !== 0)
        );
      case "swCell":
        return (
          (combinedMask & 0x001) !== 0 ||
          ((combinedMask & 0x400) !== 0 && (combinedMask & 0x200) !== 0)
        );
      case "seCell":
        return (
          (combinedMask & 0x002) !== 0 ||
          ((combinedMask & 0x400) !== 0 && (combinedMask & 0x100) !== 0)
        );
      default:
        break;
    }
  }

  if (
    cellMask !== undefined &&
    groupMask !== undefined &&
    (cellMask & groupMask) !== 0
  ) {
    return (cellMask & bit) !== 0;
  }

  if (
    rowMask !== undefined &&
    groupMask !== undefined &&
    (rowMask & groupMask) !== 0
  ) {
    return (rowMask & bit) !== 0;
  }

  return undefined;
}

function tableStyleRegionMatches(
  region: OoxmlDocxTableStyleRegion,
  context: TableStyleRegionMatchContext
): boolean {
  const type = region.type || "wholeTable";
  const conditionalMatch = conditionalStyleRegionMatch(type, context);
  if (conditionalMatch !== undefined) {
    return conditionalMatch;
  }

  if (!tableLookEnables(context.table, type)) {
    return false;
  }

  switch (type) {
    case "wholeTable":
      return true;
    case "nwCell":
      return context.rowIndex === 0 && context.cellIndex === 0;
    case "neCell":
      return (
        context.rowIndex === 0 && context.cellIndex === context.cellCount - 1
      );
    case "swCell":
      return (
        context.rowIndex === context.rowCount - 1 && context.cellIndex === 0
      );
    case "seCell":
      return (
        context.rowIndex === context.rowCount - 1 &&
        context.cellIndex === context.cellCount - 1
      );
    case "firstRow":
      return context.rowIndex === 0;
    case "lastRow":
      return context.rowIndex === context.rowCount - 1;
    case "firstCol":
    case "firstColumn":
      return context.cellIndex === 0;
    case "lastCol":
    case "lastColumn":
      return context.cellIndex === context.cellCount - 1;
    case "band1Horz":
      return tableHorizontalBandMatches(context.table, context.rowIndex, true);
    case "band2Horz":
      return tableHorizontalBandMatches(context.table, context.rowIndex, false);
    case "band1Vert":
      return tableVerticalBandMatches(context.table, context.cellIndex, true);
    case "band2Vert":
      return tableVerticalBandMatches(context.table, context.cellIndex, false);
    default:
      return false;
  }
}

function tableStyleRegionPrecedence(region: OoxmlDocxTableStyleRegion): number {
  switch (region.type || "wholeTable") {
    case "wholeTable":
      return 0;
    case "band2Horz":
      return 1;
    case "band1Horz":
      return 2;
    case "band2Vert":
      return 3;
    case "band1Vert":
      return 4;
    case "lastCol":
    case "lastColumn":
      return 5;
    case "firstCol":
    case "firstColumn":
      return 6;
    case "lastRow":
      return 7;
    case "firstRow":
      return 8;
    case "swCell":
      return 9;
    case "seCell":
      return 10;
    case "nwCell":
      return 11;
    case "neCell":
      return 12;
    default:
      return 0;
  }
}

function matchingTableStyleRegions(
  table: OoxmlDocxTable,
  context: DocxBlockAdapterContext,
  matchContext?: TableStyleRegionMatchContext
): OoxmlDocxTableStyleRegion[] {
  const regions = tableStyleRegionsFromOoxml(table, context);
  if (!matchContext) {
    return regions
      .filter((region) => (region.type || "wholeTable") === "wholeTable")
      .sort(
        (first, second) =>
          tableStyleRegionPrecedence(first) - tableStyleRegionPrecedence(second)
      );
  }

  return regions
    .filter((region) => tableStyleRegionMatches(region, matchContext))
    .sort(
      (first, second) =>
        tableStyleRegionPrecedence(first) - tableStyleRegionPrecedence(second)
    );
}

function regionTableFill(
  regions: OoxmlDocxTableStyleRegion[]
): string | undefined {
  for (let index = regions.length - 1; index >= 0; index -= 1) {
    const fill =
      regions[index]?.tableShadingFill ??
      tableStyleRegionTablePropertyString(regions[index], ["shd", "fill"]);
    if (fill) {
      return fill;
    }
  }
  return undefined;
}

function regionCellFill(
  regions: OoxmlDocxTableStyleRegion[]
): string | undefined {
  for (let index = regions.length - 1; index >= 0; index -= 1) {
    const fill =
      regions[index]?.tableCellShadingFill ??
      tableStyleRegionCellPropertyString(regions[index], ["shd", "fill"]);
    if (fill) {
      return fill;
    }
  }
  return undefined;
}

function regionCellVerticalAlign(
  regions: OoxmlDocxTableStyleRegion[]
): string | undefined {
  for (let index = regions.length - 1; index >= 0; index -= 1) {
    const verticalAlign =
      regions[index]?.tableCellVerticalAlign ??
      tableStyleRegionCellPropertyString(regions[index], ["vAlign", "val"]);
    if (verticalAlign) {
      return verticalAlign;
    }
  }
  return undefined;
}

function regionCellTextDirection(
  regions: OoxmlDocxTableStyleRegion[]
): string | undefined {
  for (let index = regions.length - 1; index >= 0; index -= 1) {
    const textDirection = tableStyleRegionCellPropertyString(regions[index], [
      "textDirection",
      "val"
    ]);
    if (textDirection) {
      return textDirection;
    }
  }
  return undefined;
}

function regionCellNoWrap(
  regions: OoxmlDocxTableStyleRegion[]
): string | undefined {
  for (let index = regions.length - 1; index >= 0; index -= 1) {
    const noWrap = tableStyleRegionCellPropertyString(regions[index], [
      "noWrap",
      "val"
    ]);
    if (noWrap !== undefined) {
      return noWrap;
    }
  }
  return undefined;
}

function regionCellMargin(
  regions: OoxmlDocxTableStyleRegion[],
  side: "bottom" | "left" | "right" | "top"
): string | undefined {
  for (let index = regions.length - 1; index >= 0; index -= 1) {
    for (const sideKey of rawBoxSideKeys(side)) {
      const margin = tableStyleRegionCellPropertyString(regions[index], [
        "tcMar",
        sideKey,
        "w"
      ]);
      const marginType =
        tableStyleRegionCellPropertyString(regions[index], [
          "tcMar",
          sideKey,
          "type"
        ]) || (margin ? "dxa" : undefined);
      if (margin && marginType === "dxa") {
        return margin;
      }
    }
  }
  return undefined;
}

function regionRowProperty(
  regions: OoxmlDocxTableStyleRegion[],
  path: string[]
): string | undefined {
  for (let index = regions.length - 1; index >= 0; index -= 1) {
    const value = tableStyleRegionRowPropertyString(regions[index], path);
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

function recordFromUnknown(
  value: unknown
): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function tableStyleRegionCellPropertyString(
  region: OoxmlDocxTableStyleRegion | undefined,
  path: string[]
): string | undefined {
  return ooxmlProperty(region?.tableCellProperties, ...path);
}

function tableStyleRegionRowPropertyString(
  region: OoxmlDocxTableStyleRegion | undefined,
  path: string[]
): string | undefined {
  return ooxmlProperty(region?.tableRowProperties, ...path);
}

function tableStyleRegionTablePropertyString(
  region: OoxmlDocxTableStyleRegion | undefined,
  path: string[]
): string | undefined {
  return ooxmlProperty(region?.tableProperties, ...path);
}

function tablePropertyString(
  tableProperties: Record<string, unknown> | undefined,
  path: string[]
): string | undefined {
  return ooxmlProperty(tableProperties, ...path);
}

function tableStyleRegionParagraphDefaults(
  regions: OoxmlDocxTableStyleRegion[]
): OoxmlDefaultParagraphProperties | undefined {
  return mergeParagraphProperties(
    ...regions.map((region) =>
      paragraphPropertiesFromOoxml(region.paragraphProperties)
    )
  );
}

function tableStyleRegionRunDefaults(
  regions: OoxmlDocxTableStyleRegion[]
): OoxmlDefaultRunProperties | undefined {
  return mergeRunProperties(
    ...regions.map((region) => runPropertiesFromOoxml(region.runProperties))
  );
}

function tableCellBlockContext(
  context: DocxBlockAdapterContext,
  tableStyleRegions: OoxmlDocxTableStyleRegion[]
): DocxBlockAdapterContext {
  return {
    ...context,
    defaultParagraphProperties: mergeParagraphProperties(
      context.defaultParagraphProperties,
      tableStyleRegionParagraphDefaults(tableStyleRegions)
    ),
    defaultRunProperties: mergeRunProperties(
      context.defaultRunProperties,
      tableStyleRegionRunDefaults(tableStyleRegions)
    ),
    previousParagraphHasBorderBetween: undefined,
    previousParagraphSpacingAfterPx: undefined,
    previousSpacingParagraph: undefined
  };
}

function boxEdgesFromTwips(
  top: string | undefined,
  right: string | undefined,
  bottom: string | undefined,
  left: string | undefined
): DocxRenderBoxEdges | undefined {
  const edges: DocxRenderBoxEdges = {
    bottomPx: twipsToPx(bottom),
    leftPx: twipsToPx(left),
    rightPx: twipsToPx(right),
    topPx: twipsToPx(top)
  };

  return Object.values(edges).some((value) => value !== undefined)
    ? edges
    : undefined;
}

function wordDefaultCellMargins(): Required<DocxRenderBoxEdges> {
  return {
    bottomPx: 0,
    leftPx: twipsToPx(WORD_DEFAULT_CELL_MARGIN_HORIZONTAL_TWIPS) ?? 0,
    rightPx: twipsToPx(WORD_DEFAULT_CELL_MARGIN_HORIZONTAL_TWIPS) ?? 0,
    topPx: 0
  };
}

function tableDefaultCellMargins(
  table: OoxmlDocxTable,
  tableProperties?: Record<string, unknown>
): Required<DocxRenderBoxEdges> {
  const defaults = wordDefaultCellMargins();
  return {
    bottomPx:
      twipsToPx(table.effectiveCellMarginBottom) ??
      tableCellMarginPx(tableProperties, "bottom") ??
      defaults.bottomPx,
    leftPx:
      twipsToPx(table.effectiveCellMarginLeft) ??
      tableCellMarginPx(tableProperties, "left") ??
      defaults.leftPx,
    rightPx:
      twipsToPx(table.effectiveCellMarginRight) ??
      tableCellMarginPx(tableProperties, "right") ??
      defaults.rightPx,
    topPx:
      twipsToPx(table.effectiveCellMarginTop) ??
      tableCellMarginPx(tableProperties, "top") ??
      defaults.topPx
  };
}

function rowDefaultCellMargins(
  defaultCellMargins: Required<DocxRenderBoxEdges>,
  rowTableProperties: Record<string, unknown> | undefined
): Required<DocxRenderBoxEdges> {
  return {
    bottomPx:
      tableCellMarginPx(rowTableProperties, "bottom") ??
      defaultCellMargins.bottomPx,
    leftPx:
      tableCellMarginPx(rowTableProperties, "left") ??
      defaultCellMargins.leftPx,
    rightPx:
      tableCellMarginPx(rowTableProperties, "right") ??
      defaultCellMargins.rightPx,
    topPx:
      tableCellMarginPx(rowTableProperties, "top") ?? defaultCellMargins.topPx
  };
}

function tableFloatingPosition(
  table: OoxmlDocxTable
): DocxRenderTableFloatingPosition | undefined {
  const position: DocxRenderTableFloatingPosition = {
    bottomFromTextPx: twipsToPx(table.positionBottomFromText),
    horizontalAnchor: table.positionHorizontalAnchor || undefined,
    leftFromTextPx: twipsToPx(table.positionLeftFromText),
    rightFromTextPx: twipsToPx(table.positionRightFromText),
    topFromTextPx: twipsToPx(table.positionTopFromText),
    verticalAnchor: table.positionVerticalAnchor || undefined,
    xOffsetPx: twipsToPx(table.positionX),
    xSpec: table.positionXSpec || undefined,
    yOffsetPx: twipsToPx(table.positionY),
    ySpec: table.positionYSpec || undefined
  };

  return Object.values(position).some((value) => value !== undefined)
    ? position
    : undefined;
}

function rawBorderSideKeys(side: RawBorderSide): string[] {
  const sideKey = `${side[0]?.toLowerCase() ?? ""}${side.slice(1)}`;
  if (side === "Left") {
    return [sideKey, "start"];
  }
  if (side === "Right") {
    return [sideKey, "end"];
  }
  return [sideKey];
}

function rawBoxSideKeys(side: "bottom" | "left" | "right" | "top"): string[] {
  if (side === "left") {
    return [side, "start"];
  }
  if (side === "right") {
    return [side, "end"];
  }
  return [side];
}

function borderFromRawProperties(
  readProperty: (path: string[]) => string | undefined,
  borders: "tblBorders" | "tcBorders",
  side: RawBorderSide
): string | undefined {
  for (const sideKey of rawBorderSideKeys(side)) {
    const style = readProperty([borders, sideKey, "val"]);
    if (style) {
      return borderFromOoxml(
        style,
        readProperty([borders, sideKey, "color"]),
        readProperty([borders, sideKey, "sz"])
      );
    }
  }
  return undefined;
}

function tableBorderFromOoxml(
  table: OoxmlDocxTable,
  side: TableBorderSide
): string | undefined {
  return borderFromOoxml(
    table[`effectiveBorder${side}Style`],
    table[`effectiveBorder${side}Color`],
    table[`effectiveBorder${side}Size`]
  );
}

function tablePropertiesBorderFromOoxml(
  tableProperties: Record<string, unknown> | undefined,
  side: TableBorderSide
): string | undefined {
  return borderFromRawProperties(
    (path) => tablePropertyString(tableProperties, path),
    "tblBorders",
    side
  );
}

function regionTableBorderFromOoxml(
  regions: OoxmlDocxTableStyleRegion[],
  side: TableBorderSide
): string | undefined {
  for (let index = regions.length - 1; index >= 0; index -= 1) {
    const region = regions[index];
    const border = borderFromRawProperties(
      (path) => tableStyleRegionTablePropertyString(region, path),
      "tblBorders",
      side
    );
    if (border) {
      return border;
    }
  }
  return undefined;
}

function tableBorderStyleFromOoxml(
  table: OoxmlDocxTable,
  side: TableBorderSide,
  tableRegions: OoxmlDocxTableStyleRegion[],
  tableProperties: Record<string, unknown> | undefined
): string | undefined {
  if (table[`effectiveBorder${side}Style`] !== undefined) {
    return tableBorderFromOoxml(table, side);
  }
  return (
    regionTableBorderFromOoxml(tableRegions, side) ??
    tablePropertiesBorderFromOoxml(tableProperties, side)
  );
}

function cellBorderFromOoxml(
  cell: OoxmlDocxTableCell,
  side: CellBorderSide
): string | undefined {
  return borderFromOoxml(
    cell[`effectiveBorder${side}Style`],
    cell[`effectiveBorder${side}Color`],
    cell[`effectiveBorder${side}Size`]
  );
}

function regionCellBorderFromOoxml(
  regions: OoxmlDocxTableStyleRegion[],
  side: CellBorderSide
): string | undefined {
  for (let index = regions.length - 1; index >= 0; index -= 1) {
    const region = regions[index];
    const border = borderFromRawProperties(
      (path) => tableStyleRegionCellPropertyString(region, path),
      "tcBorders",
      side
    );
    if (border) {
      return border;
    }
  }
  return undefined;
}

function cellBorderStyleFromOoxml(
  cell: OoxmlDocxTableCell,
  side: CellBorderSide,
  tableStyleRegions: OoxmlDocxTableStyleRegion[],
  rowExceptionBorder: string | undefined,
  insideBorder: string | undefined
): string | undefined {
  if (cell[`effectiveBorder${side}Style`] !== undefined) {
    return cellBorderFromOoxml(cell, side);
  }
  return (
    rowExceptionBorder ??
    regionCellBorderFromOoxml(tableStyleRegions, side) ??
    insideBorder
  );
}

function tableStyleFromOoxml(
  table: OoxmlDocxTable,
  context: DocxBlockAdapterContext
): DocxRenderTableStyle {
  const tableProperties = tableStylePropertiesFromOoxml(table, context);
  const styleCellSpacingType = tablePropertyString(tableProperties, [
    "tblCellSpacing",
    "type"
  ]);
  const cellSpacingPx =
    table.effectiveCellSpacingType === "dxa"
      ? twipsToPx(table.effectiveCellSpacingWidth)
      : !table.effectiveCellSpacingType && styleCellSpacingType === "dxa"
        ? twipsToPx(tablePropertyString(tableProperties, ["tblCellSpacing", "w"]))
        : undefined;
  const width =
    widthFromOoxml(table.effectiveWidth, table.effectiveWidthType) ??
    widthFromOoxml(
      tablePropertyString(tableProperties, ["tblW", "w"]),
      tablePropertyString(tableProperties, ["tblW", "type"])
    ) ??
    tableGridWidth(table);
  const tableRegions = matchingTableStyleRegions(table, context);

  return {
    alignment: tableAlignment(
      table.effectiveAlignment ?? tablePropertyString(tableProperties, ["jc", "val"])
    ),
    backgroundColor:
      fillFromOoxml(table.effectiveShadingFill) ??
      fillFromOoxml(regionTableFill(tableRegions)) ??
      fillFromOoxml(tablePropertyString(tableProperties, ["shd", "fill"])),
    bidiVisual: table.bidiVisual || undefined,
    borderBottom: tableBorderStyleFromOoxml(
      table,
      "Bottom",
      tableRegions,
      tableProperties
    ),
    borderCollapse: "collapse",
    borderLeft: tableBorderStyleFromOoxml(
      table,
      "Left",
      tableRegions,
      tableProperties
    ),
    borderRight: tableBorderStyleFromOoxml(
      table,
      "Right",
      tableRegions,
      tableProperties
    ),
    borderTop: tableBorderStyleFromOoxml(
      table,
      "Top",
      tableRegions,
      tableProperties
    ),
    caption: table.caption || undefined,
    cellSpacingPx,
    defaultCellMargins: tableDefaultCellMargins(table, tableProperties),
    description: table.description || undefined,
    effectiveBidiVisual:
      table.effectiveBidiVisual ||
      tablePropertyString(tableProperties, ["bidiVisual", "val"]) ||
      undefined,
    floatingPosition: tableFloatingPosition(table),
    layout: tableLayout(
      table.effectiveLayoutType ??
        tablePropertyString(tableProperties, ["tblLayout", "type"])
    ),
    look: tableLookString(table),
    marginBottomPx: 10,
    marginLeftPx:
      twipsToPx(table.effectiveIndentWidth) ??
      tableIndentPx(
        tablePropertyString(tableProperties, ["tblInd", "w"]),
        tablePropertyString(tableProperties, ["tblInd", "type"])
      ),
    marginTopPx: 10,
    overlap: table.overlap || undefined,
    resolvedStyleChain: table.resolvedStyleChain?.length
      ? table.resolvedStyleChain
      : undefined,
    styleColumnBandSize: table.styleColumnBandSize || undefined,
    styleId: table.styleId || undefined,
    styleRowBandSize: table.styleRowBandSize || undefined,
    width,
    widthPx: width?.px
  };
}

function cellStyleFromOoxml(
  cell: OoxmlDocxTableCell,
  defaultCellMargins: Required<DocxRenderBoxEdges>,
  insideBorders?: Partial<Record<CellBorderSide, string | undefined>>,
  rowExceptionBorders?: Partial<Record<CellBorderSide, string | undefined>>,
  rowTableProperties?: Record<string, unknown>,
  tableStyleRegions: OoxmlDocxTableStyleRegion[] = []
): DocxRenderTableCellStyle {
  const width = widthFromOoxml(cell.width, cell.widthType);
  const verticalAlign =
    cell.effectiveVerticalAlign ?? regionCellVerticalAlign(tableStyleRegions);
  const noWrap =
    ooxmlProperty(cell.properties, "noWrap", "val") ??
    regionCellNoWrap(tableStyleRegions);

  return {
    backgroundColor:
      fillFromOoxml(cell.effectiveShadingFill) ??
      fillFromOoxml(tablePropertyString(rowTableProperties, ["shd", "fill"])) ??
      fillFromOoxml(regionCellFill(tableStyleRegions)),
    borderBottom: cellBorderStyleFromOoxml(
      cell,
      "Bottom",
      tableStyleRegions,
      rowExceptionBorders?.Bottom,
      insideBorders?.Bottom
    ),
    borderLeft: cellBorderStyleFromOoxml(
      cell,
      "Left",
      tableStyleRegions,
      rowExceptionBorders?.Left,
      insideBorders?.Left
    ),
    borderRight: cellBorderStyleFromOoxml(
      cell,
      "Right",
      tableStyleRegions,
      rowExceptionBorders?.Right,
      insideBorders?.Right
    ),
    borderTop: cellBorderStyleFromOoxml(
      cell,
      "Top",
      tableStyleRegions,
      rowExceptionBorders?.Top,
      insideBorders?.Top
    ),
    paddingBottomPx:
      twipsToPx(cell.effectiveMarginBottom) ??
      twipsToPx(regionCellMargin(tableStyleRegions, "bottom")) ??
      defaultCellMargins.bottomPx,
    paddingLeftPx:
      twipsToPx(cell.effectiveMarginLeft) ??
      twipsToPx(regionCellMargin(tableStyleRegions, "left")) ??
      defaultCellMargins.leftPx,
    paddingRightPx:
      twipsToPx(cell.effectiveMarginRight) ??
      twipsToPx(regionCellMargin(tableStyleRegions, "right")) ??
      defaultCellMargins.rightPx,
    paddingTopPx:
      twipsToPx(cell.effectiveMarginTop) ??
      twipsToPx(regionCellMargin(tableStyleRegions, "top")) ??
      defaultCellMargins.topPx,
    noWrap: noWrap !== undefined ? truthyOoxml(noWrap) : undefined,
    sourceMargins: boxEdgesFromTwips(
      cell.marginTop,
      cell.marginRight,
      cell.marginBottom,
      cell.marginLeft
    ),
    textDirection:
      ooxmlProperty(cell.properties, "textDirection", "val") ??
      regionCellTextDirection(tableStyleRegions),
    verticalAlign:
      verticalAlign === "bottom"
        ? "bottom"
        : verticalAlign === "center"
          ? "middle"
          : "top",
    width,
    widthPx: width?.px
  };
}

function gridSpan(cell: OoxmlDocxTableCell): number {
  return Math.max(1, Math.round(numberFromString(cell.gridSpan) ?? 1));
}

function rowGridBefore(row: OoxmlDocxTableRow | undefined): number {
  const span = ooxmlProperty(row?.properties, "gridBefore", "val");
  return Math.max(0, Math.round(numberFromString(span) ?? 0));
}

function rowGridAfter(row: OoxmlDocxTableRow | undefined): number {
  const span = ooxmlProperty(row?.properties, "gridAfter", "val");
  return Math.max(0, Math.round(numberFromString(span) ?? 0));
}

function rowCellPlacements(
  row: OoxmlDocxTableRow | undefined
): TableCellPlacement[] {
  let gridStart = rowGridBefore(row);

  return (row?.cells ?? []).map((cell, cellIndex) => {
    const colSpan = gridSpan(cell);
    const placement = {
      cell,
      cellIndex,
      colSpan,
      gridStart
    };
    gridStart += colSpan;
    return placement;
  });
}

function omittedGridCell(
  row: OoxmlDocxTableRow,
  side: "after" | "before",
  rowIndex: number
): DocxRenderTableCell | undefined {
  const span = side === "before" ? rowGridBefore(row) : rowGridAfter(row);
  if (span <= 0) {
    return undefined;
  }

  const width = side === "before" ? "wBefore" : "wAfter";
  const renderWidth = widthFromOoxml(
    ooxmlProperty(row.properties, width, "w"),
    ooxmlProperty(row.properties, width, "type")
  );
  return {
    blocks: [],
    colSpan: span,
    id: sourceId(`tc-${side}`, row.source, rowIndex),
    omittedGrid: side,
    style: {
      borderBottom: "none",
      borderLeft: "none",
      borderRight: "none",
      borderTop: "none",
      paddingBottomPx: 0,
      paddingLeftPx: 0,
      paddingRightPx: 0,
      paddingTopPx: 0,
      width: renderWidth,
      widthPx: renderWidth?.px
    }
  };
}

function placementAtGridColumn(
  row: OoxmlDocxTableRow | undefined,
  gridColumn: number
): TableCellPlacement | undefined {
  return rowCellPlacements(row).find(
    (placement) =>
      gridColumn >= placement.gridStart &&
      gridColumn < placement.gridStart + placement.colSpan
  );
}

function verticalMergeRowSpan(
  rows: OoxmlDocxTable["rows"],
  rowIndex: number,
  gridStart: number
): number | undefined {
  const currentPlacement = placementAtGridColumn(rows?.[rowIndex], gridStart);
  if (currentPlacement?.cell.verticalMerge !== "restart") {
    return undefined;
  }

  let span = 1;
  for (
    let nextRowIndex = rowIndex + 1;
    nextRowIndex < (rows?.length ?? 0);
    nextRowIndex += 1
  ) {
    const nextPlacement = placementAtGridColumn(
      rows?.[nextRowIndex],
      gridStart
    );
    if (
      !nextPlacement?.cell.verticalMerge ||
      nextPlacement.cell.verticalMerge === "restart"
    ) {
      break;
    }
    span += 1;
  }

  return span > 1 ? span : undefined;
}

function shouldSkipVerticalMergeContinuation(
  cell: OoxmlDocxTableCell
): boolean {
  return Boolean(cell.verticalMerge && cell.verticalMerge !== "restart");
}

function insideBordersForPlacement(
  table: OoxmlDocxTable,
  placement: TableCellPlacement,
  rowIndex: number,
  isEndRow: boolean,
  tableStyleRegions: OoxmlDocxTableStyleRegion[],
  tableProperties: Record<string, unknown> | undefined
): Partial<Record<CellBorderSide, string | undefined>> | undefined {
  const insideH = tableBorderStyleFromOoxml(
    table,
    "InsideH",
    tableStyleRegions,
    tableProperties
  );
  const insideV = tableBorderStyleFromOoxml(
    table,
    "InsideV",
    tableStyleRegions,
    tableProperties
  );
  if (!insideH && !insideV) {
    return undefined;
  }

  const insideBorders: Partial<Record<CellBorderSide, string | undefined>> = {};
  if (insideV) {
    if (placement.cellIndex > 0) {
      insideBorders.Left = insideV;
    }
    if (
      placement.cellIndex <
      rowCellPlacements(table.rows?.[rowIndex]).length - 1
    ) {
      insideBorders.Right = insideV;
    }
  }
  if (insideH) {
    if (rowIndex > 0) {
      insideBorders.Top = insideH;
    }
    if (!isEndRow) {
      insideBorders.Bottom = insideH;
    }
  }

  return Object.values(insideBorders).some((value) => value !== undefined)
    ? insideBorders
    : undefined;
}

function rowExceptionBordersForPlacement(
  rowTableProperties: Record<string, unknown> | undefined,
  placement: TableCellPlacement,
  rowIndex: number,
  isEndRow: boolean,
  cellCount: number
): Partial<Record<CellBorderSide, string | undefined>> | undefined {
  const insideH = tablePropertiesBorderFromOoxml(
    rowTableProperties,
    "InsideH"
  );
  const insideV = tablePropertiesBorderFromOoxml(
    rowTableProperties,
    "InsideV"
  );
  const borders: Partial<Record<CellBorderSide, string | undefined>> = {
    Bottom:
      tablePropertiesBorderFromOoxml(rowTableProperties, "Bottom") ??
      (!isEndRow ? insideH : undefined),
    Left:
      placement.cellIndex === 0
        ? tablePropertiesBorderFromOoxml(rowTableProperties, "Left")
        : insideV,
    Right:
      placement.cellIndex === cellCount - 1
        ? tablePropertiesBorderFromOoxml(rowTableProperties, "Right")
        : insideV,
    Top:
      tablePropertiesBorderFromOoxml(rowTableProperties, "Top") ??
      (rowIndex > 0 ? insideH : undefined)
  };

  return Object.values(borders).some((value) => value !== undefined)
    ? borders
    : undefined;
}

function adaptTableCell(
  cell: OoxmlDocxTableCell,
  index: number,
  defaultCellMargins: Required<DocxRenderBoxEdges>,
  context: DocxBlockAdapterContext,
  adaptBlocks: AdaptBlocks,
  insideBorders?: Partial<Record<CellBorderSide, string | undefined>>,
  rowExceptionBorders?: Partial<Record<CellBorderSide, string | undefined>>,
  rowTableProperties?: Record<string, unknown>,
  tableStyleRegions: OoxmlDocxTableStyleRegion[] = []
): DocxRenderTableCell {
  return {
    blocks: adaptBlocks(
      cell.blocks ?? [],
      tableCellBlockContext(context, tableStyleRegions)
    ),
    colSpan: gridSpan(cell),
    id: sourceId("tc", cell.source, index),
    style: cellStyleFromOoxml(
      cell,
      defaultCellMargins,
      insideBorders,
      rowExceptionBorders,
      rowTableProperties,
      tableStyleRegions
    )
  };
}

function adaptTableRows(
  table: OoxmlDocxTable,
  context: DocxBlockAdapterContext,
  adaptBlocks: AdaptBlocks
): DocxRenderTableRow[] {
  const tableProperties = tableStylePropertiesFromOoxml(table, context);
  const defaultCellMargins = tableDefaultCellMargins(table, tableProperties);
  const rowCount = table.rows?.length ?? 0;
  return (table.rows ?? []).map((row, rowIndex) => {
    const placements = rowCellPlacements(row);
    const cellCount = placements.length;
    const rowStyleRegions = matchingTableStyleRegions(table, context, {
      cellCount,
      cellIndex: 0,
      row,
      rowCount,
      rowIndex,
      table
    });
    const styleCantSplit = regionRowProperty(rowStyleRegions, [
      "cantSplit",
      "val"
    ]);
    const styleHeight = regionRowProperty(rowStyleRegions, ["trHeight", "val"]);
    const styleHeightRule = regionRowProperty(rowStyleRegions, [
      "trHeight",
      "hRule"
    ]);
    const styleTableHeader = regionRowProperty(rowStyleRegions, [
      "tblHeader",
      "val"
    ]);
    const rowTableProperties = recordFromUnknown(row.tablePropertiesException);
    const rowCellMargins = rowDefaultCellMargins(
      defaultCellMargins,
      rowTableProperties
    );
    const adaptedCells = placements.flatMap((placement) => {
      const { cell, cellIndex } = placement;
      if (shouldSkipVerticalMergeContinuation(cell)) {
        return [];
      }
      const tableStyleRegions = matchingTableStyleRegions(table, context, {
        cell,
        cellCount,
        cellIndex,
        row,
        rowCount,
        rowIndex,
        table
      });

      return [
        {
          ...adaptTableCell(
            cell,
            cellIndex,
            rowCellMargins,
            context,
            adaptBlocks,
            insideBordersForPlacement(
              table,
              placement,
              rowIndex,
              rowIndex === rowCount - 1,
              tableStyleRegions,
              tableProperties
            ),
            rowExceptionBordersForPlacement(
              rowTableProperties,
              placement,
              rowIndex,
              rowIndex === rowCount - 1,
              cellCount
            ),
            rowTableProperties,
            tableStyleRegions
          ),
          rowSpan: verticalMergeRowSpan(
            table.rows,
            rowIndex,
            placement.gridStart
          )
        }
      ];
    });

    return {
      cells: [
        omittedGridCell(row, "before", rowIndex),
        ...adaptedCells,
        omittedGridCell(row, "after", rowIndex)
      ].filter((cell): cell is DocxRenderTableCell => cell !== undefined),
      id: sourceId("tr", row.source, rowIndex),
      style: {
        avoidBreakInside:
          row.cantSplit !== undefined
            ? truthyOoxml(row.cantSplit)
            : truthyOoxml(styleCantSplit),
        heightPx: twipsToPx(row.height ?? styleHeight),
        heightRule: row.heightRule || styleHeightRule || undefined,
        isHeader:
          row.tableHeader !== undefined
            ? truthyOoxml(row.tableHeader)
            : truthyOoxml(styleTableHeader)
      }
    };
  });
}

export function adaptTable(
  table: OoxmlDocxTable,
  index: number,
  context: DocxBlockAdapterContext,
  adaptBlocks: AdaptBlocks
): DocxRenderTable {
  return {
    columns: tableColumnsFromOoxml(table),
    id: sourceId("tbl", table.source, index),
    rows: adaptTableRows(table, context, adaptBlocks),
    ...(table.source ? { source: table.source } : {}),
    style: tableStyleFromOoxml(table, context),
    type: "table"
  };
}
