import { dokodRequestTimeoutMs, createDokodClient } from "@dokod/sdk";
import { bootPrefetchRoutes, canonicalBootPrefetchKey } from "@dokod/sdk/boot-prefetch";
import { desktopComputerId } from "./desktopRunFiles.ts";
import { signalTelemetry } from "./telemetry/signals.ts";

export interface BootApiPrefetchEntry {
  readonly key?: string;
  readonly controller: AbortController | null;
  readonly createdAt?: number;
  readonly expiresAt?: number;
  aborted: boolean;
  claimed: boolean;
  timer: number;
  promise: Promise<Response>;
}

export interface BootApiPrefetchPool {
  readonly entries: Record<string, BootApiPrefetchEntry>;
  generation: number;
  readonly ttlMs: number;
  clear(): void;
}

declare global {
  interface Window {
    __dokodBootApiPrefetch?: BootApiPrefetchPool;
    __dokodBootReadsStarted?: boolean;
  }
}

const bootReadClearListeners = new Set<() => void>();
let bootPrefetchGeneration = 0;
let accountSession = new AbortController();

export function accountSessionSignal(): AbortSignal {
  return accountSession.signal;
}

let bootPrefetchConfirmedAccountId: string | null = null;
let boundPagehideWindow: WeakSet<object> | null = null;

function ensurePagehidePoolCleanup(): void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  boundPagehideWindow ??= new WeakSet();
  if (boundPagehideWindow.has(window)) return;
  boundPagehideWindow.add(window);
  window.addEventListener("pagehide", () => {
    clearBootApiPrefetchPool();
  });
}

/** Monotonic generation incremented on every boot prefetch pool invalidation. */
export function getBootPrefetchGeneration(): number {
  return bootPrefetchGeneration;
}

/** Returns the confirmed account ID bound to the current boot prefetch generation, or null. */
export function getBootPrefetchConfirmedAccountId(): string | null {
  return bootPrefetchConfirmedAccountId;
}

/**
 * Records the confirmed account for the active boot prefetch generation.
 * If a different account was previously confirmed in this document lifecycle,
 * the entire boot prefetch pool (HTML + SDK wrappers) is cleared immediately.
 */
export function confirmBootPrefetchAccount(accountId: string): void {
  const trimmed = accountId.trim();
  if (!trimmed) {
    clearBootApiPrefetchPool();
    return;
  }
  if (bootPrefetchConfirmedAccountId !== null && bootPrefetchConfirmedAccountId !== trimmed) {
    clearBootApiPrefetchPool();
  }
  bootPrefetchConfirmedAccountId = trimmed;
}

/** Registers a cleanup hook invoked when the auth/document boot prefetch pool is cleared. */
export function onBootPrefetchPoolCleared(listener: () => void): () => void {
  ensurePagehidePoolCleanup();
  bootReadClearListeners.add(listener);
  return () => {
    bootReadClearListeners.delete(listener);
  };
}

function cancelResponseBody(response: Response | null | undefined): void {
  if (!response?.body || typeof response.body.cancel !== "function") return;
  try {
    void response.body.cancel().catch(() => {});
  } catch {
    // Ignore cancellation errors on already-locked or closed bodies.
  }
}

function abortAndDiscardEntry(entry: BootApiPrefetchEntry): void {
  entry.aborted = true;
  if (typeof window !== "undefined") {
    window.clearTimeout(entry.timer);
  }
  try {
    entry.controller?.abort();
  } catch {
    // Ignore abort errors from custom controllers.
  }
  void entry.promise.then(
    (res) => {
      if (!entry.claimed) cancelResponseBody(res);
    },
    () => {},
  );
}

/**
 * Aborts all unclaimed speculative boot fetches and clears the document-scoped
 * early-fetch pool (called on identity retry/failure, UNAUTHENTICATED, logout,
 * account switch, pagehide/BFCache, or reload).
 */
export function clearBootApiPrefetchPool(): void {
  const previous = accountSession;
  accountSession = new AbortController();
  previous.abort();
  discardBootBatch();
}

