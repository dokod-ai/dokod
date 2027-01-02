import type { DokodClient } from "@dokod/sdk";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import { carryReasoningEffort, type ReasoningEffortCapability } from "../../../shared/chat/defaultModelSelection";
import type { IAssistantService, RouterMigrationResult } from "../contract";
import { routerBackupComputerId } from "../domain/routerSlotAvailability";
import type { RouterProfileMigrationPort } from "./router-migration-service";

export interface RouterMigrationTarget {
  readonly computerId: string;
  readonly agentKey: string;
  readonly deletingComputerId?: string;
}

/** Points the Router at `input`, with the first model its Agent can use there. */
export async function migrateRouterTarget(
  dokod: Pick<DokodClient, "assistant" | "agentManage">,
  routerProfile: RouterProfileMigrationPort,
  currentAssistant: () => IAssistantService | null,
  input: RouterMigrationTarget,
): Promise<RouterMigrationResult> {
  const resolved = await resolveTargetConfiguration(
    dokod,
    input.computerId,
    input.agentKey,
  );
  if (!resolved.ok) {
    return { ok: false, error: resolved.error };
  }
  let savedProfile = routerProfile.store.profile;
  if (!savedProfile) {
    savedProfile = await dokod.assistant.routerProfile
      .get(new AbortController().signal)
      .then((reply) => reply.profile ?? null)
      .catch(() => null);
  }
  // A backup that stores no computer follows the primary's and does not
  // survive a move; one with its own stays unless that computer is deleted.
  const savedBackup =
    savedProfile?.backup?.computerId || savedProfile?.computerId === input.computerId
      ? savedProfile?.backup ?? null
      : null;
  const backupComputerId = savedProfile ? routerBackupComputerId(savedProfile) : "";
  const backupRunsOn = (computerId?: string, agentKey?: string) =>
    backupComputerId === computerId && savedBackup?.agentKey === agentKey;
  const backup =
    savedBackup &&
    backupComputerId !== input.deletingComputerId &&
    !backupRunsOn(savedProfile?.computerId, savedProfile?.agentKey) &&
    savedBackup.modelSourceId !== resolved.modelSourceId
      ? savedBackup
      : null;
  const sameModelTuple = Boolean(
    savedProfile &&
      savedProfile.agentKey === input.agentKey &&
      savedProfile.modelSourceId === resolved.modelSourceId &&
      savedProfile.model === resolved.model,
  );
  const reasoningEffort = sameModelTuple
    ? (savedProfile?.reasoningEffort ?? "")
    : carryReasoningEffort(savedProfile?.reasoningEffort, resolved.modelCapability);
  const saved = await routerProfile.save({
    computerId: input.computerId,
    agentKey: input.agentKey,
    modelSourceId: resolved.modelSourceId,
    model: resolved.model,
    reasoningEffort,
    speed: "",
    compactThreshold: "0",
    backup,
  });
  if (!saved.ok) {
    return {
      ok: false,
      error: saved.error || t("assistant.errors.dokodUnavailable"),
    };
  }
  const profile = saved.state?.profile ?? null;
  if (!profile || profile.computerId !== input.computerId || profile.agentKey !== input.agentKey) {
    return { ok: false, error: t("assistant.errors.selectTargetPrompt") };
  }
  const assistant = currentAssistant();
  assistant?.syncRouterProfile(profile);
  if (assistant) {
    void assistant.refresh();
  }
  return { ok: true };
}

/**
 * Resolves a bound source and model directly for the exact (computerId, agentKey)
 * without touching Home's shared settings draft or substituting another Agent.
 */
async function resolveTargetConfiguration(
  dokod: Pick<DokodClient, "agentManage">,
  computerId: string,
  agentKey: string,
): Promise<
  | {
      readonly ok: true;
      readonly modelSourceId: string;
      readonly model: string;
      readonly modelCapability?: ReasoningEffortCapability;
    }
  | { readonly ok: false; readonly error: string }
> {
  const signal = new AbortController().signal;
  try {
    const { modelSources: sources } = await dokod.agentManage.agentSources(
      computerId,
      agentKey,
      signal,
    );
    if (sources.length === 0) {
      return { ok: false, error: t("assistant.errors.selectTargetPrompt") };
    }
    let lastError = "";
    for (const source of sources) {
      try {
        const { models } = await dokod.agentManage.sourceModels(
          computerId,
          agentKey,
          source.modelSourceId,
          false,
          signal,
        );
        const firstEntry = models[0];
        const firstModel = firstEntry?.id?.trim();
        if (firstModel) {
          return {
            ok: true,
            modelSourceId: source.modelSourceId,
            model: firstModel,
            modelCapability: firstEntry,
          };
        }
      } catch (error) {
        lastError = errorMessage(error);
      }
    }
    return {
      ok: false,
      error: lastError || t("assistant.errors.selectTargetPrompt"),
    };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}
