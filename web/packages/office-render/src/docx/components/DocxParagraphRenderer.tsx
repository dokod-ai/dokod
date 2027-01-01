import type { CSSProperties } from "react";
import type {
  DocxRenderInline,
  DocxRenderListMarker,
  DocxRenderParagraph,
  DocxRenderParagraphFrameBlock,
  DocxRenderParagraphStyle
} from "../model";
import { paragraphFrameStyle, paragraphStyle } from "../styles/to-css";
import { DocxInlineRenderer } from "./DocxInlineRenderer";
import type { DocxRenderContext } from "./render-context";
import { keyForInline } from "./render-keys";

interface DocxParagraphRendererProps {
  block: DocxRenderParagraph;
  context?: DocxRenderContext;
}

interface DocxParagraphFrameRendererProps {
  block: DocxRenderParagraphFrameBlock;
  context?: DocxRenderContext;
}

interface ListMarkerProps {
  "data-numbering-color"?: string;
  "data-numbering-format"?: string;
  "data-numbering-font-family"?: string;
  "data-numbering-font-size-px"?: string;
  "data-numbering-id"?: string;
  "data-numbering-is-bold"?: string;
  "data-numbering-is-italic"?: string;
  "data-numbering-is-legal"?: string;
  "data-numbering-justification"?: string;
  "data-numbering-label"?: string;
  "data-numbering-position-px"?: string;
  "data-numbering-level"?: string;
  "data-numbering-start"?: string;
  "data-numbering-suffix"?: string;
  "data-numbering-text"?: string;
  "data-numbering-value"?: string;
  style: CSSProperties;
  title?: string;
}

interface ParagraphProps {
  "data-break-before"?: string;
  "data-frame-drop-cap"?: string;
  "data-frame-float"?: string;
  "data-frame-h-anchor"?: string;
  "data-frame-h-rule"?: string;
  "data-frame-h-space-px"?: string;
  "data-frame-lines"?: string;
  "data-frame-v-anchor"?: string;
  "data-frame-v-space-px"?: string;
  "data-frame-wrap"?: string;
  "data-frame-x-align"?: string;
  "data-frame-x-px"?: string;
  "data-frame-y-align"?: string;
  "data-frame-y-px"?: string;
  "data-has-border-bottom"?: string;
  "data-keep-lines"?: string;
  "data-keep-next"?: string;
  "data-outline-level"?: string;
  "data-page-break-before"?: string;
  "data-source-node-path"?: string;
  "data-source-package-path"?: string;
  "data-style-chain"?: string;
  "data-style-id"?: string;
  "data-text-align"?: string;
  "data-text-align-last"?: string;
}

interface ParagraphFrameProps {
  "data-frame-block": string;
  "data-frame-float"?: string;
  "data-frame-h-anchor"?: string;
  "data-frame-h-rule"?: string;
  "data-frame-h-space-px"?: string;
  "data-frame-paragraph-count": string;
  "data-frame-v-anchor"?: string;
  "data-frame-v-space-px"?: string;
  "data-frame-wrap"?: string;
  "data-frame-x-align"?: string;
  "data-frame-x-px"?: string;
  "data-frame-y-align"?: string;
  "data-frame-y-px"?: string;
}

type RenderableTabStop =
  | NonNullable<DocxRenderParagraphStyle["tabStops"]>[number]
  | Extract<DocxRenderInline, { type: "tab" }>;

function booleanString(value: boolean | undefined): string | undefined {
  return value === undefined ? undefined : String(value);
}

function styleChainString(values: string[] | undefined): string | undefined {
  return values?.length ? values.join(" ") : undefined;
}

function firstPositionalInlineTab(
  inlines: DocxRenderInline[] | undefined
): RenderableTabStop | undefined {
  return inlines?.find(
    (inline) =>
      inline.type === "tab" &&
      inline.positional === true &&
      (inline.alignment === "center" ||
        inline.alignment === "left" ||
        inline.alignment === "right")
  ) as RenderableTabStop | undefined;
}

function firstPositionedTabStop(
  style: DocxRenderParagraphStyle,
  inlines?: DocxRenderInline[]
): RenderableTabStop | undefined {
  return (
    style.tabStops?.find(
      (tabStop) =>
        (tabStop.alignment === "center" ||
          tabStop.alignment === "decimal" ||
          tabStop.alignment === "left" ||
          tabStop.alignment === "right") &&
        tabStop.positionPx !== undefined
    ) ?? firstPositionalInlineTab(inlines)
  );
}

