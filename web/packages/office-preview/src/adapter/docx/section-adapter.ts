import type {
  DocxRenderBlock,
  DocxRenderPageReason,
  DocxRenderSection,
  DocxRenderSectionStoryPolicy,
  DocxRenderSectionStoryReference,
  DocxRenderSectionStyle,
  DocxRenderStory
} from "@dokod/office-render/docx/model";
import { adaptDocxBlocks, type DocxBlockAdapterContext } from "./block-adapter";
import { collectFloatingObjects } from "./floating-object-adapter";
import { isOoxmlPageBreak, isParagraph } from "./guards";
import { hasSectionSetup } from "./section-setup";
import type {
  OoxmlDocxBlock,
  OoxmlDocxInline,
  OoxmlDocxParagraph,
  OoxmlDocxSettingsSummary
} from "./ooxml-docx-types";
import { adaptDocxPage, adaptDocxPageFromParagraph } from "./page-adapter";
import type { DocxRenderStorySet } from "./story-adapter";
import { numberFromString, truthyOoxml, twipsToPx } from "./units";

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

function inlineVisibleText(inline: OoxmlDocxInline): string {
  if (!inline || typeof inline !== "object") {
    return "";
  }

  const record = inline as Record<string, unknown>;
  if (Array.isArray(record.inlines)) {
    return (record.inlines as OoxmlDocxInline[])
      .map(inlineVisibleText)
      .join("");
  }

  return [
    record.text,
    record.baseText,
    record.fieldDisplayText,
    record.fieldResult
  ]
    .filter((value): value is string => typeof value === "string")
    .join("");
}

function paragraphVisibleText(paragraph: OoxmlDocxParagraph): string {
  return (paragraph.inlines ?? []).map(inlineVisibleText).join("").trim();
}

function isSectionMarker(block: OoxmlDocxBlock): block is OoxmlDocxParagraph {
  return (
    isParagraph(block) && hasSectionSetup(block) && !paragraphVisibleText(block)
  );
}

function hasExplicitParagraphLayout(paragraph: OoxmlDocxParagraph): boolean {
  return Boolean(
    paragraph.effectiveParagraphMarkSize ||
    paragraph.effectiveContextualSpacing ||
    paragraph.effectiveSpacingAfter ||
    paragraph.effectiveSpacingAfterAutospacing ||
    paragraph.effectiveSpacingBefore ||
    paragraph.effectiveSpacingBeforeAutospacing ||
    paragraph.effectiveSpacingLine ||
    paragraph.effectiveSpacingLineRule ||
    paragraph.contextualSpacing ||
    paragraph.spacingAfterAutospacing ||
    paragraph.spacingBeforeAutospacing
  );
}

function shouldPreserveContinuousSectionMarkerParagraph(
  paragraph: OoxmlDocxParagraph
): boolean {
  return (
    paragraph.sectionType === "continuous" &&
    hasExplicitParagraphLayout(paragraph)
  );
}

const WORD_DEFAULT_COLUMN_SPACE_TWIPS = 720;
const WORD_DEFAULT_SECTION_TYPE = "nextPage";
const WORD_DEFAULT_COMPATIBILITY_MODE = 12;

function sectionColumnCount(paragraph: OoxmlDocxParagraph | undefined): number {
  return Math.max(1, Math.round(numberFromString(paragraph?.columns) ?? 1));
}

function compatibilityModeNumber(
  settings: OoxmlDocxSettingsSummary | undefined
): number {
  return (
    numberFromString(settings?.compatibilityMode) ??
    WORD_DEFAULT_COMPATIBILITY_MODE
  );
}

function effectiveSectionType(
  paragraph: OoxmlDocxParagraph | undefined,
  settings: OoxmlDocxSettingsSummary | undefined,
  previousColumnCount: number | undefined
): string {
  const rawType =
    optionalText(paragraph?.sectionType) ?? WORD_DEFAULT_SECTION_TYPE;
  if (rawType !== "nextColumn") {
    return rawType;
  }

  const columnCount = sectionColumnCount(paragraph);
  if (
    compatibilityModeNumber(settings) > 14 ||
    previousColumnCount === undefined ||
    columnCount < 2 ||
    columnCount !== previousColumnCount
  ) {
    return "nextPage";
  }

  return rawType;
}

