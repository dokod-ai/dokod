import { preloadChatImageUrl } from "../../../shared/chat/imagePreloadCache";
import { isLongImage } from "../../../shared/chat/longImage";
import {
  isSaveDataEnabled,
  prefetchFileContent,
  resourceContentCacheKey,
  shouldSkipBackgroundPreload,
} from "../../../shared/fileContentPreloadCache";
import { warmFileViewerForResource } from "../../../shared/fileViewerCatalog";
import { warmWebsiteOrigin } from "../../../shared/websitePreconnect";
import type { RunOutputFile } from "../contract";
import type { ConversationMessage } from "../domain/models";
import { extractPagePrefetchTargets, type PagePrefetchTargets } from "../domain/pageResourcePrefetch";
import type { HistoricalAttachmentService } from "./historicalAttachmentService";
import type { RunOutputsService } from "./runOutputsService";

type ResolvedAttachment = NonNullable<ReturnType<HistoricalAttachmentService["peekContent"]>>;

const PRELOAD_CONCURRENCY = 4;
const FRESH_PRELOAD_CONCURRENCY = 3;
const MAX_RUN_OUTPUT_RUNS = 6;
const MAX_DRIVE_SUMMARIES = 12;
const MAX_ATTACHMENT_RESOLVES = 24;
const MAX_IMAGE_PRELOADS = 20;
const MAX_FRESH_ATTACHMENT_RESOLVES = 8;
const MAX_FRESH_IMAGE_PRELOADS = 6;
const MAX_FRESH_DOCUMENT_BODIES = 4;
const MAX_FRESH_DRIVE_PREVIEWS = 4;
const MAX_FRESH_WEB_PREVIEWS = 4;
const MAX_FRESH_RUN_OUTPUTS = 2;
const MAX_WARMED_FRESH_KEYS = 128;
const IDLE_SCHEDULE_TIMEOUT_MS = 120;
const FALLBACK_SCHEDULE_DELAY_MS = 50;
const FRESH_IDLE_SCHEDULE_TIMEOUT_MS = 400;
const FRESH_FALLBACK_SCHEDULE_DELAY_MS = 80;

export type PreviewPanelKind = "attachment" | "website" | "lightbox";

export interface ResourcePrefetchHooks {
  ensureDriveSummary?(itemId: string): void;
  prefetchDrivePreview?(
    itemId: string,
    options?: {
      readonly preloadContent?: boolean;
      readonly priority?: "idle" | "intent";
    },
  ): void;
  preloadPreviewPanel?(
    kind: PreviewPanelKind,
    options?: { readonly includeDocumentViewer?: boolean },
  ): void;
}

function isImageMime(mimeType?: string): boolean {
  const normalized = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return normalized.startsWith("image/");
}

/** The image a chat card shows. The top of a long image carries no ID: its size is not the whole image's. */
function cardImage(image: ResolvedAttachment, id: string): [url: string, artifactId?: string] {
  const { topPreviewUrl, width = 0, height = 0 } = image;
  return topPreviewUrl && isLongImage({ width, height }, image.fileName, image.mimeType)
    ? [topPreviewUrl]
    : [image.previewUrl ?? image.url, id];
}

function scheduleLowPriority(
  run: () => void,
  timeoutMs = IDLE_SCHEDULE_TIMEOUT_MS,
  fallbackDelayMs = FALLBACK_SCHEDULE_DELAY_MS,
): () => void {
  if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
    const handle = window.requestIdleCallback(() => run(), {
      timeout: timeoutMs,
    });
    return () => window.cancelIdleCallback(handle);
  }
  const timer = setTimeout(run, fallbackDelayMs);
  return () => clearTimeout(timer);
}

function rememberBoundedKey(set: Set<string>, key: string, limit: number): void {
  if (set.has(key)) set.delete(key);
  set.add(key);
  while (set.size > limit) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
}

async function runBoundedConcurrency(
  tasks: readonly (() => Promise<void>)[],
  concurrency: number,
  isStopped: () => boolean,
): Promise<void> {
  if (tasks.length === 0 || isStopped()) return;
  let cursor = 0;
  const taskCount = Math.min(concurrency, tasks.length);
  await Promise.all(
    Array.from({ length: taskCount }, async () => {
      while (!isStopped()) {
        const next = cursor;
        cursor += 1;
        const task = tasks[next];
        if (!task) return;
        await task();
      }
    }),
  );
}

