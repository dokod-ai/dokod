import {
  ASSISTANT_LAST_SCREEN_CACHE_MAX_BYTES,
  ASSISTANT_LAST_SCREEN_CACHE_TTL_MS,
  parseAssistantLastScreenPreview,
  type AssistantLastScreenPreview,
} from "./assistantLastScreenCacheSchema";
import {
  deleteLocalReadCacheNamespace,
  getLocalReadCacheAccount,
  onLocalReadCacheCleared,
  putLocalReadCacheEntryGuarded,
  readLocalReadCache,
  updateLocalReadCacheEntry,
} from "./localReadCache";

const EPOCH_STORAGE_KEY = "dokod.assistant.lastScreenCache.epoch.v1";
const BROADCAST_CHANNEL_NAME = "dokod.assistant.lastScreenCache.v1";
const CACHE_NAMESPACE = "assistantPreview" as const;
const CACHE_ENTRY_ID = "latest";
const WRITE_DEBOUNCE_MS = 450;
const WRITE_IDLE_TIMEOUT_MS = 1500;

type InvalidationReason = "clear" | "auth" | "account-switch" | "cross-tab";

export interface AssistantPreviewWriteLease {
  readonly accountId: string;
  readonly epoch: number;
}

interface BroadcastPayload {
  readonly type: "invalidate";
  readonly epoch: number;
  readonly reason: InvalidationReason;
}

let inMemoryEpoch = 0;
let epochLoaded = false;
let initialized = false;
let broadcastChannel: BroadcastChannel | null = null;
let currentWrite: {
  readonly accountId: string;
  readonly epoch: number;
  canCommit(): boolean;
  pending: boolean;
  preview: AssistantLastScreenPreview | null;
} | null = null;
let pendingWriteTimer: ReturnType<typeof setTimeout> | null = null;
let pendingIdleHandle: number | null = null;
let prefetched: {
  readonly accountId: string;
  readonly epoch: number;
  settled: boolean;
  value: AssistantLastScreenPreview | null;
  readonly promise: Promise<AssistantLastScreenPreview | null>;
} | null = null;

const invalidationListeners = new Set<(reason: InvalidationReason) => void>();

