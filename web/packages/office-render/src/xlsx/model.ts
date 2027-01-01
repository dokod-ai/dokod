export interface SpreadsheetRenderWorkbook {
  activeSheetIndex: number;
  kind: "spreadsheet-render-workbook";
  sheets: SpreadsheetRenderSheet[];
}

export interface SpreadsheetRenderSheet {
  autoFilter?: SpreadsheetRenderAutoFilter;
  cellMap: Record<string, SpreadsheetRenderCell>;
  cells: SpreadsheetRenderCell[];
  columnCount: number;
  columns: SpreadsheetRenderColumn[];
  defaultColumnWidthPx: number;
  defaultRowHeightPx: number;
  freeze?: SpreadsheetRenderFreezePane;
  id: string;
  merges: SpreadsheetRenderMerge[];
  name: string;
  objects: SpreadsheetRenderObject[];
  rowCount: number;
  rows: SpreadsheetRenderRow[];
  showGridLines: boolean;
  showHeaders: boolean;
  sparklines: SpreadsheetRenderSparkline[];
  tabColor?: string;
  tables: SpreadsheetRenderTable[];
}

export interface SpreadsheetRenderRow {
  customHeight?: boolean;
  hidden?: boolean;
  index: number;
  outlineLevel?: number;
  style?: SpreadsheetRenderCellStyle;
  yPx: number;
  heightPx: number;
}

export interface SpreadsheetRenderColumn {
  customWidth?: boolean;
  hidden?: boolean;
  index: number;
  outlineLevel?: number;
  style?: SpreadsheetRenderCellStyle;
  widthPx: number;
  xPx: number;
}

export interface SpreadsheetRenderCell {
  col: number;
  colSpan?: number;
  commentIds?: string[];
  clipboardText: string;
  dataBar?: SpreadsheetRenderCellDataBar;
  dataValidation?: SpreadsheetRenderCellDataValidation;
  formattedText: string;
  formula?: string;
  id: string;
  link?: SpreadsheetRenderCellLink;
  richText?: SpreadsheetRenderTextRun[];
  row: number;
  rowSpan?: number;
  style: SpreadsheetRenderCellStyle;
}

export interface SpreadsheetRenderCellLink {
  display?: string;
  id: string;
  location?: string;
  ref?: string;
  target?: string;
  tooltip?: string;
}

export interface SpreadsheetRenderCellDataValidation {
  result: boolean;
  rule?: {
    formula1?: unknown;
    showDropDown?: unknown;
    type?: unknown;
    [key: string]: unknown;
  };
  ruleId: string;
}

export interface SpreadsheetRenderCellDataBar {
  direction: -1 | 1;
  hideData?: boolean;
  length: number;
  negativeColor: string;
  positiveColor: string;
  ruleId: string;
  zeroPoint: number;
}

export interface SpreadsheetRenderMerge {
  col: number;
  colSpan: number;
  ref: string;
  row: number;
  rowSpan: number;
}

export interface SpreadsheetRenderFreezePane {
  colCount: number;
  rowCount: number;
  topLeftCell?: string;
}

export interface SpreadsheetRenderAutoFilter {
  col: number;
  colSpan: number;
  row: number;
  rowSpan: number;
}

export interface SpreadsheetRenderTable extends SpreadsheetRenderAutoFilter {
  name: string;
  showColumnStripes?: boolean;
  showRowStripes?: boolean;
  styleName?: string;
}

export interface SpreadsheetRenderSparkline extends SpreadsheetRenderAutoFilter {
  color: string;
  negativeColor?: string;
  type?: "column" | "line" | "stacked";
  values: number[];
}

export type SpreadsheetRenderObject =
  | SpreadsheetRenderImageObject
  | SpreadsheetRenderChartObject
  | SpreadsheetRenderShapeObject;

export interface SpreadsheetRenderObjectRect {
  anchorEditAs?: "absolute" | "oneCell" | "twoCell";
  anchorKind?: "absolute" | "oneCell" | "twoCell";
  col: number;
  colOffsetPx: number;
  heightPx?: number;
  positionXPx?: number;
  positionYPx?: number;
  row: number;
  rowOffsetPx: number;
  toCol?: number;
  toColOffsetPx?: number;
  toRow?: number;
  toRowOffsetPx?: number;
  widthPx?: number;
}

