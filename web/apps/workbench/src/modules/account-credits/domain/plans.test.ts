import assert from "node:assert/strict";
import { test } from "node:test";
import type { CatalogProduct, MembershipInfo, PlanChange } from "@dokod/sdk/account-center";
import {
  addedMinutes,
  bestMonthlyCampaignSaving,
  firstMonthOffer,
  firstMonthTerms,
  bestYearlySaving,
  monthlyCampaignSaving,
  renewalAmount,
  changeKind,
  changeRefusalKey,
  dailyUse,
  displayPlan,
  initialPeriod,
  inPlanUsd,
  largestSize,
  minutesPerCredit,
  needsRenewalAction,
  openCampaign,
  openChange,
  paidTrialOffer,
  paidTrialTerms,
  periodOnly,
  endsByItself,
  planAction,
  tierCatalog,
  tierOffers,
  timeLeft,
  unitSize,
  unpaidTier,
  withPlanPrices,
  type PlanTiers,
} from "./plans.ts";
import { defaultSize } from "./credits.ts";

function tier(tier_key: string, billing_period: string, amount: number, extra: Partial<CatalogProduct> = {}): CatalogProduct {
  return {
    product_type: "membership_subscription",
    sku_code: `${tier_key}-${billing_period}`,
    name: tier_key,
    tier_key,
    billing_period,
    amount,
    currency: "usd",
    can_purchase: true,
    ...extra,
  };
}

const catalog = tierCatalog([
  tier("ultra", "month", 20000),
  tier("lite", "month", 1000),
  tier("plus", "year", 50000),
  tier("plus", "month", 5000, { sort_order: 1 }),
  tier("plus", "month", 4000, { sku_code: "plus-legacy", sort_order: 9 }),
  tier("lite", "year", 10000),
  { ...tier("pro", "month", 2100) },
  { ...tier("lite", "month", 800), product_type: "credits_topup" },
]);

test("a grant keeps its account price but displays the regular monthly price and public yearly saving", () => {
  const year = tier("plus", "year", 45600);
  const campaign = { key: "launch", name: { en: "Launch" }, ends_at: "2027-01-31T00:00:00Z", regular_amount: 5000, first_period_only: true };
  const grant = tier("plus", "month", 0, { current_plan: true, can_purchase: false, campaign });
  const saving = { monthly_amount: 5000, amount: 14400, percent: 24 };
  const prices = [tier("plus", "month", 4500, { campaign }), { ...year, yearly_saving: saving }];
  const plans = withPlanPrices([grant, year], prices);
  const [month] = tierOffers(plans, "month");
  assert.equal(month.amount, 0);
  assert.equal(month.can_purchase, false);
  assert.equal(displayPlan(month)?.amount, 5000);
  assert.equal(displayPlan(month)?.campaign, undefined);
  assert.equal(monthlyCampaignSaving(month), 0);
  assert.deepEqual(bestMonthlyCampaignSaving(plans), { percent: 0, firstMonth: false });
  assert.equal(bestMonthlyCampaignSaving([grant]).percent, 0);
  assert.deepEqual(tierOffers(plans, "year")[0].yearly_saving, saving);
  assert.equal(bestYearlySaving(plans).percent, 24);
  const paid = { ...grant, amount: 4200 };
  assert.equal(displayPlan(withPlanPrices([paid], prices)[0])?.amount, 4200);
  assert.equal(displayPlan(withPlanPrices([grant], [year])[0]), undefined);
  assert.equal(withPlanPrices([grant, { ...year, amount: 48000 }], prices)[1].yearly_saving, undefined);
});

test("only an eligible subscriber can take the monthly trial alongside the annual offer", () => {
  const free = { is_vip: false } as MembershipInfo;
  const month = tier("lite", "month", 1500, { trial: { days: 7, amount: 100, regular_amount: 1500 } });
  const year = tier("lite", "year", 14400);
  assert.equal(paidTrialOffer([year, month], free)?.sku_code, "lite-month");
  assert.equal(initialPeriod([year, month], { ...free, unpaid_renewal_tier: "lite" }), "year");
  assert.equal(paidTrialOffer([year, { ...month, can_purchase: false }], free), undefined);
  assert.equal(paidTrialOffer([year, month], { ...free, unpaid_renewal_tier: "lite" }), undefined);
  assert.equal(paidTrialOffer([year, month], { ...free, is_vip: true, currentSubscription: month }), undefined);
  assert.equal(paidTrialOffer([year, tier("lite", "month", 1500)], free), undefined);
});

