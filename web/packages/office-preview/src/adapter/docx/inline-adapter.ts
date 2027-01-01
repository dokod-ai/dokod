import type {
  DocxRenderContentControlMetadata,
  DocxRenderCustomXmlMetadata,
  DocxRenderDrawingMetadata,
  DocxRenderInline,
  DocxRenderMathObject,
  DocxRenderMathToken,
  DocxRenderTextStyle
} from "@dokod/office-render/docx/model";
import { safeHyperlinkHref } from "@dokod/office-render/hyperlink";
import {
  drawingMlColorAlpha,
  drawingMlColorValue,
  drawingMlObjectWithShapePropertiesTransform,
  drawingMlRenderMetadata,
  drawingMlResolvedColorRgb,
  drawingMlResolvedOuterShadow,
  drawingMlResolvedShapeFill,
  drawingMlResolvedShapeLine,
  drawingMlShapeGeometry,
  drawingMlShapeProperties,
  type OoxmlDrawingMlObject,
  type OoxmlDrawingMlThemeFormatScheme
} from "../shared/drawingml";
import {
  colorFromOoxml,
  drawingMlColorFromOoxml,
  fillFromOoxml,
  type OoxmlThemeColorScheme
} from "./color";
import { ooxmlFontFamilyForText } from "./font-family";
import { isInline, isLastRenderedPageBreak } from "./guards";
import { docxImageSourceUrl } from "./image-source";
import type {
  OoxmlBookmarkMarkerInline,
  OoxmlBreakInline,
  OoxmlCommentMarkerInline,
  OoxmlDocxInline,
  OoxmlDocxStyleDefinition,
  OoxmlDrawingChild,
  OoxmlDrawingInline,
  OoxmlFieldInline,
  OoxmlHyperlinkInline,
  OoxmlInlineContainer,
  OoxmlMarkupRangeInline,
  OoxmlMathInline,
  OoxmlMathObject,
  OoxmlNoteReferenceInline,
  OoxmlRevisionInline,
  OoxmlRubyInline,
  OoxmlSpecialCharacterInline,
  OoxmlTextRun
} from "./ooxml-docx-types";
import {
  mergeRunProperties,
  type OoxmlDefaultRunProperties,
  runPropertiesFromOoxml,
  runPropertiesFromStyleChain
} from "./style-defaults";
import { strikeFromOoxml, underlineFromOoxml } from "./text-decoration";
import {
  emuToPx,
  halfPointsToPx,
  truthyOoxml,
  twipsToPx,
  wordAnchorDistanceToPx,
  wordAnchorPositionOffsetToPx
} from "./units";
import {
  vmlShapeStyleHasAbsolutePosition,
  vmlShapeStyleLengthPx
} from "./vml-style";

export interface DocxInlineAdapterContext {
  defaultTabStopPx?: number;
  defaultRunProperties?: OoxmlDefaultRunProperties;
  paragraphResolvedStyleChain?: string[];
  paragraphStyleId?: string;
  resolveResourceUrl?: (
    partPath: string,
    contentType?: string
  ) => string | undefined;
  styleDefinitions?: OoxmlDocxStyleDefinition[];
  themeColorScheme?: OoxmlThemeColorScheme;
  themeFormatScheme?: OoxmlDrawingMlThemeFormatScheme;
}

export function percentageToRatio(
  value: string | undefined
): number | undefined {
  const parsed = value?.trim() ? Number(value) : undefined;
  if (
    !Number.isFinite(parsed) ||
    parsed === undefined ||
    parsed < 1 ||
    parsed > 600 ||
    parsed === 100
  ) {
    return undefined;
  }

  return parsed / 100;
}

function drawingFillImageSrc(
  drawing: OoxmlDrawingInline | OoxmlDrawingChild,
  context: DocxInlineAdapterContext | undefined,
  parent?: OoxmlDrawingInline | OoxmlDrawingChild
): string | undefined {
  const normalized = drawingMlObjectWithShapePropertiesTransform(
    drawing as unknown as OoxmlDrawingMlObject
  );
  const fill = drawingMlResolvedShapeFill(
    normalized,
    context?.themeFormatScheme,
    parent ? (parent as unknown as OoxmlDrawingMlObject) : undefined
  );
  if (fill?.type !== "blip" && fill?.type !== "blipFill" && !fill?.blip) {
    return undefined;
  }
  return docxImageSourceUrl(
    drawing.imageResolvedTarget,
    drawing.imageTarget,
    drawing.imageTargetMode,
    drawing.imageContentType,
    context?.resolveResourceUrl
  );
}

function visibleFieldText(field: OoxmlFieldInline): string | undefined {
  const displayText =
    field.fieldDisplayText || field.fieldResult || field.formValue;
  if (!displayText) {
    return undefined;
  }

  if (field.fieldRole === "simple" || field.formFieldKind) {
    return displayText;
  }

  return undefined;
}

export function contentControlMetadata(
  source: OoxmlInlineContainer
): DocxRenderContentControlMetadata {
  return {
    alias: source.alias || undefined,
    checkboxChecked: truthyOoxml(source.checkboxChecked),
    checkboxDefault: truthyOoxml(source.checkboxDefault),
    controlKind: source.controlKind || undefined,
    dataBindingCustomXmlPartPath:
      source.dataBindingCustomXmlPartPath || undefined,
    dataBindingPrefixMappings: source.dataBindingPrefixMappings || undefined,
    dataBindingStoreItemId: source.dataBindingStoreItemId || undefined,
    dataBindingValue: source.dataBindingValue || undefined,
    dataBindingXpath: source.dataBindingXpath || undefined,
    dateCalendar: source.dateCalendar || undefined,
    dateFormat: source.dateFormat || undefined,
    dateFullDate: source.dateFullDate || undefined,
    dateLid: source.dateLid || undefined,
    dateStoreMappedDataAs: source.dateStoreMappedDataAs || undefined,
    id: source.id || undefined,
    listItems: source.listItems?.length
      ? source.listItems.map((item) => ({
          displayText: item.displayText || undefined,
          value: item.value || undefined
        }))
      : undefined,
    listLastValue: source.listLastValue || undefined,
    lock: source.lock || undefined,
    placeholderDocPart: source.placeholderDocPart || undefined,
    tag: source.tag || undefined,
    textMultiLine: truthyOoxml(source.textMultiLine)
  };
}

