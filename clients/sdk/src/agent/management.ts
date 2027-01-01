import { modelSourceOperations } from "./model-sources.js";
import type { AgentDirectory } from "./management-models.js";
import type { DokodTransport } from "../transport/client.js";
import { DokodClientError, DokodServerError } from "../transport/errors.js";
import type { AgentManageClient } from "./management-contract.js";
import type { AgentLogin, AgentLoginTerminal, AgentModelSources, AgentChangeRefusal, AgentManagement, InstallationAction, ModelSource, SourceModelCatalog } from "./management-models.js";

function list<T>(items: readonly T[] | undefined): T[] {
  if (items === undefined) return [];
  if (!Array.isArray(items))
    throw new DokodClientError(
      "Invalid list in an Agent response",
      200,
      "INVALID_RESPONSE",
    );
  return [...items];
}
export function createAgentManageClient(transport: DokodTransport<"agentManage">): AgentManageClient {
  const { api } = transport;
  return {
    ...modelSourceOperations(transport),
    async listAgents(signal: AbortSignal, computerId?: string) {
      const data = await api.listAgents<AgentDirectory>(signal, { query: { computerId: computerId || undefined } });
      return {
        agents: data.agents ?? [],
        catalog: list(data.catalog).map((entry) => ({
          ...entry,
          ...(entry.modelApis ? { modelApis: list(entry.modelApis) } : {}),
        })),
        defaultAgentKey: data.defaultAgentKey ?? "",
      };
    },
    installationActions: async (computerId, signal) => {
      let data: { actions?: Partial<InstallationAction>[] } | null;
      try {
        data = await api.listAgentInstallationActions<{ actions?: Partial<InstallationAction>[] }>(signal, {
          query: { computerId },
        });
      } catch (error) {
        if (error instanceof DokodServerError &&
            error.reason === "UNIMPLEMENTED") return [];
        throw error;
      }
      return list(data?.actions).map(value => ({
        id: value.id ?? "", agentKey: value.agentKey ?? "", kind: value.kind ?? "install", state: value.state ?? "failed",
        phase: value.phase ?? "", expiresAt: value.expiresAt ?? "", errorCode: value.errorCode ?? "",
      }));
    },
    logoutAgentAccount: (computerId, agentKey, signal, options = {}) =>
      api.logoutAgentAccount<AgentManagement>(signal, {
        body: { computerId, agentKey, interrupt: options.interrupt === true },
      }),
    refreshAgentUsageLimits: async (computerId, agentKey, wake, signal) => {
      const res = await api.refreshAgentUsageLimits<{ agent?: AgentManagement; refreshed?: boolean }>(signal, {
        body: { computerId, agentKey, wake },
      });
      if (!res.agent) {
        throw new DokodClientError("Invalid usage limits refresh response", 200, "INVALID_RESPONSE", true);
      }
      return { agent: res.agent, refreshed: res.refreshed === true };
    },
    startAgentLogin: (computerId, agentKey, methodId, signal, options = {}) =>
      api.startAgentLogin<AgentLogin>(signal, {
        body: { computerId, agentKey, methodId, interrupt: options.interrupt === true },
      }),
    agentLogin: (computerId, agentKey, login, signal) =>
      api.getAgentLogin<AgentLogin>(signal, { path: { loginId: login }, query: { computerId, agentKey } }),
    currentAgentLogin: async (computerId, agentKey, signal) =>
      (
        await api.getCurrentAgentLogin<{ login?: AgentLogin }>(signal, { query: { computerId, agentKey } })
      ).login ?? null,
    submitAgentLoginCode: (computerId, agentKey, login, code, signal) =>
      api.submitAgentLoginCode<AgentLogin>(signal, { path: { loginId: login }, body: { computerId, agentKey, code } }),
    cancelAgentLogin: (computerId, agentKey, login, signal) =>
      api.cancelAgentLogin<AgentLogin>(signal, { path: { loginId: login }, body: { computerId, agentKey } }),
    agentLoginTerminal: (computerId, agentKey, login, signal) =>
      api.createAgentLoginTerminal<AgentLoginTerminal>(signal, {
        path: { loginId: login },
        body: { computerId, agentKey },
      }),
    async agent(computerId, agentKey, signal) {
      const detail = await api.getAgent<{ computerId: string; agent: AgentManagement; modelSources?: ModelSource[] }>(signal, {
        query: { computerId, agentKey },
      });
      return { ...detail, modelSources: list(detail.modelSources) };
    },
    sourceModels: async (computerId, agentKey, modelSourceId, forceRefresh, signal) => {
      const value = await api.listAgentModels<SourceModelCatalog>(signal, {
        query: { computerId, agentKey, modelSourceId, forceRefresh: forceRefresh || undefined },
      });
      return {
        models: list(value.models),
        cached: value.cached ?? false,
        observedAt: value.observedAt ?? "",
        defaultModelId: value.defaultModelId ?? "",
      };
    },
    agentSources: async (computerId, agentKey, signal) => {
      const value = await api.getAgentModelSources<Partial<AgentModelSources>>(signal, { query: { computerId, agentKey } });
      return { modelSources: list(value.modelSources) };
    },
    setAgentSources: async (computerId, agentKey, input, signal) => {
      const value = await api.putAgentModelSources<Partial<AgentModelSources>>(signal, { body: { computerId, agentKey, ...input } });
      return { modelSources: list(value.modelSources) };
    },
    install: (computerId, agentKey, signal, options = {}) =>
      api.installAgent<AgentManagement>(signal, { body: { computerId, agentKey, interrupt: options.interrupt === true } }),
    upgrade: (computerId, agentKey, signal) =>
      api.upgradeAgent<AgentManagement>(signal, { body: { computerId, agentKey } }),
    uninstall: (computerId, agentKey, signal, options = {}) =>
      api.uninstallAgent<AgentManagement>(signal, {
        query: {
          computerId,
          agentKey,
          interrupt: options.interrupt || undefined,
          clearRouterProfile: options.clearRouterProfile || undefined,
        },
      }),
  };
}

/**
 * The stable refusal of an Agent change, read from the Server's reason; null
 * for any other failure. Nothing was changed for either code.
 */
export function agentChangeRefusal(error: unknown): AgentChangeRefusal | null {
  if (!(error instanceof DokodServerError)) return null;
  if (error.reason === "AGENT_BUSY") return { code: "AGENT_BUSY" };
  return null;
}
