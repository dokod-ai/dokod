import type {
  OoxmlDrawingMlObject,
  OoxmlDrawingMlPath,
  OoxmlDrawingMlShapeProperties,
  OoxmlDrawingMlTextParagraph,
  OoxmlDrawingMlThemeFormatScheme
} from "../shared/drawingml";

export interface OoxmlDocxDocument {
  background?: { color?: string } | null;
  body?: OoxmlDocxBlock[];
  comments?: OoxmlDocxComment[];
  customXmlItems?: OoxmlDocxCustomXmlItem[];
  fontDefinitions?: OoxmlDocxFontDefinition[];
  kind?: string;
  notes?: OoxmlDocxNote[];
  numberingDefinitions?: OoxmlDocxNumberingDefinition[];
  rawParts?: OoxmlRawPart[];
  resources?: OoxmlResourceRef[];
  settingsSummary?: OoxmlDocxSettingsSummary;
  latentStyles?: OoxmlDocxLatentStyles;
  stories?: OoxmlDocxStory[];
  styleDefaults?: OoxmlDocxStyleDefaults;
  styleDefinitions?: OoxmlDocxStyleDefinition[];
  themeFormatScheme?: OoxmlDrawingMlThemeFormatScheme;
}

export interface OoxmlDocxSettingsSummary {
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
  documentVariables?: OoxmlDocxDocumentVariable[];
  evenAndOddHeaders?: string;
  gutterAtTop?: string;
  mirrorMargins?: string;
  proofStateGrammar?: string;
  proofStateSpelling?: string;
  source?: OoxmlSourceRef;
  themeFontLanguage?: string;
  themeFontLanguageBidi?: string;
  themeFontLanguageEastAsia?: string;
  trackRevisions?: string;
  updateFields?: string;
  zoomPercent?: string;
}

export interface OoxmlDocxDocumentVariable {
  name?: string;
  source?: OoxmlSourceRef;
  value?: string;
}

export interface OoxmlDocxFontDefinition {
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
  source?: OoxmlSourceRef;
}

export interface OoxmlDocxNumberingLevel {
  fontAscii?: string;
  fontCs?: string;
  fontEastAsia?: string;
  fontHAnsi?: string;
  format?: string;
  indentFirstLine?: string;
  indentHanging?: string;
  indentLeft?: string;
  isLegal?: string;
  justification?: string;
  level?: string;
  properties?: Record<string, unknown> | null;
  runBold?: string;
  runColor?: string;
  runItalic?: string;
  runPosition?: string;
  runSize?: string;
  source?: OoxmlSourceRef;
  start?: string;
  suffix?: string;
  text?: string;
}

export interface OoxmlDocxNumberingDefinition {
  abstractNumberingId?: string;
  levelOverrides?: OoxmlDocxNumberingLevel[];
  levels?: OoxmlDocxNumberingLevel[];
  numberingId?: string;
  source?: OoxmlSourceRef;
}

export interface OoxmlDocxStyleDefaults {
  paragraphProperties?: Record<string, unknown>;
  runProperties?: Record<string, unknown>;
  source?: OoxmlSourceRef;
}

export interface OoxmlDocxLatentStyles {
  count?: string;
  defaultLockedState?: string;
  defaultQFormat?: string;
  defaultSemiHidden?: string;
  defaultUiPriority?: string;
  defaultUnhideWhenUsed?: string;
  source?: OoxmlSourceRef;
}

export interface OoxmlDocxTableStyleRegion {
  paragraphAlignment?: string;
  paragraphProperties?: Record<string, unknown> | null;
  runBold?: string;
  runColor?: string;
  runItalic?: string;
  runProperties?: Record<string, unknown> | null;
  source?: OoxmlSourceRef;
  tableCellProperties?: Record<string, unknown> | null;
  tableProperties?: Record<string, unknown> | null;
  tableRowProperties?: Record<string, unknown> | null;
  tableCellShadingFill?: string;
  tableCellVerticalAlign?: string;
  tableShadingFill?: string;
  type?: string;
}