/**
 * Low-priority, bounded, cancellable preloader for conversation resources.
 * - `warmPage`: warms metadata, signed URLs, and image/cover pixels for initial
 *   or prefetched history pages — never downloads non-image document bodies.
 * - `warmFreshReply` / `warmRunOutputFiles`: warms viewer chunks, signed URLs,
 *   images, and bounded document/HTML bodies for newly completed assistant
 *   replies at browser idle time.
 * Never wakes or prolongs any sandbox, and skips background work under Data Saver.
 */
export class PageResourcePreloader {
  private hooks: ResourcePrefetchHooks | null = null;
  private visibleAbort: AbortController | null = null;
  private visibleWork: Promise<void> | null = null;
  private activeAbort: AbortController | null = null;
  private cancelScheduled: (() => void) | null = null;
  private freshAbort: AbortController | null = null;
  private cancelFreshScheduled: (() => void) | null = null;
  private pendingVisibleFreshRun: (() => void) | null = null;
  private releaseVisibilityListener: (() => void) | null = null;
  private readonly warmedPageKeys = new Set<string>();
  private readonly warmedFreshKeys = new Set<string>();
  private disposed = false;

  constructor(
    private readonly attachments: HistoricalAttachmentService,
    private readonly runOutputs: RunOutputsService,
  ) {}

  configure(hooks: ResourcePrefetchHooks): () => void {
    this.hooks = hooks;
    return () => {
      if (this.hooks === hooks) this.hooks = null;
    };
  }

  warmPage(input: {
    readonly pageKey: string;
    readonly threadId: string;
    readonly messages: readonly ConversationMessage[];
    readonly parentSignal: AbortSignal;
    readonly priority?: "visible" | "ahead";
  }): void {
    if (this.disposed || input.parentSignal.aborted || input.messages.length === 0) return;
    const priority = input.priority ?? "ahead";
    if (isSaveDataEnabled()) return;
    if (priority === "ahead" && shouldSkipBackgroundPreload()) return;
    if (this.warmedPageKeys.has(input.pageKey)) return;
    this.warmedPageKeys.add(input.pageKey);

    const origin = typeof window !== "undefined" ? window.location.origin : undefined;

    if (priority === "visible") {
      this.visibleAbort?.abort();
      const controller = new AbortController();
      this.visibleAbort = controller;
      const signal = AbortSignal.any([input.parentSignal, controller.signal]);
      const work = new Promise<void>((resolve) => {
        queueMicrotask(() => {
          if (this.disposed || signal.aborted) {
            resolve();
            return;
          }
          const targets = extractPagePrefetchTargets(input.messages, origin);
          void this.executePage(input.threadId, targets, signal, "visible").finally(resolve);
        });
      }).finally(() => {
        if (this.visibleAbort === controller) {
          this.visibleAbort = null;
        }
        if (this.visibleWork === work) {
          this.visibleWork = null;
        }
      });
      this.visibleWork = work;
      return;
    }

    this.cancelAhead();
    const controller = new AbortController();
    this.activeAbort = controller;
    const signal = AbortSignal.any([input.parentSignal, controller.signal]);

    this.cancelScheduled = scheduleLowPriority(() => {
      this.cancelScheduled = null;
      if (this.disposed || signal.aborted) return;
      const runAhead = () => {
        if (this.disposed || signal.aborted) return;
        const targets = extractPagePrefetchTargets(input.messages, origin);
        void this.executePage(input.threadId, targets, signal, "ahead").finally(() => {
          if (this.activeAbort === controller) {
            this.activeAbort = null;
          }
        });
      };
      if (this.visibleWork) {
        void this.visibleWork.finally(runAhead);
      } else {
        runAhead();
      }
    });
  }

  /**
   * Idle-scheduled preloader for artifacts produced by a newly completed
   * assistant reply. Warms preview chunks, viewer engines, signed URLs, images,
   * and bounded document/HTML bodies so clicking right after a reply opens
   * immediately. Never called for older history pages.
   */
  warmFreshReply(input: {
    readonly replyKey: string;
    readonly threadId: string;
    readonly messages: readonly ConversationMessage[];
    readonly parentSignal: AbortSignal;
  }): void {
    if (this.disposed || input.parentSignal.aborted || input.messages.length === 0) return;
    if (shouldSkipBackgroundPreload()) return;
    if (this.warmedFreshKeys.has(input.replyKey)) return;

    const origin = typeof window !== "undefined" ? window.location.origin : undefined;
    const targets = extractPagePrefetchTargets(input.messages, origin);
    const hasWork =
      targets.imageAttachmentIds.length > 0 ||
      targets.fileAttachmentIds.length > 0 ||
      targets.fileHints.length > 0 ||
      targets.directImageUrls.length > 0 ||
      targets.runOutputRefs.length > 0 ||
      targets.driveItemIds.length > 0 ||
      targets.webPreviewUrls.length > 0;
    if (!hasWork) return;

    rememberBoundedKey(this.warmedFreshKeys, input.replyKey, MAX_WARMED_FRESH_KEYS);
    this.scheduleFreshWork(input.parentSignal, (signal) =>
      this.executeFreshReply(input.threadId, targets, signal),
    );
  }

