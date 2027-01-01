import { SyncDescriptor, type ServiceRegistry } from "@dokod/infra/di";
import type { IComputerDirectory } from "../computer-directory/contract";
import { IAgentManagement } from "./contract";
import { AgentManagementService } from "./application/agentManagementService";
import type { AgentManagementPort } from "./ports/agentManagementPort";
import { createWebAgentLoginTerminal } from "./infrastructure/web/agentLoginTerminal";
export { createWebAgentManagementPort } from "./infrastructure/web/agentManagementHttp";
export function registerAgentManagementServices(
  registry: ServiceRegistry,
  input: { computers: IComputerDirectory; port: AgentManagementPort },
): void {
  registry.register(
    IAgentManagement,
    new SyncDescriptor(AgentManagementService, [
      input.computers,
      input.port,
      createWebAgentLoginTerminal(),
    ]),
  );
}