export interface OoxmlDocxStyleDefinition {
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
  paragraphProperties?: Record<string, unknown> | null;
  personal?: string;
  personalCompose?: string;
  personalReply?: string;
  qFormat?: string;
  runProperties?: Record<string, unknown> | null;
  semiHidden?: string;
  source?: OoxmlSourceRef;
  styleId?: string;
  tableProperties?: Record<string, unknown> | null;
  tableStyleRegions?: OoxmlDocxTableStyleRegion[];
  type?: string;
  uiPriority?: string;
  unhideWhenUsed?: string;
}

export type OoxmlDocxBlock =
  | OoxmlDocxParagraph
  | OoxmlDocxTable
  | OoxmlDocxBlockContainer
  | OoxmlAltChunkBlock
  | Record<string, unknown>;

export interface OoxmlParagraphTabStop {
  alignment?: string;
  leader?: string;
  position?: string;
}

export interface OoxmlParagraphFrameProperties {
  anchorLock?: string;
  dropCap?: string;
  h?: string;
  hAnchor?: string;
  hRule?: string;
  hSpace?: string;
  lines?: string;
  vAnchor?: string;
  vSpace?: string;
  w?: string;
  wrap?: string;
  x?: string;
  xAlign?: string;
  y?: string;
  yAlign?: string;
}

export interface OoxmlDocxParagraph {
  alignment?: string;
  borderBottomColor?: string;
  borderBottomSize?: string;
  borderBottomStyle?: string;
  borderLeftColor?: string;
  borderLeftSize?: string;
  borderLeftStyle?: string;
  borderRightColor?: string;
  borderRightSize?: string;
  borderRightStyle?: string;
  borderTopColor?: string;
  borderTopSize?: string;
  borderTopStyle?: string;
  effectiveAlignment?: string;
  effectiveBorderBottomColor?: string;
  effectiveBorderBottomSize?: string;
  effectiveBorderBottomStyle?: string;
  effectiveBorderLeftColor?: string;
  effectiveBorderLeftSize?: string;
  effectiveBorderLeftStyle?: string;
  effectiveBorderRightColor?: string;
  effectiveBorderRightSize?: string;
  effectiveBorderRightStyle?: string;
  effectiveBorderTopColor?: string;
  effectiveBorderTopSize?: string;
  effectiveBorderTopStyle?: string;
  effectiveIndentFirstLine?: string;
  effectiveIndentHanging?: string;
  effectiveIndentLeft?: string;
  effectiveIndentRight?: string;
  indentFirstLine?: string;
  indentHanging?: string;
  indentLeft?: string;
  indentRight?: string;
  keepLines?: string;
  keepNext?: string;
  effectiveKeepLines?: string;
  effectiveKeepNext?: string;
  effectivePageBreakBefore?: string;
  effectiveParagraphMarkBold?: string;
  effectiveParagraphMarkFontAscii?: string;
  effectiveParagraphMarkFontComplexScript?: string;
  effectiveParagraphMarkFontEastAsia?: string;
  effectiveParagraphMarkFontHAnsi?: string;
  effectiveParagraphMarkItalic?: string;
  effectiveParagraphMarkSize?: string;
  pageBreakBefore?: string;
  effectiveShadingFill?: string;
  shadingFill?: string;
  effectiveContextualSpacing?: string;
  effectiveSpacingAfter?: string;
  effectiveSpacingAfterAutospacing?: string;
  effectiveSpacingBefore?: string;
  effectiveSpacingBeforeAutospacing?: string;
  effectiveSpacingLine?: string;
  effectiveSpacingLineRule?: string;
  spacingAfter?: string;
  spacingBefore?: string;
  spacingLine?: string;
  spacingLineRule?: string;
  inlines?: OoxmlDocxInline[];
  columnDefinitions?: OoxmlSectionColumnDefinition[];
  columnSpace?: string;
  columns?: string;
  columnsEqualWidth?: string;
  columnsSeparator?: string;
  contextualSpacing?: string;
  marginBottom?: string;
  marginFooter?: string;
  marginGutter?: string;
  marginHeader?: string;
  marginLeft?: string;
  marginRight?: string;
  marginTop?: string;
  numberingFormat?: string;
  numberingFontAscii?: string;
  numberingFontComplexScript?: string;
  numberingFontEastAsia?: string;
  numberingFontHAnsi?: string;
  numberingId?: string;
  numberingIsLegal?: string;
  numberingJustification?: string;
  numberingLabel?: string;
  numberingLevel?: string;
  numberingStart?: string;
  numberingSuffix?: string;
  numberingText?: string;
  numberingValue?: string;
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
  pageHeight?: string;
  pageNumberChapterSeparator?: string;
  pageNumberChapterStyle?: string;
  pageNumberFormat?: string;
  pageNumberStart?: string;
  pageOrientation?: string;
  pageWidth?: string;
  paperSourceFirst?: string;
  paperSourceOther?: string;
  sectionBidi?: string;
  sectionFormProtection?: string;
  sectionReferences?: OoxmlSectionReference[];
  sectionRtlGutter?: string;
  sectionType?: string;
  properties?: Record<string, unknown> | null;
  source?: OoxmlSourceRef;
  resolvedStyleChain?: string[];
  spacingAfterAutospacing?: string;
  spacingBeforeAutospacing?: string;
  styleId?: string;
  tabStops?: OoxmlParagraphTabStop[];
  textDirection?: string;
  titlePage?: string;
  type: "paragraph";
  verticalAlignment?: string;
}

