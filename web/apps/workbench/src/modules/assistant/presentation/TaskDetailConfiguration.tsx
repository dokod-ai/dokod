import type { ReactElement } from "react";
import type { Thread } from "@dokod/sdk";
import { useService } from "@dokod/infra/di";
import { toast } from "@dokod/ui-system/components/sonner";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { LockFilledIcon } from "@dokod/ui-system/icons";
import { CloudRuntimeLinedIcon, LocalRuntimeLinedIcon } from "@dokod/ui-system/icons/runtime-location-icons";
import { useDokodI18n } from "../../../i18n";
import type { ShowActionPreview } from "../../../shared/actionPreview";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { AgentAvatar } from "../../../shared/chat/ChatLayout";
import { formatVersionedModelLabel, threadReportedModel } from "../../../shared/chat/compactModelLabel";
import { ModelLabel } from "../../../shared/chat/ModelLabel";
import { ReasoningDialPicker } from "../../../shared/chat/ReasoningDial";
import { resolveReasoningEffortLabel } from "../../../shared/chat/reasoningEffortLabel";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAgentWorkbench } from "../../agent/contract";
import { settingsFailureMessage, type ThreadSettingsService } from "../../threads/contract";
import { canTaskSwitchComputer } from "../domain/taskSwitchComputer";
import { AssistantModelPicker } from "./AssistantModelPicker";
import type { HomeTaskAgentMeta } from "./TaskPeekCard";
import { TaskRuntimeTooltip, TaskSwitchComputerCard } from "./TaskRuntimeScene";

export function TaskDetailConfiguration({
  meta,
  settings,
  thread,
  archived,
  running,
  modelPickerRequested,
  onConsumeModelPickerRequest,
  onSwitchComputer,
  onPreviewSwitchComputer,
}: {
  meta: HomeTaskAgentMeta;
  settings?: ThreadSettingsService;
  thread: Thread;
  archived: boolean;
  running: boolean;
  modelPickerRequested?: boolean;
  onConsumeModelPickerRequest?(): void;
  onSwitchComputer?(): void;
  onPreviewSwitchComputer?: ShowActionPreview;
}) {
  const { t } = useDokodI18n();
  const agentLabel = meta.agentLabel || meta.agentKey;
  const hasAgent = Boolean(meta.agentKey);
  const hasLockedRuntime = Boolean(meta.workspaceLabel) || hasAgent;
  const computerDeleted = thread.readOnlyReason === "computer_deleted";
  const canSwitchComputer = Boolean(onSwitchComputer) && canTaskSwitchComputer(thread, archived);
  const formatMetaTooltip = (label: string, value: string) =>
    `${label}${label.endsWith("：") ? "" : " "}${value}`;
  const joinTooltip = (note: string, ...parts: string[]) =>
    `${parts.join(" / ")} — ${note}`;
  const computerTooltipParts = [
    formatMetaTooltip(t("assistant.tasksRail.detailMeta.workspace"), meta.workspaceLabel),
  ];
  // The tag names the computer holding the code; the Agent may run on another one.
  if (meta.agentComputerId && meta.agentComputerId !== meta.workspaceComputerId) {
    computerTooltipParts.push(
      formatMetaTooltip(t("assistant.tasksRail.detailMeta.agentComputer"), meta.computerLabel),
    );
  }
  const computerWords = computerTooltipParts.join(" / ");
  const computerNote = t("assistant.tasksRail.computerLockedTooltip");
  const computerTooltip = joinTooltip(computerNote, ...computerTooltipParts);
  const agentNote = t("assistant.tasksRail.agentLockedTooltip");
  const agentTooltip = joinTooltip(
    agentNote,
    formatMetaTooltip(t("assistant.tasksRail.detailMeta.agent"), agentLabel),
  );
  // The picture needs both computers; without one of them the words say what is known.
  const pictured = Boolean(
    hasAgent && meta.workspaceLabel && meta.agentComputerId && meta.computerLabel && !computerDeleted,
  );
  const explain = (label: string, note: string, tag: ReactElement) =>
    pictured ? (
      <TaskRuntimeTooltip meta={meta} label={label} note={note}>{tag}</TaskRuntimeTooltip>
    ) : (
      <QuickTooltip label={label} side="top">{tag}</QuickTooltip>
    );
  const ComputerIcon = meta.workspaceLocation === "local" ? LocalRuntimeLinedIcon : CloudRuntimeLinedIcon;
  const computerItem = (
    <span className="dokod-home-task-detail__runtime-item">
      <ComputerIcon
        aria-hidden
        size={13}
        className={`${meta.workspaceLocation === "local" ? "dokod-workspace-local-icon " : ""}shrink-0 text-[var(--text-secondary)]`}
      />
      <span className="dokod-home-task-detail__runtime-value">{meta.workspaceLabel}</span>
    </span>
  );

  return hasLockedRuntime || settings || computerDeleted ? (
    <div className="dokod-home-task-detail__config-bar">
      <div className="dokod-home-task-detail__config-inner">
        {!meta.workspaceLabel ? null : canSwitchComputer && onSwitchComputer ? (
          <TaskSwitchComputerCard
            meta={pictured ? meta : undefined}
            label={computerWords}
            onSwitch={onSwitchComputer}
            onPreview={onPreviewSwitchComputer}
          >
            <button
              type="button"
              className="dokod-home-task-detail__runtime-capsule dokod-home-task-detail__runtime-capsule--computer"
              aria-label={computerWords}
            >
              {computerItem}
            </button>
          </TaskSwitchComputerCard>
        ) : (
          explain(
            computerTooltip,
            computerNote,
            <div
              className="dokod-home-task-detail__runtime-capsule dokod-home-task-detail__runtime-capsule--computer"
              aria-label={computerTooltip}
            >
              {computerItem}
              <LockFilledIcon aria-hidden size={11} className="dokod-home-task-detail__runtime-lock" />
            </div>,
          )
        )}

        {hasAgent
          ? explain(
              agentTooltip,
              agentNote,
              <div className="dokod-home-task-detail__runtime-capsule" aria-label={agentTooltip}>
                <span className="dokod-home-task-detail__runtime-item">
                  <AgentAvatar agentKey={meta.agentKey} label="" size={14} />
                  <span className="dokod-home-task-detail__runtime-value">{agentLabel}</span>
                </span>
                <LockFilledIcon aria-hidden size={11} className="dokod-home-task-detail__runtime-lock" />
              </div>,
            )
          : null}

        {settings ? (
          <TaskDetailModelControls
            settings={settings}
            thread={thread}
            archived={archived}
            running={running}
            modelPickerRequested={modelPickerRequested}
            onConsumeModelPickerRequest={onConsumeModelPickerRequest}
          />
        ) : thread.model ? (
          <ModelLabel
            className="min-w-0 flex-1 truncate text-xs text-[var(--text-secondary)]"
            label={formatVersionedModelLabel(thread.model, thread.model, threadReportedModel(thread))}
          />
        ) : null}

        {computerDeleted ? (
          <StatusBadge
            tone="warn"
            size="sm"
            label={t("agent.composer.badges.computerDeleted")}
            data-status="computer-deleted"
          />
        ) : null}
      </div>
    </div>
  ) : null;
}

