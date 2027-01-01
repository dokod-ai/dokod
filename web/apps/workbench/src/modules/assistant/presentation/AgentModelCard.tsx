import "./assistantSettingsSurface.css";
import { AssistantModelPicker, type AssistantModelGroupOption } from "./AssistantModelPicker";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { proxy } from "valtio/vanilla";
import { useService } from "@dokod/infra/di";
import { AgentAvatar, resolveAgentArtwork } from "../../../shared/chat/agentArtwork";
import { arrangeModelSourceGroups, resolveModelSourceLabel } from "../../../shared/chat/ModelSourceTabs";
import { startOfficialLoginWithAutoOpen } from "../../../shared/openAuthUrl";
import { formatVersionedModelLabel } from "../../../shared/chat/compactModelLabel";
import { ReasoningDialPicker } from "../../../shared/chat/ReasoningDial";
import { SpeedPicker } from "../../../shared/chat/SpeedPicker";
import { normalizeSpeedChoices } from "../../../shared/chat/speedOption";
import { OverflowTooltip, QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { Button } from "@dokod/ui-system/components/button";
import { FormField, fieldTriggerClassName } from "@dokod/ui-system/components/form-field";
import { Separator } from "@dokod/ui-system/components/separator";
import { toast } from "@dokod/ui-system/components/sonner";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { CloudRuntimeLinedIcon, LocalRuntimeLinedIcon } from "@dokod/ui-system/icons/runtime-location-icons";
import { ChevronRightIcon } from "@dokod/ui-system/icons/linear-icons";
import { CheckIcon, ChevronDownIcon, ConnectorLinedIcon } from "@dokod/ui-system/icons/system-icons";
import {
  IAssistantAgentPreference,
  IAssistantRouterProfile,
  IAssistantService,
  IRouterConversations,
  type AssistantDraftController,
  type AssistantDraftSelection,
  type AssistantDraftSnapshot,
  type AssistantRouterBackup,
  type AssistantRouterProfile,
  type OptimisticRouterProfilePatch,
} from "../contract";
import { IAgentWorkbench } from "../../agent/contract";
import { AgentApiKeyDialog } from "../../agent-management/presentation";
import {
  agentDisplayName,
  computerOnline,
  isInstalled,
  sameAgentRef,
  type AgentFocusOptions,
  type AgentRef,
  type AgentSourcesState,
  type ManagedAgent,
} from "../../agent-management/contract";
import {
  buildRouterModelSwitchPatch,
  carryReasoningEffort,
  pickDefaultAgentModel,
  recallAgentModel,
  rememberAgentModel,
} from "../../../shared/chat/defaultModelSelection";
import { accountAgentInstallation } from "../../computers/contract";
import {
  evaluateBackupCatalogLoadState,
  evaluateRouterSlotAvailability,
  isBackupSupersededByPrimaryDraft,
  reconcileBackupAgentDraft,
  reconcileBackupCatalogRequest,
  resolveRouterSlotHeaderStatus,
  routerBackupComputerId,
  routerUsesBackup,
  type RouterSlotAvailability,
  type RouterSlotHeaderStatus,
  type RouterThreadExecution,
} from "../domain/routerSlotAvailability";
import { retainedTargetUnavailable, setupBlocker } from "../domain/setup";
import { type OfficialUpgradeTarget } from "../domain/officialUpgrade";
import { RouterOfficialLoginDialog } from "./RouterOfficialLoginDialog";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import type { PrimaryRouterTarget } from "../../../shared/AssistantRoutingInlineLink";
import { formatLocaleDateTime, useDokodI18n } from "../../../i18n";
import { computerTitle, computerUnavailable, isLocalComputer, type ComputerUnavailable } from "../../computer-directory/contract";
import { ComputerUnavailableHint, useComputerUnavailableText } from "./ComputerUnavailableHint";
import { useComputers } from "../../computer-directory/presentation";

const PRIMARY_PROFILE_SAVE_TOAST = { id: "assistant-primary-profile-save" };

const EMPTY_ROUTER_ACCOUNT_STORE = proxy<{ status: "unknown" | "signed_in" | "signed_out" }>({
  status: "unknown",
});

const EMPTY_ROUTER_SOURCES_STORE = proxy<AgentSourcesState>({
  sources: [],
  modelCatalogs: {},
  phase: "idle",
  refreshing: false,
  busy: false,
  error: "",
  errorCode: "",
});

const EMPTY_ROUTER_THREAD_STORE = proxy<{
  thread: (RouterThreadExecution & { id: string; status: string }) | null;
  snapshotAuthoritative: boolean;
}>({ thread: null, snapshotAuthoritative: false });
const EMPTY_DRAFT_TARGET: Pick<AssistantDraftSnapshot, "selection" | "computers" | "agents" | "modelGroups" | "loading" | "error"> = {
  selection: { computerId: "", agentKey: "", modelSourceId: "", model: "" },
  computers: [],
  agents: [],
  modelGroups: [],
  loading: false,
  error: "",
};
const usageResetTimeFormat: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };

function routerSourceDisplayRank(kind?: string): number {
  return kind === "official_subscription" ? 0 : 1;
}

function isRouterSelectableModel(agentKey: string, modelId: string): boolean {
  if (agentKey.trim().toLowerCase() !== "antigravity") return true;
  const id = modelId.trim().toLowerCase();
  return (
    id !== "gemini-pro-orchestrator" &&
    !id.startsWith("gemini-pro-orchestrator-") &&
    !id.startsWith("orchestrator-")
  );
}

/** One model source of an Agent as a model picker group, with its catalog state. */
function routerModelGroup(
  agentKey: string,
  source: { readonly modelSourceId: string; readonly kind?: string; readonly name?: string },
  catalog: {
    readonly models?: readonly { readonly id: string; readonly name?: string; readonly resolvedModel?: string; readonly extraUsage?: "off" | "on" }[];
    readonly defaultModelId?: string;
    readonly phase?: string;
    readonly refreshing?: boolean;
    readonly error?: string;
  } | undefined,
  t: (key: string) => string,
): AssistantModelGroupOption {
  const defaultModelId =
    catalog?.defaultModelId && isRouterSelectableModel(agentKey, catalog.defaultModelId)
      ? catalog.defaultModelId
      : undefined;
  return {
    value: source.modelSourceId,
    label: resolveModelSourceLabel(source, t),
    kind: source.kind,
    defaultModelId,
    models: (catalog?.models ?? [])
      .filter(item => isRouterSelectableModel(agentKey, item.id))
      .map(item => ({ value: item.id, label: item.name || item.id, resolvedModel: item.resolvedModel, extraUsage: item.extraUsage })),
    loading: Boolean(catalog && (catalog.phase === "loading" || (catalog.refreshing && !(catalog.models?.length)))),
    error: catalog?.error || undefined,
  };
}

export function AgentModelCard({
  embedded = false,
  onPrimarySaved,
  onCloseForAgentSources,
  openModelPickerToken,
  requestedModelPickerTab = null,
  switchTo = null,
  onSwitchCancelled,
}: {
  embedded?: boolean;
  onPrimarySaved?(saved: PrimaryRouterTarget): void;
  onCloseForAgentSources?(): void;
  /** Increment to open the primary model picker programmatically (e.g. after official sign-in). */
  openModelPickerToken?: number;
  /** Optional source `value` or `kind` to focus when `openModelPickerToken` triggers. */
  requestedModelPickerTab?: string | null;
  /** Preselects this Agent as an unsaved change; `onSwitchCancelled` hears the user drop it. */
  switchTo?: PrimaryRouterTarget | null;
  onSwitchCancelled?(): void;
}) {
  const { t } = useDokodI18n();
  const service = useService(IAssistantService);
  const state = useSnapshot(service.store);
  const routerProfile = useService(IAssistantRouterProfile);
  const profileState = useSnapshot(routerProfile.store);
  const workbench = useService(IAgentWorkbench);
  const management = useSnapshot(workbench.management.store);
  const installation = accountAgentInstallation(useComputers(), management);
  const noInstalledAgents = installation === "empty" || installation === "installing";
  const directoryUnavailable = installation === "unknown";
  useEffect(() => {
    if (management.directory.phase === "loading") void workbench.management.start();
  }, [management.directory.phase, workbench.management]);
  useEffect(() => {
    if (installation !== "installed") return;
    return routerProfile.observeUsageLimits(workbench, (threadId) => {
      const thread = service.routerResources(threadId)?.thread ?? workbench.peekLoadedThread(threadId);
      if (thread) return thread.store.thread;
      const router = service.store.agent?.routers.find(item => item.routerConversationId === threadId);
      if (router) return { origin: "router", agentComputerId: router.computerId, modelSourceId: router.modelSourceId };
      return workbench.store.threadsById[threadId];
    });
  }, [installation, routerProfile, service, workbench]);
  const agent = state.agent;
  const blocked = setupBlocker(agent);
  const tabs = useSnapshot(useService(IRouterConversations).store);
  const draft = tabs.drafts[tabs.activeTabId];

  const hasActiveRouters = Boolean(agent?.routers.length || state.selectedRouterConversationId);
  const clearedActiveProfile = hasActiveRouters && profileState.phase === "ready" && !profileState.profile;
  if (installation === "installed" && profileState.profile) {
    return (
      <AccountRouterProfileFields
        saved={profileState.profile}
        embedded={embedded}
        onPrimarySaved={onPrimarySaved}
        onCloseForAgentSources={onCloseForAgentSources}
        openModelPickerToken={openModelPickerToken}
        requestedModelPickerTab={requestedModelPickerTab}
        switchTo={switchTo}
        onSwitchCancelled={onSwitchCancelled}
      />
    );
  }

  let body: ReactNode;
  if (noInstalledAgents) {
    body = <DraftAgentModelFields service={service.draft} disabled reselect={false} noInstalledAgents />;
  } else if (directoryUnavailable ? management.directory.phase === "error" : profileState.phase === "error") {
    const error = directoryUnavailable ? management.directory.error : profileState.error;
    body = (
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="type-body-strong text-[var(--surface-ink)]">{t("assistant.settings.modelConfig.cardTitle")}</div>
          <StatusBadge tone="err" label={t("assistant.settings.modelConfig.statusError")} />
        </div>
        <p role="alert" className="m-0 type-small text-[var(--state-danger)]">{error || t("assistant.settings.modelConfig.loadFailed")}</p>
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={() => {
            if (directoryUnavailable) void workbench.management.refresh();
            else void routerProfile.refresh();
          }}>{t("assistant.settings.retry")}</Button>
        </div>
      </div>
    );
  } else if (directoryUnavailable || profileState.phase === "loading" || profileState.phase === "idle") {
    body = (
      <div className="flex flex-col gap-3">
        <div className="type-body-strong text-[var(--surface-ink)]">{t("assistant.settings.modelConfig.cardTitle")}</div>
        <PanelLoadingSkeleton label={t("assistant.settings.modelConfig.loadingConfig")} className="max-w-xl" rows={2} />
      </div>
    );
  } else if (!hasActiveRouters && blocked) {
    body = (
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="type-body-strong text-[var(--surface-ink)]">{t("assistant.settings.modelConfig.cardTitle")}</div>
          <StatusBadge tone="err" label={t("assistant.settings.modelConfig.statusError")} />
        </div>
        <p role="alert" className="m-0 type-small text-[var(--state-danger)]">{blocked}</p>
      </div>
    );
  } else if (!hasActiveRouters && !draft && !agent?.setupAvailable) {
    body = (
      <div className="flex flex-col gap-3">
        <div className="type-body-strong text-[var(--surface-ink)]">{t("assistant.settings.modelConfig.cardTitle")}</div>
        <p className="m-0 type-small text-[var(--surface-ink-2)]">{t("assistant.settings.modelConfig.unavailableSelection")}</p>
      </div>
    );
  } else {
    body = (
      <DraftAgentModelFields
        service={service.draft}
        disabled={!!state.command}
        key={tabs.activeTabId}
        draftId={draft ? tabs.activeTabId : undefined}
        reselect={agent?.setupState === retainedTargetUnavailable || clearedActiveProfile}
        clearRetained={clearedActiveProfile}
        onPrimarySaved={onPrimarySaved}
        onCloseForAgentSources={onCloseForAgentSources}
        openModelPickerToken={openModelPickerToken}
        requestedModelPickerTab={requestedModelPickerTab}
        switchTo={switchTo}
        onSwitchCancelled={onSwitchCancelled}
      />
    );
  }

  if (embedded) {
    return <div className="flex min-w-0 flex-col justify-between">{body}</div>;
  }

  return (
    <div className="flex min-w-0 flex-col justify-between">
      {body}
    </div>
  );
}


