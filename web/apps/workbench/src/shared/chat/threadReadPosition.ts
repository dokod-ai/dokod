// How far the owner has read each conversation. The shell loads this with every page, so what only a
// rendered conversation needs lives in unreadAssistantReplyState.
import {
  getLocalReadCacheAccount,
  getLocalReadCacheClearGeneration,
  isLocalReadCacheAccountCurrentForPersist,
  onLocalReadCacheCleared,
} from "../localReadCache";
import type { StorageLike } from "./threadScrollStorage";

export const THREAD_READ_ORDINAL_STORAGE_KEY_PREFIX =
  "dokod.thread.unreadReadOrdinal.v1";
export const MAX_STORED_READ_ORDINAL_THREADS = 128;
export const MAX_STORED_READ_ORDINALS_ABOVE = 256;
export const MAX_STORED_UNREAD_REPLIES = 100;
export const DEFAULT_READ_ORDINAL_PERSIST_DEBOUNCE_MS = 350;
export const THREAD_READ_ORDINAL_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type UnreadReply = readonly [messageId: string, ordinal: number];

const NO_UNREAD_REPLIES: readonly UnreadReply[] = [];

interface StoredReadOrdinalEntry {
  readonly lastReadOrdinal: number;
  readonly readOrdinalsAbove?: readonly number[];
  readonly updatedAt: number;
  readonly unreadReplies?: readonly UnreadReply[];
  /** The position is where this browser starts counting, not where the owner is known to have read. */
  readonly guessed?: boolean;
}

export interface ThreadReadWaterState {
  readonly lastReadOrdinal: number;
  readonly readOrdinalsAbove: readonly number[];
}

/** `serverOrdinal` is given when a conversation read just told which position the server has. */
export type ReadPositionListener = (threadId: string, lastReadOrdinal: number, serverOrdinal?: number) => void;

export interface ThreadReadHighWaterStore {
  read(threadId: string): number | null;
  readState?(threadId: string): ThreadReadWaterState | null;
  /**
   * Starts counting unread replies above `ordinal` in a conversation this browser has no record of. Such a start is
   * a guess about earlier replies and stays in this browser until the owner reads further; at 0 there are none.
   */
  seedIfMissing(threadId: string, ordinal: number, guessed?: boolean): number;
  advance(threadId: string, ordinal: number): number;
  /** Takes in how far the owner has read on any device; `undefined` when no device has reported it. */
  mergeServerOrdinal(threadId: string, ordinal: string | undefined): void;
  /** Reports every move of `lastReadOrdinal` and every conversation read, except while the position is a guess. */
  subscribeReadPosition(listener: ReadPositionListener): () => void;
  syncReadOrdinalsAbove?(
    threadId: string,
    ordinals: readonly number[],
    fallbackLastReadOrdinal?: number,
  ): readonly number[];
  readUnreadReplies?(threadId: string): readonly UnreadReply[];
  updateUnreadReplies?(threadId: string, additions: readonly UnreadReply[], removeIds?: Iterable<string>): void;
  subscribeUnreadReplies?(listener: (threadId: string) => void): () => void;
  flushPersist?(): void;
  resetMemory(): void;
}

function defaultLocalStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function normalizeMessageOrdinal(raw: unknown): number {
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function normalizeReadOrdinalsAbove(
  raw: unknown,
  lastReadOrdinal: number,
  maxCount: number = MAX_STORED_READ_ORDINALS_ABOVE,
): readonly number[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const unique = new Set<number>();
  for (const item of raw) {
    const ord = normalizeMessageOrdinal(item);
    if (ord > lastReadOrdinal) {
      unique.add(ord);
    }
  }
  if (unique.size === 0) return [];
  const sorted = [...unique].sort((a, b) => a - b);
  return sorted.length > maxCount ? sorted.slice(sorted.length - maxCount) : sorted;
}

function sameOrdinalList(a: readonly number[] | undefined, b: readonly number[]): boolean {
  const lenA = a?.length ?? 0;
  if (lenA !== b.length) return false;
  for (let i = 0; i < b.length; i += 1) {
    if (a![i] !== b[i]) return false;
  }
  return true;
}

function normalizeUnreadReplies(
  entries: Iterable<UnreadReply>,
  lastReadOrdinal: number,
  readOrdinalsAbove: readonly number[],
  maxCount: number = MAX_STORED_UNREAD_REPLIES,
): readonly UnreadReply[] {
  const readAboveSet = readOrdinalsAbove.length > 0 ? new Set(readOrdinalsAbove) : null;
  const deduped = new Map<string, number>();
  for (const [id, ord] of entries) {
    if (
      typeof id !== "string" ||
      id === "" ||
      !Number.isSafeInteger(ord) ||
      ord <= lastReadOrdinal ||
      (readAboveSet !== null && readAboveSet.has(ord))
    ) {
      continue;
    }
    deduped.set(id, ord);
  }
  if (deduped.size === 0) return NO_UNREAD_REPLIES;
  const list: UnreadReply[] = [...deduped.entries()];
  if (list.length <= maxCount) return list;
  list.sort((a, b) => a[1] - b[1]);
  return list.slice(list.length - maxCount);
}

function normalizeStoredEntry(
  raw: unknown,
  fallbackNow: number,
  maxOrdinalsAbove: number = MAX_STORED_READ_ORDINALS_ABOVE,
  maxUnreadReplies: number = MAX_STORED_UNREAD_REPLIES,
): StoredReadOrdinalEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as {
    lastReadOrdinal?: unknown;
    readOrdinalsAbove?: unknown;
    updatedAt?: unknown;
  };
  if (
    typeof candidate.lastReadOrdinal !== "number" ||
    !Number.isFinite(candidate.lastReadOrdinal) ||
    candidate.lastReadOrdinal < 0
  ) {
    return null;
  }
  const lastReadOrdinal = Math.floor(candidate.lastReadOrdinal);
  const updatedAt =
    typeof candidate.updatedAt === "number" &&
    Number.isFinite(candidate.updatedAt)
      ? candidate.updatedAt
      : fallbackNow;
  const readOrdinalsAbove = normalizeReadOrdinalsAbove(
    candidate.readOrdinalsAbove,
    lastReadOrdinal,
    maxOrdinalsAbove,
  );
  const unread = (raw as { unreadReplies?: unknown }).unreadReplies;
  const unreadCandidates = Array.isArray(unread)
    ? unread.filter((reply): reply is UnreadReply => Array.isArray(reply) && reply.length >= 2)
    : NO_UNREAD_REPLIES;
  const unreadReplies = normalizeUnreadReplies(
    unreadCandidates,
    lastReadOrdinal,
    readOrdinalsAbove,
    maxUnreadReplies,
  );
  const guessed = (raw as { guessed?: unknown }).guessed === true;
  return { lastReadOrdinal, readOrdinalsAbove, updatedAt, unreadReplies, ...(guessed ? { guessed } : {}) };
}

