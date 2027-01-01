import { downloadFileContent } from "@dokod/sdk/transfers";
import { onLocalReadCacheCleared } from "./localReadCache";
import {
  PreloadScheduler,
  hasActiveHighPreloads,
  preemptAllIdlePreloads,
  registerIdlePreemptor,
  type PreloadPriority,
} from "./preloadScheduler";

/**
 * Maximum byte size for a single prefetched document/HTML body (2 MiB).
 * Covers HTML pages, Markdown, code, JSON, CSV, and typical PDF/Office reports
 * while refusing large binaries or media.
 */
export const MAX_PREFETCH_FILE_BYTES = 2 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 24;
const MAX_CACHE_TOTAL_BYTES = 16 * 1024 * 1024;
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CONCURRENT_PREFETCHES = 2;
const FETCH_TIMEOUT_MS = 15_000;

export type FileContentPreloadPriority = PreloadPriority;

const PREFETCHABLE_DOCUMENT_EXTS = new Set([
  "html",
  "htm",
  "xhtml",
  "md",
  "mdx",
  "markdown",
  "txt",
  "text",
  "log",
  "csv",
  "tsv",
  "json",
  "jsonc",
  "jsonl",
  "yaml",
  "yml",
  "toml",
  "xml",
  "ini",
  "conf",
  "env",
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "rtf",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "css",
  "scss",
  "sass",
  "less",
  "py",
  "go",
  "rs",
  "java",
  "kt",
  "kts",
  "c",
  "cc",
  "cpp",
  "h",
  "hpp",
  "cs",
  "rb",
  "php",
  "swift",
  "dart",
  "sh",
  "bash",
  "zsh",
  "sql",
  "graphql",
  "gql",
  "vue",
  "svelte",
  "proto",
  "diff",
  "patch",
]);

