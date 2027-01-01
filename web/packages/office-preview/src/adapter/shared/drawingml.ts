import { numberFromString } from "./ooxml-units";
import { themeColorSchemeKey } from "./theme-colors";

export interface OoxmlDrawingMlSourceRef {
  nodePath?: string;
  packagePath?: string;
  relationshipId?: string;
}

export interface OoxmlDrawingMlPoint {
  x?: string;
  y?: string;
}

export interface OoxmlDrawingMlPathCommand {
  command?: string;
  heightRadius?: string;
  points?: OoxmlDrawingMlPoint[];
  startAngle?: string;
  swingAngle?: string;
  widthRadius?: string;
}

export interface OoxmlDrawingMlPath {
  commands?: OoxmlDrawingMlPathCommand[];
  extrusionOk?: string;
  fill?: string;
  height?: string;
  stroke?: string;
  width?: string;
}

export interface OoxmlDrawingMlAttribute {
  name?: string;
  value?: string;
}

export interface OoxmlDrawingMlColorTransform {
  attributes?: OoxmlDrawingMlAttribute[];
  name?: string;
  value?: string;
}

export interface OoxmlDrawingMlColor {
  attributes?: OoxmlDrawingMlAttribute[];
  preset?: string;
  raw?: unknown;
  rgb?: string;
  scheme?: string;
  source?: OoxmlDrawingMlSourceRef;
  system?: string;
  systemLast?: string;
  transforms?: OoxmlDrawingMlColorTransform[];
  type?: string;
  value?: string;
}

export interface OoxmlDrawingMlPropertyNode {
  attributes?: OoxmlDrawingMlAttribute[];
  children?: OoxmlDrawingMlPropertyNode[];
  color?: OoxmlDrawingMlColor;
  colors?: OoxmlDrawingMlColor[];
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
  type?: string;
}

export interface OoxmlDrawingMlGradientStop {
  color?: OoxmlDrawingMlColor;
  position?: string;
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
}

export interface OoxmlDrawingMlBlipFill {
  compressionState?: string;
  embedRelationshipId?: string;
  effects?: OoxmlDrawingMlPropertyNode[];
  fillRectangleBottom?: string;
  fillRectangleLeft?: string;
  fillRectangleRight?: string;
  fillRectangleTop?: string;
  linkRelationshipId?: string;
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
  sourceRectangleBottom?: string;
  sourceRectangleLeft?: string;
  sourceRectangleRight?: string;
  sourceRectangleTop?: string;
  stretch?: string;
  tile?: string;
  tileAlignment?: string;
  tileFlip?: string;
  tileOffsetX?: string;
  tileOffsetY?: string;
  tileScaleX?: string;
  tileScaleY?: string;
}

export interface OoxmlDrawingMlFill {
  blip?: OoxmlDrawingMlBlipFill;
  color?: OoxmlDrawingMlColor;
  gradientAngle?: string;
  gradientFillRectangleBottom?: string;
  gradientFillRectangleLeft?: string;
  gradientFillRectangleRight?: string;
  gradientFillRectangleTop?: string;
  gradientFlip?: string;
  gradientPath?: string;
  gradientScaled?: string;
  gradientStops?: OoxmlDrawingMlGradientStop[];
  gradientTileRectangleBottom?: string;
  gradientTileRectangleLeft?: string;
  gradientTileRectangleRight?: string;
  gradientTileRectangleTop?: string;
  patternBackgroundColor?: OoxmlDrawingMlColor;
  patternForegroundColor?: OoxmlDrawingMlColor;
  patternPreset?: string;
  raw?: unknown;
  rotateWithShape?: string;
  source?: OoxmlDrawingMlSourceRef;
  type?: string;
}

export interface OoxmlDrawingMlLineDashStop {
  dash?: string;
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
  space?: string;
}

export interface OoxmlDrawingMlLineEnd {
  length?: string;
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
  type?: string;
  width?: string;
}

export interface OoxmlDrawingMlLine {
  alignment?: string;
  cap?: string;
  compound?: string;
  customDash?: OoxmlDrawingMlLineDashStop[];
  fill?: OoxmlDrawingMlFill;
  headEnd?: OoxmlDrawingMlLineEnd;
  joinMiterLimit?: string;
  joinType?: string;
  presetDash?: string;
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
  tailEnd?: OoxmlDrawingMlLineEnd;
  width?: string;
}

export interface OoxmlDrawingMlGeometryGuide {
  formula?: string;
  name?: string;
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
}

export interface OoxmlDrawingMlGeometryHandle {
  attributes?: OoxmlDrawingMlAttribute[];
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
  type?: string;
}

export interface OoxmlDrawingMlGeometryConnectionSite {
  angle?: string;
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
  x?: string;
  y?: string;
}

export interface OoxmlDrawingMlGeometryTextRectangle {
  bottom?: string;
  left?: string;
  raw?: unknown;
  right?: string;
  source?: OoxmlDrawingMlSourceRef;
  top?: string;
}

export interface OoxmlDrawingMlGeometry {
  adjustments?: OoxmlDrawingMlGeometryGuide[];
  connectionSites?: OoxmlDrawingMlGeometryConnectionSite[];
  guides?: OoxmlDrawingMlGeometryGuide[];
  handles?: OoxmlDrawingMlGeometryHandle[];
  paths?: OoxmlDrawingMlPath[];
  preset?: string;
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
  textRectangle?: OoxmlDrawingMlGeometryTextRectangle;
  type?: string;
}

export interface OoxmlDrawingMlTransform {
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
  source?: OoxmlDrawingMlSourceRef;
}

export interface OoxmlDrawingMlEffect {
  attributes?: OoxmlDrawingMlAttribute[];
  children?: OoxmlDrawingMlPropertyNode[];
  color?: OoxmlDrawingMlColor;
  colors?: OoxmlDrawingMlColor[];
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
  type?: string;
}

export interface OoxmlDrawingMlOuterShadowEffect {
  alignment?: string;
  blurRadius?: string;
  color?: OoxmlDrawingMlColor;
  direction?: string;
  distance?: string;
  rotateWithShape?: string;
  scaleX?: string;
  scaleY?: string;
  skewX?: string;
  skewY?: string;
  source?: OoxmlDrawingMlSourceRef;
  type?: string;
}

export interface OoxmlDrawingMlGlowEffect {
  color?: OoxmlDrawingMlColor;
  radius?: string;
  source?: OoxmlDrawingMlSourceRef;
  type?: string;
}

export interface OoxmlDrawingMlSoftEdgeEffect {
  radius?: string;
  source?: OoxmlDrawingMlSourceRef;
  type?: string;
}

export interface OoxmlDrawingMlReflectionEffect {
  alignment?: string;
  blurRadius?: string;
  color?: OoxmlDrawingMlColor;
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
  source?: OoxmlDrawingMlSourceRef;
  startAlpha?: string;
  startPosition?: string;
  type?: string;
}

export interface OoxmlDrawingMlBlurEffect {
  grow?: string;
  radius?: string;
  source?: OoxmlDrawingMlSourceRef;
  type?: string;
}

export interface OoxmlDrawingMlEffectProperties {
  blur?: OoxmlDrawingMlBlurEffect;
  glow?: OoxmlDrawingMlGlowEffect;
  innerShadow?: OoxmlDrawingMlOuterShadowEffect;
  outerShadow?: OoxmlDrawingMlOuterShadowEffect;
  reflection?: OoxmlDrawingMlReflectionEffect;
  softEdge?: OoxmlDrawingMlSoftEdgeEffect;
}

export interface OoxmlDrawingMlTextBodyProperties {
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
  presetTextWarp?: OoxmlDrawingMlPropertyNode;
  raw?: unknown;
  rotation?: string;
  rtlColumn?: string;
  scene3d?: OoxmlDrawingMlPropertyNode;
  shape3d?: OoxmlDrawingMlPropertyNode;
  source?: OoxmlDrawingMlSourceRef;
  spacingFirstLastParagraph?: string;
  upright?: string;
  vertical?: string;
  verticalOverflow?: string;
  wrap?: string;
}

export interface OoxmlDrawingMlShapeProperties {
  effects?: OoxmlDrawingMlEffect[];
  fill?: OoxmlDrawingMlFill;
  geometry?: OoxmlDrawingMlGeometry;
  line?: OoxmlDrawingMlLine;
  pictureFill?: OoxmlDrawingMlFill;
  raw?: unknown;
  scene3d?: OoxmlDrawingMlPropertyNode;
  shape3d?: OoxmlDrawingMlPropertyNode;
  source?: OoxmlDrawingMlSourceRef;
  style?: OoxmlDrawingMlPropertyNode;
  textBody?: OoxmlDrawingMlTextBodyProperties;
  transform?: OoxmlDrawingMlTransform;
}

export interface OoxmlDrawingMlThemeFormatScheme {
  backgroundFillStyles?: OoxmlDrawingMlPropertyNode[];
  effectStyles?: OoxmlDrawingMlPropertyNode[];
  fillStyles?: OoxmlDrawingMlPropertyNode[];
  lineStyles?: OoxmlDrawingMlPropertyNode[];
  name?: string;
  raw?: unknown;
  source?: OoxmlDrawingMlSourceRef;
}

export interface OoxmlDrawingMlThemeColorScheme {
  colorSchemeAccent1?: string;
  colorSchemeAccent2?: string;
  colorSchemeAccent3?: string;
  colorSchemeAccent4?: string;
  colorSchemeAccent5?: string;
  colorSchemeAccent6?: string;
  colorSchemeBackground1?: string;
  colorSchemeBackground2?: string;
  colorSchemeFollowedHyperlink?: string;
  colorSchemeHyperlink?: string;
  colorSchemeText1?: string;
  colorSchemeText2?: string;
}

export interface DrawingMlRenderAttribute {
  name?: string;
  value?: string;
}

export interface DrawingMlRenderSourceRef {
  nodePath?: string;
  packagePath?: string;
  relationshipId?: string;
}

export interface DrawingMlRenderColor {
  attributes?: DrawingMlRenderAttribute[];
  preset?: string;
  raw?: unknown;
  rgb?: string;
  scheme?: string;
  source?: DrawingMlRenderSourceRef;
  system?: string;
  systemLast?: string;
  transforms?: DrawingMlRenderAttribute[];
  type?: string;
  value?: string;
}

export interface DrawingMlRenderNode {
  attributes?: DrawingMlRenderAttribute[];
  children?: DrawingMlRenderNode[];
  color?: DrawingMlRenderColor;
  colors?: DrawingMlRenderColor[];
  raw?: unknown;
  source?: DrawingMlRenderSourceRef;
  type?: string;
}

export interface DrawingMlRenderGeometryGuide {
  formula?: string;
  name?: string;
  raw?: unknown;
  source?: DrawingMlRenderSourceRef;
}

export interface DrawingMlRenderGradientStop {
  color?: DrawingMlRenderColor;
  position?: string;
  raw?: unknown;
  source?: DrawingMlRenderSourceRef;
}

export interface DrawingMlRenderBlipFill {
  compressionState?: string;
  embedRelationshipId?: string;
  effects?: DrawingMlRenderNode[];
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
  source?: DrawingMlRenderSourceRef;
  stretch?: string;
  tile?: string;
  tileAlignment?: string;
  tileFlip?: string;
  tileOffsetX?: string;
  tileOffsetY?: string;
  tileScaleX?: string;
  tileScaleY?: string;
}

