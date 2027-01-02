import { preloadChatImageUrl } from "../../../shared/chat/imagePreloadCache";
import {
  prefetchFileContent,
  resourceContentCacheKey,
  shouldSkipBackgroundPreload,
} from "../../../shared/fileContentPreloadCache";
import { warmFileViewerForResource } from "../../../shared/fileViewerCatalog";
import { warmWebsiteOrigin } from "../../../shared/websitePreconnect";
import type { RunOutputFile } from "../contract";
import type { PagePrefetchTargets } from "../domain/pageResourcePrefetch";
import type { HistoricalAttachmentService } from "./historicalAttachmentService";
import {
  cardImage,
  isImageMime,
  MAX_FRESH_ATTACHMENT_RESOLVES,
  MAX_FRESH_IMAGE_PRELOADS,
  runBoundedConcurrency,
  type ResolvedAttachment,
  type ResourcePrefetchHooks,
} from "./pageResourcePreloader";

const FRESH_PRELOAD_CONCURRENCY = 3;
const MAX_FRESH_DOCUMENT_BODIES = 4;
const MAX_FRESH_DRIVE_PREVIEWS = 4;
const MAX_FRESH_WEB_PREVIEWS = 4;

/** What the idle work for a new reply needs from its `PageResourcePreloader`, which loads this file only then. */
export interface FreshPreloadContext {
  readonly attachments: HistoricalAttachmentService;
  hooks(): ResourcePrefetchHooks | null;
  isDisposed(): boolean;
  preloadAttachments(
    threadId: string,
    targets: PagePrefetchTargets,
    signal: AbortSignal,
    enqueueImage: (url: string, artifactId?: string) => void,
    enqueueDocumentBody: (id: string, resolved: ResolvedAttachment) => void,
  ): Promise<void>;
}

export async function executeFreshReply(
  context: FreshPreloadContext,
  threadId: string,
  targets: PagePrefetchTargets,
  signal: AbortSignal,
): Promise<void> {
  const stopped = () => signal.aborted || context.isDisposed() || shouldSkipBackgroundPreload();
  if (stopped()) return;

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
    context.hooks()?.preloadPreviewPanel?.("attachment");
  }
  if (hasImages) {
    context.hooks()?.preloadPreviewPanel?.("lightbox");
  }
  if (hasWebsites) {
    context.hooks()?.preloadPreviewPanel?.("website");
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
    context.hooks()?.ensureDriveSummary?.(itemId);
    context.hooks()?.prefetchDrivePreview?.(itemId, {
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

  await context.preloadAttachments(threadId, targets, signal, enqueueImage, enqueueDocumentBody);
  await runBoundedConcurrency(
    tasks,
    FRESH_PRELOAD_CONCURRENCY,
    stopped,
  );
}

export async function executeFreshRunOutputs(
  context: FreshPreloadContext,
  files: readonly RunOutputFile[],
  signal: AbortSignal,
): Promise<void> {
  const stopped = () => signal.aborted || context.isDisposed() || shouldSkipBackgroundPreload();
  if (stopped()) return;

  context.hooks()?.preloadPreviewPanel?.("attachment");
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
    context.hooks()?.preloadPreviewPanel?.("lightbox");
  }

  const batch = idsToResolve
    .slice(0, MAX_FRESH_ATTACHMENT_RESOLVES)
    .filter((id) => !context.attachments.peekContent(id));
  if (batch.length > 0) {
    await context.attachments.resolveMany(batch, signal);
    if (signal.aborted || context.isDisposed()) return;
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
    const resolved = context.attachments.peekContent(id);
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
    stopped,
  );
}
