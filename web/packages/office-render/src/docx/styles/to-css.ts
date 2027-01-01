import type { CSSProperties } from "react";
import {
  drawingMlVisualFillFromMetadata,
  drawingMlVisualGlow,
  drawingMlVisualLineFromMetadata,
  drawingMlVisualOuterShadow,
  drawingMlVisualSoftEdge
} from "../../shared/drawingml-visual";
import { supportsSvgPresetGeometry } from "../drawing-preset-geometry";
import type {
  DocxRenderDrawingMetadata,
  DocxRenderFloatingObject,
  DocxRenderImage,
  DocxRenderPage,
  DocxRenderParagraphFrame,
  DocxRenderParagraphStyle,
  DocxRenderSectionStyle,
  DocxRenderStory,
  DocxRenderTableCellStyle,
  DocxRenderTableRowStyle,
  DocxRenderTableStyle,
  DocxRenderTableWidth,
  DocxRenderTextStyle
} from "../model";

interface CroppableImage {
  heightPx?: number;
  metadata?: DocxRenderDrawingMetadata;
  widthPx?: number;
}

interface PageStyleContext {
  gutterAtTop?: string;
  mirrorMargins?: string;
  pageIndexInDocument?: number;
  pageIndexInSection?: number;
}

function px(value: number | undefined): string | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? `${value}px`
    : undefined;
}

function pointsToPx(value: string | undefined): number | undefined {
  const points = value?.trim() ? Number(value) : undefined;
  if (!Number.isFinite(points)) {
    return undefined;
  }

  return Number((((points as number) * 96) / 72).toFixed(4));
}

function addCssPx(
  base: number | undefined,
  extra: number | undefined
): string | undefined {
  if (base === undefined) {
    return px(extra);
  }
  if (extra === undefined) {
    return px(base);
  }
  return px(base + extra);
}

function paragraphFrameLeftMargin(
  frame: DocxRenderParagraphFrame | undefined
): CSSProperties["marginLeft"] {
  if (!frame) {
    return undefined;
  }
  if (frame.float || frame.xPx !== undefined) {
    return px(frame.hSpacePx);
  }
  switch (frame.xAlign?.trim()) {
    case "center":
    case "right":
    case "outside":
      return "auto";
    case "left":
    case "inside":
    default:
      return px(frame.hSpacePx);
  }
}

function paragraphFrameRightMargin(
  frame: DocxRenderParagraphFrame | undefined
): CSSProperties["marginRight"] {
  if (!frame) {
    return undefined;
  }
  if (frame.float || frame.xPx !== undefined) {
    return px(frame.hSpacePx);
  }
  switch (frame.xAlign?.trim()) {
    case "center":
      return "auto";
    case "left":
    case "inside":
      return "auto";
    case "right":
    case "outside":
    default:
      return px(frame.hSpacePx);
  }
}

function cssPxNumber(value: CSSProperties["left"]): number | undefined {
  if (typeof value !== "string" || !value.endsWith("px")) {
    return undefined;
  }

  const parsed = Number(value.slice(0, -2));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function offsetCssPx(
  value: CSSProperties["left"],
  offset: number
): CSSProperties["left"] {
  const parsed = cssPxNumber(value);
  return parsed === undefined ? value : px(parsed + offset);
}

function quotedFontFamily(value: string): string {
  return value.includes(" ") ? `"${value.replace(/"/gu, '\\"')}"` : value;
}

function pushUniqueFontFamily(
  values: string[],
  value: string | undefined
): void {
  const normalized = value?.trim();
  if (
    !normalized ||
    values.some((current) => current.toLowerCase() === normalized.toLowerCase())
  ) {
    return;
  }

  values.push(normalized);
}

function wordFontFamilyVariantFallback(value: string): string | undefined {
  const normalized = value.trim();
  const baseFamily = normalized.replace(
    /\s+(?:black|bold|book|condensed|demi|extra\s*bold|extra\s*light|heavy|italic|light|medium|regular|semibold|semi\s*bold|thin)$/iu,
    ""
  );
  if (!baseFamily || baseFamily === normalized) {
    return undefined;
  }

  return baseFamily;
}

function officeFontFamilyFallbacks(value: string): string[] {
  const lower = value.toLowerCase();
  if (lower === "aptos") {
    return ["Calibri", "Arial", "sans-serif"];
  }
  if (lower === "calibri") {
    return ["Aptos", "Arial", "sans-serif"];
  }
  if (lower === "gill sans mt") {
    return [
      "Gill Sans",
      "Avenir Next",
      "Helvetica Neue",
      "Arial",
      "sans-serif"
    ];
  }
  if (lower === "inter") {
    return ["Avenir Next", "Helvetica Neue", "Arial", "sans-serif"];
  }
  if (lower === "gill sans") {
    return [
      "Gill Sans",
      "Avenir Next",
      "Helvetica Neue",
      "Arial",
      "sans-serif"
    ];
  }
  if (lower === "montserrat" || lower.startsWith("montserrat ")) {
    return ["Avenir Next", "Helvetica Neue", "Arial", "sans-serif"];
  }
  if (lower === "open sans" || lower.startsWith("open sans ")) {
    return ["Helvetica Neue", "Arial", "sans-serif"];
  }
  if (lower === "segoe ui" || lower.startsWith("segoe ui ")) {
    return ["Helvetica Neue", "Arial", "sans-serif"];
  }
  if (lower === "times new roman") {
    return ["Times", "serif"];
  }
  if (lower === "courier new") {
    return ["Courier", "monospace"];
  }
  if (/\b(?:arial|helvetica|sans)\b/iu.test(value)) {
    return ["sans-serif"];
  }
  if (/\b(?:cambria|georgia|garamond|serif|times)\b/iu.test(value)) {
    return ["serif"];
  }
  if (/\b(?:consolas|courier|mono)\b/iu.test(value)) {
    return ["monospace"];
  }

  return ["sans-serif"];
}

function fontFamilyValue(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  if (!normalized) {
    return undefined;
  }

  const families: string[] = [];
  pushUniqueFontFamily(families, normalized);
  pushUniqueFontFamily(families, wordFontFamilyVariantFallback(normalized));
  for (const fallback of officeFontFamilyFallbacks(normalized)) {
    pushUniqueFontFamily(families, fallback);
  }

  return families.map(quotedFontFamily).join(", ");
}

function fontWeightFromFamilyVariant(
  value: string | undefined
): CSSProperties["fontWeight"] | undefined {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) {
    return undefined;
  }

  if (/\b(?:black|heavy)\b/u.test(normalized)) {
    return 900;
  }
  if (/\b(?:extra\s*bold|ultra\s*bold)\b/u.test(normalized)) {
    return 800;
  }
  if (/\b(?:bold|demi|semi\s*bold|semibold)\b/u.test(normalized)) {
    return 600;
  }
  if (/\bmedium\b/u.test(normalized)) {
    return 500;
  }
  if (/\b(?:extra\s*light|ultra\s*light)\b/u.test(normalized)) {
    return 200;
  }
  if (/\bthin\b/u.test(normalized)) {
    return 100;
  }
  if (/\blight\b/u.test(normalized)) {
    return 300;
  }

  return undefined;
}

