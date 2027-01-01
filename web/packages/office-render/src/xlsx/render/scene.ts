import type {
  SpreadsheetRenderBorderSide,
  SpreadsheetRenderCell,
  SpreadsheetRenderCellStyle,
  SpreadsheetRenderMerge,
  SpreadsheetRenderObject,
  SpreadsheetRenderSheet,
  SpreadsheetRenderSparkline,
  SpreadsheetRenderTable
} from "../model";
import { createSheetBorderResolver } from "./border-resolver";
import {
  collectCellBorderSegments,
  type XlsxSceneBorderSegment
} from "./collect-borders";
import {
  type CellCoverExtend,
  createSheetCoverAccessor
} from "./cover-accessor";
import {
  gridXToViewportPaneX,
  gridYToViewportPaneY,
  isCellInRange,
  type XlsxCellRange,
  type XlsxCellRect,
  type XlsxSheetLayout,
  type XlsxViewportPane,
  type XlsxViewportTransform
} from "./layout";
import { createSheetParagraphAccessor } from "./paragraph-accessor";
import { type SpreadsheetRenderGeometry } from "./render-geometry";
import {
  hasCellText,
  shouldLayoutAsMultiline,
  type XlsxCellTextLayout
} from "./text-layout";
import {
  type SpreadsheetViewportAreaRange,
  type SpreadsheetViewportAreas
} from "./viewport-areas";

interface XlsxSheetCellRowIndex {
  cellsByStartRow: Map<number, SpreadsheetRenderCell[]>;
  maxRowSpan: number;
}

const overflowBlockerCache = new WeakMap<
  SpreadsheetRenderSheet,
  XlsxOverflowBlockerMaps
>();
const sheetCellRowIndexCache = new WeakMap<
  SpreadsheetRenderSheet,
  XlsxSheetCellRowIndex
>();

function sheetCellRowIndex(
  sheet: SpreadsheetRenderSheet
): XlsxSheetCellRowIndex {
  const cached = sheetCellRowIndexCache.get(sheet);
  if (cached) {
    return cached;
  }

  const cellsByStartRow = new Map<number, SpreadsheetRenderCell[]>();
  let maxRowSpan = 1;
  for (const cell of sheet.cells) {
    const rowSpan = Math.max(1, cell.rowSpan ?? 1);
    maxRowSpan = Math.max(maxRowSpan, rowSpan);
    const rowCells = cellsByStartRow.get(cell.row);
    if (rowCells) {
      rowCells.push(cell);
    } else {
      cellsByStartRow.set(cell.row, [cell]);
    }
  }
  for (const merge of sheet.merges) {
    maxRowSpan = Math.max(maxRowSpan, Math.max(1, merge.rowSpan));
  }

  const index = { cellsByStartRow, maxRowSpan };
  sheetCellRowIndexCache.set(sheet, index);
  return index;
}

function forEachCellIntersectingRanges(
  sheet: SpreadsheetRenderSheet,
  ranges: XlsxCellRange[],
  cellRenderRange: (
    cell: SpreadsheetRenderCell
  ) => Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan">,
  callback: (cell: SpreadsheetRenderCell) => void
): void {
  const { cellsByStartRow, maxRowSpan } = sheetCellRowIndex(sheet);
  const visited = new Set<SpreadsheetRenderCell>();

  for (const range of ranges) {
    const startRow = Math.max(0, range.startRow - maxRowSpan + 1);
    for (let row = startRow; row <= range.endRow; row += 1) {
      const rowCells = cellsByStartRow.get(row);
      if (!rowCells) {
        continue;
      }
      for (const cell of rowCells) {
        if (visited.has(cell) || !isCellInRange(cellRenderRange(cell), range)) {
          continue;
        }
        visited.add(cell);
        callback(cell);
      }
    }
  }
}

export interface XlsxSceneCell {
  /** Sheet TransformTable.borderBottom — owned edge attached at collect. */
  borderBottom?: SpreadsheetRenderBorderSide;
  /** Sheet TransformTable.borderRight — owned edge attached at collect. */
  borderRight?: SpreadsheetRenderBorderSide;
  /** Sheet body-canvas renderBorder output — join-adjusted, cell-local. */
  borderSegments?: XlsxSceneBorderSegment[];
  cell: SpreadsheetRenderCell;
  clipRect: XlsxCellRect;
  /** Sheet RowCoverAccessor cover extend (px), attached at collect when precomputed. */
  coverExtend?: CellCoverExtend;
  /** Sheet content-space origin for scroll reproject (RenderEngine cell-local → global). */
  gridX: number;
  gridY: number;
  pane: XlsxViewportPane;
  rect: XlsxCellRect;
  /** Sheet TransformTable.lines from ParagraphAccessor. */
  textLayout?: XlsxCellTextLayout;
}

export interface XlsxSceneMergeBackplate {
  clipRect: XlsxCellRect;
  merge: SpreadsheetRenderMerge;
  rect: XlsxCellRect;
  sourceCell?: SpreadsheetRenderCell;
}

export interface XlsxSceneObject {
  clipRect: XlsxCellRect;
  object: SpreadsheetRenderObject;
  rect: XlsxCellRect;
}

export interface XlsxSceneTable {
  columnStripeRects: XlsxCellRect[];
  clipRect: XlsxCellRect;
  headerRect?: XlsxCellRect;
  rect: XlsxCellRect;
  stripeRects: XlsxCellRect[];
  table: SpreadsheetRenderTable;
}

export interface XlsxSceneAutoFilterButton {
  col: number;
  clipRect: XlsxCellRect;
  rect: XlsxCellRect;
  row: number;
  verticalAlign?: SpreadsheetRenderCellStyle["verticalAlign"];
}

export interface XlsxSceneAutoFilterRange {
  clipRect: XlsxCellRect;
  rect: XlsxCellRect;
}

export interface XlsxSceneSparklineBar {
  clipRect: XlsxCellRect;
  color: string;
  height: number;
  sparkline: SpreadsheetRenderSparkline;
  width: number;
  x: number;
  y: number;
}

