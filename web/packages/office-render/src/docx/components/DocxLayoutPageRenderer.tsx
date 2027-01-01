import type { CSSProperties } from "react";
import type { DocxLayoutPage } from "../layout/model";
import type {
  DocxRenderFlowBlock,
  DocxRenderPage,
  DocxRenderParagraph,
  DocxRenderSectionStyle,
  DocxRenderStory
} from "../model";
import {
  pageBorderFrameStyle,
  pageStyle,
  sectionStyle,
  storyStyle
} from "../styles/to-css";
import { DocxBlockRenderer } from "./DocxBlockRenderer";
import { DocxFloatingLayerRenderer } from "./DocxFloatingLayerRenderer";
import { DocxReferenceAreaRenderer } from "./DocxReferenceAreaRenderer";
import type { DocxRenderContext } from "./render-context";
import { keyForBlock } from "./render-keys";

interface DocxLayoutPageRendererProps {
  gutterAtTop?: string;
  mirrorMargins?: string;
  page: DocxLayoutPage;
  pageCount?: number;
}

interface PageProps {
  "data-page-gutter-px"?: string;
}

interface SectionFragmentProps {
  "data-column-count"?: string;
  "data-column-definition-count"?: string;
  "data-columns-equal-width"?: string;
  "data-columns-separator"?: string;
  "data-doc-grid-char-space"?: string;
  "data-doc-grid-line-pitch"?: string;
  "data-doc-grid-type"?: string;
  "data-line-number-count-by"?: string;
  "data-line-number-distance"?: string;
  "data-line-number-restart"?: string;
  "data-line-number-start"?: string;
  "data-page-border-bottom-frame"?: string;
  "data-page-border-bottom-shadow"?: string;
  "data-page-border-bottom-space"?: string;
  "data-page-border-bottom-theme-color"?: string;
  "data-page-border-bottom-theme-shade"?: string;
  "data-page-border-bottom-theme-tint"?: string;
  "data-page-border-display"?: string;
  "data-page-border-left-frame"?: string;
  "data-page-border-left-shadow"?: string;
  "data-page-border-left-space"?: string;
  "data-page-border-left-theme-color"?: string;
  "data-page-border-left-theme-shade"?: string;
  "data-page-border-left-theme-tint"?: string;
  "data-page-border-offset-from"?: string;
  "data-page-border-right-frame"?: string;
  "data-page-border-right-shadow"?: string;
  "data-page-border-right-space"?: string;
  "data-page-border-right-theme-color"?: string;
  "data-page-border-right-theme-shade"?: string;
  "data-page-border-right-theme-tint"?: string;
  "data-page-border-top-frame"?: string;
  "data-page-border-top-shadow"?: string;
  "data-page-border-top-space"?: string;
  "data-page-border-top-theme-color"?: string;
  "data-page-border-top-theme-shade"?: string;
  "data-page-border-top-theme-tint"?: string;
  "data-page-border-z-order"?: string;
  "data-page-number-chapter-separator"?: string;
  "data-page-number-chapter-style"?: string;
  "data-page-number-format"?: string;
  "data-page-number-start"?: string;
  "data-paper-source-first"?: string;
  "data-paper-source-other"?: string;
  "data-section-break-after"?: string;
  "data-section-bidi"?: string;
  "data-section-form-protection"?: string;
  "data-section-rtl-gutter"?: string;
  "data-section-type"?: string;
}

function numericString(value: number | undefined): string | undefined {
  return value === undefined ? undefined : String(value);
}

function hasColumnBreakBefore(block: DocxRenderFlowBlock): boolean {
  if (block.type === "paragraph") {
    return block.style.breakBefore === "column";
  }
  return (
    block.type === "paragraphFrame" &&
    block.blocks[0]?.style.breakBefore === "column"
  );
}

export function hasExplicitColumnBreaks(
  blocks: DocxRenderFlowBlock[]
): boolean {
  return blocks.some(hasColumnBreakBefore);
}

function withoutParagraphColumnBreakBefore(
  block: DocxRenderParagraph
): DocxRenderParagraph {
  const style = { ...block.style };
  delete style.breakBefore;
  return { ...block, style };
}

