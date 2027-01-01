import { useSyncExternalStore } from "react";
import { getDokodLocale, t, useDokodI18n } from "../../i18n";
import { getDefaultQuickPrompts } from "./quickPromptTemplates";

export const QUICK_PROMPT_STORAGE_KEY = "cloud.assistant.quick-prompts.v1";
export const QUICK_PROMPT_TITLE_MAX_LENGTH = 80;
export const QUICK_PROMPT_CONTENT_MAX_BYTES = 32 * 1024;

export interface QuickPromptItem {
  readonly id: string;
  readonly title: string;
  readonly content: string;
}

export interface QuickPromptDraft {
  readonly title: string;
  readonly content: string;
}

export type QuickPromptValidationError =
  | "titleRequired"
  | "titleTooLong"
  | "contentRequired"
  | "contentTooLarge";

export type QuickPromptMutationResult =
  | { readonly ok: true; readonly item: QuickPromptItem }
  | { readonly ok: false; readonly error: QuickPromptValidationError };

/**
 * Storage boundary for user quick prompts.
 * Currently backed by localStorage; kept behind this interface so a future
 * `/v1/prompts` server-backed repository can swap in without changing UI code.
 */
export interface QuickPromptRepository {
  getSnapshot(): readonly QuickPromptItem[];
  subscribe(listener: () => void): () => void;
  create(draft: QuickPromptDraft): QuickPromptMutationResult;
  update(id: string, draft: QuickPromptDraft): QuickPromptMutationResult;
  remove(id: string): void;
  reorder(orderedIds: readonly string[]): void;
  addTemplate(template: QuickPromptItem): QuickPromptItem;
}

const textEncoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;

export function getUtf8ByteLength(text: string): number {
  if (textEncoder) {
    return textEncoder.encode(text).length;
  }
  return new Blob([text]).size;
}

export function validateQuickPromptDraft(
  draft: QuickPromptDraft,
): { ok: true; title: string; content: string } | { ok: false; error: QuickPromptValidationError } {
  const title = draft.title.trim();
  const content = draft.content.trim();
  if (!title) {
    return { ok: false, error: "titleRequired" };
  }
  if (title.length > QUICK_PROMPT_TITLE_MAX_LENGTH) {
    return { ok: false, error: "titleTooLong" };
  }
  if (!content) {
    return { ok: false, error: "contentRequired" };
  }
  if (getUtf8ByteLength(content) > QUICK_PROMPT_CONTENT_MAX_BYTES) {
    return { ok: false, error: "contentTooLarge" };
  }
  return { ok: true, title, content };
}

function sanitizeQuickPromptRecord(value: unknown): QuickPromptItem | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.title !== "string" ||
    typeof record.content !== "string"
  ) {
    return null;
  }
  const id = record.id.trim();
  const title = record.title.trim();
  const content = record.content.trim();
  if (!id || !title || !content) return null;
  return {
    id,
    title: title.slice(0, QUICK_PROMPT_TITLE_MAX_LENGTH),
    content,
  };
}

function sanitizeQuickPromptList(
  entries: readonly unknown[],
): readonly QuickPromptItem[] {
  const items: QuickPromptItem[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const sanitized = sanitizeQuickPromptRecord(entry);
    if (!sanitized || seen.has(sanitized.id)) continue;
    seen.add(sanitized.id);
    items.push(sanitized);
  }
  return items;
}

function parseStoredPrompts(raw: string | null): readonly QuickPromptItem[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sanitizeQuickPromptList(parsed);
  } catch {
    return [];
  }
}

