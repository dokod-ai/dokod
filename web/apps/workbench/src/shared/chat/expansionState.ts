import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

const MAX_TRACKED_THREADS = 64;
const MAX_KEYS_PER_THREAD = 500;

const threadExpandedKeys = new Map<string, Set<string>>();

function getThreadSet(threadId: string, create: boolean): Set<string> | undefined {
  if (!threadId) return undefined;
  let set = threadExpandedKeys.get(threadId);
  if (set) {
    // Refresh insertion order for simple LRU eviction.
    threadExpandedKeys.delete(threadId);
    threadExpandedKeys.set(threadId, set);
    return set;
  }
  if (!create) return undefined;
  set = new Set<string>();
  threadExpandedKeys.set(threadId, set);
  while (threadExpandedKeys.size > MAX_TRACKED_THREADS) {
    const oldest = threadExpandedKeys.keys().next().value;
    if (oldest === undefined) break;
    threadExpandedKeys.delete(oldest);
  }
  return set;
}

export interface ChatExpansionStore {
  readonly threadId: string;
  isExpanded(key: string): boolean;
  setExpanded(key: string, expanded: boolean): void;
}

export const ChatExpansionContext = createContext<ChatExpansionStore | null>(null);

export const ChatMessageScopeContext = createContext<string>("");

export function useCreateChatExpansionStore(threadId: string): ChatExpansionStore {
  return useMemo<ChatExpansionStore>(
    () => ({
      threadId,
      isExpanded: (key: string) => Boolean(key && getThreadSet(threadId, false)?.has(key)),
      setExpanded: (key: string, expanded: boolean) => {
        if (!threadId || !key) return;
        const set = getThreadSet(threadId, expanded);
        if (!set) return;
        if (expanded) {
          if (set.size >= MAX_KEYS_PER_THREAD && !set.has(key)) {
            const oldest = set.values().next().value;
            if (oldest !== undefined) set.delete(oldest);
          }
          set.add(key);
        } else {
          set.delete(key);
        }
      },
    }),
    [threadId],
  );
}

/**
 * Thread-scoped expansion state that survives virtualized row unmount/remount
 * without triggering re-renders on sibling rows.
 */
export function useChatExpandedState(
  key: string,
): readonly [boolean, (next: boolean | ((prev: boolean) => boolean)) => void] {
  const store = useContext(ChatExpansionContext);
  const storeRef = useRef(store);
  storeRef.current = store;
  const keyRef = useRef(key);
  keyRef.current = key;
  const [open, setOpenState] = useState<boolean>(() =>
    store && key ? store.isExpanded(key) : false,
  );

  useEffect(() => {
    setOpenState(store && key ? store.isExpanded(key) : false);
  }, [store, key]);

  const setOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setOpenState((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        const currentStore = storeRef.current;
        const currentKey = keyRef.current;
        if (currentStore && currentKey) {
          currentStore.setExpanded(currentKey, resolved);
        }
        return resolved;
      });
    },
    [],
  );

  return [open, setOpen] as const;
}
