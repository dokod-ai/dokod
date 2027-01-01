import {
  isSaveDataEnabled,
  shouldSkipBackgroundPreload,
} from "../fileContentPreloadCache";
import { onLocalReadCacheCleared } from "../localReadCache";
import {
  PreloadScheduler,
  hasActiveHighPreloads,
  preemptAllIdlePreloads,
  registerIdlePreemptor,
  type PreloadPriority,
} from "../preloadScheduler";

export const MAX_MEDIA_CACHE_ENTRIES = 500;
const FAILED_IMAGE_TTL_MS = 30_000;
const MAX_FAILED_IMAGE_ENTRIES = 200;
const MAX_CONCURRENT_INTENT_PRELOADS = 4;
const MAX_CONCURRENT_IDLE_PRELOADS = 3;
const IMAGE_PRELOAD_TIMEOUT_MS = 15_000;

export type ImagePreloadPriority = PreloadPriority;

export const decodedImageMetricsCache = new Map<
  string,
  { width: number; height: number } | null
>();

export const artifactImageMetricsCache = new Map<
  string,
  { width: number; height: number }
>();

const inflightImagePreloads = new Map<string, Promise<void>>();
const failedImageCache = new Map<string, number>();

const imagePreloadScheduler = new PreloadScheduler({
  maxIntent: MAX_CONCURRENT_INTENT_PRELOADS,
  maxIdle: MAX_CONCURRENT_IDLE_PRELOADS,
});
registerIdlePreemptor(() => imagePreloadScheduler.preemptIdle());
let cacheGeneration = 0;

export function setBoundedMapEntry<K, V>(
  map: Map<K, V>,
  key: K,
  value: V,
  limit = MAX_MEDIA_CACHE_ENTRIES,
): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export function isImageDecoded(url: string | null | undefined): boolean {
  const trimmed = url?.trim();
  if (!trimmed) return false;
  return decodedImageMetricsCache.has(trimmed);
}

export function peekImageMetrics(
  url?: string | null,
  artifactKey?: string | null,
): { width: number; height: number } | null {
  const trimmed = url?.trim();
  if (trimmed) {
    const cached = decodedImageMetricsCache.get(trimmed);
    if (cached) return cached;
  }
  const key = artifactKey?.trim();
  if (key) {
    return artifactImageMetricsCache.get(key) ?? null;
  }
  return null;
}

/**
 * Seeds physical dimensions known from server metadata for an artifact key
 * without marking any URL as decoded in browser memory.
 */
export function seedArtifactImageMetrics(
  artifactKey: string | null | undefined,
  metrics: { readonly width?: number; readonly height?: number } | null | undefined,
): void {
  const key = artifactKey?.trim();
  if (!key || !metrics?.width || !metrics?.height || metrics.width <= 0 || metrics.height <= 0) {
    return;
  }
  const existing = artifactImageMetricsCache.get(key);
  if (existing && existing.width === metrics.width && existing.height === metrics.height) {
    return;
  }
  setBoundedMapEntry(artifactImageMetricsCache, key, {
    width: metrics.width,
    height: metrics.height,
  });
}

export function markImageDecoded(
  url: string,
  metrics: { width: number; height: number } | null,
  artifactKey?: string,
): void {
  const trimmed = url.trim();
  if (!trimmed) return;
  failedImageCache.delete(trimmed);
  const existing = decodedImageMetricsCache.get(trimmed);
  const validMetrics =
    metrics && metrics.width > 0 && metrics.height > 0
      ? { width: metrics.width, height: metrics.height }
      : (existing ?? null);
  setBoundedMapEntry(decodedImageMetricsCache, trimmed, validMetrics);
  const key = artifactKey?.trim();
  if (key && validMetrics) {
    setBoundedMapEntry(artifactImageMetricsCache, key, validMetrics);
  }
}

export function evictDecodedImage(url: string | null | undefined): void {
  const trimmed = url?.trim();
  if (!trimmed) return;
  decodedImageMetricsCache.delete(trimmed);
}

function isRecentlyFailed(url: string): boolean {
  const failedAt = failedImageCache.get(url);
  if (failedAt === undefined) return false;
  if (Date.now() - failedAt >= FAILED_IMAGE_TTL_MS) {
    failedImageCache.delete(url);
    return false;
  }
  return true;
}

/**
 * Warms the browser image cache and shared decoded dimension cache ahead of
 * scroll-in or modal open so images and cover cards render without loading flashes
 * or layout shift.
 */
