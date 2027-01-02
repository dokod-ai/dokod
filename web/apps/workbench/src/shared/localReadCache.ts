/**
 * Ephemeral, read-only IndexedDB SWR cache for instant repeat loads.
 *
 * - Strictly partitioned by `accountId` and cleared on logout / account switch / 401.
 * - Never acts as a source of truth and never triggers writes or sandbox activation.
 * - Bounded by per-namespace LRU limits, a 7-day idle TTL sweep, and an automatic
 *   clear-and-retry + thread circuit-breaker on `QuotaExceededError`.
 */

const DB_NAME = "dokod.workbench.read-cache";
const DB_VERSION = 1;
const STORE_NAME = "entries";
export const ACCOUNT_MARKER_KEY = "dokod.readCache.account.v1";
const SCHEMA_VERSION = 1;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type LocalReadCacheNamespace =
  | "inbox"
  | "threads"
  | "computers"
  | "thread"
  | "taskProgress"
  | "assistantPreview";

const NAMESPACE_LIMITS: Readonly<Record<LocalReadCacheNamespace, number>> = {
  inbox: 1,
  threads: 1,
  computers: 1,
  taskProgress: 2,
  thread: 24,
  assistantPreview: 1,
};

interface CacheRecord<T = unknown> {
  readonly key: string;
  readonly accountId: string;
  readonly namespace: LocalReadCacheNamespace;
  readonly schemaVersion: number;
  readonly savedAt: number;
  readonly accessedAt: number;
  readonly value: T;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let storageDisabled = false;
let activeAccountId = "";
let lastConfirmedAccountId = "";
let markerConfirmedAccountId = "";
let cacheGeneration = 0;
let clearGeneration = 0;
const activeWrites = new Set<IDBTransaction>();
let idlePruneScheduled = false;
const pendingWrites = new Map<string, ReturnType<typeof setTimeout>>();

function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: string; code?: number };
  return (
    err.name === "QuotaExceededError" ||
    err.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    err.code === 22 ||
    err.code === 1014
  );
}

function makeKey(accountId: string, namespace: LocalReadCacheNamespace, id: string): string {
  return `${accountId}:${namespace}:${id}`;
}

function getSafeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function getSafeIndexedDb(): IDBFactory | null {
  try {
    return typeof indexedDB === "undefined" ? null : indexedDB;
  } catch {
    storageDisabled = true;
    return null;
  }
}

function openDb(): Promise<IDBDatabase | null> {
  const idb = storageDisabled ? null : getSafeIndexedDb();
  if (storageDisabled || !idb) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = idb.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (db.objectStoreNames.contains(STORE_NAME)) {
          db.deleteObjectStore(STORE_NAME);
        }
        const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
        store.createIndex("by_accessedAt", "accessedAt", { unique: false });
        store.createIndex("by_namespace", ["accountId", "namespace", "accessedAt"], {
          unique: false,
        });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        storageDisabled = true;
        dbPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        resolve(null);
      };
    } catch {
      storageDisabled = true;
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

function clearStore(db: IDBDatabase): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function scheduleIdleTask(fn: () => void): void {
  if (typeof window === "undefined") return;
  const ric = (window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
  }).requestIdleCallback;
  if (typeof ric === "function") {
    ric(fn, { timeout: 5000 });
  } else {
    setTimeout(fn, 1500);
  }
}

async function pruneExpiredEntries(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const cutoff = Date.now() - TTL_MS;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const index = store.index("by_accessedAt");
      const range = IDBKeyRange.upperBound(cutoff);
      const cursorReq = index.openCursor(range);
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function putRecordWithLru(db: IDBDatabase, record: CacheRecord): Promise<"ok" | "quota" | "error"> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(record);

      const limit = NAMESPACE_LIMITS[record.namespace];
      if (limit > 1) {
        const index = store.index("by_namespace");
        const range = IDBKeyRange.bound(
          [record.accountId, record.namespace, 0],
          [record.accountId, record.namespace, Number.MAX_SAFE_INTEGER],
        );
        const keysReq = index.getAllKeys(range);
        keysReq.onsuccess = () => {
          const keys = keysReq.result;
          const overflow = keys.length - limit;
          if (overflow > 0) {
            for (let i = 0; i < overflow; i += 1) {
              if (keys[i] !== record.key) {
                store.delete(keys[i]!);
              }
            }
          }
        };
      }

      activeWrites.add(tx);
      tx.oncomplete = () => { activeWrites.delete(tx); resolve("ok"); };
      tx.onerror = tx.onabort = () => {
        activeWrites.delete(tx);
        resolve(isQuotaError(tx.error) ? "quota" : "error");
      };
    } catch (error) {
      resolve(isQuotaError(error) ? "quota" : "error");
    }
  });
}

