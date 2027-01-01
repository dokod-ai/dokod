import type {
  DocxRenderBlock,
  DocxRenderSection,
  DocxRenderStory
} from "@dokod/office-render/docx/model";
import { adaptDocxBlocks, type DocxBlockAdapterContext } from "./block-adapter";
import { collectFloatingObjects } from "./floating-object-adapter";
import type { OoxmlDocxStory } from "./ooxml-docx-types";

export interface DocxRenderStorySet {
  byRelationshipId: Map<string, DocxRenderStory>;
  footer?: DocxRenderStory;
  header?: DocxRenderStory;
}

function storyKind(
  type: string | undefined
): DocxRenderStory["type"] | undefined {
  if (type === "header" || type === "footer") {
    return type;
  }

  return undefined;
}

function storyBlocks(blocks: DocxRenderBlock[]): DocxRenderStory["blocks"] {
  return blocks.filter(
    (block): block is Exclude<DocxRenderBlock, DocxRenderSection> =>
      block.type !== "section"
  );
}

export function adaptDocxStories(
  stories: OoxmlDocxStory[] | undefined,
  context: DocxBlockAdapterContext
): DocxRenderStorySet {
  const storySet: DocxRenderStorySet = {
    byRelationshipId: new Map()
  };

  for (const story of stories ?? []) {
    const type = storyKind(story.type);
    if (!type) {
      continue;
    }

    const blocks = storyBlocks(adaptDocxBlocks(story.blocks ?? [], context));
    if (blocks.length === 0) {
      continue;
    }

    const renderStory: DocxRenderStory = {
      blocks,
      floatingObjects: collectFloatingObjects(
        story.blocks ?? [],
        context,
        [],
        `${type}-float`
      ),
      partPath: story.partPath || undefined,
      relationshipId: story.relationshipId || undefined,
      source: story.source,
      type
    };

    if (!storySet[type]) {
      storySet[type] = renderStory;
    }
    if (renderStory.relationshipId) {
      storySet.byRelationshipId.set(renderStory.relationshipId, renderStory);
    }
  }

  return storySet;
}