function textFontWeightValue(
  style: Pick<DocxRenderTextStyle, "bold" | "fontFamily">
): CSSProperties["fontWeight"] | undefined {
  return style.bold ? 700 : fontWeightFromFamilyVariant(style.fontFamily);
}

function textScaleLetterSpacingPx(
  style: DocxRenderTextStyle
): number | undefined {
  return style.characterSpacingPx;
}

const WORD_SUPER_SUBSCRIPT_FONT_SCALE = 0.58;

function textFontSizeValue(
  style: Pick<DocxRenderTextStyle, "fontSizePx" | "verticalAlign">
): CSSProperties["fontSize"] {
  if (
    style.verticalAlign !== "superscript" &&
    style.verticalAlign !== "subscript"
  ) {
    return px(style.fontSizePx);
  }

  return style.fontSizePx === undefined
    ? `${Number((WORD_SUPER_SUBSCRIPT_FONT_SCALE * 100).toFixed(4))}%`
    : px(style.fontSizePx * WORD_SUPER_SUBSCRIPT_FONT_SCALE);
}

function tableWidthValue(
  width: DocxRenderTableWidth | undefined,
  fallbackPx: number | undefined
): string | undefined {
  if (width?.percent !== undefined) {
    return `${Math.max(0, Math.min(100, width.percent))}%`;
  }
  if (width?.px !== undefined) {
    return px(width.px);
  }
  if (width?.type === "auto" || width?.type === "nil") {
    return undefined;
  }

  return px(fallbackPx);
}

const PAGE_BORDER_STYLE_MAP: Record<string, CSSProperties["borderTopStyle"]> = {
  dashed: "dashed",
  dashSmallGap: "dashed",
  dotted: "dotted",
  double: "double",
  nil: "none",
  none: "none",
  single: "solid",
  thick: "solid"
};

function pageBorderStyle(
  style: string | undefined
): CSSProperties["borderTopStyle"] | undefined {
  const normalizedStyle = style?.trim();
  if (
    !normalizedStyle ||
    normalizedStyle === "none" ||
    normalizedStyle === "nil"
  ) {
    return undefined;
  }

  return PAGE_BORDER_STYLE_MAP[normalizedStyle] ?? "solid";
}

function pageBorderColor(color: string | undefined): string | undefined {
  const normalizedColor = color?.trim();
  if (!normalizedColor || normalizedColor === "auto") {
    return undefined;
  }

  return /^[0-9a-f]{6}$/i.test(normalizedColor)
    ? `#${normalizedColor}`
    : normalizedColor;
}

function alphaFraction(alpha: string | undefined): number | undefined {
  const parsed = alpha?.trim() ? Number(alpha) : undefined;
  if (!Number.isFinite(parsed)) {
    return undefined;
  }

  return Math.max(0, Math.min(1, (parsed as number) / 100000));
}

function colorWithAlpha(
  color: string | undefined,
  alpha: string | undefined
): string | undefined {
  const normalizedColor = pageBorderColor(color);
  const opacity = alphaFraction(alpha);
  if (!normalizedColor || opacity === undefined) {
    return normalizedColor;
  }

  const hex = normalizedColor.match(
    /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu
  );
  if (!hex) {
    return normalizedColor;
  }

  const [, red, green, blue] = hex;
  return `rgba(${Number.parseInt(red!, 16)}, ${Number.parseInt(green!, 16)}, ${Number.parseInt(blue!, 16)}, ${Number(opacity.toFixed(4))})`;
}

function alphaStringFromOpacity(
  opacity: number | undefined
): string | undefined {
  return opacity === undefined
    ? undefined
    : String(Math.round(Math.max(0, Math.min(1, opacity)) * 100000));
}

function numberFromEmu(value: string | undefined): number | undefined {
  const emu = value?.trim() ? Number(value) : undefined;
  if (!Number.isFinite(emu)) {
    return undefined;
  }

  return (emu as number) / 9525;
}

function pxFromEmu(value: string | undefined, min = 1): string | undefined {
  const cssPx = numberFromEmu(value);
  if (cssPx === undefined) {
    return undefined;
  }

  return `${Number(Math.max(min, cssPx).toFixed(4))}px`;
}

function pxFromHalfPoints(value: string | undefined): string | undefined {
  const halfPoints = value?.trim() ? Number(value) : undefined;
  if (!Number.isFinite(halfPoints)) {
    return undefined;
  }

  return `${Number((((halfPoints as number) / 2) * (96 / 72)).toFixed(4))}px`;
}

function pxFromTwips(value: string | undefined): string | undefined {
  const twips = value?.trim() ? Number(value) : undefined;
  if (!Number.isFinite(twips)) {
    return undefined;
  }

  return `${Number((((twips as number) / 20) * (96 / 72)).toFixed(4))}px`;
}

const DEFAULT_TEXT_BODY_HORIZONTAL_INSET_EMU = "91440";
const DEFAULT_TEXT_BODY_VERTICAL_INSET_EMU = "45720";

function horizontalTextBodyInsetPx(
  value: string | undefined,
  legacyTwips: string | undefined
): string | undefined {
  return (
    pxFromEmu(value, 0) ??
    pxFromTwips(legacyTwips) ??
    pxFromEmu(DEFAULT_TEXT_BODY_HORIZONTAL_INSET_EMU, 0)
  );
}

function verticalTextBodyInsetPx(
  value: string | undefined
): string | undefined {
  return (
    pxFromEmu(value, 0) ?? pxFromEmu(DEFAULT_TEXT_BODY_VERTICAL_INSET_EMU, 0)
  );
}

function cssNumber(value: number): string {
  return `${Number(value.toFixed(4))}px`;
}

function drawingPresetColor(preset: string | undefined): string | undefined {
  switch (preset?.trim()) {
    case "black":
      return "#000000";
    case "white":
      return "#ffffff";
    default:
      return undefined;
  }
}

function drawingShadowColor(
  metadata: DocxRenderDrawingMetadata | undefined
): string | undefined {
  return (
    colorWithAlpha(metadata?.shadowColorRgb, metadata?.shadowColorAlpha) ??
    drawingPresetColor(metadata?.shadowColorPreset)
  );
}