export interface DrawingMlRenderFill {
  blip?: DrawingMlRenderBlipFill;
  color?: DrawingMlRenderColor;
  gradientAngle?: string;
  gradientFillRectangleBottom?: string;
  gradientFillRectangleLeft?: string;
  gradientFillRectangleRight?: string;
  gradientFillRectangleTop?: string;
  gradientFlip?: string;
  gradientPath?: string;
  gradientScaled?: string;
  gradientStops?: DrawingMlRenderGradientStop[];
  gradientTileRectangleBottom?: string;
  gradientTileRectangleLeft?: string;
  gradientTileRectangleRight?: string;
  gradientTileRectangleTop?: string;
  patternBackgroundColor?: DrawingMlRenderColor;
  patternForegroundColor?: DrawingMlRenderColor;
  patternPreset?: string;
  raw?: unknown;
  rotateWithShape?: string;
  source?: DrawingMlRenderSourceRef;
  type?: string;
}

export interface DrawingMlRenderLineDashStop {
  dash?: string;
  raw?: unknown;
  source?: DrawingMlRenderSourceRef;
  space?: string;
}

export interface DrawingMlRenderLineEnd {
  length?: string;
  raw?: unknown;
  source?: DrawingMlRenderSourceRef;
  type?: string;
  width?: string;
}

export interface DrawingMlRenderLine {
  alignment?: string;
  cap?: string;
  compound?: string;
  customDash?: DrawingMlRenderLineDashStop[];
  fill?: DrawingMlRenderFill;
  headEnd?: DrawingMlRenderLineEnd;
  joinMiterLimit?: string;
  joinType?: string;
  presetDash?: string;
  raw?: unknown;
  source?: DrawingMlRenderSourceRef;
  tailEnd?: DrawingMlRenderLineEnd;
  width?: string;
}

export interface DrawingMlRenderGeometryHandle {
  attributes?: DrawingMlRenderAttribute[];
  raw?: unknown;
  source?: DrawingMlRenderSourceRef;
  type?: string;
}

export interface DrawingMlRenderGeometryConnectionSite {
  angle?: string;
  raw?: unknown;
  source?: DrawingMlRenderSourceRef;
  x?: string;
  y?: string;
}

export interface DrawingMlRenderGeometryTextRectangle {
  bottom?: string;
  left?: string;
  raw?: unknown;
  right?: string;
  source?: DrawingMlRenderSourceRef;
  top?: string;
}

export interface DrawingMlRenderGeometry {
  adjustments?: DrawingMlRenderGeometryGuide[];
  connectionSites?: DrawingMlRenderGeometryConnectionSite[];
  guides?: DrawingMlRenderGeometryGuide[];
  handles?: DrawingMlRenderGeometryHandle[];
  paths?: DrawingMlRenderPath[];
  preset?: string;
  raw?: unknown;
  source?: DrawingMlRenderSourceRef;
  textRectangle?: DrawingMlRenderGeometryTextRectangle;
  type?: string;
}

export interface DrawingMlRenderPath {
  commands?: DrawingMlRenderPathCommand[];
  extrusionOk?: string;
  fill?: string;
  height?: string;
  stroke?: string;
  width?: string;
}

export interface DrawingMlRenderPathCommand {
  command?: string;
  heightRadius?: string;
  points?: DrawingMlRenderPoint[];
  startAngle?: string;
  swingAngle?: string;
  widthRadius?: string;
}

export interface DrawingMlRenderPoint {
  x?: string;
  y?: string;
}

export interface DrawingMlRenderTransform {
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
  source?: DrawingMlRenderSourceRef;
}

export interface DrawingMlRenderTextBodyProperties {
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
  presetTextWarp?: DrawingMlRenderNode;
  raw?: unknown;
  rotation?: string;
  rtlColumn?: string;
  scene3d?: DrawingMlRenderNode;
  shape3d?: DrawingMlRenderNode;
  source?: DrawingMlRenderSourceRef;
  spacingFirstLastParagraph?: string;
  upright?: string;
  vertical?: string;
  verticalOverflow?: string;
  wrap?: string;
}

export interface DrawingMlRenderOuterShadowEffect {
  alignment?: string;
  blurRadius?: string;
  color?: DrawingMlRenderColor;
  direction?: string;
  distance?: string;
  rotateWithShape?: string;
  scaleX?: string;
  scaleY?: string;
  skewX?: string;
  skewY?: string;
  source?: DrawingMlRenderSourceRef;
  type?: string;
}

export interface DrawingMlRenderGlowEffect {
  color?: DrawingMlRenderColor;
  radius?: string;
  source?: DrawingMlRenderSourceRef;
  type?: string;
}

export interface DrawingMlRenderSoftEdgeEffect {
  radius?: string;
  source?: DrawingMlRenderSourceRef;
  type?: string;
}

export interface DrawingMlRenderReflectionEffect {
  alignment?: string;
  blurRadius?: string;
  color?: DrawingMlRenderColor;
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
  source?: DrawingMlRenderSourceRef;
  startAlpha?: string;
  startPosition?: string;
  type?: string;
}

export interface DrawingMlRenderBlurEffect {
  grow?: string;
  radius?: string;
  source?: DrawingMlRenderSourceRef;
  type?: string;
}

export interface DrawingMlRenderEffectProperties {
  blur?: DrawingMlRenderBlurEffect;
  glow?: DrawingMlRenderGlowEffect;
  innerShadow?: DrawingMlRenderOuterShadowEffect;
  outerShadow?: DrawingMlRenderOuterShadowEffect;
  reflection?: DrawingMlRenderReflectionEffect;
  softEdge?: DrawingMlRenderSoftEdgeEffect;
}

export interface DrawingMlRenderMetadata {
  effectProperties?: DrawingMlRenderEffectProperties;
  effects?: DrawingMlRenderNode[];
  fill?: DrawingMlRenderFill;
  geometry?: DrawingMlRenderGeometry;
  line?: DrawingMlRenderLine;
  pictureFill?: DrawingMlRenderFill;
  raw?: unknown;
  resolvedEffects?: DrawingMlRenderNode[];
  resolvedFill?: DrawingMlRenderFill;
  resolvedLine?: DrawingMlRenderLine;
  scene3d?: DrawingMlRenderNode;
  shape3d?: DrawingMlRenderNode;
  source?: DrawingMlRenderSourceRef;
  style?: DrawingMlRenderNode;
  textBody?: DrawingMlRenderTextBodyProperties;
  transform?: DrawingMlRenderTransform;
}

export interface OoxmlDrawingMlTextRun {
  bold?: string;
  caps?: string;
  characterSpacing?: string;
  characterScale?: string;
  color?: string;
  fontAscii?: string;
  fontComplexScript?: string;
  fontEastAsia?: string;
  fontHAnsi?: string;
  highlight?: string;
  italic?: string;
  position?: string;
  properties?: unknown;
  raw?: unknown;
  shadingFill?: string;
  size?: string;
  smallCaps?: string;
  resolvedStyleChain?: string[];
  source?: OoxmlDrawingMlSourceRef;
  strike?: string;
  styleId?: string;
  text?: string;
  underline?: string;
  vanish?: string;
  vertAlign?: string;
}

export interface OoxmlDrawingMlTextParagraph {
  alignment?: string;
  indentFirstLine?: string;
  indentHanging?: string;
  indentLeft?: string;
  indentRight?: string;
  numberingId?: string;
  numberingLevel?: string;
  paragraphMarkFontAscii?: string;
  paragraphMarkFontComplexScript?: string;
  paragraphMarkFontEastAsia?: string;
  paragraphMarkFontHAnsi?: string;
  paragraphMarkSize?: string;
  properties?: unknown;
  raw?: unknown;
  resolvedStyleChain?: string[];
  runs?: OoxmlDrawingMlTextRun[];
  shadingFill?: string;
  source?: OoxmlDrawingMlSourceRef;
  spacingAfter?: string;
  spacingBefore?: string;
  spacingLine?: string;
  spacingLineRule?: string;
  styleId?: string;
}

export interface OoxmlDrawingMlObject {
  children?: OoxmlDrawingMlObject[];
  customGeometryPaths?: OoxmlDrawingMlPath[];
  description?: string;
  drawingMlShapeProperties?: OoxmlDrawingMlShapeProperties;
  extentCx?: string;
  extentCy?: string;
  fillColorAlpha?: string;
  fillColorLuminanceModulation?: string;
  fillColorLuminanceOffset?: string;
  fillColorPreset?: string;
  fillColorResolvedRgb?: string;
  fillColorRgb?: string;
  fillColorScheme?: string;
  fillColorShade?: string;
  fillColorSystem?: string;
  fillColorSystemLast?: string;
  fillColorTint?: string;
  fillType?: string;
  imageContentType?: string;
  imageRelationshipId?: string;
  imageRelationshipType?: string;
  imageResolvedTarget?: string;
  imageTarget?: string;
  imageTargetMode?: string;
  lineColorAlpha?: string;
  lineColorLuminanceModulation?: string;
  lineColorLuminanceOffset?: string;
  lineColorPreset?: string;
  lineColorResolvedRgb?: string;
  lineColorRgb?: string;
  lineColorScheme?: string;
  lineColorShade?: string;
  lineColorSystem?: string;
  lineColorSystemLast?: string;
  lineColorTint?: string;
  lineAlignment?: string;
  lineCap?: string;
  lineCompound?: string;
  lineDash?: string;
  lineFillType?: string;
  lineWidth?: string;
  name?: string;
  objectKind?: string;
  presetGeometry?: string;
  raw?: unknown;
  relationshipIds?: string[];
  shadowAlignment?: string;
  shadowBlurRadius?: string;
  shadowColorAlpha?: string;
  shadowColorLuminanceModulation?: string;
  shadowColorLuminanceOffset?: string;
  shadowColorPreset?: string;
  shadowColorResolvedRgb?: string;
  shadowColorRgb?: string;
  shadowColorScheme?: string;
  shadowColorShade?: string;
  shadowColorSystem?: string;
  shadowColorSystemLast?: string;
  shadowColorTint?: string;
  shadowDirection?: string;
  shadowDistance?: string;
  shadowRotationWithShape?: string;
  shadowScaleX?: string;
  shadowScaleY?: string;
  shadowSkewX?: string;
  shadowSkewY?: string;
  shapeKind?: string;
  shapeProperties?: OoxmlDrawingMlShapeProperties;
  source?: OoxmlDrawingMlSourceRef;
  textboxBold?: string;
  textboxFontSize?: string;
  textboxIndentLeft?: string;
  textboxIndentRight?: string;
  textboxParagraphs?: OoxmlDrawingMlTextParagraph[];
  textboxText?: string;
  textBodyAnchor?: string;
  textBodyAnchorCenter?: string;
  textBodyAutofitFontScale?: string;
  textBodyAutofitLineSpacingReduction?: string;
  textBodyAutofitType?: string;
  textBodyColumnCount?: string;
  textBodyColumnSpacing?: string;
  textBodyCompatibleLineSpacing?: string;
  textBodyForceAntiAlias?: string;
  textBodyFromWordArt?: string;
  textBodyHorizontalOverflow?: string;
  textBodyInsetBottom?: string;
  textBodyInsetLeft?: string;
  textBodyInsetRight?: string;
  textBodyInsetTop?: string;
  textBodyPresetTextWarp?: string;
  textBodyRotation?: string;
  textBodyRtlColumn?: string;
  textBodySpacingFirstLastParagraph?: string;
  textBodyUpright?: string;
  textBodyVertical?: string;
  textBodyVerticalOverflow?: string;
  textBodyWrap?: string;
  textPathString?: string;
  textPathStyle?: string;
  transformCx?: string;
  transformCy?: string;
  transformExtentCx?: string;
  transformExtentCy?: string;
  transformFlipHorizontal?: string;
  transformFlipVertical?: string;
  groupTransformExtentCx?: string;
  groupTransformExtentCy?: string;
  groupTransformOffsetX?: string;
  groupTransformOffsetY?: string;
  groupChildOffsetX?: string;
  groupChildOffsetY?: string;
  groupChildExtentCx?: string;
  groupChildExtentCy?: string;
  transformOffsetX?: string;
  transformOffsetY?: string;
  transformRotation?: string;
  transformX?: string;
  transformY?: string;
}

