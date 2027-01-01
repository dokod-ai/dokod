import type { AccountSettings } from "@dokod/sdk";

export type BillingPreviewSettings = Pick<AccountSettings, "billingPreviewOffered" | "billingPreview">;

export interface BillingPreviewPort {
  read(signal: AbortSignal): Promise<BillingPreviewSettings>;
  save(enabled: boolean, signal: AbortSignal): Promise<BillingPreviewSettings>;
}
