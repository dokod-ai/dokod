export interface PptxRenderPresentation {
  kind: "pptx-render-presentation";
  slideHeightPx: number;
  slideWidthPx: number;
  slides: PptxRenderSlide[];
  title?: string;
}

export interface PptxRenderSlide {
  backgroundColor?: string;
  backgroundImageSrc?: string;
  backgroundMetadata?: PptxRenderSlideBackgroundMetadata;
  hidden?: boolean;
  id: string;
  partKind?: string;
  partPath?: string;
  raw?: unknown;
  relationshipId?: string;
  relationshipType?: string;
  name?: string;
  shapes: PptxRenderShape[];
  source?: PptxRenderDrawingMlSourceRef;
}

export type PptxRenderShape =
  | PptxRenderChartShape
  | PptxRenderGroupShape
  | PptxRenderImageShape
  | PptxRenderTableShape
  | PptxRenderTextShape;

export interface PptxRenderShapeBase {
  alt?: string;
  chartRelationship?: PptxRenderRelationshipMetadata;
  drawingMl?: PptxRenderDrawingMlMetadata;
  fill?: PptxRenderFill;
  flipHorizontal?: boolean;
  flipVertical?: boolean;
  geometry?: PptxRenderGeometry;
  graphicUri?: string;
  id: string;
  imageRelationship?: PptxRenderRelationshipMetadata;
  line?: PptxRenderLine;
  name?: string;
  placeholder?: PptxRenderPlaceholderMetadata;
  properties?: unknown;
  raw?: unknown;
  rect: PptxRenderRect;
  shadow?: PptxRenderShadow;
  shadowMetadata?: PptxRenderShadowMetadata;
  source?: PptxRenderDrawingMlSourceRef;
  textBodyRaw?: unknown;
}

export interface PptxRenderSlideBackgroundMetadata {
  backgroundRaw?: unknown;
  commonSlideDataRaw?: unknown;
  imageRelationship?: PptxRenderRelationshipMetadata;
}

export interface PptxRenderRelationshipMetadata {
  contentType?: string;
  relationshipId?: string;
  relationshipType?: string;
  resolvedTarget?: string;
  target?: string;
  targetMode?: string;
}

export interface PptxRenderPlaceholderMetadata {
  index?: string;
  orientation?: string;
  size?: string;
  sourcePartPath?: string;
  sourceShapeId?: string;
  sourceShapeName?: string;
  type?: string;
}

export interface PptxRenderGroupShape extends PptxRenderShapeBase {
  children: PptxRenderShape[];
  type: "group";
}

export interface PptxRenderImageShape extends PptxRenderShapeBase {
  crop?: PptxRenderCrop;
  src?: string;
  type: "image";
}

export interface PptxRenderChartShape extends PptxRenderShapeBase {
  chart: PptxRenderChart;
  type: "chart";
}

export interface PptxRenderTableShape extends PptxRenderShapeBase {
  columnWidthsPx?: number[];
  rows: PptxRenderTableRow[];
  tableFill?: PptxRenderFill;
  tableFillColorScheme?: string;
  tableFillType?: string;
  tableStyle?: PptxRenderTableStyle;
  type: "table";
}

export interface PptxRenderTextShape extends PptxRenderShapeBase {
  autofit?: PptxRenderTextAutofit;
  horizontalOverflow?: string;
  paragraphs: PptxRenderParagraph[];
  placeholderType?: string;
  textAnchorCenter?: boolean;
  textInsets?: PptxRenderInsets;
  textRotationDeg?: number;
  verticalText?: string;
  verticalOverflow?: string;
  verticalAnchor?: "bottom" | "middle" | "top";
  wrap?: string;
  type: "text";
}

export interface PptxRenderTableStyle {
  bandedColumns?: boolean;
  bandedRows?: boolean;
  firstColumn?: boolean;
  firstRow?: boolean;
  lastColumn?: boolean;
  lastRow?: boolean;
  styleId?: string;
}

export interface PptxRenderTextAutofit {
  fontScale?: number;
  lineSpacingReduction?: number;
  type?: string;
}

export interface PptxRenderRect {
  heightPx: number;
  rotationDeg?: number;
  widthPx: number;
  xPx: number;
  yPx: number;
}