export function preloadChatImageUrl(
  url: string,
  options?: {
    readonly artifactKey?: string;
    readonly signal?: AbortSignal;
    readonly priority?: ImagePreloadPriority;
    readonly timeoutMs?: number;
  },
): Promise<void> {
  const trimmed = url.trim();
  const signal = options?.signal;
  const priority = options?.priority ?? "idle";
  const timeoutMs = Math.max(1, options?.timeoutMs ?? IMAGE_PRELOAD_TIMEOUT_MS);
  if (priority !== "high" && isSaveDataEnabled()) {
    return Promise.resolve();
  }
  if (priority === "idle" && shouldSkipBackgroundPreload()) {
    return Promise.resolve();
  }
  if (!trimmed || typeof Image === "undefined" || signal?.aborted) {
    return Promise.resolve();
  }
  const artifactKey = options?.artifactKey?.trim() || undefined;
  if (decodedImageMetricsCache.has(trimmed)) {
    const cached = decodedImageMetricsCache.get(trimmed);
    if (artifactKey && cached) {
      setBoundedMapEntry(artifactImageMetricsCache, artifactKey, cached);
    }
    return Promise.resolve();
  }
  if (priority === "idle" && isRecentlyFailed(trimmed)) {
    return Promise.resolve();
  }
  const existing = inflightImagePreloads.get(trimmed);
  if (existing) {
    imagePreloadScheduler.promote(trimmed, priority);
    if (priority === "high" && hasActiveHighPreloads()) {
      preemptAllIdlePreloads();
    }
    return existing.then(() => {
      if (artifactKey) {
        const next = decodedImageMetricsCache.get(trimmed);
        if (next) setBoundedMapEntry(artifactImageMetricsCache, artifactKey, next);
      }
    });
  }

  const generation = cacheGeneration;
  let resolveWork!: () => void;
  const work = new Promise<void>((resolve) => {
    resolveWork = resolve;
  });
  inflightImagePreloads.set(trimmed, work);

  let workSettled = false;
  const settleWork = () => {
    if (workSettled) return;
    workSettled = true;
    if (inflightImagePreloads.get(trimmed) === work) {
      inflightImagePreloads.delete(trimmed);
    }
    resolveWork();
  };

  const enqueued = imagePreloadScheduler.enqueue({
    key: trimmed,
    priority,
    signal,
    onCancel: settleWork,
    onSettled: settleWork,
    run: (preemptSignal, finishTask) =>
      new Promise<void>((resolveTask) => {
        if (
          generation !== cacheGeneration ||
          signal?.aborted ||
          preemptSignal.aborted
        ) {
          finishTask();
          resolveTask();
          return;
        }
        const img = new Image();
        img.referrerPolicy = "no-referrer";
        img.decoding = "async";
        if ("fetchPriority" in img) {
          (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority =
            priority === "idle" ? "low" : "high";
        }
        let settled = false;
        let timedOut = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          img.onload = null;
          img.onerror = null;
          signal?.removeEventListener("abort", onAbort);
          preemptSignal.removeEventListener("abort", onAbort);
          finishTask();
          resolveTask();
        };
        const onAbort = () => {
          img.onload = null;
          img.onerror = null;
          img.src = "";
          finish();
        };
        const timeout = setTimeout(() => {
          if (settled) return;
          timedOut = true;
          if (
            generation === cacheGeneration &&
            !signal?.aborted &&
            !preemptSignal.aborted
          ) {
            setBoundedMapEntry(
              failedImageCache,
              trimmed,
              Date.now(),
              MAX_FAILED_IMAGE_ENTRIES,
            );
          }
          img.onload = null;
          img.onerror = null;
          img.src = "";
          finish();
        }, timeoutMs);
        signal?.addEventListener("abort", onAbort, { once: true });
        preemptSignal.addEventListener("abort", onAbort, { once: true });
        img.onload = () => {
          const width = img.naturalWidth;
          const height = img.naturalHeight;
          const record = () => {
            if (
              !settled &&
              !timedOut &&
              generation === cacheGeneration &&
              !signal?.aborted &&
              !preemptSignal.aborted
            ) {
              const metrics = width > 0 && height > 0 ? { width, height } : null;
              markImageDecoded(trimmed, metrics, artifactKey);
            }
            finish();
          };
          if (typeof img.decode === "function") {
            void img
              .decode()
              .catch(() => undefined)
              .finally(record);
          } else {
            record();
          }
        };
        img.onerror = () => {
          if (
            !settled &&
            !timedOut &&
            generation === cacheGeneration &&
            !signal?.aborted &&
            !preemptSignal.aborted
          ) {
            setBoundedMapEntry(
              failedImageCache,
              trimmed,
              Date.now(),
              MAX_FAILED_IMAGE_ENTRIES,
            );
          }
          finish();
        };
        img.src = trimmed;
      }),
  });

  if (!enqueued) {
    settleWork();
    return work;
  }

  if (priority === "high" && hasActiveHighPreloads()) {
    preemptAllIdlePreloads();
  }

  return work;
}

export function clearImagePreloadCache(): void {
  cacheGeneration += 1;
  imagePreloadScheduler.clear();
  decodedImageMetricsCache.clear();
  artifactImageMetricsCache.clear();
  inflightImagePreloads.clear();
  failedImageCache.clear();
}

onLocalReadCacheCleared(clearImagePreloadCache);