  /**
   * Idle-scheduled preloader for workspace `file://` outputs that just finished
   * publishing on the latest assistant run.
   */
  warmRunOutputFiles(input: {
    readonly threadId: string;
    readonly runId: string;
    readonly files: readonly RunOutputFile[];
    readonly parentSignal: AbortSignal;
  }): void {
    if (this.disposed || input.parentSignal.aborted || input.files.length === 0) return;
    if (shouldSkipBackgroundPreload()) return;

    const attachmentIds = input.files
      .map((file) => file.attachmentId.trim())
      .filter(Boolean)
      .slice(0, MAX_FRESH_ATTACHMENT_RESOLVES);
    if (attachmentIds.length === 0) return;

    const dedupeKey = `run-outputs:${input.threadId}:${input.runId}:${attachmentIds.join(",")}`;
    if (this.warmedFreshKeys.has(dedupeKey)) return;
    rememberBoundedKey(this.warmedFreshKeys, dedupeKey, MAX_WARMED_FRESH_KEYS);

    const files = input.files.slice(0, MAX_FRESH_ATTACHMENT_RESOLVES);
    this.scheduleFreshWork(input.parentSignal, (signal) =>
      this.executeFreshRunOutputs(files, signal),
    );
  }

  private scheduleFreshWork(
    parentSignal: AbortSignal,
    work: (signal: AbortSignal) => Promise<void>,
  ): void {
    this.cancelFresh();
    const startWhenVisible = () => {
      if (this.disposed || parentSignal.aborted || shouldSkipBackgroundPreload()) return;
      const controller = new AbortController();
      this.freshAbort = controller;
      const signal = AbortSignal.any([parentSignal, controller.signal]);
      this.cancelFreshScheduled = scheduleLowPriority(
        () => {
          this.cancelFreshScheduled = null;
          if (this.disposed || signal.aborted || shouldSkipBackgroundPreload()) return;
          void work(signal).finally(() => {
            if (this.freshAbort === controller) {
              this.freshAbort = null;
            }
          });
        },
        FRESH_IDLE_SCHEDULE_TIMEOUT_MS,
        FRESH_FALLBACK_SCHEDULE_DELAY_MS,
      );
    };

    if (typeof document !== "undefined" && document.hidden) {
      this.pendingVisibleFreshRun = startWhenVisible;
      const onVisibilityChange = () => {
        if (document.hidden) return;
        this.releaseVisibilityListener?.();
        this.releaseVisibilityListener = null;
        const pending = this.pendingVisibleFreshRun;
        this.pendingVisibleFreshRun = null;
        pending?.();
      };
      document.addEventListener("visibilitychange", onVisibilityChange);
      this.releaseVisibilityListener = () => {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      };
      return;
    }

    startWhenVisible();
  }

