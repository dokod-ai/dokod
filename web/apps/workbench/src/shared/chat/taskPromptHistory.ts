import type { AssistantWork, TaskPromptSender, Thread } from "@dokod/sdk";

export interface TaskPromptRound {
  readonly inputId: string;
  readonly runId: string;
  readonly continuationRunIds?: readonly string[];
  readonly text: string;
  readonly reply?: string;
  readonly sender?: TaskPromptSender;
}

export function roundIncludesRun(round: TaskPromptRound, runId: string): boolean {
  return round.runId === runId || Boolean(round.continuationRunIds?.includes(runId));
}

export interface TaskOriginalPromptQuery {
  readonly threadId: string;
  readonly runId?: string;
  readonly resultRunId?: string;
  readonly inputId?: string;
  readonly firstInputId?: string;
  readonly firstRunId?: string;
  readonly handoffKey?: string;
  readonly runCount?: number;
  readonly directActivityAt?: string;
}

export function taskPromptQuery(
  threadId: string, thread?: Thread, handoff?: AssistantWork,
): TaskOriginalPromptQuery {
  const preview = thread?.preview;
  const runId = thread?.progress?.runId || preview?.currentRun?.runId || handoff?.lastRun?.runId;
  const input = preview?.currentRun?.runId === runId ? preview?.currentRun?.input : undefined;
  return {
    threadId, runId: input?.runId || runId, resultRunId: runId,
    inputId: input?.inputId,
    firstInputId: preview?.firstRunInput?.inputId,
    firstRunId: preview?.firstRunInput?.runId,
    runCount: preview?.userRunCount,
    // Direct guidance can join the opening Run without changing its input ID.
    directActivityAt: !handoff ? thread?.progress?.lastActivityAt : undefined,
    handoffKey: handoff && JSON.stringify([handoff.handoffId, handoff.routerConversationId,
      handoff.updatedAt, handoff.firstRunPromptExcerpt, handoff.lastRun?.sourceRunId, handoff.lastRun?.userPromptExcerpt]),
  };
}

/**
 * Lazily-indexed lookup backing `TaskReportHistoryContext` with per-taskId
 * subscription support: updates to unrelated background threads or handoffs
 * never wake mounted report headers, while a change to a subscribed Task's
 * serialized query precisely notifies only that Task's subscribers.
 */
export function createTaskReportHistoryLookup<
  TThread = Thread,
  THandoff extends { readonly taskThreadId: string } = AssistantWork,
  TQuery = TaskOriginalPromptQuery,
