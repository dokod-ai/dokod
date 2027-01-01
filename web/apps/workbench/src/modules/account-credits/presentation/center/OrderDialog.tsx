import { useState } from "react";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { Dialog, DialogContent, DialogTitle } from "@dokod/ui-system/components/dialog";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { OpenLinkLinedIcon } from "@dokod/ui-system/icons";
import { formatLocaleDateTime, useDokodI18n, type DokodTranslateFn as T } from "../../../../i18n";
import type { AccountCenterSession } from "../../application/accountCenterSession";
import type { AccountCreditsService } from "../../contract";
import type { MembershipInfo } from "@dokod/sdk/account-center";
import { dateText, type OrderFlow } from "../../domain/center";
import { planTier, type PlanTiers } from "../../domain/plans";
import { PlanReceipt, ReceiptArt } from "./PurchaseReceipt";
import { Details, overPlans } from "./Common";
import { displayDate, money, points, topupValidity } from "./format";
import { count, pricePer, tierName } from "./planText";
import "./accountCenter.css";

function result(t: T, { kind, tier, trial, firstMonth }: OrderFlow, tiers: PlanTiers | undefined, member: MembershipInfo | undefined): [string, string] {
  if (kind === "topup") return [t("accountCenter.order.creditsReady"), t("accountCenter.order.creditsReadyNote")];
  const name = tierName(undefined, tier, t);
  const plan = member?.vip_trial ? member.currentSubscription : undefined;
  if (plan && plan.tier_key === tier)
    return [
      t("accountCenter.order.planReady", { name: t("common.credits.paidTrial", { name }) }),
      t("accountCenter.paidTrial.until", {
        date: displayDate(dateText(member?.vip_valid_until)),
        price: pricePer(t, plan.amount, plan.currency, "month"),
      }),
    ];
  if (firstMonth && name && member?.is_vip && member.vip_renew_at)
    return [
      t("accountCenter.order.planReady", { name }),
      t("accountCenter.firstMonth.renewsOn", {
        date: formatLocaleDateTime(member.vip_renew_at, { month: "long", day: "numeric" }),
        price: money(firstMonth.renewal, firstMonth.currency),
      }),
    ];
  const minutes = !trial && !member?.vip_trial && tiers && tier ? planTier(tiers, tier)?.monthlyMinutes : undefined;
  return [
    name ? t("accountCenter.order.planReady", { name }) : t("accountCenter.order.paid"),
    minutes ? t("accountCenter.order.planReadyNote", { minutes: count(minutes) }) : t("accountCenter.order.paidNote"),
  ];
}

/** Asks whether to go on with an order that is not paid: nothing was charged, and what paying brings. */
function unpaid(t: T, { phase, kind, tier, trial, firstMonth }: OrderFlow, tiers: PlanTiers | undefined): [string, string] {
  const lapsed = phase === "cancelled";
  if (kind === "topup")
    return [t("accountCenter.order.unpaidTopup"), t(lapsed ? "accountCenter.order.lapsedNote" : "accountCenter.order.unpaidTopupNote")];
  const name = tierName(undefined, tier, t);
  const minutes = tiers && tier ? planTier(tiers, tier)?.monthlyMinutes : undefined;
  if (trial && name)
    return [
      t("accountCenter.order.unpaidPlan", { name: t("common.credits.paidTrial", { name }) }),
      lapsed
        ? t("accountCenter.order.lapsedNote")
        : t("accountCenter.paidTrial.unpaidNote", {
            price: money(trial.amount),
            count: trial.days,
            renewal: pricePer(t, trial.regular_amount, "usd", "month"),
          }),
    ];
  return [
    name ? t("accountCenter.order.unpaidPlan", { name }) : t("accountCenter.order.unpaid"),
    lapsed
      ? t("accountCenter.order.lapsedNote")
      : firstMonth
        ? t("accountCenter.firstMonth.unpaidNote", {
            price: money(firstMonth.amount, firstMonth.currency),
            renewal: money(firstMonth.renewal, firstMonth.currency),
          })
        : minutes
          ? t("accountCenter.order.unpaidPlanNote", { name, minutes: count(minutes) })
          : t("accountCenter.order.unpaidNote"),
  ];
}