export interface SpreadsheetRenderDrawingObjectMetadata {
  blipCompressionState?: string;
  chartContentType?: string;
  chartRelationshipId?: string;
  chartRelationshipType?: string;
  chartTarget?: string;
  chartTargetMode?: string;
  clientDataLocksWithSheet?: string;
  clientDataPrint?: string;
  imageCropBottom?: string;
  imageCropLeft?: string;
  imageCropRight?: string;
  imageCropTop?: string;
  locksNoChangeAspect?: string;
  macro?: string;
  nonVisualHidden?: string;
  pictureContentType?: string;
  pictureRelationshipId?: string;
  pictureRelationshipType?: string;
  pictureTarget?: string;
  pictureTargetMode?: string;
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  sourceRectangleBottom?: string;
  sourceRectangleLeft?: string;
  sourceRectangleRight?: string;
  sourceRectangleTop?: string;
}

export interface SpreadsheetRenderImageObject {
  alt?: string;
  border?: SpreadsheetRenderBorderSide;
  id: string;
  kind: "image";
  metadata?: SpreadsheetRenderDrawingObjectMetadata;
  rect: SpreadsheetRenderObjectRect;
  src?: string;
  title?: string;
}

export interface SpreadsheetRenderChartObject {
  chart?: SpreadsheetRenderChart;
  id: string;
  kind: "chart";
  metadata?: SpreadsheetRenderDrawingObjectMetadata;
  rect: SpreadsheetRenderObjectRect;
  target?: string;
  title?: string;
}

export interface SpreadsheetRenderShapeObject {
  border?: SpreadsheetRenderBorderSide;
  drawingMl?: SpreadsheetRenderDrawingMlMetadata;
  fillColor?: string;
  fillImageSrc?: string;
  geometry?: {
    adjustments?: SpreadsheetRenderDrawingMlGeometryGuide[];
    connectionSites?: SpreadsheetRenderDrawingMlGeometryConnectionSite[];
    customPaths?: SpreadsheetRenderDrawingMlPath[];
    guides?: SpreadsheetRenderDrawingMlGeometryGuide[];
    preset?: string;
    textRectangle?: SpreadsheetRenderDrawingMlGeometryTextRectangle;
  };
  id: string;
  kind: "shape";
  metadata?: SpreadsheetRenderDrawingObjectMetadata;
  rect: SpreadsheetRenderObjectRect;
  text?: SpreadsheetRenderShapeText;
  title?: string;
}

export interface SpreadsheetRenderShapeText {
  insetBottomPx: number;
  insetLeftPx: number;
  insetRightPx: number;
  insetTopPx: number;
  paragraphs: SpreadsheetRenderShapeTextParagraph[];
  verticalAlign: "bottom" | "middle" | "top";
  wrapText: boolean;
}

export interface SpreadsheetRenderShapeTextParagraph {
  horizontalAlign: "center" | "left" | "right";
  runs: SpreadsheetRenderTextRun[];
}

export interface SpreadsheetRenderDrawingMlMetadata {
  effectProperties?: SpreadsheetRenderDrawingMlEffectProperties;
  effects?: SpreadsheetRenderDrawingMlNode[];
  fill?: SpreadsheetRenderDrawingMlFill;
  geometry?: SpreadsheetRenderDrawingMlGeometry;
  line?: SpreadsheetRenderDrawingMlLine;
  pictureFill?: SpreadsheetRenderDrawingMlFill;
  raw?: unknown;
  resolvedEffects?: SpreadsheetRenderDrawingMlNode[];
  resolvedFill?: SpreadsheetRenderDrawingMlFill;
  resolvedLine?: SpreadsheetRenderDrawingMlLine;
  scene3d?: SpreadsheetRenderDrawingMlNode;
  shape3d?: SpreadsheetRenderDrawingMlNode;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  style?: SpreadsheetRenderDrawingMlNode;
  textBody?: SpreadsheetRenderDrawingMlTextBodyProperties;
  transform?: SpreadsheetRenderDrawingMlTransform;
}

