import {
  MAX_BATCH_RESOLVE_ATTACHMENTS,
  DokodServerError,
  isDokodErrorReason,
  type Attachment,
  type BatchResolvedAttachment,
  type DocumentHeight,
} from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import { evictDecodedImage, seedArtifactImageMetrics } from "../../../shared/chat/imagePreloadCache";
import { localizeError } from "../../../shared/errors";
import type { HistoricalAttachmentService as HistoricalAttachmentContract } from "../contract";
import type { DokodPort } from "../ports/dokodPort";
import { errorMessage, type HistoricalAttachment } from "../domain/models";
import { isLocalRunFileId } from "../domain/localRunFile";
import { isValidAttachmentId } from "../domain/runDeliverables";
import type { AttachmentDeliveries } from "./attachmentDeliveries";
import { LOCAL_COPY_WAIT_MS, type LocalRunFilesService, type LocalUploadContent } from "./localRunFilesService";

const MAX_LOCAL_PREVIEWS = 30;
const MAX_FAILED_PREVIEWS = 500;
const MAX_SHARED_ATTACHMENTS = 400;
const ATTACHMENT_PRESIGN_SAFETY_MARGIN_MS = 60_000;
const MIN_FRESH_ATTACHMENT_TTL_MS = 30_000;
const FALLBACK_ATTACHMENT_TTL_MS = 10 * 60 * 1000;
const LOCAL_PREVIEW_TTL_MS = 10 * 60 * 1000;
const LOCAL_PREVIEW_READY_REVOKE_MS = 5_000;
const MAX_SETTIMEOUT_DELAY_MS = 2_147_483_647;

function attachmentResolutionErrorMessage(code: string): string {
  switch (code) {
    case "NOT_FOUND":
      return t("agent.errors.attachmentNotFound");
    case "PERMISSION_DENIED":
      return t("agent.errors.attachmentPermissionDenied");
    case "FAILED_PRECONDITION":
      return t("agent.errors.attachmentUnavailable");
    case "INVALID_ARGUMENT":
      return t("agent.errors.attachmentInvalid");
    default:
      return t("agent.errors.attachmentLoadFailed");
  }
}

function attachmentResolutionError(code: string): DokodServerError {
  const message = attachmentResolutionErrorMessage(code);
  const reason = isDokodErrorReason(code) ? code : "INTERNAL";
  return localizeError(new DokodServerError(message, 200, reason), message);
}

function distinctPreviewUrl(url: string, previewUrl?: string): string | undefined {
  return previewUrl && previewUrl !== url ? previewUrl : undefined;
}

/**
 * Aligns attachment cache expiry to 60 seconds before the earliest signed URL
 * expiry (`expiresAt` and optional distinct `preview.expiresAt`).
 * When `expiresAt` is absent (e.g. during rolling upgrades), `url`
 * independently falls back to 10 minutes so a longer `preview.expiresAt` never
 * extends an unknown-TTL origin link. Freshly fetched server responses may pass
 * `minTtlMs` to avoid tight refresh loops under client-ahead clock skew.
 */
export function computeAttachmentCacheExpiresAt(
  attachment: {
    readonly url: string;
    readonly expiresAt?: string;
    readonly preview?: { readonly url: string; readonly expiresAt?: string };
  },
  options?: {
    readonly ignorePreview?: boolean;
    readonly now?: number;
    readonly minTtlMs?: number;
  },
): number {
  const now = options?.now ?? Date.now();
  const parsedDownload = attachment.expiresAt ? Date.parse(attachment.expiresAt) : NaN;
  let expiresAt =
    Number.isFinite(parsedDownload) && parsedDownload > 0
      ? parsedDownload - ATTACHMENT_PRESIGN_SAFETY_MARGIN_MS
      : now + FALLBACK_ATTACHMENT_TTL_MS;
  if (
    !options?.ignorePreview &&
    attachment.preview?.expiresAt &&
    distinctPreviewUrl(attachment.url, attachment.preview.url)
  ) {
    const parsedPreview = Date.parse(attachment.preview.expiresAt);
    if (Number.isFinite(parsedPreview) && parsedPreview > 0) {
      expiresAt = Math.min(expiresAt, parsedPreview - ATTACHMENT_PRESIGN_SAFETY_MARGIN_MS);
    }
  }
  if (options?.minTtlMs && options.minTtlMs > 0) {
    expiresAt = Math.max(expiresAt, now + options.minTtlMs);
  }
  return expiresAt;
}

function checkedAttachmentUrl(id: string, attachment: Pick<Attachment, "id">, raw: string): string {
  const url = new URL(raw);
  if (attachment.id !== id || url.protocol !== "https:" || url.username || url.password) {
    throw new Error(t("agent.errors.invalidAttachmentUrl"));
  }
  return url.href;
}

/**
 * What the page shows for an attachment: its screenshot, a WebP copy of a JPEG download, or the file
 * itself. Older browser screenshots kept a 1x copy, which is less sharp than the file.
 */
