import { formatLocaleDateTime, formatLocaleNumber, useDokodI18n, type DokodTranslateFn as T } from "../../../../i18n";
import { useEffect, useState, type ReactNode } from "react";
import { Badge } from "@dokod/ui-system/components/badge";
import { Button } from "@dokod/ui-system/components/button";
import { Card } from "@dokod/ui-system/components/card";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { CheckIcon, InfoLinedIcon } from "@dokod/ui-system/icons";
import type { CatalogProduct, MembershipInfo } from "@dokod/sdk/account-center";
import { checkoutBlocked, dateText } from "../../domain/center";
import { defaultSize } from "../../domain/credits";
import {
  bestMonthlyCampaignSaving,
  bestYearlySaving,
  monthlyCampaignSaving,
  dailyUse,
  firstMonthOffer,
  firstMonthTerms,
  displayPlan,
  inPlanUsd,
  memberPlan,
  largestSize,
  openChange,
  paidTiers,
  paidTrialTerms,
  paidTrialOffer,
  periodOnly,
  endsByItself,
  planAction,
  planTier,
  renewalAmount,
  sellsYearly,
  tierOffers,
  timeLeft,
  type BillingPeriod,
  type Campaign,
  type PlanTier,
  type PlanTiers,
  type TierCatalog,
  type TierProduct,
} from "../../domain/plans";
import { DetailDialog, Details, useCenter, useCenterState } from "./Common";
import { DetailHover } from "../DetailHover";
import { displayDate, hourlyPrice, hours, money, specText } from "./format";
import { count, firstMonthTag, paidTrialTag, pricePer, tierName } from "./planText";
import { PlanSparkle, PlusCat } from "./PlanArt";
import { SizeTable } from "./SizeTable";

export function Cycle({ member, period, catalog, onCycle }: { member: MembershipInfo; period: BillingPeriod; catalog: TierCatalog; onCycle(p: BillingPeriod): void }) {
  const { t } = useDokodI18n();
  if (!sellsYearly(catalog)) return null;
  const { percent, everyTier } = bestYearlySaving(catalog);
  const saving = percent > 0 ? t(everyTier ? "accountCenter.yearlySaveAll" : "accountCenter.yearlySave", { percent }) : "";
  const { percent: monthlyPercent, firstMonth } = bestMonthlyCampaignSaving(catalog);
  const trial = paidTrialOffer(catalog, member);
  const first = firstMonthOffer(catalog, member);
  // A trial or a first month at the price for new members is the better reason to look at monthly plans; each card still names its own discount.
  const monthlyTag = trial
    ? paidTrialTag(t, trial)
    : first
      ? firstMonthTag(t, first)
      : monthlyPercent > 0
        ? t(firstMonth ? "accountCenter.firstMonthSave" : "accountCenter.yearlySave", { percent: monthlyPercent })
        : "";
  const monthly = t("accountCenter.monthly");
  const yearly = t("accountCenter.yearly");
  return (
    <div className="ac-cycle">
      <SegmentBar
        ariaLabel={t("accountCenter.cycle")}
        role="radiogroup"
        width="auto"
        segments={[
          { value: "month", label: <span>{monthly}{monthlyTag && <small>{monthlyTag}</small>}</span> },
          { value: "year", label: <span className="ac-cycle-year">{yearly}{saving && <small>{saving}</small>}</span> },
        ]}
        value={period}
        onValueChange={v => onCycle(v === "year" ? "year" : "month")}
      />
    </div>
  );
}

const campaignName = (campaign: Campaign, locale: string) => campaign.name[locale] ?? campaign.name.en;
/** Whether the price shown is a campaign's for the first month only. */
const firstMonthOnly = (product: CatalogProduct) => product.billing_period !== "year" && !!product.campaign?.first_period_only;
/** Show yearly and promotional savings against the regular monthly price. */
function campaignTag(t: T, product: CatalogProduct) {
  const percent = product.billing_period === "year"
    ? product.yearly_saving?.percent
    : monthlyCampaignSaving(product);
  if (!percent || percent <= 0) return null;
  return t(firstMonthOnly(product) ? "accountCenter.firstMonthTag" : "accountCenter.campaignTag", { percent });
}

