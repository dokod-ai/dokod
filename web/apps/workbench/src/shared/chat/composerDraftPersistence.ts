import { getLocalReadCacheAccount, onLocalReadCacheCleared } from "../localReadCache";
import {
  MESSAGE_QUOTE_MAX_COUNT,
  extractMessageQuoteMentionIds,
  parseMessageQuotePayload,
  type MessageQuotePayload,
} from "./messageQuoteMentions";

export const THREAD_DRAFTS_STORAGE_KEY_PREFIX = "dokod.thread.drafts.v1";
const LEGACY_ASSISTANT_TABS_STORAGE_KEY_PREFIX = "dokod.assistant.tabs.v1.";
const MAX_STORED_DRAFTS = 100;
const THREAD_DRAFT_SAVE_DEBOUNCE_MS = 300;

export type DraftKey =
  | `thread:${string}`
  | `matter:${string}`
  | `router-draft:${string}`
  | "router-setup"
  | "boot-preview";

export const ROUTER_SETUP_DRAFT_KEY = "router-setup" as const;
export const BOOT_PREVIEW_DRAFT_KEY = "boot-preview" as const;

export function threadDraftKey(threadId: string): `thread:${string}` {
  return `thread:${threadId}`;
}

export function matterDraftKey(matterId: string): `matter:${string}` {
  return `matter:${matterId}`;
}

export function routerDraftKey(draftId: string): `router-draft:${string}` {
  return `router-draft:${draftId}`;
}

function isPersistedDraftKey(key: string): boolean {
  return (
    key.startsWith("thread:") ||
    key.startsWith("matter:") ||
    key.startsWith("router-draft:")
  );
}

interface StoredDraftEntry {
  readonly text: string;
  readonly quotes?: Readonly<Record<string, MessageQuotePayload>>;
  readonly updatedAt: number;
}

interface PendingDraftWrite {
  readonly accountId: string;
  readonly key: string;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly text: string;
  readonly quotes?: Record<string, MessageQuotePayload>;
}

const pendingDraftTimers = new Map<string, PendingDraftWrite>();
let draftPageHideBound = false;

onLocalReadCacheCleared(() => {
  for (const pending of pendingDraftTimers.values()) {
    clearTimeout(pending.timer);
  }
  pendingDraftTimers.clear();
});

function resolveStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
    if (typeof globalThis.localStorage !== "undefined" && globalThis.localStorage) {
      return globalThis.localStorage;
    }
    return null;
  } catch {
    return null;
  }
}

function resolveAccountId(accountId?: string): string {
  return accountId || getLocalReadCacheAccount();
}

function draftsStorageKey(accountId: string): string {
  return accountId ? `${THREAD_DRAFTS_STORAGE_KEY_PREFIX}:${accountId}` : "";
}

function timerMapKey(accountId: string, key: string): string {
  return `${accountId}\0${key}`;
}

function parseStoredDraftQuotes(raw: unknown): Record<string, MessageQuotePayload> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, MessageQuotePayload> = {};
  let count = 0;
  for (const [id, value] of Object.entries(raw)) {
    if (!id || count >= MESSAGE_QUOTE_MAX_COUNT) continue;
    const payload = parseMessageQuotePayload(typeof value === "string" ? value : JSON.stringify(value));
    if (!payload) continue;
    out[id] = payload;
    count += 1;
  }
  return count > 0 ? out : undefined;
}

export function filterDraftQuotesForText(
  text: string,
  quotes: Readonly<Record<string, MessageQuotePayload>> | undefined,
  protectedIds?: ReadonlySet<string>,
): Record<string, MessageQuotePayload> {
  if (!quotes) return {};
  const entries = Object.entries(quotes);
  if (entries.length === 0) return {};
  const presentIds = extractMessageQuoteMentionIds(text);
  const kept: Record<string, MessageQuotePayload> = {};
  for (const [id, payload] of entries) {
    if (presentIds.has(id) || protectedIds?.has(id)) {
      kept[id] = payload;
    }
  }
  return kept;
}

function normalizeStoredKey(rawKey: string): DraftKey | null {
  if (!rawKey) return null;
  if (
    rawKey.startsWith("thread:") ||
    rawKey.startsWith("matter:") ||
    rawKey.startsWith("router-draft:")
  ) {
    return rawKey as DraftKey;
  }
  // Legacy dokod.thread.drafts.v1 entries stored bare threadId without the "thread:" prefix.
  if (!rawKey.includes(":")) {
    return threadDraftKey(rawKey);
  }
  return null;
}