const ACCOUNT_SCOPED_STORAGE_PREFIXES = [
  "dokod.notifications",
  "dokod.thread.drafts.v1",
  "dokod.workbench.agentLastModel.v1",
  "dokod.workbench.paletteLastChoice.v1",
  "dokod.thread.unreadReadOrdinal.v1",
] as const;

function clearAccountScopedLocalStorage(): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (!key) continue;
      if (
        ACCOUNT_SCOPED_STORAGE_PREFIXES.some(
          (prefix) => key === prefix || key.startsWith(`${prefix}:`),
        )
      ) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      storage.removeItem(key);
    }
  } catch {
    // Ignore restricted storage.
  }
}

export function getLocalReadCacheAccount(): string {
  return activeAccountId;
}

export function getLocalReadCacheClearGeneration(): number {
  return clearGeneration;
}

/**
 * Verifies whether a deferred account-scoped write (e.g. debounced unread state)
 * is still authorized to persist for `accountId`, guarding against both local
 * logout/account-switch (`clearGeneration`) and cross-window logout/switch via
 * the shared `ACCOUNT_MARKER_KEY` in `localStorage`.
 */
export function isLocalReadCacheAccountCurrentForPersist(
  accountId: string,
  expectedClearGeneration?: number,
): boolean {
  if (!accountId) return false;
  if (expectedClearGeneration !== undefined && expectedClearGeneration !== clearGeneration) {
    return false;
  }
  if (lastConfirmedAccountId && lastConfirmedAccountId !== accountId) {
    return false;
  }
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      const marker = storage.getItem(ACCOUNT_MARKER_KEY);
      if (marker !== null && marker !== accountId) {
        return false;
      }
      if (marker === null && markerConfirmedAccountId === accountId) {
        return false;
      }
    } catch {
      // Ignore restricted storage.
    }
  }
  return true;
}

/**
 * Binds the cache to the authenticated account. If a different account was
 * previously cached in this browser profile, the entire store is wiped first.
 */
export function setLocalReadCacheAccount(accountId: string): void {
  if (!accountId) return;
  // A different tab may already have updated the shared marker while
  // this document was frozen. Keep the last identity across suspension.
  const changedHere = !!lastConfirmedAccountId && lastConfirmedAccountId !== accountId;
  lastConfirmedAccountId = activeAccountId = accountId;
  let previousAccount = "";
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      previousAccount = storage.getItem(ACCOUNT_MARKER_KEY) ?? "";
      if (previousAccount !== accountId) {
        storage.setItem(ACCOUNT_MARKER_KEY, accountId);
      }
      markerConfirmedAccountId = accountId;
    } catch {
      // Ignore restricted storage.
    }
  }
  if (changedHere || previousAccount !== accountId) {
    notifyCacheCleared("clear");
    // Another tab may already own drafts for the new account.
    if (previousAccount && previousAccount !== accountId) clearAccountScopedLocalStorage();
    void openDb().then((db) => (db ? clearStore(db) : false));
  } else if (!idlePruneScheduled) {
    idlePruneScheduled = true;
    scheduleIdleTask(() => {
      void pruneExpiredEntries();
    });
  }
}

type CacheClearListener = (reason: "suspend" | "clear") => void;
const clearListeners = new Set<CacheClearListener>();

/** Registers a callback to clear module-level in-memory caches on logout or account switch. */
export function onLocalReadCacheCleared(listener: CacheClearListener): () => void {
  clearListeners.add(listener);
  return () => {
    clearListeners.delete(listener);
  };
}

export function suspendLocalReadCache(): void {
  activeAccountId = "";
  notifyCacheCleared("suspend");
}