function drawingShadowStyle(
  metadata: DocxRenderDrawingMetadata | undefined
): CSSProperties {
  const visualShadow = drawingMlVisualOuterShadow(metadata?.drawingMl);
  if (
    visualShadow?.color ||
    visualShadow?.blurPx ||
    visualShadow?.offsetXPx ||
    visualShadow?.offsetYPx
  ) {
    return {
      boxShadow: `${cssNumber(visualShadow.offsetXPx ?? 0)} ${cssNumber(visualShadow.offsetYPx ?? 0)} ${cssNumber(visualShadow.blurPx ?? 0)} ${
        visualShadow.color ?? "rgb(0 0 0 / 0.35)"
      }`
    };
  }

  const color = drawingShadowColor(metadata);
  const distance = numberFromEmu(metadata?.shadowDistance);
  const blur = numberFromEmu(metadata?.shadowBlurRadius);
  if (!color || (distance === undefined && blur === undefined)) {
    return {};
  }

  const direction = metadata?.shadowDirection?.trim()
    ? Number(metadata.shadowDirection) / 60000
    : 45;
  const radians = (direction * Math.PI) / 180;
  const offset = distance ?? 0;
  const offsetX = Math.cos(radians) * offset;
  const offsetY = Math.sin(radians) * offset;

  return {
    boxShadow: `${cssNumber(offsetX)} ${cssNumber(offsetY)} ${cssNumber(blur ?? 0)} ${color}`
  };
}

function drawingEffectFilter(
  metadata: DocxRenderDrawingMetadata | undefined
): CSSProperties["filter"] | undefined {
  const filters: string[] = [];
  const glow = drawingMlVisualGlow(metadata?.drawingMl);
  if (glow) {
    const color =
      colorWithAlpha(
        glow.color ?? "#ffffff",
        alphaStringFromOpacity(glow.opacity ?? 0.65)
      ) ?? "rgb(255 255 255 / 0.65)";
    filters.push(
      `drop-shadow(0px 0px ${cssNumber(glow.radiusPx ?? 0)} ${color})`
    );
  }

  const softEdge = drawingMlVisualSoftEdge(metadata?.drawingMl);
  if (softEdge?.radiusPx) {
    filters.push(`blur(${cssNumber(softEdge.radiusPx)})`);
  }

  return filters.length ? filters.join(" ") : undefined;
}

function drawingShapeStyle(
  metadata: DocxRenderDrawingMetadata | undefined
): CSSProperties {
  const visualFill = drawingMlVisualFillFromMetadata(metadata?.drawingMl);
  const visualLine = drawingMlVisualLineFromMetadata(metadata?.drawingMl);
  const backgroundColor =
    visualFill?.kind === "none"
      ? undefined
      : (colorWithAlpha(
          visualFill?.color,
          alphaStringFromOpacity(visualFill?.opacity)
        ) ?? colorWithAlpha(metadata?.fillColorRgb, metadata?.fillColorAlpha));
  const backgroundImage =
    visualFill?.kind === "image" && metadata?.fillImageSrc
      ? `url("${metadata.fillImageSrc}")`
      : undefined;
  const hasVisibleLineFill =
    metadata?.lineFillType !== "none" && metadata?.lineFillType !== "noFill";
  const hasLineFill =
    hasVisibleLineFill &&
    Boolean(
      metadata?.lineFillType ||
      metadata?.lineColorRgb ||
      metadata?.lineColorPreset
    );
  const borderColor =
    colorWithAlpha(
      visualLine?.color,
      alphaStringFromOpacity(visualLine?.opacity)
    ) ??
    (hasLineFill
      ? colorWithAlpha(metadata?.lineColorRgb, metadata?.lineColorAlpha)
      : undefined);
  const borderWidth = borderColor
    ? visualLine?.widthPx === undefined
      ? (pxFromEmu(metadata?.lineWidth) ?? "1px")
      : px(visualLine.widthPx)
    : undefined;
  const shadowStyle = drawingShadowStyle(metadata);
  const effectFilter = drawingEffectFilter(metadata);
  if (
    metadata?.customGeometryPaths?.length ||
    supportsSvgPresetGeometry(metadata?.presetGeometry)
  ) {
    return {
      ...shadowStyle,
      ...(effectFilter ? { filter: effectFilter } : {})
    };
  }
  if (
    !backgroundColor &&
    !backgroundImage &&
    !borderColor &&
    !borderWidth &&
    !shadowStyle.boxShadow &&
    !effectFilter
  ) {
    return {};
  }

  return {
    ...shadowStyle,
    backgroundColor,
    ...(backgroundImage
      ? {
          backgroundImage,
          backgroundRepeat: "no-repeat",
          backgroundSize: "100% 100%"
        }
      : {}),
    borderColor,
    borderStyle: borderColor || borderWidth ? "solid" : undefined,
    borderWidth,
    ...(effectFilter ? { filter: effectFilter } : {})
  };
}

function floatingTextBoxStyle(
  metadata: DocxRenderDrawingMetadata | undefined
): CSSProperties {
  const verticalAnchor =
    booleanFlag(metadata?.textBodyAnchorCenter) ||
    metadata?.textBodyAnchor === "ctr"
      ? "center"
      : metadata?.textBodyAnchor === "b"
        ? "flex-end"
        : "flex-start";
  const verticalOverflow =
    metadata?.textBodyVerticalOverflow === "clip" ||
    metadata?.textBodyVerticalOverflow === "ellipsis";
  const horizontalOverflow = metadata?.textBodyHorizontalOverflow === "clip";
  const writingMode =
    metadata?.textBodyVertical === "vert" ||
    metadata?.textBodyVertical === "eaVert"
      ? "vertical-rl"
      : metadata?.textBodyVertical === "vert270"
        ? "vertical-lr"
        : undefined;

  return {
    alignItems: booleanFlag(metadata?.textBodyAnchorCenter)
      ? "center"
      : "stretch",
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    fontSize: pxFromHalfPoints(metadata?.textboxFontSize),
    fontWeight:
      metadata?.textboxBold === "1" || metadata?.textboxBold === "true"
        ? 700
        : undefined,
    justifyContent: verticalAnchor,
    lineHeight: 1.15,
    overflowX: horizontalOverflow ? "hidden" : undefined,
    overflowY: verticalOverflow ? "hidden" : undefined,
    paddingBottom: verticalTextBodyInsetPx(metadata?.textBodyInsetBottom),
    paddingLeft: horizontalTextBodyInsetPx(
      metadata?.textBodyInsetLeft,
      metadata?.textboxIndentLeft
    ),
    paddingRight: horizontalTextBodyInsetPx(
      metadata?.textBodyInsetRight,
      metadata?.textboxIndentRight
    ),
    paddingTop: verticalTextBodyInsetPx(metadata?.textBodyInsetTop),
    writingMode
  };
}

function pageBorderWidth(size: string | undefined): string | undefined {
  return `${pageBorderWidthPx(size)}px`;
}