function shownAttachment(id: string, attachment: Attachment): SharedAttachmentRecord {
  const copy = attachment.screenshot;
  const { url, expiresAt, preview, width, height } =
    copy && (copy.width ?? 0) >= (attachment.width ?? Infinity)
      ? copy
      : { ...attachment, url: attachment.downloadUrl };
  const record: SharedAttachmentRecord = {
    id: attachment.id,
    threadId: attachment.threadId,
    name: attachment.name,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes,
    sha256: attachment.sha256,
    createdAt: attachment.createdAt,
    resourceId: attachment.resourceId,
    url: checkedAttachmentUrl(id, attachment, url),
    expiresAt,
    preview,
    screenshotAttachmentId: attachment.screenshotAttachmentId,
    width,
    height,
    durationMs: attachment.durationMs,
    documentTitle: attachment.documentTitle,
    ...(attachment.documentHeights?.length ? { documentHeights: attachment.documentHeights } : {}),
  };
  seedArtifactImageMetrics(`dokod:${record.id}`, record);
  return record;
}

interface AttachmentPreview {
  readonly url: string;
  readonly expiresAt?: string;
  /** The top of a long image, for chat cards that crop the rest away. */
  readonly top?: { readonly url: string };
}

export interface SharedAttachmentRecord {
  readonly id: string;
  readonly threadId?: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes?: string;
  readonly sha256?: string;
  readonly createdAt?: string;
  readonly resourceId?: string;
  readonly url: string;
  readonly expiresAt?: string;
  readonly preview?: AttachmentPreview;
  readonly screenshotAttachmentId?: string;
  readonly width?: number;
  readonly height?: number;
  readonly durationMs?: number;
  readonly documentTitle?: string;
  readonly documentHeights?: readonly DocumentHeight[];
}

type BatchReader = (
  ids: readonly string[],
  signal: AbortSignal,
) => Promise<readonly BatchResolvedAttachment[]>;

interface PendingBatchEntry {
  readonly promise: Promise<SharedAttachmentRecord>;
  readonly resolve: (value: SharedAttachmentRecord) => void;
  readonly reject: (error: unknown) => void;
}

export type SharedPreviewFailureResult =
  | { readonly status: "updated"; readonly expiresAt: number }
  | { readonly status: "expired" }
  | { readonly status: "missing" };

/**
 * Account-scoped bounded cache and microtask batcher of resolved attachment
 * metadata & signed URLs. Shared across Router threads, Task task threads,
 * hover prefetching, and Companion Sidebar preview panels so opening or
 * rendering attachments coalesces into `POST /v1/threads/attachments/batch-resolve`
 * and never pays duplicate RTTs.
 */
export class SharedAttachmentCache {
  private readonly lifetime = new AbortController();
  private readonly entries = new Map<
    string,
    { readonly attachment: SharedAttachmentRecord; readonly expiresAt: number }
  >();
  private readonly inFlight = new Map<string, Promise<SharedAttachmentRecord>>();
  private readonly pendingBatch = new Map<string, PendingBatchEntry>();
  private batchReader: BatchReader | null = null;
  private batchScheduled = false;
  private readonly failedPreviews = new Set<string>();
  private disposed = false;

  get(
    id: string,
  ): {
    readonly attachment: SharedAttachmentRecord;
    readonly previewFailed: boolean;
    readonly expiresAt: number;
  } | null {
    if (this.disposed || !id) return null;
    const existing = this.entries.get(id);
    if (!existing) return null;
    if (Date.now() >= existing.expiresAt) {
      this.entries.delete(id);
      return null;
    }
    this.entries.delete(id);
    this.entries.set(id, existing);
    return {
      attachment: existing.attachment,
      previewFailed: this.failedPreviews.has(id),
      expiresAt: existing.expiresAt,
    };
  }

  set(
    id: string,
    attachment: SharedAttachmentRecord,
    options?: { readonly expiresAt?: number },
  ): number {
    if (this.disposed || !id) return 0;
    const now = Date.now();
    const expiresAt =
      options?.expiresAt ??
      computeAttachmentCacheExpiresAt(attachment, {
        ignorePreview: this.failedPreviews.has(id),
        now,
        minTtlMs: MIN_FRESH_ATTACHMENT_TTL_MS,
      });
    this.entries.delete(id);
    if (expiresAt <= now) {
      return expiresAt;
    }
    this.entries.set(id, {
      attachment,
      expiresAt,
    });
    while (this.entries.size > MAX_SHARED_ATTACHMENTS) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return expiresAt;
  }

  invalidate(id: string): void {
    this.entries.delete(id);
    // A queued pendingBatch entry has not been dispatched yet and will make a
    // fresh network call when the microtask flushes; keep its inFlight promise
    // so concurrent forceRefresh callers join it instead of orphaning earlier
    // resolvers.
    if (!this.pendingBatch.has(id)) {
      this.inFlight.delete(id);
    }
  }

