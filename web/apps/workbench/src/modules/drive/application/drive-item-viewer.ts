import { DokodClientError, DokodServerError, dokodRequestTimeoutMs } from "@dokod/sdk";
import { isWorkspaceHtmlFile } from "@dokod/file-viewer/core";
import type { PreparedFileViewerHtml, ResolvedFileViewerImage } from "@dokod/file-viewer/react";
import { proxy, ref } from "valtio/vanilla";
import type { Snapshot } from "valtio";
import { t } from "../../../i18n";
import { preloadChatImageUrl } from "../../../shared/chat/imagePreloadCache";
import { errorMessage } from "../../../shared/errors";
import type { FileDownloadResult } from "../../../shared/fileDownload";
import {
  driveRevisionContentCacheKey,
  evictCachedFileContent,
  prefetchFileContent,
  resourceContentCacheKey,
  shouldSkipBackgroundPreload,
} from "../../../shared/fileContentPreloadCache";
import { warmFileViewerForResource } from "../../../shared/fileViewerCatalog";
import {
  HtmlPreviewError,
  peekHtmlPreviewEndpoint,
  prepareStandaloneHtmlPreview,
  validateHtmlPreviewTarget,
} from "../../../shared/htmlPreview";
import type {
  DriveNotice,
  DriveSidebarPreviewResult,
  DriveViewerAttachmentInput,
  DriveViewerEntry,
  DriveViewerGalleryContext,
  DriveViewerImageUrlInput,
  DriveViewerSnapshot,
  IDriveItemSummaryCatalog,
  IDriveItemViewer,
  IDrivePreviewSourceCache,
} from "../contract";
import {
  DriveViewError, matchesDriveFailure,
  detectNativeJxlSupport,
  failure,
  isAborted,
  isJxlImageResource,
  isPlayableMediaResource,
  isPreviewImageResource,
  peekNativeJxlSupport,
  type DriveItem,
  type DriveResourceFile,
} from "../domain/models";
import type { DriveApi } from "../ports/drive";
import type { DrivePreviewPort, PreviewSource } from "../ports/preview";
import { DrivePreviewSession } from "./drive-preview";
import { DrivePreviewSourceCache } from "./drive-preview-source-cache";

function driveItemFromPreviewSource(source: PreviewSource): DriveResourceFile {
  return {
    id: source.itemId,
    parentId: source.parentId,
    name: source.name,
    size: source.size,
    contentType: source.contentType,
    previewable: source.accessMode === "read",
    version: source.version,
    state: "active",
    trashedRootId: "",
    modifiedAt: "",
    createdAt: "",
    path: source.path,
    kind: "file",
    contentSourceType: "resource",
  };
}

