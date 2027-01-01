import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useSnapshot } from "valtio";
import { proxy, snapshot, type Snapshot } from "valtio/vanilla";
import { subscribeStoreFields } from "./valtioFieldSubscribe";

const PaneVisibilityContext = createContext(true);
const PaneSurfaceContext = createContext<string | undefined>(undefined);

/**
 * Provides keep-alive visibility state (and optional canonical surface identity) to nested pane components.
 * When `visible` is false, `usePaneSnapshot` detaches Valtio subscriptions
 * from real stores and returns the last live immutable snapshot until visible
 * flips back to true (instant resync, zero cloning, zero remount).
 */
export function PaneVisibilityProvider({
  visible,
  surface,
  children,
}: {
  readonly visible: boolean;
  readonly surface?: string;
  readonly children: ReactNode;
}) {
  const tree = createElement(PaneVisibilityContext.Provider, { value: visible }, children);
  return surface === undefined ? tree : createElement(PaneSurfaceContext.Provider, { value: surface }, tree);
}

export function usePaneVisibility(): boolean {
  return useContext(PaneVisibilityContext);
}

export function usePaneSurface(): string | undefined {
  return useContext(PaneSurfaceContext);
}

/**
 * Drop-in replacement for Valtio `useSnapshot(store)` that freezes store
 * subscriptions while `visible` is false. Preserves full property-level
 * tracking while `visible` is true and resyncs immediately when re-shown.
 */
export function useVisibleSnapshot<T extends object>(
  store: T,
  visible: boolean,
): Snapshot<T> {
  const lastLiveRef = useRef<Snapshot<T> | null>(null);
  const lastStoreRef = useRef<T | null>(null);
  const inertRef = useRef<{ readonly __inert: true } | null>(null);
  if (!inertRef.current) {
    inertRef.current = proxy({ __inert: true as const });
  }
  const snap = useSnapshot(visible ? store : (inertRef.current as unknown as T));
  if (visible) {
    lastStoreRef.current = store;
    lastLiveRef.current = snap;
    return snap;
  }
  if (!lastLiveRef.current || lastStoreRef.current !== store) {
    lastStoreRef.current = store;
    lastLiveRef.current = snapshot(store);
  }
  return lastLiveRef.current;
}

/** Visibility-aware `useSnapshot` driven by the nearest `PaneVisibilityProvider`. */
export function usePaneSnapshot<T extends object>(store: T): Snapshot<T> {
  const visible = useContext(PaneVisibilityContext);
  return useVisibleSnapshot(store, visible);
}

/**
 * Visibility-gated `useSyncExternalStore` over selected top-level Valtio store
 * fields. Returns `hiddenValue` with zero subscriptions while `visible` is
 * false, and synchronously derives the live value on the very first render
 * when `visible` flips back to true (preventing a one-frame stale flash while
 * waiting for `useEffect`).
 */
export function useVisibleDerivedStoreFields<
  T extends object,
  const K extends keyof T,
  R,
>(
  store: T | null,
  fields: readonly K[],
  visible: boolean,
  derive: () => R,
  hiddenValue: R,
): R {
  const deriveRef = useRef(derive);
  deriveRef.current = derive;
  const cacheRef = useRef<{
    store: T | null;
    visible: boolean;
    dirty: boolean;
    value: R;
  }>({
    store: null,
    visible: false,
    dirty: true,
    value: hiddenValue,
  });

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!visible || !store) return () => {};
      const unsub = subscribeStoreFields(store, fields, () => {
        cacheRef.current.dirty = true;
        onStoreChange();
      });
      const next = deriveRef.current();
      if (!Object.is(cacheRef.current.value, next)) {
        cacheRef.current = { store, visible: true, dirty: false, value: next };
        onStoreChange();
      }
      return () => {
        cacheRef.current.dirty = true;
        unsub();
      };
    },
    [fields, store, visible],
  );

  const getSnapshot = useCallback((): R => {
    if (!visible || !store) {
      cacheRef.current = { store, visible: false, dirty: true, value: hiddenValue };
      return hiddenValue;
    }
    const cache = cacheRef.current;
    if (!cache.dirty && cache.visible && cache.store === store) {
      return cache.value;
    }
    const next = deriveRef.current();
    cacheRef.current = { store, visible: true, dirty: false, value: next };
    return next;
  }, [hiddenValue, store, visible]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Like `useVisibleDerivedStoreFields`, but a hidden reader keeps the last live
 * value, the way `useVisibleSnapshot` does, so leaving a page and coming back
 * does not reset what it shows.
 */
export function useRetainedStoreFields<
  T extends object,
  const K extends keyof T,
  R,
>(store: T, fields: readonly K[], visible: boolean, derive: () => R): R {
  const lastRef = useRef<{ readonly store: T; readonly value: R } | null>(null);
  if (lastRef.current?.store !== store) lastRef.current = { store, value: derive() };
  const value = useVisibleDerivedStoreFields(store, fields, visible, derive, lastRef.current.value);
  if (!Object.is(lastRef.current.value, value)) lastRef.current = { store, value };
  return value;
}
