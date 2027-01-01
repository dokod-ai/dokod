import { useCallback, useRef, useSyncExternalStore } from "react";
import { snapshot, subscribe } from "valtio/vanilla";
import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import {
  projectConversationDirectorySlice,
  sameConversationDirectorySlice,
  type ConversationDirectorySlice,
  type DirectoryStoreShape,
  type TaskProgressStoreShape,
} from "../domain/conversationDirectoryProjection";

export function useConversationDirectorySlice(input: {
  readonly accountStore: DirectoryStoreShape;
  readonly taskProgressStore: TaskProgressStoreShape;
  readonly currentThreadId: string;
  readonly dialogueOnly: boolean;
  readonly referencedTaskThreadIds: ReadonlySet<string>;
}): ConversationDirectorySlice {
  const visible = usePaneVisibility();
  const inputRef = useRef({ ...input, visible });
  inputRef.current = { ...input, visible };

  const cacheRef = useRef<{
    accountStore: DirectoryStoreShape;
    taskProgressStore: TaskProgressStoreShape;
    dirSnap: DirectoryStoreShape | null;
    progressSnap: TaskProgressStoreShape | null;
    currentThreadId: string;
    dialogueOnly: boolean;
    referencedTaskThreadIds: ReadonlySet<string>;
    slice: ConversationDirectorySlice | null;
  }>({
    accountStore: input.accountStore,
    taskProgressStore: input.taskProgressStore,
    dirSnap: null,
    progressSnap: null,
    currentThreadId: input.currentThreadId,
    dialogueOnly: input.dialogueOnly,
    referencedTaskThreadIds: input.referencedTaskThreadIds,
    slice: null,
  });

  const computeSlice = useCallback((): ConversationDirectorySlice => {
    const cur = inputRef.current;
    const cache = cacheRef.current;
    const storeChanged =
      cache.accountStore !== cur.accountStore ||
      cache.taskProgressStore !== cur.taskProgressStore;
    if (!cur.visible && cache.slice && !storeChanged) {
      return cache.slice;
    }
    const dirSnap = snapshot(cur.accountStore);
    const progressSnap = snapshot(cur.taskProgressStore);
    if (
      cache.slice &&
      !storeChanged &&
      cache.dirSnap === dirSnap &&
      cache.progressSnap === progressSnap &&
      cache.currentThreadId === cur.currentThreadId &&
      cache.dialogueOnly === cur.dialogueOnly &&
      cache.referencedTaskThreadIds === cur.referencedTaskThreadIds
    ) {
      return cache.slice;
    }
    const nextSlice = projectConversationDirectorySlice({
      directory: dirSnap,
      taskProgress: progressSnap,
      currentThreadId: cur.currentThreadId,
      dialogueOnly: cur.dialogueOnly,
      referencedTaskThreadIds: cur.referencedTaskThreadIds,
    });
    cache.accountStore = cur.accountStore;
    cache.taskProgressStore = cur.taskProgressStore;
    cache.dirSnap = dirSnap;
    cache.progressSnap = progressSnap;
    cache.currentThreadId = cur.currentThreadId;
    cache.dialogueOnly = cur.dialogueOnly;
    cache.referencedTaskThreadIds = cur.referencedTaskThreadIds;
    if (cache.slice && sameConversationDirectorySlice(cache.slice, nextSlice)) {
      return cache.slice;
    }
    cache.slice = nextSlice;
    return nextSlice;
  }, []);

  const subscribeToStores = useCallback(
    (onStoreChange: () => void) => {
      if (!visible) return () => {};
      const handleChange = () => {
        const prev = cacheRef.current.slice;
        const next = computeSlice();
        if (next !== prev) {
          onStoreChange();
        }
      };
      const unsubDir = subscribe(input.accountStore, handleChange);
      const unsubProgress = subscribe(input.taskProgressStore, handleChange);
      return () => {
        unsubDir();
        unsubProgress();
      };
    },
    [computeSlice, input.accountStore, input.taskProgressStore, visible],
  );

  return useSyncExternalStore(subscribeToStores, computeSlice, computeSlice);
}
