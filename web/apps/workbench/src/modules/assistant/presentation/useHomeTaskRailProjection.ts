import { useCallback, useDeferredValue, useMemo, useRef } from "react";
import { dequal } from "dequal";
import type { Snapshot } from "valtio/vanilla";
import type { InboxItem } from "@dokod/sdk";
import { formatLocaleDateTime, type DokodLocale, type DokodTranslateFn } from "../../../i18n";
import {
  resolveTaskWorkspaceEnvironment,
  type TaskWorkspaceEnvironment,
} from "../../../shared/taskWorkspaceLocation";
import { useDetachedCallback } from "../../../shared/useDetachedCallback";
import {
  progressTimeLabel,
  threadLabel,
  threadWorkDurationMs,
  threadWorkStartMs,
  type AgentWorkbenchService,
  type Thread,
} from "../../agent/contract";
import type { AgentHandoff, HandoffListSnapshot } from "../../handoffs/contract";
import type { AssistantSnapshot } from "../contract";
import {
  buildHomeTaskPeekData,
  createHomeTaskPeekIndex,
  type HomeTaskPeekData,
  type HomeTaskStatus,
} from "../domain/homeTaskPeek";
import { isSamePeekData } from "../domain/homeTaskPeekEquality";
import {
  isTakenByArchiveAll,
  selectHomeActiveTaskEntries,
  selectHomeCompletedTaskEntries,
  stabilizeVisibleActiveTaskEntries,
} from "../domain/homeTasksOrder";
import {
  buildWaitingTasksSignature,
  resolveTaskListDisplaySnapshot,
  reuseArrayIfShallowEqual,
} from "../domain/homeTasksProjection";
import type { HomeTasksUnreadState } from "../domain/homeTasksUnread";
import {
  buildHomeTaskAgentMeta,
  formatTaskElapsed,
  useHomeTaskComputers,
  type HomeTaskAgentMeta,
} from "./TaskPeekCard";
import {
  homeTaskEntry,
  useHomeTaskEntries,
  type HomeTaskCardDerived,
  type HomeTaskEntry,
} from "./homeTaskRailShared";

interface HomeTaskRailProjectionOptions {
  readonly homeVisible: boolean;
  readonly showRouterThreads: boolean;
  readonly assistantState: Snapshot<Pick<AssistantSnapshot, "routerViews">>;
  readonly handoffsState: Snapshot<Pick<HandoffListSnapshot, "handoffs">>;
  readonly inboxState: Snapshot<{ items: readonly InboxItem[] }>;
  readonly workbench: AgentWorkbenchService;
  readonly workbenchState: Snapshot<Pick<AgentWorkbenchService["store"], "threadsById">>;
  readonly progressState: Snapshot<AgentWorkbenchService["taskProgress"]["store"]>;
  readonly unreadState: Snapshot<HomeTasksUnreadState>;
  readonly locale: DokodLocale;
  readonly t: DokodTranslateFn;
}

