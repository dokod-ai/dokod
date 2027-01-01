import type {
  DocxRenderBlock,
  DocxRenderComment,
  DocxRenderDocument,
  DocxRenderFloatingObject,
  DocxRenderFlowBlock,
  DocxRenderInline,
  DocxRenderNote,
  DocxRenderPageReason,
  DocxRenderSection,
  DocxRenderSectionStyle,
  DocxRenderSourceRef
} from "../model";
import type { DocxLayoutDocument, DocxLayoutPage } from "./model";

interface SidecarLookup {
  commentsById: Map<string, DocxRenderComment>;
  notesById: Map<string, DocxRenderNote>;
}

function isFlowBlock(block: DocxRenderBlock): block is DocxRenderFlowBlock {
  return (
    block.type === "paragraph" ||
    block.type === "paragraphFrame" ||
    block.type === "table" ||
    block.type === "contentControl" ||
    block.type === "customXml" ||
    block.type === "altChunk"
  );
}

function addUnique<T>(items: T[], item: T): void {
  if (!items.includes(item)) {
    items.push(item);
  }
}

function samePageGeometry(
  left: DocxRenderDocument["page"],
  right: DocxRenderDocument["page"]
): boolean {
  return (
    left.widthPx === right.widthPx &&
    left.heightPx === right.heightPx &&
    left.marginTopPx === right.marginTopPx &&
    left.marginRightPx === right.marginRightPx &&
    left.marginBottomPx === right.marginBottomPx &&
    left.marginLeftPx === right.marginLeftPx &&
    left.gutterPx === right.gutterPx &&
    left.headerDistancePx === right.headerDistancePx &&
    left.footerDistancePx === right.footerDistancePx &&
    left.backgroundColor === right.backgroundColor
  );
}

const PAGE_LEVEL_SECTION_STYLE_KEYS: Array<keyof DocxRenderSectionStyle> = [
  "pageBorderBottomColor",
  "pageBorderBottomFrame",
  "pageBorderBottomShadow",
  "pageBorderBottomSize",
  "pageBorderBottomSpace",
  "pageBorderBottomStyle",
  "pageBorderBottomThemeColor",
  "pageBorderBottomThemeShade",
  "pageBorderBottomThemeTint",
  "pageBorderDisplay",
  "pageBorderLeftColor",
  "pageBorderLeftFrame",
  "pageBorderLeftShadow",
  "pageBorderLeftSize",
  "pageBorderLeftSpace",
  "pageBorderLeftStyle",
  "pageBorderLeftThemeColor",
  "pageBorderLeftThemeShade",
  "pageBorderLeftThemeTint",
  "pageBorderOffsetFrom",
  "pageBorderRightColor",
  "pageBorderRightFrame",
  "pageBorderRightShadow",
  "pageBorderRightSize",
  "pageBorderRightSpace",
  "pageBorderRightStyle",
  "pageBorderRightThemeColor",
  "pageBorderRightThemeShade",
  "pageBorderRightThemeTint",
  "pageBorderTopColor",
  "pageBorderTopFrame",
  "pageBorderTopShadow",
  "pageBorderTopSize",
  "pageBorderTopSpace",
  "pageBorderTopStyle",
  "pageBorderTopThemeColor",
  "pageBorderTopThemeShade",
  "pageBorderTopThemeTint",
  "pageBorderZOrder",
  "pageNumberChapterSeparator",
  "pageNumberChapterStyle",
  "pageNumberFormat",
  "pageNumberStart",
  "sectionRtlGutter",
  "verticalAlignment"
];

function samePageLevelSectionStyle(
  left: DocxRenderSectionStyle,
  right: DocxRenderSectionStyle
): boolean {
  return PAGE_LEVEL_SECTION_STYLE_KEYS.every((key) => left[key] === right[key]);
}