export interface SpreadsheetRenderDrawingMlEffectProperties {
  blur?: SpreadsheetRenderDrawingMlBlurEffect;
  glow?: SpreadsheetRenderDrawingMlGlowEffect;
  innerShadow?: SpreadsheetRenderDrawingMlShadowEffect;
  outerShadow?: SpreadsheetRenderDrawingMlShadowEffect;
  reflection?: SpreadsheetRenderDrawingMlReflectionEffect;
  softEdge?: SpreadsheetRenderDrawingMlSoftEdgeEffect;
}

export interface SpreadsheetRenderDrawingMlShadowEffect {
  alignment?: string;
  blurRadius?: string;
  color?: SpreadsheetRenderDrawingMlColor;
  direction?: string;
  distance?: string;
  rotateWithShape?: string;
  scaleX?: string;
  scaleY?: string;
  skewX?: string;
  skewY?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  type?: string;
}

export interface SpreadsheetRenderDrawingMlGlowEffect {
  color?: SpreadsheetRenderDrawingMlColor;
  radius?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  type?: string;
}

export interface SpreadsheetRenderDrawingMlSoftEdgeEffect {
  radius?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  type?: string;
}

export interface SpreadsheetRenderDrawingMlReflectionEffect {
  alignment?: string;
  blurRadius?: string;
  color?: SpreadsheetRenderDrawingMlColor;
  direction?: string;
  distance?: string;
  endAlpha?: string;
  endPosition?: string;
  fadeDirection?: string;
  rotateWithShape?: string;
  scaleX?: string;
  scaleY?: string;
  skewX?: string;
  skewY?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  startAlpha?: string;
  startPosition?: string;
  type?: string;
}

export interface SpreadsheetRenderDrawingMlBlurEffect {
  grow?: string;
  radius?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  type?: string;
}

export interface SpreadsheetRenderDrawingMlNode {
  attributes?: SpreadsheetRenderDrawingMlAttribute[];
  children?: SpreadsheetRenderDrawingMlNode[];
  color?: SpreadsheetRenderDrawingMlColor;
  colors?: SpreadsheetRenderDrawingMlColor[];
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  type?: string;
}

export interface SpreadsheetRenderDrawingMlAttribute {
  name?: string;
  value?: string;
}

export interface SpreadsheetRenderDrawingMlSourceRef {
  nodePath?: string;
  packagePath?: string;
  relationshipId?: string;
}

export interface SpreadsheetRenderDrawingMlColor {
  attributes?: SpreadsheetRenderDrawingMlAttribute[];
  preset?: string;
  raw?: unknown;
  rgb?: string;
  scheme?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  system?: string;
  systemLast?: string;
  transforms?: SpreadsheetRenderDrawingMlAttribute[];
  type?: string;
  value?: string;
}

export interface SpreadsheetRenderDrawingMlGradientStop {
  color?: SpreadsheetRenderDrawingMlColor;
  position?: string;
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
}

export interface SpreadsheetRenderDrawingMlBlipFill {
  compressionState?: string;
  embedRelationshipId?: string;
  effects?: SpreadsheetRenderDrawingMlNode[];
  fillRectangleBottom?: string;
  fillRectangleLeft?: string;
  fillRectangleRight?: string;
  fillRectangleTop?: string;
  linkRelationshipId?: string;
  raw?: unknown;
  sourceRectangleBottom?: string;
  sourceRectangleLeft?: string;
  sourceRectangleRight?: string;
  sourceRectangleTop?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  stretch?: string;
  tile?: string;
  tileAlignment?: string;
  tileFlip?: string;
  tileOffsetX?: string;
  tileOffsetY?: string;
  tileScaleX?: string;
  tileScaleY?: string;
}

export interface SpreadsheetRenderDrawingMlFill {
  blip?: SpreadsheetRenderDrawingMlBlipFill;
  color?: SpreadsheetRenderDrawingMlColor;
  gradientAngle?: string;
  gradientFillRectangleBottom?: string;
  gradientFillRectangleLeft?: string;
  gradientFillRectangleRight?: string;
  gradientFillRectangleTop?: string;
  gradientFlip?: string;
  gradientPath?: string;
  gradientScaled?: string;
  gradientStops?: SpreadsheetRenderDrawingMlGradientStop[];
  gradientTileRectangleBottom?: string;
  gradientTileRectangleLeft?: string;
  gradientTileRectangleRight?: string;
  gradientTileRectangleTop?: string;
  patternBackgroundColor?: SpreadsheetRenderDrawingMlColor;
  patternForegroundColor?: SpreadsheetRenderDrawingMlColor;
  patternPreset?: string;
  raw?: unknown;
  rotateWithShape?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  type?: string;
}