function notifyCacheCleared(reason: "suspend" | "clear"): void {
  cacheGeneration++;
  if (reason === "clear") {
    clearGeneration++;
  }
  for (const timer of pendingWrites.values()) clearTimeout(timer);
  pendingWrites.clear();
  for (const tx of activeWrites) {
    try { tx.abort(); } catch { /* Already committed. */ }
  }
  activeWrites.clear();
  for (const listener of clearListeners) {
    try {
      listener(reason);
    } catch {
      // Ignore individual cleanup errors.
    }
  }
}

/** Clears all cached read snapshots (called on logout or unauthenticated state). */
export function clearLocalReadCache(): void {
  lastConfirmedAccountId = activeAccountId = markerConfirmedAccountId = "";
  notifyCacheCleared("clear");
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      storage.removeItem(ACCOUNT_MARKER_KEY);
    } catch {
      // Ignore restricted storage.
    }
  }
  clearAccountScopedLocalStorage();
  if (storageDisabled || !getSafeIndexedDb()) return;
  void openDb().then((db) => (db ? clearStore(db) : false));
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== ACCOUNT_MARKER_KEY) return;
    const currentIdentity = activeAccountId || lastConfirmedAccountId;
    if (!currentIdentity) return;
    if (event.newValue !== currentIdentity) {
      lastConfirmedAccountId = activeAccountId = markerConfirmedAccountId = "";
      notifyCacheCleared("clear");
    }
  });
}

/** Reads a cached snapshot for the given account, returning null on miss/expiry/error. */
export async function readLocalReadCache<T>(
  accountId: string,
  namespace: LocalReadCacheNamespace,
  id: string,
  maxAgeMs: number = TTL_MS,
): Promise<T | null> {
  const generation = cacheGeneration;
  if (!accountId || storageDisabled) return null;
  if (activeAccountId !== accountId) return null;
  const db = await openDb();
  if (!db) return null;
  const key = makeKey(accountId, namespace, id);
  const record = await new Promise<CacheRecord<T> | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as CacheRecord<T> | undefined) ?? null);
      req.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  if (!record || generation !== cacheGeneration) return null;
  if (
    record.accountId !== accountId ||
    record.schemaVersion !== SCHEMA_VERSION ||
    Date.now() - record.savedAt > maxAgeMs
  ) {
    return null;
  }
  return record.value;
}

function clonePlainForIdb<T>(value: T): { ok: true; value: T } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(JSON.stringify(value)) as T };
  } catch {
    return { ok: false };
  }
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 3;
}

/**
 * Deletes every record in a single namespace (optionally scoped to one account)
 * without touching other namespaces in `dokod.workbench.read-cache`.
 * Returns `false` if an IndexedDB delete transaction failed or aborted.
 */
