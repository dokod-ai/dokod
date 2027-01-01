import type { ImagePreview } from "../resources/image-preview.js";

interface DriveItemBase {
  id: string;
  parentId: string;
  name: string;
  size: string;
  contentType: string;
  previewable: boolean;
  version: string;
  state: "active" | "trashed";
  trashedRootId: string;
  modifiedAt: string;
  createdAt: string;
  path: string;
}
export type DriveFolder = DriveItemBase & {
  readonly kind: "folder";
  readonly contentSourceType: "";
  size: "0";
  contentType: "";
  previewable: false;
};
export type DriveResourceFile = DriveItemBase & {
  readonly kind: "file";
  readonly contentSourceType: "resource";
};
export type DriveLinkFile = DriveItemBase & {
  readonly kind: "file";
  readonly contentSourceType: "link";
  size: "0";
  contentType: "";
  previewable: false;
};
export type DriveFile = DriveResourceFile | DriveLinkFile;
export type DriveItem = DriveFolder | DriveFile;
export interface DriveSort {
  order: "name" | "modified_at" | "created_at" | "size";
  direction: "asc" | "desc";
}
export interface DrivePage {
  items: DriveItem[];
  nextCursor: string;
}
export interface DriveSpace {
  id: string;
  used: string;
  quota: string;
}

export type DriveCreateInput = {
  parentId: string;
  name: string;
} & (
  | { kind: "folder" }
  | { kind: "file"; contentSourceType: "resource"; resourceId: string }
  | { kind: "file"; contentSourceType: "link"; url: string }
);
export interface DriveSearchOptions {
  query?: string;
  kind?: "file" | "folder";
  contentSourceType?: "resource" | "link";
  sort?: DriveSort;
  pageSize?: number;
  cursor?: string;
}
export interface DriveClient {
  preview(itemId: string, signal: AbortSignal): Promise<DrivePreviewSource>;
  previewResource(itemId: string, ref: DrivePreviewResourceReference, signal: AbortSignal): Promise<DrivePreviewSource>;
  space(signal: AbortSignal): Promise<DriveSpace>;
  item(id: string, signal: AbortSignal): Promise<DriveItem>;
  children(
    id: string,
    cursor: string,
    signal: AbortSignal,
    sort?: DriveSort,
  ): Promise<DrivePage>;
  search(options: DriveSearchOptions, signal: AbortSignal): Promise<DrivePage>;
  trash(cursor: string, signal: AbortSignal): Promise<DrivePage>;
  saveWorkspaceFile(computerId: string, path: string, signal: AbortSignal): Promise<DriveItem>;
  saveInboxAsset(itemId: string, assetId: string, signal: AbortSignal): Promise<DriveItem>;
  saveAttachment(attachmentId: string, signal: AbortSignal): Promise<{ item: DriveItem; renamed: boolean }>;
  create(
    input: DriveCreateInput,
    signal: AbortSignal,
  ): Promise<DriveItem>;
  commitResource(id: string, resourceId: string, signal: AbortSignal): Promise<DriveItem>;
  commitLink(id: string, url: string, signal: AbortSignal): Promise<DriveItem>;
  mutate(
    id: string,
    action: "rename" | "move" | "copy" | "trash" | "restore" | "delete",
    input: { name?: string; parentId?: string },
    signal: AbortSignal,
  ): Promise<DriveItem | null>;
  content(
    item: DriveFile,
    inline: boolean,
    signal: AbortSignal,
  ): Promise<{
    url: string;
    expiresAt: string;
    preview?: ImagePreview;
    width?: number;
    height?: number;
    durationMs?: number;
  }>;
}

export interface DrivePreviewSource {
  itemId: string;
  driveId: string;
  parentId: string;
  revisionId: string;
  version: string;
  contextVersion: string;
  name: string;
  path: string;
  contentType: string;
  size: string;
  url: string;
  expiresAt: string;
  accessMode: "read" | "download_only";
  preview?: ImagePreview;
  width?: number;
  height?: number;
  durationMs?: number;
}
export interface DrivePreviewResourceReference {
  sourceRevisionId: string;
  sourceContextVersion: string;
  baseItemId: string;
  baseRevisionId: string;
  baseContextVersion: string;
  reference: string;
}