export interface SpreadsheetRenderDrawingMlLineDashStop {
  dash?: string;
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  space?: string;
}

export interface SpreadsheetRenderDrawingMlLineEnd {
  length?: string;
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  type?: string;
  width?: string;
}

export interface SpreadsheetRenderDrawingMlLine {
  alignment?: string;
  cap?: string;
  compound?: string;
  customDash?: SpreadsheetRenderDrawingMlLineDashStop[];
  fill?: SpreadsheetRenderDrawingMlFill;
  headEnd?: SpreadsheetRenderDrawingMlLineEnd;
  joinMiterLimit?: string;
  joinType?: string;
  presetDash?: string;
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  tailEnd?: SpreadsheetRenderDrawingMlLineEnd;
  width?: string;
}

export interface SpreadsheetRenderDrawingMlGeometryGuide {
  formula?: string;
  name?: string;
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
}

export interface SpreadsheetRenderDrawingMlGeometryHandle {
  attributes?: SpreadsheetRenderDrawingMlAttribute[];
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  type?: string;
}

export interface SpreadsheetRenderDrawingMlGeometryConnectionSite {
  angle?: string;
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  x?: string;
  y?: string;
}

export interface SpreadsheetRenderDrawingMlGeometryTextRectangle {
  bottom?: string;
  left?: string;
  raw?: unknown;
  right?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  top?: string;
}

export interface SpreadsheetRenderDrawingMlGeometry {
  adjustments?: SpreadsheetRenderDrawingMlGeometryGuide[];
  connectionSites?: SpreadsheetRenderDrawingMlGeometryConnectionSite[];
  guides?: SpreadsheetRenderDrawingMlGeometryGuide[];
  handles?: SpreadsheetRenderDrawingMlGeometryHandle[];
  paths?: SpreadsheetRenderDrawingMlPath[];
  preset?: string;
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  textRectangle?: SpreadsheetRenderDrawingMlGeometryTextRectangle;
  type?: string;
}

export interface SpreadsheetRenderDrawingMlPath {
  commands?: SpreadsheetRenderDrawingMlPathCommand[];
  extrusionOk?: string;
  fill?: string;
  height?: string;
  stroke?: string;
  width?: string;
}

export interface SpreadsheetRenderDrawingMlPathCommand {
  command?: string;
  heightRadius?: string;
  points?: SpreadsheetRenderDrawingMlPoint[];
  startAngle?: string;
  swingAngle?: string;
  widthRadius?: string;
}

export interface SpreadsheetRenderDrawingMlPoint {
  x?: string;
  y?: string;
}

export interface SpreadsheetRenderDrawingMlTransform {
  childExtentCx?: string;
  childExtentCy?: string;
  childOffsetX?: string;
  childOffsetY?: string;
  extentCx?: string;
  extentCy?: string;
  flipHorizontal?: string;
  flipVertical?: string;
  offsetX?: string;
  offsetY?: string;
  raw?: unknown;
  rotation?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
}

export interface SpreadsheetRenderDrawingMlTextBodyProperties {
  anchor?: string;
  anchorCenter?: string;
  autofitFontScale?: string;
  autofitLineSpacingReduction?: string;
  autofitType?: string;
  columnCount?: string;
  columnSpacing?: string;
  compatibleLineSpacing?: string;
  forceAntiAlias?: string;
  fromWordArt?: string;
  horizontalOverflow?: string;
  insetBottom?: string;
  insetLeft?: string;
  insetRight?: string;
  insetTop?: string;
  presetTextWarp?: SpreadsheetRenderDrawingMlNode;
  raw?: unknown;
  rotation?: string;
  rtlColumn?: string;
  scene3d?: SpreadsheetRenderDrawingMlNode;
  shape3d?: SpreadsheetRenderDrawingMlNode;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  spacingFirstLastParagraph?: string;
  upright?: string;
  vertical?: string;
  verticalOverflow?: string;
  wrap?: string;
}

