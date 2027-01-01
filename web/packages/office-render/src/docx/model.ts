export interface DocxRenderDocument {
  blocks: DocxRenderBlock[];
  comments?: DocxRenderComment[];
  fontDefinitions?: DocxRenderFontDefinition[];
  kind: "docx-render-document";
  latentStyles?: DocxRenderLatentStyles;
  notes?: DocxRenderNote[];
  numberingDefinitions?: DocxRenderNumberingDefinition[];
  page: DocxRenderPage;
  settingsSummary?: DocxRenderSettingsSummary;
  styleDefaults?: DocxRenderStyleDefaults;
  styleDefinitions?: DocxRenderStyleDefinition[];
  title?: string;
}

export interface DocxRenderSourceRef {
  nodePath?: string;
  packagePath?: string;
  relationshipId?: string;
}

export interface DocxRenderDrawingPoint {
  x?: string;
  y?: string;
}

export interface DocxRenderDrawingPathCommand {
  command?: string;
  heightRadius?: string;
  points?: DocxRenderDrawingPoint[];
  startAngle?: string;
  swingAngle?: string;
  widthRadius?: string;
}

export interface DocxRenderDrawingPath {
  commands?: DocxRenderDrawingPathCommand[];
  extrusionOk?: string;
  fill?: string;
  height?: string;
  stroke?: string;
  width?: string;
}

export interface DocxRenderDrawingMetadata {
  anchorAllowOverlap?: string;
  anchorBehindDoc?: string;
  anchorLayoutInCell?: string;
  anchorLocked?: string;
  anchorRelativeHeight?: string;
  anchorSimplePosition?: string;
  blipCompressionState?: string;
  blipEmbed?: string;
  blipLink?: string;
  chartContentType?: string;
  chartRelationshipId?: string;
  chartRelationshipType?: string;
  chartResolvedTarget?: string;
  chartTarget?: string;
  chartTargetMode?: string;
  cropBottom?: string;
  cropLeft?: string;
  cropRight?: string;
  cropTop?: string;
  customGeometryPaths?: DocxRenderDrawingPath[];
  drawingMl?: DocxRenderDrawingMlMetadata;
  description?: string;
  distanceBottom?: string;
  distanceLeft?: string;
  distanceRight?: string;
  distanceTop?: string;
  docPropertyId?: string;
  drawingKind?: string;
  effectBottom?: string;
  effectLeft?: string;
  effectRight?: string;
  effectTop?: string;
  extentCx?: string;
  extentCy?: string;
  fillColorAlpha?: string;
  fillColorLuminanceModulation?: string;
  fillColorLuminanceOffset?: string;
  fillColorPreset?: string;
  fillColorRgb?: string;
  fillColorScheme?: string;
  fillColorShade?: string;
  fillColorSystem?: string;
  fillColorSystemLast?: string;
  fillColorTint?: string;
  fillImageSrc?: string;
  fillType?: string;
  groupChildExtentCx?: string;
  groupChildExtentCy?: string;
  groupChildOffsetX?: string;
  groupChildOffsetY?: string;
  groupTransformExtentCx?: string;
  groupTransformExtentCy?: string;
  groupTransformOffsetX?: string;
  groupTransformOffsetY?: string;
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
  oleContentType?: string;
  oleProgId?: string;
  oleRelationshipId?: string;
  oleRelationshipType?: string;
  oleResolvedTarget?: string;
  oleTarget?: string;
  oleTargetMode?: string;
  positionHorizontalAlign?: string;
  positionHorizontalOffset?: string;
  positionHorizontalRelative?: string;
  positionHorizontal?: string;
  positionVerticalAlign?: string;
  positionVerticalOffset?: string;
  positionVerticalRelative?: string;
  positionVertical?: string;
  presetGeometry?: string;
  properties?: unknown;
  raw?: unknown;
  relationshipIds?: string[];
  shadowAlignment?: string;
  shadowBlurRadius?: string;
  shadowColorAlpha?: string;
  shadowColorLuminanceModulation?: string;
  shadowColorLuminanceOffset?: string;
  shadowColorPreset?: string;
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
  shapeAlt?: string;
  shapeId?: string;
  shapeStyle?: string;
  shapeType?: string;
  simplePositionX?: string;
  simplePositionY?: string;
  source?: DocxRenderSourceRef;
  textboxBold?: string;
  textboxFontSize?: string;
  textboxIndentLeft?: string;
  textboxIndentRight?: string;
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
  transformExtentCx?: string;
  transformExtentCy?: string;
  transformFlipHorizontal?: string;
  transformFlipVertical?: string;
  transformOffsetX?: string;
  transformOffsetY?: string;
  transformRotation?: string;
  wrapDistanceBottom?: string;
  wrapDistanceLeft?: string;
  wrapDistanceRight?: string;
  wrapDistanceTop?: string;
  wrapText?: string;
  wrapType?: string;
}

