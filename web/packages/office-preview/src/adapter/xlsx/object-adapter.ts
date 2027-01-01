import type {
  SpreadsheetRenderChart,
  SpreadsheetRenderDrawingObjectMetadata,
  SpreadsheetRenderObject,
  SpreadsheetRenderObjectRect,
  SpreadsheetRenderShapeText,
  SpreadsheetRenderTextRun
} from "@dokod/office-render/xlsx/model";
import {
  drawingMlColorValue,
  drawingMlObjectWithShapePropertiesTransform,
  drawingMlRenderCustomPaths,
  drawingMlRenderGeometryConnectionSites,
  drawingMlRenderGeometryGuides,
  drawingMlRenderGeometryTextRectangle,
  drawingMlRenderMetadata,
  drawingMlResolvedColorRgb,
  drawingMlResolvedShapeFill,
  drawingMlResolvedShapeLine,
  drawingMlShapeGeometry,
  drawingMlShapeProperties,
  drawingMlStyleTextColor,
  type OoxmlDrawingMlThemeColorScheme,
  type OoxmlDrawingMlThemeFormatScheme,
  ooxmlHorizontalTextAlign
} from "../shared/drawingml";
import { emuToPx, numberFromString, truthyOoxml } from "../shared/ooxml-units";
import type {
  OoxmlXlsxDrawingObject,
  OoxmlXlsxShapeParagraph
} from "./ooxml-xlsx-types";
import {
  borderSide,
  colorFromXlsx,
  firstColor,
  pointsToPx
} from "./style-adapter";

export interface XlsxObjectAdapterOptions {
  chartMap?: Map<string, SpreadsheetRenderChart>;
  resolveResourceUrl?: (
    partPath: string,
    contentType?: string
  ) => string | undefined;
  themeColorScheme?: OoxmlDrawingMlThemeColorScheme;
  themeFormatScheme?: OoxmlDrawingMlThemeFormatScheme;
}

function markerIndex(value: string | undefined): number {
  return Math.max(0, Math.round(numberFromString(value) ?? 0));
}

function anchorKind(
  value: string | undefined
): SpreadsheetRenderObjectRect["anchorKind"] {
  switch (value) {
    case "absoluteAnchor":
      return "absolute";
    case "oneCellAnchor":
      return "oneCell";
    case "twoCellAnchor":
      return "twoCell";
    default:
      return undefined;
  }
}

function anchorEditAs(
  value: string | undefined
): SpreadsheetRenderObjectRect["anchorEditAs"] {
  switch (value) {
    case "absolute":
      return "absolute";
    case "oneCell":
      return "oneCell";
    case "twoCell":
      return "twoCell";
    default:
      return undefined;
  }
}

function objectExtentPx(
  object: OoxmlXlsxDrawingObject,
  axis: "x" | "y"
): number | undefined {
  const explicitExtent = axis === "x" ? object.extentCx : object.extentCy;
  const transformExtent =
    axis === "x" ? object.transformExtentCx : object.transformExtentCy;
  return emuToPx(explicitExtent) ?? emuToPx(transformExtent);
}

function rectFromDrawingObject(
  object: OoxmlXlsxDrawingObject
): SpreadsheetRenderObjectRect {
  const normalized = drawingMlObjectWithShapePropertiesTransform(
    object
  ) as OoxmlXlsxDrawingObject;
  const kind = anchorKind(object.anchorKind);
  const editAs = anchorEditAs(object.anchorEditAs);
  const shouldUseExtent =
    kind === "absolute" ||
    kind === "oneCell" ||
    (kind === "twoCell" && (editAs === "absolute" || editAs === "oneCell"));

  return {
    anchorEditAs: editAs,
    anchorKind: kind,
    col: markerIndex(object.fromCol),
    colOffsetPx: emuToPx(object.fromColOffset) ?? 0,
    heightPx: shouldUseExtent ? objectExtentPx(normalized, "y") : undefined,
    positionXPx:
      emuToPx(object.positionX) ??
      emuToPx(normalized.transformOffsetX ?? normalized.transformX),
    positionYPx:
      emuToPx(object.positionY) ??
      emuToPx(normalized.transformOffsetY ?? normalized.transformY),
    row: markerIndex(object.fromRow),
    rowOffsetPx: emuToPx(object.fromRowOffset) ?? 0,
    toCol: object.toCol?.trim() ? markerIndex(object.toCol) : undefined,
    toColOffsetPx: emuToPx(object.toColOffset),
    toRow: object.toRow?.trim() ? markerIndex(object.toRow) : undefined,
    toRowOffsetPx: emuToPx(object.toRowOffset),
    widthPx: shouldUseExtent ? objectExtentPx(normalized, "x") : undefined
  };
}