function withoutColumnBreakBefore(
  block: DocxRenderFlowBlock
): DocxRenderFlowBlock {
  if (block.type === "paragraph") {
    return withoutParagraphColumnBreakBefore(block);
  }
  if (
    block.type === "paragraphFrame" &&
    block.blocks[0]?.style.breakBefore === "column"
  ) {
    return {
      ...block,
      blocks: [
        withoutParagraphColumnBreakBefore(block.blocks[0]),
        ...block.blocks.slice(1)
      ]
    };
  }
  return block;
}

export function splitBlocksByExplicitColumnBreaks(
  blocks: DocxRenderFlowBlock[]
): DocxRenderFlowBlock[][] {
  const columns: DocxRenderFlowBlock[][] = [[]];

  for (const block of blocks) {
    if (hasColumnBreakBefore(block)) {
      if (columns[columns.length - 1]!.length > 0) {
        columns.push([]);
      }
      columns[columns.length - 1]!.push(withoutColumnBreakBefore(block));
      continue;
    }

    columns[columns.length - 1]!.push(block);
  }

  return columns.filter((column) => column.length > 0);
}

function explicitColumnTrackParts(
  style: DocxRenderSectionStyle,
  columnCount: number
): string[] | undefined {
  const definitions = style.columnDefinitions?.slice(0, columnCount);
  if (
    !definitions?.length ||
    definitions.length < columnCount ||
    definitions.some((definition) => definition.widthPx === undefined)
  ) {
    return undefined;
  }

  return definitions.flatMap((definition, index) => {
    const width = `${definition.widthPx}px`;
    if (index === definitions.length - 1) {
      return [width];
    }
    return [width, `${definition.spacePx ?? style.columnGapPx ?? 0}px`];
  });
}

export function explicitColumnGridStyle(
  style: DocxRenderSectionStyle,
  columnCount: number
): CSSProperties {
  const trackParts = explicitColumnTrackParts(style, columnCount);
  return {
    columnGap: trackParts ? undefined : sectionStyle(style).columnGap,
    display: "grid",
    gridTemplateColumns:
      trackParts?.join(" ") ?? `repeat(${columnCount}, minmax(0, 1fr))`,
    position:
      booleanFlag(style.columnsSeparator) && columnCount > 1
        ? "relative"
        : undefined
  };
}

export function explicitColumnStyle(
  style: DocxRenderSectionStyle,
  columnIndex: number,
  columnCount: number
): CSSProperties {
  return {
    gridColumn: explicitColumnTrackParts(style, columnCount)
      ? String(columnIndex * 2 + 1)
      : undefined,
    minWidth: 0
  };
}

function booleanFlag(value: string | undefined): boolean {
  return (
    value !== undefined && !["0", "false", "none", "off"].includes(value.trim())
  );
}

export function explicitColumnSeparatorStyle(
  style: DocxRenderSectionStyle,
  separatorIndex: number,
  columnCount: number
): CSSProperties {
  if (!booleanFlag(style.columnsSeparator) || columnCount < 2) {
    return { display: "none" };
  }

  const trackParts = explicitColumnTrackParts(style, columnCount);
  if (trackParts) {
    return {
      alignSelf: "stretch",
      borderLeft: "1px solid currentColor",
      gridColumn: String(separatorIndex * 2 + 2),
      gridRow: "1 / -1",
      justifySelf: "center",
      pointerEvents: "none"
    };
  }

  const gapPx = style.columnGapPx ?? 48;
  return {
    borderLeft: "1px solid currentColor",
    bottom: 0,
    left: `calc((100% - ${(columnCount - 1) * gapPx}px) * ${(separatorIndex + 1) / columnCount} + ${gapPx * (separatorIndex + 0.5)}px)`,
    pointerEvents: "none",
    position: "absolute",
    top: 0
  };
}

function explicitColumnSectionStyle(
  style: DocxRenderSectionStyle
): CSSProperties {
  const {
    columnCount: _columnCount,
    columnGap: _columnGap,
    columnRule: _columnRule,
    ...contentStyle
  } = sectionStyle(style);
  return contentStyle;
}

export function pageProps(page: DocxRenderPage): PageProps {
  return {
    "data-page-gutter-px": numericString(page.gutterPx)
  };
}

