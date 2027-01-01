import type { ComputerSizeOffer, PlanTiers } from "./plans";
export interface AccountCredits {
  readonly accountId: string;
  readonly availableCredits: string;
  readonly observedAt: string;
}

/** Whether something is in the account's history; unknown until read and after a failed read. */
export type CreditsHistoryPresence = "unknown" | "yes" | "no";

/** How the account menu shows its credits block. */
export type CreditsDisplayMode = "hidden" | "empty" | "balance";

/** Whether a loaded numeric credit balance represents having no available credits. */
export function hasNoCredits(balance: number | undefined): boolean {
  return balance !== undefined && Number.isFinite(balance) && balance <= 0;
}

/**
 * When the account menu shows its credits block; the credit history on the usage page always shows:
 * - Positive balance -> "balance"
 * - Zero balance after the account once paid for credits -> "empty"
 * - Loading, or zero balance without a known paid top-up -> "hidden"
 * Plans, granted credits and what was spent of them do not count as a top-up.
 */
export function resolveCreditsDisplay(
  balance: number | undefined,
  everToppedUp: CreditsHistoryPresence,
): CreditsDisplayMode {
  if (balance === undefined || !Number.isFinite(balance)) return "hidden";
  if (balance > 0) return "balance";
  return everToppedUp === "yes" ? "empty" : "hidden";
}

export interface MachineMinutes {
  readonly plan: string;
  readonly allowanceMinutes: number;
  readonly usedMinutes: number;
  readonly leftMinutes: number;
  readonly exhausted: boolean;
  /** Minutes beyond the grants waiting to be collected from credits. */
  readonly overageMinutes: number;
  /** Until when a paid plan's monthly minutes are valid; null on the free plan. */
  readonly windowEnd: string | null;
  /** Days the free minutes last from the first start of a Cloud Computer; 0 without an end. */
  readonly trialDays: number;
  /** When the free minutes end, or ended; null before the first start. */
  readonly trialEndsAt: string | null;
  /** Credits last did not cover overage. */
  readonly creditsShort: boolean;
  /** A paid trial of the plan, which ends at `windowEnd`; its minutes and limits are the trial's. */
  readonly paidTrial?: boolean;
  /** The plan's minutes and limits apply to this account. */
  readonly enforced?: boolean;
  /** What the plan allows of Cloud Computers kept at once, and its minutes a month or, in a paid trial, for the trial. */
  readonly limits?: { readonly maxRetained: number; readonly monthlyMinutes: number };
}

/** Where the machine minutes of the current window went. */
export interface MachineMinutesUsage {
  readonly windowStart: string;
  /** When a paid plan's window ends; null on the free plan. */
  readonly windowEnd: string | null;
  readonly allowanceMinutes: number;
  readonly usedMinutes: number;
  readonly overageMinutes: number;
  /** Credits collected for overage in this window, a decimal string. */
  readonly overageCredits: string;
  /** Every day of the window up to today in the viewer's time zone, oldest first. */
  readonly days: readonly { readonly date: string; readonly minutes: number }[];
  /** Most minutes first; one that no longer exists may have neither id nor name. */
  readonly computers: readonly {
    readonly computerId: string;
    readonly name: string;
    readonly spec: string;
    readonly minutes: number;
    readonly runtimeMillis: number;
    /** Machine minutes one minute of it counts. */
    readonly weight: number;
    /** When it was in use, newest first. */
    readonly periods: readonly MachineMinutesPeriod[];
  }[];
}
/** One stretch of a Cloud Computer's use. */
export interface MachineMinutesPeriod {
  readonly startedAt: string;
  /** Now while ongoing. */
  readonly endedAt: string;
  /** Machine minutes; 0 is less than one. */
  readonly minutes: number;
  readonly ongoing: boolean;
}
export type ComputerUsage = MachineMinutesUsage["computers"][number];

/** Whether at least 80% of the granted machine minutes are spent. */
export function machineMinutesLow(m: MachineMinutes): boolean {
  return m.allowanceMinutes > 0 && m.usedMinutes * 5 >= m.allowanceMinutes * 4;
}

/**
 * Where the account stands with its machine minutes. A paid plan whose credits ran short is paused; a paid plan past
 * its minutes runs on credits. The free plan never pays overage.
 */
export type MinutesStanding = "ok" | "low" | "freeExhausted" | "overage" | "creditsShort";

export function minutesStanding(m: MachineMinutes): MinutesStanding {
  if (m.plan !== "free" && m.creditsShort) return "creditsShort";
  if (m.exhausted) return m.plan === "free" ? "freeExhausted" : "overage";
  return machineMinutesLow(m) ? "low" : "ok";
}

/**
 * Where a free trial stands: not started, days left (rounded up), or ended with minutes unspent. Null for minutes
 * without an end, spent ones, and while a plan's minutes are still usable.
 */