// A transient identity retry discards speculative siblings but still belongs
// to the same startup. Only a document/auth change retires its client.
export function discardBootBatch(): void {
  bootPrefetchGeneration += 1;
  bootPrefetchConfirmedAccountId = null;
  for (const listener of [...bootReadClearListeners]) {
    try {
      listener();
    } catch {
      // Continue clearing remaining listeners.
    }
  }
  if (typeof window === "undefined") return;
  const pool = window.__dokodBootApiPrefetch;
  if (!pool) return;
  delete window.__dokodBootApiPrefetch;
  if (typeof pool.clear === "function") {
    pool.clear();
    return;
  }
  const entries = (pool as { entries?: Record<string, BootApiPrefetchEntry> }).entries;
  if (entries) {
    for (const key of Object.keys(entries)) {
      const entry = entries[key];
      delete entries[key];
      if (entry && !entry.claimed) abortAndDiscardEntry(entry);
    }
  }
}

export function claimBootApiPrefetch(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  fallbackFetcher: typeof fetch,
  now: () => number = Date.now,
): Promise<Response> | null {
  if (typeof window === "undefined") return null;
  ensurePagehidePoolCleanup();
  const pool = window.__dokodBootApiPrefetch;
  if (!pool || !pool.entries) return null;
  const method = (init?.method ?? "GET").toUpperCase();
  if (method !== "GET" || init?.body !== undefined || init?.headers !== undefined) return null;
  if (typeof input !== "string" && !(input instanceof URL)) return null;

  const origin = window.location?.origin;
  const key = canonicalBootPrefetchKey(method, input, origin);
  if (!key) return null;

  const entry = pool.entries[key];
  if (!entry || entry.aborted || entry.claimed) return null;

  const currentTime = now();
  if (typeof entry.expiresAt === "number" && currentTime > entry.expiresAt) {
    delete pool.entries[key];
    abortAndDiscardEntry(entry);
    return null;
  }

  const accountKey = canonicalBootPrefetchKey("GET", bootPrefetchRoutes.account, origin);
  const isIdentityRequest = accountKey !== null && key === accountKey;
  const claimedGeneration = bootPrefetchGeneration;

  entry.claimed = true;
  delete pool.entries[key];
  window.clearTimeout(entry.timer);

  const signal = init?.signal;
  if (signal?.aborted) {
    try {
      entry.controller?.abort(signal.reason);
    } catch {
      // Ignore abort errors.
    }
    void entry.promise.then((res) => cancelResponseBody(res), () => {});
    return Promise.reject(signal.reason);
  }

  const onAbort = () => {
    try {
      entry.controller?.abort(signal?.reason);
    } catch {
      // Ignore abort errors.
    }
  };
  if (signal) {
    signal.addEventListener("abort", onAbort, { once: true });
  }

  const checkCurrent = (generation: number) => {
    signal?.throwIfAborted();
    if (bootPrefetchGeneration !== generation) {
      throw new DOMException("Boot request invalidated", "AbortError");
    }
  };
  return entry.promise
    .then(async response => {
      if (signal?.aborted || bootPrefetchGeneration !== claimedGeneration || response.status >= 500) {
        cancelResponseBody(response);
        throw new Error("Early fetch unavailable");
      }
      const buffered = await readGetBody(response);
      checkCurrent(claimedGeneration);
      if (isIdentityRequest && !response.ok) discardBootBatch();
      return buffered;
    })
    .catch(async () => {
      // Only a current speculative request can fall back. A reset during
      // either headers or body gets one ordinary read, never another retry.
      checkCurrent(claimedGeneration);
      if (isIdentityRequest) discardBootBatch();
      const generation = bootPrefetchGeneration;
      const response = await fallbackFetcher(input, init).then(readGetBody);
      checkCurrent(generation);
      return response;
    })
    .finally(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
    });
}

// Plain SDK GETs are JSON reads. Keep both the HTML claim and the shared
// transport cancellable through the last byte. SDK decoding and error mapping
// still run independently for each caller, including malformed responses.
async function readGetBody(response: Response): Promise<Response> {
  if (!response.body) return response;
  return new Response(await response.arrayBuffer(), response);
}

export function withBootApiPrefetch(
  fetcher: typeof fetch,
  options?: { readonly alwaysEnable?: boolean; readonly now?: () => number },
): typeof fetch {
  const enabled = options?.alwaysEnable || fetcher === globalThis.fetch;
  return (input, init) => {
    if ((init?.method ?? "GET").toUpperCase() !== "GET" || init?.headers !== undefined ||
        init?.body !== undefined || input instanceof Request) return fetcher(input, init);
    const claimed = enabled ? claimBootApiPrefetch(input, init, fetcher, options?.now) : null;
    return claimed ?? fetcher(input, init).then(readGetBody);
  };
}

