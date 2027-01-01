import { useEffect } from "react";
import { useDokodI18n } from "../../../i18n";
import type { AccountCreditsService } from "../contract";
import { isTier, useTierBilling } from "./tierBilling";

/** The tier as plain text beside the rail avatar. Only a trial is added to it; the menu card says how the tier is billed. */
export function CurrentTierLabel({ service, tier, trial }: {
  service: AccountCreditsService;
  tier: string;
  trial?: boolean;
}) {
  const { t } = useDokodI18n();
  const billing = useTierBilling(service);
  useEffect(() => {
    if (isTier(tier) && tier !== "free" && !trial) service.preloadCenter("badge");
  }, [service, tier, trial]);
  if (!isTier(tier)) return null;
  const name = t(`common.requestErrors.planTier.${tier}`);
  return (
    <span className="dokod-rail-account-trigger__tier truncate">
      {billing === "trial" ? t("common.credits.paidTrial", { name }) : name}
    </span>
  );
}
