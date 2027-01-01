import { proxy } from "valtio/vanilla";

export type HomeTaskUnreadTone = "info" | "warning" | "danger";

export interface HomeTasksUnreadState {
  /** Newly completed (done/failed) tasks not yet seen on the Tasks tab or in the conversation viewport. */
  tabUnreadDoneIds: string[];
  /** Tasks whose status changed off-screen and should briefly highlight when scrolled into the conversation viewport. */
  highlightToneById: Record<string, HomeTaskUnreadTone>;
  /**
   * Completed-run tokens acknowledged by dwelling on the Task Peek Card for 5s.
   * Dismisses the trailing green checkmark without marking the task clicked/dimmed.
   */
  peekReadById: Record<string, string>;
}

export interface PeekReadableThreadLike {
  readonly id: string;
  readonly createdAt?: string;
  readonly progress?: {
    readonly runId?: string;
    readonly lastActivityAt?: string;
  };
  readonly activity?: {
    readonly latestRun?: {
      readonly runId?: string;
      readonly createdAt?: string;
    };
  };
}

const PEEK_READ_STORAGE_KEY = "dokod.homeTasks.peekRead.v1";
const MAX_PEEK_READ_ENTRIES = 500;

function prunePeekReadMap(input: Record<string, string>): Record<string, string> {
  const keys = Object.keys(input);
  if (keys.length <= MAX_PEEK_READ_ENTRIES) return input;
  const trimmed: Record<string, string> = {};
  for (let i = keys.length - MAX_PEEK_READ_ENTRIES; i < keys.length; i += 1) {
    const key = keys[i]!;
    trimmed[key] = input[key]!;
  }
  return trimmed;
}

function readInitialPeekReadMap(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PEEK_READ_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { readonly peekReadById?: unknown } | null;
    const map = parsed?.peekReadById;
    if (!map || typeof map !== "object" || Array.isArray(map)) return {};
    const clean: Record<string, string> = {};
    for (const [key, val] of Object.entries(map as Record<string, unknown>)) {
      if (key && typeof val === "string" && val.length > 0) {
        clean[key] = val;
      }
    }
    return prunePeekReadMap(clean);
  } catch {
    return {};
  }
}

function persistPeekReadMap(peekReadById: Record<string, string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      PEEK_READ_STORAGE_KEY,
      JSON.stringify({ peekReadById }),
    );
  } catch {
    // Keep in-memory state usable when storage is restricted.
  }
}

/**
 * Per-page-load unread tracker for Home tasks, plus persisted peek-read tokens:
 * - Drives the right-rail Tasks tab unread indicator when the user stays on Inbox.
 * - Drives the brief color highlight when an off-screen task header enters the conversation viewport.
 * - Tracks 5s hover-peek acknowledgments so the green checkmark disappears without dimming unclicked tasks.
 */
export const homeTasksUnreadStore = proxy<HomeTasksUnreadState>({
  tabUnreadDoneIds: [],
  highlightToneById: {},
  peekReadById: readInitialPeekReadMap(),
});

/**
 * Resolves the authoritative completed run ID for a task thread, or `""` when
 * the run ID cannot be confirmed (used to bind conversation dwell strictly to
 * the actual reporting run).
 */
export function resolveHomeTaskCompletedRunId(thread: PeekReadableThreadLike): string {
  return (
    thread.progress?.runId?.trim() ||
    thread.activity?.latestRun?.runId?.trim() ||
    ""
  );
}

export function resolveHomeTaskPeekReadToken(thread: PeekReadableThreadLike): string {
  return (
    thread.progress?.runId ||
    thread.progress?.lastActivityAt ||
    thread.activity?.latestRun?.runId ||
    thread.activity?.latestRun?.createdAt ||
    thread.createdAt ||
    "done"
  );
}

export function isHomeTaskPeekRead(
  thread: PeekReadableThreadLike,
  snapshot: { readonly peekReadById: Readonly<Record<string, string>> },
): boolean {
  if (!thread.id) return false;
  return snapshot.peekReadById[thread.id] === resolveHomeTaskPeekReadToken(thread);
}

export function markHomeTaskPeekRead(threadId: string, token: string): void {
  if (!threadId || !token) return;
  acknowledgeHomeTaskUnread(threadId);
  if (homeTasksUnreadStore.peekReadById[threadId] === token) return;
  const next = { ...homeTasksUnreadStore.peekReadById };
  delete next[threadId];
  next[threadId] = token;
  const pruned = prunePeekReadMap(next);
  homeTasksUnreadStore.peekReadById = pruned;
  persistPeekReadMap(pruned);
}

/** Marks a task as newly unread (completed or waiting while off-screen). */
export function markHomeTaskUnread(
  threadId: string,
  tone: HomeTaskUnreadTone,
  options: { readonly includeTabDot: boolean; readonly includeBubbleHighlight: boolean },
): void {
  if (!threadId) return;
  if (options.includeTabDot && !homeTasksUnreadStore.tabUnreadDoneIds.includes(threadId)) {
    homeTasksUnreadStore.tabUnreadDoneIds = [
      ...homeTasksUnreadStore.tabUnreadDoneIds,
      threadId,
    ];
  }
  if (
    options.includeBubbleHighlight &&
    homeTasksUnreadStore.highlightToneById[threadId] !== tone
  ) {
    homeTasksUnreadStore.highlightToneById = {
      ...homeTasksUnreadStore.highlightToneById,
      [threadId]: tone,
    };
  }
}

/** Clears the right-rail Tasks tab unread dot (e.g. when the user switches to the Tasks tab). */
export function clearHomeTasksTabUnread(): void {
  if (homeTasksUnreadStore.tabUnreadDoneIds.length === 0) return;
  homeTasksUnreadStore.tabUnreadDoneIds = [];
}

/** Clears only the conversation bubble highlight for one task without dismissing right-rail unread indicators. */
export function acknowledgeHomeTaskBubbleHighlight(threadId: string): void {
  if (!threadId) return;
  if (Object.prototype.hasOwnProperty.call(homeTasksUnreadStore.highlightToneById, threadId)) {
    const next = { ...homeTasksUnreadStore.highlightToneById };
    delete next[threadId];
    homeTasksUnreadStore.highlightToneById = next;
  }
}

/** Clears both tab unread and conversation highlight for one task (e.g. on active open, archive, or 5s dwell). */
export function acknowledgeHomeTaskUnread(threadId: string): void {
  if (!threadId) return;
  if (homeTasksUnreadStore.tabUnreadDoneIds.includes(threadId)) {
    homeTasksUnreadStore.tabUnreadDoneIds = homeTasksUnreadStore.tabUnreadDoneIds.filter(
      (id) => id !== threadId,
    );
  }
  acknowledgeHomeTaskBubbleHighlight(threadId);
}