const launch = { key: "lite", name: { en: "Launch" }, ends_at: "2027-01-29T00:00:00+08:00", regular_amount: 1500, first_period_only: true, new_members_only: true };

test("the first month at the price for new members opens on monthly and is never told as a percentage", () => {
  const free = { is_vip: false } as MembershipInfo;
  const month = tier("lite", "month", 100, { campaign: launch });
  const year = tier("lite", "year", 14400);
  assert.deepEqual(firstMonthTerms(month), { amount: 100, renewal: 1500, currency: month.currency });
  assert.equal(firstMonthOffer([year, month], free)?.sku_code, "lite-month");
  assert.equal(initialPeriod([year, month], free), "month");
  assert.equal(monthlyCampaignSaving(month), 0);
  assert.equal(firstMonthOffer([year, month], { ...free, is_vip: true, currentSubscription: month }), undefined);
  assert.equal(firstMonthTerms({ ...month, trial: { days: 7, amount: 100, regular_amount: 1500 } }), undefined, "a trial goes first");
  assert.equal(firstMonthTerms({ ...month, campaign: { ...launch, new_members_only: undefined } }), undefined);
});

test("a paid trial includes the minutes of its days, as dokod-server grants them, and its own disk", () => {
  const lite = { monthlyMinutes: 24_000, diskTotalGib: 100, paidTrialDiskTotalGib: 40 } as Parameters<typeof paidTrialTerms>[0];
  assert.deepEqual(paidTrialTerms(lite, 7), { minutes: 5_600, diskTotalGib: 40 });
  assert.deepEqual(paidTrialTerms({ ...lite, paidTrialDiskTotalGib: 0 }, 14), { minutes: 11_200, diskTotalGib: 100 });
});

test("a plan that starts with a paid trial announces no first-month discount", () => {
  const campaign = { key: "launch", name: { en: "Launch" }, ends_at: "2027-01-31T00:00:00Z", regular_amount: 1500, first_period_only: true };
  const discounted = tier("lite", "month", 1200, { campaign });
  assert.equal(monthlyCampaignSaving(discounted), 20);
  assert.equal(monthlyCampaignSaving({ ...discounted, trial: { days: 7, amount: 100, regular_amount: 1500 } }), 0);
});

test("the catalog keeps paid membership tiers and lists one offer per tier in tier order", () => {
  assert.deepEqual(
    tierOffers(catalog, "month").map(p => p.sku_code),
    ["lite-month", "plus-month", "ultra-month"]
  );
  assert.deepEqual(
    tierOffers(catalog, "year").map(p => p.sku_code),
    ["lite-year", "plus-year"]
  );
  assert.deepEqual(tierCatalog([tier("pro", "month", 2100)]), []);
});

test("a higher tier or monthly to yearly upgrades; anything else is scheduled as a downgrade", () => {
  assert.equal(changeKind({ tier: "lite", period: "year" }, { tier: "plus", period: "month" }), "upgrade");
  assert.equal(changeKind({ tier: "plus", period: "month" }, { tier: "plus", period: "year" }), "upgrade");
  assert.equal(changeKind({ tier: "plus", period: "year" }, { tier: "plus", period: "month" }), "downgrade");
  assert.equal(changeKind({ tier: "ultra", period: "month" }, { tier: "lite", period: "year" }), "downgrade");
  assert.equal(changeKind({ tier: "plus", period: "month" }, { tier: "plus", period: "month" }), "same");
});