function lineWidthFromEmu(value: string | undefined): number | undefined {
  const width = emuToPx(value);
  return width === undefined ? undefined : Math.max(1, width);
}

function colorFromThemeScheme(
  scheme: string | undefined,
  options: XlsxObjectAdapterOptions
): string | undefined {
  return drawingMlResolvedColorRgb(
    scheme ? { scheme } : undefined,
    options.themeColorScheme
  );
}

function isNoFill(fillType: string | undefined): boolean {
  return fillType === "none" || fillType === "noFill";
}

function isBlipFill(fillType: string | undefined): boolean {
  return fillType === "blip" || fillType === "blipFill";
}

function drawingMlFillColor(
  object: OoxmlXlsxDrawingObject,
  options: XlsxObjectAdapterOptions
): string | undefined {
  const fill = drawingMlResolvedShapeFill(object, options.themeFormatScheme);
  return isNoFill(fill?.type)
    ? undefined
    : firstColor(
        drawingMlResolvedColorRgb(fill?.color, options.themeColorScheme),
        drawingMlColorValue(fill?.color)
      );
}

function drawingMlLineColor(
  object: OoxmlXlsxDrawingObject,
  options: XlsxObjectAdapterOptions
): string | undefined {
  const line = drawingMlResolvedShapeLine(object, options.themeFormatScheme);
  return isNoFill(line?.fill?.type)
    ? undefined
    : firstColor(
        drawingMlResolvedColorRgb(line?.fill?.color, options.themeColorScheme),
        drawingMlColorValue(line?.fill?.color)
      );
}

function drawingObjectMetadata(
  object: OoxmlXlsxDrawingObject
): SpreadsheetRenderDrawingObjectMetadata | undefined {
  const metadata: SpreadsheetRenderDrawingObjectMetadata = {
    blipCompressionState: object.blipCompressionState || undefined,
    chartContentType: object.chartContentType || undefined,
    chartRelationshipId: object.chartRelationshipId || undefined,
    chartRelationshipType: object.chartRelationshipType || undefined,
    chartTarget: object.chartTarget || undefined,
    chartTargetMode: object.chartTargetMode || undefined,
    clientDataLocksWithSheet: object.clientDataLocksWithSheet || undefined,
    clientDataPrint: object.clientDataPrint || undefined,
    imageCropBottom: object.imageCropBottom || undefined,
    imageCropLeft: object.imageCropLeft || undefined,
    imageCropRight: object.imageCropRight || undefined,
    imageCropTop: object.imageCropTop || undefined,
    locksNoChangeAspect: object.locksNoChangeAspect || undefined,
    macro: object.macro || undefined,
    nonVisualHidden: object.nonVisualHidden || undefined,
    pictureContentType: object.pictureContentType || undefined,
    pictureRelationshipId: object.pictureRelationshipId || undefined,
    pictureRelationshipType: object.pictureRelationshipType || undefined,
    pictureTarget: object.pictureTarget || undefined,
    pictureTargetMode: object.pictureTargetMode || undefined,
    raw: object.raw,
    source: object.source,
    sourceRectangleBottom: object.sourceRectangleBottom || undefined,
    sourceRectangleLeft: object.sourceRectangleLeft || undefined,
    sourceRectangleRight: object.sourceRectangleRight || undefined,
    sourceRectangleTop: object.sourceRectangleTop || undefined
  };

  return Object.values(metadata).some((value) => value !== undefined)
    ? metadata
    : undefined;
}

