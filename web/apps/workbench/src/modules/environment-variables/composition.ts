import type { DokodClient } from "@dokod/sdk";
import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import { IEnvironmentVariable } from "./contract";
import { EnvironmentVariableService } from "./application/environmentVariableService";
export function registerEnvironmentVariableServices(registry: ServiceRegistry, api: DokodClient["environmentVariable"]) {
  const service = new EnvironmentVariableService(api);
  registry.registerInstance(IEnvironmentVariable, service, { ownership: ServiceOwnership.Owned });
  return service;
}
