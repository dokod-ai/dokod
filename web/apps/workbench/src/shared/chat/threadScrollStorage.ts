export type ThreadScrollFollowMode = "following" | "detached";

export interface ThreadScrollAnchor {
  readonly messageId: string;
  /** Anchor element's top minus viewport's top in CSS px (negative when partially above viewport top). */
  readonly offset: number;
}

export interface PersistedThreadScrollState {
  readonly mode: ThreadScrollFollowMode;
  readonly scrollTop: number;
  readonly anchor?: ThreadScrollAnchor;
  readonly updatedAt: number;
}

export interface ThreadScrollStateInput {
  readonly mode: ThreadScrollFollowMode;
  readonly scrollTop: number;
  readonly anchor?: ThreadScrollAnchor;
  readonly updatedAt?: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const THREAD_SCROLL_STORAGE_KEY = "dokod.thread.scroll.v1";
export const MAX_STORED_SCROLL_THREADS = 48;
export const THREAD_SCROLL_TTL_MS = 24 * 60 * 60 * 1000;

const EXPLICIT_LOCATE_QUERY_KEYS = [
  "message",
  "messageId",
  "locate",
  "locateMessage",
] as const;

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

function normalizeAnchor(raw: unknown): ThreadScrollAnchor | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const candidate = raw as { messageId?: unknown; offset?: unknown };
  if (
    typeof candidate.messageId !== "string" ||
    candidate.messageId.trim().length === 0 ||
    typeof candidate.offset !== "number" ||
    !Number.isFinite(candidate.offset)
  ) {
    return undefined;
  }
  return {
    messageId: candidate.messageId,
    offset: roundToTenth(candidate.offset),
  };
}

function normalizeEntry(
  raw: unknown,
  fallbackNow: number,
): PersistedThreadScrollState | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as {
    mode?: unknown;
    scrollTop?: unknown;
    anchor?: unknown;
    updatedAt?: unknown;
  };
  if (candidate.mode !== "following" && candidate.mode !== "detached") {
    return null;
  }
  if (
    typeof candidate.scrollTop !== "number" ||
    !Number.isFinite(candidate.scrollTop)
  ) {
    return null;
  }
  const updatedAt =
    typeof candidate.updatedAt === "number" && Number.isFinite(candidate.updatedAt)
      ? candidate.updatedAt
      : fallbackNow;
  const anchor =
    candidate.mode === "detached" ? normalizeAnchor(candidate.anchor) : undefined;
  return {
    mode: candidate.mode,
    scrollTop: Math.max(0, Math.round(candidate.scrollTop)),
    ...(anchor ? { anchor } : {}),
    updatedAt,
  };
}