export interface PptxRenderFill {
  color?: string;
  gradient?: PptxRenderGradientFill;
  imageCrop?: PptxRenderImageFillCrop;
  imageSrc?: string;
  opacity?: number;
  pattern?: PptxRenderPatternFill;
  type: "gradient" | "image" | "none" | "pattern" | "solid" | "texture";
}

export interface PptxRenderImageFillCrop {
  bottom: number;
  left: number;
  right: number;
  top: number;
  visibleHeight: number;
  visibleWidth: number;
}

export interface PptxRenderGradientFill {
  angleDeg?: number;
  stops?: PptxRenderGradientStop[];
}

export interface PptxRenderGradientStop {
  color: string;
  offset: number;
  opacity?: number;
}

export interface PptxRenderPatternFill {
  backgroundColor?: string;
  foregroundColor?: string;
  preset?: string;
}

export interface PptxRenderLine {
  alignment?: string;
  beginArrow?: PptxRenderLineArrow;
  cap?: string;
  color?: string;
  compound?: string;
  dash?: string;
  endArrow?: PptxRenderLineArrow;
  opacity?: number;
  widthPx?: number;
}

export type PptxRenderLineArrow =
  | "arrow"
  | "diamond"
  | "oval"
  | "stealth"
  | "triangle";

export interface PptxRenderGeometry {
  adjustments?: PptxRenderDrawingMlGeometryGuide[];
  connectionSites?: PptxRenderDrawingMlGeometryConnectionSite[];
  customPaths?: PptxRenderDrawingMlPath[];
  guides?: PptxRenderDrawingMlGeometryGuide[];
  preset?: string;
  textRectangle?: PptxRenderDrawingMlGeometryTextRectangle;
}

export interface PptxRenderDrawingMlMetadata {
  effectProperties?: PptxRenderDrawingMlEffectProperties;
  effects?: PptxRenderDrawingMlNode[];
  fill?: PptxRenderDrawingMlFill;
  geometry?: PptxRenderDrawingMlGeometry;
  line?: PptxRenderDrawingMlLine;
  pictureFill?: PptxRenderDrawingMlFill;
  raw?: unknown;
  resolvedEffects?: PptxRenderDrawingMlNode[];
  resolvedFill?: PptxRenderDrawingMlFill;
  resolvedLine?: PptxRenderDrawingMlLine;
  scene3d?: PptxRenderDrawingMlNode;
  shape3d?: PptxRenderDrawingMlNode;
  source?: PptxRenderDrawingMlSourceRef;
  style?: PptxRenderDrawingMlNode;
  textBody?: PptxRenderDrawingMlTextBodyProperties;
  transform?: PptxRenderDrawingMlTransform;
}

export interface PptxRenderDrawingMlEffectProperties {
  blur?: PptxRenderDrawingMlBlurEffect;
  glow?: PptxRenderDrawingMlGlowEffect;
  innerShadow?: PptxRenderDrawingMlShadowEffect;
  outerShadow?: PptxRenderDrawingMlShadowEffect;
  reflection?: PptxRenderDrawingMlReflectionEffect;
  softEdge?: PptxRenderDrawingMlSoftEdgeEffect;
}

export interface PptxRenderDrawingMlShadowEffect {
  alignment?: string;
  blurRadius?: string;
  color?: PptxRenderDrawingMlColor;
  direction?: string;
  distance?: string;
  rotateWithShape?: string;
  scaleX?: string;
  scaleY?: string;
  skewX?: string;
  skewY?: string;
  source?: PptxRenderDrawingMlSourceRef;
  type?: string;
}

export interface PptxRenderDrawingMlGlowEffect {
  color?: PptxRenderDrawingMlColor;
  radius?: string;
  source?: PptxRenderDrawingMlSourceRef;
  type?: string;
}

export interface PptxRenderDrawingMlSoftEdgeEffect {
  radius?: string;
  source?: PptxRenderDrawingMlSourceRef;
  type?: string;
}

export interface PptxRenderDrawingMlReflectionEffect {
  alignment?: string;
  blurRadius?: string;
  color?: PptxRenderDrawingMlColor;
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
  source?: PptxRenderDrawingMlSourceRef;
  startAlpha?: string;
  startPosition?: string;
  type?: string;
}

export interface PptxRenderDrawingMlBlurEffect {
  grow?: string;
  radius?: string;
  source?: PptxRenderDrawingMlSourceRef;
  type?: string;
}

