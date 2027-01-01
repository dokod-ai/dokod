export {
  WorkspaceFileViewer as FileViewer,
  preloadFileViewerRenderer,
} from "./WorkspaceFileViewer.tsx";
export {
  ImageFilePreview,
  type ImageFilePreviewHandle,
  type ImageFilePreviewMetrics,
  type ImageFilePreviewZoomControl,
} from "./ImageFilePreview.tsx";

export {
  WorkspaceMediaPlayer,
  type WorkspaceFileViewerMediaLabels,
  type WorkspaceMediaPlayerProps,
} from "./WorkspaceMediaPlayer.tsx";
export type {
  FileViewerDocumentMode,
  FileViewerResourceAdapter,
  PreparedFileViewerHtml,
} from "./WorkspaceFileViewer.tsx";
export type { WorkspaceFileViewerOfficeLabels } from "./workspaceOfficePageNavigator.ts";
export type { ResolvedFileViewerImage } from "./fileViewerImageResources.ts";
export {
  postHtmlPreviewLocate,
  postHtmlPreviewPointerUp,
  type HtmlPreviewHostRequest,
  type HtmlPreviewSelection,
} from "./htmlPreviewTransport.ts";
