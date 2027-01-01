export type WorkbenchAssetKind = "script" | "style" | "font";

export interface WorkbenchPrefetchEntry {
  readonly href: string;
  readonly as: WorkbenchAssetKind;
}

export interface WorkbenchPrefetchManifest {
  readonly boot: readonly WorkbenchPrefetchEntry[];
  readonly home: readonly WorkbenchPrefetchEntry[];
  readonly locales: Readonly<Record<string, string>>;
}

interface NetworkInformationLike {
  readonly saveData?: boolean;
  readonly effectiveType?: string;
}

export interface WorkbenchPrefetchEnv {
  readonly appOrigin?: string;
  readonly fetchImpl?: typeof fetch;
  readonly getConnection?: () => NetworkInformationLike | undefined;
  readonly idleDelayMs?: number;
  readonly idleBatchSize?: number;
  readonly boostBatchSize?: number;
  readonly scheduleIdle?: (cb: () => void) => () => void;
}

const DEFAULT_IDLE_DELAY_MS = 1500;
const DEFAULT_IDLE_BATCH_SIZE = 4;
const DEFAULT_BOOST_BATCH_SIZE = 6;

export function buildOrderedPrefetchList(
  manifest: WorkbenchPrefetchManifest,
  locale: string,
): WorkbenchPrefetchEntry[] {
  const ordered: WorkbenchPrefetchEntry[] = [];
  const seen = new Set<string>();
  const push = (entry: WorkbenchPrefetchEntry) => {
    if (!entry.href || seen.has(entry.href)) return;
    seen.add(entry.href);
    ordered.push(entry);
  };

  for (const entry of manifest.boot) {
    push(entry);
  }
  const localeHref = manifest.locales[locale] ?? manifest.locales.en;
  if (localeHref) {
    push({ href: localeHref, as: "script" });
  }
  for (const entry of manifest.home) {
    push(entry);
  }
  return ordered;
}