export interface XlsxSceneSparklineLine {
  clipRect: XlsxCellRect;
  color: string;
  points: Array<{ x: number; y: number }>;
  sparkline: SpreadsheetRenderSparkline;
}

export interface XlsxSceneFreezeLine {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

export interface XlsxSceneGridLine {
  clipRect: XlsxCellRect;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

interface XlsxOverflowBlocker {
  cell?: SpreadsheetRenderCell;
  col: number;
}

interface XlsxOverflowBlockerMaps {
  left: Map<number, XlsxOverflowBlocker[]>;
  right: Map<number, XlsxOverflowBlocker[]>;
}

export interface XlsxSceneHeaderCell {
  clipRect: XlsxCellRect;
  index: number;
  label: string;
  outlineLevel?: number;
  rect: XlsxCellRect;
  textX: number;
  textY: number;
}

export interface XlsxSceneCorner {
  triangle: [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number }
  ];
}

export interface XlsxSceneHeaderHiddenIndicator {
  clipRect: XlsxCellRect;
  points: [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number }
  ];
}

export interface XlsxSceneHeaders {
  backgroundRects: XlsxCellRect[];
  columnClipRect: XlsxCellRect;
  columns: XlsxSceneHeaderCell[];
  corner: XlsxSceneCorner;
  hiddenIndicators: XlsxSceneHeaderHiddenIndicator[];
  rowClipRect: XlsxCellRect;
  rows: XlsxSceneHeaderCell[];
}

export interface XlsxSheetScene {
  autoFilterButtons: XlsxSceneAutoFilterButton[];
  autoFilterRanges: XlsxSceneAutoFilterRange[];
  cells: XlsxSceneCell[];
  freezeLines: XlsxSceneFreezeLine[];
  gridLines: XlsxSceneGridLine[];
  headers?: XlsxSceneHeaders;
  mergeBackplates: XlsxSceneMergeBackplate[];
  objects: XlsxSceneObject[];
  sparklineBars: XlsxSceneSparklineBar[];
  sparklineLines: XlsxSceneSparklineLine[];
  tables: XlsxSceneTable[];
}

function isInAnyRange(
  item: Pick<SpreadsheetRenderCell, "col" | "colSpan" | "row" | "rowSpan">,
  ranges: XlsxCellRange[]
): boolean {
  return ranges.some((range) => isCellInRange(item, range));
}

export interface CollectSheetSceneOptions {
  /** Sheet CollectEngine.cachedCells — reused across scroll when useCellCache. */
  cellCache?: Map<string, XlsxSceneCell>;
  /** When set, skip cell enumeration and use these cells as the body scene. */
  cells?: XlsxSceneCell[];
  useCellCache?: boolean;
}

export function collectSheetScene(
  renderGeometry: SpreadsheetRenderGeometry,
  ranges: XlsxCellRange[],
  viewportAreas?: SpreadsheetViewportAreas,
  options: CollectSheetSceneOptions = {}
): XlsxSheetScene {
  const cells = options.cells ?? [
    ...collectDimensionStyledCells(
      renderGeometry,
      ranges,
      viewportAreas,
      options
    ),
    ...collectCells(renderGeometry, ranges, viewportAreas, options)
  ];

  return {
    autoFilterButtons: viewportAreas
      ? collectAutoFilterButtons(renderGeometry, ranges, viewportAreas)
      : [],
    autoFilterRanges: viewportAreas
      ? collectAutoFilterRanges(renderGeometry, ranges, viewportAreas)
      : [],
    cells,
    freezeLines: viewportAreas ? collectFreezeLines(viewportAreas) : [],
    gridLines: viewportAreas
      ? collectGridLines(renderGeometry, ranges, viewportAreas)
      : [],
    headers: viewportAreas
      ? collectHeaders(renderGeometry, ranges, viewportAreas)
      : undefined,
    mergeBackplates: collectMergeBackplates(
      renderGeometry,
      ranges,
      viewportAreas
    ),
    objects: viewportAreas ? collectObjects(renderGeometry, viewportAreas) : [],
    sparklineBars: viewportAreas
      ? collectSparklineBars(renderGeometry, ranges, viewportAreas)
      : [],
    sparklineLines: viewportAreas
      ? collectSparklineLines(renderGeometry, ranges, viewportAreas)
      : [],
    tables: viewportAreas
      ? collectTables(renderGeometry, ranges, viewportAreas)
      : []
  };
}

function paneForAreaRange(
  areaRange: SpreadsheetViewportAreaRange
): XlsxViewportPane {
  return {
    colArea: areaRange.colArea,
    rowArea: areaRange.rowArea
  };
}

export function sceneCellCacheKey(
  row: number,
  col: number,
  pane: XlsxViewportPane
): string {
  return `${row}:${col}:${pane.colArea}:${pane.rowArea}`;
}

function attachTransformFields(
  renderGeometry: SpreadsheetRenderGeometry,
  item: { cell: SpreadsheetRenderCell; rect: XlsxCellRect },
  clipRect: XlsxCellRect,
  pane: XlsxViewportPane
): XlsxSceneCell {
  const sheet = renderGeometry.sheet;
  const resolver = createSheetBorderResolver(sheet);
  const borders = resolver.getBorder(item.cell.row, item.cell.col);
  const coverAccessor = createSheetCoverAccessor(sheet);
  // Only attach after RowCoverAccessor-style precompute; empty zeros would mask real extents.
  const coverExtend = coverAccessor.isComputed
    ? coverAccessor.getCoverExtend(item.cell.row, item.cell.col)
    : undefined;
  const paragraph = createSheetParagraphAccessor(sheet);
  const textLayout = paragraph.isComputed
    ? paragraph.getParagraph(item.cell.row, item.cell.col)
    : undefined;
  const column = sheet.columns[item.cell.col];
  const row = sheet.rows[item.cell.row];
  const borderRight = borders?.right;
  const borderBottom = borders?.bottom;
  return {
    borderBottom,
    borderRight,
    borderSegments: collectCellBorderSegments(
      item.cell,
      item.rect,
      clipRect,
      resolver,
      { borderBottom, borderRight }
    ),
    cell: item.cell,
    clipRect,
    coverExtend,
    gridX: column?.xPx ?? 0,
    gridY: row?.yPx ?? 0,
    pane,
    rect: item.rect,
    textLayout
  };
}