export interface DocxRenderDrawingMlMetadata {
  effectProperties?: DocxRenderDrawingMlEffectProperties;
  effects?: DocxRenderDrawingMlNode[];
  fill?: DocxRenderDrawingMlFill;
  geometry?: DocxRenderDrawingMlGeometry;
  line?: DocxRenderDrawingMlLine;
  pictureFill?: DocxRenderDrawingMlFill;
  raw?: unknown;
  resolvedEffects?: DocxRenderDrawingMlNode[];
  resolvedFill?: DocxRenderDrawingMlFill;
  resolvedLine?: DocxRenderDrawingMlLine;
  scene3d?: DocxRenderDrawingMlNode;
  shape3d?: DocxRenderDrawingMlNode;
  source?: DocxRenderSourceRef;
  style?: DocxRenderDrawingMlNode;
  textBody?: DocxRenderDrawingMlTextBodyProperties;
  transform?: DocxRenderDrawingMlTransform;
}

export interface DocxRenderDrawingMlEffectProperties {
  blur?: DocxRenderDrawingMlBlurEffect;
  glow?: DocxRenderDrawingMlGlowEffect;
  innerShadow?: DocxRenderDrawingMlShadowEffect;
  outerShadow?: DocxRenderDrawingMlShadowEffect;
  reflection?: DocxRenderDrawingMlReflectionEffect;
  softEdge?: DocxRenderDrawingMlSoftEdgeEffect;
}

export interface DocxRenderDrawingMlShadowEffect {
  alignment?: string;
  blurRadius?: string;
  color?: DocxRenderDrawingMlColor;
  direction?: string;
  distance?: string;
  rotateWithShape?: string;
  scaleX?: string;
  scaleY?: string;
  skewX?: string;
  skewY?: string;
  source?: DocxRenderSourceRef;
  type?: string;
}

export interface DocxRenderDrawingMlGlowEffect {
  color?: DocxRenderDrawingMlColor;
  radius?: string;
  source?: DocxRenderSourceRef;
  type?: string;
}

export interface DocxRenderDrawingMlSoftEdgeEffect {
  radius?: string;
  source?: DocxRenderSourceRef;
  type?: string;
}

export interface DocxRenderDrawingMlReflectionEffect {
  alignment?: string;
  blurRadius?: string;
  color?: DocxRenderDrawingMlColor;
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
  source?: DocxRenderSourceRef;
  startAlpha?: string;
  startPosition?: string;
  type?: string;
}

export interface DocxRenderDrawingMlBlurEffect {
  grow?: string;
  radius?: string;
  source?: DocxRenderSourceRef;
  type?: string;
}

export interface DocxRenderDrawingMlNode {
  attributes?: DocxRenderDrawingMlAttribute[];
  children?: DocxRenderDrawingMlNode[];
  color?: DocxRenderDrawingMlColor;
  colors?: DocxRenderDrawingMlColor[];
  raw?: unknown;
  source?: DocxRenderSourceRef;
  type?: string;
}

export interface DocxRenderDrawingMlAttribute {
  name?: string;
  value?: string;
}

export interface DocxRenderDrawingMlColor {
  attributes?: DocxRenderDrawingMlAttribute[];
  preset?: string;
  raw?: unknown;
  rgb?: string;
  scheme?: string;
  source?: DocxRenderSourceRef;
  system?: string;
  systemLast?: string;
  transforms?: DocxRenderDrawingMlAttribute[];
  type?: string;
  value?: string;
}

export interface DocxRenderDrawingMlGradientStop {
  color?: DocxRenderDrawingMlColor;
  position?: string;
  raw?: unknown;
  source?: DocxRenderSourceRef;
}

export interface DocxRenderDrawingMlBlipFill {
  compressionState?: string;
  embedRelationshipId?: string;
  effects?: DocxRenderDrawingMlNode[];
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
  source?: DocxRenderSourceRef;
  stretch?: string;
  tile?: string;
  tileAlignment?: string;
  tileFlip?: string;
  tileOffsetX?: string;
  tileOffsetY?: string;
  tileScaleX?: string;
  tileScaleY?: string;
}

export interface DocxRenderDrawingMlFill {
  blip?: DocxRenderDrawingMlBlipFill;
  color?: DocxRenderDrawingMlColor;
  gradientAngle?: string;
  gradientFillRectangleBottom?: string;
  gradientFillRectangleLeft?: string;
  gradientFillRectangleRight?: string;
  gradientFillRectangleTop?: string;
  gradientFlip?: string;
  gradientPath?: string;
  gradientScaled?: string;
  gradientStops?: DocxRenderDrawingMlGradientStop[];
  gradientTileRectangleBottom?: string;
  gradientTileRectangleLeft?: string;
  gradientTileRectangleRight?: string;
  gradientTileRectangleTop?: string;
  patternBackgroundColor?: DocxRenderDrawingMlColor;
  patternForegroundColor?: DocxRenderDrawingMlColor;
  patternPreset?: string;
  raw?: unknown;
  rotateWithShape?: string;
  source?: DocxRenderSourceRef;
  type?: string;
}