function firstNonEmptyString(
  ...values: Array<string | undefined>
): string | undefined {
  return values.find((value) => value !== undefined && value !== "");
}

function normalizedRgb(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized && /^[0-9a-f]{6}$/iu.test(normalized)
    ? normalized.toUpperCase()
    : undefined;
}

function twoDigitHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
}

const DRAWINGML_MAX_PERCENT = 100000;
const DRAWINGML_ANGLE_UNIT_PER_DEGREE = 60000;
const DRAWINGML_EFFECT_CONTAINER_TYPES = new Set([
  "cont",
  "effectDag",
  "effectLst",
  "effectStyle"
]);

interface DrawingMlRgbChannels {
  blue: number;
  green: number;
  red: number;
}

interface DrawingMlHslChannels {
  hue: number;
  luminance: number;
  saturation: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function drawingMlTransformPercent(
  value: string | undefined
): number | undefined {
  const parsed = value?.trim() ? Number.parseInt(value.trim(), 10) : undefined;
  if (parsed === undefined || !Number.isFinite(parsed)) {
    return undefined;
  }
  return clamp(parsed, 0, DRAWINGML_MAX_PERCENT);
}

function drawingMlTransformNumber(
  value: string | undefined
): number | undefined {
  const parsed = value?.trim() ? Number.parseInt(value.trim(), 10) : undefined;
  return parsed === undefined || !Number.isFinite(parsed) ? undefined : parsed;
}

function rgbChannels(rgb: string): DrawingMlRgbChannels {
  return {
    blue: Number.parseInt(rgb.slice(4, 6), 16),
    green: Number.parseInt(rgb.slice(2, 4), 16),
    red: Number.parseInt(rgb.slice(0, 2), 16)
  };
}

function rgbFromChannels(channels: DrawingMlRgbChannels): string {
  return `${twoDigitHex(channels.red)}${twoDigitHex(channels.green)}${twoDigitHex(channels.blue)}`;
}

function rgbToHsl({
  blue,
  green,
  red
}: DrawingMlRgbChannels): DrawingMlHslChannels {
  const r = red / 255;
  const g = green / 255;
  const b = blue / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const luminance = (max + min) / 2;
  if (delta === 0) {
    return { hue: 0, luminance, saturation: 0 };
  }

  const saturation = delta / (1 - Math.abs(2 * luminance - 1));
  let hue = 0;
  if (max === r) {
    hue = 60 * (((g - b) / delta) % 6);
  } else if (max === g) {
    hue = 60 * ((b - r) / delta + 2);
  } else {
    hue = 60 * ((r - g) / delta + 4);
  }

  return { hue: hue < 0 ? hue + 360 : hue, luminance, saturation };
}

function hueToRgb(p: number, q: number, t: number): number {
  let normalized = t;
  if (normalized < 0) {
    normalized += 1;
  }
  if (normalized > 1) {
    normalized -= 1;
  }
  if (normalized < 1 / 6) {
    return p + (q - p) * 6 * normalized;
  }
  if (normalized < 1 / 2) {
    return q;
  }
  if (normalized < 2 / 3) {
    return p + (q - p) * (2 / 3 - normalized) * 6;
  }
  return p;
}

function hslToRgb({
  hue,
  luminance,
  saturation
}: DrawingMlHslChannels): DrawingMlRgbChannels {
  const l = clamp(luminance, 0, 1);
  const s = clamp(saturation, 0, 1);
  const h = (((hue % 360) + 360) % 360) / 360;
  if (s === 0) {
    const gray = l * 255;
    return { blue: gray, green: gray, red: gray };
  }

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    blue: hueToRgb(p, q, h - 1 / 3) * 255,
    green: hueToRgb(p, q, h) * 255,
    red: hueToRgb(p, q, h + 1 / 3) * 255
  };
}

function percentToChannel(percent: number): number {
  return (
    (clamp(percent, 0, DRAWINGML_MAX_PERCENT) / DRAWINGML_MAX_PERCENT) * 255
  );
}

function channelToPercent(channel: number): number {
  return (clamp(channel, 0, 255) / 255) * DRAWINGML_MAX_PERCENT;
}

function setModOffValue(
  current: number,
  transformName: string | undefined,
  transformValue: number | undefined,
  maximum = DRAWINGML_MAX_PERCENT
): number {
  if (transformValue === undefined) {
    return current;
  }
  const value = transformName?.endsWith("Mod")
    ? current * (transformValue / DRAWINGML_MAX_PERCENT)
    : transformName?.endsWith("Off")
      ? current + transformValue
      : transformValue;
  return clamp(value, 0, maximum);
}

function applyDrawingMlColorTransforms(
  rgb: string,
  color: OoxmlDrawingMlColor | undefined
): string {
  let channels = rgbChannels(rgb);
  for (const transform of color?.transforms ?? []) {
    const name = transform.name;
    switch (name) {
      case "red":
      case "redMod":
      case "redOff":
        channels.red = percentToChannel(
          setModOffValue(
            channelToPercent(channels.red),
            name,
            drawingMlTransformPercent(transform.value)
          )
        );
        break;
      case "green":
      case "greenMod":
      case "greenOff":
        channels.green = percentToChannel(
          setModOffValue(
            channelToPercent(channels.green),
            name,
            drawingMlTransformPercent(transform.value)
          )
        );
        break;
      case "blue":
      case "blueMod":
      case "blueOff":
        channels.blue = percentToChannel(
          setModOffValue(
            channelToPercent(channels.blue),
            name,
            drawingMlTransformPercent(transform.value)
          )
        );
        break;
      case "hue":
      case "hueMod":
      case "hueOff": {
        const transformValue =
          name === "hueMod"
            ? drawingMlTransformPercent(transform.value)
            : drawingMlTransformNumber(transform.value);
        if (transformValue !== undefined) {
          const hsl = rgbToHsl(channels);
          const hueUnits = setModOffValue(
            hsl.hue * DRAWINGML_ANGLE_UNIT_PER_DEGREE,
            name,
            transformValue,
            360 * DRAWINGML_ANGLE_UNIT_PER_DEGREE
          );
          channels = hslToRgb({
            ...hsl,
            hue: hueUnits / DRAWINGML_ANGLE_UNIT_PER_DEGREE
          });
        }
        break;
      }
      case "sat":
      case "satMod":
      case "satOff": {
        const transformValue = drawingMlTransformPercent(transform.value);
        if (transformValue !== undefined) {
          const hsl = rgbToHsl(channels);
          const saturation =
            setModOffValue(
              hsl.saturation * DRAWINGML_MAX_PERCENT,
              name,
              transformValue
            ) / DRAWINGML_MAX_PERCENT;
          channels = hslToRgb({ ...hsl, saturation });
        }
        break;
      }
      case "lum":
      case "lumMod":
      case "lumOff":
      case "luminanceModulation":
      case "luminanceOffset": {
        const transformName =
          name === "luminanceModulation"
            ? "lumMod"
            : name === "luminanceOffset"
              ? "lumOff"
              : name;
        const transformValue = drawingMlTransformPercent(transform.value);
        if (transformValue !== undefined) {
          const hsl = rgbToHsl(channels);
          const luminance =
            setModOffValue(
              hsl.luminance * DRAWINGML_MAX_PERCENT,
              transformName,
              transformValue
            ) / DRAWINGML_MAX_PERCENT;
          channels = hslToRgb({
            ...hsl,
            luminance,
            saturation: luminance === 0 || luminance === 1 ? 0 : hsl.saturation
          });
        }
        break;
      }
      case "shade": {
        const value = drawingMlTransformPercent(transform.value);
        if (value !== undefined) {
          channels = {
            blue: percentToChannel(
              channelToPercent(channels.blue) * (value / DRAWINGML_MAX_PERCENT)
            ),
            green: percentToChannel(
              channelToPercent(channels.green) * (value / DRAWINGML_MAX_PERCENT)
            ),
            red: percentToChannel(
              channelToPercent(channels.red) * (value / DRAWINGML_MAX_PERCENT)
            )
          };
        }
        break;
      }
      case "tint": {
        const value = drawingMlTransformPercent(transform.value);
        if (value !== undefined) {
          const tintChannel = (channel: number) => {
            const current = channelToPercent(channel);
            return percentToChannel(
              DRAWINGML_MAX_PERCENT -
                (DRAWINGML_MAX_PERCENT - current) *
                  (value / DRAWINGML_MAX_PERCENT)
            );
          };
          channels = {
            blue: tintChannel(channels.blue),
            green: tintChannel(channels.green),
            red: tintChannel(channels.red)
          };
        }
        break;
      }
      case "gray": {
        const gray =
          (channels.red * 22 + channels.green * 72 + channels.blue * 6) / 100;
        channels = { blue: gray, green: gray, red: gray };
        break;
      }
      case "comp": {
        const hsl = rgbToHsl(channels);
        channels = hslToRgb({ ...hsl, hue: hsl.hue + 180 });
        break;
      }
      case "inv":
        channels = {
          blue: 255 - channels.blue,
          green: 255 - channels.green,
          red: 255 - channels.red
        };
        break;
      default:
        break;
    }
  }
  return rgbFromChannels(channels);
}

function drawingMlSchemeColorRgb(
  schemeColor: string | undefined,
  scheme: OoxmlDrawingMlThemeColorScheme | undefined
): string | undefined {
  const key = themeColorSchemeKey(schemeColor);
  return normalizedRgb(key ? scheme?.[key] : undefined);
}

export function drawingMlShapeProperties(
  object: OoxmlDrawingMlObject | undefined
): OoxmlDrawingMlShapeProperties | undefined {
  return object?.shapeProperties ?? object?.drawingMlShapeProperties;
}

export function drawingMlShapeTransform(
  object: OoxmlDrawingMlObject | undefined
): OoxmlDrawingMlTransform | undefined {
  return drawingMlShapeProperties(object)?.transform;
}

export function drawingMlShapeFill(
  object: OoxmlDrawingMlObject | undefined
): OoxmlDrawingMlFill | undefined {
  const fill = drawingMlShapeProperties(object)?.fill;
  return fill?.type ||
    fill?.color ||
    fill?.blip ||
    fill?.gradientStops?.length ||
    fill?.patternBackgroundColor ||
    fill?.patternForegroundColor ||
    fill?.patternPreset
    ? fill
    : undefined;
}

export function drawingMlShapePictureFill(
  object: OoxmlDrawingMlObject | undefined
): OoxmlDrawingMlFill | undefined {
  const fill = drawingMlShapeProperties(object)?.pictureFill;
  return fill?.type || fill?.blip ? fill : undefined;
}

export function drawingMlShapeLine(
  object: OoxmlDrawingMlObject | undefined
): OoxmlDrawingMlLine | undefined {
  const line = drawingMlShapeProperties(object)?.line;
  return line?.width ||
    line?.fill ||
    line?.presetDash ||
    line?.customDash?.length ||
    line?.headEnd?.type ||
    line?.tailEnd?.type ||
    line?.compound ||
    line?.cap ||
    line?.joinMiterLimit ||
    line?.joinType ||
    line?.alignment
    ? line
    : undefined;
}

export function drawingMlShapeGeometry(
  object: OoxmlDrawingMlObject | undefined
): OoxmlDrawingMlGeometry | undefined {
  const geometry = drawingMlShapeProperties(object)?.geometry;
  return geometry?.preset ||
    geometry?.type ||
    geometry?.adjustments?.length ||
    geometry?.connectionSites?.length ||
    geometry?.guides?.length ||
    geometry?.handles?.length ||
    geometry?.paths?.length ||
    geometry?.textRectangle
    ? geometry
    : undefined;
}

export function drawingMlAttributeValue(
  attributes: OoxmlDrawingMlAttribute[] | undefined,
  name: string
): string | undefined {
  return attributes?.find((attribute) => attribute.name === name)?.value;
}