function RouterSlotStatusIndicator({
  status,
  title,
}: {
  status: RouterSlotHeaderStatus | null;
  title?: string;
}) {
  const { t } = useDokodI18n();
  if (!status) return null;
  const label = t(status.labelKey);
  const resolvedTitle = title || label;
  const indicator = (
    <span className="inline-flex shrink-0 items-center gap-1.5 type-meta text-[var(--text-secondary)]">
      <StatusDot
        size="xs"
        tone={status.tone}
        pulse={status.pulse}
        ariaLabel={resolvedTitle}
      />
      <span>{label}</span>
    </span>
  );
  return title && title !== label ? (
    <QuickTooltip label={title}>{indicator}</QuickTooltip>
  ) : (
    indicator
  );
}

/**
 * The Router's backup Agent and model, on any of the owner's computers: the
 * assistant moves to it while the profile's model source has used up its quota.
 */
function RouterBackupFields({
  saved,
  primary,
  agentOptions,
  headingId,
  availability,
  pauseLabel,
  profileError,
  supersededByPrimary,
  inUse = false,
  statusNotice,
}: {
  saved: AssistantRouterProfile;
  primary: AgentRef;
  agentOptions: ReturnType<typeof useAssistantAgentOptions>;
  headingId: string;
  availability: RouterSlotAvailability;
  pauseLabel: string;
  profileError: string;
  supersededByPrimary: boolean;
  inUse?: boolean;
  statusNotice?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const backupAgentPickerId = useId();
  const assistant = useService(IAssistantService);
  const assistantState = useSnapshot(assistant.store);
  const routerProfile = useService(IAssistantRouterProfile);
  const profileState = useSnapshot(routerProfile.store);
  const workbench = useService(IAgentWorkbench);
  const management = useSnapshot(workbench.management.store);
  const computerInfo = useAssistantComputerInfo();
  const backup = saved.backup;
  const savedBackupAgentKey = backup?.agentKey ?? "";
  const savedBackupComputerId = routerBackupComputerId(saved);
  const [adding, setAdding] = useState(false);
  const [agentDraft, setAgentDraft] = useState(() => ({
    computerId: savedBackupComputerId,
    savedAgentKey: savedBackupAgentKey,
    draftComputerId: savedBackupComputerId,
    draftAgentKey: savedBackupAgentKey,
  }));
  useEffect(() => {
    setAgentDraft(prev => reconcileBackupAgentDraft(prev, {
      computerId: savedBackupComputerId,
      backupAgentKey: savedBackupAgentKey,
    }));
  }, [savedBackupComputerId, savedBackupAgentKey]);
  const draftCurrent = agentDraft.computerId === savedBackupComputerId && agentDraft.savedAgentKey === savedBackupAgentKey;
  const computerId = draftCurrent ? agentDraft.draftComputerId : savedBackupComputerId;
  const selectedAgentKey = draftCurrent ? agentDraft.draftAgentKey : savedBackupAgentKey;
  const agentKey = sameAgentRef(primary, { computerId, agentKey: selectedAgentKey }) ? "" : selectedAgentKey;
  const locked = profileState.saving || !!assistantState.command || supersededByPrimary;

  const managed = useMemo<ManagedAgent | null>(
    () => (agentKey ? workbench.management.agents(computerId).find(item => item.ref.agentKey === agentKey) ?? null : null),
    [agentKey, computerId, management.agentsByComputer, workbench.management],
  );
  const sourcesState = useSnapshot(managed?.sources.store ?? EMPTY_ROUTER_SOURCES_STORE);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const loadCatalog = useCallback(async (force = false, targetSourceId?: string) => {
    if (!managed) return;
    if (force) setManualRefreshing(true);
    try {
      if (!targetSourceId) await managed.sources.readSources({ forceRefresh: force });
      const sources = managed.sources.store.sources.filter(
        source => !targetSourceId || source.modelSourceId === targetSourceId,
      );
      await Promise.all(sources.map(source => managed.sources.refreshModels(source.modelSourceId, force))).catch(() => undefined);
    } finally {
      if (force) setManualRefreshing(false);
    }
  }, [managed]);
  const [catalogRequest, setCatalogRequest] = useState(() => ({
    computerId,
    agentKey,
    pending: false,
  }));
  useEffect(() => {
    setCatalogRequest(prev => reconcileBackupCatalogRequest(prev, {
      computerId,
      agentKey,
    }));
  }, [computerId, agentKey]);
  const catalogPending =
    catalogRequest.computerId === computerId &&
    catalogRequest.agentKey === agentKey &&
    catalogRequest.pending;

  // The backup never uses the profile's own model source: one used-up quota
  // must not hold both.
  const groups: AssistantModelGroupOption[] = useMemo(
    () =>
      [...sourcesState.sources]
        .filter(
          source =>
            (!source.agentKey || source.agentKey === agentKey) &&
            source.modelSourceId !== saved.modelSourceId,
        )
        .sort((left, right) => routerSourceDisplayRank(left.kind) - routerSourceDisplayRank(right.kind))
        .map(source => routerModelGroup(agentKey, source, sourcesState.modelCatalogs[source.modelSourceId], t)),
    [agentKey, saved.modelSourceId, sourcesState.modelCatalogs, sourcesState.sources, t],
  );
  const catalogBusy =
    manualRefreshing ||
    (sourcesState.phase === "loading" && sourcesState.sources.length === 0) ||
    groups.some(group => group.loading);
  const directoryLoading = management.directory.phase === "loading" || management.directory.refreshing;
  const catalogLoadState = evaluateBackupCatalogLoadState({
    pending: catalogPending,
    hasManaged: Boolean(managed),
    directoryLoading,
    catalogBusy,
  });
  const loading = catalogLoadState.loading;
  useEffect(() => {
    if (!catalogLoadState.shouldReplayLoad) return;
    setCatalogRequest({ computerId, agentKey, pending: false });
    void loadCatalog(false);
  }, [agentKey, catalogLoadState.shouldReplayLoad, computerId, loadCatalog]);
  const requestBackupCatalog = () => {
    if (!agentKey) return;
    if (!managed) {
      setCatalogRequest({ computerId, agentKey, pending: true });
      if (!directoryLoading) void workbench.management.refresh();
      return;
    }
    if (!catalogBusy) void loadCatalog(false);
  };
  const agentLabel = managed?.label || agentKey || t("assistant.settings.modelConfig.backupNone");
  const onBackup = Boolean(backup && backup.agentKey === agentKey && savedBackupComputerId === computerId);
  const managedState = agentKey
    ? management.agentsByComputer[computerId]?.[agentKey] ?? null
    : null;
  const backupModelSourceId = onBackup && backup ? backup.modelSourceId : "";
  const backupModelId = onBackup && backup ? backup.model : "";
  const backupReasoningEffort = onBackup && backup ? (backup.reasoningEffort || "") : "";
  const selectedGroup = groups.find(item => item.value === backupModelSourceId);
  const fallbackSourceSummary = backupModelSourceId
    ? managedState?.sourceSummary.find(item => item.modelSourceId === backupModelSourceId)
    : undefined;
  const backupSourceLabel = selectedGroup?.label
    ?? (fallbackSourceSummary ? routerModelGroup(agentKey, fallbackSourceSummary, undefined, t).label : undefined);
  const selectedCatalogModel = backupModelSourceId
    ? sourcesState.modelCatalogs[backupModelSourceId]?.models.find(item => item.id === backupModelId)
    : undefined;
  const backupModelLabel = backupModelId
    ? (selectedCatalogModel?.name || backupModelId)
    : t("assistant.settings.modelConfig.selectModel");

  const save = async (
    next: AssistantRouterBackup | null,
    options?: { readonly notifySaved?: boolean },
  ) => {
    const result = await routerProfile.applyOptimistic({ backup: next });
    if (result.superseded) return;
    if (!result.ok) {
      if (result.error) toast.error(result.error);
      return;
    }
    assistant.syncRouterProfile(result.state?.profile ?? null);
    setAdding(false);
    if (!next) {
      toast.success(t("assistant.settings.modelConfig.backupCleared"));
    } else if (options?.notifySaved !== false) {
      toast.success(t("assistant.settings.modelConfig.backupSaved"));
    }
    if (result.primarySettingsSaved) {
      toast.success(t("assistant.settings.modelConfig.primarySaved"), PRIMARY_PROFILE_SAVE_TOAST);
    }
  };

  const expanded = Boolean(backup || adding || (!supersededByPrimary && statusNotice));
  const backupSwitchingTarget = Boolean((backup && !onBackup) || (!backup && adding));
  const backupErrorText = supersededByPrimary ? "" : profileError || sourcesState.error;
  const backupHasError = Boolean(backupErrorText);
  const backupHeaderStatus = resolveRouterSlotHeaderStatus({
    slot: "backup",
    availability,
    hasError: backupHasError,
    switchingTarget: backupSwitchingTarget,
    supersededByPrimary,
  });
  const backupStatusTitle =
    backupHeaderStatus?.labelKey === "assistant.settings.modelConfig.statusUsageLimited"
      ? pauseLabel
      : undefined;

  const fields = expanded && (
    <>
      {!supersededByPrimary ? statusNotice : null}

      <div className="grid gap-3">
        <FormField label={t("assistant.settings.modelConfig.agent")} htmlFor={backupAgentPickerId}>
          <AssistantAgentPicker
            id={backupAgentPickerId}
            ariaLabel={t("assistant.settings.modelConfig.backupAgent")}
            computerId={computerId}
            agentKey={agentKey}
            label={agentLabel}
            computerLabel={computerInfo.label(computerId)}
            computerLocation={computerInfo.location(computerId)}
            options={agentOptions}
            disabled={locked}
            onOpen={() => void workbench.management.refresh()}
            onSelect={(nextComputerId, nextAgentKey) => {
              routerProfile.dismissSaveError("backup");
              setAgentDraft({
                computerId: savedBackupComputerId,
                savedAgentKey: savedBackupAgentKey,
                draftComputerId: nextComputerId,
                draftAgentKey: nextAgentKey,
              });
            }}
          />
        </FormField>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_140px]">
          <FormField label={t("assistant.settings.modelConfig.model")}>
            <AssistantModelPicker
              agentKey={agentKey}
              groups={groups}
              modelSourceId={backupModelSourceId}
              modelId={backupModelId}
              modelLabel={backupModelLabel}
              sourceLabel={backupSourceLabel}
              loading={loading}
              disabled={locked || !agentKey}
              onOpen={requestBackupCatalog}
              onRefresh={modelSourceId => void loadCatalog(true, modelSourceId)}
              onRefreshExtraUsage={async (modelSourceId, wakeConfirmed) => managed?.refreshExtraUsage(modelSourceId, wakeConfirmed)}
              onSelect={(modelSourceId, model) => {
                if (onBackup && backup && backup.modelSourceId === modelSourceId && backup.model === model) return;
                const previousBackupEffort = backup?.reasoningEffort || "";
                const targetCatalogModel = sourcesState.modelCatalogs[modelSourceId]?.models.find(item => item.id === model);
                void save({
                  computerId,
                  agentKey,
                  modelSourceId,
                  model,
                  reasoningEffort: carryReasoningEffort(previousBackupEffort, targetCatalogModel),
                  speed: "",
                });
              }}
            />
          </FormField>
          <FormField
            label={t("assistant.settings.modelConfig.reasoningEffort")}
          >
            <ReasoningDialPicker
              value={backupReasoningEffort}
              choices={selectedCatalogModel?.reasoningEfforts ?? []}
              known={selectedCatalogModel?.reasoningKnown === true}
              defaultValue={selectedCatalogModel?.defaultReasoningEffort}
              modelLabel={backupModelId ? formatVersionedModelLabel(backupModelLabel, backupModelId, selectedCatalogModel?.resolvedModel) : undefined}
              loading={loading}
              disabled={locked || !onBackup || !backupModelId}
              ariaLabel={t("assistant.settings.modelConfig.selectReasoningAria")}
              defaultLabel={t("assistant.settings.modelConfig.reasoningDefault")}
              unsupportedTitle={t("assistant.settings.modelConfig.reasoningUnsupported")}
              loadingText={t("assistant.settings.modelConfig.loadingReasoning")}
              emptyKnownText={t("assistant.settings.modelConfig.noReasoningChoices")}
              emptyUnknownText={t("assistant.settings.modelConfig.noPresetReasoningChoices")}
              triggerClassName={fieldTriggerClassName}
              wrapperClassName="w-full"
              align="end"
              onOpen={requestBackupCatalog}
              onSelect={reasoningEffort => {
                if (!onBackup || !backup || reasoningEffort === backupReasoningEffort) return;
                void save(
                  { ...backup, reasoningEffort },
                  { notifySaved: false },
                );
              }}
            />
          </FormField>
        </div>
      </div>
    </>
  );

  return (
    <>
      <div className={`flex items-start justify-between gap-4${expanded ? " mb-3" : ""}`}>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={headingId} className="m-0 type-body-strong text-[var(--surface-ink)]">
              {t("assistant.settings.modelConfig.backupAgent")}
            </h3>
            {inUse ? (
              <StatusBadge tone="ok" size="sm" label={t("common.status.inUse")} />
            ) : null}
          </div>
          <p className="m-0 mt-0.5 type-meta text-[var(--text-tertiary)]">
            {t("assistant.settings.modelConfig.backupDescription")}
          </p>
        </div>
        <div className="flex max-w-1/2 shrink-0 flex-wrap items-center justify-end gap-2">
          {expanded ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-5 px-1.5 text-[11.5px] font-normal text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
              disabled={locked}
              onClick={backup ? () => void save(null) : () => {
                setAdding(false);
                routerProfile.dismissSaveError("backup");
                setAgentDraft({
                  computerId: savedBackupComputerId,
                  savedAgentKey: savedBackupAgentKey,
                  draftComputerId: savedBackupComputerId,
                  draftAgentKey: "",
                });
              }}
            >
              {t(backup ? "assistant.settings.modelConfig.backupClear" : "assistant.settings.modelConfig.cancel")}
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={locked}
              onClick={() => setAdding(true)}
            >
              {t("assistant.settings.modelConfig.backupAdd")}
            </Button>
          )}
          {backupHeaderStatus ? (
            <RouterSlotStatusIndicator status={backupHeaderStatus} title={backupStatusTitle} />
          ) : null}
        </div>
      </div>
      {fields}
      {backupHasError ? (
        <div role="alert" className="mt-3 dokod-assistant-route-foot text-[var(--state-danger)] type-meta">
          <span className="min-w-0 flex-1">{backupErrorText}</span>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={profileState.saving || profileState.refreshing}
              onClick={() => {
                void routerProfile.refresh();
                void loadCatalog(true);
              }}
            >
              {t("assistant.settings.retry")}
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}

function DraftAgentModelFields({
  service,
  disabled,
  reselect,
  draftId,
  onPrimarySaved,
  onCloseForAgentSources,
  openModelPickerToken,
  requestedModelPickerTab = null,
  switchTo = null,
  onSwitchCancelled,
  noInstalledAgents = false,
  clearRetained = false,
}: {
  draftId?: string;
  service: AssistantDraftController;
  disabled: boolean;
  reselect: boolean;
  clearRetained?: boolean;
  onPrimarySaved?(saved: PrimaryRouterTarget): void;
  onCloseForAgentSources?(): void;
  openModelPickerToken?: number;
  requestedModelPickerTab?: string | null;
  switchTo?: PrimaryRouterTarget | null;
  onSwitchCancelled?(): void;
  noInstalledAgents?: boolean;
}) {
  const { t } = useDokodI18n();
  const draftState = useSnapshot(service.store);
  const state = noInstalledAgents ? EMPTY_DRAFT_TARGET : draftState;
  const routerProfile = useService(IAssistantRouterProfile);
  const profileState = useSnapshot(routerProfile.store);
  const workbench = useService(IAgentWorkbench);
  const management = useSnapshot(workbench.management.store);
  const computers = useComputers();
  void management.agentsByComputer;
  const assistant = useService(IAssistantService);
  const tabs = useService(IRouterConversations);
  useEffect(() => {
    if (noInstalledAgents) return;
    const draft = draftId ? tabs.store.drafts[draftId] : null;
    if (draft) void service.retain(draft.profile);
    else if (clearRetained) void service.retain(null).then(() => service.refresh());
    else void service.refresh();
  }, [clearRetained, draftId, noInstalledAgents, service, tabs]);
  // The preselected Agent shows in the shared draft; leaving without saving puts the earlier choice back.
  const savedRef = useRef(false);
  useEffect(() => {
    if (!switchTo || noInstalledAgents) return;
    let left = false;
    let before: AssistantDraftSelection | null = null;
    void service.load().then(async () => {
      if (left) return;
      before = { ...service.store.selection };
      await service.selectTarget(switchTo.computerId, switchTo.agentKey);
    });
    return () => {
      left = true;
      if (before && !savedRef.current) void service.refresh({ preferredTarget: before });
    };
  }, [noInstalledAgents, service, switchTo]);
  const s = state.selection;
  const draftManaged = s.computerId && s.agentKey
    ? workbench.management.agents(s.computerId).find(item => item.ref.agentKey === s.agentKey) ?? null
    : null;
  const { drafts } = useSnapshot(tabs.store);
  const reasoningEffort = draftId ? drafts[draftId]?.profile.reasoningEffort ?? "" : "";
  const saving = !noInstalledAgents && profileState.saving;
  const locked = disabled || saving;
  const canSave = !locked && !state.loading && !!s.computerId && !!s.agentKey && !!s.modelSourceId && !!s.model;

  const computerInfo = useAssistantComputerInfo();
  const saveDraftProfile = useCallback(
    async (selection: {
      readonly computerId: string;
      readonly agentKey: string;
      readonly modelSourceId: string;
      readonly model: string;
      readonly reasoningEffort?: string;
    }) => {
      if (!selection.computerId || !selection.agentKey || !selection.modelSourceId || !selection.model) return;
      const targetCatalogModel = draftManaged?.sources.store.modelCatalogs[selection.modelSourceId]?.models.find(
        item => item.id === selection.model,
      );
      const nextEffort = selection.reasoningEffort !== undefined
        ? selection.reasoningEffort
        : carryReasoningEffort(reasoningEffort, targetCatalogModel);
      const result = await routerProfile.save({
        computerId: selection.computerId,
        agentKey: selection.agentKey,
        modelSourceId: selection.modelSourceId,
        model: selection.model,
        reasoningEffort: nextEffort,
      });
      if (!result.ok) {
        if (result.error) toast.error(result.error);
        return;
      }
      rememberAgentModel({
        computerId: selection.computerId,
        agentKey: selection.agentKey,
        modelSourceId: selection.modelSourceId,
        model: selection.model,
      });
      assistant.syncRouterProfile(result.state?.profile ?? null);
      savedRef.current = true;
      toast.success(switchTo?.computerId === selection.computerId
        ? t("common.chat.recovery.localSwitched", { computer: computerInfo.label(selection.computerId) })
        : t("assistant.settings.modelConfig.savedToast"));
      onPrimarySaved?.({ computerId: selection.computerId, agentKey: selection.agentKey });
    },
    [assistant, computerInfo, draftManaged, onPrimarySaved, reasoningEffort, routerProfile, switchTo, t],
  );

  const unavailable = !state.loading && (!state.computers.length || (!!s.computerId && !state.agents.length) || (!!s.agentKey && !state.modelGroups.length));
  const computerLabel = s.computerId
    ? computerInfo.label(s.computerId)
    : (state.loading ? t("assistant.settings.modelConfig.loading") : t("assistant.settings.modelConfig.selectComputer"));
  const agentOptions = state.computers.flatMap(computer => workbench.management.selectable(computer.value)
    .map(agent => ({ computerId: computer.value, agentKey: agent.ref.agentKey, label: agent.label, computerLabel: computerInfo.label(computer.value), computerLocation: computerInfo.location(computer.value), unavailable: computerInfo.unavailable(computer.value) })));
  const agentLabel = state.agents.find(option => option.value === s.agentKey)?.label
    ?? (s.agentKey ? agentDisplayName(s.agentKey, undefined, workbench.management.store.directory.catalog) : state.loading ? t("assistant.settings.modelConfig.loading") : t("assistant.settings.modelConfig.selectAgent"));
  const selectedGroup = state.modelGroups.find(group => group.value === s.modelSourceId);
  const selectedGroupLabel = selectedGroup ? resolveModelSourceLabel(selectedGroup, t) : undefined;
  const selectedModel = selectedGroup?.models.find(model => model.value === s.model);
  const modelLabel = s.model
    ? (selectedModel?.label || s.model)
    : (state.loading ? t("assistant.settings.modelConfig.loading") : t("assistant.settings.modelConfig.selectModel"));
  const [apiKeyDialogOpen, setApiKeyDialogOpen] = useState(false);
  const officialLogin = useOfficialLoginDialog();
  const draftOfficialLoginPending = useManagedOfficialLoginPending(draftManaged);
  const pickerRequest = useModelPickerRequest(openModelPickerToken, requestedModelPickerTab);
  const openDraftAgentSources = (options?: AgentFocusOptions) => {
    if (s.computerId && s.agentKey) {
      workbench.management.focus({ computerId: s.computerId, agentKey: s.agentKey }, options);
    }
    onCloseForAgentSources?.();
    service.openComputers();
  };
  const handleStartDraftOfficialLogin = () => {
    if (!s.computerId || !s.agentKey) return;
    if (!draftManaged) {
      openDraftAgentSources({ tab: "official", startOfficialLogin: true });
      return;
    }
    const computer = computers.find(item => item.computerId === s.computerId);
    officialLogin.start(draftManaged, Boolean(computer && computerOnline(computer)));
  };
  const applyDraftOfficialTarget = useCallback(
    (target: OfficialUpgradeTarget) => {
      if (s.computerId !== target.computerId || s.agentKey !== target.agentKey) {
        void service.selectTarget(target.computerId, target.agentKey).then(() => service.refreshModels());
      } else {
        void service.refresh({ preserveDraft: true }).then(() => service.refreshModels());
      }
      pickerRequest.requestOpen("official_subscription");
    },
    [pickerRequest.requestOpen, s.agentKey, s.computerId, service],
  );
  const baseModelGroups: AssistantModelGroupOption[] = state.modelGroups.map(group => ({
    value: group.value,
    label: resolveModelSourceLabel(group, t),
    kind: group.kind,
    models: group.models.filter(model => isRouterSelectableModel(s.agentKey, model.value)),
    loading: group.loading,
    error: group.error || undefined,
  }));
  const modelGroups: AssistantModelGroupOption[] = s.agentKey
    ? arrangeModelSourceGroups({
        groups: baseModelGroups,
        loading: state.loading,
        officialLabel: t("common.chat.modelPicker.officialAccountTab"),
        officialPrompt: {
              title: t("common.chat.modelPicker.officialAccountPromptTitle", { agent: agentLabel }),
              description: t("common.chat.modelPicker.officialAccountPromptDescription"),
              actionLabel: draftOfficialLoginPending
                ? t("computers.management.card.signingInShort")
                : t("common.chat.modelPicker.officialAccountPromptAction"),
              icon: <AgentAvatar agentKey={s.agentKey} label={agentLabel} size={18} />,
              onAction: handleStartDraftOfficialLogin,
            },
        apiKeyLabel: t("common.chat.modelPicker.apiKeyTab"),
        apiKeyPrompt: {
          title: t("common.chat.modelPicker.apiKeyPromptTitle"),
          description: t("common.chat.modelPicker.apiKeyPromptDescription"),
          actionLabel: t("common.chat.modelPicker.apiKeyPromptAction"),
          icon: <ConnectorLinedIcon size={16} aria-hidden />,
          onAction: () => {
            if (draftManaged) setApiKeyDialogOpen(true);
            else openDraftAgentSources();
          },
        },
      })
    : baseModelGroups;

  const draftAgentPickerId = useId();
  const errorText = noInstalledAgents ? "" : profileState.error || state.error;
  const statusBadge = errorText
    ? { tone: "err" as const, label: t("assistant.settings.modelConfig.statusError") }
    : saving
      ? { tone: "running" as const, label: t("assistant.settings.modelConfig.statusSaving") }
      : null;

  return <div className="flex h-full flex-col justify-between gap-3">
    <div>
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap">
        <div className="min-w-0 flex-1 type-body-strong text-[var(--surface-ink)]">{t("assistant.settings.modelConfig.cardTitle")}</div>
        {statusBadge ? <StatusBadge className="shrink-0" tone={statusBadge.tone} label={statusBadge.label} /> : null}
      </div>

      <div className="grid gap-3">
        <FormField label={t("assistant.settings.modelConfig.primaryAgent")} htmlFor={draftAgentPickerId}>
          <AssistantAgentPicker
            id={draftAgentPickerId}
            ariaLabel={t("assistant.settings.modelConfig.primaryAgent")}
            computerId={s.computerId}
            agentKey={s.agentKey}
            label={agentLabel}
            computerLabel={computerLabel}
            computerLocation={computerInfo.location(s.computerId)}
            options={agentOptions}
            disabled={locked || !agentOptions.length}
            onOpen={() => void service.refresh()}
            onSelect={async (computerId, agentKey) => {
              await service.selectTarget(computerId, agentKey);
              if (draftId) assistant.editDraftProfile(draftId, service.store.selection);
            }}
          />
        </FormField>
        <FormField label={t("assistant.settings.modelConfig.model")}>
          <AssistantModelPicker
            agentKey={s.agentKey}
            groups={modelGroups}
            modelSourceId={s.modelSourceId}
            modelId={s.model}
            modelLabel={modelLabel}
            sourceLabel={selectedGroupLabel}
            loading={state.loading}
            disabled={locked || !s.agentKey}
            openRequested={pickerRequest.openRequested}
            onConsumeOpenRequest={pickerRequest.consumeOpen}
            requestedTab={pickerRequest.requestedTab}
            onConsumeRequestedTab={pickerRequest.consumeTab}
            onOpen={() => void service.openModels()}
            onRefresh={modelSourceId => void service.refreshModels(modelSourceId)}
            onRefreshExtraUsage={async (modelSourceId, wakeConfirmed) => {
              const result = await draftManaged?.refreshExtraUsage(modelSourceId, wakeConfirmed);
              await service.openModels();
              return result;
            }}
            onSelect={(modelSourceId, model) => {
              service.selectModel(modelSourceId, model);
              const next = service.store.selection;
              if (draftId) assistant.editDraftProfile(draftId, next);
              if (next.computerId && next.agentKey && modelSourceId && model) {
                const targetCatalogModel = draftManaged?.sources.store.modelCatalogs[modelSourceId]?.models.find(
                  item => item.id === model,
                );
                void saveDraftProfile({
                  computerId: next.computerId,
                  agentKey: next.agentKey,
                  modelSourceId,
                  model,
                  reasoningEffort: carryReasoningEffort(reasoningEffort, targetCatalogModel),
                });
              }
            }}
          />
        </FormField>
      </div>
    </div>

    <div className="flex flex-col gap-3">
      {errorText || unavailable || (reselect && !s.model) || canSave || saving ? (
        <div className={`dokod-assistant-route-foot${unavailable && !errorText ? " dokod-assistant-route-foot--cta" : ""}`}>
          {errorText ? (
            <div className="min-w-0 flex-1">
              <p role="alert" className="m-0 type-meta text-[var(--state-danger)]">{errorText}</p>
            </div>
          ) : unavailable ? (
            <div className="min-w-0 flex-1">
              <p className="m-0 type-meta text-[var(--surface-ink-2)]">{t("assistant.settings.modelConfig.noPrimaryAgentDetected")}</p>
            </div>
          ) : reselect && !s.model ? (
            <div className="min-w-0 flex-1">
              <p role="status" className="m-0 type-meta text-[var(--surface-ink-2)]">{t("assistant.settings.modelConfig.reselectNeeded")}</p>
            </div>
          ) : null}
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {switchTo && onSwitchCancelled ? <Button variant="outline" size="sm" disabled={saving} onClick={onSwitchCancelled}>{t("assistant.settings.modelConfig.cancel")}</Button> : null}
            {state.error ? <Button variant="outline" size="sm" onClick={() => void service.refresh()}>{t("assistant.settings.retry")}</Button> : null}
            {unavailable ? (
              <Button size="sm" onClick={() => service.openComputers()}>
                <span>{t("agent.navigation.openPage", { page: t("agent.navigation.labels.unifiedAgentComputers") })}</span>
                <ChevronRightIcon
                  aria-hidden
                  size={14}
                  className="opacity-85 transition-transform duration-150 group-hover/button:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover/button:translate-x-0"
                />
              </Button>
            ) : canSave || saving ? (
              <Button size="sm" disabled={!canSave} onClick={() => void saveDraftProfile(s)}>
                <CheckIcon aria-hidden size={14} />
                {saving ? t("assistant.settings.modelConfig.saving") : t("assistant.settings.modelConfig.save")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
    <RouterOfficialLoginDialog
      open={officialLogin.open}
      onOpenChange={officialLogin.onOpenChange}
      thread={assistant.thread}
      routerComputerId={s.computerId}
      focusInitialTarget
      offlineLoginRequestToken={officialLogin.offlineLoginToken}
      initialTarget={
        s.computerId && s.agentKey
          ? { computerId: s.computerId, agentKey: s.agentKey }
          : null
      }
      onReadyTarget={applyDraftOfficialTarget}
    />
    {draftManaged ? (
      <AgentApiKeyDialog
        open={apiKeyDialogOpen}
        onOpenChange={setApiKeyDialogOpen}
        service={draftManaged.sources}
        account={workbench.management}
        onSourceReady={() => void service.refreshModels()}
      />
    ) : null}
  </div>;
}

interface RouterProfileTarget {
  readonly computerId: string;
  readonly agentKey: string;
  readonly modelSourceId: string;
  readonly model: string;
  readonly reasoningEffort: string;
  readonly speed: string;
  readonly compactThreshold: string;
}

interface RouterProfileDraft extends RouterProfileTarget {
  /** Baseline effort preserved across exploratory Agent/computer switches; updated only on explicit effort picks. */
  readonly carrySourceEffort: string;
  /** True while waiting for the destination catalog before deciding whether to carry carrySourceEffort. */
  readonly awaitingCarryCatalog: boolean;
}

function AccountRouterProfileFields({
  saved,
  embedded = false,
  onPrimarySaved,
  onCloseForAgentSources,
  openModelPickerToken,
  requestedModelPickerTab = null,
  switchTo = null,
  onSwitchCancelled,
}: {
  saved: AssistantRouterProfile;
  embedded?: boolean;
  onPrimarySaved?(saved: PrimaryRouterTarget): void;
  onCloseForAgentSources?(): void;
  openModelPickerToken?: number;
  requestedModelPickerTab?: string | null;
  switchTo?: PrimaryRouterTarget | null;
  onSwitchCancelled?(): void;
}) {
  const { t } = useDokodI18n();
  const assistant = useService(IAssistantService);
  const assistantState = useSnapshot(assistant.store);
  const routerProfile = useService(IAssistantRouterProfile);
  const profileState = useSnapshot(routerProfile.store);
  const agentPreference = useService(IAssistantAgentPreference);
  const prefState = useSnapshot(agentPreference.store);
  const workbench = useService(IAgentWorkbench);
  const management = useSnapshot(workbench.management.store);
  const computers = useComputers();
  void assistantState.routerThreadRevision;
  const { thread: currentRouter, snapshotAuthoritative } = useSnapshot(assistant.thread?.store ?? EMPTY_ROUTER_THREAD_STORE);
  const backupComputerId = routerBackupComputerId(saved);
  const usingBackup = Boolean(
    snapshotAuthoritative && currentRouter?.status === "open" && currentRouter.id === assistantState.currentRouterThreadId &&
    saved.backup && routerUsesBackup(currentRouter, backupComputerId, saved.backup),
  );

  const [draft, setDraft] = useState<RouterProfileDraft | null>(null);
  const officialLogin = useOfficialLoginDialog();
  const pickerRequest = useModelPickerRequest(openModelPickerToken, requestedModelPickerTab);
  const [apiKeyDialogOpen, setApiKeyDialogOpen] = useState(false);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const catalogAbortRef = useRef<AbortController | null>(null);
  const prefetchAbortRef = useRef<AbortController | null>(null);
  const prefetchedAgentsRef = useRef(new Set<string>());

  const activeComputerId = draft ? draft.computerId : saved.computerId;
  const activeAgentKey = draft ? draft.agentKey : saved.agentKey;
  const activeModelSourceId = draft ? draft.modelSourceId : saved.modelSourceId;
  const activeModel = draft ? draft.model : saved.model;
  const activeReasoningEffort = draft ? draft.reasoningEffort : saved.reasoningEffort;
  const activeSpeed = draft ? draft.speed : saved.speed;
  const activeCompactThreshold = draft ? draft.compactThreshold : (saved.compactThreshold || "0");

  const activeManaged = useMemo<ManagedAgent | null>(
    () =>
      activeComputerId && activeAgentKey
        ? workbench.management.agents(activeComputerId).find(item => item.ref.agentKey === activeAgentKey) ?? null
        : null,
    [activeComputerId, activeAgentKey, management.agentsByComputer, workbench.management],
  );
  const activeSourcesState = useSnapshot(activeManaged?.sources.store ?? EMPTY_ROUTER_SOURCES_STORE);
  const activeAccountState = useSnapshot(activeManaged?.account.store ?? EMPTY_ROUTER_ACCOUNT_STORE);
  const officialSignedOut = activeAccountState.status === "signed_out";

  const switchingComputer = activeComputerId !== saved.computerId;
  const switchingAgent = activeAgentKey !== saved.agentKey;
  const switchingTarget = switchingComputer || switchingAgent;
  const locked = profileState.saving || !!assistantState.command;
  const canSaveTarget =
    !!activeComputerId &&
    !!activeAgentKey &&
    !!activeModelSourceId &&
    !!activeModel &&
    !draft?.awaitingCarryCatalog;

  const savedComputer = useMemo(
    () => computers.find(computer => computer.computerId === saved.computerId) ?? null,
    [computers, saved.computerId],
  );
  const backupComputer = useMemo(
    () => computers.find(computer => computer.computerId === backupComputerId) ?? null,
    [backupComputerId, computers],
  );
  const primaryManaged = useMemo<ManagedAgent | null>(
    () =>
      saved.computerId && saved.agentKey
        ? workbench.management.agents(saved.computerId).find(item => item.ref.agentKey === saved.agentKey) ?? null
        : null,
    [saved.computerId, saved.agentKey, management.agentsByComputer, workbench.management],
  );
  const backupManaged = useMemo<ManagedAgent | null>(
    () =>
      backupComputerId && saved.backup?.agentKey
        ? workbench.management.agents(backupComputerId).find(item => item.ref.agentKey === saved.backup?.agentKey) ?? null
        : null,
    [backupComputerId, saved.backup?.agentKey, management.agentsByComputer, workbench.management],
  );
  const primaryAccountState = useSnapshot(primaryManaged?.account.store ?? EMPTY_ROUTER_ACCOUNT_STORE);
  const primarySourcesState = useSnapshot(primaryManaged?.sources.store ?? EMPTY_ROUTER_SOURCES_STORE);
  const backupAccountState = useSnapshot(backupManaged?.account.store ?? EMPTY_ROUTER_ACCOUNT_STORE);
  const backupSourcesState = useSnapshot(backupManaged?.sources.store ?? EMPTY_ROUTER_SOURCES_STORE);

  const loadAgentCatalog = useCallback(async (managed: ManagedAgent | null, force = false, targetSourceId?: string) => {
    catalogAbortRef.current?.abort();
    if (!managed) return;
    const controller = new AbortController();
    catalogAbortRef.current = controller;
    if (force) setManualRefreshing(true);
    try {
      if (!targetSourceId) {
        await managed.sources.readSources({ forceRefresh: force, signal: controller.signal });
      }
      if (controller.signal.aborted) return;
      const sources = targetSourceId
        ? managed.sources.store.sources.filter(source => source.modelSourceId === targetSourceId)
        : managed.sources.store.sources;
      await Promise.all(
        sources.map(source => managed.sources.refreshModels(source.modelSourceId, force, controller.signal)),
      );
    } catch {
      // Per-source catalog errors are reflected in activeSourcesState.
    } finally {
      if (force) setManualRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (management.directory.error) {
      void workbench.management.refresh();
    }
  }, [management.directory.error, workbench.management]);

  // Stale-while-revalidate all installed Agents once when the settings page opens:
  // cached sources & models render immediately and update in-place when fresh data arrives.
  useEffect(() => {
    const controller = new AbortController();
    prefetchAbortRef.current = controller;
    return () => {
      controller.abort();
      prefetchAbortRef.current = null;
      catalogAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const signal = prefetchAbortRef.current?.signal;
    if (!signal || signal.aborted) return;
    const candidates: ManagedAgent[] = [];
    for (const computer of computers) {
      for (const agent of workbench.management.agents(computer.computerId)) {
        const key = `${agent.ref.computerId}:${agent.ref.agentKey}`;
        if (prefetchedAgentsRef.current.has(key)) continue;
        const agentState = management.agentsByComputer[computer.computerId]?.[agent.ref.agentKey];
        if (agentState && agentState.management.state !== "installed") continue;
        prefetchedAgentsRef.current.add(key);
        candidates.push(agent);
      }
    }
    if (!candidates.length) return;
    void Promise.allSettled(
      candidates.map(async (managed) => {
        await managed.sources.refresh();
        if (signal.aborted) return;
        await Promise.allSettled(
          managed.sources.store.sources.map((source) =>
            managed.sources.refreshModels(source.modelSourceId, false, signal, { revalidate: true }),
          ),
        );
      }),
    );
  }, [computers, management.agentsByComputer, workbench.management]);

  const sortedSources = useMemo(
    () =>
      [...activeSourcesState.sources]
        .filter(source => !source.agentKey || source.agentKey === activeAgentKey)
        .sort((left, right) => routerSourceDisplayRank(left.kind) - routerSourceDisplayRank(right.kind)),
    [activeAgentKey, activeSourcesState.sources],
  );

  const modelsLoading =
    manualRefreshing ||
    (activeSourcesState.phase === "loading" && activeSourcesState.sources.length === 0) ||
    sortedSources.some(source => {
      const cat = activeSourcesState.modelCatalogs[source.modelSourceId];
      return Boolean(cat && (cat.phase === "loading" || (cat.refreshing && !(cat.models?.length))));
    });

  const baseModelGroups: AssistantModelGroupOption[] = useMemo(() => {
    const groups: AssistantModelGroupOption[] = sortedSources
      .filter(source => !officialSignedOut || source.kind !== "official_subscription")
      .map(source => routerModelGroup(activeAgentKey, source, activeSourcesState.modelCatalogs[source.modelSourceId], t));
    if (
      !switchingTarget &&
      activeModelSourceId &&
      !groups.some(group => group.value === activeModelSourceId)
    ) {
      groups.push({
        value: activeModelSourceId,
        label: t("common.threadSettings.currentSource"),
        models: activeModel ? [{ value: activeModel, label: activeModel }] : [],
        loading: false,
      });
    }
    return groups;
  }, [activeAgentKey, activeModel, activeModelSourceId, activeSourcesState.modelCatalogs, officialSignedOut, sortedSources, switchingTarget, t]);

  const isSameSavedModelTuple = useCallback(
    (agentKey: string, modelSourceId: string, model: string) =>
      Boolean(
        agentKey &&
          modelSourceId &&
          model &&
          agentKey === saved.agentKey &&
          modelSourceId === saved.modelSourceId &&
          model === saved.model,
      ),
    [saved.agentKey, saved.model, saved.modelSourceId],
  );

  // Auto-select a valid default model after switching Agent/computer once its
  // model catalog is ready, and resolve any carried reasoning effort against it.
  useEffect(() => {
    if (!draft) return;
    if (!activeManaged || activeSourcesState.phase === "error") {
      if (draft.awaitingCarryCatalog) {
        setDraft(prev => (prev ? { ...prev, awaitingCarryCatalog: false } : prev));
      }
      return;
    }
    if (activeSourcesState.phase !== "ready" || modelsLoading) return;
    const currentGroup = baseModelGroups.find(group => group.value === draft.modelSourceId && !group.error);
    const currentValid = Boolean(
      currentGroup &&
        draft.model &&
        // A locked model is kept only where it is already saved: switching it is the user's choice.
        currentGroup.models.some(item => item.value === draft.model &&
          (item.extraUsage !== "off" || isSameSavedModelTuple(draft.agentKey, draft.modelSourceId, draft.model))),
    );
    if (currentValid) {
      if (draft.awaitingCarryCatalog) {
        const resolvedEffort = isSameSavedModelTuple(draft.agentKey, draft.modelSourceId, draft.model)
          ? draft.carrySourceEffort
          : carryReasoningEffort(
              draft.carrySourceEffort,
              activeSourcesState.modelCatalogs[draft.modelSourceId]?.models.find(
                item => item.id === draft.model,
              ),
            );
        setDraft(prev =>
          prev && prev.computerId === draft.computerId && prev.agentKey === draft.agentKey &&
          prev.modelSourceId === draft.modelSourceId && prev.model === draft.model
            ? { ...prev, reasoningEffort: resolvedEffort, awaitingCarryCatalog: false }
            : prev,
        );
      }
      return;
    }

    const fallback = pickDefaultAgentModel(baseModelGroups, {
      agentKey: draft.agentKey,
      recommended: prefState.preference.resolved?.routerRecommended,
    });
    if (fallback && (fallback.modelSourceId !== draft.modelSourceId || fallback.model !== draft.model)) {
      const fallbackModel = activeSourcesState.modelCatalogs[fallback.modelSourceId]?.models.find(
        item => item.id === fallback.model,
      );
      setDraft(prev =>
        prev && prev.computerId === draft.computerId && prev.agentKey === draft.agentKey
          ? {
              ...prev,
              ...buildRouterModelSwitchPatch({
                modelSourceId: fallback.modelSourceId,
                model: fallback.model,
                previousReasoningEffort: prev.carrySourceEffort,
                targetModel: fallbackModel,
              }),
              reasoningEffort: isSameSavedModelTuple(prev.agentKey, fallback.modelSourceId, fallback.model)
                ? prev.carrySourceEffort
                : carryReasoningEffort(prev.carrySourceEffort, fallbackModel),
              awaitingCarryCatalog: false,
            }
          : prev,
      );
    } else if (draft.awaitingCarryCatalog) {
      setDraft(prev =>
        prev && prev.computerId === draft.computerId && prev.agentKey === draft.agentKey
          ? { ...prev, awaitingCarryCatalog: false }
          : prev,
      );
    }
  }, [activeManaged, activeSourcesState.modelCatalogs, activeSourcesState.phase, baseModelGroups, draft, isSameSavedModelTuple, modelsLoading, prefState.preference.resolved]);

  const computerInfo = useAssistantComputerInfo();
  const computerLabel = activeComputerId ? computerInfo.label(activeComputerId) : "";
  const agentOptions = useAssistantAgentOptions();
  const agentLabel =
    activeManaged?.label ||
    (activeAgentKey ? agentDisplayName(activeAgentKey, undefined, management.directory.catalog) : "") ||
    t("assistant.settings.modelConfig.noAvailableAgents");

  const selectedGroup = baseModelGroups.find(item => item.value === activeModelSourceId);
  const selectedCatalogModel = activeModelSourceId
    ? activeSourcesState.modelCatalogs[activeModelSourceId]?.models.find(item => item.id === activeModel)
    : undefined;
  const modelLabel = activeModel
    ? (selectedCatalogModel?.name || activeModel)
    : (modelsLoading ? t("assistant.settings.modelConfig.loading") : t("assistant.settings.modelConfig.selectModel"));

  const openAgentSources = () => {
    if (activeComputerId && activeAgentKey) {
      workbench.management.focus({ computerId: activeComputerId, agentKey: activeAgentKey });
    }
    onCloseForAgentSources?.();
    workbench.navigate("computers");
  };
  const handleStartOfficialLogin = () => {
    if (!activeComputerId || !activeAgentKey) return;
    const computer = computers.find(item => item.computerId === activeComputerId);
    officialLogin.start(activeManaged, Boolean(computer && computerOnline(computer)));
  };
  const handleOpenApiKeyDialog = () => {
    if (activeManaged) setApiKeyDialogOpen(true);
    else openAgentSources();
  };

  const activeOfficialLoginPending = useManagedOfficialLoginPending(activeManaged);
  const modelGroups: AssistantModelGroupOption[] = activeAgentKey
    ? arrangeModelSourceGroups({
        groups: baseModelGroups,
        loading: modelsLoading,
        officialLabel: t("common.chat.modelPicker.officialAccountTab"),
        officialPrompt: {
          title: t("common.chat.modelPicker.officialAccountPromptTitle", { agent: agentLabel }),
          description: t("common.chat.modelPicker.officialAccountPromptDescription"),
          actionLabel: activeOfficialLoginPending
            ? t("computers.management.card.signingInShort")
            : t("common.chat.modelPicker.officialAccountPromptAction"),
          icon: <AgentAvatar agentKey={activeAgentKey} label={agentLabel} size={18} />,
          onAction: handleStartOfficialLogin,
        },
        apiKeyLabel: t("common.chat.modelPicker.apiKeyTab"),
        apiKeyPrompt: {
          title: t("common.chat.modelPicker.apiKeyPromptTitle"),
          description: t("common.chat.modelPicker.apiKeyPromptDescription"),
          actionLabel: t("common.chat.modelPicker.apiKeyPromptAction"),
          icon: <ConnectorLinedIcon size={16} aria-hidden />,
          onAction: handleOpenApiKeyDialog,
        },
      })
    : baseModelGroups;

  const submitSave = useCallback(
    async (target: RouterProfileTarget) => {
      const result = await routerProfile.save({
        computerId: target.computerId,
        agentKey: target.agentKey,
        modelSourceId: target.modelSourceId,
        model: target.model,
        reasoningEffort: target.reasoningEffort,
        speed: target.speed,
        compactThreshold: target.compactThreshold || "0",
      });
      if (!result.ok) {
        if (result.error) toast.error(result.error);
        return;
      }
      setDraft(null);
      const savedProfile = result.state?.profile ?? target;
      rememberAgentModel({
        computerId: savedProfile.computerId,
        agentKey: savedProfile.agentKey,
        modelSourceId: savedProfile.modelSourceId,
        model: savedProfile.model,
      });
      assistant.syncRouterProfile(result.state?.profile ?? null);
      const savedManaged = workbench.management
        .agents(savedProfile.computerId)
        .find(item => item.ref.agentKey === savedProfile.agentKey);
      const savedAgentName =
        savedManaged?.label ||
        (savedProfile.agentKey
          ? agentDisplayName(savedProfile.agentKey, undefined, management.directory.catalog)
          : "") ||
        savedProfile.agentKey;
      toast.success(switchTo?.computerId === savedProfile.computerId
        ? t("common.chat.recovery.localSwitched", { computer: computerInfo.label(savedProfile.computerId) })
        : t("assistant.settings.modelConfig.primaryAgentUpdated", { name: savedAgentName }));
      onPrimarySaved?.({ computerId: savedProfile.computerId, agentKey: savedProfile.agentKey });
    },
    [assistant, computerInfo, management.directory.catalog, onPrimarySaved, routerProfile, switchTo, t, workbench.management],
  );

  const selectAgentTarget = (nextComputerId: string, nextAgentKey: string) => {
    if (nextComputerId === activeComputerId && nextAgentKey === activeAgentKey) return;
    routerProfile.dismissSaveError("primary");
    if (activeComputerId && activeAgentKey && activeModelSourceId && activeModel) {
      rememberAgentModel({
        computerId: activeComputerId,
        agentKey: activeAgentKey,
        modelSourceId: activeModelSourceId,
        model: activeModel,
      });
    }
    if (nextComputerId === saved.computerId && nextAgentKey === saved.agentKey) {
      setDraft(null);
      return;
    }
    const recalled = recallAgentModel({ computerId: nextComputerId, agentKey: nextAgentKey });
    const carryFrom = draft ? draft.carrySourceEffort : activeReasoningEffort;
    const sameSavedTuple = Boolean(
      recalled && isSameSavedModelTuple(nextAgentKey, recalled.modelSourceId, recalled.model),
    );
    const targetManaged = workbench.management.agents(nextComputerId).find(item => item.ref.agentKey === nextAgentKey);
    const targetCatalog = recalled && targetManaged
      ? targetManaged.sources.store.modelCatalogs[recalled.modelSourceId]
      : undefined;
    const targetCatalogReady =
      targetManaged?.sources.store.phase === "ready" && targetCatalog?.phase === "ready" && !targetCatalog.refreshing;
    const targetModel = targetCatalogReady
      ? targetCatalog.models.find(item => item.id === recalled?.model)
      : undefined;
    const resolvedEffort = sameSavedTuple
      ? carryFrom
      : targetModel
        ? carryReasoningEffort(carryFrom, targetModel)
        : "";
    const awaitingCarryCatalog = Boolean(carryFrom && !sameSavedTuple && !targetModel);
    setDraft({
      computerId: nextComputerId,
      agentKey: nextAgentKey,
      modelSourceId: recalled?.modelSourceId ?? "",
      model: recalled?.model ?? "",
      reasoningEffort: resolvedEffort,
      carrySourceEffort: carryFrom,
      awaitingCarryCatalog,
      speed: "",
      compactThreshold: "0",
    });
  };

  // Each opening mounts these fields anew, so the switch it asks for is applied once.
  useEffect(() => {
    if (switchTo) selectAgentTarget(switchTo.computerId, switchTo.agentKey);
  }, [switchTo]);

  const applyOfficialTarget = useCallback((target: OfficialUpgradeTarget) => {
    if (activeComputerId !== target.computerId || activeAgentKey !== target.agentKey) {
      selectAgentTarget(target.computerId, target.agentKey);
    } else {
      void loadAgentCatalog(activeManaged, true);
    }
    pickerRequest.requestOpen("official_subscription");
  }, [activeComputerId, activeAgentKey, activeManaged, loadAgentCatalog, pickerRequest.requestOpen]);

  const submitOptimistic = useCallback(
    async (patch: OptimisticRouterProfilePatch) => {
      const result = await routerProfile.applyOptimistic(patch);
      if (result.superseded) return;
      if (!result.ok) {
        if (result.error) toast.error(result.error, PRIMARY_PROFILE_SAVE_TOAST);
        return;
      }
      const savedProfile = result.state?.profile;
      if (savedProfile) {
        rememberAgentModel({
          computerId: savedProfile.computerId,
          agentKey: savedProfile.agentKey,
          modelSourceId: savedProfile.modelSourceId,
          model: savedProfile.model,
        });
      }
      assistant.syncRouterProfile(savedProfile ?? null);
      if (result.primarySettingsSaved) {
        toast.success(t("assistant.settings.modelConfig.primarySaved"), PRIMARY_PROFILE_SAVE_TOAST);
      }
    },
    [assistant, routerProfile, t],
  );

  const applyField = (patch: Partial<RouterProfileDraft>, options?: { readonly explicitEffort?: boolean }) => {
    if (switchingTarget) {
      setDraft(prev => {
        if (!prev) return prev;
        const clearsAwait = patch.model !== undefined || patch.modelSourceId !== undefined || options?.explicitEffort;
        return {
          ...prev,
          ...patch,
          ...(options?.explicitEffort ? { carrySourceEffort: patch.reasoningEffort ?? "" } : {}),
          ...(clearsAwait ? { awaitingCarryCatalog: false } : {}),
        };
      });
      return;
    }
    void submitOptimistic(patch);
  };

  const speedChoices = useMemo(
    () => normalizeSpeedChoices(selectedCatalogModel?.speeds),
    [selectedCatalogModel?.speeds],
  );
  const speedOffered = speedChoices.length > 1;
  const speedLabels = useMemo(
    () => ({
      standard: t("assistant.settings.modelConfig.speedStandard"),
      fast: t("assistant.settings.modelConfig.speedFast"),
      ultrafast: t("assistant.settings.modelConfig.speedUltrafast"),
    }),
    [t],
  );
  const currentTarget: RouterProfileTarget = {
    computerId: activeComputerId,
    agentKey: activeAgentKey,
    modelSourceId: activeModelSourceId,
    model: activeModel,
    reasoningEffort: activeReasoningEffort,
    speed: activeSpeed,
    compactThreshold: activeCompactThreshold,
  };

  const cancelSwitch = () => {
    routerProfile.dismissSaveError("primary");
    if (switchTo && onSwitchCancelled) onSwitchCancelled();
    else setDraft(null);
  };

  const handleSaveTarget = () => {
    if (!canSaveTarget) return;
    void submitSave(currentTarget);
  };

  const primaryProfileError = profileState.errorScope === "backup" ? "" : profileState.error;
  const backupProfileError = profileState.errorScope === "backup" ? profileState.error : "";
  const hasError = Boolean(primaryProfileError || activeSourcesState.error);
  const errorText = primaryProfileError || activeSourcesState.error;

  const directoryReady = management.directory.phase === "ready";
  const primaryManagedState = saved.computerId && saved.agentKey
    ? management.agentsByComputer[saved.computerId]?.[saved.agentKey] ?? null
    : null;
  const backupManagedState = backupComputerId && saved.backup?.agentKey
    ? management.agentsByComputer[backupComputerId]?.[saved.backup.agentKey] ?? null
    : null;
  const usageLimits = profileState.usageLimits;
  const primaryLimitedUntil = usageLimits?.computerId === saved.computerId
    ? usageLimits.untilBySource[saved.modelSourceId]
    : undefined;
  const backupLimitedUntil = saved.backup && usageLimits &&
    (usageLimits.backupComputerId ?? usageLimits.computerId) === backupComputerId
    ? usageLimits.untilBySource[saved.backup.modelSourceId]
    : undefined;
  const usagePauseLabel = (until: number | undefined) => until && until > Date.now()
    ? t("assistant.settings.modelConfig.sourceUsagePaused", {
        time: formatLocaleDateTime(until, usageResetTimeFormat),
      })
    : "";
  const primaryPauseLabel = usagePauseLabel(primaryLimitedUntil);
  const backupPauseLabel = usagePauseLabel(backupLimitedUntil);
  const primaryAvailability = evaluateRouterSlotAvailability({
    target: {
      computerId: saved.computerId,
      agentKey: saved.agentKey,
      modelSourceId: saved.modelSourceId,
      model: saved.model,
    },
    directoryReady,
    usageLimited: Boolean(primaryPauseLabel),
    computer: savedComputer,
    agent: primaryManagedState
      ? {
          availability: primaryManagedState.availability,
          accountStatus:
            primaryAccountState.status !== "unknown"
              ? primaryAccountState.status
              : primaryManagedState.management.account,
          sourceSummary: primaryManagedState.sourceSummary,
          sources: primarySourcesState,
        }
      : null,
    setupState: assistantState.agent?.setupState,
  });
  const backupAvailability = evaluateRouterSlotAvailability({
    target: saved.backup
      ? {
          computerId: backupComputerId,
          agentKey: saved.backup.agentKey,
          modelSourceId: saved.backup.modelSourceId,
          model: saved.backup.model,
        }
      : null,
    directoryReady,
    usageLimited: Boolean(backupPauseLabel),
    computer: backupComputer,
    agent: backupManagedState
      ? {
          availability: backupManagedState.availability,
          accountStatus:
            backupAccountState.status !== "unknown"
              ? backupAccountState.status
              : backupManagedState.management.account,
          sourceSummary: backupManagedState.sourceSummary,
          sources: backupSourcesState,
        }
      : null,
    conflictModelSourceId: saved.modelSourceId,
  });
  const primaryHeadingId = useId();
  const primaryAgentPickerId = useId();
  const backupHeadingId = useId();
  const primaryHeaderStatus = resolveRouterSlotHeaderStatus({
    slot: "primary",
    availability: primaryAvailability,
    hasError,
    saving: profileState.saving,
    switchingTarget,
  });
  const primaryStatusTitle =
    primaryHeaderStatus?.labelKey === "assistant.settings.modelConfig.statusUsageLimited"
      ? primaryPauseLabel
      : undefined;
  const backupSupersededByPrimary = isBackupSupersededByPrimaryDraft({
    savedComputerId: saved.computerId,
    savedBackupComputerId: saved.backup?.computerId ?? "",
    savedBackupModelSourceId: saved.backup?.modelSourceId ?? "",
    switchingTarget,
    activeComputerId,
    activeModelSourceId,
  });

  const cardClassName = embedded
    ? "flex min-w-0 flex-col rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)]"
    : "flex min-w-0 flex-col gap-7";
  const slotClassName = embedded ? "flex min-w-0 flex-col px-4 py-3.5" : "flex min-w-0 flex-col";

  const modelField = (
    <FormField label={t("assistant.settings.modelConfig.model")}>
      <AssistantModelPicker
        agentKey={activeAgentKey}
        groups={modelGroups}
        modelSourceId={activeModelSourceId}
        modelId={activeModel}
        modelLabel={modelLabel}
        sourceLabel={selectedGroup?.label}
        loading={modelsLoading}
        disabled={locked || !activeAgentKey}
        openRequested={pickerRequest.openRequested}
        onConsumeOpenRequest={pickerRequest.consumeOpen}
        requestedTab={pickerRequest.requestedTab}
        onConsumeRequestedTab={pickerRequest.consumeTab}
        onOpen={() => { if (!modelsLoading) void loadAgentCatalog(activeManaged, false); }}
        onRefresh={modelSourceId => void loadAgentCatalog(activeManaged, true, modelSourceId)}
        onRefreshExtraUsage={async (modelSourceId, wakeConfirmed) => activeManaged?.refreshExtraUsage(modelSourceId, wakeConfirmed)}
        onSelect={(modelSourceId, model) => {
          if (modelSourceId !== activeModelSourceId || model !== activeModel) {
            const carryFrom = draft ? draft.carrySourceEffort : activeReasoningEffort;
            const nextCatalogModel = activeSourcesState.modelCatalogs[modelSourceId]?.models.find(
              item => item.id === model,
            );
            const patch = buildRouterModelSwitchPatch({
              modelSourceId,
              model,
              previousReasoningEffort: carryFrom,
              targetModel: nextCatalogModel,
            });
            applyField(
              isSameSavedModelTuple(activeAgentKey, modelSourceId, model)
                ? { ...patch, reasoningEffort: carryFrom }
                : patch,
            );
          }
        }}
      />
    </FormField>
  );

  const reasoningField = (
    <FormField label={t("assistant.settings.modelConfig.reasoningEffort")}>
      <ReasoningDialPicker
        value={activeReasoningEffort}
        choices={selectedCatalogModel?.reasoningEfforts ?? []}
        known={selectedCatalogModel?.reasoningKnown === true}
        defaultValue={selectedCatalogModel?.defaultReasoningEffort}
        modelLabel={activeModel ? formatVersionedModelLabel(modelLabel, activeModel, selectedCatalogModel?.resolvedModel) : undefined}
        loading={modelsLoading}
        disabled={locked || !activeModel}
        ariaLabel={t("assistant.settings.modelConfig.selectReasoningAria")}
        defaultLabel={t("assistant.settings.modelConfig.reasoningDefault")}
        unsupportedTitle={t("assistant.settings.modelConfig.reasoningUnsupported")}
        loadingText={t("assistant.settings.modelConfig.loadingReasoning")}
        emptyKnownText={t("assistant.settings.modelConfig.noReasoningChoices")}
        emptyUnknownText={t("assistant.settings.modelConfig.noPresetReasoningChoices")}
        triggerClassName={fieldTriggerClassName}
        wrapperClassName="w-full"
        align={speedOffered ? "start" : "end"}
        onSelect={reasoningEffort => {
          if (reasoningEffort !== activeReasoningEffort) applyField({ reasoningEffort }, { explicitEffort: true });
        }}
      />
    </FormField>
  );

  const speedField = speedOffered ? (
    <FormField label={t("assistant.settings.modelConfig.speed")}>
      <SpeedPicker
        value={activeSpeed}
        choices={speedChoices}
        defaultValue={selectedCatalogModel?.defaultSpeed}
        disabled={locked || !activeModel}
        ariaLabel={t("assistant.settings.modelConfig.selectSpeedAria")}
        labels={speedLabels}
        triggerClassName={fieldTriggerClassName}
        onSelect={speed => {
          if (speed !== activeSpeed) applyField({ speed });
        }}
      />
    </FormField>
  ) : null;

  const primary = draft ?? saved;
  const backupAgentOptions = agentOptions.filter(option => !sameAgentRef(option, primary));
  const showBackupSection = Boolean(
    saved.backup || usingBackup || backupPauseLabel || backupAgentOptions.length,
  );

  return <div className="flex min-w-0 flex-col">
    <div className={cardClassName}>
      <section className={slotClassName} aria-labelledby={primaryHeadingId}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 sm:flex-nowrap">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <h3 id={primaryHeadingId} className="m-0 shrink-0 type-body-strong text-[var(--surface-ink)]">
              {t("assistant.settings.modelConfig.primaryAgent")}
            </h3>
            {primaryPauseLabel ? (
              <span role="status" className="type-meta text-[var(--status-warning-strong)] tabular-nums">
                {primaryPauseLabel}
              </span>
            ) : null}
          </div>
          <RouterSlotStatusIndicator status={primaryHeaderStatus} title={primaryStatusTitle} />
        </div>

        <div className="grid gap-3">
          <FormField label={t("assistant.settings.modelConfig.agent")} htmlFor={primaryAgentPickerId}>
            <AssistantAgentPicker
              id={primaryAgentPickerId}
              ariaLabel={t("assistant.settings.modelConfig.primaryAgent")}
              computerId={activeComputerId}
              agentKey={activeAgentKey}
              label={agentLabel}
              computerLabel={computerLabel}
              computerLocation={computerInfo.location(activeComputerId)}
              options={agentOptions}
              disabled={locked}
              onOpen={() => {
                void workbench.management.refresh();
                if (!modelsLoading) void loadAgentCatalog(activeManaged, false);
              }}
              onSelect={selectAgentTarget}
            />
          </FormField>
          {speedOffered ? (
            <>
              {modelField}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {reasoningField}
                {speedField}
              </div>
            </>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_140px]">
              {modelField}
              {reasoningField}
            </div>
          )}
        </div>

        <div className="mt-3 flex flex-col gap-3 empty:mt-0 empty:hidden">
          {switchingTarget ? (
            <div
              className="dokod-assistant-route-foot"
              data-dirty={canSaveTarget && !profileState.saving ? "true" : undefined}
            >
              {hasError ? (
                <p role="alert" className="m-0 min-w-0 flex-1 type-meta text-[var(--state-danger)]">
                  {errorText}
                </p>
              ) : switchingComputer ? (
                <p className="m-0 min-w-0 flex-1 type-meta text-[var(--surface-ink-2)]">
                  {t("assistant.settings.modelConfig.switchComputerNotice")}
                </p>
              ) : !activeModel ? (
                <p className="m-0 min-w-0 flex-1 type-meta text-[var(--surface-ink-2)]">
                  {t("assistant.settings.modelConfig.pickModelForNewAgent")}
                </p>
              ) : null}
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <Button variant="outline" size="sm" disabled={profileState.saving} onClick={cancelSwitch}>{t("assistant.settings.modelConfig.cancel")}</Button>
                <Button
                  size="sm"
                  disabled={profileState.saving || !canSaveTarget}
                  unsaved={canSaveTarget && !profileState.saving}
                  onClick={handleSaveTarget}
                >
                  <CheckIcon aria-hidden size={14} />
                  {profileState.saving ? t("assistant.settings.modelConfig.saving") : t("assistant.settings.modelConfig.save")}
                </Button>
              </div>
            </div>
          ) : hasError ? (
            <div role="alert" className="dokod-assistant-route-foot text-[var(--state-danger)] type-meta">
              <span className="min-w-0 flex-1">{errorText}</span>
              <div className="flex shrink-0 items-center gap-2">
                <Button variant="outline" size="sm" disabled={profileState.saving || profileState.refreshing} onClick={() => {
                  void routerProfile.refresh();
                  void loadAgentCatalog(activeManaged, true);
                }}>{t("assistant.settings.retry")}</Button>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {showBackupSection && !embedded ? <Separator /> : null}
      {showBackupSection ? (
        <section className={embedded ? `${slotClassName} border-t border-[var(--border-1)]` : slotClassName} aria-labelledby={backupHeadingId}>
          <RouterBackupFields
            key={saved.computerId}
            saved={saved}
            primary={primary}
            agentOptions={backupAgentOptions}
            headingId={backupHeadingId}
            availability={backupAvailability}
            pauseLabel={backupPauseLabel}
            profileError={backupProfileError}
            supersededByPrimary={backupSupersededByPrimary}
            inUse={usingBackup}
            statusNotice={
              backupPauseLabel ? (
                <div role="status" className="mb-2.5 grid gap-1 type-meta">
                  <p className="m-0 text-[var(--status-warning-strong)] tabular-nums">{backupPauseLabel}</p>
                </div>
              ) : null
            }
          />
        </section>
      ) : null}
    </div>

    <RouterOfficialLoginDialog
      open={officialLogin.open}
      onOpenChange={officialLogin.onOpenChange}
      thread={assistant.thread}
      routerComputerId={activeComputerId}
      focusInitialTarget
      offlineLoginRequestToken={officialLogin.offlineLoginToken}
      initialTarget={
        activeComputerId && activeAgentKey
          ? { computerId: activeComputerId, agentKey: activeAgentKey }
          : null
      }
      onReadyTarget={applyOfficialTarget}
    />
    {activeManaged ? (
      <AgentApiKeyDialog
        open={apiKeyDialogOpen}
        onOpenChange={setApiKeyDialogOpen}
        service={activeManaged.sources}
        account={workbench.management}
        onSourceReady={() => void loadAgentCatalog(activeManaged, true)}
      />
    ) : null}
  </div>;
}

function AssistantAgentPicker({
  id,
  ariaLabel,
  computerId,
  agentKey,
  computerLabel,
  computerLocation,
  label,
  options,
  disabled,
  onOpen,
  onSelect,
}: {
  id?: string;
  ariaLabel?: string;
  computerId: string;
  agentKey: string;
  computerLabel: string;
  computerLocation: "cloud" | "local";
  label: string;
  options: readonly { readonly computerId: string; readonly agentKey: string; readonly label: string; readonly computerLabel: string; readonly computerLocation: "cloud" | "local"; readonly unavailable: ComputerUnavailable | null }[];
  disabled: boolean;
  onOpen?(): void;
  onSelect(computerId: string, agentKey: string): void;
}) {
  const { t } = useDokodI18n();
  const unavailableText = useComputerUnavailableText();
  const selectedArtwork = agentKey ? resolveAgentArtwork(agentKey, "providerRail") : null;
  return (
    <DropdownMenu onOpenChange={open => { if (open) onOpen?.(); }}>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          id={id}
          type="button"
          className={fieldTriggerClassName}
          aria-label={ariaLabel ?? t("assistant.settings.modelConfig.selectAgentAria")}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {selectedArtwork ? <img src={selectedArtwork.url} alt="" aria-hidden="true" className="size-4 shrink-0 object-contain" draggable={false} /> : null}
            <OverflowTooltip label={label}>
              <span className={`min-w-0 truncate${agentKey ? "" : " text-[var(--text-tertiary)]"}`}>{label}</span>
            </OverflowTooltip>
            {computerId && agentKey ? (
              <AssistantComputerBadge label={computerLabel} location={computerLocation} />
            ) : null}
          </span>
          <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[max(340px,var(--radix-dropdown-menu-trigger-width))] max-w-[min(520px,calc(100vw-24px))]">
        {options.length ? (
          <DropdownMenuRadioGroup
            value={JSON.stringify([computerId, agentKey])}
            onValueChange={value => {
              const option = options.find(item => JSON.stringify([item.computerId, item.agentKey]) === value);
              if (option) onSelect(option.computerId, option.agentKey);
            }}
          >
            {options.map(option => {
              const artwork = resolveAgentArtwork(option.agentKey, "providerRail");
              const value = JSON.stringify([option.computerId, option.agentKey]);
              const unavailable = unavailableText(option.unavailable);
              return (
                <ComputerUnavailableHint key={value} text={unavailable}>
                  <DropdownMenuRadioItem value={value} disabled={!!unavailable} aria-description={unavailable}>
                    <img src={artwork.url} alt="" aria-hidden="true" className="size-4 shrink-0 object-contain" draggable={false} />
                    <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
                      <OverflowTooltip label={option.label}>
                        <span className="min-w-0 truncate">{option.label}</span>
                      </OverflowTooltip>
                      <AssistantComputerBadge label={option.computerLabel} location={option.computerLocation} />
                    </span>
                  </DropdownMenuRadioItem>
                </ComputerUnavailableHint>
              );
            })}
          </DropdownMenuRadioGroup>
        ) : (
          <p role="status" className="m-0 px-2 py-1.5 type-meta text-[var(--text-tertiary)]">{t("assistant.settings.modelConfig.emptyAgents")}</p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function useModelPickerRequest(openToken?: number, requestedTab: string | null = null) {
  const [openRequested, setOpenRequested] = useState(false);
  const [tab, setTab] = useState<string | null>(null);
  const handledTokenRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!openToken || handledTokenRef.current === openToken) return;
    handledTokenRef.current = openToken;
    setTab(requestedTab);
    setOpenRequested(true);
  }, [openToken, requestedTab]);
  const requestOpen = useCallback((nextTab: string | null = null) => {
    setTab(nextTab);
    setOpenRequested(true);
  }, []);
  const consumeOpen = useCallback(() => setOpenRequested(false), []);
  const consumeTab = useCallback(() => setTab(null), []);
  return { openRequested, requestedTab: tab, requestOpen, consumeOpen, consumeTab };
}

const EMPTY_MANAGED_ACCOUNT_STORE = proxy<{
  busy: string;
  login: { state: string } | null;
}>({ busy: "", login: null });

const EMPTY_MANAGED_STATE_STORE = proxy<{
  management: { state: ManagedAgent["store"]["management"]["state"] };
}>({ management: { state: "not_installed" } });

function useManagedOfficialLoginPending(managed: ManagedAgent | null | undefined): boolean {
  const accountState = useSnapshot(managed?.account?.store ?? EMPTY_MANAGED_ACCOUNT_STORE);
  const managedState = useSnapshot(managed?.store ?? EMPTY_MANAGED_STATE_STORE);
  const installed = Boolean(managed && isInstalled(managedState.management.state));
  const hasPendingLogin = accountState.login?.state === "pending";

  useEffect(() => {
    if (managed && installed && hasPendingLogin) return managed.observe();
  }, [managed, installed, hasPendingLogin]);

  return hasPendingLogin || accountState.busy === "login";
}

function useOfficialLoginDialog() {
  const [open, setOpen] = useState(false);
  const [offlineLoginToken, setOfflineLoginToken] = useState<number | undefined>(undefined);
  const onOpenChange = useCallback((next: boolean) => {
    setOpen(next);
    if (!next) setOfflineLoginToken(undefined);
  }, []);
  const start = useCallback((managed: ManagedAgent | null | undefined, online: boolean) => {
    setOpen(true);
    setOfflineLoginToken(undefined);
    if (managed) {
      void startOfficialLoginWithAutoOpen(managed.account, { mode: "default", online }).catch(
        () => undefined,
      );
    }
  }, []);
  return { open, offlineLoginToken, onOpenChange, start };
}

function useAssistantComputerInfo() {
  const directory = useComputers();
  return {
    label: (computerId: string): string => {
      const computer = directory.find(item => item.computerId === computerId);
      return computerTitle(computer ?? { computerId }, directory);
    },
    location: (computerId: string): "cloud" | "local" => {
      const computer = directory.find(item => item.computerId === computerId);
      return computer && isLocalComputer(computer.kind) ? "local" : "cloud";
    },
    unavailable: (computerId: string): ComputerUnavailable | null => {
      const computer = directory.find(item => item.computerId === computerId);
      return computer ? computerUnavailable(computer) : null;
    },
  };
}

/** Every selectable Agent on every computer; the caller subscribes to the Agent directory. */
function useAssistantAgentOptions() {
  const { management } = useService(IAgentWorkbench);
  const computers = useComputers();
  const computerInfo = useAssistantComputerInfo();
  return computers.flatMap(computer =>
    management.selectable(computer.computerId).map(agent => ({
      computerId: computer.computerId,
      agentKey: agent.ref.agentKey,
      label: agent.label,
      computerLabel: computerInfo.label(computer.computerId),
      computerLocation: computerInfo.location(computer.computerId),
      unavailable: computerUnavailable(computer),
    })),
  );
}

function AssistantComputerBadge({ label, location }: { label: string; location: "cloud" | "local" }) {
  const { t } = useDokodI18n();
  const LocationIcon = location === "local" ? LocalRuntimeLinedIcon : CloudRuntimeLinedIcon;
  return (
    <OverflowTooltip
      label={`${location === "local" ? t("assistant.settings.modelConfig.hostLocal") : t("assistant.settings.modelConfig.hostCloud")} - ${label}`}
      targetSelector=".truncate"
    >
      <span className="inline-flex min-w-10 max-w-full shrink-[9999] items-center gap-1 type-meta text-[var(--text-tertiary)]">
        <LocationIcon size={13} className="shrink-0 opacity-80" aria-label={location === "local" ? t("assistant.settings.modelConfig.hostLocalAria") : t("assistant.settings.modelConfig.hostCloudAria")} />
        <span className="min-w-0 truncate">{label}</span>
      </span>
    </OverflowTooltip>
  );
}
