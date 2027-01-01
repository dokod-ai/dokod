import type {
  PptxRenderChart,
  PptxRenderChartDataLabels,
  PptxRenderChartShapeFormatting,
  PptxRenderCrop,
  PptxRenderFill,
  PptxRenderInsets,
  PptxRenderLine,
  PptxRenderLineArrow,
  PptxRenderParagraph,
  PptxRenderPlaceholderMetadata,
  PptxRenderPresentation,
  PptxRenderRect,
  PptxRenderRelationshipMetadata,
  PptxRenderShadow,
  PptxRenderShape,
  PptxRenderTableCell,
  PptxRenderTableCellBorder,
  PptxRenderTableCellStyle,
  PptxRenderTableRow,
  PptxRenderTextRun,
  PptxRenderTextStyle
} from "@dokod/office-render/pptx/model";
import { dateText } from "@dokod/office-render/date-text";
import {
  drawingMlChildren,
  drawingMlColorAlpha,
  drawingMlColorValue,
  drawingMlFillSourceRectangle,
  drawingMlMappedChildExtentEmu,
  drawingMlMappedChildOffsetEmu,
  drawingMlObjectWithShapePropertiesTransform,
  drawingMlRenderCustomPaths,
  drawingMlRenderGeometryConnectionSites,
  drawingMlRenderGeometryGuides,
  drawingMlRenderGeometryTextRectangle,
  drawingMlRenderMetadata,
  drawingMlResolvedColorRgb,
  drawingMlResolvedOuterShadow,
  drawingMlResolvedShapeFill,
  drawingMlResolvedShapeLine,
  drawingMlShapeGeometry,
  drawingMlShapePictureFill,
  drawingMlShapeProperties,
  type OoxmlDrawingMlFill,
  type OoxmlDrawingMlObject,
  type OoxmlDrawingMlThemeColorScheme,
  type OoxmlDrawingMlThemeFormatScheme,
  ooxmlHorizontalTextAlign
} from "../shared/drawingml";
import { emuToPx, numberFromString, pt100ToPx } from "../shared/ooxml-units";
import { themeColorSchemeFromOoxml } from "../shared/theme-colors";
import { arrayOfRecords, isRecord } from "./guards";
import type {
  OoxmlPptxChartAxisSummary,
  OoxmlPptxChartSeries,
  OoxmlPptxChartSummary,
  OoxmlPptxPresentation,
  OoxmlPptxShape,
  OoxmlPptxSlidePart,
  OoxmlPptxTableCell,
  OoxmlPptxTableRow,
  OoxmlPptxTextParagraph,
  OoxmlPptxTextRun,
  OoxmlPptxTextTabStop
} from "./ooxml-pptx-types";

export interface AdaptOoxmlPptxOptions {
  resolveResourceUrl?: (
    partPath: string,
    contentType?: string
  ) => string | undefined;
}

interface PptxAdapterContext extends AdaptOoxmlPptxOptions {
  slideLayoutsByPath: Map<string, OoxmlPptxSlidePart>;
  slideMastersByPath: Map<string, OoxmlPptxSlidePart>;
  themeColorScheme?: OoxmlDrawingMlThemeColorScheme;
  themeFormatScheme?: OoxmlDrawingMlThemeFormatScheme;
}

const DEFAULT_SLIDE_WIDTH_PX = 960;
const DEFAULT_SLIDE_HEIGHT_PX = 540;
const OOXML_ANGLE_UNIT_PER_DEGREE = 60000;
const DEFAULT_PPTX_TEXT_INSET_HORIZONTAL_EMU = 91440;
const DEFAULT_PPTX_TEXT_INSET_VERTICAL_EMU = 45720;

function firstNonEmpty(
  ...values: Array<string | undefined>
): string | undefined {
  return values.find((value) => value !== undefined && value !== "");
}

function percent1000ToPercent(
  value: string | number | undefined
): number | undefined {
  const parsed = numberFromString(value);
  return parsed === undefined ? undefined : parsed / 1000;
}

function alphaToOpacity(
  value: string | number | undefined
): number | undefined {
  const parsed = numberFromString(value);
  if (parsed === undefined) {
    return undefined;
  }
  return Math.max(0, Math.min(1, parsed / 100000));
}

function spacingToPx(
  value: string | undefined,
  type: string | undefined
): number | undefined {
  return type === "points" ? pt100ToPx(value) : undefined;
}

function lineHeightFromOoxml(
  value: string | undefined,
  type: string | undefined
): number | string | undefined {
  if (type === "points") {
    const px = pt100ToPx(value);
    return px === undefined ? undefined : `${px}px`;
  }
  if (type === "percent") {
    const parsed = numberFromString(value);
    return parsed === undefined ? undefined : parsed / 100000;
  }
  return undefined;
}

function bulletFontSizeFromOoxml(
  value: string | number | undefined
): number | string | undefined {
  const parsed = numberFromString(value);
  if (parsed === undefined) {
    return undefined;
  }
  return parsed > 10000 ? `${parsed / 100000}em` : pt100ToPx(parsed);
}

function cropPctFromOoxml(
  value: string | number | undefined
): number | undefined {
  const parsed = numberFromString(value);
  return parsed === undefined ? undefined : parsed / 1000;
}

function rotationToDegrees(
  value: string | number | undefined
): number | undefined {
  const parsed = numberFromString(value);
  return parsed === undefined
    ? undefined
    : parsed / OOXML_ANGLE_UNIT_PER_DEGREE;
}

