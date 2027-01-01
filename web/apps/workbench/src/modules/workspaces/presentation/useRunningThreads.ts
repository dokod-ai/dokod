import { useMemo } from "react";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import type { AgentWorkbenchService } from "../../agent/contract";
import { selectWorkingThreads } from "../contract";

export interface RunningThreads {
  readonly countByComputer: ReadonlyMap<string, number>;
  /** Every running thread is loaded, so a missing count means none. */
  readonly complete: boolean;
}

/** Running threads per computer, from the progress lists already loaded. */
export function useRunningThreads(workbench: AgentWorkbenchService): RunningThreads {
  const { threadsById } = usePaneSnapshot(workbench.store);
  const { active } = usePaneSnapshot(workbench.taskProgress.store).sections;
  const { showRouterThreads } = usePaneSnapshot(workbench.view.store);
  return useMemo(() => {
    const countByComputer = new Map<string, number>();
    for (const thread of selectWorkingThreads(threadsById, active, showRouterThreads)) {
      if (!thread.workspaceComputerId) continue;
      countByComputer.set(thread.workspaceComputerId, (countByComputer.get(thread.workspaceComputerId) ?? 0) + 1);
    }
    return { countByComputer, complete: active.loaded && !active.error && !active.cursor };
  }, [active, threadsById, showRouterThreads]);
}