export function createThreadReadHighWaterStore(options?: {
  readonly storage?: StorageLike | null;
  readonly keyPrefix?: string;
  readonly getAccountId?: () => string;
  readonly getInvalidationGeneration?: () => number;
  readonly canPersistAccount?: (accountId: string, scheduledGeneration: number) => boolean;
  readonly maxEntries?: number;
  readonly maxOrdinalsAbove?: number;
  readonly maxUnreadReplies?: number;
  readonly persistDebounceMs?: number;
  readonly ttlMs?: number;
  readonly now?: () => number;
}): ThreadReadHighWaterStore {
  const keyPrefix =
    options?.keyPrefix ?? THREAD_READ_ORDINAL_STORAGE_KEY_PREFIX;
  const getAccountId = options?.getAccountId ?? getLocalReadCacheAccount;
  const getInvalidationGeneration = options?.getInvalidationGeneration;
  const canPersistAccount = options?.canPersistAccount;
  const maxEntries = Math.max(
    1,
    options?.maxEntries ?? MAX_STORED_READ_ORDINAL_THREADS,
  );
  const maxOrdinalsAbove = Math.max(
    1,
    options?.maxOrdinalsAbove ?? MAX_STORED_READ_ORDINALS_ABOVE,
  );
  const maxUnreadReplies = Math.max(
    1,
    options?.maxUnreadReplies ?? MAX_STORED_UNREAD_REPLIES,
  );
  const persistDebounceMs = Math.max(0, options?.persistDebounceMs ?? 0);
  const ttlMs = Math.max(0, options?.ttlMs ?? THREAD_READ_ORDINAL_TTL_MS);
  const now = options?.now ?? (() => Date.now());
  const resolveStorage = () =>
    options && "storage" in options
      ? (options.storage ?? null)
      : defaultLocalStorage();

  let hydratedAccountId = "";
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingPersistAccountId = "";
  let pendingPersistGeneration = 0;
  let pendingKeepThreadId: string | undefined;
  const entries = new Map<string, StoredReadOrdinalEntry>();
  const unreadListeners = new Set<(threadId: string) => void>();
  const readPositionListeners = new Set<ReadPositionListener>();

  const notifyReadPosition = (threadId: string, lastReadOrdinal: number, serverOrdinal?: number): void => {
    for (const listener of readPositionListeners) listener(threadId, lastReadOrdinal, serverOrdinal);
  };

  const activeStorageKey = (accountId: string): string =>
    accountId ? `${keyPrefix}:${accountId}` : "";

  const clearPersistTimer = (): void => {
    if (persistTimer !== null) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    pendingPersistAccountId = "";
    pendingPersistGeneration = 0;
    pendingKeepThreadId = undefined;
  };

  const prune = (currentTime: number): boolean => {
    let changed = false;
    if (ttlMs > 0) {
      for (const [id, entry] of entries) {
        if (currentTime - entry.updatedAt > ttlMs) {
          entries.delete(id);
          changed = true;
        }
      }
    }
    if (entries.size > maxEntries) {
      const sorted = [...entries.entries()].sort(
        (a, b) => b[1].updatedAt - a[1].updatedAt,
      );
      for (const [evictId] of sorted.slice(maxEntries)) {
        entries.delete(evictId);
        changed = true;
      }
    }
    return changed;
  };

  const writeNow = (accountId: string, keepThreadId?: string): void => {
    const storage = resolveStorage();
    const key = activeStorageKey(accountId);
    if (!storage || !key) return;
    if (entries.size === 0) {
      try {
        storage.removeItem(key);
      } catch {
        // Ignore restricted storage.
      }
      return;
    }
    const serialize = () => JSON.stringify(Object.fromEntries(entries));
    try {
      storage.setItem(key, serialize());
    } catch {
      const keepCount = Math.max(1, Math.floor(entries.size / 2));
      const sorted = [...entries.entries()].sort((a, b) => {
        if (a[0] === keepThreadId) return -1;
        if (b[0] === keepThreadId) return 1;
        return b[1].updatedAt - a[1].updatedAt;
      });
      entries.clear();
      for (const [id, entry] of sorted.slice(0, keepCount)) {
        entries.set(id, entry);
      }
      try {
        storage.setItem(key, serialize());
      } catch {
        // Keep in-memory state if storage remains unavailable.
      }
    }
  };

  const flushPersist = (): void => {
    if (!pendingPersistAccountId) return;
    const accountId = pendingPersistAccountId;
    const scheduledGeneration = pendingPersistGeneration;
    const keepThreadId = pendingKeepThreadId;
    clearPersistTimer();
    if (accountId !== hydratedAccountId) return;
    if (canPersistAccount && !canPersistAccount(accountId, scheduledGeneration)) {
      hydratedAccountId = "";
      entries.clear();
      return;
    }
    writeNow(accountId, keepThreadId);
  };

  const persist = (accountId: string, keepThreadId?: string): void => {
    const generation = getInvalidationGeneration ? getInvalidationGeneration() : 0;
    if (persistDebounceMs <= 0) {
      clearPersistTimer();
      if (canPersistAccount && !canPersistAccount(accountId, generation)) return;
      writeNow(accountId, keepThreadId);
      return;
    }
    if (pendingPersistAccountId !== accountId) {
      pendingPersistGeneration = generation;
    }
    pendingPersistAccountId = accountId;
    if (keepThreadId) pendingKeepThreadId = keepThreadId;
    if (persistTimer !== null) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      flushPersist();
    }, persistDebounceMs);
    const unref = (persistTimer as { unref?: () => void }).unref;
    if (typeof unref === "function") unref.call(persistTimer);
  };

  const ensureAccountHydrated = (): string => {
    const accountId = getAccountId().trim();
    if (!accountId) {
      flushPersist();
      hydratedAccountId = "";
      entries.clear();
      return "";
    }
    if (hydratedAccountId === accountId) {
      return accountId;
    }
    flushPersist();
    hydratedAccountId = accountId;
    entries.clear();
    const storage = resolveStorage();
    const key = activeStorageKey(accountId);
    if (!storage || !key) return accountId;
    try {
      const raw = storage.getItem(key);
      if (!raw) return accountId;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return accountId;
      }
      const currentTime = now();
      for (const [threadId, value] of Object.entries(parsed)) {
        if (!threadId) continue;
        const normalized = normalizeStoredEntry(
          value,
          currentTime,
          maxOrdinalsAbove,
          maxUnreadReplies,
        );
        if (normalized) {
          entries.set(threadId, normalized);
        }
      }
      if (prune(currentTime)) {
        persist(accountId);
      }
    } catch {
      // Ignore malformed or inaccessible storage.
    }
    return accountId;
  };

  const readValidEntry = (
    threadId: string,
  ): { readonly accountId: string; readonly entry: StoredReadOrdinalEntry | null } => {
    if (!threadId) return { accountId: "", entry: null };
    const accountId = ensureAccountHydrated();
    if (!accountId) return { accountId: "", entry: null };
    const entry = entries.get(threadId);
    if (!entry) return { accountId, entry: null };
    const currentTime = now();
    if (ttlMs > 0 && currentTime - entry.updatedAt > ttlMs) {
      entries.delete(threadId);
      persist(accountId);
      return { accountId, entry: null };
    }
    return { accountId, entry };
  };

  return {
    read(threadId) {
      const { entry } = readValidEntry(threadId);
      return entry ? entry.lastReadOrdinal : null;
    },
    readState(threadId) {
      const { entry } = readValidEntry(threadId);
      if (!entry) return null;
      return {
        lastReadOrdinal: entry.lastReadOrdinal,
        readOrdinalsAbove: entry.readOrdinalsAbove ?? [],
      };
    },
    seedIfMissing(threadId, ordinal, guessed = ordinal > 0) {
      const normalized = Math.max(0, Math.floor(Number.isFinite(ordinal) ? ordinal : 0));
      if (!threadId) return normalized;
      const accountId = ensureAccountHydrated();
      if (!accountId) return normalized;
      const existing = entries.get(threadId);
      const currentTime = now();
      if (existing && (ttlMs === 0 || currentTime - existing.updatedAt <= ttlMs)) {
        return existing.lastReadOrdinal;
      }
      entries.set(threadId, {
        lastReadOrdinal: normalized,
        updatedAt: currentTime,
        ...(guessed ? { guessed } : {}),
      });
      prune(currentTime);
      persist(accountId, threadId);
      if (!guessed) notifyReadPosition(threadId, normalized);
      return normalized;
    },
    advance(threadId, ordinal) {
      const normalized = Math.max(0, Math.floor(Number.isFinite(ordinal) ? ordinal : 0));
      if (!threadId) return normalized;
      const accountId = ensureAccountHydrated();
      if (!accountId) return normalized;
      const currentTime = now();
      const existing = entries.get(threadId);
      const existingValid =
        existing && (ttlMs === 0 || currentTime - existing.updatedAt <= ttlMs)
          ? existing
          : null;
      if (existingValid && normalized <= existingValid.lastReadOrdinal) {
        return existingValid.lastReadOrdinal;
      }
      const remainingAbove = normalizeReadOrdinalsAbove(
        existingValid?.readOrdinalsAbove,
        normalized,
        maxOrdinalsAbove,
      );
      const unreadReplies = existingValid?.unreadReplies?.filter(([, ord]) => ord > normalized);
      entries.set(threadId, {
        lastReadOrdinal: normalized,
        readOrdinalsAbove: remainingAbove,
        updatedAt: currentTime,
        unreadReplies,
      });
      prune(currentTime);
      persist(accountId, threadId);
      if (unreadReplies?.length !== existingValid?.unreadReplies?.length) {
        for (const listener of unreadListeners) listener(threadId);
      }
      notifyReadPosition(threadId, normalized);
      return normalized;
    },
    mergeServerOrdinal(threadId, ordinal) {
      const serverOrdinal = ordinal === undefined ? undefined : normalizeMessageOrdinal(ordinal);
      // Also creates the entry at 0: nothing read is known, which is not the same as no record.
      if (serverOrdinal !== undefined) this.advance(threadId, serverOrdinal);
      const { entry } = readValidEntry(threadId);
      if (entry && !entry.guessed) notifyReadPosition(threadId, entry.lastReadOrdinal, serverOrdinal);
    },
    subscribeReadPosition(listener) {
      readPositionListeners.add(listener);
      return () => { readPositionListeners.delete(listener); };
    },
    syncReadOrdinalsAbove(threadId, ordinals, fallbackLastReadOrdinal = 0) {
      if (!threadId) return [];
      const accountId = ensureAccountHydrated();
      if (!accountId) return [];
      const currentTime = now();
      const existing = entries.get(threadId);
      const existingValid =
        existing && (ttlMs === 0 || currentTime - existing.updatedAt <= ttlMs)
          ? existing
          : null;
      const normalizedFallback = Math.max(
        0,
        Math.floor(
          Number.isFinite(fallbackLastReadOrdinal) ? fallbackLastReadOrdinal : 0,
        ),
      );
      const lastReadOrdinal = Math.max(
        existingValid?.lastReadOrdinal ?? 0,
        normalizedFallback,
      );
      const normalizedAbove = normalizeReadOrdinalsAbove(
        [...(existingValid?.readOrdinalsAbove ?? []), ...ordinals],
        lastReadOrdinal,
        maxOrdinalsAbove,
      );
      if (!existingValid && normalizedAbove.length === 0) {
        return [];
      }
      if (
        existingValid &&
        existingValid.lastReadOrdinal === lastReadOrdinal &&
        sameOrdinalList(existingValid.readOrdinalsAbove, normalizedAbove)
      ) {
        return existingValid.readOrdinalsAbove ?? [];
      }
      const unreadReplies = existingValid?.unreadReplies?.filter(
        ([, ord]) => ord > lastReadOrdinal && !normalizedAbove.includes(ord),
      );
      const moved = existingValid !== null && lastReadOrdinal > existingValid.lastReadOrdinal;
      const guessed = !moved && (existingValid === null || existingValid.guessed);
      entries.set(threadId, {
        lastReadOrdinal,
        readOrdinalsAbove: normalizedAbove,
        updatedAt: currentTime,
        unreadReplies,
        ...(guessed ? { guessed } : {}),
      });
      prune(currentTime);
      persist(accountId, threadId);
      if (unreadReplies?.length !== existingValid?.unreadReplies?.length) {
        for (const listener of unreadListeners) listener(threadId);
      }
      if (moved) notifyReadPosition(threadId, lastReadOrdinal);
      return normalizedAbove;
    },
    readUnreadReplies(threadId) {
      return readValidEntry(threadId).entry?.unreadReplies ?? NO_UNREAD_REPLIES;
    },
    updateUnreadReplies(threadId, additions, removeIds = []) {
      const { accountId, entry } = readValidEntry(threadId);
      if (!accountId) return;
      const previous = entry?.unreadReplies ?? NO_UNREAD_REPLIES;
      const lastReadOrdinal = entry?.lastReadOrdinal ?? 0;
      const readOrdinalsAbove = entry?.readOrdinalsAbove ?? [];
      const merged = new Map(previous);
      for (const id of removeIds) merged.delete(id);
      for (const [id, ord] of additions) merged.set(id, ord);
      const unreadReplies = normalizeUnreadReplies(
        merged.entries(),
        lastReadOrdinal,
        readOrdinalsAbove,
        maxUnreadReplies,
      );
      if (previous.length === unreadReplies.length && previous.every(
        ([id, ord], index) => id === unreadReplies[index]?.[0] && ord === unreadReplies[index]?.[1],
      )) return;
      const currentTime = now();
      entries.set(threadId, { ...(entry ?? { guessed: true }), lastReadOrdinal, unreadReplies, updatedAt: currentTime });
      prune(currentTime);
      persist(accountId, threadId);
      for (const listener of unreadListeners) listener(threadId);
    },
    subscribeUnreadReplies(listener) {
      unreadListeners.add(listener);
      return () => { unreadListeners.delete(listener); };
    },
    flushPersist() {
      flushPersist();
    },
    resetMemory() {
      clearPersistTimer();
      hydratedAccountId = "";
      entries.clear();
    },
  };
}

export const threadReadHighWaterStore = createThreadReadHighWaterStore({
  persistDebounceMs: DEFAULT_READ_ORDINAL_PERSIST_DEBOUNCE_MS,
  getInvalidationGeneration: getLocalReadCacheClearGeneration,
  canPersistAccount: isLocalReadCacheAccountCurrentForPersist,
});
onLocalReadCacheCleared((reason) => {
  if (reason === "suspend") {
    threadReadHighWaterStore.flushPersist?.();
  }
  threadReadHighWaterStore.resetMemory();
});
if (typeof window !== "undefined") {
  // Capture phase ensures pending debounced unread writes flush before
  // `main.tsx`'s bubble-phase `pagehide` handler suspends/disposes the app.
  window.addEventListener(
    "pagehide",
    () => {
      threadReadHighWaterStore.flushPersist?.();
    },
    { capture: true },
  );
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      threadReadHighWaterStore.flushPersist?.();
    }
  });
}
