import type {
  DocxRenderFloatingObject,
  DocxRenderFloatingObjectPosition,
  DocxRenderParagraphStyle,
  DocxRenderTextBoxParagraph,
  DocxRenderTextStyle
} from "@dokod/office-render/docx/model";
import {
  drawingMlMappedChildExtentEmu,
  drawingMlMappedChildOffsetEmu,
  drawingMlResolvedShapeFill,
  drawingMlResolvedShapeLine,
  drawingMlShapeGeometry,
  type OoxmlDrawingMlObject,
  type OoxmlDrawingMlTextParagraph,
  type OoxmlDrawingMlTextRun,
  ooxmlHorizontalTextAlign
} from "../shared/drawingml";
import {
  type DocxBlockAdapterContext,
  listLabelFromOoxml,
  listMarkerFromOoxml,
  type NumberingParagraphLike,
  numberingLevelFromContext
} from "./block-adapter";
import { colorFromOoxml, fillFromOoxml } from "./color";
import { ooxmlFontFamilyForText } from "./font-family";
import { isParagraph, isTable } from "./guards";
import { docxImageSourceUrl } from "./image-source";
import {
  drawingMetadata,
  isFloatingPictDrawing,
  percentageToRatio
} from "./inline-adapter";
import type {
  OoxmlDocxBlock,
  OoxmlDocxInline,
  OoxmlDrawingChild,
  OoxmlDrawingInline
} from "./ooxml-docx-types";
import {
  mergeParagraphProperties,
  mergeRunProperties,
  type OoxmlDefaultParagraphProperties,
  type OoxmlDefaultRunProperties,
  paragraphPropertiesFromStyleChain,
  runPropertiesFromStyleChain
} from "./style-defaults";
import { strikeFromOoxml, underlineFromOoxml } from "./text-decoration";
import {
  emuToPx,
  halfPointsToPx,
  numberFromString,
  truthyOoxml,
  twipsToPx,
  wordAnchorDistanceToPx,
  wordAnchorPositionOffsetToPx,
  wordAutoLineHeight
} from "./units";
import { vmlShapeStyleLengthPx } from "./vml-style";

function sourceId(
  prefix: string,
  source: { nodePath?: string; packagePath?: string } | undefined,
  fallback: number | string
): string {
  return `${prefix}-${source?.packagePath ?? "part"}-${source?.nodePath ?? "node"}-${fallback}`.replace(
    /[^a-z0-9_-]+/giu,
    "-"
  );
}

function optionalNumber(value: string | undefined): number | undefined {
  return numberFromString(value);
}

function optionalText(value: string | undefined): string | undefined {
  const text = value?.trim();
  return text ? text : undefined;
}

function addPx(
  left: number | undefined,
  right: number | undefined
): number | undefined {
  if (left === undefined) {
    return right;
  }
  return right === undefined ? left : left + right;
}

function emuNumberToPx(value: number | undefined): number | undefined {
  return value === undefined ? undefined : (value / 914_400) * 96;
}

function isFloatingDrawing(
  inline: OoxmlDocxInline
): inline is OoxmlDrawingInline {
  if (inline.type !== "drawing") {
    return false;
  }
  const drawing = inline as OoxmlDrawingInline;
  return (
    drawing.drawingKind === "anchor" ||
    isFloatingPictDrawing(drawing) ||
    Boolean(
      drawing.drawingChildren?.length ||
      drawing.textboxText ||
      drawing.textPathString
    )
  );
}