  private async executeFreshReply(
    threadId: string,
    targets: PagePrefetchTargets,
    signal: AbortSignal,
  ): Promise<void> {
    if (signal.aborted || this.disposed || shouldSkipBackgroundPreload()) return;

    const hasAttachmentsOrDocs =
      targets.fileAttachmentIds.length > 0 ||
      targets.fileHints.length > 0 ||
      targets.runOutputRefs.length > 0 ||
      targets.driveItemIds.length > 0;
    const hasImages =
      targets.imageAttachmentIds.length > 0 || targets.directImageUrls.length > 0;
    const hasWebsites = targets.webPreviewUrls.length > 0;

    // 1. Preload preview UI chunks, file viewer engines, and safe website origins
    // immediately in parallel with metadata resolution.
    if (hasAttachmentsOrDocs || hasImages) {
      this.hooks?.preloadPreviewPanel?.("attachment");
    }
    if (hasImages) {
      this.hooks?.preloadPreviewPanel?.("lightbox");
    }
    if (hasWebsites) {
      this.hooks?.preloadPreviewPanel?.("website");
      for (const previewUrl of targets.webPreviewUrls.slice(0, MAX_FRESH_WEB_PREVIEWS)) {
        if (signal.aborted) return;
        warmWebsiteOrigin(previewUrl);
      }
    }
    for (const hint of targets.fileHints.slice(0, MAX_FRESH_DOCUMENT_BODIES)) {
      if (signal.aborted) return;
      warmFileViewerForResource(hint.fileName, hint.mimeType);
    }

    // 2. Warm Drive item metadata + signed preview URLs + bounded content.
    for (const itemId of targets.driveItemIds.slice(0, MAX_FRESH_DRIVE_PREVIEWS)) {
      if (signal.aborted) return;
      this.hooks?.ensureDriveSummary?.(itemId);
      this.hooks?.prefetchDrivePreview?.(itemId, {
        preloadContent: true,
        priority: "idle",
      });
    }

    let imageBudget = MAX_FRESH_IMAGE_PRELOADS;
    let documentBudget = MAX_FRESH_DOCUMENT_BODIES;
    const preloadedImageUrls = new Set<string>();
    const preloadedDocUrls = new Set<string>();
    const tasks: Array<() => Promise<void>> = [];

    const enqueueImage = (url: string, artifactId?: string) => {
      const trimmed = url.trim();
      if (!trimmed || preloadedImageUrls.has(trimmed) || imageBudget <= 0) return;
      preloadedImageUrls.add(trimmed);
      imageBudget -= 1;
      tasks.push(() =>
        preloadChatImageUrl(trimmed, {
          ...(artifactId ? { artifactKey: `dokod:${artifactId}` } : {}),
          signal,
          priority: "idle",
        }),
      );
    };

    const enqueueDocumentBody = (id: string, resolved: ResolvedAttachment) => {
      const trimmed = resolved.url.trim();
      if (!trimmed || preloadedDocUrls.has(trimmed) || documentBudget <= 0) return;
      preloadedDocUrls.add(trimmed);
      documentBudget -= 1;
      warmFileViewerForResource(resolved.fileName, resolved.mimeType);
      const cacheKey =
        resourceContentCacheKey(resolved.resourceId) ?? `attachment:${id}`;
      tasks.push(async () => {
        await prefetchFileContent({
          url: trimmed,
          cacheKey,
          fileName: resolved.fileName,
          mimeType: resolved.mimeType,
          sizeBytes: resolved.sizeBytes,
          priority: "idle",
          signal,
        });
      });
    };

    await this.preloadAttachments(threadId, targets, signal, enqueueImage, enqueueDocumentBody);
    await runBoundedConcurrency(
      tasks,
      FRESH_PRELOAD_CONCURRENCY,
      () => signal.aborted || this.disposed || shouldSkipBackgroundPreload(),
    );
  }

