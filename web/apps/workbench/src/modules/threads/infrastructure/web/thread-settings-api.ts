import { type ModelSource, type Thread, type SourceModelCatalog, type DokodClient } from "@dokod/sdk";
import { t } from "../../../../i18n";
import type { AgentManagementService, ManagedAgent, ReadonlyState } from "../../../agent-management/contract";
import {
  settingsThreadOf,
  type SettingsModelChoice,
  type SettingsThread,
  type SettingsSource,
} from "../../domain/thread-settings";
import {
  InvalidSettingsResponse,
  type ThreadSettingsPort,
} from "../../ports/thread-settings";

const OPAQUE_SOURCE_ID_RE =
  /^(?:[0-9a-f]{24,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

function readableSourceLabel(row: {
  readonly modelSourceId: string;
  readonly name?: string;
  readonly kind?: string;
}): string {
  const trimmed = row.name?.trim() ?? "";
  const opaque = !trimmed || trimmed === row.modelSourceId || OPAQUE_SOURCE_ID_RE.test(trimmed);
  if (row.kind === "official_subscription") {
    return opaque ? t("common.chat.modelSource.officialLabel") : trimmed;
  }
  return opaque ? t("common.threadSettings.currentSource") : trimmed;
}

function thread(value: Thread): SettingsThread {
  if (!value?.id || !value.agentKey || !value.agentComputerId)
    throw new InvalidSettingsResponse();
  return settingsThreadOf(value);
}

function findManagedAgent(
  management: Pick<AgentManagementService, "agents"> | undefined,
  computerId: string,
  agentKey: string,
): ManagedAgent | null {
  if (!management || !computerId || !agentKey) return null;
  return (
    management.agents(computerId).find((item) => item.ref.agentKey === agentKey) ??
    null
  );
}

function mapSource(row: ModelSource): SettingsSource {
  return {
    value: row.modelSourceId,
    label: readableSourceLabel(row),
    kind: row.kind,
    agentKey: row.agentKey,
  };
}

function mapModels(models: ReadonlyState<SourceModelCatalog["models"]>): SettingsModelChoice[] {
  return models.map((row) => ({
    value: row.id,
    label: row.name || row.id,
    resolvedModel: row.resolvedModel,
    extraUsage: row.extraUsage,
    reasoningKnown: row.reasoningKnown,
    reasoningEfforts: row.reasoningEfforts?.map((effort) => ({ ...effort })),
    defaultReasoningEffort: row.defaultReasoningEffort,
  }));
}

/** dokod-only metadata/settings endpoints. Page choices and error wording stay here. */
export function createWebThreadSettingsApi(
  client: Pick<DokodClient, "thread" | "agentManage">,
  management?: Pick<AgentManagementService, "agents">,
): ThreadSettingsPort {
  return {
    getThread: async (id, signal) =>
      thread(await client.thread.thread(id, signal)),
    peekModelCatalogs: (current) => {
      const snapshot = findManagedAgent(management, current.agentComputerId, current.agentKey)?.sources.store;
      if (!snapshot) return [];
      return snapshot.sources.flatMap(source => {
        const catalog = snapshot.modelCatalogs[source.modelSourceId];
        if (!catalog || (catalog.phase !== "ready" && !catalog.observedAt)) return [];
        return [{ ...mapSource(source), models: mapModels(catalog.models) }];
      });
    },
    listSources: async (current, signal, forceRefresh = false) => {
      const managed = findManagedAgent(management, current.agentComputerId, current.agentKey);
      if (managed) {
        const cached = await managed.sources.readSources({ forceRefresh, signal });
        if (cached) return cached.map(mapSource);
      }
      const response = await client.agentManage.agentSources(
        current.agentComputerId,
        current.agentKey,
        signal,
      );
      if (!signal.aborted) {
        const target = managed ?? findManagedAgent(management, current.agentComputerId, current.agentKey);
        target?.sources.seedSources(response);
      }
      return response.modelSources.map(mapSource);
    },
    listModels: async (current, modelSourceId, signal, forceRefresh = false) => {
      const managed = findManagedAgent(management, current.agentComputerId, current.agentKey);
      if (managed) {
        const cached = await managed.sources.readModels(modelSourceId, {
          forceRefresh,
          signal,
        });
        if (cached) return mapModels(cached.models);
      }
      const response = await client.agentManage.sourceModels(
        current.agentComputerId,
        current.agentKey,
        modelSourceId,
        forceRefresh,
        signal,
      );
      if (!signal.aborted) {
        const target = managed ?? findManagedAgent(management, current.agentComputerId, current.agentKey);
        target?.sources.seedModelCatalog(modelSourceId, response);
      }
      return mapModels(response.models);
    },
    save: async (id, values, signal) =>
      thread(
        await client.thread.updateThreadSettings(id, values, signal),
      ),
    moveExecution: async (id, target, signal) =>
      thread(await client.thread.moveExecution(id, target, signal)),
  };
}
