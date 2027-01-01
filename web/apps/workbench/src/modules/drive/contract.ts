import { createDecorator } from "@dokod/infra/di";
import type { PreparedFileViewerHtml, ResolvedFileViewerImage } from "@dokod/file-viewer/react";
import type { PreviewSource } from "./ports/preview";
import type { Snapshot } from "valtio";
import type { FileDownloadResult } from "../../shared/fileDownload";
import type { DriveItem, DrivePage, DriveResourceFile, DriveSort } from "./domain/models";
export type { DriveItem, DriveFile, DriveFolder, DriveLinkFile, DriveResourceFile, DriveSort } from "./domain/models";
export { isMediaResource, isPreviewImageResource } from "./domain/models";
export {
  driveItemAskAssistantPrompt,
  driveItemMentionHref,
  driveItemMentionMarkdown,
  parseDriveItemMention,
} from "./domain/mentions";
export {
  resolveDriveFileIconKey,
  type DriveFileIconKey,
} from "./domain/fileIcon";
export interface DirectoryView extends DrivePage {
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  error: string;
  loaded: boolean;
}
export type DialogAction =
  "create" | "create-link" | "edit-link" | "rename" | "move" | "copy" | "delete";
export type RowAction =
  Exclude<DialogAction, "create" | "create-link"> | "trash" | "restore" | "download" | "open-link";
export interface DriveDialog {
  action: DialogAction;
  item: DriveItem | null;
  name: string;
  nameEdited: boolean;
  url: string;
  originalURL: string;
  loading: boolean;
  busy: boolean;
  error: string;
  destinationId: string;
  parentId: string;
  destinationItems: DriveItem[];
  destinationCursor: string;
  destinationLoading: boolean;
  destinationError: string;
  destinationPath: { id: string; name: string }[];
}
export type DriveDropEntry =
  | { kind: "file"; file: File }
  | { kind: "folder"; name: string; entries: readonly DriveDropEntry[] };

export type DriveNotice = {
  kind: "success" | "warning" | "error";
  message: string;
};

/** Items moved to the trash that one undo puts back. */
export interface DriveTrashUndo {
  id: number;
  name: string;
  count: number;
}

export interface DriveSnapshot {
  folderId: string;
  mode: "files" | "trash";
  directory: DirectoryView;
  searchActive: boolean;
  searchMatchesQuery: boolean;
  searchQuery: string;
  loadedSearchQuery: string;
  search: DirectoryView;
  breadcrumbs: { id: string; name: string }[];
  dialog: DriveDialog | null;
  notice: DriveNotice | null;
  trashUndo: DriveTrashUndo | null;
  restoredIds: string[];
  preparingDrop: boolean;
  dropError: string;
  preview: {
    item: DriveResourceFile;
    key: string;
    phase: "loading_source" | "preparing_resources" | "rendering" | "ready" | "error" | "unsupported";
    source: PreviewSource | null;
    htmlEndpoint: string;
    warnings: string[];
    loading: boolean;
    url: string;
    thumbnailUrl?: string;
    error: string;
  } | null;
  canAdd: boolean;
  canSort: boolean;
  sort: DriveSort;
  downloadingIds: Record<string, boolean>;
}
export interface IDriveService {
  readonly _serviceBrand: undefined;
  readonly store: Snapshot<DriveSnapshot>;
  activate(folderId: string, trash?: boolean): void;
  openFolder(id: string, trash?: boolean): void;
  takeNotice(): DriveNotice | null;
  uploadDrop(read: (signal: AbortSignal) => Promise<readonly DriveDropEntry[]>): Promise<void>;
  cancelPreparingDrop(): void;
  loadMore(): void;
  refresh(): void;
  setSort(order: DriveSort["order"], direction: DriveSort["direction"]): void;
  setSearchQuery(value: string): void;
  flushSearch(): void;
  clearSearch(): void;
  beginAction(action: DialogAction, item?: DriveItem): void;
  trash(item: DriveItem): void;
  restore(item: DriveItem): void;
  undoTrash(): Promise<void>;
  /** Ends the offer; `id` keeps a closing toast from ending a newer one. */
  dismissTrashUndo(id: number): void;
  closeDialog(): void;
  setName(value: string): void;
  setURL(value: string): void;
  reloadLink(): void;
  browseDestination(id: string): void;
  loadDestinationMore(): void;
  submit(): Promise<void>;
  openFile(item: DriveItem): void;
  prefetchRoot(trash: boolean): void;
  prefetchFolder?(item: DriveItem): void;
  prefetchFilePreview?(
    item: DriveItem,
    options?: { readonly priority?: "high" | "idle" | "intent" },
  ): void;
  retryPreview(): void;
  closePreview(): void;
  preparePreviewHtml(key: string, source: string, signal: AbortSignal): Promise<PreparedFileViewerHtml>;
  resolvePreviewImage(key: string, url: string, signal: AbortSignal): Promise<ResolvedFileViewerImage>;
  reportPreview(key: string, state: { ready?: boolean; error?: unknown }): void;
  download(item: DriveItem): void;
  actionsFor(item: DriveItem): readonly RowAction[];
}
export const IDriveService = createDecorator<IDriveService>("drive-service");
export type UploadPhase =
  | "queued"
  | "preparing"
  | "uploading"
  | "verifying"
  | "saving"
  | "completed"
  | "failed"
  | "canceled";