function takeCachedOrAttach(
  renderGeometry: SpreadsheetRenderGeometry,
  item: { cell: SpreadsheetRenderCell; rect: XlsxCellRect },
  clipRect: XlsxCellRect,
  pane: XlsxViewportPane,
  options: CollectSheetSceneOptions,
  viewportAreas: SpreadsheetViewportAreas | undefined
): XlsxSceneCell {
  const key = sceneCellCacheKey(item.cell.row, item.cell.col, pane);
  if (options.useCellCache && options.cellCache?.has(key) && viewportAreas) {
    return reprojectSceneCell(
      options.cellCache.get(key)!,
      viewportAreas.layout,
      viewportAreas.viewport,
      viewportAreas
    );
  }
  const attached = attachTransformFields(renderGeometry, item, clipRect, pane);
  options.cellCache?.set(key, attached);
  return attached;
}

function collectCells(
  renderGeometry: SpreadsheetRenderGeometry,
  ranges: XlsxCellRange[],
  viewportAreas?: SpreadsheetViewportAreas,
  options: CollectSheetSceneOptions = {}
): XlsxSceneCell[] {
  const cells: XlsxSceneCell[] = [];
  forEachCellIntersectingRanges(
    renderGeometry.sheet,
    ranges,
    (cell) => renderGeometry.cellRenderRange(cell),
    (cell) => {
      if (!viewportAreas?.viewport) {
        const item = renderGeometry.transformCell(cell);
        if (item) {
          const pane: XlsxViewportPane = {
            colArea:
              cell.col < (renderGeometry.sheet.freeze?.colCount ?? 0)
                ? "frozen"
                : "flow",
            rowArea:
              cell.row < (renderGeometry.sheet.freeze?.rowCount ?? 0)
                ? "frozen"
                : "flow"
          };
          cells.push(
            takeCachedOrAttach(
              renderGeometry,
              item,
              viewportAreas?.bodyClipRect() ?? item.rect,
              pane,
              options,
              viewportAreas
            )
          );
        }
        return;
      }

      const cellRange = renderGeometry.cellRenderRange(cell);
      for (const areaRange of viewportAreas.areaRanges) {
        if (!isCellInRange(cellRange, areaRange.range)) {
          continue;
        }
        const pane = paneForAreaRange(areaRange);
        const item = renderGeometry.transformCellInPane(cell, pane);
        if (item) {
          cells.push(
            takeCachedOrAttach(
              renderGeometry,
              item,
              paneClipRectForAreaRange(viewportAreas, areaRange),
              pane,
              options,
              viewportAreas
            )
          );
        }
      }
    }
  );
  return viewportAreas?.viewport
    ? [
        ...cells,
        ...collectOverflowSourceCells(renderGeometry, viewportAreas, options)
      ]
    : cells;
}

function collectOverflowSourceCells(
  renderGeometry: SpreadsheetRenderGeometry,
  viewportAreas: SpreadsheetViewportAreas,
  options: CollectSheetSceneOptions = {}
): XlsxSceneCell[] {
  const cells: XlsxSceneCell[] = [];
  const visited = new Set<string>();
  const blockers = overflowBlockerMaps(renderGeometry);
  for (const areaRange of viewportAreas.areaRanges) {
    for (
      let row = areaRange.range.startRow;
      row <= areaRange.range.endRow;
      row += 1
    ) {
      collectHorizontalOverflowSourceCell(
        renderGeometry,
        viewportAreas,
        areaRange,
        row,
        "left",
        blockers,
        cells,
        visited,
        options
      );
      collectHorizontalOverflowSourceCell(
        renderGeometry,
        viewportAreas,
        areaRange,
        row,
        "right",
        blockers,
        cells,
        visited,
        options
      );
    }
  }
  return cells;
}

function collectHorizontalOverflowSourceCell(
  renderGeometry: SpreadsheetRenderGeometry,
  viewportAreas: SpreadsheetViewportAreas,
  areaRange: SpreadsheetViewportAreaRange,
  row: number,
  side: "left" | "right",
  blockers: XlsxOverflowBlockerMaps,
  cells: XlsxSceneCell[],
  visited: Set<string>,
  options: CollectSheetSceneOptions = {}
): void {
  if (renderGeometry.rows[row]?.hidden) {
    return;
  }

  const blocker = nearestOverflowBlocker(
    blockers[side].get(row) ?? [],
    side === "left" ? areaRange.range.startCol : areaRange.range.endCol,
    side
  );
  if (
    !blocker?.cell ||
    renderGeometry.columns[blocker.cell.col]?.hidden ||
    !isHorizontalOverflowSource(blocker.cell, side)
  ) {
    return;
  }

  const pane = paneForAreaRange(areaRange);
  const key = `${row}:${blocker.cell.col}:${pane.colArea}:${pane.rowArea}`;
  if (!visited.has(key)) {
    visited.add(key);
    const item = renderGeometry.transformCellInPane(blocker.cell, pane);
    if (item) {
      cells.push(
        takeCachedOrAttach(
          renderGeometry,
          item,
          paneClipRectForAreaRange(viewportAreas, areaRange),
          pane,
          options,
          viewportAreas
        )
      );
    }
  }
}