function pageBorderWidthPx(size: string | undefined): number {
  const parsedSize = size?.trim() ? Number(size) : undefined;
  return Number.isFinite(parsedSize)
    ? Math.max(1, Math.round((parsedSize as number) / 8))
    : 1;
}

function pageBorderShadow(
  offsetX: number,
  offsetY: number,
  width: number
): string {
  const blur = Math.max(1, width);
  return `${offsetX}px ${offsetY}px ${blur}px rgba(0, 0, 0, 0.25)`;
}

function pageBorderShadowCss(
  style: DocxRenderSectionStyle,
  borders: {
    bottomStyle: CSSProperties["borderTopStyle"] | undefined;
    leftStyle: CSSProperties["borderTopStyle"] | undefined;
    rightStyle: CSSProperties["borderTopStyle"] | undefined;
    topStyle: CSSProperties["borderTopStyle"] | undefined;
  }
): CSSProperties["boxShadow"] {
  const shadows: string[] = [];
  if (borders.topStyle && booleanFlag(style.pageBorderTopShadow)) {
    const width = pageBorderWidthPx(style.pageBorderTopSize);
    shadows.push(pageBorderShadow(0, -width, width));
  }
  if (borders.rightStyle && booleanFlag(style.pageBorderRightShadow)) {
    const width = pageBorderWidthPx(style.pageBorderRightSize);
    shadows.push(pageBorderShadow(width, 0, width));
  }
  if (borders.bottomStyle && booleanFlag(style.pageBorderBottomShadow)) {
    const width = pageBorderWidthPx(style.pageBorderBottomSize);
    shadows.push(pageBorderShadow(0, width, width));
  }
  if (borders.leftStyle && booleanFlag(style.pageBorderLeftShadow)) {
    const width = pageBorderWidthPx(style.pageBorderLeftSize);
    shadows.push(pageBorderShadow(-width, 0, width));
  }

  return shadows.length ? shadows.join(", ") : undefined;
}

function pageBorderVisible(
  style: DocxRenderSectionStyle,
  context: PageStyleContext | undefined
): boolean {
  const display = style.pageBorderDisplay?.trim();
  const pageIndexInSection = context?.pageIndexInSection;
  if (pageIndexInSection === undefined || !display || display === "allPages") {
    return true;
  }
  if (display === "firstPage") {
    return pageIndexInSection === 0;
  }
  if (display === "notFirstPage") {
    return pageIndexInSection > 0;
  }

  return true;
}

function pageBorderCss(
  style: DocxRenderSectionStyle | undefined,
  context?: PageStyleContext
): CSSProperties {
  if (!style) {
    return {};
  }
  if (!pageBorderVisible(style, context)) {
    return {};
  }

  const topStyle = pageBorderStyle(style.pageBorderTopStyle);
  const rightStyle = pageBorderStyle(style.pageBorderRightStyle);
  const bottomStyle = pageBorderStyle(style.pageBorderBottomStyle);
  const leftStyle = pageBorderStyle(style.pageBorderLeftStyle);

  return {
    borderBottomColor: bottomStyle
      ? pageBorderColor(style.pageBorderBottomColor)
      : undefined,
    borderBottomStyle: bottomStyle,
    borderBottomWidth: bottomStyle
      ? pageBorderWidth(style.pageBorderBottomSize)
      : undefined,
    borderLeftColor: leftStyle
      ? pageBorderColor(style.pageBorderLeftColor)
      : undefined,
    borderLeftStyle: leftStyle,
    borderLeftWidth: leftStyle
      ? pageBorderWidth(style.pageBorderLeftSize)
      : undefined,
    borderRightColor: rightStyle
      ? pageBorderColor(style.pageBorderRightColor)
      : undefined,
    borderRightStyle: rightStyle,
    borderRightWidth: rightStyle
      ? pageBorderWidth(style.pageBorderRightSize)
      : undefined,
    borderTopColor: topStyle
      ? pageBorderColor(style.pageBorderTopColor)
      : undefined,
    borderTopStyle: topStyle,
    borderTopWidth: topStyle
      ? pageBorderWidth(style.pageBorderTopSize)
      : undefined,
    boxShadow: pageBorderShadowCss(style, {
      bottomStyle,
      leftStyle,
      rightStyle,
      topStyle
    })
  };
}

function pageBorderInsetPx(
  page: DocxRenderPage,
  section: DocxRenderSectionStyle,
  side: "bottom" | "left" | "right" | "top",
  widthPx: number
): number {
  const spacePx =
    pointsToPx(
      side === "bottom"
        ? section.pageBorderBottomSpace
        : side === "left"
          ? section.pageBorderLeftSpace
          : side === "right"
            ? section.pageBorderRightSpace
            : section.pageBorderTopSpace
    ) ?? 0;
  if (section.pageBorderOffsetFrom === "page") {
    return Math.max(0, spacePx);
  }

  const marginPx =
    side === "bottom"
      ? page.marginBottomPx
      : side === "left"
        ? page.marginLeftPx
        : side === "right"
          ? page.marginRightPx
          : page.marginTopPx;
  return Math.max(0, marginPx - spacePx - widthPx);
}

export function pageBorderFrameStyle(
  page: DocxRenderPage,
  section: DocxRenderSectionStyle | undefined,
  context?: PageStyleContext
): CSSProperties | undefined {
  if (!section || !pageBorderVisible(section, context)) {
    return undefined;
  }

  const borderStyle = pageBorderCss(section, context);
  if (
    !borderStyle.borderTopStyle &&
    !borderStyle.borderRightStyle &&
    !borderStyle.borderBottomStyle &&
    !borderStyle.borderLeftStyle
  ) {
    return undefined;
  }

  return {
    ...borderStyle,
    bottom: px(
      pageBorderInsetPx(
        page,
        section,
        "bottom",
        pageBorderWidthPx(section.pageBorderBottomSize)
      )
    ),
    boxSizing: "border-box",
    left: px(
      pageBorderInsetPx(
        page,
        section,
        "left",
        pageBorderWidthPx(section.pageBorderLeftSize)
      )
    ),
    pointerEvents: "none",
    position: "absolute",
    right: px(
      pageBorderInsetPx(
        page,
        section,
        "right",
        pageBorderWidthPx(section.pageBorderRightSize)
      )
    ),
    top: px(
      pageBorderInsetPx(
        page,
        section,
        "top",
        pageBorderWidthPx(section.pageBorderTopSize)
      )
    ),
    zIndex: section.pageBorderZOrder === "back" ? 1 : 3
  };
}

function appendTransform(transform: string | undefined, next: string): string {
  return transform ? `${transform} ${next}` : next;
}

function booleanFlag(value: string | undefined): boolean {
  const normalizedValue = value?.trim().toLowerCase();
  return (
    normalizedValue === "1" ||
    normalizedValue === "true" ||
    normalizedValue === "on"
  );
}