export interface UploadFolderSummary {
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  canceledFiles: number;
  totalFolders: number;
  createdFolders: number;
  failedFolders: number;
  currentFileName: string;
}
export interface UploadTask {
  id: string;
  kind: "file" | "folder";
  name: string;
  parentId: string;
  phase: UploadPhase;
  progress: number;
  error: string;
  folder?: UploadFolderSummary;
}
export interface UploadNotice {
  id: string;
  taskId: string;
  name: string;
  kind: "completed" | "failed";
  error: string;
}
export interface DriveUploadSnapshot {
  tasks: UploadTask[];
  open: boolean;
  notice: UploadNotice | null;
}
export interface IDriveUploads {
  readonly _serviceBrand: undefined;
  readonly store: Snapshot<DriveUploadSnapshot>;
  enqueue(files: readonly File[], parentId: string): void;
  enqueueDrop(entries: readonly DriveDropEntry[], parentId: string): void;
  retry(id: string): void;
  cancel(id: string): void;
  cancelAll(): void;
  dismiss(id: string): void;
  clearFinished(): void;
  setOpen(open: boolean): void;
  onCommitted(listener: (parentId: string) => void): () => void;
}
export const IDriveUploads = createDecorator<IDriveUploads>("drive-uploads");
export interface DriveViewerAttachmentResolver {
  readonly store?: {
    readonly items: Readonly<
      Record<
        string,
        | {
            readonly name?: string;
            readonly mimeType?: string;
            readonly sizeBytes?: string | number;
            readonly resourceId?: string;
          }
        | undefined
      >
    >;
  };
  peekContent(id: string): { url: string; previewUrl?: string; fileName: string; mimeType: string; resourceId?: string } | null;
  resolveDownload(id: string, signal: AbortSignal): Promise<{ url: string; fileName: string }>;
  resolveContent(
    id: string,
    signal: AbortSignal,
    options?: { forceRefresh?: boolean },
  ): Promise<{ url: string; previewUrl?: string; fileName: string; mimeType: string; resourceId?: string }>;
  /** Reads bytes directly from a local File when available so FileViewer never fetches blob: URLs. */
  readBuffer?(id: string, signal: AbortSignal): Promise<ArrayBuffer>;
}
export interface DriveViewerAttachmentInput {
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType?: string;
  readonly initialUrl?: string;
  readonly thumbnailUrl?: string;
  readonly resolver: DriveViewerAttachmentResolver;
  readonly canSaveToDrive?: boolean;
  readonly saveSource?: DriveSaveSource;
  /** Opens filled along its short side and scrollable instead of shrunk to fit. */
  readonly longImage?: boolean;
  /** Shows the file name over an image, for callers that do not show it themselves. */
  readonly showImageName?: boolean;
  /** Optional text passage to locate inside trusted non-HTML documents. */
  readonly locateText?: string;
  /** Optional heading/section hint to disambiguate duplicate passages. */
  readonly locateLocation?: string;
}
export type DriveSaveSource =
  | { kind: "attachment"; id: string }
  | { kind: "inbox"; itemId: string; assetId: string }
  | { kind: "workspace"; computerId: string; path: string; version: string }
  | { kind: "external"; url: string; name: string }
  | { kind: "file"; key: string; createFile: () => File | Promise<File> };