function overflowBlockerMaps(
  renderGeometry: SpreadsheetRenderGeometry
): XlsxOverflowBlockerMaps {
  const cached = overflowBlockerCache.get(renderGeometry.sheet);
  if (cached) {
    return cached;
  }

  const left = new Map<number, XlsxOverflowBlocker[]>();
  const right = new Map<number, XlsxOverflowBlocker[]>();
  const add = (
    map: Map<number, XlsxOverflowBlocker[]>,
    row: number,
    blocker: XlsxOverflowBlocker
  ): void => {
    const rowBlockers = map.get(row);
    if (rowBlockers) {
      rowBlockers.push(blocker);
    } else {
      map.set(row, [blocker]);
    }
  };

  for (const sourceCell of renderGeometry.sheet.cells) {
    if (renderGeometry.rows[sourceCell.row]?.hidden) {
      continue;
    }
    const cell = renderGeometry.cellAt(sourceCell.row, sourceCell.col);
    if (!cell || (!hasCellText(cell) && !cell.clipboardText && !cell.formula)) {
      continue;
    }
    add(left, cell.row, { cell, col: cell.col });
    add(right, cell.row, { cell, col: cell.col });
  }

  for (const merge of renderGeometry.sheet.merges) {
    const rightCol = merge.col + merge.colSpan - 1;
    for (let row = merge.row; row < merge.row + merge.rowSpan; row += 1) {
      add(left, row, { col: rightCol });
      add(right, row, { col: merge.col });
    }
  }

  for (const map of [left, right]) {
    for (const rowBlockers of map.values()) {
      rowBlockers.sort((a, b) => a.col - b.col);
    }
  }

  const maps = { left, right };
  overflowBlockerCache.set(renderGeometry.sheet, maps);
  return maps;
}

function nearestOverflowBlocker(
  blockers: XlsxOverflowBlocker[],
  edgeCol: number,
  side: "left" | "right"
): XlsxOverflowBlocker | undefined {
  if (side === "left") {
    for (let index = blockers.length - 1; index >= 0; index -= 1) {
      if (blockers[index]!.col < edgeCol) {
        return blockers[index];
      }
    }
    return undefined;
  }

  return blockers.find((blocker) => blocker.col > edgeCol);
}

function isHorizontalOverflowSource(
  cell: SpreadsheetRenderCell,
  side: "left" | "right"
): boolean {
  if (
    shouldLayoutAsMultiline(cell) ||
    (!hasCellText(cell) && !cell.clipboardText && !cell.formula)
  ) {
    return false;
  }

  const align = cell.style.horizontalAlign ?? "left";
  return side === "left" ? align !== "right" : align !== "left";
}

function collectMergeBackplates(
  renderGeometry: SpreadsheetRenderGeometry,
  ranges: XlsxCellRange[],
  viewportAreas?: SpreadsheetViewportAreas
): XlsxSceneMergeBackplate[] {
  return renderGeometry.sheet.merges
    .filter((merge) => isInAnyRange(merge, ranges))
    .flatMap((merge) => {
      if (!viewportAreas?.viewport) {
        const item = renderGeometry.transformMerge(merge);
        return item
          ? [{ ...item, clipRect: viewportAreas?.bodyClipRect() ?? item.rect }]
          : [];
      }

      return viewportAreas.areaRanges
        .filter((areaRange) => isCellInRange(merge, areaRange.range))
        .flatMap((areaRange) => {
          const item = renderGeometry.transformMergeInPane(
            merge,
            paneForAreaRange(areaRange)
          );
          return item
            ? [
                {
                  ...item,
                  clipRect: paneClipRectForAreaRange(viewportAreas, areaRange)
                }
              ]
            : [];
        });
    });
}

function collectObjects(
  renderGeometry: SpreadsheetRenderGeometry,
  viewportAreas: SpreadsheetViewportAreas
): XlsxSceneObject[] {
  return renderGeometry.sheet.objects.flatMap((object) => {
    if (!viewportAreas.viewport) {
      const item = renderGeometry.transformObject(object);
      if (!item || !rectsIntersect(item.rect, viewportAreas.bodyClipRect())) {
        return [];
      }
      return [{ ...item, clipRect: viewportAreas.bodyClipRect() }];
    }

    return viewportAreas.areaRanges.flatMap((areaRange) => {
      const clipRect = paneClipRectForAreaRange(viewportAreas, areaRange);
      const item = renderGeometry.transformObjectInPane(object, {
        colArea: areaRange.colArea,
        rowArea: areaRange.rowArea
      });
      return item && rectsIntersect(item.rect, clipRect)
        ? [{ ...item, clipRect }]
        : [];
    });
  });
}

function rectsIntersect(left: XlsxCellRect, right: XlsxCellRect): boolean {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
  );
}

function paneClipRectForAreaRange(
  viewportAreas: SpreadsheetViewportAreas,
  areaRange: SpreadsheetViewportAreaRange
): XlsxCellRect {
  return paneClipRectForPane(viewportAreas, {
    colArea: areaRange.colArea,
    rowArea: areaRange.rowArea
  });
}

export function paneClipRectForPane(
  viewportAreas: SpreadsheetViewportAreas,
  pane: XlsxViewportPane
): XlsxCellRect {
  const frozenColumnWidthPx = viewportAreas.frozenColumnWidthPx;
  const frozenRowHeightPx = viewportAreas.frozenRowHeightPx;
  const flowWidthPx = Math.max(
    0,
    viewportAreas.viewportWidthPx -
      viewportAreas.layout.rowHeaderWidthPx -
      frozenColumnWidthPx
  );
  const flowHeightPx = Math.max(
    0,
    viewportAreas.viewportHeightPx -
      viewportAreas.layout.columnHeaderHeightPx -
      frozenRowHeightPx
  );

  return {
    height: pane.rowArea === "frozen" ? frozenRowHeightPx : flowHeightPx,
    width: pane.colArea === "frozen" ? frozenColumnWidthPx : flowWidthPx,
    x:
      pane.colArea === "frozen"
        ? viewportAreas.layout.rowHeaderWidthPx
        : viewportAreas.layout.rowHeaderWidthPx + frozenColumnWidthPx,
    y:
      pane.rowArea === "frozen"
        ? viewportAreas.layout.columnHeaderHeightPx
        : viewportAreas.layout.columnHeaderHeightPx + frozenRowHeightPx
  };
}