function collectSidecarsFromInlines(
  inlines: DocxRenderInline[],
  lookup: SidecarLookup,
  comments: DocxRenderComment[],
  notes: DocxRenderNote[]
): void {
  for (const inline of inlines) {
    if (
      inline.type === "commentMarker" &&
      inline.markerKind === "commentReference" &&
      inline.commentId
    ) {
      const comment = lookup.commentsById.get(inline.commentId);
      if (comment) {
        addUnique(comments, comment);
      }
      continue;
    }

    if (inline.type === "noteReference" && inline.noteId) {
      const note = lookup.notesById.get(inline.noteId);
      if (note) {
        addUnique(notes, note);
      }
      continue;
    }

    if (
      inline.type === "contentControl" ||
      inline.type === "customXml" ||
      inline.type === "hyperlink" ||
      inline.type === "revision"
    ) {
      collectSidecarsFromInlines(inline.children, lookup, comments, notes);
    }
  }
}

function collectSidecarsFromBlocks(
  blocks: DocxRenderBlock[],
  lookup: SidecarLookup
): { comments: DocxRenderComment[]; notes: DocxRenderNote[] } {
  const comments: DocxRenderComment[] = [];
  const notes: DocxRenderNote[] = [];

  const visitBlocks = (items: DocxRenderBlock[]) => {
    for (const block of items) {
      if (block.type === "paragraph") {
        collectSidecarsFromInlines(block.inlines, lookup, comments, notes);
        continue;
      }

      if (block.type === "paragraphFrame") {
        visitBlocks(block.blocks);
        continue;
      }

      if (block.type === "section") {
        visitBlocks(block.blocks);
        continue;
      }

      if (block.type === "contentControl" || block.type === "customXml") {
        visitBlocks(block.blocks);
        continue;
      }

      if (block.type === "altChunk") {
        continue;
      }

      for (const row of block.rows) {
        for (const cell of row.cells) {
          visitBlocks(cell.blocks);
        }
      }
    }
  };

  visitBlocks(blocks);

  return { comments, notes };
}

function sidecarLookup(document: DocxRenderDocument): SidecarLookup {
  return {
    commentsById: new Map(
      (document.comments ?? []).map((comment) => [comment.id, comment])
    ),
    notesById: new Map((document.notes ?? []).map((note) => [note.id, note]))
  };
}

function startsLayoutPage(block: DocxRenderFlowBlock): boolean {
  if (block.type === "paragraph") {
    return block.style.pageBreakBefore === true;
  }
  return (
    block.type === "paragraphFrame" &&
    block.blocks[0]?.style.pageBreakBefore === true
  );
}

function splitBlocksByPageBreakBefore(
  blocks: DocxRenderFlowBlock[],
  firstPageReason: DocxRenderPageReason
): Array<{ blocks: DocxRenderFlowBlock[]; pageReason: DocxRenderPageReason }> {
  const pages: Array<{
    blocks: DocxRenderFlowBlock[];
    pageReason: DocxRenderPageReason;
  }> = [];
  let currentBlocks: DocxRenderFlowBlock[] = [];
  let currentPageReason = firstPageReason;

  for (const block of blocks) {
    if (startsLayoutPage(block) && currentBlocks.length > 0) {
      pages.push({ blocks: currentBlocks, pageReason: currentPageReason });
      currentBlocks = [];
      currentPageReason = "explicit-page-break";
    }
    currentBlocks.push(block);
  }

  if (currentBlocks.length > 0) {
    pages.push({ blocks: currentBlocks, pageReason: currentPageReason });
  }

  return pages;
}

function sourcePathContains(
  parent: string | undefined,
  child: string | undefined
): boolean {
  if (!parent || !child) {
    return false;
  }
  if (parent === child) {
    return true;
  }
  if (!child.startsWith(parent)) {
    return false;
  }
  const nextCharacter = child[parent.length];
  return nextCharacter === "/" || nextCharacter === "[";
}