export type TrialStanding = { readonly kind: "notStarted" | "left"; readonly days: number } | { readonly kind: "ended" };

export function trialStanding(m: MachineMinutes, now: number): TrialStanding | null {
  if (m.plan !== "free" || m.trialDays <= 0 || m.windowEnd) return null;
  if (m.exhausted) return m.trialEndsAt && m.usedMinutes < m.allowanceMinutes ? { kind: "ended" } : null;
  if (!m.trialEndsAt) return { kind: "notStarted", days: m.trialDays };
  return { kind: "left", days: Math.max(1, Math.ceil((Date.parse(m.trialEndsAt) - now) / 86_400_000)) };
}

/** A way past used-up Cloud Computer time. */
export type PaywallOffer = "upgrade" | "topUp" | "local";

/** Whether no published plan is higher than `plan`; false while either is unknown. */
export function isTopPlan(plans: PlanTiers | null, plan: string | undefined): boolean {
  return !!plan && plans?.tiers.at(-1)?.plan === plan;
}

/**
 * What an account refused for used-up Cloud Computer time is offered, in order. Credits only pay a paid plan's
 * overage, so the free plan (or a plan not read yet) is never offered a top-up. A paid plan is refused only when its
 * credits fall short, so topping up, which lifts the pause at once, comes first.
 */
export function paywallOffers(plan: string | undefined): readonly PaywallOffer[] {
  return plan && plan !== "free" ? ["topUp", "upgrade", "local"] : ["upgrade", "local"];
}

/**
 * What a send refused for the plan (`refusal`) offers: a plan limit only a better plan lifts; used-up time on a paid
 * plan means its credits fell short, so a top-up comes first; the free plan can upgrade or work on the local computer.
 */
export function refusalOffers(plan: string | undefined, refusal: "time" | "limit"): readonly PaywallOffer[] {
  if (refusal === "limit") return ["upgrade"];
  return plan && plan !== "free" ? ["topUp", "upgrade"] : ["upgrade", "local"];
}

/** Whether these minutes refuse work on a Cloud Computer. */
export function minutesRefuse(m: MachineMinutes): boolean {
  const standing = minutesStanding(m);
  return standing === "freeExhausted" || standing === "creditsShort";
}

/** The copy key for why a send is refused for used-up time; minutes not read yet name the time. */
export function sendBlockedKey(m: MachineMinutes | null, now: number) {
  if (m && m.plan !== "free") return "common.credits.sendBlockedCredits";
  return m && trialStanding(m, now)?.kind === "ended" ? "common.credits.sendBlockedTrial" : "common.credits.sendBlockedMinutes";
}

/** The size prices and hours are quoted in: the one a computer gets when none is chosen. */
export const defaultSize = (plans: PlanTiers): ComputerSizeOffer | undefined => plans.computerSizes.find(size => size.default);

/**
 * What the free plan allows a new Cloud Computer, or null when the account is on another plan or its limits are not
 * enforced. `minutes` is time on the clock of the default size, not machine minutes.
 */
export interface FreePlanTerms {
  readonly days: number;
  readonly minutes: number;
  readonly idleDeletionDays: number;
}

export function freePlanTerms(m: MachineMinutes | null, plans: PlanTiers | null): FreePlanTerms | null {
  const idleDeletionDays = plans?.tiers.find(tier => tier.plan === "free")?.idleDeletionDays ?? 0;
  if (!m || !plans || m.plan !== "free" || m.trialDays <= 0 || m.allowanceMinutes <= 0 || idleDeletionDays <= 0) return null;
  return {
    days: m.trialDays,
    minutes: Math.floor(m.allowanceMinutes / (defaultSize(plans)?.weight ?? 1)),
    idleDeletionDays,
  };
}

/** Machine minutes one minute of the running Cloud Computers uses; a computer of unknown size (0) counts as the default. */
export function runningWeight(plans: PlanTiers, memoryMib: readonly number[]): number {
  const fallback = defaultSize(plans)?.weight ?? 1;
  return memoryMib.reduce((sum, mib) => sum + (mib > 0 ? mib / 1024 / plans.unitMemoryGib : fallback), 0);
}

/** How long the plan's Cloud Computer time lasts at the current use. */
export interface TimeLeft {
  /** Minutes on the clock until it ends. */
  readonly minutes: number;
  /** Machine minutes left now, estimated since the last reading. */
  readonly machineMinutes: number;
  /** When the free trial ends, if that comes before the minutes are used up. */
  readonly trialEndsAt: string | null;
}

/**
 * What is left now, from a reading taken `readAt`; the free minutes also end with the trial. Null when nothing uses
 * time or the time already ended.
 */