export interface OoxmlSectionColumnDefinition {
  space?: string;
  width?: string;
}

export interface OoxmlSectionReference {
  raw?: string;
  referenceKind?: string;
  relationshipId?: string;
  source?: OoxmlSourceRef;
  type?: string;
}

export interface OoxmlDocxTable {
  effectiveAlignment?: string;
  effectiveBorderBottomColor?: string;
  effectiveBorderBottomSize?: string;
  effectiveBorderBottomStyle?: string;
  effectiveBorderInsideHColor?: string;
  effectiveBorderInsideHSize?: string;
  effectiveBorderInsideHStyle?: string;
  effectiveBorderInsideVColor?: string;
  effectiveBorderInsideVSize?: string;
  effectiveBorderInsideVStyle?: string;
  effectiveIndentWidth?: string;
  effectiveLayoutType?: string;
  effectiveBorderLeftColor?: string;
  effectiveBorderLeftSize?: string;
  effectiveBorderLeftStyle?: string;
  effectiveBorderRightColor?: string;
  effectiveBorderRightSize?: string;
  effectiveBorderRightStyle?: string;
  effectiveBorderTopColor?: string;
  effectiveBorderTopSize?: string;
  effectiveBorderTopStyle?: string;
  effectiveCellMarginBottom?: string;
  effectiveCellMarginLeft?: string;
  effectiveCellMarginRight?: string;
  effectiveCellMarginTop?: string;
  effectiveCellSpacingType?: string;
  effectiveCellSpacingWidth?: string;
  effectiveBidiVisual?: string;
  effectiveShadingFill?: string;
  effectiveWidth?: string;
  effectiveWidthType?: string;
  bidiVisual?: string;
  caption?: string;
  description?: string;
  gridColumns?: string[];
  look?: string;
  lookFirstColumn?: string;
  lookFirstRow?: string;
  lookLastColumn?: string;
  lookLastRow?: string;
  lookNoHBand?: string;
  lookNoVBand?: string;
  overlap?: string;
  positionBottomFromText?: string;
  positionHorizontalAnchor?: string;
  positionLeftFromText?: string;
  positionRightFromText?: string;
  positionTopFromText?: string;
  positionVerticalAnchor?: string;
  positionX?: string;
  positionXSpec?: string;
  positionY?: string;
  positionYSpec?: string;
  rows?: OoxmlDocxTableRow[];
  resolvedStyleChain?: string[];
  source?: OoxmlSourceRef;
  styleColumnBandSize?: string;
  styleId?: string;
  styleRowBandSize?: string;
  type: "table";
}

