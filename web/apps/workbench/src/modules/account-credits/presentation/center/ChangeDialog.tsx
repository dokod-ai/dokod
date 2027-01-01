import { WarningLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../../i18n";
import { usePaneSnapshot } from "../../../../shared/useVisibleSnapshot";
import { IAccountCredits } from "../../contract";
import type { MembershipInfo } from "@dokod/sdk/account-center";
import { dateText } from "../../domain/center";
import { addedMinutes, memberPlan, planTier, renewalAmount, type BillingPeriod, type PlanTiers, type TierCatalog } from "../../domain/plans";
import { DetailDialog, Details, useCenter, useCenterState } from "./Common";
import { displayDate, money } from "./format";
import { count, pricePer, tierName } from "./planText";
import { PlanReceipt, ReceiptArt } from "./PurchaseReceipt";

/** Previews a change, confirms it, then shows the outcome: applied, scheduled, or waiting for payment. */
export function ChangeDialog({
  member,
  catalog,
  plans,
}: {
  member: MembershipInfo;
  catalog: TierCatalog;
  plans: PlanTiers;
}) {
  const { t } = useDokodI18n();
  const session = useCenter(),
    state = useCenterState();
  const minutesNow = usePaneSnapshot(useService(IAccountCredits).store).machineMinutes;
  const flow = state.planChange;
  if (!flow) return null;
  const { preview, change, sameTier } = flow;
  const upgrade = flow.kind === "upgrade";
  const busy = flow.phase === "applying";
  const product = catalog.find(p => p.sku_code === flow.sku);
  const period: BillingPeriod = (preview?.to_billing_period || product?.billing_period) === "year" ? "year" : "month";
  const resuming = !upgrade && member.vip_cancel_at_period_end;
  const fromTier = memberPlan(member)?.tier;
  const current = tierName(undefined, fromTier, t);
  const until = displayDate(dateText(preview?.effective_at) || dateText(member.vip_valid_until) || dateText(member.vip_renew_at)) || "—";
  const annual = upgrade && sameTier;
  const downgrade = !upgrade && !sameTier && !resuming;
  const reviewing = flow.phase === "preview" || busy;
  const switchQuote = reviewing && (annual || downgrade);
  const nextPrice = preview?.renewal_amount != null
    ? pricePer(t, preview.renewal_amount, preview.currency, period)
    : product ? pricePer(t, renewalAmount(product), product.currency, period) : "";
  const nextDate = displayDate(dateText(preview?.new_period_end));
  const target = t("accountCenter.planPeriod." + period, { name: flow.name });
  const from = fromTier && planTier(plans, fromTier);
  const to = product?.tier_key ? planTier(plans, product.tier_key) : undefined;
  const minutes = to?.monthlyMinutes;
  const trialDisk = member.vip_trial ? from?.paidTrialDiskTotalGib : undefined;
  const due = preview ? money(preview.amount_due, preview.currency) : "";
  const applied = flow.phase === "done" && change?.status === "applied";
  const added = preview && addedMinutes(preview, from?.monthlyMinutes, minutes);
  const title =
    flow.phase === "done" && change
      ? t(
          change.status === "scheduled"
            ? "accountCenter.scheduledTitle"
            : change.status === "pending_payment"
              ? "accountCenter.paymentTitle"
              : sameTier
                ? "accountCenter.switchedToYearlyTitle"
                : "accountCenter.upgradedTitle",
          { name: target },
        )
      : upgrade
        ? sameTier
          ? t(member.vip_trial ? "accountCenter.subscribeYearly" : "accountCenter.monthToYear", { name: flow.name })
          : t("accountCenter.upgradeTitle", { name: flow.name })
        : resuming
          ? t("accountCenter.resumeSwitchTitle", { name: flow.name })
          : sameTier
            ? t("accountCenter.toMonthly")
            : t("accountCenter.downgradeTitle", { name: flow.name });
  const note =
    flow.phase === "loading"
      ? t("accountCenter.pricing")
      : flow.phase === "error"
        ? ""
        : flow.phase === "done" && change
          ? change.status === "scheduled"
            ? t("accountCenter.scheduledNotice", { name: sameTier ? target : flow.name, date: displayDate(dateText(change.effective_at)) })
            : change.status === "pending_payment"
              ? t("accountCenter.paymentNote")
              : sameTier
                ? nextDate
                  ? `${t("accountCenter.renews")} ${nextDate}`
                  : ""
                : t("accountCenter.upgradedNote", { name: flow.name })
          : switchQuote
            ? t(downgrade ? "accountCenter.atRenewal" : member.vip_trial ? "accountCenter.endTrial" : "accountCenter.yearStarts")
          : upgrade
            ? member.vip_trial && minutes
              ? t("accountCenter.paidTrial.upgradeNote", { minutes: count(minutes) })
              : preview?.keeps_period
              ? added === undefined
                ? t("accountCenter.upgradeNote")
                : t("accountCenter.upgradeAddsMinutesNote", { minutes: count(added) })
              : minutes && !sameTier
                ? t("accountCenter.upgradeMinutesNote", { minutes: count(minutes) })
                : t("accountCenter.upgradeNote")
            : t(resuming ? "accountCenter.resumeSwitchNote" : "accountCenter.downgradeNote", {
                // A same-plan change only moves the billing period, so both sides name theirs.
                current: sameTier
                  ? t("accountCenter.planPeriod." + (period === "year" ? "month" : "year"), { name: current })
                  : current,
                name: sameTier ? target : flow.name,
                date: until,
                price: nextPrice,
              });
  // Only an account the plan limits apply to loses computers to a lower plan.
  const keeps = !upgrade && !sameTier ? to?.maxRetained : undefined;
  const warnLimit = minutesNow?.enforced && !!keeps && keeps < (minutesNow.limits?.maxRetained ?? 0)
    && flow.phase !== "loading" && flow.phase !== "error";
  const resumeFirst = flow.error === "accountCenter.changeRefused.cancel_at_period_end";
  const confirm =
    reviewing
      ? {
          label: upgrade
            ? t(sameTier ? "accountCenter.confirmToYearly" : "accountCenter.confirmUpgrade", {
                amount: due,
              })
            : t(downgrade ? "accountCenter.confirmAtRenewal" : "accountCenter.confirmDowngrade"),
          run: () => void session.confirmChange(),
        }
      : flow.phase === "done" && change?.status === "pending_payment" && change.hosted_invoice_url
        ? { label: t("accountCenter.payInvoice"), run: () => void session.payChange(change) }
        : resumeFirst && member.billing_portal_enabled
          ? { label: t("accountCenter.resume"), run: () => void session.portal() }
          : undefined;
  const done = flow.phase === "done" && !!change && change.status !== "pending_payment";
  return (
    <DetailDialog
      appearance={applied ? "receipt" : switchQuote ? "switch" : upgrade ? "quote" : "review"}
      artwork={applied && to ? <ReceiptArt tier={to.plan} /> : undefined}
      title={title}
      note={note}
      warning={warnLimit && !switchQuote ? t("accountCenter.downgradeKeepNote", { name: flow.name, count: keeps }) : undefined}
      busy={busy}
      done={done}
      disabled={!!state.busyAction && !busy}
      error={flow.error ? t(flow.error) : state.actionError && t(state.actionError)}
      onClose={() => session.closeChange()}
      confirm={confirm?.label}
      // The change is made and waits for its payment: leaving takes nothing back.
      cancel={reviewing && downgrade ? t("accountCenter.notNow") : flow.phase === "done" && confirm ? t("common.actions.close") : undefined}
      onConfirm={confirm?.run}
    >
      {applied && to && <PlanReceipt tier={to} />}
      {preview && reviewing && annual && (
        <>
          <div className="ac-switch-summary">
            <Details rows={[
              [t("accountCenter.firstYear"), money(preview.new_plan_amount, preview.currency)],
              ...(preview.proration_credit < 0
                ? [[t("accountCenter.periodCredit"), money(preview.proration_credit, preview.currency)] as const]
                : []),
            ]} />
            <div className="ac-order-total">
              {t("accountCenter.dueToday")}
              <strong>{due}</strong>
            </div>
          </div>
          <Details rows={[
            ...(nextDate || nextPrice
              ? [[t("accountCenter.renews"), <span className="ac-switch-renewal">{nextDate && <span>{nextDate}</span>}{nextPrice}</span>] as const]
              : []),
            ...(member.vip_trial && minutes
              ? [[t("accountCenter.compare.minutes"), count(minutes)] as const]
              : []),
            ...(trialDisk && to?.diskTotalGib && trialDisk !== to.diskTotalGib
              ? [[t("accountCenter.compare.diskTotal"), <span className="ac-switch-disk">
                  <span>{count(trialDisk)} GB</span> → <b>{count(to.diskTotalGib)} GB</b>
                </span>] as const]
              : []),
          ]} />
        </>
      )}
      {preview && reviewing && downgrade && (
        <>
          <div className="ac-switch-summary">
            <Details rows={[
              [t("accountCenter.benefitsUntil", { name: current }), until],
              [target, <strong>{nextPrice || "—"}</strong>],
            ]} />
          </div>
          {warnLimit && (
            <div className="ac-switch-warning" data-testid="dialog-warning">
              <WarningLinedIcon size={16} aria-hidden />
              <div>
                <b>{t("accountCenter.keepLimit", { name: flow.name, count: keeps })}</b>
                <p>{t("accountCenter.keepRisk")}</p>
              </div>
            </div>
          )}
        </>
      )}
      {preview && upgrade && !sameTier && flow.phase !== "done" && (
        <>
          {from && to && (
            <div className="ac-change">
              <div><span>{t("accountCenter.planChange")}</span><b>{current}</b><span>→</span><b>{flow.name}</b></div>
              {!member.vip_trial && (
                <div><span>{t("accountCenter.compare.minutes")}</span><span>{count(from.monthlyMinutes)}</span><span>→</span><b>{count(to.monthlyMinutes)}</b></div>
              )}
              {from.maxRunning > 0 && to.maxRunning > 0 && (
                <div><span>{t("accountCenter.compare.running")}</span><span>{count(from.maxRunning)}</span><span>→</span><b>{count(to.maxRunning)}</b></div>
              )}
              {from.diskTotalGib > 0 && to.diskTotalGib > 0 && (
                <div><span>{t("accountCenter.compare.diskTotal")}</span><span>{count((member.vip_trial && from.paidTrialDiskTotalGib) || from.diskTotalGib)} GB</span><span>→</span><b>{count(to.diskTotalGib)} GB</b></div>
              )}
            </div>
          )}
          <Details
            rows={[
              [
                preview.keeps_period
                  ? t("accountCenter.timeLeftOn", { name: flow.name })
                  : target,
                money(preview.new_plan_amount, preview.currency),
              ],
              ...(member.vip_trial
                ? []
                : [
                    [t("accountCenter.unusedCredit", { name: current }), money(preview.proration_credit, preview.currency)] as [string, string],
                  ]),
            ]}
          />
          <div className="ac-order-total">
            {t("accountCenter.dueToday")}
            <strong>{due}</strong>
          </div>
          <Details
            rows={[
              ...(preview.keeps_period && preview.current_period_start && preview.new_period_end
                ? [
                    [
                      t("accountCenter.samePeriod"),
                      `${displayDate(dateText(preview.current_period_start))} – ${displayDate(dateText(preview.new_period_end))}`,
                    ] as [string, string],
                  ]
                : preview.new_period_start && preview.new_period_end
                ? [
                    [
                      t("accountCenter.newPeriod"),
                      `${displayDate(dateText(preview.new_period_start))} – ${displayDate(dateText(preview.new_period_end))}`,
                    ] as [string, string],
                  ]
                : []),
              ...(nextPrice ? [[t("accountCenter.renewalPrice"), nextPrice] as const] : []),
            ]}
          />
        </>
      )}
    </DetailDialog>
  );
}
