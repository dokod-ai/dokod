import type { Thread } from "../../agent/contract";
import type { HomeTaskStatus } from "./homeTaskPeek";

export interface HomeTaskEntryLike {
  readonly thread: Thread;
  readonly status: HomeTaskStatus;
  readonly isCompleted: boolean;
  readonly unreadDone: boolean;
  readonly peekRead?: boolean;
  readonly lastActivityAt: string;
  readonly archived: boolean;
  readonly pinned: boolean;
}

export interface StableHomeTaskEntriesCache<T extends HomeTaskEntryLike> {
  readonly entries: readonly T[];
  readonly byId: ReadonlyMap<string, T>;
}

export function createEmptyStableHomeTaskEntriesCache<
  T extends HomeTaskEntryLike,
>(): StableHomeTaskEntriesCache<T> {
  return {
    entries: [],
    byId: new Map(),
  };
}

/**
 * Preserves the previous array reference when every element at every index is
 * strictly reference-equal (`===`), preventing untouched section arrays
 * (e.g. pinned / completed) from cascading downstream recomputations.
 */
export function reuseArrayIfShallowEqual<T>(
  prev: readonly T[],
  next: T[],
): T[] {
  if (prev.length === next.length) {
    let same = true;
    for (let i = 0; i < next.length; i += 1) {
      if (prev[i] !== next[i]) {
        same = false;
        break;
      }
    }
    if (same) return prev as T[];
  }
  return next;
}

/**
 * Reuses existing `HomeTaskEntry` object references whenever a task's underlying
 * `Thread` reference and `peekRead` flag are unchanged, and reuses the outer
 * array reference when no item changed or moved.
 */
export function projectStableHomeTaskEntries<T extends HomeTaskEntryLike>(input: {
  readonly prev: StableHomeTaskEntriesCache<T>;
  readonly threads: readonly Thread[];
  readonly isPeekRead: (thread: Thread) => boolean;
  readonly buildEntry: (thread: Thread) => T;
}): StableHomeTaskEntriesCache<T> {
  const { prev, threads, isPeekRead, buildEntry } = input;
  const nextById = new Map<string, T>();
  const nextEntries: T[] = new Array(threads.length);

  for (let i = 0; i < threads.length; i += 1) {
    const thread = threads[i]!;
    const existing = prev.byId.get(thread.id);
    if (
      existing &&
      existing.thread === thread &&
      Boolean(existing.peekRead) === Boolean(existing.unreadDone && isPeekRead(thread))
    ) {
      nextEntries[i] = existing;
      nextById.set(thread.id, existing);
      continue;
    }
    const created = buildEntry(thread);
    nextEntries[i] = created;
    nextById.set(thread.id, created);
  }

  const stableEntries = reuseArrayIfShallowEqual(prev.entries, nextEntries);
  return {
    entries: stableEntries,
    byId: stableEntries === prev.entries && nextById.size === prev.byId.size ? prev.byId : nextById,
  };
}

export interface WaitingQuestionHandoffLike {
  readonly taskThreadId: string;
  readonly updatedAt: string;
  readonly question?: {
    readonly id: string;
    readonly interactionId: string;
    readonly prompt: string;
    readonly pending: boolean;
  } | null;
}

