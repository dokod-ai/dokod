import { useCallback, useRef, useSyncExternalStore } from "react";
import { dequal } from "dequal";
import { useService } from "@dokod/infra/di";
import { IAgentWorkbench } from "../contract";
import { readListedThreads, subscribeListedThreads, type ListedThreads } from "../domain/listedThreads";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

/** Keeps the previous object, or its unchanged fields, so memoized children see the same props. */
function keepEqual<R>(previous: R, next: R): R {
  if (dequal(previous, next)) return previous;
  if (!isRecord(previous) || !isRecord(next)) return next;
  return Object.fromEntries(
    Object.entries(next).map(([key, value]) => [key, dequal(previous[key], value) ? previous[key] : value]),
  ) as R;
}

/**
 * Computes a value from the task lists and renders only when that value changes.
 * `select` must keep its identity while its inputs are the same. A hidden page keeps the lists it last saw.
 */
export function useListedThreads<R>(select: (listed: ListedThreads) => R, visible: boolean): R {
  const workbench = useService(IAgentWorkbench);
  const last = useRef<{ readonly listed: ListedThreads; readonly select: typeof select; readonly value: R } | null>(null);
  const subscribeVisible = useCallback(
    (onChange: () => void) => (visible ? subscribeListedThreads(workbench, onChange) : () => {}),
    [visible, workbench],
  );
  const read = (): R => {
    const previous = last.current;
    const listed = visible || !previous ? readListedThreads(workbench) : previous.listed;
    if (previous?.listed === listed && previous.select === select) return previous.value;
    const next = select(listed);
    const value = previous ? keepEqual(previous.value, next) : next;
    last.current = { listed, select, value };
    return value;
  };
  return useSyncExternalStore(subscribeVisible, read, read);
}