export function tabLeaderDataValue(
  leader: string | undefined
): string | undefined {
  switch (leader?.trim()) {
    case "dot":
    case "heavy":
    case "hyphen":
    case "middleDot":
    case "underscore":
      return leader.trim();
    case "none":
    default:
      return undefined;
  }
}

function listMarkerPaddingRight(
  suffix: string | undefined
): CSSProperties["paddingRight"] {
  switch (suffix?.trim()) {
    case "nothing":
      return 0;
    case "tab":
      return "1.4em";
    case "space":
      return "0.35em";
    default:
      return undefined;
  }
}

function listMarkerTextAlign(
  justification: string | undefined
): CSSProperties["textAlign"] {
  switch (justification?.trim()) {
    case "center":
      return "center";
    case "left":
      return "left";
    case "right":
      return "right";
    default:
      return undefined;
  }
}

export function listMarkerProps(marker: DocxRenderListMarker): ListMarkerProps {
  return {
    "data-numbering-color": marker.numberingColor,
    "data-numbering-format": marker.numberingFormat,
    "data-numbering-font-family": marker.numberingFontFamily,
    "data-numbering-font-size-px":
      marker.numberingFontSizePx === undefined
        ? undefined
        : String(marker.numberingFontSizePx),
    "data-numbering-id": marker.numberingId,
    "data-numbering-is-bold": booleanString(marker.numberingIsBold),
    "data-numbering-is-italic": booleanString(marker.numberingIsItalic),
    "data-numbering-is-legal": marker.numberingIsLegal,
    "data-numbering-justification": marker.numberingJustification,
    "data-numbering-label": marker.numberingLabel,
    "data-numbering-position-px":
      marker.numberingBaselineShiftPx === undefined
        ? undefined
        : String(marker.numberingBaselineShiftPx),
    "data-numbering-level": marker.numberingLevel,
    "data-numbering-start": marker.numberingStart,
    "data-numbering-suffix": marker.numberingSuffix,
    "data-numbering-text": marker.numberingText,
    "data-numbering-value": marker.numberingValue,
    style: {
      boxSizing: "border-box",
      color: marker.numberingColor,
      fontFamily: marker.numberingFontFamily,
      fontSize:
        marker.numberingFontSizePx === undefined
          ? undefined
          : `${marker.numberingFontSizePx}px`,
      fontStyle: marker.numberingIsItalic ? "italic" : undefined,
      fontWeight: marker.numberingIsBold ? 700 : undefined,
      paddingRight: listMarkerPaddingRight(marker.numberingSuffix),
      position: marker.numberingBaselineShiftPx ? "relative" : undefined,
      textAlign: listMarkerTextAlign(marker.numberingJustification),
      top: marker.numberingBaselineShiftPx
        ? `${-marker.numberingBaselineShiftPx}px`
        : undefined,
      width: marker.markerWidthPx ? `${marker.markerWidthPx}px` : undefined
    }
  };
}

export function paragraphProps(block: DocxRenderParagraph): ParagraphProps {
  const frame = block.style.frame;
  return {
    "data-break-before": block.style.breakBefore,
    "data-frame-drop-cap": frame?.dropCap,
    "data-frame-float": frame?.float,
    "data-frame-h-anchor": frame?.hAnchor,
    "data-frame-h-rule": frame?.hRule,
    "data-frame-h-space-px":
      frame?.hSpacePx === undefined ? undefined : String(frame.hSpacePx),
    "data-frame-lines":
      frame?.lines === undefined ? undefined : String(frame.lines),
    "data-frame-v-anchor": frame?.vAnchor,
    "data-frame-v-space-px":
      frame?.vSpacePx === undefined ? undefined : String(frame.vSpacePx),
    "data-frame-wrap": frame?.wrap,
    "data-frame-x-align": frame?.xAlign,
    "data-frame-x-px": frame?.xPx === undefined ? undefined : String(frame.xPx),
    "data-frame-y-align": frame?.yAlign,
    "data-frame-y-px": frame?.yPx === undefined ? undefined : String(frame.yPx),
    "data-has-border-bottom": block.style.borderBottom ? "true" : undefined,
    "data-keep-lines": booleanString(block.style.avoidBreakInside),
    "data-keep-next": booleanString(block.style.keepWithNext),
    "data-outline-level":
      block.style.outlineLevel === undefined
        ? undefined
        : String(block.style.outlineLevel),
    "data-page-break-before": booleanString(block.style.pageBreakBefore),
    "data-source-node-path": block.source?.nodePath,
    "data-source-package-path": block.source?.packagePath,
    "data-style-chain": styleChainString(block.style.resolvedStyleChain),
    "data-style-id": block.style.styleId,
    "data-text-align": block.style.textAlign,
    "data-text-align-last": block.style.textAlignLast
  };
}