/**
 * Sheet RenderEngine.convertCellDataToGlobal: keep cell/transform payload, project
 * content-space grid origin into the current viewport pane.
 */
export function reprojectSceneCell(
  cell: XlsxSceneCell,
  layout: XlsxSheetLayout,
  viewport: XlsxViewportTransform | undefined,
  viewportAreas: SpreadsheetViewportAreas
): XlsxSceneCell {
  const rect = {
    height: cell.rect.height,
    width: cell.rect.width,
    x: gridXToViewportPaneX(layout, cell.gridX, cell.pane.colArea, viewport),
    y: gridYToViewportPaneY(layout, cell.gridY, cell.pane.rowArea, viewport)
  };
  return {
    ...cell,
    clipRect: paneClipRectForPane(viewportAreas, cell.pane),
    rect
  };
}

export function reprojectSceneCells(
  cells: XlsxSceneCell[],
  layout: XlsxSheetLayout,
  viewport: XlsxViewportTransform | undefined,
  viewportAreas: SpreadsheetViewportAreas
): XlsxSceneCell[] {
  return cells.map((cell) =>
    reprojectSceneCell(cell, layout, viewport, viewportAreas)
  );
}

function collectDimensionStyledCells(
  renderGeometry: SpreadsheetRenderGeometry,
  ranges: XlsxCellRange[],
  viewportAreas?: SpreadsheetViewportAreas,
  options: CollectSheetSceneOptions = {}
): XlsxSceneCell[] {
  const cells: XlsxSceneCell[] = [];
  const visited = new Set<string>();

  for (const range of ranges) {
    for (let row = range.startRow; row <= range.endRow; row += 1) {
      if (renderGeometry.rows[row]?.hidden) {
        continue;
      }
      for (let col = range.startCol; col <= range.endCol; col += 1) {
        if (renderGeometry.columns[col]?.hidden) {
          continue;
        }

        const key = `${row}:${col}`;
        if (visited.has(key)) {
          continue;
        }
        visited.add(key);

        const item = renderGeometry.transformDimensionStyledCell(row, col);
        if (item) {
          const pane: XlsxViewportPane = {
            colArea:
              col < (renderGeometry.sheet.freeze?.colCount ?? 0)
                ? "frozen"
                : "flow",
            rowArea:
              row < (renderGeometry.sheet.freeze?.rowCount ?? 0)
                ? "frozen"
                : "flow"
          };
          cells.push(
            takeCachedOrAttach(
              renderGeometry,
              item,
              viewportAreas?.paneClipRect(item.cell) ?? item.rect,
              pane,
              options,
              viewportAreas
            )
          );
        }
      }
    }
  }

  return cells;
}

function eachVisibleColumn(
  ranges: XlsxCellRange[],
  callback: (columnIndex: number) => void
): void {
  const visited = new Set<number>();
  for (const range of ranges) {
    for (let index = range.startCol; index <= range.endCol; index += 1) {
      if (visited.has(index)) {
        continue;
      }
      visited.add(index);
      callback(index);
    }
  }
}

function eachVisibleRow(
  ranges: XlsxCellRange[],
  callback: (rowIndex: number) => void
): void {
  const visited = new Set<number>();
  for (const range of ranges) {
    for (let index = range.startRow; index <= range.endRow; index += 1) {
      if (visited.has(index)) {
        continue;
      }
      visited.add(index);
      callback(index);
    }
  }
}

function collectGridLines(
  renderGeometry: SpreadsheetRenderGeometry,
  ranges: XlsxCellRange[],
  viewportAreas: SpreadsheetViewportAreas
): XlsxSceneGridLine[] {
  if (!renderGeometry.sheet.showGridLines) {
    return [];
  }

  const lines: XlsxSceneGridLine[] = [];
  eachVisibleColumn(ranges, (columnIndex) => {
    const column = renderGeometry.columns[columnIndex];
    if (!column || column.hidden) {
      return;
    }

    const x =
      renderGeometry.cellRect({ col: column.index, row: 0 }).x +
      column.widthPx +
      0.5;
    const clipRect = viewportAreas.columnBodyClipRect(column.index);
    if (x < clipRect.x || x > clipRect.x + clipRect.width) {
      return;
    }

    lines.push({
      clipRect,
      fromX: x,
      fromY: viewportAreas.layout.columnHeaderHeightPx,
      toX: x,
      toY: viewportAreas.viewportHeightPx
    });
  });
  eachVisibleRow(ranges, (rowIndex) => {
    const row = renderGeometry.rows[rowIndex];
    if (!row || row.hidden) {
      return;
    }

    const y =
      renderGeometry.cellRect({ col: 0, row: row.index }).y +
      row.heightPx +
      0.5;
    const clipRect = viewportAreas.rowBodyClipRect(row.index);
    if (y < clipRect.y || y > clipRect.y + clipRect.height) {
      return;
    }

    lines.push({
      clipRect,
      fromX: viewportAreas.layout.rowHeaderWidthPx,
      fromY: y,
      toX: viewportAreas.viewportWidthPx,
      toY: y
    });
  });

  return lines;
}

