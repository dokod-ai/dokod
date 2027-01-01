const STORAGE_KEY = "dokod.dismissedChoiceCues";
const MAX_ENTRIES = 200;
const EMPTY_IDS: ReadonlySet<string> = new Set();

type Entry = readonly [threadId: string, choiceId: string];

let cache: Entry[] | null = null;

function load(): Entry[] {
  if (cache) return cache;
  cache = [];
  try {
    if (typeof window === "undefined") return cache;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      const seen = new Set<string>();
      for (const item of parsed) {
        if (
          Array.isArray(item) &&
          typeof item[0] === "string" &&
          typeof item[1] === "string" &&
          item[0].length > 0 &&
          item[1].length > 0
        ) {
          const key = `${item[0]}\u0000${item[1]}`;
          if (seen.has(key)) continue;
          seen.add(key);
          cache.push([item[0], item[1]]);
        }
      }
      if (cache.length > MAX_ENTRIES) {
        cache = cache.slice(cache.length - MAX_ENTRIES);
      }
    }
  } catch {
    // Storage can be unavailable; dismissals still apply for this page view.
  }
  return cache;
}

function save(entries: readonly Entry[]): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Dismissals still apply for this page view.
  }
}

/** Choice cue IDs dismissed by the user in this browser for `threadId`. */
export function readDismissedChoiceCues(threadId: string): ReadonlySet<string> {
  if (!threadId) return EMPTY_IDS;
  const entries = load();
  let result: Set<string> | null = null;
  for (const [storedThreadId, choiceId] of entries) {
    if (storedThreadId !== threadId) continue;
    result ??= new Set();
    result.add(choiceId);
  }
  return result ?? EMPTY_IDS;
}

/** Records dismissed choice cue IDs for `threadId` in this browser (capped at 200 entries). */
export function recordDismissedChoiceCues(
  threadId: string,
  choiceIds: readonly string[],
): boolean {
  if (!threadId || choiceIds.length === 0) return false;
  const toAdd = new Set<string>();
  for (const id of choiceIds) {
    if (id) toAdd.add(id);
  }
  if (toAdd.size === 0) return false;

  const entries = load();
  const next: Entry[] = [];
  for (const entry of entries) {
    if (entry[0] === threadId && toAdd.has(entry[1])) continue;
    next.push(entry);
  }
  for (const id of toAdd) {
    next.push([threadId, id]);
  }
  const trimmed = next.length > MAX_ENTRIES ? next.slice(next.length - MAX_ENTRIES) : next;
  cache = trimmed;
  save(trimmed);
  return true;
}