const DEFAULT_TEXT_SIZE = "1800";
const DEFAULT_INSET_X_PX = 9.6;
const DEFAULT_INSET_Y_PX = 4.8;

function shapeTextRuns(
  paragraph: OoxmlXlsxShapeParagraph,
  shapeColor: string | undefined,
  options: XlsxObjectAdapterOptions
): SpreadsheetRenderTextRun[] {
  return (paragraph.runs ?? []).map((run) => ({
    style: {
      bold: truthyOoxml(run.bold),
      color:
        colorFromXlsx(run.fillColorRgb) ??
        colorFromXlsx(
          drawingMlResolvedColorRgb(
            {
              scheme: run.fillColorScheme,
              transforms: [
                { name: "tint", value: run.fillColorTint },
                { name: "shade", value: run.fillColorShade },
                { name: "lumMod", value: run.fillColorLumMod },
                { name: "lumOff", value: run.fillColorLumOff }
              ].filter(({ value }) => value)
            },
            options.themeColorScheme
          )
        ) ??
        shapeColor,
      fontFamily: run.fontFace?.startsWith("+") ? undefined : run.fontFace,
      fontSizePx: pointsToPx(run.fontSize || DEFAULT_TEXT_SIZE)! / 100,
      italic: truthyOoxml(run.italic),
      strike: Boolean(run.strike) && run.strike !== "noStrike",
      underline: Boolean(run.underline) && run.underline !== "none"
    },
    text: run.text ?? ""
  }));
}

function shapeText(
  object: OoxmlXlsxDrawingObject,
  options: XlsxObjectAdapterOptions
): SpreadsheetRenderShapeText | undefined {
  if (!object.paragraphs?.some((paragraph) => paragraph.text)) {
    return undefined;
  }
  const body = drawingMlShapeProperties(object)?.textBody;
  const shapeColor = colorFromXlsx(
    drawingMlResolvedColorRgb(
      drawingMlStyleTextColor(object),
      options.themeColorScheme
    )
  );
  return {
    insetBottomPx: emuToPx(body?.insetBottom) ?? DEFAULT_INSET_Y_PX,
    insetLeftPx: emuToPx(body?.insetLeft) ?? DEFAULT_INSET_X_PX,
    insetRightPx: emuToPx(body?.insetRight) ?? DEFAULT_INSET_X_PX,
    insetTopPx: emuToPx(body?.insetTop) ?? DEFAULT_INSET_Y_PX,
    paragraphs: object.paragraphs.map((paragraph) => ({
      horizontalAlign: horizontalTextAlign(paragraph.alignment),
      runs: shapeTextRuns(paragraph, shapeColor, options)
    })),
    verticalAlign:
      body?.anchor === "ctr" ? "middle" : body?.anchor === "b" ? "bottom" : "top",
    wrapText: body?.wrap !== "none"
  };
}

function horizontalTextAlign(
  value: string | undefined
): "center" | "left" | "right" {
  const align = ooxmlHorizontalTextAlign(value);
  return align === "center" || align === "right" ? align : "left";
}

