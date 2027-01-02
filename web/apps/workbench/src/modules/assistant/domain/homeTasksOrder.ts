import {
  compareActiveTaskOrder,
  compareProgress,
  stabilizeVisibleActiveTaskOrder,
  type ActiveTaskOrderAnchors,
  type Thread,
} from "../../agent/contract";
import type { HomeTaskStatus } from "./homeTaskPeek";

export interface HomeTaskOrderableEntry {
  readonly thread: Thread;
  readonly status: HomeTaskStatus;
  readonly isCompleted: boolean;
  readonly archived: boolean;
  readonly pinned: boolean;
}

export interface HomeActiveTaskOrderOptions {
  readonly anchors?: ActiveTaskOrderAnchors;
}

/**
 * Freezes the relative order of Home "In Progress" entries that were already
 * visible in the previous render and remain visible in the current render.
 * Only newly entering tasks (`!previousVisibleIds.includes(id)`) are inserted
 * according to their rank in `nextSortedEntries`.
 */
export function stabilizeVisibleActiveTaskEntries<T extends HomeTaskOrderableEntry>(
  previousVisibleIds: readonly string[],
  nextSortedEntries: readonly T[],
): T[] {
  return stabilizeVisibleActiveTaskOrder(
    previousVisibleIds,
    nextSortedEntries,
    (entry) => entry.thread.id,
  );
}

/**
 * Orders entries inside the Home Tasks "In Progress" section stably:
 * - All active sub-states (`running`, `stopping`, `waiting`) share one order
 *   so sub-state transitions never swap two already-ongoing tasks.
 * - Order follows each task's locked active-order anchor (falling back to
 *   `resolveActiveTaskAnchorTime` and Thread ID when unanchored), preventing
 *   mid-run reordering as `lastActivityAt`, step counts, or preview metadata
 *   update.
 */
export function compareHomeActiveTaskEntries<T extends HomeTaskOrderableEntry>(
  left: T,
  right: T,
  options?: HomeActiveTaskOrderOptions,
): number {
  return compareActiveTaskOrder(left.thread, right.thread, {
    anchors: options?.anchors,
  });
}

/**
 * Orders entries inside the Home Tasks "Recently Completed" section descending
 * by completion / latest activity timestamp (`progress.lastActivityAt`).
 */
export function compareHomeCompletedTaskEntries<T extends HomeTaskOrderableEntry>(
  left: T,
  right: T,
): number {
  return compareProgress(left.thread, right.thread);
}

/** Filters and stably sorts active (non-archived, non-completed) Home task entries. */
export function selectHomeActiveTaskEntries<T extends HomeTaskOrderableEntry>(
  entries: readonly T[],
  options?: HomeActiveTaskOrderOptions,
): T[] {
  return entries
    .filter((entry) => !entry.archived && !entry.isCompleted)
    .sort((left, right) => compareHomeActiveTaskEntries(left, right, options));
}

/**
 * Filters and sorts recently completed (non-archived, completed) Home task
 * entries strictly in chronological descending order (pinned tasks stay in
 * their natural time position with a trailing Pin indicator rather than being
 * forced to the top).
 */
export function selectHomeCompletedTaskEntries<T extends HomeTaskOrderableEntry>(
  entries: readonly T[],
): T[] {
  return entries
    .filter((entry) => !entry.archived && entry.isCompleted)
    .sort((left, right) => compareHomeCompletedTaskEntries(left, right));
}

/** Router conversations use their own archive and reset actions, even when listed with Tasks. */
export function canArchiveAsTask(thread: Pick<Thread, "origin" | "readOnlyReason">): boolean {
  return thread.origin !== "router" && thread.readOnlyReason !== "guest_conversation";
}

export function canQuickArchiveHomeTask(
  thread: Thread,
  status: HomeTaskStatus,
  archived: boolean,
  options?: { readonly waitingLater?: boolean },
): boolean {
  return (
    canArchiveAsTask(thread) &&
    (archived ||
      status === "done" ||
      status === "stopped" ||
      status === "failed" ||
      (status === "waiting" && Boolean(options?.waitingLater)))
  );
}

export function isTakenByArchiveAll(entry: HomeTaskOrderableEntry): boolean {
  return (
    entry.isCompleted &&
    !entry.archived &&
    !entry.pinned &&
    canArchiveAsTask(entry.thread)
  );
}

/**
 * Tasks the Server counts beyond the `listed` rows loaded, while the list can
 * still be read further. A complete list has none.
 */
export function countUnlistedTasks(cursor: string, total: number | undefined, listed: number): number {
  return cursor && typeof total === "number" && Number.isFinite(total)
    ? Math.max(0, Math.floor(total) - Math.max(0, Math.floor(listed)))
    : 0;
}

/**
 * Total displayed in a Home Tasks section header ("In progress" /
 * "Recently completed"). A complete network list (`!incomplete`) determines the
 * exact total from its visible rows; an incomplete list (e.g. local cache
 * hydration before network load, or a paginated list with a cursor) uses the
 * Server/cached total as a lower bound without requiring a cursor, and freezes
 * to the collapsing snapshot while the section is exiting.
 */
export function resolveHomeTaskSectionDisplayCount(input: {
  readonly listed: number;
  readonly total: number | undefined;
  readonly incomplete: boolean;
  readonly exiting?: boolean;
}): number {
  const safeListed = Number.isFinite(input.listed) ? Math.max(0, Math.floor(input.listed)) : 0;
  if (input.exiting) return safeListed;
  if (input.incomplete && typeof input.total === "number" && Number.isFinite(input.total)) {
    return Math.max(safeListed, Math.max(0, Math.floor(input.total)));
  }
  return safeListed;
}

/** Unloaded "In progress" Tasks, split as the running and waiting badges count them. */
export function countUnlistedActiveTasks(
  active: {
    readonly cursor: string;
    readonly threads: readonly { readonly progress?: { readonly state?: string } }[];
  },
  counts: { readonly active?: number; readonly working?: number },
): { readonly running: number; readonly waiting: number } {
  const listed = (state: string) => active.threads.filter((thread) => thread.progress?.state === state).length;
  const waiting = counts.active === undefined ? undefined : counts.active - (counts.working ?? 0);
  return {
    running: countUnlistedTasks(active.cursor, counts.working, listed("working")),
    waiting: countUnlistedTasks(active.cursor, waiting, listed("waiting")),
  };
}