function cssDegrees(value: string | undefined): string | undefined {
  const rotation = value?.trim() ? Number(value) : undefined;
  if (!Number.isFinite(rotation)) {
    return undefined;
  }

  const degrees = (rotation as number) / 60000;
  return `${Number(degrees.toFixed(4))}deg`;
}

function appendDrawingTransform(
  transform: string | undefined,
  metadata: DocxRenderDrawingMetadata | undefined
): string | undefined {
  let nextTransform = transform;
  const rotation = cssDegrees(metadata?.transformRotation);

  if (rotation) {
    nextTransform = appendTransform(nextTransform, `rotate(${rotation})`);
  }
  if (booleanFlag(metadata?.transformFlipHorizontal)) {
    nextTransform = appendTransform(nextTransform, "scaleX(-1)");
  }
  if (booleanFlag(metadata?.transformFlipVertical)) {
    nextTransform = appendTransform(nextTransform, "scaleY(-1)");
  }

  return nextTransform;
}

function cropRatio(value: string | undefined): number {
  const crop = value?.trim() ? Number(value) : 0;
  if (!Number.isFinite(crop)) {
    return 0;
  }

  return Math.min(Math.max(crop / 100000, 0), 0.999);
}

function imageCrop(metadata: DocxRenderDrawingMetadata | undefined):
  | {
      bottom: number;
      left: number;
      right: number;
      top: number;
      visibleHeight: number;
      visibleWidth: number;
    }
  | undefined {
  const left = cropRatio(metadata?.cropLeft);
  const right = cropRatio(metadata?.cropRight);
  const top = cropRatio(metadata?.cropTop);
  const bottom = cropRatio(metadata?.cropBottom);
  if (left === 0 && right === 0 && top === 0 && bottom === 0) {
    return undefined;
  }

  const visibleWidth = 1 - left - right;
  const visibleHeight = 1 - top - bottom;
  if (visibleWidth <= 0 || visibleHeight <= 0) {
    return undefined;
  }

  return { bottom, left, right, top, visibleHeight, visibleWidth };
}

function effectExtentPx(value: string | undefined): number {
  const extent = value?.trim() ? Number(value) : 0;
  if (!Number.isFinite(extent) || extent <= 0) {
    return 0;
  }

  return Number(((extent / 914_400) * 96).toFixed(4));
}

function imageEffectExtent(image: CroppableImage):
  | {
      bottomPx: number;
      leftPx: number;
      rightPx: number;
      topPx: number;
    }
  | undefined {
  const leftPx = effectExtentPx(image.metadata?.effectLeft);
  const rightPx = effectExtentPx(image.metadata?.effectRight);
  const topPx = effectExtentPx(image.metadata?.effectTop);
  const bottomPx = effectExtentPx(image.metadata?.effectBottom);
  if (leftPx === 0 && rightPx === 0 && topPx === 0 && bottomPx === 0) {
    return undefined;
  }

  return { bottomPx, leftPx, rightPx, topPx };
}

export function imageEffectFrameStyle(
  image: CroppableImage
): CSSProperties | undefined {
  const effect = imageEffectExtent(image);
  if (!effect || image.widthPx === undefined || image.heightPx === undefined) {
    return undefined;
  }

  return {
    display: "inline-block",
    height: px(image.heightPx + effect.topPx + effect.bottomPx),
    position: "relative",
    transform: appendDrawingTransform(undefined, image.metadata),
    verticalAlign: "baseline",
    width: px(image.widthPx + effect.leftPx + effect.rightPx)
  };
}

export function imageEffectContentStyle(
  image: CroppableImage
): CSSProperties | undefined {
  const effect = imageEffectExtent(image);
  if (!effect || image.widthPx === undefined || image.heightPx === undefined) {
    return undefined;
  }

  return {
    ...drawingShapeStyle(image.metadata),
    height: px(image.heightPx),
    left: px(effect.leftPx),
    maxWidth: "none",
    objectFit: "fill",
    position: "absolute",
    top: px(effect.topPx),
    width: px(image.widthPx)
  };
}

export function imageEffectCropFrameStyle(
  image: CroppableImage
): CSSProperties | undefined {
  const cropFrameStyle = imageCropFrameStyle(image);
  const effectContentStyle = imageEffectContentStyle(image);
  if (!cropFrameStyle || !effectContentStyle) {
    return undefined;
  }

  return {
    ...cropFrameStyle,
    ...effectContentStyle,
    display: "block",
    overflow: "hidden",
    transform: undefined,
    verticalAlign: undefined
  };
}

export function imageCropFrameStyle(
  image: CroppableImage
): CSSProperties | undefined {
  const crop = imageCrop(image.metadata);
  if (!crop || image.widthPx === undefined || image.heightPx === undefined) {
    return undefined;
  }

  return {
    ...drawingShapeStyle(image.metadata),
    display: "inline-block",
    height: px(image.heightPx),
    overflow: "hidden",
    position: "relative",
    transform: appendDrawingTransform(undefined, image.metadata),
    verticalAlign: "baseline",
    width: px(image.widthPx)
  };
}

export function imageCropContentStyle(
  image: CroppableImage
): CSSProperties | undefined {
  const crop = imageCrop(image.metadata);
  if (!crop || image.widthPx === undefined || image.heightPx === undefined) {
    return undefined;
  }

  return {
    height: `${100 / crop.visibleHeight}%`,
    left: `${(-crop.left / crop.visibleWidth) * 100}%`,
    maxWidth: "none",
    objectFit: "fill",
    position: "absolute",
    top: `${(-crop.top / crop.visibleHeight) * 100}%`,
    width: `${100 / crop.visibleWidth}%`
  };
}

function sectionWritingMode(
  textDirection: string | undefined
): CSSProperties["writingMode"] | undefined {
  switch (textDirection?.trim()) {
    case "lrTb":
      return "horizontal-tb";
    case "tbLr":
    case "tbLrV":
    case "btLr":
      return "vertical-lr";
    case "tbRl":
    case "tbRlV":
      return "vertical-rl";
    default:
      return undefined;
  }
}

function tableCellWritingMode(
  textDirection: string | undefined
): CSSProperties["writingMode"] | undefined {
  switch (textDirection?.trim()) {
    case "lrTbV":
      return "horizontal-tb";
    case "btLr":
      return "vertical-lr";
    case "tbRl":
    case "tbRlV":
      return "vertical-rl";
    default:
      return undefined;
  }
}

function pageVerticalAlignment(
  verticalAlignment: string | undefined
): CSSProperties["justifyContent"] | undefined {
  switch (verticalAlignment?.trim()) {
    case "center":
      return "center";
    case "bottom":
      return "flex-end";
    case "both":
    case "justify":
      return "space-between";
    default:
      return undefined;
  }
}

