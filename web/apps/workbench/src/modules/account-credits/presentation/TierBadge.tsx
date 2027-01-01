import type { MembershipInfo } from "@dokod/sdk/account-center";
import { Badge } from "@dokod/ui-system/components/badge";
import { useDokodI18n } from "../../../i18n";
import { billingText, isTier, memberBilling, memberTier } from "./tierBilling";

/** The member's tier and billing on the plans page, with doko's face in the tier's colors. */
export function TierBadge({ member }: { member: MembershipInfo }) {
  const { t } = useDokodI18n();
  const tier = memberTier(member);
  if (!isTier(tier)) return null;
  const billing = memberBilling(member);
  return (
    <Badge className="dokod-account-tier" data-tier={tier}>
      <span aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16">
          <path fill="var(--tier-fur)" d="M.35 9.7 1.6 1.3Q1.76.25 2.64 1L5.8 4Q8 3.43 10.2 4L13.36 1Q14.24.25 14.4 1.3L15.65 9.7C16.36 16.77-.36 16.77.35 9.7Z" />
          <path d="M3.72 9.66q1.3-3.37 2.55 0m3.46 0q1.3-3.37 2.55 0" fill="none" stroke="var(--tier-eyes)" strokeWidth="1.6" strokeLinecap="round" />
          {tier === "ultra" && <path fill="var(--tier-spark)" d="M16 0Q16.4 2 18.3 2.5Q16.4 3 16 5Q15.6 3 13.7 2.5Q15.6 2 16 0Z" />}
        </svg>
      </span>
      {tier === "free" ? "Free" : t(`common.requestErrors.planTier.${tier}`)}
      {tier !== "free" && billing && <span> {billingText(t, billing)}</span>}
    </Badge>
  );
}
