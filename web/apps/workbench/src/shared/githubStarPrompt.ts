import type { Thread } from "../modules/agent/contract";
import { resolveHomeTaskStatus } from "../modules/assistant/domain/homeTaskStatus";

/**
 * Public GitHub repository URL for the Star invitation card
 * and the AccountMenu Star entry.
 *
 * While empty, the Star prompt never displays and never records browser
 * timestamps or task counts, and AccountMenu keeps its GitHub organization link.
 */
export const GITHUB_STAR_REPO_URL = "https://github.com/dokod-ai/dokod";
export const GITHUB_STAR_PREVIEW_FALLBACK_URL = "https://github.com/dokod-ai";

export const GITHUB_STAR_MIN_AGE_MS = 3 * 24 * 60 * 60 * 1000;
export const GITHUB_STAR_MIN_SUCCEEDED_TASKS = 10;
export const GITHUB_STAR_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;
export const GITHUB_STAR_MAX_IMPRESSIONS = 2;
export const GITHUB_STAR_RECENT_COMPLETION_WINDOW_MS = 15 * 60 * 1000;

export type GitHubStarPromptStatus = "active" | "starred" | "dismissed";

export interface GitHubStarPromptRecord {
  readonly firstSeenAtMs: number;
  readonly succeededTaskIds: readonly string[];
  readonly shownCount: number;
  readonly snoozeUntilMs: number | null;
  readonly status: GitHubStarPromptStatus;
}

const STORAGE_KEY_PREFIX = "dokod:github-star-prompt:v1:";
const NON_TASK_ORIGINS = new Set(["router", "guest", "memory_dream", "subtask"]);
const listenersByAccount = new Map<string, Set<() => void>>();
let previewVisible = false;
const previewListeners = new Set<() => void>();

export function isGitHubStarPreviewVisible(): boolean {
  return previewVisible;
}

export function setGitHubStarPreviewVisible(visible: boolean): void {
  const next = Boolean(visible);
  if (previewVisible === next) return;
  previewVisible = next;
  for (const listener of previewListeners) {
    listener();
  }
}

export function subscribeGitHubStarPreview(listener: () => void): () => void {
  previewListeners.add(listener);
  return () => {
    previewListeners.delete(listener);
  };
}

/**
 * Returns a normalized `https://github.com/<owner>/<repo>` URL only when a
 * concrete repository path is configured. Rejects empty strings and org-only
 * URLs (such as `https://github.com/dokod-ai`) that cannot be starred.
 */
export function resolveGitHubStarRepoUrl(raw: string = GITHUB_STAR_REPO_URL): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") {
      return null;
    }
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length < 2) return null;
    const owner = segments[0];
    const repo = segments[1]?.replace(/\.git$/i, "");
    if (!owner || !repo) return null;
    return `https://github.com/${owner}/${repo}`;
  } catch {
    return null;
  }
}

/**
 * True only for a user task thread whose latest settled run completed
 * successfully — strictly excluding router/internal threads and failed,
 * canceled, interrupted, waiting, or running tasks.
 */
export function isStrictlySucceededTask(thread: Partial<Thread> & { readonly id: string }): boolean {
  if (thread.origin && NON_TASK_ORIGINS.has(thread.origin)) {
    return false;
  }
  if (thread.currentRunState !== "completed") {
    return false;
  }
  if (thread.progress && thread.progress.state !== "finished") {
    return false;
  }
  return resolveHomeTaskStatus(thread as Thread) === "done";
}

function storageKey(accountId: string): string {
  return `${STORAGE_KEY_PREFIX}${accountId}`;
}

function notifyAccountListeners(accountId: string): void {
  const listeners = listenersByAccount.get(accountId);
  if (!listeners) return;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeGitHubStarPrompt(accountId: string, listener: () => void): () => void {
  if (!accountId) return () => undefined;
  let listeners = listenersByAccount.get(accountId);
  if (!listeners) {
    listeners = new Set();
    listenersByAccount.set(accountId, listeners);
  }
  listeners.add(listener);
  return () => {
    const current = listenersByAccount.get(accountId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      listenersByAccount.delete(accountId);
    }
  };
}

function normalizeRecord(raw: unknown): GitHubStarPromptRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = raw as Record<string, unknown>;
  const firstSeenAtMs =
    typeof candidate.firstSeenAtMs === "number" && Number.isFinite(candidate.firstSeenAtMs) && candidate.firstSeenAtMs > 0
      ? candidate.firstSeenAtMs
      : null;
  if (firstSeenAtMs === null) return null;

  const succeededTaskIds: string[] = [];
  if (Array.isArray(candidate.succeededTaskIds)) {
    for (const item of candidate.succeededTaskIds) {
      if (typeof item === "string" && item && !succeededTaskIds.includes(item)) {
        succeededTaskIds.push(item);
        if (succeededTaskIds.length >= GITHUB_STAR_MIN_SUCCEEDED_TASKS) break;
      }
    }
  }

  const shownCount =
    typeof candidate.shownCount === "number" && Number.isInteger(candidate.shownCount) && candidate.shownCount >= 0
      ? candidate.shownCount
      : 0;

  const snoozeUntilMs =
    typeof candidate.snoozeUntilMs === "number" && Number.isFinite(candidate.snoozeUntilMs) && candidate.snoozeUntilMs > 0
      ? candidate.snoozeUntilMs
      : null;

  const status: GitHubStarPromptStatus =
    candidate.status === "starred" || candidate.status === "dismissed"
      ? candidate.status
      : "active";

  return {
    firstSeenAtMs,
    succeededTaskIds,
    shownCount,
    snoozeUntilMs,
    status,
  };
}