function collectHeaders(
  renderGeometry: SpreadsheetRenderGeometry,
  ranges: XlsxCellRange[],
  viewportAreas: SpreadsheetViewportAreas
): XlsxSceneHeaders | undefined {
  const { layout } = viewportAreas;
  if (!renderGeometry.sheet.showHeaders) {
    return undefined;
  }

  const columns: XlsxSceneHeaderCell[] = [];
  const hiddenIndicators: XlsxSceneHeaderHiddenIndicator[] = [];
  const rows: XlsxSceneHeaderCell[] = [];
  eachVisibleColumn(ranges, (columnIndex) => {
    const column = renderGeometry.columns[columnIndex];
    if (!column || column.hidden) {
      return;
    }

    const x = renderGeometry.cellRect({ col: column.index, row: 0 }).x;
    columns.push({
      clipRect: viewportAreas.columnHeaderClipRect(column.index),
      index: column.index,
      label: renderGeometry.colContent(column.index),
      outlineLevel: column.outlineLevel,
      rect: {
        height: layout.columnHeaderHeightPx,
        width: column.widthPx,
        x,
        y: 0
      },
      textX: x + column.widthPx / 2,
      textY: layout.columnHeaderHeightPx / 2
    });
    const clipRect = viewportAreas.columnHeaderClipRect(column.index);
    if (hasHiddenNeighbor(renderGeometry.columns, column.index, 1)) {
      hiddenIndicators.push({
        clipRect,
        points: columnHiddenIndicatorPoints(
          {
            height: layout.columnHeaderHeightPx,
            width: column.widthPx,
            x,
            y: 0
          },
          "left"
        )
      });
    }
    if (hasHiddenNeighbor(renderGeometry.columns, column.index, -1)) {
      hiddenIndicators.push({
        clipRect,
        points: columnHiddenIndicatorPoints(
          {
            height: layout.columnHeaderHeightPx,
            width: column.widthPx,
            x,
            y: 0
          },
          "right"
        )
      });
    }
  });
  eachVisibleRow(ranges, (rowIndex) => {
    const row = renderGeometry.rows[rowIndex];
    if (!row || row.hidden) {
      return;
    }

    const y = renderGeometry.cellRect({ col: 0, row: row.index }).y;
    rows.push({
      clipRect: viewportAreas.rowHeaderClipRect(row.index),
      index: row.index,
      label: renderGeometry.rowContent(row.index),
      outlineLevel: row.outlineLevel,
      rect: {
        height: row.heightPx,
        width: layout.rowHeaderWidthPx,
        x: 0,
        y
      },
      textX: layout.rowHeaderWidthPx / 2,
      textY: y + row.heightPx / 2
    });
    const clipRect = viewportAreas.rowHeaderClipRect(row.index);
    if (hasHiddenNeighbor(renderGeometry.rows, row.index, 1)) {
      hiddenIndicators.push({
        clipRect,
        points: rowHiddenIndicatorPoints(
          { height: row.heightPx, width: layout.rowHeaderWidthPx, x: 0, y },
          "up"
        )
      });
    }
    if (hasHiddenNeighbor(renderGeometry.rows, row.index, -1)) {
      hiddenIndicators.push({
        clipRect,
        points: rowHiddenIndicatorPoints(
          { height: row.heightPx, width: layout.rowHeaderWidthPx, x: 0, y },
          "down"
        )
      });
    }
  });

  return {
    backgroundRects: [
      {
        height: layout.columnHeaderHeightPx,
        width: viewportAreas.viewportWidthPx,
        x: 0,
        y: 0
      },
      {
        height: viewportAreas.viewportHeightPx,
        width: layout.rowHeaderWidthPx,
        x: 0,
        y: 0
      }
    ],
    columnClipRect: {
      height: layout.columnHeaderHeightPx,
      width: Math.max(
        0,
        viewportAreas.viewportWidthPx - layout.rowHeaderWidthPx
      ),
      x: layout.rowHeaderWidthPx,
      y: 0
    },
    columns,
    corner: {
      triangle: [
        { x: layout.rowHeaderWidthPx - 14, y: layout.columnHeaderHeightPx - 4 },
        { x: layout.rowHeaderWidthPx - 4, y: layout.columnHeaderHeightPx - 4 },
        { x: layout.rowHeaderWidthPx - 4, y: layout.columnHeaderHeightPx - 14 }
      ]
    },
    hiddenIndicators,
    rowClipRect: {
      height: Math.max(
        0,
        viewportAreas.viewportHeightPx - layout.columnHeaderHeightPx
      ),
      width: layout.rowHeaderWidthPx,
      x: 0,
      y: layout.columnHeaderHeightPx
    },
    rows
  };
}

function hasHiddenNeighbor(
  items: Array<{ hidden?: boolean }>,
  index: number,
  direction: -1 | 1
): boolean {
  const candidate = items[index + direction];
  return Boolean(candidate?.hidden);
}

function columnHiddenIndicatorPoints(
  rect: XlsxCellRect,
  direction: "left" | "right"
): XlsxSceneHeaderHiddenIndicator["points"] {
  const top = rect.y + 4;
  if (direction === "left") {
    return [
      { x: rect.x + rect.width - 9, y: rect.y + 8 },
      { x: rect.x + rect.width - 5, y: top },
      { x: rect.x + rect.width - 5, y: top + 8 }
    ];
  }

  return [
    { x: rect.x + 9, y: rect.y + 8 },
    { x: rect.x + 5, y: top + 8 },
    { x: rect.x + 5, y: top }
  ];
}

function rowHiddenIndicatorPoints(
  rect: XlsxCellRect,
  direction: "down" | "up"
): XlsxSceneHeaderHiddenIndicator["points"] {
  const left = rect.x + 2;
  if (direction === "up") {
    return [
      { x: left + 4, y: rect.y + rect.height - 9 },
      { x: left + 8, y: rect.y + rect.height - 5 },
      { x: left, y: rect.y + rect.height - 5 }
    ];
  }

  return [
    { x: left + 4, y: rect.y + 9 },
    { x: left, y: rect.y + 5 },
    { x: left + 8, y: rect.y + 5 }
  ];
}

function collectTables(
  renderGeometry: SpreadsheetRenderGeometry,
  ranges: XlsxCellRange[],
  viewportAreas: SpreadsheetViewportAreas
): XlsxSceneTable[] {
  return renderGeometry.sheet.tables
    .filter((table) => isInAnyRange(table, ranges))
    .flatMap((table) => {
      if (!viewportAreas.viewport) {
        const item = collectTable(
          renderGeometry,
          table,
          { colArea: "flow", rowArea: "flow" },
          viewportAreas.bodyClipRect()
        );
        return item ? [item] : [];
      }

      return viewportAreas.areaRanges
        .filter((areaRange) => isCellInRange(table, areaRange.range))
        .flatMap((areaRange) => {
          const item = collectTable(
            renderGeometry,
            table,
            paneForAreaRange(areaRange),
            paneClipRectForAreaRange(viewportAreas, areaRange)
          );
          return item ? [item] : [];
        });
    });
}