function defaultScheduleIdle(cb: () => void): () => void {
  const ric = (
    window as unknown as {
      requestIdleCallback?: (fn: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    }
  ).requestIdleCallback;
  const cic = (
    window as unknown as {
      cancelIdleCallback?: (id: number) => void;
    }
  ).cancelIdleCallback;
  if (typeof ric === "function") {
    const id = ric(cb, { timeout: 2500 });
    return () => {
      cic?.(id);
    };
  }
  const id = window.setTimeout(cb, 120);
  return () => window.clearTimeout(id);
}

function isConstrainedNetwork(connection: NetworkInformationLike | undefined): boolean {
  if (!connection) return false;
  if (connection.saveData) return true;
  return connection.effectiveType === "slow-2g" || connection.effectiveType === "2g";
}

export interface WorkbenchPrefetchController {
  /** Schedule low-priority idle prefetch after the landing page settles. */
  scheduleIdle(locale: string): void;
  /** Pause any queued idle prefetch so an interactive flow (e.g. login iframe) gets full bandwidth. */
  pauseIdle(): void;
  /** Immediately pull all remaining Tier 0 + Tier 1 workbench assets at High network priority. */
  boost(locale: string): Promise<void>;
  /** Snapshot for tests/diagnostics. */
  readonly state: {
    readonly completedCount: number;
    readonly boosted: boolean;
    readonly idlePaused: boolean;
  };
}

export function createWorkbenchPrefetcher(
  env: WorkbenchPrefetchEnv = {},
): WorkbenchPrefetchController {
  const { appOrigin } = env;
  const manifestUrl = appOrigin ? `${appOrigin}/workbench-prefetch.json` : "/landing/workbench-prefetch.json";
  const fetchImpl = env.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const getConnection =
    env.getConnection ??
    (() =>
      (navigator as unknown as { connection?: NetworkInformationLike }).connection);
  const idleDelayMs = env.idleDelayMs ?? DEFAULT_IDLE_DELAY_MS;
  const idleBatchSize = env.idleBatchSize ?? DEFAULT_IDLE_BATCH_SIZE;
  const boostBatchSize = env.boostBatchSize ?? DEFAULT_BOOST_BATCH_SIZE;
  const scheduleIdleStep = env.scheduleIdle ?? defaultScheduleIdle;

  let manifestPromise: Promise<WorkbenchPrefetchManifest | null> | null = null;
  const completedUrls = new Set<string>();
  const inFlightBoostUrls = new Set<string>();
  const idleAttemptedUrls = new Set<string>();

  let idlePaused = false;
  let boosted = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelIdleCallback: (() => void) | null = null;
  let idleStarted = false;

  const loadManifest = (): Promise<WorkbenchPrefetchManifest | null> => {
    if (manifestPromise) return manifestPromise;
    manifestPromise = Promise.resolve()
      .then(() =>
        fetchImpl(manifestUrl, {
          mode: "cors",
          credentials: "same-origin",
          cache: "no-cache",
        }),
      )
      .then(async (res) => {
        if (!res.ok) return null;
        const parsed = (await res.json()) as Partial<WorkbenchPrefetchManifest> | null;
        if (!parsed || !Array.isArray(parsed.boot)) return null;
        return {
          boot: parsed.boot,
          home: Array.isArray(parsed.home) ? parsed.home : [],
          locales: parsed.locales && typeof parsed.locales === "object" ? parsed.locales : {},
        };
      })
      .catch(() => null);
    return manifestPromise;
  };

  const fetchEntry = async (
    entry: WorkbenchPrefetchEntry,
    priority: "low" | "high",
  ): Promise<void> => {
    try {
      const res = await fetchImpl(
        appOrigin ? new URL(entry.href, appOrigin).href : entry.href,
        // The app uses anonymous crossorigin for modules, stylesheets and font preloads.
        { mode: "cors", credentials: "same-origin", priority },
      );
      const contentType = res.headers?.get("content-type") ?? "";
      if (res.ok && !contentType.toLowerCase().includes("text/html")) {
        // Drain body so the browser commits the immutable entry into disk cache.
        await res.arrayBuffer();
        completedUrls.add(entry.href);
      }
    } catch {
      // Best-effort prefetch never surfaces errors to visitors.
    }
  };

  const runIdle = async (locale: string): Promise<void> => {
    if (idlePaused || boosted) return;
    if (isConstrainedNetwork(getConnection())) return;
    const manifest = await loadManifest();
    if (!manifest || idlePaused || boosted) return;

    const list = buildOrderedPrefetchList(manifest, locale);
    // Always use low-priority fetch instead of `<link rel="prefetch">`: browsers attach
    // `Sec-Purpose: prefetch` to link prefetches, which Cloudflare Workers (`run_worker_first`)
    // with Speed Brain rejects with `503 cf-speculation-refused`. Matching mode/credentials
    // warms the standard HTTP cache across all browsers and only marks 2xx responses complete.
    for (let i = 0; i < list.length; i += idleBatchSize) {
      if (idlePaused || boosted) return;
      const batch = list
        .slice(i, i + idleBatchSize)
        .filter((entry) => !completedUrls.has(entry.href) && !idleAttemptedUrls.has(entry.href));
      if (batch.length === 0) continue;
      for (const entry of batch) idleAttemptedUrls.add(entry.href);
      await Promise.all(batch.map((entry) => fetchEntry(entry, "low")));
    }
  };

  const pauseIdle = (): void => {
    idlePaused = true;
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (cancelIdleCallback) {
      cancelIdleCallback();
      cancelIdleCallback = null;
    }
  };

  const scheduleIdle = (locale: string): void => {
    if (idleStarted || idlePaused || boosted) return;
    if (isConstrainedNetwork(getConnection())) return;
    idleStarted = true;
    const arm = () => {
      if (idlePaused || boosted) return;
      idleTimer = setTimeout(() => {
        idleTimer = null;
        if (idlePaused || boosted) return;
        cancelIdleCallback = scheduleIdleStep(() => {
          cancelIdleCallback = null;
          void runIdle(locale);
        });
      }, idleDelayMs);
    };
    if (typeof document !== "undefined" && document.readyState !== "complete") {
      window.addEventListener("load", arm, { once: true });
    } else {
      arm();
    }
  };

  const boost = async (locale: string): Promise<void> => {
    pauseIdle();
    boosted = true;
    const manifest = await loadManifest();
    if (!manifest) return;

    const list = buildOrderedPrefetchList(manifest, locale);
    for (let i = 0; i < list.length; i += boostBatchSize) {
      const batch = list
        .slice(i, i + boostBatchSize)
        .filter((entry) => !completedUrls.has(entry.href) && !inFlightBoostUrls.has(entry.href));
      if (batch.length === 0) continue;
      for (const entry of batch) inFlightBoostUrls.add(entry.href);
      await Promise.all(
        batch.map(async (entry) => {
          try {
            await fetchEntry(entry, "high");
          } finally {
            inFlightBoostUrls.delete(entry.href);
          }
        }),
      );
    }
  };

  return {
    scheduleIdle,
    pauseIdle,
    boost,
    get state() {
      return {
        completedCount: completedUrls.size,
        boosted,
        idlePaused,
      };
    },
  };
}
