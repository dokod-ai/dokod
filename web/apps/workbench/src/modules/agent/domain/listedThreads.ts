import { snapshot, subscribe, type Snapshot } from "valtio/vanilla";
import type { AgentWorkbenchService, TaskProgressState } from "../contract";
import type { Thread } from "./models";

export type TaskProgressSections = Snapshot<TaskProgressState>["sections"];

/** Every Thread of the directory, with the task lists over it. */
export interface ListedThreads {
  readonly byId: ReadonlyMap<string, Thread>;
  readonly sections: TaskProgressSections;
  readonly counts: TaskProgressState["counts"];
}

type ThreadsById = AgentWorkbenchService["store"]["threadsById"];
type ListedThreadsSource = Pick<AgentWorkbenchService, "store"> & {
  readonly taskProgress: Pick<AgentWorkbenchService["taskProgress"], "store">;
};

/** The Threads of one list, in its order. */
export function listThreads(ids: readonly string[], threadsById: ThreadsById): Thread[] {
  return ids.flatMap((id) => threadsById[id] ?? []);
}

const lastRead = new WeakMap<object, { readonly threadsById: ThreadsById; readonly listed: ListedThreads }>();

/** Returns the same object until a Thread or a list changes. */
export function readListedThreads(source: ListedThreadsSource): ListedThreads {
  const { threadsById } = snapshot(source.store) as { threadsById: ThreadsById };
  const { sections, counts } = snapshot(source.taskProgress.store);
  const last = lastRead.get(source.store);
  const sameThreads = last?.threadsById === threadsById;
  if (sameThreads && last.listed.sections === sections && last.listed.counts === counts) return last.listed;
  const byId = sameThreads ? last.listed.byId : new Map(Object.entries(threadsById));
  const listed = { byId, sections, counts };
  lastRead.set(source.store, { threadsById, listed });
  return listed;
}

export function subscribeListedThreads(source: ListedThreadsSource, listener: () => void): () => void {
  const releases = [subscribe(source.store, listener), subscribe(source.taskProgress.store, listener)];
  return () => releases.forEach((release) => release());
}

/** Whether the Agent of a Thread has something to do now. */
export function isAtWork({ currentRunState }: Pick<Thread, "currentRunState">): boolean {
  return ["pending", "running", "cancel_requested"].includes(currentRunState ?? "");
}

/** The Threads whose Agent has nothing to do now. */
export function listIdleThreadIds({ byId }: ListedThreads): readonly string[] {
  return [...byId.values()]
    .filter((thread) => !isAtWork(thread))
    .map(({ id }) => id);
}