export interface DocxRenderDrawingMlLineDashStop {
  dash?: string;
  raw?: unknown;
  source?: DocxRenderSourceRef;
  space?: string;
}

export interface DocxRenderDrawingMlLineEnd {
  length?: string;
  raw?: unknown;
  source?: DocxRenderSourceRef;
  type?: string;
  width?: string;
}

export interface DocxRenderDrawingMlLine {
  alignment?: string;
  cap?: string;
  compound?: string;
  customDash?: DocxRenderDrawingMlLineDashStop[];
  fill?: DocxRenderDrawingMlFill;
  headEnd?: DocxRenderDrawingMlLineEnd;
  joinMiterLimit?: string;
  joinType?: string;
  presetDash?: string;
  raw?: unknown;
  source?: DocxRenderSourceRef;
  tailEnd?: DocxRenderDrawingMlLineEnd;
  width?: string;
}

export interface DocxRenderDrawingMlGeometryGuide {
  formula?: string;
  name?: string;
  raw?: unknown;
  source?: DocxRenderSourceRef;
}

export interface DocxRenderDrawingMlGeometryHandle {
  attributes?: DocxRenderDrawingMlAttribute[];
  raw?: unknown;
  source?: DocxRenderSourceRef;
  type?: string;
}

export interface DocxRenderDrawingMlGeometryConnectionSite {
  angle?: string;
  raw?: unknown;
  source?: DocxRenderSourceRef;
  x?: string;
  y?: string;
}

export interface DocxRenderDrawingMlGeometryTextRectangle {
  bottom?: string;
  left?: string;
  raw?: unknown;
  right?: string;
  source?: DocxRenderSourceRef;
  top?: string;
}

export interface DocxRenderDrawingMlGeometry {
  adjustments?: DocxRenderDrawingMlGeometryGuide[];
  connectionSites?: DocxRenderDrawingMlGeometryConnectionSite[];
  guides?: DocxRenderDrawingMlGeometryGuide[];
  handles?: DocxRenderDrawingMlGeometryHandle[];
  paths?: DocxRenderDrawingPath[];
  preset?: string;
  raw?: unknown;
  source?: DocxRenderSourceRef;
  textRectangle?: DocxRenderDrawingMlGeometryTextRectangle;
  type?: string;
}

export interface DocxRenderDrawingMlTransform {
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
  source?: DocxRenderSourceRef;
}

export interface DocxRenderDrawingMlTextBodyProperties {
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
  presetTextWarp?: DocxRenderDrawingMlNode;
  raw?: unknown;
  rotation?: string;
  rtlColumn?: string;
  scene3d?: DocxRenderDrawingMlNode;
  shape3d?: DocxRenderDrawingMlNode;
  source?: DocxRenderSourceRef;
  spacingFirstLastParagraph?: string;
  upright?: string;
  vertical?: string;
  verticalOverflow?: string;
  wrap?: string;
}

export interface DocxRenderStyleDefaults {
  hasParagraphProperties?: boolean;
  hasRunProperties?: boolean;
  source?: DocxRenderSourceRef;
}

export interface DocxRenderLatentStyles {
  count?: string;
  defaultLockedState?: string;
  defaultQFormat?: string;
  defaultSemiHidden?: string;
  defaultUiPriority?: string;
  defaultUnhideWhenUsed?: string;
  source?: DocxRenderSourceRef;
}

export interface DocxRenderDocumentVariable {
  name?: string;
  source?: DocxRenderSourceRef;
  value?: string;
}

export interface DocxRenderFontDefinition {
  alternateName?: string;
  charset?: string;
  family?: string;
  name?: string;
  panose?: string;
  pitch?: string;
  signatureUsb0?: string;
  signatureUsb1?: string;
  signatureUsb2?: string;
  signatureUsb3?: string;
  source?: DocxRenderSourceRef;
}

export interface DocxRenderNumberingLevel {
  fontAscii?: string;
  fontCs?: string;
  fontEastAsia?: string;
  fontHAnsi?: string;
  format?: string;
  indentFirstLine?: string;
  indentFirstLineChars?: string;
  indentHanging?: string;
  indentHangingChars?: string;
  indentLeft?: string;
  indentLeftChars?: string;
  indentRight?: string;
  indentRightChars?: string;
  isLegal?: string;
  justification?: string;
  level?: string;
  levelRestart?: string;
  runBold?: string;
  runColor?: string;
  runThemeColor?: string;
  runThemeShade?: string;
  runThemeTint?: string;
  runItalic?: string;
  runPosition?: string;
  runSize?: string;
  source?: DocxRenderSourceRef;
  start?: string;
  suffix?: string;
  pStyle?: string;
  text?: string;
}