export function customXmlMetadata(
  source: OoxmlInlineContainer
): DocxRenderCustomXmlMetadata {
  return {
    attributes: source.attributes?.length
      ? source.attributes.map((attribute) => ({
          name: attribute.name || undefined,
          uri: attribute.uri || undefined,
          value: attribute.value || undefined
        }))
      : undefined,
    element: source.element || undefined,
    uri: source.uri || undefined
  };
}

function textStyleFromRun(
  run: OoxmlTextRun,
  context: DocxInlineAdapterContext
): DocxRenderTextStyle {
  const paragraphStyleRun = runPropertiesFromStyleChain({
    resolvedStyleChain:
      run.resolvedParagraphStyleChain ?? context.paragraphResolvedStyleChain,
    styleDefinitions: context.styleDefinitions,
    styleId: context.paragraphStyleId,
    styleType: "paragraph"
  });
  const runStyle = runPropertiesFromStyleChain({
    resolvedStyleChain: run.resolvedStyleChain,
    styleDefinitions: context.styleDefinitions,
    styleId: run.styleId,
    styleType: "character"
  });
  const fallbackRun = mergeRunProperties(
    context.defaultRunProperties,
    paragraphStyleRun,
    runStyle,
    runPropertiesFromOoxml(run.properties)
  );
  const vertAlign =
    run.effectiveVertAlign ?? run.vertAlign ?? fallbackRun?.vertAlign;
  return {
    backgroundColor:
      fillFromOoxml(run.effectiveHighlight ?? run.highlight) ??
      fillFromOoxml(run.effectiveShadingFill ?? run.shadingFill) ??
      fillFromOoxml(fallbackRun?.highlight) ??
      fillFromOoxml(fallbackRun?.shadingFill),
    baselineShiftPx: halfPointsToPx(
      run.effectivePosition ?? run.position ?? fallbackRun?.position
    ),
    bold: truthyOoxml(
      run.effectiveBold ??
        run.bold ??
        fallbackRun?.bold ??
        context.defaultRunProperties?.bold
    ),
    caps: truthyOoxml(run.effectiveCaps ?? run.caps ?? fallbackRun?.caps),
    characterSpacingPx: twipsToPx(
      run.effectiveCharacterSpacing ??
        run.characterSpacing ??
        fallbackRun?.characterSpacing
    ),
    fontFamily: ooxmlFontFamilyForText(run.text, {
      ascii:
        run.effectiveFontAscii ??
        run.fontAscii ??
        fallbackRun?.fontAscii ??
        context.defaultRunProperties?.fontAscii,
      complexScript:
        run.effectiveFontComplexScript ??
        run.fontComplexScript ??
        fallbackRun?.fontComplexScript ??
        context.defaultRunProperties?.fontComplexScript,
      eastAsia:
        run.effectiveFontEastAsia ??
        run.fontEastAsia ??
        fallbackRun?.fontEastAsia ??
        context.defaultRunProperties?.fontEastAsia,
      hAnsi:
        run.effectiveFontHAnsi ??
        run.fontHAnsi ??
        fallbackRun?.fontHAnsi ??
        context.defaultRunProperties?.fontHAnsi
    }),
    fontScaleX: percentageToRatio(
      run.effectiveCharacterScale ??
        run.characterScale ??
        fallbackRun?.characterScale
    ),
    fontSizePx: halfPointsToPx(
      run.effectiveSize ??
        run.size ??
        fallbackRun?.size ??
        context.defaultRunProperties?.size
    ),
    hidden: truthyOoxml(
      run.effectiveVanish ?? run.vanish ?? fallbackRun?.vanish
    ),
    italic: truthyOoxml(
      run.effectiveItalic ??
        run.italic ??
        fallbackRun?.italic ??
        context.defaultRunProperties?.italic
    ),
    language: run.effectiveLanguage ?? run.language ?? fallbackRun?.language,
    languageBidi:
      run.effectiveLanguageBidi ??
      run.languageBidi ??
      fallbackRun?.languageBidi,
    languageEastAsia:
      run.effectiveLanguageEastAsia ??
      run.languageEastAsia ??
      fallbackRun?.languageEastAsia,
    preserveWhitespace: run.xmlSpace === "preserve" ? true : undefined,
    resolvedStyleChain: run.resolvedStyleChain?.length
      ? run.resolvedStyleChain
      : undefined,
    smallCaps: truthyOoxml(
      run.effectiveSmallCaps ?? run.smallCaps ?? fallbackRun?.smallCaps
    ),
    color:
      colorFromOoxml(run.effectiveColor ?? run.color) ??
      colorFromOoxml(fallbackRun?.color),
    ...strikeFromOoxml(
      run.effectiveStrike ?? run.strike ?? fallbackRun?.strike,
      fallbackRun?.dstrike
    ),
    styleId: run.styleId || undefined,
    underlineColor:
      colorFromOoxml(run.effectiveUnderlineColor ?? run.underlineColor) ??
      colorFromOoxml(fallbackRun?.underlineColor),
    ...underlineFromOoxml(
      run.effectiveUnderline ?? run.underline ?? fallbackRun?.underline
    ),
    verticalAlign:
      vertAlign === "superscript"
        ? "superscript"
        : vertAlign === "subscript"
          ? "subscript"
          : undefined
  };
}

function adaptTextRun(
  run: OoxmlTextRun,
  context: DocxInlineAdapterContext
): DocxRenderInline[] {
  if (!run.text) {
    return [];
  }

  return [
    {
      style: textStyleFromRun(run, context),
      text: run.text,
      type: "text"
    }
  ];
}

function bookmarkId(name: string | undefined): string | undefined {
  const id = name?.trim();
  return id ? id.replace(/\s+/gu, "_") : undefined;
}

function adaptBookmark(marker: OoxmlBookmarkMarkerInline): DocxRenderInline[] {
  const id =
    marker.markerKind === "bookmarkStart" ? bookmarkId(marker.name) : undefined;
  return id ? [{ id, type: "bookmark" }] : [];
}

