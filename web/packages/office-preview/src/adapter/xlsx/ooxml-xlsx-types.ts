import type {
  OoxmlDrawingMlObject,
  OoxmlDrawingMlShapeProperties,
  OoxmlDrawingMlSourceRef,
  OoxmlDrawingMlThemeColorScheme,
  OoxmlDrawingMlThemeFormatScheme
} from "../shared/drawingml";

export interface OoxmlXlsxWorkbook {
  chartSummaries?: OoxmlXlsxChartSummary[];
  borders?: OoxmlXlsxBorder[];
  cellStyles?: OoxmlXlsxCellStyle[];
  differentialFormats?: OoxmlXlsxDifferentialFormat[];
  fills?: OoxmlXlsxFill[];
  fonts?: OoxmlXlsxFont[];
  kind?: string;
  sheets?: OoxmlXlsxSheet[];
  themeColorScheme?: OoxmlDrawingMlThemeColorScheme;
  themeColors?: OoxmlXlsxThemeColor[];
  themeFormatScheme?: OoxmlDrawingMlThemeFormatScheme;
  workbookPropertiesSummary?: { date1904?: string };
}

export interface OoxmlXlsxThemeColor {
  rgb?: string;
  schemeName?: string;
}

export interface OoxmlXlsxSheet {
  columnDefinitions?: OoxmlXlsxColumn[];
  autoFilterSummary?: OoxmlXlsxAutoFilter | null;
  comments?: OoxmlXlsxComment[];
  computedConditionalFormats?: OoxmlXlsxComputedConditionalFormat[];
  conditionalFormattingRules?: OoxmlXlsxConditionalFormatting[];
  dataValidationRules?: OoxmlXlsxDataValidation[];
  defaultColWidth?: string;
  defaultRowHeight?: string;
  dimension?: { ref?: string };
  drawingObjects?: OoxmlXlsxDrawingObject[];
  hyperlinkRefs?: OoxmlXlsxHyperlink[];
  id?: string;
  merges?: OoxmlXlsxMerge[];
  name?: string;
  rows?: OoxmlXlsxRow[];
  sheetTabColorRgb?: string;
  sheetTabColorThemeTintedRgb?: string;
  sheetViewSummaries?: OoxmlXlsxSheetView[];
  sparklineGroups?: OoxmlXlsxSparklineGroup[];
  state?: string;
  tableDefinitions?: OoxmlXlsxTableDefinition[];
}

export interface OoxmlXlsxSheetView {
  pane?: OoxmlXlsxPane | null;
  selections?: OoxmlXlsxSelection[];
  showGridLines?: string;
  showRowColHeaders?: string;
  tabSelected?: string;
  topLeftCell?: string;
  zoomScale?: string;
}

export interface OoxmlXlsxPane {
  activePane?: string;
  state?: string;
  topLeftCell?: string;
  xSplit?: string;
  ySplit?: string;
}

export interface OoxmlXlsxSelection {
  activeCell?: string;
  sqref?: string;
}

export interface OoxmlXlsxColumn {
  bestFit?: string;
  customWidth?: string;
  hidden?: string;
  max?: string;
  min?: string;
  outlineLevel?: string;
  styleIndex?: string;
  width?: string;
}

export interface OoxmlXlsxRow {
  cells?: OoxmlXlsxCell[];
  customHeight?: string;
  height?: string;
  hidden?: string;
  index?: number | string;
  outlineLevel?: string;
  styleIndex?: string;
}

export interface OoxmlXlsxCell {
  cellType?: string;
  displayText?: string;
  formattedText?: string;
  formula?: string;
  horizontalAlignment?: string;
  indent?: string;
  inlineText?: string;
  locked?: string;
  numberFormatCode?: string;
  ref?: string;
  resolvedBorderBottomColorRgb?: string;
  resolvedBorderBottomColorThemeTintedRgb?: string;
  resolvedBorderBottomStyle?: string;
  resolvedBorderDiagonalColorRgb?: string;
  resolvedBorderDiagonalColorThemeTintedRgb?: string;
  resolvedBorderDiagonalDown?: string;
  resolvedBorderDiagonalStyle?: string;
  resolvedBorderDiagonalUp?: string;
  resolvedBorderLeftColorRgb?: string;
  resolvedBorderLeftColorThemeTintedRgb?: string;
  resolvedBorderLeftStyle?: string;
  resolvedBorderRightColorRgb?: string;
  resolvedBorderRightColorThemeTintedRgb?: string;
  resolvedBorderRightStyle?: string;
  resolvedBorderTopColorRgb?: string;
  resolvedBorderTopColorThemeTintedRgb?: string;
  resolvedBorderTopStyle?: string;
  resolvedFillBackgroundRgb?: string;
  resolvedFillBackgroundThemeTintedRgb?: string;
  resolvedFillForegroundRgb?: string;
  resolvedFillForegroundThemeTintedRgb?: string;
  resolvedFillPatternType?: string;
  resolvedFontBold?: string;
  resolvedFontColorRgb?: string;
  resolvedFontColorThemeTintedRgb?: string;
  resolvedFontItalic?: string;
  resolvedFontName?: string;
  resolvedFontSize?: string;
  resolvedFontStrike?: string;
  resolvedFontUnderline?: string;
  richTextRunSummaries?: OoxmlXlsxRichTextRun[];
  styleIndex?: string;
  value?: string;
  verticalAlignment?: string;
  wrapText?: string;
}