export interface PptxRenderDrawingMlNode {
  attributes?: PptxRenderDrawingMlAttribute[];
  children?: PptxRenderDrawingMlNode[];
  color?: PptxRenderDrawingMlColor;
  colors?: PptxRenderDrawingMlColor[];
  raw?: unknown;
  source?: PptxRenderDrawingMlSourceRef;
  type?: string;
}

export interface PptxRenderDrawingMlAttribute {
  name?: string;
  value?: string;
}

export interface PptxRenderDrawingMlSourceRef {
  nodePath?: string;
  packagePath?: string;
  relationshipId?: string;
}

export interface PptxRenderDrawingMlColor {
  attributes?: PptxRenderDrawingMlAttribute[];
  preset?: string;
  raw?: unknown;
  rgb?: string;
  scheme?: string;
  source?: PptxRenderDrawingMlSourceRef;
  system?: string;
  systemLast?: string;
  transforms?: PptxRenderDrawingMlAttribute[];
  type?: string;
  value?: string;
}

export interface PptxRenderDrawingMlGradientStop {
  color?: PptxRenderDrawingMlColor;
  position?: string;
  raw?: unknown;
  source?: PptxRenderDrawingMlSourceRef;
}

export interface PptxRenderDrawingMlBlipFill {
  compressionState?: string;
  embedRelationshipId?: string;
  effects?: PptxRenderDrawingMlNode[];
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
  source?: PptxRenderDrawingMlSourceRef;
  stretch?: string;
  tile?: string;
  tileAlignment?: string;
  tileFlip?: string;
  tileOffsetX?: string;
  tileOffsetY?: string;
  tileScaleX?: string;
  tileScaleY?: string;
}

export interface PptxRenderDrawingMlFill {
  blip?: PptxRenderDrawingMlBlipFill;
  color?: PptxRenderDrawingMlColor;
  gradientAngle?: string;
  gradientFillRectangleBottom?: string;
  gradientFillRectangleLeft?: string;
  gradientFillRectangleRight?: string;
  gradientFillRectangleTop?: string;
  gradientFlip?: string;
  gradientPath?: string;
  gradientScaled?: string;
  gradientStops?: PptxRenderDrawingMlGradientStop[];
  gradientTileRectangleBottom?: string;
  gradientTileRectangleLeft?: string;
  gradientTileRectangleRight?: string;
  gradientTileRectangleTop?: string;
  patternBackgroundColor?: PptxRenderDrawingMlColor;
  patternForegroundColor?: PptxRenderDrawingMlColor;
  patternPreset?: string;
  raw?: unknown;
  rotateWithShape?: string;
  source?: PptxRenderDrawingMlSourceRef;
  type?: string;
}

export interface PptxRenderDrawingMlLineDashStop {
  dash?: string;
  raw?: unknown;
  source?: PptxRenderDrawingMlSourceRef;
  space?: string;
}

export interface PptxRenderDrawingMlLineEnd {
  length?: string;
  raw?: unknown;
  source?: PptxRenderDrawingMlSourceRef;
  type?: string;
  width?: string;
}

export interface PptxRenderDrawingMlLine {
  alignment?: string;
  cap?: string;
  compound?: string;
  customDash?: PptxRenderDrawingMlLineDashStop[];
  fill?: PptxRenderDrawingMlFill;
  headEnd?: PptxRenderDrawingMlLineEnd;
  joinMiterLimit?: string;
  joinType?: string;
  presetDash?: string;
  raw?: unknown;
  source?: PptxRenderDrawingMlSourceRef;
  tailEnd?: PptxRenderDrawingMlLineEnd;
  width?: string;
}

export interface PptxRenderDrawingMlGeometryGuide {
  formula?: string;
  name?: string;
  raw?: unknown;
  source?: PptxRenderDrawingMlSourceRef;
}

export interface PptxRenderDrawingMlGeometryHandle {
  attributes?: PptxRenderDrawingMlAttribute[];
  raw?: unknown;
  source?: PptxRenderDrawingMlSourceRef;
  type?: string;
}

export interface PptxRenderDrawingMlGeometryConnectionSite {
  angle?: string;
  raw?: unknown;
  source?: PptxRenderDrawingMlSourceRef;
  x?: string;
  y?: string;
}