export function sectionFragmentProps(
  style: DocxRenderSectionStyle | undefined
): SectionFragmentProps {
  return {
    "data-column-count": numericString(style?.columnCount),
    "data-column-definition-count": style?.columnDefinitions?.length
      ? String(style.columnDefinitions.length)
      : undefined,
    "data-columns-equal-width": style?.columnsEqualWidth,
    "data-columns-separator": style?.columnsSeparator,
    "data-doc-grid-char-space": style?.docGridCharSpace,
    "data-doc-grid-line-pitch": style?.docGridLinePitch,
    "data-doc-grid-type": style?.docGridType,
    "data-line-number-count-by": style?.lineNumberCountBy,
    "data-line-number-distance": style?.lineNumberDistance,
    "data-line-number-restart": style?.lineNumberRestart,
    "data-line-number-start": style?.lineNumberStart,
    "data-page-border-bottom-frame": style?.pageBorderBottomFrame,
    "data-page-border-bottom-shadow": style?.pageBorderBottomShadow,
    "data-page-border-bottom-space": style?.pageBorderBottomSpace,
    "data-page-border-bottom-theme-color": style?.pageBorderBottomThemeColor,
    "data-page-border-bottom-theme-shade": style?.pageBorderBottomThemeShade,
    "data-page-border-bottom-theme-tint": style?.pageBorderBottomThemeTint,
    "data-page-border-display": style?.pageBorderDisplay,
    "data-page-border-left-frame": style?.pageBorderLeftFrame,
    "data-page-border-left-shadow": style?.pageBorderLeftShadow,
    "data-page-border-left-space": style?.pageBorderLeftSpace,
    "data-page-border-left-theme-color": style?.pageBorderLeftThemeColor,
    "data-page-border-left-theme-shade": style?.pageBorderLeftThemeShade,
    "data-page-border-left-theme-tint": style?.pageBorderLeftThemeTint,
    "data-page-border-offset-from": style?.pageBorderOffsetFrom,
    "data-page-border-right-frame": style?.pageBorderRightFrame,
    "data-page-border-right-shadow": style?.pageBorderRightShadow,
    "data-page-border-right-space": style?.pageBorderRightSpace,
    "data-page-border-right-theme-color": style?.pageBorderRightThemeColor,
    "data-page-border-right-theme-shade": style?.pageBorderRightThemeShade,
    "data-page-border-right-theme-tint": style?.pageBorderRightThemeTint,
    "data-page-border-top-frame": style?.pageBorderTopFrame,
    "data-page-border-top-shadow": style?.pageBorderTopShadow,
    "data-page-border-top-space": style?.pageBorderTopSpace,
    "data-page-border-top-theme-color": style?.pageBorderTopThemeColor,
    "data-page-border-top-theme-shade": style?.pageBorderTopThemeShade,
    "data-page-border-top-theme-tint": style?.pageBorderTopThemeTint,
    "data-page-border-z-order": style?.pageBorderZOrder,
    "data-page-number-chapter-separator": style?.pageNumberChapterSeparator,
    "data-page-number-chapter-style": style?.pageNumberChapterStyle,
    "data-page-number-format": style?.pageNumberFormat,
    "data-page-number-start": style?.pageNumberStart,
    "data-paper-source-first": style?.paperSourceFirst,
    "data-paper-source-other": style?.paperSourceOther,
    "data-section-break-after": style?.breakAfter,
    "data-section-bidi": style?.sectionBidi,
    "data-section-form-protection": style?.sectionFormProtection,
    "data-section-rtl-gutter": style?.sectionRtlGutter,
    "data-section-type": style?.sectionType
  };
}

function DocxExplicitColumnContent({
  blocks,
  context,
  style
}: {
  blocks: DocxRenderFlowBlock[];
  context: DocxRenderContext;
  style: DocxRenderSectionStyle;
}) {
  const columns = splitBlocksByExplicitColumnBreaks(blocks);
  const columnCount = Math.max(
    style.columnCount ?? columns.length,
    columns.length
  );

  return (
    <div
      className="tsh-docx-explicit-column-grid"
      style={explicitColumnGridStyle(style, columnCount)}
    >
      {columns.map((columnBlocks, columnIndex) => (
        <div
          className="tsh-docx-explicit-column"
          key={`column-${columnBlocks.map(keyForBlock).join("|") || "empty"}`}
          style={explicitColumnStyle(style, columnIndex, columnCount)}
        >
          {columnBlocks.map((block) => (
            <DocxBlockRenderer
              block={block}
              context={context}
              key={keyForBlock(block)}
            />
          ))}
        </div>
      ))}
      {booleanFlag(style.columnsSeparator)
        ? Array.from(
            { length: Math.max(0, columnCount - 1) },
            (_, separatorIndex) => separatorIndex + 1
          ).map((separatorNumber) => (
            <div
              aria-hidden="true"
              className="tsh-docx-explicit-column-separator"
              key={`separator-${separatorNumber}-of-${columnCount}`}
              style={explicitColumnSeparatorStyle(
                style,
                separatorNumber - 1,
                columnCount
              )}
            />
          ))
        : undefined}
    </div>
  );
}

