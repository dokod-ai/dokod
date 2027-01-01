import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useService } from "@dokod/infra/di";
import { agentWorkStore } from "../../browser/application/agentWorkStore";
import { type DesktopBrowserTabSummary, ICloudBrowser } from "../../browser/contract";
import { IAgentWorkbench } from "../contract";
import { isAtWork, type ListedThreads } from "../domain/listedThreads";
import { useListedThreads } from "./useListedThreads";
import { useWorkingThreads } from "./useWorkingThreads";

const NONE: ReadonlySet<string> = new Set();

function subscribeForeground(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

function useForeground(): boolean {
  return useSyncExternalStore(
    subscribeForeground,
    () => document.visibilityState === "visible",
    () => true,
  );
}

/**
 * Finds out which of the Threads that hold tabs of the browser are at work, for the number and the
 * list of the browser button. Mount it once. The task lists answer for the Threads they hold; the
 * others are read as the tab strip reads them, so nothing is read without such a tab, nor while
 * the page is in the background. A Thread that is read as at rest is not read again, until a list
 * holds it or the tabs change.
 */
export default function BrowserWorkTracker({ agentTabs }: { agentTabs: readonly DesktopBrowserTabSummary[] }) {
  const { taskProgress } = useService(IAgentWorkbench);
  const browser = useService(ICloudBrowser);
  const foreground = useForeground();
  const tabsRef = useRef(agentTabs);
  tabsRef.current = agentTabs;
  const ids = useMemo(() => [...new Set(agentTabs.map((tab) => tab.threadId!))], [agentTabs]);
  const key = ids.join(" ");
  const listed = useListedThreads(
    useCallback(({ byId }: ListedThreads) => key.split(" ").filter((id) => id && byId.has(id)), [key]),
    foreground,
  );

  const [ended, setEnded] = useState(NONE);
  const end = (threadId: string) => setEnded((last) => (last.has(threadId) ? last : new Set(last).add(threadId)));
  useEffect(() => setEnded((last) => (last.size ? NONE : last)), [key, foreground]);

  const threadAtWork = useWorkingThreads(
    ids.filter((id) => listed.includes(id) || !ended.has(id)),
    foreground,
    async (threadId, signal) => {
      const tab = tabsRef.current.find((item) => item.threadId === threadId);
      if (!tab) return false;
      const { runId } = await browser.readTabTask(tab, signal);
      if (!runId && !signal.aborted) end(threadId);
      return Boolean(runId);
    },
  );
  // Reads of Threads that the lists do not hold leave their metadata at hand.
  useEffect(() => {
    for (const id of ids) {
      if (listed.includes(id)) continue;
      const thread = taskProgress.peekThreadMetadata(id);
      if (thread && !isAtWork(thread)) end(id);
    }
  });

  const working = ids.filter(threadAtWork).join(" ");
  useEffect(() => {
    agentWorkStore.threadIds = working ? working.split(" ") : [];
  }, [working]);
  useEffect(
    () => () => {
      agentWorkStore.threadIds = [];
    },
    [],
  );
  return null;
}
