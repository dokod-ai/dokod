import type { MembershipInfo } from "@dokod/sdk/account-center";
import { proxy, useSnapshot, type Snapshot } from "valtio";
import type { DokodTranslateFn as T } from "../../../i18n";
import type { AccountCreditsService } from "../contract";
import { memberPlan, paidTiers, type PaidTier } from "../domain/plans";

export type Tier = "free" | PaidTier;
export type TierBilling = "trial" | "month" | "year";
type Member = Snapshot<MembershipInfo>;

export function isTier(value: string | undefined): value is Tier {
  return value === "free" || paidTiers.some(tier => tier === value);
}

export const memberTier = (member: Member) =>
  member.is_vip ? memberPlan(member)?.tier ?? member.vip_level : "free";

export const memberBilling = (member: Member): TierBilling | undefined =>
  member.vip_trial ? "trial" : memberPlan(member)?.period;

export function billingText(t: T, billing: TierBilling): string {
  return billing === "trial" ? t("common.credits.badgeTrial")
    : billing === "year" ? t("common.credits.badgeYear")
    : t("common.credits.badgeMonth");
}

const notLoaded: { member: { data?: MembershipInfo } } = proxy({ member: {} });

/** How the current paid tier is billed; undefined until a membership of that same tier has loaded. */
export function useTierBilling(service: AccountCreditsService): TierBilling | undefined {
  const { machineMinutes } = useSnapshot(service.store);
  const { ready } = useSnapshot(service.panel);
  const store: { readonly member: { readonly data?: MembershipInfo } } = (ready && service.session?.store) || notLoaded;
  const member = useSnapshot(store).member.data;
  if (!machineMinutes || machineMinutes.plan === "free") return undefined;
  if (machineMinutes.paidTrial) return "trial";
  return member && memberTier(member) === machineMinutes.plan ? memberBilling(member) : undefined;
}
