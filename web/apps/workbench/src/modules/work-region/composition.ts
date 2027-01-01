import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import type { IComputerDirectory } from "../computer-directory/contract";
import { IWorkRegion } from "./contract";
import { WorkRegionService } from "./application/workRegionService";
import type { WorkRegionPort } from "./ports/workRegionPort";

export function registerWorkRegionServices(
  registry: ServiceRegistry,
  port: WorkRegionPort,
  computers: IComputerDirectory,
): WorkRegionService {
  const service = new WorkRegionService(port, computers);
  registry.registerInstance(IWorkRegion, service, { ownership: ServiceOwnership.Owned });
  return service;
}
