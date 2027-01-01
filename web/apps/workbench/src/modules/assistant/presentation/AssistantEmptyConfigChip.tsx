import { useService } from "@dokod/infra/di";
import { DokoSettingsIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { useDokodI18n } from "../../../i18n";
import { AgentAvatar, resolveAgentArtwork } from "../../../shared/chat/ChatLayout";
import { formatVersionedModelLabel } from "../../../shared/chat/compactModelLabel";
import { ModelLabel } from "../../../shared/chat/ModelLabel";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAgentWorkbench } from "../../agent/contract";
import { agentSetupProgress, type ManagedAgent } from "../../agent-management/contract";
import { accountAgentInstallation } from "../../computers/contract";
import { useComputers } from "../../computer-directory/presentation";
import {
  IAssistantRouterProfile,
  type AssistantSettingsSection,
  type IAssistantService,
} from "../contract";
import { retainedTargetUnavailable, setupBlocker } from "../domain/setup";

/** The selected model, named by version once the Agent's saved catalog tells it. */
function CatalogModelLabel({ sources, modelSourceId, model, className }: {
  sources: ManagedAgent["sources"];
  modelSourceId: string;
  model: string;
  className?: string;
}) {
  const { modelCatalogs } = usePaneSnapshot(sources.store);
  const resolvedModel = modelCatalogs[modelSourceId]?.models.find((item) => item.id === model)?.resolvedModel;
  return <ModelLabel className={className} label={formatVersionedModelLabel(model, model, resolvedModel)} />;
}

/** Read-only current Primary Agent summary & direct Assistant settings button on Home empty state. */
export function AssistantEmptyConfigChip({
  service,
  onOpenSettings,
  onPreloadSettings,
}: {
  service: IAssistantService;
  onOpenSettings: (section?: AssistantSettingsSection) => void;
  onPreloadSettings?: () => void;
}) {
  const { t } = useDokodI18n();
  const state = usePaneSnapshot(service.store);
  const routerProfileState = usePaneSnapshot(useService(IAssistantRouterProfile).store);
  const workbench = useService(IAgentWorkbench);
  const managementState = usePaneSnapshot(workbench.management.store);
  const agentComputers = useComputers();

  if (
    accountAgentInstallation(agentComputers, managementState) !== "installed" ||
    !agentSetupProgress(agentComputers, managementState).agentReady
  ) {
    return null;
  }

  const profileReady = routerProfileState.phase === "ready";
  const profileStatus = profileReady
    ? routerProfileState.profileState
    : (state.agent?.routerProfileState ?? null);
  const effectiveProfile =
    profileStatus === "cleared" || profileStatus === "uninitialized"
      ? null
      : profileReady
        ? routerProfileState.profile
        : (state.agent?.routerProfile ?? null);

  const computerId = effectiveProfile?.computerId ?? "";
  const agentKey = effectiveProfile?.agentKey?.trim() || "";
  const model = effectiveProfile?.model?.trim() || "";
  const modelSourceId = effectiveProfile?.modelSourceId ?? "";
  const managed = computerId && agentKey
    ? workbench.management
        .agents(computerId)
        .find((item) => item.ref.agentKey === agentKey)
    : undefined;
  const artwork = agentKey ? resolveAgentArtwork(agentKey, "threadColorful") : null;
  const agentLabel = managed?.label || artwork?.displayName || agentKey;

  const targetUnavailable =
    !state.selectedRouterConversationId &&
    state.agent?.setupState === retainedTargetUnavailable;
  const clearedProfile = profileStatus === "cleared";
  const blocked = Boolean(setupBlocker(state.agent));
  const needsAttention = blocked || targetUnavailable || clearedProfile;
  const hasTargetSummary = !needsAttention && Boolean(effectiveProfile && (agentLabel || model));
  const settingsLabel = t("common.account.assistantConfig");

  return (
    <div className="dokod-assistant-empty-config-wrap">
      {targetUnavailable ? (
        <p className="dokod-assistant-empty-config-notice type-meta">
          {t("assistant.errors.retainedTargetUnavailable")}
        </p>
      ) : null}
      <button
        type="button"
        className="dokod-assistant-empty-config-btn"
        data-attention={needsAttention ? "true" : undefined}
        data-testid="assistant-empty-settings-trigger"
        onMouseEnter={onPreloadSettings}
        onFocus={onPreloadSettings}
        onPointerDown={onPreloadSettings}
        onClick={() => {
          onOpenSettings("general");
        }}
      >
        {hasTargetSummary ? (
          <>
            <span className="dokod-assistant-empty-config-target">
              {agentKey ? (
                <AgentAvatar agentKey={agentKey} label={agentLabel} size={15} />
              ) : null}
              {agentLabel ? (
                <span className="dokod-assistant-empty-config-agent">{agentLabel}</span>
              ) : null}
              {agentLabel && model ? (
                <span className="dokod-assistant-empty-config-sep" aria-hidden="true">/</span>
              ) : null}
              {model ? (
                managed ? (
                  <CatalogModelLabel
                    className="dokod-assistant-empty-config-model"
                    sources={managed.sources}
                    modelSourceId={modelSourceId}
                    model={model}
                  />
                ) : (
                  <ModelLabel
                    className="dokod-assistant-empty-config-model"
                    label={formatVersionedModelLabel(model, model)}
                  />
                )
              ) : null}
            </span>
            <span className="dokod-assistant-empty-config-divider" aria-hidden="true" />
          </>
        ) : null}
        <span className="dokod-assistant-empty-config-action">
          <DokoSettingsIcon size={14} />
          <span>{settingsLabel}</span>
        </span>
      </button>
    </div>
  );
}