export function readGitHubStarRecord(accountId: string): GitHubStarPromptRecord | null {
  if (!accountId || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey(accountId));
    if (!raw) return null;
    return normalizeRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeGitHubStarRecord(accountId: string, record: GitHubStarPromptRecord): void {
  if (!accountId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(accountId), JSON.stringify(record));
  } catch {
    // Ignore storage write failures (private mode / quota).
  }
  notifyAccountListeners(accountId);
}

/**
 * Ensures the per-account record exists in this browser once the feature is
 * enabled. Callers must check `resolveGitHubStarRepoUrl()` first so disabled
 * builds never write to `localStorage`.
 */
export function ensureGitHubStarRecord(
  accountId: string,
  nowMs: number = Date.now(),
): GitHubStarPromptRecord {
  const existing = readGitHubStarRecord(accountId);
  if (existing) return existing;
  const initial: GitHubStarPromptRecord = {
    firstSeenAtMs: nowMs,
    succeededTaskIds: [],
    shownCount: 0,
    snoozeUntilMs: null,
    status: "active",
  };
  writeGitHubStarRecord(accountId, initial);
  return initial;
}

/**
 * Adds newly observed strictly-succeeded task IDs up to the threshold without
 * double-counting or growing storage unboundedly.
 */
export function recordGitHubStarSucceededTasks(
  accountId: string,
  taskIds: readonly string[],
  nowMs: number = Date.now(),
): GitHubStarPromptRecord {
  const current = ensureGitHubStarRecord(accountId, nowMs);
  if (
    current.status !== "active" ||
    current.succeededTaskIds.length >= GITHUB_STAR_MIN_SUCCEEDED_TASKS ||
    taskIds.length === 0
  ) {
    return current;
  }
  const nextIds = [...current.succeededTaskIds];
  let changed = false;
  for (const id of taskIds) {
    if (!id || nextIds.includes(id)) continue;
    nextIds.push(id);
    changed = true;
    if (nextIds.length >= GITHUB_STAR_MIN_SUCCEEDED_TASKS) break;
  }
  if (!changed) return current;
  const updated: GitHubStarPromptRecord = {
    ...current,
    succeededTaskIds: nextIds,
  };
  writeGitHubStarRecord(accountId, updated);
  return updated;
}

export function isGitHubStarEligible(
  record: GitHubStarPromptRecord | null,
  nowMs: number = Date.now(),
): boolean {
  if (!record || record.status !== "active") return false;
  if (record.shownCount >= GITHUB_STAR_MAX_IMPRESSIONS) return false;
  if (record.snoozeUntilMs !== null && nowMs < record.snoozeUntilMs) return false;
  if (nowMs - record.firstSeenAtMs < GITHUB_STAR_MIN_AGE_MS) return false;
  if (record.succeededTaskIds.length < GITHUB_STAR_MIN_SUCCEEDED_TASKS) return false;
  return true;
}

export function recordGitHubStarPromptShown(
  accountId: string,
  nowMs: number = Date.now(),
): GitHubStarPromptRecord {
  const current = ensureGitHubStarRecord(accountId, nowMs);
  const updated: GitHubStarPromptRecord = {
    ...current,
    shownCount: current.shownCount + 1,
    snoozeUntilMs: null,
  };
  writeGitHubStarRecord(accountId, updated);
  return updated;
}

export function snoozeGitHubStarPrompt(
  accountId: string,
  nowMs: number = Date.now(),
): GitHubStarPromptRecord {
  const current = ensureGitHubStarRecord(accountId, nowMs);
  const exhausted = current.shownCount >= GITHUB_STAR_MAX_IMPRESSIONS;
  const updated: GitHubStarPromptRecord = {
    ...current,
    status: exhausted ? "dismissed" : current.status,
    snoozeUntilMs: exhausted ? null : nowMs + GITHUB_STAR_SNOOZE_MS,
  };
  writeGitHubStarRecord(accountId, updated);
  return updated;
}

export function markGitHubStarred(
  accountId: string,
  nowMs: number = Date.now(),
): GitHubStarPromptRecord {
  const current = ensureGitHubStarRecord(accountId, nowMs);
  if (current.status === "starred") return current;
  const updated: GitHubStarPromptRecord = {
    ...current,
    status: "starred",
    snoozeUntilMs: null,
  };
  writeGitHubStarRecord(accountId, updated);
  return updated;
}

export function dismissGitHubStarPrompt(
  accountId: string,
  nowMs: number = Date.now(),
): GitHubStarPromptRecord {
  const current = ensureGitHubStarRecord(accountId, nowMs);
  if (current.status === "dismissed") return current;
  const updated: GitHubStarPromptRecord = {
    ...current,
    status: "dismissed",
    snoozeUntilMs: null,
  };
  writeGitHubStarRecord(accountId, updated);
  return updated;
}