function sectionBreakTargetParity(
  sectionType: string | undefined
): "even" | "odd" | undefined {
  switch (sectionType) {
    case "evenPage":
      return "even";
    case "oddPage":
      return "odd";
    default:
      return undefined;
  }
}

function isOneBasedPageParity(
  pageIndexZeroBased: number,
  parity: "even" | "odd"
): boolean {
  const pageNumber = pageIndexZeroBased + 1;
  return parity === "even" ? pageNumber % 2 === 0 : pageNumber % 2 === 1;
}

function blankPagesBeforeSection(
  sectionType: string | undefined,
  documentPageStartIndex: number
): number {
  const targetParity = sectionBreakTargetParity(sectionType);
  return targetParity &&
    !isOneBasedPageParity(documentPageStartIndex, targetParity)
    ? 1
    : 0;
}

function hasPageBreak(paragraph: OoxmlDocxParagraph): boolean {
  return Boolean(paragraph.inlines?.some(isOoxmlPageBreak));
}

function isPageBreakMarker(block: OoxmlDocxBlock): block is OoxmlDocxParagraph {
  return (
    isParagraph(block) && hasPageBreak(block) && !paragraphVisibleText(block)
  );
}

function startsPageBefore(
  block: OoxmlDocxBlock,
  context: DocxBlockAdapterContext
): block is OoxmlDocxParagraph {
  return (
    isParagraph(block) &&
    truthyOoxml(
      block.effectivePageBreakBefore ??
        block.pageBreakBefore ??
        context.defaultParagraphProperties?.pageBreakBefore
    ) === true
  );
}

