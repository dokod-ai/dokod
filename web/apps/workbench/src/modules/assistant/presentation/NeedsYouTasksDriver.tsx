import { useLayoutEffect, useRef } from "react";
import { dequal } from "dequal";
import { NO_NEEDS_YOU_TASKS, type NeedsYouTasks } from "../../../shared/needsYouTasks";
import { useNeedsYouItems } from "./useNeedsYouItems";

/** Publishes the "Needs you" list to `NeedsYouTasksContext`, whose consumers sit outside the assistant scope. */
export function NeedsYouTasksDriver({ onChange }: { readonly onChange: (next: NeedsYouTasks) => void }) {
  const items = useNeedsYouItems({ visible: true });
  const last = useRef(NO_NEEDS_YOU_TASKS);
  useLayoutEffect(() => {
    const next = {
      count: items.length,
      taskIds: new Set(items.flatMap((item) => item.taskThreadId || [])),
    };
    if (dequal(last.current, next)) return;
    last.current = next;
    onChange(next);
  }, [items, onChange]);
  useLayoutEffect(() => () => {
    last.current = NO_NEEDS_YOU_TASKS;
    onChange(NO_NEEDS_YOU_TASKS);
  }, [onChange]);
  return null;
}
