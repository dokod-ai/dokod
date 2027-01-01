import { createDecorator } from "@dokod/infra/di";
import type { AccountCenterSession } from "./application/accountCenterSession";
import type { CenterEntry, UsageTab, View } from "./domain/center";
import type { AccountCreditsState, ComputerUsage } from "./domain/credits";
import type { UpgradePoint } from "../../shared/planUpgrade";
import type { PaymentReturn } from "../../shared/paymentReturn";

export { freePlanTerms, trialStanding, type AccountCreditsState, type FreePlanTerms } from "./domain/credits";
export type { ComputerSizeOffer, PlanTier, PlanTiers } from "./domain/plans";
export type { CenterEntry } from "./domain/center";
export type { PaymentReturn } from "../../shared/paymentReturn";

export interface AccountCreditsService {
  readonly _serviceBrand: undefined;
  readonly store: AccountCreditsState;
  readonly panel: {
    /** The full-screen plans dialog is open. */
    plans: boolean;
    /** The standalone top-up dialog is open. */
    topup: boolean;
    usageTab: UsageTab;
    /** The computer whose periods the usage page shows in place of its tabs. */
    usageComputer: ComputerUsage | null;
    ready: boolean;
    failed: boolean;
  };
  readonly session: AccountCenterSession | null;
  /** Loads what the entry shows before it is opened. */
  preloadCenter(entry: View | "offer" | "badge"): void;
  /** Opens the plans dialog, or top-up over the current surface. `from` is null when going back there from a checkout. */
  openCenter(entry: CenterEntry, from: UpgradePoint | null): void;
  closePlans(): void;
  closeTopUp(): void;
  selectUsageTab(tab: UsageTab): void;
  showUsageComputer(computer: ComputerUsage | null): void;
  showUsage(shown: boolean, view?: "usage" | "billing"): void;
  retryCenter(): void;
  /** Takes over a payment page that came back with no other page following it. */
  resumePayment(payment: PaymentReturn): void;
  observe(element: Element): () => void;
  refresh(): Promise<void>;
  /** Reads dokod's published plan tiers into `store.plans` once; public and never wakes a computer. */
  loadPlans(): Promise<void>;
  /** Hides the time left warning until its next stage. */
  dismissTimeLeft(): void;
  /** Claims the first-login grant once per account scope, then re-reads the balance when it may have changed. */
  claimLoginReward(): Promise<void>;
}

export const IAccountCredits = createDecorator<AccountCreditsService>("dokod-account-credits");
