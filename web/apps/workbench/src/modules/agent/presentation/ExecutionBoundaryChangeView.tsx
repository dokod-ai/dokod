import { CloudRuntimeLinedIcon, LocalRuntimeLinedIcon } from "@dokod/ui-system/icons/runtime-location-icons";
import type { DokodTranslateFn } from "../../../i18n";
import { AgentAvatar } from "../../../shared/chat/ChatLayout";
import { formatVersionedModelLabel } from "../../../shared/chat/compactModelLabel";
import { ModelLabel } from "../../../shared/chat/ModelLabel";
import type { ExecutionBoundaryChange } from "../../../shared/chat/ConversationMessages";
import { agentDisplayName } from "../../agent-management/contract";
import { computerTitle, isLocalComputer } from "../../computer-directory/contract";

type AgentCatalog = Parameters<typeof agentDisplayName>[2];
type WorkspaceDirectoryItem = {
  readonly computerId: string;
  readonly name?: string;
  readonly kind: string;
};
type WorkspaceDirectory = readonly WorkspaceDirectoryItem[];

export function resolveExecutionBoundaryLabelKey(
  change: Pick<ExecutionBoundaryChange, "agentChanged" | "modelChanged" | "computerChanged" | "workspaceChanged">,
): string {
  if (change.computerChanged || change.workspaceChanged) {
    return "common.threadSettings.execution.environmentChanged";
  }
  if (change.agentChanged) {
    return "common.threadSettings.execution.agentChanged";
  }
  return "common.threadSettings.execution.modelChanged";
}

export function resolveExecutionSwitchReasonKey(switchReason?: string): string | null {
  switch (switchReason) {
    case "usage_limit_backup":
      return "common.threadSettings.execution.switchReasonUsageLimitBackup";
    case "sign_in_backup":
      return "common.threadSettings.execution.switchReasonSignInBackup";
    case "machine_minutes_backup":
      return "common.threadSettings.execution.switchReasonMachineMinutesBackup";
    case "computer_offline_backup":
      return "common.threadSettings.execution.switchReasonComputerOfflineBackup";
    case "agent_missing_backup":
      return "common.threadSettings.execution.switchReasonAgentMissingBackup";
    case "primary_restored":
      return "common.threadSettings.execution.switchReasonPrimaryRestored";
    case "usage_limit_restored":
      return "common.threadSettings.execution.switchReasonUsageLimitRestored";
    case "manual":
      return "common.threadSettings.execution.switchReasonManual";
    default:
      return null;
  }
}

/** Names the Agent and model a Run uses, in one line of text. */
export function runTargetName(
  run: Pick<ExecutionBoundaryChange["nextRun"], "agentKey" | "model" | "reportedModel">,
  agentCatalog: AgentCatalog,
): string {
  return [
    run.agentKey && agentDisplayName(run.agentKey, undefined, agentCatalog),
    run.model && formatVersionedModelLabel(run.model, run.model, run.reportedModel),
  ].filter(Boolean).join(" ");
}

export function ExecutionBoundaryChangeView({
  change,
  agentCatalog,
  workspaceDirectory,
  t,
}: {
  readonly change: ExecutionBoundaryChange;
  readonly agentCatalog: AgentCatalog;
  readonly workspaceDirectory: WorkspaceDirectory;
  readonly t: DokodTranslateFn;
}) {
  const { nextRun, agentChanged, modelChanged, computerChanged, workspaceChanged, resumedOnBackup } = change;
  const computer = workspaceDirectory.find((item) => item.computerId === nextRun.agentComputerId);
  const workspace = workspaceDirectory.find((item) => item.computerId === nextRun.workspaceComputerId);
  const ComputerIcon = computer && isLocalComputer(computer.kind) ? LocalRuntimeLinedIcon : CloudRuntimeLinedIcon;
  const WorkspaceIcon = workspace && isLocalComputer(workspace.kind) ? LocalRuntimeLinedIcon : CloudRuntimeLinedIcon;
  const switchReasonKey = resumedOnBackup
    ? "common.threadSettings.execution.taskContinues"
    : resolveExecutionSwitchReasonKey(nextRun.switchReason);
  const displayedWorkspaceComputerId =
    workspaceChanged && !(computerChanged && nextRun.workspaceComputerId === nextRun.agentComputerId)
      ? nextRun.workspaceComputerId
      : undefined;

  return (
    <>
      <span>{t(resumedOnBackup ? "common.threadSettings.execution.switchedTo" : resolveExecutionBoundaryLabelKey(change))}</span>
      {(agentChanged || modelChanged || resumedOnBackup) && nextRun.agentKey && (
        <span className="chat-execution-change__item">
          <AgentAvatar agentKey={nextRun.agentKey} label="" size={13} />
          <span>{agentDisplayName(nextRun.agentKey, undefined, agentCatalog)}</span>
          {nextRun.model && (
            <ModelLabel
              className="chat-run-attribution__model"
              label={formatVersionedModelLabel(nextRun.model, nextRun.model, nextRun.reportedModel)}
              title={nextRun.reportedModel || nextRun.model}
            />
          )}
        </span>
      )}
      {computerChanged && nextRun.agentComputerId && (
        <span className="chat-execution-change__item">
          <ComputerIcon aria-hidden size={13} />
          <span>{computerTitle(computer ?? { computerId: nextRun.agentComputerId }, workspaceDirectory)}</span>
        </span>
      )}
      {displayedWorkspaceComputerId && (
        <span className="chat-execution-change__item">
          <WorkspaceIcon aria-hidden size={13} />
          <span>{computerTitle(workspace ?? { computerId: displayedWorkspaceComputerId }, workspaceDirectory)}</span>
        </span>
      )}
      {switchReasonKey && (
        <span className="chat-execution-change__reason">{t(switchReasonKey)}</span>
      )}
    </>
  );
}
