import type { AutomationEventType } from "./models.js";
import type { DokodTransport } from "../transport/client.js";
export interface GitHubEventRepository {
  id: string;
  repositoryId: string;
  name: string;
  status: string;
  revision: string;
  hookId: string;
  private: boolean;
}
export function createAutomationGitHubClient(transport: DokodTransport<"automation">) {
  const { api } = transport;
  return {
    connect: (repositoryId: string, signal: AbortSignal) =>
      api.connectGitHubRepository<GitHubEventRepository>(signal, { body: { repositoryId } }),
    async repositories(signal: AbortSignal) {
      const result = await api.listGitHubRepositories<{ repositories?: GitHubEventRepository[] }>(signal);
      return result.repositories ?? [];
    },
    async disconnect(id: string, signal: AbortSignal): Promise<{ webhookDeleted: boolean }> {
      const res = await api.disconnectGitHubRepository<{ webhookDeleted?: boolean }>(signal, { path: { id } });
      return { webhookDeleted: Boolean(res?.webhookDeleted) };
    },
    repair: (id: string, signal: AbortSignal) =>
      api.repairGitHubRepositoryWebhook<GitHubEventRepository>(signal, { path: { id }, body: {} }),
    catalog: (signal: AbortSignal) =>
      api.getAutomationEventCatalog<{
        available: boolean;
        unavailableReason: string;
        triggers: AutomationEventType[];
      }>(signal),
  };
}