test("tier cards subscribe free accounts and change plan for members", () => {
  const free = { is_vip: false } as MembershipInfo;
  assert.equal(planAction(free, tier("lite", "month", 1000)), "subscribe");
  assert.equal(planAction(free, tier("lite", "month", 1000, { can_purchase: false })), "unavailable");

  // An unpaid renewal is settled first: Stripe still collects it, so a new subscription would charge twice.
  const unpaid = { ...free, unpaid_renewal_tier: "lite" };
  assert.equal(unpaidTier(unpaid), "lite");
  assert.equal(unpaidTier(free), undefined);
  assert.equal(planAction(unpaid, tier("lite", "month", 1000, { can_purchase: false })), "payFirst");

  const current = tier("plus", "month", 5000);
  const member = {
    is_vip: true,
    vip_level: "plus",
    vip_billing_period: "month",
    currentSubscription: current,
  } as MembershipInfo;
  assert.equal(planAction(member, current), "current");
  assert.equal(planAction(member, tier("lite", "month", 1000, { change_action: "downgrade" })), "downgrade");
  assert.equal(planAction(member, tier("ultra", "month", 20000, { pending_change: true })), "scheduled");
  // Without a server direction (a subscription cancelled at period end) the tier order decides.
  assert.equal(planAction(member, tier("plus", "year", 50000)), "upgrade");
  assert.equal(planAction(member, tier("lite", "year", 10000)), "downgrade");

  assert.equal(periodOnly(member, tier("plus", "year", 50000)), true);
  assert.equal(periodOnly(member, tier("ultra", "year", 50000)), false);

  // A cancelled subscription is resumed before an upgrade; a lower plan resumes it on the way.
  const cancelled = { ...member, vip_cancel_at_period_end: true, billing_portal_enabled: true };
  assert.equal(planAction(cancelled, tier("ultra", "month", 20000, { change_action: "upgrade" })), "resume");
  assert.equal(planAction(cancelled, tier("plus", "year", 50000)), "resume");
  assert.equal(planAction(cancelled, tier("lite", "month", 1000)), "downgrade");

  // Without a subscription behind it, as from a membership code, only purchasable higher tiers can upgrade via checkout.
  const granted = { ...cancelled, billing_portal_enabled: false };
  assert.equal(endsByItself(cancelled), false);
  assert.equal(endsByItself(granted), true);
  assert.equal(planAction(granted, current), "current");
  assert.equal(planAction(granted, tier("lite", "month", 1000, { can_purchase: false })), "afterEnd");
  assert.equal(planAction(granted, tier("plus", "year", 50000, { can_purchase: true })), "upgradeCheckout");
  assert.equal(planAction(granted, tier("ultra", "month", 20000, { can_purchase: true })), "upgradeCheckout");
  assert.equal(planAction(granted, tier("ultra", "month", 20000, { can_purchase: false })), "afterEnd");
});

test("prices start on yearly once a yearly plan is on sale, and on monthly while a trial is on offer", () => {
  const free = { is_vip: false } as MembershipInfo;
  assert.equal(initialPeriod(catalog, free), "year");
  const trial = { days: 7, amount: 100, regular_amount: 1000 };
  assert.equal(initialPeriod(tierCatalog([tier("lite", "month", 1000, { trial }), tier("lite", "year", 9600)]), free), "month");
  assert.equal(initialPeriod(tierCatalog([tier("lite", "month", 1000)]), free), "month");
});

test("only scheduled and unpaid changes stay open", () => {
  const change = (status: string) => ({ status }) as PlanChange;
  assert.equal(openChange(change("scheduled"))?.status, "scheduled");
  assert.equal(openChange(change("pending_payment"))?.status, "pending_payment");
  assert.equal(openChange(change("applied")), undefined);
  assert.equal(openChange(null), undefined);
});

test("a refused change maps its commerce reason, anything else is a generic failure", () => {
  assert.equal(
    changeRefusalKey({ refusal: "cancel_at_period_end" }),
    "accountCenter.changeRefused.cancel_at_period_end"
  );
  assert.equal(changeRefusalKey({ refusal: "something_new" }), "accountCenter.changeFailed");
  assert.equal(changeRefusalKey(new Error("network")), "accountCenter.changeFailed");
});

const size = (cpuCount: number, memoryGib: number, weight: number, minPlan: string, isDefault = false) => ({
  cpuCount, memoryMib: memoryGib * 1024, weight, default: isDefault, overageUsdPerHour: weight * 0.075, minPlan,
});
const published: PlanTiers = {
  unitMemoryGib: 4,
  overageUsdPerUnitHour: 0.075,
  tiers: [],
  computerSizes: [size(2, 4, 1, "free"), size(4, 8, 2, "free", true), size(4, 16, 4, "plus"), size(8, 32, 8, "plus"), size(8, 64, 16, "ultra")],
};

