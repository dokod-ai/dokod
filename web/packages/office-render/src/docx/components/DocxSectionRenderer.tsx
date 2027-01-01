import type {
  DocxRenderFlowBlock,
  DocxRenderSection,
  DocxRenderStory
} from "../model";
import {
  pageBorderFrameStyle,
  pageStyle,
  sectionStyle,
  storyStyle
} from "../styles/to-css";
import {
  altChunkProps,
  contentControlBlockProps,
  customXmlBlockProps
} from "./block-metadata";
import {
  DocxParagraphFrameRenderer,
  DocxParagraphRenderer
} from "./DocxParagraphRenderer";
import { DocxTableRenderer } from "./DocxTableRenderer";
import type { DocxRenderContext } from "./render-context";
import { keyForBlock } from "./render-keys";

interface DocxSectionRendererProps {
  block: DocxRenderSection;
}

function contextForSection(block: DocxRenderSection): DocxRenderContext {
  return {
    pageIndexInDocument: block.storyPolicy?.pageIndexInDocument,
    pageIndexInSection: block.storyPolicy?.pageIndexInSection,
    pageNumberFormat: block.style.pageNumberFormat,
    pageNumberStart: block.style.pageNumberStart
  };
}

function DocxFlowBlockRenderer({
  block,
  context
}: {
  block: DocxRenderFlowBlock;
  context?: DocxRenderContext;
}) {
  switch (block.type) {
    case "altChunk":
      return (
        <div className="tsh-docx-alt-chunk" {...altChunkProps(block)}>
          {block.resolvedTarget ??
            block.target ??
            block.relationshipId ??
            "altChunk"}
        </div>
      );
    case "contentControl":
      return (
        <div
          className="tsh-docx-content-control-block"
          {...contentControlBlockProps(block)}
        >
          {block.blocks.map((childBlock) => (
            <DocxFlowBlockRenderer
              block={childBlock}
              context={context}
              key={keyForBlock(childBlock)}
            />
          ))}
        </div>
      );
    case "customXml":
      return (
        <div
          className="tsh-docx-custom-xml-block"
          {...customXmlBlockProps(block)}
        >
          {block.blocks.map((childBlock) => (
            <DocxFlowBlockRenderer
              block={childBlock}
              context={context}
              key={keyForBlock(childBlock)}
            />
          ))}
        </div>
      );
    case "paragraph":
      return <DocxParagraphRenderer block={block} context={context} />;
    case "paragraphFrame":
      return <DocxParagraphFrameRenderer block={block} context={context} />;
    case "table":
      return <DocxTableRenderer block={block} context={context} />;
  }
}

function DocxStoryRenderer({
  block,
  context,
  story
}: {
  block: DocxRenderSection;
  context?: DocxRenderContext;
  story: DocxRenderStory;
}) {
  return (
    <div
      className={
        story.type === "header"
          ? "tsh-docx-story tsh-docx-header"
          : "tsh-docx-story tsh-docx-footer"
      }
      style={storyStyle(block.page, story.type, block.style, context)}
    >
      {story.blocks.map((childBlock) => (
        <DocxFlowBlockRenderer
          block={childBlock}
          context={context}
          key={keyForBlock(childBlock)}
        />
      ))}
    </div>
  );
}

function DocxPageBorderRenderer({
  block,
  context
}: {
  block: DocxRenderSection;
  context?: DocxRenderContext;
}) {
  const style = pageBorderFrameStyle(block.page, block.style, context);
  if (!style) {
    return null;
  }

  return (
    <div aria-hidden="true" className="tsh-docx-page-border" style={style} />
  );
}

export function DocxSectionRenderer({ block }: DocxSectionRendererProps) {
  const context = contextForSection(block);

  return (
    <section
      className="tsh-docx-page tsh-docx-section"
      style={pageStyle(block.page, block.style, context)}
    >
      <DocxPageBorderRenderer block={block} context={context} />
      {block.header ? (
        <DocxStoryRenderer
          block={block}
          context={context}
          story={block.header}
        />
      ) : null}
      <div
        className="tsh-docx-section-content"
        style={sectionStyle(block.style)}
      >
        {block.blocks.map((childBlock) => (
          <DocxFlowBlockRenderer
            block={childBlock}
            context={context}
            key={keyForBlock(childBlock)}
          />
        ))}
      </div>
      {block.footer ? (
        <DocxStoryRenderer
          block={block}
          context={context}
          story={block.footer}
        />
      ) : null}
    </section>
  );
}