export interface OoxmlXlsxDataValidation {
  allowBlank?: string;
  error?: string;
  errorStyle?: string;
  errorTitle?: string;
  formula1?: string;
  formula2?: string;
  prompt?: string;
  promptTitle?: string;
  showDropDown?: string;
  showErrorMessage?: string;
  showInputMessage?: string;
  sqref?: string;
  type?: string;
}

export interface OoxmlXlsxComment {
  ref?: string;
}

export interface OoxmlXlsxHyperlink {
  display?: string;
  location?: string;
  ref?: string;
  relationshipId?: string;
  target?: string;
  tooltip?: string;
}

export interface OoxmlXlsxRichTextRun {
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
  source?: OoxmlDrawingMlSourceRef;
  strike?: string;
  text?: string;
  underline?: string;
  vertAlign?: string;
}

export interface OoxmlXlsxMerge {
  ref?: string;
}

export interface OoxmlXlsxDifferentialFormat {
  borderBottomColorRgb?: string;
  borderBottomColorThemeTintedRgb?: string;
  borderBottomStyle?: string;
  borderLeftColorRgb?: string;
  borderLeftColorThemeTintedRgb?: string;
  borderLeftStyle?: string;
  borderRightColorRgb?: string;
  borderRightColorThemeTintedRgb?: string;
  borderRightStyle?: string;
  borderTopColorRgb?: string;
  borderTopColorThemeTintedRgb?: string;
  borderTopStyle?: string;
  fillBackgroundRgb?: string;
  fillBackgroundThemeTintedRgb?: string;
  fillForegroundRgb?: string;
  fillForegroundThemeTintedRgb?: string;
  fillPatternType?: string;
  fontBold?: string;
  fontColorRgb?: string;
  fontColorThemeTintedRgb?: string;
  fontItalic?: string;
  fontStrike?: string;
  fontUnderline?: string;
  index?: string;
}

export interface OoxmlXlsxCellStyle {
  applyAlignment?: string;
  applyBorder?: string;
  applyFill?: string;
  applyFont?: string;
  borderId?: string;
  fillId?: string;
  fontId?: string;
  horizontalAlignment?: string;
  indent?: string;
  index?: string;
  verticalAlignment?: string;
  wrapText?: string;
}

export interface OoxmlXlsxFont {
  bold?: string;
  colorRgb?: string;
  colorThemeTintedRgb?: string;
  italic?: string;
  name?: string;
  size?: string;
  strike?: string;
  underline?: string;
}

export interface OoxmlXlsxFill {
  backgroundRgb?: string;
  backgroundThemeTintedRgb?: string;
  foregroundRgb?: string;
  foregroundThemeTintedRgb?: string;
  patternType?: string;
}

export interface OoxmlXlsxBorder {
  bottomColorRgb?: string;
  bottomColorThemeTintedRgb?: string;
  bottomStyle?: string;
  diagonalColorRgb?: string;
  diagonalColorThemeTintedRgb?: string;
  diagonalDown?: string;
  diagonalStyle?: string;
  diagonalUp?: string;
  leftColorRgb?: string;
  leftColorThemeTintedRgb?: string;
  leftStyle?: string;
  rightColorRgb?: string;
  rightColorThemeTintedRgb?: string;
  rightStyle?: string;
  topColorRgb?: string;
  topColorThemeTintedRgb?: string;
  topStyle?: string;
}

export interface OoxmlXlsxComputedConditionalFormat {
  cellRef?: string;
  dxfId?: string;
}

export interface OoxmlXlsxConditionalFormatting {
  rules?: OoxmlXlsxConditionalFormattingRule[];
  sqref?: string;
}

export interface OoxmlXlsxConditionalFormattingRule {
  colorScaleSummary?: OoxmlXlsxConditionalColorScale | null;
  dataBarSummary?: OoxmlXlsxConditionalDataBar | null;
}

