import { createDecorator } from "@dokod/infra/di";

export interface BillingPreviewState {
  /** Whether the account's choice has been read. */
  readonly loaded: boolean;
  /** Whether the account can choose it now; the Developer settings show it only then. */
  readonly offered: boolean;
  /** The saved choice. */
  readonly enabled: boolean;
  /** The owner's latest choice while it is being saved; only the switch shows it. */
  readonly pendingEnabled?: boolean;
  readonly saving: boolean;
  readonly error: string;
}

/** The account's choice to have plan limits apply to it before they apply to everyone. */
export interface BillingPreviewService {
  readonly _serviceBrand: undefined;
  readonly store: BillingPreviewState;
  load(): Promise<void>;
  save(enabled: boolean): Promise<void>;
}

export const IBillingPreview = createDecorator<BillingPreviewService>("dokod-billing-preview");