export function adaptXlsxObjects(
  objects: OoxmlXlsxDrawingObject[],
  options: XlsxObjectAdapterOptions = {}
): SpreadsheetRenderObject[] {
  return objects.flatMap<SpreadsheetRenderObject>((object, index) => {
    const rect = rectFromDrawingObject(object);
    const id =
      object.nonVisualId || `${object.objectKind || "object"}-${index}`;
    const metadata = drawingObjectMetadata(object);
    const structuredFill = drawingMlResolvedShapeFill(
      object,
      options.themeFormatScheme
    );
    const hasShapeBlipFill =
      isBlipFill(
        object.fillType || object.shapeFillType || structuredFill?.type
      ) || Boolean(structuredFill?.blip);

    if (
      object.pictureResolvedTarget &&
      (object.objectKind === "pic" || (!object.objectKind && !hasShapeBlipFill))
    ) {
      const structuredLine = drawingMlResolvedShapeLine(
        object,
        options.themeFormatScheme
      );
      const lineFillType = object.shapeLineFillType || object.lineFillType;
      const lineColor = isNoFill(lineFillType)
        ? undefined
        : (firstColor(
            object.shapeLineColorRgb,
            colorFromThemeScheme(object.shapeLineColorScheme, options),
            object.lineColorResolvedRgb,
            object.lineColorRgb,
            colorFromThemeScheme(object.lineColorScheme, options),
            object.lineColorPreset
          ) ?? drawingMlLineColor(object, options));
      return [
        {
          alt: object.description || object.name || undefined,
          border: lineColor
            ? {
                color: lineColor,
                widthPx:
                  lineWidthFromEmu(
                    object.shapeLineWidth ?? structuredLine?.width
                  ) ?? 1
              }
            : undefined,
          id,
          kind: "image",
          metadata,
          rect,
          src: options.resolveResourceUrl?.(
            object.pictureResolvedTarget,
            object.pictureContentType
          ),
          title: object.nonVisualTitle || object.name || undefined
        }
      ];
    }

    if (object.chartResolvedTarget) {
      return [
        {
          id,
          kind: "chart",
          chart: options.chartMap?.get(object.chartResolvedTarget),
          metadata,
          rect,
          target: object.chartResolvedTarget,
          title: object.nonVisualTitle || object.name || undefined
        }
      ];
    }

    const fillType = object.fillType || object.shapeFillType;
    const fillColor = isNoFill(fillType)
      ? undefined
      : (firstColor(
          object.fillColorResolvedRgb,
          object.fillColorRgb,
          object.shapeFillColorRgb,
          colorFromThemeScheme(object.fillColorScheme, options),
          colorFromThemeScheme(object.shapeFillColorScheme, options),
          object.fillColorPreset
        ) ?? drawingMlFillColor(object, options));
    const structuredLine = drawingMlResolvedShapeLine(
      object,
      options.themeFormatScheme
    );
    const lineFillType = object.lineFillType || object.shapeLineFillType;
    const lineColor = isNoFill(lineFillType)
      ? undefined
      : (firstColor(
          object.lineColorResolvedRgb,
          object.lineColorRgb,
          object.shapeLineColorRgb,
          colorFromThemeScheme(object.lineColorScheme, options),
          colorFromThemeScheme(object.shapeLineColorScheme, options),
          object.lineColorPreset
        ) ?? drawingMlLineColor(object, options));
    const border = lineColor
      ? {
          color: lineColor,
          style: borderSide(
            object.lineDash ??
              object.shapeLineDash ??
              structuredLine?.presetDash,
            lineColor,
            undefined
          )?.style,
          widthPx:
            lineWidthFromEmu(
              object.lineWidth ?? object.shapeLineWidth ?? structuredLine?.width
            ) ?? 1
        }
      : undefined;
    const text = shapeText(object, options);
    const drawingMlGeometry = drawingMlShapeGeometry(object);
    const presetGeometry =
      object.presetGeometry ?? object.shapePreset ?? drawingMlGeometry?.preset;
    const customPaths = drawingMlRenderCustomPaths(object);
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
    const geometry =
      presetGeometry ||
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
            preset: presetGeometry,
            textRectangle
          }
        : undefined;

    const drawingMl = drawingMlRenderMetadata(object, options);
    const fillImageSrc =
      hasShapeBlipFill && object.pictureResolvedTarget
        ? options.resolveResourceUrl?.(
            object.pictureResolvedTarget,
            object.pictureContentType
          )
        : undefined;
    if (
      fillColor ||
      fillImageSrc ||
      border ||
      text ||
      geometry ||
      drawingMl
    ) {
      return [
        {
          border,
          drawingMl,
          fillColor,
          fillImageSrc,
          geometry,
          id,
          kind: "shape",
          metadata,
          rect,
          text,
          title: object.nonVisualTitle || object.name || undefined
        }
      ];
    }

    return [];
  });
}
