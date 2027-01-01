import { useCallback, useSyncExternalStore } from "react";

/** What the viewer picked for one inline HTML page. */
export type InlineHtmlThemePreference = "auto" | "light" | "dark";

const STORAGE_KEY = "dokod.inlineHtml.themes";
const MAX_ENTRIES = 200;

let cache: Map<string, Exclude<InlineHtmlThemePreference, "auto">> | null = null;
const listeners = new Set<() => void>();

function load(): Map<string, Exclude<InlineHtmlThemePreference, "auto">> {
  if (cache) return cache;
  cache = new Map();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (
          Array.isArray(entry) &&
          typeof entry[0] === "string" &&
          (entry[1] === "light" || entry[1] === "dark")
        ) {
          cache.set(entry[0], entry[1]);
        }
      }
    }
  } catch {
    // Storage can be unavailable; the page then follows dokod.
  }
  return cache;
}

function save(entries: Map<string, Exclude<InlineHtmlThemePreference, "auto">>): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(entries)));
  } catch {
    // The choice still applies for this page view.
  }
}

function read(attachmentId: string): InlineHtmlThemePreference {
  return load().get(attachmentId) ?? "auto";
}

function write(attachmentId: string, preference: InlineHtmlThemePreference): void {
  const entries = load();
  entries.delete(attachmentId);
  if (preference !== "auto") {
    entries.set(attachmentId, preference);
    while (entries.size > MAX_ENTRIES) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
  }
  save(entries);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The viewer's theme choice for one inline HTML page, kept in this browser
 * only (most recent 200 pages). It never reaches the Thread or other viewers.
 */
export function useInlineHtmlThemePreference(
  attachmentId: string,
): [InlineHtmlThemePreference, (preference: InlineHtmlThemePreference) => void] {
  const preference = useSyncExternalStore(
    subscribe,
    () => read(attachmentId),
    () => "auto" as const,
  );
  const set = useCallback(
    (next: InlineHtmlThemePreference) => write(attachmentId, next),
    [attachmentId],
  );
  return [preference, set];
}
