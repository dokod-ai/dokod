import type { DocxRenderBlock } from "../model";
import {
  altChunkProps,
  contentControlBlockProps,
  customXmlBlockProps
} from "./block-metadata";
import {
  DocxParagraphFrameRenderer,
  DocxParagraphRenderer
} from "./DocxParagraphRenderer";
import { DocxSectionRenderer } from "./DocxSectionRenderer";
import { DocxTableRenderer } from "./DocxTableRenderer";
import type { DocxRenderContext } from "./render-context";
import { keyForBlock } from "./render-keys";

interface DocxBlockRendererProps {
  block: DocxRenderBlock;
  context?: DocxRenderContext;
}

export function DocxBlockRenderer({ block, context }: DocxBlockRendererProps) {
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
            <DocxBlockRenderer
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
            <DocxBlockRenderer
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
    case "section":
      return <DocxSectionRenderer block={block} />;
    case "table":
      return <DocxTableRenderer block={block} context={context} />;
    default:
      return null;
  }
}