const PREFETCHABLE_DOCUMENT_MIMES = new Set([
  "application/pdf",
  "application/json",
  "application/ld+json",
  "application/xml",
  "application/xhtml+xml",
  "application/javascript",
  "application/x-javascript",
  "application/typescript",
  "application/x-yaml",
  "application/yaml",
  "application/rtf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

import {
  isSaveDataEnabled,
  shouldSkipBackgroundPreload,
} from "./backgroundPreloadPolicy";
export { isSaveDataEnabled, shouldSkipBackgroundPreload };

/** Builds a stable content cache key backed by a resource ID. */
export function resourceContentCacheKey(resourceId?: string | null): string | undefined {
  const trimmed = resourceId?.trim();
  return trimmed ? `resource:${trimmed}` : undefined;
}

/** Builds a stable content cache key backed by a Drive item ID and revision ID. */
export function driveRevisionContentCacheKey(
  itemId?: string | null,
  revisionId?: string | null,
): string | undefined {
  const id = itemId?.trim();
  const revision = revisionId?.trim();
  return id && revision ? `drive:${id}@${revision}` : undefined;
}

function normalizeStableCacheKey(cacheKey?: string | null): string | null {
  const trimmed = cacheKey?.trim();
  return trimmed ? trimmed : null;
}

function extensionOf(fileName: string): string {
  const clean = fileName.split(/[?#]/u, 1)[0]?.trim() ?? "";
  const base = clean.split(/[\\/]/u).pop() ?? clean;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function isPrefetchableDocumentContent(
  fileName: string,
  mimeType?: string,
): boolean {
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (
    normalizedMime.startsWith("image/") ||
    normalizedMime.startsWith("video/") ||
    normalizedMime.startsWith("audio/")
  ) {
    return false;
  }
  if (normalizedMime.startsWith("text/") || PREFETCHABLE_DOCUMENT_MIMES.has(normalizedMime)) {
    return true;
  }
  const ext = extensionOf(fileName);
  return ext ? PREFETCHABLE_DOCUMENT_EXTS.has(ext) : false;
}

function parsePositiveByteSize(sizeBytes?: string | number | bigint): number | null {
  if (typeof sizeBytes === "bigint") {
    if (sizeBytes < 0n || sizeBytes > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(sizeBytes);
  }
  if (typeof sizeBytes === "number") {
    return Number.isFinite(sizeBytes) && sizeBytes >= 0 ? Math.floor(sizeBytes) : null;
  }
  if (typeof sizeBytes === "string") {
    const trimmed = sizeBytes.trim();
    if (/^\d+$/u.test(trimmed)) {
      const parsed = Number(trimmed);
      return Number.isSafeInteger(parsed) ? parsed : Number.POSITIVE_INFINITY;
    }
  }
  return null;
}

function normalizePrefetchUrl(rawUrl?: string | null): string | null {
  const trimmed = rawUrl?.trim() ?? "";
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const localHttp =
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    if ((parsed.protocol !== "https:" && !localHttp) || parsed.username || parsed.password) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

interface CacheEntry {
  primaryKey: string;
  readonly urls: Set<string>;
  readonly bytes: Uint8Array;
  readonly byteLength: number;
  readonly expiresAt: number;
}

interface InFlightEntry {
  readonly primaryKey: string;
  readonly urls: Set<string>;
  readonly promise: Promise<Uint8Array | null>;
}

const contentCache = new Map<string, CacheEntry>();
const urlToPrimaryKey = new Map<string, string>();
const inFlightRequests = new Map<string, InFlightEntry>();
const inFlightUrlToKey = new Map<string, string>();
const fileContentScheduler = new PreloadScheduler({
  maxConcurrent: MAX_CONCURRENT_PREFETCHES,
});
registerIdlePreemptor(() => fileContentScheduler.preemptIdle());
let totalCachedBytes = 0;
let cacheGeneration = 0;

function deleteEntry(primaryKey: string): void {
  const existing = contentCache.get(primaryKey);
  if (!existing) return;
  contentCache.delete(primaryKey);
  totalCachedBytes = Math.max(0, totalCachedBytes - existing.byteLength);
  for (const linkedUrl of existing.urls) {
    if (urlToPrimaryKey.get(linkedUrl) === primaryKey) {
      urlToPrimaryKey.delete(linkedUrl);
    }
  }
}

function pruneExpired(now = Date.now()): void {
  for (const [key, entry] of contentCache.entries()) {
    if (now >= entry.expiresAt) {
      deleteEntry(key);
    }
  }
}

function resolvePrimaryCacheKey(
  rawUrl?: string | null,
  cacheKey?: string | null,
): { readonly primaryKey: string | null; readonly normalizedUrl: string | null; readonly stableKey: string | null } {
  const stableKey = normalizeStableCacheKey(cacheKey);
  const normalizedUrl = normalizePrefetchUrl(rawUrl);
  if (stableKey && contentCache.has(stableKey)) {
    return { primaryKey: stableKey, normalizedUrl, stableKey };
  }
  if (normalizedUrl) {
    const mapped = urlToPrimaryKey.get(normalizedUrl);
    if (mapped && contentCache.has(mapped)) {
      return { primaryKey: mapped, normalizedUrl, stableKey };
    }
    if (contentCache.has(normalizedUrl)) {
      return { primaryKey: normalizedUrl, normalizedUrl, stableKey };
    }
  }
  return { primaryKey: null, normalizedUrl, stableKey };
}

function storeEntry(
  bytes: Uint8Array,
  options: { readonly url?: string | null; readonly cacheKey?: string | null },
): boolean {
  const byteLength = bytes.byteLength;
  if (byteLength > MAX_PREFETCH_FILE_BYTES || byteLength > MAX_CACHE_TOTAL_BYTES) {
    return false;
  }
  const normalizedUrl = normalizePrefetchUrl(options.url);
  const stableKey = normalizeStableCacheKey(options.cacheKey);
  const existingUrlOwner = normalizedUrl ? urlToPrimaryKey.get(normalizedUrl) ?? null : null;
  const primaryKey = stableKey ?? existingUrlOwner ?? normalizedUrl;
  if (!primaryKey) return false;

  pruneExpired();
  const linkedUrls = new Set<string>();
  const existingPrimary = contentCache.get(primaryKey);
  if (existingPrimary) {
    for (const u of existingPrimary.urls) linkedUrls.add(u);
    deleteEntry(primaryKey);
  }
  if (normalizedUrl) {
    if (existingUrlOwner && existingUrlOwner !== primaryKey) {
      const prevOwner = contentCache.get(existingUrlOwner);
      if (prevOwner) {
        for (const u of prevOwner.urls) linkedUrls.add(u);
        deleteEntry(existingUrlOwner);
      }
    }
    if (normalizedUrl !== primaryKey && contentCache.has(normalizedUrl)) {
      const prevByUrl = contentCache.get(normalizedUrl);
      if (prevByUrl) {
        for (const u of prevByUrl.urls) linkedUrls.add(u);
        deleteEntry(normalizedUrl);
      }
    }
    linkedUrls.add(normalizedUrl);
  }

  while (
    contentCache.size >= MAX_CACHE_ENTRIES ||
    totalCachedBytes + byteLength > MAX_CACHE_TOTAL_BYTES
  ) {
    const oldest = contentCache.keys().next().value;
    if (oldest === undefined) break;
    deleteEntry(oldest);
  }

  const entry: CacheEntry = {
    primaryKey,
    urls: linkedUrls,
    bytes,
    byteLength,
    expiresAt: Date.now() + CACHE_TTL_MS,
  };
  contentCache.set(primaryKey, entry);
  for (const u of linkedUrls) {
    urlToPrimaryKey.set(u, primaryKey);
  }
  totalCachedBytes += byteLength;
  return true;
}

function copyArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function copyBytes(data: Uint8Array | ArrayBuffer): Uint8Array {
  if (data instanceof Uint8Array) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    return copy;
  }
  return new Uint8Array(data.slice(0));
}

function findInFlight(
  rawUrl?: string | null,
  cacheKey?: string | null,
): InFlightEntry | null {
  const stableKey = normalizeStableCacheKey(cacheKey);
  if (stableKey) {
    const byStable = inFlightRequests.get(stableKey);
    if (byStable) return byStable;
  }
  const normalizedUrl = normalizePrefetchUrl(rawUrl);
  if (normalizedUrl) {
    const mapped = inFlightUrlToKey.get(normalizedUrl);
    if (mapped) {
      const byMapped = inFlightRequests.get(mapped);
      if (byMapped) return byMapped;
    }
    const byUrl = inFlightRequests.get(normalizedUrl);
    if (byUrl) return byUrl;
  }
  return null;
}

function removeInFlight(entry: InFlightEntry): void {
  if (inFlightRequests.get(entry.primaryKey) !== entry) return;
  inFlightRequests.delete(entry.primaryKey);
  for (const linkedUrl of entry.urls) {
    if (inFlightUrlToKey.get(linkedUrl) === entry.primaryKey) {
      inFlightUrlToKey.delete(linkedUrl);
    }
  }
}

async function readBoundedBytes(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array | null> {
  const headerLength = response.headers.get("content-length");
  if (headerLength) {
    const declared = parsePositiveByteSize(headerLength);
    if (declared !== null && declared > maxBytes) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) return null;
    return new Uint8Array(buffer);
  }
  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", onAbort, { once: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      if (signal.aborted) return null;
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  } catch {
    return null;
  } finally {
    signal.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
}

/**
 * Writes an already-downloaded file body into the shared memory cache under
 * its URL and/or stable content key (`resourceId` or `itemId@revisionId`) so
 * inline previews, sidebars, and dialogs reuse the same bytes without re-fetching.
 */
export function storeCachedFileContent(input: {
  readonly url?: string;
  readonly cacheKey?: string;
  readonly bytes: Uint8Array | ArrayBuffer;
}): boolean {
  return storeEntry(copyBytes(input.bytes), {
    url: input.url,
    cacheKey: input.cacheKey,
  });
}

/** Bodies read from this Mac, by the Blob URL that stands for them. Whoever holds one releases it. */
const localContents = new Map<string, Uint8Array>();

/** The page's connection policy keeps viewers from fetching a Blob URL, so they take the body from here. */
export function holdLocalFileContent(url: string, bytes: Uint8Array): void {
  localContents.set(url, bytes);
}

export function releaseLocalFileContent(url: string): void {
  localContents.delete(url);
}

export function isLocalFileContent(url: string): boolean {
  return localContents.has(url);
}

/**
 * Synchronously peeks a cached file body by stable key or URL and returns a
 * fresh ArrayBuffer copy so consumers (including tasks that transfer buffers)
 * cannot detach the cached bytes.
 */
export function peekCachedFileContent(
  rawUrl: string,
  cacheKey?: string,
): ArrayBuffer | null {
  const local = localContents.get(rawUrl);
  if (local) return copyArrayBuffer(local);
  const { primaryKey, normalizedUrl, stableKey } = resolvePrimaryCacheKey(
    rawUrl,
    cacheKey,
  );
  if (!primaryKey) return null;
  const entry = contentCache.get(primaryKey);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    deleteEntry(primaryKey);
    return null;
  }

  // Upgrade URL-only entry to its stable key when a caller supplies one.
  let targetKey = primaryKey;
  if (stableKey && primaryKey !== stableKey) {
    contentCache.delete(primaryKey);
    entry.primaryKey = stableKey;
    targetKey = stableKey;
  } else {
    // Touch LRU order.
    contentCache.delete(primaryKey);
  }
  if (normalizedUrl) {
    entry.urls.add(normalizedUrl);
  }
  contentCache.set(targetKey, entry);
  for (const linkedUrl of entry.urls) {
    urlToPrimaryKey.set(linkedUrl, targetKey);
  }
  return copyArrayBuffer(entry.bytes);
}

/** True when a prefetch download for this URL or stable cache key is currently in flight. */
export function hasInFlightFileContent(
  rawUrl: string,
  cacheKey?: string,
): boolean {
  return findInFlight(rawUrl, cacheKey) !== null;
}

/**
 * Promotes a queued or active file-content prefetch to the head of the queue
 * (or immediately preempts active `idle` tasks when promoted to `high`).
 */
export function promoteFileContentPrefetch(
  rawUrl: string,
  priority: FileContentPreloadPriority = "high",
  cacheKey?: string,
): boolean {
  const inFlight = findInFlight(rawUrl, cacheKey);
  if (!inFlight) return false;
  const promoted = fileContentScheduler.promote(inFlight.primaryKey, priority);
  if (priority === "high" && hasActiveHighPreloads()) {
    preemptAllIdlePreloads();
  }
  return promoted;
}

/**
 * Joins an already in-flight prefetch for `rawUrl` / `cacheKey` so opening a
 * document while prefetching reuses the single HTTP download instead of issuing
 * a duplicate. Automatically promotes the joined task to `high` priority.
 */
export function awaitInFlightFileContent(
  rawUrl: string,
  signal?: AbortSignal,
  cacheKey?: string,
): Promise<ArrayBuffer | null> {
  const immediate = peekCachedFileContent(rawUrl, cacheKey);
  if (immediate) return Promise.resolve(immediate);
  const pending = findInFlight(rawUrl, cacheKey);
  if (!pending) return Promise.resolve(null);
  if (signal?.aborted) return Promise.resolve(null);
  promoteFileContentPrefetch(rawUrl, "high", cacheKey);
  return new Promise<ArrayBuffer | null>((resolve) => {
    const onAbort = () => resolve(null);
    signal?.addEventListener("abort", onAbort, { once: true });
    void pending.promise.then(
      (bytes) => {
        signal?.removeEventListener("abort", onAbort);
        if (signal?.aborted || !bytes) {
          resolve(null);
          return;
        }
        resolve(copyArrayBuffer(bytes));
      },
      () => {
        signal?.removeEventListener("abort", onAbort);
        resolve(null);
      },
    );
  });
}

/**
 * Speculatively prefetches a bounded document/HTML file body into memory cache.
 * Enforces Save-Data / slow-network guards, previewable file-type filtering,
 * byte-size caps, concurrency limits, priority promotion, idle preemption, and
 * request deduplication across stable resource/revision keys.
 */
export function prefetchFileContent(input: {
  readonly url: string;
  readonly cacheKey?: string;
  readonly fileName: string;
  readonly mimeType?: string;
  readonly sizeBytes?: string | number | bigint;
  readonly maxBytes?: number;
  readonly priority?: FileContentPreloadPriority;
  readonly signal?: AbortSignal;
}): Promise<boolean> {
  const priority = input.priority ?? "idle";
  if (priority !== "high" && isSaveDataEnabled()) return Promise.resolve(false);
  if (priority === "idle" && shouldSkipBackgroundPreload()) {
    return Promise.resolve(false);
  }
  if (input.signal?.aborted) return Promise.resolve(false);
  if (!isPrefetchableDocumentContent(input.fileName, input.mimeType)) {
    return Promise.resolve(false);
  }
  const maxBytes = Math.min(
    MAX_PREFETCH_FILE_BYTES,
    Math.max(1024, input.maxBytes ?? MAX_PREFETCH_FILE_BYTES),
  );
  const knownSize = parsePositiveByteSize(input.sizeBytes);
  if (knownSize !== null && knownSize > maxBytes) {
    return Promise.resolve(false);
  }
  const url = normalizePrefetchUrl(input.url);
  const stableKey = normalizeStableCacheKey(input.cacheKey);
  if (!url) return Promise.resolve(false);
  if (peekCachedFileContent(url, stableKey ?? undefined)) {
    return Promise.resolve(true);
  }

  const existing = findInFlight(url, stableKey);
  if (existing) {
    existing.urls.add(url);
    inFlightUrlToKey.set(url, existing.primaryKey);
    fileContentScheduler.promote(existing.primaryKey, priority);
    if (priority === "high" && hasActiveHighPreloads()) {
      preemptAllIdlePreloads();
    }
    return existing.promise.then((bytes) => Boolean(bytes));
  }

  const primaryKey = stableKey ?? url;
  const generation = cacheGeneration;
  let resolveRequest!: (bytes: Uint8Array | null) => void;
  const sharedPromise = new Promise<Uint8Array | null>((resolve) => {
    resolveRequest = resolve;
  });
  const entry: InFlightEntry = {
    primaryKey,
    urls: new Set([url]),
    promise: sharedPromise,
  };
  inFlightRequests.set(primaryKey, entry);
  inFlightUrlToKey.set(url, primaryKey);

  const callerSignal = input.signal;
  let result: Uint8Array | null = null;
  let settled = false;
  const settle = () => {
    if (settled) return;
    settled = true;
    removeInFlight(entry);
    resolveRequest(result);
  };
  const enqueued = fileContentScheduler.enqueue({
    key: primaryKey,
    aliases: stableKey ? [url] : undefined,
    priority,
    signal: callerSignal,
    onCancel: settle,
    onSettled: settle,
    run: async (preemptSignal, finishTask) => {
      if (
        generation !== cacheGeneration ||
        callerSignal?.aborted ||
        preemptSignal.aborted
      ) {
        finishTask();
        return;
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => {
        controller.abort();
        finishTask();
      }, FETCH_TIMEOUT_MS);
      const onAbort = () => {
        controller.abort();
        finishTask();
      };
      callerSignal?.addEventListener("abort", onAbort, { once: true });
      preemptSignal.addEventListener("abort", onAbort, { once: true });
      try {
        const response = await downloadFileContent(url, {
          signal: controller.signal,
        });
        if (response.ok) {
          const bytes = await readBoundedBytes(response, maxBytes, controller.signal);
          if (
            bytes &&
            generation === cacheGeneration &&
            !controller.signal.aborted
          ) {
            storeEntry(bytes, { url, cacheKey: stableKey });
            result = bytes;
          }
        } else {
          await response.body?.cancel().catch(() => {});
        }
      } catch {
        result = null;
      } finally {
        clearTimeout(timeout);
        callerSignal?.removeEventListener("abort", onAbort);
        preemptSignal.removeEventListener("abort", onAbort);
      }
    },
  });

  if (!enqueued) {
    settle();
    return Promise.resolve(false);
  }

  if (priority === "high" && hasActiveHighPreloads()) {
    preemptAllIdlePreloads();
  }

  return sharedPromise.then((bytes) => Boolean(bytes));
}

export function evictCachedFileContent(rawUrl: string, cacheKey?: string): void {
  const stableKey = normalizeStableCacheKey(cacheKey);
  if (stableKey) {
    deleteEntry(stableKey);
  }
  const url = normalizePrefetchUrl(rawUrl);
  if (!url) return;
  const owner = urlToPrimaryKey.get(url);
  if (owner) {
    deleteEntry(owner);
  }
  deleteEntry(url);
}

export function clearFileContentPreloadCache(): void {
  cacheGeneration += 1;
  fileContentScheduler.clear();
  contentCache.clear();
  urlToPrimaryKey.clear();
  inFlightRequests.clear();
  inFlightUrlToKey.clear();
  totalCachedBytes = 0;
}

onLocalReadCacheCleared(clearFileContentPreloadCache);
