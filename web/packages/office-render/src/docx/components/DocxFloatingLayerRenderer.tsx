import {
  type CSSProperties,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";
import {
  drawingMlCustomGeometrySvgPaths,
  drawingMlCustomGeometryViewBox
} from "../../shared/drawingml-geometry";
import {
  type DrawingMlVisualImageCrop,
  drawingMlVisualFillFromMetadata,
  drawingMlVisualLineFromMetadata
} from "../../shared/drawingml-visual";
import {
  safeSvgId,
  svgColor,
  svgDashArray,
  svgLineWidth,
  svgOpacity
} from "../../shared/svg";
import {
  presetGeometryPathD,
  supportsSvgPresetGeometry
} from "../drawing-preset-geometry";
import type { DocxLayoutPage } from "../layout/model";
import type { DocxRenderFloatingObject } from "../model";
import {
  floatingImageEffectFrameStyle,
  floatingLayerStyle,
  floatingObjectStyle,
  imageCropContentStyle,
  imageEffectContentStyle,
  imageEffectCropFrameStyle,
  paragraphStyle
} from "../styles/to-css";
import {
  inlinesHaveJustifiableSpace,
  inlinesHaveScaledText,
  listMarkerProps,
  paragraphContentStyle
} from "./DocxParagraphRenderer";
import { DocxTextRunRenderer } from "./DocxTextRunRenderer";
import { drawingPlaceholderLabel } from "./drawing-placeholder";
import { ImageFillPattern } from "./ImageFillPattern";

interface DocxFloatingLayerRendererProps {
  page: DocxLayoutPage;
  placement?: "behind" | "front";
}

interface FloatingObjectProps {
  "data-anchor-allow-overlap"?: string;
  "data-anchor-behind-document"?: string;
  "data-anchor-horizontal-align"?: string;
  "data-anchor-horizontal-offset"?: string;
  "data-anchor-horizontal-relative"?: string;
  "data-anchor-layout-in-cell"?: string;
  "data-anchor-locked"?: string;
  "data-anchor-relative-height"?: string;
  "data-anchor-vertical-align"?: string;
  "data-anchor-vertical-offset"?: string;
  "data-anchor-vertical-relative"?: string;
  "data-chart-relationship-id"?: string;
  "data-floating-id"?: string;
  "data-floating-kind"?: string;
  "data-floating-object-kind"?: string;
  "data-ole-relationship-id"?: string;
  "data-relationship-ids"?: string;
  "data-source-node-path"?: string;
  "data-source-package-path"?: string;
  "data-text-body-anchor"?: string;
  "data-text-body-anchor-center"?: string;
  "data-text-body-autofit-type"?: string;
  "data-text-body-insets"?: string;
  "data-text-body-vertical"?: string;
  "data-text-body-wrap"?: string;
  "data-wrap-text"?: string;
  "data-wrap-type"?: string;
}

function booleanString(value: boolean | undefined): string | undefined {
  return value === undefined ? undefined : String(value);
}

function numberString(value: number | undefined): string | undefined {
  return value === undefined ? undefined : String(value);
}

interface ParagraphAnchorOffset {
  xPx?: number;
  yPx?: number;
}

function isParagraphRelativeAnchor(relative: string | undefined): boolean {
  return relative === "paragraph" || relative === "line";
}

function pxNumber(value: CSSProperties["top"]): number | undefined {
  if (typeof value !== "string" || !value.endsWith("px")) {
    return undefined;
  }
  const parsed = Number(value.slice(0, -2));
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function withParagraphAnchorOffset(
  style: CSSProperties,
  offset: ParagraphAnchorOffset | undefined
): CSSProperties {
  const left = pxNumber(style.left);
  const top = pxNumber(style.top);
  const nextLeft =
    left === undefined || offset?.xPx === undefined
      ? undefined
      : `${left + offset.xPx}px`;
  const nextTop =
    top === undefined || offset?.yPx === undefined
      ? undefined
      : `${top + offset.yPx}px`;

  if (nextLeft === undefined && nextTop === undefined) {
    return style;
  }

  return {
    ...style,
    ...(nextLeft === undefined ? {} : { left: nextLeft }),
    ...(nextTop === undefined ? {} : { top: nextTop })
  };
}

function relativeHeightValue(object: DocxRenderFloatingObject): number {
  const value = object.position?.relativeHeight;
  return value === undefined || !Number.isFinite(value) ? 0 : value;
}

type TextScaleMode = "measured" | "nativeFlow";

export function textBoxParagraphTextScaleMode(
  paragraph: NonNullable<DocxRenderFloatingObject["textParagraphs"]>[number]
): TextScaleMode {
  if (paragraph.style.textAlign !== "justify" || paragraph.list) {
    return "measured";
  }

  if (
    !inlinesHaveScaledText(paragraph.inlines) ||
    inlinesHaveJustifiableSpace(paragraph.inlines)
  ) {
    return "nativeFlow";
  }

  return "measured";
}

export function floatingObjectsForPlacement(
  objects: readonly DocxRenderFloatingObject[],
  placement: "behind" | "front"
): DocxRenderFloatingObject[] {
  return objects
    .map((object, index) => ({ object, index }))
    .filter(({ object }) =>
      placement === "behind"
        ? object.position?.behindDocument
        : !object.position?.behindDocument
    )
    .sort((left, right) => {
      const relativeHeightDiff =
        relativeHeightValue(left.object) - relativeHeightValue(right.object);
      return relativeHeightDiff === 0
        ? left.index - right.index
        : relativeHeightDiff;
    })
    .map(({ object }) => object);
}

export function paragraphAnchorOffsetYPx(
  paragraphTopPx: number,
  pageTopPx: number,
  pageMarginTopPx: number
): number {
  return paragraphTopPx - pageTopPx - pageMarginTopPx;
}

export function paragraphAnchorOffsetXPx(
  paragraphLeftPx: number,
  pageLeftPx: number,
  pageMarginLeftPx: number
): number {
  return paragraphLeftPx - pageLeftPx - pageMarginLeftPx;
}

function drawingSvgPaint(
  object: DocxRenderFloatingObject,
  fillId?: string
): {
  fill: string;
  fillOpacity: number | undefined;
  imageCrop: DrawingMlVisualImageCrop | undefined;
  imageFillSrc: string | undefined;
  stroke: string | undefined;
  strokeDasharray: string | undefined;
  strokeOpacity: number | undefined;
  strokeWidth: number | undefined;
} {
  const visualFill = drawingMlVisualFillFromMetadata(
    object.metadata?.drawingMl
  );
  const visualLine = drawingMlVisualLineFromMetadata(
    object.metadata?.drawingMl
  );
  const imageFillSrc =
    visualFill?.kind === "image" ? object.metadata?.fillImageSrc : undefined;
  const fill =
    imageFillSrc && fillId
      ? `url(#${fillId})`
      : visualFill?.kind === "none"
        ? "transparent"
        : (visualFill?.color ??
          svgColor(
            object.metadata?.fillColorRgb ?? object.metadata?.fillColorPreset
          ) ??
          "transparent");
  const hasVisibleLineFill =
    object.metadata?.lineFillType !== "none" &&
    object.metadata?.lineFillType !== "noFill";
  const stroke =
    visualLine?.color ??
    (hasVisibleLineFill
      ? svgColor(
          object.metadata?.lineColorRgb ?? object.metadata?.lineColorPreset
        )
      : undefined);

  return {
    fill,
    fillOpacity:
      visualFill?.opacity ?? svgOpacity(object.metadata?.fillColorAlpha),
    imageCrop: visualFill?.imageCrop,
    imageFillSrc,
    stroke,
    strokeDasharray: svgDashArray(visualLine?.dashArray),
    strokeOpacity:
      visualLine?.opacity ?? svgOpacity(object.metadata?.lineColorAlpha),
    strokeWidth: visualLine?.widthPx ?? svgLineWidth(object.metadata?.lineWidth)
  };
}

export function textBoxParagraphClassName(hasList: boolean): string {
  return hasList
    ? "tsh-docx-floating-textbox-paragraph tsh-docx-floating-textbox-paragraph-list"
    : "tsh-docx-floating-textbox-paragraph";
}

export function textBoxParagraphContentStyle(
  paragraph: NonNullable<DocxRenderFloatingObject["textParagraphs"]>[number]
): CSSProperties | undefined {
  return paragraphContentStyle(
    paragraph.style,
    Boolean(paragraph.list),
    undefined
  );
}

export function textBoxParagraphFallbackFontSizePx(
  paragraph: NonNullable<DocxRenderFloatingObject["textParagraphs"]>[number]
): number | undefined {
  const sizes = paragraph.inlines.flatMap((inline) =>
    inline.style.fontSizePx === undefined ? [] : [inline.style.fontSizePx]
  );
  return sizes.length ? Math.max(...sizes) : undefined;
}

function DocxCustomGeometryShape({
  object
}: {
  object: DocxRenderFloatingObject;
}) {
  const paths = object.metadata?.customGeometryPaths ?? [];
  const viewBox = drawingMlCustomGeometryViewBox(paths);
  if (!paths.length || !viewBox) {
    return null;
  }

  const fillId = `docx-floating-fill-${safeSvgId(object.id)}`;
  const paint = drawingSvgPaint(object, fillId);
  const svgPaths = drawingMlCustomGeometrySvgPaths(paths, { viewBox });

  return (
    <svg
      aria-hidden
      className="tsh-docx-floating-shape-custom-geometry"
      focusable="false"
      height="100%"
      preserveAspectRatio="none"
      viewBox={`0 0 ${viewBox.width} ${viewBox.height}`}
      width="100%"
    >
      {paint.imageFillSrc ? (
        <defs>
          <ImageFillPattern
            crop={paint.imageCrop}
            id={fillId}
            src={paint.imageFillSrc}
          />
        </defs>
      ) : null}
      {svgPaths.map((path) => {
        return (
          <path
            d={path.d}
            fill={path.fill ? paint.fill : "none"}
            fillOpacity={paint.fillOpacity}
            fillRule="evenodd"
            key={`custom-geometry-${path.d}`}
            stroke={path.stroke ? paint.stroke : undefined}
            strokeDasharray={paint.strokeDasharray}
            strokeOpacity={paint.strokeOpacity}
            strokeWidth={paint.strokeWidth}
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}

function DocxPresetGeometryShape({
  object
}: {
  object: DocxRenderFloatingObject;
}) {
  const preset = object.metadata?.presetGeometry;
  if (!supportsSvgPresetGeometry(preset)) {
    return null;
  }

  const width = Math.max(1, object.widthPx ?? 1);
  const height = Math.max(1, object.heightPx ?? 1);
  const fillId = `docx-floating-fill-${safeSvgId(object.id)}`;
  const paint = drawingSvgPaint(object, fillId);

  return (
    <svg
      aria-hidden
      className="tsh-docx-floating-shape-preset-geometry"
      focusable="false"
      height="100%"
      preserveAspectRatio="none"
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
    >
      {paint.imageFillSrc ? (
        <defs>
          <ImageFillPattern
            crop={paint.imageCrop}
            id={fillId}
            src={paint.imageFillSrc}
          />
        </defs>
      ) : null}
      {preset === "ellipse" ? (
        <ellipse
          cx={width / 2}
          cy={height / 2}
          fill={paint.fill}
          fillOpacity={paint.fillOpacity}
          rx={width / 2}
          ry={height / 2}
          stroke={paint.stroke}
          strokeDasharray={paint.strokeDasharray}
          strokeOpacity={paint.strokeOpacity}
          strokeWidth={paint.strokeWidth}
          vectorEffect="non-scaling-stroke"
        />
      ) : (
        <path
          d={presetGeometryPathD(preset, width, height)}
          fill={paint.fill}
          fillOpacity={paint.fillOpacity}
          stroke={paint.stroke}
          strokeDasharray={paint.strokeDasharray}
          strokeOpacity={paint.strokeOpacity}
          strokeWidth={paint.strokeWidth}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

export function floatingObjectProps(
  object: DocxRenderFloatingObject
): FloatingObjectProps {
  return {
    "data-anchor-allow-overlap": booleanString(object.position?.allowOverlap),
    "data-anchor-behind-document": booleanString(
      object.position?.behindDocument
    ),
    "data-anchor-horizontal-align": object.position?.horizontalAlign,
    "data-anchor-horizontal-offset": numberString(
      object.position?.horizontalOffsetPx
    ),
    "data-anchor-horizontal-relative": object.position?.horizontalRelative,
    "data-anchor-layout-in-cell": booleanString(object.position?.layoutInCell),
    "data-anchor-locked": booleanString(object.position?.locked),
    "data-anchor-relative-height": numberString(
      object.position?.relativeHeight
    ),
    "data-anchor-vertical-align": object.position?.verticalAlign,
    "data-anchor-vertical-offset": numberString(
      object.position?.verticalOffsetPx
    ),
    "data-anchor-vertical-relative": object.position?.verticalRelative,
    "data-chart-relationship-id": object.metadata?.chartRelationshipId,
    "data-floating-id": object.id,
    "data-floating-kind": object.kind,
    "data-floating-object-kind": object.metadata?.objectKind,
    "data-ole-relationship-id": object.metadata?.oleRelationshipId,
    "data-relationship-ids": object.metadata?.relationshipIds?.length
      ? object.metadata.relationshipIds.join(" ")
      : undefined,
    "data-source-node-path": object.metadata?.source?.nodePath,
    "data-source-package-path": object.metadata?.source?.packagePath,
    "data-text-body-anchor": object.metadata?.textBodyAnchor,
    "data-text-body-anchor-center": object.metadata?.textBodyAnchorCenter,
    "data-text-body-autofit-type": object.metadata?.textBodyAutofitType,
    "data-text-body-insets":
      object.metadata?.textBodyInsetLeft ||
      object.metadata?.textBodyInsetTop ||
      object.metadata?.textBodyInsetRight ||
      object.metadata?.textBodyInsetBottom
        ? [
            object.metadata.textBodyInsetLeft ?? "",
            object.metadata.textBodyInsetTop ?? "",
            object.metadata.textBodyInsetRight ?? "",
            object.metadata.textBodyInsetBottom ?? ""
          ].join(" ")
        : undefined,
    "data-text-body-vertical": object.metadata?.textBodyVertical,
    "data-text-body-wrap": object.metadata?.textBodyWrap,
    "data-wrap-text": object.position?.wrapText ?? object.metadata?.wrapText,
    "data-wrap-type": object.position?.wrapType ?? object.metadata?.wrapType
  };
}

function DocxFloatingObjectRenderer({
  object,
  page,
  paragraphAnchorOffset
}: {
  object: DocxRenderFloatingObject;
  page: DocxLayoutPage;
  paragraphAnchorOffset?: ParagraphAnchorOffset;
}) {
  const metadataProps = floatingObjectProps(object);
  const style = withParagraphAnchorOffset(
    floatingObjectStyle(object, page.page),
    paragraphAnchorOffset
  );
  const renderTextBoxInlines = (
    objectId: string,
    paragraph: NonNullable<DocxRenderFloatingObject["textParagraphs"]>[number]
  ) => {
    const textScaleMode = textBoxParagraphTextScaleMode(paragraph);
    const paragraphKey = `${paragraph.source?.packagePath ?? "part"}-${paragraph.source?.nodePath ?? paragraph.inlines.map((inline) => inline.text).join("|")}`;

    if (paragraph.inlines.length === 0) {
      return (
        <span
          aria-hidden
          key={`${objectId}-textbox-inline-${paragraphKey}-empty`}
        >
          {"\u200b"}
        </span>
      );
    }

    return paragraph.inlines.map((inline) => (
      <DocxTextRunRenderer
        key={`${objectId}-textbox-inline-${inline.source?.packagePath ?? "part"}-${inline.source?.nodePath ?? inline.text}`}
        metadataProps={{
          "data-source-node-path": inline.source?.nodePath,
          "data-source-package-path": inline.source?.packagePath
        }}
        scaleMode={textScaleMode}
        style={inline.style}
        text={inline.text}
      />
    ));
  };

  if (object.kind === "image" && object.src) {
    const effectFrameStyle = floatingImageEffectFrameStyle(object, page.page);
    if (effectFrameStyle) {
      const frameStyle = withParagraphAnchorOffset(
        effectFrameStyle,
        paragraphAnchorOffset
      );
      const effectCropFrameStyle = imageEffectCropFrameStyle(object);
      if (effectCropFrameStyle) {
        return (
          <div
            className="tsh-docx-floating-object tsh-docx-floating-image tsh-docx-floating-image-effect-frame"
            style={frameStyle}
            title={object.title}
            {...metadataProps}
          >
            <span
              className="tsh-docx-floating-image-crop-frame tsh-docx-floating-image-effect-content"
              style={effectCropFrameStyle}
            >
              <img
                alt={object.alt ?? object.title ?? ""}
                className="tsh-docx-floating-image-crop-content"
                src={object.src}
                style={imageCropContentStyle(object)}
              />
            </span>
          </div>
        );
      }

      return (
        <div
          className="tsh-docx-floating-object tsh-docx-floating-image tsh-docx-floating-image-effect-frame"
          style={frameStyle}
          title={object.title}
          {...metadataProps}
        >
          <img
            alt={object.alt ?? object.title ?? ""}
            className="tsh-docx-floating-image-effect-content"
            src={object.src}
            style={imageEffectContentStyle(object)}
          />
        </div>
      );
    }

    const cropContentStyle = imageCropContentStyle(object);
    if (cropContentStyle) {
      return (
        <div
          className="tsh-docx-floating-object tsh-docx-floating-image tsh-docx-floating-image-crop-frame"
          style={{ ...style, overflow: "hidden" }}
          title={object.title}
          {...metadataProps}
        >
          <img
            alt={object.alt ?? object.title ?? ""}
            className="tsh-docx-floating-image-crop-content"
            src={object.src}
            style={cropContentStyle}
          />
        </div>
      );
    }

    return (
      <img
        alt={object.alt ?? object.title ?? ""}
        className="tsh-docx-floating-object tsh-docx-floating-image"
        src={object.src}
        style={style}
        title={object.title}
        {...metadataProps}
      />
    );
  }

  if (
    object.kind === "textBox" &&
    (object.textParagraphs?.length || object.text)
  ) {
    return (
      <div
        className="tsh-docx-floating-object tsh-docx-floating-textbox"
        style={style}
        {...metadataProps}
      >
        {object.textParagraphs?.length
          ? object.textParagraphs.map((paragraph) => (
              <p
                className={textBoxParagraphClassName(Boolean(paragraph.list))}
                data-source-node-path={paragraph.source?.nodePath}
                data-source-package-path={paragraph.source?.packagePath}
                key={`${object.id}-textbox-paragraph-${paragraph.source?.packagePath ?? "part"}-${
                  paragraph.source?.nodePath ??
                  paragraph.inlines.map((inline) => inline.text).join("|")
                }`}
                style={paragraphStyle(
                  paragraph.style,
                  textBoxParagraphFallbackFontSizePx(paragraph)
                )}
              >
                {paragraph.list ? (
                  <>
                    <span
                      className="tsh-docx-floating-textbox-list-marker"
                      {...listMarkerProps(paragraph.list)}
                    >
                      {paragraph.list.label}
                    </span>
                    <span
                      className="tsh-docx-floating-textbox-list-content"
                      style={textBoxParagraphContentStyle(paragraph)}
                    >
                      {renderTextBoxInlines(object.id, paragraph)}
                    </span>
                  </>
                ) : (
                  renderTextBoxInlines(object.id, paragraph)
                )}
              </p>
            ))
          : object.text}
      </div>
    );
  }

  if (object.kind === "shape") {
    const customGeometry = object.metadata?.customGeometryPaths?.length ? (
      <DocxCustomGeometryShape object={object} />
    ) : null;
    const presetGeometry = customGeometry ? null : (
      <DocxPresetGeometryShape object={object} />
    );
    return (
      <div
        className="tsh-docx-floating-object tsh-docx-floating-shape"
        style={style}
        title={object.title}
        {...metadataProps}
      >
        {customGeometry}
        {presetGeometry}
      </div>
    );
  }

  {
    const placeholderLabel = drawingPlaceholderLabel(
      object.metadata,
      object.title ?? object.alt
    );
    if (placeholderLabel) {
      return (
        <div
          className="tsh-docx-floating-object tsh-docx-floating-placeholder"
          style={style}
          title={object.title}
          {...metadataProps}
        >
          {placeholderLabel}
        </div>
      );
    }
  }

  return null;
}

export function DocxFloatingLayerRenderer({
  page,
  placement = "front"
}: DocxFloatingLayerRendererProps) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [paragraphAnchorOffsets, setParagraphAnchorOffsets] = useState<
    Record<string, ParagraphAnchorOffset>
  >({});
  const floatingObjects = useMemo(
    () => floatingObjectsForPlacement(page.floatingObjects, placement),
    [page.floatingObjects, placement]
  );

  useLayoutEffect(() => {
    const layer = layerRef.current;
    const pageElement = layer?.closest<HTMLElement>(".tsh-docx-layout-page");
    if (!layer || !pageElement) {
      return;
    }

    const paragraphElements = [
      ...pageElement.querySelectorAll<HTMLElement>(
        ".tsh-docx-paragraph[data-source-node-path]"
      )
    ];
    const pageLeft = pageElement.getBoundingClientRect().left;
    const pageTop = pageElement.getBoundingClientRect().top;
    const nextOffsets: Record<string, ParagraphAnchorOffset> = {};

    for (const object of floatingObjects) {
      const needsHorizontalOffset = isParagraphRelativeAnchor(
        object.position?.horizontalRelative
      );
      const needsVerticalOffset = isParagraphRelativeAnchor(
        object.position?.verticalRelative
      );
      if (!needsHorizontalOffset && !needsVerticalOffset) {
        continue;
      }
      const sourcePath = object.metadata?.source?.nodePath;
      if (!sourcePath) {
        continue;
      }

      let matchedParagraph: HTMLElement | undefined;
      for (const paragraphElement of paragraphElements) {
        const paragraphSourcePath = paragraphElement.getAttribute(
          "data-source-node-path"
        );
        if (
          !paragraphSourcePath ||
          (sourcePath !== paragraphSourcePath &&
            !sourcePath.startsWith(`${paragraphSourcePath}/`))
        ) {
          continue;
        }
        if (
          !matchedParagraph ||
          paragraphSourcePath.length >
            (matchedParagraph.getAttribute("data-source-node-path")?.length ??
              0)
        ) {
          matchedParagraph = paragraphElement;
        }
      }

      if (matchedParagraph) {
        const paragraphRect = matchedParagraph.getBoundingClientRect();
        nextOffsets[object.id] = {
          ...(needsHorizontalOffset
            ? {
                xPx: paragraphAnchorOffsetXPx(
                  paragraphRect.left,
                  pageLeft,
                  page.page.marginLeftPx
                )
              }
            : {}),
          ...(needsVerticalOffset
            ? {
                yPx: paragraphAnchorOffsetYPx(
                  paragraphRect.top,
                  pageTop,
                  page.page.marginTopPx
                )
              }
            : {})
        };
      }
    }

    setParagraphAnchorOffsets((current) => {
      const currentJson = JSON.stringify(current);
      const nextJson = JSON.stringify(nextOffsets);
      return currentJson === nextJson ? current : nextOffsets;
    });
  }, [floatingObjects]);

  if (floatingObjects.length === 0) {
    return null;
  }

  return (
    <div
      aria-hidden
      className="tsh-docx-floating-layer"
      data-floating-layer-placement={placement}
      ref={layerRef}
      style={floatingLayerStyle(placement)}
    >
      {floatingObjects.map((object) => (
        <DocxFloatingObjectRenderer
          key={object.id}
          object={object}
          page={page}
          paragraphAnchorOffset={paragraphAnchorOffsets[object.id]}
        />
      ))}
    </div>
  );
}