/**
 * The running campaign and its local end date. When it ends the catalog is read again, which brings back the regular prices.
 * A paid trial leads the headline; it does not end with the campaign, so the dates then speak of the discounts only.
 */
export function CampaignBanner({ campaign, trial, firstMonth, saving, monthly }: {
  campaign: Campaign;
  /** The plan whose paid trial the account may still take. */
  trial?: CatalogProduct;
  /** The plan whose first-month price for new members the account may have. */
  firstMonth?: CatalogProduct;
  /** The most a yearly plan saves, and the most the campaign takes off a monthly one; 0 when none does. */
  saving: number;
  monthly: ReturnType<typeof bestMonthlyCampaignSaving>;
}) {
  const { locale, t } = useDokodI18n();
  const session = useCenter();
  const [now, setNow] = useState(() => Date.now());
  const left = timeLeft(campaign.ends_at, now);
  const ended = !left;
  useEffect(() => {
    if (!ended) {
      const timer = setInterval(() => setNow(Date.now()), 1000);
      return () => clearInterval(timer);
    }
    // Commerce's clock decides; a device clock running fast asks again until the campaign is gone.
    void session.read("plans");
    const timer = setInterval(() => void session.read("plans"), 30_000);
    return () => clearInterval(timer);
  }, [ended, session]);
  if (!left) return null;
  const clock = [left.hours, left.minutes, left.seconds].map(n => String(n).padStart(2, "0")).join(":");
  const ends = formatLocaleDateTime(campaign.ends_at, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const name = campaignName(campaign, locale);
  const trialHeadline = trial?.trial && (saving
    ? t("accountCenter.campaignHeadlineTrial", {
        name: tierName(trial, trial.tier_key, t),
        price: money(trial.trial.amount, trial.currency),
        count: trial.trial.days,
        percent: saving,
      })
    : paidTrialTag(t, trial));
  const firstMonthPrice = firstMonth ? money(firstMonth.amount, firstMonth.currency) : "";
  const firstMonthHeadline = firstMonth && (saving
    ? t("accountCenter.firstMonth.headline", {
        name: tierName(firstMonth, firstMonth.tier_key, t),
        price: firstMonthPrice,
        percent: saving,
      })
    : firstMonthTag(t, firstMonth));
  // The price and the percentage stand out; German puts a space in "30 %", Turkish writes "%30".
  const marked = new RegExp(`(${firstMonthPrice ? firstMonthPrice.replace(/\W/g, "\\$&") + "|" : ""}\\d+\\s?%|%\\d+)`);
  const headline = trialHeadline || firstMonthHeadline || (saving && monthly.percent
    ? t(monthly.firstMonth ? "accountCenter.campaignHeadlineBothFirstMonth" : "accountCenter.campaignHeadlineBoth", {
        name,
        percent: saving,
        monthly: monthly.percent,
      })
    : saving
      ? t("accountCenter.campaignHeadline", { name, percent: saving })
      : monthly.percent
        ? t(monthly.firstMonth ? "accountCenter.campaignHeadlineFirstMonth" : "accountCenter.campaignHeadlineMonthly", {
            name,
            percent: monthly.percent,
          })
        : name);
  return (
    <section className="ac-campaign" aria-label={campaignName(campaign, locale)}>
      <div className="ac-campaign-offer">
        <strong>
          <PlanSparkle />
          <span>{headline.split(marked).map((part, i) => i % 2 ? <b key={i}>{part}</b> : part)}</span>
        </strong>
        {(!trial || saving > 0) && (
          <QuickTooltip label={trial ? t("accountCenter.campaignTermsTrial", { name, date: ends }) : t("accountCenter.campaignTerms", { date: ends })}>
            <span
              className="ac-countdown"
              role="timer"
              aria-live="off"
            >
              {t("accountCenter.discountCountdown", { period: trial ? t("accountCenter.yearly") : "" })}
              <b>
                {left.days > 0 && <span>{formatLocaleNumber(left.days, { style: "unit", unit: "day", unitDisplay: "short" })}</span>}
                <span>{clock}</span>
              </b>
            </span>
          </QuickTooltip>
        )}
      </div>
    </section>
  );
}

function TierAction({
  member,
  product,
  name,
}: {
  member: MembershipInfo;
  product: CatalogProduct;
  name: string;
}) {
  const { t } = useDokodI18n();
  const session = useCenter(),
    state = useCenterState();
  const [confirming, setConfirming] = useState(false);
  const action = planAction(member, product);
  const [resumeFirst, afterEnd] = t("accountCenter.resumeFirst").split("\n");
  const expires = member.is_vip && member.vip_cancel_at_period_end && !member.billing_portal_enabled;
  const sameTier = periodOnly(member, product);
  const change = openChange(state.change.data);
  // Commerce takes no other change until the upgrade is paid; the notice above is the way on.
  const awaitingPayment = change?.status === "pending_payment";
  switch (action) {
    case "current":
      return (
        <Button className="ac-tier-action" variant="outline" disabled>
          {t("accountCenter.current")}
        </Button>
      );
    case "subscribe":
      return (
        <Button
          className="ac-tier-action"
          variant="outline"
          disabled={checkoutBlocked(state, "plan")}
          onClick={() => void session.checkout({ kind: "plan", product })}
        >
          {state.busyAction === "checkout" && <Spinner size={13} />}
          {product.trial
            ? t("accountCenter.paidTrial.try", {
                price: money(product.trial.amount, product.currency),
                count: product.trial.days,
                days: product.trial.days,
              })
            : firstMonthTerms(product)
              ? t("accountCenter.firstMonth.start", { name, price: money(product.amount, product.currency) })
              : t("accountCenter.getPlan", { name })}
        </Button>
      );
    case "upgradeCheckout": {
      const period: BillingPeriod = product.billing_period === "year" ? "year" : "month";
      const target = t("accountCenter.planPeriod." + period, { name });
      const close = () => {
        session.clearError();
        setConfirming(false);
      };
      return (
        <>
          <Button
            className="ac-tier-action"
            variant="outline"
            disabled={checkoutBlocked(state, "plan")}
            onClick={() => {
              session.clearError();
              setConfirming(true);
            }}
          >
            {state.busyAction === "checkout" && <Spinner size={13} />}
            {sameTier ? t("accountCenter.toYearly") : t("accountCenter.upgradeTo", { name })}
          </Button>
          {confirming && (
            <DetailDialog
              appearance="review"
              title={sameTier ? t("accountCenter.monthToYear", { name }) : t("accountCenter.upgradeTitle", { name })}
              note={t("accountCenter.grantedUpgradeNote")}
              confirm={t("accountCenter.pay")}
              onClose={close}
              busy={state.busyAction === "checkout"}
              disabled={checkoutBlocked(state, "plan") || !product.can_purchase}
              error={state.actionError && t(state.actionError)}
              onConfirm={async () => {
                if (await session.checkout({ kind: "plan", product })) close();
              }}
            >
              <Details
                rows={[
                  [
                    target,
                    firstMonthOnly(product)
                      ? money(product.amount, product.currency)
                      : pricePer(t, product.amount, product.currency, period),
                  ],
                  ...(firstMonthOnly(product)
                    ? [[t("accountCenter.renewalPrice"), pricePer(t, renewalAmount(product), product.currency, period)] as const]
                    : []),
                ]}
              />
              <div className="ac-order-total">
                {t("accountCenter.dueToday")}
                <strong>{money(product.amount, product.currency)}</strong>
              </div>
            </DetailDialog>
          )}
        </>
      );
    }
    case "upgrade":
    case "downgrade":
      return (
        <Button
          className="ac-tier-action"
          variant="outline"
          disabled={!!state.busyAction || !!state.planChange || awaitingPayment}
          onClick={() => void session.previewChange(product, name)}
        >
          {sameTier
            ? t(action === "upgrade" ? "accountCenter.toYearly" : "accountCenter.toMonthly")
            : t(action === "upgrade" ? "accountCenter.upgradeTo" : "accountCenter.switchTo", { name })}
        </Button>
      );
    case "resume":
      return (
        <Button
          className="ac-tier-action"
          variant="outline"
          disabled={!member.billing_portal_enabled || !!state.busyAction}
          onClick={() => void session.portal()}
        >
          {expires && afterEnd ? afterEnd : resumeFirst}
        </Button>
      );
    case "payFirst":
      return (
        <Button className="ac-tier-action" variant="outline" disabled>
          {t("accountCenter.payFirst")}
        </Button>
      );
    case "afterEnd":
      return (
        <Button className="ac-tier-action" variant="outline" disabled>
          {t("accountCenter.afterEnd")}
        </Button>
      );
    case "scheduled":
      return (
        <Button className="ac-tier-action" variant="outline" disabled>
          {awaitingPayment ? t("accountCenter.awaiting") : t("accountCenter.scheduled")}
        </Button>
      );
    default:
      return (
        <Button className="ac-tier-action" variant="outline" disabled>
          {expires && afterEnd ? afterEnd : t("accountCenter.unavailable")}
        </Button>
      );
  }
}

/** Lead with the trial allowance and put the regular plan's limits in its benefits. */
function trialCopy(t: T, tier: PlanTier, days: number) {
  const trial = paidTrialTerms(tier, days);
  const [summary, afterTrial] = t("accountCenter.paidTrial.includes", {
    minutes: count(trial.minutes),
    disk: trial.diskTotalGib,
    monthly: count(tier.monthlyMinutes),
    monthlyDisk: tier.diskTotalGib,
  }).split("\n");
  return { summary, afterTrial, minutes: trial.minutes };
}

/** The allowance opens the monthly usage examples and hourly rates. */
function MinutesLine({
  tier,
  plans,
  paid,
  product,
  nextTier,
  trial,
}: {
  tier: PlanTier;
  plans: PlanTiers;
  paid: boolean;
  /** The price the card shows; the in-plan hourly rate divides its monthly share. */
  product?: CatalogProduct;
  nextTier?: string;
  trial?: ReturnType<typeof trialCopy>;
}) {
  const { t, locale } = useDokodI18n();
  const minutes = paid ? tier.monthlyMinutes : tier.signupMinutes;
  const chinese = locale === "zh-CN";
  const size = defaultSize(plans);
  const spec = specText(t, size);
  const daily = dailyUse(tier.defaultSizeHours);
  const inPlan = paid && product ? inPlanUsd(product, tier.defaultSizeHours) : undefined;
  const inPlanRate = inPlan !== undefined ? t("accountCenter.inPlanRate", { price: money(inPlan * 100, "usd", true) }) : "";
  const overagePrice = paid ? hourlyPrice(size?.overageUsdPerHour ?? 0) : "";
  const allowance = paid ? t("accountCenter.benefit.monthlyMinutes", { minutes: count(minutes) })
    : tier.trialDays ? t("accountCenter.benefit.signupMinutes", { minutes: count(minutes) })
    : t("accountCenter.compare.once", { value: count(minutes) + " " + t("accountCenter.machineMinutesUnit") });
  return (
    <div className="ac-quota">
      <DetailHover
        planDetails
        className="ac-tier-minutes"
        label={trial?.summary ?? allowance}
        highlight={count(trial?.minutes ?? minutes)}
      >
        {trial && <p>{trial.summary}</p>}
        {trial && <p>{trial.afterTrial ?? allowance}</p>}
        <strong>
          {!paid
            ? t("accountCenter.benefit.usageTime", { hours: hours(tier.defaultSizeHours), spec })
            : "computers" in daily
              ? t("accountCenter.dailyComputers", { count: daily.computers, spec })
              : t("accountCenter.dailyHours", { hours: hours(daily.hours), spec })}
        </strong>
        <SizeTable
          plans={plans}
          columns={paid ? ["hours", "price"] : ["weight", "hours"]}
          minutes={minutes}
          hoursLabel={t(paid ? "accountCenter.sizes.hoursMonth" : "accountCenter.sizes.hoursOnce")}
          priceLabel={t("accountCenter.sizes.overage")}
          maxWeight={tier.maxWeight}
        />
        {paid && (chinese ? size && (
          <p className="ac-tier-rate">
            {t("accountCenter.overageRate", {
              cpu: size.cpuCount,
              memory: size.memoryMib / 1024,
              inPlan: inPlanRate,
              price: overagePrice,
              upgrade: nextTier ? t("accountCenter.overageNote", { name: tierName(undefined, nextTier, t) }) : "",
            })}
          </p>
        ) : (
          <p className="ac-tier-rate">
            <span>{spec}</span>
            {inPlanRate && <span>{inPlanRate}</span>}
            <span>{t("accountCenter.overageRate", { price: overagePrice })}</span>
          </p>
        ))}
        <p>{t(paid ? "accountCenter.minutesNote" : "accountCenter.freeAfter")}</p>
        {paid && !chinese && <p>{t("accountCenter.overageNote")}</p>}
      </DetailHover>
    </div>
  );
}

function Benefits({ tier, plans, trialRule, afterTrial }: { tier: PlanTier; plans: PlanTiers; trialRule?: string; afterTrial?: string }) {
  const { t } = useDokodI18n();
  const order = ["free", ...paidTiers];
  const index = order.indexOf(tier.plan);
  const previous = index > 0 ? planTier(plans, order[index - 1]) : undefined;
  const lines = previous
    ? [t(previous.plan === "free" ? "accountCenter.benefit.includesFree" : "accountCenter.benefit.includes", { name: t("accountCenter.tierName." + previous.plan) })]
    : [t("accountCenter.compare.ownComputer"), t("accountCenter.compare.ownModels")];
  if (tier.maxRunning !== previous?.maxRunning || tier.maxRetained !== previous?.maxRetained) {
    if (tier.maxRunning === tier.maxRetained) {
      lines.push(tier.maxRunning === 1 ? t("accountCenter.benefit.oneComputer") : t("accountCenter.benefit.computers", { count: tier.maxRunning }));
    } else {
      lines.push(t("accountCenter.benefit.running", { count: tier.maxRunning }), t("accountCenter.benefit.retained", { count: tier.maxRetained }));
    }
  }
  const largest = largestSize(plans, tier.maxWeight);
  if (largest) {
    lines.push(t("accountCenter.benefit.largest", { spec: specText(t, largest) }));
  }
  if (afterTrial) lines.splice(previous ? 1 : 0, 0, afterTrial);
  if (!afterTrial && tier.diskTotalGib && tier.diskTotalGib !== previous?.diskTotalGib) {
    const increased = previous && tier.diskTotalGib > previous.diskTotalGib;
    const total = t(increased ? "accountCenter.benefit.moreDisk" : "accountCenter.benefit.diskTotal", { n: tier.diskTotalGib });
    lines.push(tier.diskCapGib > 0 && tier.diskCapGib < tier.diskTotalGib
      ? `${total} (${t("accountCenter.benefit.disk", { n: tier.diskCapGib })})`
      : total);
  } else if (!tier.diskTotalGib && tier.diskCapGib !== previous?.diskCapGib) {
    lines.push(t("accountCenter.benefit.disk", { n: tier.diskCapGib }));
  }
  if (trialRule) lines.push(trialRule);
  if (previous?.plan === "free") lines.push(t("accountCenter.benefit.useCredits"));
  return (
    <ul>
      {lines.map(line => (
        <li key={line}>
          <CheckIcon size={15} />
          <div>{line}</div>
        </li>
      ))}
      {tier.idleDeletionDays > 0 && (
        <li>
          <InfoLinedIcon size={15} aria-hidden />
          <div>{t("accountCenter.benefit.idleDeletion", { count: tier.idleDeletionDays })}</div>
        </li>
      )}
    </ul>
  );
}

function TierCard({
  tier,
  name,
  current,
  quota,
  recommended,
  price,
  action,
  children,
}: {
  tier: string;
  name: string;
  /** The member's paid plan, marked in both billing periods: in the other one its button offers the switch instead. */
  current?: boolean;
  quota: ReactNode;
  /** Plus, unless the member is already on it or above it. */
  recommended?: boolean;
  price: ReactNode;
  action: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useDokodI18n();
  return (
    <Card padding="none" className="ac-tier" data-tier={tier} data-recommended={recommended || undefined} aria-label={name}>
      <div className="ac-tier-head">
        <div className="ac-tier-name">
          {name}
          {current && <Badge className="ac-current-plan">{t("accountCenter.current")}</Badge>}
          {recommended && <Badge className="ac-recommend"><PlanSparkle />{t("accountCenter.recommended")}</Badge>}
        </div>
        <p className="ac-tier-description">{t("accountCenter.tagline." + tier)}</p>
        {tier === "plus" && <PlusCat />}
      </div>
      {price}
      {quota ?? <div />}
      {action}
      <div className="ac-tier-benefits">{children}</div>
    </Card>
  );
}

function Amount({ value }: { value: string }) {
  const symbol = value.match(/^\p{Sc}/u)?.[0];
  return <strong>{symbol ? <><small>{symbol}</small>{value.slice(symbol.length)}</> : value}</strong>;
}

/** Monthly equivalent with the actual yearly bill or the renewal after a first-month discount. */
function Price({ product: quote }: { product: TierProduct }) {
  const { t, locale } = useDokodI18n();
  const product = displayPlan(quote);
  if (!product) return <div className="ac-pricing">—</div>;
  const { currency, amount, yearly_saving: saving } = product;
  const yearly = product.billing_period === "year";
  const monthly = Math.round(yearly ? amount / 12 : amount);
  const regular = yearly ? saving?.monthly_amount : product.campaign?.regular_amount;
  const tag = regular && regular > monthly ? campaignTag(t, product) : null;
  const firstMonth = firstMonthOnly(product);
  const firstYear = yearly && product.campaign?.first_period_only;
  const bill = yearly
    ? saving && saving.amount > 0 && saving.monthly_amount > monthly
      ? t("accountCenter.yearlyBilledSave", { total: money(amount, currency), saved: money(saving.amount, currency) })
      : t("accountCenter.yearlyBilled", { total: money(amount, currency) })
    : firstMonth
      ? t("accountCenter.renewsNextMonth", { price: money(renewalAmount(product), currency) })
      : quote.displayAmount !== undefined
        ? t(locale === "zh-CN" ? "accountCenter.compare.catalogPrice" : "accountCenter.current")
        : t("accountCenter.monthlyRenewal");
  const [firstLine, secondLine] = bill.split("\n");
  const firstMonthPrefix = firstMonth && locale === "zh-CN" ? t("accountCenter.firstMonth.period") : "";
  return (
    <div className="ac-pricing">
      <div className="ac-price-line">
        {firstMonthPrefix || (secondLine && firstLine)}
        <Amount value={money(monthly, currency)} />
        {!firstMonthPrefix && <span className="ac-price-unit">/{t("accountCenter.month")}</span>}
        {tag && regular !== undefined && (
          <>
            <del>{money(regular, currency)}</del>
            <Badge className="ac-campaign-tag">{tag}</Badge>
          </>
        )}
      </div>
      <span>{secondLine ?? firstLine}</span>
      {firstYear && <span>{t("accountCenter.renewalPrice")} {pricePer(t, renewalAmount(product), currency, "year")}</span>}
    </div>
  );
}

/** A plan that starts with a paid trial: the trial's price and what follows it. */
function PaidTrialPrice({ product, trial }: { product: CatalogProduct; trial: NonNullable<CatalogProduct["trial"]> }) {
  const { t } = useDokodI18n();
  return (
    <div className="ac-pricing">
      <Amount value={money(trial.amount, product.currency)} /> {t("accountCenter.paidTrial.firstDays", { count: trial.days })}
      <span className="ac-renewal-note">{t("accountCenter.paidTrial.terms", { renewal: money(trial.regular_amount, product.currency) })}</span>
    </div>
  );
}

/** The first month at the price for new members and what follows it. */
function FirstMonthPrice({ product }: { product: CatalogProduct }) {
  const { t } = useDokodI18n();
  return (
    <div className="ac-pricing">
      <Amount value={money(product.amount, product.currency)} /> {t("accountCenter.firstMonth.period")}
      <span>{t("accountCenter.renewsNextMonth", { price: money(renewalAmount(product), product.currency) })}</span>
    </div>
  );
}

export function FreeAction({ member }: { member: MembershipInfo }) {
  const { t } = useDokodI18n();
  return (
    <Button className="ac-tier-action" variant="outline" disabled>
      {t(!member.is_vip ? "accountCenter.current" : endsByItself(member) ? "accountCenter.freeAfterEnd" : "accountCenter.freeAfterCancel")}
    </Button>
  );
}

/** Free and every paid tier on sale for the billing period, with what the member can do about each. */
export function PlanCards({
  member,
  catalog,
  plans,
  period,
}: {
  member: MembershipInfo;
  catalog: TierCatalog;
  plans: PlanTiers;
  period: BillingPeriod;
}) {
  const { t } = useDokodI18n();
  const trial = paidTrialOffer(catalog, member);
  const { minutes } = useCenterState();
  const free = planTier(plans, "free");
  const memberTier = memberPlan(member)?.tier ?? (member.is_vip ? member.vip_level : undefined);
  const trialMinutes = member.vip_trial && minutes.data?.paidTrial ? minutes.data.limits?.monthlyMinutes ?? minutes.data.allowanceMinutes : undefined;
  const [trialLabel, trialRule] = free && free.trialDays > 0 ? t("accountCenter.freeTrial", { days: free.trialDays }).split("\n") : [];
  const subscription = member.vip_trial && !member.vip_cancel_at_period_end && member.currentSubscription;
  const until = dateText(member.vip_valid_until);
  return (
    <div className="ac-tiers">
      <TierCard
        tier="free"
        name={t("accountCenter.tierName.free")}
        price={
          <div className="ac-pricing">
            <Amount value={money(0)} />
            {trialLabel && <span>{trialLabel}</span>}
          </div>
        }
        quota={free && <MinutesLine tier={free} plans={plans} paid={false} />}
        action={<FreeAction member={member} />}
      >
        {free && <Benefits tier={free} plans={plans} trialRule={trialRule} />}
      </TierCard>
      {tierOffers(catalog, period).map((product, index, offers) => {
        const name = tierName(product, product.tier_key, t);
        const tier = product.tier_key ? planTier(plans, product.tier_key) : undefined;
        // A card sells the period it shows: only the monthly plan starts with the trial.
        const offer = product.sku_code === trial?.sku_code ? trial.trial : undefined;
        const current = !!product.tier_key && memberTier === product.tier_key;
        const trialTerms = tier && offer ? trialCopy(t, tier, offer.days) : undefined;
        return (
          <TierCard
            key={product.sku_code}
            tier={product.tier_key ?? ""}
            name={name}
            current={current}
            quota={tier && <MinutesLine tier={tier} plans={plans} paid product={displayPlan(product)} nextTier={offers[index + 1]?.tier_key} trial={trialTerms} />}
            recommended={product.tier_key === "plus" && memberTier !== "plus" && memberTier !== "ultra"}
            price={offer ? <PaidTrialPrice product={product} trial={offer} /> : firstMonthTerms(product) ? <FirstMonthPrice product={product} /> : <Price product={product} />}
            action={<TierAction member={member} product={product} name={name} />}
          >
            {tier && <Benefits tier={tier} plans={plans} afterTrial={trialTerms?.afterTrial} />}
            {current && tier && trialMinutes !== undefined && (
              <p className="ac-trial-balance">{t("accountCenter.paidTrial.minutes", {
                minutes: count(trialMinutes),
                disk: tier.paidTrialDiskTotalGib || tier.diskTotalGib,
              })}</p>
            )}
            {current && subscription && until && (
              <p className="ac-trial-balance">{t("accountCenter.paidTrial.until", {
                date: displayDate(until),
                price: pricePer(t, subscription.amount, subscription.currency, "month"),
              })}</p>
            )}
          </TierCard>
        );
      })}
    </div>
  );
}