function sectionStyleFromParagraph(
  paragraph: OoxmlDocxParagraph | undefined,
  sectionType: string
): DocxRenderSectionStyle {
  const columnCount = sectionColumnCount(paragraph);

  return {
    columnCount: columnCount > 1 ? columnCount : undefined,
    columnDefinitions: paragraph?.columnDefinitions?.length
      ? paragraph.columnDefinitions.map((column) => ({
          space: optionalText(column.space),
          spacePx: twipsToPx(column.space),
          width: optionalText(column.width),
          widthPx: twipsToPx(column.width)
        }))
      : undefined,
    columnGapPx:
      columnCount > 1
        ? twipsToPx(
            paragraph?.columnSpace ?? String(WORD_DEFAULT_COLUMN_SPACE_TWIPS)
          )
        : undefined,
    columnsEqualWidth: optionalText(paragraph?.columnsEqualWidth),
    columnsSeparator: optionalText(paragraph?.columnsSeparator),
    docGridCharSpace: optionalText(paragraph?.docGridCharSpace),
    docGridLinePitch: optionalText(paragraph?.docGridLinePitch),
    docGridType: optionalText(paragraph?.docGridType),
    lineNumberCountBy: optionalText(paragraph?.lineNumberCountBy),
    lineNumberDistance: optionalText(paragraph?.lineNumberDistance),
    lineNumberRestart: optionalText(paragraph?.lineNumberRestart),
    lineNumberStart: optionalText(paragraph?.lineNumberStart),
    pageBorderBottomColor: optionalText(paragraph?.pageBorderBottomColor),
    pageBorderBottomFrame: optionalText(paragraph?.pageBorderBottomFrame),
    pageBorderBottomShadow: optionalText(paragraph?.pageBorderBottomShadow),
    pageBorderBottomSize: optionalText(paragraph?.pageBorderBottomSize),
    pageBorderBottomSpace: optionalText(paragraph?.pageBorderBottomSpace),
    pageBorderBottomStyle: optionalText(paragraph?.pageBorderBottomStyle),
    pageBorderBottomThemeColor: optionalText(
      paragraph?.pageBorderBottomThemeColor
    ),
    pageBorderBottomThemeShade: optionalText(
      paragraph?.pageBorderBottomThemeShade
    ),
    pageBorderBottomThemeTint: optionalText(
      paragraph?.pageBorderBottomThemeTint
    ),
    pageBorderDisplay: optionalText(paragraph?.pageBorderDisplay),
    pageBorderLeftColor: optionalText(paragraph?.pageBorderLeftColor),
    pageBorderLeftFrame: optionalText(paragraph?.pageBorderLeftFrame),
    pageBorderLeftShadow: optionalText(paragraph?.pageBorderLeftShadow),
    pageBorderLeftSize: optionalText(paragraph?.pageBorderLeftSize),
    pageBorderLeftSpace: optionalText(paragraph?.pageBorderLeftSpace),
    pageBorderLeftStyle: optionalText(paragraph?.pageBorderLeftStyle),
    pageBorderLeftThemeColor: optionalText(paragraph?.pageBorderLeftThemeColor),
    pageBorderLeftThemeShade: optionalText(paragraph?.pageBorderLeftThemeShade),
    pageBorderLeftThemeTint: optionalText(paragraph?.pageBorderLeftThemeTint),
    pageBorderOffsetFrom: optionalText(paragraph?.pageBorderOffsetFrom),
    pageBorderRightColor: optionalText(paragraph?.pageBorderRightColor),
    pageBorderRightFrame: optionalText(paragraph?.pageBorderRightFrame),
    pageBorderRightShadow: optionalText(paragraph?.pageBorderRightShadow),
    pageBorderRightSize: optionalText(paragraph?.pageBorderRightSize),
    pageBorderRightSpace: optionalText(paragraph?.pageBorderRightSpace),
    pageBorderRightStyle: optionalText(paragraph?.pageBorderRightStyle),
    pageBorderRightThemeColor: optionalText(
      paragraph?.pageBorderRightThemeColor
    ),
    pageBorderRightThemeShade: optionalText(
      paragraph?.pageBorderRightThemeShade
    ),
    pageBorderRightThemeTint: optionalText(paragraph?.pageBorderRightThemeTint),
    pageBorderTopColor: optionalText(paragraph?.pageBorderTopColor),
    pageBorderTopFrame: optionalText(paragraph?.pageBorderTopFrame),
    pageBorderTopShadow: optionalText(paragraph?.pageBorderTopShadow),
    pageBorderTopSize: optionalText(paragraph?.pageBorderTopSize),
    pageBorderTopSpace: optionalText(paragraph?.pageBorderTopSpace),
    pageBorderTopStyle: optionalText(paragraph?.pageBorderTopStyle),
    pageBorderTopThemeColor: optionalText(paragraph?.pageBorderTopThemeColor),
    pageBorderTopThemeShade: optionalText(paragraph?.pageBorderTopThemeShade),
    pageBorderTopThemeTint: optionalText(paragraph?.pageBorderTopThemeTint),
    pageBorderZOrder: optionalText(paragraph?.pageBorderZOrder),
    pageNumberChapterSeparator: optionalText(
      paragraph?.pageNumberChapterSeparator
    ),
    pageNumberChapterStyle: optionalText(paragraph?.pageNumberChapterStyle),
    pageNumberFormat: optionalText(paragraph?.pageNumberFormat),
    pageNumberStart: optionalText(paragraph?.pageNumberStart),
    paperSourceFirst: optionalText(paragraph?.paperSourceFirst),
    paperSourceOther: optionalText(paragraph?.paperSourceOther),
    sectionBidi: optionalText(paragraph?.sectionBidi),
    sectionFormProtection: optionalText(paragraph?.sectionFormProtection),
    sectionRtlGutter: optionalText(paragraph?.sectionRtlGutter),
    sectionType,
    textDirection: optionalText(paragraph?.textDirection),
    verticalAlignment: optionalText(paragraph?.verticalAlignment)
  };
}

