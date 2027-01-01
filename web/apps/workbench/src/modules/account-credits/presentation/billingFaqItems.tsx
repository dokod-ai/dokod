import { useEffect, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import type { AccountCreditsService } from "../contract";
import { formatLocaleNumber, useDokodI18n } from "../../../i18n";
import { defaultSize } from "../domain/credits";
import { unitSize } from "../domain/plans";
import { hourlyPrice, specText } from "./center/format";

export interface BillingFaqItem {
  readonly id: string;
  readonly question: string;
  readonly content: ReactNode;
}

/**
 * The four account-billing FAQ entries (machine minutes, quota exhaustion, auto-renewal, invoices)
 * and support contact link, shared into Settings -> FAQ -> Deployment & billing.
 */
export default function BillingFaq({ credits, children }: {
  credits: AccountCreditsService;
  children: (items: readonly BillingFaqItem[], footer: ReactNode) => ReactNode;
}) {
  const { plans } = useSnapshot(credits.store);
  useEffect(() => {
    if (!plans) void credits.loadPlans();
  }, [credits, plans]);
  const { t, locale } = useDokodI18n();
  const items: BillingFaqItem[] = [];
  if (plans) {
    const reference = defaultSize(plans);
    const price = hourlyPrice(reference?.overageUsdPerHour ?? 0);
    const rates = new Intl.ListFormat(locale, { type: "conjunction" }).format(
      plans.computerSizes.map(s =>
        t("accountCenter.minutesRate", { spec: specText(t, s), n: formatLocaleNumber(s.weight) }),
      ),
    );
    items.push(
      {
        id: "billing-minutes",
        question: t("accountCenter.minutesQ"),
        content: (
          <p className="m-0">
            {t("accountCenter.minutesA", { unit: specText(t, unitSize(plans)), rates }).split("\n")[0]}
          </p>
        ),
      },
      {
        id: "billing-usedUp",
        question: t("accountCenter.usedUpQ"),
        content: (
          <>
            <p className="m-0">
              <strong className="font-semibold text-[var(--text-primary)]">
                {t("accountCenter.tierName.free")}
              </strong>{" "}
              {t("accountCenter.freeAfter")}
            </p>
            <p className="m-0">
              <strong className="font-semibold text-[var(--text-primary)]">
                {t("accountCenter.paid")}
              </strong>{" "}
              {t("accountCenter.usedUpA", { price, spec: specText(t, reference) })}
            </p>
          </>
        ),
      },
    );
  }
  items.push(
    {
      id: "billing-renew",
      question: t("accountCenter.renewQ"),
      content: (
        <p className="m-0">
          {t("accountCenter.renewA", {
            manage: t("accountCenter.manage"),
          })}
        </p>
      ),
    },
    {
      id: "billing-invoice",
      question: t("accountCenter.invoiceQ"),
      content: (
        <p className="m-0">
          {t("accountCenter.invoiceA", {
            billing: t("accountCenter.bills"),
            view: t("accountCenter.viewInvoice"),
          })}
        </p>
      ),
    },
  );
  const footer = (
    <>
      {t("accountCenter.support")}{" "}
      <a
        href="mailto:support@dokod.ai"
        className="text-[var(--text-secondary)] underline underline-offset-2 hover:text-[var(--text-primary)]"
      >
        support@dokod.ai
      </a>
    </>
  );
  return children(items, footer);
}