interface InflightGetEntry {
  readonly generation: number;
  readonly controller: AbortController;
  readonly promise: Promise<Response>;
  activeCallers: number;
}

/**
 * Deduplicates simultaneous identical plain GET requests while the first fetch
 * is still in flight, cloning the Response for concurrent callers. Entries are
 * removed immediately when the fetch settles or when the boot auth generation
 * advances so subsequent reads stay fresh and never cross auth boundaries.
 */
function withInflightGetDedup(fetcher: typeof fetch): typeof fetch {
  const inflight = new Map<string, InflightGetEntry>();
  return (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (method !== "GET" || init?.body !== undefined || init?.headers !== undefined) {
      return fetcher(input, init);
    }
    const key =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : "";
    if (!key) return fetcher(input, init);

    const callerSignal = init?.signal;
    if (callerSignal?.aborted) {
      return Promise.reject(callerSignal.reason);
    }

    const currentGeneration = bootPrefetchGeneration;
    let entry = inflight.get(key);
    if (entry && entry.generation !== currentGeneration) {
      inflight.delete(key);
      entry = undefined;
    }
    if (!entry) {
      const controller = new AbortController();
      const promise = fetcher(input, { ...init, signal: controller.signal });
      entry = { generation: currentGeneration, controller, promise, activeCallers: 0 };
      inflight.set(key, entry);
      void promise.then(
        () => {
          if (inflight.get(key) === entry) inflight.delete(key);
        },
        () => {
          if (inflight.get(key) === entry) inflight.delete(key);
        },
      );
    }

    const shared = entry;
    shared.activeCallers += 1;

    return new Promise<Response>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        if (callerSignal) callerSignal.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        shared.activeCallers -= 1;
        if (shared.activeCallers <= 0) {
          if (inflight.get(key) === shared) inflight.delete(key);
          shared.controller.abort(callerSignal?.reason);
        }
        reject(callerSignal?.reason);
      };
      if (callerSignal) {
        callerSignal.addEventListener("abort", onAbort, { once: true });
      }
      shared.promise.then(
        (response) => {
          if (settled) return;
          settled = true;
          cleanup();
          shared.activeCallers -= 1;
          resolve(shared.activeCallers === 0 ? response : response.clone());
        },
        (error) => {
          if (settled) return;
          settled = true;
          cleanup();
          shared.activeCallers -= 1;
          reject(error);
        },
      );
    });
  };
}

// Anchor an opt-in boundary to the existing API traffic, independent of the device clock.
// HTTP Date has second precision. Use the start of that second to avoid dropping live hints.
let apiClock: { server: number; received: number } | undefined;

export function apiTimeAt(monotonicTime: number): number | undefined {
  return apiClock && apiClock.server + monotonicTime - apiClock.received;
}

/** Web owns cookie identity; neither SDK nor capability modules read session cookies. */
export function createWebDokodClient(fetcher: typeof fetch = fetch, requestTimeoutMs = dokodRequestTimeoutMs) {
  const session = accountSessionSignal();
  const read = withInflightGetDedup(withBootApiPrefetch(fetcher));
  const transportFetch: typeof fetch = async (input, init) => {
    const response = await read(input, init);
    const server = Date.parse(response.headers?.get?.("date") ?? "");
    if (Number.isFinite(server)) apiClock = { server, received: performance.now() };
    return response;
  };
  const scoped = (send: typeof fetch): typeof fetch => (input, init) => {
    // A keepalive request gives something back as the page closes, which is after the session ended.
    if (init?.keepalive) return send(input, init);
    if (session.aborted) return Promise.reject(session.reason);
    const signal = init?.signal ? AbortSignal.any([session, init.signal]) : session;
    return send(input, { ...init, signal });
  };
  return createDokodClient({
    fetch: scoped(transportFetch),
    requestTimeoutMs,
    credentials: "same-origin",
    transferFetch: scoped(fetcher),
    clientComputerId: desktopComputerId,
    onRequest: (observation) => {
      if (session.aborted && observation.outcome === "error" && observation.errorSource === "client") {
        signalTelemetry("http_observation", {
          ...observation,
          outcome: "aborted",
          status: 0,
          errorSource: undefined,
          errorCode: undefined,
          uncertain: false,
        });
        return;
      }
      signalTelemetry("http_observation", observation);
    },
  });
}