export interface DocxRenderNumberingDefinition {
  abstractNumberingId?: string;
  levelOverrides?: DocxRenderNumberingLevel[];
  levels?: DocxRenderNumberingLevel[];
  numberingId?: string;
  numStyleLink?: string;
  source?: DocxRenderSourceRef;
  styleLink?: string;
}

export interface DocxRenderSettingsSummary {
  attachedTemplateRelationshipId?: string;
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
  compatibilityMode?: string;
  defaultTabStop?: string;
  documentBackgroundColor?: string;
  documentVariables?: DocxRenderDocumentVariable[];
  evenAndOddHeaders?: string;
  gutterAtTop?: string;
  mirrorMargins?: string;
  proofStateGrammar?: string;
  proofStateSpelling?: string;
  source?: DocxRenderSourceRef;
  themeFontLanguage?: string;
  themeFontLanguageBidi?: string;
  themeFontLanguageEastAsia?: string;
  trackRevisions?: string;
  updateFields?: string;
  zoomPercent?: string;
}

export interface DocxRenderTableStyleRegion {
  paragraphAlignment?: string;
  paragraphProperties?: Record<string, unknown> | null;
  runBold?: string;
  runColor?: string;
  runItalic?: string;
  runProperties?: Record<string, unknown> | null;
  source?: DocxRenderSourceRef;
  tableCellProperties?: Record<string, unknown> | null;
  tableRowProperties?: Record<string, unknown> | null;
  tableCellShadingFill?: string;
  tableCellVerticalAlign?: string;
  tableShadingFill?: string;
  type?: string;
}

export interface DocxRenderStyleDefinition {
  aliases?: string;
  autoRedefine?: string;
  basedOn?: string;
  customStyle?: string;
  default?: string;
  hidden?: string;
  link?: string;
  locked?: string;
  name?: string;
  next?: string;
  personal?: string;
  personalCompose?: string;
  personalReply?: string;
  qFormat?: string;
  semiHidden?: string;
  source?: DocxRenderSourceRef;
  styleId?: string;
  tabStops?: DocxRenderParagraphTabStop[];
  tableProperties?: Record<string, unknown> | null;
  tableStyleRegions?: DocxRenderTableStyleRegion[];
  type?: string;
  uiPriority?: string;
  unhideWhenUsed?: string;
}

export interface DocxRenderPage {
  backgroundColor?: string;
  footerDistancePx: number;
  gutterPx?: number;
  headerDistancePx: number;
  heightPx: number;
  marginBottomPx: number;
  marginLeftPx: number;
  marginRightPx: number;
  marginTopPx: number;
  widthPx: number;
}

export type DocxRenderFlowBlock =
  | DocxRenderParagraph
  | DocxRenderParagraphFrameBlock
  | DocxRenderTable
  | DocxRenderAltChunkBlock
  | DocxRenderContentControlBlock
  | DocxRenderCustomXmlBlock;

export type DocxRenderBlock = DocxRenderFlowBlock | DocxRenderSection;

export type DocxRenderPageReason =
  | "document-flow"
  | "explicit-page-break"
  | "section-break";

export interface DocxRenderSection {
  blocks: DocxRenderFlowBlock[];
  effectiveStoryReferences?: DocxRenderSectionStoryReference[];
  floatingObjects?: DocxRenderFloatingObject[];
  footer?: DocxRenderStory;
  header?: DocxRenderStory;
  id: string;
  page: DocxRenderPage;
  pageReason?: DocxRenderPageReason;
  storyPolicy?: DocxRenderSectionStoryPolicy;
  storyReferences?: DocxRenderSectionStoryReference[];
  style: DocxRenderSectionStyle;
  type: "section";
}

export interface DocxRenderSectionStoryPolicy {
  evenAndOddHeaders?: boolean;
  pageIndexInDocument: number;
  pageIndexInSection: number;
  selectedFooterStoryType?: string;
  selectedHeaderStoryType?: string;
  titlePage?: boolean;
}

export interface DocxRenderSectionStoryReference {
  inherited?: boolean;
  inheritedFromSectionIndex?: number;
  referenceKind: "footer" | "header" | string;
  relationshipId?: string;
  source?: {
    nodePath?: string;
    packagePath?: string;
    relationshipId?: string;
  };
  storyType?: "default" | "even" | "first" | string;
}

export interface DocxRenderFloatingObject {
  alt?: string;
  heightPx?: number;
  id: string;
  kind: "image" | "object" | "shape" | "textBox";
  metadata?: DocxRenderDrawingMetadata;
  position?: DocxRenderFloatingObjectPosition;
  src?: string;
  text?: string;
  textParagraphs?: DocxRenderTextBoxParagraph[];
  title?: string;
  widthPx?: number;
}

