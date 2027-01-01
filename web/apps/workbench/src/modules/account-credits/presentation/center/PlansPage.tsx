import { useId, useState, type ReactNode } from "react";
import type { MembershipInfo } from "@dokod/sdk/account-center";
import { Button } from "@dokod/ui-system/components/button";
import { DialogTitle } from "@dokod/ui-system/components/dialog";
import { AddLinedIcon, MinusIcon, CloudLinedIcon, LaptopLinedIcon, CpuLinedIcon } from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../../i18n";
import type { AccountCenterSession } from "../../application/accountCenterSession";
import { defaultSize } from "../../domain/credits";
import { bestMonthlyCampaignSaving, bestYearlySaving, firstMonthOffer, initialPeriod, openCampaign, paidTrialOffer, unitSize, unpaidTier, type PlanTiers, type TierCatalog } from "../../domain/plans";
import { AccountHelp } from "./AccountHelp";
import { AccountStanding, type AccountOwner } from "./AccountStanding";
import { ChangeDialog } from "./ChangeDialog";
import { CenterContext } from "./centerContext";
import { Feedback, LoadingRows, ResourceView, useCenter, useCenterState } from "./Common";
import { ComparePlans } from "./ComparePlans";
import { specText } from "./format";
import { CampaignBanner, Cycle, PlanCards } from "./PlanCards";
import { RedeemDialog } from "./RedeemDialog";
import { SizeTable } from "./SizeTable";
import "./accountCenter.css";
import "./plans.css";

const CARDS_HEIGHT = 480;

function MinutesExample({ plans }: { plans: PlanTiers }) {
  const { t, locale } = useDokodI18n();
  const unit = unitSize(plans);
  const size = defaultSize(plans) ?? unit;
  if (!size || (locale === "zh-CN" && !unit)) return null;
  return <p>{t("accountCenter.minutesHelp.lead", {
    spec: specText(t, unit),
    example: specText(t, size),
    unitCpu: unit?.cpuCount,
    unitMemory: unit && unit.memoryMib / 1024,
    cpu: size.cpuCount,
    memory: size.memoryMib / 1024,
    single: size.weight * 60,
    double: size.weight * 120,
  })}</p>;
}

