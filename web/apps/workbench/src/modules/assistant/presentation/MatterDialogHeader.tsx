import type { Ref } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import type { Thread } from "@dokod/sdk";
import { DialogTitle } from "@dokod/ui-system/components/dialog";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import { useDokodI18n } from "../../../i18n";
import { computerDisplayName } from "../../../shared/chat/mentions";
import {
  computerTitle,
  IComputerDirectory,
  isCloudComputer,
  isLocalComputer,
} from "../../computer-directory/contract";
import { IAgentWorkbench } from "../../agent/contract";
import { IAssistantMatters } from "../contract";
import { resolveHomeTaskStatus } from "../domain/homeTaskStatus";
import { selectNewestTask } from "../domain/matterPeek";

export function MatterDialogHeader({
  selectedMatterId,
  actionsHostRef,
}: {
  readonly selectedMatterId: string;
  readonly actionsHostRef?: Ref<HTMLDivElement>;
}) {
  const { t } = useDokodI18n();
  const matters = useService(IAssistantMatters);
  const mattersState = useSnapshot(matters.store);
  const { threadsById } = useSnapshot(useService(IAgentWorkbench).store);
  const { computers: directoryComputers } = useSnapshot(useService(IComputerDirectory).store.directory);
  const matterSummary = matters.controller?.findSummary(selectedMatterId) ?? null;
  const matterDetail = mattersState.detailById[selectedMatterId] ?? null;
  const matter = matterDetail?.matter ?? matterSummary;
  const matterTitle = matter?.title || t("assistant.matters.untitled");

  const matterTasks: Thread[] = [];
  if (matter) {
    const seen = new Set<string>();
    for (const taskId of matter.taskThreadIds) {
      const thread = (threadsById[taskId] ??
        matterDetail?.tasks.find((task) => task.id === taskId) ??
        matter.previewTasks.find((task) => task.id === taskId)) as Thread | undefined;
      if (thread && !seen.has(thread.id)) {
        seen.add(thread.id);
        matterTasks.push(thread);
      }
    }
    for (const task of matterDetail?.tasks ?? []) {
      if (!seen.has(task.id)) {
        seen.add(task.id);
        matterTasks.push(task as Thread);
      }
    }
  }

  const runningTasks = matterTasks.filter((task) => resolveHomeTaskStatus(task) === "running");
  const isMatterRunning = Boolean(matter?.hasRunningTask) || runningTasks.length > 0;
  const activeRunningTask = selectNewestTask(runningTasks);
  let runningEnv: { readonly location: "local" | "cloud"; readonly label: string } | undefined;
  if (isMatterRunning && activeRunningTask?.workspaceComputerId) {
    const computer = directoryComputers.find(
      (item) => item.computerId === activeRunningTask.workspaceComputerId,
    );
    if (computer) {
      if (isLocalComputer(computer.kind)) {
        const label =
          computerDisplayName(computer.name.trim()) ||
          t("assistant.tasksRail.environment.localComputer");
        runningEnv = { location: "local", label };
      } else if (isCloudComputer(computer.kind)) {
        const cloudComputers = directoryComputers.filter((item) => isCloudComputer(item.kind));
        const label = computerDisplayName(computerTitle(computer, cloudComputers));
        if (label) runningEnv = { location: "cloud", label };
      }
    }
  }

  return (
    <div className="dokod-matter-focus-topbar">
      <div className="dokod-matter-focus-topbar__heading">
        <DialogTitle className="dokod-matter-focus-topbar__title" title={matterTitle}>
          {matterTitle}
        </DialogTitle>
        {runningEnv ? (
          <span className="dokod-matter-focus-topbar__env" title={runningEnv.label}>
            {runningEnv.location === "local" ? (
              <LocalRuntimeLinedIcon
                aria-hidden
                size={12}
                className="dokod-matter-focus-topbar__env-icon"
              />
            ) : (
              <CloudRuntimeLinedIcon
                aria-hidden
                size={12}
                className="dokod-matter-focus-topbar__env-icon"
              />
            )}
            <span className="dokod-matter-focus-topbar__env-label">{runningEnv.label}</span>
          </span>
        ) : null}
      </div>
      <div ref={actionsHostRef} className="contents" />
    </div>
  );
}
