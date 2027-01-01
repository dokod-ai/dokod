import type { CatalogProduct, MembershipCodeOffer, MembershipInfo, PlanChange, PlanChangePreview, PublicPlanPrice } from "@dokod/sdk/account-center";

/**
 * dokod's paid membership tiers in display order. Free has no catalog product. Prices, periods and
 * whether a tier can be bought come from its catalog product; what each tier grants and allows comes
 * from dokod's published plan tiers (`GET /v1/account/plans`), so the plan view carries no plan
 * numbers of its own.
 */
export const paidTiers = ["lite", "plus", "ultra"] as const;
export type PaidTier = (typeof paidTiers)[number];
export type BillingPeriod = "month" | "year";
/** Every sellable membership product of a paid tier, monthly and yearly; empty while no tier is on sale. */
export type TierCatalog = readonly TierProduct[];
export type TierProduct = CatalogProduct & { displayAmount?: number };

const tierRank = (tier: string | undefined) => paidTiers.indexOf(tier as PaidTier);
const periodOf = (period: string | undefined): BillingPeriod | undefined =>
  period === "month" || period === "year" ? period : undefined;

export function tierCatalog(products: readonly CatalogProduct[]): TierCatalog {
  return products.filter(
    p => p.product_type === "membership_subscription" && tierRank(p.tier_key) >= 0 && periodOf(p.billing_period)
  );
}

/** Commerce substitutes the member's own renewal price before computing yearly savings. */
export const zeroPriceMembership = (product: CatalogProduct) => product.current_plan === true && product.amount === 0;

/** Keep the account's quote and eligibility. Only supplement the affected tier's display prices. */
export function withPlanPrices(catalog: TierCatalog, prices: readonly PublicPlanPrice[]): TierCatalog {
  const current = catalog.find(zeroPriceMembership);
  if (!current) return catalog;
  return catalog.map(product => {
    if (product.tier_key !== current.tier_key) return product;
    const price = prices.find(p =>
      p.sku_code === product.sku_code && p.tier_key === product.tier_key &&
      p.billing_period === product.billing_period && p.currency === product.currency
    );
    if (!price) return product;
    // Commerce compares annual offers against the monthly price outside any campaign.
    const regular = price.billing_period === "month" || price.campaign?.first_period_only
      ? price.campaign?.regular_amount ?? price.amount : price.amount;
    const listed = zeroPriceMembership(product)
      ? { ...product, displayAmount: regular, yearly_saving: undefined }
      : product;
    // A plan change can have different terms than a new subscription.
    if (price.billing_period !== "year" || price.amount !== (listed.displayAmount ?? listed.amount)) return listed;
    return { ...listed, yearly_saving: price.yearly_saving };
  });
}

/** Only for price labels and hourly estimates. Never pass the public price to checkout. */
export function displayPlan(product: TierProduct): CatalogProduct | undefined {
  if (!zeroPriceMembership(product)) return product;
  return product.displayAmount ? { ...product, amount: product.displayAmount, campaign: undefined } : undefined;
}

/** One product per paid tier for the period, in tier order; a tier without one for the period is left out. */
export function tierOffers(catalog: TierCatalog, period: BillingPeriod): TierProduct[] {
  return paidTiers.flatMap(tier => {
    const best = catalog
      .filter(p => p.tier_key === tier && p.billing_period === period)
      .sort(
        (a, b) =>
          Number(!!b.current_plan) - Number(!!a.current_plan) ||
          (a.sort_order ?? Infinity) - (b.sort_order ?? Infinity) ||
          a.amount - b.amount
      )[0];
    return best ? [best] : [];
  });
}

export const sellsYearly = (catalog: readonly { billing_period?: string }[]) => catalog.some(p => p.billing_period === "year");