export interface PptxRenderDrawingMlGeometryTextRectangle {
  bottom?: string;
  left?: string;
  raw?: unknown;
  right?: string;
  source?: PptxRenderDrawingMlSourceRef;
  top?: string;
}

export interface PptxRenderDrawingMlGeometry {
  adjustments?: PptxRenderDrawingMlGeometryGuide[];
  connectionSites?: PptxRenderDrawingMlGeometryConnectionSite[];
  guides?: PptxRenderDrawingMlGeometryGuide[];
  handles?: PptxRenderDrawingMlGeometryHandle[];
  paths?: PptxRenderDrawingMlPath[];
  preset?: string;
  raw?: unknown;
  source?: PptxRenderDrawingMlSourceRef;
  textRectangle?: PptxRenderDrawingMlGeometryTextRectangle;
  type?: string;
}

export interface PptxRenderDrawingMlPath {
  commands?: PptxRenderDrawingMlPathCommand[];
  extrusionOk?: string;
  fill?: string;
  height?: string;
  stroke?: string;
  width?: string;
}

export interface PptxRenderDrawingMlPathCommand {
  command?: string;
  heightRadius?: string;
  points?: PptxRenderDrawingMlPoint[];
  startAngle?: string;
  swingAngle?: string;
  widthRadius?: string;
}

export interface PptxRenderDrawingMlPoint {
  x?: string;
  y?: string;
}

export interface PptxRenderDrawingMlTransform {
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
  source?: PptxRenderDrawingMlSourceRef;
}

export interface PptxRenderDrawingMlTextBodyProperties {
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
  presetTextWarp?: PptxRenderDrawingMlNode;
  raw?: unknown;
  rotation?: string;
  rtlColumn?: string;
  scene3d?: PptxRenderDrawingMlNode;
  shape3d?: PptxRenderDrawingMlNode;
  source?: PptxRenderDrawingMlSourceRef;
  spacingFirstLastParagraph?: string;
  upright?: string;
  vertical?: string;
  verticalOverflow?: string;
  wrap?: string;
}

export interface PptxRenderCrop {
  bottomPct?: number;
  leftPct?: number;
  rightPct?: number;
  topPct?: number;
}

export interface PptxRenderShadow {
  blurPx?: number;
  color?: string;
  offsetXPx?: number;
  offsetYPx?: number;
  opacity?: number;
}

export interface PptxRenderShadowMetadata {
  alignment?: string;
  rotationWithShape?: string;
}

export interface PptxRenderInsets {
  bottomPx?: number;
  leftPx?: number;
  rightPx?: number;
  topPx?: number;
}

export interface PptxRenderChart {
  axes?: PptxRenderChartAxis[];
  categories: string[];
  chartAreaDrawingMl?: PptxRenderDrawingMlMetadata;
  chartType:
    | "area"
    | "bar"
    | "doughnut"
    | "line"
    | "pie"
    | "scatter"
    | "unknown";
  displayBlanksAs?: string;
  legend?: PptxRenderChartLegend;
  plotAreaDrawingMl?: PptxRenderDrawingMlMetadata;
  plotDataLabels?: PptxRenderChartDataLabels;
  raw?: unknown;
  series: PptxRenderChartSeries[];
  source?: PptxRenderDrawingMlSourceRef;
  title?: string;
}

export interface PptxRenderChartAxis {
  axisKind?: string;
  axisId?: string;
  axisLine?: PptxRenderChartShapeFormatting;
  crossAxisId?: string;
  crosses?: string;
  majorGridLine?: PptxRenderChartShapeFormatting;
  majorTickMark?: string;
  minorGridLine?: PptxRenderChartShapeFormatting;
  minorTickMark?: string;
  numberFormatCode?: string;
  numberFormatLinkedToSource?: boolean;
  position?: string;
  raw?: unknown;
  source?: PptxRenderDrawingMlSourceRef;
  tickLabelPosition?: string;
  title?: string;
}

export interface PptxRenderChartLegend {
  overlay?: boolean;
  position?: string;
}

export interface PptxRenderChartDataLabels {
  position?: string;
  separator?: string;
  showCategoryName?: boolean;
  showSeriesName?: boolean;
  showValue?: boolean;
}

/** A blank cell has no entry, so the next `index` skips it. */
export interface PptxRenderChartValue {
  index: number;
  value: number;
}

