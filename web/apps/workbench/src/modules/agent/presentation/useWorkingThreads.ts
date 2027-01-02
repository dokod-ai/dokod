import { useCallback, useEffect, useRef, useState } from "react";
import { useService } from "@dokod/infra/di";
import type { BrowserTabTask } from "@dokod/sdk";
import { scheduleDeferredWhenVisible } from "../../../shared/deferredForegroundTask";
import { type AgentWorkbenchService, IAgentWorkbench } from "../contract";
import { isAtWork, type ListedThreads } from "../domain/listedThreads";
import { useListedThreads } from "./useListedThreads";

/** Longer than read Thread metadata is kept. */
const READ_AGAIN_MS = 35_000;

type TaskProgress = AgentWorkbenchService["taskProgress"];

interface ThreadReader {
  /** Finds out about a Thread whose metadata the Server keeps to itself. */
  readHidden(threadId: string, signal: AbortSignal): Promise<BrowserTabTask | undefined>;
  /** `task` is there when the Thread had to be read with `readHidden`. */
  onRead(threadId: string, working: boolean, task?: BrowserTabTask): void;
}

interface SharedRead {
  readonly readers: Set<ThreadReader>;
  readonly controller: AbortController;
  reading: boolean;
  /** Someone joined after the current read was sent, which may miss what they want to know. */
  joinedLate?: boolean;
  cancelNext?: () => void;
}

const sharedReads = new WeakMap<TaskProgress, Map<string, SharedRead>>();

/** Reads a Thread now, and then again and again, once for everyone who watches it. */
function watchThread(taskProgress: TaskProgress, threadId: string, reader: ThreadReader): () => void {
  const reads = sharedReads.get(taskProgress) ?? new Map<string, SharedRead>();
  sharedReads.set(taskProgress, reads);
  const shared = reads.get(threadId) ?? { readers: new Set(), controller: new AbortController(), reading: false };
  reads.set(threadId, shared);
  const { readers, controller } = shared;
  const { signal } = controller;

  const read = async (): Promise<void> => {
    if (shared.reading) {
      shared.joinedLate = true;
      return;
    }
    shared.reading = true;
    // Everyone who joins in the same turn shares this read.
    await Promise.resolve();
    shared.joinedLate = false;
    const asked = [...readers];
    try {
      const thread = await taskProgress.readThreadMetadata(threadId);
      if (signal.aborted) return;
      const [first] = readers;
      const task = thread ? undefined : await first!.readHidden(threadId, signal);
      if (signal.aborted || (!thread && !task)) return;
      const working = thread ? isAtWork(thread) : Boolean(task?.runId);
      for (const each of asked) if (readers.has(each)) each.onRead(threadId, working, task);
    } catch {
      // After a failed read the last one stands.
    } finally {
      shared.reading = false;
      if (!signal.aborted) {
        if (shared.joinedLate) void read();
        else shared.cancelNext ??= scheduleDeferredWhenVisible(READ_AGAIN_MS, readAgain);
      }
    }
  };
  const readAgain = (): void => {
    shared.cancelNext = undefined;
    void read();
  };

  readers.add(reader);
  // Who joins later gets a fresh read too.
  void read();
  return () => {
    readers.delete(reader);
    if (readers.size) return;
    controller.abort();
    shared.cancelNext?.();
    reads.delete(threadId);
  };
}

/**
 * Whether the Agent of each Thread is at work now. The task lists hold neither older tasks nor
 * SubTasks, and report nothing about them: those are read, again and again while `visible`, and
 * count as at rest until then. The Server keeps the metadata of SubTasks to itself, so `readHidden`
 * finds out about the Threads that have none, and `onHiddenRead` gets what it found. Everyone who
 * watches the same Thread shares its reads.
 */
export function useWorkingThreads(
  threadIds: readonly string[],
  visible: boolean,
  readHidden: ThreadReader["readHidden"],
  onHiddenRead: (threadId: string, task: BrowserTabTask) => void,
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
  const hidden = useRef({ readHidden, onHiddenRead });
  hidden.current = { readHidden, onHiddenRead };
  useEffect(() => {
    const ids = unlisted.split(" ");
    // What was read of a Thread is out of date once a list has held it.
    setRead((last) =>
      Object.keys(last).every((id) => ids.includes(id))
        ? last
        : Object.fromEntries(Object.entries(last).filter(([id]) => ids.includes(id))),
    );
    if (!visible || !unlisted) return undefined;
    const reader: ThreadReader = {
      readHidden: (id, signal) => hidden.current.readHidden(id, signal),
      onRead: (id, working, task) => {
        setRead((last) => (last[id] === working ? last : { ...last, [id]: working }));
        if (task) hidden.current.onHiddenRead(id, task);
      },
    };
    const releases = ids.map((id) => watchThread(taskProgress, id, reader));
    return () => releases.forEach((release) => release());
  }, [taskProgress, unlisted, visible]);
  return (threadId) => listed[threadId] ?? read[threadId] ?? false;
}