function PlanSection({ title, children }: { title: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  return (
    <section className="ac-plan-section">
      <h3>
        <Button
          variant="ghost"
          aria-expanded={expanded}
          aria-controls={contentId}
          onClick={() => setExpanded(value => !value)}
        >
          {title}
          {expanded ? <MinusIcon size={18} /> : <AddLinedIcon size={18} />}
        </Button>
      </h3>
      <div id={contentId} className="dokod-reveal-grid" data-open={expanded} inert={!expanded}>
        <div className="dokod-reveal-clip">{children}</div>
      </div>
    </section>
  );
}

/** Keep the chosen period when commerce refreshes prices or eligibility. */
function PlanChoice({ owner, member, catalog, plans }: { owner: AccountOwner; member: MembershipInfo; catalog: TierCatalog; plans: PlanTiers }) {
  const { t, locale } = useDokodI18n();
  const session = useCenter();
  const [period, pick] = useState(() => initialPeriod(catalog, member));
  // Older free grants have no trial deadline. Quote the same allowance on cards and in the comparison.
  const grant = useCenterState().minutes.data;
  const size = defaultSize(plans);
  const displayedPlans = grant?.plan === "free" && !grant.windowEnd && grant.trialDays === 0
    ? { ...plans, tiers: plans.tiers.map(tier => tier.plan !== "free" ? tier : {
        ...tier,
        trialDays: 0,
        signupMinutes: grant.allowanceMinutes,
        defaultSizeHours: size ? grant.allowanceMinutes / size.weight / 60 : tier.defaultSizeHours,
      }) }
    : plans;
  const [yearlyTerms, firstMonthTerms, renewalTerms] = t("accountCenter.minutesHelp.note").split("\n");
  const monthlyOffer = period === "month" && bestMonthlyCampaignSaving(catalog).firstMonth;
  return (
    <>
      <AccountStanding owner={owner} member={member} catalog={catalog} />
      <div className="ac-plan-lead">
        <h2>{t("accountCenter.pricingTitle")}</h2>
        <Cycle member={member} period={period} catalog={catalog} onCycle={pick} />
      </div>
      <PlanCards member={member} catalog={catalog} plans={displayedPlans} period={period} />
      {(period === "year" || locale !== "zh-CN") && (
        <p className="ac-billing-terms">
          {period === "year" ? yearlyTerms : monthlyOffer && firstMonthTerms}
          {" "}{renewalTerms ?? (period === "month" ? yearlyTerms : "")}
        </p>
      )}
      {!member.is_vip && !unpaidTier(member) && (
        <div className="ac-plan-links">
          <Button variant="ghost" className="ac-redeem-entry" onClick={() => session.openRedeem()}>
            {t("accountCenter.redeemCode.entry")}
          </Button>
        </div>
      )}
      <div className="ac-plan-sections">
        <PlanSection title={t("accountCenter.compareAll")}>
          <ComparePlans catalog={catalog} plans={displayedPlans} />
        </PlanSection>
        <PlanSection title={t("accountCenter.costs.title")}>
          <PlanCosts plans={plans} />
        </PlanSection>
        <PlanSection title={t("accountCenter.faq")}>
          <AccountHelp />
        </PlanSection>
      </div>
      <ChangeDialog member={member} catalog={catalog} plans={plans} />
      <RedeemDialog />
    </>
  );
}

function Plans({ owner }: { owner: AccountOwner }) {
  const { t } = useDokodI18n();
  return (
    <ResourceView id="member" height={CARDS_HEIGHT}>
      {member => (
        <ResourceView id="plans" height={CARDS_HEIGHT}>
          {catalog =>
            catalog.length === 0 ? (
              <p className="ac-plans-none">{t("accountCenter.noPlans")}</p>
            ) : (
              <ResourceView id="tiers" height={CARDS_HEIGHT}>
                {plans => <PlanChoice owner={owner} member={member} catalog={catalog} plans={plans} />}
              </ResourceView>
            )
          }
        </ResourceView>
      )}
    </ResourceView>
  );
}

const costIcons = { local: LaptopLinedIcon, cloud: CloudLinedIcon, model: CpuLinedIcon };

function PlanCosts({ plans }: { plans: PlanTiers }) {
  const { t } = useDokodI18n();
  return (
    <div className="ac-cost-panel">
      <div className="ac-cost-summary">
        {Object.entries(costIcons).map(([kind, Icon]) => (
          <div key={kind}>
            <h4><Icon aria-hidden size={20} />{t(`accountCenter.costs.${kind}.title`)}</h4>
            <strong>{t(`accountCenter.costs.${kind}.rate`)}</strong>
            <p>{t(`accountCenter.costs.${kind}.detail`)}</p>
          </div>
        ))}
      </div>
      <div className="ac-cost-prices">
        <h4>{t("accountCenter.minutesHelp.title")}</h4>
        <MinutesExample plans={plans} />
        <SizeTable plans={plans} columns={["weight", "price", "plan"]} priceLabel={t("accountCenter.sizes.overage")} />
      </div>
    </div>
  );
}

function PlanCampaign() {
  const state = useCenterState();
  const member = state.member.data as MembershipInfo | undefined;
  const catalog = state.plans.data as TierCatalog | undefined;
  if (!member || !catalog) return null;
  const campaign = openCampaign(member, catalog);
  if (!campaign) return null;
  const offers = catalog.filter(p => p.campaign?.key === campaign.key);
  return (
    <CampaignBanner
      key={campaign.key}
      campaign={campaign}
      trial={paidTrialOffer(catalog, member)}
      firstMonth={firstMonthOffer(catalog, member)}
      saving={bestYearlySaving(offers).percent}
      monthly={bestMonthlyCampaignSaving(offers)}
    />
  );
}

/** The full-screen plans dialog: choosing and changing the plan, as on the website's plan page. It stays open once a plan is bought or changed, to show the plan in effect. */
export default function PlansPage({ session, owner }: { session: AccountCenterSession | null; owner: AccountOwner }) {
  const { t } = useDokodI18n();
  return (
    <CenterContext.Provider value={session}>
      <div className="ac-shell ac-plans-page">
        <header>
          <DialogTitle className="sr-only">{t("accountCenter.choosePlan")}</DialogTitle>
          {session && <PlanCampaign />}
        </header>
        {session && <Feedback />}
        <div tabIndex={0} role="region" aria-label={t("accountCenter.choosePlan")} className="ac-scroll">
          <div className="ac-plans-inner">{session ? <Plans owner={owner} /> : <LoadingRows height={CARDS_HEIGHT} />}</div>
        </div>
      </div>
    </CenterContext.Provider>
  );
}
