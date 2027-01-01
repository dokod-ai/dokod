import type { WorkbenchSurface } from "../modules/agent/contract";

export type L2SurfaceAssetKey = WorkbenchSurface | "commandPalette";

export type L3DrawerAssetKey =
  | "taskDetailDrawer"
  | "inboxDetailDrawer"
  | "localGitDiffDrawer"
  | "drivePreview"
  | "driveUploads"
  | "automationEditor"
  | "automationDetail"
  | "channelDialogs";

export type HeavyEngineAssetKey =
  | "inlineHtmlEngine"
  | "officeEngine"
  | "terminalEngine"
  | "mermaidEngine";

export type PreloadableSurfaceAssetKey =
  | L2SurfaceAssetKey
  | L3DrawerAssetKey
  | HeavyEngineAssetKey;

export interface SurfaceAssetEntry {
  readonly js: readonly string[];
  readonly css: readonly string[];
  readonly other?: readonly string[];
  readonly idle?: Pick<SurfaceAssetEntry, "js" | "css">;
  /** Optional map of asset URL -> gzipped transfer size in bytes (build-time). */
  readonly gzipBytes?: Readonly<Record<string, number>>;
}

// Foreground CSS recovery only. These entries are never idle prefetch targets.
type RecoveryAssetKey =
  | "home"
  | "workbench"
  | "assistantSettings"
  | "primaryRouter"
  | "driveItemViewer"
  | "connectorGuidance"
  | "installAgentDialog"
  | "taskPeek"
  | "signedOut"
  | "signIn";

export type SurfaceAssetManifest = Partial<
  Record<PreloadableSurfaceAssetKey | RecoveryAssetKey, SurfaceAssetEntry>
>;

export interface StaticPrefetchAsset {
  readonly href: string;
  readonly as?: "script" | "style" | "fetch";
  readonly tier: 1 | 2 | 3;
  readonly key: PreloadableSurfaceAssetKey;
  readonly gzipBytes?: number;
}

export interface StaticPrefetchBatch {
  readonly assets: readonly StaticPrefetchAsset[];
  readonly phase: "ui" | "engine";
  readonly totalGzipBytes: number;
}

declare global {
  interface Window {
    __dokodSurfaceAssets?: SurfaceAssetManifest;
  }
}

const TIER_1_L2_KEYS: readonly L2SurfaceAssetKey[] = [
  "home",
  "workspaces",
  "computers",
  "connectors",
  "assets",
  "usage",
  "automations",
  "channels",
  "commandPalette",
];

const TIER_2_BY_SURFACE: Readonly<Partial<Record<WorkbenchSurface, readonly L3DrawerAssetKey[]>>> = {
  home: ["taskDetailDrawer", "inboxDetailDrawer", "localGitDiffDrawer"],
  assets: ["drivePreview", "driveUploads"],
  automations: ["automationEditor", "automationDetail"],
  channels: ["channelDialogs"],
};

const TIER_3_ENGINE_KEYS: readonly HeavyEngineAssetKey[] = [
  "inlineHtmlEngine",
  "officeEngine",
  "terminalEngine",
  "mermaidEngine",
];

export const DEFAULT_IDLE_PREFETCH_BATCH_GZIP_BYTES = 500 * 1024;
export const DEFAULT_FALLBACK_ASSET_GZIP_BYTES = 16 * 1024;
export const DEFAULT_TIER_3_ENGINE_IDLE_DELAY_MS = 4500;
const DEFAULT_PREFETCH_SETTLE_TIMEOUT_MS = 1800;

const completedPrefetchedUrls = new Set<string>();
const inFlightPrefetchControllers = new Map<string, AbortController>();
const preloadedUrls = new Set<string>();

let cachedBootAssetGzipBytes: Readonly<Record<string, number>> | null | undefined;

function readManifest(): SurfaceAssetManifest | null {
  if (typeof window === "undefined") return null;
  return window.__dokodSurfaceAssets ?? null;
}

function readBootAssetGzipBytes(): Readonly<Record<string, number>> | null {
  if (cachedBootAssetGzipBytes !== undefined) return cachedBootAssetGzipBytes;
  if (typeof document === "undefined" || typeof document.getElementById !== "function") {
    return null;
  }
  try {
    const raw = document.getElementById("dokod-boot-manifest")?.textContent;
    if (!raw) {
      cachedBootAssetGzipBytes = null;
      return null;
    }
    const parsed = JSON.parse(raw) as { assetGzipBytes?: Record<string, number> } | null;
    const map = parsed?.assetGzipBytes;
    cachedBootAssetGzipBytes = map && typeof map === "object" ? map : null;
    return cachedBootAssetGzipBytes;
  } catch {
    cachedBootAssetGzipBytes = null;
    return null;
  }
}