export interface DocxRenderTextBoxParagraph {
  inlines: DocxRenderTextBoxInline[];
  list?: DocxRenderListMarker;
  properties?: unknown;
  raw?: unknown;
  source?: DocxRenderSourceRef;
  style: DocxRenderParagraphStyle;
}

export interface DocxRenderTextBoxInline {
  properties?: unknown;
  raw?: unknown;
  source?: DocxRenderSourceRef;
  style: DocxRenderTextStyle;
  text: string;
  type: "text";
}

export interface DocxRenderFloatingObjectPosition {
  allowOverlap?: boolean;
  behindDocument?: boolean;
  distanceBottomPx?: number;
  distanceLeftPx?: number;
  distanceRightPx?: number;
  distanceTopPx?: number;
  horizontalAlign?: string;
  horizontalOffsetPx?: number;
  horizontalRelative?: string;
  layoutInCell?: boolean;
  locked?: boolean;
  relativeHeight?: number;
  simplePositionXPx?: number;
  simplePositionYPx?: number;
  verticalAlign?: string;
  verticalOffsetPx?: number;
  verticalRelative?: string;
  wrapText?: string;
  wrapType?: string;
}

export interface DocxRenderStory {
  blocks: DocxRenderFlowBlock[];
  floatingObjects?: DocxRenderFloatingObject[];
  partPath?: string;
  relationshipId?: string;
  source?: {
    nodePath?: string;
    packagePath?: string;
    relationshipId?: string;
  };
  type: "footer" | "header";
}

export interface DocxRenderComment {
  author?: string;
  blocks: DocxRenderFlowBlock[];
  id: string;
  partPath?: string;
  text?: string;
}

export interface DocxRenderNote {
  blocks: DocxRenderFlowBlock[];
  id: string;
  noteType: "endnote" | "footnote" | string;
  partPath?: string;
  text?: string;
}

export interface DocxRenderSectionStyle {
  columnCount?: number;
  columnDefinitions?: DocxRenderSectionColumnDefinition[];
  columnGapPx?: number;
  breakAfter?: "page";
  columnsEqualWidth?: string;
  columnsSeparator?: string;
  docGridCharSpace?: string;
  docGridLinePitch?: string;
  docGridType?: string;
  lineNumberCountBy?: string;
  lineNumberDistance?: string;
  lineNumberRestart?: string;
  lineNumberStart?: string;
  pageBorderBottomColor?: string;
  pageBorderBottomFrame?: string;
  pageBorderBottomShadow?: string;
  pageBorderBottomSize?: string;
  pageBorderBottomSpace?: string;
  pageBorderBottomStyle?: string;
  pageBorderBottomThemeColor?: string;
  pageBorderBottomThemeShade?: string;
  pageBorderBottomThemeTint?: string;
  pageBorderDisplay?: string;
  pageBorderLeftColor?: string;
  pageBorderLeftFrame?: string;
  pageBorderLeftShadow?: string;
  pageBorderLeftSize?: string;
  pageBorderLeftSpace?: string;
  pageBorderLeftStyle?: string;
  pageBorderLeftThemeColor?: string;
  pageBorderLeftThemeShade?: string;
  pageBorderLeftThemeTint?: string;
  pageBorderOffsetFrom?: string;
  pageBorderRightColor?: string;
  pageBorderRightFrame?: string;
  pageBorderRightShadow?: string;
  pageBorderRightSize?: string;
  pageBorderRightSpace?: string;
  pageBorderRightStyle?: string;
  pageBorderRightThemeColor?: string;
  pageBorderRightThemeShade?: string;
  pageBorderRightThemeTint?: string;
  pageBorderTopColor?: string;
  pageBorderTopFrame?: string;
  pageBorderTopShadow?: string;
  pageBorderTopSize?: string;
  pageBorderTopSpace?: string;
  pageBorderTopStyle?: string;
  pageBorderTopThemeColor?: string;
  pageBorderTopThemeShade?: string;
  pageBorderTopThemeTint?: string;
  pageBorderZOrder?: string;
  pageNumberChapterSeparator?: string;
  pageNumberChapterStyle?: string;
  pageNumberFormat?: string;
  pageNumberStart?: string;
  paperSourceFirst?: string;
  paperSourceOther?: string;
  sectionBidi?: string;
  sectionFormProtection?: string;
  sectionRtlGutter?: string;
  sectionType?: string;
  textDirection?: string;
  verticalAlignment?: string;
}

export interface DocxRenderSectionColumnDefinition {
  space?: string;
  spacePx?: number;
  width?: string;
  widthPx?: number;
}

