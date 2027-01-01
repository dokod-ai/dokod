import type { DocxRenderPage } from "@dokod/office-render/docx/model";
import { fillFromOoxml } from "./color";
import type { OoxmlDocxBlock, OoxmlDocxParagraph } from "./ooxml-docx-types";
import { twipsToPx } from "./units";

const LETTER_WIDTH_PX = 816;
const LETTER_HEIGHT_PX = 1056;
const DEFAULT_MARGIN_PX = 72;
const DEFAULT_STORY_DISTANCE_PX = 48;

function isParagraphBlock(block: OoxmlDocxBlock): block is OoxmlDocxParagraph {
  return block.type === "paragraph";
}

function paragraphWithPageSetup(
  blocks: OoxmlDocxBlock[]
): OoxmlDocxParagraph | undefined {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (
      block &&
      isParagraphBlock(block) &&
      (block.pageWidth ||
        block.pageHeight ||
        block.marginLeft ||
        block.marginTop ||
        block.marginGutter)
    ) {
      return block;
    }
  }

  return undefined;
}

export function adaptDocxPageFromParagraph(
  pageSetup: OoxmlDocxParagraph | undefined,
  backgroundColor?: string
): DocxRenderPage {
  return {
    backgroundColor: fillFromOoxml(backgroundColor) ?? "#ffffff",
    footerDistancePx:
      twipsToPx(pageSetup?.marginFooter) ?? DEFAULT_STORY_DISTANCE_PX,
    gutterPx: twipsToPx(pageSetup?.marginGutter),
    headerDistancePx:
      twipsToPx(pageSetup?.marginHeader) ?? DEFAULT_STORY_DISTANCE_PX,
    heightPx: twipsToPx(pageSetup?.pageHeight) ?? LETTER_HEIGHT_PX,
    marginBottomPx: twipsToPx(pageSetup?.marginBottom) ?? DEFAULT_MARGIN_PX,
    marginLeftPx: twipsToPx(pageSetup?.marginLeft) ?? DEFAULT_MARGIN_PX,
    marginRightPx: twipsToPx(pageSetup?.marginRight) ?? DEFAULT_MARGIN_PX,
    marginTopPx: twipsToPx(pageSetup?.marginTop) ?? DEFAULT_MARGIN_PX,
    widthPx: twipsToPx(pageSetup?.pageWidth) ?? LETTER_WIDTH_PX
  };
}

export function adaptDocxPage(
  blocks: OoxmlDocxBlock[],
  backgroundColor?: string
): DocxRenderPage {
  return adaptDocxPageFromParagraph(paragraphWithPageSetup(blocks), backgroundColor);
}