function normalizeAssetPathname(rawHref: string): string {
  if (!rawHref) return "";
  if (rawHref.startsWith("/")) {
    const qIdx = rawHref.indexOf("?");
    const hIdx = rawHref.indexOf("#");
    const cut =
      qIdx >= 0 && hIdx >= 0 ? Math.min(qIdx, hIdx) : qIdx >= 0 ? qIdx : hIdx;
    return cut >= 0 ? rawHref.slice(0, cut) : rawHref;
  }
  try {
    const base =
      typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : "https://dokod.local";
    return new URL(rawHref, base).pathname;
  } catch {
    return rawHref;
  }
}

function collectLoadedStaticAssetPaths(
  extraLoadedUrls?: Iterable<string>,
): Set<string> {
  const loaded = new Set<string>();
  const add = (href: string | null | undefined) => {
    if (!href) return;
    const path = normalizeAssetPathname(href);
    if (path) loaded.add(path);
  };

  for (const url of completedPrefetchedUrls) add(url);
  for (const url of preloadedUrls) add(url);
  if (extraLoadedUrls) {
    for (const url of extraLoadedUrls) add(url);
  }

  if (typeof performance !== "undefined" && typeof performance.getEntriesByType === "function") {
    for (const entry of performance.getEntriesByType("resource")) {
      const res = entry as PerformanceResourceTiming & { responseStatus?: number };
      if (
        res.responseEnd > 0 &&
        (typeof res.responseStatus !== "number" || res.responseStatus < 400)
      ) {
        add(res.name);
      }
    }
  }

  if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
    for (const el of document.querySelectorAll('script[src], link[rel="stylesheet"][href]')) {
      add(el.getAttribute("src") ?? el.getAttribute("href"));
    }
  }

  return loaded;
}

/**
 * Returns true if `href` has already been prefetched, preloaded, or loaded by the
 * browser (via `<script>`, `<link rel="stylesheet">`, or Resource Timing), so the
 * idle queue never wastes `stepGapMs` slots re-hinting already-loaded chunks.
 */
export function isStaticAssetAlreadyLoaded(
  href: string,
  extraLoadedUrls?: Iterable<string>,
): boolean {
  const path = normalizeAssetPathname(href);
  if (!path) return true;
  if (completedPrefetchedUrls.has(href) || preloadedUrls.has(href)) return true;
  return collectLoadedStaticAssetPaths(extraLoadedUrls).has(path);
}

function visitAssets(
  entry: SurfaceAssetEntry,
  visit: (href: string, as: "script" | "style" | "fetch") => void,
): void {
  for (const href of entry.css) visit(href, "style");
  for (const href of entry.js) visit(href, "script");
  for (const href of entry.other ?? []) visit(href, "fetch");
}

/** Test helper for clearing module-level prefetch tracking state. */
export function resetSurfaceAssetPrefetchForTest(): void {
  completedPrefetchedUrls.clear();
  for (const controller of inFlightPrefetchControllers.values()) {
    controller.abort();
  }
  inFlightPrefetchControllers.clear();
  preloadedUrls.clear();
  cachedBootAssetGzipBytes = undefined;
}

export interface BuildTieredIdlePrefetchOptions {
  /** Whether to include Tier 1 L2 static idle prefetch items (false when Tier 1 executes modules directly). */
  readonly includeTier1?: boolean;
  /** Optional map of asset URL -> gzipped transfer bytes (falls back to `#dokod-boot-manifest`). */
  readonly assetGzipBytes?: Readonly<Record<string, number>> | null;
}

/**
 * Builds an ordered, URL-deduplicated idle static asset prefetch plan across
 * three strict priority tiers, excluding assets already loaded in the current
 * page session:
 *   1. High-frequency L2 sidebar pages & command palette (excluding current surface)
 *   2. High-frequency L3 drawers/modals directly reachable from the current surface
 *   3. Heavy engine assets (Inline HTML, Office WASM/viewers, workspace terminal, Mermaid) last
 */