export interface OoxmlDocxTableRow {
  cells?: OoxmlDocxTableCell[];
  cantSplit?: string;
  height?: string;
  heightRule?: string;
  properties?: Record<string, unknown> | null;
  source?: OoxmlSourceRef;
  tableHeader?: string;
  tablePropertiesException?: Record<string, unknown>;
  type?: "tableRow";
}

export interface OoxmlDocxTableCell {
  blocks?: OoxmlDocxBlock[];
  effectiveBorderBottomColor?: string;
  effectiveBorderBottomSize?: string;
  effectiveBorderBottomStyle?: string;
  effectiveBorderLeftColor?: string;
  effectiveBorderLeftSize?: string;
  effectiveBorderLeftStyle?: string;
  effectiveBorderRightColor?: string;
  effectiveBorderRightSize?: string;
  effectiveBorderRightStyle?: string;
  effectiveBorderTopColor?: string;
  effectiveBorderTopSize?: string;
  effectiveBorderTopStyle?: string;
  effectiveMarginBottom?: string;
  effectiveMarginLeft?: string;
  effectiveMarginRight?: string;
  effectiveMarginTop?: string;
  effectiveShadingFill?: string;
  effectiveVerticalAlign?: string;
  gridSpan?: string;
  marginBottom?: string;
  marginLeft?: string;
  marginRight?: string;
  marginTop?: string;
  properties?: Record<string, unknown> | null;
  source?: OoxmlSourceRef;
  type?: "tableCell";
  verticalMerge?: string;
  width?: string;
  widthType?: string;
}

export type OoxmlDocxInline =
  | OoxmlTextRun
  | OoxmlDrawingInline
  | OoxmlBookmarkMarkerInline
  | OoxmlBreakInline
  | OoxmlMathInline
  | OoxmlMarkupRangeInline
  | OoxmlSpecialCharacterInline
  | OoxmlTabInline
  | OoxmlHyperlinkInline
  | OoxmlInlineContainer
  | Record<string, unknown>;

export interface OoxmlTextRun {
  bold?: string;
  caps?: string;
  characterScale?: string;
  characterSpacing?: string;
  color?: string;
  effectiveBold?: string;
  effectiveCaps?: string;
  effectiveCharacterSpacing?: string;
  effectiveCharacterScale?: string;
  effectiveColor?: string;
  effectiveFontAscii?: string;
  effectiveFontComplexScript?: string;
  effectiveFontEastAsia?: string;
  effectiveFontHAnsi?: string;
  effectiveHighlight?: string;
  effectiveItalic?: string;
  effectiveLanguage?: string;
  effectiveLanguageBidi?: string;
  effectiveLanguageEastAsia?: string;
  effectiveShadingFill?: string;
  effectiveSize?: string;
  effectiveSmallCaps?: string;
  effectiveStrike?: string;
  effectiveThemeColor?: string;
  effectiveThemeShade?: string;
  effectiveThemeTint?: string;
  effectiveUnderline?: string;
  effectiveUnderlineColor?: string;
  effectiveVanish?: string;
  effectivePosition?: string;
  effectiveVertAlign?: string;
  fontAscii?: string;
  fontComplexScript?: string;
  fontEastAsia?: string;
  fontHAnsi?: string;
  highlight?: string;
  italic?: string;
  language?: string;
  languageBidi?: string;
  languageEastAsia?: string;
  position?: string;
  resolvedStyleChain?: string[];
  resolvedParagraphStyleChain?: string[];
  shadingFill?: string;
  size?: string;
  smallCaps?: string;
  properties?: Record<string, unknown> | null;
  source?: OoxmlSourceRef;
  strike?: string;
  styleId?: string;
  text?: string;
  themeColor?: string;
  themeShade?: string;
  themeTint?: string;
  type: "textRun";
  underline?: string;
  underlineColor?: string;
  vanish?: string;
  vertAlign?: string;
  xmlSpace?: string;
}