  markPreviewFailed(id: string): SharedPreviewFailureResult {
    if (this.disposed || !id) return { status: "missing" };
    this.failedPreviews.delete(id);
    this.failedPreviews.add(id);
    while (this.failedPreviews.size > MAX_FAILED_PREVIEWS) {
      const oldest = this.failedPreviews.values().next().value;
      if (oldest === undefined) break;
      this.failedPreviews.delete(oldest);
    }
    const existing = this.entries.get(id);
    if (!existing) return { status: "missing" };
    const now = Date.now();
    const recomputed = computeAttachmentCacheExpiresAt(existing.attachment, {
      ignorePreview: true,
      now,
    });
    if (recomputed > now) {
      this.entries.set(id, { attachment: existing.attachment, expiresAt: recomputed });
      return { status: "updated", expiresAt: recomputed };
    }
    if (existing.expiresAt > now) {
      return { status: "updated", expiresAt: existing.expiresAt };
    }
    this.entries.delete(id);
    return { status: "expired" };
  }

  isPreviewFailed(id: string): boolean {
    return this.failedPreviews.has(id);
  }

  /** Whether it is the picture of a page read here. */
  isScreenshot(id: string): boolean {
    for (const { attachment } of this.entries.values()) if (attachment.screenshotAttachmentId === id) return true;
    return false;
  }

  /**
   * Coalesces concurrent attachment resolves within the same microtask into
   * chunked `POST /v1/threads/attachments/batch-resolve` requests.
   */
  resolveOrBatch(id: string, batchReader: BatchReader): Promise<SharedAttachmentRecord> {
    if (!isValidAttachmentId(id)) {
      return Promise.reject(attachmentResolutionError("INVALID_ARGUMENT"));
    }
    const queued = this.pendingBatch.get(id);
    if (queued) {
      this.batchReader = batchReader;
      return queued.promise;
    }
    const pending = this.inFlight.get(id);
    if (pending) return pending;
    if (this.disposed) {
      return Promise.reject(new DOMException("Aborted", "AbortError"));
    }
    let resolveFn!: (value: SharedAttachmentRecord) => void;
    let rejectFn!: (error: unknown) => void;
    const promise = new Promise<SharedAttachmentRecord>((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });
    this.inFlight.set(id, promise);
    this.pendingBatch.set(id, { promise, resolve: resolveFn, reject: rejectFn });
    this.batchReader = batchReader;
    if (!this.batchScheduled) {
      this.batchScheduled = true;
      queueMicrotask(() => this.flushBatch());
    }
    return promise;
  }