export function hasExplicitUrlLocateIntent(
  loc: Pick<Location, "hash" | "search"> | null | undefined,
): boolean {
  if (!loc) return false;
  if (typeof loc.hash === "string" && loc.hash.trim().length > 1) {
    return true;
  }
  if (typeof loc.search !== "string" || loc.search.length <= 1) {
    return false;
  }
  try {
    const params = new URLSearchParams(loc.search);
    for (const key of EXPLICIT_LOCATE_QUERY_KEYS) {
      if (params.get(key)?.trim()) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function computeAnchorAlignedScrollTop(params: {
  readonly viewportTop: number;
  readonly anchorTop: number;
  readonly desiredOffset: number;
  readonly currentScrollTop: number;
  readonly maxScrollTop: number;
}): { readonly target: number; readonly drift: number } {
  const drift = params.anchorTop - params.viewportTop - params.desiredOffset;
  const clampedMax = Math.max(0, params.maxScrollTop);
  const target = Math.max(
    0,
    Math.min(clampedMax, params.currentScrollTop + drift),
  );
  return { target, drift };
}

export function captureViewportScrollAnchor(
  viewport: HTMLElement,
): ThreadScrollAnchor | undefined {
  const vpRect = viewport.getBoundingClientRect();
  if (vpRect.height <= 0) return undefined;
  const nodes = viewport.querySelectorAll<HTMLElement>("[data-chat-message]");
  const count = nodes.length;
  if (count === 0) return undefined;

  // Binary search for the first node whose bottom crosses the top of the viewport.
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const rect = nodes[mid]!.getBoundingClientRect();
    if (rect.bottom <= vpRect.top + 1) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  // Scan back slightly in case of nested/zero-height wrappers, then forward through
  // only the visible slice (typically 2-8 nodes instead of 80-160).
  const start = Math.max(0, lo - 2);
  let best: { id: string; top: number; isChatRow: boolean } | null = null;
  for (let i = start; i < count; i += 1) {
    const node = nodes[i]!;
    const id = node.getAttribute("data-chat-message");
    if (!id) continue;
    const rect = node.getBoundingClientRect();
    if (rect.height <= 0) continue;
    if (rect.bottom <= vpRect.top + 1) continue;
    if (rect.top >= vpRect.bottom - 1) {
      if (best) break;
      continue;
    }
    const isChatRow = node.classList.contains("chat-row");
    if (
      !best ||
      rect.top < best.top - 0.5 ||
      (Math.abs(rect.top - best.top) <= 0.5 && isChatRow && !best.isChatRow)
    ) {
      best = { id, top: rect.top, isChatRow };
    }
  }
  if (!best) return undefined;
  return {
    messageId: best.id,
    offset: roundToTenth(best.top - vpRect.top),
  };
}

function defaultSessionStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export interface ThreadScrollStore {
  read(threadId: string): PersistedThreadScrollState | null;
  write(threadId: string, state: ThreadScrollStateInput): void;
  delete(threadId: string): void;
  clear(): void;
}

export function createThreadScrollStore(options?: {
  readonly storage?: StorageLike | null;
  readonly storageKey?: string;
  readonly maxEntries?: number;
  readonly ttlMs?: number;
  readonly now?: () => number;
}): ThreadScrollStore {
  const storageKey = options?.storageKey ?? THREAD_SCROLL_STORAGE_KEY;
  const maxEntries = Math.max(1, options?.maxEntries ?? MAX_STORED_SCROLL_THREADS);
  const ttlMs = Math.max(0, options?.ttlMs ?? THREAD_SCROLL_TTL_MS);
  const now = options?.now ?? (() => Date.now());
  const resolveStorage = () =>
    options && "storage" in options ? options.storage ?? null : defaultSessionStorage();

  let hydrated = false;
  const entries = new Map<string, PersistedThreadScrollState>();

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

  const persistToStorage = (keepThreadId?: string) => {
    const storage = resolveStorage();
    if (!storage) return;
    if (entries.size === 0) {
      try {
        storage.removeItem(storageKey);
      } catch {
        // Ignore storage restrictions.
      }
      return;
    }
    const serialize = () => JSON.stringify(Object.fromEntries(entries));
    try {
      storage.setItem(storageKey, serialize());
    } catch {
      // On quota pressure, evict the older half while retaining the active thread and retry once.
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
        storage.setItem(storageKey, serialize());
      } catch {
        // Keep state in memory if sessionStorage remains unavailable.
      }
    }
  };

  const hydrateIfNeeded = () => {
    if (hydrated) return;
    hydrated = true;
    const storage = resolveStorage();
    if (!storage) return;
    try {
      const raw = storage.getItem(storageKey);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      const currentTime = now();
      for (const [id, value] of Object.entries(parsed)) {
        if (!id) continue;
        const normalized = normalizeEntry(value, currentTime);
        if (normalized) {
          entries.set(id, normalized);
        }
      }
      if (prune(currentTime)) {
        persistToStorage();
      }
    } catch {
      // Ignore malformed or inaccessible storage.
    }
  };

  return {
    read(threadId) {
      if (!threadId) return null;
      hydrateIfNeeded();
      const entry = entries.get(threadId);
      if (!entry) return null;
      const currentTime = now();
      if (ttlMs > 0 && currentTime - entry.updatedAt > ttlMs) {
        entries.delete(threadId);
        persistToStorage();
        return null;
      }
      return entry;
    },
    write(threadId, state) {
      if (!threadId) return;
      hydrateIfNeeded();
      const currentTime = state.updatedAt ?? now();
      const normalized = normalizeEntry(
        { ...state, updatedAt: currentTime },
        currentTime,
      );
      if (!normalized) return;
      entries.set(threadId, normalized);
      prune(currentTime);
      persistToStorage(threadId);
    },
    delete(threadId) {
      if (!threadId) return;
      hydrateIfNeeded();
      if (!entries.delete(threadId)) return;
      persistToStorage();
    },
    clear() {
      hydrated = true;
      entries.clear();
      persistToStorage();
    },
  };
}

export const threadScrollStore = createThreadScrollStore();