function pageHorizontalMargins(
  page: DocxRenderPage,
  section: DocxRenderSectionStyle | undefined,
  context?: PageStyleContext
): { leftPx: number; rightPx: number } {
  const gutterPx = page.gutterPx ?? 0;
  if (booleanFlag(context?.gutterAtTop)) {
    return {
      leftPx: page.marginLeftPx,
      rightPx: page.marginRightPx
    };
  }

  if (booleanFlag(section?.sectionRtlGutter)) {
    return {
      leftPx: page.marginLeftPx,
      rightPx: page.marginRightPx + gutterPx
    };
  }

  const pageIndexInDocument = context?.pageIndexInDocument;
  if (
    booleanFlag(context?.mirrorMargins) &&
    pageIndexInDocument !== undefined
  ) {
    const isEvenPage = (pageIndexInDocument + 1) % 2 === 0;
    if (isEvenPage) {
      return {
        leftPx: page.marginRightPx,
        rightPx: page.marginLeftPx + gutterPx
      };
    }
  }

  return {
    leftPx: page.marginLeftPx + gutterPx,
    rightPx: page.marginRightPx
  };
}

function pageTopMargin(
  page: DocxRenderPage,
  context?: PageStyleContext
): number {
  return (
    page.marginTopPx +
    (booleanFlag(context?.gutterAtTop) ? (page.gutterPx ?? 0) : 0)
  );
}

function horizontalAnchorOrigin(
  page: DocxRenderPage | undefined,
  relative: string | undefined
): number {
  if (!page) {
    return 0;
  }

  if (
    relative === "margin" ||
    relative === "column" ||
    relative === "character"
  ) {
    return page.marginLeftPx;
  }
  if (relative === "rightMargin") {
    return page.widthPx - page.marginRightPx;
  }

  return 0;
}

function verticalAnchorOrigin(
  page: DocxRenderPage | undefined,
  relative: string | undefined
): number {
  if (!page) {
    return 0;
  }

  if (
    relative === "margin" ||
    relative === "paragraph" ||
    relative === "line"
  ) {
    return page.marginTopPx;
  }
  if (relative === "bottomMargin") {
    return page.heightPx - page.marginBottomPx;
  }

  return 0;
}

function horizontalCenter(
  page: DocxRenderPage | undefined,
  relative: string | undefined
): string {
  if (
    !page ||
    (relative !== "margin" && relative !== "column" && relative !== "character")
  ) {
    return "50%";
  }

  const contentWidth = Math.max(
    page.widthPx - page.marginLeftPx - page.marginRightPx,
    0
  );
  return px(page.marginLeftPx + contentWidth / 2) ?? "50%";
}

function verticalCenter(
  page: DocxRenderPage | undefined,
  relative: string | undefined
): string {
  if (
    !page ||
    (relative !== "margin" && relative !== "paragraph" && relative !== "line")
  ) {
    return "50%";
  }

  const contentHeight = Math.max(
    page.heightPx - page.marginTopPx - page.marginBottomPx,
    0
  );
  return px(page.marginTopPx + contentHeight / 2) ?? "50%";
}

function horizontalRight(
  page: DocxRenderPage | undefined,
  relative: string | undefined,
  distanceRightPx: number | undefined
): string | undefined {
  const distance = distanceRightPx ?? 0;

  if (
    !page ||
    (relative !== "margin" && relative !== "column" && relative !== "character")
  ) {
    return px(distance);
  }

  return px(page.marginRightPx + distance);
}

function verticalBottom(
  page: DocxRenderPage | undefined,
  relative: string | undefined,
  distanceBottomPx: number | undefined
): string | undefined {
  const distance = distanceBottomPx ?? 0;

  if (
    !page ||
    (relative !== "margin" && relative !== "paragraph" && relative !== "line")
  ) {
    return px(distance);
  }

  return px(page.marginBottomPx + distance);
}

export function floatingLayerStyle(
  placement: "behind" | "front" = "front"
): CSSProperties {
  return {
    inset: 0,
    pointerEvents: "none",
    position: "absolute",
    zIndex: placement === "behind" ? 0 : 2
  };
}

export function floatingObjectStyle(
  object: DocxRenderFloatingObject,
  page?: DocxRenderPage
): CSSProperties {
  const position = object.position;
  const horizontalOrigin = horizontalAnchorOrigin(
    page,
    position?.horizontalRelative
  );
  const verticalOrigin = verticalAnchorOrigin(page, position?.verticalRelative);
  let transform: string | undefined;
  let left =
    position?.horizontalAlign === "center"
      ? horizontalCenter(page, position.horizontalRelative)
      : position?.horizontalAlign === "left"
        ? px(horizontalOrigin)
        : position?.horizontalOffsetPx !== undefined
          ? px(horizontalOrigin + position.horizontalOffsetPx)
          : px(position?.simplePositionXPx);
  const right =
    position?.horizontalAlign === "right"
      ? horizontalRight(
          page,
          position.horizontalRelative,
          position.distanceRightPx
        )
      : undefined;
  let top =
    position?.verticalAlign === "center"
      ? verticalCenter(page, position.verticalRelative)
      : position?.verticalAlign === "top"
        ? px(verticalOrigin)
        : position?.verticalOffsetPx !== undefined
          ? px(verticalOrigin + position.verticalOffsetPx)
          : px(position?.simplePositionYPx);
  const bottom =
    position?.verticalAlign === "bottom"
      ? verticalBottom(
          page,
          position.verticalRelative,
          position.distanceBottomPx
        )
      : undefined;

  if (position?.horizontalAlign === "center") {
    transform = appendTransform(transform, "translateX(-50%)");
  }
  if (position?.verticalAlign === "center") {
    transform = appendTransform(transform, "translateY(-50%)");
  }
  if (right) {
    left = undefined;
  }
  if (bottom) {
    top = undefined;
  }
  transform = appendDrawingTransform(transform, object.metadata);

  return {
    ...drawingShapeStyle(object.metadata),
    ...(object.kind === "textBox" ? floatingTextBoxStyle(object.metadata) : {}),
    ...(object.kind === "shape" &&
    !object.metadata?.customGeometryPaths?.length &&
    (object.metadata?.presetGeometry === "roundRect" ||
      object.metadata?.objectKind === "wsp")
      ? { borderRadius: "16px" }
      : {}),
    height: px(object.heightPx),
    left,
    maxWidth: "100%",
    pointerEvents: "none",
    position: "absolute",
    right,
    top,
    bottom,
    transform,
    whiteSpace: object.kind === "textBox" ? "pre-wrap" : undefined,
    width: px(object.widthPx),
    zIndex: position?.behindDocument ? 0 : 2
  };
}