/** Follows one checkout: the payment page is open, commerce is being asked, then what came of it. */
export default function OrderDialog({ credits, session }: { credits: AccountCreditsService; session: AccountCenterSession }) {
  const { t } = useDokodI18n();
  const state = useSnapshot(session.store);
  const order = state.order;
  // The dialog keeps its last words while it fades out.
  const [last, setLast] = useState(order);
  if (order?.shown && order !== last) setLast(order);
  const flow = (order?.shown ? order : last) as OrderFlow | undefined;
  if (!flow) return null;
  const { phase } = flow;
  const [title, note] =
    phase === "fulfilled"
      ? result(t, flow, state.tiers.data as PlanTiers | undefined, state.member.data as MembershipInfo | undefined)
      : phase === "unpaid" || phase === "cancelled"
        ? unpaid(t, flow, state.tiers.data as PlanTiers | undefined)
        : [
            t(`accountCenter.order.${phase}`),
            t(phase === "waiting" && flow.blocked ? "accountCenter.order.blockedNote" : `accountCenter.order.${phase}Note`),
          ];
  const member = !state.member.error && !state.member.busy ? state.member.data : undefined;
  const tier = flow.tier && state.tiers.data && planTier(state.tiers.data, flow.tier);
  const minutes = !state.minutes.error && state.minutes.data;
  const credited = phase === "fulfilled" && flow.kind === "topup";
  const receipt = phase === "fulfilled" && (!!flow.tier || credited);
  const working = phase === "confirming" || phase === "activating";
  const close = () => session.closeOrder();
  const choosePlan = () => {
    session.closeOrder("other_plan");
    credits.openCenter("plan", null);
  };
  const retry = () => {
    const next = session.retryOrder();
    if (next !== "opened") credits.openCenter(next === "plans" ? "plan" : "credit", null);
  };
  return (
    <Dialog open={!!order?.shown} onOpenChange={open => !open && close()}>
      <DialogContent
        layer="nested"
        overlayClassName={overPlans}
        className="dokod-center-detail ac-order"
        closeLabel={t("common.actions.close")}
        aria-describedby={undefined}
        data-phase={phase}
        data-appearance={receipt ? "receipt" : undefined}
        data-credited={credited || undefined}
        data-done={phase === "fulfilled" || undefined}
      >
        {receipt && <ReceiptArt tier={flow.tier} />}
        <DialogTitle>{title}</DialogTitle>
        {(!credited || !flow.topup) && <p role="status">
          {working && <Spinner size={14} />}
          {note}
        </p>}
        {credited && (
          <>
            {flow.topup && <strong className="ac-figure" role="status">+{points(flow.topup.credits)} <span>{t("accountCenter.credits")}</span></strong>}
            <Details rows={[
              ...(member ? [[t("common.credits.availableLabel"), points(Number(member.available_credits))] as const] : []),
              ...(flow.topup?.validity ? [[t("accountCenter.expiry"), topupValidity(t, flow.topup.validity)] as const] : []),
            ]} />
          </>
        )}
        {phase === "fulfilled" && tier && member?.is_vip && minutes && minutes.plan === flow.tier && (
          <PlanReceipt tier={tier} trialMinutes={minutes.paidTrial ? minutes.allowanceMinutes : undefined} />
        )}
        {phase === "waiting" ? (
          <div className="ac-dialog-buttons">
            <Button variant="ghost" onClick={flow.kind === "plan" ? choosePlan : close}>
              {t(flow.kind === "plan" ? "accountCenter.order.otherPlan" : "common.actions.close")}
            </Button>
            <Button asChild variant={flow.blocked ? "default" : "outline"}>
              <a href={flow.checkoutUrl} target="_blank" rel="noopener noreferrer" onClick={() => session.openedOrder()}>
                {t(flow.blocked ? "accountCenter.order.openPage" : "accountCenter.order.reopenPage")}
                <OpenLinkLinedIcon />
              </a>
            </Button>
          </div>
        ) : phase === "pending" || phase === "unknown" ? (
          <div className="ac-dialog-buttons">
            <Button variant="ghost" onClick={close}>
              {t("common.actions.close")}
            </Button>
            <Button onClick={() => session.refreshOrder()}>{t("accountCenter.order.refresh")}</Button>
          </div>
        ) : phase === "unpaid" || phase === "cancelled" || phase === "failed" ? (
          <div className="ac-dialog-buttons">
            {phase !== "failed" && flow.kind === "plan" ? (
              <Button variant="ghost" onClick={choosePlan}>
                {t("accountCenter.order.otherPlan")}
              </Button>
            ) : (
              <Button variant="ghost" onClick={close}>
                {t("common.actions.close")}
              </Button>
            )}
            <Button onClick={retry}>{t(phase === "unpaid" ? "accountCenter.order.continue" : "accountCenter.order.payAgain")}</Button>
          </div>
        ) : working ? null : (
          <div className="ac-dialog-buttons">
            <Button onClick={close}>{t(credited ? "common.actions.done" : "accountCenter.order.done")}</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
