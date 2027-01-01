import { SyncDescriptor, type ServiceRegistry } from "@dokod/infra/di";
import { IUnreadRecaps } from "./contract";
import { UnreadRecapsService } from "./application/unreadRecapsService";
import type { UnreadRecapsPort } from "./ports/unreadRecapsPort";

export function registerUnreadRecapServices(registry: ServiceRegistry, port: UnreadRecapsPort): void {
  registry.register(IUnreadRecaps, new SyncDescriptor(UnreadRecapsService, [port]));
}
