import { formatLocaleNumber, type DokodTranslateFn as T } from "../../../../i18n";
import type { CatalogProduct, MembershipInfo } from "@dokod/sdk/account-center";
import { memberPlan, paidTiers, type BillingPeriod, type PaidTier } from "../../domain/plans";
import { money } from "./format";

export const count = (n: number) => formatLocaleNumber(n);

export const pricePer = (t: T, amount: number, currency: string, period: BillingPeriod) =>
  t("accountCenter.pricePer", { amount: money(amount, currency), period: t("accountCenter." + period) });

export function tierName(product: Pick<CatalogProduct, "name"> | undefined, tier: string | undefined, t: T) {
  if (paidTiers.includes(tier as PaidTier)) return t("accountCenter.tierName." + tier);
  return product?.name ?? "";
}

/** "7-day trial for $1": what a plan's paid trial offers, as a tag. */
export const paidTrialTag = (t: T, { trial, currency }: Pick<CatalogProduct, "trial" | "currency">) =>
  trial ? t("common.credits.offerTrial", { price: money(trial.amount, currency), count: trial.days }) : "";

/** "$1 first month": what the price for new members offers, as a tag. */
export const firstMonthTag = (t: T, { amount, currency }: Pick<CatalogProduct, "amount" | "currency">) =>
  t("accountCenter.firstMonth.tag", { price: money(amount, currency) });

/** The account's plan by name, with how it is billed: "Plus yearly", or as the paid trial it is in. */
export function planLabel(t: T, member: MembershipInfo) {
  if (!member.is_vip) return t("accountCenter.tierName.free");
  const plan = memberPlan(member);
  const name = tierName(member.currentSubscription ?? undefined, plan?.tier, t) || t("accountCenter.paid");
  if (member.vip_trial) return t("common.credits.paidTrial", { name });
  return plan ? t("accountCenter.planPeriod." + plan.period, { name }) : name;
}

/** Plan name separated from its billing-cycle badge ("Plus" + "Monthly"), for the overview card. */
export function planTitleParts(t: T, member: MembershipInfo): { name: string; period: string } {
  if (!member.is_vip) return { name: t("accountCenter.tierName.free"), period: "" };
  const plan = memberPlan(member);
  const name = tierName(member.currentSubscription ?? undefined, plan?.tier, t) || t("accountCenter.paid");
  if (member.vip_trial) return { name: t("common.credits.paidTrial", { name }), period: "" };
  return {
    name,
    period: plan ? t(plan.period === "year" ? "accountCenter.yearly" : "accountCenter.monthly") : "",
  };
}
