import { useEffect, useRef, useState } from "react";
import type { ThreadService } from "../../agent/contract";
import { useVisibleDerivedStoreFields } from "../../../shared/useVisibleSnapshot";
import { SyncIndicatorTimingController } from "../domain/syncIndicatorTiming";

const CATCH_UP_FIELDS = ["catchUp"] as const;

/** The selected conversation's catch-up, with the same anti-flash timing as the first load. */
export function useAssistantCatchUp(
  thread: Pick<ThreadService, "store"> | null,
  visible: boolean,
): { readonly syncing: boolean; readonly failed: boolean } {
  const store = thread?.store ?? null;
  const catchUp = useVisibleDerivedStoreFields(store, CATCH_UP_FIELDS, visible, () => store?.catchUp, undefined);
  const [syncing, setSyncing] = useState(false);
  const timing = useRef<SyncIndicatorTimingController | null>(null);
  useEffect(() => {
    const controller = new SyncIndicatorTimingController(setSyncing);
    timing.current = controller;
    return () => {
      controller.resetImmediate();
      timing.current = null;
    };
  }, [store]);
  useEffect(() => {
    if (catchUp === "syncing") timing.current?.beginSync();
    else if (catchUp === "failed") timing.current?.resetImmediate();
    else timing.current?.endSync();
  }, [catchUp, store]);
  const failed = catchUp === "failed";
  return { syncing: syncing && !failed, failed };
}