test("sizes come from the published list: the unit, the default and the largest a plan allows", () => {
  assert.equal(unitSize(published)?.memoryMib, 4096);
  assert.equal(defaultSize(published)?.memoryMib, 8192);
  assert.deepEqual([1, 2, 7, 8, 16].map(weight => largestSize(published, weight)?.weight), [1, 2, 4, 8, 16]);
  assert.equal(largestSize(published, 0), undefined);
  assert.equal(defaultSize({ ...published, computerSizes: [] }), undefined);
  // $1 buys 200 credits, which last 800 machine minutes.
  assert.equal(minutesPerCredit(published, 200), 4);
});

test("a month's hours read as computers running 8 hours a day, or as hours of one", () => {
  assert.deepEqual(dailyUse(2000), { computers: 8 });
  assert.deepEqual(dailyUse(500), { computers: 2 });
  const lite = dailyUse(100);
  assert.ok("hours" in lite && Math.abs(lite.hours - 10 / 3) < 1e-9);
});

test("the in-plan hourly price rounds half a cent up", () => {
  const price = (period: string, amount: number, hours: number) => inPlanUsd(tier("plan", period, amount), hours);
  assert.deepEqual([price("month", 1000, 100), price("month", 5000, 500), price("month", 20000, 2000)], [0.1, 0.1, 0.1]);
  assert.deepEqual([price("year", 9600, 100), price("year", 45000, 500), price("year", 168000, 2000)], [0.08, 0.08, 0.07]);
  assert.equal(price("month", 1000, 0), undefined);
  assert.equal(inPlanUsd(tier("lite", "month", 1000, { currency: "eur" }), 100), undefined);
});

test("the yearly saving shown is the largest commerce states, and says whether every tier has it", () => {
  const yearly = (key: string, percent?: number) =>
    tier(key, "year", 9600, percent ? { yearly_saving: { monthly_amount: 800, amount: 2400, percent } } : {});
  assert.deepEqual(bestYearlySaving(tierCatalog([yearly("lite", 20), yearly("plus", 25), yearly("ultra", 30)])), { percent: 30, everyTier: false });
  assert.deepEqual(bestYearlySaving(tierCatalog([tier("lite", "month", 1000), yearly("lite", 20)])), { percent: 20, everyTier: true });
  assert.deepEqual(bestYearlySaving(tierCatalog([yearly("lite", 20), yearly("plus")])), { percent: 20, everyTier: false });
  // Nothing is worked out from the prices when commerce states no saving.
  assert.equal(bestYearlySaving(tierCatalog([tier("lite", "month", 1000), yearly("lite")])).percent, 0);
});

test("a monthly campaign saves against the regular monthly price", () => {
  const campaign = (regular_amount: number) => ({ campaign: { key: "launch", name: { en: "Launch" }, ends_at: "2027-01-29T00:00:00+08:00", regular_amount } });
  const plus = tier("plus", "month", 4500, campaign(5000));
  const ultra = tier("ultra", "month", 17000, campaign(20000));
  assert.deepEqual([plus, ultra, tier("lite", "month", 1500)].map(monthlyCampaignSaving), [10, 15, 0]);
  assert.equal(monthlyCampaignSaving(tier("plus", "year", 45600, campaign(48000))), 0, "a yearly price states its own saving");
  assert.deepEqual(bestMonthlyCampaignSaving(tierCatalog([tier("lite", "month", 1500), plus, ultra])), { percent: 15, firstMonth: false });
  assert.deepEqual(bestMonthlyCampaignSaving(tierCatalog([tier("lite", "month", 1500)])), { percent: 0, firstMonth: false });
});

test("a first-month campaign renews at the regular price, any other keeps its own", () => {
  const campaign = { key: "launch", name: { en: "Launch" }, ends_at: "2027-01-29T00:00:00+08:00", regular_amount: 5000 };
  const kept = tier("plus", "month", 4500, { campaign });
  const firstMonth = tier("plus", "month", 4500, { campaign: { ...campaign, first_period_only: true } });
  assert.deepEqual([kept, firstMonth, tier("lite", "month", 1500)].map(renewalAmount), [4500, 5000, 1500]);
  assert.deepEqual([kept, firstMonth].map(product => inPlanUsd(product, 100)), [0.45, 0.5]);
  assert.deepEqual(bestMonthlyCampaignSaving(tierCatalog([firstMonth])), { percent: 10, firstMonth: true });
});