export function floatingImageEffectFrameStyle(
  object: DocxRenderFloatingObject,
  page?: DocxRenderPage
): CSSProperties | undefined {
  if (object.kind !== "image") {
    return undefined;
  }

  const effect = imageEffectExtent(object);
  if (
    !effect ||
    object.widthPx === undefined ||
    object.heightPx === undefined
  ) {
    return undefined;
  }

  const {
    backgroundColor: _backgroundColor,
    borderColor: _borderColor,
    borderStyle: _borderStyle,
    borderWidth: _borderWidth,
    boxShadow: _boxShadow,
    ...baseStyle
  } = floatingObjectStyle(object, page);

  return {
    ...baseStyle,
    bottom: offsetCssPx(baseStyle.bottom, -effect.bottomPx),
    height: px(object.heightPx + effect.topPx + effect.bottomPx),
    left: offsetCssPx(baseStyle.left, -effect.leftPx),
    right: offsetCssPx(baseStyle.right, -effect.rightPx),
    top: offsetCssPx(baseStyle.top, -effect.topPx),
    width: px(object.widthPx + effect.leftPx + effect.rightPx)
  };
}

export function imageStyle(image: DocxRenderImage): CSSProperties {
  return {
    ...drawingShapeStyle(image.metadata),
    height: px(image.heightPx),
    objectFit: "fill",
    transform: appendDrawingTransform(undefined, image.metadata),
    verticalAlign: "baseline",
    width: px(image.widthPx)
  };
}

export function pageStyle(
  page: DocxRenderPage,
  section?: DocxRenderSectionStyle,
  context?: PageStyleContext
): CSSProperties {
  const horizontalMargins = pageHorizontalMargins(page, section, context);

  return {
    background: page.backgroundColor ?? "#ffffff",
    display: "flex",
    flexDirection: "column",
    justifyContent: pageVerticalAlignment(section?.verticalAlignment),
    maxWidth: px(page.widthPx),
    minHeight: px(page.heightPx),
    paddingBottom: px(page.marginBottomPx),
    paddingLeft: px(horizontalMargins.leftPx),
    paddingRight: px(horizontalMargins.rightPx),
    paddingTop: px(pageTopMargin(page, context)),
    position: "relative"
  };
}

export function sectionStyle(style: DocxRenderSectionStyle): CSSProperties {
  return {
    breakAfter: style.breakAfter,
    columnCount: style.columnCount,
    columnFill: style.columnCount && style.columnCount > 1 ? "auto" : undefined,
    columnGap: px(style.columnGapPx),
    columnRule: booleanFlag(style.columnsSeparator)
      ? "1px solid currentColor"
      : undefined,
    writingMode: sectionWritingMode(style.textDirection)
  };
}

export function storyStyle(
  page: DocxRenderPage,
  type: DocxRenderStory["type"],
  section?: DocxRenderSectionStyle,
  context?: PageStyleContext
): CSSProperties {
  const horizontalMargins = pageHorizontalMargins(page, section, context);

  return {
    bottom: type === "footer" ? px(page.footerDistancePx) : undefined,
    left: px(horizontalMargins.leftPx),
    position: "absolute",
    right: px(horizontalMargins.rightPx),
    top: type === "header" ? px(page.headerDistancePx) : undefined
  };
}

export function paragraphStyle(
  style: DocxRenderParagraphStyle,
  fallbackFontSizePx?: number
): CSSProperties {
  const frame = style.frame;
  return {
    boxSizing: frame ? "border-box" : undefined,
    breakAfter: style.keepWithNext ? "avoid" : undefined,
    breakInside: style.avoidBreakInside ? "avoid" : undefined,
    backgroundColor: style.backgroundColor,
    borderBottom: style.borderBottom,
    borderLeft: style.borderLeft,
    borderRight: style.borderRight,
    borderTop: style.borderTop,
    fontFamily: fontFamilyValue(style.fontFamily),
    fontWeight: fontWeightFromFamilyVariant(style.fontFamily),
    fontSize: px(style.fontSizePx ?? fallbackFontSizePx),
    float: frame?.float,
    height: px(frame?.heightPx),
    lineHeight: paragraphLineHeightStyle(style),
    marginBottom: addCssPx(style.marginBottomPx, frame?.vSpacePx),
    left: px(frame?.xPx),
    marginLeft: paragraphFrameLeftMargin(frame),
    marginRight: paragraphFrameRightMargin(frame),
    marginTop: addCssPx(style.marginTopPx, frame?.vSpacePx),
    minHeight: px(frame?.minHeightPx),
    position:
      frame?.xPx !== undefined || frame?.yPx !== undefined
        ? "relative"
        : undefined,
    breakBefore: style.pageBreakBefore ? "page" : style.breakBefore,
    paddingBottom: px(style.paddingBottomPx),
    paddingLeft: px(style.paddingLeftPx),
    paddingRight: px(style.paddingRightPx),
    paddingTop: px(style.paddingTopPx),
    textAlign: style.textAlign,
    textAlignLast: style.textAlignLast,
    textIndent: px(style.textIndentPx),
    top: px(frame?.yPx),
    width: px(frame?.widthPx)
  };
}

export function paragraphFrameStyle(
  frame: DocxRenderParagraphFrame
): CSSProperties {
  return {
    boxSizing: "border-box",
    float: frame.float,
    height: px(frame.heightPx),
    left: px(frame.xPx),
    marginBottom: px(frame.vSpacePx),
    marginLeft: paragraphFrameLeftMargin(frame),
    marginRight: paragraphFrameRightMargin(frame),
    marginTop: px(frame.vSpacePx),
    minHeight: px(frame.minHeightPx),
    position:
      frame.xPx !== undefined || frame.yPx !== undefined
        ? "relative"
        : undefined,
    top: px(frame.yPx),
    width: px(frame.widthPx)
  };
}

export function paragraphLineHeightStyle(
  style: Pick<DocxRenderParagraphStyle, "lineHeight" | "lineHeightRule">
): CSSProperties["lineHeight"] {
  if (
    style.lineHeightRule !== "atLeast" ||
    typeof style.lineHeight !== "string"
  ) {
    return style.lineHeight;
  }

  return `max(${style.lineHeight}, 1.2em)`;
}

function underlineDecorationStyle(
  value: string | undefined
): CSSProperties["textDecorationStyle"] {
  switch (value?.trim().toLowerCase()) {
    case "double":
    case "dbl":
      return "double";
    case "dotted":
    case "dottedheavy":
      return "dotted";
    case "dash":
    case "dashedheavy":
    case "dashheavy":
    case "dashlong":
    case "dashlongheavy":
    case "dotdash":
    case "dotdashheavy":
    case "dashdotheavy":
    case "dotdotdash":
    case "dotdotdashheavy":
    case "dashdotdotheavy":
      return "dashed";
    case "wave":
    case "wavy":
    case "wavyheavy":
    case "wavydouble":
    case "wavydbl":
      return "wavy";
    default:
      return undefined;
  }
}