function floatingObjectKind(
  drawing: OoxmlDrawingInline | OoxmlDrawingChild,
  context?: DocxBlockAdapterContext,
  parent?: OoxmlDrawingInline | OoxmlDrawingChild
): DocxRenderFloatingObject["kind"] {
  const drawingMlObject = drawing as unknown as OoxmlDrawingMlObject;
  const parentDrawingMlObject = parent as unknown as
    | OoxmlDrawingMlObject
    | undefined;
  if (
    drawing.textboxText ||
    drawing.textboxParagraphs?.length ||
    drawing.textPathString
  ) {
    return "textBox";
  }
  if (drawing.imageResolvedTarget || drawing.imageTarget) {
    return "image";
  }
  if (
    drawing.fillColorRgb ||
    drawing.fillColorScheme ||
    drawing.lineColorRgb ||
    drawing.lineColorScheme ||
    drawing.presetGeometry ||
    drawingMlResolvedShapeFill(
      drawingMlObject,
      context?.themeFormatScheme,
      parentDrawingMlObject
    )?.type ||
    drawingMlResolvedShapeLine(drawingMlObject, context?.themeFormatScheme)
      ?.fill?.type ||
    drawingMlShapeGeometry(drawingMlObject)?.preset ||
    drawing.objectKind === "wsp"
  ) {
    return "shape";
  }
  return "object";
}

function scaleCssPx(value: string, scale: number): string {
  const px = Number(value.slice(0, -2));
  return Number.isFinite(px) ? `${Number((px * scale).toFixed(4))}px` : value;
}

function textBoxParagraphLineHeight(
  paragraph: OoxmlDrawingMlTextParagraph,
  defaults: OoxmlDefaultParagraphProperties | undefined,
  autofitSpacingScale: number
): Pick<DocxRenderParagraphStyle, "lineHeight" | "lineHeightRule"> {
  const spacingLine = paragraph.spacingLine ?? defaults?.spacingLine;
  const spacingLineRule =
    paragraph.spacingLineRule ?? defaults?.spacingLineRule;
  const line = numberFromString(spacingLine);
  if (line === undefined) {
    return {};
  }

  if (!spacingLineRule || spacingLineRule === "auto") {
    return {
      lineHeight: wordAutoLineHeight(line, autofitSpacingScale),
      lineHeightRule: "auto"
    };
  }

  const lineHeightPx = twipsToPx(spacingLine);
  return {
    lineHeight:
      lineHeightPx === undefined
        ? undefined
        : scaleCssPx(`${lineHeightPx}px`, autofitSpacingScale),
    lineHeightRule: spacingLineRule === "atLeast" ? "atLeast" : "exact"
  };
}

function textBoxParagraphFontFamily(
  paragraph: OoxmlDrawingMlTextParagraph,
  defaults: OoxmlDefaultRunProperties | undefined
): string | undefined {
  return ooxmlFontFamilyForText(undefined, {
    ascii: paragraph.paragraphMarkFontAscii ?? defaults?.fontAscii,
    complexScript:
      paragraph.paragraphMarkFontComplexScript ?? defaults?.fontComplexScript,
    eastAsia: paragraph.paragraphMarkFontEastAsia ?? defaults?.fontEastAsia,
    hAnsi: paragraph.paragraphMarkFontHAnsi ?? defaults?.fontHAnsi
  });
}

function scaledHalfPointsToPx(
  value: string | undefined,
  scale: number
): number | undefined {
  const fontSize = halfPointsToPx(value);
  return fontSize === undefined ? undefined : fontSize * scale;
}

function textBodyAutofitScale(
  drawing: OoxmlDrawingInline | OoxmlDrawingChild
): number {
  if (drawing.textBodyAutofitType === "none") {
    return 1;
  }

  const scale = numberFromString(drawing.textBodyAutofitFontScale);
  if (scale === undefined || scale <= 0) {
    return 1;
  }

  return scale / 100000;
}

function textBodyAutofitSpacingScale(
  drawing: OoxmlDrawingInline | OoxmlDrawingChild
): number {
  if (drawing.textBodyAutofitType === "none") {
    return 1;
  }

  const reduction = numberFromString(
    drawing.textBodyAutofitLineSpacingReduction
  );
  if (reduction === undefined || reduction <= 0) {
    return 1;
  }

  return Math.max(0, 1 - reduction / 100000);
}

