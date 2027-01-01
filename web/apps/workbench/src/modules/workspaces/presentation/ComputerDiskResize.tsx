import { useCallback } from "react";
import { useService } from "@dokod/infra/di";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IWorkspaceCatalog, type Computer } from "../contract";
import { canExpandDisk } from "../domain/disk";
import { effectiveDiskUsedBytes } from "../domain/metrics";
import { DiskResizeDialog, type WorkspaceDiskResize } from "./DiskResizeDialog";
import type { RunningThreads } from "./useRunningThreads";

/** The disk expansion a computer offers or is running; undefined when it has neither. */
export function useDiskResizeFor(): (computer: Computer) => WorkspaceDiskResize | undefined {
  const catalog = useService(IWorkspaceCatalog);
  const resize = usePaneSnapshot(catalog.store).activity.diskResize;
  return useCallback((computer) => {
    const pendingMib = resize.computerId === computer.computerId ? resize.pendingMib : 0;
    if (!pendingMib && !canExpandDisk(computer)) return undefined;
    return {
      pendingMib,
      busy: Boolean(resize.pendingMib),
      onOpen: () => catalog.openDiskResize(computer.computerId),
    };
  }, [resize, catalog]);
}

/** Confirms the open disk expansion, whichever computer it is for. */
export function ComputerDiskResizeDialog({ running }: { running: RunningThreads }) {
  const catalog = useService(IWorkspaceCatalog);
  const { activity, cardMetrics } = usePaneSnapshot(catalog.store);
  const resize = activity.diskResize;
  if (!resize.computerId || resize.pendingMib) return null;
  const metrics = cardMetrics[resize.computerId];
  return (
    <DiskResizeDialog
      key={resize.computerId}
      state={resize}
      usedBytes={metrics?.available ? effectiveDiskUsedBytes(metrics.observation) : undefined}
      runningCount={running.complete ? running.countByComputer.get(resize.computerId) ?? 0 : undefined}
      onClose={() => catalog.closeDiskResize()}
      onConfirm={(size) => void catalog.resizeDisk(size)}
    />
  );
}
