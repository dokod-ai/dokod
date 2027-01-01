import { Suspense, useCallback, useState, type ComponentProps } from "react";
import { InstantiationContext, useService, type IInstantiationService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { IAgentWorkbench } from "../../agent/contract";
import { IWorkspaceLiveThreads } from "../../workspaces/contract";
import type { WorkbenchTaskDetailDrawers as WorkbenchTaskDetailDrawersImpl } from "./WorkbenchTaskDetailDrawers";

const workbenchTaskDetailDrawers = preloadableLazy(() =>
  import("./WorkbenchTaskDetailDrawers").then(({ WorkbenchTaskDetailDrawers }) => ({
    default: WorkbenchTaskDetailDrawers,
  })),
  "taskDetailDrawer",
);
/** Rejects when the load fails, so the idle queue can try again. */
export const loadTaskDetailDrawers = workbenchTaskDetailDrawers.preload;
export function preloadTaskDetailDrawers() {
  void workbenchTaskDetailDrawers.preload().catch(() => undefined);
}
const LazyWorkbenchTaskDetailDrawers = workbenchTaskDetailDrawers.Component;

/** Loads the shared Task Detail / Live Overview drawers on first open and keeps them mounted for close animations. */
export function WorkbenchTaskDetailDrawersGate(
  { getAssistantScope, ...props }: ComponentProps<typeof WorkbenchTaskDetailDrawersImpl> & {
    getAssistantScope(): IInstantiationService;
  },
) {
  const workbench = useService(IAgentWorkbench);
  const liveThreads = useService(IWorkspaceLiveThreads);
  const { taskDrawerThreadId } = useSnapshot(workbench.store);
  const { open: liveOverviewOpen } = useSnapshot(liveThreads.store);
  const hasActive = Boolean(taskDrawerThreadId || liveOverviewOpen);
  const [mounted, setMounted] = useState(hasActive);
  if (hasActive && !mounted) {
    setMounted(true);
  }

  const handleDismiss = useCallback(() => {
    workbench.closeTaskDrawer();
    if (liveThreads.store.open) liveThreads.closeWall();
  }, [liveThreads, workbench]);

  if (!mounted && !hasActive) return null;
  return (
    <InstantiationContext instantiationService={getAssistantScope()}>
      <OverlayErrorBoundary
        open={hasActive}
        resetKey={`${taskDrawerThreadId ?? ""}:${liveOverviewOpen ? "live" : ""}`}
        onDismiss={handleDismiss}
      >
        <Suspense fallback={null}>
          <LazyWorkbenchTaskDetailDrawers {...props} />
        </Suspense>
      </OverlayErrorBoundary>
    </InstantiationContext>
  );
}
