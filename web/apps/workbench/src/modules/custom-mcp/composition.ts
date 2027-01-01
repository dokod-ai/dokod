import type { DokodClient } from "@dokod/sdk";
import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import { CustomMCPService } from "./application/customMcpService";
import { ICustomMCP } from "./contract";

export function registerCustomMCPServices(registry: ServiceRegistry, dokod: Pick<DokodClient, "customMCP">) {
  const service = new CustomMCPService(dokod.customMCP);
  registry.registerInstance(ICustomMCP, service, { ownership: ServiceOwnership.Owned });
  return service;
}