>(
  buildQuery: (
    id: string,
    thread: TThread | undefined,
    handoff: THandoff | undefined,
  ) => TQuery,
) {
  let currentThreads: ReadonlyMap<string, TThread> = new Map();
  let currentHandoffs: readonly THandoff[] = [];
  let handoffsByTaskMap: Map<string, THandoff> | null = null;
  const listenersByTaskId = new Map<string, Set<() => void>>();
  const cachedByTaskId = new Map<string, { readonly key: string; readonly query: TQuery }>();
  const notifiedKeyByTaskId = new Map<string, string>();

  const ensureHandoffIndex = () => {
    if (!handoffsByTaskMap) {
      const map = new Map<string, THandoff>();
      for (const h of currentHandoffs) map.set(h.taskThreadId, h);
      handoffsByTaskMap = map;
    }
  };

  const resolveQuery = (id: string): TQuery => {
    ensureHandoffIndex();
    return buildQuery(id, currentThreads.get(id), handoffsByTaskMap!.get(id));
  };

  const readStableQuery = (id: string): TQuery => {
    const nextQuery = resolveQuery(id);
    const nextKey = JSON.stringify(nextQuery);
    const cached = cachedByTaskId.get(id);
    if (cached && cached.key === nextKey) {
      return cached.query;
    }
    if (listenersByTaskId.has(id)) {
      cachedByTaskId.set(id, { key: nextKey, query: nextQuery });
    }
    return nextQuery;
  };

  return {
    update(next: { readonly threads: ReadonlyMap<string, TThread>; readonly handoffs: readonly THandoff[] }) {
      currentThreads = next.threads;
      if (currentHandoffs !== next.handoffs) {
        currentHandoffs = next.handoffs;
        handoffsByTaskMap = null;
      }
    },
    notify() {
      if (listenersByTaskId.size === 0) return;
      for (const [id, listeners] of listenersByTaskId) {
        const nextQuery = resolveQuery(id);
        const nextKey = JSON.stringify(nextQuery);
        const prevNotifiedKey = notifiedKeyByTaskId.get(id);
        if (prevNotifiedKey === nextKey) continue;
        const cached = cachedByTaskId.get(id);
        if (!cached || cached.key !== nextKey) {
          cachedByTaskId.set(id, { key: nextKey, query: nextQuery });
        }
        notifiedKeyByTaskId.set(id, nextKey);
        for (const listener of [...listeners]) {
          listener();
        }
      }
    },
    subscribe(id: string, listener: () => void): () => void {
      let set = listenersByTaskId.get(id);
      if (!set) {
        set = new Set();
        listenersByTaskId.set(id, set);
      }
      set.add(listener);
      if (!cachedByTaskId.has(id)) {
        const initialQuery = resolveQuery(id);
        const initialKey = JSON.stringify(initialQuery);
        cachedByTaskId.set(id, {
          key: initialKey,
          query: initialQuery,
        });
        notifiedKeyByTaskId.set(id, initialKey);
      }
      return () => {
        const current = listenersByTaskId.get(id);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          listenersByTaskId.delete(id);
          cachedByTaskId.delete(id);
          notifiedKeyByTaskId.delete(id);
        }
      };
    },
    queryFor(id: string): TQuery {
      return readStableQuery(id);
    },
  };
}

export function matchesTaskPromptExcerpt(text: string, excerpt: string) {
  return text === excerpt || (excerpt.endsWith("…") && text.startsWith(excerpt.slice(0, -1)));
}

// The peek follows the latest question. Unattributed inputs can delimit replies,
// but only confirmed questions take a place in the displayed thread.
export function taskPeekPromptWindow(
  rounds: readonly TaskPromptRound[], runId?: string, latestExcerpt?: string,
) {
  const index = runId ? rounds.findLastIndex(round => roundIncludesRun(round, runId)) : -1;
  const available = index < 0 ? rounds : rounds.slice(0, index + 1);
  const confirmed = available.filter(round => round.text.trim());
  const latest = available.at(-1);
  const text = latestExcerpt?.trim();
  const hasLatestText = Boolean(runId && latest && roundIncludesRun(latest, runId) && latest.text.trim());
  if (text && !hasLatestText && !confirmed.some(round =>
    runId && roundIncludesRun(round, runId) && matchesTaskPromptExcerpt(round.text, text))) {
    const matchedLatest = runId && latest && roundIncludesRun(latest, runId) ? latest : undefined;
    return { text, round: matchedLatest, earlier: confirmed };
  }
  const currentRound = confirmed.at(-1);
  return { text: currentRound?.text, round: currentRound, earlier: confirmed.slice(0, -1) };
}

// A report stays anchored to the question it answered.
export function taskPromptWindow(
  rounds: readonly TaskPromptRound[], runId: string | undefined,
  report: { readonly excerpt: string; readonly truncated: boolean } | undefined,
) {
  const candidates = runId ? rounds.filter(round => roundIncludesRun(round, runId)) : rounds.slice(-1);
  const matches = report?.excerpt ? candidates.filter(round => report.truncated
    ? round.text.startsWith(report.excerpt) : round.text === report.excerpt) : candidates;
  const current = matches.length === 1 ? matches[0] : undefined;
  const boundary = current ?? candidates[0];
  const end = boundary ? rounds.indexOf(boundary) : 0;
  return { current, earlier: rounds.slice(0, end).filter(round => round.text) };
}