export function buildTieredIdlePrefetchPlan(
  currentSurface: WorkbenchSurface,
  manifest: SurfaceAssetManifest | null = readManifest(),
  extraLoadedUrls?: Iterable<string>,
  options?: BuildTieredIdlePrefetchOptions,
): StaticPrefetchAsset[] {
  if (!manifest) return [];
  const includeTier1 = options?.includeTier1 ?? true;
  const globalGzipBytes =
    options?.assetGzipBytes !== undefined ? options.assetGzipBytes : readBootAssetGzipBytes();
  const plan: StaticPrefetchAsset[] = [];
  const seen = collectLoadedStaticAssetPaths(extraLoadedUrls);

  const pushEntry = (key: PreloadableSurfaceAssetKey, tier: 1 | 2 | 3) => {
    const entry = manifest[key];
    if (!entry) return;
    const sizes = entry.gzipBytes;
    const addAsset = (href: string, as: "script" | "style" | "fetch") => {
      const path = normalizeAssetPathname(href);
      if (!href || !path || seen.has(path)) return;
      seen.add(path);
      const rawSize = sizes?.[href] ?? globalGzipBytes?.[href];
      const gzipBytes =
        typeof rawSize === "number" && Number.isFinite(rawSize) && rawSize > 0
          ? rawSize
          : undefined;
      plan.push(gzipBytes !== undefined ? { href, as, tier, key, gzipBytes } : { href, as, tier, key });
    };
    visitAssets(entry, addAsset);
    if (entry.idle) visitAssets(entry.idle, addAsset);
  };

  if (includeTier1) {
    for (const key of TIER_1_L2_KEYS) {
      if (key === currentSurface) continue;
      pushEntry(key, 1);
    }
  }

  for (const key of TIER_2_BY_SURFACE[currentSurface] ?? []) {
    pushEntry(key, 2);
  }

  for (const key of TIER_3_ENGINE_KEYS) {
    pushEntry(key, 3);
  }

  return plan;
}

export interface GroupIdlePrefetchBatchesOptions {
  /** Target gzipped transfer byte budget per batch (no per-batch file count cap). */
  readonly batchGzipBytes?: number;
  /** Assumed gzipped size when an asset lacks build-time size metadata. */
  readonly fallbackGzipBytes?: number;
}

/**
 * Packs an ordered idle prefetch plan into byte-budgeted concurrent batches
 * (default 500 KiB gzip per batch, no file count limit).
 *
 * UI batches (`tier <= 2`) and heavy engine batches (`tier === 3`) are never
 * mixed into the same batch so callers can insert an extra idle pause before
 * downloading multi-megabyte WASM/viewer engines. Single assets larger than the
 * budget run in their own 1-item batch.
 */
export function groupIdlePrefetchBatches(
  assets: readonly StaticPrefetchAsset[],
  options?: GroupIdlePrefetchBatchesOptions,
): StaticPrefetchBatch[] {
  const budget = Math.max(
    1,
    options?.batchGzipBytes ?? DEFAULT_IDLE_PREFETCH_BATCH_GZIP_BYTES,
  );
  const fallbackSize = Math.max(
    1,
    options?.fallbackGzipBytes ?? DEFAULT_FALLBACK_ASSET_GZIP_BYTES,
  );
  const batches: StaticPrefetchBatch[] = [];

  let currentAssets: StaticPrefetchAsset[] = [];
  let currentPhase: "ui" | "engine" | null = null;
  let currentBytes = 0;

  const flush = () => {
    if (currentAssets.length === 0 || !currentPhase) return;
    batches.push({
      assets: currentAssets,
      phase: currentPhase,
      totalGzipBytes: currentBytes,
    });
    currentAssets = [];
    currentPhase = null;
    currentBytes = 0;
  };

  for (const asset of assets) {
    const phase: "ui" | "engine" = asset.tier === 3 ? "engine" : "ui";
    const size =
      typeof asset.gzipBytes === "number" && Number.isFinite(asset.gzipBytes) && asset.gzipBytes > 0
        ? asset.gzipBytes
        : fallbackSize;

    if (
      currentAssets.length > 0 &&
      (currentPhase !== phase || currentBytes + size > budget)
    ) {
      flush();
    }

    currentPhase = phase;
    currentAssets.push(asset);
    currentBytes += size;
  }
  flush();

  return batches;
}

export function fetchOptionsForStaticPrefetch(
  as: StaticPrefetchAsset["as"],
  signal?: AbortSignal,
): RequestInit {
  if (as === "style") {
    return {
      mode: "same-origin",
      credentials: "same-origin",
      priority: "low",
      signal,
    } as RequestInit;
  }
  return {
    mode: "cors",
    credentials: "same-origin",
    priority: "low",
    signal,
  } as RequestInit;
}

/**
 * Prefetches all unloaded assets in a byte-budgeted batch concurrently via
 * low-priority `fetch`, settling once every request completes, errors, aborts,
 * or reaches its bounded settle timeout.
 */