export interface OoxmlDrawingInline {
  anchorAllowOverlap?: string;
  anchorBehindDoc?: string;
  anchorLayoutInCell?: string;
  anchorLocked?: string;
  anchorSimplePosition?: string;
  anchorRelativeHeight?: string;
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
  customGeometryPaths?: OoxmlDrawingMlPath[];
  description?: string;
  distanceBottom?: string;
  distanceLeft?: string;
  distanceRight?: string;
  distanceTop?: string;
  docPropertyId?: string;
  drawingKind?: string;
  drawingChildren?: OoxmlDrawingChild[];
  shapeProperties?: OoxmlDrawingMlShapeProperties;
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
  fillColorResolvedRgb?: string;
  fillColorRgb?: string;
  fillColorScheme?: string;
  fillColorShade?: string;
  fillColorSystem?: string;
  fillColorSystemLast?: string;
  fillColorTint?: string;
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
  oleContentType?: string;
  oleProgId?: string;
  oleRelationshipId?: string;
  oleRelationshipType?: string;
  oleResolvedTarget?: string;
  oleTarget?: string;
  oleTargetMode?: string;
  positionHorizontal?: string;
  positionHorizontalAlign?: string;
  positionHorizontalOffset?: string;
  positionHorizontalRelative?: string;
  positionVertical?: string;
  positionVerticalAlign?: string;
  positionVerticalOffset?: string;
  positionVerticalRelative?: string;
  presetGeometry?: string;
  properties?: unknown;
  raw?: unknown;
  relationshipIds?: string[];
  source?: OoxmlSourceRef;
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
  shapeAlt?: string;
  shapeId?: string;
  shapeStyle?: string;
  shapeType?: string;
  simplePositionX?: string;
  simplePositionY?: string;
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
  title?: string;
  transformExtentCx?: string;
  transformExtentCy?: string;
  transformFlipHorizontal?: string;
  transformFlipVertical?: string;
  transformOffsetX?: string;
  transformOffsetY?: string;
  transformRotation?: string;
  type: "drawing";
  wrapDistanceBottom?: string;
  wrapDistanceLeft?: string;
  wrapDistanceRight?: string;
  wrapDistanceTop?: string;
  wrapText?: string;
  wrapType?: string;
}

export interface OoxmlDrawingChild extends OoxmlDrawingMlObject {}

export interface OoxmlBreakInline {
  breakType?: string;
  clear?: string;
  type: "break";
}

export interface OoxmlBookmarkMarkerInline {
  markerKind?: string;
  name?: string;
  type: "bookmarkMarker";
}

export interface OoxmlCommentMarkerInline {
  commentId?: string;
  markerKind?: string;
  type: "commentMarker";
}

export interface OoxmlNoteReferenceInline {
  noteId?: string;
  noteType?: string;
  type: "noteReference";
}

export interface OoxmlMathInline {
  objects?: OoxmlMathObject[];
  text?: string;
  type: "math";
}