  private async executeFreshRunOutputs(
    files: readonly RunOutputFile[],
    signal: AbortSignal,
  ): Promise<void> {
    if (signal.aborted || this.disposed || shouldSkipBackgroundPreload()) return;

    this.hooks?.preloadPreviewPanel?.("attachment");
    const idsToResolve: string[] = [];
    const seenIds = new Set<string>();
    let hasImage = false;
    for (const file of files) {
      if (isImageMime(file.mimeType)) {
        hasImage = true;
      } else {
        warmFileViewerForResource(file.name, file.mimeType);
      }
      if (file.attachmentId && !seenIds.has(file.attachmentId)) {
        seenIds.add(file.attachmentId);
        idsToResolve.push(file.attachmentId);
      }
      if (!isImageMime(file.mimeType) && file.screenshotAttachmentId && !seenIds.has(file.screenshotAttachmentId)) {
        seenIds.add(file.screenshotAttachmentId);
        idsToResolve.push(file.screenshotAttachmentId);
      }
    }
    if (hasImage) {
      this.hooks?.preloadPreviewPanel?.("lightbox");
    }

    const batch = idsToResolve
      .slice(0, MAX_FRESH_ATTACHMENT_RESOLVES)
      .filter((id) => !this.attachments.peekContent(id));
    if (batch.length > 0) {
      await this.attachments.resolveMany(batch, signal);
      if (signal.aborted || this.disposed) return;
    }

    let imageBudget = MAX_FRESH_IMAGE_PRELOADS;
    let documentBudget = MAX_FRESH_DOCUMENT_BODIES;
    const preloadedImageUrls = new Set<string>();
    const preloadedDocUrls = new Set<string>();
    const tasks: Array<() => Promise<void>> = [];

    const enqueueImage = (url: string, artifactId?: string) => {
      const trimmed = url.trim();
      if (!trimmed || preloadedImageUrls.has(trimmed) || imageBudget <= 0) return;
      preloadedImageUrls.add(trimmed);
      imageBudget -= 1;
      tasks.push(() =>
        preloadChatImageUrl(trimmed, {
          ...(artifactId ? { artifactKey: `dokod:${artifactId}` } : {}),
          signal,
          priority: "idle",
        }),
      );
    };

    for (const id of idsToResolve.slice(0, MAX_FRESH_ATTACHMENT_RESOLVES)) {
      const resolved = this.attachments.peekContent(id);
      if (!resolved) continue;
      if (isImageMime(resolved.mimeType)) {
        enqueueImage(...cardImage(resolved, id));
        continue;
      }
      const trimmedUrl = resolved.url.trim();
      if (!trimmedUrl || preloadedDocUrls.has(trimmedUrl) || documentBudget <= 0) continue;
      preloadedDocUrls.add(trimmedUrl);
      documentBudget -= 1;
      warmFileViewerForResource(resolved.fileName, resolved.mimeType);
      const cacheKey =
        resourceContentCacheKey(resolved.resourceId) ?? `attachment:${id}`;
      tasks.push(async () => {
        await prefetchFileContent({
          url: trimmedUrl,
          cacheKey,
          fileName: resolved.fileName,
          mimeType: resolved.mimeType,
          sizeBytes: resolved.sizeBytes,
          priority: "idle",
          signal,
        });
      });
    }

    await runBoundedConcurrency(
      tasks,
      FRESH_PRELOAD_CONCURRENCY,
      () => signal.aborted || this.disposed || shouldSkipBackgroundPreload(),
    );
  }

  private async executePage(
    threadId: string,
    targets: PagePrefetchTargets,
    signal: AbortSignal,
    pagePriority: "visible" | "ahead" = "ahead",
  ): Promise<void> {
    if (signal.aborted || this.disposed) return;
    const imagePriority = pagePriority === "visible" ? "intent" : "idle";

    // Warm Drive summary metadata (deduped and rate-bounded by DriveItemSummaryCatalog)
    // and preconnect embeddable external website preview origins (DNS-only for sandbox hosts).
    if (this.hooks?.ensureDriveSummary) {
      for (const itemId of targets.driveItemIds.slice(0, MAX_DRIVE_SUMMARIES)) {
        if (signal.aborted) return;
        this.hooks.ensureDriveSummary(itemId);
      }
    }
    for (const previewUrl of targets.webPreviewUrls.slice(0, 4)) {
      if (signal.aborted) return;
      warmWebsiteOrigin(previewUrl);
    }

    let imageBudget = MAX_IMAGE_PRELOADS;
    const preloadedImageUrls = new Set<string>();
    const preloadImage = async (url: string, artifactId?: string) => {
      const trimmed = url.trim();
      if (!trimmed || signal.aborted || this.disposed) return;
      if (preloadedImageUrls.has(trimmed) || imageBudget <= 0) return;
      preloadedImageUrls.add(trimmed);
      imageBudget -= 1;
      await preloadChatImageUrl(trimmed, {
        ...(artifactId ? { artifactKey: `dokod:${artifactId}` } : {}),
        signal,
        priority: imagePriority,
      });
    };

    const imagePreloadTasks: Array<() => Promise<void>> = [];
    await this.preloadAttachments(threadId, targets, signal, (url, id) => {
      imagePreloadTasks.push(() => preloadImage(url, id));
    });

    await runBoundedConcurrency(
      imagePreloadTasks,
      PRELOAD_CONCURRENCY,
      () => signal.aborted || this.disposed,
    );
  }