export function paragraphFrameProps(
  block: DocxRenderParagraphFrameBlock
): ParagraphFrameProps {
  const frame = block.frame;
  return {
    "data-frame-block": "true",
    "data-frame-float": frame.float,
    "data-frame-h-anchor": frame.hAnchor,
    "data-frame-h-rule": frame.hRule,
    "data-frame-h-space-px":
      frame.hSpacePx === undefined ? undefined : String(frame.hSpacePx),
    "data-frame-paragraph-count": String(block.blocks.length),
    "data-frame-v-anchor": frame.vAnchor,
    "data-frame-v-space-px":
      frame.vSpacePx === undefined ? undefined : String(frame.vSpacePx),
    "data-frame-wrap": frame.wrap,
    "data-frame-x-align": frame.xAlign,
    "data-frame-x-px": frame.xPx === undefined ? undefined : String(frame.xPx),
    "data-frame-y-align": frame.yAlign,
    "data-frame-y-px": frame.yPx === undefined ? undefined : String(frame.yPx)
  };
}

export function splitInlinesAtFirstTab(
  inlines: DocxRenderInline[]
): [DocxRenderInline[], DocxRenderInline[]] | undefined {
  const tabIndex = inlines.findIndex((inline) => inline.type === "tab");
  if (tabIndex < 0) {
    return undefined;
  }

  return [inlines.slice(0, tabIndex), inlines.slice(tabIndex + 1)];
}

export function splitInlinesAtTabs(
  inlines: DocxRenderInline[]
): DocxRenderInline[][] {
  const segments: DocxRenderInline[][] = [[]];

  for (const inline of inlines) {
    if (inline.type === "tab") {
      segments.push([]);
      continue;
    }
    segments[segments.length - 1]!.push(inline);
  }

  return segments;
}

export function splitInlinesAtDecimal(
  inlines: DocxRenderInline[],
  decimalSeparator = "."
): [DocxRenderInline[], DocxRenderInline[]] {
  const beforeDecimal: DocxRenderInline[] = [];
  const fromDecimal: DocxRenderInline[] = [];
  let foundDecimal = false;

  for (const inline of inlines) {
    if (foundDecimal || inline.type !== "text") {
      (foundDecimal ? fromDecimal : beforeDecimal).push(inline);
      continue;
    }

    const decimalIndex = inline.text.indexOf(decimalSeparator);
    if (decimalIndex < 0) {
      beforeDecimal.push(inline);
      continue;
    }

    foundDecimal = true;
    const prefix = inline.text.slice(0, decimalIndex);
    const suffix = inline.text.slice(decimalIndex);
    if (prefix) {
      beforeDecimal.push({ ...inline, text: prefix });
    }
    if (suffix) {
      fromDecimal.push({ ...inline, text: suffix });
    }
  }

  return [beforeDecimal, fromDecimal];
}

export function tabStopContentPositionPx(
  style: DocxRenderParagraphStyle,
  inlines?: DocxRenderInline[]
): number | undefined {
  const tabStop = firstPositionedTabStop(style, inlines);
  if (
    tabStop &&
    "type" in tabStop &&
    tabStop.type === "tab" &&
    tabStop.positional
  ) {
    return undefined;
  }
  if (
    !tabStop ||
    !("positionPx" in tabStop) ||
    tabStop.positionPx === undefined
  ) {
    return undefined;
  }

  return Math.max(0, tabStop.positionPx - (style.paddingLeftPx ?? 0));
}

export function tabbedParagraphContentStyle(
  style: DocxRenderParagraphStyle,
  inlines?: DocxRenderInline[]
): CSSProperties | undefined {
  const tabStop = firstPositionedTabStop(style, inlines);
  if (!tabStop) {
    return undefined;
  }

  if ("type" in tabStop && tabStop.type === "tab" && tabStop.positional) {
    return tabStop.alignment === "right"
      ? {
          display: "flex",
          maxWidth: "100%",
          width: "100%"
        }
      : undefined;
  }

  const contentPositionPx = tabStopContentPositionPx(style, inlines);
  if (contentPositionPx === undefined) {
    return undefined;
  }

  if (tabStop.alignment === "left") {
    return {
      display: "grid",
      gridTemplateColumns: `${contentPositionPx}px max-content`,
      maxWidth: "100%"
    };
  }

  if (tabStop.alignment === "center") {
    return {
      display: "grid",
      gridTemplateColumns: `${contentPositionPx}px max-content`,
      maxWidth: "100%"
    };
  }

  if (tabStop.alignment === "decimal") {
    return {
      display: "grid",
      gridTemplateColumns: `${contentPositionPx}px max-content`,
      maxWidth: "100%"
    };
  }

  return {
    display: "flex",
    maxWidth: "100%",
    width: `${contentPositionPx}px`
  };
}