function storyReferencesFromParagraph(
  paragraph: OoxmlDocxParagraph | undefined
): DocxRenderSectionStoryReference[] | undefined {
  const references = paragraph?.sectionReferences
    ?.filter(
      (reference) =>
        reference.referenceKind || reference.relationshipId || reference.type
    )
    .map((reference): DocxRenderSectionStoryReference => {
      return {
        referenceKind: reference.referenceKind || "story",
        relationshipId: reference.relationshipId || undefined,
        source: reference.source,
        storyType: reference.type || undefined
      };
    });

  return references?.length ? references : undefined;
}

function storyReferenceKey(reference: DocxRenderSectionStoryReference): string {
  return `${reference.referenceKind}:${reference.storyType ?? ""}`;
}

function effectiveStoryReferencesForSection(
  inheritedReferences: DocxRenderSectionStoryReference[] | undefined,
  directReferences: DocxRenderSectionStoryReference[] | undefined,
  inheritedFromSectionIndex: number | undefined
): DocxRenderSectionStoryReference[] | undefined {
  const references = new Map<string, DocxRenderSectionStoryReference>();

  for (const reference of inheritedReferences ?? []) {
    references.set(storyReferenceKey(reference), {
      ...reference,
      inherited: true,
      inheritedFromSectionIndex:
        reference.inheritedFromSectionIndex ?? inheritedFromSectionIndex
    });
  }

  for (const reference of directReferences ?? []) {
    references.set(storyReferenceKey(reference), reference);
  }

  return references.size > 0 ? [...references.values()] : undefined;
}

function referencedStoryForKind(
  references: DocxRenderSectionStoryReference[] | undefined,
  kind: DocxRenderStory["type"],
  storyType: string | undefined,
  stories: DocxRenderStorySet
): DocxRenderStory | undefined {
  const kindReferences = references?.filter(
    (item) => item.referenceKind === kind
  );
  const reference = kindReferences?.find(
    (item) => item.storyType === storyType && item.relationshipId
  );
  if (!reference) {
    return kindReferences?.length ? undefined : stories[kind];
  }

  const relationshipId = reference.relationshipId;
  if (!relationshipId) {
    return undefined;
  }

  const story = stories.byRelationshipId.get(relationshipId);
  return story?.type === kind ? story : undefined;
}

function selectStoryTypeForPage(
  references: DocxRenderSectionStoryReference[] | undefined,
  kind: DocxRenderStory["type"],
  pageIndexInDocument: number,
  pageIndexInSection: number,
  titlePage: boolean | undefined,
  evenAndOddHeaders: boolean | undefined
): string | undefined {
  const kindReferences =
    references?.filter((reference) => reference.referenceKind === kind) ?? [];
  if (kindReferences.length === 0) {
    return undefined;
  }

  if (
    pageIndexInSection === 0 &&
    titlePage &&
    kindReferences.some((reference) => reference.storyType === "first")
  ) {
    return "first";
  }

  const pageNumber = pageIndexInDocument + 1;
  if (
    evenAndOddHeaders &&
    pageNumber % 2 === 0 &&
    kindReferences.some((reference) => reference.storyType === "even")
  ) {
    return "even";
  }

  if (pageIndexInSection === 0 && titlePage) {
    return undefined;
  }

  return kindReferences.some((reference) => reference.storyType === "default")
    ? "default"
    : undefined;
}