function sourceContains(
  blockSource: DocxRenderSourceRef | undefined,
  objectSource: DocxRenderSourceRef | undefined
): boolean {
  if (!blockSource || !objectSource) {
    return false;
  }
  if (
    blockSource.packagePath &&
    objectSource.packagePath &&
    blockSource.packagePath !== objectSource.packagePath
  ) {
    return false;
  }

  return sourcePathContains(blockSource.nodePath, objectSource.nodePath);
}

function blockContainsSource(
  block: DocxRenderFlowBlock,
  source: DocxRenderSourceRef | undefined
): boolean {
  if (sourceContains(block.source, source)) {
    return true;
  }

  if (
    block.type === "paragraphFrame" ||
    block.type === "contentControl" ||
    block.type === "customXml"
  ) {
    return block.blocks.some((childBlock) =>
      blockContainsSource(childBlock, source)
    );
  }

  if (block.type === "table") {
    return block.rows.some((row) =>
      row.cells.some((cell) =>
        cell.blocks.some(
          (childBlock) =>
            isFlowBlock(childBlock) && blockContainsSource(childBlock, source)
        )
      )
    );
  }

  return false;
}

function blocksContainSource(
  blocks: DocxRenderFlowBlock[],
  source: DocxRenderSourceRef | undefined
): boolean {
  return blocks.some((block) => blockContainsSource(block, source));
}

function floatingObjectsForBlocks(
  objects: DocxRenderFloatingObject[] | undefined,
  pageBlocks: DocxRenderFlowBlock[],
  sectionBlocks: DocxRenderFlowBlock[]
): DocxRenderFloatingObject[] {
  return (objects ?? []).filter((object) => {
    const source = object.metadata?.source;
    if (!source?.nodePath) {
      return true;
    }
    if (blocksContainSource(pageBlocks, source)) {
      return true;
    }

    return !blocksContainSource(sectionBlocks, source);
  });
}

function pageFromBlocks(
  id: string,
  page: DocxRenderDocument["page"],
  blocks: DocxRenderFlowBlock[],
  lookup: SidecarLookup,
  pageReason: DocxRenderPageReason = "document-flow"
): DocxLayoutPage {
  const sidecars = collectSidecarsFromBlocks(blocks, lookup);

  return {
    comments: sidecars.comments,
    effectiveStoryReferences: [],
    floatingObjects: [],
    fragments: [
      {
        blocks,
        id: `${id}-content`,
        sectionStyle: {},
        type: "content"
      }
    ],
    id,
    page,
    pageReason,
    sectionStyle: {},
    notes: sidecars.notes,
    source: "document-flow",
    storyReferences: []
  };
}

function pageFromSection(
  section: DocxRenderSection,
  blocks: DocxRenderFlowBlock[],
  sectionBlocks: DocxRenderFlowBlock[],
  lookup: SidecarLookup,
  pageReason: DocxRenderPageReason,
  pageIndex: number,
  sectionPageCount: number
): DocxLayoutPage {
  const sidecars = collectSidecarsFromBlocks(blocks, lookup);
  const id =
    pageIndex === 0 ? section.id : `${section.id}-page-${pageIndex + 1}`;

  return {
    comments: sidecars.comments,
    effectiveStoryReferences: section.effectiveStoryReferences ?? [],
    floatingObjects: floatingObjectsForBlocks(
      section.floatingObjects,
      blocks,
      sectionBlocks
    ),
    footer: section.footer,
    fragments: [
      {
        blocks,
        id: `${id}-content`,
        sectionStyle: section.style,
        type: "content"
      }
    ],
    header: section.header,
    id,
    page: section.page,
    pageIndexInSection: pageIndex,
    pageReason,
    sectionStyle: section.style,
    sectionPageCount,
    notes: sidecars.notes,
    source: "section",
    storyPolicy: section.storyPolicy,
    storyReferences: section.storyReferences ?? []
  };
}

