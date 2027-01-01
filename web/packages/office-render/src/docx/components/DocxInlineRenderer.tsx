import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import type { CSSProperties } from "react";
import {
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
import type {
  DocxRenderField,
  DocxRenderImage,
  DocxRenderInline,
  DocxRenderMarkupRange,
  DocxRenderMath,
  DocxRenderRevision,
  DocxRenderRuby,
  DocxRenderSpecialCharacter,
  DocxRenderTab,
  DocxRenderTextStyle
} from "../model";
import {
  imageCropContentStyle,
  imageCropFrameStyle,
  imageEffectContentStyle,
  imageEffectCropFrameStyle,
  imageEffectFrameStyle,
  imageStyle,
  textStyle
} from "../styles/to-css";
import { DocxTextRunRenderer } from "./DocxTextRunRenderer";
import { drawingPlaceholderLabel } from "./drawing-placeholder";
import { ImageFillPattern } from "./ImageFillPattern";
import type { DocxRenderContext } from "./render-context";
import { keyForInline } from "./render-keys";

interface DocxInlineRendererProps {
  context?: DocxRenderContext;
  inline: DocxRenderInline;
  textScaleMode?: "measured" | "nativeFlow";
}

interface FieldProps {
  "data-field-arguments"?: string;
  "data-field-dirty"?: string;
  "data-field-has-result"?: string;
  "data-field-id"?: string;
  "data-field-lock"?: string;
  "data-field-role"?: string;
  "data-field-switches"?: string;
  "data-field-type"?: string;
  "data-form-field-kind"?: string;
  "data-form-value"?: string;
  title?: string;
}

interface TabProps {
  "data-tab-align"?: string;
  "data-tab-leader"?: string;
  "data-tab-positional"?: string;
  "data-tab-relative-to"?: string;
  style?: CSSProperties;
}

interface LineBreakProps {
  "data-break-clear"?: string;
  "data-break-type"?: string;
  style?: CSSProperties;
}

interface MarkupRangeProps {
  "data-displaced-by-custom-xml"?: string;
  "data-markup-range-author"?: string;
  "data-markup-range-column-first"?: string;
  "data-markup-range-column-last"?: string;
  "data-markup-range-date"?: string;
  "data-markup-range-editor"?: string;
  "data-markup-range-editor-group"?: string;
  "data-markup-range-id"?: string;
  "data-markup-range-kind"?: string;
  "data-proof-error-type"?: string;
}

interface MathProps {
  "data-math-object-count"?: string;
  "data-math-object-kinds"?: string;
  "data-math-token-count"?: string;
}

interface RubyProps {
  "data-ruby-align"?: string;
  "data-ruby-base-size"?: string;
  "data-ruby-east-asian-font"?: string;
  "data-ruby-raise"?: string;
  "data-ruby-size"?: string;
}

interface RevisionProps {
  "data-displaced-by-custom-xml"?: string;
  "data-revision-author"?: string;
  "data-revision-date"?: string;
  "data-revision-id"?: string;
  "data-revision-type"?: string;
}

interface SpecialCharacterProps {
  "data-special-character-char"?: string;
  "data-special-character-font"?: string;
  "data-special-character-kind"?: string;
}

interface TextStyleProps {
  "data-caps"?: string;
  "data-hidden"?: string;
  "data-language-bidi"?: string;
  "data-language-east-asia"?: string;
  "data-small-caps"?: string;
  "data-style-chain"?: string;
  "data-style-id"?: string;
  "data-vertical-align"?: string;
  lang?: string;
}

function booleanString(value: boolean | undefined): string | undefined {
  return value === undefined ? undefined : String(value);
}

function listString(values: string[] | undefined): string | undefined {
  return values?.length ? values.join(" ") : undefined;
}

function normalizedFieldType(field: DocxRenderField): string | undefined {
  return (
    field.fieldType ||
    field.fieldArguments?.[0] ||
    field.fieldInstruction?.trim().split(/\s+/u)[0]
  )?.toUpperCase();
}

function nonNegativeInteger(value: string | undefined): number | undefined {
  const parsed = value?.trim() ? Number(value) : undefined;
  if (parsed === undefined || !Number.isInteger(parsed) || parsed < 0) {
    return undefined;
  }
  return parsed;
}

function alphabeticNumber(value: number, uppercase: boolean): string {
  let remaining = Math.max(1, Math.floor(value));
  let label = "";
  while (remaining > 0) {
    remaining -= 1;
    label =
      String.fromCharCode((remaining % 26) + (uppercase ? 65 : 97)) + label;
    remaining = Math.floor(remaining / 26);
  }
  return label;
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
  let remaining = Math.max(1, Math.floor(value));
  let label = "";
  for (const [amount, numeral] of numerals) {
    while (remaining >= amount) {
      label += numeral;
      remaining -= amount;
    }
  }
  return uppercase ? label : label.toLowerCase();
}

function decimalZeroNumber(value: number): string {
  const label = String(Math.max(0, Math.floor(value)));
  return label.length === 1 ? `0${label}` : label;
}

function fullWidthDecimalNumber(value: number): string {
  return String(Math.max(0, Math.floor(value))).replace(/[0-9]/gu, (digit) =>
    String.fromCodePoint(0xff10 + Number(digit))
  );
}

function circledNumber(value: number): string {
  const normalized = Math.max(0, Math.floor(value));
  if (normalized === 0) {
    return String.fromCodePoint(0x24ea);
  }
  if (normalized >= 1 && normalized <= 20) {
    return String.fromCodePoint(0x2460 + normalized - 1);
  }
  if (normalized >= 21 && normalized <= 35) {
    return String.fromCodePoint(0x3251 + normalized - 21);
  }
  if (normalized >= 36 && normalized <= 50) {
    return String.fromCodePoint(0x32b1 + normalized - 36);
  }
  return String(value);
}

function isPageNumberFormat(value: string | undefined): value is string {
  switch (value?.trim()) {
    case "ALPHABETIC":
    case "Arabic":
    case "CircleNum":
    case "ROMAN":
    case "alphabetic":
    case "decimal":
    case "decimalFullWidth":
    case "decimalEnclosedCircle":
    case "decimalEnclosedCircleChinese":
    case "decimalZero":
    case "ideographEnclosedCircle":
    case "lowerLetter":
    case "lowerLetterN":
    case "lowerRoman":
    case "roman":
    case "upperLetter":
    case "upperLetterN":
    case "upperRoman":
      return true;
    default:
      return false;
  }
}

function formattedPageNumber(
  value: number,
  format: string | undefined
): string {
  switch (format?.trim()) {
    case "decimalZero":
      return decimalZeroNumber(value);
    case "decimalFullWidth":
      return fullWidthDecimalNumber(value);
    case "upperRoman":
    case "ROMAN":
      return romanNumber(value, true);
    case "lowerRoman":
    case "roman":
      return romanNumber(value, false);
    case "ALPHABETIC":
    case "upperLetter":
    case "upperLetterN":
      return alphabeticNumber(value, true);
    case "alphabetic":
    case "lowerLetter":
    case "lowerLetterN":
      return alphabeticNumber(value, false);
    case "CircleNum":
    case "decimalEnclosedCircle":
    case "decimalEnclosedCircleChinese":
    case "ideographEnclosedCircle":
      return circledNumber(value);
    default:
      return String(value);
  }
}

function fieldNumberFormat(field: DocxRenderField): string | undefined {
  for (let index = 0; index < (field.fieldSwitches?.length ?? 0); index += 1) {
    if (field.fieldSwitches?.[index] !== "\\*") {
      continue;
    }
    const format = field.fieldSwitches[index + 1];
    if (isPageNumberFormat(format)) {
      return format;
    }
  }

  const matches = field.fieldInstruction?.matchAll(
    /\\\*\s+("?)([A-Za-z0-9]+)\1/gu
  );
  for (const match of matches ?? []) {
    if (isPageNumberFormat(match[2])) {
      return match[2];
    }
  }

  return undefined;
}

function pageNumberFromContext(
  context: DocxRenderContext | undefined
): number | undefined {
  if (!context) {
    return undefined;
  }
  if (context.pageIndexInSection !== undefined) {
    return (
      (nonNegativeInteger(context.pageNumberStart) ?? 1) +
      context.pageIndexInSection
    );
  }
  return context.pageIndexInDocument === undefined
    ? undefined
    : context.pageIndexInDocument + 1;
}

function pageFieldVisibleText(
  field: DocxRenderField,
  context?: DocxRenderContext
): string | undefined {
  if (
    field.fieldRole &&
    field.fieldRole !== "simple" &&
    field.fieldRole !== "result"
  ) {
    return undefined;
  }

  switch (normalizedFieldType(field)) {
    case "PAGE": {
      const pageNumber = pageNumberFromContext(context);
      return pageNumber === undefined
        ? undefined
        : formattedPageNumber(
            pageNumber,
            fieldNumberFormat(field) ?? context?.pageNumberFormat
          );
    }
    case "NUMPAGES":
      return context?.pageCount === undefined
        ? undefined
        : formattedPageNumber(
            context.pageCount,
            fieldNumberFormat(field) ?? context.pageNumberFormat
          );
    case "SECTIONPAGES":
      return context?.sectionPageCount === undefined
        ? undefined
        : formattedPageNumber(
            context.sectionPageCount,
            fieldNumberFormat(field) ?? context.pageNumberFormat
          );
    default:
      return undefined;
  }
}

export function fieldVisibleText(
  field: DocxRenderField,
  context?: DocxRenderContext
): string | undefined {
  const pageText = pageFieldVisibleText(field, context);
  if (pageText !== undefined) {
    return pageText;
  }
  if (field.visibleText) {
    return field.visibleText;
  }
  if (
    field.fieldResult &&
    (!field.fieldRole ||
      field.fieldRole === "simple" ||
      field.fieldRole === "result")
  ) {
    return field.fieldResult;
  }

  return undefined;
}

function renderableInlineShape(image: DocxRenderImage): boolean {
  return Boolean(
    image.widthPx !== undefined &&
    image.heightPx !== undefined &&
    (image.metadata?.customGeometryPaths?.length ||
      image.metadata?.fillColorRgb ||
      image.metadata?.fillColorPreset ||
      image.metadata?.lineColorRgb ||
      image.metadata?.lineColorPreset ||
      image.metadata?.lineFillType ||
      image.metadata?.presetGeometry ||
      image.metadata?.objectKind === "wsp")
  );
}

function InlinePresetGeometryShape({ image }: { image: DocxRenderImage }) {
  const preset = image.metadata?.presetGeometry;
  if (!supportsSvgPresetGeometry(preset)) {
    return null;
  }

  const width = Math.max(1, image.widthPx ?? 1);
  const height = Math.max(1, image.heightPx ?? 1);
  const visualFill = drawingMlVisualFillFromMetadata(image.metadata?.drawingMl);
  const visualLine = drawingMlVisualLineFromMetadata(image.metadata?.drawingMl);
  const imageFillSrc =
    visualFill?.kind === "image" ? image.metadata?.fillImageSrc : undefined;
  const fillId = `docx-inline-fill-${safeSvgId(image.metadata?.docPropertyId ?? image.metadata?.imageRelationshipId ?? image.metadata?.source?.nodePath)}`;
  const hasVisibleLineFill =
    image.metadata?.lineFillType !== "none" &&
    image.metadata?.lineFillType !== "noFill";
  const stroke =
    visualLine?.color ??
    (hasVisibleLineFill
      ? svgColor(
          image.metadata?.lineColorRgb ?? image.metadata?.lineColorPreset
        )
      : undefined);
  const fill = imageFillSrc
    ? `url(#${fillId})`
    : visualFill?.kind === "none"
      ? "transparent"
      : (visualFill?.color ??
        svgColor(
          image.metadata?.fillColorRgb ?? image.metadata?.fillColorPreset
        ) ??
        "transparent");
  const strokeDasharray = svgDashArray(visualLine?.dashArray);
  const strokeOpacity =
    visualLine?.opacity ?? svgOpacity(image.metadata?.lineColorAlpha);
  const strokeWidth =
    visualLine?.widthPx ?? svgLineWidth(image.metadata?.lineWidth);
  const fillOpacity =
    visualFill?.opacity ?? svgOpacity(image.metadata?.fillColorAlpha);

  return (
    <svg
      aria-hidden
      className="tsh-docx-inline-shape-preset-geometry"
      focusable="false"
      height="100%"
      preserveAspectRatio="none"
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
    >
      {imageFillSrc ? (
        <defs>
          <ImageFillPattern
            crop={visualFill?.imageCrop}
            id={fillId}
            src={imageFillSrc}
          />
        </defs>
      ) : null}
      {preset === "ellipse" ? (
        <ellipse
          cx={width / 2}
          cy={height / 2}
          fill={fill}
          fillOpacity={fillOpacity}
          rx={width / 2}
          ry={height / 2}
          stroke={stroke}
          strokeDasharray={strokeDasharray}
          strokeOpacity={strokeOpacity}
          strokeWidth={strokeWidth}
          vectorEffect="non-scaling-stroke"
        />
      ) : (
        <path
          d={presetGeometryPathD(preset, width, height)}
          fill={fill}
          fillOpacity={fillOpacity}
          stroke={stroke}
          strokeDasharray={strokeDasharray}
          strokeOpacity={strokeOpacity}
          strokeWidth={strokeWidth}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

export function textStyleProps(style: DocxRenderTextStyle): TextStyleProps {
  return {
    "data-caps": booleanString(style.caps),
    "data-hidden": booleanString(style.hidden),
    "data-language-bidi": style.languageBidi,
    "data-language-east-asia": style.languageEastAsia,
    "data-small-caps": booleanString(style.smallCaps),
    "data-style-chain": listString(style.resolvedStyleChain),
    "data-style-id": style.styleId,
    "data-vertical-align": style.verticalAlign,
    lang: style.language
  };
}

export function hyperlinkStyle(style: DocxRenderTextStyle): CSSProperties {
  const resolvedStyle = textStyle(style);

  return {
    ...resolvedStyle,
    color: resolvedStyle.color ?? "inherit",
    textDecoration: resolvedStyle.textDecoration ?? "none",
    overflowWrap: "anywhere"
  };
}

export function fieldProps(field: DocxRenderField): FieldProps {
  return {
    "data-field-arguments": listString(field.fieldArguments),
    "data-field-dirty": booleanString(field.dirty),
    "data-field-has-result":
      field.fieldResult === undefined ? undefined : "true",
    "data-field-id": field.fieldId,
    "data-field-lock": booleanString(field.fieldLock),
    "data-field-role": field.fieldRole,
    "data-field-switches": listString(field.fieldSwitches),
    "data-field-type": field.fieldType,
    "data-form-field-kind": field.formFieldKind,
    "data-form-value": field.formValue
  };
}

export function tabProps(tab: DocxRenderTab): TabProps {
  return {
    "data-tab-align": tab.alignment,
    "data-tab-leader": tab.leader,
    "data-tab-positional": booleanString(tab.positional),
    "data-tab-relative-to": tab.relativeTo,
    style: tab.widthPx ? { tabSize: `${tab.widthPx}px` } : undefined
  };
}

export function lineBreakProps(inline: DocxRenderInline): LineBreakProps {
  if (inline.type !== "lineBreak") {
    return {};
  }

  const clear =
    !inline.clear || inline.clear === "none" ? undefined : inline.clear;
  const cssClear =
    clear === "all"
      ? "both"
      : clear === "left" || clear === "right"
        ? clear
        : undefined;
  if (!clear && !inline.breakType) {
    return {};
  }

  return {
    ...(clear ? { "data-break-clear": clear } : {}),
    ...(inline.breakType ? { "data-break-type": inline.breakType } : {}),
    ...(cssClear ? { style: { clear: cssClear } } : {})
  };
}

export function markupRangeProps(
  range: DocxRenderMarkupRange
): MarkupRangeProps {
  return {
    "data-displaced-by-custom-xml": range.displacedByCustomXml,
    "data-markup-range-author": range.author,
    "data-markup-range-column-first": range.columnFirst,
    "data-markup-range-column-last": range.columnLast,
    "data-markup-range-date": range.date,
    "data-markup-range-editor": range.editor,
    "data-markup-range-editor-group": range.editorGroup,
    "data-markup-range-id": range.id,
    "data-markup-range-kind": range.markerKind,
    "data-proof-error-type": range.proofErrorType
  };
}

export function mathProps(math: DocxRenderMath): MathProps {
  return {
    "data-math-object-count": math.objects?.length
      ? String(math.objects.length)
      : undefined,
    "data-math-object-kinds": math.objects?.length
      ? math.objects.map((object) => object.kind ?? "unknown").join(" ")
      : undefined,
    "data-math-token-count": math.tokens?.length
      ? String(math.tokens.length)
      : undefined
  };
}

export function rubyProps(ruby: DocxRenderRuby): RubyProps {
  return {
    "data-ruby-align": ruby.align,
    "data-ruby-base-size": ruby.hpsBaseText,
    "data-ruby-east-asian-font": ruby.fontEastAsia,
    "data-ruby-raise": ruby.hpsRaise,
    "data-ruby-size": ruby.hps
  };
}

export function revisionTooltipLabel(revision: DocxRenderRevision): string | undefined {
  return (
    [revision.changeType, revision.author, revision.date]
      .filter(Boolean)
      .join(" ") || undefined
  );
}

export function revisionProps(revision: DocxRenderRevision): RevisionProps {
  return {
    "data-displaced-by-custom-xml": revision.displacedByCustomXml,
    "data-revision-author": revision.author,
    "data-revision-date": revision.date,
    "data-revision-id": revision.id,
    "data-revision-type": revision.changeType
  };
}

export function specialCharacterProps(
  character: DocxRenderSpecialCharacter
): SpecialCharacterProps {
  return {
    "data-special-character-char": character.char,
    "data-special-character-font": character.font,
    "data-special-character-kind": character.kind
  };
}

function isDrawingSpacer(inline: DocxRenderInline): boolean {
  return (
    inline.type === "image" &&
    !inline.src &&
    ((inline.metadata?.drawingKind === "inline" &&
      inline.metadata?.objectKind === "drawing") ||
      inline.metadata?.wrapType === "wrapTopAndBottom")
  );
}

export function drawingSpacerStyle(inline: DocxRenderImage): CSSProperties {
  const { objectFit: _objectFit, ...baseStyle } = imageStyle(inline);
  return {
    ...baseStyle,
    display: "inline-block",
    verticalAlign: "top",
    width: inline.widthPx === undefined ? 0 : baseStyle.width
  };
}

export function DocxInlineRenderer({
  context,
  inline,
  textScaleMode = "measured"
}: DocxInlineRendererProps) {
  switch (inline.type) {
    case "bookmark":
      return <span className="tsh-docx-bookmark" id={inline.id} />;
    case "commentMarker":
      if (inline.markerKind !== "commentReference") {
        return (
          <span
            className="tsh-docx-comment-marker"
            data-comment-id={inline.commentId}
            data-marker-kind={inline.markerKind}
          />
        );
      }

      return (
        <QuickTooltip label="Comment">
          <sup
            className="tsh-docx-comment-reference"
            data-comment-id={inline.commentId}
          >
            [{inline.commentId ?? "*"}]
          </sup>
        </QuickTooltip>
      );
    case "contentControl":
      return (
        <span
          className="tsh-docx-content-control-inline"
          data-content-control-id={inline.metadata.id}
          data-content-control-kind={inline.metadata.controlKind}
          data-content-control-tag={inline.metadata.tag}
        >
          {inline.children.map((child) => (
            <DocxInlineRenderer
              inline={child}
              context={context}
              key={keyForInline(child)}
              textScaleMode={textScaleMode}
            />
          ))}
        </span>
      );
    case "customXml":
      return (
        <span
          className="tsh-docx-custom-xml-inline"
          data-custom-xml-element={inline.metadata.element}
          data-custom-xml-uri={inline.metadata.uri}
        >
          {inline.children.map((child) => (
            <DocxInlineRenderer
              inline={child}
              context={context}
              key={keyForInline(child)}
              textScaleMode={textScaleMode}
            />
          ))}
        </span>
      );
    case "field": {
      const visibleText = fieldVisibleText(inline, context);
      if (!visibleText) {
        return (
          <span className="tsh-docx-field-marker" {...fieldProps(inline)} />
        );
      }

      return (
        <span className="tsh-docx-field" {...fieldProps(inline)}>
          {visibleText}
        </span>
      );
    }
    case "markupRange":
      return (
        <span className="tsh-docx-markup-range" {...markupRangeProps(inline)} />
      );
    case "hyperlink":
      if (inline.href.startsWith("#")) {
        return (
          <a
            href={inline.href}
            style={hyperlinkStyle(inline.style)}
            {...textStyleProps(inline.style)}
          >
            {inline.children.map((child) => (
              <DocxInlineRenderer
                inline={child}
                context={context}
                key={keyForInline(child)}
                textScaleMode={textScaleMode}
              />
            ))}
          </a>
        );
      }

      return (
        <a
          href={inline.href}
          rel="noreferrer"
          style={hyperlinkStyle(inline.style)}
          target="_blank"
          {...textStyleProps(inline.style)}
        >
          {inline.children.map((child) => (
            <DocxInlineRenderer
              inline={child}
              context={context}
              key={keyForInline(child)}
              textScaleMode={textScaleMode}
            />
          ))}
        </a>
      );
    case "image":
      if (!inline.src) {
        if (renderableInlineShape(inline)) {
          const shapeNode = (
            <span
              aria-label={inline.alt ?? inline.title ?? "Drawing shape"}
              className="tsh-docx-image tsh-docx-inline-shape"
              role="img"
              style={imageStyle(inline)}
            >
              <InlinePresetGeometryShape image={inline} />
            </span>
          );
          return inline.title ? <QuickTooltip label={inline.title}>{shapeNode}</QuickTooltip> : shapeNode;
        }

        if (isDrawingSpacer(inline)) {
          return (
            <span
              aria-hidden
              className="tsh-docx-drawing-spacer"
              style={drawingSpacerStyle(inline)}
            />
          );
        }

        return (
          <span className="tsh-docx-image-placeholder">
            {drawingPlaceholderLabel(
              inline.metadata,
              inline.alt || inline.title
            ) ?? "image"}
          </span>
        );
      }

      {
        const effectFrameStyle = imageEffectFrameStyle(inline);
        if (effectFrameStyle) {
          const effectCropFrameStyle = imageEffectCropFrameStyle(inline);
          if (effectCropFrameStyle) {
            const node = (
              <span
                className="tsh-docx-image tsh-docx-image-effect-frame"
                style={effectFrameStyle}
              >
                <span
                  className="tsh-docx-image-crop-frame tsh-docx-image-effect-content"
                  style={effectCropFrameStyle}
                >
                  <img
                    alt={inline.alt ?? ""}
                    className="tsh-docx-image-crop-content"
                    src={inline.src}
                    style={imageCropContentStyle(inline)}
                  />
                </span>
              </span>
            );
            return inline.title ? <QuickTooltip label={inline.title}>{node}</QuickTooltip> : node;
          }

          const effectNode = (
            <span
              className="tsh-docx-image tsh-docx-image-effect-frame"
              style={effectFrameStyle}
            >
              <img
                alt={inline.alt ?? ""}
                className="tsh-docx-image-effect-content"
                src={inline.src}
                style={imageEffectContentStyle(inline)}
              />
            </span>
          );
          return inline.title ? <QuickTooltip label={inline.title}>{effectNode}</QuickTooltip> : effectNode;
        }

        const cropFrameStyle = imageCropFrameStyle(inline);
        if (cropFrameStyle) {
          const cropNode = (
            <span
              className="tsh-docx-image tsh-docx-image-crop-frame"
              style={cropFrameStyle}
            >
              <img
                alt={inline.alt ?? ""}
                className="tsh-docx-image-crop-content"
                src={inline.src}
                style={imageCropContentStyle(inline)}
              />
            </span>
          );
          return inline.title ? <QuickTooltip label={inline.title}>{cropNode}</QuickTooltip> : cropNode;
        }
      }

      const imageNode = (
        <img
          alt={inline.alt ?? ""}
          className="tsh-docx-image"
          src={inline.src}
          style={imageStyle(inline)}
        />
      );
      return inline.title ? <QuickTooltip label={inline.title}>{imageNode}</QuickTooltip> : imageNode;
    case "lineBreak":
      return <br {...lineBreakProps(inline)} />;
    case "math":
      return (
        <span className="tsh-docx-math" {...mathProps(inline)}>
          {inline.tokens?.map((token) => {
            if (token.type === "superscript") {
              const tokenKey = `${token.type}-${token.base}-${token.script}`;
              return (
                <span key={tokenKey}>
                  {token.base}
                  <sup>{token.script}</sup>
                </span>
              );
            }
            if (token.type === "subscript") {
              const tokenKey = `${token.type}-${token.base}-${token.script}`;
              return (
                <span key={tokenKey}>
                  {token.base}
                  <sub>{token.script}</sub>
                </span>
              );
            }

            const tokenKey = `${token.type}-${token.text}`;
            return <span key={tokenKey}>{token.text}</span>;
          }) ?? inline.text}
        </span>
      );
    case "pageBreak":
      return (
        <span
          className="tsh-docx-page-break"
          data-break-kind={inline.breakKind}
        />
      );
    case "ruby":
      return (
        <ruby
          className="tsh-docx-ruby"
          lang={inline.language}
          style={{
            fontFamily: inline.fontFamily
          }}
          {...rubyProps(inline)}
        >
          {inline.baseText}
          <rt className="tsh-docx-ruby-text">{inline.rubyText}</rt>
        </ruby>
      );
    case "revision": {
      const revisionLabel = revisionTooltipLabel(inline);
      const revisionNode = (
        <span
          className={`tsh-docx-revision tsh-docx-revision-${inline.changeType ?? "change"}`}
          {...revisionProps(inline)}
        >
          {inline.children.map((child) => (
            <DocxInlineRenderer
              inline={child}
              context={context}
              key={keyForInline(child)}
              textScaleMode={textScaleMode}
            />
          ))}
        </span>
      );
      return revisionLabel ? (
        <QuickTooltip label={revisionLabel}>{revisionNode}</QuickTooltip>
      ) : (
        revisionNode
      );
    }
    case "noteReference":
      return (
        <sup
          className="tsh-docx-note-reference"
          data-note-id={inline.noteId}
          data-note-type={inline.noteType}
        >
          {inline.noteId ?? "*"}
        </sup>
      );
    case "tab":
      return (
        <span className="tsh-docx-tab" {...tabProps(inline)}>
          {"\t"}
        </span>
      );
    case "specialCharacter":
      if (!inline.visibleText) {
        return (
          <span
            className="tsh-docx-special-character"
            {...specialCharacterProps(inline)}
          />
        );
      }

      return (
        <span
          className="tsh-docx-special-character"
          style={{ fontFamily: inline.font }}
          {...specialCharacterProps(inline)}
        >
          {inline.visibleText}
        </span>
      );
    case "text":
      return (
        <DocxTextRunRenderer
          metadataProps={
            textStyleProps(inline.style) as Record<string, string | undefined>
          }
          scaleMode={textScaleMode}
          style={inline.style}
          text={inline.text}
        />
      );
    default:
      return null;
  }
}
