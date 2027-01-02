import "./taskLiveWall.css";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../i18n";
import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import {
  IAgentWorkbench,
  compareActiveTaskOrder,
  stabilizeVisibleActiveTaskOrder,
  type Thread,
} from "../../agent/contract";
import {
  IWorkspaceCatalog,
  IWorkspaceLiveThreads,
  selectWorkingThreads,
  type Computer,
  type WorkspaceTab,
} from "../contract";
import { WorkspaceLiveWall } from "./WorkspaceLiveWall";
import {
  cloudComputers,
  computerName,
  computerTitle,
  IComputerDirectory,
  isCloudComputer,
} from "../../computer-directory/contract";

/** Live monitoring wall in the Home side drawer. */
export function TaskLiveWallPanel({
  onOpenThread,
  onOpenWorkspace,
}: {
  onOpenThread(threadId: string): void;
  onOpenWorkspace(workspace: Computer, tab?: WorkspaceTab): void;
}) {
  const { locale } = useDokodI18n();
  const catalog = useService(IWorkspaceCatalog);
  const paneVisible = usePaneVisibility();
  const state = useSnapshot(catalog.store);
  const liveThreads = useService(IWorkspaceLiveThreads);
  const workbench = useService(IAgentWorkbench);
  const workbenchState = useSnapshot(workbench.store);
  const progressState = useSnapshot(workbench.taskProgress.store);
  const view = useSnapshot(workbench.view.store);
  const directory = useService(IComputerDirectory);
  const directoryState = useSnapshot(directory.store);
  const cloud = useMemo(() => cloudComputers(directoryState), [directoryState]);

  useEffect(() => {
    void directory.load();
    liveThreads.ensureCounts();
  }, [directory, liveThreads]);

  useEffect(() => {
    if (!paneVisible) return;
    return workbench.taskProgress.retainWorkingSectionConsumer?.();
  }, [paneVisible, workbench.taskProgress]);

  const allThreads = useMemo(
    () => Object.values(workbenchState.threadsById) as readonly Thread[],
    [workbenchState.threadsById],
  );
  const activeSection = progressState.sections.active;
  const prevWorkingThreadsRef = useRef<Thread[]>([]);
  const workingThreads = useMemo(() => {
    const sorted = selectWorkingThreads(
      workbenchState.threadsById,
      activeSection,
      view.showRouterThreads,
    ).sort((left, right) =>
      compareActiveTaskOrder(left, right, { anchors: progressState.activeOrderAnchors }),
    );
    const stabilized = stabilizeVisibleActiveTaskOrder(
      prevWorkingThreadsRef.current.map((thread) => thread.id),
      sorted,
      (thread) => thread.id,
    );
    prevWorkingThreadsRef.current = stabilized;
    return stabilized;
  }, [
    progressState.activeOrderAnchors,
    activeSection,
    workbenchState.threadsById,
    view.showRouterThreads,
  ]);

  const computerNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const computer of cloud) {
      map.set(computer.computerId, computerName(computer.computerId, cloud));
    }
    return map;
  }, [cloud, locale]);

  const displayNameFor = useCallback(
    (workspace: Computer): string => {
      return isCloudComputer(workspace.kind)
        ? computerTitle(workspace, cloud)
        : workspace.name;
    },
    [cloud, locale],
  );

  const liveWall = (
    <WorkspaceLiveWall
      liveThreads={liveThreads}
      threads={workingThreads}
      allThreads={allThreads}
      loading={activeSection.loading}
      error={activeSection.error}
      workspaces={directoryState.directory.computers}
      cardMetrics={state.cardMetrics}
      computerNameById={computerNameById}
      displayNameFor={displayNameFor}
      onOpenThread={onOpenThread}
      onOpenWorkspace={onOpenWorkspace}
    />
  );

  return (
    <div className="dokod-surface-workspaces dokod-home-task-detail__live-body min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
      <div className="dokod-home-task-detail__live-inner">{liveWall}</div>
    </div>
  );
}