function multiLeftTabStops(
  style: DocxRenderParagraphStyle,
  tabCount: number
): NonNullable<DocxRenderParagraphStyle["tabStops"]> | undefined {
  const tabStops = style.tabStops
    ?.filter(
      (tabStop) =>
        tabStop.alignment === "left" && tabStop.positionPx !== undefined
    )
    .slice(0, tabCount);
  return tabStops?.length === tabCount ? tabStops : undefined;
}

export function multiLeftTabbedParagraphContentStyle(
  style: DocxRenderParagraphStyle,
  inlines: DocxRenderInline[]
): CSSProperties | undefined {
  const tabCount = inlines.filter((inline) => inline.type === "tab").length;
  if (tabCount < 2) {
    return undefined;
  }

  const tabStops = multiLeftTabStops(style, tabCount);
  if (!tabStops) {
    return undefined;
  }

  let previousPositionPx = 0;
  const columns = tabStops.map((tabStop) => {
    const positionPx = Math.max(
      0,
      (tabStop.positionPx ?? 0) - (style.paddingLeftPx ?? 0)
    );
    const widthPx = Math.max(0, positionPx - previousPositionPx);
    previousPositionPx = positionPx;
    return `${widthPx}px`;
  });

  return {
    display: "grid",
    gridTemplateColumns: [...columns, "auto"].join(" "),
    maxWidth: "100%"
  };
}

export function tabLeadingSegmentStyle(
  style: DocxRenderParagraphStyle,
  inlines?: DocxRenderInline[]
): CSSProperties | undefined {
  const tabStop = firstPositionedTabStop(style, inlines);
  if (tabStop?.alignment !== "left") {
    return undefined;
  }

  if (style.textAlign === "center") {
    return {
      justifyContent: "center"
    };
  }

  if (style.textAlign === "right") {
    return {
      justifyContent: "flex-end"
    };
  }

  return undefined;
}

export function paragraphContentStyle(
  style: DocxRenderParagraphStyle,
  hasList: boolean,
  tabbedStyle: CSSProperties | undefined
): CSSProperties | undefined {
  if (!hasList || style.textAlign !== "justify") {
    return tabbedStyle;
  }

  return {
    ...tabbedStyle,
    textAlign: "left"
  };
}

type TextScaleMode = "measured" | "nativeFlow";

export function inlinesHaveScaledText(inlines: DocxRenderInline[]): boolean {
  return inlines.some((inline) => {
    if (inline.type === "text") {
      return (
        inline.style.fontScaleX !== undefined &&
        Number.isFinite(inline.style.fontScaleX) &&
        inline.style.fontScaleX > 0 &&
        Math.abs(inline.style.fontScaleX - 1) > 0.001
      );
    }
    if (inline.type === "hyperlink") {
      return inlinesHaveScaledText(inline.children);
    }
    return false;
  });
}

export function inlinesHaveJustifiableSpace(
  inlines: DocxRenderInline[]
): boolean {
  return inlines.some((inline) => {
    if (inline.type === "text") {
      return /\s/u.test(inline.text);
    }
    if (inline.type === "hyperlink") {
      return inlinesHaveJustifiableSpace(inline.children);
    }
    return false;
  });
}

export function paragraphTextScaleMode(
  block: DocxRenderParagraph,
  hasTabbedInlines: boolean
): TextScaleMode {
  if (block.style.textAlign !== "justify" || block.list || hasTabbedInlines) {
    return "measured";
  }

  if (
    !inlinesHaveScaledText(block.inlines) ||
    inlinesHaveJustifiableSpace(block.inlines)
  ) {
    return "nativeFlow";
  }

  return "measured";
}

export function renderInlines(
  inlines: DocxRenderInline[],
  context: DocxRenderContext | undefined,
  textScaleMode: TextScaleMode = "measured"
) {
  if (inlines.length === 0) {
    return <span aria-hidden>{"\u200b"}</span>;
  }

  return inlines.map((inline) => (
    <DocxInlineRenderer
      inline={inline}
      context={context}
      key={keyForInline(inline)}
      textScaleMode={textScaleMode}
    />
  ));
}