function TaskDetailModelControls({
  settings,
  thread,
  archived,
  running,
  modelPickerRequested,
  onConsumeModelPickerRequest,
}: {
  settings: ThreadSettingsService;
  thread: Thread;
  archived: boolean;
  running: boolean;
  modelPickerRequested?: boolean;
  onConsumeModelPickerRequest?(): void;
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const state = usePaneSnapshot(settings.store);
  const ready = state.phase === "ready";
  const model = ready ? state.draft.model : thread.model ?? "";
  const sourceId = ready ? state.draft.modelSourceId : thread.modelSourceId ?? "";
  const reasoning = (ready ? state.draft.reasoningEffort : thread.reasoningEffort) ?? "";
  const latest = thread.latestRunModel;
  const modelDiffers = Boolean(latest && (latest.model !== model ||
    latest.modelSourceId !== sourceId || (latest.reasoningEffort ?? "") !== reasoning));
  const latestCatalogModel = latest?.model
    ? state.modelGroups
        .find(item => item.value === latest.modelSourceId)
        ?.models?.find(item => item.value === latest.model)
    : undefined;
  const latestCompactModel = latest?.model
    ? formatVersionedModelLabel(latestCatalogModel?.label || latest.model, latest.model, latest.reportedModel)
    : "";
  const latestEffort = latest?.reasoningEffort
    ? resolveReasoningEffortLabel(latest.reasoningEffort, latestCatalogModel?.reasoningEfforts ?? [], "")
    : "";
  const latestLabel = latestCompactModel
    ? latestEffort ? `${latestCompactModel} (${latestEffort})` : latestCompactModel
    : undefined;
  const group = state.modelGroups.find(item => item.value === sourceId);
  const catalogModel = group?.models?.find(item => item.value === model);
  const catalogPending = group ? group.loading : Boolean(sourceId) && state.modelSourcesLoading;
  const modelLabelLoading = Boolean(model && !catalogModel && (
    state.phase === "idle" || state.phase === "loading" || catalogPending
  ));
  const writable = !archived && thread.status === "open" && !thread.readOnlyReason && !state.readOnly;
  const disabled = !writable || state.switchingExecution;
  const execution = state.thread ?? thread;
  const sourceLabel = (source: { readonly label: string; readonly kind?: string }) =>
    source.label || t(source.kind === "official_subscription"
      ? "common.chat.modelSource.officialLabel"
      : "common.threadSettings.currentSource");
  const groups = state.modelGroups.map(item => ({
    ...item,
    label: sourceLabel(item),
    models: item.models ?? [],
    error: item.error ? settingsFailureMessage(item.error) : undefined,
  }));
  const save = (value: Parameters<ThreadSettingsService["applyOptimistic"]>[0]) => {
    if (disabled || !ready) return;
    const notifyNextRun = running;
    void settings.applyOptimistic(value).then(result => {
      if (!result.ok) {
        toast.error(settingsFailureMessage(result.failure));
      } else if (notifyNextRun) {
        toast.info(t("assistant.tasksRail.modelPicker.runningNextRunNote"));
      }
    });
  };

  return (
    <div className="dokod-home-task-detail__model-controls">
      <AssistantModelPicker
        agentKey={execution.agentKey}
        groups={groups}
        modelSourceId={sourceId}
        modelId={model}
        compactTrigger
        triggerClassName="chat-control dokod-home-task-detail__model-trigger dokod-home-task-detail__model-trigger--model"
        sourceLabel={group && sourceLabel(group)}
        modelLabel={catalogModel?.label || model || t("assistant.settings.modelConfig.selectModelAria")}
        modelLabelLoading={modelLabelLoading}
        tooltipNote={
          modelDiffers && latestLabel
            ? t("assistant.tasksRail.modelPicker.lastUsedModel", { model: latestLabel })
            : undefined
        }
        catalogError={
          state.error || state.catalogError
            ? settingsFailureMessage((state.error ?? state.catalogError)!)
            : undefined
        }
        loading={state.phase === "loading" || state.modelsLoading}
        disabled={disabled}
        openRequested={modelPickerRequested}
        onConsumeOpenRequest={onConsumeModelPickerRequest}
        onOpen={() => void settings.load()}
        onRefresh={(source) => {
          if (!ready || state.error?.operation === "read") void settings.load();
          else void settings.refreshCatalog(source, true);
        }}
        onRefreshExtraUsage={async (source, wakeConfirmed) => {
          const managed = workbench.management
            .agents(execution.agentComputerId ?? "")
            .find(item => item.ref.agentKey === execution.agentKey);
          const result = await managed?.refreshExtraUsage(source, wakeConfirmed);
          await settings.refreshCatalog(source);
          return result;
        }}
        onSelect={(modelSourceId, nextModel) => {
          if (modelSourceId === sourceId && nextModel === model) return;
          save({ modelSourceId, model: nextModel });
        }}
        onManageSources={execution.agentComputerId && execution.agentKey ? () => {
          workbench.management.focus({ computerId: execution.agentComputerId, agentKey: execution.agentKey });
          workbench.closeTaskDrawer();
          workbench.navigate("computers");
        } : undefined}
      />
      <ReasoningDialPicker
        value={reasoning}
        choices={catalogModel?.reasoningEfforts ?? []}
        known={catalogModel?.reasoningKnown === true}
        defaultValue={catalogModel?.defaultReasoningEffort}
        modelLabel={model ? formatVersionedModelLabel(catalogModel?.label || model, model, catalogModel?.resolvedModel) : undefined}
        loading={catalogPending}
        disabled={disabled || !ready || !model}
        align="end"
        ariaLabel={t("assistant.settings.modelConfig.selectReasoningAria")}
        defaultLabel={t("assistant.settings.modelConfig.reasoningDefault")}
        unsupportedTitle={t("assistant.settings.modelConfig.reasoningUnsupported")}
        loadingText={t("assistant.settings.modelConfig.loadingReasoning")}
        emptyKnownText={t("assistant.settings.modelConfig.noReasoningChoices")}
        emptyUnknownText={t("assistant.settings.modelConfig.noPresetReasoningChoices")}
        wrapperClassName="dokod-home-task-detail__reasoning"
        triggerClassName="chat-control dokod-home-task-detail__model-trigger"
        onSelect={reasoningEffort => {
          if (reasoningEffort === reasoning) return;
          save({ reasoningEffort });
        }}
      />
    </div>
  );
}