/** The member's paid tier and period, or undefined for a free account. */
export function memberPlan(member: Pick<MembershipInfo, "is_vip" | "vip_level" | "vip_billing_period"> & {
  currentSubscription?: Pick<CatalogProduct, "tier_key" | "billing_period"> | null;
}): { tier: PaidTier; period: BillingPeriod } | undefined {
  if (!member.is_vip) return undefined;
  const active = member.currentSubscription;
  const tier = [active?.tier_key, member.vip_level].find(value => tierRank(value) >= 0) as PaidTier | undefined;
  const period = periodOf(member.vip_billing_period) ?? periodOf(active?.billing_period);
  return tier && period ? { tier, period } : undefined;
}

/** The paid tier whose renewal is not settled: the account is on Free until it is paid. */
export const unpaidTier = (member: MembershipInfo): PaidTier | undefined =>
  tierRank(member.unpaid_renewal_tier) >= 0 ? (member.unpaid_renewal_tier as PaidTier) : undefined;

/** Whether the member's subscription is cancelled at period end or has an unpaid renewal. */
export const needsRenewalAction = (member: MembershipInfo) =>
  member.vip_cancel_at_period_end || !!unpaidTier(member);

/** A membership from a code or from support: no subscription is behind it, so it ends by itself and cannot be resumed, cancelled, or switched via plan change. */
export const endsByItself = (member: MembershipInfo) =>
  member.is_vip && member.vip_cancel_at_period_end && !member.billing_portal_enabled;

export const isCurrentProduct = (member: MembershipInfo, product: CatalogProduct) =>
  member.is_vip && (product.current_plan === true || member.currentSubscription?.sku_code === product.sku_code);

/**
 * Moving to a higher tier, or from monthly to yearly on the same tier, is an upgrade (charged
 * now); anything else is a downgrade scheduled for the end of the paid period.
 */
export function changeKind(
  from: { tier: string; period: string },
  to: { tier: string; period: string }
): "upgrade" | "downgrade" | "same" {
  const step = tierRank(to.tier) - tierRank(from.tier);
  if (step) return step > 0 ? "upgrade" : "downgrade";
  if (from.period === to.period) return "same";
  return to.period === "year" ? "upgrade" : "downgrade";
}

export type PlanAction = "current" | "subscribe" | "upgrade" | "upgradeCheckout" | "downgrade" | "scheduled" | "resume" | "payFirst" | "afterEnd" | "unavailable";

/**
 * What a tier card offers. A free account subscribes through Checkout. A member changes plan through
 * the plan change API; commerce marks the direction on the product, and where it does not (for
 * example while the subscription is cancelled at period end) the direction follows `changeKind`.
 * A self-ending membership has no subscription to change, so higher tiers commerce marks purchasable
 * upgrade through Checkout instead.
 */
export function planAction(member: MembershipInfo, product: CatalogProduct): PlanAction {
  if (isCurrentProduct(member, product)) return "current";
  // Stripe still collects the unpaid subscription, so a new one would charge twice.
  if (unpaidTier(member)) return "payFirst";
  if (!member.is_vip) return product.can_purchase ? "subscribe" : "unavailable";
  if (endsByItself(member)) return product.can_purchase ? "upgradeCheckout" : "afterEnd";
  if (product.pending_change) return "scheduled";
  const from = memberPlan(member);
  let kind: PlanAction | undefined = product.change_action;
  if (!kind) {
    if (!from || !product.tier_key || !product.billing_period) return "unavailable";
    const step = changeKind(from, { tier: product.tier_key, period: product.billing_period });
    kind = step === "same" ? "current" : step;
  }
  // A cancelled subscription may still pick a lower plan, which resumes it; an upgrade needs it resumed first.
  return kind === "upgrade" && member.vip_cancel_at_period_end ? "resume" : kind;
}

/** Whether a change only moves between monthly and yearly billing of the member's own tier. */
export const periodOnly = (member: MembershipInfo, product: CatalogProduct) =>
  memberPlan(member)?.tier === product.tier_key;