function strikeDecorationStyle(
  value: string | undefined
): CSSProperties["textDecorationStyle"] {
  switch (value?.trim().toLowerCase()) {
    case "double":
    case "dstrike":
    case "doublestrike":
    case "dblstrike":
      return "double";
    default:
      return undefined;
  }
}

export function textStyle(style: DocxRenderTextStyle): CSSProperties {
  const letterSpacingPx = textScaleLetterSpacingPx(style);
  const textDecorationStyle =
    (style.underline
      ? underlineDecorationStyle(style.underlineStyle)
      : undefined) ??
    (style.strike ? strikeDecorationStyle(style.strikeStyle) : undefined);

  return {
    backgroundColor: style.backgroundColor,
    color: style.color,
    display: style.hidden ? "none" : undefined,
    fontFamily: fontFamilyValue(style.fontFamily),
    fontVariantCaps: style.smallCaps ? "small-caps" : undefined,
    fontSize: textFontSizeValue(style),
    fontStyle: style.italic ? "italic" : undefined,
    fontWeight: textFontWeightValue(style),
    letterSpacing: px(letterSpacingPx),
    overflowWrap: "break-word",
    position: style.baselineShiftPx ? "relative" : undefined,
    textDecoration:
      [style.underline ? "underline" : "", style.strike ? "line-through" : ""]
        .filter(Boolean)
        .join(" ") || undefined,
    textDecorationColor:
      style.underline && style.underlineColor
        ? style.underlineColor
        : undefined,
    ...(textDecorationStyle ? { textDecorationStyle } : {}),
    textTransform: style.caps ? "uppercase" : undefined,
    top: style.baselineShiftPx ? px(-style.baselineShiftPx) : undefined,
    verticalAlign:
      style.verticalAlign === "superscript"
        ? "super"
        : style.verticalAlign === "subscript"
          ? "sub"
          : undefined,
    whiteSpace: style.preserveWhitespace ? "break-spaces" : undefined
  };
}

export function textRunStyle(
  _text: string,
  style: DocxRenderTextStyle
): CSSProperties {
  return textStyle(style);
}

function tableFlowHorizontalMargins(
  style: DocxRenderTableStyle
): Pick<CSSProperties, "marginLeft" | "marginRight"> {
  if (style.alignment === "center") {
    return { marginLeft: "auto", marginRight: "auto" };
  }
  if (style.alignment === "right") {
    return { marginLeft: "auto" };
  }
  return { marginLeft: px(style.marginLeftPx) };
}

function tableFloatingHorizontalMargins(
  style: DocxRenderTableStyle
): Pick<CSSProperties, "marginLeft" | "marginRight"> {
  const position = style.floatingPosition;
  if (!position) {
    return tableFlowHorizontalMargins(style);
  }

  const leftMargin = px(position.leftFromTextPx ?? style.marginLeftPx);
  const rightMargin = px(position.rightFromTextPx);
  switch (position.xSpec?.trim()) {
    case "center":
      return { marginLeft: "auto", marginRight: "auto" };
    case "right":
    case "outside":
      return { marginLeft: "auto", marginRight: rightMargin };
    case "left":
    case "inside":
    default:
      return { marginLeft: leftMargin, marginRight: rightMargin };
  }
}

function tableFloatingFloat(
  style: DocxRenderTableStyle
): CSSProperties["float"] {
  switch (style.floatingPosition?.xSpec?.trim()) {
    case "right":
    case "outside":
      return "right";
    case "center":
      return undefined;
    case "left":
    case "inside":
      return "left";
    default:
      return style.floatingPosition ? "left" : undefined;
  }
}

function tableFloatingLeft(style: DocxRenderTableStyle): CSSProperties["left"] {
  const position = style.floatingPosition;
  if (!position || position.xOffsetPx === undefined) {
    return undefined;
  }

  switch (position.xSpec?.trim()) {
    case "center":
    case "right":
    case "outside":
      return undefined;
    case "left":
    case "inside":
    default:
      return px(position.xOffsetPx);
  }
}

function tableFloatingTop(style: DocxRenderTableStyle): CSSProperties["top"] {
  const position = style.floatingPosition;
  if (!position || position.yOffsetPx === undefined) {
    return undefined;
  }

  switch (position.ySpec?.trim()) {
    case "bottom":
    case "center":
      return undefined;
    case "inside":
    case "outside":
    case "top":
    default:
      return px(position.yOffsetPx);
  }
}

export function tableStyle(style: DocxRenderTableStyle): CSSProperties {
  const horizontalMargins = tableFloatingHorizontalMargins(style);
  const floatingPosition = style.floatingPosition;

  return {
    backgroundColor: style.backgroundColor,
    borderBottom: style.borderBottom,
    borderCollapse: style.cellSpacingPx
      ? "separate"
      : (style.borderCollapse ?? "collapse"),
    borderSpacing: style.cellSpacingPx ? px(style.cellSpacingPx) : undefined,
    borderLeft: style.borderLeft,
    borderRight: style.borderRight,
    borderTop: style.borderTop,
    direction: booleanFlag(style.bidiVisual ?? style.effectiveBidiVisual)
      ? "rtl"
      : undefined,
    float: tableFloatingFloat(style),
    left: tableFloatingLeft(style),
    marginBottom: addCssPx(
      style.marginBottomPx,
      floatingPosition?.bottomFromTextPx
    ),
    ...horizontalMargins,
    marginTop: addCssPx(style.marginTopPx, floatingPosition?.topFromTextPx),
    position: floatingPosition ? "relative" : undefined,
    tableLayout: style.layout ?? "fixed",
    top: tableFloatingTop(style),
    width: tableWidthValue(style.width, style.widthPx)
  };
}

export function tableRowStyle(
  style: DocxRenderTableRowStyle | undefined
): CSSProperties {
  const height = px(style?.heightPx);
  const heightRule = style?.heightRule?.trim();
  const appliesHeight = height && heightRule !== "auto";

  return {
    breakInside: style?.avoidBreakInside ? "avoid" : undefined,
    height: appliesHeight ? height : undefined,
    minHeight: undefined
  };
}

export function tableCellStyle(style: DocxRenderTableCellStyle): CSSProperties {
  return {
    backgroundColor: style.backgroundColor,
    borderBottom: style.borderBottom,
    borderLeft: style.borderLeft,
    borderRight: style.borderRight,
    borderTop: style.borderTop,
    paddingBottom: px(style.paddingBottomPx),
    paddingLeft: px(style.paddingLeftPx),
    paddingRight: px(style.paddingRightPx),
    paddingTop: px(style.paddingTopPx),
    verticalAlign: style.verticalAlign,
    whiteSpace: style.noWrap ? "nowrap" : undefined,
    width: tableWidthValue(style.width, style.widthPx),
    writingMode: tableCellWritingMode(style.textDirection)
  };
}
