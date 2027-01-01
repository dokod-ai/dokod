import type {
  DocxRenderBlock,
  DocxRenderFlowBlock,
  DocxRenderListMarker,
  DocxRenderParagraph,
  DocxRenderParagraphFrame,
  DocxRenderParagraphFrameBlock,
  DocxRenderParagraphStyle
} from "@dokod/office-render/docx/model";
import {
  wordParagraphTextAlign,
  wordParagraphTextAlignLast
} from "../shared/drawingml";
import { borderFromOoxml } from "./border";
import { colorFromOoxml, fillFromOoxml } from "./color";
import { ooxmlFontFamilyForText } from "./font-family";
import {
  arrayOfRecords,
  isLastRenderedPageBreak,
  isOoxmlPageBreak,
  isParagraph,
  isRecord,
  isTable
} from "./guards";
import {
  adaptDocxInlines,
  contentControlMetadata,
  customXmlMetadata,
  type DocxInlineAdapterContext
} from "./inline-adapter";
import type {
  OoxmlAltChunkBlock,
  OoxmlBreakInline,
  OoxmlDocxBlock,
  OoxmlDocxBlockContainer,
  OoxmlDocxInline,
  OoxmlDocxNumberingDefinition,
  OoxmlDocxNumberingLevel,
  OoxmlDocxParagraph,
  OoxmlDocxStyleDefinition,
  OoxmlParagraphFrameProperties
} from "./ooxml-docx-types";
import {
  builtInHeadingOutlineLevelFromStyleText,
  mergeParagraphProperties,
  mergeRunProperties,
  type OoxmlDefaultParagraphProperties,
  type OoxmlDefaultRunProperties,
  ooxmlProperty,
  paragraphPropertiesFromOoxml,
  paragraphPropertiesFromStyleChain,
  runPropertiesFromStyleChain
} from "./style-defaults";
import { paragraphDocxTabStopsFromOoxml } from "./tab-stops";
import { adaptTable } from "./table-adapter";
import {
  halfPointsToPx,
  numberFromString,
  pointsToPx,
  truthyOoxml,
  twipsToPx,
  wordAutoLineHeight
} from "./units";

const WORD_DEFAULT_FONT_SIZE_PX = 11 * (96 / 72);
const WORD_SINGLE_LINE_SPACING_TWIPS = 240;

export interface DocxBlockAdapterContext extends DocxInlineAdapterContext {
  backgroundColor?: string;
  listCounters?: Map<string, number>;
  numberingDefinitions?: OoxmlDocxNumberingDefinition[];
  previousParagraphContextualSpacing?: boolean;
  previousParagraphHasBorderBetween?: boolean;
  previousParagraphSpacingAfterPx?: number;
  previousSpacingParagraph?: DocxRenderParagraph;
  currentSectionColumnCount?: number;
  defaultParagraphProperties?: OoxmlDefaultParagraphProperties;
  defaultRunProperties?: OoxmlDefaultRunProperties;
  styleDefinitions?: OoxmlDocxStyleDefinition[];
}

