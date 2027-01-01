import { SyncDescriptor, type ServiceRegistry } from "@dokod/infra/di";
import { DesktopUpdater } from "./application/desktopUpdate.ts";
import { desktopUpdaterBridge, IDesktopUpdate } from "./contract.ts";

export function registerDesktopUpdate(registry: ServiceRegistry) {
  const bridge = desktopUpdaterBridge();
  if (bridge) registry.register(IDesktopUpdate, new SyncDescriptor(DesktopUpdater, [bridge]));
}