export interface PptxRenderChartSeries {
  color: string;
  dataLabels?: PptxRenderChartDataLabels;
  errorBars?: PptxRenderChartErrorBars;
  index?: number;
  marker?: PptxRenderChartMarker;
  name?: string;
  order?: number;
  shape?: PptxRenderChartShapeFormatting;
  trendline?: PptxRenderChartTrendline;
  values: PptxRenderChartValue[];
}

export interface PptxRenderChartShapeFormatting {
  backgroundColor?: string;
  borderColor?: string;
  drawingMl?: PptxRenderDrawingMlMetadata;
}

export interface PptxRenderChartMarker {
  shape?: PptxRenderChartShapeFormatting;
  size?: number;
  symbol?: string;
}

export interface PptxRenderChartTrendline {
  name?: string;
  shape?: PptxRenderChartShapeFormatting;
  type?: string;
}

export interface PptxRenderChartErrorBars {
  direction?: string;
  endStyle?: string;
  shape?: PptxRenderChartShapeFormatting;
  type?: string;
}

export interface PptxRenderParagraph {
  alignment?: "center" | "justify" | "left" | "right";
  appliedStyleSources?: string[];
  bullet?: PptxRenderBullet;
  id: string;
  lineHeight?: number | string;
  marginBottomPx?: number;
  marginLeftPx?: number;
  marginTopPx?: number;
  properties?: unknown;
  raw?: unknown;
  tabStops?: PptxRenderTextTabStop[];
  runs: PptxRenderTextRun[];
  source?: PptxRenderDrawingMlSourceRef;
  textIndentPx?: number;
}

export interface PptxRenderTextTabStop {
  alignment?: string;
  positionPx?: number;
  raw?: unknown;
  source?: PptxRenderDrawingMlSourceRef;
}

export interface PptxRenderBullet {
  character?: string;
  fontFamily?: string;
  fontSize?: number | string;
  level: number;
}

export interface PptxRenderTextRun {
  hyperlink?: PptxRenderHyperlink;
  id: string;
  language?: string;
  properties?: unknown;
  raw?: unknown;
  source?: PptxRenderDrawingMlSourceRef;
  style: PptxRenderTextStyle;
  text: string;
}

export interface PptxRenderHyperlink {
  action?: string;
  relationshipId?: string;
  tooltip?: string;
}

export interface PptxRenderTextStyle {
  baselineShiftPercent?: number;
  bold?: boolean;
  color?: string;
  fillType?: string;
  fontFamily?: string;
  fontSizePx?: number;
  fontVariantCaps?: "small-caps";
  italic?: boolean;
  letterSpacingPx?: number;
  opacity?: number;
  strike?: boolean;
  textTransform?: "uppercase";
  underline?: boolean;
}

export interface PptxRenderTableRow {
  cells: PptxRenderTableCell[];
  heightPx?: number;
  id: string;
  raw?: unknown;
  source?: PptxRenderDrawingMlSourceRef;
}

export interface PptxRenderTableCell {
  anchorCenter?: boolean;
  colSpan?: number;
  hidden?: boolean;
  horizontalOverflow?: string;
  id: string;
  paragraphs: PptxRenderParagraph[];
  raw?: unknown;
  rowSpan?: number;
  source?: PptxRenderDrawingMlSourceRef;
  style?: PptxRenderTableCellStyle;
  textInsets?: PptxRenderInsets;
  text: string;
  textBodyRaw?: unknown;
  verticalAnchor?: "bottom" | "middle" | "top";
  verticalOverflow?: string;
  verticalText?: string;
}

export interface PptxRenderTableCellStyle {
  backgroundColor?: string;
  backgroundColorScheme?: string;
  backgroundFillType?: string;
  backgroundOpacity?: number;
  borderColor?: string;
  borderColorScheme?: string;
  borderOpacity?: number;
  borders?: PptxRenderTableCellBorders;
}

export interface PptxRenderTableCellBorders {
  bottom?: PptxRenderTableCellBorder;
  diagonalBlToTr?: PptxRenderTableCellBorder;
  diagonalTlToBr?: PptxRenderTableCellBorder;
  left?: PptxRenderTableCellBorder;
  right?: PptxRenderTableCellBorder;
  top?: PptxRenderTableCellBorder;
}

export interface PptxRenderTableCellBorder extends PptxRenderLine {
  colorScheme?: string;
  fillType?: string;
}
