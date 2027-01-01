import type { PaymentReturn } from "../../../shared/paymentReturn";
import type { AccountCenterClient } from "@dokod/sdk/account-center";
import type { MachineMinutes, MachineMinutesUsage } from "../domain/credits";
import type { PlanTiers } from "../domain/plans";
import type { TokenUsageOverview } from "../domain/tokenTrend";
import type { TokenPeriod } from "../domain/tokenUsage";
import type { AccountTokenUsage } from "@dokod/sdk";

export interface CenterBrowser {
  now(): Date;
  orderKey(): string;
  reserveTab(): { go(url: string): boolean; cancel(): void };
  /** True when new windows open in the system browser instead of a popup handle. */
  opensExternally(): boolean;
  openExternal(url: string): void;
  /** Runs `action` every time the user comes back to this page, until `signal` aborts. */
  whenBack(action: () => void, signal: AbortSignal): void;
  /** Hears payment pages that came back in another tab; `handle` answers whether this page opened that one. */
  onPaymentReturn(handle: (payment: PaymentReturn) => boolean, signal: AbortSignal): void;
  /** Resolves once the file is saved or not, or the browser took it over. */
  saveCsv(name: string, csv: string): Promise<unknown>;
}
/** dokod's own reads for the plan and usage views; none wakes a computer. */
export interface PlanUsagePort {
  /** The published plan tiers; public, read signed out too. */
  plans(signal: AbortSignal): Promise<PlanTiers>;
  /** The account's machine minutes against its plan; null while dokod only counts them. */
  machineMinutes(signal: AbortSignal): Promise<MachineMinutes | null>;
  /** Where those minutes went, by day and by computer; null while dokod only counts them. */
  machineMinutesUsage(signal: AbortSignal): Promise<MachineMinutesUsage | null>;
  /** The tokens the account's Agents used, by day, model and conversation. */
  tokenUsage(days: TokenPeriod, signal: AbortSignal): Promise<AccountTokenUsage>;
  /** The last 30 days split into the Router's own tokens and those of its Tasks. */
  tokenOverview(signal: AbortSignal): Promise<TokenUsageOverview>;
  /** Continues the queued inputs the plan held back; refused while it still would. */
  resumeBlockedInputs(signal: AbortSignal): Promise<void>;
}
export type AccountCenterPort = AccountCenterClient & PlanUsagePort;