export interface SpreadsheetRenderChart {
  axes?: SpreadsheetRenderChartAxis[];
  axisIds?: string[];
  autoTitleDeleted?: boolean;
  backWall?: SpreadsheetRenderChartWall;
  backgroundColor?: string;
  barDirection?: string;
  borderColor?: string;
  chartAreaDrawingMl?: SpreadsheetRenderDrawingMlMetadata;
  dataTable?: SpreadsheetRenderChartDataTable;
  date1904?: boolean;
  displayBlanksAs?: string;
  externalDataRelationshipId?: string;
  firstSliceAngle?: string;
  floor?: SpreadsheetRenderChartWall;
  gapWidth?: string;
  grouping?: string;
  holeSize?: string;
  kind: "spreadsheet-render-chart";
  legend?: SpreadsheetRenderChartLegend;
  legendEntries?: SpreadsheetRenderChartLegendEntry[];
  overlap?: string;
  partPath: string;
  plotBackgroundColor?: string;
  plotAreaDrawingMl?: SpreadsheetRenderDrawingMlMetadata;
  plotDataLabels?: SpreadsheetRenderChartDataLabels;
  plotLayout?: SpreadsheetRenderChartManualLayout;
  plotVisibleOnly?: boolean;
  plots: SpreadsheetRenderChartPlot[];
  raw?: unknown;
  sideWall?: SpreadsheetRenderChartWall;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  style?: string;
  title?: string;
  titleText?: SpreadsheetRenderChartText;
  titleOverlay?: boolean;
  varyColors?: boolean;
  view3D?: SpreadsheetRenderChartView3D;
}

export interface SpreadsheetRenderChartDataTable {
  backgroundColor?: string;
  borderColor?: string;
  drawingMl?: SpreadsheetRenderDrawingMlMetadata;
  raw?: unknown;
  showHorizontalBorder?: boolean;
  showKeys?: boolean;
  showOutline?: boolean;
  showVerticalBorder?: boolean;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  text?: string;
  textProperties?: SpreadsheetRenderChartText;
}

export interface SpreadsheetRenderChartShapeFormatting {
  backgroundColor?: string;
  borderColor?: string;
  drawingMl?: SpreadsheetRenderDrawingMlMetadata;
  fillType?: string;
  lineAlignment?: string;
  lineCap?: string;
  lineCompound?: string;
  lineDash?: string;
  lineFillType?: string;
  lineWidth?: string;
  raw?: unknown;
  shadowAlignment?: string;
  shadowBlurRadius?: string;
  shadowColorAlpha?: string;
  shadowColorPreset?: string;
  shadowColorRgb?: string;
  shadowColorScheme?: string;
  shadowDirection?: string;
  shadowDistance?: string;
  shadowRotationWithShape?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
}

export interface SpreadsheetRenderChartLegendEntry {
  delete?: boolean;
  index?: string;
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  text?: string;
}

export interface SpreadsheetRenderChartView3D {
  depthPercent?: string;
  heightPercent?: string;
  perspective?: string;
  raw?: unknown;
  rightAngleAxes?: boolean;
  rotationX?: string;
  rotationY?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
}

export interface SpreadsheetRenderChartWall {
  raw?: unknown;
  shape?: SpreadsheetRenderChartShapeFormatting;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  thickness?: string;
}

export interface SpreadsheetRenderChartPlot {
  axisIds?: string[];
  barDirection?: string;
  bubbleScale?: string;
  chartType:
    | "area"
    | "bar"
    | "bubble"
    | "doughnut"
    | "line"
    | "pie"
    | "scatter";
  dataLabels?: SpreadsheetRenderChartDataLabels;
  dropLines?: SpreadsheetRenderChartShapeContainer;
  firstSliceAngle?: string;
  gapWidth?: string;
  grouping?: string;
  highLowLines?: SpreadsheetRenderChartShapeContainer;
  holeSize?: string;
  overlap?: string;
  radarStyle?: string;
  raw?: unknown;
  scatterStyle?: string;
  series: SpreadsheetRenderChartSeries[];
  seriesLines?: SpreadsheetRenderChartShapeContainer;
  showNegativeBubbles?: boolean;
  sizeRepresents?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  upDownBars?: SpreadsheetRenderChartUpDownBars;
  varyColors?: boolean;
}