export function useHomeTaskRailProjection({
  homeVisible,
  showRouterThreads,
  assistantState,
  handoffsState,
  inboxState,
  workbench,
  workbenchState,
  progressState,
  unreadState,
  locale,
  t,
}: HomeTaskRailProjectionOptions) {
  const homeComputers = useHomeTaskComputers(homeVisible);
  const prevWorkspaceEnvironmentByIdRef = useRef<ReadonlyMap<string, TaskWorkspaceEnvironment>>(new Map());
  const workspaceEnvironmentById = useMemo(() => {
    const previous = prevWorkspaceEnvironmentByIdRef.current;
    const map = new Map<string, TaskWorkspaceEnvironment>();
    for (const id of homeComputers.computerById.keys()) {
      const env = resolveTaskWorkspaceEnvironment({ workspaceComputerId: id, computerById: homeComputers.computerById });
      const prevEnv = previous.get(id);
      if (env) map.set(id, prevEnv && dequal(prevEnv, env) ? prevEnv : env);
    }
    prevWorkspaceEnvironmentByIdRef.current = map;
    return map;
  }, [homeComputers]);

  const workbenchThreadById = useMemo(
    () => new Map<string, Thread>(Object.entries(workbenchState.threadsById)),
    [workbenchState.threadsById],
  );

  const prevAllHandoffsRef = useRef<AgentHandoff[]>([]);
  const allHandoffs = useMemo(() => {
    const handoffById = new Map<string, AgentHandoff>();
    const ingestHandoffs = (handoffs: readonly AgentHandoff[]) => {
      for (const handoff of handoffs) {
        if (handoff.handoffId) handoffById.set(handoff.handoffId, handoff);
      }
    };
    for (const view of Object.values(assistantState.routerViews)) {
      ingestHandoffs(view.handoffs);
    }
    ingestHandoffs(handoffsState.handoffs);
    const stable = reuseArrayIfShallowEqual(prevAllHandoffsRef.current, [...handoffById.values()]);
    prevAllHandoffsRef.current = stable;
    return stable;
  }, [assistantState.routerViews, handoffsState.handoffs]);

  const entries = useHomeTaskEntries({
    showRouterThreads,
    threadsById: workbenchState.threadsById,
    unreadState,
  });

  const prevActiveEntriesRef = useRef<HomeTaskEntry[]>([]);
  const activeEntries = useMemo(() => {
    const sorted = selectHomeActiveTaskEntries(entries, { anchors: progressState.activeOrderAnchors });
    const next = stabilizeVisibleActiveTaskEntries(
      prevActiveEntriesRef.current.map((entry) => entry.thread.id),
      sorted,
    );
    const stable = reuseArrayIfShallowEqual(prevActiveEntriesRef.current, next);
    prevActiveEntriesRef.current = stable;
    return stable;
  }, [entries, progressState.activeOrderAnchors]);

  const prevCompletedEntriesRef = useRef<HomeTaskEntry[]>([]);
  const completedEntries = useMemo(() => {
    const next = selectHomeCompletedTaskEntries(entries);
    const stable = reuseArrayIfShallowEqual(prevCompletedEntriesRef.current, next);
    prevCompletedEntriesRef.current = stable;
    return stable;
  }, [entries]);
  const unpinnedCompletedEntries = useMemo(
    () => completedEntries.filter(isTakenByArchiveAll),
    [completedEntries],
  );

  const waitingSignature = useMemo(
    () => buildWaitingTasksSignature(activeEntries, allHandoffs),
    [activeEntries, allHandoffs],
  );
  const livePeekSnapshot = useMemo(
    () => ({
      entries,
      allHandoffs,
      inboxItems: inboxState.items,
      waitingSignature,
    }),
    [allHandoffs, entries, inboxState.items, waitingSignature],
  );
  const deferredPeekSnapshot = useDeferredValue(livePeekSnapshot);
  const peekSnapshot = resolveTaskListDisplaySnapshot(
    livePeekSnapshot,
    deferredPeekSnapshot,
  );

  const prevPeekByThreadIdRef = useRef<{
    allHandoffs: typeof allHandoffs;
    inboxItems: typeof inboxState.items;
    entries: Map<
      string,
      {
        readonly thread: Thread;
        readonly status: HomeTaskStatus;
        readonly peek: HomeTaskPeekData;
      }
    >;
  }>({
    allHandoffs: [],
    inboxItems: [],
    entries: new Map(),
  });
  const peekByThreadId = useMemo(() => {
    const prevCache = prevPeekByThreadIdRef.current;
    const contextUnchanged =
      prevCache.allHandoffs === peekSnapshot.allHandoffs &&
      prevCache.inboxItems === peekSnapshot.inboxItems;
    let index: ReturnType<typeof createHomeTaskPeekIndex> | null = null;
    const ensureIndex = () => {
      if (!index) {
        index = createHomeTaskPeekIndex({
          handoffSources: [peekSnapshot.allHandoffs],
          inboxItems: peekSnapshot.inboxItems,
        });
      }
      return index;
    };

    const nextCacheEntries = new Map<
      string,
      {
        readonly thread: Thread;
        readonly status: HomeTaskStatus;
        readonly peek: HomeTaskPeekData;
      }
    >();
    const map = new Map<string, HomeTaskPeekData>();
    for (const entry of peekSnapshot.entries) {
      const prevRec = prevCache.entries.get(entry.thread.id);
      if (
        contextUnchanged &&
        prevRec &&
        prevRec.thread === entry.thread &&
        prevRec.status === entry.status
      ) {
        map.set(entry.thread.id, prevRec.peek);
        nextCacheEntries.set(entry.thread.id, prevRec);
        continue;
      }
      const next = buildHomeTaskPeekData({
        thread: entry.thread,
        status: entry.status,
        index: ensureIndex(),
        previousResultSummary: prevRec?.peek.lastResultSummary,
      });
      const resolved = prevRec && isSamePeekData(prevRec.peek, next) ? prevRec.peek : next;
      map.set(entry.thread.id, resolved);
      nextCacheEntries.set(entry.thread.id, {
        thread: entry.thread,
        status: entry.status,
        peek: resolved,
      });
    }
    prevPeekByThreadIdRef.current = {
      allHandoffs: peekSnapshot.allHandoffs,
      inboxItems: peekSnapshot.inboxItems,
      entries: nextCacheEntries,
    };
    return map;
  }, [
    peekSnapshot.allHandoffs,
    peekSnapshot.entries,
    peekSnapshot.inboxItems,
  ]);

  const entryById = useMemo(
    () => new Map(entries.map((entry) => [entry.thread.id, entry])),
    [entries],
  );
  const entryByIdRef = useRef(entryById);
  entryByIdRef.current = entryById;

  const resolveAgentMeta = useDetachedCallback(
    (thread: Thread): HomeTaskAgentMeta =>
      buildHomeTaskAgentMeta(thread, {
        ...homeComputers,
        management: workbench.management,
        t,
      }),
    [homeComputers, t, workbench.management],
  );

  const formatTaskTime = useCallback(
    (iso: string) => {
      if (!iso) return "";
      const relative = progressTimeLabel(iso);
      const parsed = Date.parse(iso);
      if (Number.isFinite(parsed) && Date.now() - parsed >= 7 * 24 * 60 * 60 * 1000) {
        return formatLocaleDateTime(iso, { month: "short", day: "numeric" }, locale);
      }
      return relative;
    },
    [locale],
  );

  const topWarmupKey = useMemo(() => {
    const ids: string[] = [];
    for (const section of ["active", "completed"] as const) {
      for (const id of progressState.sections[section].ids) {
        if (!ids.includes(id)) ids.push(id);
        if (ids.length >= 3) break;
      }
      if (ids.length >= 3) break;
    }
    return ids.join(",");
  }, [
    progressState.sections.active.ids,
    progressState.sections.completed.ids,
  ]);

  const runningStartedAtByThreadId = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of activeEntries) {
      if (entry.status !== "running") continue;
      const startedAtMs = threadWorkStartMs(entry.thread);
      if (startedAtMs !== undefined) {
        map.set(entry.thread.id, startedAtMs);
      }
    }
    return map;
  }, [activeEntries]);
  const newestRunningStartedAtMs = useMemo(() => {
    let newest: number | null = null;
    for (const startedAtMs of runningStartedAtByThreadId.values()) {
      if (newest === null || startedAtMs > newest) {
        newest = startedAtMs;
      }
    }
    return newest;
  }, [runningStartedAtByThreadId]);

  const computeCardDerived = useDetachedCallback(
    (entry: HomeTaskEntry) => {
      const { thread, status, isCompleted, lastActivityAt } = entry;
      const title = threadLabel(thread);
      const meta = resolveAgentMeta(thread);
      const runningStartedAtMs =
        status === "running" ? runningStartedAtByThreadId.get(thread.id) : undefined;
      const completedDurationMs = isCompleted
        ? threadWorkDurationMs(thread)
        : undefined;
      const completedDurationLabel =
        completedDurationMs !== undefined
          ? formatTaskElapsed(completedDurationMs, t, { minOneSecond: true })
          : null;
      const timeLabel = isCompleted
        ? ""
        : runningStartedAtMs !== undefined
          ? ""
          : formatTaskTime(lastActivityAt);
      const peekTimeLabel = isCompleted
        ? (completedDurationLabel ?? "")
        : timeLabel;
      return { title, meta, runningStartedAtMs, timeLabel, peekTimeLabel };
    },
    [resolveAgentMeta, runningStartedAtByThreadId, t, workbench],
  );

  const prevCardDerivedCacheRef = useRef<{
    resolveAgentMeta: typeof resolveAgentMeta;
    formatTaskTime: typeof formatTaskTime;
    t: typeof t;
    entries: Map<
      string,
      {
        readonly thread: Thread;
        readonly status: HomeTaskStatus;
        readonly isCompleted: boolean;
        readonly lastActivityAt: string;
        readonly runningStartedAtMs: number | undefined;
        readonly derived: HomeTaskCardDerived;
      }
    >;
  }>({
    resolveAgentMeta,
    formatTaskTime,
    t,
    entries: new Map(),
  });

  const cardDerivedByThreadId = useMemo(() => {
    const prevCache = prevCardDerivedCacheRef.current;
    const helpersUnchanged =
      prevCache.resolveAgentMeta === resolveAgentMeta &&
      prevCache.formatTaskTime === formatTaskTime &&
      prevCache.t === t;
    const nextCacheEntries = new Map<
      string,
      {
        readonly thread: Thread;
        readonly status: HomeTaskStatus;
        readonly isCompleted: boolean;
        readonly lastActivityAt: string;
        readonly runningStartedAtMs: number | undefined;
        readonly derived: HomeTaskCardDerived;
      }
    >();
    const map = new Map<string, HomeTaskCardDerived>();
    const collect = (list: readonly HomeTaskEntry[]) => {
      for (const entry of list) {
        const id = entry.thread.id;
        if (map.has(id)) continue;
        const runningStartedAtMs =
          entry.status === "running" ? runningStartedAtByThreadId.get(id) : undefined;
        const prevRec = helpersUnchanged ? prevCache.entries.get(id) : undefined;
        if (
          prevRec &&
          prevRec.thread === entry.thread &&
          prevRec.status === entry.status &&
          prevRec.isCompleted === entry.isCompleted &&
          prevRec.lastActivityAt === entry.lastActivityAt &&
          prevRec.runningStartedAtMs === runningStartedAtMs
        ) {
          map.set(id, prevRec.derived);
          nextCacheEntries.set(id, prevRec);
          continue;
        }
        const nextDerived = computeCardDerived(entry);
        const prevDerived = prevCache.entries.get(id)?.derived;
        const derived = prevDerived && dequal(prevDerived, nextDerived) ? prevDerived : nextDerived;
        map.set(id, derived);
        nextCacheEntries.set(id, {
          thread: entry.thread,
          status: entry.status,
          isCompleted: entry.isCompleted,
          lastActivityAt: entry.lastActivityAt,
          runningStartedAtMs,
          derived,
        });
      }
    };
    collect(activeEntries);
    collect(completedEntries);
    prevCardDerivedCacheRef.current = {
      resolveAgentMeta,
      formatTaskTime,
      t,
      entries: nextCacheEntries,
    };
    return map;
  }, [
    activeEntries,
    completedEntries,
    computeCardDerived,
    formatTaskTime,
    resolveAgentMeta,
    runningStartedAtByThreadId,
    t,
  ]);

  const resolveUnlistedPeek = useDetachedCallback(
    (thread: Thread) => {
      const entry = homeTaskEntry(thread, unreadState);
      return {
        entry,
        peek: buildHomeTaskPeekData({
          thread,
          status: entry.status,
          index: createHomeTaskPeekIndex({
            handoffSources: [allHandoffs],
            inboxItems: inboxState.items,
          }),
        }),
      };
    },
    [allHandoffs, inboxState.items, unreadState],
  );

  return {
    homeComputers,
    workspaceEnvironmentById,
    workbenchThreadById,
    allHandoffs,
    entries,
    activeEntries,
    completedEntries,
    unpinnedCompletedEntries,
    entryById,
    entryByIdRef,
    peekSnapshot,
    peekByThreadId,
    topWarmupKey,
    newestRunningStartedAtMs,
    computeCardDerived,
    cardDerivedByThreadId,
    resolveUnlistedPeek,
  };
}