function newQuickPromptId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `prompt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function reorderQuickPrompts(
  prompts: readonly QuickPromptItem[],
  orderedIds: readonly string[],
): QuickPromptItem[] {
  if (prompts.length <= 1 || orderedIds.length === 0) {
    return [...prompts];
  }
  const byId = new Map(prompts.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const reordered: QuickPromptItem[] = [];
  for (const id of orderedIds) {
    if (seen.has(id)) continue;
    const item = byId.get(id);
    if (!item) continue;
    seen.add(id);
    reordered.push(item);
  }
  for (const item of prompts) {
    if (!seen.has(item.id)) {
      reordered.push(item);
    }
  }
  return reordered;
}

function sameQuickPromptOrder(
  left: readonly QuickPromptItem[],
  right: readonly QuickPromptItem[],
): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => item.id === right[index]?.id)
  );
}

function sameQuickPromptItems(
  left: readonly QuickPromptItem[],
  right: readonly QuickPromptItem[],
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (item, index) =>
        item.id === right[index]?.id &&
        item.title === right[index]?.title &&
        item.content === right[index]?.content,
    )
  );
}

export interface LocalQuickPromptRepositoryOptions {
  /**
   * Supplies default prompts for new users whose `QUICK_PROMPT_STORAGE_KEY` has
   * never been written (`localStorage.getItem(...) === null`). Existing stored
   * values (including `"[]"`) always take precedence and are never overwritten.
   */
  readonly getDefaultPrompts?: () => readonly QuickPromptItem[];
}

export function createLocalQuickPromptRepository(
  options?: LocalQuickPromptRepositoryOptions,
): QuickPromptRepository {
  const listeners = new Set<() => void>();
  let cachedRaw: string | null | undefined;
  let cachedItems: readonly QuickPromptItem[] = EMPTY_PROMPTS;
  let cachedDefaultLocale: string | undefined;
  let cachedDefaultItems: readonly QuickPromptItem[] = EMPTY_PROMPTS;
  let hasInMemoryWrite = false;
  let storageBound = false;

  const getDefaultSnapshot = (): readonly QuickPromptItem[] => {
    if (!options?.getDefaultPrompts) return EMPTY_PROMPTS;
    const locale = getDokodLocale();
    if (cachedDefaultLocale === locale) return cachedDefaultItems;
    const next = sanitizeQuickPromptList(options.getDefaultPrompts());
    cachedDefaultLocale = locale;
    if (sameQuickPromptItems(cachedDefaultItems, next)) {
      return cachedDefaultItems;
    }
    cachedDefaultItems = next;
    return cachedDefaultItems;
  };

  type StoredRawResult =
    | { readonly ok: true; readonly raw: string | null }
    | { readonly ok: false };

  const readSafeRaw = (): StoredRawResult => {
    if (typeof window === "undefined") return { ok: false };
    try {
      return {
        ok: true,
        raw: window.localStorage.getItem(QUICK_PROMPT_STORAGE_KEY),
      };
    } catch {
      return { ok: false };
    }
  };

  const getSnapshot = (): readonly QuickPromptItem[] => {
    if (cachedRaw !== undefined) return cachedRaw === null ? getDefaultSnapshot() : cachedItems;
    const result = readSafeRaw();
    if (!result.ok) {
      return hasInMemoryWrite ? cachedItems : getDefaultSnapshot();
    }
    cachedRaw = result.raw;
    if (cachedRaw === null) return getDefaultSnapshot();
    cachedItems = parseStoredPrompts(cachedRaw);
    return cachedItems;
  };

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const writeItems = (nextItems: readonly QuickPromptItem[]) => {
    cachedItems = nextItems;
    const serialized = JSON.stringify(nextItems);
    cachedRaw = serialized;
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(QUICK_PROMPT_STORAGE_KEY, serialized);
        hasInMemoryWrite = false;
      } catch {
        // Storage may be unavailable or full in restricted browsing contexts.
        hasInMemoryWrite = true;
      }
    } else {
      hasInMemoryWrite = true;
    }
    notify();
  };

  const handleStorageEvent = (event: StorageEvent) => {
    if (event.key !== null && event.key !== QUICK_PROMPT_STORAGE_KEY) return;
    cachedRaw = undefined;
    hasInMemoryWrite = false;
    notify();
  };

  const ensureStorageListener = () => {
    if (storageBound || typeof window === "undefined") return;
    // Storage events may have been missed while the last subscriber was detached.
    if (!hasInMemoryWrite) cachedRaw = undefined;
    storageBound = true;
    window.addEventListener("storage", handleStorageEvent);
  };

  const releaseStorageListener = () => {
    if (!storageBound || listeners.size > 0 || typeof window === "undefined") return;
    storageBound = false;
    window.removeEventListener("storage", handleStorageEvent);
  };

  return {
    getSnapshot,
    subscribe(listener) {
      listeners.add(listener);
      ensureStorageListener();
      return () => {
        listeners.delete(listener);
        releaseStorageListener();
      };
    },
    create(draft) {
      const checked = validateQuickPromptDraft(draft);
      if (!checked.ok) return checked;
      const item: QuickPromptItem = {
        id: newQuickPromptId(),
        title: checked.title,
        content: checked.content,
      };
      writeItems([item, ...getSnapshot()]);
      return { ok: true, item };
    },
    update(id, draft) {
      const checked = validateQuickPromptDraft(draft);
      if (!checked.ok) return checked;
      const current = getSnapshot();
      const index = current.findIndex((item) => item.id === id);
      if (index < 0) {
        const created: QuickPromptItem = {
          id,
          title: checked.title,
          content: checked.content,
        };
        writeItems([created, ...current]);
        return { ok: true, item: created };
      }
      const updated: QuickPromptItem = {
        id,
        title: checked.title,
        content: checked.content,
      };
      const next = [...current];
      next[index] = updated;
      writeItems(next);
      return { ok: true, item: updated };
    },
    remove(id) {
      const current = getSnapshot();
      const next = current.filter((item) => item.id !== id);
      if (next.length !== current.length) {
        writeItems(next);
      }
    },
    reorder(orderedIds) {
      const current = getSnapshot();
      const next = reorderQuickPrompts(current, orderedIds);
      if (!sameQuickPromptOrder(current, next)) {
        writeItems(next);
      }
    },
    addTemplate(template) {
      const current = getSnapshot();
      const existing = current.find((item) => item.id === template.id);
      if (existing) return existing;
      const sanitized: QuickPromptItem = {
        id: template.id.trim(),
        title: template.title.trim().slice(0, QUICK_PROMPT_TITLE_MAX_LENGTH),
        content: template.content.trim(),
      };
      writeItems([sanitized, ...current]);
      return sanitized;
    },
  };
}

const EMPTY_PROMPTS: readonly QuickPromptItem[] = [];

export const localQuickPromptRepository = createLocalQuickPromptRepository({
  getDefaultPrompts: () => getDefaultQuickPrompts(t),
});

/**
 * Inert read-only repository used by signed-out guest views so browsing
 * public templates never reads or mutates another user's localStorage prompts.
 */
export const readOnlyEmptyQuickPromptRepository: QuickPromptRepository = {
  getSnapshot() {
    return EMPTY_PROMPTS;
  },
  subscribe() {
    return () => {};
  },
  create() {
    return { ok: false, error: "titleRequired" };
  },
  update() {
    return { ok: false, error: "titleRequired" };
  },
  remove() {},
  reorder() {},
  addTemplate(template) {
    return template;
  },
};

export function useQuickPrompts(
  repository: QuickPromptRepository = localQuickPromptRepository,
) {
  // Subscribe to locale updates so uninitialized default prompts re-render
  // immediately when the active UI language changes.
  useDokodI18n();
  const prompts = useSyncExternalStore(
    repository.subscribe,
    repository.getSnapshot,
    () => EMPTY_PROMPTS,
  );
  return {
    prompts,
    createPrompt: repository.create,
    updatePrompt: repository.update,
    removePrompt: repository.remove,
    reorderPrompts: repository.reorder,
    addTemplate: repository.addTemplate,
  };
}

export function filterQuickPrompts(
  prompts: readonly QuickPromptItem[],
  query: string,
): QuickPromptItem[] {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return [...prompts];
  return prompts.filter(
    (prompt) =>
      prompt.title.toLocaleLowerCase().includes(normalized) ||
      prompt.content.toLocaleLowerCase().includes(normalized),
  );
}

export function summarizeQuickPromptContent(content: string): string {
  return content.replace(/\s+/g, " ").trim();
}