export function paragraphFallbackFontSizePx(
  inlines: DocxRenderInline[]
): number | undefined {
  const sizes = inlines.flatMap((inline) => {
    if (inline.type === "text" && inline.style.fontSizePx !== undefined) {
      return [inline.style.fontSizePx];
    }
    if (inline.type === "hyperlink") {
      return paragraphFallbackFontSizePx(inline.children) ?? [];
    }
    return [];
  });

  return sizes.length ? Math.max(...sizes) : undefined;
}

export function DocxParagraphRenderer({
  block,
  context
}: DocxParagraphRendererProps) {
  const multiLeftTabbedContentStyle = multiLeftTabbedParagraphContentStyle(
    block.style,
    block.inlines
  );
  const multiLeftTabbedInlines = multiLeftTabbedContentStyle
    ? splitInlinesAtTabs(block.inlines)
    : undefined;
  const tabStop = multiLeftTabbedInlines
    ? undefined
    : firstPositionedTabStop(block.style, block.inlines);
  const tabbedInlines =
    !multiLeftTabbedInlines && tabStop
      ? splitInlinesAtFirstTab(block.inlines)
      : undefined;
  const hasTabbedInlines = Boolean(multiLeftTabbedInlines ?? tabbedInlines);
  const textScaleMode = paragraphTextScaleMode(block, hasTabbedInlines);
  const contentStyle = paragraphContentStyle(
    block.style,
    Boolean(block.list),
    multiLeftTabbedContentStyle ??
      (tabbedInlines
        ? tabbedParagraphContentStyle(block.style, block.inlines)
        : undefined)
  );

  return (
    <p
      className={
        block.list
          ? "tsh-docx-paragraph tsh-docx-paragraph-list"
          : "tsh-docx-paragraph"
      }
      style={paragraphStyle(
        block.style,
        paragraphFallbackFontSizePx(block.inlines)
      )}
      {...paragraphProps(block)}
    >
      {block.list ? (
        <span className="tsh-docx-list-marker" {...listMarkerProps(block.list)}>
          {block.list.label}
        </span>
      ) : null}
      <span
        className={
          tabbedInlines
            ? "tsh-docx-paragraph-content tsh-docx-paragraph-content-tabs"
            : "tsh-docx-paragraph-content"
        }
        data-tab-align={tabbedInlines ? tabStop?.alignment : undefined}
        data-tab-leader={
          tabbedInlines ? tabLeaderDataValue(tabStop?.leader) : undefined
        }
        style={contentStyle}
      >
        {multiLeftTabbedInlines ? (
          multiLeftTabbedInlines.map((segment) => (
            <span
              className="tsh-docx-tab-multi-segment"
              key={`tab-segment-${segment.map(keyForInline).join("|") || "empty"}`}
            >
              {renderInlines(segment, context)}
            </span>
          ))
        ) : tabbedInlines && tabStop?.alignment === "decimal" ? (
          (() => {
            const [decimalPrefixInlines, decimalSuffixInlines] =
              splitInlinesAtDecimal(tabbedInlines[1]);
            return (
              <>
                <span className="tsh-docx-tab-decimal-before">
                  <span className="tsh-docx-tab-segment-before">
                    {renderInlines(tabbedInlines[0], context)}
                  </span>
                  <span aria-hidden className="tsh-docx-tab-leader" />
                  <span className="tsh-docx-tab-decimal-prefix">
                    {renderInlines(decimalPrefixInlines, context)}
                  </span>
                </span>
                <span className="tsh-docx-tab-decimal-suffix">
                  {renderInlines(decimalSuffixInlines, context)}
                </span>
              </>
            );
          })()
        ) : tabbedInlines ? (
          <>
            <span
              className="tsh-docx-tab-leading-segment"
              style={tabLeadingSegmentStyle(block.style, block.inlines)}
            >
              <span className="tsh-docx-tab-segment-before">
                {renderInlines(tabbedInlines[0], context)}
              </span>
              <span aria-hidden className="tsh-docx-tab-leader" />
            </span>
            <span className="tsh-docx-tab-segment-after">
              {renderInlines(tabbedInlines[1], context)}
            </span>
          </>
        ) : (
          renderInlines(block.inlines, context, textScaleMode)
        )}
      </span>
    </p>
  );
}

export function DocxParagraphFrameRenderer({
  block,
  context
}: DocxParagraphFrameRendererProps) {
  return (
    <div
      className="tsh-docx-paragraph-frame"
      style={paragraphFrameStyle(block.frame)}
      {...paragraphFrameProps(block)}
    >
      {block.blocks.map((paragraph) => (
        <DocxParagraphRenderer
          block={paragraph}
          context={context}
          key={paragraph.id}
        />
      ))}
    </div>
  );
}
