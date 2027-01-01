import type { DokodClient } from "@dokod/sdk";
import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import { IAutomations, type AutomationSummaryCatalog } from "./contract";
import { AutomationService } from "./application/automationsService";
import { createAutomationPort } from "./infrastructure/web/automationPort";

export function registerAutomationServices(
  registry: ServiceRegistry,
  dokod: DokodClient,
  input: {
    openThread(id: string): void;
    openRouterThread(routerConversationId: string, runId: string, signal: AbortSignal): Promise<void>;
    login(): void;
    openGitHubManageAccess?: (manageUrl: string) => void;
    summaryCatalog?: AutomationSummaryCatalog;
    subscribeRunChanged: (handlers: {
      apply(change: { automationId?: string; runId?: string }): void;
      reread(): void;
    }) => () => void;
    subscribeGitHubConnectionChanged?: (changed: () => void) => () => void;
  },
) {
  registry.registerInstance(
    IAutomations,
    new AutomationService(
      createAutomationPort(dokod),
      {
        openThread: input.openThread,
        openRouterThread: input.openRouterThread,
        login: input.login,
        openGitHubManageAccess: input.openGitHubManageAccess,
      },
      undefined,
      undefined,
      input.summaryCatalog,
      input.subscribeRunChanged,
      input.subscribeGitHubConnectionChanged,
    ),
    { ownership: ServiceOwnership.Owned },
  );
}
