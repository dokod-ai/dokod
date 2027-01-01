import type { DokodClient } from "@dokod/sdk";
import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";

import { CloudBrowserService, type ThreadAgentResolver } from "./application/cloudBrowserService";
import { BrowserSignInService } from "./application/signInService";
import { IBrowserSignIns, ICloudBrowser } from "./contract";

export function registerCloudBrowserServices(
  registry: ServiceRegistry,
  browser: DokodClient["browser"],
  onTabsChanged: (changed: () => void) => () => void,
  threadAgents?: ThreadAgentResolver,
): void {
  registry.registerInstance(ICloudBrowser, new CloudBrowserService(browser, onTabsChanged, threadAgents), {
    ownership: ServiceOwnership.Owned,
  });
  registry.registerInstance(IBrowserSignIns, new BrowserSignInService(browser), { ownership: ServiceOwnership.Owned });
}