function adaptCommentMarker(
  marker: OoxmlCommentMarkerInline
): DocxRenderInline[] {
  return [
    {
      commentId: marker.commentId || undefined,
      markerKind: marker.markerKind || undefined,
      type: "commentMarker"
    }
  ];
}

function adaptNoteReference(
  reference: OoxmlNoteReferenceInline
): DocxRenderInline[] {
  return [
    {
      noteId: reference.noteId || undefined,
      noteType: reference.noteType || "note",
      type: "noteReference"
    }
  ];
}

function adaptMarkupRange(marker: OoxmlMarkupRangeInline): DocxRenderInline[] {
  return [
    {
      author: marker.author || undefined,
      columnFirst: marker.columnFirst || undefined,
      columnLast: marker.columnLast || undefined,
      date: marker.date || undefined,
      displacedByCustomXml: marker.displacedByCustomXml || undefined,
      editor: marker.editor || undefined,
      editorGroup: marker.editorGroup || undefined,
      id: marker.id || undefined,
      markerKind: marker.markerKind || undefined,
      proofErrorType: marker.proofErrorType || undefined,
      type: "markupRange"
    }
  ];
}

function symbolText(character: string | undefined): string | undefined {
  if (!character) {
    return undefined;
  }
  const codePoint = Number.parseInt(character, 16);
  return Number.isFinite(codePoint) && codePoint > 0
    ? String.fromCodePoint(codePoint)
    : undefined;
}

function specialCharacterText(
  character: OoxmlSpecialCharacterInline
): string | undefined {
  switch (character.kind) {
    case "noBreakHyphen":
      return "\u2011";
    case "softHyphen":
      return "\u00ad";
    case "symbol":
    case "sym":
      return symbolText(character.char);
    default:
      return undefined;
  }
}

function adaptSpecialCharacter(
  character: OoxmlSpecialCharacterInline
): DocxRenderInline[] {
  if (isLastRenderedPageBreak(character)) {
    return [{ breakKind: "lastRendered", type: "pageBreak" }];
  }

  if (character.kind === "ptab") {
    return [
      {
        alignment: character.alignment || undefined,
        leader: character.leader || undefined,
        positional: true,
        relativeTo: character.relativeTo || undefined,
        type: "tab"
      }
    ];
  }

  return [
    {
      char: character.char || undefined,
      font: character.font || undefined,
      kind: character.kind || undefined,
      type: "specialCharacter",
      visibleText: specialCharacterText(character)
    }
  ];
}

function adaptBreak(br: OoxmlBreakInline): DocxRenderInline[] {
  if (br.breakType === "page") {
    return [{ type: "pageBreak" }];
  }

  return [
    {
      breakType: br.breakType || undefined,
      type: "lineBreak",
      ...(br.clear ? { clear: br.clear } : {})
    }
  ];
}

function adaptField(field: OoxmlFieldInline): DocxRenderInline[] {
  return [
    {
      dirty: truthyOoxml(field.dirty),
      displayText: field.fieldDisplayText || undefined,
      fieldArguments: field.fieldArguments?.length
        ? field.fieldArguments
        : undefined,
      fieldId: field.fieldId || undefined,
      fieldInstruction:
        field.fieldInstruction || field.instruction || undefined,
      fieldLock: truthyOoxml(field.fieldLock),
      fieldResult: field.fieldResult || undefined,
      fieldRole: field.fieldRole || undefined,
      fieldSwitches: field.fieldSwitches?.length
        ? field.fieldSwitches
        : undefined,
      fieldType: field.fieldType || undefined,
      formFieldKind: field.formFieldKind || undefined,
      formValue: field.formValue || undefined,
      type: "field",
      visibleText: visibleFieldText(field)
    }
  ];
}

const drawingMetadataStringFields = [
  "anchorAllowOverlap",
  "anchorBehindDoc",
  "anchorLayoutInCell",
  "anchorLocked",
  "anchorRelativeHeight",
  "anchorSimplePosition",
  "blipCompressionState",
  "blipEmbed",
  "blipLink",
  "chartContentType",
  "chartRelationshipId",
  "chartRelationshipType",
  "chartResolvedTarget",
  "chartTarget",
  "chartTargetMode",
  "cropBottom",
  "cropLeft",
  "cropRight",
  "cropTop",
  "description",
  "distanceBottom",
  "distanceLeft",
  "distanceRight",
  "distanceTop",
  "docPropertyId",
  "drawingKind",
  "effectBottom",
  "effectLeft",
  "effectRight",
  "effectTop",
  "extentCx",
  "extentCy",
  "fillColorAlpha",
  "fillColorLuminanceModulation",
  "fillColorLuminanceOffset",
  "fillColorPreset",
  "fillColorRgb",
  "fillColorScheme",
  "fillColorShade",
  "fillColorSystem",
  "fillColorSystemLast",
  "fillColorTint",
  "fillType",
  "groupChildExtentCx",
  "groupChildExtentCy",
  "groupChildOffsetX",
  "groupChildOffsetY",
  "groupTransformExtentCx",
  "groupTransformExtentCy",
  "groupTransformOffsetX",
  "groupTransformOffsetY",
  "imageContentType",
  "imageRelationshipId",
  "imageRelationshipType",
  "imageResolvedTarget",
  "imageTarget",
  "imageTargetMode",
  "lineColorAlpha",
  "lineColorLuminanceModulation",
  "lineColorLuminanceOffset",
  "lineColorPreset",
  "lineColorRgb",
  "lineColorScheme",
  "lineColorShade",
  "lineColorSystem",
  "lineColorSystemLast",
  "lineColorTint",
  "lineAlignment",
  "lineCap",
  "lineCompound",
  "lineDash",
  "lineFillType",
  "lineWidth",
  "name",
  "objectKind",
  "oleContentType",
  "oleProgId",
  "oleRelationshipId",
  "oleRelationshipType",
  "oleResolvedTarget",
  "oleTarget",
  "oleTargetMode",
  "positionHorizontal",
  "positionHorizontalAlign",
  "positionHorizontalOffset",
  "positionHorizontalRelative",
  "positionVertical",
  "positionVerticalAlign",
  "positionVerticalOffset",
  "positionVerticalRelative",
  "presetGeometry",
  "shadowAlignment",
  "shadowBlurRadius",
  "shadowColorAlpha",
  "shadowColorLuminanceModulation",
  "shadowColorLuminanceOffset",
  "shadowColorPreset",
  "shadowColorRgb",
  "shadowColorScheme",
  "shadowColorShade",
  "shadowColorSystem",
  "shadowColorSystemLast",
  "shadowColorTint",
  "shadowDirection",
  "shadowDistance",
  "shadowRotationWithShape",
  "shadowScaleX",
  "shadowScaleY",
  "shadowSkewX",
  "shadowSkewY",
  "shapeAlt",
  "shapeId",
  "shapeStyle",
  "shapeType",
  "simplePositionX",
  "simplePositionY",
  "textboxBold",
  "textboxFontSize",
  "textboxIndentLeft",
  "textboxIndentRight",
  "textboxText",
  "textBodyAnchor",
  "textBodyAnchorCenter",
  "textBodyAutofitFontScale",
  "textBodyAutofitLineSpacingReduction",
  "textBodyAutofitType",
  "textBodyColumnCount",
  "textBodyColumnSpacing",
  "textBodyCompatibleLineSpacing",
  "textBodyForceAntiAlias",
  "textBodyFromWordArt",
  "textBodyHorizontalOverflow",
  "textBodyInsetBottom",
  "textBodyInsetLeft",
  "textBodyInsetRight",
  "textBodyInsetTop",
  "textBodyPresetTextWarp",
  "textBodyRotation",
  "textBodyRtlColumn",
  "textBodySpacingFirstLastParagraph",
  "textBodyUpright",
  "textBodyVertical",
  "textBodyVerticalOverflow",
  "textBodyWrap",
  "textPathString",
  "textPathStyle",
  "transformExtentCx",
  "transformExtentCy",
  "transformFlipHorizontal",
  "transformFlipVertical",
  "transformOffsetX",
  "transformOffsetY",
  "transformRotation",
  "wrapDistanceBottom",
  "wrapDistanceLeft",
  "wrapDistanceRight",
  "wrapDistanceTop",
  "wrapText",
  "wrapType"
] as const satisfies readonly (keyof OoxmlDrawingInline &
  keyof DocxRenderDrawingMetadata)[];