export interface DocxRenderParagraph {
  id: string;
  inlines: DocxRenderInline[];
  list?: DocxRenderListMarker;
  source?: DocxRenderSourceRef;
  style: DocxRenderParagraphStyle;
  type: "paragraph";
}

export interface DocxRenderParagraphFrameBlock {
  blocks: DocxRenderParagraph[];
  frame: DocxRenderParagraphFrame;
  id: string;
  source?: DocxRenderSourceRef;
  type: "paragraphFrame";
}

export interface DocxRenderAltChunkBlock {
  contentType?: string;
  id: string;
  relationshipId?: string;
  relationshipType?: string;
  resolvedTarget?: string;
  source?: DocxRenderSourceRef;
  target?: string;
  targetMode?: string;
  type: "altChunk";
}

export interface DocxRenderContentControlMetadata {
  alias?: string;
  checkboxChecked?: boolean;
  checkboxDefault?: boolean;
  controlKind?: string;
  dataBindingCustomXmlPartPath?: string;
  dataBindingPrefixMappings?: string;
  dataBindingStoreItemId?: string;
  dataBindingValue?: string;
  dataBindingXpath?: string;
  dateCalendar?: string;
  dateFormat?: string;
  dateFullDate?: string;
  dateLid?: string;
  dateStoreMappedDataAs?: string;
  id?: string;
  listItems?: DocxRenderContentControlListItem[];
  listLastValue?: string;
  lock?: string;
  placeholderDocPart?: string;
  tag?: string;
  textMultiLine?: boolean;
}

export interface DocxRenderContentControlListItem {
  displayText?: string;
  value?: string;
}

export interface DocxRenderContentControlBlock {
  blocks: DocxRenderFlowBlock[];
  id: string;
  metadata: DocxRenderContentControlMetadata;
  source?: DocxRenderSourceRef;
  type: "contentControl";
}

export interface DocxRenderCustomXmlAttribute {
  name?: string;
  uri?: string;
  value?: string;
}

export interface DocxRenderCustomXmlMetadata {
  attributes?: DocxRenderCustomXmlAttribute[];
  element?: string;
  uri?: string;
}

export interface DocxRenderCustomXmlBlock {
  blocks: DocxRenderFlowBlock[];
  id: string;
  metadata: DocxRenderCustomXmlMetadata;
  source?: DocxRenderSourceRef;
  type: "customXml";
}

export interface DocxRenderListMarker {
  label: string;
  level: number;
  markerWidthPx?: number;
  numberingBaselineShiftPx?: number;
  numberingColor?: string;
  numberingFormat?: string;
  numberingFontFamily?: string;
  numberingFontSizePx?: number;
  numberingIsBold?: boolean;
  numberingIsItalic?: boolean;
  numberingId?: string;
  numberingIsLegal?: string;
  numberingJustification?: string;
  numberingLabel?: string;
  numberingLevel?: string;
  numberingStart?: string;
  numberingSuffix?: string;
  numberingText?: string;
  numberingValue?: string;
}

export interface DocxRenderParagraphTabStop {
  alignment?:
    | "bar"
    | "center"
    | "clear"
    | "decimal"
    | "left"
    | "num"
    | "right"
    | string;
  leader?: string;
  position?: string;
  positionPx?: number;
}

export interface DocxRenderParagraphStyle {
  backgroundColor?: string;
  borderBottom?: string;
  borderLeft?: string;
  borderRight?: string;
  borderTop?: string;
  avoidBreakInside?: boolean;
  breakBefore?: "column";
  contextualSpacing?: boolean;
  frame?: DocxRenderParagraphFrame;
  fontFamily?: string;
  keepWithNext?: boolean;
  lineHeight?: number | string;
  lineHeightRule?: "atLeast" | "auto" | "exact";
  fontSizePx?: number;
  marginBottomPx?: number;
  marginTopPx?: number;
  outlineLevel?: number;
  pageBreakBefore?: boolean;
  paddingBottomPx?: number;
  paddingLeftPx?: number;
  paddingRightPx?: number;
  paddingTopPx?: number;
  resolvedStyleChain?: string[];
  styleId?: string;
  tabStops?: DocxRenderParagraphTabStop[];
  textAlign?: "center" | "justify" | "left" | "right";
  textAlignLast?: "center" | "justify" | "left" | "right";
  textIndentPx?: number;
}

export interface DocxRenderParagraphFrame {
  anchorLock?: boolean;
  dropCap?: string;
  float?: "left" | "right";
  hAnchor?: string;
  heightPx?: number;
  hRule?: string;
  hSpacePx?: number;
  lines?: number;
  minHeightPx?: number;
  vAnchor?: string;
  vSpacePx?: number;
  widthPx?: number;
  wrap?: string;
  xAlign?: string;
  xPx?: number;
  yAlign?: string;
  yPx?: number;
}