function storyPolicyFromParagraph(
  marker: OoxmlDocxParagraph | undefined,
  settings: OoxmlDocxSettingsSummary | undefined,
  references: DocxRenderSectionStoryReference[] | undefined,
  pageIndexInDocument: number,
  pageIndexInSection: number
): DocxRenderSectionStoryPolicy | undefined {
  if (!marker && !settings?.evenAndOddHeaders && !references?.length) {
    return undefined;
  }

  const titlePage = truthyOoxml(marker?.titlePage);
  const evenAndOddHeaders = truthyOoxml(settings?.evenAndOddHeaders);

  return {
    evenAndOddHeaders,
    pageIndexInDocument,
    pageIndexInSection,
    selectedFooterStoryType: selectStoryTypeForPage(
      references,
      "footer",
      pageIndexInDocument,
      pageIndexInSection,
      titlePage,
      evenAndOddHeaders
    ),
    selectedHeaderStoryType: selectStoryTypeForPage(
      references,
      "header",
      pageIndexInDocument,
      pageIndexInSection,
      titlePage,
      evenAndOddHeaders
    ),
    titlePage
  };
}

function optionalText(value: string | undefined): string | undefined {
  const text = value?.trim();
  return text ? text : undefined;
}

function renderBlocksForPage(
  sourceBlocks: OoxmlDocxBlock[],
  context: DocxBlockAdapterContext,
  sectionColumnCountValue: number
): Array<Exclude<DocxRenderBlock, DocxRenderSection>> {
  return adaptDocxBlocks(sourceBlocks, {
    ...context,
    currentSectionColumnCount: sectionColumnCountValue
  }).filter(
    (block): block is Exclude<DocxRenderBlock, DocxRenderSection> =>
      block.type !== "section"
  );
}

function wrapPage(
  sourceBlocks: OoxmlDocxBlock[],
  marker: OoxmlDocxParagraph | undefined,
  fallbackId: number | string,
  pageReason: DocxRenderPageReason,
  pageIndexInDocument: number,
  pageIndexInSection: number,
  context: DocxBlockAdapterContext,
  stories: DocxRenderStorySet,
  settings: OoxmlDocxSettingsSummary | undefined,
  storyReferences: DocxRenderSectionStoryReference[] | undefined,
  effectiveStoryReferences: DocxRenderSectionStoryReference[] | undefined,
  sectionType: string
): DocxRenderSection | null {
  const sectionColumnCountValue = sectionColumnCount(marker);
  const sectionBlocks = renderBlocksForPage(
    sourceBlocks,
    context,
    sectionColumnCountValue
  );
  if (sectionBlocks.length === 0) {
    return null;
  }
  const storyPolicy = storyPolicyFromParagraph(
    marker,
    settings,
    effectiveStoryReferences,
    pageIndexInDocument,
    pageIndexInSection
  );
  const footer = referencedStoryForKind(
    effectiveStoryReferences,
    "footer",
    storyPolicy?.selectedFooterStoryType,
    stories
  );
  const header = referencedStoryForKind(
    effectiveStoryReferences,
    "header",
    storyPolicy?.selectedHeaderStoryType,
    stories
  );
  const floatingObjects = [
    ...collectFloatingObjects(sourceBlocks, context),
    ...(header?.floatingObjects ?? []),
    ...(footer?.floatingObjects ?? [])
  ];

  return {
    blocks: sectionBlocks,
    effectiveStoryReferences,
    floatingObjects,
    footer,
    header,
    id: sourceId("sect", marker?.source, fallbackId),
    page: marker
      ? adaptDocxPageFromParagraph(marker, context.backgroundColor)
      : adaptDocxPage(sourceBlocks, context.backgroundColor),
    pageReason,
    storyPolicy,
    storyReferences,
    style: sectionStyleFromParagraph(marker, sectionType),
    type: "section"
  };
}

