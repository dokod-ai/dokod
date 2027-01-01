import { useInsertionEffect, useMemo, useRef, type DependencyList, type RefObject } from "react";

type Callback = (...args: never[]) => unknown;

/**
 * `useCallback` for components that stay mounted, without keeping old renders alive.
 *
 * All closures of one render share a single scope. When two `useCallback`s with
 * different deps change on different renders, each new one captures a scope that
 * still holds the other's previous closure, so old renders (snapshots, message
 * arrays) form a chain that is only released on unmount. Here the returned
 * function holds no render scope: it forwards to the last committed callback.
 *
 * Identity changes exactly when `deps` change, as with `useCallback`. `deps` must
 * list every reactive value the callback reads.
 */
export function useDetachedCallback<T extends Callback>(callback: T, deps: DependencyList): T {
  const committed = useRef(callback);
  const forwarder = useMemo(() => createForwarder(committed, callback), deps);
  useInsertionEffect(() => {
    committed.current = callback;
    forwarder.uncommitted = null;
  });
  return forwarder.call;
}

// Module-level so that `call` captures only these arguments, not a component scope.
function createForwarder<T extends Callback>(committed: RefObject<T>, callback: T) {
  const forwarder = {
    // Lets the render that changed `deps` call its own callback before it commits.
    uncommitted: callback as T | null,
    call: ((...args) => (forwarder.uncommitted ?? committed.current)(...args)) as T,
  };
  return forwarder;
}