function awaitPromiseWithSignal<T>(
  work: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const onAbort = () =>
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

const MAX_LOCAL_ATTACHMENT_BUFFER_BYTES = 100 * 1024 * 1024;
const MAX_LOCAL_ARCHIVE_BUFFER_BYTES = 20 * 1024 * 1024;

function isLocalArchiveResource(name: string, mimeType?: string): boolean {
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (
    normalizedMime === "application/zip" ||
    normalizedMime === "application/x-zip-compressed"
  ) {
    return true;
  }
  const cleanName = name.split(/[?#]/u, 1)[0]?.trim() ?? "";
  return /\.zip$/iu.test(cleanName);
}

interface PreparableAttachmentResolver {
  prepare?: (id: string, options?: { forceRefresh?: boolean }) => Promise<void>;
}

export interface DriveViewerNavigation {
  download(url: string, fileName: string): Promise<FileDownloadResult>;
}

export class DriveItemViewerService implements IDriveItemViewer {
  declare readonly _serviceBrand: undefined;
  readonly store: Snapshot<DriveViewerSnapshot>;
  private readonly state = proxy<DriveViewerSnapshot>({
    open: false,
    itemId: "",
    loading: false,
    error: "",
    item: null,
    linkUrl: "",
    preview: null,
    attachment: null,
    imageUrl: null,
    downloadingIds: {},
    notice: null,
    galleryIndex: -1,
    galleryTotal: 0,
  });
  private readonly lifetime = new AbortController();
  private sequence = 0;
  private locateRevision = 0;
  private controller: AbortController | null = null;
  private previewSession: DrivePreviewSession | null = null;
  private previewRefreshed = false;
  private activeAttachment: DriveViewerAttachmentInput | null = null;
  private attachmentRefreshed = false;
  private galleryEntries: readonly DriveViewerEntry[] = [];
  private closeCleanupTimer: number | null = null;
  private readonly sharedPreviewSourceCache: IDrivePreviewSourceCache;
  private readonly ownsPreviewSourceCache: boolean;

  constructor(
    private readonly api: DriveApi,
    private readonly previews: DrivePreviewPort,
    private readonly navigation: DriveViewerNavigation,
    private readonly summaryCatalog?: Pick<
      IDriveItemSummaryCatalog,
      "upsert" | "store"
    >,
    previewSourceCache?: IDrivePreviewSourceCache,
  ) {
    this.store = this.state;
    this.ownsPreviewSourceCache = !previewSourceCache;
    this.sharedPreviewSourceCache = previewSourceCache ?? new DrivePreviewSourceCache();
  }

  takeNotice(): DriveNotice | null {
    const notice = this.state.notice;
    this.state.notice = null;
    return notice;
  }

  openById(
    itemId: string,
    gallery?: DriveViewerGalleryContext,
    options?: { readonly locateText?: string; readonly locateLocation?: string },
  ): void {
    const id = itemId.trim();
    if (!id || this.lifetime.signal.aborted) return;
    this.applyGallery(gallery);
    this.setLocateText(options?.locateText, options?.locateLocation);
    this.openItemInternal(id);
  }

  openAttachment(input: DriveViewerAttachmentInput, gallery?: DriveViewerGalleryContext): void {
    const attachmentId = input.attachmentId.trim();
    if (!attachmentId || this.lifetime.signal.aborted) return;
    this.applyGallery(gallery);
    this.setLocateText(input.locateText, input.locateLocation);
    this.openAttachmentInternal({ ...input, attachmentId });
  }

  openImageUrl(input: DriveViewerImageUrlInput, gallery?: DriveViewerGalleryContext): void {
    const url = input.url.trim();
    if (!url || this.lifetime.signal.aborted) return;
    this.applyGallery(gallery);
    this.setLocateText(undefined);
    this.openImageUrlInternal({ ...input, url });
  }

  private setLocateText(raw?: string, rawLocation?: string): void {
    const trimmed = raw?.trim();
    if (trimmed) {
      this.state.locateText = trimmed;
      this.state.locateLocation = rawLocation?.trim() || undefined;
      this.state.locateRevision = ++this.locateRevision;
    } else {
      this.state.locateText = undefined;
      this.state.locateLocation = undefined;
      this.state.locateRevision = undefined;
    }
  }

  openGallery(entries: readonly DriveViewerEntry[], index: number): void {
    if (!entries.length || this.lifetime.signal.aborted) return;
    const bounded = Math.max(0, Math.min(index, entries.length - 1));
    const entry = entries[bounded];
    if (!entry) return;
    this.applyGallery({ entries, index: bounded });
    this.openGalleryEntry(entry);
    this.prefetchAdjacentGalleryEntries(bounded, 0);
  }

  goPrevious(): void {
    if (this.lifetime.signal.aborted) return;
    const nextIndex = this.state.galleryIndex - 1;
    if (nextIndex < 0 || nextIndex >= this.galleryEntries.length) return;
    const entry = this.galleryEntries[nextIndex];
    if (!entry) return;
    this.state.galleryIndex = nextIndex;
    this.openGalleryEntry(entry);
    this.prefetchAdjacentGalleryEntries(nextIndex, -1);
  }

  goNext(): void {
    if (this.lifetime.signal.aborted) return;
    const nextIndex = this.state.galleryIndex + 1;
    if (nextIndex < 0 || nextIndex >= this.galleryEntries.length) return;
    const entry = this.galleryEntries[nextIndex];
    if (!entry) return;
    this.state.galleryIndex = nextIndex;
    this.openGalleryEntry(entry);
    this.prefetchAdjacentGalleryEntries(nextIndex, 1);
  }

  private applyGallery(gallery?: DriveViewerGalleryContext): void {
    if (gallery && gallery.entries.length > 1) {
      this.galleryEntries = gallery.entries;
      this.state.galleryTotal = gallery.entries.length;
      this.state.galleryIndex = Math.max(0, Math.min(gallery.index, gallery.entries.length - 1));
    } else {
      this.galleryEntries = [];
      this.state.galleryIndex = -1;
      this.state.galleryTotal = 0;
    }
  }

  async prefetchItemPreview(
    itemId: string,
    options?: {
      readonly preloadContent?: boolean;
      readonly priority?: "high" | "idle" | "intent";
    },
  ): Promise<void> {
    const id = itemId.trim();
    if (!id || this.lifetime.signal.aborted) return;
    const priority = options?.priority ?? "intent";
    if (priority === "idle" && shouldSkipBackgroundPreload()) return;
    const entry = this.summaryCatalog?.store.entries[id];
    const item = entry?.status === "ready" ? entry.item : null;
    if (item && (item.kind === "folder" || item.contentSourceType === "link" || item.state === "trashed")) {
      return;
    }
    const shouldPreloadContent = options?.preloadContent !== false;
    await this.openPreviewSource(id)
      .then(async (source) => {
        if (this.lifetime.signal.aborted || source.accessMode !== "read") return;
        if (
          isJxlImageResource(source.name, source.contentType) &&
          peekNativeJxlSupport() === null
        ) {
          await detectNativeJxlSupport();
          if (this.lifetime.signal.aborted) return;
        }
        const isImage = isPreviewImageResource(source.name, source.contentType);
        const isHtml = !isImage && isWorkspaceHtmlFile(source.name, source.contentType);
        if (!isImage) {
          warmFileViewerForResource(source.name, source.contentType);
        }
        const cached = this.sharedPreviewSourceCache.peekEntry(id);
        if (cached && cached.source === source) {
          if (isImage) {
            cached.supported = true;
          } else if (cached.supported === undefined) {
            const supported = await this.previews.supports(source.name, source.contentType);
            if (this.lifetime.signal.aborted) return;
            cached.supported = supported;
            if (!supported) return;
          }
          if (isHtml && !cached.htmlEndpoint) {
            const syncEndpoint = peekHtmlPreviewEndpoint();
            if (syncEndpoint) {
              try {
                validateHtmlPreviewTarget(syncEndpoint, source.url, source.size);
                cached.htmlEndpoint = syncEndpoint;
              } catch {
                // Leave validation failure to explicit open.
              }
            } else {
              try {
                const endpoint = await this.previews.htmlEndpoint(this.lifetime.signal);
                if (!this.lifetime.signal.aborted) {
                  validateHtmlPreviewTarget(endpoint, source.url, source.size);
                  cached.htmlEndpoint = endpoint;
                }
              } catch {
                // Best-effort prewarm only.
              }
            }
          }
        }
        if (!shouldPreloadContent || this.lifetime.signal.aborted) return;
        if (isImage) {
          // The lightbox paints a distinct CDN preview first; the original loads on open.
          const targetUrl =
            source.preview?.url && source.preview.url !== source.url
              ? source.preview.url
              : source.url;
          if (targetUrl) {
            void preloadChatImageUrl(targetUrl, {
              signal: this.lifetime.signal,
              priority,
            });
          }
          return;
        }
        await prefetchFileContent({
          url: source.url,
          cacheKey: driveRevisionContentCacheKey(source.itemId, source.revisionId),
          fileName: source.name,
          mimeType: source.contentType,
          sizeBytes: source.size,
          priority,
          signal: this.lifetime.signal,
        });
      })
      .catch(() => {});
  }

  peekItemPreview(itemId: string): DriveSidebarPreviewResult | null {
    const id = itemId.trim();
    if (!id || this.lifetime.signal.aborted) return null;
    const cachedEntry = this.summaryCatalog?.store.entries[id];
    const cachedItem =
      cachedEntry?.status === "ready" &&
      cachedEntry.item &&
      Date.now() - cachedEntry.fetchedAt < 60_000
        ? cachedEntry.item
        : null;
    if (
      cachedItem &&
      (cachedItem.kind !== "file" ||
        cachedItem.contentSourceType !== "resource" ||
        cachedItem.state === "trashed")
    ) {
      return null;
    }
    const source = this.sharedPreviewSourceCache.peek(id);
    if (!source || source.accessMode !== "read") return null;
    const item = cachedItem ?? driveItemFromPreviewSource(source);
    const previewUrl =
      source.preview?.url && source.preview.url !== source.url
        ? source.preview.url
        : undefined;
    const topPreviewUrl =
      source.preview?.top?.url && source.preview.top.url !== source.url
        ? source.preview.top.url
        : undefined;
    return {
      item,
      url: source.url,
      previewUrl,
      topPreviewUrl,
      revisionId: source.revisionId,
      linkUrl: "",
      name: source.name || item.name,
      mimeType: source.contentType || item.contentType,
      sizeBytes: source.size || item.size,
      width: source.width,
      height: source.height,
      durationMs: source.durationMs,
    };
  }

  async resolveItemPreview(
    itemId: string,
    signal: AbortSignal,
    options?: { forceRefresh?: boolean },
  ): Promise<DriveSidebarPreviewResult> {
    const id = itemId.trim();
    const force = Boolean(options?.forceRefresh);
    const combined = AbortSignal.any([
      signal,
      this.lifetime.signal,
      AbortSignal.timeout(dokodRequestTimeoutMs),
    ]);
    try {
      const cachedEntry = !force ? this.summaryCatalog?.store.entries[id] : undefined;
      const cachedItem =
        cachedEntry?.status === "ready" &&
        cachedEntry.item &&
        Date.now() - cachedEntry.fetchedAt < 60_000
          ? cachedEntry.item
          : null;
      if (cachedItem) {
        if (cachedItem.kind === "folder") {
          return { item: cachedItem, url: "", linkUrl: "", name: cachedItem.name, mimeType: "", sizeBytes: "" };
        }
        if (cachedItem.contentSourceType === "link") {
          const content = await this.api.content(cachedItem, false, combined);
          combined.throwIfAborted();
          return {
            item: cachedItem,
            url: "",
            linkUrl: content.url,
            name: cachedItem.name,
            mimeType: "",
            sizeBytes: "",
          };
        }
        if (cachedItem.state === "trashed") {
          return {
            item: cachedItem,
            url: "",
            linkUrl: "",
            name: cachedItem.name,
            mimeType: cachedItem.contentType,
            sizeBytes: cachedItem.size,
          };
        }
      }

      // Directly call previews/{id} to eliminate a serial GET /items/{id} RTT
      // for active resource files, falling back to api.item only for folders,
      // links, or trashed items.
      let source: PreviewSource | null = null;
      try {
        source = await awaitPromiseWithSignal(
          this.openPreviewSource(id, force),
          combined,
        );
      } catch (previewError) {
        if (
          !cachedItem &&
          matchesDriveFailure(
            previewError,
            "DRIVE_PREVIEW_RESOURCE_UNAVAILABLE",
            "DRIVE_ITEM_TRASHED",
          )
        ) {
          const fallbackItem = await this.api.item(id, combined);
          combined.throwIfAborted();
          this.summaryCatalog?.upsert(fallbackItem);
          if (fallbackItem.kind === "folder") {
            return { item: fallbackItem, url: "", linkUrl: "", name: fallbackItem.name, mimeType: "", sizeBytes: "" };
          }
          if (fallbackItem.contentSourceType === "link") {
            const content = await this.api.content(fallbackItem, false, combined);
            combined.throwIfAborted();
            return {
              item: fallbackItem,
              url: "",
              linkUrl: content.url,
              name: fallbackItem.name,
              mimeType: "",
              sizeBytes: "",
            };
          }
          return {
            item: fallbackItem,
            url: "",
            linkUrl: "",
            name: fallbackItem.name,
            mimeType: fallbackItem.contentType,
            sizeBytes: fallbackItem.size,
          };
        }
        throw previewError;
      }

      combined.throwIfAborted();
      const item = cachedItem ?? driveItemFromPreviewSource(source);
      const previewUrl =
        source.preview?.url && source.preview.url !== source.url
          ? source.preview.url
          : undefined;
      const topPreviewUrl =
        source.preview?.top?.url && source.preview.top.url !== source.url
          ? source.preview.top.url
          : undefined;
      return {
        item,
        url: source.url,
        previewUrl,
        topPreviewUrl,
        revisionId: source.revisionId,
        linkUrl: "",
        name: source.name || item.name,
        mimeType: source.contentType || item.contentType,
        sizeBytes: source.size || item.size,
        width: source.width,
        height: source.height,
        durationMs: source.durationMs,
      };
    } catch (error) {
      if (isAborted(error)) throw error;
      throw new Error(failure(error));
    }
  }

  private openGalleryEntry(entry: DriveViewerEntry): void {
    this.setLocateText(entry.kind === "attachment" ? entry.input.locateText : undefined);
    if (entry.kind === "item") {
      const id = entry.itemId.trim();
      if (id) this.openItemInternal(id);
      return;
    }
    if (entry.kind === "attachment") {
      const attachmentId = entry.input.attachmentId.trim();
      if (attachmentId) this.openAttachmentInternal({ ...entry.input, attachmentId });
      return;
    }
    const url = entry.input.url.trim();
    if (url) this.openImageUrlInternal({ ...entry.input, url });
  }

  private openItemInternal(id: string): void {
    this.resetActive();
    this.activeAttachment = null;
    this.attachmentRefreshed = false;
    const sequence = ++this.sequence;
    const cachedEntry = this.summaryCatalog?.store.entries[id];
    const cachedItem =
      cachedEntry?.status === "ready" &&
      cachedEntry.item &&
      Date.now() - cachedEntry.fetchedAt < 60_000
        ? cachedEntry.item
        : null;
    if (cachedItem) {
      if (cachedItem.kind === "folder") {
        this.state.open = true;
        this.state.itemId = id;
        this.state.loading = false;
        this.state.error = "";
        this.state.item = { ...cachedItem };
        this.state.linkUrl = "";
        this.state.preview = null;
        this.state.attachment = null;
        this.state.imageUrl = null;
        this.state.notice = null;
        return;
      }
      if (cachedItem.contentSourceType === "resource") {
        const resourceItem: DriveResourceFile = { ...cachedItem };
        this.state.open = true;
        this.state.itemId = id;
        this.state.loading = false;
        this.state.error = "";
        this.state.item = resourceItem;
        this.state.linkUrl = "";
        this.state.attachment = null;
        this.state.imageUrl = null;
        this.state.notice = null;
        this.previewRefreshed = false;
        this.loadPreview(resourceItem, sequence);
        return;
      }
    }

    // If the preview source is already warm in the shared LRU cache, render
    // synchronously in 0 RTT without calling GET /items/{id}.
    if (!cachedItem) {
      const cachedPreview = this.sharedPreviewSourceCache.peekEntry(id);
      if (cachedPreview) {
        const syntheticItem = driveItemFromPreviewSource(cachedPreview.source);
        this.state.open = true;
        this.state.itemId = id;
        this.state.loading = false;
        this.state.error = "";
        this.state.item = syntheticItem;
        this.state.linkUrl = "";
        this.state.attachment = null;
        this.state.imageUrl = null;
        this.state.notice = null;
        this.previewRefreshed = false;
        this.loadPreview(syntheticItem, sequence);
        return;
      }
    }

    const controller = new AbortController();
    this.controller = controller;
    const signal = AbortSignal.any([
      controller.signal,
      this.lifetime.signal,
      AbortSignal.timeout(dokodRequestTimeoutMs),
    ]);
    this.state.open = true;
    this.state.itemId = id;
    this.state.loading = true;
    this.state.error = "";
    this.state.item = cachedItem ? { ...cachedItem } : null;
    this.state.linkUrl = "";
    this.state.preview = null;
    this.state.attachment = null;
    this.state.imageUrl = null;
    this.state.notice = null;

    // Known link item from summaryCatalog: resolve link target directly.
    if (cachedItem && cachedItem.kind === "file" && cachedItem.contentSourceType === "link") {
      void this.api
        .content(cachedItem, false, signal)
        .then((content) => {
          signal.throwIfAborted();
          if (sequence !== this.sequence || this.lifetime.signal.aborted) return;
          this.state.linkUrl = content.url;
          this.state.loading = false;
        })
        .catch(async (error) => {
          if (sequence !== this.sequence || this.lifetime.signal.aborted || isAborted(error)) {
            return;
          }
          if (sequence !== this.sequence || this.lifetime.signal.aborted) return;
          this.state.loading = false;
          this.state.error = failure(error);
        });
      return;
    }

    // Cold openById: call GET /v1/drives/previews/{id} directly so active
    // resource files complete in 1 RTT instead of GET /items/{id} -> previews/{id}.
    // Only fall back to GET /items/{id} when the item is a folder, link, or trashed.
    void awaitPromiseWithSignal(this.openPreviewSource(id), signal)
      .then((source) => {
        signal.throwIfAborted();
        if (sequence !== this.sequence || this.lifetime.signal.aborted) return;
        const syntheticItem = driveItemFromPreviewSource(source);
        this.state.item = syntheticItem;
        this.state.loading = false;
        this.previewRefreshed = false;
        this.loadPreview(syntheticItem, sequence);
      })
      .catch(async (previewError) => {
        if (sequence !== this.sequence || this.lifetime.signal.aborted || isAborted(previewError)) {
          return;
        }
        if (
          matchesDriveFailure(
            previewError,
            "DRIVE_PREVIEW_RESOURCE_UNAVAILABLE",
            "DRIVE_ITEM_TRASHED",
          )
        ) {
          try {
            const item = await this.api.item(id, signal);
            signal.throwIfAborted();
            if (sequence !== this.sequence || this.lifetime.signal.aborted) return;
            this.summaryCatalog?.upsert(item);
            this.state.item = item;
            if (item.kind === "folder") {
              this.state.loading = false;
              return;
            }
            if (item.contentSourceType === "link") {
              const content = await this.api.content(item, false, signal);
              signal.throwIfAborted();
              if (sequence !== this.sequence || this.lifetime.signal.aborted) return;
              this.state.linkUrl = content.url;
              this.state.loading = false;
              return;
            }
            this.state.loading = false;
            this.previewRefreshed = false;
            this.loadPreview(item, sequence);
            return;
          } catch (fallbackError) {
            if (
              sequence !== this.sequence ||
              this.lifetime.signal.aborted ||
              isAborted(fallbackError)
            ) {
              return;
            }
            if (sequence !== this.sequence || this.lifetime.signal.aborted) return;
            this.state.loading = false;
            this.state.error = failure(fallbackError);
            return;
          }
        }
        if (sequence !== this.sequence || this.lifetime.signal.aborted) return;
        this.state.loading = false;
        this.state.error = failure(previewError);
      });
  }

  private openAttachmentInternal(input: DriveViewerAttachmentInput): void {
    this.activeAttachment = input;
    this.attachmentRefreshed = false;
    this.loadAttachment(this.activeAttachment, false);
  }

  private openImageUrlInternal(input: DriveViewerImageUrlInput): void {
    this.resetActive();
    this.sequence++;
    this.activeAttachment = null;
    this.attachmentRefreshed = false;
    this.state.open = true;
    this.state.itemId = "";
    this.state.loading = false;
    this.state.error = "";
    this.state.item = null;
    this.state.linkUrl = "";
    this.state.preview = null;
    this.state.attachment = null;
    this.state.notice = null;
    this.state.imageUrl = {
      key: crypto.randomUUID(),
      external: input.external,
      name: input.name.trim(),
      url: input.url,
      error: "",
      longImage: input.longImage,
      showImageName: input.showImageName,
    };
  }

  reportImageUrlPreview(key: string, state: { ready?: boolean; error?: unknown }): void {
    const imageUrl = this.state.imageUrl;
    if (!this.state.open || !imageUrl || imageUrl.key !== key || this.lifetime.signal.aborted) return;
    if (!state.error) return;
    imageUrl.error =
      state.error instanceof DokodServerError ||
      state.error instanceof DriveViewError ||
      state.error instanceof DokodClientError
        ? failure(state.error)
        : errorMessage(state.error, t("drive.preview.renderFailed"));
  }

  retry(): void {
    if (this.state.imageUrl) {
      this.state.imageUrl = {
        ...this.state.imageUrl,
        key: crypto.randomUUID(),
        error: "",
      };
      return;
    }
    if (this.state.attachment && this.activeAttachment) {
      if (this.state.attachment.url) {
        evictCachedFileContent(
          this.state.attachment.url,
          resourceContentCacheKey(this.state.attachment.resourceId) ??
            `attachment:${this.state.attachment.attachmentId}`,
        );
      }
      this.attachmentRefreshed = false;
      this.loadAttachment(this.activeAttachment, true);
      return;
    }
    if (this.state.item && this.state.item.kind === "file" && this.state.item.contentSourceType === "resource") {
      if (this.state.preview?.url) {
        evictCachedFileContent(
          this.state.preview.url,
          driveRevisionContentCacheKey(
            this.state.item.id,
            this.state.preview.source?.revisionId,
          ),
        );
      }
      this.previewRefreshed = false;
      this.loadPreview(this.state.item, ++this.sequence, true);
      return;
    }
    if (this.state.itemId) {
      this.openItemInternal(this.state.itemId);
    }
  }

  close(): void {
    this.sequence++;
    this.resetActive();
    this.activeAttachment = null;
    this.attachmentRefreshed = false;
    this.galleryEntries = [];
    this.state.open = false;
    this.state.loading = false;
    this.state.error = "";
    const clearClosedState = () => {
      this.closeCleanupTimer = null;
      if (this.state.open) return;
      this.state.itemId = "";
      this.state.item = null;
      this.state.linkUrl = "";
      this.state.preview = null;
      this.state.attachment = null;
      this.state.imageUrl = null;
      this.state.galleryIndex = -1;
      this.state.galleryTotal = 0;
      this.state.locateText = undefined;
      this.state.locateRevision = undefined;
    };
    if (typeof window !== "undefined") {
      this.closeCleanupTimer = window.setTimeout(clearClosedState, 180);
    } else {
      clearClosedState();
    }
  }

  async download(item: DriveItem): Promise<void> {
    if (
      this.lifetime.signal.aborted ||
      item.kind !== "file" ||
      item.contentSourceType !== "resource" ||
      this.state.downloadingIds[item.id]
    )
      return;
    this.state.downloadingIds[item.id] = true;
    const rpcSignal = AbortSignal.any([
      this.lifetime.signal,
      AbortSignal.timeout(dokodRequestTimeoutMs),
    ]);
    await this.api
      .content(item, false, rpcSignal)
      .then((link) => {
        if (!this.lifetime.signal.aborted) {
          return this.navigation.download(link.url, item.name);
        }
      })
      .catch(async (error) => {
        if (isAborted(error) || this.lifetime.signal.aborted) return;
        if (!this.lifetime.signal.aborted) {
          this.state.notice = {
            kind: "error",
            message:
              error instanceof DokodServerError ||
              error instanceof DriveViewError ||
              error instanceof DokodClientError
                ? failure(error)
                : errorMessage(error, t("drive.viewer.downloadFailed")),
          };
        }
      })
      .finally(() => {
        delete this.state.downloadingIds[item.id];
      });
  }

  downloadAttachment(): void {
    if (!this.activeAttachment) return;
    void this.downloadAttachmentInput(this.activeAttachment).catch((error) => {
      this.state.notice = {
        kind: "error",
        message: errorMessage(error, t("drive.viewer.downloadFailed")),
      };
    });
  }

  async downloadAttachmentInput(input: DriveViewerAttachmentInput): Promise<FileDownloadResult | null> {
    if (this.lifetime.signal.aborted) return null;
    const downloadKey = `attachment:${input.attachmentId}`;
    if (this.state.downloadingIds[downloadKey]) return null;
    this.state.downloadingIds[downloadKey] = true;
    const signal = AbortSignal.any([
      this.lifetime.signal,
      AbortSignal.timeout(dokodRequestTimeoutMs),
    ]);
    try {
      const file = await input.resolver.resolveDownload(input.attachmentId, signal);
      signal.throwIfAborted();
      return await this.navigation.download(file.url, file.fileName || input.name);
    } catch (error) {
      if (isAborted(error) || this.lifetime.signal.aborted) return null;
      throw error;
    } finally {
      delete this.state.downloadingIds[downloadKey];
    }
  }

  reportAttachmentPreview(key: string, state: { ready?: boolean; error?: unknown }): void {
    const attachment = this.state.attachment;
    if (!this.state.open || !attachment || attachment.key !== key || this.lifetime.signal.aborted) return;
    if (!state.error) return;
    const permanent =
      state.error instanceof HtmlPreviewError ||
      matchesDriveFailure(state.error,
          "DRIVE_PREVIEW_BUDGET_EXCEEDED",
          "DRIVE_PREVIEW_UNAVAILABLE",
          "DRIVE_PREVIEW_HTML_FAILED",
          "DRIVE_PREVIEW_RENDER_FAILED",
        );
    if (!permanent && !this.attachmentRefreshed && this.activeAttachment) {
      this.attachmentRefreshed = true;
      this.loadAttachment(this.activeAttachment, true);
      return;
    }
    attachment.buffer = undefined;
    attachment.error =
      (state.error instanceof DokodServerError || state.error instanceof DriveViewError || state.error instanceof DokodClientError)
        ? failure(state.error)
        : errorMessage(state.error, t("drive.preview.renderFailed"));
  }

  prepareAttachmentHtml(key: string, source: string, signal: AbortSignal): Promise<PreparedFileViewerHtml> {
    const attachment = this.state.attachment;
    if (!attachment || attachment.key !== key) {
      return Promise.reject(new DOMException("Preview closed", "AbortError"));
    }
    const combined = this.controller
      ? AbortSignal.any([signal, this.controller.signal, this.lifetime.signal])
      : AbortSignal.any([signal, this.lifetime.signal]);
    return prepareStandaloneHtmlPreview(source, key, combined, attachment.name, {
      includeAnnotationBridge: false,
    }).catch(
      (error) => {
        if (!combined.aborted && this.state.attachment?.key === key) {
          this.state.attachment.buffer = undefined;
          this.state.attachment.error = errorMessage(error, t("drive.preview.htmlPrepareFailed"));
        }
        throw error;
      },
    );
  }

  private loadAttachment(input: DriveViewerAttachmentInput, forceRefresh: boolean): void {
    this.resetActive();
    const sequence = ++this.sequence;
    const key = crypto.randomUUID();
    const storedMeta = input.resolver.store?.items[input.attachmentId];
    const readSize = (raw: string | number | undefined): string => {
      if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) return String(Math.floor(raw));
      if (typeof raw === "string" && /^\d+$/.test(raw.trim())) return raw.trim();
      return "";
    };
    const cached = forceRefresh ? null : input.resolver.peekContent(input.attachmentId);
    const initialName = cached?.fileName || storedMeta?.name || input.name || "";
    const initialMime = cached?.mimeType || storedMeta?.mimeType || input.mimeType || "";
    const initialSize = readSize(storedMeta?.sizeBytes);
    const fallbackImageUrl =
      !forceRefresh &&
      !cached &&
      input.initialUrl?.trim() &&
      isPreviewImageResource(initialName, initialMime)
        ? input.initialUrl.trim()
        : "";
    const resolvedUrl = cached?.url || fallbackImageUrl;
    const candidateThumb =
      input.thumbnailUrl?.trim() ||
      cached?.previewUrl?.trim() ||
      "";
    const resolvedThumbnailUrl =
      candidateThumb && candidateThumb !== resolvedUrl ? candidateThumb : undefined;
    const isHtml = Boolean(cached && isWorkspaceHtmlFile(initialName, initialMime));
    let syncHtmlEndpoint = "";
    if (isHtml && resolvedUrl) {
      const candidate = peekHtmlPreviewEndpoint();
      if (candidate) {
        try {
          validateHtmlPreviewTarget(candidate, resolvedUrl, initialSize || undefined);
          syncHtmlEndpoint = candidate;
        } catch {
          // Defer validation failure to the async setup path so error handling stays uniform.
        }
      }
    }
    const needsHtmlSetup = Boolean(isHtml && !syncHtmlEndpoint);
    const needsLocalBuffer = Boolean(
      input.resolver.readBuffer &&
        !isPreviewImageResource(initialName, initialMime) &&
        !isPlayableMediaResource(initialName, initialMime),
    );
    const needsJxlProbe = Boolean(
      isJxlImageResource(initialName, initialMime) &&
        peekNativeJxlSupport() === null,
    );
    this.state.open = true;
    this.state.itemId = "";
    this.state.loading = false;
    this.state.error = "";
    this.state.item = null;
    this.state.linkUrl = "";
    this.state.preview = null;
    this.state.imageUrl = null;
    this.state.notice = null;
    this.state.attachment = {
      attachmentId: input.attachmentId,
      key,
      name: initialName,
      mimeType: initialMime,
      sizeBytes: initialSize,
      resourceId: cached?.resourceId || storedMeta?.resourceId || "",
      url: resolvedUrl,
      buffer: undefined,
      thumbnailUrl: resolvedThumbnailUrl,
      htmlEndpoint: syncHtmlEndpoint,
      loading: !resolvedUrl || needsHtmlSetup || needsLocalBuffer || needsJxlProbe,
      error: "",
      canSaveToDrive: input.canSaveToDrive !== false,
      saveSource: input.saveSource,
      longImage: input.longImage === true,
      showImageName: input.showImageName === true,
    };
    if (resolvedUrl && !needsHtmlSetup && !needsLocalBuffer && !needsJxlProbe) return;

    const controller = new AbortController();
    this.controller = controller;
    const signal = AbortSignal.any([
      controller.signal,
      this.lifetime.signal,
      AbortSignal.timeout(dokodRequestTimeoutMs),
    ]);
    void (cached
      ? Promise.resolve(cached)
      : input.resolver.resolveContent(input.attachmentId, signal, { forceRefresh }))
      .then(async (resolved) => {
        signal.throwIfAborted();
        if (sequence !== this.sequence || this.lifetime.signal.aborted) return;
        const current = this.state.attachment;
        if (!current || current.key !== key) return;
        const latestMeta = input.resolver.store?.items[input.attachmentId];
        const nextName = resolved.fileName || latestMeta?.name || current.name;
        const nextMime = resolved.mimeType || latestMeta?.mimeType || current.mimeType;
        const nextSize = readSize(latestMeta?.sizeBytes) || current.sizeBytes;
        let htmlEndpoint = "";
        if (isWorkspaceHtmlFile(nextName, nextMime)) {
          htmlEndpoint = await this.previews.htmlEndpoint(signal);
          signal.throwIfAborted();
          validateHtmlPreviewTarget(htmlEndpoint, resolved.url, nextSize);
        }
        if (
          isJxlImageResource(nextName, nextMime) &&
          peekNativeJxlSupport() === null
        ) {
          await detectNativeJxlSupport();
          signal.throwIfAborted();
        }
        let localBuffer: ArrayBuffer | undefined;
        if (
          input.resolver.readBuffer &&
          !isPreviewImageResource(nextName, nextMime) &&
          !isPlayableMediaResource(nextName, nextMime)
        ) {
          const supported = await this.previews.supports(nextName, nextMime);
          signal.throwIfAborted();
          if (supported) {
            const localBufferLimitBytes = isLocalArchiveResource(nextName, nextMime)
              ? MAX_LOCAL_ARCHIVE_BUFFER_BYTES
              : MAX_LOCAL_ATTACHMENT_BUFFER_BYTES;
            if (nextSize && BigInt(nextSize) > BigInt(localBufferLimitBytes)) {
              throw new DriveViewError("DRIVE_PREVIEW_BUDGET_EXCEEDED");
            }
            const bytes = await input.resolver.readBuffer(input.attachmentId, signal);
            signal.throwIfAborted();
            if (isWorkspaceHtmlFile(nextName, nextMime)) {
              validateHtmlPreviewTarget(htmlEndpoint, resolved.url, bytes.byteLength);
            }
            if (bytes.byteLength > localBufferLimitBytes) {
              throw new DriveViewError("DRIVE_PREVIEW_BUDGET_EXCEEDED");
            }
            localBuffer = bytes;
          }
        }
        if (sequence !== this.sequence || this.lifetime.signal.aborted) return;
        if (!this.state.attachment || this.state.attachment.key !== key) return;
        current.name = nextName;
        current.mimeType = nextMime;
        current.sizeBytes = nextSize;
        current.resourceId = resolved.resourceId || latestMeta?.resourceId || current.resourceId;
        current.url = resolved.url;
        current.buffer = localBuffer ? ref(localBuffer) : undefined;
        const resolvedThumb =
          resolved.previewUrl && resolved.previewUrl !== resolved.url
            ? resolved.previewUrl
            : undefined;
        if (resolvedThumb && !current.thumbnailUrl) {
          current.thumbnailUrl = resolvedThumb;
        }
        current.htmlEndpoint = htmlEndpoint;
        current.loading = false;
        current.error = "";
      })
      .catch(async (error) => {
        if (sequence !== this.sequence || this.lifetime.signal.aborted || isAborted(error)) {
          return;
        }
        if (sequence !== this.sequence || this.lifetime.signal.aborted) return;
        const current = this.state.attachment;
        if (!current || current.key !== key) return;
        current.buffer = undefined;
        current.loading = false;
        current.error =
          error instanceof DokodServerError || error instanceof DriveViewError
            ? failure(error)
            : errorMessage(error, t("drive.preview.previewLinkUnavailable"));
      });
  }

  preparePreviewHtml(key: string, source: string, signal: AbortSignal): Promise<PreparedFileViewerHtml> {
    if (this.previewSession?.key !== key) {
      return Promise.reject(new DOMException("Preview closed", "AbortError"));
    }
    if (this.state.preview?.key === key) {
      this.state.preview.phase = "preparing_resources";
    }
    return this.previewSession
      .prepareHtml(source, signal)
      .then((html) => {
        if (this.state.preview?.key === key) {
          this.state.preview.phase = "rendering";
        }
        return html;
      })
      .catch((error) => {
        this.failPreviewPreparation(key, error, signal);
        throw error;
      });
  }

  resolvePreviewImage(key: string, url: string, signal: AbortSignal): Promise<ResolvedFileViewerImage> {
    if (this.previewSession?.key !== key) {
      return Promise.reject(new DOMException("Preview closed", "AbortError"));
    }
    return this.previewSession.resolveImage(url, signal).catch((error) => {
      this.failPreviewPreparation(key, error, signal);
      throw error;
    });
  }

  reportPreview(key: string, state: { ready?: boolean; error?: unknown }): void {
    const preview = this.state.preview;
    if (!this.state.open || !preview || preview.key !== key || this.lifetime.signal.aborted) return;
    if (state.error) {
      if (preview.phase === "error") return;
      const permanent =
        matchesDriveFailure(state.error,
          "DRIVE_PREVIEW_SOURCE_CHANGED",
          "DRIVE_PREVIEW_BUDGET_EXCEEDED",
          "DRIVE_PREVIEW_HTML_FAILED",
          "DRIVE_PREVIEW_RENDER_FAILED",
        );
      if (!permanent && !this.previewRefreshed) {
        this.previewRefreshed = true;
        this.loadPreview(preview.item, ++this.sequence, true);
        return;
      }
      preview.phase = "error";
      preview.error =
        (state.error instanceof DokodServerError || state.error instanceof DriveViewError || state.error instanceof DokodClientError)
          ? failure(state.error)
          : t("drive.preview.renderFailed");
    } else if (state.ready) {
      preview.phase = "ready";
    }
  }

  private openPreviewSource(
    itemId: string,
    force = false,
  ): Promise<Awaited<ReturnType<DrivePreviewPort["open"]>>> {
    return this.sharedPreviewSourceCache.getOrLoad(
      itemId,
      () => this.previews.open(itemId, this.lifetime.signal),
      force,
    );
  }

  private prefetchImageUrl(url: string, artifactKey?: string): void {
    if (!url || this.lifetime.signal.aborted) return;
    void preloadChatImageUrl(url, {
      ...(artifactKey ? { artifactKey } : {}),
      signal: this.lifetime.signal,
      priority: "intent",
    });
  }

  private prefetchAdjacentGalleryEntries(index: number, direction: -1 | 0 | 1 = 0): void {
    if (this.lifetime.signal.aborted || this.galleryEntries.length <= 1) return;
    const offsets =
      direction === 1
        ? [1, 2, -1]
        : direction === -1
          ? [-1, -2, 1]
          : [1, -1, 2, -2];
    for (const offset of offsets) {
      const neighbor = this.galleryEntries[index + offset];
      if (!neighbor) continue;
      if (neighbor.kind === "item") {
        const id = neighbor.itemId.trim();
        if (!id) continue;
        void this.openPreviewSource(id)
          .then((source) => {
            if (
              !this.lifetime.signal.aborted &&
              source.accessMode === "read" &&
              isPreviewImageResource(source.name, source.contentType)
            ) {
              if (source.preview?.url && source.preview.url !== source.url) {
                this.prefetchImageUrl(source.preview.url);
              } else {
                this.prefetchImageUrl(source.url);
              }
            }
          })
          .catch(() => {});
      } else if (neighbor.kind === "attachment") {
        const attachmentId = neighbor.input.attachmentId.trim();
        if (!attachmentId) continue;
        const resolver = neighbor.input.resolver;
        const preloadAttachment = () => {
          if (this.lifetime.signal.aborted) return;
          const peeked = resolver.peekContent(attachmentId);
          if (!peeked) return;
          const name = peeked.fileName || neighbor.input.name;
          const mimeType = peeked.mimeType || neighbor.input.mimeType || "";
          if (isPreviewImageResource(name, mimeType)) {
            const artifactKey = `dokod:${attachmentId}`;
            if (peeked.previewUrl && peeked.previewUrl !== peeked.url) {
              this.prefetchImageUrl(peeked.previewUrl, artifactKey);
            } else {
              this.prefetchImageUrl(peeked.url, artifactKey);
            }
          }
        };
        const existing = resolver.peekContent(attachmentId);
        if (existing) {
          preloadAttachment();
          continue;
        }
        const preparable = resolver as unknown as PreparableAttachmentResolver;
        if (typeof preparable.prepare === "function") {
          void preparable
            .prepare(attachmentId)
            .then(preloadAttachment)
            .catch(() => {});
        }
      } else if (neighbor.kind === "imageUrl") {
        const url = neighbor.input.url.trim();
        this.prefetchImageUrl(url);
      }
    }
  }

  dispose(): void {
    this.close();
    if (this.ownsPreviewSourceCache) {
      this.sharedPreviewSourceCache.dispose();
    }
    this.lifetime.abort();
  }

  private resetActive(): void {
    if (this.closeCleanupTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(this.closeCleanupTimer);
      this.closeCleanupTimer = null;
    }
    this.controller?.abort();
    this.controller = null;
    this.previewSession?.dispose();
    this.previewSession = null;
  }

  private loadPreview(item: DriveResourceFile, sequence: number, force = false): void {
    this.resetActive();
    const controller = new AbortController();
    this.controller = controller;
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    const key = crypto.randomUUID();
    if (item.state === "trashed") {
      this.state.preview = {
        item,
        key,
        source: null,
        htmlEndpoint: "",
        warnings: [],
        phase: "unsupported",
        loading: false,
        url: "",
        error: "",
      };
      return;
    }

    const cachedFresh = !force ? this.sharedPreviewSourceCache.peekEntry(item.id) : null;
    const cachedSource = cachedFresh?.source ?? null;
    const cachedIsImage = Boolean(
      cachedSource && isPreviewImageResource(cachedSource.name, cachedSource.contentType),
    );
    const cachedIsHtml = Boolean(
      cachedSource && isWorkspaceHtmlFile(cachedSource.name, cachedSource.contentType),
    );
    const canSyncRender = Boolean(
      cachedSource &&
        cachedSource.accessMode === "read" &&
        (cachedIsImage ||
          (cachedFresh?.supported === true &&
            (!cachedIsHtml || Boolean(cachedFresh.htmlEndpoint)))),
    );
    if (cachedSource && canSyncRender) {
      this.previewSession = new DrivePreviewSession(
        key,
        cachedSource,
        this.previews,
        signal,
        (message) => {
          if (
            this.state.preview?.key === key &&
            !this.state.preview.warnings.includes(message)
          ) {
            this.state.preview.warnings.push(message);
          }
        },
      );
      const cachedThumb =
        cachedSource.preview?.url && cachedSource.preview.url !== cachedSource.url
          ? cachedSource.preview.url
          : undefined;
      this.state.preview = {
        item,
        key,
        source: cachedSource,
        htmlEndpoint: cachedIsHtml ? (cachedFresh?.htmlEndpoint ?? "") : "",
        warnings: [],
        phase: "rendering",
        loading: false,
        url: cachedSource.url,
        thumbnailUrl: cachedThumb,
        error: "",
      };
      return;
    }

    this.state.preview = {
      item,
      key,
      source: null,
      htmlEndpoint: "",
      warnings: [],
      phase: "loading_source",
      loading: true,
      url: "",
      error: "",
    };
    void this.openPreviewSource(item.id, force)
      .then(async (source) => {
        signal.throwIfAborted();
        const current = this.state.preview;
        if (!current || current.key !== key || sequence !== this.sequence) return;
        current.source = source;
        if (
          source.accessMode === "read" &&
          isJxlImageResource(source.name, source.contentType) &&
          peekNativeJxlSupport() === null
        ) {
          await detectNativeJxlSupport();
          signal.throwIfAborted();
          if (this.state.preview?.key !== key || sequence !== this.sequence) return;
        }
        const supported =
          source.accessMode === "read" &&
          (isPreviewImageResource(source.name, source.contentType) ||
            (await this.previews.supports(source.name, source.contentType)));
        signal.throwIfAborted();
        if (this.state.preview?.key !== key || sequence !== this.sequence) return;
        if (!supported) {
          current.phase = "unsupported";
          return;
        }
        if (isWorkspaceHtmlFile(source.name, source.contentType)) {
          if (BigInt(source.size) > 64n * 1024n * 1024n) {
            throw new DriveViewError("DRIVE_PREVIEW_BUDGET_EXCEEDED");
          }
          current.htmlEndpoint = await this.previews.htmlEndpoint(signal);
          if (new URL(current.htmlEndpoint).origin === new URL(source.url).origin) {
            throw new DriveViewError("DRIVE_PREVIEW_UNAVAILABLE");
          }
        }
        const entry = this.sharedPreviewSourceCache.peekEntry(item.id);
        if (entry && entry.source === source) {
          entry.supported = true;
          if (current.htmlEndpoint) entry.htmlEndpoint = current.htmlEndpoint;
        }
        signal.throwIfAborted();
        this.previewSession = new DrivePreviewSession(
          key,
          source,
          this.previews,
          signal,
          (message) => {
            if (
              this.state.preview?.key === key &&
              !this.state.preview.warnings.includes(message)
            ) {
              this.state.preview.warnings.push(message);
            }
          },
        );
        current.url = source.url;
        current.thumbnailUrl =
          source.preview?.url && source.preview.url !== source.url
            ? source.preview.url
            : undefined;
        current.phase = "rendering";
      })
      .catch(async (error) => {
        if (signal.aborted) return;
        if (!signal.aborted && this.state.preview?.key === key) {
          this.state.preview.error = failure(error);
          this.state.preview.phase = "error";
        }
      })
      .finally(() => {
        if (this.state.preview?.key === key) {
          this.state.preview.loading = false;
        }
      });
  }

  private failPreviewPreparation(key: string, error: unknown, signal: AbortSignal): void {
    if (signal.aborted || this.previewSession?.key !== key || !this.state.preview) return;
    this.state.preview.phase = "error";
    this.state.preview.error = failure(error);
  }
}