function parseHandoffTimestampMs(value: string | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Builds a compact signature of currently waiting (needs-user-confirmation)
 * tasks — including active pending question identity and prompt text — so
 * changes to waiting interaction states or same-run question arrivals bypass
 * presentation deferral immediately.
 */
export function buildWaitingTasksSignature(
  activeEntries: readonly Pick<HomeTaskEntryLike, "thread" | "status">[],
  handoffs?: readonly WaitingQuestionHandoffLike[],
): string {
  let waitingIds: Set<string> | null = null;
  for (let i = 0; i < activeEntries.length; i += 1) {
    const entry = activeEntries[i]!;
    if (entry.status === "waiting") {
      waitingIds ??= new Set<string>();
      waitingIds.add(entry.thread.id);
    }
  }
  if (!waitingIds) return "";

  let questionByThreadId:
    | Map<string, { readonly updatedAtMs: number; readonly id: string; readonly interactionId: string; readonly prompt: string }>
    | null = null;
  if (handoffs && handoffs.length > 0) {
    for (let i = 0; i < handoffs.length; i += 1) {
      const handoff = handoffs[i]!;
      if (!waitingIds.has(handoff.taskThreadId)) continue;
      const question = handoff.question;
      const prompt = question?.pending ? question.prompt.trim() : "";
      if (!question || !prompt) continue;
      const updatedAtMs = parseHandoffTimestampMs(handoff.updatedAt);
      questionByThreadId ??= new Map();
      const prev = questionByThreadId.get(handoff.taskThreadId);
      if (!prev || updatedAtMs > prev.updatedAtMs) {
        questionByThreadId.set(handoff.taskThreadId, {
          updatedAtMs,
          id: question.id,
          interactionId: question.interactionId,
          prompt,
        });
      }
    }
  }

  let signature = "";
  for (let i = 0; i < activeEntries.length; i += 1) {
    const entry = activeEntries[i]!;
    if (entry.status !== "waiting") continue;
    const question = questionByThreadId?.get(entry.thread.id);
    signature +=
      `${entry.thread.id}\u001f${entry.thread.progress?.runId ?? ""}\u001f` +
      `${question?.id ?? ""}\u001f${question?.interactionId ?? ""}\u001f${question?.prompt ?? ""}\u001e`;
  }
  return signature;
}

/**
 * Uses the deferred presentation snapshot for routine non-interactive peek
 * derivation while immediately falling back to the live snapshot whenever
 * `waiting` (needs confirmation) tasks or their pending questions change.
 */
export function resolveTaskListDisplaySnapshot<
  T extends { readonly waitingSignature: string },
>(live: T, deferred: T): T {
  return live.waitingSignature !== deferred.waitingSignature ? live : deferred;
}

export interface HomeTasksTabSummaryValues {
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly waitingThreadId: string | null;
  readonly unreadDoneCount: number;
}

/**
 * Computes the Tasks right-rail tab summary (`runningCount`, `waitingCount`,
 * `unreadDoneCount`). `counts.needs_me` mixes both `waiting` and unread
 * `finished` tasks, so it is NEVER mapped onto `waitingCount` directly.
 */
export function computeHomeTasksTabSummary(input: {
  /** Deduplicated rail entries, newest activity first (compareProgress). */
  readonly entries: readonly Pick<HomeTaskEntryLike, "thread" | "archived" | "isCompleted" | "status">[];
  readonly hasThreadData: boolean;
  readonly workingCount?: number;
  /** Available when the directory may lag behind a counts-only read. */
  readonly activeCount?: number;
  /** "In progress" Tasks not loaded yet, which `entries` cannot show. */
  readonly unlisted?: { readonly running: number; readonly waiting: number };
  readonly unreadDoneCount: number;
}): HomeTasksTabSummaryValues {
  let runningCount = 0;
  let waitingCount = 0;
  let waitingThreadId: string | null = null;
  if (input.hasThreadData) {
    for (const entry of input.entries) {
      if (entry.archived || entry.isCompleted) continue;
      if (entry.status === "waiting") {
        waitingThreadId ??= entry.thread.id;
        waitingCount += 1;
      } else {
        runningCount += 1;
      }
    }
    runningCount += input.unlisted?.running ?? 0;
    waitingCount += input.unlisted?.waiting ?? 0;
  } else {
    runningCount = input.workingCount ?? 0;
  }
  if (input.activeCount !== undefined && input.workingCount !== undefined) {
    runningCount = input.workingCount;
    waitingCount = Math.max(0, input.activeCount - input.workingCount);
    if (!waitingCount) waitingThreadId = null;
  }
  return {
    runningCount,
    waitingCount,
    waitingThreadId,
    unreadDoneCount: input.unreadDoneCount,
  };
}

export interface TemporaryRightPaneState {
  readonly inboxSelectedId?: string | null;
  readonly prDrawerOpen?: boolean;
  readonly inboxPreview?: unknown;
  readonly localDiffOpen?: boolean;
  readonly sidebarScopeKey?: string | null;
  readonly sidebarOpen?: boolean;
}

/**
 * Returns true whenever a temporary right-side drawer (Inbox detail/preview,
 * PR drawer, local git diff drawer, or companion sidebar) overlays the task
 * detail drawer.
 */
export function isTemporaryRightPaneOpen(state: TemporaryRightPaneState): boolean {
  return Boolean(
    state.inboxSelectedId ||
      state.prDrawerOpen ||
      state.inboxPreview ||
      state.localDiffOpen ||
      (state.sidebarScopeKey && state.sidebarOpen),
  );
}

/**
 * Resolves the effective visible task drawer Thread ID shared between the real
 * drawer and background drivers: returns `null` while any temporary right pane
 * occludes the task drawer so hidden drawers never auto-acknowledge or mark
 * tasks done.
 */
export function resolveEffectiveTaskDrawerThreadId(
  state: TemporaryRightPaneState & { readonly taskDrawerThreadId?: string | null },
): string | null {
  if (isTemporaryRightPaneOpen(state)) return null;
  return state.taskDrawerThreadId || null;
}

export function shouldShowLiveOverview(runningCount: number): boolean {
  return runningCount >= 1;
}