function readLegacyAssistantTabsDrafts(
  storage: Pick<Storage, "getItem">,
  accountId: string,
): Record<string, StoredDraftEntry> {
  const migrated: Record<string, StoredDraftEntry> = {};
  if (!accountId) return migrated;
  try {
    const raw = storage.getItem(LEGACY_ASSISTANT_TABS_STORAGE_KEY_PREFIX + accountId);
    if (!raw) return migrated;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return migrated;
    const legacyText = parsed.text;
    if (legacyText && typeof legacyText === "object" && !Array.isArray(legacyText)) {
      for (const [routerId, value] of Object.entries(legacyText as Record<string, unknown>)) {
        if (routerId && typeof value === "string" && value.trim().length > 0) {
          migrated[threadDraftKey(routerId)] = { text: value, updatedAt: 0 };
        }
      }
    }
    const legacyDrafts = parsed.drafts;
    if (legacyDrafts && typeof legacyDrafts === "object" && !Array.isArray(legacyDrafts)) {
      for (const [draftId, entry] of Object.entries(legacyDrafts as Record<string, unknown>)) {
        if (!draftId || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const record = entry as { text?: unknown; pending?: { text?: unknown } | null };
        const pendingText =
          record.pending && typeof record.pending === "object" && typeof record.pending.text === "string"
            ? record.pending.text
            : "";
        const draftText = typeof record.text === "string" ? record.text : "";
        const recovered = pendingText.trim() ? pendingText : draftText;
        if (recovered.trim().length > 0) {
          migrated[routerDraftKey(draftId)] = { text: recovered, updatedAt: 0 };
        }
      }
    }
  } catch {
    // Ignore malformed legacy tab storage.
  }
  return migrated;
}

/**
 * Strips legacy draft text mirrors (`text`, `drafts[*].text`, `drafts[*].pending`)
 * from `dokod.assistant.tabs.v1.<accountId>` while preserving tab layout preferences.
 * Removes the key entirely if nothing besides legacy draft text remained.
 */
function cleanupLegacyAssistantTabsStorage(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  accountId: string,
): void {
  if (!accountId) return;
  const legacyKey = LEGACY_ASSISTANT_TABS_STORAGE_KEY_PREFIX + accountId;
  try {
    const raw = storage.getItem(legacyKey);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
    let mutated = false;
    if ("text" in parsed) {
      delete parsed.text;
      mutated = true;
    }
    if (parsed.drafts && typeof parsed.drafts === "object" && !Array.isArray(parsed.drafts)) {
      let draftsMutated = false;
      const cleanedDrafts: Record<string, unknown> = {};
      for (const [id, entry] of Object.entries(parsed.drafts as Record<string, unknown>)) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const record = { ...(entry as Record<string, unknown>) };
        if ("text" in record) {
          delete record.text;
          draftsMutated = true;
        }
        if ("pending" in record) {
          delete record.pending;
          draftsMutated = true;
        }
        if (Object.keys(record).length > 0) {
          cleanedDrafts[id] = record;
        }
      }
      if (draftsMutated) {
        parsed.drafts = cleanedDrafts;
        mutated = true;
      }
    }
    if (!mutated) return;
    const hasRemainingPrefs =
      Array.isArray(parsed.openTabOrder) ||
      typeof parsed.activeTabId === "string" ||
      typeof parsed.mainId === "string" ||
      (parsed.unreadCounts && typeof parsed.unreadCounts === "object" && Object.keys(parsed.unreadCounts).length > 0) ||
      (parsed.receipts && typeof parsed.receipts === "object" && Object.keys(parsed.receipts).length > 0) ||
      (parsed.drafts && typeof parsed.drafts === "object" && Object.keys(parsed.drafts).length > 0);
    if (hasRemainingPrefs) {
      storage.setItem(legacyKey, JSON.stringify(parsed));
    } else {
      storage.removeItem(legacyKey);
    }
  } catch {
    // Ignore storage quota or serialization failures.
  }
}

