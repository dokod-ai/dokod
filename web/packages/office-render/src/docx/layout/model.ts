import type {
  DocxRenderComment,
  DocxRenderFloatingObject,
  DocxRenderFlowBlock,
  DocxRenderNote,
  DocxRenderPage,
  DocxRenderPageReason,
  DocxRenderSectionStoryPolicy,
  DocxRenderSectionStoryReference,
  DocxRenderSectionStyle,
  DocxRenderStory
} from "../model";

export interface DocxLayoutDocument {
  comments?: DocxRenderComment[];
  kind: "docx-layout-document";
  notes?: DocxRenderNote[];
  pages: DocxLayoutPage[];
  title?: string;
}

export interface DocxLayoutPage {
  comments: DocxRenderComment[];
  effectiveStoryReferences: DocxRenderSectionStoryReference[];
  floatingObjects: DocxRenderFloatingObject[];
  fragments: DocxLayoutFragment[];
  footer?: DocxRenderStory;
  header?: DocxRenderStory;
  id: string;
  page: DocxRenderPage;
  pageIndexInDocument?: number;
  pageIndexInSection?: number;
  pageReason: DocxRenderPageReason;
  sectionStyle: DocxRenderSectionStyle;
  sectionPageCount?: number;
  notes: DocxRenderNote[];
  source: "document-flow" | "section";
  storyPolicy?: DocxRenderSectionStoryPolicy;
  storyReferences: DocxRenderSectionStoryReference[];
}

export interface DocxLayoutFragment {
  blocks: DocxRenderFlowBlock[];
  id: string;
  sectionStyle?: DocxRenderSectionStyle;
  type: "content";
}