function textBoxParagraphStyle(
  paragraph: OoxmlDrawingMlTextParagraph,
  context: DocxBlockAdapterContext,
  autofitScale: number,
  autofitSpacingScale: number
): DocxRenderParagraphStyle {
  const listLevel = numberFromString(paragraph.numberingLevel);
  const isList =
    paragraph.numberingId !== undefined && paragraph.numberingId.trim() !== "";
  const level = listLevel ?? 0;
  const styleParagraph = paragraphPropertiesFromStyleChain({
    resolvedStyleChain: paragraph.resolvedStyleChain,
    styleDefinitions: context.styleDefinitions,
    styleId: paragraph.styleId
  });
  const defaultParagraph = mergeParagraphProperties(
    context.defaultParagraphProperties,
    styleParagraph
  );
  const styleRun = runPropertiesFromStyleChain({
    resolvedStyleChain: paragraph.resolvedStyleChain,
    styleDefinitions: context.styleDefinitions,
    styleId: paragraph.styleId,
    styleType: "paragraph"
  });
  const defaultRun = mergeRunProperties(context.defaultRunProperties, styleRun);
  const numberingLevel = isList
    ? numberingLevelFromContext(
        {
          numberingId: paragraph.numberingId,
          numberingLevel: paragraph.numberingLevel
        },
        level,
        context
      )
    : undefined;
  const hanging =
    twipsToPx(paragraph.indentHanging) ??
    twipsToPx(numberingLevel?.indentHanging) ??
    twipsToPx(defaultParagraph?.indentHanging) ??
    (isList ? 18 : 0);
  const firstLine =
    twipsToPx(paragraph.indentFirstLine) ??
    twipsToPx(numberingLevel?.indentFirstLine) ??
    twipsToPx(defaultParagraph?.indentFirstLine) ??
    0;
  const indentLeft =
    twipsToPx(paragraph.indentLeft) ??
    twipsToPx(numberingLevel?.indentLeft) ??
    twipsToPx(defaultParagraph?.indentLeft) ??
    (isList ? (level + 1) * 28 : undefined);

  const lineHeight = textBoxParagraphLineHeight(
    paragraph,
    defaultParagraph,
    autofitSpacingScale
  );
  return {
    backgroundColor:
      fillFromOoxml(paragraph.shadingFill) ??
      fillFromOoxml(defaultParagraph?.shadingFill),
    fontFamily: textBoxParagraphFontFamily(paragraph, defaultRun),
    fontSizePx: scaledHalfPointsToPx(
      paragraph.paragraphMarkSize ?? defaultRun?.size,
      autofitScale
    ),
    ...lineHeight,
    marginBottomPx:
      twipsToPx(paragraph.spacingAfter ?? defaultParagraph?.spacingAfter) ?? 0,
    marginTopPx:
      twipsToPx(paragraph.spacingBefore ?? defaultParagraph?.spacingBefore) ??
      0,
    paddingLeftPx:
      isList && indentLeft !== undefined
        ? Math.max(0, indentLeft - hanging)
        : indentLeft,
    paddingRightPx: twipsToPx(
      paragraph.indentRight ?? defaultParagraph?.indentRight
    ),
    resolvedStyleChain: paragraph.resolvedStyleChain?.length
      ? paragraph.resolvedStyleChain
      : undefined,
    styleId: paragraph.styleId || undefined,
    textAlign: ooxmlHorizontalTextAlign(
      paragraph.alignment ?? defaultParagraph?.alignment
    ),
    textIndentPx: isList
      ? undefined
      : firstLine
        ? firstLine
        : hanging
          ? -hanging
          : undefined
  };
}