function readUnifiedDraftMap(
  storage: Pick<Storage, "getItem">,
  accountId: string,
): Record<string, StoredDraftEntry> {
  const result: Record<string, StoredDraftEntry> = {};
  try {
    const raw = storage.getItem(draftsStorageKey(accountId));
    if (!raw) return result;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return result;
    for (const [rawKey, entry] of Object.entries(parsed)) {
      const normalized = normalizeStoredKey(rawKey);
      if (
        normalized &&
        entry &&
        typeof entry === "object" &&
        "text" in entry &&
        typeof entry.text === "string" &&
        entry.text.trim().length > 0
      ) {
        const updatedAt =
          "updatedAt" in entry && typeof entry.updatedAt === "number" && Number.isFinite(entry.updatedAt)
            ? entry.updatedAt
            : 0;
        const quotes = "quotes" in entry ? parseStoredDraftQuotes(entry.quotes) : undefined;
        const existing = result[normalized];
        if (!existing || rawKey === normalized || updatedAt > existing.updatedAt) {
          result[normalized] = { text: entry.text, ...(quotes ? { quotes } : {}), updatedAt };
        }
      }
    }
  } catch {
    // Ignore malformed storage.
  }
  return result;
}

function readStoredDraftMap(accountId: string): Record<string, StoredDraftEntry> {
  const storage = resolveStorage();
  if (!storage || !accountId) return {};
  const result = readUnifiedDraftMap(storage, accountId);
  const legacy = readLegacyAssistantTabsDrafts(storage, accountId);
  for (const [key, entry] of Object.entries(legacy)) {
    if (!(key in result)) {
      result[key] = entry;
    }
  }
  return result;
}

function evictExcessDrafts(map: Record<string, StoredDraftEntry>): boolean {
  const entries = Object.entries(map);
  if (entries.length <= MAX_STORED_DRAFTS) return false;
  entries
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(MAX_STORED_DRAFTS)
    .forEach(([evictKey]) => {
      delete map[evictKey];
    });
  return true;
}

/**
 * One-time migration from legacy `dokod.assistant.tabs.v1.<accountId>` draft mirrors
 * (`text`, `drafts[*].text`, `drafts[*].pending.text`) into `dokod.thread.drafts.v1:<accountId>`
 * before `RouterConversationsService` rewrites the tab layout key.
 */
export function migrateLegacyAssistantTabsDrafts(accountId?: string): void {
  const storage = resolveStorage();
  const resolvedAccount = resolveAccountId(accountId);
  if (!storage || !resolvedAccount) return;
  const legacy = readLegacyAssistantTabsDrafts(storage, resolvedAccount);
  if (Object.keys(legacy).length === 0) return;
  const map = readUnifiedDraftMap(storage, resolvedAccount);
  for (const [key, entry] of Object.entries(legacy)) {
    if (!(key in map)) {
      map[key] = entry;
    }
  }
  evictExcessDrafts(map);
  try {
    if (Object.keys(map).length > 0) {
      storage.setItem(draftsStorageKey(resolvedAccount), JSON.stringify(map));
    }
    cleanupLegacyAssistantTabsStorage(storage, resolvedAccount);
  } catch {
    // Storage quota or privacy mode errors keep drafts in memory.
  }
}

function writeStoredDraftUpdates(
  accountId: string,
  updates: ReadonlyArray<readonly [string, string, Record<string, MessageQuotePayload> | undefined]>,
): void {
  const storage = resolveStorage();
  if (updates.length === 0 || !storage || !accountId) return;
  const storageKey = draftsStorageKey(accountId);
  try {
    const map = readStoredDraftMap(accountId);
    const now = Date.now();
    let changed = false;
    for (const [key, text, quotes] of updates) {
      if (!isPersistedDraftKey(key)) continue;
      if (!text.trim()) {
        if (key in map) {
          delete map[key];
          changed = true;
        }
      } else {
        const keptQuotes = filterDraftQuotesForText(text, quotes);
        map[key] = {
          text,
          ...(Object.keys(keptQuotes).length > 0 ? { quotes: keptQuotes } : {}),
          updatedAt: now,
        };
        changed = true;
      }
    }
    if (evictExcessDrafts(map)) {
      changed = true;
    }
    if (changed) {
      if (Object.keys(map).length === 0) {
        storage.removeItem(storageKey);
      } else {
        storage.setItem(storageKey, JSON.stringify(map));
      }
    }
    // Always clean up legacy tab draft text fields once the unified store writes.
    cleanupLegacyAssistantTabsStorage(storage, accountId);
  } catch {
    // Storage quota or privacy mode errors keep drafts in memory.
  }
}

