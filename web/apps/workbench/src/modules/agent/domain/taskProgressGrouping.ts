import type { Thread } from "./models";
import { compareProgress } from "./threadProgress";

/**
 * Places one updated Thread in a list of ids sorted by `compareProgress`,
 * touching the array only when the membership or the order changes.
 */
export function placeInSortedList(
  ids: string[],
  thread: Thread,
  shouldInclude: boolean,
  threadOf: (id: string) => Thread,
): void {
  const precedes = (id: string) => compareProgress(thread, threadOf(id)) < 0;
  const index = ids.indexOf(thread.id);
  if (index >= 0) {
    const inPlace = shouldInclude &&
      (index === 0 || !precedes(ids[index - 1]!)) &&
      (index === ids.length - 1 || precedes(ids[index + 1]!));
    if (inPlace) return;
    ids.splice(index, 1);
  }
  if (!shouldInclude) return;
  const next = ids.findIndex((id) => precedes(id));
  ids.splice(next < 0 ? ids.length : next, 0, thread.id);
}

/** Removes one id, leaving a list without it untouched. */
export function removeFromList(ids: string[], id: string): boolean {
  const index = ids.indexOf(id);
  if (index < 0) return false;
  ids.splice(index, 1);
  return true;
}