function textBoxTextStyle(
  run: OoxmlDrawingMlTextRun,
  paragraph: OoxmlDrawingMlTextParagraph,
  context: DocxBlockAdapterContext,
  autofitScale: number
): DocxRenderTextStyle {
  const paragraphStyleRun = runPropertiesFromStyleChain({
    resolvedStyleChain: paragraph.resolvedStyleChain,
    styleDefinitions: context.styleDefinitions,
    styleId: paragraph.styleId,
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
    runStyle
  );
  return {
    backgroundColor:
      fillFromOoxml(run.highlight) ??
      fillFromOoxml(run.shadingFill) ??
      fillFromOoxml(fallbackRun?.highlight) ??
      fillFromOoxml(fallbackRun?.shadingFill),
    baselineShiftPx: halfPointsToPx(run.position ?? fallbackRun?.position),
    bold: truthyOoxml(run.bold ?? fallbackRun?.bold),
    caps: truthyOoxml(run.caps ?? fallbackRun?.caps),
    characterSpacingPx: twipsToPx(
      run.characterSpacing ?? fallbackRun?.characterSpacing
    ),
    color: colorFromOoxml(run.color) ?? colorFromOoxml(fallbackRun?.color),
    fontFamily: ooxmlFontFamilyForText(run.text, {
      ascii: run.fontAscii ?? fallbackRun?.fontAscii,
      complexScript: run.fontComplexScript ?? fallbackRun?.fontComplexScript,
      eastAsia: run.fontEastAsia ?? fallbackRun?.fontEastAsia,
      hAnsi: run.fontHAnsi ?? fallbackRun?.fontHAnsi
    }),
    fontScaleX: percentageToRatio(
      run.characterScale ?? fallbackRun?.characterScale
    ),
    fontSizePx: scaledHalfPointsToPx(
      run.size ?? fallbackRun?.size,
      autofitScale
    ),
    hidden: truthyOoxml(run.vanish ?? fallbackRun?.vanish),
    italic: truthyOoxml(run.italic ?? fallbackRun?.italic),
    resolvedStyleChain: run.resolvedStyleChain?.length
      ? run.resolvedStyleChain
      : undefined,
    smallCaps: truthyOoxml(run.smallCaps ?? fallbackRun?.smallCaps),
    ...strikeFromOoxml(run.strike ?? fallbackRun?.strike, fallbackRun?.dstrike),
    styleId: run.styleId || undefined,
    underlineColor: colorFromOoxml(fallbackRun?.underlineColor),
    ...underlineFromOoxml(run.underline ?? fallbackRun?.underline),
    verticalAlign:
      (run.vertAlign ?? fallbackRun?.vertAlign) === "superscript"
        ? "superscript"
        : (run.vertAlign ?? fallbackRun?.vertAlign) === "subscript"
          ? "subscript"
          : undefined
  };
}

function adaptTextBoxParagraphs(
  paragraphs: OoxmlDrawingMlTextParagraph[] | undefined,
  context: DocxBlockAdapterContext,
  autofitScale: number,
  autofitSpacingScale: number
): DocxRenderTextBoxParagraph[] | undefined {
  if (!paragraphs?.length) {
    return undefined;
  }

  const numberingContext: DocxBlockAdapterContext = {
    ...context,
    listCounters: new Map<string, number>()
  };

  return paragraphs.map((paragraph) => {
    const level = numberFromString(paragraph.numberingLevel) ?? 0;
    const numberingParagraph: NumberingParagraphLike = {
      effectiveIndentHanging: paragraph.indentHanging,
      effectiveIndentLeft: paragraph.indentLeft,
      numberingId: paragraph.numberingId,
      numberingLevel: paragraph.numberingLevel
    };
    const listLabel = listLabelFromOoxml(
      numberingParagraph,
      level,
      numberingContext
    );

    return {
      inlines: (paragraph.runs ?? [])
        .filter((run) => run.text)
        .map((run) => ({
          properties: run.properties,
          raw: run.raw,
          source: run.source,
          style: textBoxTextStyle(run, paragraph, context, autofitScale),
          text: run.text ?? "",
          type: "text"
        })),
      list:
        listLabel !== undefined
          ? listMarkerFromOoxml(
              numberingParagraph,
              level,
              listLabel,
              numberingContext
            )
          : undefined,
      properties: paragraph.properties,
      raw: paragraph.raw,
      source: paragraph.source,
      style: textBoxParagraphStyle(
        paragraph,
        numberingContext,
        autofitScale,
        autofitSpacingScale
      )
    };
  });
}

function floatingObjectPosition(
  drawing: OoxmlDrawingInline
): DocxRenderFloatingObjectPosition | undefined {
  const useSimplePosition = truthyOoxml(drawing.anchorSimplePosition) === true;
  const position: DocxRenderFloatingObjectPosition = {
    allowOverlap: truthyOoxml(drawing.anchorAllowOverlap),
    behindDocument: truthyOoxml(drawing.anchorBehindDoc),
    distanceBottomPx: wordAnchorDistanceToPx(drawing.distanceBottom),
    distanceLeftPx: wordAnchorDistanceToPx(drawing.distanceLeft),
    distanceRightPx: wordAnchorDistanceToPx(drawing.distanceRight),
    distanceTopPx: wordAnchorDistanceToPx(drawing.distanceTop),
    horizontalAlign: useSimplePosition
      ? undefined
      : optionalText(drawing.positionHorizontalAlign),
    horizontalOffsetPx: useSimplePosition
      ? undefined
      : wordAnchorPositionOffsetToPx(drawing.positionHorizontalOffset),
    horizontalRelative: useSimplePosition
      ? undefined
      : optionalText(drawing.positionHorizontalRelative),
    layoutInCell: truthyOoxml(drawing.anchorLayoutInCell),
    locked: truthyOoxml(drawing.anchorLocked),
    relativeHeight: optionalNumber(drawing.anchorRelativeHeight),
    simplePositionXPx: emuToPx(drawing.simplePositionX),
    simplePositionYPx: emuToPx(drawing.simplePositionY),
    verticalAlign: useSimplePosition
      ? undefined
      : optionalText(drawing.positionVerticalAlign),
    verticalOffsetPx: useSimplePosition
      ? undefined
      : wordAnchorPositionOffsetToPx(drawing.positionVerticalOffset),
    verticalRelative: useSimplePosition
      ? undefined
      : optionalText(drawing.positionVerticalRelative),
    wrapText: optionalText(drawing.wrapText),
    wrapType: optionalText(drawing.wrapType)
  };

  return Object.values(position).some((value) => value !== undefined)
    ? position
    : undefined;
}

function childFloatingObjectPosition(
  parent: OoxmlDrawingInline,
  child: OoxmlDrawingChild
): DocxRenderFloatingObjectPosition | undefined {
  const position = floatingObjectPosition(parent);
  const childOffsetX = emuNumberToPx(
    drawingMlMappedChildOffsetEmu(parent, child, "x")
  );
  const childOffsetY = emuNumberToPx(
    drawingMlMappedChildOffsetEmu(parent, child, "y")
  );

  if (parent.drawingKind === "inline") {
    return {
      ...position,
      horizontalOffsetPx: addPx(position?.horizontalOffsetPx, childOffsetX),
      horizontalRelative: position?.horizontalRelative ?? "column",
      simplePositionXPx: addPx(position?.simplePositionXPx, childOffsetX),
      simplePositionYPx: addPx(position?.simplePositionYPx, childOffsetY),
      verticalOffsetPx: addPx(position?.verticalOffsetPx, childOffsetY),
      verticalRelative: position?.verticalRelative ?? "paragraph"
    };
  }

  if (!position) {
    return childOffsetX !== undefined || childOffsetY !== undefined
      ? {
          horizontalOffsetPx: childOffsetX,
          verticalOffsetPx: childOffsetY
        }
      : undefined;
  }

  return {
    ...position,
    horizontalOffsetPx: addPx(position.horizontalOffsetPx, childOffsetX),
    simplePositionXPx: addPx(position.simplePositionXPx, childOffsetX),
    verticalOffsetPx: addPx(position.verticalOffsetPx, childOffsetY),
    simplePositionYPx: addPx(position.simplePositionYPx, childOffsetY)
  };
}

function floatingObjectFromDrawing(
  drawing: OoxmlDrawingInline,
  index: number,
  context: DocxBlockAdapterContext,
  idPrefix: string
): DocxRenderFloatingObject {
  return {
    alt: drawing.description || drawing.shapeAlt || drawing.name || undefined,
    heightPx:
      emuToPx(drawing.extentCy) ??
      vmlShapeStyleLengthPx(drawing.shapeStyle, "height"),
    id: sourceId(idPrefix, drawing.source, index),
    kind: floatingObjectKind(drawing, context),
    metadata: drawingMetadata(drawing, context),
    position: floatingObjectPosition(drawing),
    src: docxImageSourceUrl(
      drawing.imageResolvedTarget,
      drawing.imageTarget,
      drawing.imageTargetMode,
      drawing.imageContentType,
      context.resolveResourceUrl
    ),
    text: drawing.textboxText || drawing.textPathString || undefined,
    textParagraphs: adaptTextBoxParagraphs(
      drawing.textboxParagraphs,
      context,
      textBodyAutofitScale(drawing),
      textBodyAutofitSpacingScale(drawing)
    ),
    title: drawing.name || drawing.description || undefined,
    widthPx:
      emuToPx(drawing.extentCx) ??
      vmlShapeStyleLengthPx(drawing.shapeStyle, "width")
  };
}

function floatingObjectFromDrawingChild(
  drawing: OoxmlDrawingInline,
  child: OoxmlDrawingChild,
  index: number,
  context: DocxBlockAdapterContext,
  idPrefix: string
): DocxRenderFloatingObject {
  return {
    alt:
      child.description ||
      child.name ||
      drawing.description ||
      drawing.shapeAlt ||
      drawing.name ||
      undefined,
    heightPx:
      emuNumberToPx(drawingMlMappedChildExtentEmu(drawing, child, "y")) ??
      emuToPx(drawing.extentCy),
    id: sourceId(idPrefix, child.source ?? drawing.source, index),
    kind: floatingObjectKind(child, context, drawing),
    metadata: drawingMetadata(child, context, drawing),
    position: childFloatingObjectPosition(drawing, child),
    src: docxImageSourceUrl(
      child.imageResolvedTarget,
      child.imageTarget,
      child.imageTargetMode,
      child.imageContentType,
      context.resolveResourceUrl
    ),
    text: child.textboxText || undefined,
    textParagraphs: adaptTextBoxParagraphs(
      child.textboxParagraphs,
      context,
      textBodyAutofitScale(child),
      textBodyAutofitSpacingScale(child)
    ),
    title:
      child.name ||
      child.description ||
      drawing.name ||
      drawing.description ||
      undefined,
    widthPx:
      emuNumberToPx(drawingMlMappedChildExtentEmu(drawing, child, "x")) ??
      emuToPx(drawing.extentCx)
  };
}

function collectFloatingObjectsFromInlines(
  inlines: OoxmlDocxInline[] | undefined,
  context: DocxBlockAdapterContext,
  objects: DocxRenderFloatingObject[],
  idPrefix: string
): void {
  for (const inline of inlines ?? []) {
    if (isFloatingDrawing(inline)) {
      if (inline.drawingChildren?.length) {
        for (const child of inline.drawingChildren) {
          objects.push(
            floatingObjectFromDrawingChild(
              inline,
              child,
              objects.length,
              context,
              idPrefix
            )
          );
        }
        continue;
      }
      objects.push(
        floatingObjectFromDrawing(inline, objects.length, context, idPrefix)
      );
      continue;
    }
    if ("inlines" in inline && Array.isArray(inline.inlines)) {
      collectFloatingObjectsFromInlines(
        inline.inlines as OoxmlDocxInline[],
        context,
        objects,
        idPrefix
      );
    }
  }
}

export function collectFloatingObjects(
  sourceBlocks: OoxmlDocxBlock[],
  context: DocxBlockAdapterContext,
  objects: DocxRenderFloatingObject[] = [],
  idPrefix = "float"
): DocxRenderFloatingObject[] {
  for (const block of sourceBlocks) {
    if (isParagraph(block)) {
      collectFloatingObjectsFromInlines(
        block.inlines,
        context,
        objects,
        idPrefix
      );
      continue;
    }
    if (isTable(block)) {
      for (const row of block.rows ?? []) {
        for (const cell of row.cells ?? []) {
          collectFloatingObjects(cell.blocks ?? [], context, objects, idPrefix);
        }
      }
      continue;
    }
    if ("blocks" in block && Array.isArray(block.blocks)) {
      collectFloatingObjects(
        block.blocks as OoxmlDocxBlock[],
        context,
        objects,
        idPrefix
      );
    }
  }

  return objects;
}
