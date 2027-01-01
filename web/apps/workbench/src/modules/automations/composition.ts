import type { DokodClient } from "@dokod/sdk";
import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import { IAutomationSummaryCatalog } from "./contract";
import { AutomationSummaryCatalogService } from "./application/automationSummaryCatalog";

export function registerAutomationSummaryCatalog(
  registry: ServiceRegistry,
  automations: DokodClient["automation"],
): void {
  registry.registerInstance(
    IAutomationSummaryCatalog,
    new AutomationSummaryCatalogService(automations),
    { ownership: ServiceOwnership.Owned },
  );
}