function contextForPage(
  page: DocxLayoutPage,
  pageCount: number | undefined,
  sectionStyle: DocxRenderSectionStyle | undefined,
  gutterAtTop: string | undefined,
  mirrorMargins: string | undefined
): DocxRenderContext {
  return {
    gutterAtTop,
    mirrorMargins,
    pageCount,
    pageIndexInDocument: page.pageIndexInDocument,
    pageIndexInSection: page.pageIndexInSection,
    pageNumberFormat: sectionStyle?.pageNumberFormat,
    pageNumberStart: sectionStyle?.pageNumberStart,
    sectionPageCount: page.sectionPageCount
  };
}

function DocxStoryRenderer({
  context,
  page,
  story
}: {
  context: DocxRenderContext;
  page: DocxLayoutPage;
  story: DocxRenderStory;
}) {
  return (
    <div
      className={
        story.type === "header"
          ? "tsh-docx-story tsh-docx-header"
          : "tsh-docx-story tsh-docx-footer"
      }
      style={storyStyle(page.page, story.type, page.sectionStyle, context)}
    >
      {story.blocks.map((block) => (
        <DocxBlockRenderer
          block={block}
          context={context}
          key={keyForBlock(block)}
        />
      ))}
    </div>
  );
}

function DocxPageBorderRenderer({
  context,
  page
}: {
  context: DocxRenderContext;
  page: DocxLayoutPage;
}) {
  const style = pageBorderFrameStyle(page.page, page.sectionStyle, context);
  if (!style) {
    return null;
  }

  return (
    <div aria-hidden="true" className="tsh-docx-page-border" style={style} />
  );
}

export function DocxLayoutPageRenderer({
  gutterAtTop,
  mirrorMargins,
  page,
  pageCount
}: DocxLayoutPageRendererProps) {
  const context = contextForPage(
    page,
    pageCount,
    page.sectionStyle,
    gutterAtTop,
    mirrorMargins
  );

  return (
    <section
      className="tsh-docx-page tsh-docx-layout-page"
      style={pageStyle(page.page, page.sectionStyle, context)}
      {...pageProps(page.page)}
    >
      <DocxFloatingLayerRenderer page={page} placement="behind" />
      <DocxPageBorderRenderer context={context} page={page} />
      {page.header ? (
        <DocxStoryRenderer context={context} page={page} story={page.header} />
      ) : null}
      {page.fragments.map((fragment) => {
        const fragmentSectionStyle = fragment.sectionStyle ?? page.sectionStyle;
        const fragmentContext = contextForPage(
          page,
          pageCount,
          fragmentSectionStyle,
          gutterAtTop,
          mirrorMargins
        );
        const useExplicitColumns =
          (fragmentSectionStyle.columnCount ?? 1) > 1 &&
          hasExplicitColumnBreaks(fragment.blocks);
        return (
          <div
            className="tsh-docx-section-content"
            key={fragment.id}
            style={
              useExplicitColumns
                ? explicitColumnSectionStyle(fragmentSectionStyle)
                : sectionStyle(fragmentSectionStyle)
            }
            {...sectionFragmentProps(fragmentSectionStyle)}
          >
            {useExplicitColumns ? (
              <DocxExplicitColumnContent
                blocks={fragment.blocks}
                context={fragmentContext}
                style={fragmentSectionStyle}
              />
            ) : (
              fragment.blocks.map((block) => (
                <DocxBlockRenderer
                  block={block}
                  context={fragmentContext}
                  key={keyForBlock(block)}
                />
              ))
            )}
          </div>
        );
      })}
      <DocxReferenceAreaRenderer
        comments={page.comments}
        context={context}
        notes={page.notes}
      />
      {page.footer ? (
        <DocxStoryRenderer context={context} page={page} story={page.footer} />
      ) : null}
      <DocxFloatingLayerRenderer page={page} placement="front" />
    </section>
  );
}
