import { NoticeBanner } from "../../../shared/NoticeBanner";
import type { ComponentProps } from "react";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../i18n";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAccountCredits } from "../contract";
import { isTopPlan, minutesRefuse, refusalOffers, sendBlockedKey } from "../domain/credits";
import { PaywallActions } from "./PaywallActions";

type LocalOffer = ComponentProps<typeof PaywallActions>["local"];

/**
 * Says over a composer why its messages cannot be sent and what lifts that. Used-up time stops every send, so it is
 * the loudest; a plan limit ends as soon as another Cloud Computer stops, so it only warns. Where `local` is null no
 * local computer is offered.
 */
export function PlanRefusalBanner({ refusal, local }: { refusal: "time" | "limit"; local?: LocalOffer }) {
  const { t } = useDokodI18n();
  const { machineMinutes: minutes, plans } = usePaneSnapshot(useService(IAccountCredits).store);
  const plan = minutes?.plan;
  const text =
    refusal === "limit" ? t(isTopPlan(plans, plan) ? "common.chat.failures.planLimitTop" : "common.chat.failures.planLimit")
    : t(sendBlockedKey(minutes, Date.now()));
  return (
    <NoticeBanner className="chat-recovery" tone={refusal === "limit" ? "warning" : "danger"} required data-testid="plan-refusal-banner">
      <span role="status" className="chat-recovery__text">{text}</span>
      <div className="chat-recovery__actions">
        <PaywallActions from="composer_banner" size="xs" lead offers={refusalOffers(plan, refusal)} local={local} />
      </div>
    </NoticeBanner>
  );
}

/** The used-up time banner before anything is sent: shown while the minutes as last read refuse a Cloud Computer. */
export function TimeUsedUpBanner({ local }: { local?: LocalOffer }) {
  const { machineMinutes } = usePaneSnapshot(useService(IAccountCredits).store);
  return machineMinutes && minutesRefuse(machineMinutes) ? <PlanRefusalBanner refusal="time" local={local} /> : null;
}