function wrapSectionPages(
  sourceBlocks: OoxmlDocxBlock[],
  marker: OoxmlDocxParagraph | undefined,
  fallbackIndex: number,
  sectionPageReason: DocxRenderPageReason,
  documentPageStartIndex: number,
  context: DocxBlockAdapterContext,
  stories: DocxRenderStorySet,
  settings: OoxmlDocxSettingsSummary | undefined,
  storyReferences: DocxRenderSectionStoryReference[] | undefined,
  effectiveStoryReferences: DocxRenderSectionStoryReference[] | undefined,
  sectionType: string
): DocxRenderSection[] {
  const pages: Array<{
    blocks: OoxmlDocxBlock[];
    reason: DocxRenderPageReason;
  }> = [];
  let currentPageBlocks: OoxmlDocxBlock[] = [];
  let currentPageReason = sectionPageReason;

  for (const block of sourceBlocks) {
    if (isPageBreakMarker(block)) {
      pages.push({ blocks: currentPageBlocks, reason: currentPageReason });
      currentPageBlocks = [];
      currentPageReason = "explicit-page-break";
      continue;
    }

    if (startsPageBefore(block, context) && currentPageBlocks.length > 0) {
      pages.push({ blocks: currentPageBlocks, reason: currentPageReason });
      currentPageBlocks = [];
      currentPageReason = "explicit-page-break";
    }

    currentPageBlocks.push(block);
  }
  pages.push({ blocks: currentPageBlocks, reason: currentPageReason });

  const sections: DocxRenderSection[] = [];
  pages.forEach((page, pageIndex) => {
    const section = wrapPage(
      page.blocks,
      marker,
      `${fallbackIndex}-${pageIndex}`,
      page.reason,
      documentPageStartIndex + sections.length,
      pageIndex,
      context,
      stories,
      settings,
      storyReferences,
      effectiveStoryReferences,
      sectionType
    );
    if (section) {
      sections.push(section);
    }
  });
  return sections;
}

export function adaptDocxRootBlocks(
  blocks: OoxmlDocxBlock[],
  context: DocxBlockAdapterContext,
  stories: DocxRenderStorySet = { byRelationshipId: new Map() },
  settings?: OoxmlDocxSettingsSummary
): DocxRenderBlock[] {
  const sections: DocxRenderSection[] = [];
  let currentSourceBlocks: OoxmlDocxBlock[] = [];
  let documentPageCount = 0;
  let inheritedStoryReferences: DocxRenderSectionStoryReference[] | undefined;
  let previousSectionColumnCount: number | undefined;
  let sourceSectionIndex = 0;

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (!block) {
      continue;
    }

    if (isSectionMarker(block)) {
      const sectionSourceBlocks =
        shouldPreserveContinuousSectionMarkerParagraph(block)
          ? [...currentSourceBlocks, block]
          : currentSourceBlocks;
      const storyReferences = storyReferencesFromParagraph(block);
      const effectiveStoryReferences = effectiveStoryReferencesForSection(
        inheritedStoryReferences,
        storyReferences,
        sourceSectionIndex > 0 ? sourceSectionIndex - 1 : undefined
      );
      const sectionType = effectiveSectionType(
        block,
        settings,
        previousSectionColumnCount
      );
      documentPageCount += blankPagesBeforeSection(
        sectionType,
        documentPageCount
      );
      const sectionPages = wrapSectionPages(
        sectionSourceBlocks,
        block,
        index,
        "section-break",
        documentPageCount,
        context,
        stories,
        settings,
        storyReferences,
        effectiveStoryReferences,
        sectionType
      );
      sections.push(...sectionPages);
      documentPageCount += sectionPages.length;
      inheritedStoryReferences = effectiveStoryReferences;
      previousSectionColumnCount = sectionColumnCount(block);
      sourceSectionIndex += 1;
      currentSourceBlocks = [];
      continue;
    }

    currentSourceBlocks.push(block);
  }

  const finalEffectiveStoryReferences = effectiveStoryReferencesForSection(
    inheritedStoryReferences,
    undefined,
    sourceSectionIndex > 0 ? sourceSectionIndex - 1 : undefined
  );
  const finalPages = wrapSectionPages(
    currentSourceBlocks,
    undefined,
    blocks.length,
    "document-flow",
    documentPageCount,
    context,
    stories,
    settings,
    undefined,
    finalEffectiveStoryReferences,
    effectiveSectionType(undefined, settings, previousSectionColumnCount)
  );
  sections.push(...finalPages);

  return sections;
}