export function prefetchStaticAssetBatch(
  assets: readonly Pick<StaticPrefetchAsset, "href" | "as">[],
  signal?: AbortSignal,
  settleTimeoutMs = DEFAULT_PREFETCH_SETTLE_TIMEOUT_MS,
): Promise<void> {
  if (signal?.aborted || assets.length === 0) return Promise.resolve();
  const pending = assets.filter((asset) => !isStaticAssetAlreadyLoaded(asset.href));
  if (pending.length === 0) return Promise.resolve();
  return Promise.all(
    pending.map((asset) => prefetchSingleStaticAsset(asset, signal, settleTimeoutMs)),
  ).then(() => undefined);
}

/**
 * Prefetches a single static asset with low-priority `fetch` (fetch-only:
 * never parses/executes JS, never issues business requests, never wakes sandboxes).
 *
 * Uses `fetch(..., { priority: "low" })` instead of `<link rel="prefetch">` so
 * browsers do not send `Sec-Purpose: prefetch`, which Cloudflare Workers
 * (`run_worker_first`) with Speed Brain rejects with `503 cf-speculation-refused`.
 *
 * - Settles on response drain, failure, abort, or a bounded fallback timer so the
 *   caller's `maxConcurrent: 1` queue paces cleanly without stalling.
 * - On `signal` abort (navigation, page hide, sign-out), aborts the in-flight
 *   fetch and clears its in-flight marker so it can be retried later.
 */
export function prefetchSingleStaticAsset(
  asset: Pick<StaticPrefetchAsset, "href" | "as">,
  signal?: AbortSignal,
  settleTimeoutMs = DEFAULT_PREFETCH_SETTLE_TIMEOUT_MS,
): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  if (typeof fetch !== "function") {
    return Promise.resolve();
  }
  const { href, as } = asset;
  if (!href || completedPrefetchedUrls.has(href) || preloadedUrls.has(href)) {
    return Promise.resolve();
  }
  if (inFlightPrefetchControllers.has(href)) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    const requestController = new AbortController();
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const settle = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      resolve();
    };

    const onAbort = () => {
      requestController.abort();
      if (inFlightPrefetchControllers.get(href) === requestController) {
        inFlightPrefetchControllers.delete(href);
      }
      settle();
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    inFlightPrefetchControllers.set(href, requestController);

    // Keep queue pacing bounded even if a slow asset takes longer to drain.
    timer = setTimeout(settle, Math.max(0, settleTimeoutMs));

    void fetch(href, fetchOptionsForStaticPrefetch(as, requestController.signal))
      .then(async (res) => {
        const contentType = res.headers?.get("content-type") ?? "";
        if (!res.ok || contentType.toLowerCase().includes("text/html")) return;
        // Drain body so the browser commits the immutable entry into HTTP disk cache.
        await res.arrayBuffer();
        if (!requestController.signal.aborted) {
          completedPrefetchedUrls.add(href);
        }
      })
      .catch(() => {
        // Best-effort idle prefetch never surfaces errors.
      })
      .finally(() => {
        signal?.removeEventListener("abort", onAbort);
        if (inFlightPrefetchControllers.get(href) === requestController) {
          inFlightPrefetchControllers.delete(href);
        }
        settle();
      });
  });
}

function appendBoostLink(
  rel: "modulepreload" | "preload",
  href: string,
  as?: "style" | "fetch",
): Promise<void> {
  if (typeof document === "undefined" || !document.head) {
    return Promise.resolve();
  }
  if (preloadedUrls.has(href)) return Promise.resolve();
  preloadedUrls.add(href);

  return new Promise<void>((resolve) => {
    const link = document.createElement("link");
    link.rel = rel;
    link.href = href;
    if (as) link.as = as;
    if (as === "fetch") link.crossOrigin = "anonymous";
    link.onload = () => resolve();
    link.onerror = () => {
      preloadedUrls.delete(href);
      link.remove();
      resolve();
    };
    document.head.appendChild(link);
  });
}

/**
 * Priority boost for stable hover/focus intent on a single navigation target
 * or L3 drawer trigger. Uses `<link rel="modulepreload">` / `<link rel="preload">`
 * so the browser fetches the target's static assets at elevated priority without
 * executing page modules, creating DI scopes, or waking sandboxes.
 */
export function boostSurfaceStaticAssets(
  key: PreloadableSurfaceAssetKey,
): Promise<void> {
  const entry = readManifest()?.[key];
  if (!entry) return Promise.resolve();
  const tasks: Promise<void>[] = [];
  visitAssets(entry, (href, as) => {
    tasks.push(as === "script"
      ? appendBoostLink("modulepreload", href)
      : appendBoostLink("preload", href, as));
  });
  return Promise.all(tasks).then(() => undefined);
}
