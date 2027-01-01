import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { TaskOriginalPromptQuery, TaskPromptRound } from "./taskPromptHistory";

export interface TaskPromptReader {
  peek(query: TaskOriginalPromptQuery): readonly TaskPromptRound[] | undefined;
  observe(query: TaskOriginalPromptQuery, publish: (rounds: readonly TaskPromptRound[] | null) => void): () => void;
}

export interface TaskReportHistoryContextValue {
  reader: TaskPromptReader;
  queryFor(threadId: string): TaskOriginalPromptQuery;
  subscribe?(threadId: string, listener: () => void): () => void;
  assistantAvatar?: ReactNode;
}

export const TaskReportHistoryContext = createContext<TaskReportHistoryContextValue | null>(null);

const NOOP_UNSUBSCRIBE = () => {};

export function useTaskReportHistoryQuery(
  history: TaskReportHistoryContextValue | null,
  threadId: string | undefined,
): TaskOriginalPromptQuery | undefined {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!history?.subscribe || !threadId) return NOOP_UNSUBSCRIBE;
      return history.subscribe(threadId, onStoreChange);
    },
    [history, threadId],
  );
  const getSnapshot = useMemo(() => {
    if (!history || !threadId) return () => undefined;
    let lastQuery: TaskOriginalPromptQuery | undefined;
    let snapshot: TaskOriginalPromptQuery | undefined;
    let snapshotKey: string | undefined;
    return () => {
      const query = history.queryFor(threadId);
      if (query === lastQuery) return snapshot;

      // The lookup can rebuild an equivalent query before the subscription starts.
      const key = JSON.stringify(query);
      lastQuery = query;
      if (key !== snapshotKey) {
        snapshot = query;
        snapshotKey = key;
      }
      return snapshot;
    };
  }, [history, threadId]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useTaskPromptRounds(reader: TaskPromptReader | undefined, query: TaskOriginalPromptQuery | undefined, enabled: boolean) {
  const key = JSON.stringify(query);
  // Status, timers and task ordering change independently of question identity.
  const stable = useMemo(() => query, [key]);
  const [result, setResult] = useState<{ key: string; rounds: readonly TaskPromptRound[] | null }>();
  useEffect(() => {
    if (!enabled || !stable || !reader) return;
    return reader.observe(stable, rounds => setResult({ key, rounds }));
  }, [reader, stable, key, enabled]);
  return (stable && reader?.peek(stable)) ?? (result?.key === key ? result?.rounds : undefined);
}
