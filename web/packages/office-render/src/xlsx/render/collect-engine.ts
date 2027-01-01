import {
  isCellInRange,
  type XlsxCellRange,
  type XlsxSheetLayout,
  type XlsxViewportTransform
} from "./layout";
import {
  createSpreadsheetRenderGeometry,
  type SpreadsheetRenderGeometry
} from "./render-geometry";
import type { XlsxSelectionRange } from "./render-options";
import {
  collectSheetScene,
  reprojectSceneCells,
  type XlsxSceneCell,
  type XlsxSheetScene
} from "./scene";
import {
  getXlsxMeasureContext,
  prepareXlsxSheetAccessors
} from "./sheet-accessors";
import {
  createSpreadsheetViewportAreas,
  type SpreadsheetViewportAreas
} from "./viewport-areas";

export interface XlsxCanvasFrame {
  viewportAreas: SpreadsheetViewportAreas;
  layout: XlsxSheetLayout;
  ranges: XlsxCellRange[];
  scene: XlsxSheetScene;
  renderGeometry: SpreadsheetRenderGeometry;
}

export interface XlsxCollectEngineOptions {
  bufferPx?: number;
  viewport?: XlsxViewportTransform;
}

function rangeKey(ranges: XlsxCellRange[]): string {
  return ranges
    .map(
      (range) =>
        `${range.startRow}:${range.startCol}:${range.endRow}:${range.endCol}`
    )
    .join("|");
}

export class XlsxCollectEngine {
  private bufferPx: number;
  private viewport: XlsxViewportTransform | undefined;
  /** Sheet CollectEngine.cachedCells — body cell payloads keyed by row:col:pane. */
  private readonly cellCache = new Map<string, XlsxSceneCell>();

  constructor(
    private readonly layout: XlsxSheetLayout,
    options: XlsxCollectEngineOptions = {}
  ) {
    this.bufferPx = options.bufferPx ?? 0;
    this.viewport = options.viewport;
  }

  updateOptions(options: XlsxCollectEngineOptions): void {
    if (options.bufferPx !== undefined) {
      this.bufferPx = options.bufferPx;
    }
    if ("viewport" in options) {
      this.viewport = options.viewport;
    }
  }

  collectFrame(): XlsxCanvasFrame {
    this.prepareAccessorsIfPossible();
    this.cellCache.clear();
    const viewportAreas = createSpreadsheetViewportAreas(
      this.layout,
      this.viewport,
      this.bufferPx
    );
    const renderGeometry = createSpreadsheetRenderGeometry(
      this.layout,
      this.viewport
    );
    const ranges = viewportAreas.visibleRanges;
    const scene = collectSheetScene(renderGeometry, ranges, viewportAreas, {
      cellCache: this.cellCache,
      useCellCache: true
    });

    return {
      viewportAreas,
      layout: this.layout,
      ranges,
      scene,
      renderGeometry
    };
  }

  /**
   * Sheet CollectEngine scroll path: keep per-cell cache; reproject hits, collect misses;
   * chrome (headers/grid/…) rebuilds each frame like sheet clearGlobal + head collect.
   */
  collectFrameScroll(
    previous: XlsxCanvasFrame,
    viewport: XlsxViewportTransform
  ): XlsxCanvasFrame {
    this.viewport = viewport;
    this.prepareAccessorsIfPossible();
    if (previous.layout !== this.layout) {
      return this.collectFrame();
    }

    const viewportAreas = createSpreadsheetViewportAreas(
      this.layout,
      this.viewport,
      this.bufferPx
    );
    const ranges = viewportAreas.visibleRanges;
    const renderGeometry = createSpreadsheetRenderGeometry(
      this.layout,
      this.viewport
    );

    // Same buffered ranges → full body reproject (fast path); else per-cell cache hits.
    if (
      rangeKey(previous.ranges) === rangeKey(ranges) &&
      previous.scene.cells.length > 0
    ) {
      const cells = reprojectSceneCells(
        previous.scene.cells,
        this.layout,
        this.viewport,
        viewportAreas
      );
      return {
        viewportAreas,
        layout: this.layout,
        ranges,
        scene: collectSheetScene(renderGeometry, ranges, viewportAreas, {
          cells
        }),
        renderGeometry
      };
    }

    const scene = collectSheetScene(renderGeometry, ranges, viewportAreas, {
      cellCache: this.cellCache,
      useCellCache: true
    });
    return {
      viewportAreas,
      layout: this.layout,
      ranges,
      scene,
      renderGeometry
    };
  }

  selectionIsVisible(
    selection: XlsxSelectionRange | undefined,
    frame = this.collectFrame()
  ): boolean {
    return xlsxSelectionIsVisible(selection, frame.ranges);
  }

  private prepareAccessorsIfPossible(): void {
    const measure = getXlsxMeasureContext();
    if (measure) {
      prepareXlsxSheetAccessors(this.layout.resolvedSheet, measure);
    }
  }
}

export function createXlsxCollectEngine(
  layout: XlsxSheetLayout,
  options: XlsxCollectEngineOptions = {}
): XlsxCollectEngine {
  return new XlsxCollectEngine(layout, options);
}

export function xlsxSelectionIsVisible(
  selection: XlsxSelectionRange | undefined,
  ranges: XlsxCellRange[]
): boolean {
  return Boolean(
    selection && ranges.some((range) => isCellInRange(selection, range))
  );
}