/** The billing period the toggle starts on: yearly once a yearly plan is on sale, but monthly while the account may take the paid trial or the first-month price, which only a monthly plan has. */
export const initialPeriod = (catalog: TierCatalog, member: MembershipInfo): BillingPeriod =>
  sellsYearly(catalog) && !paidTrialOffer(catalog, member) && !firstMonthOffer(catalog, member) ? "year" : "month";

/** An open change the plan view shows: a scheduled downgrade it can take back, or an upgrade waiting for payment. */
export function openChange(change: PlanChange | null | undefined): PlanChange | undefined {
  return change && (change.status === "scheduled" || change.status === "pending_payment") ? change : undefined;
}

const changeRefusals = new Set([
  "plan_change_disabled",
  "plan_change_not_supported",
  "subscription_required",
  "current_plan",
  "manual_membership",
  "payment_issue",
  "cancel_at_period_end",
  "refund_in_progress",
  "plan_change_payment_pending",
  "product_not_found",
  "proration_date_invalid",
  "no_scheduled_change",
  "stripe_rejected",
]);

/** Copy key of a refused plan change; an unknown reason is the generic failure. */
export function changeRefusalKey(error: unknown) {
  const refusal =
    error && typeof error === "object" && "refusal" in error && typeof error.refusal === "string"
      ? error.refusal
      : "";
  return changeRefusals.has(refusal) ? "accountCenter.changeRefused." + refusal : "accountCenter.changeFailed";
}

/** The plan change the member is reviewing: its preview, the confirmation in flight, or the outcome. */
export type PlanChangeFlow = {
  sku: string;
  name: string;
  /** The member keeps the tier and only changes the billing period; the membership read after the change no longer tells. */
  sameTier: boolean;
  kind: "upgrade" | "downgrade";
  phase: "loading" | "preview" | "applying" | "done" | "error";
  preview?: PlanChangePreview;
  change?: PlanChange;
  error?: string;
};

const codeRefusals = new Set([
  "code_invalid",
  "code_used",
  "code_voided",
  "code_expired",
  "campaign_used",
  "member_active",
  "checkout_processing",
  "unavailable",
]);

/** Copy key of a refused membership code; undefined when the request failed without a reason. */
export function codeRefusalKey(error: unknown): string | undefined {
  const refusal = error && typeof error === "object" && "refusal" in error ? String(error.refusal) : "";
  return codeRefusals.has(refusal) ? "accountCenter.redeemCode.refused." + refusal : undefined;
}

/** Redeeming a membership code: the code is typed, what it gives is confirmed, then the plan is in effect. */
export type CodeRedeemFlow =
  | { phase: "enter" | "checking"; error?: string }
  | { phase: "confirm" | "redeeming"; code: string; offer: MembershipCodeOffer; error?: string }
  | { phase: "done"; offer: MembershipCodeOffer; error?: undefined };

/** What one plan tier grants and allows, as dokod publishes it. */
export interface PlanTier {
  readonly plan: string;
  readonly monthlyMinutes: number;
  readonly signupMinutes: number;
  /** Days the signup minutes last from the first start of a Cloud Computer; 0 without an end. */
  readonly trialDays: number;
  /** Days a Cloud Computer goes unused before it is deleted with its files; 0 never. */
  readonly idleDeletionDays: number;
  readonly maxRunning: number;
  readonly maxRetained: number;
  readonly diskCapGib: number;
  /** Disk of all the account's Cloud Computers together; 0 without a bound. */
  readonly diskTotalGib: number;
  /** The same during a paid trial of the tier; 0 when it does not differ. */
  readonly paidTrialDiskTotalGib: number;
  readonly maxWeight: number;
  readonly macos: boolean;
  /** Hours its monthly minutes, or the free plan's signup minutes, last on the default size. */
  readonly defaultSizeHours: number;
}
/** dokod's published plan tiers and the price of machine time beyond them. */
export interface PlanTiers {
  /** Memory of one size weight unit: one machine minute is one minute of a computer this large. */
  readonly unitMemoryGib: number;
  readonly overageUsdPerUnitHour: number;
  readonly tiers: readonly PlanTier[];
  /** The sizes a Cloud Computer can be created with, smallest first. */
  readonly computerSizes: readonly ComputerSizeOffer[];
}
/** One Cloud Computer size dokod publishes, with the machine minutes one minute of it uses. */
export interface ComputerSizeOffer {
  readonly cpuCount: number;
  readonly memoryMib: number;
  readonly weight: number;
  /** The size a computer created without one gets. */
  readonly default: boolean;
  /** USD of credits an hour of it costs beyond the grants. */
  readonly overageUsdPerHour: number;
  /** The first tier that allows it; empty when none does. */
  readonly minPlan: string;
}

