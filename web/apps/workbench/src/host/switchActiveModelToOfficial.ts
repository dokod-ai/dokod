import type { AssistantScope } from "./assistant-scope";
import {
  assistantRouterAgentsFromProfile,
  resolveActiveRouterTarget,
  type AgentManagementService,
  type AgentRef,
} from "../modules/agent-management/contract";
import { IAssistantRouterProfile, IAssistantService } from "../modules/assistant/contract";
import type { SwitchActiveModelToOfficialResult } from "../shared/AssistantRoutingInlineLink";
import {
  buildRouterModelSwitchPatch,
  pickDefaultAgentModel,
  rememberAgentModel,
} from "../shared/chat/defaultModelSelection";

/**
 * Switches the active saved primary profile (or active unsaved draft when no
 * profile is saved) onto `target`'s `official_subscription` source without
 * waking sandboxes or rewriting running tasks.
 */
export async function switchActiveModelToOfficial({
  management,
  assistantScope,
  target,
}: {
  readonly management: AgentManagementService;
  readonly assistantScope: AssistantScope;
  readonly target: AgentRef;
}): Promise<SwitchActiveModelToOfficialResult> {
  const managed = management
    .agents(target.computerId)
    .find((item) => item.ref.agentKey === target.agentKey);
  if (!managed) return { ok: false };

  const findOfficial = () =>
    managed.sources.store.sources.find((source) => source.kind === "official_subscription");
  await managed.sources.refresh().catch(() => undefined);
  let officialSource = findOfficial();
  if (!officialSource) {
    await management.refreshComputer(target.computerId).catch(() => undefined);
    await managed.sources.refresh().catch(() => undefined);
    officialSource = findOfficial();
  }
  if (!officialSource) return { ok: false };

  await managed.sources.refreshModels(officialSource.modelSourceId, false).catch(() => undefined);
  const catalog = managed.sources.store.modelCatalogs[officialSource.modelSourceId];
  const models = catalog?.models ?? [];

  const container = assistantScope.open();
  const routerProfile = container.invokeFunction((accessor) =>
    accessor.get(IAssistantRouterProfile),
  );
  const assistant = container.invokeFunction((accessor) => accessor.get(IAssistantService));
  const profile = routerProfile.store.profile;
  const draftSelection = assistant.draft.store.selection;
  const activeTarget = resolveActiveRouterTarget(
    target,
    assistantRouterAgentsFromProfile(profile) ??
      (draftSelection.computerId && draftSelection.agentKey
        ? {
            primary: null,
            backup: null,
            draft: {
              computerId: draftSelection.computerId,
              agentKey: draftSelection.agentKey,
              modelSourceId: draftSelection.modelSourceId,
            },
          }
        : null),
  );
  if (!activeTarget) return { ok: false };

  const currentModel = activeTarget.kind === "primary" ? (profile?.model ?? "") : draftSelection.model;
  const currentSourceId =
    activeTarget.kind === "primary" ? (profile?.modelSourceId ?? "") : draftSelection.modelSourceId;
  // A model the plan does not include is the user's own choice: kept where it is already used, never switched to.
  const keptModel =
    currentModel &&
    models.some(
      (item) =>
        item.id === currentModel && (!item.extraUsage || currentSourceId === officialSource.modelSourceId),
    )
      ? currentModel
      : "";
  const picked =
    keptModel ||
    pickDefaultAgentModel([
      {
        value: officialSource.modelSourceId,
        kind: "official_subscription",
        defaultModelId: catalog?.defaultModelId,
        models: models.map((item) => ({ value: item.id, label: item.name || item.id, extraUsage: item.extraUsage })),
        error: catalog?.error || undefined,
      },
    ])?.model ||
    "";
  if (!picked) return { ok: false };

  if (activeTarget.kind === "primary") {
    const sameModel =
      profile?.modelSourceId === officialSource.modelSourceId && profile?.model === picked;
    const pickedModel = models.find((item) => item.id === picked);
    const patch = buildRouterModelSwitchPatch({
      modelSourceId: officialSource.modelSourceId,
      model: picked,
      previousReasoningEffort: profile?.reasoningEffort,
      targetModel: pickedModel,
    });
    const result = await routerProfile.applyOptimistic(
      sameModel
        ? { ...patch, reasoningEffort: profile?.reasoningEffort ?? "", speed: profile?.speed ?? "" }
        : patch,
    );
    if (!result.ok) {
      return { ok: false, error: result.error };
    }
    assistant.syncRouterProfile(result.state?.profile ?? null);
    void management.refresh({ silent: true });
  } else {
    await assistant.draft.refresh({ preserveDraft: true }).catch(() => undefined);
    assistant.draft.selectModel(officialSource.modelSourceId, picked);
  }

  rememberAgentModel({
    computerId: target.computerId,
    agentKey: target.agentKey,
    modelSourceId: officialSource.modelSourceId,
    model: picked,
  });
  return { ok: true, model: models.find((item) => item.id === picked)?.name || picked };
}