export function drawingMlColorValue(
  color: OoxmlDrawingMlColor | undefined
): string | undefined {
  return firstNonEmptyString(
    color?.rgb,
    color?.value,
    color?.systemLast,
    color?.preset
  );
}

export function drawingMlResolvedColorRgb(
  color: OoxmlDrawingMlColor | undefined,
  scheme?: OoxmlDrawingMlThemeColorScheme
): string | undefined {
  const direct =
    normalizedRgb(color?.rgb) ??
    normalizedRgb(color?.value) ??
    normalizedRgb(color?.systemLast);
  const themed = drawingMlSchemeColorRgb(color?.scheme ?? color?.value, scheme);
  const resolved = themed ?? direct;
  return resolved ? applyDrawingMlColorTransforms(resolved, color) : undefined;
}

export function drawingMlColorAlpha(
  color: OoxmlDrawingMlColor | undefined
): string | undefined {
  let alpha = DRAWINGML_MAX_PERCENT;
  let hasAlphaTransform = false;
  for (const transform of color?.transforms ?? []) {
    if (
      transform.name !== "alpha" &&
      transform.name !== "alphaMod" &&
      transform.name !== "alphaOff"
    ) {
      continue;
    }
    hasAlphaTransform = true;
    alpha = setModOffValue(
      alpha,
      transform.name,
      drawingMlTransformPercent(transform.value)
    );
  }
  return hasAlphaTransform ? `${Math.round(alpha)}` : undefined;
}

export function drawingMlFillSourceRectangle(
  fill: OoxmlDrawingMlFill | undefined
): OoxmlDrawingMlBlipFill | undefined {
  const blip = fill?.blip;
  return blip?.sourceRectangleBottom ||
    blip?.sourceRectangleLeft ||
    blip?.sourceRectangleRight ||
    blip?.sourceRectangleTop
    ? blip
    : undefined;
}

function drawingMlColorHasValue(
  color: OoxmlDrawingMlColor | undefined
): boolean {
  return Boolean(
    color?.rgb ||
    color?.scheme ||
    color?.system ||
    color?.systemLast ||
    color?.preset ||
    color?.value
  );
}

function drawingMlStyleRef(
  object: OoxmlDrawingMlObject | undefined,
  type: "effectRef" | "fillRef" | "fontRef" | "lnRef"
): OoxmlDrawingMlPropertyNode | undefined {
  return drawingMlShapeProperties(object)?.style?.children?.find(
    (child) => child.type === type
  );
}

/** The text colour that the shape style sets for runs without their own colour. */
export function drawingMlStyleTextColor(
  object: OoxmlDrawingMlObject | undefined
): OoxmlDrawingMlColor | undefined {
  return drawingMlStyleRef(object, "fontRef")?.color;
}

function drawingMlThemeStyleIndex(
  styleRef: OoxmlDrawingMlPropertyNode | undefined
): number | undefined {
  const parsed = emuNumber(
    drawingMlAttributeValue(styleRef?.attributes, "idx")
  );
  return parsed === undefined || parsed < 1 ? undefined : Math.floor(parsed);
}

function drawingMlThemeStyleNode(
  scheme: OoxmlDrawingMlThemeFormatScheme | undefined,
  type: "effectRef" | "fillRef" | "lnRef",
  styleRef: OoxmlDrawingMlPropertyNode | undefined
): OoxmlDrawingMlPropertyNode | undefined {
  const index = drawingMlThemeStyleIndex(styleRef);
  if (index === undefined) {
    return undefined;
  }

  const styles =
    type === "lnRef"
      ? scheme?.lineStyles
      : type === "effectRef"
        ? scheme?.effectStyles
        : index >= 1000
          ? scheme?.backgroundFillStyles
          : scheme?.fillStyles;
  const styleIndex = index >= 1000 && type === "fillRef" ? index - 1000 : index;
  return styles?.length
    ? styles[Math.min(styleIndex - 1, styles.length - 1)]
    : undefined;
}

function drawingMlColorWithStyleRef(
  color: OoxmlDrawingMlColor | undefined,
  styleRef: OoxmlDrawingMlPropertyNode | undefined
): OoxmlDrawingMlColor | undefined {
  const refColor = styleRef?.color;
  if (!drawingMlColorHasValue(color)) {
    return drawingMlColorHasValue(refColor) ? refColor : color;
  }
  if (color?.scheme === "phClr" || color?.value === "phClr") {
    return drawingMlColorHasValue(refColor)
      ? {
          ...refColor,
          transforms: color.transforms?.length
            ? color.transforms
            : refColor?.transforms
        }
      : color;
  }
  return color;
}