export interface OoxmlXlsxConditionalDataBar {
  color?: OoxmlXlsxColor;
  maxLength?: string;
  minLength?: string;
  showValue?: string;
  valueObjects?: OoxmlXlsxConditionalFormatValueObject[];
}

export interface OoxmlXlsxConditionalColorScale {
  colors?: OoxmlXlsxColor[];
  valueObjects?: OoxmlXlsxConditionalFormatValueObject[];
}

export interface OoxmlXlsxColor {
  rgb?: string;
  themeTintedRgb?: string;
}

export interface OoxmlXlsxConditionalFormatValueObject {
  type?: string;
  value?: string;
}

export interface OoxmlXlsxAutoFilter {
  ref?: string;
}

export interface OoxmlXlsxTableDefinition {
  displayName?: string;
  name?: string;
  ref?: string;
  showColumnStripes?: string;
  showRowStripes?: string;
  tableStyleName?: string;
}

export interface OoxmlXlsxSparklineGroup {
  colorNegativeRgb?: string;
  colorNegativeThemeTintedRgb?: string;
  colorSeriesRgb?: string;
  colorSeriesThemeTintedRgb?: string;
  sparklines?: OoxmlXlsxSparkline[];
  type?: string;
}

export interface OoxmlXlsxSparkline {
  formula?: string;
  sqref?: string;
}

export interface OoxmlXlsxDrawingObject extends OoxmlDrawingMlObject {
  anchorEditAs?: string;
  anchorKind?: string;
  blipCompressionState?: string;
  chartResolvedTarget?: string;
  chartContentType?: string;
  chartRelationshipId?: string;
  chartRelationshipType?: string;
  chartTarget?: string;
  chartTargetMode?: string;
  clientDataLocksWithSheet?: string;
  clientDataPrint?: string;
  description?: string;
  extentCx?: string;
  extentCy?: string;
  fromCol?: string;
  fromColOffset?: string;
  fromRow?: string;
  fromRowOffset?: string;
  imageCropBottom?: string;
  imageCropLeft?: string;
  imageCropRight?: string;
  imageCropTop?: string;
  locksNoChangeAspect?: string;
  macro?: string;
  name?: string;
  nonVisualHidden?: string;
  nonVisualId?: string;
  nonVisualTitle?: string;
  objectKind?: string;
  paragraphs?: OoxmlXlsxShapeParagraph[];
  pictureContentType?: string;
  pictureRelationshipId?: string;
  pictureRelationshipType?: string;
  pictureResolvedTarget?: string;
  pictureTarget?: string;
  pictureTargetMode?: string;
  positionX?: string;
  positionY?: string;
  shapeFillColorRgb?: string;
  shapeFillColorScheme?: string;
  shapeFillType?: string;
  shapeLineColorRgb?: string;
  shapeLineColorScheme?: string;
  shapeLineDash?: string;
  shapeLineFillType?: string;
  shapeLineWidth?: string;
  shapePreset?: string;
  sourceRectangleBottom?: string;
  sourceRectangleLeft?: string;
  sourceRectangleRight?: string;
  sourceRectangleTop?: string;
  toCol?: string;
  toColOffset?: string;
  toRow?: string;
  toRowOffset?: string;
}

/** Shape text comes in the same form as slide text: sizes in 1/100 pt. */
export interface OoxmlXlsxShapeParagraph {
  alignment?: string;
  runs?: OoxmlXlsxShapeTextRun[];
  text?: string;
}

export interface OoxmlXlsxShapeTextRun {
  bold?: string;
  fillColorLumMod?: string;
  fillColorLumOff?: string;
  fillColorRgb?: string;
  fillColorScheme?: string;
  fillColorShade?: string;
  fillColorTint?: string;
  fontFace?: string;
  fontSize?: string;
  italic?: string;
  strike?: string;
  text?: string;
  underline?: string;
}