/** The largest offered size a size weight allows. */
export const largestSize = (plans: PlanTiers, maxWeight: number): ComputerSizeOffer | undefined =>
  plans.computerSizes.filter(size => size.weight <= maxWeight).at(-1);

/** The size one machine minute is a minute of. */
export const unitSize = (plans: PlanTiers): ComputerSizeOffer | undefined => plans.computerSizes.find(size => size.weight === 1);

/** Machine minutes one credit pays for beyond the grants. */
export const minutesPerCredit = (plans: PlanTiers, creditsPerUsd: number) =>
  60 / (plans.overageUsdPerUnitHour * creditsPerUsd);

/**
 * A month's hours on the default size as a daily habit: how many computers they keep running 8 hours a day, or the
 * hours a day of one computer when they do not reach that.
 */
export function dailyUse(monthHours: number): { computers: number } | { hours: number } {
  const hours = monthHours / 30;
  const computers = Math.floor(hours / 8);
  return computers >= 1 ? { computers } : { hours };
}

/** What every period after the first costs: a first-period discount is gone, any other campaign price stays. */
export const renewalAmount = ({ amount, campaign }: CatalogProduct) => (campaign?.first_period_only ? campaign.regular_amount : amount);

/** What a paid trial of the tier includes: the monthly minutes in proportion to its days, as dokod-server grants them, and its disk. */
export const paidTrialTerms = (tier: PlanTier, days: number) => ({
  minutes: Math.floor((tier.monthlyMinutes * Math.min(days, 30)) / 30),
  diskTotalGib: tier.paidTrialDiskTotalGib || tier.diskTotalGib,
});

/** USD an hour of the default size costs inside the plan, to the cent: the monthly price over the hours its minutes last. */
export function inPlanUsd(product: CatalogProduct, monthHours: number): number | undefined {
  if (product.currency.toUpperCase() !== "USD" || monthHours <= 0) return undefined;
  // Round whole cents: 0.075 is stored just below itself, so toFixed(2) alone would show 0.07.
  return Math.round(renewalAmount(product) / (product.billing_period === "year" ? 12 : 1) / monthHours) / 100;
}

/**
 * Machine minutes an upgrade that keeps the paid period adds to the current monthly window: the two plans' difference
 * for the share of the window left. The same rule as dokod-server's grant (`docs/sandbox/usage.md` §5), so the number
 * shown is the number granted. Undefined when the period restarts or a plan's minutes are not known.
 */
export function addedMinutes(preview: PlanChangePreview, from: number | undefined, to: number | undefined): number | undefined {
  const start = Date.parse(preview.current_period_start ?? "");
  const end = Date.parse(preview.new_period_end ?? "");
  const at = (preview.proration_date ?? NaN) * 1000;
  if (!preview.keeps_period || from === undefined || to === undefined || !(start <= at && at < end)) return undefined;
  // A period is cut into months from its start, each counted from the start so that none drifts.
  const month = (count: number) => {
    const date = new Date(start);
    return Math.min(date.setUTCMonth(date.getUTCMonth() + count), end);
  };
  let count = 1;
  while (month(count) <= at) count++;
  const left = (month(count) - at) / (month(count) - month(count - 1));
  return Math.round(Math.max(to - from, 0) * left);
}

