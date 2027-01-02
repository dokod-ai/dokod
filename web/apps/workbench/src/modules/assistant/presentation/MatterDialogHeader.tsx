import type { Ref } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import type { Thread } from "@dokod/sdk";
import { DialogTitle } from "@dokod/ui-system/components/dialog";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { Layers2LinedIcon } from "@dokod/ui-system/icons";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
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
import { matterShownTitle } from "../domain/matterPeek";

const MAX_VISIBLE_ENVS = 2;

function taskActivityMs(task: Thread): number {
  return Date.parse(task.progress?.lastActivityAt || task.createdAt) || 0;
}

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
  const matterTitle =
    (matter && matterShownTitle(matter, { threadsById, detailById: mattersState.detailById })) ||
    t("assistant.matters.untitled");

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
  const envSourceTasks = runningTasks.length > 0 ? runningTasks : matterTasks;
  const sortedEnvTasks = [...envSourceTasks].sort((a, b) => taskActivityMs(b) - taskActivityMs(a));
  const cloudComputers = directoryComputers.filter((item) => isCloudComputer(item.kind));
  const envs: Array<{
    readonly computerId: string;
    readonly location: "local" | "cloud";
    readonly label: string;
  }> = [];
  const seenComputerIds = new Set<string>();
  for (const task of sortedEnvTasks) {
    const computerId = task.workspaceComputerId;
    if (!computerId || seenComputerIds.has(computerId)) continue;
    const computer = directoryComputers.find((item) => item.computerId === computerId);
    if (!computer) continue;
    if (isLocalComputer(computer.kind)) {
      const label =
        computerDisplayName(computer.name.trim()) ||
        t("assistant.tasksRail.environment.localComputer");
      seenComputerIds.add(computerId);
      envs.push({ computerId, location: "local", label });
    } else if (isCloudComputer(computer.kind)) {
      const label = computerDisplayName(computerTitle(computer, cloudComputers));
      if (label) {
        seenComputerIds.add(computerId);
        envs.push({ computerId, location: "cloud", label });
      }
    }
  }
  const visibleEnvs = envs.slice(0, MAX_VISIBLE_ENVS);
  const overflowEnvs = envs.slice(MAX_VISIBLE_ENVS);

  return (
    <div className="dokod-matter-focus-topbar">
      <div className="dokod-matter-focus-topbar__heading">
        <Layers2LinedIcon aria-hidden size={16} className="dokod-matter-focus-topbar__icon" />
        <OverflowTooltip label={matterTitle}>
          <DialogTitle className="dokod-matter-focus-topbar__title">
            {matterTitle}
          </DialogTitle>
        </OverflowTooltip>
        {visibleEnvs.map((env) => (
          <OverflowTooltip
            key={env.computerId}
            label={env.label}
            targetSelector=".dokod-matter-focus-topbar__env-label"
          >
            <span className="dokod-matter-focus-topbar__env">
              {env.location === "local" ? (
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
              <span className="dokod-matter-focus-topbar__env-label">{env.label}</span>
            </span>
          </OverflowTooltip>
        ))}
        {overflowEnvs.length > 0 ? (
          <QuickTooltip
            label={
              <span className="flex flex-col gap-0.5">
                {overflowEnvs.map((env) => (
                  <span key={env.computerId}>{env.label}</span>
                ))}
              </span>
            }
            disableHoverableContent
            contentClassName="pointer-events-none"
          >
            <span className="dokod-matter-focus-topbar__env shrink-0 tabular-nums">
              +{overflowEnvs.length}
            </span>
          </QuickTooltip>
        ) : null}
      </div>
      <div ref={actionsHostRef} className="contents" />
    </div>
  );
}
