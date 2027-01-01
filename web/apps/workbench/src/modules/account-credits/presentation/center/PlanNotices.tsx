import { useDokodI18n } from "../../../../i18n";
import { Button } from "@dokod/ui-system/components/button";
import { Card } from "@dokod/ui-system/components/card";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { OpenLinkLinedIcon } from "@dokod/ui-system/icons";
import type { MembershipInfo, PlanChange } from "@dokod/sdk/account-center";
import { dateText } from "../../domain/center";
import { endsByItself, memberPlan, openChange, periodOnly, unpaidTier, type PaidTier, type TierCatalog } from "../../domain/plans";
import { useCenter, useCenterState } from "./Common";
import { displayDate } from "./format";
import { tierName } from "./planText";

/** A membership that ends keeps access until then; a cancelled subscription is resumed in the billing portal. */
function EndingNotice({ member, primary }: { member: MembershipInfo; primary: boolean }) {
  const { t } = useDokodI18n();
  const session = useCenter(),
    state = useCenterState();
  const date = dateText(member.vip_valid_until);
  return (
    <Card padding="none" className="ac-plan-notice" role="status">
      <span>{date ? t(endsByItself(member) ? "accountCenter.lastsUntil" : "accountCenter.endsOn", { date: displayDate(date) }) : t("accountCenter.noRenew")}</span>
      {member.billing_portal_enabled && (
        <Button size="sm" variant={primary ? "default" : "outline"} disabled={!!state.busyAction} onClick={() => void session.portal()}>
          {t("accountCenter.resume")}
          <OpenLinkLinedIcon />
        </Button>
      )}
    </Card>
  );
}

/** A renewal that is not paid: paying it in the billing portal brings the plan back. */
function UnpaidNotice({ member, tier }: { member: MembershipInfo; tier: PaidTier }) {
  const { t } = useDokodI18n();
  const session = useCenter(),
    state = useCenterState();
  return (
    <Card padding="none" className="ac-plan-notice" role="status">
      <span>{t("accountCenter.unpaidNotice", { name: tierName(undefined, tier, t) })}</span>
      {member.billing_portal_enabled && (
        <Button size="sm" disabled={!!state.busyAction} onClick={() => void session.portal()}>
          {t("accountCenter.payInvoice")}
          <OpenLinkLinedIcon />
        </Button>
      )}
    </Card>
  );
}

/** The member's open change: a scheduled switch they can take back, or an upgrade waiting for payment. */
function ChangeNotice({ change, catalog, member }: { change: PlanChange; catalog: TierCatalog; member: MembershipInfo }) {
  const { t } = useDokodI18n();
  const session = useCenter(),
    state = useCenterState();
  const product = catalog.find(p => p.sku_code === change.to_sku_code);
  const from = memberPlan(member);
  const target = tierName(product, change.to_tier_key, t) || change.to_sku_code;
  const current = tierName(undefined, from?.tier, t);
  // A switch within the tier is told by its billing period, or both names would read the same.
  const sameTier = !!from && !!product && periodOnly(member, product);
  const name = sameTier ? t("accountCenter.planPeriod." + (product.billing_period === "year" ? "year" : "month"), { name: target }) : target;
  const scheduled = change.status === "scheduled";
  return (
    <Card padding="none" className="ac-plan-notice" role="status">
      <span>
        {scheduled
          ? t("accountCenter.scheduledNotice", { name, date: displayDate(dateText(change.effective_at)) })
          : t("accountCenter.paymentNotice", { name })}
      </span>
      {scheduled ? (
        <Button size="sm" variant="outline" disabled={!!state.busyAction} onClick={() => void session.keepPlan()}>
          {state.busyAction === "keepPlan" && <Spinner size={13} />}
          {t("accountCenter.keepPlan", { name: sameTier ? t("accountCenter.planPeriod." + from.period, { name: current }) : current })}
        </Button>
      ) : (
        change.hosted_invoice_url && (
          <Button size="sm" disabled={!!state.busyAction} onClick={() => void session.payChange(change)}>
            {t("accountCenter.payInvoice")}
            <OpenLinkLinedIcon />
          </Button>
        )
      )}
    </Card>
  );
}

/** What the member has to know or do about their plan, above the plans and in Settings. */
export function PlanNotices({ member, catalog, emphasizeResume = false, hideEnding = false }: { member: MembershipInfo; catalog: TierCatalog; emphasizeResume?: boolean; hideEnding?: boolean }) {
  const change = openChange(useCenterState().change.data);
  const unpaid = unpaidTier(member);
  return (
    <>
      {unpaid && <UnpaidNotice member={member} tier={unpaid} />}
      {!hideEnding && member.is_vip && member.vip_cancel_at_period_end && <EndingNotice member={member} primary={emphasizeResume && !unpaid} />}
      {change && !unpaid && <ChangeNotice change={change} catalog={catalog} member={member} />}
    </>
  );
}