function colorFromRgb(value: string | undefined): string | undefined {
  const cleaned = value?.trim().replace(/^#/u, "");
  if (!cleaned) {
    return undefined;
  }

  const rgb = cleaned.length === 8 ? cleaned.slice(2) : cleaned;
  return /^[0-9a-f]{6}$/iu.test(rgb) ? `#${rgb.toUpperCase()}` : undefined;
}

function colorFromThemeScheme(
  scheme: string | undefined,
  themeColorScheme: OoxmlDrawingMlThemeColorScheme | undefined
): string | undefined {
  return colorFromRgb(
    drawingMlResolvedColorRgb(scheme ? { scheme } : undefined, themeColorScheme)
  );
}

function truthyOoxml(value: string | undefined): boolean {
  const trimmed = value?.trim().toLowerCase();
  return (
    Boolean(trimmed) && !["0", "false", "none", "off"].includes(trimmed ?? "")
  );
}

function booleanFromOoxml(value: string | undefined): boolean | undefined {
  return value === undefined || value === "" ? undefined : truthyOoxml(value);
}

function renderId(
  prefix: string,
  fallback: number | string,
  source?: { id?: string; name?: string }
): string {
  return `${prefix}-${source?.id || source?.name || fallback}`.replace(
    /[^a-z0-9_-]+/giu,
    "-"
  );
}

function relationshipMetadata(fields: {
  contentType?: string;
  relationshipId?: string;
  relationshipType?: string;
  resolvedTarget?: string;
  target?: string;
  targetMode?: string;
}): PptxRenderRelationshipMetadata | undefined {
  const metadata: PptxRenderRelationshipMetadata = {
    contentType: fields.contentType || undefined,
    relationshipId: fields.relationshipId || undefined,
    relationshipType: fields.relationshipType || undefined,
    resolvedTarget: fields.resolvedTarget || undefined,
    target: fields.target || undefined,
    targetMode: fields.targetMode || undefined
  };
  return Object.values(metadata).some((value) => value !== undefined)
    ? metadata
    : undefined;
}

function placeholderMetadata(
  shape: OoxmlPptxShape
): PptxRenderPlaceholderMetadata | undefined {
  const metadata: PptxRenderPlaceholderMetadata = {
    index: shape.placeholderIndex || undefined,
    orientation: shape.placeholderOrientation || undefined,
    size: shape.placeholderSize || undefined,
    sourcePartPath: shape.placeholderSourcePartPath || undefined,
    sourceShapeId: shape.placeholderSourceShapeId || undefined,
    sourceShapeName: shape.placeholderSourceShapeName || undefined,
    type: shape.placeholderType || undefined
  };
  return Object.values(metadata).some((value) => value !== undefined)
    ? metadata
    : undefined;
}

function drawingMlTransformObject(shape: OoxmlPptxShape): OoxmlDrawingMlObject {
  const structured = drawingMlObjectWithShapePropertiesTransform(shape);
  return {
    ...structured,
    transformCx: firstNonEmpty(
      shape.effectiveTransformCx,
      structured.transformCx
    ),
    transformCy: firstNonEmpty(
      shape.effectiveTransformCy,
      structured.transformCy
    ),
    transformFlipHorizontal: firstNonEmpty(
      shape.effectiveTransformFlipHorizontal,
      structured.transformFlipHorizontal
    ),
    transformFlipVertical: firstNonEmpty(
      shape.effectiveTransformFlipVertical,
      structured.transformFlipVertical
    ),
    transformRotation: firstNonEmpty(
      shape.effectiveTransformRotation,
      structured.transformRotation
    ),
    transformX: firstNonEmpty(shape.effectiveTransformX, structured.transformX),
    transformY: firstNonEmpty(shape.effectiveTransformY, structured.transformY)
  };
}

function shapeRect(
  shape: OoxmlPptxShape,
  groupParent?: OoxmlPptxShape
): PptxRenderRect {
  const mappedShape = drawingMlTransformObject(shape);
  const mappedGroupParent = groupParent
    ? drawingMlTransformObject(groupParent)
    : undefined;
  const mappedX = mappedGroupParent
    ? drawingMlMappedChildOffsetEmu(mappedGroupParent, mappedShape, "x")
    : undefined;
  const mappedY = mappedGroupParent
    ? drawingMlMappedChildOffsetEmu(mappedGroupParent, mappedShape, "y")
    : undefined;
  const mappedCx = mappedGroupParent
    ? drawingMlMappedChildExtentEmu(mappedGroupParent, mappedShape, "x")
    : undefined;
  const mappedCy = mappedGroupParent
    ? drawingMlMappedChildExtentEmu(mappedGroupParent, mappedShape, "y")
    : undefined;

  return {
    heightPx: emuToPx(mappedCy ?? mappedShape.transformCy) ?? 0,
    rotationDeg: rotationToDegrees(mappedShape.transformRotation),
    widthPx: emuToPx(mappedCx ?? mappedShape.transformCx) ?? 0,
    xPx: emuToPx(mappedX ?? mappedShape.transformX) ?? 0,
    yPx: emuToPx(mappedY ?? mappedShape.transformY) ?? 0
  };
}

function shapeFlipHorizontal(shape: OoxmlPptxShape): boolean | undefined {
  return (
    truthyOoxml(drawingMlTransformObject(shape).transformFlipHorizontal) ||
    undefined
  );
}

function shapeFlipVertical(shape: OoxmlPptxShape): boolean | undefined {
  return (
    truthyOoxml(drawingMlTransformObject(shape).transformFlipVertical) ||
    undefined
  );
}

function colorFromDrawingMlColor(
  color: OoxmlDrawingMlFill["color"],
  themeColorScheme: OoxmlDrawingMlThemeColorScheme | undefined
): string | undefined {
  return colorFromRgb(
    drawingMlResolvedColorRgb(color, themeColorScheme) ??
      drawingMlColorValue(color)
  );
}

function opacityFromDrawingMlColor(
  color: OoxmlDrawingMlFill["color"]
): number | undefined {
  return alphaToOpacity(drawingMlColorAlpha(color));
}

function drawingMlGradientOffset(
  value: string | number | undefined
): number | undefined {
  const parsed = numberFromString(value);
  return parsed === undefined ? undefined : parsed / 100000;
}

function renderFillFromDrawingMl(
  fill: OoxmlDrawingMlFill | undefined,
  themeColorScheme: OoxmlDrawingMlThemeColorScheme | undefined,
  imageSrc?: string
): PptxRenderFill | undefined {
  if (!fill) {
    return undefined;
  }

  const color = colorFromDrawingMlColor(fill.color, themeColorScheme);
  const opacity = opacityFromDrawingMlColor(fill.color);
  switch (fill.type) {
    case "none":
    case "noFill":
      return { type: "none" };
    case "gradFill":
    case "gradient": {
      const stops = (fill.gradientStops ?? []).flatMap((stop) => {
        const stopColor = colorFromDrawingMlColor(stop.color, themeColorScheme);
        const offset = drawingMlGradientOffset(stop.position);
        return stopColor && offset !== undefined
          ? [
              {
                color: stopColor,
                offset,
                opacity: opacityFromDrawingMlColor(stop.color)
              }
            ]
          : [];
      });
      stops.sort((left, right) => left.offset - right.offset);
      return {
        ...(color ? { color } : {}),
        gradient: {
          angleDeg: rotationToDegrees(fill.gradientAngle),
          stops: stops.length > 0 ? stops : undefined
        },
        ...(opacity === undefined ? {} : { opacity }),
        type: "gradient"
      };
    }
    case "pattFill":
    case "pattern": {
      const foregroundColor =
        colorFromDrawingMlColor(
          fill.patternForegroundColor,
          themeColorScheme
        ) ?? color;
      const backgroundColor = colorFromDrawingMlColor(
        fill.patternBackgroundColor,
        themeColorScheme
      );
      return {
        ...(foregroundColor ? { color: foregroundColor } : {}),
        ...(opacity === undefined ? {} : { opacity }),
        pattern: {
          backgroundColor,
          foregroundColor,
          preset: fill.patternPreset || undefined
        },
        type: "pattern"
      };
    }
    case "blip":
    case "blipFill":
      return {
        ...(color ? { color } : {}),
        ...(imageSrc ? { imageSrc } : {}),
        ...(opacity === undefined ? {} : { opacity }),
        type: "image"
      };
    case "solid":
    case "solidFill":
    case "":
    case undefined:
      return color
        ? {
            color,
            ...(opacity === undefined ? {} : { opacity }),
            type: "solid"
          }
        : undefined;
    default:
      return color
        ? {
            color,
            ...(opacity === undefined ? {} : { opacity }),
            type: "solid"
          }
        : undefined;
  }
}

function shapeBlipFillImageSrc(
  shape: OoxmlPptxShape,
  context: PptxAdapterContext,
  fill: OoxmlDrawingMlFill | undefined
): string | undefined {
  const fillType = shape.effectiveFillType || shape.fillType || fill?.type;
  if (fillType !== "blip" && fillType !== "blipFill" && !fill?.blip) {
    return undefined;
  }
  return shape.imageResolvedTarget
    ? context.resolveResourceUrl?.(
        shape.imageResolvedTarget,
        shape.imageContentType
      )
    : undefined;
}

function shapeFill(
  shape: OoxmlPptxShape,
  context: PptxAdapterContext,
  groupParent?: OoxmlPptxShape
): PptxRenderFill | undefined {
  const fillType = shape.effectiveFillType || shape.fillType;
  const drawingMlFill = drawingMlResolvedShapeFill(
    shape,
    context.themeFormatScheme,
    groupParent
  );
  const structuredFill = renderFillFromDrawingMl(
    drawingMlFill,
    context.themeColorScheme,
    shapeBlipFillImageSrc(shape, context, drawingMlFill)
  );
  if (fillType === "none" || fillType === "noFill") {
    return { type: "none" };
  }

  const color =
    colorFromRgb(
      shape.effectiveFillColorResolvedRgb ||
        shape.effectiveFillColorRgb ||
        shape.fillColorResolvedRgb ||
        shape.fillColorRgb
    ) ??
    colorFromThemeScheme(
      shape.effectiveFillColorScheme || shape.fillColorScheme,
      context.themeColorScheme
    );
  const opacity = alphaToOpacity(
    shape.effectiveFillColorAlpha || shape.fillColorAlpha
  );

  if (fillType === "gradient" || fillType === "gradFill") {
    return structuredFill?.type === "gradient"
      ? {
          ...structuredFill,
          ...(color ? { color } : {}),
          ...(opacity === undefined ? {} : { opacity })
        }
      : {
          ...(color ? { color } : {}),
          ...(opacity === undefined ? {} : { opacity }),
          type: "gradient"
        };
  }

  if (fillType === "pattern" || fillType === "pattFill") {
    return structuredFill?.type === "pattern"
      ? {
          ...structuredFill,
          ...(color ? { color } : {}),
          ...(opacity === undefined ? {} : { opacity })
        }
      : {
          ...(color ? { color, pattern: { foregroundColor: color } } : {}),
          ...(opacity === undefined ? {} : { opacity }),
          type: "pattern"
        };
  }

  if (fillType === "blip" || fillType === "blipFill") {
    return structuredFill?.type === "image"
      ? {
          ...structuredFill,
          ...(color ? { color } : {}),
          ...(opacity === undefined ? {} : { opacity })
        }
      : {
          ...(color ? { color } : {}),
          ...(shape.imageResolvedTarget
            ? {
                imageSrc: context.resolveResourceUrl?.(
                  shape.imageResolvedTarget,
                  shape.imageContentType
                )
              }
            : {}),
          ...(opacity === undefined ? {} : { opacity }),
          type: "image"
        };
  }

  return color
    ? {
        color,
        ...(opacity === undefined ? {} : { opacity }),
        type: "solid"
      }
    : structuredFill;
}

function lineArrowFromOoxml(
  value: string | undefined
): PptxRenderLineArrow | undefined {
  if (
    value === "arrow" ||
    value === "diamond" ||
    value === "oval" ||
    value === "stealth" ||
    value === "triangle"
  ) {
    return value;
  }
  return undefined;
}

function shapeLine(
  shape: OoxmlPptxShape,
  context: PptxAdapterContext
): PptxRenderLine | undefined {
  const lineType = shape.effectiveLineFillType || shape.lineFillType;
  if (lineType === "none" || lineType === "noFill") {
    return undefined;
  }

  const drawingMlLine = lineFromDrawingMl(shape, context);
  const beginArrow = lineArrowFromOoxml(
    shape.effectiveLineHeadEndType || shape.lineHeadEndType
  );
  const color =
    colorFromRgb(
      shape.effectiveLineColorResolvedRgb ||
        shape.effectiveLineColorRgb ||
        shape.lineColorResolvedRgb ||
        shape.lineColorRgb
    ) ??
    colorFromThemeScheme(
      shape.effectiveLineColorScheme || shape.lineColorScheme,
      context.themeColorScheme
    );
  const endArrow = lineArrowFromOoxml(
    shape.effectiveLineTailEndType || shape.lineTailEndType
  );
  const widthPx = emuToPx(shape.effectiveLineWidth || shape.lineWidth);
  if (!color && !widthPx && !beginArrow && !endArrow) {
    return drawingMlLine;
  }

  return {
    alignment: drawingMlLine?.alignment,
    beginArrow: beginArrow ?? drawingMlLine?.beginArrow,
    cap: drawingMlLine?.cap,
    color: color ?? drawingMlLine?.color,
    compound: drawingMlLine?.compound,
    dash:
      shape.effectiveLineDash ||
      shape.lineDash ||
      drawingMlLine?.dash ||
      undefined,
    endArrow: endArrow ?? drawingMlLine?.endArrow,
    opacity:
      alphaToOpacity(shape.effectiveLineColorAlpha || shape.lineColorAlpha) ??
      drawingMlLine?.opacity,
    widthPx: widthPx ?? drawingMlLine?.widthPx
  };
}

function imageCropFromOoxml(shape: OoxmlPptxShape): PptxRenderCrop {
  const structuredBlip = drawingMlFillSourceRectangle(
    drawingMlShapePictureFill(shape)
  );
  return {
    bottomPct: cropPctFromOoxml(
      shape.imageCropBottom ?? structuredBlip?.sourceRectangleBottom
    ),
    leftPct: cropPctFromOoxml(
      shape.imageCropLeft ?? structuredBlip?.sourceRectangleLeft
    ),
    rightPct: cropPctFromOoxml(
      shape.imageCropRight ?? structuredBlip?.sourceRectangleRight
    ),
    topPct: cropPctFromOoxml(
      shape.imageCropTop ?? structuredBlip?.sourceRectangleTop
    )
  };
}

function lineFromDrawingMl(
  shape: OoxmlPptxShape,
  context: PptxAdapterContext
): PptxRenderLine | undefined {
  const line = drawingMlResolvedShapeLine(shape, context.themeFormatScheme);
  if (!line) {
    return undefined;
  }
  if (line.fill?.type === "none" || line.fill?.type === "noFill") {
    return undefined;
  }

  const beginArrow = lineArrowFromOoxml(line.headEnd?.type);
  const color = colorFromDrawingMlColor(
    line.fill?.color,
    context.themeColorScheme
  );
  const endArrow = lineArrowFromOoxml(line.tailEnd?.type);
  const widthPx = emuToPx(line.width);
  if (
    !color &&
    !widthPx &&
    !beginArrow &&
    !endArrow &&
    !line.presetDash &&
    !line.alignment &&
    !line.cap &&
    !line.compound
  ) {
    return undefined;
  }

  return {
    alignment: line.alignment || undefined,
    beginArrow,
    cap: line.cap || undefined,
    color,
    compound: line.compound || undefined,
    dash: line.presetDash || line.customDash?.[0]?.dash || undefined,
    endArrow,
    opacity: opacityFromDrawingMlColor(line.fill?.color),
    widthPx
  };
}

function shapeShadow(
  shape: OoxmlPptxShape,
  context: PptxAdapterContext
): PptxRenderShadow | undefined {
  const distancePx = emuToPx(
    shape.effectiveShadowDistance || shape.shadowDistance
  );
  const directionDeg = rotationToDegrees(
    shape.effectiveShadowDirection || shape.shadowDirection
  );
  const blurPx = emuToPx(
    shape.effectiveShadowBlurRadius || shape.shadowBlurRadius
  );
  const color =
    colorFromRgb(
      shape.effectiveShadowColorResolvedRgb ||
        shape.effectiveShadowColorRgb ||
        shape.shadowColorResolvedRgb ||
        shape.shadowColorRgb
    ) ??
    colorFromThemeScheme(
      shape.effectiveShadowColorScheme || shape.shadowColorScheme,
      context.themeColorScheme
    );
  const opacity = alphaToOpacity(
    shape.effectiveShadowColorAlpha || shape.shadowColorAlpha
  );
  if (!distancePx && !blurPx && !color && opacity === undefined) {
    return shadowFromDrawingMl(shape, context);
  }

  const angle = ((directionDeg ?? 45) * Math.PI) / 180;
  return {
    blurPx,
    color,
    offsetXPx:
      distancePx === undefined ? undefined : Math.cos(angle) * distancePx,
    offsetYPx:
      distancePx === undefined ? undefined : Math.sin(angle) * distancePx,
    opacity
  };
}

function shapeShadowMetadata(
  shape: OoxmlPptxShape
): PptxRenderShape["shadowMetadata"] {
  const alignment = shape.effectiveShadowAlignment || shape.shadowAlignment;
  const rotationWithShape =
    shape.effectiveShadowRotationWithShape || shape.shadowRotationWithShape;
  return alignment || rotationWithShape
    ? {
        alignment: alignment || undefined,
        rotationWithShape: rotationWithShape || undefined
      }
    : undefined;
}

function shadowFromDrawingMl(
  shape: OoxmlPptxShape,
  context: PptxAdapterContext
): PptxRenderShadow | undefined {
  const shadow = drawingMlResolvedOuterShadow(shape, context.themeFormatScheme);
  if (!shadow) {
    return undefined;
  }

  const distancePx = emuToPx(shadow.distance);
  const directionDeg = rotationToDegrees(shadow.direction);
  const blurPx = emuToPx(shadow.blurRadius);
  const color = colorFromDrawingMlColor(shadow.color, context.themeColorScheme);
  const opacity = opacityFromDrawingMlColor(shadow.color);
  if (!distancePx && !blurPx && !color && opacity === undefined) {
    return undefined;
  }

  const angle = ((directionDeg ?? 45) * Math.PI) / 180;
  return {
    blurPx,
    color,
    offsetXPx:
      distancePx === undefined ? undefined : Math.cos(angle) * distancePx,
    offsetYPx:
      distancePx === undefined ? undefined : Math.sin(angle) * distancePx,
    opacity
  };
}

function shapeGeometryPreset(shape: OoxmlPptxShape): string | undefined {
  return (
    shape.effectivePresetGeometry ||
    shape.presetGeometry ||
    drawingMlShapeGeometry(shape)?.preset ||
    (shape.shapeKind === "cxnSp" ? "line" : undefined)
  );
}

function shapeGeometry(shape: OoxmlPptxShape) {
  const drawingMlGeometry = drawingMlShapeGeometry(shape);
  const customPaths = drawingMlRenderCustomPaths(shape);
  const adjustments = drawingMlRenderGeometryGuides(
    drawingMlGeometry?.adjustments
  );
  const connectionSites = drawingMlRenderGeometryConnectionSites(
    drawingMlGeometry?.connectionSites
  );
  const guides = drawingMlRenderGeometryGuides(drawingMlGeometry?.guides);
  const textRectangle = drawingMlRenderGeometryTextRectangle(
    drawingMlGeometry?.textRectangle
  );
  const preset = shapeGeometryPreset(shape);
  return preset ||
    customPaths ||
    adjustments ||
    connectionSites ||
    guides ||
    textRectangle
    ? {
        adjustments,
        connectionSites,
        customPaths,
        guides,
        preset,
        textRectangle
      }
    : undefined;
}

function alignmentFromOoxml(
  value: string | undefined
): PptxRenderParagraph["alignment"] {
  return ooxmlHorizontalTextAlign(value) ?? "left";
}

function runStyle(
  run: OoxmlPptxTextRun,
  paragraph: OoxmlPptxTextParagraph
): PptxRenderTextStyle {
  const caps = firstNonEmpty(
    run.effectiveCaps,
    run.caps,
    paragraph.effectiveDefaultCaps
  );
  return {
    baselineShiftPercent: percent1000ToPercent(
      firstNonEmpty(
        run.effectiveBaseline,
        run.baseline,
        paragraph.effectiveDefaultBaseline
      )
    ),
    bold: truthyOoxml(
      firstNonEmpty(run.effectiveBold, run.bold, paragraph.effectiveDefaultBold)
    ),
    color: colorFromRgb(
      firstNonEmpty(
        run.effectiveFillColorResolvedRgb,
        run.effectiveFillColorRgb,
        run.fillColorResolvedRgb,
        run.fillColorRgb,
        paragraph.effectiveDefaultFillColorResolvedRgb,
        paragraph.effectiveDefaultFillColorRgb
      )
    ),
    fillType: firstNonEmpty(
      run.effectiveFillType,
      run.fillType,
      paragraph.effectiveDefaultFillType
    ),
    fontFamily: firstNonEmpty(
      run.effectiveFontFace,
      run.fontFace,
      paragraph.effectiveDefaultFontFace
    ),
    fontSizePx: pt100ToPx(
      firstNonEmpty(
        run.effectiveFontSize,
        run.fontSize,
        paragraph.effectiveDefaultFontSize
      )
    ),
    fontVariantCaps: caps === "small" ? "small-caps" : undefined,
    italic: truthyOoxml(
      firstNonEmpty(
        run.effectiveItalic,
        run.italic,
        paragraph.effectiveDefaultItalic
      )
    ),
    letterSpacingPx: pt100ToPx(
      firstNonEmpty(
        run.effectiveCharacterSpacing,
        run.characterSpacing,
        paragraph.effectiveDefaultCharacterSpacing
      )
    ),
    opacity: alphaToOpacity(
      firstNonEmpty(
        run.effectiveFillColorAlpha,
        run.fillColorAlpha,
        paragraph.effectiveDefaultFillColorAlpha
      )
    ),
    strike: truthyOoxml(firstNonEmpty(run.effectiveStrike, run.strike)),
    textTransform: caps === "all" ? "uppercase" : undefined,
    underline: truthyOoxml(firstNonEmpty(run.effectiveUnderline, run.underline))
  };
}

function runHyperlink(run: OoxmlPptxTextRun): PptxRenderTextRun["hyperlink"] {
  if (
    !run.hyperlinkRelationshipId &&
    !run.hyperlinkAction &&
    !run.hyperlinkTooltip
  ) {
    return undefined;
  }
  return {
    action: run.hyperlinkAction || undefined,
    relationshipId: run.hyperlinkRelationshipId || undefined,
    tooltip: run.hyperlinkTooltip || undefined
  };
}

function textRunsFromParagraph(
  paragraph: OoxmlPptxTextParagraph,
  paragraphIndex: number
): PptxRenderTextRun[] {
  const runs = arrayOfRecords<OoxmlPptxTextRun>(paragraph.runs).map(
    (run, runIndex) => ({
      hyperlink: runHyperlink(run),
      id: renderId("run", `${paragraphIndex}-${runIndex}-${run.text ?? ""}`),
      language: firstNonEmpty(run.effectiveLanguage, run.language),
      properties: run.properties,
      raw: run.raw,
      source: run.source,
      style: runStyle(run, paragraph),
      text: run.text ?? ""
    })
  );

  if (runs.length > 0) {
    return runs;
  }

  return [
    {
      id: renderId("run", `${paragraphIndex}-fallback-${paragraph.text ?? ""}`),
      style: runStyle({}, paragraph),
      text: paragraph.text ?? ""
    }
  ];
}

function paragraphLevel(paragraph: OoxmlPptxTextParagraph): number {
  return Math.max(0, Math.round(numberFromString(paragraph.level) ?? 0));
}

function alphaNumber(value: number, uppercase: boolean): string {
  let remaining = Math.max(1, Math.round(value));
  let result = "";
  while (remaining > 0) {
    remaining -= 1;
    result =
      String.fromCharCode((uppercase ? 65 : 97) + (remaining % 26)) + result;
    remaining = Math.floor(remaining / 26);
  }
  return result;
}

function romanNumber(value: number, uppercase: boolean): string {
  const numerals: Array<[number, string]> = [
    [1000, "M"],
    [900, "CM"],
    [500, "D"],
    [400, "CD"],
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"]
  ];
  let remaining = Math.max(1, Math.min(3999, Math.round(value)));
  let result = "";
  for (const [amount, numeral] of numerals) {
    while (remaining >= amount) {
      result += numeral;
      remaining -= amount;
    }
  }
  return uppercase ? result : result.toLowerCase();
}

function autoNumberMarker(type: string | undefined, value: number): string {
  const normalized = type?.toLowerCase() ?? "";
  const base = normalized.includes("alphauc")
    ? alphaNumber(value, true)
    : normalized.includes("alphalc")
      ? alphaNumber(value, false)
      : normalized.includes("romanuc")
        ? romanNumber(value, true)
        : normalized.includes("romanlc")
          ? romanNumber(value, false)
          : `${value}`;
  return normalized.includes("parenr") ? `${base})` : `${base}.`;
}

function paragraphTabStopsFromOoxml(
  paragraph: OoxmlPptxTextParagraph
): PptxRenderParagraph["tabStops"] {
  const tabStops = arrayOfRecords<OoxmlPptxTextTabStop>(
    paragraph.tabStops
  ).flatMap((tabStop) => {
    const positionPx = emuToPx(tabStop.position);
    return positionPx === undefined && !tabStop.alignment
      ? []
      : [
          {
            alignment: tabStop.alignment || undefined,
            positionPx,
            ...(tabStop.raw ? { raw: tabStop.raw } : {}),
            ...(tabStop.source ? { source: tabStop.source } : {})
          }
        ];
  });
  return tabStops.length > 0 ? tabStops : undefined;
}

function inheritedParagraphValue(
  local: string | undefined,
  effective: string | undefined,
  allowInherited: boolean
): string | undefined {
  return (
    firstNonEmpty(local) ??
    (allowInherited ? firstNonEmpty(effective) : undefined)
  );
}

/** PowerPoint shows no bullet on an empty line and leaves it out of the numbering. */
function paragraphBulletType(
  paragraph: OoxmlPptxTextParagraph,
  allowInherited: boolean
): string | undefined {
  return paragraph.text
    ? inheritedParagraphValue(
        paragraph.bulletType,
        paragraph.effectiveBulletType,
        allowInherited
      )
    : undefined;
}

function paragraphFromOoxml(
  paragraph: OoxmlPptxTextParagraph,
  index: number,
  marker?: string,
  options: ParagraphsFromOoxmlOptions = {}
): PptxRenderParagraph {
  const allowInheritedBullet = options.allowInheritedBullet === true;
  const allowInheritedSpacing = options.allowInheritedSpacing === true;
  const bulletType = paragraphBulletType(paragraph, allowInheritedBullet);
  const bulletCharacter = inheritedParagraphValue(
    paragraph.bulletCharacter,
    paragraph.effectiveBulletCharacter,
    allowInheritedBullet
  );
  const bulletSize = inheritedParagraphValue(
    paragraph.bulletSize,
    paragraph.effectiveBulletSize,
    allowInheritedBullet
  );
  const spacingAfter = inheritedParagraphValue(
    paragraph.spacingAfter,
    paragraph.effectiveSpacingAfter,
    allowInheritedSpacing
  );
  const spacingAfterType = inheritedParagraphValue(
    paragraph.spacingAfterType,
    paragraph.effectiveSpacingAfterType,
    allowInheritedSpacing
  );
  const spacingBefore = inheritedParagraphValue(
    paragraph.spacingBefore,
    paragraph.effectiveSpacingBefore,
    allowInheritedSpacing
  );
  const spacingBeforeType = inheritedParagraphValue(
    paragraph.spacingBeforeType,
    paragraph.effectiveSpacingBeforeType,
    allowInheritedSpacing
  );
  const level = paragraphLevel(paragraph);

  return {
    alignment: alignmentFromOoxml(
      firstNonEmpty(paragraph.effectiveAlignment, paragraph.alignment)
    ),
    bullet:
      bulletType && bulletType !== "none"
        ? {
            character: (marker ?? bulletCharacter) || undefined,
            fontFamily: firstNonEmpty(
              paragraph.effectiveBulletFont,
              paragraph.bulletFont
            ),
            fontSize: bulletFontSizeFromOoxml(bulletSize),
            level
          }
        : undefined,
    id: renderId("paragraph", `${index}-${paragraph.text ?? ""}`),
    lineHeight: lineHeightFromOoxml(
      firstNonEmpty(paragraph.effectiveLineSpacing, paragraph.lineSpacing),
      firstNonEmpty(
        paragraph.effectiveLineSpacingType,
        paragraph.lineSpacingType
      )
    ),
    marginBottomPx: spacingToPx(spacingAfter, spacingAfterType),
    marginLeftPx: emuToPx(
      inheritedParagraphValue(
        paragraph.marginLeft,
        paragraph.effectiveMarginLeft,
        allowInheritedBullet
      )
    ),
    marginTopPx:
      index === 0 ? undefined : spacingToPx(spacingBefore, spacingBeforeType),
    appliedStyleSources: paragraph.appliedStyleSources,
    properties: paragraph.properties,
    raw: paragraph.raw,
    runs: textRunsFromParagraph(paragraph, index),
    source: paragraph.source,
    tabStops: paragraphTabStopsFromOoxml(paragraph),
    textIndentPx: emuToPx(
      inheritedParagraphValue(
        paragraph.indent,
        paragraph.effectiveIndent,
        allowInheritedBullet
      )
    )
  };
}

interface ParagraphsFromOoxmlOptions {
  allowInheritedBullet?: boolean;
  allowInheritedSpacing?: boolean;
}

function paragraphsFromOoxml(
  paragraphs: OoxmlPptxTextParagraph[] | undefined,
  fallbackText?: string,
  options: ParagraphsFromOoxmlOptions = {}
): PptxRenderParagraph[] {
  const counters: number[] = [];
  const renderedParagraphs = arrayOfRecords<OoxmlPptxTextParagraph>(
    paragraphs
  ).map((paragraph, index) => {
    const allowInheritedBullet = options.allowInheritedBullet === true;
    const level = paragraphLevel(paragraph);
    const bulletType = paragraphBulletType(paragraph, allowInheritedBullet);
    let marker: string | undefined;
    if (bulletType === "autoNumber") {
      const startAt = Math.max(
        1,
        Math.round(
          numberFromString(
            inheritedParagraphValue(
              paragraph.bulletAutoNumberStartAt,
              paragraph.effectiveBulletAutoNumberStartAt,
              allowInheritedBullet
            )
          ) ?? 1
        )
      );
      counters[level] =
        counters[level] === undefined || counters[level] === 0
          ? startAt
          : counters[level] + 1;
      marker = autoNumberMarker(
        inheritedParagraphValue(
          paragraph.bulletAutoNumberType,
          paragraph.effectiveBulletAutoNumberType,
          allowInheritedBullet
        ),
        counters[level]
      );
    }
    counters.length = Math.max(counters.length, level + 1);
    for (
      let resetIndex = level + 1;
      resetIndex < counters.length;
      resetIndex += 1
    ) {
      counters[resetIndex] = 0;
    }
    return paragraphFromOoxml(paragraph, index, marker, options);
  });
  if (renderedParagraphs.length > 0) {
    return renderedParagraphs;
  }

  return fallbackText
    ? [
        {
          alignment: "left",
          id: renderId("paragraph", `fallback-${fallbackText}`),
          runs: [
            {
              id: renderId("run", `fallback-${fallbackText}`),
              style: {},
              text: fallbackText
            }
          ]
        }
      ]
    : [];
}

interface PptxTextBodyStyle {
  autofit?: {
    fontScale?: number;
    lineSpacingReduction?: number;
    type?: string;
  };
  horizontalOverflow?: string;
  insets?: PptxRenderInsets;
  textAnchorCenter?: boolean;
  textRotationDeg?: number;
  verticalText?: string;
  verticalOverflow?: string;
  verticalAnchor?: "bottom" | "middle" | "top";
  wrap?: string;
}

function textVerticalAnchorFromOoxml(
  value: string | undefined
): PptxTextBodyStyle["verticalAnchor"] {
  if (value === "b" || value === "bottom") {
    return "bottom";
  }
  if (value === "ctr" || value === "mid" || value === "middle") {
    return "middle";
  }
  if (value === "t" || value === "top") {
    return "top";
  }
  return undefined;
}

function textInsetsFromOoxmlFields(
  left: string | undefined,
  top: string | undefined,
  right: string | undefined,
  bottom: string | undefined
): PptxRenderInsets {
  return {
    bottomPx: emuToPx(bottom || DEFAULT_PPTX_TEXT_INSET_VERTICAL_EMU),
    leftPx: emuToPx(left || DEFAULT_PPTX_TEXT_INSET_HORIZONTAL_EMU),
    rightPx: emuToPx(right || DEFAULT_PPTX_TEXT_INSET_HORIZONTAL_EMU),
    topPx: emuToPx(top || DEFAULT_PPTX_TEXT_INSET_VERTICAL_EMU)
  };
}

function ooxmlPercentageToRatio(value: string | undefined): number | undefined {
  const parsed = numberFromString(value);
  return parsed === undefined ? undefined : parsed / 100000;
}

function tableCellBorderFromOoxml(
  color: string | undefined,
  colorScheme: string | undefined,
  alpha: string | undefined,
  width: string | undefined,
  fillType: string | undefined,
  dash: string | undefined,
  cap: string | undefined,
  compound: string | undefined,
  alignment: string | undefined,
  themeColorScheme: OoxmlDrawingMlThemeColorScheme | undefined
): PptxRenderTableCellBorder | undefined {
  if (fillType === "none" || fillType === "noFill") {
    return { colorScheme: colorScheme || undefined, fillType };
  }

  const border: PptxRenderTableCellBorder = {
    alignment: alignment || undefined,
    cap: cap || undefined,
    color:
      colorFromRgb(color) ??
      colorFromThemeScheme(colorScheme, themeColorScheme),
    colorScheme: colorScheme || undefined,
    compound: compound || undefined,
    dash: dash || undefined,
    fillType: fillType || undefined,
    opacity: alphaToOpacity(alpha),
    widthPx: emuToPx(width)
  };
  return border.alignment ||
    border.cap ||
    border.color ||
    border.colorScheme ||
    border.compound ||
    border.dash ||
    border.fillType ||
    border.opacity !== undefined ||
    border.widthPx !== undefined
    ? border
    : undefined;
}

function tableCellStyleFromOoxml(
  cell: OoxmlPptxTableCell,
  themeColorScheme: OoxmlDrawingMlThemeColorScheme | undefined
): PptxRenderTableCellStyle | undefined {
  const backgroundColor =
    colorFromRgb(cell.fillColorResolvedRgb || cell.fillColorRgb) ??
    colorFromThemeScheme(cell.fillColorScheme, themeColorScheme);
  const borderColor =
    colorFromRgb(cell.borderColorResolvedRgb || cell.borderColorRgb) ??
    colorFromThemeScheme(cell.borderColorScheme, themeColorScheme);
  const backgroundOpacity = alphaToOpacity(cell.fillColorAlpha);
  const borderOpacity = alphaToOpacity(cell.borderColorAlpha);
  const borders = {
    bottom: tableCellBorderFromOoxml(
      cell.borderBottomColorResolvedRgb ||
        cell.borderBottomColorRgb ||
        cell.borderColorResolvedRgb ||
        cell.borderColorRgb,
      cell.borderBottomColorScheme || cell.borderColorScheme,
      cell.borderBottomColorAlpha || cell.borderColorAlpha,
      cell.borderBottomWidth,
      cell.borderBottomFillType,
      cell.borderBottomDash,
      cell.borderBottomCap,
      cell.borderBottomCompound,
      cell.borderBottomAlignment,
      themeColorScheme
    ),
    diagonalBlToTr: tableCellBorderFromOoxml(
      cell.borderDiagonalBlToTrColorResolvedRgb ||
        cell.borderDiagonalBlToTrColorRgb ||
        cell.borderColorResolvedRgb ||
        cell.borderColorRgb,
      cell.borderDiagonalBlToTrColorScheme || cell.borderColorScheme,
      cell.borderDiagonalBlToTrColorAlpha || cell.borderColorAlpha,
      cell.borderDiagonalBlToTrWidth,
      cell.borderDiagonalBlToTrFillType,
      cell.borderDiagonalBlToTrDash,
      cell.borderDiagonalBlToTrCap,
      cell.borderDiagonalBlToTrCompound,
      cell.borderDiagonalBlToTrAlignment,
      themeColorScheme
    ),
    diagonalTlToBr: tableCellBorderFromOoxml(
      cell.borderDiagonalTlToBrColorResolvedRgb ||
        cell.borderDiagonalTlToBrColorRgb ||
        cell.borderColorResolvedRgb ||
        cell.borderColorRgb,
      cell.borderDiagonalTlToBrColorScheme || cell.borderColorScheme,
      cell.borderDiagonalTlToBrColorAlpha || cell.borderColorAlpha,
      cell.borderDiagonalTlToBrWidth,
      cell.borderDiagonalTlToBrFillType,
      cell.borderDiagonalTlToBrDash,
      cell.borderDiagonalTlToBrCap,
      cell.borderDiagonalTlToBrCompound,
      cell.borderDiagonalTlToBrAlignment,
      themeColorScheme
    ),
    left: tableCellBorderFromOoxml(
      cell.borderLeftColorResolvedRgb ||
        cell.borderLeftColorRgb ||
        cell.borderColorResolvedRgb ||
        cell.borderColorRgb,
      cell.borderLeftColorScheme || cell.borderColorScheme,
      cell.borderLeftColorAlpha || cell.borderColorAlpha,
      cell.borderLeftWidth,
      cell.borderLeftFillType,
      cell.borderLeftDash,
      cell.borderLeftCap,
      cell.borderLeftCompound,
      cell.borderLeftAlignment,
      themeColorScheme
    ),
    right: tableCellBorderFromOoxml(
      cell.borderRightColorResolvedRgb ||
        cell.borderRightColorRgb ||
        cell.borderColorResolvedRgb ||
        cell.borderColorRgb,
      cell.borderRightColorScheme || cell.borderColorScheme,
      cell.borderRightColorAlpha || cell.borderColorAlpha,
      cell.borderRightWidth,
      cell.borderRightFillType,
      cell.borderRightDash,
      cell.borderRightCap,
      cell.borderRightCompound,
      cell.borderRightAlignment,
      themeColorScheme
    ),
    top: tableCellBorderFromOoxml(
      cell.borderTopColorResolvedRgb ||
        cell.borderTopColorRgb ||
        cell.borderColorResolvedRgb ||
        cell.borderColorRgb,
      cell.borderTopColorScheme || cell.borderColorScheme,
      cell.borderTopColorAlpha || cell.borderColorAlpha,
      cell.borderTopWidth,
      cell.borderTopFillType,
      cell.borderTopDash,
      cell.borderTopCap,
      cell.borderTopCompound,
      cell.borderTopAlignment,
      themeColorScheme
    )
  };
  const hasSideBorders = Object.values(borders).some(Boolean);
  if (
    !backgroundColor &&
    !cell.fillColorScheme &&
    !cell.fillType &&
    !borderColor &&
    !cell.borderColorScheme &&
    backgroundOpacity === undefined &&
    borderOpacity === undefined &&
    !hasSideBorders
  ) {
    return undefined;
  }

  return {
    backgroundColor,
    backgroundColorScheme: cell.fillColorScheme || undefined,
    backgroundFillType: cell.fillType || undefined,
    backgroundOpacity,
    borderColor,
    borderColorScheme: cell.borderColorScheme || undefined,
    borderOpacity,
    borders: hasSideBorders ? borders : undefined
  };
}

interface PptxTableCellLayout {
  anchorCenter?: boolean;
  colSpan?: number;
  hidden?: boolean;
  horizontalOverflow?: string;
  rowSpan?: number;
  style?: PptxRenderTableCellStyle;
  textInsets?: PptxRenderInsets;
  verticalAnchor?: "bottom" | "middle" | "top";
  verticalOverflow?: string;
  verticalText?: string;
}

interface PptxTableLayout {
  cellLayouts: PptxTableCellLayout[][];
  columnWidthsPx?: number[];
}

function spanFromOoxml(value: string | undefined): number | undefined {
  const parsed = numberFromString(value);
  return parsed && parsed > 1 ? Math.round(parsed) : undefined;
}

function tableCellLayoutFromOoxml(
  cell: OoxmlPptxTableCell,
  themeColorScheme: OoxmlDrawingMlThemeColorScheme | undefined
): PptxTableCellLayout {
  return {
    anchorCenter: booleanFromOoxml(cell.anchorCenter),
    colSpan: spanFromOoxml(cell.gridSpan),
    hidden:
      truthyOoxml(cell.horizontalMerge) ||
      truthyOoxml(cell.verticalMerge) ||
      undefined,
    horizontalOverflow: cell.horizontalOverflow || undefined,
    rowSpan: spanFromOoxml(cell.rowSpan),
    style: tableCellStyleFromOoxml(cell, themeColorScheme),
    textInsets: textInsetsFromOoxmlFields(
      cell.marginLeft,
      cell.marginTop,
      cell.marginRight,
      cell.marginBottom
    ),
    verticalAnchor: textVerticalAnchorFromOoxml(cell.verticalAnchor),
    verticalOverflow: cell.verticalOverflow || undefined,
    verticalText: cell.verticalText || undefined
  };
}

function tableLayoutFromOoxml(
  shape: OoxmlPptxShape,
  context: PptxAdapterContext
): PptxTableLayout {
  const columnWidthsPx = (shape.tableColumnWidths ?? []).flatMap((width) => {
    const widthPx = emuToPx(width);
    return widthPx === undefined ? [] : [widthPx];
  });
  return {
    cellLayouts: arrayOfRecords<OoxmlPptxTableRow>(shape.tableRows).map((row) =>
      arrayOfRecords<OoxmlPptxTableCell>(row.cells).map((cell) =>
        tableCellLayoutFromOoxml(cell, context.themeColorScheme)
      )
    ),
    columnWidthsPx: columnWidthsPx.length > 0 ? columnWidthsPx : undefined
  };
}

function textBodyStyleFromOoxml(shape: OoxmlPptxShape): PptxTextBodyStyle {
  const textBody = drawingMlShapeProperties(shape)?.textBody;
  const left =
    shape.effectiveTextBodyMarginLeft ||
    shape.textBodyMarginLeft ||
    textBody?.insetLeft;
  const top =
    shape.effectiveTextBodyMarginTop ||
    shape.textBodyMarginTop ||
    textBody?.insetTop;
  const right =
    shape.effectiveTextBodyMarginRight ||
    shape.textBodyMarginRight ||
    textBody?.insetRight;
  const bottom =
    shape.effectiveTextBodyMarginBottom ||
    shape.textBodyMarginBottom ||
    textBody?.insetBottom;
  const anchor =
    shape.effectiveTextBodyVerticalAnchor ||
    shape.textBodyVerticalAnchor ||
    textBody?.anchor;
  const anchorCenter =
    shape.effectiveTextBodyAnchorCenter ||
    shape.textBodyAnchorCenter ||
    textBody?.anchorCenter;
  const autofitFontScale =
    shape.effectiveTextBodyAutofitFontScale ||
    shape.textBodyAutofitFontScale ||
    textBody?.autofitFontScale;
  const autofitLineSpacingReduction =
    shape.effectiveTextBodyAutofitLineSpacingReduction ||
    shape.textBodyAutofitLineSpacingReduction ||
    textBody?.autofitLineSpacingReduction;
  const autofitType =
    shape.effectiveTextBodyAutofitType ||
    shape.textBodyAutofitType ||
    textBody?.autofitType;
  const horizontalOverflow =
    shape.effectiveTextBodyHorizontalOverflow ||
    shape.textBodyHorizontalOverflow ||
    textBody?.horizontalOverflow;
  const rotation =
    shape.effectiveTextBodyRotation ||
    shape.textBodyRotation ||
    textBody?.rotation;
  const vertical =
    shape.effectiveTextBodyVertical ||
    shape.textBodyVertical ||
    textBody?.vertical;
  const verticalOverflow =
    shape.effectiveTextBodyVerticalOverflow ||
    shape.textBodyVerticalOverflow ||
    textBody?.verticalOverflow;
  const wrap =
    shape.effectiveTextBodyWrap || shape.textBodyWrap || textBody?.wrap;
  return {
    autofit:
      autofitType || autofitFontScale || autofitLineSpacingReduction
        ? {
            fontScale: ooxmlPercentageToRatio(autofitFontScale),
            lineSpacingReduction: ooxmlPercentageToRatio(
              autofitLineSpacingReduction
            ),
            type: autofitType || undefined
          }
        : undefined,
    horizontalOverflow: horizontalOverflow || undefined,
    insets: textInsetsFromOoxmlFields(left, top, right, bottom),
    textAnchorCenter: booleanFromOoxml(anchorCenter),
    textRotationDeg: rotationToDegrees(rotation),
    verticalOverflow: verticalOverflow || undefined,
    verticalAnchor: textVerticalAnchorFromOoxml(anchor) ?? "top",
    verticalText: vertical || undefined,
    wrap: wrap || undefined
  };
}

function tableFillFromOoxml(
  shape: OoxmlPptxShape,
  context: PptxAdapterContext
): PptxRenderFill | undefined {
  if (shape.tableFillType === "noFill" || shape.tableFillType === "none") {
    return { type: "none" };
  }
  const color =
    colorFromRgb(shape.tableFillColorResolvedRgb || shape.tableFillColorRgb) ??
    colorFromThemeScheme(shape.tableFillColorScheme, context.themeColorScheme);
  return color
    ? {
        color,
        opacity: alphaToOpacity(shape.tableFillColorAlpha),
        type: "solid"
      }
    : undefined;
}

function tableStyleFromOoxml(shape: OoxmlPptxShape) {
  if (
    !shape.tableStyleId &&
    !shape.tableFirstRow &&
    !shape.tableFirstColumn &&
    !shape.tableLastRow &&
    !shape.tableLastColumn &&
    !shape.tableBandedRows &&
    !shape.tableBandedColumns
  ) {
    return undefined;
  }

  return {
    bandedColumns: booleanFromOoxml(shape.tableBandedColumns),
    bandedRows: booleanFromOoxml(shape.tableBandedRows),
    firstColumn: booleanFromOoxml(shape.tableFirstColumn),
    firstRow: booleanFromOoxml(shape.tableFirstRow),
    lastColumn: booleanFromOoxml(shape.tableLastColumn),
    lastRow: booleanFromOoxml(shape.tableLastRow),
    styleId: shape.tableStyleId || undefined
  };
}

function tableRowsFromOoxml(
  rows: OoxmlPptxTableRow[] | undefined,
  layout?: PptxTableLayout,
  fallbackText?: string
): PptxRenderTableRow[] {
  const renderedRows = arrayOfRecords<OoxmlPptxTableRow>(rows).map(
    (row, rowIndex) => ({
      cells: arrayOfRecords<OoxmlPptxTableCell>(
        row.cells
      ).map<PptxRenderTableCell>((cell, cellIndex) => ({
        anchorCenter: layout?.cellLayouts[rowIndex]?.[cellIndex]?.anchorCenter,
        colSpan: layout?.cellLayouts[rowIndex]?.[cellIndex]?.colSpan,
        hidden: layout?.cellLayouts[rowIndex]?.[cellIndex]?.hidden,
        horizontalOverflow:
          layout?.cellLayouts[rowIndex]?.[cellIndex]?.horizontalOverflow,
        id: renderId("cell", `${rowIndex}-${cellIndex}-${cell.text ?? ""}`),
        paragraphs: paragraphsFromOoxml(cell.paragraphs, cell.text),
        raw: cell.raw,
        rowSpan: layout?.cellLayouts[rowIndex]?.[cellIndex]?.rowSpan,
        source: cell.source,
        style: layout?.cellLayouts[rowIndex]?.[cellIndex]?.style,
        text: cell.text ?? "",
        textBodyRaw: cell.textBody,
        textInsets: layout?.cellLayouts[rowIndex]?.[cellIndex]?.textInsets,
        verticalAnchor:
          layout?.cellLayouts[rowIndex]?.[cellIndex]?.verticalAnchor,
        verticalOverflow:
          layout?.cellLayouts[rowIndex]?.[cellIndex]?.verticalOverflow,
        verticalText: layout?.cellLayouts[rowIndex]?.[cellIndex]?.verticalText
      })),
      heightPx: emuToPx(row.height),
      id: renderId("row", `${rowIndex}-${row.height ?? ""}`),
      raw: row.raw,
      source: row.source
    })
  );
  if (renderedRows.length > 0 || !fallbackText) {
    return renderedRows;
  }

  return [
    {
      cells: [
        {
          id: renderId("cell", `fallback-${fallbackText}`),
          paragraphs: paragraphsFromOoxml(undefined, fallbackText),
          text: fallbackText
        }
      ],
      id: renderId("row", `fallback-${fallbackText}`)
    }
  ];
}

const DEFAULT_CHART_COLORS = [
  "#4472C4",
  "#ED7D31",
  "#A5A5A5",
  "#FFC000",
  "#5B9BD5",
  "#70AD47"
];

function chartTypeFromOoxml(
  value: string | undefined
): PptxRenderChart["chartType"] {
  if (
    value === "area" ||
    value === "bar" ||
    value === "doughnut" ||
    value === "line" ||
    value === "pie" ||
    value === "scatter"
  ) {
    return value;
  }
  return "unknown";
}

function chartDataLabelsFromOoxml(
  position: string | undefined,
  showValue: string | undefined,
  showCategoryName: string | undefined,
  showSeriesName: string | undefined,
  separator: string | undefined
): PptxRenderChartDataLabels | undefined {
  if (
    !position &&
    !showValue &&
    !showCategoryName &&
    !showSeriesName &&
    !separator
  ) {
    return undefined;
  }

  return {
    position: position || undefined,
    separator: separator || undefined,
    showCategoryName: booleanFromOoxml(showCategoryName),
    showSeriesName: booleanFromOoxml(showSeriesName),
    showValue: booleanFromOoxml(showValue)
  };
}

function chartShapeFillColor(
  shape: OoxmlDrawingMlObject | null | undefined,
  context: PptxAdapterContext
): string | undefined {
  const fill = drawingMlResolvedShapeFill(
    shape ?? undefined,
    context.themeFormatScheme
  );
  return colorFromDrawingMlColor(fill?.color, context.themeColorScheme);
}

function chartShapeLineColor(
  shape: OoxmlDrawingMlObject | null | undefined,
  context: PptxAdapterContext
): string | undefined {
  const line = drawingMlResolvedShapeLine(
    shape ?? undefined,
    context.themeFormatScheme
  );
  return colorFromDrawingMlColor(line?.fill?.color, context.themeColorScheme);
}

function chartShapeFormatting(
  shape: OoxmlDrawingMlObject | null | undefined,
  context: PptxAdapterContext
): PptxRenderChartShapeFormatting | undefined {
  if (!shape) {
    return undefined;
  }

  const formatting: PptxRenderChartShapeFormatting = {
    backgroundColor: chartShapeFillColor(shape, context),
    borderColor: chartShapeLineColor(shape, context),
    drawingMl: drawingMlRenderMetadata(shape, context)
  };
  return Object.values(formatting).some((value) => value !== undefined)
    ? formatting
    : undefined;
}

function chartCategories(summary: OoxmlPptxChartSummary | undefined): string[] {
  const axisFormat = arrayOfRecords<OoxmlPptxChartAxisSummary>(
    summary?.axes
  ).find(
    (axis) =>
      (axis.axisKind === "catAx" || axis.axisKind === "dateAx") &&
      !truthyOoxml(axis.numberFormatLinkedToSource)
  )?.numberFormatCode;
  const date1904 = truthyOoxml(summary?.date1904);
  return (summary?.categories ?? []).map((category) => {
    const serial = numberFromString(category);
    return (
      dateText(serial, axisFormat, date1904) ??
      dateText(serial, summary?.categoryFormatCode, date1904) ??
      category
    );
  });
}

function chartFromOoxmlSummary(
  summary: OoxmlPptxChartSummary | undefined,
  context: PptxAdapterContext
): PptxRenderChart {
  const axes = arrayOfRecords<OoxmlPptxChartAxisSummary>(summary?.axes).map(
    (axis) => {
      const numberFormatLinkedToSource = booleanFromOoxml(
        axis.numberFormatLinkedToSource
      );
      return {
        ...(axis.axisKind ? { axisKind: axis.axisKind } : {}),
        ...(axis.axisId ? { axisId: axis.axisId } : {}),
        ...(axis.axisShape
          ? { axisLine: chartShapeFormatting(axis.axisShape, context) }
          : {}),
        ...(axis.crossAxisId ? { crossAxisId: axis.crossAxisId } : {}),
        ...(axis.crosses ? { crosses: axis.crosses } : {}),
        ...(axis.majorGridShape
          ? {
              majorGridLine: chartShapeFormatting(axis.majorGridShape, context)
            }
          : {}),
        ...(axis.majorTickMark ? { majorTickMark: axis.majorTickMark } : {}),
        ...(axis.minorGridShape
          ? {
              minorGridLine: chartShapeFormatting(axis.minorGridShape, context)
            }
          : {}),
        ...(axis.minorTickMark ? { minorTickMark: axis.minorTickMark } : {}),
        ...(axis.numberFormatCode
          ? { numberFormatCode: axis.numberFormatCode }
          : {}),
        ...(numberFormatLinkedToSource !== undefined
          ? { numberFormatLinkedToSource }
          : {}),
        ...(axis.position ? { position: axis.position } : {}),
        ...(axis.raw ? { raw: axis.raw } : {}),
        ...(axis.source ? { source: axis.source } : {}),
        ...(axis.tickLabelPosition
          ? { tickLabelPosition: axis.tickLabelPosition }
          : {}),
        ...(axis.title ? { title: axis.title } : {})
      };
    }
  );
  const legend =
    summary?.legendPosition || summary?.legendOverlay
      ? {
          overlay: booleanFromOoxml(summary.legendOverlay),
          position: summary.legendPosition || undefined
        }
      : undefined;
  const plotDataLabels = chartDataLabelsFromOoxml(
    summary?.plotDataLabelPosition,
    summary?.plotDataLabelShowValue,
    summary?.plotDataLabelShowCategoryName,
    summary?.plotDataLabelShowSeriesName,
    summary?.plotDataLabelSeparator
  );

  return {
    ...(axes.length > 0 ? { axes } : {}),
    categories: chartCategories(summary),
    ...(summary?.chartAreaShape
      ? {
          chartAreaDrawingMl: drawingMlRenderMetadata(
            summary.chartAreaShape,
            context
          )
        }
      : {}),
    chartType: chartTypeFromOoxml(summary?.chartType),
    displayBlanksAs: summary?.displayBlanksAs,
    ...(legend ? { legend } : {}),
    ...(summary?.plotAreaShape
      ? {
          plotAreaDrawingMl: drawingMlRenderMetadata(
            summary.plotAreaShape,
            context
          )
        }
      : {}),
    ...(plotDataLabels ? { plotDataLabels } : {}),
    ...(summary?.raw ? { raw: summary.raw } : {}),
    series: arrayOfRecords<OoxmlPptxChartSeries>(summary?.series).map(
      (series, index) => {
        const dataLabels = chartDataLabelsFromOoxml(
          series.dataLabelPosition,
          series.dataLabelShowValue,
          series.dataLabelShowCategoryName,
          series.dataLabelShowSeriesName,
          series.dataLabelSeparator
        );
        const errorBarShape = chartShapeFormatting(
          series.errorBarShape,
          context
        );
        const markerSize = numberFromString(series.markerSize);
        const markerShape = chartShapeFormatting(series.markerShape, context);
        const trendlineShape = chartShapeFormatting(
          series.trendlineShape,
          context
        );
        const errorBars =
          series.errorBarType ||
          series.errorBarDirection ||
          series.errorBarEndStyle ||
          errorBarShape
            ? {
                ...(series.errorBarDirection
                  ? { direction: series.errorBarDirection }
                  : {}),
                ...(series.errorBarEndStyle
                  ? { endStyle: series.errorBarEndStyle }
                  : {}),
                ...(errorBarShape ? { shape: errorBarShape } : {}),
                ...(series.errorBarType ? { type: series.errorBarType } : {})
              }
            : undefined;
        const marker =
          series.markerSymbol || markerSize !== undefined || markerShape
            ? {
                ...(markerShape ? { shape: markerShape } : {}),
                ...(markerSize === undefined ? {} : { size: markerSize }),
                ...(series.markerSymbol ? { symbol: series.markerSymbol } : {})
              }
            : undefined;
        const trendline =
          series.trendlineType || series.trendlineName || trendlineShape
            ? {
                ...(series.trendlineName ? { name: series.trendlineName } : {}),
                ...(trendlineShape ? { shape: trendlineShape } : {}),
                ...(series.trendlineType ? { type: series.trendlineType } : {})
              }
            : undefined;
        const seriesIndex = numberFromString(series.index);
        const order = numberFromString(series.order);
        return {
          color:
            colorFromRgb(series.colorResolvedRgb || series.colorRgb) ??
            DEFAULT_CHART_COLORS[index % DEFAULT_CHART_COLORS.length]!,
          ...(dataLabels ? { dataLabels } : {}),
          ...(errorBars ? { errorBars } : {}),
          ...(seriesIndex === undefined ? {} : { index: seriesIndex }),
          ...(marker ? { marker } : {}),
          name: series.name || undefined,
          ...(order === undefined ? {} : { order }),
          ...(series.shape
            ? { shape: chartShapeFormatting(series.shape, context) }
            : {}),
          ...(trendline ? { trendline } : {}),
          values: (series.values ?? []).flatMap((text, valueIndex) => {
            const value = numberFromString(text);
            return value === undefined ? [] : [{ index: valueIndex, value }];
          })
        };
      }
    ),
    ...(summary?.source ? { source: summary.source } : {}),
    title: summary?.title || undefined
  };
}

function slideBackgroundColor(
  slide: OoxmlPptxSlidePart,
  context: PptxAdapterContext
): string | undefined {
  return (
    colorFromRgb(
      slide.backgroundColorResolvedRgb || slide.backgroundColorRgb
    ) ??
    colorFromThemeScheme(slide.backgroundColorScheme, context.themeColorScheme)
  );
}

function slideBackgroundImageSrc(
  slide: OoxmlPptxSlidePart,
  context: PptxAdapterContext
): string | undefined {
  return slide.backgroundImageResolvedTarget
    ? context.resolveResourceUrl?.(
        slide.backgroundImageResolvedTarget,
        slide.backgroundImageContentType
      )
    : undefined;
}

function hasSlideBackgroundImage(
  slide: OoxmlPptxSlidePart | undefined
): boolean {
  return Boolean(slide?.backgroundImageResolvedTarget);
}

function slideByPath(
  partsByPath: Map<string, OoxmlPptxSlidePart>,
  partPath: string | undefined
): OoxmlPptxSlidePart | undefined {
  return partPath ? partsByPath.get(partPath) : undefined;
}

function slideHidden(slide: OoxmlPptxSlidePart): boolean {
  return slide.show === undefined || slide.show === ""
    ? false
    : !truthyOoxml(slide.show);
}

function hasChartSummary(summary: OoxmlPptxChartSummary | undefined): boolean {
  if (!summary) {
    return false;
  }
  return Boolean(
    summary.title ||
    summary.chartAreaShape ||
    summary.chartType ||
    summary.legendOverlay ||
    summary.legendPosition ||
    summary.plotAreaShape ||
    summary.plotDataLabelPosition ||
    summary.plotDataLabelSeparator ||
    summary.plotDataLabelShowCategoryName ||
    summary.plotDataLabelShowSeriesName ||
    summary.plotDataLabelShowValue ||
    (summary.categories?.length ?? 0) > 0 ||
    arrayOfRecords<OoxmlPptxChartAxisSummary>(summary.axes).length > 0 ||
    arrayOfRecords<OoxmlPptxChartSeries>(summary.series).length > 0
  );
}

function shapeKind(
  shape: OoxmlPptxShape
): "chart" | "group" | "image" | "table" | "text" {
  if (shape.shapeKind === "grpSp" || drawingMlChildren(shape).length > 0) {
    return "group";
  }
  if (
    shape.shapeKind === "pic" ||
    (!shape.shapeKind && shape.imageResolvedTarget)
  ) {
    return "image";
  }
  if (
    arrayOfRecords<OoxmlPptxTableRow>(shape.tableRows).length > 0 ||
    shape.tableText
  ) {
    return "table";
  }
  if (shape.chartResolvedTarget || hasChartSummary(shape.chartSummary)) {
    return "chart";
  }
  return "text";
}

function adaptShape(
  shape: OoxmlPptxShape,
  index: number | string,
  context: PptxAdapterContext,
  tableLayout?: PptxTableLayout,
  textBodyStyle?: PptxTextBodyStyle,
  groupParent?: OoxmlPptxShape
): PptxRenderShape | null {
  if (truthyOoxml(shape.hidden)) {
    return null;
  }

  const kind = shapeKind(shape);
  const base = {
    alt: shape.description || undefined,
    chartRelationship: relationshipMetadata({
      contentType: shape.chartContentType,
      relationshipId: shape.chartRelationshipId,
      relationshipType: shape.chartRelationshipType,
      resolvedTarget: shape.chartResolvedTarget,
      target: shape.chartTarget,
      targetMode: shape.chartTargetMode
    }),
    drawingMl: drawingMlRenderMetadata(shape, context, groupParent),
    fill: shapeFill(shape, context, groupParent),
    flipHorizontal: shapeFlipHorizontal(shape),
    flipVertical: shapeFlipVertical(shape),
    geometry: shapeGeometry(shape),
    graphicUri: shape.graphicUri || undefined,
    id: renderId("shape", `${index}-${shape.id || shape.name || ""}`),
    imageRelationship: relationshipMetadata({
      contentType: shape.imageContentType,
      relationshipId: shape.imageRelationshipId,
      relationshipType: shape.imageRelationshipType,
      resolvedTarget: shape.imageResolvedTarget,
      target: shape.imageTarget,
      targetMode: shape.imageTargetMode
    }),
    line: shapeLine(shape, context),
    name: shape.name || undefined,
    placeholder: placeholderMetadata(shape),
    properties: shape.properties,
    raw: shape.raw,
    rect: shapeRect(shape, groupParent),
    shadow: shapeShadow(shape, context),
    shadowMetadata: shapeShadowMetadata(shape),
    source: shape.source,
    textBodyRaw: shape.textBody
  };

  if (kind === "group") {
    return {
      ...base,
      children: drawingMlChildren(shape).flatMap((child, childIndex) => {
        const renderedChild = adaptShape(
          child as OoxmlPptxShape,
          childIndex,
          context,
          undefined,
          undefined,
          shape
        );
        return renderedChild ? [renderedChild] : [];
      }),
      type: "group"
    };
  }

  if (kind === "image") {
    return {
      ...base,
      crop: imageCropFromOoxml(shape),
      src: shape.imageResolvedTarget
        ? context.resolveResourceUrl?.(
            shape.imageResolvedTarget,
            shape.imageContentType
          )
        : undefined,
      type: "image"
    };
  }

  if (kind === "chart") {
    return {
      ...base,
      chart: chartFromOoxmlSummary(shape.chartSummary, context),
      type: "chart"
    };
  }

  if (kind === "table") {
    return {
      ...base,
      columnWidthsPx: tableLayout?.columnWidthsPx,
      rows: tableRowsFromOoxml(shape.tableRows, tableLayout, shape.tableText),
      tableFill: tableFillFromOoxml(shape, context),
      tableFillColorScheme: shape.tableFillColorScheme || undefined,
      tableFillType: shape.tableFillType || undefined,
      tableStyle: tableStyleFromOoxml(shape),
      type: "table"
    };
  }

  return {
    ...base,
    autofit: textBodyStyle?.autofit,
    horizontalOverflow: textBodyStyle?.horizontalOverflow,
    paragraphs: paragraphsFromOoxml(shape.paragraphs, undefined, {
      allowInheritedBullet: Boolean(shape.placeholderType),
      allowInheritedSpacing: Boolean(shape.placeholderType)
    }),
    placeholderType: shape.placeholderType || undefined,
    textAnchorCenter: textBodyStyle?.textAnchorCenter,
    textInsets: textBodyStyle?.insets,
    textRotationDeg: textBodyStyle?.textRotationDeg,
    verticalOverflow: textBodyStyle?.verticalOverflow,
    verticalAnchor: textBodyStyle?.verticalAnchor,
    verticalText: textBodyStyle?.verticalText,
    wrap: textBodyStyle?.wrap,
    type: "text"
  };
}

function adaptShapes(
  shapes: OoxmlPptxShape[] | undefined,
  sourceKey: string,
  context: PptxAdapterContext,
  options: { includePlaceholders: boolean }
): PptxRenderShape[] {
  return arrayOfRecords<OoxmlPptxShape>(shapes).flatMap((shape, shapeIndex) => {
    if (!options.includePlaceholders && shape.placeholderType) {
      return [];
    }
    const tableLayout =
      arrayOfRecords<OoxmlPptxTableRow>(shape.tableRows).length > 0 ||
      shape.tableText
        ? tableLayoutFromOoxml(shape, context)
        : undefined;
    const textBodyStyle =
      shapeKind(shape) === "text" ? textBodyStyleFromOoxml(shape) : undefined;
    const renderedShape = adaptShape(
      shape,
      `${sourceKey}-${shapeIndex}`,
      context,
      tableLayout,
      textBodyStyle
    );
    return renderedShape ? [renderedShape] : [];
  });
}

function adaptSlide(
  slide: OoxmlPptxSlidePart,
  index: number,
  context: PptxAdapterContext
) {
  const layout = slideByPath(context.slideLayoutsByPath, slide.layoutPartPath);
  const master = slideByPath(
    context.slideMastersByPath,
    slide.masterPartPath || layout?.masterPartPath
  );
  const backgroundSource = slideBackgroundColor(slide, context)
    ? slide
    : slideBackgroundColor(layout ?? {}, context)
      ? (layout ?? slide)
      : (master ?? slide);
  const backgroundImageSource = hasSlideBackgroundImage(slide)
    ? slide
    : hasSlideBackgroundImage(layout)
      ? (layout ?? slide)
      : (master ?? slide);

  return {
    backgroundMetadata: {
      backgroundRaw: backgroundSource.background,
      commonSlideDataRaw: backgroundSource.commonSlideData,
      imageRelationship: relationshipMetadata({
        contentType: backgroundImageSource.backgroundImageContentType,
        relationshipId: backgroundImageSource.backgroundImageRelationshipId,
        relationshipType: backgroundImageSource.backgroundImageRelationshipType,
        resolvedTarget: backgroundImageSource.backgroundImageResolvedTarget,
        target: backgroundImageSource.backgroundImageTarget,
        targetMode: backgroundImageSource.backgroundImageTargetMode
      })
    },
    backgroundColor: slideBackgroundColor(backgroundSource, context),
    backgroundImageSrc: slideBackgroundImageSrc(backgroundImageSource, context),
    hidden: slideHidden(slide),
    id: renderId("slide", index, { id: slide.partPath, name: slide.name }),
    name: slide.name || undefined,
    partKind: slide.partKind || undefined,
    partPath: slide.partPath || undefined,
    raw: slide.raw,
    relationshipId: slide.relationshipId || undefined,
    relationshipType: slide.relationshipType || undefined,
    shapes: [
      ...adaptShapes(master?.shapes, "master", context, {
        includePlaceholders: false
      }),
      ...adaptShapes(layout?.shapes, "layout", context, {
        includePlaceholders: false
      }),
      ...adaptShapes(slide.shapes, "slide", context, {
        includePlaceholders: true
      })
    ],
    source: slide.source
  };
}

export function adaptOoxmlPptxToRenderPresentation(
  model: unknown,
  options: AdaptOoxmlPptxOptions = {}
): PptxRenderPresentation {
  if (!isRecord(model) || model.kind !== "presentation") {
    throw new Error("OOXML adapter expected a presentation model");
  }

  const presentation = model as unknown as OoxmlPptxPresentation;
  const slideLayouts = arrayOfRecords<OoxmlPptxSlidePart>(
    presentation.slideLayouts
  );
  const slideMasters = arrayOfRecords<OoxmlPptxSlidePart>(
    presentation.slideMasters
  );
  const context: PptxAdapterContext = {
    ...options,
    slideLayoutsByPath: new Map(
      slideLayouts
        .filter((slide) => slide.partPath)
        .map((slide) => [slide.partPath ?? "", slide])
    ),
    slideMastersByPath: new Map(
      slideMasters
        .filter((slide) => slide.partPath)
        .map((slide) => [slide.partPath ?? "", slide])
    ),
    themeColorScheme: themeColorSchemeFromOoxml(presentation.themeColors),
    themeFormatScheme: presentation.themeFormatScheme
  };

  return {
    kind: "pptx-render-presentation",
    slideHeightPx: emuToPx(presentation.slideHeight) ?? DEFAULT_SLIDE_HEIGHT_PX,
    slides: arrayOfRecords<OoxmlPptxSlidePart>(presentation.slides).map(
      (slide, index) => adaptSlide(slide, index, context)
    ),
    slideWidthPx: emuToPx(presentation.slideWidth) ?? DEFAULT_SLIDE_WIDTH_PX,
    title: presentation.slideType
  };
}
