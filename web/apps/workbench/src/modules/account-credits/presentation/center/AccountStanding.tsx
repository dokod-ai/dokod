import type { ReactNode } from "react";
import type { MembershipInfo, PlanChange } from "@dokod/sdk/account-center";
import { TierBadge } from "../TierBadge";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { ArrowUpRightIcon } from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../../i18n";
import { dateText } from "../../domain/center";
import {
  endsByItself,
  memberPlan,
  needsRenewalAction,
  openChange,
  periodOnly,
  unpaidTier,
  type TierCatalog,
} from "../../domain/plans";
import { useCenter, useCenterState } from "./Common";
import { displayDate } from "./format";
import { tierName } from "./planText";

/** Whose plans these are. */
export type AccountOwner = { readonly name: string; readonly avatar: ReactNode };

type StandingStatus = {
  readonly tone: "quiet" | "warning";
  readonly text: string;
  readonly action?: ReactNode;
};

function standingStatus(
  member: MembershipInfo,
  catalog: TierCatalog,
  change: PlanChange | undefined,
  t: ReturnType<typeof useDokodI18n>["t"],
  busyAction: string | null,
  actions: {
    portal: () => Promise<unknown>;
    keepPlan: () => Promise<unknown>;
    payChange: (change: PlanChange) => Promise<unknown>;
  },
): StandingStatus | undefined {
  const unpaid = unpaidTier(member);
  if (unpaid) {
    return {
      tone: "warning",
      text: t("accountCenter.unpaidNotice", { name: tierName(undefined, unpaid, t) }),
      action: member.billing_portal_enabled ? (
        <Button size="xs" disabled={!!busyAction} onClick={() => void actions.portal()}>
          {t("accountCenter.payInvoice")}
          <ArrowUpRightIcon aria-hidden />
        </Button>
      ) : undefined,
    };
  }

  if (member.is_vip && member.vip_cancel_at_period_end) {
    const date = dateText(member.vip_valid_until);
    return {
      tone: "quiet",
      text: date
        ? t(endsByItself(member) ? "accountCenter.lastsUntil" : "accountCenter.endsOn", { date: displayDate(date) })
        : t("accountCenter.noRenew"),
      action: member.billing_portal_enabled ? (
        <Button size="xs" variant="outline" disabled={!!busyAction} onClick={() => void actions.portal()}>
          {t("accountCenter.resume")}
          <ArrowUpRightIcon aria-hidden />
        </Button>
      ) : undefined,
    };
  }

  if (!change) return undefined;

  const product = catalog.find(p => p.sku_code === change.to_sku_code);
  const from = memberPlan(member);
  const target = tierName(product, change.to_tier_key, t) || change.to_sku_code;
  const current = tierName(undefined, from?.tier, t);
  // A switch within the tier is told by its billing period, or both names would read the same.
  const sameTier = !!from && !!product && periodOnly(member, product);
  const name = sameTier
    ? t("accountCenter.planPeriod." + (product.billing_period === "year" ? "year" : "month"), { name: target })
    : target;

  if (change.status === "scheduled") {
    return {
      tone: "quiet",
      text: t("accountCenter.scheduledNotice", { name, date: displayDate(dateText(change.effective_at)) }),
      action: (
        <Button size="xs" variant="outline" disabled={!!busyAction} onClick={() => void actions.keepPlan()}>
          {busyAction === "keepPlan" && <Spinner size={12} />}
          {t("accountCenter.keepPlan", {
            name: sameTier ? t("accountCenter.planPeriod." + from.period, { name: current }) : current,
          })}
        </Button>
      ),
    };
  }

  return {
    tone: "warning",
    text: t("accountCenter.paymentNotice", { name }),
    action: change.hosted_invoice_url ? (
      <Button size="xs" disabled={!!busyAction} onClick={() => void actions.payChange(change)}>
        {t("accountCenter.payInvoice")}
        <ArrowUpRightIcon aria-hidden />
      </Button>
    ) : undefined,
  };
}

/** The account, its active plan, any standing notice, and the direct subscription action on one row. */
export function AccountStanding({
  owner,
  member,
  catalog = [],
}: {
  owner: AccountOwner;
  member: MembershipInfo;
  catalog?: TierCatalog;
}) {
  const { t } = useDokodI18n();
  const session = useCenter(),
    state = useCenterState();
  const change = openChange(state.change.data);
  const status = standingStatus(member, catalog, change, t, state.busyAction, session);
  // Unpaid renewals and cancelled subscriptions already surface their dedicated portal action inline.
  const canManage = member.is_vip && member.billing_portal_enabled && !needsRenewalAction(member);
  return (
    <div className="ac-plans-account" role="group" aria-label={t("accountCenter.current")}>
      <div className="ac-plans-owner">
        <span aria-hidden>{owner.avatar}</span>
        <OverflowTooltip label={owner.name}>
          <strong>{owner.name}</strong>
        </OverflowTooltip>
        <TierBadge member={member} />
      </div>
      {status && (
        <span className="ac-plans-status" data-tone={status.tone} role="status">
          {status.tone === "warning" && <span className="ac-plans-status-dot" aria-hidden />}
          <span>{status.text}</span>
        </span>
      )}
      {(status?.action || canManage) && (
        <div className="ac-plans-actions">
          {status?.action}
          {canManage && (
            <Button
              className="ac-plans-manage"
              variant="link"
              size="xs"
              disabled={!!state.busyAction}
              onClick={() => void session.portal()}
            >
              {t("accountCenter.manage")}
              <ArrowUpRightIcon aria-hidden />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