export type DocxRenderInline =
  | DocxRenderText
  | DocxRenderImage
  | DocxRenderBookmark
  | DocxRenderContentControlInline
  | DocxRenderCustomXmlInline
  | DocxRenderField
  | DocxRenderMarkupRange
  | DocxRenderMath
  | DocxRenderRuby
  | DocxRenderRevision
  | DocxRenderSpecialCharacter
  | DocxRenderCommentMarker
  | DocxRenderLineBreak
  | DocxRenderNoteReference
  | DocxRenderPageBreak
  | DocxRenderTab
  | DocxRenderHyperlink;

export interface DocxRenderText {
  style: DocxRenderTextStyle;
  text: string;
  type: "text";
}

export interface DocxRenderImage {
  alt?: string;
  heightPx?: number;
  metadata?: DocxRenderDrawingMetadata;
  src?: string;
  title?: string;
  type: "image";
  widthPx?: number;
}

export interface DocxRenderBookmark {
  id: string;
  type: "bookmark";
}

export interface DocxRenderCommentMarker {
  commentId?: string;
  markerKind?: string;
  type: "commentMarker";
}

export interface DocxRenderContentControlInline {
  children: DocxRenderInline[];
  metadata: DocxRenderContentControlMetadata;
  type: "contentControl";
}

export interface DocxRenderCustomXmlInline {
  children: DocxRenderInline[];
  metadata: DocxRenderCustomXmlMetadata;
  type: "customXml";
}

export interface DocxRenderMarkupRange {
  author?: string;
  columnFirst?: string;
  columnLast?: string;
  date?: string;
  displacedByCustomXml?: string;
  editor?: string;
  editorGroup?: string;
  id?: string;
  markerKind?: string;
  proofErrorType?: string;
  type: "markupRange";
}

export interface DocxRenderSpecialCharacter {
  char?: string;
  font?: string;
  kind?: string;
  type: "specialCharacter";
  visibleText?: string;
}

export interface DocxRenderField {
  dirty?: boolean;
  displayText?: string;
  fieldArguments?: string[];
  fieldId?: string;
  fieldInstruction?: string;
  fieldLock?: boolean;
  fieldResult?: string;
  fieldRole?: string;
  fieldSwitches?: string[];
  fieldType?: string;
  formFieldKind?: string;
  formValue?: string;
  type: "field";
  visibleText?: string;
}

export interface DocxRenderNoteReference {
  noteId?: string;
  noteType: "endnote" | "footnote" | string;
  type: "noteReference";
}

export interface DocxRenderRuby {
  align?: string;
  baseText: string;
  fontEastAsia?: string;
  fontFamily?: string;
  hps?: string;
  hpsBaseText?: string;
  hpsRaise?: string;
  language?: string;
  rubyText: string;
  type: "ruby";
}

export interface DocxRenderRevision {
  author?: string;
  changeType?: string;
  children: DocxRenderInline[];
  date?: string;
  displacedByCustomXml?: string;
  id?: string;
  type: "revision";
}

export interface DocxRenderMath {
  objects?: DocxRenderMathObject[];
  text: string;
  tokens?: DocxRenderMathToken[];
  type: "math";
}

export interface DocxRenderMathObject {
  accentCharacter?: string;
  argument?: string;
  barPosition?: string;
  base?: string;
  borderBoxHideBottom?: string;
  borderBoxHideLeft?: string;
  borderBoxHideRight?: string;
  borderBoxHideTop?: string;
  borderBoxStrikeBottomLeftTopRight?: string;
  borderBoxStrikeHorizontal?: string;
  borderBoxStrikeTopLeftBottomRight?: string;
  borderBoxStrikeVertical?: string;
  boxAlignment?: string;
  boxBreakAlignment?: string;
  boxDifferential?: string;
  boxNoBreak?: string;
  boxOperatorEmulator?: string;
  degree?: string;
  delimiterBegin?: string;
  delimiterEnd?: string;
  delimiterGrow?: string;
  delimiterSeparator?: string;
  delimiterShape?: string;
  denominator?: string;
  equationItems?: string[];
  equationObjectDistribution?: string;
  equationRowSpacing?: string;
  equationRowSpacingRule?: string;
  fractionType?: string;
  functionName?: string;
  groupCharacter?: string;
  groupPosition?: string;
  groupVerticalJustification?: string;
  kind?: string;
  limit?: string;
  limitFunction?: string;
  limitText?: string;
  matrixBaseJustification?: string;
  matrixColumnCount?: string;
  matrixColumnJustifications?: string[];
  matrixRows?: string[][];
  naryGrow?: string;
  narySubscriptHidden?: string;
  narySuperscriptHidden?: string;
  numerator?: string;
  operatorChar?: string;
  phantomShow?: string;
  phantomSmash?: string;
  phantomTransparent?: string;
  phantomZeroAscent?: string;
  phantomZeroDescent?: string;
  phantomZeroWidth?: string;
  radicalDegreeHidden?: string;
  subscript?: string;
  superscript?: string;
  text?: string;
}