  private async preloadAttachments(
    threadId: string,
    targets: PagePrefetchTargets,
    signal: AbortSignal,
    enqueueImage: (url: string, artifactId?: string) => void,
    enqueueDocumentBody?: (id: string, resolved: ResolvedAttachment) => void,
  ): Promise<void> {
    const fresh = enqueueDocumentBody !== undefined;
    const resolveLimit = fresh ? MAX_FRESH_ATTACHMENT_RESOLVES : MAX_ATTACHMENT_RESOLVES;
    const imageLimit = fresh ? MAX_FRESH_IMAGE_PRELOADS : MAX_IMAGE_PRELOADS;
    const runLimit = fresh ? MAX_FRESH_RUN_OUTPUTS : MAX_RUN_OUTPUT_RUNS;
    const queuedResolveIds = new Set<string>();
    const claimBatchIds = (candidates: readonly string[]): string[] => {
      const batch: string[] = [];
      for (const rawId of candidates) {
        const id = rawId.trim();
        if (!id || signal.aborted || this.disposed) continue;
        if (this.attachments.peekContent(id)) continue;
        if (queuedResolveIds.has(id) || queuedResolveIds.size >= resolveLimit) continue;
        queuedResolveIds.add(id);
        batch.push(id);
      }
      return batch;
    };

    const imageIds = targets.imageAttachmentIds.slice(0, imageLimit);
    const fileIds = targets.fileAttachmentIds.slice(0, resolveLimit);
    const primaryIds = [...imageIds, ...fileIds];
    const initialBatch = claimBatchIds(primaryIds);
    const runOutputRefs = targets.runOutputRefs.slice(0, runLimit);

    const [, runOutputFilesList] = await Promise.all([
      initialBatch.length > 0 ? this.attachments.resolveMany(initialBatch, signal) : Promise.resolve(),
      Promise.all(
        runOutputRefs.map((ref) =>
          this.runOutputs.prefetch(ref.threadId ?? threadId, ref.runId, signal),
        ),
      ),
    ]);
    if (signal.aborted || this.disposed) return;

    const followUpCandidates: string[] = [];
    const seenPrimaryIds = new Set(primaryIds);
    const collectAttachment = (id: string, covers: string[]) => {
      const resolved = this.attachments.peekContent(id);
      if (!resolved) return;
      if (isImageMime(resolved.mimeType)) {
        enqueueImage(...cardImage(resolved, id));
      } else {
        if (resolved.screenshotAttachmentId) covers.push(resolved.screenshotAttachmentId);
        enqueueDocumentBody?.(id, resolved);
      }
    };

    for (const id of seenPrimaryIds) collectAttachment(id, followUpCandidates);

    for (const file of runOutputFilesList.flat()) {
      if (!isImageMime(file.mimeType) && file.screenshotAttachmentId) {
        followUpCandidates.push(file.screenshotAttachmentId);
      }
      if (fresh ? file.attachmentId : isImageMime(file.mimeType) || !file.sizeBytes) {
        followUpCandidates.push(file.attachmentId);
      }
    }

    const uniqueFollowUpIds = [...new Set(followUpCandidates)].filter(
      (id) => !fresh || !seenPrimaryIds.has(id),
    );
    const followUpBatch = claimBatchIds(uniqueFollowUpIds);
    if (followUpBatch.length > 0) {
      await this.attachments.resolveMany(followUpBatch, signal);
      if (signal.aborted || this.disposed) return;
    }

    const extraCovers: string[] = [];
    for (const id of uniqueFollowUpIds) collectAttachment(id, extraCovers);

    const extraCoverBatch = claimBatchIds(extraCovers);
    if (extraCoverBatch.length > 0) {
      await this.attachments.resolveMany(extraCoverBatch, signal);
      if (signal.aborted || this.disposed) return;
    }
    for (const id of new Set(extraCovers)) {
      const resolved = this.attachments.peekContent(id);
      if (resolved && isImageMime(resolved.mimeType)) {
        enqueueImage(...cardImage(resolved, id));
      }
    }

    for (const url of targets.directImageUrls.slice(0, imageLimit)) {
      enqueueImage(url);
    }
  }

  private cancelAhead(): void {
    if (this.cancelScheduled) {
      this.cancelScheduled();
      this.cancelScheduled = null;
    }
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
  }

  private cancelFresh(): void {
    if (this.releaseVisibilityListener) {
      this.releaseVisibilityListener();
      this.releaseVisibilityListener = null;
    }
    this.pendingVisibleFreshRun = null;
    if (this.cancelFreshScheduled) {
      this.cancelFreshScheduled();
      this.cancelFreshScheduled = null;
    }
    if (this.freshAbort) {
      this.freshAbort.abort();
      this.freshAbort = null;
    }
  }

  cancel(): void {
    this.cancelAhead();
    this.cancelFresh();
    if (this.visibleAbort) {
      this.visibleAbort.abort();
      this.visibleAbort = null;
    }
    this.visibleWork = null;
  }

  clear(): void {
    this.cancel();
    this.warmedPageKeys.clear();
    this.warmedFreshKeys.clear();
  }

  dispose(): void {
    this.disposed = true;
    this.clear();
  }
}