export interface IDriveSaves {
  readonly _serviceBrand: undefined;
  readonly store: Snapshot<Record<string, DriveAttachmentSaveState>>;
  /** Lets the files that went with a removed item be saved again. */
  forgetRemoved(removed: DriveItem): Promise<void>;
  save(input: DriveSaveSource): Promise<DriveItem | null>;
}
export const IDriveSaves = createDecorator<IDriveSaves>("drive-saves");

export function driveSaveKey(input: DriveSaveSource): string {
  switch (input.kind) {
    case "attachment": return input.id && !input.id.includes(":") ? "attachment:" + input.id : "";
    case "inbox": return JSON.stringify([input.kind, input.itemId, input.assetId]);
    case "workspace": return JSON.stringify([input.kind, input.computerId, input.path, input.version]);
    case "external": return "external:" + input.url;
    case "file": return "file:" + input.key;
  }
}

export interface DriveAttachmentSaveState {
  status: "saving" | "saved" | "error";
  item: DriveItem | null;
  error: string;
}
export interface DriveViewerAttachmentState {
  attachmentId: string;
  key: string;
  name: string;
  mimeType: string;
  sizeBytes: string;
  resourceId: string;
  url: string;
  buffer?: ArrayBuffer;
  thumbnailUrl?: string;
  htmlEndpoint: string;
  loading: boolean;
  error: string;
  canSaveToDrive: boolean;
  saveSource?: DriveSaveSource;
  longImage: boolean;
  showImageName: boolean;
}
export interface DriveViewerImageUrlInput {
  readonly external?: boolean;
  readonly url: string;
  readonly name: string;
  readonly longImage?: boolean;
  readonly showImageName?: boolean;
}
export interface DriveViewerImageUrlState {
  readonly external?: boolean;
  key: string;
  name: string;
  url: string;
  error: string;
  longImage?: boolean;
  showImageName?: boolean;
}
export interface DriveSidebarPreviewResult {
  readonly item: DriveItem;
  readonly url: string;
  readonly previewUrl?: string;
  readonly topPreviewUrl?: string;
  readonly revisionId?: string;
  readonly linkUrl: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: string;
  readonly width?: number;
  readonly height?: number;
  readonly durationMs?: number;
}
export type DriveViewerEntry =
  | { readonly kind: "item"; readonly itemId: string }
  | { readonly kind: "attachment"; readonly input: DriveViewerAttachmentInput }
  | { readonly kind: "imageUrl"; readonly input: DriveViewerImageUrlInput };
