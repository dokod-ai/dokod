import type { AccountCredits, MachineMinutes, MachineMinutesUsage } from "../domain/credits";
import type { PlanTiers } from "../domain/plans";
import type { TokenUsageOverview } from "../domain/tokenTrend";
import type { TokenPeriod } from "../domain/tokenUsage";
import type { AccountTokenUsage } from "@dokod/sdk";

export interface LoginClaimResult {
  readonly creditsChanged: boolean;
}

export interface AccountCreditsPort {
  read(signal: AbortSignal): Promise<AccountCredits>;
  /** The machine minutes the account is held to; null while dokod only counts them. Never wakes a computer. */
  readMachineMinutes(signal: AbortSignal): Promise<MachineMinutes | null>;
  /** Where those minutes went, by day and by computer; null while dokod only counts them. */
  readMachineMinutesUsage(signal: AbortSignal): Promise<MachineMinutesUsage | null>;
  /** The tokens the account's Agents used; for display only. Never wakes a computer. */
  readTokenUsage(days: TokenPeriod, signal: AbortSignal): Promise<AccountTokenUsage>;
  /** Those of the last 30 days, the Router's own apart from its Tasks'. Never wakes a computer. */
  readTokenOverview(signal: AbortSignal): Promise<TokenUsageOverview>;
  /** dokod's published plan tiers; public and never wakes a computer. */
  readPlans(signal: AbortSignal): Promise<PlanTiers>;
  /** Idempotent first-login grant; a repeat call grants nothing. */
  claimLoginReward(signal: AbortSignal): Promise<LoginClaimResult>;
  /** Continues the queued inputs the plan held back; refused while it still would. */
  resumeBlockedInputs(signal: AbortSignal): Promise<void>;
}

/** The account's Cloud Computers that are running now, as the computer directory knows them. Never wakes one. */
export interface RunningComputersPort {
  /** Memory of each; 0 when unknown. */
  memoryMib(): readonly number[];
  subscribe(changed: () => void): () => void;
}

/** Shows credits notices and remembers, per browser, which ones were shown. */
export interface CreditsNoticePort {
  shown(key: string): boolean;
  remember(key: string): void;
  /** Answers how to take the notice away. */
  show(notice: { message: string; action: string; run(): void }): () => void;
  /** Says why something the user just did was refused. */
  error(message: string): void;
}

export interface CreditsVisibilityPort {
  observe(element: Element, changed: (visible: boolean) => void): () => void;
  onForeground(changed: (foreground: boolean) => void): () => void;
}
