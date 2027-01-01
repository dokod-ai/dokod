import { SyncDescriptor, type ServiceRegistry } from "@dokod/infra/di";
import { IBillingPreview } from "./contract";
import { BillingPreviewService } from "./application/billingPreviewService";
import type { BillingPreviewPort } from "./ports/billingPreviewPort";

export function registerBillingPreviewServices(
  registry: ServiceRegistry,
  port: BillingPreviewPort,
  refreshMinutes: () => Promise<void>,
): void {
  registry.register(IBillingPreview, new SyncDescriptor(BillingPreviewService, [port, refreshMinutes]));
}
