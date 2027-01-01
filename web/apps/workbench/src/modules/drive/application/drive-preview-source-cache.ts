import type { PreviewSource } from "../ports/preview";

export const PRESIGN_EXPIRY_SAFETY_MARGIN_MS = 60_000;
export const FALLBACK_PREVIEW_SOURCE_TTL_MS = 2 * 60_000;
export const MAX_CACHED_PREVIEW_SOURCES = 48;

export interface CachedPreviewSourceEntry {
  source: PreviewSource;
  savedAt: number;
  expiresAt: number;
  supported?: boolean;
  htmlEndpoint?: string;
}

/**
 * Aligns preview source cache TTL to 60 seconds before the earliest presigned
 * URL expiry (`source.expiresAt` and optional `source.preview.expiresAt`),
 * falling back to 2 minutes only when no valid expiry timestamp is present.
 */
export function computePreviewSourceExpiresAt(
  source: PreviewSource,
  now = Date.now(),
): number {
  const candidates: number[] = [];
  if (source.expiresAt) {
    const parsed = Date.parse(source.expiresAt);
    if (Number.isFinite(parsed) && parsed > 0) {
      candidates.push(parsed - PRESIGN_EXPIRY_SAFETY_MARGIN_MS);
    }
  }
  if (source.preview?.expiresAt && source.preview.url !== source.url) {
    const parsed = Date.parse(source.preview.expiresAt);
    if (Number.isFinite(parsed) && parsed > 0) {
      candidates.push(parsed - PRESIGN_EXPIRY_SAFETY_MARGIN_MS);
    }
  }
  if (candidates.length > 0) {
    return Math.min(...candidates);
  }
  return now + FALLBACK_PREVIEW_SOURCE_TTL_MS;
}

/**
 * Account-scoped true-LRU bounded cache & in-flight deduplicator for Drive
 * preview sources. Shared between DriveService (Drive page) and
 * DriveItemViewerService (global lightbox & companion sidebar) so hovering or
 * opening in one surface eliminates the signing RTT in every other surface.
 */
export class DrivePreviewSourceCache {
  declare readonly _serviceBrand: undefined;
  private readonly entries = new Map<string, CachedPreviewSourceEntry>();
  private readonly inflight = new Map<string, Promise<PreviewSource>>();
  private readonly maxEntries: number;
  private disposed = false;

  constructor(maxEntries = MAX_CACHED_PREVIEW_SOURCES) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  peekEntry(itemId: string, now = Date.now()): CachedPreviewSourceEntry | null {
    if (this.disposed || !itemId) return null;
    const entry = this.entries.get(itemId);
    if (!entry) return null;
    if (now >= entry.expiresAt) {
      this.entries.delete(itemId);
      return null;
    }
    // Touch true-LRU recency order on read hit.
    this.entries.delete(itemId);
    this.entries.set(itemId, entry);
    return entry;
  }

  peek(itemId: string, now = Date.now()): PreviewSource | null {
    return this.peekEntry(itemId, now)?.source ?? null;
  }

  set(
    itemId: string,
    source: PreviewSource,
    now = Date.now(),
  ): CachedPreviewSourceEntry | null {
    if (this.disposed || !itemId) return null;
    const expiresAt = computePreviewSourceExpiresAt(source, now);
    this.entries.delete(itemId);
    if (expiresAt <= now) {
      return null;
    }
    const entry: CachedPreviewSourceEntry = {
      source,
      savedAt: now,
      expiresAt,
    };
    this.entries.set(itemId, entry);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (!oldest) break;
      this.entries.delete(oldest);
    }
    return entry;
  }

  getOrLoad(
    itemId: string,
    loader: () => Promise<PreviewSource>,
    force = false,
  ): Promise<PreviewSource> {
    if (force) {
      this.entries.delete(itemId);
    } else {
      const cached = this.peek(itemId);
      if (cached) return Promise.resolve(cached);
      const pending = this.inflight.get(itemId);
      if (pending) return pending;
    }
    const work = loader().then((source) => {
      if (!this.disposed) {
        this.set(itemId, source);
      }
      return source;
    });
    this.inflight.set(itemId, work);
    void work
      .finally(() => {
        if (this.inflight.get(itemId) === work) {
          this.inflight.delete(itemId);
        }
      })
      .catch(() => {});
    return work;
  }

  dispose(): void {
    this.disposed = true;
    this.entries.clear();
    this.inflight.clear();
  }
}
