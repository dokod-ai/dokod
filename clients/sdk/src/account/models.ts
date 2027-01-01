/** dokod-owned wire values. */
export interface Account {
  id: string;
  displayName: string;
  avatarUrl: string;
}
/** A paid plan, a dokod team account, an invited tester, or none of them. */
export type AccountType = "member" | "internal" | "beta" | "standard";
/** The caller's own dokod settings, the same on every page and device. */
export interface AccountSettings {
  /** Whether the caller can turn `billingPreview` on now; hide the setting otherwise. */
  billingPreviewOffered: boolean;
  /** Machine minutes and plan limits apply to the caller because it chose so. */
  billingPreview: boolean;
  /** Native next-prompt suggestions are enabled in the composer after completed Turns. Defaults to true. */
  promptSuggestionsEnabled: boolean;
  /** New `UnreadRecap`s are written for the main conversation. Defaults to true. */
  unreadRecapEnabled: boolean;
  /** Version of the AI data notice the caller agreed to; 0 when it never agreed or withdrew. Ask again when the page's notice is newer. */
  aiDataConsentVersion: number;
  /** What the caller is to dokod, for choosing guidance; empty when it could not be read or this client does not know it. */
  accountType: AccountType | "";
  /** Whether the caller may create Cloud Computers; those it already owns work either way. The server still decides. */
  canCreateCloudComputer: boolean;
}
/** Cloud Computer machine minutes (in_use minutes weighted by size) against the plan's allowance. */
export interface AccountMachineMinutes {
  plan: string;
  allowanceMinutes: number;
  usedMinutes: number;
  exhausted: boolean;
  /** Exhausted computers are refused; false while the allowance is only counted. */
  enforced: boolean;
  leftMinutes: number;
  /** Minutes beyond the grants not yet collected from credits. */
  overageMinutes: number;
  /** When the paid plan's monthly minutes reset; null on the free plan. */
  windowEnd: string | null;
  /** Days the free plan's signup minutes last from the first start of a Cloud Computer; 0 without an end and on a paid plan. */
  trialDays: number;
  /** When those minutes end, or ended; null before the first start. */
  trialEndsAt: string | null;
  /** Credits last did not cover overage. */
  creditsShort: boolean;
  /** A paid trial of the plan: its minutes and limits are the trial's, and `windowEnd` is when the trial ends. */
  paidTrial: boolean;
  limits: AccountPlanLimits;
}
/** Where the account's machine minutes of the current window went, by day in the time zone asked for and by Cloud Computer. */
export interface AccountMachineMinutesUsage {
  windowStart: string;
  /** When the monthly minutes reset; null on the free plan. */
  windowEnd: string | null;
  allowanceMinutes: number;
  usedMinutes: number;
  overageMinutes: number;
  /** Credits collected for overage in this window, a decimal string. */
  overageCredits: string;
  /** Days of the window up to today, oldest first. */
  days: readonly { date: string; minutes: number }[];
  /** Cloud Computers with usage in the window, most minutes first; deleted ones included. */
  computers: readonly AccountMachineMinutesComputer[];
}
/** The machine minutes one Cloud Computer used in the current window. */
export interface AccountMachineMinutesComputer {
  computerId: string;
  name: string;
  /** Size, for example 4C8G. */
  spec: string;
  minutes: number;
  /** Unweighted time in use across the full window. */
  runtimeMillis: number;
  /** Machine minutes one minute of it uses. */
  weight: number;
  /** When it was in use, newest first. */
  periods: readonly MachineMinutesPeriod[];
}
/** One stretch of a Cloud Computer's use. */
export interface MachineMinutesPeriod {
  startedAt: string;
  /** Now while ongoing. */
  endedAt: string;
  /** 0 is less than one. */
  minutes: number;
  ongoing: boolean;
}
/** The tokens the account's Agents used in the last days, for display; nothing is charged by it. */
export interface AccountTokenUsage {
  /** First and last day covered, YYYY-MM-DD in the time zone asked for. */
  firstDate: string;
  lastDate: string;
  /** By day, Agent, model and kind of model source, oldest day first; days without usage have no entry. */
  entries: readonly AccountTokenUsageEntry[];
  /** The conversations that used the most, most first, at most 20; a Task includes its SubTasks. */
  conversations: readonly AccountTokenUsageConversation[];
}
/** Four counters that never overlap; their sum is the total. */
export interface TokenCounts {
  /** Input neither read from nor written to a cache. */
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}
export interface AccountTokenUsageEntry {
  date: string;
  agentKey: string;
  /** Empty when unknown. */
  model: string;
  /** Kind of the source when the tokens were counted; empty when it was already deleted. */
  modelSourceKind: string;
  tokens: TokenCounts;
}
export interface AccountTokenUsageConversation {
  threadId: string;
  /** Empty, like the title, when the conversation was deleted. */
  origin: string;
  title: string;
  subtaskCount: number;
  tokens: TokenCounts;
}
/** What the account's plan allows. */
export interface AccountPlanLimits {
  maxRunning: number;
  maxRetained: number;
  diskCapGib: number;
  /** Largest Cloud Computer size weight (memory GB / 4). */
  maxWeight: number;
  macos: boolean;
  monthlyMinutes: number;
}
/** The plan tiers dokod sells now; public, readable signed out. */
export interface AccountPlans {
  /** Memory of one size weight unit: one machine minute is one minute of a computer with this much memory. */
  unitMemoryGib: number;
  /** USD of credits per hour of weight-1 machine time beyond the grants. */
  overageUsdPerUnitHour: number;
  /** free first, then paid tiers by monthly minutes. */
  tiers: readonly AccountPlanTier[];
  /** The sizes a Cloud Computer can be created with, smallest first. */
  computerSizes: readonly ComputerSize[];
}
/** One Cloud Computer size. */
export interface ComputerSize {
  cpuCount: number;
  memoryMib: number;
  /** Machine minutes one minute of it uses; a tier allows it when its maxWeight is at least this. */
  weight: number;
  /** The size a computer created without one gets. */
  default: boolean;
  /** USD of credits an hour of it costs beyond the grants. */
  overageUsdPerHour: number;
  /** The first tier that allows it; empty when none does. */
  minPlan: string;
}
/** What one plan tier grants and allows. */
export interface AccountPlanTier extends AccountPlanLimits {
  plan: string;
  /** Granted once; only the free plan's counts. */
  signupMinutes: number;
  /** Days the signup minutes last from the first start of a Cloud Computer; 0 without an end. */
  trialDays: number;
  /** Days a Cloud Computer goes unused before it is deleted with its files; 0 never. */
  idleDeletionDays: number;
  /** Hours its monthly minutes, or the free plan's signup minutes, last on the default size, to one decimal. */
  defaultSizeHours: number;
  /** Disk of all the account's Cloud Computers together, in GB; 0 without a bound. */
  diskTotalGib: number;
  /** The same during a paid trial of the tier; 0 when it does not differ. */
  paidTrialDiskTotalGib: number;
}
export interface AccountCredits {
  accountId: string;
  availableCredits: string;
  observedAt: string;
}