export interface SpreadsheetRenderChartShapeContainer {
  raw?: unknown;
  shape?: SpreadsheetRenderChartShapeFormatting;
  source?: SpreadsheetRenderDrawingMlSourceRef;
}

export interface SpreadsheetRenderChartUpDownBars {
  downBars?: SpreadsheetRenderChartShapeContainer;
  gapWidth?: string;
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  upBars?: SpreadsheetRenderChartShapeContainer;
}

export interface SpreadsheetRenderChartManualLayout {
  height?: number;
  heightMode?: "edge" | "factor";
  target?: "inner" | "outer";
  width?: number;
  widthMode?: "edge" | "factor";
  x?: number;
  xMode?: "edge" | "factor";
  y?: number;
  yMode?: "edge" | "factor";
}

export interface SpreadsheetRenderChartLegend {
  layout?: SpreadsheetRenderChartManualLayout;
  overlay?: boolean;
  position?: "bottom" | "left" | "right" | "top" | "topRight";
  text?: string;
  textProperties?: SpreadsheetRenderChartText;
}

export interface SpreadsheetRenderChartAxis {
  axisId?: string;
  axisKind?: string;
  axisLine?: SpreadsheetRenderChartShapeFormatting;
  axisPosition?: string;
  crossingAxisId?: string;
  crosses?: string;
  crossesAt?: string;
  delete?: boolean;
  majorGridLine?: SpreadsheetRenderChartShapeFormatting;
  majorGridLines?: boolean;
  majorTickMark?: string;
  majorUnit?: string;
  minorGridLine?: SpreadsheetRenderChartShapeFormatting;
  minorGridLines?: boolean;
  minorTickMark?: string;
  minorUnit?: string;
  numberFormatCode?: string;
  numberFormatLinkedToSource?: string;
  raw?: unknown;
  scalingLogBase?: string;
  scalingMaximum?: string;
  scalingMinimum?: string;
  scalingOrientation?: string;
  tickLabelPosition?: string;
  tickLabelSkip?: string;
  tickMarkSkip?: string;
  title?: string;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  textProperties?: SpreadsheetRenderChartText;
  titleText?: SpreadsheetRenderChartText;
  titleOverlay?: boolean;
}

export interface SpreadsheetRenderChartSeries {
  bubbleSizeFormatCode?: string;
  bubbleSizePointCount?: string;
  bubbleSizeRef?: string;
  bubbleSizes?: SpreadsheetRenderChartCachedPoint[];
  categories: string[];
  categoryFormatCode?: string;
  categoryPointCount?: string;
  categoryPoints?: SpreadsheetRenderChartCachedPoint[];
  categoryRef?: string;
  color: string;
  dataLabels?: SpreadsheetRenderChartDataLabels;
  errorBar?: SpreadsheetRenderChartErrorBar;
  index?: string;
  invertIfNegative?: boolean;
  marker?: SpreadsheetRenderChartMarker;
  name?: string;
  order?: string;
  raw?: unknown;
  shape?: SpreadsheetRenderChartShapeFormatting;
  shapeProperties?: unknown;
  smooth?: boolean;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  trendline?: SpreadsheetRenderChartTrendline;
  valueFormatCode?: string;
  valuePointCount?: string;
  valuePoints?: SpreadsheetRenderChartCachedPoint[];
  valueRef?: string;
  values: SpreadsheetRenderChartValue[];
  xValueFormatCode?: string;
  xValuePointCount?: string;
  xValueRef?: string;
  xValues?: SpreadsheetRenderChartValue[];
  xValuePoints?: SpreadsheetRenderChartCachedPoint[];
  yValueFormatCode?: string;
  yValuePointCount?: string;
  yValueRef?: string;
  yValues?: SpreadsheetRenderChartValue[];
  yValuePoints?: SpreadsheetRenderChartCachedPoint[];
}

export interface SpreadsheetRenderChartMarker {
  shape?: SpreadsheetRenderChartShapeFormatting;
  size?: string;
  symbol?: string;
}