export interface OoxmlXlsxChartSummary {
  axes?: OoxmlXlsxChartAxis[];
  axisIds?: string[];
  autoTitleDeleted?: string;
  backWall?: OoxmlXlsxChartWall | null;
  barDirection?: string;
  chartAreaShape?: OoxmlXlsxChartShape | null;
  chartType?: string;
  dataTable?: OoxmlXlsxChartDataTable | null;
  displayBlanksAs?: string;
  externalDataRelationshipId?: string;
  firstSliceAngle?: string;
  floor?: OoxmlXlsxChartWall | null;
  gapWidth?: string;
  grouping?: string;
  holeSize?: string;
  legendEntries?: OoxmlXlsxChartLegendEntry[];
  legendLayoutHeight?: string;
  legendLayoutHeightMode?: string;
  legendLayoutTarget?: string;
  legendLayoutWidth?: string;
  legendLayoutWidthMode?: string;
  legendLayoutX?: string;
  legendLayoutXMode?: string;
  legendLayoutY?: string;
  legendLayoutYMode?: string;
  legendOverlay?: string;
  legendPosition?: string;
  legendTextProperties?: OoxmlXlsxChartText;
  overlap?: string;
  partPath?: string;
  plotAreaShape?: OoxmlXlsxChartShape | null;
  plotDataLabels?: OoxmlXlsxChartDataLabels | null;
  plotLayoutHeight?: string;
  plotLayoutHeightMode?: string;
  plotLayoutTarget?: string;
  plotLayoutWidth?: string;
  plotLayoutWidthMode?: string;
  plotLayoutX?: string;
  plotLayoutXMode?: string;
  plotLayoutY?: string;
  plotLayoutYMode?: string;
  plotVisibleOnly?: string;
  plots?: OoxmlXlsxChartPlot[];
  raw?: unknown;
  series?: OoxmlXlsxChartSeries[];
  sideWall?: OoxmlXlsxChartWall | null;
  source?: OoxmlDrawingMlSourceRef;
  style?: string;
  title?: string;
  titleText?: OoxmlXlsxChartText | null;
  titleOverlay?: string;
  varyColors?: string;
  view3D?: OoxmlXlsxChartView3D | null;
}

export interface OoxmlXlsxChartShape {
  drawingMlShapeProperties?: OoxmlDrawingMlShapeProperties;
  fillColorRgb?: string;
  fillColorScheme?: string;
  fillType?: string;
  lineAlignment?: string;
  lineCap?: string;
  lineColorRgb?: string;
  lineColorScheme?: string;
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
  source?: OoxmlDrawingMlSourceRef;
}

export interface OoxmlXlsxChartLegendEntry {
  delete?: string;
  index?: string;
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
  textProperties?: OoxmlXlsxChartText | null;
}

export interface OoxmlXlsxChartView3D {
  depthPercent?: string;
  heightPercent?: string;
  perspective?: string;
  raw?: unknown;
  rightAngleAxes?: string;
  rotationX?: string;
  rotationY?: string;
  source?: OoxmlDrawingMlSourceRef;
}

export interface OoxmlXlsxChartWall {
  raw?: unknown;
  shape?: OoxmlXlsxChartShape | null;
  source?: OoxmlDrawingMlSourceRef;
  thickness?: string;
}

export interface OoxmlXlsxChartPlot {
  axisIds?: string[];
  barDirection?: string;
  bubbleScale?: string;
  chartType?: string;
  dataLabels?: OoxmlXlsxChartDataLabels | null;
  dropLines?: OoxmlXlsxChartShapeContainer | null;
  firstSliceAngle?: string;
  gapWidth?: string;
  grouping?: string;
  highLowLines?: OoxmlXlsxChartShapeContainer | null;
  holeSize?: string;
  overlap?: string;
  radarStyle?: string;
  raw?: unknown;
  scatterStyle?: string;
  series?: OoxmlXlsxChartSeries[];
  seriesLines?: OoxmlXlsxChartShapeContainer | null;
  showNegativeBubbles?: string;
  sizeRepresents?: string;
  source?: OoxmlDrawingMlSourceRef;
  upDownBars?: OoxmlXlsxChartUpDownBars | null;
  varyColors?: string;
}

export interface OoxmlXlsxChartShapeContainer {
  raw?: unknown;
  shape?: OoxmlXlsxChartShape | null;
  source?: OoxmlDrawingMlSourceRef;
}

export interface OoxmlXlsxChartUpDownBars {
  downBars?: OoxmlXlsxChartShapeContainer | null;
  gapWidth?: string;
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
  upBars?: OoxmlXlsxChartShapeContainer | null;
}