export function flushAllPendingDrafts(): void {
  if (pendingDraftTimers.size === 0) return;
  const byAccount = new Map<
    string,
    Array<readonly [string, string, Record<string, MessageQuotePayload> | undefined]>
  >();
  for (const pending of pendingDraftTimers.values()) {
    clearTimeout(pending.timer);
    let list = byAccount.get(pending.accountId);
    if (!list) {
      list = [];
      byAccount.set(pending.accountId, list);
    }
    list.push([pending.key, pending.text, pending.quotes]);
  }
  pendingDraftTimers.clear();
  for (const [accountId, batch] of byAccount) {
    writeStoredDraftUpdates(accountId, batch);
  }
}

function ensureDraftPageHideListener(): void {
  if (draftPageHideBound || typeof window === "undefined") return;
  draftPageHideBound = true;
  // Flush pending drafts before the application suspends its caches.
  window.addEventListener("pagehide", flushAllPendingDrafts, { capture: true });
}

export function readStoredDraft(
  key: string,
  accountId?: string,
): {
  readonly text: string;
  readonly quotes: Record<string, MessageQuotePayload>;
} {
  if (!isPersistedDraftKey(key)) return { text: "", quotes: {} };
  const resolvedAccount = resolveAccountId(accountId);
  if (!resolvedAccount) return { text: "", quotes: {} };
  const pending = pendingDraftTimers.get(timerMapKey(resolvedAccount, key));
  if (pending) {
    return { text: pending.text, quotes: filterDraftQuotesForText(pending.text, pending.quotes) };
  }
  const entry = readStoredDraftMap(resolvedAccount)[key];
  if (!entry) return { text: "", quotes: {} };
  return { text: entry.text, quotes: filterDraftQuotesForText(entry.text, entry.quotes) };
}

export function hasStoredDraft(key: string, accountId?: string): boolean {
  return readStoredDraft(key, accountId).text.trim().length > 0;
}

export function scheduleStoredDraft(
  key: string,
  text: string,
  quotes?: Readonly<Record<string, MessageQuotePayload>>,
  accountId?: string,
): void {
  if (!isPersistedDraftKey(key)) return;
  const resolvedAccount = resolveAccountId(accountId);
  if (!resolvedAccount || !resolveStorage()) return;
  ensureDraftPageHideListener();
  const mapKey = timerMapKey(resolvedAccount, key);
  const existing = pendingDraftTimers.get(mapKey);
  if (existing) clearTimeout(existing.timer);
  const keptQuotes = filterDraftQuotesForText(text, quotes);
  const storedQuotes = Object.keys(keptQuotes).length > 0 ? keptQuotes : undefined;
  const timer = setTimeout(() => {
    pendingDraftTimers.delete(mapKey);
    writeStoredDraftUpdates(resolvedAccount, [[key, text, storedQuotes]]);
  }, THREAD_DRAFT_SAVE_DEBOUNCE_MS);
  pendingDraftTimers.set(mapKey, { accountId: resolvedAccount, key, timer, text, quotes: storedQuotes });
}

export function writeStoredDraftNow(
  key: string,
  text: string,
  quotes?: Readonly<Record<string, MessageQuotePayload>>,
  accountId?: string,
): void {
  if (!isPersistedDraftKey(key)) return;
  const resolvedAccount = resolveAccountId(accountId);
  if (!resolvedAccount) return;
  const mapKey = timerMapKey(resolvedAccount, key);
  const existing = pendingDraftTimers.get(mapKey);
  if (existing) {
    clearTimeout(existing.timer);
    pendingDraftTimers.delete(mapKey);
  }
  const keptQuotes = filterDraftQuotesForText(text, quotes);
  const storedQuotes = Object.keys(keptQuotes).length > 0 ? keptQuotes : undefined;
  writeStoredDraftUpdates(resolvedAccount, [[key, text, storedQuotes]]);
}

export function flushStoredDraft(key: string, accountId?: string): void {
  if (!isPersistedDraftKey(key)) return;
  const resolvedAccount = resolveAccountId(accountId);
  if (!resolvedAccount) return;
  const mapKey = timerMapKey(resolvedAccount, key);
  const existing = pendingDraftTimers.get(mapKey);
  if (!existing) return;
  clearTimeout(existing.timer);
  pendingDraftTimers.delete(mapKey);
  writeStoredDraftUpdates(resolvedAccount, [[key, existing.text, existing.quotes]]);
}

export function clearStoredDraft(key: string, accountId?: string): void {
  scheduleStoredDraft(key, "", undefined, accountId);
}