  private flushBatch(): void {
    this.batchScheduled = false;
    const batch = [...this.pendingBatch.entries()];
    this.pendingBatch.clear();
    const reader = this.batchReader;
    if (batch.length === 0) return;
    if (this.disposed || !reader) {
      const err = new DOMException("Aborted", "AbortError");
      for (const [id, entry] of batch) {
        if (this.inFlight.get(id) === entry.promise) this.inFlight.delete(id);
        entry.reject(err);
      }
      return;
    }

    for (let offset = 0; offset < batch.length; offset += MAX_BATCH_RESOLVE_ATTACHMENTS) {
      const chunk = batch.slice(offset, offset + MAX_BATCH_RESOLVE_ATTACHMENTS);
      const ids = chunk.map(([id]) => id);
      void reader(ids, this.lifetime.signal)
        .then((items) => {
          const byId = new Map<string, BatchResolvedAttachment>();
          for (const item of items) {
            if (item.id) byId.set(item.id, item);
          }
          for (const [id, entry] of chunk) {
            const isCurrent = this.inFlight.get(id) === entry.promise;
            if (isCurrent) this.inFlight.delete(id);
            const resolved = byId.get(id);
            if (!resolved || resolved.errorCode || !resolved.attachment) {
              const code = resolved?.errorCode || "NOT_FOUND";
              entry.reject(attachmentResolutionError(code));
              continue;
            }
            try {
              const validated = shownAttachment(id, resolved.attachment);
              if (isCurrent && !this.disposed) {
                this.set(id, validated);
              }
              entry.resolve(validated);
            } catch (error) {
              entry.reject(error);
            }
          }
        })
        .catch((error) => {
          for (const [id, entry] of chunk) {
            if (this.inFlight.get(id) === entry.promise) this.inFlight.delete(id);
            entry.reject(error);
          }
        });
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.lifetime.abort();
    const err = new DOMException("Aborted", "AbortError");
    for (const [, entry] of this.pendingBatch) {
      entry.reject(err);
    }
    this.pendingBatch.clear();
    this.entries.clear();
    this.inFlight.clear();
    this.failedPreviews.clear();
  }
}

/** Page-owned access links are deliberately ephemeral; history persists only attachment IDs. */
export class HistoricalAttachmentService implements HistoricalAttachmentContract {
  readonly store = proxy<{
    items: Record<string, HistoricalAttachment>;
    localPreviews: Record<string, string>;
  }>({ items: {}, localPreviews: {} });
  private observation = new AbortController();
  private disposed = false;
  private readonly requests = new Map<string, Promise<void>>();
  private readonly contentRequests = new Map<
    string,
    Promise<{
      url: string;
      previewUrl?: string;
      topPreviewUrl?: string;
      fileName: string;
      mimeType: string;
      sizeBytes?: string;
      resourceId?: string;
      threadId?: string;
      screenshotAttachmentId?: string;
      width?: number;
      height?: number;
      durationMs?: number;
      documentTitle?: string;
      documentHeights?: readonly DocumentHeight[];
    }>
  >();
  /** Who waits for a content request that may look for this Mac's copy. */
  private readonly searches = new WeakMap<Promise<unknown>, { waiting: number; readonly stopped: AbortController }>();
  private readonly failedPreviews = new Set<string>();
  /** Uploads whose store item is this Mac's copy. */
  private readonly localCopies = new Set<string>();
  private readonly unfollowLocalFiles?: () => void;
  private readonly inFlight = new Set<Promise<void>>();
  private readonly expirations = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private readonly localPreviewTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  constructor(
    private readonly port: Pick<DokodPort, "attachment" | "batchResolveAttachments">,
    private readonly sharedCache?: SharedAttachmentCache,
    private readonly localFiles?: Pick<
      LocalRunFilesService,
      | "peek" | "read" | "download" | "forget" | "subscribe" | "peekUpload" | "readUpload" | "refuseUpload"
      | "linkDelivered" | "downloadUpload" | "copyUploadUrl" | "available" | "canLink"
    >,
    /** Finds the reply that delivered an attachment in another Thread, to show it from this Mac's copy. */
    private readonly deliveries?: Pick<AttachmentDeliveries, "possible" | "find">,
  ) {
    this.unfollowLocalFiles = localFiles?.subscribe(() => {
      // Whichever of the two an upload is no longer shown from is asked for again.
      for (const id of Object.keys(this.store.items)) {
        const copy = localFiles.peekUpload(id);
        // It says itself which one is shown.
        if (this.deliveries && this.contentRequests.has(id)) continue;
        if (this.localCopies.has(id) ? copy : copy === undefined) continue;
        this.localCopies.delete(id);
        this.clearItemExpiry(id);
        delete this.store.items[id];
      }
    });
  }
  private hasLocalCopy(id: string): boolean {
    return this.localFiles?.peekUpload(id) !== undefined;
  }
  /**
   * Whether this Mac's copy is to be tried before the upload is shown. An upload already shown stays,
   * and nothing is read, so a card can ask while it renders.
   */
  private triesLocalCopy(id: string, attachment: SharedAttachmentRecord): boolean {
    if (!this.deliveries || !this.localFiles || this.isStoreItemFresh(this.store.items[id])) return false;
    return this.hasLocalCopy(id) || (this.localFiles.canLink(id) && this.deliveries.possible(attachment));
  }
  /** Finding, reading and comparing this Mac's copy take no longer together than reading one alone may. */
  private async findLocalCopy(id: string, attachment: SharedAttachmentRecord, signal: AbortSignal): Promise<LocalUploadContent | null> {
    if (!this.deliveries || !this.localFiles) return null;
    const until = Date.now() + LOCAL_COPY_WAIT_MS;
    if (!this.hasLocalCopy(id)) {
      const delivery = await this.deliveries.find(attachment, until, signal);
      if (signal.aborted) return null;
      const inTime = Date.now() < until ? delivery : null;
      if (!this.localFiles.linkDelivered({ ...attachment, attachmentId: id }, inTime)) return null;
    }
    return this.readLocalCopy(id, undefined, until - Date.now());
  }
  /** This Mac's copy, once it was compared with the upload; null when the upload is shown. */
  private async readLocalCopy(id: string, signal?: AbortSignal, waitMs?: number): Promise<LocalUploadContent | null> {
    const reading = this.localFiles?.readUpload(id, waitMs);
    if (!reading) return null;
    const copy = await (signal ? awaitWithSignal(reading, signal) : reading);
    signal?.throwIfAborted();
    if (this.disposed) throw new DOMException("Aborted", "AbortError");
    // It may have been refused while this waited.
    if (!copy || this.localFiles?.peekUpload(id) !== copy) return null;
    if (this.store.items[id]?.url !== copy.url) {
      const { fileName: name, ...shown } = copy;
      this.clearItemExpiry(id);
      this.store.items[id] = { status: "ready", error: "", name, ...shown };
      this.localCopies.add(id);
    }
    return copy;
  }
  private scheduleLocalPreviewExpiry(id: string, delayMs: number): void {
    const existing = this.localPreviewTimers.get(id);
    if (existing) clearTimeout(existing);
    this.localPreviewTimers.delete(id);
    this.localPreviewTimers.set(
      id,
      setTimeout(() => {
        this.localPreviewTimers.delete(id);
        this.releaseLocalPreview(id);
      }, delayMs),
    );
  }
  setLocalPreview(id: string, url: string): void {
    if (this.disposed) return;
    const previous = this.store.localPreviews[id];
    if (previous && previous !== url) this.releaseLocalPreview(id);
    this.store.localPreviews[id] = url;
    this.scheduleLocalPreviewExpiry(id, LOCAL_PREVIEW_TTL_MS);
    while (this.localPreviewTimers.size > MAX_LOCAL_PREVIEWS) {
      const oldest = this.localPreviewTimers.keys().next().value;
      if (oldest === undefined || oldest === id) break;
      this.releaseLocalPreview(oldest);
    }
  }
  releaseLocalPreview(id: string): void {
    const timer = this.localPreviewTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      this.localPreviewTimers.delete(id);
    }
    const url = this.store.localPreviews[id];
    if (url?.startsWith("blob:")) {
      evictDecodedImage(url);
      URL.revokeObjectURL(url);
    }
    delete this.store.localPreviews[id];
  }
  private clearItemExpiry(id: string): void {
    const previous = this.expirations.get(id);
    if (previous) {
      clearTimeout(previous);
      this.expirations.delete(id);
    }
  }
  markPreviewFailed(id: string): void {
    if (this.disposed || !id || isLocalRunFileId(id)) return;
    const sharedResult = this.sharedCache?.markPreviewFailed(id);
    this.failedPreviews.delete(id);
    this.failedPreviews.add(id);
    while (this.failedPreviews.size > MAX_FAILED_PREVIEWS) {
      const oldest = this.failedPreviews.values().next().value;
      if (oldest === undefined) break;
      this.failedPreviews.delete(oldest);
    }
    const existing = this.store.items[id];
    if (existing?.status !== "ready") return;
    if (sharedResult?.status === "expired") {
      this.clearItemExpiry(id);
      delete this.store.items[id];
      return;
    }
    const nextExpiresAt =
      sharedResult?.status === "updated" ? sharedResult.expiresAt : existing.expiresAt;
    if (!existing.previewFailed || nextExpiresAt !== existing.expiresAt) {
      this.store.items[id] = {
        ...existing,
        previewFailed: true,
        expiresAt: nextExpiresAt,
      };
      if (nextExpiresAt !== undefined) {
        this.scheduleItemExpiry(id, nextExpiresAt);
      }
    }
  }
  private scheduleItemExpiry(id: string, expiresAt: number): void {
    this.clearItemExpiry(id);
    if (this.disposed) return;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) {
      const current = this.store.items[id];
      if (current?.status === "ready" && current.expiresAt === expiresAt) {
        delete this.store.items[id];
      }
      return;
    }
    const delay = Math.min(remaining, MAX_SETTIMEOUT_DELAY_MS);
    this.expirations.set(
      id,
      setTimeout(() => {
        this.expirations.delete(id);
        if (this.disposed) return;
        const current = this.store.items[id];
        if (!current || current.status !== "ready" || current.expiresAt !== expiresAt) return;
        if (Date.now() < expiresAt) {
          this.scheduleItemExpiry(id, expiresAt);
          return;
        }
        delete this.store.items[id];
      }, delay),
    );
  }
  private isStoreItemFresh(
    item: HistoricalAttachment | undefined,
  ): item is HistoricalAttachment & { status: "ready"; url: string; mimeType: string } {
    return Boolean(
      item?.status === "ready" &&
        item.url &&
        item.mimeType &&
        (item.expiresAt === undefined || Date.now() < item.expiresAt),
    );
  }
  private hydrateFromShared(id: string): boolean {
    if (this.disposed) return false;
    const current = this.store.items[id];
    if (this.isStoreItemFresh(current)) return true;
    if (current?.status === "ready") {
      this.clearItemExpiry(id);
      delete this.store.items[id];
    }
    const shared = this.sharedCache?.get(id);
    if (!shared || this.triesLocalCopy(id, shared.attachment)) return false;
    this.cacheReady(id, shared.attachment, { cachedExpiresAt: shared.expiresAt });
    return true;
  }
  peekContent(
    id: string,
  ): {
    url: string;
    previewUrl?: string;
    topPreviewUrl?: string;
    fileName: string;
    mimeType: string;
    sizeBytes?: string;
    resourceId?: string;
    threadId?: string;
    screenshotAttachmentId?: string;
    width?: number;
    height?: number;
    durationMs?: number;
    documentTitle?: string;
    documentHeights?: readonly DocumentHeight[];
  } | null {
    // Strictly read-only on this.store.items and this.expirations: callers invoke
    // peekContent() synchronously during React render.
    if (isLocalRunFileId(id)) return this.localFiles?.peek(id) ?? null;
    const copy = this.localFiles?.peekUpload(id);
    if (copy !== undefined) return copy;
    const item = this.store.items[id];
    if (this.isStoreItemFresh(item)) {
      const previewFailed =
        item.previewFailed ||
        this.failedPreviews.has(id) ||
        Boolean(this.sharedCache?.isPreviewFailed(id));
      return {
        url: item.url,
        previewUrl: previewFailed ? undefined : distinctPreviewUrl(item.url, item.previewUrl),
        topPreviewUrl: previewFailed ? undefined : item.topPreviewUrl,
        fileName: item.name ?? "",
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        resourceId: item.resourceId,
        threadId: item.threadId,
        screenshotAttachmentId: item.screenshotAttachmentId,
        width: item.width,
        height: item.height,
        durationMs: item.durationMs,
        documentTitle: item.documentTitle,
        ...(item.documentHeights?.length ? { documentHeights: item.documentHeights } : {}),
      };
    }
    const shared = this.sharedCache?.get(id);
    if (!shared || !shared.attachment.url || !shared.attachment.mimeType) return null;
    if (this.triesLocalCopy(id, shared.attachment)) return null;
    const previewFailed = shared.previewFailed || this.failedPreviews.has(id);
    return {
      url: shared.attachment.url,
      previewUrl: previewFailed
        ? undefined
        : distinctPreviewUrl(shared.attachment.url, shared.attachment.preview?.url),
      topPreviewUrl: previewFailed ? undefined : shared.attachment.preview?.top?.url,
      fileName: shared.attachment.name ?? "",
      mimeType: shared.attachment.mimeType,
      sizeBytes: shared.attachment.sizeBytes,
      resourceId: shared.attachment.resourceId,
      threadId: shared.attachment.threadId,
      screenshotAttachmentId: shared.attachment.screenshotAttachmentId || undefined,
      width: shared.attachment.width,
      height: shared.attachment.height,
      durationMs: shared.attachment.durationMs,
      documentTitle: shared.attachment.documentTitle,
      ...(shared.attachment.documentHeights?.length ? { documentHeights: shared.attachment.documentHeights } : {}),
    };
  }
  copyLocalUrl(id: string): string | undefined {
    return this.localFiles?.copyUploadUrl(id);
  }
  async resolveDownload(id: string, signal: AbortSignal) {
    if (this.disposed) throw new DOMException("Aborted", "AbortError");
    if (isLocalRunFileId(id)) {
      if (!this.localFiles) throw attachmentResolutionError("NOT_FOUND");
      return awaitWithSignal(this.localFiles.download(id), signal);
    }
    if (this.deliveries && this.localFiles?.available()) {
      // A file nothing showed yet is looked up first; whatever fails here, the upload is there to save.
      await this.resolveContent(id, signal).catch(() => undefined);
      signal.throwIfAborted();
      const copy = await this.localFiles.downloadUpload(id).catch(() => null);
      if (copy) return copy;
    }
    // Download links must never replace the media player's cached inline URL.
    const attachment = await this.port.attachment(id, signal, { download: true });
    return { url: checkedAttachmentUrl(id, attachment, attachment.downloadUrl), fileName: attachment.name };
  }

  /** Only the account cache is populated. No local file lookup or visible error on a speculative miss. */
  async prefetchContent(id: string) {
    if (this.disposed || !this.sharedCache || isLocalRunFileId(id) || this.hasLocalCopy(id)) return null;
    const cached = this.peekContent(id);
    if (cached || this.sharedCache.get(id)) return cached;
    await this.sharedCache.resolveOrBatch(id, this.port.batchResolveAttachments);
    return this.disposed ? null : this.peekContent(id);
  }

  async resolveContent(
    id: string,
    signal: AbortSignal,
    options?: { forceRefresh?: boolean },
  ) {
    if (this.disposed) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (isLocalRunFileId(id)) {
      // Asked for again because it could not be shown; the upload is all that is left to try.
      if (options?.forceRefresh) this.localFiles?.forget(id);
      return this.readLocalFile(id, signal);
    }
    if (options?.forceRefresh) this.localFiles?.refuseUpload(id);
    else if (this.hasLocalCopy(id)) {
      const copy = await this.readLocalCopy(id, signal);
      if (copy) return copy;
    }
    if (!isValidAttachmentId(id)) {
      const err = attachmentResolutionError("INVALID_ARGUMENT");
      this.clearItemExpiry(id);
      this.store.items[id] = {
        ...this.store.items[id],
        status: "error",
        error: errorMessage(err),
        expiresAt: undefined,
      };
      throw err;
    }
    if (!options?.forceRefresh) {
      this.hydrateFromShared(id);
      const cached = this.peekContent(id);
      if (cached) return cached;
      const pending = this.contentRequests.get(id);
      if (pending) return this.joinContent(id, pending, signal);
    } else {
      this.sharedCache?.invalidate(id);
      this.clearItemExpiry(id);
      this.store.items[id] = {
        ...this.store.items[id],
        status: "loading",
        error: "",
        url: undefined,
        expiresAt: undefined,
      };
      this.contentRequests.delete(id);
    }

    const observation = this.observation;
    const cached = options?.forceRefresh ? null : this.sharedCache?.get(id);
    const known = cached && this.triesLocalCopy(id, cached.attachment) ? cached : null;
    const readWork = known
      ? Promise.resolve(known.attachment)
      : this.sharedCache
      ? this.sharedCache.resolveOrBatch(id, this.port.batchResolveAttachments)
      : this.read(id, observation.signal);
    const search = { waiting: 0, stopped: new AbortController() };
    const work = readWork
      .then(async (attachment) => {
        const current = () => !observation.signal.aborted && observation === this.observation;
        if (current() && this.triesLocalCopy(id, attachment)) {
          const copy = await this.findLocalCopy(id, attachment, AbortSignal.any([observation.signal, search.stopped.signal]));
          if (copy) return copy;
          // Not decided, so it is looked for again when it is next shown.
          search.stopped.signal.throwIfAborted();
        }
        if (current()) this.cacheReady(id, attachment, { cachedExpiresAt: known?.expiresAt });
        const previewFailed =
          this.failedPreviews.has(id) || Boolean(this.sharedCache?.isPreviewFailed(id));
        const previewUrl = previewFailed
          ? undefined
          : distinctPreviewUrl(attachment.url, attachment.preview?.url);
        return {
          url: attachment.url,
          previewUrl,
          topPreviewUrl: previewFailed ? undefined : attachment.preview?.top?.url,
          fileName: attachment.name,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
          resourceId: attachment.resourceId,
          threadId: attachment.threadId,
          screenshotAttachmentId: attachment.screenshotAttachmentId || undefined,
          width: attachment.width,
          height: attachment.height,
          durationMs: attachment.durationMs,
          documentTitle: attachment.documentTitle,
          ...(attachment.documentHeights?.length ? { documentHeights: attachment.documentHeights } : {}),
        };
      })
      .catch((error) => {
        if (!search.stopped.signal.aborted && !observation.signal.aborted && observation === this.observation && !this.hasLocalCopy(id)) {
          this.clearItemExpiry(id);
          this.store.items[id] = {
            ...this.store.items[id],
            status: "error",
            error: errorMessage(error),
            expiresAt: undefined,
          };
        }
        throw error;
      })
      .finally(() => {
        if (this.contentRequests.get(id) === work) this.contentRequests.delete(id);
      });
    this.contentRequests.set(id, work);
    if (this.deliveries) this.searches.set(work, search);
    return this.joinContent(id, work, signal);
  }
  /** Looking for this Mac's copy ends with the last one who waits for it, and starts over for the next. */
  private joinContent<T>(id: string, work: Promise<T>, signal: AbortSignal): Promise<T> {
    const search = this.searches.get(work);
    if (search) {
      search.waiting += 1;
      const leave = () => {
        search.waiting -= 1;
        if (search.waiting > 0) return;
        search.stopped.abort();
        if (this.contentRequests.get(id) === work) this.contentRequests.delete(id);
      };
      const settled = () => signal.removeEventListener("abort", leave);
      if (signal.aborted) leave();
      else signal.addEventListener("abort", leave, { once: true });
      void work.then(settled, settled);
    }
    return awaitWithSignal(work, signal);
  }
  async resolveMany(ids: readonly string[], signal: AbortSignal): Promise<void> {
    if (this.disposed || signal.aborted || ids.length === 0) return;
    const pending: Array<Promise<unknown>> = [];
    const seen = new Set<string>();
    for (const rawId of ids) {
      const id = rawId.trim();
      if (!isValidAttachmentId(id) || seen.has(id)) continue;
      seen.add(id);
      if (this.hydrateFromShared(id) || this.peekContent(id)) continue;
      pending.push(this.deliveries && this.localFiles?.available() ? this.readDetails(id, signal) : this.resolveContent(id, signal));
    }
    if (pending.length === 0) return;
    await Promise.allSettled(pending);
  }
  async prepareDetails(id: string): Promise<void> {
    if (isLocalRunFileId(id) || !isValidAttachmentId(id) || !this.deliveries || !this.localFiles?.available()) return this.prepare(id);
    const { signal } = this.observation;
    try {
      const { name, mimeType, sizeBytes } = await this.readDetails(id, signal);
      this.store.items[id] ??= { status: "loading", error: "", name, mimeType, sizeBytes };
    } catch (error) {
      if (!signal.aborted) this.store.items[id] ??= { status: "error", error: errorMessage(error) };
    }
  }
  /**
   * Shows the upload unless this Mac may hold the file: that is only looked for once it comes on screen,
   * not for everything a page warms up.
   */
  private async readDetails(id: string, signal: AbortSignal): Promise<SharedAttachmentRecord> {
    const observation = this.observation;
    const attachment = this.sharedCache?.get(id)?.attachment ?? await awaitWithSignal(
      this.sharedCache?.resolveOrBatch(id, this.port.batchResolveAttachments) ?? this.read(id, observation.signal),
      signal,
    );
    if (observation === this.observation && !this.disposed && !this.hydrateFromShared(id) && !this.triesLocalCopy(id, attachment)) {
      this.cacheReady(id, attachment);
    }
    return attachment;
  }
  prepare(id: string, options?: { forceRefresh?: boolean }): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (isLocalRunFileId(id)) return this.prepareLocalFile(id);
    if (!options?.forceRefresh) {
      if (this.hasLocalCopy(id)) {
        return this.resolveContent(id, this.observation.signal).then(() => undefined, () => undefined);
      }
      if (this.hydrateFromShared(id)) return Promise.resolve();
      if (this.peekContent(id)) return Promise.resolve();
      const request = this.requests.get(id);
      if (request) return request;
    } else {
      this.sharedCache?.invalidate(id);
      this.requests.delete(id);
      this.contentRequests.delete(id);
    }
    if (!this.contentRequests.has(id)) {
      this.clearItemExpiry(id);
      const known = this.store.items[id];
      // A card goes on showing the details it already has.
      const details = known?.status === "loading" ? { name: known.name, mimeType: known.mimeType, sizeBytes: known.sizeBytes } : {};
      this.store.items[id] = { status: "loading", error: "", expiresAt: undefined, ...details };
    }
    const work = this.resolveContent(id, this.observation.signal, options)
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        if (this.requests.get(id) === work) this.requests.delete(id);
      });
    this.requests.set(id, work);
    this.inFlight.add(work);
    void work.finally(() => this.inFlight.delete(work));
    return work;
  }
  /** A panel that opens before anything read the file learns from the store that it can be shown. */
  private async prepareLocalFile(id: string): Promise<void> {
    if (this.peekContent(id)) return;
    try {
      const { url, fileName, mimeType, sizeBytes } = await this.readLocalFile(id, this.observation.signal);
      this.store.items[id] = { status: "ready", error: "", url, name: fileName, mimeType, sizeBytes };
    } catch (error) {
      if (this.observation.signal.aborted) return;
      this.store.items[id] = { status: "error", error: errorMessage(error) };
    }
  }
  private readLocalFile(id: string, signal: AbortSignal) {
    if (!this.localFiles) return Promise.reject(attachmentResolutionError("NOT_FOUND"));
    return awaitWithSignal(this.localFiles.read(id), signal);
  }
  private async read(id: string, signal: AbortSignal) {
    const attachment = await this.port.attachment(id, signal);
    return shownAttachment(id, attachment);
  }
  private cacheReady(
    id: string,
    attachment: {
      threadId?: string;
      name: string;
      mimeType: string;
      sizeBytes?: string;
      sha256?: string;
      createdAt?: string;
      resourceId?: string;
      url: string;
      expiresAt?: string;
      preview?: AttachmentPreview;
      screenshotAttachmentId?: string;
      width?: number;
      height?: number;
      durationMs?: number;
      documentTitle?: string;
      documentHeights?: readonly DocumentHeight[];
    },
    options?: { readonly cachedExpiresAt?: number },
  ): void {
    const previewFailed =
      this.failedPreviews.has(id) ||
      Boolean(this.sharedCache?.isPreviewFailed(id)) ||
      Boolean(this.store.items[id]?.previewFailed);
    const now = Date.now();
    const expiresAt =
      options?.cachedExpiresAt ??
      computeAttachmentCacheExpiresAt(attachment, {
        ignorePreview: previewFailed,
        now,
        minTtlMs: MIN_FRESH_ATTACHMENT_TTL_MS,
      });
    seedArtifactImageMetrics(`dokod:${id}`, attachment);
    if (options?.cachedExpiresAt === undefined) {
      this.sharedCache?.set(id, { id, ...attachment }, { expiresAt });
    }
    if (this.hasLocalCopy(id)) return;
    this.store.items[id] = {
      status: "ready",
      error: "",
      threadId: attachment.threadId,
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      resourceId: attachment.resourceId,
      url: attachment.url,
      previewUrl: distinctPreviewUrl(attachment.url, attachment.preview?.url),
      topPreviewUrl: attachment.preview?.top?.url,
      previewFailed,
      expiresAt,
      screenshotAttachmentId: attachment.screenshotAttachmentId || undefined,
      width: attachment.width,
      height: attachment.height,
      durationMs: attachment.durationMs,
      documentTitle: attachment.documentTitle,
      ...(attachment.documentHeights?.length ? { documentHeights: attachment.documentHeights } : {}),
    };
    if (this.store.localPreviews[id] && !attachment.mimeType.toLowerCase().startsWith("image/")) {
      this.scheduleLocalPreviewExpiry(id, LOCAL_PREVIEW_READY_REVOKE_MS);
    }
    this.scheduleItemExpiry(id, expiresAt);
  }
  clear(): void {
    this.observation.abort();
    this.observation = new AbortController();
    this.requests.clear();
    this.contentRequests.clear();
    for (const timeout of this.expirations.values()) clearTimeout(timeout);
    this.expirations.clear();
    for (const id of Object.keys(this.store.localPreviews)) this.releaseLocalPreview(id);
    this.store.items = {};
    this.localCopies.clear();
    this.store.localPreviews = {};
    this.failedPreviews.clear();
  }
  async settled(): Promise<void> {
    await Promise.allSettled([...this.inFlight]);
  }
  dispose(): void {
    this.disposed = true;
    this.unfollowLocalFiles?.();
    this.clear();
    this.observation.abort();
  }
}

function awaitWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}
