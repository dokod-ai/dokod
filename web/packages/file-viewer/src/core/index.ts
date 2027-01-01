export * from "./fileViewerRegistry.ts";
export { isWorkspaceHtmlFile, isWorkspaceMarkdownFile } from "./workspaceHtmlFile.ts";
export {
  getActiveDocumentPictureInPictureWindow,
  getDocumentPictureInPictureApi,
  isDocumentPictureInPictureSupported,
  isElementInDocumentPictureInPicture,
  type DocumentPictureInPictureApi,
  type DocumentPictureInPictureEnterEvent,
  type DocumentPictureInPictureOptions,
} from "./documentPictureInPicture.ts";
export {
  attachHiddenMediaPauseGuard,
  isActivePictureInPicture,
  pauseMediaElementIfNotPictureInPicture,
  type PauseableMediaElementLike,
} from "./mediaVisibilityPause.ts";
export type { FileViewerPresentationEngine } from "./presentationEngine.ts";

export type { FileViewerContentEngine } from "./contentEngine.ts";
