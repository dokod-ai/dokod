import { createElement } from "react";
import { ModelLabel } from "../shared/chat/ModelLabel";
import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../i18n";
import type { AgentWorkbenchService } from "../modules/agent/contract";
import { agentDisplayName, sameAgentRef } from "../modules/agent-management/contract";
import type { AssistantRouterProfileController } from "../modules/assistant/contract";
import { agentSignedInToastId, primaryConfiguredToastId } from "../shared/agentSignInToast";
import { formatVersionedModelLabel, shortModelLabel } from "../shared/chat/compactModelLabel";

/** Long enough to read the Agent and model and reach for the action. */
const noticeDurationMs = 10_000;

/** Tells the owner which Agent and model the server chose for doko on their first sign-in. */
export function observeInitialPrimary({ routerProfile, workbench, onChange }: {
  routerProfile: Pick<AssistantRouterProfileController, "store" | "refresh">;
  workbench: Pick<AgentWorkbenchService, "onRealtimeHint" | "management">;
  onChange(): void;
}): () => void {
  let active = true;
  const show = async () => {
    await routerProfile.refresh({ silent: true });
    // A read already under way may have started before the profile was saved.
    if (!routerProfile.store.profile) await routerProfile.refresh({ silent: true });
    const { profile } = routerProfile.store;
    if (!active || !profile) return;
    const managed = workbench.management.agents(profile.computerId).find(({ ref }) => sameAgentRef(ref, profile));
    const resolvedModel = managed?.sources.store.modelCatalogs[profile.modelSourceId]
      ?.models.find(({ id }) => id === profile.model)?.resolvedModel;
    // It replaces the sign-in notice of the same Agent.
    toast.dismiss(agentSignedInToastId(profile));
    const name = formatVersionedModelLabel(profile.model, profile.model, resolvedModel);
    const notice = (model: string) => t("assistant.settings.modelConfig.initialPrimaryConfigured", {
      agent: agentDisplayName(profile.agentKey, managed?.label),
      model,
    });
    toast.success(createElement(ModelLabel, {
      label: notice(name),
      display: notice(shortModelLabel(name)),
      title: name,
    }), {
      id: primaryConfiguredToastId(profile),
      duration: noticeDurationMs,
      action: { label: t("assistant.settings.modelConfig.changePrimary"), onClick: onChange },
    });
  };
  const stop = workbench.onRealtimeHint("dokod.router.state.changed", {
    apply: ({ initialProfile }) => {
      if (initialProfile) void show();
    },
    // A missed notice stays missed: the home page shows the saved Agent and model.
    reread: () => {},
  });
  return () => {
    active = false;
    stop();
  };
}