export interface SpreadsheetRenderChartTrendline {
  backward?: string;
  displayEquation?: boolean;
  displayRSquared?: boolean;
  forward?: string;
  intercept?: string;
  name?: string;
  order?: string;
  period?: string;
  shape?: SpreadsheetRenderChartShapeFormatting;
  type?: string;
}

export interface SpreadsheetRenderChartErrorBar {
  direction?: string;
  noEndCap?: boolean;
  shape?: SpreadsheetRenderChartShapeFormatting;
  type?: string;
  value?: string;
  valueType?: string;
}

export interface SpreadsheetRenderChartDataLabels {
  numberFormatCode?: string;
  numberFormatLinkedToSource?: string;
  points?: SpreadsheetRenderChartDataLabelPoint[];
  position?: string;
  raw?: unknown;
  separator?: string;
  showBubbleSize?: boolean;
  showCategoryName?: boolean;
  showLegendKey?: boolean;
  showPercent?: boolean;
  showSeriesName?: boolean;
  showValue?: boolean;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  text?: string;
  textProperties?: SpreadsheetRenderChartText;
}

export interface SpreadsheetRenderChartDataLabelPoint extends SpreadsheetRenderChartDataLabels {
  delete?: boolean;
  index?: string;
  layout?: SpreadsheetRenderChartManualLayout;
  textDetails?: SpreadsheetRenderChartText;
}

/** A blank cell has no entry, so the next `index` skips it. */
export interface SpreadsheetRenderChartValue {
  index: number;
  value: number;
}

export interface SpreadsheetRenderChartCachedPoint {
  index?: string;
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  value?: string;
}

export interface SpreadsheetRenderChartText {
  bodyProperties?: unknown;
  defaultRun?: SpreadsheetRenderChartTextRun;
  defaultRunProperties?: unknown;
  raw?: unknown;
  richText?: unknown;
  runs?: SpreadsheetRenderChartTextRun[];
  source?: SpreadsheetRenderDrawingMlSourceRef;
  text?: string;
  textProperties?: unknown;
}

export interface SpreadsheetRenderChartTextRun {
  bold?: string;
  colorRgb?: string;
  colorTheme?: string;
  colorTint?: string;
  colorThemeTintedRgb?: string;
  fillType?: string;
  fontName?: string;
  fontSize?: string;
  italic?: string;
  properties?: unknown;
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  strike?: string;
  text?: string;
  underline?: string;
  vertAlign?: string;
}

export interface SpreadsheetRenderTextRun {
  properties?: unknown;
  raw?: unknown;
  source?: SpreadsheetRenderDrawingMlSourceRef;
  style: SpreadsheetRenderTextStyle;
  text: string;
}

export interface SpreadsheetRenderCellStyle extends SpreadsheetRenderTextStyle {
  backgroundColor?: string;
  borderBottom?: SpreadsheetRenderBorderSide;
  borderLeft?: SpreadsheetRenderBorderSide;
  borderRight?: SpreadsheetRenderBorderSide;
  borderTop?: SpreadsheetRenderBorderSide;
  borderDiagonal?: SpreadsheetRenderDiagonalBorder;
  horizontalAlign?: "center" | "left" | "right";
  indentPx?: number;
  verticalAlign?: "bottom" | "middle" | "top";
  wrapText?: boolean;
}

export interface SpreadsheetRenderTextStyle {
  backgroundColor?: string;
  baselineShiftPx?: number;
  bold?: boolean;
  caps?: boolean;
  characterSpacingPx?: number;
  color?: string;
  fontFamily?: string;
  fontScaleX?: number;
  fontSizePx?: number;
  hidden?: boolean;
  italic?: boolean;
  smallCaps?: boolean;
  strike?: boolean;
  underline?: boolean;
  verticalScript?: "subscript" | "superscript";
}

export interface SpreadsheetRenderBorderSide {
  color: string;
  style?:
    | "dashDot"
    | "dashDotDot"
    | "dashed"
    | "dotted"
    | "double"
    | "hair"
    | "solid";
  widthPx: number;
}

export interface SpreadsheetRenderDiagonalBorder extends SpreadsheetRenderBorderSide {
  down?: boolean;
  up?: boolean;
}
