import { useCallback, useRef, useSyncExternalStore } from "react";
import { snapshot } from "valtio/vanilla";
import { useService } from "@dokod/infra/di";
import { subscribeStoreFields } from "../../../shared/valtioFieldSubscribe";
import { IAgentWorkbench } from "../../agent/contract";
import { IAssistantMatters } from "../contract";
import { matterShownTitle } from "../domain/matterPeek";

const MATTER_FIELDS = ["active", "recent", "archived", "detailById"] as const;
const THREAD_FIELDS = ["threadsById"] as const;

function sameTitles(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  return a.size === b.size && [...b].every(([id, title]) => a.get(id) === title);
}

/**
 * The title each listed Matter is shown under, as its row has it. Only what is already loaded is read. The map
 * stays the same object until a title changes, and while `active` is false.
 */
export function useMatterTitles(active: boolean): ReadonlyMap<string, string> {
  const matters = useService(IAssistantMatters).store;
  const workbench = useService(IAgentWorkbench).store;
  const lastRef = useRef<{ readonly from: readonly unknown[]; readonly titles: ReadonlyMap<string, string> } | null>(
    null,
  );
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!active) return () => {};
      const releases = [
        subscribeStoreFields(matters, MATTER_FIELDS, listener),
        subscribeStoreFields(workbench, THREAD_FIELDS, listener),
      ];
      return () => releases.forEach((release) => release());
    },
    [active, matters, workbench],
  );
  const read = useCallback(() => {
    const last = lastRef.current;
    if (last && !active) return last.titles;
    const lists = snapshot(matters);
    const { threadsById } = snapshot(workbench);
    const from = [lists.active, lists.recent, lists.archived, lists.detailById, threadsById];
    if (last && from.every((value, index) => value === last.from[index])) return last.titles;
    const titles = new Map<string, string>();
    for (const matter of [...lists.active, ...lists.recent, ...lists.archived]) {
      titles.set(matter.id, matterShownTitle(matter, { threadsById, detailById: lists.detailById }));
    }
    lastRef.current = { from, titles: last && sameTitles(last.titles, titles) ? last.titles : titles };
    return lastRef.current.titles;
  }, [active, matters, workbench]);
  return useSyncExternalStore(subscribe, read, read);
}