function collectTable(
  renderGeometry: SpreadsheetRenderGeometry,
  table: SpreadsheetRenderTable,
  pane: XlsxViewportPane,
  clipRect: XlsxCellRect
): XlsxSceneTable | undefined {
  const rect = renderGeometry.cellRectInPane(table, pane);
  if (rect.width <= 0 || rect.height <= 0) {
    return undefined;
  }

  return {
    columnStripeRects: collectTableColumnStripeRects(
      renderGeometry,
      table,
      pane
    ),
    clipRect,
    headerRect: collectTableHeaderRect(renderGeometry, table, pane),
    rect,
    stripeRects: collectTableStripeRects(renderGeometry, table, pane),
    table
  };
}

function collectTableHeaderRect(
  renderGeometry: SpreadsheetRenderGeometry,
  table: SpreadsheetRenderTable,
  pane: XlsxViewportPane
): XlsxCellRect | undefined {
  if (table.rowSpan <= 0) {
    return undefined;
  }

  const rect = renderGeometry.cellRectInPane(
    { col: table.col, colSpan: table.colSpan, row: table.row, rowSpan: 1 },
    pane
  );
  return rect.width > 0 && rect.height > 0 ? rect : undefined;
}

function collectTableStripeRects(
  renderGeometry: SpreadsheetRenderGeometry,
  table: SpreadsheetRenderTable,
  pane: XlsxViewportPane
): XlsxCellRect[] {
  if (!table.showRowStripes || table.rowSpan <= 1) {
    return [];
  }

  const rects: XlsxCellRect[] = [];
  for (let row = table.row + 1; row < table.row + table.rowSpan; row += 2) {
    const rect = renderGeometry.cellRectInPane(
      { col: table.col, colSpan: table.colSpan, row, rowSpan: 1 },
      pane
    );
    if (rect.width > 0 && rect.height > 0) {
      rects.push(rect);
    }
  }

  return rects;
}

function collectTableColumnStripeRects(
  renderGeometry: SpreadsheetRenderGeometry,
  table: SpreadsheetRenderTable,
  pane: XlsxViewportPane
): XlsxCellRect[] {
  if (!table.showColumnStripes || table.colSpan <= 1) {
    return [];
  }

  const rects: XlsxCellRect[] = [];
  const bodyRow = table.row + 1;
  const bodyRowSpan = Math.max(1, table.rowSpan - 1);
  for (let col = table.col; col < table.col + table.colSpan; col += 2) {
    const rect = renderGeometry.cellRectInPane(
      { col, colSpan: 1, row: bodyRow, rowSpan: bodyRowSpan },
      pane
    );
    if (rect.width > 0 && rect.height > 0) {
      rects.push(rect);
    }
  }

  return rects;
}

function collectAutoFilterButtons(
  renderGeometry: SpreadsheetRenderGeometry,
  ranges: XlsxCellRange[],
  viewportAreas: SpreadsheetViewportAreas
): XlsxSceneAutoFilterButton[] {
  const buttons: XlsxSceneAutoFilterButton[] = [];
  const visited = new Set<string>();
  const collectHeaderRange = (
    headerRange: Pick<
      SpreadsheetRenderCell,
      "col" | "colSpan" | "row" | "rowSpan"
    >
  ) => {
    if (!isInAnyRange(headerRange, ranges)) {
      return;
    }

    for (
      let col = headerRange.col;
      col < headerRange.col + (headerRange.colSpan ?? 1);
      col += 1
    ) {
      const key = `${headerRange.row}:${col}`;
      if (visited.has(key)) {
        continue;
      }
      visited.add(key);
      const rect = renderGeometry.cellRect({ col, row: headerRange.row });
      if (rect.width >= 12 && rect.height >= 12) {
        buttons.push({
          clipRect: viewportAreas.paneClipRect({ col, row: headerRange.row }),
          col,
          rect,
          row: headerRange.row,
          verticalAlign: renderGeometry.cellAt(headerRange.row, col)?.style
            .verticalAlign
        });
      }
    }
  };

  const filter = renderGeometry.sheet.autoFilter;
  if (filter) {
    collectHeaderRange({ ...filter, rowSpan: 1 });
  }

  for (const table of renderGeometry.sheet.tables) {
    collectHeaderRange({
      col: table.col,
      colSpan: table.colSpan,
      row: table.row,
      rowSpan: 1
    });
  }

  return buttons;
}

function collectAutoFilterRanges(
  renderGeometry: SpreadsheetRenderGeometry,
  ranges: XlsxCellRange[],
  viewportAreas: SpreadsheetViewportAreas
): XlsxSceneAutoFilterRange[] {
  const filter = renderGeometry.sheet.autoFilter;
  if (!filter || !isInAnyRange(filter, ranges)) {
    return [];
  }

  if (!viewportAreas.viewport) {
    const rect = renderGeometry.cellRect(filter);
    return rect.width > 0 && rect.height > 0
      ? [{ clipRect: viewportAreas.bodyClipRect(), rect }]
      : [];
  }

  return viewportAreas.areaRanges
    .filter((areaRange) => isCellInRange(filter, areaRange.range))
    .flatMap((areaRange) => {
      const rect = renderGeometry.cellRectInPane(
        filter,
        paneForAreaRange(areaRange)
      );
      return rect.width > 0 && rect.height > 0
        ? [
            {
              clipRect: paneClipRectForAreaRange(viewportAreas, areaRange),
              rect
            }
          ]
        : [];
    });
}