function drawingMlFillBlipFromPropertyNode(
  node: OoxmlDrawingMlPropertyNode | undefined
): OoxmlDrawingMlBlipFill | undefined {
  if (!node || node.type !== "blipFill") {
    return undefined;
  }

  const blip = node.children?.find((child) => child.type === "blip");
  const sourceRectangle = node.children?.find(
    (child) => child.type === "srcRect"
  );
  const stretch = node.children?.find((child) => child.type === "stretch");
  const tile = node.children?.find((child) => child.type === "tile");
  const fillRectangle =
    stretch?.children?.find((child) => child.type === "fillRect") ??
    node.children?.find((child) => child.type === "fillRect");
  const effects = blip?.children?.filter((child) =>
    [
      "alphaModFix",
      "biLevel",
      "clrChange",
      "duotone",
      "grayscl",
      "lum"
    ].includes(child.type ?? "")
  );
  const rendered: OoxmlDrawingMlBlipFill = {
    compressionState: drawingMlAttributeValue(blip?.attributes, "cstate"),
    embedRelationshipId: firstNonEmptyString(
      drawingMlAttributeValue(blip?.attributes, "embed"),
      drawingMlAttributeValue(blip?.attributes, "r:embed")
    ),
    effects: effects?.length ? effects : undefined,
    fillRectangleBottom: drawingMlAttributeValue(
      fillRectangle?.attributes,
      "b"
    ),
    fillRectangleLeft: drawingMlAttributeValue(fillRectangle?.attributes, "l"),
    fillRectangleRight: drawingMlAttributeValue(fillRectangle?.attributes, "r"),
    fillRectangleTop: drawingMlAttributeValue(fillRectangle?.attributes, "t"),
    linkRelationshipId: firstNonEmptyString(
      drawingMlAttributeValue(blip?.attributes, "link"),
      drawingMlAttributeValue(blip?.attributes, "r:link")
    ),
    raw: node.raw,
    source: node.source,
    sourceRectangleBottom: drawingMlAttributeValue(
      sourceRectangle?.attributes,
      "b"
    ),
    sourceRectangleLeft: drawingMlAttributeValue(
      sourceRectangle?.attributes,
      "l"
    ),
    sourceRectangleRight: drawingMlAttributeValue(
      sourceRectangle?.attributes,
      "r"
    ),
    sourceRectangleTop: drawingMlAttributeValue(
      sourceRectangle?.attributes,
      "t"
    ),
    stretch: stretch?.children?.find((child) => child.type)?.type,
    tile: tile ? "tile" : undefined,
    tileAlignment: drawingMlAttributeValue(tile?.attributes, "algn"),
    tileFlip: drawingMlAttributeValue(tile?.attributes, "flip"),
    tileOffsetX: drawingMlAttributeValue(tile?.attributes, "tx"),
    tileOffsetY: drawingMlAttributeValue(tile?.attributes, "ty"),
    tileScaleX: drawingMlAttributeValue(tile?.attributes, "sx"),
    tileScaleY: drawingMlAttributeValue(tile?.attributes, "sy")
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

function drawingMlFillFromPropertyNode(
  node: OoxmlDrawingMlPropertyNode | undefined,
  styleRef?: OoxmlDrawingMlPropertyNode
): OoxmlDrawingMlFill | undefined {
  if (!node?.type) {
    return undefined;
  }

  const foreground = node.children?.find((child) => child.type === "fgClr");
  const background = node.children?.find((child) => child.type === "bgClr");
  const linearGradient = node.children?.find((child) => child.type === "lin");
  const pathGradient = node.children?.find((child) => child.type === "path");
  const fillRectangle =
    pathGradient?.children?.find((child) => child.type === "fillToRect") ??
    node.children?.find((child) => child.type === "fillToRect");
  const tileRectangle = node.children?.find(
    (child) => child.type === "tileRect"
  );
  const gradientStops = node.children
    ?.find((child) => child.type === "gsLst")
    ?.children?.flatMap<OoxmlDrawingMlGradientStop>((stop) =>
      stop.type === "gs"
        ? [
            {
              color: drawingMlColorWithStyleRef(stop.color, styleRef),
              position: drawingMlAttributeValue(stop.attributes, "pos"),
              raw: stop.raw,
              source: stop.source
            }
          ]
        : []
    );

  return {
    blip: drawingMlFillBlipFromPropertyNode(node),
    color: drawingMlColorWithStyleRef(node.color, styleRef),
    gradientAngle: drawingMlAttributeValue(linearGradient?.attributes, "ang"),
    gradientFillRectangleBottom: drawingMlAttributeValue(
      fillRectangle?.attributes,
      "b"
    ),
    gradientFillRectangleLeft: drawingMlAttributeValue(
      fillRectangle?.attributes,
      "l"
    ),
    gradientFillRectangleRight: drawingMlAttributeValue(
      fillRectangle?.attributes,
      "r"
    ),
    gradientFillRectangleTop: drawingMlAttributeValue(
      fillRectangle?.attributes,
      "t"
    ),
    gradientPath: drawingMlAttributeValue(pathGradient?.attributes, "path"),
    gradientScaled: drawingMlAttributeValue(
      linearGradient?.attributes,
      "scaled"
    ),
    gradientStops,
    gradientTileRectangleBottom: drawingMlAttributeValue(
      tileRectangle?.attributes,
      "b"
    ),
    gradientTileRectangleLeft: drawingMlAttributeValue(
      tileRectangle?.attributes,
      "l"
    ),
    gradientTileRectangleRight: drawingMlAttributeValue(
      tileRectangle?.attributes,
      "r"
    ),
    gradientTileRectangleTop: drawingMlAttributeValue(
      tileRectangle?.attributes,
      "t"
    ),
    patternBackgroundColor: drawingMlColorWithStyleRef(
      background?.color,
      styleRef
    ),
    patternForegroundColor: drawingMlColorWithStyleRef(
      foreground?.color,
      styleRef
    ),
    patternPreset: drawingMlAttributeValue(node.attributes, "prst"),
    raw: node.raw,
    rotateWithShape: drawingMlAttributeValue(node.attributes, "rotWithShape"),
    source: node.source,
    type: node.type
  };
}

function drawingMlMergeBlipFillProperties(
  base: OoxmlDrawingMlBlipFill | undefined,
  override: OoxmlDrawingMlBlipFill | undefined
): OoxmlDrawingMlBlipFill | undefined {
  if (!base) {
    return override;
  }
  if (!override) {
    return base;
  }

  return {
    compressionState: override.compressionState ?? base.compressionState,
    embedRelationshipId:
      override.embedRelationshipId ?? base.embedRelationshipId,
    effects: override.effects?.length ? override.effects : base.effects,
    fillRectangleBottom:
      override.fillRectangleBottom ?? base.fillRectangleBottom,
    fillRectangleLeft: override.fillRectangleLeft ?? base.fillRectangleLeft,
    fillRectangleRight: override.fillRectangleRight ?? base.fillRectangleRight,
    fillRectangleTop: override.fillRectangleTop ?? base.fillRectangleTop,
    linkRelationshipId: override.linkRelationshipId ?? base.linkRelationshipId,
    raw: override.raw ?? base.raw,
    source: override.source ?? base.source,
    sourceRectangleBottom:
      override.sourceRectangleBottom ?? base.sourceRectangleBottom,
    sourceRectangleLeft:
      override.sourceRectangleLeft ?? base.sourceRectangleLeft,
    sourceRectangleRight:
      override.sourceRectangleRight ?? base.sourceRectangleRight,
    sourceRectangleTop: override.sourceRectangleTop ?? base.sourceRectangleTop,
    stretch: override.stretch ?? base.stretch,
    tile: override.tile ?? base.tile,
    tileAlignment: override.tileAlignment ?? base.tileAlignment,
    tileFlip: override.tileFlip ?? base.tileFlip,
    tileOffsetX: override.tileOffsetX ?? base.tileOffsetX,
    tileOffsetY: override.tileOffsetY ?? base.tileOffsetY,
    tileScaleX: override.tileScaleX ?? base.tileScaleX,
    tileScaleY: override.tileScaleY ?? base.tileScaleY
  };
}

function drawingMlMergeFillProperties(
  base: OoxmlDrawingMlFill | undefined,
  override: OoxmlDrawingMlFill | undefined
): OoxmlDrawingMlFill | undefined {
  if (!base) {
    return override;
  }
  if (!override) {
    return base;
  }

  return {
    blip: drawingMlMergeBlipFillProperties(base.blip, override.blip),
    color: override.color ?? base.color,
    gradientAngle: override.gradientAngle ?? base.gradientAngle,
    gradientFillRectangleBottom:
      override.gradientFillRectangleBottom ?? base.gradientFillRectangleBottom,
    gradientFillRectangleLeft:
      override.gradientFillRectangleLeft ?? base.gradientFillRectangleLeft,
    gradientFillRectangleRight:
      override.gradientFillRectangleRight ?? base.gradientFillRectangleRight,
    gradientFillRectangleTop:
      override.gradientFillRectangleTop ?? base.gradientFillRectangleTop,
    gradientFlip: override.gradientFlip ?? base.gradientFlip,
    gradientPath: override.gradientPath ?? base.gradientPath,
    gradientScaled: override.gradientScaled ?? base.gradientScaled,
    gradientStops: override.gradientStops?.length
      ? override.gradientStops
      : base.gradientStops,
    gradientTileRectangleBottom:
      override.gradientTileRectangleBottom ?? base.gradientTileRectangleBottom,
    gradientTileRectangleLeft:
      override.gradientTileRectangleLeft ?? base.gradientTileRectangleLeft,
    gradientTileRectangleRight:
      override.gradientTileRectangleRight ?? base.gradientTileRectangleRight,
    gradientTileRectangleTop:
      override.gradientTileRectangleTop ?? base.gradientTileRectangleTop,
    patternBackgroundColor:
      override.patternBackgroundColor ?? base.patternBackgroundColor,
    patternForegroundColor:
      override.patternForegroundColor ?? base.patternForegroundColor,
    patternPreset: override.patternPreset ?? base.patternPreset,
    raw: override.raw ?? base.raw,
    rotateWithShape: override.rotateWithShape ?? base.rotateWithShape,
    source: override.source ?? base.source,
    type: override.type ?? base.type
  };
}

function drawingMlLineEndFromPropertyNode(
  node: OoxmlDrawingMlPropertyNode | undefined
): OoxmlDrawingMlLineEnd | undefined {
  if (!node) {
    return undefined;
  }
  return {
    length: drawingMlAttributeValue(node.attributes, "len"),
    raw: node.raw,
    source: node.source,
    type: drawingMlAttributeValue(node.attributes, "type"),
    width: drawingMlAttributeValue(node.attributes, "w")
  };
}

function drawingMlLineDashStopValue(
  value: string | undefined
): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  if (!trimmed.endsWith("%")) {
    return trimmed;
  }
  const parsed = Number.parseFloat(trimmed.slice(0, -1).trim());
  return Number.isFinite(parsed) ? `${Math.round(parsed * 1000)}` : trimmed;
}

function drawingMlLineCustomDashStops(
  node: OoxmlDrawingMlPropertyNode | undefined
): OoxmlDrawingMlLineDashStop[] | undefined {
  const stops = (node?.children ?? []).flatMap((child) => {
    if (child.type !== "ds") {
      return [];
    }
    const stop: OoxmlDrawingMlLineDashStop = {
      dash: drawingMlLineDashStopValue(
        drawingMlAttributeValue(child.attributes, "d")
      ),
      raw: child.raw,
      source: child.source,
      space: drawingMlLineDashStopValue(
        drawingMlAttributeValue(child.attributes, "sp")
      )
    };
    return stop.dash || stop.space || stop.source || stop.raw ? [stop] : [];
  });
  return stops.length > 0 ? stops : undefined;
}

function drawingMlLineFromPropertyNode(
  node: OoxmlDrawingMlPropertyNode | undefined,
  styleRef?: OoxmlDrawingMlPropertyNode
): OoxmlDrawingMlLine | undefined {
  if (!node || node.type !== "ln") {
    return undefined;
  }

  const fillNode = node.children?.find((child) =>
    [
      "blipFill",
      "gradFill",
      "grpFill",
      "noFill",
      "pattFill",
      "solidFill"
    ].includes(child.type ?? "")
  );
  const dashNode = node.children?.find((child) => child.type === "prstDash");
  const customDashNode = node.children?.find(
    (child) => child.type === "custDash"
  );
  const joinNode = node.children?.find((child) =>
    ["bevel", "miter", "round"].includes(child.type ?? "")
  );
  return {
    alignment: drawingMlAttributeValue(node.attributes, "algn"),
    cap: drawingMlAttributeValue(node.attributes, "cap"),
    compound: drawingMlAttributeValue(node.attributes, "cmpd"),
    customDash: drawingMlLineCustomDashStops(customDashNode),
    fill: drawingMlFillFromPropertyNode(fillNode, styleRef),
    headEnd: drawingMlLineEndFromPropertyNode(
      node.children?.find((child) => child.type === "headEnd")
    ),
    joinMiterLimit:
      joinNode?.type === "miter"
        ? drawingMlAttributeValue(joinNode.attributes, "lim")
        : undefined,
    joinType: joinNode?.type,
    presetDash: drawingMlAttributeValue(dashNode?.attributes, "val"),
    raw: node.raw,
    source: node.source,
    tailEnd: drawingMlLineEndFromPropertyNode(
      node.children?.find((child) => child.type === "tailEnd")
    ),
    width: drawingMlAttributeValue(node.attributes, "w")
  };
}

function drawingMlMergeLineProperties(
  base: OoxmlDrawingMlLine | undefined,
  override: OoxmlDrawingMlLine | undefined
): OoxmlDrawingMlLine | undefined {
  if (!base) {
    return override;
  }
  if (!override) {
    return base;
  }

  return {
    alignment: override.alignment ?? base.alignment,
    cap: override.cap ?? base.cap,
    compound: override.compound ?? base.compound,
    customDash: override.customDash?.length
      ? override.customDash
      : base.customDash,
    fill: override.fill ?? base.fill,
    headEnd: override.headEnd ?? base.headEnd,
    joinMiterLimit: override.joinMiterLimit ?? base.joinMiterLimit,
    joinType: override.joinType ?? base.joinType,
    presetDash: override.presetDash ?? base.presetDash,
    raw: override.raw ?? base.raw,
    source: override.source ?? base.source,
    tailEnd: override.tailEnd ?? base.tailEnd,
    width: override.width ?? base.width
  };
}

function drawingMlEffectFromPropertyNode(
  node: OoxmlDrawingMlPropertyNode,
  styleRef?: OoxmlDrawingMlPropertyNode
): OoxmlDrawingMlEffect {
  return {
    attributes: node.attributes,
    children: node.children,
    color: drawingMlColorWithStyleRef(node.color, styleRef),
    colors: node.colors,
    raw: node.raw,
    source: node.source,
    type: node.type
  };
}

function drawingMlIsEffectContainerType(type: string | undefined): boolean {
  return type ? DRAWINGML_EFFECT_CONTAINER_TYPES.has(type) : false;
}

function drawingMlFlattenEffectNodes(
  nodes: Array<OoxmlDrawingMlEffect | OoxmlDrawingMlPropertyNode>,
  styleRef?: OoxmlDrawingMlPropertyNode
): OoxmlDrawingMlEffect[] {
  const effects: OoxmlDrawingMlEffect[] = [];
  const stack: Array<OoxmlDrawingMlEffect | OoxmlDrawingMlPropertyNode> = [
    ...nodes
  ];
  while (stack.length > 0) {
    const current = stack.shift();
    if (!current) {
      continue;
    }
    if (current.type && !drawingMlIsEffectContainerType(current.type)) {
      effects.push(drawingMlEffectFromPropertyNode(current, styleRef));
    }
    stack.push(...(current.children ?? []));
  }
  return effects;
}

function drawingMlEffectNodesFromPropertyNode(
  node: OoxmlDrawingMlPropertyNode | undefined,
  styleRef?: OoxmlDrawingMlPropertyNode
): OoxmlDrawingMlEffect[] {
  if (!node) {
    return [];
  }
  return drawingMlFlattenEffectNodes([node], styleRef);
}

export function drawingMlResolvedShapeFill(
  object: OoxmlDrawingMlObject | undefined,
  scheme?: OoxmlDrawingMlThemeFormatScheme,
  parent?: OoxmlDrawingMlObject
): OoxmlDrawingMlFill | undefined {
  const styleRef = drawingMlStyleRef(object, "fillRef");
  const styleNode = drawingMlThemeStyleNode(scheme, "fillRef", styleRef);
  const styleFill = drawingMlFillFromPropertyNode(styleNode, styleRef);
  const directFill =
    drawingMlShapeFill(object) ?? drawingMlShapePictureFill(object);
  const directResolvedFill = drawingMlMergeFillProperties(
    styleFill,
    directFill
  );
  if (directFill?.type === "grpFill" && parent) {
    return drawingMlMergeFillProperties(
      directResolvedFill,
      drawingMlResolvedShapeFill(parent, scheme)
    );
  }

  return directResolvedFill;
}

export function drawingMlResolvedShapeLine(
  object: OoxmlDrawingMlObject | undefined,
  scheme?: OoxmlDrawingMlThemeFormatScheme
): OoxmlDrawingMlLine | undefined {
  const styleRef = drawingMlStyleRef(object, "lnRef");
  const styleNode = drawingMlThemeStyleNode(scheme, "lnRef", styleRef);
  const styleLine = drawingMlLineFromPropertyNode(styleNode, styleRef);
  const directLine = drawingMlShapeLine(object);
  if (directLine) {
    return drawingMlMergeLineProperties(styleLine, directLine);
  }

  return styleLine;
}

export function drawingMlResolvedShapeEffects(
  object: OoxmlDrawingMlObject | undefined,
  scheme?: OoxmlDrawingMlThemeFormatScheme
): OoxmlDrawingMlEffect[] {
  const styleRef = drawingMlStyleRef(object, "effectRef");
  const styleNode = drawingMlThemeStyleNode(scheme, "effectRef", styleRef);
  const styleEffects = drawingMlEffectNodesFromPropertyNode(
    styleNode,
    styleRef
  );
  const directEffects = drawingMlFlattenEffectNodes(
    drawingMlShapeProperties(object)?.effects ?? []
  );
  if (directEffects.length === 0) {
    return styleEffects;
  }

  const directTypes = new Set(
    directEffects.flatMap((effect) => (effect.type ? [effect.type] : []))
  );
  return [
    ...directEffects,
    ...styleEffects.filter(
      (effect) => !effect.type || !directTypes.has(effect.type)
    )
  ];
}

function drawingMlOuterShadowFromEffect(
  effect: OoxmlDrawingMlEffect | OoxmlDrawingMlPropertyNode | undefined
): OoxmlDrawingMlOuterShadowEffect | undefined {
  if (!effect || (effect.type !== "outerShdw" && effect.type !== "innerShdw")) {
    return undefined;
  }
  return {
    alignment: drawingMlAttributeValue(effect.attributes, "algn"),
    blurRadius: drawingMlAttributeValue(effect.attributes, "blurRad"),
    color: effect.color,
    direction: drawingMlAttributeValue(effect.attributes, "dir"),
    distance: drawingMlAttributeValue(effect.attributes, "dist"),
    rotateWithShape: drawingMlAttributeValue(effect.attributes, "rotWithShape"),
    scaleX: drawingMlAttributeValue(effect.attributes, "sx"),
    scaleY: drawingMlAttributeValue(effect.attributes, "sy"),
    skewX: drawingMlAttributeValue(effect.attributes, "kx"),
    skewY: drawingMlAttributeValue(effect.attributes, "ky"),
    source: effect.source,
    type: effect.type
  };
}

function drawingMlGlowFromEffect(
  effect: OoxmlDrawingMlEffect | OoxmlDrawingMlPropertyNode | undefined
): OoxmlDrawingMlGlowEffect | undefined {
  if (!effect || effect.type !== "glow") {
    return undefined;
  }
  return {
    color: effect.color,
    radius: drawingMlAttributeValue(effect.attributes, "rad"),
    source: effect.source,
    type: effect.type
  };
}

function drawingMlSoftEdgeFromEffect(
  effect: OoxmlDrawingMlEffect | OoxmlDrawingMlPropertyNode | undefined
): OoxmlDrawingMlSoftEdgeEffect | undefined {
  if (!effect || effect.type !== "softEdge") {
    return undefined;
  }
  return {
    radius: drawingMlAttributeValue(effect.attributes, "rad"),
    source: effect.source,
    type: effect.type
  };
}

function drawingMlReflectionFromEffect(
  effect: OoxmlDrawingMlEffect | OoxmlDrawingMlPropertyNode | undefined
): OoxmlDrawingMlReflectionEffect | undefined {
  if (!effect || effect.type !== "reflection") {
    return undefined;
  }
  return {
    alignment: drawingMlAttributeValue(effect.attributes, "algn"),
    blurRadius: drawingMlAttributeValue(effect.attributes, "blurRad"),
    color: effect.color,
    direction: drawingMlAttributeValue(effect.attributes, "dir"),
    distance: drawingMlAttributeValue(effect.attributes, "dist"),
    endAlpha: drawingMlAttributeValue(effect.attributes, "endA"),
    endPosition: drawingMlAttributeValue(effect.attributes, "endPos"),
    fadeDirection: drawingMlAttributeValue(effect.attributes, "fadeDir"),
    rotateWithShape: drawingMlAttributeValue(effect.attributes, "rotWithShape"),
    scaleX: drawingMlAttributeValue(effect.attributes, "sx"),
    scaleY: drawingMlAttributeValue(effect.attributes, "sy"),
    skewX: drawingMlAttributeValue(effect.attributes, "kx"),
    skewY: drawingMlAttributeValue(effect.attributes, "ky"),
    source: effect.source,
    startAlpha: drawingMlAttributeValue(effect.attributes, "stA"),
    startPosition: drawingMlAttributeValue(effect.attributes, "stPos"),
    type: effect.type
  };
}

function drawingMlBlurFromEffect(
  effect: OoxmlDrawingMlEffect | OoxmlDrawingMlPropertyNode | undefined
): OoxmlDrawingMlBlurEffect | undefined {
  if (!effect || effect.type !== "blur") {
    return undefined;
  }
  return {
    grow: drawingMlAttributeValue(effect.attributes, "grow"),
    radius: drawingMlAttributeValue(effect.attributes, "rad"),
    source: effect.source,
    type: effect.type
  };
}

function drawingMlResolvedEffectTree(
  object: OoxmlDrawingMlObject | undefined,
  scheme?: OoxmlDrawingMlThemeFormatScheme
): Array<OoxmlDrawingMlEffect | OoxmlDrawingMlPropertyNode> {
  const stack: Array<OoxmlDrawingMlEffect | OoxmlDrawingMlPropertyNode> = [
    ...drawingMlResolvedShapeEffects(object, scheme)
  ];
  const effects: Array<OoxmlDrawingMlEffect | OoxmlDrawingMlPropertyNode> = [];
  while (stack.length > 0) {
    const current = stack.shift();
    if (!current) {
      continue;
    }
    effects.push(current);
    stack.push(...(current.children ?? []));
  }
  return effects;
}

export function drawingMlResolvedOuterShadow(
  object: OoxmlDrawingMlObject | undefined,
  scheme?: OoxmlDrawingMlThemeFormatScheme
): OoxmlDrawingMlOuterShadowEffect | undefined {
  for (const current of drawingMlResolvedEffectTree(object, scheme)) {
    const shadow = drawingMlOuterShadowFromEffect(current);
    if (shadow?.type === "outerShdw") {
      return shadow;
    }
  }
  return undefined;
}

export function drawingMlResolvedEffectProperties(
  object: OoxmlDrawingMlObject | undefined,
  scheme?: OoxmlDrawingMlThemeFormatScheme
): OoxmlDrawingMlEffectProperties | undefined {
  const properties: OoxmlDrawingMlEffectProperties = {};
  for (const current of drawingMlResolvedEffectTree(object, scheme)) {
    const shadow = drawingMlOuterShadowFromEffect(current);
    if (shadow?.type === "outerShdw" && !properties.outerShadow) {
      properties.outerShadow = shadow;
      continue;
    }
    if (shadow?.type === "innerShdw" && !properties.innerShadow) {
      properties.innerShadow = shadow;
      continue;
    }
    if (!properties.glow) {
      properties.glow = drawingMlGlowFromEffect(current);
    }
    if (!properties.softEdge) {
      properties.softEdge = drawingMlSoftEdgeFromEffect(current);
    }
    if (!properties.reflection) {
      properties.reflection = drawingMlReflectionFromEffect(current);
    }
    if (!properties.blur) {
      properties.blur = drawingMlBlurFromEffect(current);
    }
  }
  return Object.values(properties).some(Boolean) ? properties : undefined;
}

function drawingMlRenderAttributes(
  attributes: Array<{ name?: string; value?: string }> | undefined
): DrawingMlRenderAttribute[] | undefined {
  const rendered = (attributes ?? []).flatMap((attribute) =>
    attribute.name || attribute.value
      ? [
          {
            name: attribute.name || undefined,
            value: attribute.value || undefined
          }
        ]
      : []
  );
  return rendered.length > 0 ? rendered : undefined;
}

function drawingMlRenderSource(
  source: OoxmlDrawingMlSourceRef | undefined
): DrawingMlRenderSourceRef | undefined {
  if (!source?.nodePath && !source?.packagePath && !source?.relationshipId) {
    return undefined;
  }
  return {
    nodePath: source.nodePath || undefined,
    packagePath: source.packagePath || undefined,
    relationshipId: source.relationshipId || undefined
  };
}

function drawingMlRenderColor(
  color: OoxmlDrawingMlColor | undefined
): DrawingMlRenderColor | undefined {
  if (!color || !drawingMlColorHasValue(color)) {
    return undefined;
  }
  return {
    attributes: drawingMlRenderAttributes(color.attributes),
    preset: color.preset || undefined,
    ...(color.raw !== undefined ? { raw: color.raw } : {}),
    rgb: color.rgb || undefined,
    scheme: color.scheme || undefined,
    source: drawingMlRenderSource(color.source),
    system: color.system || undefined,
    systemLast: color.systemLast || undefined,
    transforms: drawingMlRenderAttributes(color.transforms),
    type: color.type || undefined,
    value: color.value || undefined
  };
}

function drawingMlRenderBlipFill(
  blip: OoxmlDrawingMlBlipFill | undefined
): DrawingMlRenderBlipFill | undefined {
  if (!blip) {
    return undefined;
  }
  const effects = (blip.effects ?? []).flatMap((effect) => {
    const renderedEffect = drawingMlRenderNode(effect);
    return renderedEffect ? [renderedEffect] : [];
  });
  const rendered: DrawingMlRenderBlipFill = {
    compressionState: blip.compressionState || undefined,
    embedRelationshipId: blip.embedRelationshipId || undefined,
    effects: effects.length > 0 ? effects : undefined,
    fillRectangleBottom: blip.fillRectangleBottom || undefined,
    fillRectangleLeft: blip.fillRectangleLeft || undefined,
    fillRectangleRight: blip.fillRectangleRight || undefined,
    fillRectangleTop: blip.fillRectangleTop || undefined,
    linkRelationshipId: blip.linkRelationshipId || undefined,
    ...(blip.raw !== undefined ? { raw: blip.raw } : {}),
    sourceRectangleBottom: blip.sourceRectangleBottom || undefined,
    sourceRectangleLeft: blip.sourceRectangleLeft || undefined,
    sourceRectangleRight: blip.sourceRectangleRight || undefined,
    sourceRectangleTop: blip.sourceRectangleTop || undefined,
    source: drawingMlRenderSource(blip.source),
    stretch: blip.stretch || undefined,
    tile: blip.tile || undefined,
    tileAlignment: blip.tileAlignment || undefined,
    tileFlip: blip.tileFlip || undefined,
    tileOffsetX: blip.tileOffsetX || undefined,
    tileOffsetY: blip.tileOffsetY || undefined,
    tileScaleX: blip.tileScaleX || undefined,
    tileScaleY: blip.tileScaleY || undefined
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

function drawingMlRenderGradientStops(
  stops: OoxmlDrawingMlGradientStop[] | undefined
): DrawingMlRenderGradientStop[] | undefined {
  const rendered = (stops ?? []).flatMap((stop) => {
    const color = drawingMlRenderColor(stop.color);
    const source = drawingMlRenderSource(stop.source);
    return color || stop.position || source || stop.raw !== undefined
      ? [
          {
            color,
            position: stop.position || undefined,
            ...(stop.raw !== undefined ? { raw: stop.raw } : {}),
            ...(source ? { source } : {})
          }
        ]
      : [];
  });
  return rendered.length > 0 ? rendered : undefined;
}

function drawingMlRenderFill(
  fill: OoxmlDrawingMlFill | undefined
): DrawingMlRenderFill | undefined {
  if (!fill) {
    return undefined;
  }
  const rendered: DrawingMlRenderFill = {
    blip: drawingMlRenderBlipFill(fill.blip),
    color: drawingMlRenderColor(fill.color),
    gradientAngle: fill.gradientAngle || undefined,
    gradientFillRectangleBottom: fill.gradientFillRectangleBottom || undefined,
    gradientFillRectangleLeft: fill.gradientFillRectangleLeft || undefined,
    gradientFillRectangleRight: fill.gradientFillRectangleRight || undefined,
    gradientFillRectangleTop: fill.gradientFillRectangleTop || undefined,
    gradientFlip: fill.gradientFlip || undefined,
    gradientPath: fill.gradientPath || undefined,
    gradientScaled: fill.gradientScaled || undefined,
    gradientStops: drawingMlRenderGradientStops(fill.gradientStops),
    gradientTileRectangleBottom: fill.gradientTileRectangleBottom || undefined,
    gradientTileRectangleLeft: fill.gradientTileRectangleLeft || undefined,
    gradientTileRectangleRight: fill.gradientTileRectangleRight || undefined,
    gradientTileRectangleTop: fill.gradientTileRectangleTop || undefined,
    patternBackgroundColor: drawingMlRenderColor(fill.patternBackgroundColor),
    patternForegroundColor: drawingMlRenderColor(fill.patternForegroundColor),
    patternPreset: fill.patternPreset || undefined,
    ...(fill.raw !== undefined ? { raw: fill.raw } : {}),
    rotateWithShape: fill.rotateWithShape || undefined,
    source: drawingMlRenderSource(fill.source),
    type: fill.type || undefined
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

function drawingMlRenderLineDashStops(
  stops: OoxmlDrawingMlLineDashStop[] | undefined
): DrawingMlRenderLineDashStop[] | undefined {
  const rendered = (stops ?? []).flatMap((stop) =>
    stop.dash ||
    stop.space ||
    stop.raw !== undefined ||
    drawingMlRenderSource(stop.source)
      ? [
          {
            dash: stop.dash || undefined,
            ...(stop.raw !== undefined ? { raw: stop.raw } : {}),
            ...(drawingMlRenderSource(stop.source)
              ? { source: drawingMlRenderSource(stop.source) }
              : {}),
            space: stop.space || undefined
          }
        ]
      : []
  );
  return rendered.length > 0 ? rendered : undefined;
}

function drawingMlRenderLineEnd(
  end: OoxmlDrawingMlLineEnd | undefined
): DrawingMlRenderLineEnd | undefined {
  if (!end) {
    return undefined;
  }
  const rendered: DrawingMlRenderLineEnd = {
    length: end.length || undefined,
    ...(end.raw !== undefined ? { raw: end.raw } : {}),
    source: drawingMlRenderSource(end.source),
    type: end.type || undefined,
    width: end.width || undefined
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

function drawingMlRenderLine(
  line: OoxmlDrawingMlLine | undefined
): DrawingMlRenderLine | undefined {
  if (!line) {
    return undefined;
  }
  const rendered: DrawingMlRenderLine = {
    alignment: line.alignment || undefined,
    cap: line.cap || undefined,
    compound: line.compound || undefined,
    customDash: drawingMlRenderLineDashStops(line.customDash),
    fill: drawingMlRenderFill(line.fill),
    headEnd: drawingMlRenderLineEnd(line.headEnd),
    joinMiterLimit: line.joinMiterLimit || undefined,
    joinType: line.joinType || undefined,
    presetDash: line.presetDash || undefined,
    ...(line.raw !== undefined ? { raw: line.raw } : {}),
    source: drawingMlRenderSource(line.source),
    tailEnd: drawingMlRenderLineEnd(line.tailEnd),
    width: line.width || undefined
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

export function drawingMlRenderNode(
  node: OoxmlDrawingMlPropertyNode | OoxmlDrawingMlEffect | undefined
): DrawingMlRenderNode | undefined {
  if (!node?.type) {
    return undefined;
  }
  const children = (node.children ?? []).flatMap((child) => {
    const rendered = drawingMlRenderNode(child);
    return rendered ? [rendered] : [];
  });
  const colors = (node.colors ?? []).flatMap((color) => {
    const rendered = drawingMlRenderColor(color);
    return rendered ? [rendered] : [];
  });
  return {
    attributes: drawingMlRenderAttributes(node.attributes),
    children: children.length > 0 ? children : undefined,
    color: drawingMlRenderColor(node.color),
    colors: colors.length > 0 ? colors : undefined,
    ...(node.raw !== undefined ? { raw: node.raw } : {}),
    source: drawingMlRenderSource(node.source),
    type: node.type
  };
}

export function drawingMlRenderPath(
  path: OoxmlDrawingMlPath
): DrawingMlRenderPath {
  return {
    commands: path.commands?.map((command) => ({
      command: command.command || undefined,
      heightRadius: command.heightRadius || undefined,
      points: command.points?.map((point) => ({
        x: point.x || undefined,
        y: point.y || undefined
      })),
      startAngle: command.startAngle || undefined,
      swingAngle: command.swingAngle || undefined,
      widthRadius: command.widthRadius || undefined
    })),
    extrusionOk: path.extrusionOk || undefined,
    fill: path.fill || undefined,
    height: path.height || undefined,
    stroke: path.stroke || undefined,
    width: path.width || undefined
  };
}

export function drawingMlRenderGeometryGuides(
  guides: OoxmlDrawingMlGeometryGuide[] | undefined
): DrawingMlRenderGeometryGuide[] | undefined {
  const rendered = (guides ?? []).flatMap((guide) =>
    guide.name ||
    guide.formula ||
    guide.raw !== undefined ||
    drawingMlRenderSource(guide.source)
      ? [
          {
            formula: guide.formula || undefined,
            name: guide.name || undefined,
            ...(guide.raw !== undefined ? { raw: guide.raw } : {}),
            ...(drawingMlRenderSource(guide.source)
              ? { source: drawingMlRenderSource(guide.source) }
              : {})
          }
        ]
      : []
  );
  return rendered.length > 0 ? rendered : undefined;
}

function drawingMlRenderGeometryHandles(
  handles: OoxmlDrawingMlGeometryHandle[] | undefined
): DrawingMlRenderGeometryHandle[] | undefined {
  const rendered = (handles ?? []).flatMap((handle) => {
    const attributes = drawingMlRenderAttributes(handle.attributes);
    const source = drawingMlRenderSource(handle.source);
    return handle.type || attributes || source || handle.raw !== undefined
      ? [
          {
            attributes,
            ...(handle.raw !== undefined ? { raw: handle.raw } : {}),
            ...(source ? { source } : {}),
            type: handle.type || undefined
          }
        ]
      : [];
  });
  return rendered.length > 0 ? rendered : undefined;
}

export function drawingMlRenderGeometryConnectionSites(
  connectionSites: OoxmlDrawingMlGeometryConnectionSite[] | undefined
): DrawingMlRenderGeometryConnectionSite[] | undefined {
  const rendered = (connectionSites ?? []).flatMap((site) => {
    const source = drawingMlRenderSource(site.source);
    return site.angle || site.x || site.y || source || site.raw !== undefined
      ? [
          {
            angle: site.angle || undefined,
            ...(site.raw !== undefined ? { raw: site.raw } : {}),
            ...(source ? { source } : {}),
            x: site.x || undefined,
            y: site.y || undefined
          }
        ]
      : [];
  });
  return rendered.length > 0 ? rendered : undefined;
}

export function drawingMlRenderGeometryTextRectangle(
  rectangle: OoxmlDrawingMlGeometryTextRectangle | undefined
): DrawingMlRenderGeometryTextRectangle | undefined {
  if (!rectangle) {
    return undefined;
  }
  const source = drawingMlRenderSource(rectangle.source);
  const rendered: DrawingMlRenderGeometryTextRectangle = {
    bottom: rectangle.bottom || undefined,
    left: rectangle.left || undefined,
    ...(rectangle.raw !== undefined ? { raw: rectangle.raw } : {}),
    right: rectangle.right || undefined,
    ...(source ? { source } : {}),
    top: rectangle.top || undefined
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

function drawingMlRenderGeometry(
  geometry: OoxmlDrawingMlGeometry | undefined
): DrawingMlRenderGeometry | undefined {
  if (!geometry) {
    return undefined;
  }
  const rendered: DrawingMlRenderGeometry = {
    adjustments: drawingMlRenderGeometryGuides(geometry.adjustments),
    connectionSites: drawingMlRenderGeometryConnectionSites(
      geometry.connectionSites
    ),
    guides: drawingMlRenderGeometryGuides(geometry.guides),
    handles: drawingMlRenderGeometryHandles(geometry.handles),
    paths: geometry.paths?.length
      ? geometry.paths.map(drawingMlRenderPath)
      : undefined,
    preset: geometry.preset || undefined,
    ...(geometry.raw !== undefined ? { raw: geometry.raw } : {}),
    source: drawingMlRenderSource(geometry.source),
    textRectangle: drawingMlRenderGeometryTextRectangle(geometry.textRectangle),
    type: geometry.type || undefined
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

export function drawingMlRenderCustomPaths(
  object: OoxmlDrawingMlObject | undefined
): DrawingMlRenderPath[] | undefined {
  const geometryPaths = drawingMlShapeGeometry(object)?.paths;
  const paths = geometryPaths?.length
    ? geometryPaths
    : object?.customGeometryPaths;
  return paths?.length ? paths.map(drawingMlRenderPath) : undefined;
}

function drawingMlRenderTransform(
  transform: OoxmlDrawingMlTransform | undefined
): DrawingMlRenderTransform | undefined {
  if (!transform) {
    return undefined;
  }
  const rendered: DrawingMlRenderTransform = {
    childExtentCx: transform.childExtentCx || undefined,
    childExtentCy: transform.childExtentCy || undefined,
    childOffsetX: transform.childOffsetX || undefined,
    childOffsetY: transform.childOffsetY || undefined,
    extentCx: transform.extentCx || undefined,
    extentCy: transform.extentCy || undefined,
    flipHorizontal: transform.flipHorizontal || undefined,
    flipVertical: transform.flipVertical || undefined,
    offsetX: transform.offsetX || undefined,
    offsetY: transform.offsetY || undefined,
    ...(transform.raw !== undefined ? { raw: transform.raw } : {}),
    rotation: transform.rotation || undefined,
    source: drawingMlRenderSource(transform.source)
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

function drawingMlRenderTextBody(
  textBody: OoxmlDrawingMlTextBodyProperties | undefined
): DrawingMlRenderTextBodyProperties | undefined {
  if (!textBody) {
    return undefined;
  }
  const rendered: DrawingMlRenderTextBodyProperties = {
    anchor: textBody.anchor || undefined,
    anchorCenter: textBody.anchorCenter || undefined,
    autofitFontScale: textBody.autofitFontScale || undefined,
    autofitLineSpacingReduction:
      textBody.autofitLineSpacingReduction || undefined,
    autofitType: textBody.autofitType || undefined,
    columnCount: textBody.columnCount || undefined,
    columnSpacing: textBody.columnSpacing || undefined,
    compatibleLineSpacing: textBody.compatibleLineSpacing || undefined,
    forceAntiAlias: textBody.forceAntiAlias || undefined,
    fromWordArt: textBody.fromWordArt || undefined,
    horizontalOverflow: textBody.horizontalOverflow || undefined,
    insetBottom: textBody.insetBottom || undefined,
    insetLeft: textBody.insetLeft || undefined,
    insetRight: textBody.insetRight || undefined,
    insetTop: textBody.insetTop || undefined,
    presetTextWarp: drawingMlRenderNode(textBody.presetTextWarp),
    ...(textBody.raw !== undefined ? { raw: textBody.raw } : {}),
    rotation: textBody.rotation || undefined,
    rtlColumn: textBody.rtlColumn || undefined,
    scene3d: drawingMlRenderNode(textBody.scene3d),
    shape3d: drawingMlRenderNode(textBody.shape3d),
    source: drawingMlRenderSource(textBody.source),
    spacingFirstLastParagraph: textBody.spacingFirstLastParagraph || undefined,
    upright: textBody.upright || undefined,
    vertical: textBody.vertical || undefined,
    verticalOverflow: textBody.verticalOverflow || undefined,
    wrap: textBody.wrap || undefined
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

function drawingMlRenderOuterShadowEffect(
  effect: OoxmlDrawingMlOuterShadowEffect | undefined
): DrawingMlRenderOuterShadowEffect | undefined {
  if (!effect) {
    return undefined;
  }
  const rendered: DrawingMlRenderOuterShadowEffect = {
    alignment: effect.alignment || undefined,
    blurRadius: effect.blurRadius || undefined,
    color: drawingMlRenderColor(effect.color),
    direction: effect.direction || undefined,
    distance: effect.distance || undefined,
    rotateWithShape: effect.rotateWithShape || undefined,
    scaleX: effect.scaleX || undefined,
    scaleY: effect.scaleY || undefined,
    skewX: effect.skewX || undefined,
    skewY: effect.skewY || undefined,
    source: drawingMlRenderSource(effect.source),
    type: effect.type || undefined
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

function drawingMlRenderGlowEffect(
  effect: OoxmlDrawingMlGlowEffect | undefined
): DrawingMlRenderGlowEffect | undefined {
  if (!effect) {
    return undefined;
  }
  const rendered: DrawingMlRenderGlowEffect = {
    color: drawingMlRenderColor(effect.color),
    radius: effect.radius || undefined,
    source: drawingMlRenderSource(effect.source),
    type: effect.type || undefined
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

function drawingMlRenderSoftEdgeEffect(
  effect: OoxmlDrawingMlSoftEdgeEffect | undefined
): DrawingMlRenderSoftEdgeEffect | undefined {
  if (!effect) {
    return undefined;
  }
  const rendered: DrawingMlRenderSoftEdgeEffect = {
    radius: effect.radius || undefined,
    source: drawingMlRenderSource(effect.source),
    type: effect.type || undefined
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

function drawingMlRenderReflectionEffect(
  effect: OoxmlDrawingMlReflectionEffect | undefined
): DrawingMlRenderReflectionEffect | undefined {
  if (!effect) {
    return undefined;
  }
  const rendered: DrawingMlRenderReflectionEffect = {
    alignment: effect.alignment || undefined,
    blurRadius: effect.blurRadius || undefined,
    color: drawingMlRenderColor(effect.color),
    direction: effect.direction || undefined,
    distance: effect.distance || undefined,
    endAlpha: effect.endAlpha || undefined,
    endPosition: effect.endPosition || undefined,
    fadeDirection: effect.fadeDirection || undefined,
    rotateWithShape: effect.rotateWithShape || undefined,
    scaleX: effect.scaleX || undefined,
    scaleY: effect.scaleY || undefined,
    skewX: effect.skewX || undefined,
    skewY: effect.skewY || undefined,
    source: drawingMlRenderSource(effect.source),
    startAlpha: effect.startAlpha || undefined,
    startPosition: effect.startPosition || undefined,
    type: effect.type || undefined
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

function drawingMlRenderBlurEffect(
  effect: OoxmlDrawingMlBlurEffect | undefined
): DrawingMlRenderBlurEffect | undefined {
  if (!effect) {
    return undefined;
  }
  const rendered: DrawingMlRenderBlurEffect = {
    grow: effect.grow || undefined,
    radius: effect.radius || undefined,
    source: drawingMlRenderSource(effect.source),
    type: effect.type || undefined
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

function drawingMlRenderEffectProperties(
  properties: OoxmlDrawingMlEffectProperties | undefined
): DrawingMlRenderEffectProperties | undefined {
  if (!properties) {
    return undefined;
  }
  const rendered: DrawingMlRenderEffectProperties = {
    blur: drawingMlRenderBlurEffect(properties.blur),
    glow: drawingMlRenderGlowEffect(properties.glow),
    innerShadow: drawingMlRenderOuterShadowEffect(properties.innerShadow),
    outerShadow: drawingMlRenderOuterShadowEffect(properties.outerShadow),
    reflection: drawingMlRenderReflectionEffect(properties.reflection),
    softEdge: drawingMlRenderSoftEdgeEffect(properties.softEdge)
  };
  return Object.values(rendered).some(Boolean) ? rendered : undefined;
}

export interface DrawingMlTheme {
  themeColorScheme?: OoxmlDrawingMlThemeColorScheme;
  themeFormatScheme?: OoxmlDrawingMlThemeFormatScheme;
}

/** The drawing code takes rgb only, so the colours of the theme are looked up here. */
function withThemeColors<T>(
  value: T,
  scheme: OoxmlDrawingMlThemeColorScheme | undefined
): T {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => withThemeColors(item, scheme)) as T;
  }
  const color = value as OoxmlDrawingMlColor;
  return color.scheme
    ? { ...value, rgb: drawingMlResolvedColorRgb(color, scheme) ?? color.rgb }
    : (Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          withThemeColors(item, scheme)
        ])
      ) as T);
}

export function drawingMlRenderMetadata(
  object: OoxmlDrawingMlObject | undefined,
  theme?: DrawingMlTheme,
  parent?: OoxmlDrawingMlObject
): DrawingMlRenderMetadata | undefined {
  const scheme = theme?.themeFormatScheme;
  const shapeProperties = drawingMlShapeProperties(object);
  if (!shapeProperties) {
    return undefined;
  }

  const effects = drawingMlFlattenEffectNodes(
    shapeProperties.effects ?? []
  ).flatMap((effect) => {
    const rendered = drawingMlRenderNode(effect);
    return rendered ? [rendered] : [];
  });
  const resolvedEffects = drawingMlResolvedShapeEffects(object, scheme).flatMap(
    (effect) => {
      const rendered = drawingMlRenderNode(effect);
      return rendered ? [rendered] : [];
    }
  );
  const metadata: DrawingMlRenderMetadata = {
    effectProperties: drawingMlRenderEffectProperties(
      drawingMlResolvedEffectProperties(object, scheme)
    ),
    effects: effects.length > 0 ? effects : undefined,
    fill: drawingMlRenderFill(shapeProperties.fill),
    geometry: drawingMlRenderGeometry(shapeProperties.geometry),
    line: drawingMlRenderLine(shapeProperties.line),
    pictureFill: drawingMlRenderFill(shapeProperties.pictureFill),
    ...(shapeProperties.raw !== undefined ? { raw: shapeProperties.raw } : {}),
    resolvedEffects: resolvedEffects.length > 0 ? resolvedEffects : undefined,
    resolvedFill: drawingMlRenderFill(
      drawingMlResolvedShapeFill(object, scheme, parent)
    ),
    resolvedLine: drawingMlRenderLine(
      drawingMlResolvedShapeLine(object, scheme)
    ),
    scene3d: drawingMlRenderNode(shapeProperties.scene3d),
    shape3d: drawingMlRenderNode(shapeProperties.shape3d),
    source: drawingMlRenderSource(shapeProperties.source),
    style: drawingMlRenderNode(shapeProperties.style),
    textBody: drawingMlRenderTextBody(shapeProperties.textBody),
    transform: drawingMlRenderTransform(shapeProperties.transform)
  };
  return Object.values(metadata).some(Boolean)
    ? withThemeColors(metadata, theme?.themeColorScheme)
    : undefined;
}

export function drawingMlObjectWithShapePropertiesTransform(
  object: OoxmlDrawingMlObject
): OoxmlDrawingMlObject {
  const transform = drawingMlShapeTransform(object);
  if (!transform) {
    return object;
  }

  return {
    ...object,
    groupChildExtentCx: firstNonEmptyString(
      object.groupChildExtentCx,
      transform.childExtentCx
    ),
    groupChildExtentCy: firstNonEmptyString(
      object.groupChildExtentCy,
      transform.childExtentCy
    ),
    groupChildOffsetX: firstNonEmptyString(
      object.groupChildOffsetX,
      transform.childOffsetX
    ),
    groupChildOffsetY: firstNonEmptyString(
      object.groupChildOffsetY,
      transform.childOffsetY
    ),
    transformCx: firstNonEmptyString(object.transformCx, transform.extentCx),
    transformCy: firstNonEmptyString(object.transformCy, transform.extentCy),
    transformExtentCx: firstNonEmptyString(
      object.transformExtentCx,
      transform.extentCx
    ),
    transformExtentCy: firstNonEmptyString(
      object.transformExtentCy,
      transform.extentCy
    ),
    transformFlipHorizontal: firstNonEmptyString(
      object.transformFlipHorizontal,
      transform.flipHorizontal
    ),
    transformFlipVertical: firstNonEmptyString(
      object.transformFlipVertical,
      transform.flipVertical
    ),
    transformOffsetX: firstNonEmptyString(
      object.transformOffsetX,
      transform.offsetX
    ),
    transformOffsetY: firstNonEmptyString(
      object.transformOffsetY,
      transform.offsetY
    ),
    transformRotation: firstNonEmptyString(
      object.transformRotation,
      transform.rotation
    ),
    transformX: firstNonEmptyString(object.transformX, transform.offsetX),
    transformY: firstNonEmptyString(object.transformY, transform.offsetY)
  };
}

export type OoxmlHorizontalTextAlign = "center" | "justify" | "left" | "right";

export function ooxmlHorizontalTextAlign(
  value: string | undefined
): OoxmlHorizontalTextAlign | undefined {
  switch (value?.trim()) {
    case "center":
    case "ctr":
      return "center";
    case "end":
    case "r":
    case "right":
      return "right";
    case "l":
    case "left":
    case "start":
      return "left";
    case "both":
    case "dist":
    case "distribute":
    case "highKashida":
    case "just":
    case "justLow":
    case "justify":
    case "lowKashida":
    case "mediumKashida":
    case "thaiDist":
    case "thaiDistribute":
      return "justify";
    default:
      return undefined;
  }
}

export function wordParagraphTextAlign(
  value: string | undefined
): OoxmlHorizontalTextAlign {
  return ooxmlHorizontalTextAlign(value) ?? "left";
}

export function wordParagraphTextAlignLast(
  value: string | undefined
): OoxmlHorizontalTextAlign | undefined {
  switch (value?.trim()) {
    case "distribute":
    case "thaiDistribute":
      return "justify";
    default:
      return undefined;
  }
}

export function drawingMlChildren(
  object: OoxmlDrawingMlObject | undefined
): OoxmlDrawingMlObject[] {
  return Array.isArray(object?.children) ? object.children : [];
}

type DrawingMlAxis = "x" | "y";

function emuNumber(value: string | number | undefined): number | undefined {
  const parsed = numberFromString(value);
  return parsed === undefined || !Number.isFinite(parsed) ? undefined : parsed;
}

export function drawingMlGroupCoordinateScale(
  parent: OoxmlDrawingMlObject,
  axis: DrawingMlAxis
): number {
  const actual =
    axis === "x"
      ? (emuNumber(parent.groupTransformExtentCx) ??
        emuNumber(parent.transformExtentCx) ??
        emuNumber(parent.transformCx) ??
        emuNumber(parent.extentCx))
      : (emuNumber(parent.groupTransformExtentCy) ??
        emuNumber(parent.transformExtentCy) ??
        emuNumber(parent.transformCy) ??
        emuNumber(parent.extentCy));
  const child =
    axis === "x"
      ? (emuNumber(parent.groupChildExtentCx) ?? actual)
      : (emuNumber(parent.groupChildExtentCy) ?? actual);

  return actual !== undefined && child !== undefined && child !== 0
    ? actual / child
    : 1;
}

export function drawingMlMappedChildOffsetEmu(
  parent: OoxmlDrawingMlObject,
  child: OoxmlDrawingMlObject,
  axis: DrawingMlAxis
): number | undefined {
  const rawOffset =
    axis === "x"
      ? (emuNumber(child.transformOffsetX) ?? emuNumber(child.transformX))
      : (emuNumber(child.transformOffsetY) ?? emuNumber(child.transformY));
  if (rawOffset === undefined) {
    return undefined;
  }

  const groupOffset =
    axis === "x"
      ? (emuNumber(parent.groupTransformOffsetX) ??
        emuNumber(parent.transformOffsetX) ??
        emuNumber(parent.transformX))
      : (emuNumber(parent.groupTransformOffsetY) ??
        emuNumber(parent.transformOffsetY) ??
        emuNumber(parent.transformY));
  const groupChildOffset =
    axis === "x"
      ? emuNumber(parent.groupChildOffsetX)
      : emuNumber(parent.groupChildOffsetY);

  return (
    (groupOffset ?? 0) +
    (rawOffset - (groupChildOffset ?? 0)) *
      drawingMlGroupCoordinateScale(parent, axis)
  );
}

export function drawingMlMappedChildExtentEmu(
  parent: OoxmlDrawingMlObject,
  child: OoxmlDrawingMlObject,
  axis: DrawingMlAxis
): number | undefined {
  const rawExtent =
    axis === "x"
      ? (emuNumber(child.transformExtentCx) ?? emuNumber(child.transformCx))
      : (emuNumber(child.transformExtentCy) ?? emuNumber(child.transformCy));
  return rawExtent === undefined
    ? undefined
    : rawExtent * drawingMlGroupCoordinateScale(parent, axis);
}