export async function deleteLocalReadCacheNamespace(
  namespace: LocalReadCacheNamespace,
  accountId?: string,
): Promise<boolean> {
  for (const [key, timer] of pendingWrites) {
    const matchesNamespace = accountId
      ? key.startsWith(`${accountId}:${namespace}:`)
      : key.includes(`:${namespace}:`);
    if (matchesNamespace) {
      clearTimeout(timer);
      pendingWrites.delete(key);
    }
  }
  const idb = getSafeIndexedDb();
  if (storageDisabled) return false;
  if (!idb) return true;
  const db = await openDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      if (accountId) {
        const index = store.index("by_namespace");
        const range = IDBKeyRange.bound(
          [accountId, namespace, 0],
          [accountId, namespace, Number.MAX_SAFE_INTEGER],
        );
        const keysReq = index.getAllKeys(range);
        keysReq.onsuccess = () => {
          for (const key of keysReq.result) {
            store.delete(key);
          }
        };
      } else {
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          const record = cursor.value as Partial<CacheRecord> | undefined;
          if (record?.namespace === namespace) {
            cursor.delete();
          }
          cursor.continue();
        };
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Writes a single record with UTF-8 byte cap and pre-commit guard.
 * Never clears the rest of the database or disables other namespaces on quota
 * pressure or oversized payloads — silently skips the write instead.
 */
export async function putLocalReadCacheEntryGuarded<T>(options: {
  readonly accountId: string;
  readonly namespace: LocalReadCacheNamespace;
  readonly id: string;
  readonly value: T;
  readonly maxBytes: number;
  readonly shouldCommit?: () => boolean;
}): Promise<"ok" | "skipped" | "quota" | "error"> {
  const { accountId, namespace, id, value, maxBytes, shouldCommit } = options;
  const generation = cacheGeneration;
  if (!accountId || storageDisabled || !getSafeIndexedDb()) {
    return "skipped";
  }
  if (activeAccountId !== accountId) {
    return "skipped";
  }
  if (shouldCommit && !shouldCommit()) {
    return "skipped";
  }
  let plainValue: T;
  try {
    const serialized = JSON.stringify(value);
    if (typeof serialized !== "string" || utf8ByteLength(serialized) > maxBytes) {
      return "skipped";
    }
    plainValue = JSON.parse(serialized) as T;
  } catch {
    return "skipped";
  }
  const db = await openDb();
  if (!db || storageDisabled || generation !== cacheGeneration) return "skipped";
  if (activeAccountId !== accountId) return "skipped";
  if (shouldCommit && !shouldCommit()) return "skipped";
  const now = Date.now();
  const record: CacheRecord<T> = {
    key: makeKey(accountId, namespace, id),
    accountId,
    namespace,
    schemaVersion: SCHEMA_VERSION,
    savedAt: now,
    accessedAt: now,
    value: plainValue,
  };
  return putRecordWithLru(db, record);
}

/** Atomically amend an existing record without renewing its age or recreating a deleted entry. */
export async function updateLocalReadCacheEntry(
  accountId: string,
  namespace: LocalReadCacheNamespace,
  id: string,
  update: (value: unknown) => unknown | null,
): Promise<void> {
  if (!accountId || storageDisabled || activeAccountId !== accountId) return;
  const generation = cacheGeneration;
  const db = await openDb();
  if (!db || storageDisabled || generation !== cacheGeneration || activeAccountId !== accountId) return;
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      activeWrites.add(tx);
      tx.oncomplete = tx.onabort = tx.onerror = () => {
        activeWrites.delete(tx);
        resolve();
      };
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(makeKey(accountId, namespace, id));
      request.onsuccess = () => {
        const record: CacheRecord | undefined = request.result;
        if (record?.accountId !== accountId || record.schemaVersion !== SCHEMA_VERSION ||
            record.namespace !== namespace || generation !== cacheGeneration || activeAccountId !== accountId) return;
        const value = update(record.value);
        if (value === null) return;
        try {
          store.put({ ...record, value });
        } catch {
          // A quota or serialization failure must leave the existing snapshot intact.
          tx.abort();
        }
      };
    } catch {
      resolve();
    }
  });
}

/**
 * Schedules a non-blocking write to the read cache (coalesced per key).
 * On `QuotaExceededError`, clears the entire ephemeral cache and retries once;
 * if the retry still fails, disables persistence for the rest of this tab.
 */
export function writeLocalReadCache<T>(
  accountId: string,
  namespace: LocalReadCacheNamespace,
  id: string,
  value: T,
  debounceMs = 400,
): void {
  if (!accountId || storageDisabled || !getSafeIndexedDb()) return;
  if (activeAccountId !== accountId) return;
  const key = makeKey(accountId, namespace, id);
  const generation = cacheGeneration;
  const existing = pendingWrites.get(key);
  if (existing !== undefined) clearTimeout(existing);
  const timer = setTimeout(() => {
    pendingWrites.delete(key);
    if (storageDisabled || generation !== cacheGeneration) return;
    const cloned = clonePlainForIdb(value);
    if (!cloned.ok) return;
    const now = Date.now();
    const record: CacheRecord<T> = {
      key,
      accountId,
      namespace,
      schemaVersion: SCHEMA_VERSION,
      savedAt: now,
      accessedAt: now,
      value: cloned.value,
    };
    void (async () => {
      const db = await openDb();
      if (!db || storageDisabled || generation !== cacheGeneration) return;
      const result = await putRecordWithLru(db, record);
      if (result === "quota" && generation === cacheGeneration) {
        // Ephemeral cache: wipe everything and retry just this fresh entry.
        const cleared = await clearStore(db);
        if (generation !== cacheGeneration) return;
        if (!cleared) {
          storageDisabled = true;
          return;
        }
        const retry = await putRecordWithLru(db, record);
        if (retry !== "ok" && generation === cacheGeneration) {
          storageDisabled = true;
        }
      }
    })();
  }, debounceMs);
  pendingWrites.set(key, timer);
}