function drawingColorRgbFromOoxml(
  color: string | undefined,
  colorScheme: string | undefined,
  luminanceModulation: string | undefined,
  luminanceOffset: string | undefined,
  tint: string | undefined,
  shade: string | undefined,
  context: DocxInlineAdapterContext | undefined
): string | undefined {
  return drawingMlColorFromOoxml(
    color,
    colorScheme,
    context?.themeColorScheme,
    {
      luminanceModulation,
      luminanceOffset,
      shade,
      tint
    }
  )?.replace(/^#/u, "");
}

function drawingWithStructuredShapeProperties<
  T extends OoxmlDrawingInline | OoxmlDrawingChild
>(
  drawing: T,
  context?: DocxInlineAdapterContext,
  parent?: OoxmlDrawingInline | OoxmlDrawingChild
): T {
  const normalized = drawingMlObjectWithShapePropertiesTransform(
    drawing as unknown as OoxmlDrawingMlObject
  );
  const fill = drawingMlResolvedShapeFill(
    normalized,
    context?.themeFormatScheme,
    parent ? (parent as unknown as OoxmlDrawingMlObject) : undefined
  );
  const line = drawingMlResolvedShapeLine(
    normalized,
    context?.themeFormatScheme
  );
  const outerShadow = drawingMlResolvedOuterShadow(
    normalized,
    context?.themeFormatScheme
  );
  const geometry = drawingMlShapeGeometry(normalized);
  const textBody = drawingMlShapeProperties(normalized)?.textBody;

  return {
    ...drawing,
    customGeometryPaths: drawing.customGeometryPaths ?? geometry?.paths,
    extentCx:
      drawing.extentCx ??
      normalized.transformExtentCx ??
      normalized.transformCx,
    extentCy:
      drawing.extentCy ??
      normalized.transformExtentCy ??
      normalized.transformCy,
    fillColorAlpha: drawing.fillColorAlpha ?? drawingMlColorAlpha(fill?.color),
    fillColorRgb:
      drawing.fillColorRgb ??
      drawingMlResolvedColorRgb(fill?.color, context?.themeColorScheme) ??
      drawingMlColorValue(fill?.color),
    fillType: drawing.fillType ?? fill?.type,
    lineColorAlpha:
      drawing.lineColorAlpha ?? drawingMlColorAlpha(line?.fill?.color),
    lineColorRgb:
      drawing.lineColorRgb ??
      drawingMlResolvedColorRgb(line?.fill?.color, context?.themeColorScheme) ??
      drawingMlColorValue(line?.fill?.color),
    lineAlignment: drawing.lineAlignment ?? line?.alignment,
    lineCap: drawing.lineCap ?? line?.cap,
    lineCompound: drawing.lineCompound ?? line?.compound,
    lineDash: drawing.lineDash ?? line?.presetDash,
    lineFillType: drawing.lineFillType ?? line?.fill?.type,
    lineWidth: drawing.lineWidth ?? line?.width,
    presetGeometry: drawing.presetGeometry ?? geometry?.preset,
    shadowAlignment: drawing.shadowAlignment ?? outerShadow?.alignment,
    shadowBlurRadius: drawing.shadowBlurRadius ?? outerShadow?.blurRadius,
    shadowColorAlpha:
      drawing.shadowColorAlpha ?? drawingMlColorAlpha(outerShadow?.color),
    shadowColorRgb:
      drawing.shadowColorRgb ??
      drawingMlResolvedColorRgb(
        outerShadow?.color,
        context?.themeColorScheme
      ) ??
      drawingMlColorValue(outerShadow?.color),
    shadowDirection: drawing.shadowDirection ?? outerShadow?.direction,
    shadowDistance: drawing.shadowDistance ?? outerShadow?.distance,
    shadowRotationWithShape:
      drawing.shadowRotationWithShape ?? outerShadow?.rotateWithShape,
    shadowScaleX: drawing.shadowScaleX ?? outerShadow?.scaleX,
    shadowScaleY: drawing.shadowScaleY ?? outerShadow?.scaleY,
    shadowSkewX: drawing.shadowSkewX ?? outerShadow?.skewX,
    shadowSkewY: drawing.shadowSkewY ?? outerShadow?.skewY,
    textBodyAnchor: drawing.textBodyAnchor ?? textBody?.anchor,
    textBodyAnchorCenter:
      drawing.textBodyAnchorCenter ?? textBody?.anchorCenter,
    textBodyAutofitFontScale:
      drawing.textBodyAutofitFontScale ?? textBody?.autofitFontScale,
    textBodyAutofitLineSpacingReduction:
      drawing.textBodyAutofitLineSpacingReduction ??
      textBody?.autofitLineSpacingReduction,
    textBodyAutofitType: drawing.textBodyAutofitType ?? textBody?.autofitType,
    textBodyColumnCount: drawing.textBodyColumnCount ?? textBody?.columnCount,
    textBodyColumnSpacing:
      drawing.textBodyColumnSpacing ?? textBody?.columnSpacing,
    textBodyCompatibleLineSpacing:
      drawing.textBodyCompatibleLineSpacing ?? textBody?.compatibleLineSpacing,
    textBodyForceAntiAlias:
      drawing.textBodyForceAntiAlias ?? textBody?.forceAntiAlias,
    textBodyFromWordArt: drawing.textBodyFromWordArt ?? textBody?.fromWordArt,
    textBodyHorizontalOverflow:
      drawing.textBodyHorizontalOverflow ?? textBody?.horizontalOverflow,
    textBodyInsetBottom: drawing.textBodyInsetBottom ?? textBody?.insetBottom,
    textBodyInsetLeft: drawing.textBodyInsetLeft ?? textBody?.insetLeft,
    textBodyInsetRight: drawing.textBodyInsetRight ?? textBody?.insetRight,
    textBodyInsetTop: drawing.textBodyInsetTop ?? textBody?.insetTop,
    textBodyPresetTextWarp:
      drawing.textBodyPresetTextWarp ?? textBody?.presetTextWarp?.type,
    textBodyRotation: drawing.textBodyRotation ?? textBody?.rotation,
    textBodyRtlColumn: drawing.textBodyRtlColumn ?? textBody?.rtlColumn,
    textBodySpacingFirstLastParagraph:
      drawing.textBodySpacingFirstLastParagraph ??
      textBody?.spacingFirstLastParagraph,
    textBodyUpright: drawing.textBodyUpright ?? textBody?.upright,
    textBodyVertical: drawing.textBodyVertical ?? textBody?.vertical,
    textBodyVerticalOverflow:
      drawing.textBodyVerticalOverflow ?? textBody?.verticalOverflow,
    textBodyWrap: drawing.textBodyWrap ?? textBody?.wrap,
    transformExtentCx:
      drawing.transformExtentCx ?? normalized.transformExtentCx,
    transformExtentCy:
      drawing.transformExtentCy ?? normalized.transformExtentCy,
    transformFlipHorizontal:
      drawing.transformFlipHorizontal ?? normalized.transformFlipHorizontal,
    transformFlipVertical:
      drawing.transformFlipVertical ?? normalized.transformFlipVertical,
    transformOffsetX: drawing.transformOffsetX ?? normalized.transformOffsetX,
    transformOffsetY: drawing.transformOffsetY ?? normalized.transformOffsetY,
    transformRotation: drawing.transformRotation ?? normalized.transformRotation
  };
}

export function drawingMetadata(
  drawing: OoxmlDrawingInline | OoxmlDrawingChild,
  context?: DocxInlineAdapterContext,
  parent?: OoxmlDrawingInline | OoxmlDrawingChild
): DocxRenderDrawingMetadata | undefined {
  const normalizedDrawing = drawingWithStructuredShapeProperties(
    drawing,
    context,
    parent
  );
  const metadata: DocxRenderDrawingMetadata = {};
  const record = metadata as Record<
    string,
    | string
    | string[]
    | DocxRenderDrawingMetadata["customGeometryPaths"]
    | DocxRenderDrawingMetadata["source"]
    | undefined
  >;
  const drawingRecord = normalizedDrawing as Partial<OoxmlDrawingInline>;

  for (const field of drawingMetadataStringFields) {
    const value = drawingRecord[field];
    if (typeof value === "string" && value) {
      record[field] = value;
    }
  }

  if (normalizedDrawing.relationshipIds?.length) {
    metadata.relationshipIds = [...normalizedDrawing.relationshipIds];
  }

  if (normalizedDrawing.raw !== undefined) {
    metadata.raw = normalizedDrawing.raw;
  }

  const properties = (normalizedDrawing as { properties?: unknown }).properties;
  if (properties !== undefined) {
    metadata.properties = properties;
  }

  const drawingMlMetadata = drawingMlRenderMetadata(
    normalizedDrawing,
    context,
    parent ? (parent as unknown as OoxmlDrawingMlObject) : undefined
  );
  if (drawingMlMetadata) {
    metadata.drawingMl = drawingMlMetadata;
  }

  const fillImageSrc = drawingFillImageSrc(normalizedDrawing, context, parent);
  if (fillImageSrc) {
    metadata.fillImageSrc = fillImageSrc;
  }

  if (normalizedDrawing.customGeometryPaths?.length) {
    metadata.customGeometryPaths = normalizedDrawing.customGeometryPaths.map(
      (path) => ({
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
        height: path.height || undefined,
        width: path.width || undefined
      })
    );
  }

  if (normalizedDrawing.source) {
    metadata.source = normalizedDrawing.source;
  }

  const fillColorRgb = drawingColorRgbFromOoxml(
    normalizedDrawing.fillColorResolvedRgb ?? normalizedDrawing.fillColorRgb,
    normalizedDrawing.fillColorScheme,
    normalizedDrawing.fillColorLuminanceModulation,
    normalizedDrawing.fillColorLuminanceOffset,
    normalizedDrawing.fillColorTint,
    normalizedDrawing.fillColorShade,
    context
  );
  if (fillColorRgb !== undefined) {
    metadata.fillColorRgb = fillColorRgb;
  }

  const lineColorRgb = drawingColorRgbFromOoxml(
    normalizedDrawing.lineColorResolvedRgb ?? normalizedDrawing.lineColorRgb,
    normalizedDrawing.lineColorScheme,
    normalizedDrawing.lineColorLuminanceModulation,
    normalizedDrawing.lineColorLuminanceOffset,
    normalizedDrawing.lineColorTint,
    normalizedDrawing.lineColorShade,
    context
  );
  if (lineColorRgb !== undefined) {
    metadata.lineColorRgb = lineColorRgb;
  }

  const shadowColorRgb = drawingColorRgbFromOoxml(
    normalizedDrawing.shadowColorResolvedRgb ??
      normalizedDrawing.shadowColorRgb,
    normalizedDrawing.shadowColorScheme,
    normalizedDrawing.shadowColorLuminanceModulation,
    normalizedDrawing.shadowColorLuminanceOffset,
    normalizedDrawing.shadowColorTint,
    normalizedDrawing.shadowColorShade,
    context
  );
  if (shadowColorRgb !== undefined) {
    metadata.shadowColorRgb = shadowColorRgb;
  }

  return Object.keys(metadata).length > 0 ? metadata : undefined;
}

function drawingSpacerHeightPx(
  drawing: OoxmlDrawingInline
): number | undefined {
  const normalizedDrawing = drawingWithStructuredShapeProperties(drawing);
  const height = emuToPx(normalizedDrawing.extentCy);
  if (
    normalizedDrawing.wrapType !== "wrapTopAndBottom" ||
    height === undefined
  ) {
    return height;
  }

  const topOffset =
    normalizedDrawing.positionVerticalRelative === "paragraph" ||
    normalizedDrawing.positionVerticalRelative === "line"
      ? Math.max(
          0,
          wordAnchorPositionOffsetToPx(
            normalizedDrawing.positionVerticalOffset
          ) ?? 0
        )
      : 0;
  const distanceTop =
    wordAnchorDistanceToPx(normalizedDrawing.distanceTop) ?? 0;
  const distanceBottom =
    wordAnchorDistanceToPx(normalizedDrawing.distanceBottom) ?? 0;

  return topOffset + distanceTop + height + distanceBottom;
}

function drawingSpacerInline(
  drawing: OoxmlDrawingInline,
  context: DocxInlineAdapterContext
): DocxRenderInline {
  const normalizedDrawing = drawingWithStructuredShapeProperties(
    drawing,
    context
  );
  const isTopAndBottomSpacer =
    normalizedDrawing.wrapType === "wrapTopAndBottom";

  return {
    alt:
      normalizedDrawing.description ||
      normalizedDrawing.shapeAlt ||
      normalizedDrawing.name ||
      undefined,
    heightPx: drawingSpacerHeightPx(normalizedDrawing),
    metadata: drawingMetadata(normalizedDrawing, context),
    title: normalizedDrawing.name || normalizedDrawing.description || undefined,
    type: "image",
    widthPx: isTopAndBottomSpacer
      ? undefined
      : emuToPx(normalizedDrawing.extentCx)
  };
}

export function isFloatingPictDrawing(drawing: OoxmlDrawingInline): boolean {
  if (drawing.objectKind !== "pict") {
    return false;
  }

  return Boolean(
    drawing.textboxText ||
    drawing.textPathString ||
    drawing.wrapType ||
    drawing.positionHorizontal ||
    drawing.positionHorizontalAlign ||
    drawing.positionHorizontalOffset ||
    drawing.positionHorizontalRelative ||
    drawing.positionVertical ||
    drawing.positionVerticalAlign ||
    drawing.positionVerticalOffset ||
    drawing.positionVerticalRelative ||
    vmlShapeStyleHasAbsolutePosition(drawing.shapeStyle)
  );
}

function hasInlineShapeAppearance(
  drawing: OoxmlDrawingInline,
  context?: DocxInlineAdapterContext
): boolean {
  const normalizedDrawing = drawingWithStructuredShapeProperties(
    drawing,
    context
  );
  return Boolean(
    (emuToPx(normalizedDrawing.extentCx) ??
      vmlShapeStyleLengthPx(normalizedDrawing.shapeStyle, "width")) !==
      undefined &&
    (emuToPx(normalizedDrawing.extentCy) ??
      vmlShapeStyleLengthPx(normalizedDrawing.shapeStyle, "height")) !==
      undefined &&
    (normalizedDrawing.customGeometryPaths?.length ||
      normalizedDrawing.fillColorRgb ||
      normalizedDrawing.fillColorPreset ||
      normalizedDrawing.fillColorScheme ||
      normalizedDrawing.lineColorRgb ||
      normalizedDrawing.lineColorPreset ||
      normalizedDrawing.lineColorScheme ||
      normalizedDrawing.lineFillType ||
      normalizedDrawing.presetGeometry ||
      normalizedDrawing.objectKind === "wsp")
  );
}

function adaptDrawing(
  drawing: OoxmlDrawingInline,
  context: DocxInlineAdapterContext
): DocxRenderInline[] {
  if (drawing.drawingChildren?.length) {
    if (
      drawing.drawingKind !== "inline" &&
      drawing.wrapType !== "wrapTopAndBottom"
    ) {
      return [];
    }

    return [drawingSpacerInline(drawing, context)];
  }
  if (
    drawing.drawingKind === "anchor" &&
    drawing.wrapType === "wrapTopAndBottom"
  ) {
    return [drawingSpacerInline(drawing, context)];
  }
  if (
    drawing.drawingKind === "anchor" ||
    isFloatingPictDrawing(drawing) ||
    drawing.textboxText ||
    drawing.textPathString
  ) {
    return [];
  }

  const normalizedDrawing = drawingWithStructuredShapeProperties(
    drawing,
    context
  );
  const partPath =
    normalizedDrawing.imageResolvedTarget ||
    (normalizedDrawing.imageTargetMode === "External"
      ? undefined
      : normalizedDrawing.imageTarget);
  const src = docxImageSourceUrl(
    normalizedDrawing.imageResolvedTarget,
    normalizedDrawing.imageTarget,
    normalizedDrawing.imageTargetMode,
    normalizedDrawing.imageContentType,
    context.resolveResourceUrl
  );
  const hasExternalObject = Boolean(
    normalizedDrawing.chartRelationshipId ||
    normalizedDrawing.chartResolvedTarget ||
    normalizedDrawing.chartTarget ||
    normalizedDrawing.oleProgId ||
    normalizedDrawing.oleRelationshipId ||
    normalizedDrawing.oleResolvedTarget ||
    normalizedDrawing.oleTarget
  );
  if (
    !partPath &&
    !src &&
    !normalizedDrawing.description &&
    !normalizedDrawing.name &&
    !normalizedDrawing.shapeAlt &&
    !hasExternalObject &&
    !hasInlineShapeAppearance(normalizedDrawing, context)
  ) {
    return [];
  }

  return [
    {
      alt:
        normalizedDrawing.description ||
        normalizedDrawing.shapeAlt ||
        normalizedDrawing.name ||
        undefined,
      heightPx:
        emuToPx(normalizedDrawing.extentCy) ??
        vmlShapeStyleLengthPx(normalizedDrawing.shapeStyle, "height"),
      metadata: drawingMetadata(normalizedDrawing, context),
      src,
      title:
        normalizedDrawing.name || normalizedDrawing.description || undefined,
      type: "image",
      widthPx:
        emuToPx(normalizedDrawing.extentCx) ??
        vmlShapeStyleLengthPx(normalizedDrawing.shapeStyle, "width")
    }
  ];
}

function adaptMath(math: OoxmlMathInline): DocxRenderInline[] {
  if (!math.text) {
    return [];
  }

  return [
    {
      objects: adaptMathObjects(math.objects),
      text: math.text,
      tokens: mathTokens(math),
      type: "math"
    }
  ];
}

const mathObjectStringFields = [
  "accentCharacter",
  "argument",
  "barPosition",
  "base",
  "borderBoxHideBottom",
  "borderBoxHideLeft",
  "borderBoxHideRight",
  "borderBoxHideTop",
  "borderBoxStrikeBottomLeftTopRight",
  "borderBoxStrikeHorizontal",
  "borderBoxStrikeTopLeftBottomRight",
  "borderBoxStrikeVertical",
  "boxAlignment",
  "boxBreakAlignment",
  "boxDifferential",
  "boxNoBreak",
  "boxOperatorEmulator",
  "degree",
  "delimiterBegin",
  "delimiterEnd",
  "delimiterGrow",
  "delimiterSeparator",
  "delimiterShape",
  "denominator",
  "equationObjectDistribution",
  "equationRowSpacing",
  "equationRowSpacingRule",
  "fractionType",
  "functionName",
  "groupCharacter",
  "groupPosition",
  "groupVerticalJustification",
  "kind",
  "limit",
  "limitFunction",
  "limitText",
  "matrixBaseJustification",
  "matrixColumnCount",
  "naryGrow",
  "narySubscriptHidden",
  "narySuperscriptHidden",
  "numerator",
  "operatorChar",
  "phantomShow",
  "phantomSmash",
  "phantomTransparent",
  "phantomZeroAscent",
  "phantomZeroDescent",
  "phantomZeroWidth",
  "radicalDegreeHidden",
  "subscript",
  "superscript",
  "text"
] as const satisfies ReadonlyArray<
  keyof OoxmlMathObject & keyof DocxRenderMathObject
>;

const mathObjectArrayFields = [
  "equationItems",
  "matrixColumnJustifications",
  "matrixRows"
] as const satisfies ReadonlyArray<
  keyof OoxmlMathObject & keyof DocxRenderMathObject
>;

function adaptMathObject(object: OoxmlMathObject): DocxRenderMathObject {
  const result: DocxRenderMathObject = {};
  for (const field of mathObjectStringFields) {
    const value = object[field];
    if (typeof value === "string" && value) {
      result[field] = value;
    }
  }
  for (const field of mathObjectArrayFields) {
    const value = object[field];
    if (Array.isArray(value) && value.length > 0) {
      result[field] = value as never;
    }
  }
  return result;
}

function adaptMathObjects(
  objects: OoxmlMathObject[] | undefined
): DocxRenderMathObject[] | undefined {
  return objects?.length ? objects.map(adaptMathObject) : undefined;
}

function adaptRuby(ruby: OoxmlRubyInline): DocxRenderInline[] {
  if (!ruby.baseText && !ruby.rubyText) {
    return [];
  }
  if (!ruby.baseText || !ruby.rubyText) {
    return [
      { style: {}, text: ruby.baseText || ruby.rubyText || "", type: "text" }
    ];
  }

  return [
    {
      align: ruby.align || undefined,
      baseText: ruby.baseText,
      fontEastAsia: ruby.fontEastAsia || undefined,
      fontFamily: ooxmlFontFamilyForText(ruby.baseText, {
        ascii: ruby.fontAscii,
        eastAsia: ruby.fontEastAsia,
        hAnsi: ruby.fontHAnsi
      }),
      hps: ruby.hps || undefined,
      hpsBaseText: ruby.hpsBaseText || undefined,
      hpsRaise: ruby.hpsRaise || undefined,
      language: ruby.language || undefined,
      rubyText: ruby.rubyText,
      type: "ruby"
    }
  ];
}

function adaptRevision(
  revision: OoxmlRevisionInline,
  context: DocxInlineAdapterContext
): DocxRenderInline[] {
  return [
    {
      author: revision.author || undefined,
      changeType: revision.changeType || undefined,
      children: adaptDocxInlines(revision.inlines ?? [], context),
      date: revision.date || undefined,
      displacedByCustomXml: revision.displacedByCustomXml || undefined,
      id: revision.id || undefined,
      type: "revision"
    }
  ];
}

function mathTokens(math: OoxmlMathInline): DocxRenderMathToken[] | undefined {
  const objects = math.objects ?? [];
  if (objects.length === 0) {
    return undefined;
  }

  const tokens: DocxRenderMathToken[] = [];
  let cursor = 0;

  for (const object of objects) {
    const objectText = object.text ?? "";
    const objectIndex = objectText
      ? (math.text?.indexOf(objectText, cursor) ?? -1)
      : -1;
    if (objectIndex < 0 || !object.base) {
      continue;
    }

    const leadingText = math.text?.slice(cursor, objectIndex) ?? "";
    if (leadingText) {
      tokens.push({ text: leadingText, type: "text" });
    }

    if (object.kind === "sSup" && object.superscript) {
      tokens.push({
        base: object.base,
        script: object.superscript,
        type: "superscript"
      });
    } else if (object.kind === "sSub" && object.subscript) {
      tokens.push({
        base: object.base,
        script: object.subscript,
        type: "subscript"
      });
    } else {
      tokens.push({ text: objectText, type: "text" });
    }

    cursor = objectIndex + objectText.length;
  }

  const trailingText = math.text?.slice(cursor) ?? "";
  if (trailingText) {
    tokens.push({ text: trailingText, type: "text" });
  }

  return tokens.length > 0 ? tokens : undefined;
}

function adaptContainer(
  container: OoxmlInlineContainer,
  context: DocxInlineAdapterContext
): DocxRenderInline[] {
  if (container.type === "contentControl") {
    return [
      {
        children: adaptDocxInlines(container.inlines ?? [], context),
        metadata: contentControlMetadata(container),
        type: "contentControl"
      }
    ];
  }

  if (container.type === "customXml") {
    return [
      {
        children: adaptDocxInlines(container.inlines ?? [], context),
        metadata: customXmlMetadata(container),
        type: "customXml"
      }
    ];
  }

  if (Array.isArray(container.inlines)) {
    return adaptDocxInlines(container.inlines, context);
  }

  const text =
    container.fieldDisplayText || container.fieldResult || container.text;
  return text ? [{ style: {}, text, type: "text" }] : [];
}

function hasHyperlinkVisualStyle(inline: DocxRenderInline): boolean {
  if (inline.type === "text") {
    return (
      inline.style.color !== undefined || inline.style.underline !== undefined
    );
  }

  if (
    inline.type === "contentControl" ||
    inline.type === "customXml" ||
    inline.type === "revision" ||
    inline.type === "hyperlink"
  ) {
    return inline.children.some(hasHyperlinkVisualStyle);
  }

  return false;
}

function hyperlinkStyleFromChildren(
  children: DocxRenderInline[]
): DocxRenderTextStyle {
  if (children.some(hasHyperlinkVisualStyle)) {
    return {};
  }

  return {
    color: "#175cd3",
    underline: true
  };
}

function adaptHyperlink(
  inline: OoxmlHyperlinkInline,
  context: DocxInlineAdapterContext
): DocxRenderInline[] {
  const href = safeHyperlinkHref(
    inline.resolvedTarget ||
      inline.target ||
      (inline.anchor ? `#${inline.anchor}` : "")
  );
  const children = adaptDocxInlines(inline.inlines ?? [], context);
  if (!href) {
    return children;
  }

  return [
    {
      children,
      href,
      style: hyperlinkStyleFromChildren(children),
      type: "hyperlink"
    }
  ];
}

export function adaptDocxInline(
  inline: OoxmlDocxInline,
  context: DocxInlineAdapterContext = {}
): DocxRenderInline[] {
  if (!isInline(inline)) {
    return [];
  }

  switch (inline.type) {
    case "bookmarkMarker":
      return adaptBookmark(inline as OoxmlBookmarkMarkerInline);
    case "break":
      return adaptBreak(inline as OoxmlBreakInline);
    case "commentMarker":
      return adaptCommentMarker(inline as OoxmlCommentMarkerInline);
    case "drawing":
      return adaptDrawing(inline as OoxmlDrawingInline, context);
    case "field":
      return adaptField(inline as OoxmlFieldInline);
    case "hyperlink":
      return adaptHyperlink(inline as OoxmlHyperlinkInline, context);
    case "math":
      return adaptMath(inline as OoxmlMathInline);
    case "markupRange":
      return adaptMarkupRange(inline as OoxmlMarkupRangeInline);
    case "noteReference":
      return adaptNoteReference(inline as OoxmlNoteReferenceInline);
    case "revision":
      return adaptRevision(inline as OoxmlRevisionInline, context);
    case "ruby":
      return adaptRuby(inline as OoxmlRubyInline);
    case "specialCharacter":
      return adaptSpecialCharacter(inline as OoxmlSpecialCharacterInline);
    case "tab":
      return [
        {
          type: "tab",
          ...(context.defaultTabStopPx
            ? { widthPx: context.defaultTabStopPx }
            : {})
        }
      ];
    case "textRun":
      return adaptTextRun(inline as OoxmlTextRun, context);
    default:
      return adaptContainer(inline as OoxmlInlineContainer, context);
  }
}

function inlineHasLineContent(inline: DocxRenderInline): boolean {
  switch (inline.type) {
    case "bookmark":
    case "commentMarker":
    case "lineBreak":
    case "markupRange":
    case "pageBreak":
    case "tab":
      return false;
    case "contentControl":
    case "customXml":
    case "hyperlink":
    case "revision":
      return inline.children.some(inlineHasLineContent);
    case "field":
      return Boolean(
        inline.visibleText ||
        ((!inline.fieldRole ||
          inline.fieldRole === "simple" ||
          inline.fieldRole === "result") &&
          (inline.fieldResult || inline.displayText))
      );
    case "image":
      return Boolean(
        inline.src ||
        inline.widthPx ||
        inline.heightPx ||
        inline.title ||
        inline.alt
      );
    case "math":
      return Boolean(inline.text || inline.tokens?.length);
    case "ruby":
      return Boolean(inline.baseText || inline.rubyText);
    case "specialCharacter":
      return Boolean(inline.visibleText);
    case "text":
      return inline.text.length > 0;
    case "noteReference":
      return Boolean(inline.noteId);
    default:
      return false;
  }
}

function normalizePositionalTabs(
  inlines: DocxRenderInline[]
): DocxRenderInline[] {
  let hasLineContent = false;
  return inlines.map((inline) => {
    if (
      inline.type === "tab" &&
      inline.positional &&
      inline.alignment === "left" &&
      hasLineContent
    ) {
      return { type: "lineBreak" };
    }

    if (inlineHasLineContent(inline)) {
      hasLineContent = true;
    }
    if (inline.type === "lineBreak" || inline.type === "pageBreak") {
      hasLineContent = false;
    }
    return inline;
  });
}

export function adaptDocxInlines(
  inlines: OoxmlDocxInline[],
  context: DocxInlineAdapterContext = {}
): DocxRenderInline[] {
  return normalizePositionalTabs(
    inlines.flatMap((inline) => adaptDocxInline(inline, context))
  );
}
