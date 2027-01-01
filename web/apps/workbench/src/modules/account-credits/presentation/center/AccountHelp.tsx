import { formatLocaleNumber, useDokodI18n, type DokodTranslateFn as T } from "../../../../i18n";
import { legalHref } from "../../../../shared/legalLinks";
import { useId, useState, type ReactNode } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { ChevronDownIcon, AddLinedIcon, MinusIcon } from "@dokod/ui-system/icons";
import { hourlyPrice, hours, specText, topupValidity } from "./format";
import { defaultSize } from "../../domain/credits";
import { planTier, unitSize, type PlanTiers } from "../../domain/plans";
import { useCenterState } from "./Common";

type HelpItem = [id: string, question: string, answer: ReactNode];

/** The plan FAQ entries that quote dokod's published plan numbers. */
function planItems(t: T, locale: string, plans: PlanTiers, earlierGrant: boolean, chinesePlans: boolean): HelpItem[] {
  const reference = defaultSize(plans);
  const price = hourlyPrice(reference?.overageUsdPerHour ?? 0);
  const rates = new Intl.ListFormat(locale, { type: "conjunction" }).format(
    plans.computerSizes.map(s => t("accountCenter.minutesRate", { spec: specText(t, s), n: formatLocaleNumber(s.weight) }))
  );
  const free = planTier(plans, "free");
  const lite = planTier(plans, "lite");
  const [definition, example] = t("accountCenter.minutesA", {
    unit: specText(t, unitSize(plans)),
    rates,
    spec: specText(t, reference),
    minutes: lite && formatLocaleNumber(lite.monthlyMinutes),
    hours: lite && hours(lite.defaultSizeHours),
    half: lite && hours(lite.defaultSizeHours / 2),
  }).split("\n");
  return [
    ...(!earlierGrant && free && free.trialDays > 0 && free.idleDeletionDays > 0
      ? ([
          [
            "trial",
            t("accountCenter.trialQ", { days: free.trialDays }),
            t(chinesePlans ? "accountCenter.planTrialA" : "accountCenter.trialA", {
              count: free.trialDays,
              minutes: formatLocaleNumber(free.signupMinutes),
              idleDays: free.idleDeletionDays,
              idle: t("accountCenter.benefit.idleDeletion", { count: free.idleDeletionDays }),
            }),
          ],
        ] satisfies HelpItem[])
      : []),
    ["minutes", t("accountCenter.minutesQ"), <>{definition}{lite && lite.maxRunning >= 2 && reference && example}</>],
    ["when", t("accountCenter.whenQ"), t(chinesePlans ? "accountCenter.planWhenA" : "accountCenter.whenA")],
    ["usedUp", t("accountCenter.usedUpQ"), chinesePlans ? (
      t("accountCenter.planUsedUpA", { price, spec: specText(t, reference) })
    ) : (
      <>
        <strong>{t("accountCenter.tierName.free")}</strong>{" "}{t("accountCenter.freeAfter")}
        <br />
        <strong>{t("accountCenter.paid")}</strong>{" "}{t("accountCenter.usedUpA", { price, spec: specText(t, reference) })}
      </>
    )],
  ];
}

const ACCOUNT_ITEMS = {
  plans: ["trial", "when", "usedUp", "rollover", "change", "cancel", "invoice"],
  free: ["trial", "minutes", "when"],
  paid: ["minutes", "usedUp", "renew", "invoice"],
};

/** The questions of the plans dialog, of top-up, or the few the account section keeps at hand. */
export function AccountHelp({ on = "plans", showRenewal = true }: { on?: "plans" | "credits" | "free" | "paid"; showRenewal?: boolean }) {
  const credits = on === "credits";
  const { plans: catalog, tiers, topup, minutes } = useCenterState();
  const [selected, select] = useState<string[]>([]);
  function toggle(id: string) {
    select(open => open.includes(id) ? open.filter(item => item !== id) : on === "plans" ? [...open, id] : [id]);
  }
  const prefix = useId();
  const { t, locale } = useDokodI18n();
  const chinesePlans = on === "plans" && locale === "zh-CN";
  // Until a tier is on sale there are no plan rules to explain.
  const onSale = !!catalog.data?.length;
  const plans = tiers.data;
  // Free minutes granted without an end are not the trial the free plan describes.
  const earlierGrant = minutes.data?.plan === "free" && minutes.data.trialDays === 0;
  const renewal = () => t("accountCenter.renewA", {
    manage: t("accountCenter.manage"),
  });
  const all: HelpItem[] = [
    ...(credits
      ? ([
          ...(onSale
            ? ([
                ["creditsUse", t("accountCenter.creditsUseQ"), t("common.credits.help")],
                ["empty", t("accountCenter.emptyQ"), t("accountCenter.emptyA")],
              ] satisfies HelpItem[])
            : []),
          ...(topup.data
            ? ([
                ["duration", t("accountCenter.durationQ"), t("accountCenter.durationA", { validity: topupValidity(t, topup.data) })],
              ] satisfies HelpItem[])
            : []),
        ] satisfies HelpItem[])
      : !onSale ? [] : ([
          ...(plans ? planItems(t, locale, plans, earlierGrant, chinesePlans) : [["when", t("accountCenter.whenQ"), t("accountCenter.whenA")] satisfies HelpItem]),
          ["rollover", t("accountCenter.rolloverQ"), t("accountCenter.rolloverA")],
          ["change", t("accountCenter.changeQ"), t("accountCenter.changeA")],
          on === "plans" ? [
            "cancel",
            chinesePlans ? t("accountCenter.cancelQ") : `${t("accountCenter.renewQ")} ${t("accountCenter.cancelQ")}`,
            chinesePlans
              ? t("accountCenter.cancelA", { manage: t("accountCenter.manage") })
              : `${renewal()} ${t("accountCenter.cancelA")}`,
          ] : ["renew", t("accountCenter.renewQ"), renewal()],
        ] satisfies HelpItem[])),
    [
      "invoice",
      t("accountCenter.invoiceQ"),
      t(chinesePlans ? "accountCenter.planInvoiceA" : "accountCenter.invoiceA", {
        billing: t("accountCenter.bills"),
        view: t("accountCenter.viewInvoice"),
      }),
    ],
  ];
  const items = on === "credits" ? all : all.filter(([id]) => ACCOUNT_ITEMS[on].includes(id) && (id !== "renew" || showRenewal));
  if (!items.length) return null;
  return (
    <section className="ac-faq">
      {on !== "plans" && <h3>{t("accountCenter.faq")}</h3>}
      {items.map(([id, title, description]) => (
        <div key={id}>
          <Button
            variant="ghost"
            aria-expanded={selected.includes(id)}
            aria-controls={prefix + id}
            onClick={() => toggle(id)}
          >
            {title}
            {on !== "plans" ? <ChevronDownIcon size={15} /> : selected.includes(id) ? <MinusIcon size={18} /> : <AddLinedIcon size={18} />}
          </Button>
          <div
            className="dokod-reveal-grid"
            id={prefix + id}
            data-open={selected.includes(id)}
            aria-hidden={!selected.includes(id)}
          >
            <div className="dokod-reveal-clip">
              <p>{description}</p>
            </div>
          </div>
        </div>
      ))}
      <footer>
        {t("accountCenter.support")} <a href="mailto:support@dokod.ai">support@dokod.ai</a>
        {(on === "plans" || credits) && (
          <>
            <br />
            {t("accountCenter.policy")}{" "}
            <a href={legalHref(locale, "terms")} target="_blank" rel="noreferrer">
              {t("accountCenter.terms")}
            </a>
          </>
        )}
      </footer>
    </section>
  );
}