export const planTier = (plans: PlanTiers, plan: string) => plans.tiers.find(t => t.plan === plan);

/** The largest whole percentage commerce says a yearly price of any tier saves, 0 when none does, and whether every tier saves it. */
export function bestYearlySaving(catalog: TierCatalog) {
  const savings = tierOffers(catalog, "year").map(yearly => displayPlan(yearly)?.yearly_saving?.percent ?? 0);
  const percent = Math.max(0, ...savings);
  return { percent, everyTier: savings.every(saving => saving === percent) };
}

export type Campaign = NonNullable<CatalogProduct["campaign"]>;

/** The first month at the price for new members and what every later one costs; undefined on any other price. A paid trial goes first. */
export const firstMonthTerms = ({ amount, currency, campaign, trial }: CatalogProduct) =>
  campaign?.new_members_only && !trial ? { amount, renewal: campaign.regular_amount, currency } : undefined;
export type FirstMonthTerms = NonNullable<ReturnType<typeof firstMonthTerms>>;

/** What a campaign takes off a monthly price, in whole percent; 0 on any other price, and on a plan that starts with a paid trial or the price for new members. */
export function monthlyCampaignSaving(product: TierProduct): number {
  const listed = displayPlan(product);
  if (!listed) return 0;
  const { amount, billing_period, campaign, trial } = listed;
  const regular = campaign?.regular_amount ?? 0;
  return trial || firstMonthTerms(listed) || billing_period === "year" || amount >= regular ? 0 : Math.round(((regular - amount) / regular) * 100);
}

/** The largest campaign discount on any monthly tier, 0 when none runs, and whether it is for the first month only. */
export function bestMonthlyCampaignSaving(catalog: TierCatalog) {
  const offers = tierOffers(catalog, "month").filter(product => monthlyCampaignSaving(product) > 0);
  return {
    percent: Math.max(0, ...offers.map(monthlyCampaignSaving)),
    firstMonth: offers.some(product => !!product.campaign?.first_period_only),
  };
}

/** The monthly plan that starts with a paid trial. Commerce lists a trial only for an account that may still take it. */
export const paidTrialOffer = (catalog: TierCatalog, member: MembershipInfo) =>
  tierOffers(catalog, "month").find(product => product.trial && planAction(member, product) === "subscribe");

/** The monthly plan whose first month has a price for new members. Commerce lists it only for an account that may have it. */
export const firstMonthOffer = (catalog: TierCatalog, member: MembershipInfo) =>
  tierOffers(catalog, "month").find(product => firstMonthTerms(product) && planAction(member, product) === "subscribe");

/** The campaign to announce to the member: the first to end among those selling a plan they can subscribe or upgrade to. */
export function openCampaign(member: MembershipInfo, catalog: TierCatalog): Campaign | undefined {
  // An unpaid renewal or a cancelled subscription is settled before anything else is sold.
  if (needsRenewalAction(member) && !endsByItself(member)) return undefined;
  return catalog
    .flatMap(product =>
      product.campaign && ["subscribe", "upgrade", "upgradeCheckout"].includes(planAction(member, product)) ? [product.campaign] : []
    )
    .sort((a, b) => Date.parse(a.ends_at) - Date.parse(b.ends_at))[0];
}

/** Time left as whole days, hours, minutes and seconds; undefined once the end has passed. */
export function timeLeft(endsAt: string, now: number) {
  const seconds = Math.ceil((Date.parse(endsAt) - now) / 1000);
  if (!(seconds > 0)) return undefined;
  return {
    days: Math.floor(seconds / 86400),
    hours: Math.floor(seconds / 3600) % 24,
    minutes: Math.floor(seconds / 60) % 60,
    seconds: seconds % 60,
  };
}