test("the announced campaign is the first to end among plans the member can move up to", () => {
  const campaign = (key: string, ends_at: string) => ({ key, name: { en: key }, ends_at, regular_amount: 48000 });
  const catalog = tierCatalog([
    tier("lite", "month", 1000),
    tier("plus", "year", 45600, { campaign: campaign("launch", "2026-12-29T00:00:00+08:00") }),
    tier("ultra", "year", 168000, { campaign: campaign("later", "2027-01-05T00:00:00+08:00") }),
  ]);
  assert.equal(openCampaign({ is_vip: false } as MembershipInfo, catalog)?.key, "launch");
  const plus = { is_vip: true, vip_level: "plus", vip_billing_period: "year" } as MembershipInfo;
  assert.equal(openCampaign(plus, catalog)?.key, "later");
  const ultra = { is_vip: true, vip_level: "ultra", vip_billing_period: "year" } as MembershipInfo;
  assert.equal(openCampaign(ultra, catalog), undefined);
  const grantedLite = { is_vip: true, vip_level: "lite", vip_billing_period: "month", vip_cancel_at_period_end: true, billing_portal_enabled: false } as MembershipInfo;
  assert.equal(openCampaign(grantedLite, catalog)?.key, "launch");
  assert.equal(openCampaign({ is_vip: false } as MembershipInfo, tierCatalog([tier("lite", "month", 1000)])), undefined);
  // Cancelled subscriptions and unpaid renewals settle first, so no campaign banner is shown.
  const cancelled = { is_vip: true, vip_level: "lite", vip_billing_period: "month", vip_cancel_at_period_end: true, billing_portal_enabled: true } as MembershipInfo;
  const unpaid = { is_vip: false, unpaid_renewal_tier: "lite" } as MembershipInfo;
  assert.equal(needsRenewalAction(cancelled), true);
  assert.equal(needsRenewalAction(unpaid), true);
  assert.equal(needsRenewalAction(plus), false);
  assert.equal(openCampaign(cancelled, catalog), undefined);
  assert.equal(openCampaign(unpaid, catalog), undefined);
});

test("the time left counts days, hours, minutes and seconds down to the end", () => {
  const end = "2026-12-29T00:00:00+08:00";
  const at = (iso: string) => timeLeft(end, Date.parse(iso));
  assert.deepEqual(at("2026-12-22T05:07:55+08:00"), { days: 6, hours: 18, minutes: 52, seconds: 5 });
  assert.deepEqual(at("2026-12-28T23:59:59.500+08:00"), { days: 0, hours: 0, minutes: 0, seconds: 1 });
  assert.equal(at(end), undefined);
  assert.equal(at("2026-12-30T00:00:00+08:00"), undefined);
});

test("an upgrade that keeps the period adds the plans' difference for the time left in the month", () => {
  const seconds = (iso: string) => Date.parse(iso) / 1000;
  const preview = {
    kind: "upgrade", from_sku_code: "lite", to_sku_code: "plus", currency: "usd", new_plan_amount: 3333, proration_credit: -667, total: 2666, amount_due: 2666,
    keeps_period: true, current_period_start: "2026-04-01T00:00:00Z", new_period_end: "2026-05-01T00:00:00Z", proration_date: seconds("2026-04-11T00:00:00Z"),
  };
  assert.equal(addedMinutes(preview, 12000, 60000), 32000);
  assert.equal(addedMinutes(preview, 60000, 60000), 0);
  // A yearly plan counts the month the upgrade falls in: Jul 1 to Aug 1, half gone.
  const yearly = { ...preview, new_period_end: "2027-04-01T00:00:00Z", proration_date: seconds("2026-07-16T12:00:00Z") };
  assert.equal(addedMinutes(yearly, 60000, 240000), 90000);
  assert.equal(addedMinutes({ ...yearly, proration_date: seconds("2026-07-01T00:00:00Z") }, 60000, 240000), 180000);
  // Nothing is promised without the period, a plan's minutes, or when the period restarts.
  assert.equal(addedMinutes({ ...preview, current_period_start: undefined }, 12000, 60000), undefined);
  assert.equal(addedMinutes(preview, undefined, 60000), undefined);
  assert.equal(addedMinutes({ ...preview, keeps_period: false, current_period_start: "0001-01-01T00:00:00Z" }, 12000, 60000), undefined);
});