export type DocxRenderMathToken =
  | DocxRenderMathTextToken
  | DocxRenderMathSubscriptToken
  | DocxRenderMathSuperscriptToken;

export interface DocxRenderMathTextToken {
  text: string;
  type: "text";
}

export interface DocxRenderMathSubscriptToken {
  base: string;
  script: string;
  type: "subscript";
}

export interface DocxRenderMathSuperscriptToken {
  base: string;
  script: string;
  type: "superscript";
}

export interface DocxRenderLineBreak {
  breakType?: string;
  clear?: "all" | "left" | "none" | "right" | string;
  type: "lineBreak";
}

export interface DocxRenderPageBreak {
  breakKind?: "lastRendered" | string;
  type: "pageBreak";
}

export interface DocxRenderTab {
  alignment?: "center" | "left" | "right" | string;
  leader?: string;
  positional?: boolean;
  relativeTo?: "indent" | "margin" | string;
  type: "tab";
  widthPx?: number;
}

export interface DocxRenderHyperlink {
  children: DocxRenderInline[];
  href: string;
  style: DocxRenderTextStyle;
  type: "hyperlink";
}

export interface DocxRenderTextStyle {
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
  language?: string;
  languageBidi?: string;
  languageEastAsia?: string;
  preserveWhitespace?: boolean;
  resolvedStyleChain?: string[];
  smallCaps?: boolean;
  strike?: boolean;
  strikeStyle?: string;
  styleId?: string;
  underline?: boolean;
  underlineColor?: string;
  underlineStyle?: string;
  verticalAlign?: "subscript" | "superscript";
}

export interface DocxRenderTable {
  columns?: DocxRenderTableColumn[];
  id: string;
  rows: DocxRenderTableRow[];
  source?: DocxRenderSourceRef;
  style: DocxRenderTableStyle;
  type: "table";
}

export interface DocxRenderTableColumn {
  id: string;
  width?: DocxRenderTableWidth;
  widthPx?: number;
}

export interface DocxRenderTableStyle {
  alignment?: "center" | "left" | "right";
  backgroundColor?: string;
  bidiVisual?: string;
  borderBottom?: string;
  borderCollapse?: "collapse" | "separate";
  borderLeft?: string;
  borderRight?: string;
  borderTop?: string;
  caption?: string;
  cellSpacingPx?: number;
  defaultCellMargins?: DocxRenderBoxEdges;
  description?: string;
  effectiveBidiVisual?: string;
  floatingPosition?: DocxRenderTableFloatingPosition;
  layout?: "auto" | "fixed";
  look?: string;
  marginBottomPx?: number;
  marginLeftPx?: number;
  marginTopPx?: number;
  overlap?: string;
  resolvedStyleChain?: string[];
  styleColumnBandSize?: string;
  styleId?: string;
  styleRowBandSize?: string;
  width?: DocxRenderTableWidth;
  widthPx?: number;
}

export interface DocxRenderTableWidth {
  percent?: number;
  px?: number;
  type: "auto" | "dxa" | "nil" | "pct" | string;
  value?: string;
}

export interface DocxRenderBoxEdges {
  bottomPx?: number;
  leftPx?: number;
  rightPx?: number;
  topPx?: number;
}

export interface DocxRenderTableFloatingPosition {
  bottomFromTextPx?: number;
  horizontalAnchor?: string;
  leftFromTextPx?: number;
  rightFromTextPx?: number;
  topFromTextPx?: number;
  verticalAnchor?: string;
  xOffsetPx?: number;
  xSpec?: string;
  yOffsetPx?: number;
  ySpec?: string;
}

export interface DocxRenderTableRow {
  cells: DocxRenderTableCell[];
  id: string;
  style?: DocxRenderTableRowStyle;
}

export interface DocxRenderTableRowStyle {
  avoidBreakInside?: boolean;
  heightPx?: number;
  heightRule?: string;
  isHeader?: boolean;
}

export interface DocxRenderTableCell {
  blocks: DocxRenderBlock[];
  colSpan?: number;
  id: string;
  omittedGrid?: "after" | "before";
  rowSpan?: number;
  style: DocxRenderTableCellStyle;
}

export interface DocxRenderTableCellStyle {
  backgroundColor?: string;
  borderBottom?: string;
  borderLeft?: string;
  borderRight?: string;
  borderTop?: string;
  noWrap?: boolean;
  paddingBottomPx?: number;
  paddingLeftPx?: number;
  paddingRightPx?: number;
  paddingTopPx?: number;
  sourceMargins?: DocxRenderBoxEdges;
  textDirection?: string;
  verticalAlign?: "bottom" | "middle" | "top";
  width?: DocxRenderTableWidth;
  widthPx?: number;
}
