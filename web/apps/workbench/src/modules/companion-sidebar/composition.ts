import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import { CompanionSidebarService } from "./application/companionSidebarService";
import { ICompanionSidebar } from "./contract";

export function registerCompanionSidebarServices(registry: ServiceRegistry): ICompanionSidebar {
  const service = new CompanionSidebarService();
  registry.registerInstance(ICompanionSidebar, service, { ownership: ServiceOwnership.Owned });
  return service;
}