export interface DriveViewerGalleryContext {
  readonly entries: readonly DriveViewerEntry[];
  readonly index: number;
}
export interface DriveViewerSnapshot {
  open: boolean;
  itemId: string;
  loading: boolean;
  error: string;
  item: DriveItem | null;
  linkUrl: string;
  preview: DriveSnapshot["preview"];
  attachment: DriveViewerAttachmentState | null;
  imageUrl: DriveViewerImageUrlState | null;
  downloadingIds: Record<string, boolean>;
  notice: DriveNotice | null;
  galleryIndex: number;
  galleryTotal: number;
  locateText?: string;
  locateLocation?: string;
  locateRevision?: number;
}
export interface IDriveItemViewer {
  readonly _serviceBrand: undefined;
  readonly store: Snapshot<DriveViewerSnapshot>;
  openById(
    itemId: string,
    gallery?: DriveViewerGalleryContext,
    options?: { readonly locateText?: string; readonly locateLocation?: string },
  ): void;
  peekItemPreview?(itemId: string): DriveSidebarPreviewResult | null;
  resolveItemPreview(
    itemId: string,
    signal: AbortSignal,
    options?: { forceRefresh?: boolean },
  ): Promise<DriveSidebarPreviewResult>;
  prefetchItemPreview(
    itemId: string,
    options?: {
      readonly preloadContent?: boolean;
      readonly priority?: "high" | "idle" | "intent";
    },
  ): Promise<void>;
  openAttachment(input: DriveViewerAttachmentInput, gallery?: DriveViewerGalleryContext): void;
  openImageUrl(input: DriveViewerImageUrlInput, gallery?: DriveViewerGalleryContext): void;
  openGallery(entries: readonly DriveViewerEntry[], index: number): void;
  goPrevious(): void;
  goNext(): void;
  retry(): void;
  close(): void;
  takeNotice(): DriveNotice | null;
  /** Resolves once the download ended or the browser took it over; a failure is told by the viewer. */
  download(item: DriveItem): Promise<void>;
  downloadAttachment(): void;
  /** Null when nothing was downloaded: it is being downloaded already, or the page left. */
  downloadAttachmentInput(input: DriveViewerAttachmentInput): Promise<FileDownloadResult | null>;
  preparePreviewHtml(key: string, source: string, signal: AbortSignal): Promise<PreparedFileViewerHtml>;
  prepareAttachmentHtml(key: string, source: string, signal: AbortSignal): Promise<PreparedFileViewerHtml>;
  resolvePreviewImage(key: string, url: string, signal: AbortSignal): Promise<ResolvedFileViewerImage>;
  reportPreview(key: string, state: { ready?: boolean; error?: unknown }): void;
  reportAttachmentPreview(key: string, state: { ready?: boolean; error?: unknown }): void;
  reportImageUrlPreview(key: string, state: { ready?: boolean; error?: unknown }): void;
}
export const IDriveItemViewer = createDecorator<IDriveItemViewer>("drive-item-viewer");
export interface DriveItemSummaryEntry {
  status: "loading" | "ready" | "not-found" | "error";
  item: DriveItem | null;
  error: string;
  fetchedAt: number;
}
export interface DriveItemIconHint {
  id: string;
  name: string;
  kind: "file" | "folder";
  contentSourceType: "" | "resource" | "link";
  contentType: string;
}
export interface DriveItemSummaryCatalogSnapshot {
  entries: Record<string, DriveItemSummaryEntry>;
  hints: Record<string, DriveItemIconHint>;
}
export interface IDriveItemSummaryCatalog {
  readonly _serviceBrand: undefined;
  readonly store: Snapshot<DriveItemSummaryCatalogSnapshot>;
  ensure(id: string): void;
  upsert(item: DriveItem): void;
  seed(items: readonly DriveItemIconHint[]): void;
  notifyItemSaved(item: DriveItem): void;
  onItemSaved(listener: (item: DriveItem) => void): () => void;
  dispose(): void;
}
export const IDriveItemSummaryCatalog = createDecorator<IDriveItemSummaryCatalog>(
  "drive-item-summary-catalog",
);
export interface IDrivePreviewSourceCache {
  readonly _serviceBrand: undefined;
  peekEntry(itemId: string): {
    source: PreviewSource;
    savedAt: number;
    expiresAt: number;
    supported?: boolean;
    htmlEndpoint?: string;
  } | null;
  peek(itemId: string): PreviewSource | null;
  getOrLoad(
    itemId: string,
    loader: () => Promise<PreviewSource>,
    force?: boolean,
  ): Promise<PreviewSource>;
  dispose(): void;
}
export const IDrivePreviewSourceCache = createDecorator<IDrivePreviewSourceCache>(
  "drive-preview-source-cache",
);