export interface OoxmlXlsxChartSeries {
  bubbleSizeFormatCode?: string;
  bubbleSizePointCount?: string;
  bubbleSizeRef?: string;
  bubbleSizes?: OoxmlXlsxChartCachedPoint[];
  categoryFormatCode?: string;
  categoryPointCount?: string;
  categoryRef?: string;
  categoryValues?: OoxmlXlsxChartCachedPoint[];
  dataLabels?: OoxmlXlsxChartDataLabels | null;
  errorBarDirection?: string;
  errorBarNoEndCap?: string;
  errorBarShape?: OoxmlXlsxChartShape | null;
  errorBarType?: string;
  errorBarValue?: string;
  errorBarValueType?: string;
  fillColorRgb?: string;
  fillColorScheme?: string;
  fillType?: string;
  invertIfNegative?: string;
  lineAlignment?: string;
  lineCap?: string;
  lineColorRgb?: string;
  lineColorScheme?: string;
  lineCompound?: string;
  lineDash?: string;
  lineFillType?: string;
  lineWidth?: string;
  markerFillColorRgb?: string;
  markerFillColorScheme?: string;
  markerFillType?: string;
  markerLineAlignment?: string;
  markerLineCap?: string;
  markerLineColorRgb?: string;
  markerLineColorScheme?: string;
  markerLineCompound?: string;
  markerLineDash?: string;
  markerLineFillType?: string;
  markerLineWidth?: string;
  markerSize?: string;
  markerSymbol?: string;
  name?: string;
  index?: string;
  order?: string;
  raw?: unknown;
  shape?: OoxmlXlsxChartShape | null;
  shapeProperties?: unknown;
  smooth?: string;
  source?: OoxmlDrawingMlSourceRef;
  trendlineBackward?: string;
  trendlineDisplayEquation?: string;
  trendlineDisplayRSquared?: string;
  trendlineForward?: string;
  trendlineIntercept?: string;
  trendlineName?: string;
  trendlineOrder?: string;
  trendlinePeriod?: string;
  trendlineShape?: OoxmlXlsxChartShape | null;
  trendlineType?: string;
  valueFormatCode?: string;
  valuePointCount?: string;
  valueRef?: string;
  values?: OoxmlXlsxChartCachedPoint[];
  xValueFormatCode?: string;
  xValuePointCount?: string;
  xValueRef?: string;
  xValues?: OoxmlXlsxChartCachedPoint[];
  yValueFormatCode?: string;
  yValuePointCount?: string;
  yValueRef?: string;
  yValues?: OoxmlXlsxChartCachedPoint[];
}

export interface OoxmlXlsxChartCachedPoint {
  index?: string;
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
  value?: string;
}

export interface OoxmlXlsxChartText {
  bodyProperties?: unknown;
  defaultRun?: OoxmlXlsxRichTextRun | null;
  defaultRunProperties?: unknown;
  raw?: unknown;
  richText?: unknown;
  runs?: OoxmlXlsxRichTextRun[];
  source?: OoxmlDrawingMlSourceRef;
  text?: string;
  textProperties?: unknown;
}

export interface OoxmlXlsxChartDataTable {
  raw?: unknown;
  shape?: OoxmlXlsxChartShape | null;
  showHorizontalBorder?: string;
  showKeys?: string;
  showOutline?: string;
  showVerticalBorder?: string;
  source?: OoxmlDrawingMlSourceRef;
  textProperties?: OoxmlXlsxChartText | null;
}

export interface OoxmlXlsxChartDataLabels {
  numberFormatCode?: string;
  numberFormatLinkedToSource?: string;
  points?: OoxmlXlsxChartDataLabelPoint[];
  position?: string;
  raw?: unknown;
  separator?: string;
  showBubbleSize?: string;
  showCategoryName?: string;
  showLegendKey?: string;
  showPercent?: string;
  showSeriesName?: string;
  showValue?: string;
  source?: OoxmlDrawingMlSourceRef;
  textProperties?: OoxmlXlsxChartText | null;
}

export interface OoxmlXlsxChartDataLabelPoint extends OoxmlXlsxChartDataLabels {
  delete?: string;
  index?: string;
  layoutHeight?: string;
  layoutHeightMode?: string;
  layoutTarget?: string;
  layoutWidth?: string;
  layoutWidthMode?: string;
  layoutX?: string;
  layoutXMode?: string;
  layoutY?: string;
  layoutYMode?: string;
  text?: OoxmlXlsxChartText | null;
}

export interface OoxmlXlsxChartAxis {
  axisId?: string;
  axisKind?: string;
  axisShape?: OoxmlXlsxChartShape | null;
  axisPosition?: string;
  crossingAxisId?: string;
  crosses?: string;
  crossesAt?: string;
  delete?: string;
  majorGridLines?: string;
  majorGridShape?: OoxmlXlsxChartShape | null;
  majorTickMark?: string;
  majorUnit?: string;
  minorGridLines?: string;
  minorGridShape?: OoxmlXlsxChartShape | null;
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
  titleOverlay?: string;
  titleText?: OoxmlXlsxChartText | null;
  source?: OoxmlDrawingMlSourceRef;
  textProperties?: OoxmlXlsxChartText | null;
}