function collectSparklineBars(
  renderGeometry: SpreadsheetRenderGeometry,
  ranges: XlsxCellRange[],
  viewportAreas: SpreadsheetViewportAreas
): XlsxSceneSparklineBar[] {
  return renderGeometry.sheet.sparklines
    .filter((sparkline) => isInAnyRange(sparkline, ranges))
    .flatMap((sparkline) => {
      if (!viewportAreas.viewport) {
        return collectSparklineBarsInPane(
          renderGeometry,
          sparkline,
          { colArea: "flow", rowArea: "flow" },
          viewportAreas.bodyClipRect()
        );
      }

      return viewportAreas.areaRanges
        .filter((areaRange) => isCellInRange(sparkline, areaRange.range))
        .flatMap((areaRange) =>
          collectSparklineBarsInPane(
            renderGeometry,
            sparkline,
            paneForAreaRange(areaRange),
            paneClipRectForAreaRange(viewportAreas, areaRange)
          )
        );
    });
}

function collectSparklineBarsInPane(
  renderGeometry: SpreadsheetRenderGeometry,
  sparkline: SpreadsheetRenderSparkline,
  pane: XlsxViewportPane,
  clipRect: XlsxCellRect
): XlsxSceneSparklineBar[] {
  if (sparkline.type === "line" || sparkline.values.length === 0) {
    return [];
  }

  const rect = renderGeometry.cellRectInPane(sparkline, pane);
  if (rect.width <= 0 || rect.height <= 0) {
    return [];
  }

  const values =
    sparkline.type === "stacked"
      ? stackedSparklineValues(sparkline.values)
      : sparkline.values;
  const min = sparkline.type === "stacked" ? -1.01 : Math.min(...values, 0);
  const max = sparkline.type === "stacked" ? 1.01 : Math.max(...values, 0);
  const range = max - min || 1;
  const gap = 2;
  const barWidth = Math.max(
    2,
    (rect.width - gap * (values.length + 1)) / values.length
  );
  const zeroY = rect.y + rect.height - ((0 - min) / range) * rect.height;

  return values.flatMap((value, index) => {
    if (value === 0) {
      return [];
    }

    const x = rect.x + gap + index * (barWidth + gap);
    const y = rect.y + rect.height - ((value - min) / range) * rect.height;

    return [
      {
        clipRect,
        color:
          value < 0 ? (sparkline.negativeColor ?? "#c00000") : sparkline.color,
        height: Math.max(1, Math.abs(zeroY - y)),
        sparkline,
        width: barWidth,
        x,
        y: Math.min(y, zeroY)
      }
    ];
  });
}

function stackedSparklineValues(values: number[]): number[] {
  const min = Math.min(...values);
  const max = Math.max(...values);

  return values.map((value) => {
    if (value === 0) {
      return 0;
    }

    let stackedValue = value > 0 ? 1 : -1;
    if (value === min) {
      stackedValue -= 0.01;
    }
    if (value === max) {
      stackedValue += 0.01;
    }
    return stackedValue;
  });
}

function collectSparklineLines(
  renderGeometry: SpreadsheetRenderGeometry,
  ranges: XlsxCellRange[],
  viewportAreas: SpreadsheetViewportAreas
): XlsxSceneSparklineLine[] {
  return renderGeometry.sheet.sparklines
    .filter((sparkline) => isInAnyRange(sparkline, ranges))
    .flatMap((sparkline) => {
      if (!viewportAreas.viewport) {
        return collectSparklineLinesInPane(
          renderGeometry,
          sparkline,
          { colArea: "flow", rowArea: "flow" },
          viewportAreas.bodyClipRect()
        );
      }

      return viewportAreas.areaRanges
        .filter((areaRange) => isCellInRange(sparkline, areaRange.range))
        .flatMap((areaRange) =>
          collectSparklineLinesInPane(
            renderGeometry,
            sparkline,
            paneForAreaRange(areaRange),
            paneClipRectForAreaRange(viewportAreas, areaRange)
          )
        );
    });
}

function collectSparklineLinesInPane(
  renderGeometry: SpreadsheetRenderGeometry,
  sparkline: SpreadsheetRenderSparkline,
  pane: XlsxViewportPane,
  clipRect: XlsxCellRect
): XlsxSceneSparklineLine[] {
  if (sparkline.type !== "line" || sparkline.values.length === 0) {
    return [];
  }

  const rect = renderGeometry.cellRectInPane(sparkline, pane);
  if (rect.width <= 0 || rect.height <= 0) {
    return [];
  }

  const min = Math.min(...sparkline.values);
  const max = Math.max(...sparkline.values);
  const paddingX = Math.min(3, rect.width / 8);
  const paddingY = Math.min(3, rect.height / 8);
  const drawableWidth = Math.max(0, rect.width - paddingX * 2);
  const drawableHeight = Math.max(0, rect.height - paddingY * 2);
  const step =
    sparkline.values.length <= 1
      ? 0
      : drawableWidth / (sparkline.values.length - 1);
  const points = sparkline.values.map((value, index) => ({
    x: rect.x + paddingX + step * index,
    y:
      max === min
        ? rect.y + paddingY + drawableHeight / 2
        : rect.y +
          paddingY +
          drawableHeight -
          ((value - min) / (max - min)) * drawableHeight
  }));

  return [{ clipRect, color: sparkline.color, points, sparkline }];
}

function collectFreezeLines(
  viewportAreas: SpreadsheetViewportAreas
): XlsxSceneFreezeLine[] {
  const freeze = viewportAreas.layout.resolvedSheet.freeze;
  if (!freeze) {
    return [];
  }

  const lines: XlsxSceneFreezeLine[] = [];
  if (freeze.rowCount > 0) {
    const y =
      viewportAreas.layout.columnHeaderHeightPx +
      viewportAreas.frozenRowHeightPx;
    lines.push({
      fromX: viewportAreas.layout.rowHeaderWidthPx,
      fromY: y,
      toX: viewportAreas.viewportWidthPx,
      toY: y
    });
  }
  if (freeze.colCount > 0) {
    const x =
      viewportAreas.layout.rowHeaderWidthPx + viewportAreas.frozenColumnWidthPx;
    lines.push({
      fromX: x,
      fromY: viewportAreas.layout.columnHeaderHeightPx,
      toX: x,
      toY: viewportAreas.viewportHeightPx
    });
  }

  return lines;
}
