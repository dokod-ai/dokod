import { Card } from "@dokod/ui-system/components/card";
import { CreditsIcon } from "@dokod/ui-system/icons/system-icons";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../../i18n";
import { Button } from "@dokod/ui-system/components/button";
import { Progress } from "@dokod/ui-system/components/progress";
import { ArrowUpRightIcon, ChevronRightIcon } from "@dokod/ui-system/icons";
import type { MembershipInfo } from "@dokod/sdk/account-center";
import { usePaneSnapshot } from "../../../../shared/useVisibleSnapshot";
import { IAccountCredits } from "../../contract";
import { dateText } from "../../domain/center";
import { minutesStanding, trialStanding, type MachineMinutes } from "../../domain/credits";
import { memberPlan, needsRenewalAction, type TierCatalog } from "../../domain/plans";
import { ResourceView, useCenter, useCenterState } from "./Common";
import { AccountHelp } from "./AccountHelp";
import { CreditsLabel } from "../CreditsLabel";
import { displayDate, points } from "./format";
import { PlanNotices } from "./PlanNotices";
import { standingText } from "../standingText";
import { trialText } from "../trialText";
import { count, planLabel, pricePer } from "./planText";

/** This month's machine minutes against the plan's (or the one-time free) allowance. */
function MinutesUsage({ minutes, onUsage }: { minutes: MachineMinutes; onUsage(): void }) {
  const { t } = useDokodI18n();
  const { allowanceMinutes: allowance, usedMinutes: used, windowEnd } = minutes;
  const trial = trialStanding(minutes, Date.now());
  const label = t("common.credits.machineMinutesUsedLabel");
  const until = dateText(windowEnd ?? undefined);
  // A paid window on the free plan is a plan grant still usable after leaving the paid plan.
  const monthly = !!windowEnd && minutes.plan !== "free" && !minutes.paidTrial;
  const standing = minutesStanding(minutes);

  const { computersRunning } = usePaneSnapshot(useService(IAccountCredits).store);
  const status = standingText(t, standing, computersRunning);
  return (
    <div className="ac-member-usage">
      <div className="ac-row">
        {label}
        <Button variant="link" size="xs" onClick={onUsage}>{t("accountCenter.viewUsage")}</Button>
      </div>
      <div><strong className="ac-figure">{count(used)}</strong>{" "}
        <span className="ac-minutes-unit">/ {count(allowance)}</span>
      </div>
      <Progress
        tone="brand"
        value={allowance > 0 ? Math.min(100, used / allowance * 100) : 0}
        aria-label={label}
      />
      <p>
        <span>{t("common.credits.minutesLeft", { minutes: count(minutes.leftMinutes) })}</span>
        {trial && <span>{trialText(t, trial)}</span>}
        {until && <span>{t(monthly ? "common.credits.monthMinutesUntil" : "common.credits.planMinutesUntil", { date: displayDate(until) })}</span>}
      </p>
      {standing === "freeExhausted" && (
        <p>
          {!trial && <span>{status}</span>}
          <span>{t("accountCenter.minutesUsedUpHint")}</span>
        </p>
      )}
      {/* A plan whose minutes are still being granted has none to be past. */}
      {standing === "overage" && allowance > 0 && <p>{status}</p>}
      {standing === "creditsShort" && (
        <p className="ac-member-paused">{status}</p>
      )}
    </div>
  );
}

function Plan({ member, paused, onPlans }: { member: MembershipInfo; paused: boolean; onPlans(): void }) {
  const { t } = useDokodI18n();
  const session = useCenter(),
    state = useCenterState();
  const plan = memberPlan(member);
  const price = member.currentSubscription;
  const renews = !!member.vip_renew_at;
  const date = dateText(member.vip_renew_at || member.vip_valid_until);
  // PlanNotices owns the portal action when the subscription needs to be resumed or paid.
  const needsAttention = needsRenewalAction(member);
  const upgradable = !needsAttention && !(plan?.tier === "ultra" && plan.period === "year");
  return (
    <div className="ac-plan" role="group" aria-label={t("accountCenter.current")}>
      <div className="ac-row">
        <div>
          <strong className="ac-tier-title">{planLabel(t, member)}</strong>
          {member.is_vip && !needsAttention && (
            <div className="ac-renewal">
              <span>
                {date && member.vip_trial && price ? (
                  t("accountCenter.paidTrial.until", {
                    date: displayDate(date),
                    price: pricePer(t, price.amount, price.currency, "month"),
                  })
                ) : date ? (
                  <>
                    {t(renews ? "accountCenter.renews" : "accountCenter.ends")} <time dateTime={date}>{displayDate(date)}</time>
                  </>
                ) : (
                  t("accountCenter.active")
                )}
              </span>
              {member.billing_portal_enabled && (
                <Button variant="link" size="xs" disabled={!!state.busyAction} onClick={() => void session.portal()}>
                  {t("accountCenter.manage")}
                  <ArrowUpRightIcon aria-hidden />
                </Button>
              )}
            </div>
          )}
        </div>
        {state.plans.data?.length !== 0 && (
          <Button variant={upgradable && !paused ? "default" : "outline"} onClick={onPlans}>
            {t(upgradable ? "common.credits.upgrade" : "accountCenter.seePlans")}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * What the account has now: its plan, credits and bills, divided by lines. Choosing a plan is the plans dialog's. An
 * account not held to machine minutes has no plan to show.
 */
export function AccountOverview({ enforced, onPlans, onTopUp, onUsage, onBills }: {
  enforced: boolean;
  onPlans(): void;
  onTopUp(): void;
  onUsage(): void;
  onBills(): void;
}) {
  const { t } = useDokodI18n();
  const state = useCenterState();
  // Credits ran out and Cloud Computers refuse work: a top-up lifts that at once, so it is the main action.
  const paused = !!state.minutes.data && minutesStanding(state.minutes.data) === "creditsShort";
  return (
    <ResourceView id="member">
    {member => {
      const billed = enforced || member.is_vip;
      const minutes = billed && state.minutes.data;
      return (
        <>
          <Card padding="none" className="ac-resources" data-split={!!minutes}>
            {billed && (
              <div className="ac-plan-heading">
                <Plan member={member} paused={paused} onPlans={onPlans} />
                <PlanNotices emphasizeResume member={member} catalog={(state.plans.data ?? []) as TierCatalog} />
              </div>
            )}
            {minutes && <MinutesUsage minutes={minutes} onUsage={onUsage} />}
            <div className="ac-credit-summary">
              <div className="ac-row">
                <span className="ac-credit-label">
                  <CreditsIcon size={18} aria-hidden />
                  <CreditsLabel paid={member.is_vip} />
                  <strong>{points(state.wallet.data?.balance ?? Number(member.available_credits))}</strong>
                </span>
                {!minutes && <Button variant="link" size="xs" onClick={onUsage}>{t("accountCenter.viewUsage")}</Button>}
                <Button variant="link" size="xs" onClick={onTopUp}>
                  {t("accountCenter.topup")}
                </Button>
              </div>
            </div>
            {billed && (
              <Button className="ac-member-bills" variant="ghost" aria-label={t("accountCenter.viewBills")} onClick={onBills}>
                {t("accountCenter.bills")} <ChevronRightIcon />
              </Button>
            )}
          </Card>
          {billed && <AccountHelp on={member.is_vip ? "paid" : "free"} />}
        </>
      );
    }}
    </ResourceView>
  );
}