export interface NumberingParagraphLike {
  effectiveIndentHanging?: string;
  effectiveIndentLeft?: string;
  effectiveParagraphMarkSize?: string;
  numberingFontAscii?: string;
  numberingFontComplexScript?: string;
  numberingFontEastAsia?: string;
  numberingFontHAnsi?: string;
  numberingFormat?: string;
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

function sourceId(
  prefix: string,
  source: { nodePath?: string; packagePath?: string } | undefined,
  fallback: number
): string {
  return `${prefix}-${source?.packagePath ?? "part"}-${source?.nodePath ?? fallback}`.replace(
    /[^a-z0-9_-]+/giu,
    "-"
  );
}

function paragraphMarkFontFamily(
  paragraph: OoxmlDocxParagraph,
  context: DocxBlockAdapterContext,
  fallbackRunProperties?: OoxmlDefaultRunProperties
): string | undefined {
  return ooxmlFontFamilyForText(undefined, {
    ascii:
      paragraph.effectiveParagraphMarkFontAscii ??
      fallbackRunProperties?.fontAscii ??
      context.defaultRunProperties?.fontAscii,
    complexScript:
      paragraph.effectiveParagraphMarkFontComplexScript ??
      fallbackRunProperties?.fontComplexScript ??
      context.defaultRunProperties?.fontComplexScript,
    eastAsia:
      paragraph.effectiveParagraphMarkFontEastAsia ??
      fallbackRunProperties?.fontEastAsia ??
      context.defaultRunProperties?.fontEastAsia,
    hAnsi:
      paragraph.effectiveParagraphMarkFontHAnsi ??
      fallbackRunProperties?.fontHAnsi ??
      context.defaultRunProperties?.fontHAnsi
  });
}

function paragraphLineHeight(
  paragraph: OoxmlDocxParagraph,
  defaults?: OoxmlDefaultParagraphProperties
): Pick<DocxRenderParagraphStyle, "lineHeight" | "lineHeightRule"> {
  const spacingLine =
    paragraph.effectiveSpacingLine ??
    paragraph.spacingLine ??
    defaults?.spacingLine;
  const spacingLineRule =
    paragraph.effectiveSpacingLineRule ??
    paragraph.spacingLineRule ??
    defaults?.spacingLineRule;
  const line = numberFromString(spacingLine);
  if (line === undefined) {
    return {};
  }

  if (!spacingLineRule || spacingLineRule === "auto") {
    return {
      lineHeight: wordAutoLineHeight(line),
      lineHeightRule: "auto"
    };
  }

  const lineHeightPx = twipsToPx(spacingLine);
  return {
    lineHeight: lineHeightPx === undefined ? undefined : `${lineHeightPx}px`,
    lineHeightRule: spacingLineRule === "atLeast" ? "atLeast" : "exact"
  };
}

function charIndentToPx(
  value: string | undefined,
  fontSizePx: number | undefined
): number | undefined {
  const chars = numberFromString(value);
  if (chars === undefined) {
    return undefined;
  }

  return (chars / 100) * (fontSizePx ?? WORD_DEFAULT_FONT_SIZE_PX);
}

function paragraphFrameFloat(
  framePr: OoxmlParagraphFrameProperties
): DocxRenderParagraphFrame["float"] | undefined {
  const wrap = lowerAscii(framePr.wrap);
  if (wrap === "none" || wrap === "notbeside") {
    return undefined;
  }

  switch (framePr.x === undefined ? lowerAscii(framePr.xAlign) : "") {
    case "left":
    case "inside":
      return "left";
    case "right":
    case "outside":
      return "right";
    default:
      return undefined;
  }
}

function paragraphFrameFromOoxml(
  framePr: OoxmlParagraphFrameProperties | undefined
): DocxRenderParagraphFrame | undefined {
  if (!framePr) {
    return undefined;
  }
  if (lowerAscii(framePr.yAlign) === "inline") {
    return undefined;
  }

  const hRule = lowerAscii(framePr.hRule);
  const xPx = twipsToPx(framePr.x);
  const yPx = twipsToPx(framePr.y);
  const heightPx = hRule === "exact" ? twipsToPx(framePr.h) : undefined;
  const minHeightPx = hRule === "exact" ? undefined : twipsToPx(framePr.h);
  const frame: DocxRenderParagraphFrame = {
    anchorLock: truthyOoxml(framePr.anchorLock),
    dropCap: framePr.dropCap,
    float: paragraphFrameFloat(framePr),
    hAnchor: framePr.hAnchor,
    heightPx,
    hRule: framePr.hRule,
    hSpacePx: twipsToPx(framePr.hSpace),
    lines: numberFromString(framePr.lines),
    minHeightPx,
    vAnchor: framePr.vAnchor,
    vSpacePx: twipsToPx(framePr.vSpace),
    widthPx: twipsToPx(framePr.w),
    wrap: framePr.wrap,
    xAlign: xPx === undefined ? framePr.xAlign : undefined,
    xPx,
    yAlign: yPx === undefined ? framePr.yAlign : undefined,
    yPx
  };

  return Object.values(frame).some((value) => value !== undefined)
    ? frame
    : undefined;
}

function addPx(...values: (number | undefined)[]): number | undefined {
  const definedValues = values.filter(
    (value): value is number => value !== undefined
  );
  return definedValues.length
    ? definedValues.reduce((sum, value) => sum + value, 0)
    : undefined;
}

const WORD_AUTO_PARAGRAPH_SPACING_TWIPS = "280";

function paragraphContextualSpacing(
  paragraph: OoxmlDocxParagraph,
  defaults?: OoxmlDefaultParagraphProperties
): boolean | undefined {
  return truthyOoxml(
    paragraph.effectiveContextualSpacing ??
      paragraph.contextualSpacing ??
      defaults?.contextualSpacing
  );
}

function autoParagraphSpacingPx(value: string | undefined): number | undefined {
  return truthyOoxml(value) === true
    ? twipsToPx(WORD_AUTO_PARAGRAPH_SPACING_TWIPS)
    : undefined;
}

function lineUnitParagraphSpacingPx(
  value: string | undefined
): number | undefined {
  const lines = numberFromString(value);
  if (lines === undefined) {
    return undefined;
  }

  return twipsToPx((lines * WORD_SINGLE_LINE_SPACING_TWIPS) / 100);
}

function paragraphSpacingBeforePx(
  paragraph: OoxmlDocxParagraph,
  defaults: OoxmlDefaultParagraphProperties | undefined,
  leadingColumnBreak: boolean
): number {
  if (leadingColumnBreak) {
    return 0;
  }
  return (
    autoParagraphSpacingPx(
      paragraph.effectiveSpacingBeforeAutospacing ??
        defaults?.spacingBeforeAutospacing
    ) ??
    lineUnitParagraphSpacingPx(defaults?.spacingBeforeLines) ??
    twipsToPx(
      paragraph.effectiveSpacingBefore ??
        paragraph.spacingBefore ??
        defaults?.spacingBefore
    ) ??
    0
  );
}

function paragraphSpacingAfterPx(
  paragraph: OoxmlDocxParagraph,
  defaults?: OoxmlDefaultParagraphProperties
): number {
  return (
    autoParagraphSpacingPx(
      paragraph.effectiveSpacingAfterAutospacing ??
        defaults?.spacingAfterAutospacing
    ) ??
    lineUnitParagraphSpacingPx(defaults?.spacingAfterLines) ??
    twipsToPx(
      paragraph.effectiveSpacingAfter ??
        paragraph.spacingAfter ??
        defaults?.spacingAfter
    ) ??
    0
  );
}

function paragraphOutlineLevel(
  paragraph: OoxmlDocxParagraph,
  defaults?: OoxmlDefaultParagraphProperties
): number | undefined {
  return numberFromString(
    defaults?.outlineLevel ??
      builtInHeadingOutlineLevelFromStyleText(
        ...(paragraph.resolvedStyleChain ?? []),
        paragraph.styleId
      )
  );
}

function paragraphBorderStyle(
  paragraph: OoxmlDocxParagraph,
  side: "Bottom" | "Left" | "Right" | "Top",
  defaults?: OoxmlDefaultParagraphProperties
): string | undefined {
  return borderFromOoxml(
    paragraph[`effectiveBorder${side}Style`] ?? defaults?.[`border${side}Style`],
    paragraph[`effectiveBorder${side}Color`] ?? defaults?.[`border${side}Color`],
    paragraph[`effectiveBorder${side}Size`] ?? defaults?.[`border${side}Size`]
  );
}

function borderBetweenStyle(
  defaults: OoxmlDefaultParagraphProperties | undefined
): string | undefined {
  return borderFromOoxml(
    defaults?.borderBetweenStyle,
    defaults?.borderBetweenColor,
    defaults?.borderBetweenSize
  );
}

/**
 * The document defaults, the paragraph's styles and its own properties, the
 * later ones winning.
 */
function inheritedParagraphProperties(
  paragraph: OoxmlDocxParagraph,
  context: DocxBlockAdapterContext
): OoxmlDefaultParagraphProperties | undefined {
  return mergeParagraphProperties(
    context.defaultParagraphProperties,
    paragraphPropertiesFromStyleChain({
      resolvedStyleChain: paragraph.resolvedStyleChain,
      styleDefinitions: context.styleDefinitions,
      styleId: paragraph.styleId
    }),
    paragraphPropertiesFromOoxml(paragraph.properties)
  );
}

function paragraphStyleFromOoxml(
  paragraph: OoxmlDocxParagraph,
  listLevel: number | undefined,
  context: DocxBlockAdapterContext
): DocxRenderParagraphStyle {
  const isList = listLevel !== undefined;
  const numberingLevel = isList
    ? numberingLevelFromContext(paragraph, listLevel, context)
    : undefined;
  const numberingIndent = numberingLevelIndent(numberingLevel);
  const directParagraph = paragraphPropertiesFromOoxml(paragraph.properties);
  const defaultParagraph = inheritedParagraphProperties(paragraph, context);
  const styleRun = runPropertiesFromStyleChain({
    resolvedStyleChain: paragraph.resolvedStyleChain,
    styleDefinitions: context.styleDefinitions,
    styleId: paragraph.styleId,
    styleType: "paragraph"
  });
  const defaultRun = mergeRunProperties(context.defaultRunProperties, styleRun);
  const paragraphFontSizePx = halfPointsToPx(
    paragraph.effectiveParagraphMarkSize ??
      defaultRun?.size ??
      context.defaultRunProperties?.size
  );
  const hangingValue =
    charIndentToPx(
      directParagraph?.indentHangingChars ??
        ooxmlProperty(numberingIndent, "hangingChars") ??
        defaultParagraph?.indentHangingChars,
      paragraphFontSizePx
    ) ??
    twipsToPx(paragraph.effectiveIndentHanging ?? paragraph.indentHanging) ??
    twipsToPx(numberingLevel?.indentHanging) ??
    twipsToPx(defaultParagraph?.indentHanging);
  const hanging = hangingValue ?? (isList ? 24 : 0);
  const firstLineValue =
    charIndentToPx(
      directParagraph?.indentFirstLineChars ??
        ooxmlProperty(numberingIndent, "firstLineChars") ??
        defaultParagraph?.indentFirstLineChars,
      paragraphFontSizePx
    ) ??
    twipsToPx(
      paragraph.effectiveIndentFirstLine ?? paragraph.indentFirstLine
    ) ??
    twipsToPx(numberingLevel?.indentFirstLine) ??
    twipsToPx(defaultParagraph?.indentFirstLine);
  const indentLeft =
    charIndentToPx(
      directParagraph?.indentLeftChars ??
        ooxmlProperty(numberingIndent, "leftChars") ??
        defaultParagraph?.indentLeftChars,
      paragraphFontSizePx
    ) ??
    twipsToPx(paragraph.effectiveIndentLeft ?? paragraph.indentLeft) ??
    twipsToPx(numberingLevel?.indentLeft) ??
    twipsToPx(defaultParagraph?.indentLeft) ??
    (isList ? (listLevel + 1) * 48 : undefined);
  const indentRight =
    charIndentToPx(
      directParagraph?.indentRightChars ??
        ooxmlProperty(numberingIndent, "rightChars") ??
        defaultParagraph?.indentRightChars,
      paragraphFontSizePx
    ) ??
    twipsToPx(paragraph.effectiveIndentRight ?? paragraph.indentRight) ??
    twipsToPx(ooxmlProperty(numberingIndent, "right")) ??
    twipsToPx(defaultParagraph?.indentRight);
  const leadingBreak = paragraph.inlines?.find(
    (inline) =>
      inline.type !== "bookmarkMarker" && inline.type !== "markupRange"
  );
  const leadingColumnBreak = Boolean(
    leadingBreak &&
    isOoxmlColumnBreak(leadingBreak) &&
    treatsColumnBreakAsColumn(context)
  );

  const lineHeight = paragraphLineHeight(paragraph, defaultParagraph);
  const borderBottom = paragraphBorderStyle(
    paragraph,
    "Bottom",
    defaultParagraph
  );
  const borderLeft = paragraphBorderStyle(
    paragraph,
    "Left",
    defaultParagraph
  );
  const borderRight = paragraphBorderStyle(
    paragraph,
    "Right",
    defaultParagraph
  );
  const explicitBorderTop = paragraphBorderStyle(
    paragraph,
    "Top",
    defaultParagraph
  );
  const borderBetween = borderBetweenStyle(defaultParagraph);
  const borderTop =
    explicitBorderTop ??
    (context.previousParagraphHasBorderBetween && borderBetween
      ? borderBetween
      : undefined);
  const borderBottomSpacePx = borderBottom
    ? pointsToPx(defaultParagraph?.borderBottomSpace)
    : undefined;
  const borderLeftSpacePx = borderLeft
    ? pointsToPx(defaultParagraph?.borderLeftSpace)
    : undefined;
  const borderRightSpacePx = borderRight
    ? pointsToPx(defaultParagraph?.borderRightSpace)
    : undefined;
  const borderTopSpacePx = explicitBorderTop
    ? pointsToPx(defaultParagraph?.borderTopSpace)
    : borderTop
      ? pointsToPx(defaultParagraph?.borderBetweenSpace)
      : undefined;
  return {
    avoidBreakInside: truthyOoxml(
      paragraph.effectiveKeepLines ??
        paragraph.keepLines ??
        defaultParagraph?.keepLines
    ),
    backgroundColor:
      fillFromOoxml(paragraph.effectiveShadingFill) ??
      fillFromOoxml(defaultParagraph?.shadingFill),
    borderBottom,
    borderLeft,
    borderRight,
    borderTop,
    breakBefore: leadingColumnBreak ? "column" : undefined,
    fontFamily: paragraphMarkFontFamily(paragraph, context, defaultRun),
    fontSizePx: paragraphFontSizePx,
    keepWithNext: truthyOoxml(
      paragraph.effectiveKeepNext ??
        paragraph.keepNext ??
        defaultParagraph?.keepNext
    ),
    contextualSpacing: paragraphContextualSpacing(paragraph, defaultParagraph),
    frame: paragraphFrameFromOoxml(defaultParagraph?.framePr),
    ...lineHeight,
    marginBottomPx: paragraphSpacingAfterPx(paragraph, defaultParagraph),
    marginTopPx: paragraphSpacingBeforePx(
      paragraph,
      defaultParagraph,
      leadingColumnBreak
    ),
    outlineLevel: paragraphOutlineLevel(paragraph, defaultParagraph),
    pageBreakBefore: truthyOoxml(
      paragraph.effectivePageBreakBefore ??
        paragraph.pageBreakBefore ??
        defaultParagraph?.pageBreakBefore
    ),
    paddingBottomPx: borderBottomSpacePx,
    paddingLeftPx: addPx(
      isList && indentLeft !== undefined
        ? Math.max(0, indentLeft - hanging)
        : indentLeft,
      borderLeftSpacePx
    ),
    paddingRightPx: addPx(indentRight, borderRightSpacePx),
    paddingTopPx: borderTopSpacePx,
    resolvedStyleChain: paragraph.resolvedStyleChain?.length
      ? paragraph.resolvedStyleChain
      : undefined,
    styleId: paragraph.styleId || undefined,
    tabStops: paragraphDocxTabStopsFromOoxml({
      paragraphTabStops: paragraph.tabStops,
      resolvedStyleChain: paragraph.resolvedStyleChain,
      styleDefinitions: context.styleDefinitions,
      styleId: paragraph.styleId
    }),
    textAlign: wordParagraphTextAlign(
      paragraph.effectiveAlignment ??
        paragraph.alignment ??
        defaultParagraph?.alignment
    ),
    textAlignLast: wordParagraphTextAlignLast(
      paragraph.effectiveAlignment ??
        paragraph.alignment ??
        defaultParagraph?.alignment
    ),
    textIndentPx:
      isList || leadingColumnBreak
        ? undefined
        : firstLineValue !== undefined
          ? firstLineValue
          : hangingValue
            ? -hangingValue
            : undefined
  };
}

function hasParagraphFlowBreak(style: DocxRenderParagraphStyle): boolean {
  return Boolean(style.breakBefore || style.pageBreakBefore);
}

function paragraphStyleKey(style: DocxRenderParagraphStyle): string {
  return style.styleId ?? "";
}

function shouldSuppressContextualSpacing(
  renderParagraph: DocxRenderParagraph,
  context: DocxBlockAdapterContext
): boolean {
  return Boolean(
    context.previousSpacingParagraph &&
    paragraphStyleKey(context.previousSpacingParagraph.style) ===
      paragraphStyleKey(renderParagraph.style) &&
    (context.previousParagraphContextualSpacing ||
      renderParagraph.style.contextualSpacing)
  );
}

function foldPreviousParagraphSpacing(
  renderParagraph: DocxRenderParagraph,
  context: DocxBlockAdapterContext
): void {
  if (hasParagraphFlowBreak(renderParagraph.style)) {
    context.previousParagraphContextualSpacing = undefined;
    context.previousSpacingParagraph = undefined;
    context.previousParagraphSpacingAfterPx = undefined;
    return;
  }

  if (shouldSuppressContextualSpacing(renderParagraph, context)) {
    renderParagraph.style = {
      ...renderParagraph.style,
      marginTopPx: 0
    };
    context.previousSpacingParagraph!.style = {
      ...context.previousSpacingParagraph!.style,
      marginBottomPx: 0
    };
    return;
  }

  const previousSpacingAfterPx = context.previousParagraphSpacingAfterPx;
  if (
    context.previousSpacingParagraph &&
    previousSpacingAfterPx !== undefined
  ) {
    renderParagraph.style = {
      ...renderParagraph.style,
      marginTopPx:
        previousSpacingAfterPx + (renderParagraph.style.marginTopPx ?? 0)
    };
    context.previousSpacingParagraph.style = {
      ...context.previousSpacingParagraph.style,
      marginBottomPx: 0
    };
  }
}

function rememberPreviousParagraphState(
  paragraph: OoxmlDocxParagraph,
  renderParagraph: DocxRenderParagraph,
  context: DocxBlockAdapterContext
): void {
  context.previousParagraphHasBorderBetween =
    borderBetweenStyle(inheritedParagraphProperties(paragraph, context)) !==
    undefined;
  context.previousParagraphContextualSpacing =
    renderParagraph.style.contextualSpacing;
  context.previousParagraphSpacingAfterPx =
    renderParagraph.style.marginBottomPx;
  context.previousSpacingParagraph = renderParagraph;
}

function resetParagraphFlowState(context: DocxBlockAdapterContext): void {
  context.previousParagraphContextualSpacing = undefined;
  context.previousParagraphHasBorderBetween = undefined;
  context.previousParagraphSpacingAfterPx = undefined;
  context.previousSpacingParagraph = undefined;
}

function isOoxmlColumnBreak(
  inline: OoxmlDocxInline
): inline is OoxmlBreakInline {
  return (
    inline.type === "break" &&
    (inline as OoxmlBreakInline).breakType === "column"
  );
}

function isOoxmlFlowBreak(inline: OoxmlDocxInline): boolean {
  return isOoxmlColumnBreak(inline) || isOoxmlPageBreak(inline);
}

function treatsColumnBreakAsColumn(context: DocxBlockAdapterContext): boolean {
  return (context.currentSectionColumnCount ?? 1) > 1;
}

function shouldConsumeLeadingFlowBreak(
  inline: OoxmlDocxInline,
  seenRenderableInline: boolean
): boolean {
  return !seenRenderableInline && isOoxmlFlowBreak(inline);
}

function inlinesWithoutLeadingFlowBreak(
  paragraph: OoxmlDocxParagraph
): OoxmlDocxInline[] {
  let seenRenderableInline = false;
  return (paragraph.inlines ?? []).filter((inline) => {
    if (shouldConsumeLeadingFlowBreak(inline, seenRenderableInline)) {
      return false;
    }
    if (inline.type !== "bookmarkMarker" && inline.type !== "markupRange") {
      seenRenderableInline = true;
    }
    return true;
  });
}

function hasRenderableInline(inlines: OoxmlDocxInline[]): boolean {
  return inlines.some(
    (inline) =>
      inline.type !== "bookmarkMarker" && inline.type !== "markupRange"
  );
}

function hasLeadingFlowBreak(
  inlines: OoxmlDocxInline[],
  isBreak: (inline: OoxmlDocxInline) => boolean
): boolean {
  for (const inline of inlines) {
    if (inline.type === "bookmarkMarker" || inline.type === "markupRange") {
      continue;
    }

    return isBreak(inline);
  }

  return false;
}

function paragraphFlowBreakSegments(
  paragraph: OoxmlDocxParagraph
): OoxmlDocxInline[][] {
  const segments: OoxmlDocxInline[][] = [];
  let current: OoxmlDocxInline[] = [];

  for (const inline of paragraph.inlines ?? []) {
    const previous = current.at(-1);
    // Word marks the page it broke right after the break that caused it.
    if (
      previous &&
      isOoxmlPageBreak(previous) &&
      isLastRenderedPageBreak(inline)
    ) {
      continue;
    }

    if (!isOoxmlFlowBreak(inline)) {
      current.push(inline);
      continue;
    }

    if (!hasRenderableInline(current)) {
      current.push(inline);
      continue;
    }

    segments.push(current);
    current = [inline];
  }

  segments.push(current);
  return segments;
}

function lowerAscii(value: string | undefined): string {
  return value?.trim().toLowerCase() ?? "";
}

function listCounterKey(
  paragraph: NumberingParagraphLike,
  level: number
): string {
  return `${paragraph.numberingId ?? "default"}:${level}`;
}

function shouldRestartLowerListCounter(
  paragraph: NumberingParagraphLike,
  currentLevel: number,
  lowerLevel: number,
  context: DocxBlockAdapterContext
): boolean {
  const numberingLevel = numberingLevelAtLevel(paragraph, lowerLevel, context);
  const levelRestart = numberFromString(
    ooxmlProperty(numberingLevel?.properties, "lvlRestart", "val")
  );
  if (levelRestart === 0) {
    return false;
  }

  const restartAfterLevel =
    levelRestart === undefined ? lowerLevel - 1 : levelRestart - 1;
  return restartAfterLevel === currentLevel;
}

function resetLowerListCounters(
  paragraph: NumberingParagraphLike,
  level: number,
  context: DocxBlockAdapterContext
): void {
  const counters = context.listCounters;
  if (!counters) {
    return;
  }

  const keyPrefix = `${paragraph.numberingId ?? "default"}:`;
  for (const key of counters.keys()) {
    if (!key.startsWith(keyPrefix)) {
      continue;
    }
    const keyLevel = numberFromString(key.slice(keyPrefix.length));
    if (
      keyLevel !== undefined &&
      keyLevel > level &&
      shouldRestartLowerListCounter(paragraph, level, keyLevel, context)
    ) {
      counters.delete(key);
    }
  }
}

function nextListCounter(
  paragraph: NumberingParagraphLike,
  level: number,
  context: DocxBlockAdapterContext
): number {
  const key = listCounterKey(paragraph, level);
  const explicitValue = numberFromString(paragraph.numberingValue);
  if (explicitValue !== undefined) {
    context.listCounters?.set(key, explicitValue);
    resetLowerListCounters(paragraph, level, context);
    return explicitValue;
  }

  const current = context.listCounters?.get(key);
  const next =
    current === undefined
      ? (numberFromString(paragraph.numberingStart) ?? 1)
      : current + 1;
  context.listCounters?.set(key, next);
  resetLowerListCounters(paragraph, level, context);
  return next;
}

function alphaCounter(value: number, uppercase: boolean): string {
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

function romanCounter(value: number, uppercase: boolean): string {
  const pairs: Array<[number, string]> = [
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
  for (const [amount, token] of pairs) {
    while (remaining >= amount) {
      label += token;
      remaining -= amount;
    }
  }
  return uppercase ? label : label.toLowerCase();
}

function decimalZeroCounter(value: number): string {
  const normalized = String(Math.max(0, Math.floor(value)));
  return normalized.length === 1 ? `0${normalized}` : normalized;
}

function decimalCounter(value: number): string {
  return String(Math.max(0, Math.floor(value)));
}

function fullWidthDecimalCounter(value: number): string {
  return decimalCounter(value).replace(/[0-9]/gu, (digit) =>
    String.fromCharCode(digit.charCodeAt(0) + 0xfee0)
  );
}

function circledCounter(value: number): string {
  const normalized = Math.max(0, Math.floor(value));
  if (normalized === 0) {
    return "⓪";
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
  return decimalCounter(normalized);
}

function ordinalCounter(value: number): string {
  const normalized = Math.max(0, Math.floor(value));
  const tens = normalized % 100;
  const suffix =
    tens >= 11 && tens <= 13
      ? "th"
      : ({ 1: "st", 2: "nd", 3: "rd" }[normalized % 10] ?? "th");
  return `${normalized}${suffix}`;
}

const CARDINAL_ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen"
];
const CARDINAL_TENS = [
  "",
  "",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety"
];
const ORDINAL_ONES = [
  "zeroth",
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
  "eleventh",
  "twelfth",
  "thirteenth",
  "fourteenth",
  "fifteenth",
  "sixteenth",
  "seventeenth",
  "eighteenth",
  "nineteenth"
];
const ORDINAL_TENS = [
  "",
  "",
  "twentieth",
  "thirtieth",
  "fortieth",
  "fiftieth",
  "sixtieth",
  "seventieth",
  "eightieth",
  "ninetieth"
];

function capitalizeTextNumber(value: string): string {
  return value.replace(/\b[a-z]/gu, (letter) => letter.toUpperCase());
}

function cardinalTextUnder100(value: number): string {
  if (value < CARDINAL_ONES.length) {
    return CARDINAL_ONES[value]!;
  }
  const tens = Math.floor(value / 10);
  const ones = value % 10;
  return ones
    ? `${CARDINAL_TENS[tens]} ${CARDINAL_ONES[ones]}`
    : CARDINAL_TENS[tens]!;
}

function cardinalTextCounter(value: number): string {
  const normalized = Math.max(0, Math.floor(value));
  if (normalized >= 1000) {
    return decimalCounter(normalized);
  }
  if (normalized >= 100) {
    const hundreds = Math.floor(normalized / 100);
    const remainder = normalized % 100;
    const text = `${CARDINAL_ONES[hundreds]} hundred`;
    return capitalizeTextNumber(
      remainder ? `${text} ${cardinalTextUnder100(remainder)}` : text
    );
  }
  return capitalizeTextNumber(cardinalTextUnder100(normalized));
}

function ordinalTextUnder100(value: number): string {
  if (value < ORDINAL_ONES.length) {
    return ORDINAL_ONES[value]!;
  }
  const tens = Math.floor(value / 10);
  const ones = value % 10;
  return ones
    ? `${CARDINAL_TENS[tens]} ${ORDINAL_ONES[ones]}`
    : ORDINAL_TENS[tens]!;
}

function ordinalTextCounter(value: number): string {
  const normalized = Math.max(0, Math.floor(value));
  if (normalized >= 1000) {
    return ordinalCounter(normalized);
  }
  if (normalized >= 100) {
    const hundreds = Math.floor(normalized / 100);
    const remainder = normalized % 100;
    const text = `${CARDINAL_ONES[hundreds]} hundred`;
    return capitalizeTextNumber(
      remainder ? `${text} ${ordinalTextUnder100(remainder)}` : `${text}th`
    );
  }
  return capitalizeTextNumber(ordinalTextUnder100(normalized));
}

function formatListValue(value: number, format: string | undefined): string {
  switch (lowerAscii(format)) {
    case "cardinaltext":
      return cardinalTextCounter(value);
    case "decimalenclosedcircle":
    case "decimalenclosedcirclechinese":
    case "ideographenclosedcircle":
      return circledCounter(value);
    case "decimalenclosedfullstop":
      return `${decimalCounter(value)}.`;
    case "decimalenclosedparen":
      return `(${decimalCounter(value)})`;
    case "decimalfullwidth":
    case "decimalfullwidth2":
      return fullWidthDecimalCounter(value);
    case "decimalhalfwidth":
      return decimalCounter(value);
    case "decimalzero":
      return decimalZeroCounter(value);
    case "lowerletter":
      return alphaCounter(value, false);
    case "lowerroman":
      return romanCounter(value, false);
    case "upperletter":
      return alphaCounter(value, true);
    case "upperroman":
      return romanCounter(value, true);
    case "numberindash":
      return `-${decimalCounter(value)}-`;
    case "ordinal":
      return ordinalCounter(value);
    case "ordinaltext":
      return ordinalTextCounter(value);
    default:
      return String(value);
  }
}

function numberingUsesLegalFormat(
  paragraph: NumberingParagraphLike,
  numberingLevel: OoxmlDocxNumberingLevel | undefined
): boolean {
  return (
    truthyOoxml(paragraph.numberingIsLegal ?? numberingLevel?.isLegal) === true
  );
}

function isNumberingDisabled(numberingId: string | undefined): boolean {
  return numberingId?.trim() === "0";
}

function numberingCounterValue(
  paragraph: NumberingParagraphLike,
  level: number,
  context: DocxBlockAdapterContext
): number {
  const key = listCounterKey(paragraph, level);
  const current = context.listCounters?.get(key);
  if (current !== undefined) {
    return current;
  }

  const numberingLevel = numberingLevelAtLevel(paragraph, level, context);
  return numberFromString(numberingLevel?.start) ?? 1;
}

function substituteNumberingText(
  numberingText: string | undefined,
  paragraph: NumberingParagraphLike,
  currentLevel: number,
  currentValue: number,
  currentFormat: string | undefined,
  context: DocxBlockAdapterContext,
  useLegalFormat: boolean
): string {
  const formatForLevel = (format: string | undefined): string | undefined =>
    useLegalFormat ? "decimal" : format;
  if (!numberingText?.trim()) {
    return `${formatListValue(currentValue, formatForLevel(currentFormat))}.`;
  }

  return numberingText.replace(/%(\d+)/gu, (_match, levelText: string) => {
    const tokenLevel = Number(levelText) - 1;
    if (!Number.isInteger(tokenLevel) || tokenLevel < 0) {
      return _match;
    }

    const numberingLevel = numberingLevelAtLevel(
      paragraph,
      tokenLevel,
      context
    );
    const value =
      tokenLevel === currentLevel
        ? currentValue
        : numberingCounterValue(paragraph, tokenLevel, context);
    return formatListValue(
      value,
      formatForLevel(numberingLevel?.format ?? currentFormat)
    );
  });
}

function normalizeBulletLabel(label: string): string {
  if (!label.trim()) {
    return "";
  }

  return !label.includes("%") ? label.replace(/[●]/gu, "•") : "•";
}

export function listLabelFromOoxml(
  paragraph: NumberingParagraphLike,
  level: number,
  context: DocxBlockAdapterContext
): string | undefined {
  if (isNumberingDisabled(paragraph.numberingId)) {
    return undefined;
  }

  const numberingLevel = numberingLevelFromContext(paragraph, level, context);
  const numberingFormat = paragraph.numberingFormat ?? numberingLevel?.format;
  const numberingText = paragraph.numberingText ?? numberingLevel?.text;
  const useLegalFormat = numberingUsesLegalFormat(paragraph, numberingLevel);
  const resolvedParagraph: NumberingParagraphLike = {
    ...paragraph,
    numberingFormat,
    numberingIsLegal: paragraph.numberingIsLegal ?? numberingLevel?.isLegal,
    numberingStart:
      paragraph.numberingStart ?? numberingLevel?.start,
    numberingText
  };
  const format = lowerAscii(numberingFormat);
  if (format === "none") {
    return undefined;
  }

  if (paragraph.numberingLabel) {
    return format === "bullet"
      ? normalizeBulletLabel(paragraph.numberingLabel)
      : paragraph.numberingLabel;
  }

  if (!numberingLevel) {
    return undefined;
  }

  if (format === "bullet") {
    return normalizeBulletLabel(numberingText ?? "");
  }

  const value = nextListCounter(resolvedParagraph, level, context);
  return substituteNumberingText(
    numberingText,
    resolvedParagraph,
    level,
    value,
    numberingFormat,
    context,
    useLegalFormat
  );
}

function listMarkerWidthFromOoxml(
  paragraph: NumberingParagraphLike,
  numberingLevel: OoxmlDocxNumberingLevel | undefined
): number | undefined {
  const paragraphFontSizePx = halfPointsToPx(
    paragraph.effectiveParagraphMarkSize ?? numberingLevel?.runSize
  );
  return (
    charIndentToPx(
      ooxmlProperty(numberingLevelIndent(numberingLevel), "hangingChars"),
      paragraphFontSizePx
    ) ??
    twipsToPx(paragraph.effectiveIndentHanging) ??
    twipsToPx(numberingLevel?.indentHanging) ??
    24
  );
}

function mergeNumberingLevel(
  base: OoxmlDocxNumberingLevel | undefined,
  override: OoxmlDocxNumberingLevel | undefined
): OoxmlDocxNumberingLevel | undefined {
  if (!base) {
    return override;
  }
  if (!override) {
    return base;
  }

  return { ...base, ...override };
}

function matchingNumberingLevel(
  definition: OoxmlDocxNumberingDefinition | undefined,
  level: string
): OoxmlDocxNumberingLevel | undefined {
  const base = definition?.levels?.find((item) => item.level === level);
  const override = definition?.levelOverrides?.find(
    (item) => item.level === level
  );
  return mergeNumberingLevel(base, override);
}

function numberingLevelIndent(
  level: OoxmlDocxNumberingLevel | undefined
): unknown {
  const paragraphProperties = level?.properties?.pPr;
  return isRecord(paragraphProperties) ? paragraphProperties.ind : undefined;
}

export function numberingLevelFromContext(
  paragraph: NumberingParagraphLike,
  level: number,
  context: DocxBlockAdapterContext
): OoxmlDocxNumberingLevel | undefined {
  const numberingId = paragraph.numberingId;
  if (!numberingId) {
    return undefined;
  }

  const levelId = paragraph.numberingLevel || String(level);
  const definition = context.numberingDefinitions?.find(
    (item) => item.numberingId === numberingId
  );
  return matchingNumberingLevel(definition, levelId);
}

function numberingLevelAtLevel(
  paragraph: NumberingParagraphLike,
  level: number,
  context: DocxBlockAdapterContext
): OoxmlDocxNumberingLevel | undefined {
  return numberingLevelFromContext(
    { ...paragraph, numberingLevel: String(level) },
    level,
    context
  );
}

function paragraphWithStyleNumbering(
  paragraph: OoxmlDocxParagraph,
  context: DocxBlockAdapterContext
): OoxmlDocxParagraph {
  const styleParagraph = paragraphPropertiesFromStyleChain({
    resolvedStyleChain: paragraph.resolvedStyleChain,
    styleDefinitions: context.styleDefinitions,
    styleId: paragraph.styleId
  });
  const numberingId = paragraph.numberingId ?? styleParagraph?.numberingId;
  const numberingLevel =
    paragraph.numberingLevel ?? styleParagraph?.numberingLevel;
  if (
    numberingId === paragraph.numberingId &&
    numberingLevel === paragraph.numberingLevel
  ) {
    return paragraph;
  }

  return {
    ...paragraph,
    numberingId,
    numberingLevel
  };
}

function numberingMarkerFontFamily(
  level: OoxmlDocxNumberingLevel | undefined
): string | undefined {
  return ooxmlFontFamilyForText(undefined, {
    ascii: level?.fontAscii,
    complexScript: level?.fontCs,
    eastAsia: level?.fontEastAsia,
    hAnsi: level?.fontHAnsi
  });
}

function paragraphNumberingFontFamily(
  paragraph: NumberingParagraphLike,
  label: string
): string | undefined {
  return ooxmlFontFamilyForText(label, {
    ascii: paragraph.numberingFontAscii,
    complexScript: paragraph.numberingFontComplexScript,
    eastAsia: paragraph.numberingFontEastAsia,
    hAnsi: paragraph.numberingFontHAnsi
  });
}

export function listMarkerFromOoxml(
  paragraph: NumberingParagraphLike,
  level: number,
  label: string,
  context: DocxBlockAdapterContext
): DocxRenderListMarker {
  const numberingLevel = numberingLevelFromContext(paragraph, level, context);
  const numberingFontFamily =
    paragraphNumberingFontFamily(paragraph, label) ??
    numberingMarkerFontFamily(numberingLevel);
  const numberingIsLegal =
    paragraph.numberingIsLegal ?? numberingLevel?.isLegal;
  const numberingJustification =
    paragraph.numberingJustification ?? numberingLevel?.justification;
  const numberingSuffix =
    paragraph.numberingSuffix ?? numberingLevel?.suffix ?? "tab";
  const numberingFormat = paragraph.numberingFormat ?? numberingLevel?.format;
  const numberingLabel =
    paragraph.numberingLabel ??
    (numberingFormat === "bullet"
      ? normalizeBulletLabel(numberingLevel?.text ?? "")
      : undefined);
  const numberingStart =
    paragraph.numberingStart ?? numberingLevel?.start;
  const numberingText = paragraph.numberingText ?? numberingLevel?.text;
  const numberingColor = colorFromOoxml(numberingLevel?.runColor);

  return {
    label,
    level,
    markerWidthPx: listMarkerWidthFromOoxml(paragraph, numberingLevel),
    ...(numberingLevel?.runPosition
      ? { numberingBaselineShiftPx: halfPointsToPx(numberingLevel.runPosition) }
      : {}),
    ...(numberingColor ? { numberingColor } : {}),
    ...(numberingFormat ? { numberingFormat } : {}),
    ...(numberingFontFamily ? { numberingFontFamily } : {}),
    ...(numberingLevel?.runSize
      ? { numberingFontSizePx: halfPointsToPx(numberingLevel.runSize) }
      : {}),
    ...(truthyOoxml(numberingLevel?.runBold) !== undefined
      ? { numberingIsBold: truthyOoxml(numberingLevel?.runBold) }
      : {}),
    ...(truthyOoxml(numberingLevel?.runItalic) !== undefined
      ? { numberingIsItalic: truthyOoxml(numberingLevel?.runItalic) }
      : {}),
    ...(paragraph.numberingId ? { numberingId: paragraph.numberingId } : {}),
    ...(numberingIsLegal ? { numberingIsLegal } : {}),
    ...(numberingJustification ? { numberingJustification } : {}),
    ...(numberingLabel ? { numberingLabel } : {}),
    ...(paragraph.numberingLevel
      ? { numberingLevel: paragraph.numberingLevel }
      : {}),
    ...(numberingStart ? { numberingStart } : {}),
    ...(numberingSuffix ? { numberingSuffix } : {}),
    ...(numberingText ? { numberingText } : {}),
    ...(paragraph.numberingValue
      ? { numberingValue: paragraph.numberingValue }
      : {})
  };
}

function adaptParagraph(
  paragraph: OoxmlDocxParagraph,
  index: number,
  context: DocxBlockAdapterContext,
  segmentIndex = 0
): DocxRenderParagraph {
  const paragraphNumbering = paragraphWithStyleNumbering(paragraph, context);
  const level = numberFromString(paragraphNumbering.numberingLevel) ?? 0;
  const listLabel =
    segmentIndex === 0
      ? listLabelFromOoxml(paragraphNumbering, level, context)
      : undefined;
  const segmentInlines = paragraph.inlines ?? [];
  const inlineContext: DocxBlockAdapterContext = {
    ...context,
    paragraphResolvedStyleChain: paragraph.resolvedStyleChain,
    paragraphStyleId: paragraph.styleId
  };
  const renderParagraph: DocxRenderParagraph = {
    id: `${sourceId("p", paragraph.source, index)}${segmentIndex > 0 ? `-flow-${segmentIndex}` : ""}`,
    inlines: adaptDocxInlines(
      inlinesWithoutLeadingFlowBreak(paragraph),
      inlineContext
    ),
    list:
      listLabel !== undefined
        ? listMarkerFromOoxml(paragraphNumbering, level, listLabel, context)
        : undefined,
    ...(paragraph.source ? { source: paragraph.source } : {}),
    style: paragraphStyleFromOoxml(
      paragraphNumbering,
      listLabel !== undefined ? level : undefined,
      context
    ),
    type: "paragraph"
  };
  if (hasLeadingFlowBreak(segmentInlines, isOoxmlPageBreak)) {
    renderParagraph.style = {
      ...renderParagraph.style,
      pageBreakBefore: true
    };
  }
  if (
    !treatsColumnBreakAsColumn(context) &&
    hasLeadingFlowBreak(segmentInlines, isOoxmlColumnBreak)
  ) {
    renderParagraph.style = {
      ...renderParagraph.style,
      breakBefore: undefined,
      pageBreakBefore: true
    };
  }

  foldPreviousParagraphSpacing(renderParagraph, context);
  rememberPreviousParagraphState(paragraph, renderParagraph, context);
  return renderParagraph;
}

function adaptParagraphSegments(
  paragraph: OoxmlDocxParagraph,
  index: number,
  context: DocxBlockAdapterContext
): DocxRenderParagraph[] {
  return paragraphFlowBreakSegments(paragraph).map((inlines, segmentIndex) =>
    adaptParagraph(
      {
        ...paragraph,
        inlines
      },
      index,
      context,
      segmentIndex
    )
  );
}

function flowBlocksFromContainer(
  block: OoxmlDocxBlockContainer,
  context: DocxBlockAdapterContext
): DocxRenderFlowBlock[] {
  return adaptDocxBlocks(arrayOfRecords<OoxmlDocxBlock>(block.blocks), {
    ...context,
    previousParagraphContextualSpacing: undefined,
    previousParagraphHasBorderBetween: undefined,
    previousParagraphSpacingAfterPx: undefined,
    previousSpacingParagraph: undefined
  }).filter(
    (childBlock): childBlock is DocxRenderFlowBlock =>
      childBlock.type !== "section"
  );
}

function adaptBlockContainer(
  block: OoxmlDocxBlockContainer,
  index: number,
  context: DocxBlockAdapterContext
): DocxRenderBlock[] {
  if (block.type === "contentControl") {
    return [
      {
        blocks: flowBlocksFromContainer(block, context),
        id: sourceId("sdt", block.source, index),
        metadata: contentControlMetadata(block),
        ...(block.source ? { source: block.source } : {}),
        type: "contentControl"
      }
    ];
  }

  if (block.type === "customXml") {
    return [
      {
        blocks: flowBlocksFromContainer(block, context),
        id: sourceId("custom-xml", block.source, index),
        metadata: customXmlMetadata(block),
        ...(block.source ? { source: block.source } : {}),
        type: "customXml"
      }
    ];
  }

  return flowBlocksFromContainer(block, context);
}

export function adaptDocxBlock(
  block: OoxmlDocxBlock,
  index: number,
  context: DocxBlockAdapterContext = {}
): DocxRenderBlock[] {
  if (isParagraph(block)) {
    return adaptParagraphSegments(block, index, context);
  }
  resetParagraphFlowState(context);
  if (isTable(block)) {
    const table = adaptTable(block, index, context, adaptDocxBlocks);
    resetParagraphFlowState(context);
    return [table];
  }
  if ((block as OoxmlAltChunkBlock).type === "altChunk") {
    const altChunk = block as OoxmlAltChunkBlock;
    return [
      {
        contentType: altChunk.contentType || undefined,
        id: sourceId("alt-chunk", altChunk.source, index),
        relationshipId: altChunk.relationshipId || undefined,
        relationshipType: altChunk.relationshipType || undefined,
        resolvedTarget: altChunk.resolvedTarget || undefined,
        ...(altChunk.source ? { source: altChunk.source } : {}),
        target: altChunk.target || undefined,
        targetMode: altChunk.targetMode || undefined,
        type: "altChunk"
      }
    ];
  }

  if (Array.isArray((block as OoxmlDocxBlockContainer).blocks)) {
    return adaptBlockContainer(
      block as OoxmlDocxBlockContainer,
      index,
      context
    );
  }

  return [];
}

function paragraphFrameKey(paragraph: DocxRenderParagraph): string | undefined {
  return paragraph.style.frame
    ? JSON.stringify(paragraph.style.frame)
    : undefined;
}

function paragraphWithoutFrame(
  paragraph: DocxRenderParagraph
): DocxRenderParagraph {
  if (!paragraph.style.frame) {
    return paragraph;
  }
  const { frame: _frame, ...style } = paragraph.style;
  return {
    ...paragraph,
    style
  };
}

function groupParagraphFrames(blocks: DocxRenderBlock[]): DocxRenderBlock[] {
  const groupedBlocks: DocxRenderBlock[] = [];
  let pendingKey: string | undefined;
  let pendingFrame: DocxRenderParagraphFrame | undefined;
  let pendingParagraphs: DocxRenderParagraph[] = [];

  const flushPendingFrame = (): void => {
    if (!pendingFrame || pendingParagraphs.length === 0) {
      pendingKey = undefined;
      pendingFrame = undefined;
      pendingParagraphs = [];
      return;
    }

    const firstParagraph = pendingParagraphs[0]!;
    const frameBlock: DocxRenderParagraphFrameBlock = {
      blocks: pendingParagraphs,
      frame: pendingFrame,
      id: `frame-${firstParagraph.id}`,
      ...(firstParagraph.source ? { source: firstParagraph.source } : {}),
      type: "paragraphFrame"
    };
    groupedBlocks.push(frameBlock);
    pendingKey = undefined;
    pendingFrame = undefined;
    pendingParagraphs = [];
  };

  for (const block of blocks) {
    if (block.type !== "paragraph" || !block.style.frame) {
      flushPendingFrame();
      groupedBlocks.push(block);
      continue;
    }

    const key = paragraphFrameKey(block);
    if (pendingKey !== key) {
      flushPendingFrame();
      pendingKey = key;
      pendingFrame = block.style.frame;
    }
    pendingParagraphs.push(paragraphWithoutFrame(block));
  }

  flushPendingFrame();
  return groupedBlocks;
}

export function adaptDocxBlocks(
  blocks: OoxmlDocxBlock[],
  context: DocxBlockAdapterContext = {}
): DocxRenderBlock[] {
  return groupParagraphFrames(
    blocks.flatMap((block, index) => adaptDocxBlock(block, index, context))
  );
}
