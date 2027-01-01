import { createContext, useContext } from "react";

/** What the "Needs you" list holds right now, for surfaces that show a Task outside that list. */
export interface NeedsYouTasks {
  readonly count: number;
  readonly taskIds: ReadonlySet<string>;
}

export const NO_NEEDS_YOU_TASKS: NeedsYouTasks = { count: 0, taskIds: new Set() };

export const NeedsYouTasksContext = createContext<NeedsYouTasks>(NO_NEEDS_YOU_TASKS);

export function useNeedsYouTasks(): NeedsYouTasks {
  return useContext(NeedsYouTasksContext);
}

/**
 * Splits `waiting` in two: a Task with a question or setup request in the list stays `waiting`,
 * one that merely stopped for the owner is `later` and is shown in grey.
 */
export function splitWaitingStatus<S extends string>(
  status: S,
  threadId: string | undefined,
  { taskIds }: NeedsYouTasks,
): S | "later" {
  return status === "waiting" && !(threadId && taskIds.has(threadId)) ? "later" : status;
}
