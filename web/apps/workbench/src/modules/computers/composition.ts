import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import type { AgentManagementService } from "../agent-management/contract";
import type { IComputerDirectory } from "../computer-directory/contract";
import { ComputersService, type GitHubConnectionUpdates } from "./application/computersService";
import type { AccountSkillUpdates } from "./application/managedSkillsService";
import { ConnectorGuidanceService } from "./application/connectorGuidance";
import { IConnectorGuidance, IComputers } from "./contract";
import type { ComputerPort } from "./ports/computerPort";

export { createWebComputerPort } from "./infrastructure/web/computerHttp";
export { createConnectorMCPCallback } from "./connectorCallbackComposition";

export function registerComputerServices(
  registry: ServiceRegistry,
  input: {
    port: ComputerPort;
    directory: IComputerDirectory;
    management: AgentManagementService;
    accountSkillUpdates: AccountSkillUpdates;
    gitHubConnectionUpdates?: GitHubConnectionUpdates;
  },
): void {
  const service = new ComputersService(
    input.port,
    input.directory,
    input.management,
    input.accountSkillUpdates,
    input.gitHubConnectionUpdates,
  );
  registry.registerInstance(
    IComputers,
    service,
    { ownership: ServiceOwnership.Owned },
  );
  registry.registerInstance(
    IConnectorGuidance,
    new ConnectorGuidanceService(input.port),
    { ownership: ServiceOwnership.Owned },
  );
}
