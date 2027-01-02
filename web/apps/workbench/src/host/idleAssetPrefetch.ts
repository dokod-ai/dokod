import type { WorkbenchSurface } from "../modules/agent/contract";
import { shouldSkipBackgroundPreload } from "../shared/fileContentPreloadCache";
import { observeUserTypingActivity, startIdlePreloadQueue } from "../shared/idlePreloadQueue";
import {
  DEFAULT_IDLE_PREFETCH_BATCH_GZIP_BYTES,
  DEFAULT_TIER_3_ENGINE_IDLE_DELAY_MS,
  buildTieredIdlePrefetchPlan,
  groupIdlePrefetchBatches,
  isStaticAssetAlreadyLoaded,
  prefetchStaticAssetBatch,
} from "../shared/surfaceAssetPrefetch";

/** Fetches the static assets reachable from `surface` while the user is idle. Returns what stops it. */
export function startIdleAssetPrefetch(surface: WorkbenchSurface, signal: AbortSignal): () => void {
  const batches = groupIdlePrefetchBatches(
    buildTieredIdlePrefetchPlan(surface, undefined, undefined, { includeTier1: false }),
    { batchGzipBytes: DEFAULT_IDLE_PREFETCH_BATCH_GZIP_BYTES },
  );
  if (batches.length === 0) return () => undefined;
  const typingActivity = observeUserTypingActivity({ quietWindowMs: 800 });
  const queue = startIdlePreloadQueue({
    items: batches,
    maxConcurrent: 1,
    maxItems: batches.length,
    initialDelayMs: 1200,
    stepGapMs: 120,
    getStepGapMs: (nextBatch, completedBatch) =>
      nextBatch.phase === "engine" && completedBatch.phase !== "engine"
        ? DEFAULT_TIER_3_ENGINE_IDLE_DELAY_MS
        : 120,
    shouldSkip: () =>
      signal.aborted ||
      shouldSkipBackgroundPreload() ||
      (typeof document !== "undefined" && document.visibilityState === "hidden"),
    shouldSkipItem: (batch) => batch.assets.every((asset) => isStaticAssetAlreadyLoaded(asset.href)),
    getDeferDelayMs: () => typingActivity.getDeferDelayMs(),
    signal,
    run: (batch, batchSignal) => prefetchStaticAssetBatch(batch.assets, batchSignal),
  });
  return () => {
    queue.cancel();
    typingActivity.dispose();
  };
}