function readStoredEpoch(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(EPOCH_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeStoredEpoch(epoch: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(EPOCH_STORAGE_KEY, String(epoch));
  } catch {
    // Keep monotonic in-memory epoch when storage is restricted.
  }
}

export function getAssistantLastScreenCacheEpoch(): number {
  if (!epochLoaded) {
    const stored = readStoredEpoch();
    if (stored > inMemoryEpoch) {
      inMemoryEpoch = stored;
    }
    epochLoaded = true;
  }
  return inMemoryEpoch;
}

/**
 * Re-reads the persisted epoch from `localStorage` on write, epoch-bump, and cross-tab
 * boundaries so lagging tabs never regress the shared epoch or commit stale leases.
 */
function refreshPersistedEpoch(): number {
  const stored = readStoredEpoch();
  if (stored > inMemoryEpoch) {
    inMemoryEpoch = stored;
  }
  epochLoaded = true;
  return inMemoryEpoch;
}

function bumpPersistedEpoch(): number {
  const nextEpoch = refreshPersistedEpoch() + 1;
  inMemoryEpoch = nextEpoch;
  epochLoaded = true;
  writeStoredEpoch(nextEpoch);
  return nextEpoch;
}

function cancelPendingWrite(): void {
  currentWrite = null;
  if (pendingWriteTimer !== null) {
    clearTimeout(pendingWriteTimer);
    pendingWriteTimer = null;
  }
  if (pendingIdleHandle !== null) {
    if (typeof cancelIdleCallback === "function") {
      cancelIdleCallback(pendingIdleHandle);
    }
    pendingIdleHandle = null;
  }
}

function notifyInvalidated(reason: InvalidationReason): void {
  for (const listener of invalidationListeners) {
    try {
      listener(reason);
    } catch {
      // Ignore individual subscriber errors.
    }
  }
}

function applyRemoteInvalidation(remoteEpoch: number, reason: InvalidationReason): void {
  const persistedEpoch = refreshPersistedEpoch();
  const nextEpoch = Math.max(persistedEpoch, remoteEpoch);
  inMemoryEpoch = nextEpoch;
  epochLoaded = true;
  cancelPendingWrite();
  prefetched = null;
  notifyInvalidated(reason);
}

function ensureCrossTabListeners(): void {
  if (initialized) return;
  initialized = true;
  inMemoryEpoch = readStoredEpoch();
  epochLoaded = true;

  onLocalReadCacheCleared(reason => {
    cancelPendingWrite();
    prefetched = null;
    // Freezing this document must not invalidate another active tab.
    if (reason === "suspend") return;
    const nextEpoch = bumpPersistedEpoch();
    notifyInvalidated("account-switch");
    if (broadcastChannel) {
      try {
        const payload: BroadcastPayload = {
          type: "invalidate",
          epoch: nextEpoch,
          reason: "account-switch",
        };
        broadcastChannel.postMessage(payload);
      } catch {
        // Storage event on EPOCH_STORAGE_KEY still propagates across tabs.
      }
    }
  });

  if (typeof window === "undefined") return;

  window.addEventListener("storage", (event) => {
    if (event.key === null) {
      applyRemoteInvalidation(refreshPersistedEpoch(), "cross-tab");
      return;
    }
    if (event.key === EPOCH_STORAGE_KEY) {
      const next = event.newValue ? Number.parseInt(event.newValue, 10) : 0;
      const persisted = refreshPersistedEpoch();
      applyRemoteInvalidation(
        Number.isFinite(next) && next > 0 ? Math.max(persisted, next) : persisted,
        "cross-tab",
      );
    }
  });

  if (typeof BroadcastChannel === "function") {
    try {
      broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      broadcastChannel.onmessage = (event: MessageEvent<unknown>) => {
        const data = event.data as Partial<BroadcastPayload> | null;
        if (!data || data.type !== "invalidate") return;
        const persisted = refreshPersistedEpoch();
        const remoteEpoch =
          typeof data.epoch === "number" && Number.isFinite(data.epoch)
            ? Math.floor(data.epoch)
            : persisted;
        applyRemoteInvalidation(remoteEpoch, data.reason ?? "cross-tab");
      };
    } catch {
      broadcastChannel = null;
    }
  }
}

export function initAssistantLastScreenCacheInvalidation(): void {
  ensureCrossTabListeners();
}

export function onAssistantLastScreenCacheInvalidated(
  listener: (reason: InvalidationReason) => void,
): () => void {
  ensureCrossTabListeners();
  invalidationListeners.add(listener);
  return () => {
    invalidationListeners.delete(listener);
  };
}

/**
 * Captures write provenance at the moment an authoritative server snapshot succeeds.
 * Any subsequent invalidation, logout, auth failure, or account switch bumps the epoch
 * and renders this lease permanently non-committable.
 */
export function captureAssistantPreviewWriteLease(
  accountId: string,
): AssistantPreviewWriteLease | null {
  ensureCrossTabListeners();
  if (!accountId) return null;
  const activeAccount = getLocalReadCacheAccount();
  if (activeAccount !== accountId) return null;
  return {
    accountId,
    epoch: refreshPersistedEpoch(),
  };
}

/**
 * Immediately clears the saved Assistant preview snapshot, bumps the persistent invalidation
 * epoch, and broadcasts cross-tab invalidation so no stale tab or in-flight write can write back.
 */
export function invalidateAssistantLastScreenCache(
  reason: InvalidationReason = "clear",
  accountId?: string,
): Promise<boolean> {
  ensureCrossTabListeners();
  const nextEpoch = bumpPersistedEpoch();
  cancelPendingWrite();
  prefetched = null;
  notifyInvalidated(reason);
  if (broadcastChannel) {
    try {
      const payload: BroadcastPayload = {
        type: "invalidate",
        epoch: nextEpoch,
        reason,
      };
      broadcastChannel.postMessage(payload);
    } catch {
      // Storage event on EPOCH_STORAGE_KEY still propagates across tabs.
    }
  }
  return deleteLocalReadCacheNamespace(CACHE_NAMESPACE, accountId);
}

/**
 * Removes only the current account's cached preview without broadcasting a global
 * disable/clear epoch bump (used when an active conversation is empty, archived, or reset).
 */
export function clearAccountAssistantLastScreenPreview(accountId: string): Promise<boolean> {
  ensureCrossTabListeners();
  cancelPendingWrite();
  if (prefetched && prefetched.accountId === accountId) {
    prefetched = null;
  }
  if (!accountId) return Promise.resolve(true);
  return deleteLocalReadCacheNamespace(CACHE_NAMESPACE, accountId);
}

async function readValidatedPreviewFromDisk(
  accountId: string,
  expectedEpoch: number,
): Promise<AssistantLastScreenPreview | null> {
  if (!accountId) return null;
  const activeAccount = getLocalReadCacheAccount();
  if (activeAccount !== accountId) return null;
  const raw = await readLocalReadCache<unknown>(
    accountId,
    CACHE_NAMESPACE,
    CACHE_ENTRY_ID,
    ASSISTANT_LAST_SCREEN_CACHE_TTL_MS,
  );
  if (!raw) return null;
  const latestEpoch = refreshPersistedEpoch();
  if (latestEpoch !== expectedEpoch) return null;
  const latestAccount = getLocalReadCacheAccount();
  if (latestAccount !== accountId) return null;
  const parsed = parseAssistantLastScreenPreview(raw, {
    expectedAccountId: accountId,
    minEpoch: latestEpoch,
  });
  if (!parsed) {
    void deleteLocalReadCacheNamespace(CACHE_NAMESPACE, accountId);
    return null;
  }
  return parsed;
}

/**
 * Starts reading the cached preview as soon as account identity is confirmed so it can
 * race in parallel with `boot-prefetch`'s `api.home()`.
 */
export function prefetchAssistantLastScreenPreview(
  accountId: string,
): Promise<AssistantLastScreenPreview | null> {
  ensureCrossTabListeners();
  if (!accountId) {
    prefetched = null;
    return Promise.resolve(null);
  }
  const epoch = refreshPersistedEpoch();
  if (prefetched && prefetched.accountId === accountId && prefetched.epoch === epoch) {
    return prefetched.promise;
  }
  const entry = {
    accountId,
    epoch,
    settled: false,
    value: null as AssistantLastScreenPreview | null,
    promise: Promise.resolve(null as AssistantLastScreenPreview | null),
  };
  entry.promise = readValidatedPreviewFromDisk(accountId, epoch)
    .then((result) => {
      entry.settled = true;
      entry.value = result;
      return result;
    })
    .catch(() => {
      entry.settled = true;
      entry.value = null;
      return null;
    });
  prefetched = entry;
  return entry.promise;
}

/**
 * Synchronously peeks an already-settled prefetched preview so the very first render
 * after identity confirmation skips the loading skeleton with zero frame flash.
 */
export function peekPrefetchedAssistantLastScreenPreview(accountId: string): {
  readonly settled: boolean;
  readonly value: AssistantLastScreenPreview | null;
} {
  ensureCrossTabListeners();
  if (!accountId) {
    return { settled: true, value: null };
  }
  const epoch = getAssistantLastScreenCacheEpoch();
  if (!prefetched || prefetched.accountId !== accountId || prefetched.epoch !== epoch) {
    return { settled: false, value: null };
  }
  return { settled: prefetched.settled, value: prefetched.value };
}

/**
 * Schedules a debounced, strict-whitelisted, lease-guarded write of the latest confirmed
 * Assistant conversation preview. Requires a `writeLease` captured when the snapshot was
 * freshly confirmed from the server so stale tabs can never write back after logout/clear.
 * Silently skips writes over 512 KB or on quota errors without clearing other namespaces.
 */
export function scheduleAssistantPreviewCommit(
  lease: AssistantPreviewWriteLease,
  build: () => AssistantLastScreenPreview | null,
): void {
  const { accountId, epoch } = lease;
  const validPersisted = () =>
    refreshPersistedEpoch() === epoch &&
    getLocalReadCacheAccount() === accountId;
  if (!accountId || !validPersisted()) return;
  const previous = currentWrite?.preview ?? null;
  cancelPendingWrite();
  const canCommit = (): boolean => currentWrite === write && validPersisted();
  // The next build can reuse known dimensions during debounce. Its predecessor
  // is no longer a write target, even if both commits are for the same Thread.
  const write = { accountId, epoch, canCommit, pending: true, preview: previous };
  currentWrite = write;
  pendingWriteTimer = setTimeout(() => {
    pendingWriteTimer = null;
    const runWrite = () => {
      if (!canCommit()) return;
      const preview = build();
      if (!preview) {
        void clearAccountAssistantLastScreenPreview(accountId);
        return;
      }

      write.pending = false;
      write.preview = preview;
      void putLocalReadCacheEntryGuarded({
        accountId,
        namespace: CACHE_NAMESPACE,
        id: CACHE_ENTRY_ID,
        value: preview,
        maxBytes: ASSISTANT_LAST_SCREEN_CACHE_MAX_BYTES,
        shouldCommit: canCommit,
      });
    };

    if (typeof requestIdleCallback === "function") {
      pendingIdleHandle = requestIdleCallback(
        () => {
          pendingIdleHandle = null;
          runWrite();
        },
        { timeout: WRITE_IDLE_TIMEOUT_MS },
      );
    } else {
      runWrite();
    }
  }, WRITE_DEBOUNCE_MS);
}

// A mounted conversation can outlive a clear cycle. Only the current
// server-confirmed write carries a lease. The prefetched preview is read-only,
// and serves as a verified read-only fallback while the initial pending write
// has not yet materialized a committed snapshot (so it can inherit image sizes).
export function latestAssistantPreview(accountId: string) {
  if (!accountId) return null;
  if (!currentWrite && !prefetched) return null;
  if (getLocalReadCacheAccount() !== accountId) return null;
  const epoch = getAssistantLastScreenCacheEpoch();
  if (currentWrite) {
    if (currentWrite.accountId !== accountId || currentWrite.epoch !== epoch) {
      return null;
    }
    const preview = currentWrite.preview;
    if (preview) {
      return preview.accountId === accountId && preview.epoch === epoch ? preview : null;
    }
    if (!currentWrite.pending) return null;
  }
  const preview = peekPrefetchedAssistantLastScreenPreview(accountId).value;
  return preview?.accountId === accountId && preview.epoch === epoch ? preview : null;
}

/** The disk comparison runs inside the same readwrite transaction as the patch. */
export function amendAssistantPreview(
  expected: AssistantLastScreenPreview,
  amend: (preview: AssistantLastScreenPreview) => AssistantLastScreenPreview | null,
): void {
  const write = currentWrite;
  if (!write || write.pending || write.preview !== expected || !write.canCommit()) return;
  const next = amend(expected);
  if (!next) return;
  write.preview = next;
  void updateLocalReadCacheEntry(expected.accountId, CACHE_NAMESPACE, CACHE_ENTRY_ID, raw => {
    if (!write.canCommit()) return null;
    const stored = parseAssistantLastScreenPreview(raw, {
      expectedAccountId: expected.accountId, minEpoch: expected.epoch,
    });
    if (!stored || stored.epoch !== expected.epoch || stored.savedAt !== expected.savedAt ||
        stored.threadId !== expected.threadId || stored.routerConversationId !== expected.routerConversationId) return null;
    return amend(stored);
  });
}

// Register cross-tab & localReadCache invalidation hooks eagerly on module load
// so 401/logout/account-switch always propagates even before any preview read occurs.
ensureCrossTabListeners();