export function timeLeft(m: MachineMinutes, weight: number, readAt: number, now: number): TimeLeft | null {
  // Whole minutes: 0 left while not exhausted is the last one, still running.
  if (weight <= 0 || m.exhausted) return null;
  const machineMinutes = Math.max(0, m.leftMinutes - ((now - readAt) / 60_000) * weight);
  const spent = machineMinutes / weight;
  const trial = m.plan === "free" && m.trialEndsAt ? Math.max(0, (Date.parse(m.trialEndsAt) - now) / 60_000) : Infinity;
  return { minutes: Math.min(spent, trial), machineMinutes, trialEndsAt: trial < spent ? m.trialEndsAt : null };
}

/** Minutes left at which the user is warned, the later one again after the earlier was dismissed. */
export const timeLeftStages = [10, 30] as const;

/** The warning shown while Cloud Computer time runs out. */
export interface TimeLeftWarning {
  readonly stage: (typeof timeLeftStages)[number];
  /** The estimates in whole minutes, at least 1; the last minute is not used up yet. */
  readonly minutes: number;
  readonly machineMinutes: number;
  /** When the free trial ends, if that comes before the minutes are used up. */
  readonly trialEndsAt: string | null;
  /** Changes with each stage, so a dismissed warning returns at the next one. */
  readonly key: string;
  /** A paid plan goes on with credits; the free plan's computers pause. */
  readonly paid: boolean;
}

export function timeLeftWarning(accountId: string, m: MachineMinutes, left: TimeLeft | null): TimeLeftWarning | null {
  const stage = left ? timeLeftStages.find(minutes => left.minutes <= minutes) : undefined;
  if (!left || !stage) return null;
  return {
    stage,
    minutes: Math.max(1, Math.ceil(left.minutes)),
    machineMinutes: Math.max(1, Math.ceil(left.machineMinutes)),
    trialEndsAt: left.trialEndsAt,
    key: `time-left:${accountId}:${m.windowEnd ?? "free"}:${stage}`,
    paid: m.plan !== "free",
  };
}

/**
 * Whether the account as last read still refuses a send for `refusal`: unread minutes do; a plan other than the one
 * at the refusal (`planAtRefusal`) does not; used-up time stands while the free plan's minutes or a paid plan's
 * credits are spent; a plan limit stands until the plan changes (or a send goes through).
 */
export function planRefusalStands(refusal: "time" | "limit", m: MachineMinutes | null | undefined, planAtRefusal: string | undefined): boolean {
  if (!m) return true;
  if (planAtRefusal !== undefined && m.plan !== planAtRefusal) return false;
  if (refusal === "limit") return true;
  return minutesRefuse(m);
}

/**
 * A notice the account sees once in this browser: Cloud Computer time 80% spent, once per paid
 * allowance window (once per size of the free allowance, which granted minutes change), or the one-time free allowance on the free plan. A trial is announced
 * up to its first day only.
 */
export type CreditsNotice =
  | { readonly kind: "minutesLow"; readonly key: string; readonly free: boolean }
  | { readonly kind: "signupGrant"; readonly key: string; readonly minutes: number; readonly trialDays: number };

/** The notice to show now for these minutes, or null when there is none or it was already shown. */
export function pendingNotice(
  accountId: string,
  m: MachineMinutes,
  shown: (key: string) => boolean,
  now: number,
): CreditsNotice | null {
  if (m.exhausted || m.allowanceMinutes <= 0) return null;
  const trial = trialStanding(m, now);
  const notice: CreditsNotice | null = machineMinutesLow(m)
    ? { kind: "minutesLow", key: `minutes-low:${accountId}:${m.windowEnd ?? `free:${m.allowanceMinutes}`}`, free: !m.windowEnd }
    : m.plan === "free" && (!trial || (trial.kind !== "ended" && trial.days === m.trialDays))
      ? { kind: "signupGrant", key: `signup-grant:${accountId}`, minutes: m.allowanceMinutes, trialDays: m.trialDays }
      : null;
  return notice && !shown(notice.key) ? notice : null;
}

export interface AccountCreditsState {
  readonly result: AccountCredits | null;
  /** dokod's published plan tiers; null until loadPlans read them or when the read failed. */
  readonly plans: PlanTiers | null;
  /** Cloud Computer machine minutes as last read; null until read and while they are only counted. */
  readonly machineMinutes: MachineMinutes | null;
  /** A Cloud Computer is running now, so what stops once time is used up is still going on. */
  readonly computersRunning: boolean;
  /** Shown while running Cloud Computers are about to use up the plan's time; null otherwise or once dismissed. */
  readonly timeLeft: TimeLeftWarning | null;
  readonly refreshing: boolean;
  readonly error: string;
  /** Whether the account ever paid for credits; read while the balance is 0. */
  readonly everToppedUp: CreditsHistoryPresence;
}