function pagesFromSection(
  section: DocxRenderSection,
  lookup: SidecarLookup
): DocxLayoutPage[] {
  const pages = splitBlocksByPageBreakBefore(
    section.blocks,
    section.pageReason ?? "section-break"
  );
  return pages.map((page, pageIndex) =>
    pageFromSection(
      section,
      page.blocks,
      section.blocks,
      lookup,
      page.pageReason,
      pageIndex,
      pages.length
    )
  );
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

function blankParityPageFrom(
  template: DocxLayoutPage | undefined,
  section: DocxRenderSection
): DocxLayoutPage {
  return {
    comments: [],
    effectiveStoryReferences:
      template?.effectiveStoryReferences ??
      section.effectiveStoryReferences ??
      [],
    floatingObjects: [],
    footer: template?.footer,
    fragments: [
      {
        blocks: [],
        id: `${section.id}-blank-before-content`,
        sectionStyle: template?.sectionStyle ?? section.style,
        type: "content"
      }
    ],
    header: template?.header,
    id: `${section.id}-blank-before`,
    page: template?.page ?? section.page,
    pageIndexInSection:
      template?.pageIndexInSection === undefined
        ? undefined
        : template.pageIndexInSection + 1,
    pageReason: "section-break",
    sectionStyle: template?.sectionStyle ?? section.style,
    notes: [],
    source: "section",
    storyPolicy: template?.storyPolicy,
    storyReferences: template?.storyReferences ?? section.storyReferences ?? []
  };
}

function blankParityPageBeforeSection(
  section: DocxRenderSection,
  pages: DocxLayoutPage[]
): DocxLayoutPage | undefined {
  const targetParity = sectionBreakTargetParity(section.style.sectionType);
  if (!targetParity || isOneBasedPageParity(pages.length, targetParity)) {
    return undefined;
  }

  return blankParityPageFrom(pages[pages.length - 1], section);
}

function hasFlowBlockingTopAndBottomWrapObject(page: DocxLayoutPage): boolean {
  return page.floatingObjects.some(
    (object) =>
      object.position?.wrapType === "wrapTopAndBottom" &&
      object.position.behindDocument !== true
  );
}

function nearlyEquals(
  left: number | undefined,
  right: number,
  tolerance = 1
): boolean {
  return left !== undefined && Math.abs(left - right) <= tolerance;
}

function isPageBackgroundObject(
  object: DocxRenderFloatingObject,
  page: DocxRenderDocument["page"]
): boolean {
  return Boolean(
    object.position?.behindDocument &&
    object.position.wrapType === "wrapNone" &&
    object.position.horizontalRelative === "page" &&
    object.position.verticalRelative === "page" &&
    nearlyEquals(
      object.position.horizontalOffsetPx ?? object.position.simplePositionXPx,
      0
    ) &&
    nearlyEquals(
      object.position.verticalOffsetPx ?? object.position.simplePositionYPx,
      0
    ) &&
    object.widthPx !== undefined &&
    object.heightPx !== undefined &&
    object.widthPx >= page.widthPx * 0.95 &&
    object.heightPx >= page.heightPx * 0.95
  );
}

function continuousSectionPageBackgrounds(
  page: DocxLayoutPage
): DocxRenderFloatingObject[] {
  if (page.sectionStyle.sectionType !== "continuous") {
    return [];
  }

  return page.floatingObjects.filter((object) =>
    isPageBackgroundObject(object, page.page)
  );
}

function hasNonPageRelativeForegroundFloatingObject(
  page: DocxLayoutPage
): boolean {
  return page.floatingObjects.some(
    (object) =>
      !isPageBackgroundObject(object, page.page) &&
      (object.position?.horizontalRelative !== "page" ||
        object.position?.verticalRelative !== "page")
  );
}

function hasPageBackgroundObject(page: DocxLayoutPage): boolean {
  return page.floatingObjects.some((object) =>
    isPageBackgroundObject(object, page.page)
  );
}

function addContinuousSectionPageBackgrounds(
  previous: DocxLayoutPage,
  next: DocxLayoutPage
): void {
  if (
    previous.source !== "section" ||
    next.source !== "section" ||
    next.pageReason !== "section-break" ||
    !samePageGeometry(previous.page, next.page) ||
    !samePageLevelSectionStyle(previous.sectionStyle, next.sectionStyle) ||
    (hasPageBackgroundObject(previous) &&
      !hasFlowBlockingTopAndBottomWrapObject(previous))
  ) {
    return;
  }

  for (const object of continuousSectionPageBackgrounds(next)) {
    if (!previous.floatingObjects.includes(object)) {
      previous.floatingObjects.unshift(object);
    }
  }
}

function canMergeContinuousSection(
  previous: DocxLayoutPage | undefined,
  next: DocxLayoutPage
): boolean {
  return Boolean(
    previous &&
    previous.source === "section" &&
    next.source === "section" &&
    next.pageReason === "section-break" &&
    next.sectionStyle.sectionType === "continuous" &&
    samePageGeometry(previous.page, next.page) &&
    samePageLevelSectionStyle(previous.sectionStyle, next.sectionStyle) &&
    !hasFlowBlockingTopAndBottomWrapObject(previous) &&
    !(
      hasPageBackgroundObject(next) &&
      hasNonPageRelativeForegroundFloatingObject(next)
    ) &&
    previous.header === next.header &&
    previous.footer === next.footer
  );
}

function mergeContinuousSectionPage(
  target: DocxLayoutPage,
  next: DocxLayoutPage
): void {
  target.fragments.push(
    ...next.fragments.map((fragment) => ({
      ...fragment,
      id: `${target.id}-${fragment.id}`
    }))
  );
  for (const comment of next.comments) {
    addUnique(target.comments, comment);
  }
  for (const note of next.notes) {
    addUnique(target.notes, note);
  }
  target.floatingObjects.push(...next.floatingObjects);
  for (const reference of next.storyReferences) {
    addUnique(target.storyReferences, reference);
  }
  for (const reference of next.effectiveStoryReferences) {
    addUnique(target.effectiveStoryReferences, reference);
  }
}

export function createDocxLayout(
  document: DocxRenderDocument
): DocxLayoutDocument {
  const pages: DocxLayoutPage[] = [];
  let pendingBlocks: DocxRenderFlowBlock[] = [];
  const lookup = sidecarLookup(document);

  const flushPendingBlocks = () => {
    if (pendingBlocks.length === 0) {
      return;
    }
    for (const page of splitBlocksByPageBreakBefore(
      pendingBlocks,
      "document-flow"
    )) {
      pages.push(
        pageFromBlocks(
          `document-page-${pages.length + 1}`,
          document.page,
          page.blocks,
          lookup,
          page.pageReason
        )
      );
    }
    pendingBlocks = [];
  };

  for (const block of document.blocks) {
    if (isFlowBlock(block)) {
      pendingBlocks.push(block);
      continue;
    }
    flushPendingBlocks();
    const blankParityPage = blankParityPageBeforeSection(block, pages);
    if (blankParityPage) {
      pages.push(blankParityPage);
    }
    for (const sectionPage of pagesFromSection(block, lookup)) {
      const previousPage = pages[pages.length - 1];
      if (
        canMergeContinuousSection(previousPage, sectionPage) &&
        previousPage
      ) {
        mergeContinuousSectionPage(previousPage, sectionPage);
        continue;
      }
      if (previousPage) {
        addContinuousSectionPageBackgrounds(previousPage, sectionPage);
      }
      pages.push(sectionPage);
    }
  }

  flushPendingBlocks();

  pages.forEach((page, pageIndex) => {
    page.pageIndexInDocument = pageIndex;
  });

  return {
    comments: document.comments,
    kind: "docx-layout-document",
    notes: document.notes,
    pages,
    title: document.title
  };
}