export interface OoxmlMathObject {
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

export interface OoxmlRubyInline {
  align?: string;
  baseText?: string;
  fontAscii?: string;
  fontEastAsia?: string;
  fontHAnsi?: string;
  hps?: string;
  hpsBaseText?: string;
  hpsRaise?: string;
  language?: string;
  rubyText?: string;
  type: "ruby";
}

export interface OoxmlRevisionInline {
  author?: string;
  changeType?: string;
  date?: string;
  displacedByCustomXml?: string;
  id?: string;
  inlines?: OoxmlDocxInline[];
  type: "revision";
}

export interface OoxmlMarkupRangeInline {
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

export interface OoxmlSpecialCharacterInline {
  alignment?: string;
  char?: string;
  font?: string;
  kind?: string;
  leader?: string;
  relativeTo?: string;
  type: "specialCharacter";
}

export interface OoxmlContentControlListItem {
  displayText?: string;
  value?: string;
}

export interface OoxmlCustomXmlAttribute {
  name?: string;
  uri?: string;
  value?: string;
}

export interface OoxmlTabInline {
  type: "tab";
}

export interface OoxmlHyperlinkInline {
  anchor?: string;
  inlines?: OoxmlDocxInline[];
  resolvedTarget?: string;
  target?: string;
  type: "hyperlink";
}

export interface OoxmlFieldInline {
  checkboxChecked?: string;
  checkboxDefault?: string;
  checkboxSize?: string;
  checkboxSizeAuto?: string;
  dirty?: string;
  dropDownDefault?: string;
  dropDownEntries?: string[];
  dropDownResult?: string;
  dropDownSelectedEntry?: string;
  dropDownSelectedIndex?: string;
  fieldArguments?: string[];
  fieldCharType?: string;
  fieldDisplayText?: string;
  fieldId?: string;
  fieldInstruction?: string;
  fieldKind?: string;
  fieldLock?: string;
  fieldResult?: string;
  fieldRole?: string;
  fieldSwitches?: string[];
  fieldType?: string;
  formCalcOnExit?: string;
  formEnabled?: string;
  formFieldKind?: string;
  formName?: string;
  formValue?: string;
  instruction?: string;
  textInputDefault?: string;
  textInputFormat?: string;
  textInputMaxLength?: string;
  textInputType?: string;
  type: "field";
}

export interface OoxmlInlineContainer {
  alias?: string;
  attributes?: OoxmlCustomXmlAttribute[];
  checkboxChecked?: string;
  checkboxDefault?: string;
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
  element?: string;
  fieldDisplayText?: string;
  fieldRole?: string;
  fieldResult?: string;
  id?: string;
  inlines?: OoxmlDocxInline[];
  listItems?: OoxmlContentControlListItem[];
  listLastValue?: string;
  lock?: string;
  placeholderDocPart?: string;
  tag?: string;
  text?: string;
  textMultiLine?: string;
  type:
    | "contentControl"
    | "customXml"
    | "field"
    | "math"
    | "revision"
    | "ruby"
    | string;
  uri?: string;
}

export interface OoxmlDocxBlockContainer {
  alias?: string;
  attributes?: OoxmlCustomXmlAttribute[];
  blocks?: OoxmlDocxBlock[];
  checkboxChecked?: string;
  checkboxDefault?: string;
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
  element?: string;
  id?: string;
  listItems?: OoxmlContentControlListItem[];
  listLastValue?: string;
  lock?: string;
  placeholderDocPart?: string;
  source?: OoxmlSourceRef;
  tag?: string;
  textMultiLine?: string;
  type: "contentControl" | "customXml" | string;
  uri?: string;
}

export interface OoxmlAltChunkBlock {
  contentType?: string;
  relationshipId?: string;
  relationshipType?: string;
  resolvedTarget?: string;
  source?: OoxmlSourceRef;
  target?: string;
  targetMode?: string;
  type: "altChunk";
}

export interface OoxmlSourceRef {
  nodePath?: string;
  packagePath?: string;
  relationshipId?: string;
}

export interface OoxmlResourceRef {
  contentType?: string;
  id?: string;
  partPath?: string;
}

export interface OoxmlDocxStory {
  blocks?: OoxmlDocxBlock[];
  partPath?: string;
  relationshipId?: string;
  source?: OoxmlSourceRef;
  type?: string;
}

export interface OoxmlDocxComment {
  author?: string;
  blocks?: OoxmlDocxBlock[];
  id?: string;
  partPath?: string;
  text?: string;
}

export interface OoxmlDocxNote {
  blocks?: OoxmlDocxBlock[];
  id?: string;
  kind?: string;
  noteType?: string;
  partPath?: string;
  text?: string;
}

export interface OoxmlDocxCustomXmlItem {
  partPath?: string;
  propertiesPartPath?: string;
  relationshipId?: string;
  sourcePart?: string;
  storeItemId?: string;
  text?: string;
}

export interface OoxmlRawPart {
  contentType?: string;
  partPath?: string;
  relationshipId?: string;
  relationshipType?: string;
  sourcePart?: string;
  xml?: string;
}
