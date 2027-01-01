import { useCallback, useEffect, useRef, useState } from "react";
import { useService } from "@dokod/infra/di";
import { scheduleDeferredWhenVisible } from "../../../shared/deferredForegroundTask";
import { IAgentWorkbench } from "../contract";
import { isAtWork, type ListedThreads } from "../domain/listedThreads";
import { useListedThreads } from "./useListedThreads";

/** Longer than read Thread metadata is kept. */
const READ_AGAIN_MS = 35_000;

/**
 * Whether the Agent of each Thread is at work now. The task lists hold neither older tasks nor
 * SubTasks, and report nothing about them: those are read, again and again while `visible`, and
 * count as at rest until then. The Server keeps the metadata of SubTasks to itself, so `readHidden`
 * finds out about the Threads that have none.
 */
export function useWorkingThreads(
  threadIds: readonly string[],
  visible: boolean,
  readHidden: (threadId: string, signal: AbortSignal) => Promise<boolean>,
): (threadId: string) => boolean {
  const { taskProgress } = useService(IAgentWorkbench);
  const key = [...new Set(threadIds)].sort().join(" ");
  const listed: Readonly<Record<string, boolean>> = useListedThreads(
    useCallback(
      ({ byId }: ListedThreads) =>
        Object.fromEntries(
          key.split(" ").flatMap((id) => {
            const thread = byId.get(id);
            return thread ? [[id, isAtWork(thread)]] : [];
          }),
        ),
      [key],
    ),
    visible,
  );
  const unlisted = key.split(" ").filter((id) => id && !(id in listed)).join(" ");
  const [read, setRead] = useState<Readonly<Record<string, boolean>>>({});
  const hidden = useRef(readHidden);
  hidden.current = readHidden;
  useEffect(() => {
    const ids = unlisted.split(" ");
    // What was read of a Thread is out of date once a list has held it.
    setRead((last) =>
      Object.keys(last).every((id) => ids.includes(id))
        ? last
        : Object.fromEntries(Object.entries(last).filter(([id]) => ids.includes(id))),
    );
    if (!visible || !unlisted) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    let cancelNext: (() => void) | undefined;
    const readAll = async (): Promise<void> => {
      await Promise.all(
        ids.map(async (id) => {
          const thread = await taskProgress.readThreadMetadata(id);
          if (signal.aborted) return;
          const working = thread ? isAtWork(thread) : await hidden.current(id, signal).catch(() => undefined);
          // After a failed read the last one stands.
          if (signal.aborted || working === undefined) return;
          setRead((last) => (last[id] === working ? last : { ...last, [id]: working }));
        }),
      );
      if (!signal.aborted) cancelNext = scheduleDeferredWhenVisible(READ_AGAIN_MS, () => void readAll());
    };
    void readAll();
    return () => {
      controller.abort();
      cancelNext?.();
    };
  }, [taskProgress, unlisted, visible]);
  return (threadId) => listed[threadId] ?? read[threadId] ?? false;
}
