import { preloadPlanUpgrade } from "../../../../shared/planUpgrade";
import { Suspense, useState } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { Card } from "@dokod/ui-system/components/card";
import { ChevronRightIcon, InfoLinedIcon } from "@dokod/ui-system/icons";
import { formatLocaleDateTime, formatLocaleNumber, useDokodI18n } from "../../../../i18n";
import { QuickTooltip } from "../../../../shared/QuickTooltip";
import { usePaneSnapshot } from "../../../../shared/useVisibleSnapshot";
import { useService } from "@dokod/infra/di";
import { IAccountCredits } from "../../contract";
import { minutesStanding, trialStanding, type ComputerUsage } from "../../domain/credits";
import { dateText } from "../../domain/center";
import { openChange, periodOnly, planAction, unpaidTier, type TierCatalog } from "../../domain/plans";
import { AllowanceGauge } from "../AllowanceGauge";
import { CreditsLabel } from "../CreditsLabel";
import { standingText } from "../standingText";
import { trialText } from "../trialText";
import { preloadableLazy } from "../../../../shared/preloadableLazy";
import { LoadingRows, ResourceView, useCenter, useCenterState } from "./Common";
import { ComputerStatusIndicator } from "./ComputerStatusIndicator";
import { SurfaceErrorBoundary } from "../../../../shared/SurfaceErrorBoundary";
import { points, specCodeText } from "./format";
import { PlanNotices } from "./PlanNotices";
import { planTitleParts } from "./planText";

const accountOverview = preloadableLazy(() =>
  import("./AccountOverview").then(mod => ({ default: mod.AccountOverview })),
);

const count = (n: number) => formatLocaleNumber(n);

export function UsageOverviewCard({
  enforced,
  onPlans,
  onTopUp,
  onUsage,
  onBills,
  onComputer,
}: {
  enforced: boolean;
  onPlans(): void;
  onTopUp(): void;
  onUsage(): void;
  onBills(): void;
  onComputer(computer: ComputerUsage): void;
}) {
  const { t } = useDokodI18n();
  const session = useCenter();
  const state = useCenterState();
  const [showAllComputers, setShowAllComputers] = useState(false);
  const { computersRunning } = usePaneSnapshot(useService(IAccountCredits).store);
  const minutes = state.minutes.data;

  if (minutes === undefined && !state.minutes.error) return <LoadingRows height={180} />;
  // Accounts without machine-minute quotas keep the standard overview.
  if (!enforced || !minutes || minutes.allowanceMinutes <= 0) {
    return (
      <div className="ac-account mb-6">
        <SurfaceErrorBoundary>
          <Suspense fallback={<LoadingRows height={180} />}>
            <accountOverview.Component
              enforced={enforced}
              onPlans={onPlans}
              onTopUp={onTopUp}
              onUsage={onUsage}
              onBills={onBills}
            />
          </Suspense>
        </SurfaceErrorBoundary>
      </div>
    );
  }

  const exhausted = minutes.exhausted;
  const remaining = exhausted ? 0 : minutes.leftMinutes;
  const pct = Math.max(0, Math.min(100, (remaining / minutes.allowanceMinutes) * 100));
  const percent = pct > 0 && pct < 0.1 ? "<0.1%" : `${Number(pct.toFixed(1))}%`;
  const level = exhausted ? "out" : pct < 10 ? "low" : "ok";
  const usedText = `${t("accountCenter.machineUsage.used")} ${t("accountCenter.machineUsage.periodMinutes", { minutes: count(minutes.usedMinutes) })}`;
  const standing = minutesStanding(minutes);
  const trial = trialStanding(minutes, Date.now());
  const paused = standing === "creditsShort";
  return (
    <ResourceView id="member">
      {member => {
        const catalog = (state.plans.data ?? []) as TierCatalog;
        const until = member.is_vip ? dateText(member.vip_valid_until || member.vip_renew_at) : "";
        const renew = member.is_vip && member.vip_cancel_at_period_end && member.billing_portal_enabled && !unpaidTier(member);
        const upgrade = standing === "low" && !member.vip_cancel_at_period_end &&
          !state.plans.error && !state.member.error && state.change.data !== undefined && !state.change.error &&
          openChange(state.change.data)?.status !== "pending_payment" &&
          catalog.some(product => {
            const action = planAction(member, product);
            return action === "subscribe" || (action === "upgrade" && !periodOnly(member, product));
          });
        const creditsSoon = !exhausted && member.is_vip && remaining > 0 && pct < 10;
        // Paid plans can always top up; the button only stands out once little is left.
        const showCredits = member.is_vip || level !== "ok";
        const planTitle = planTitleParts(t, member);
        const tallyLabel = [
          planTitle.name,
          planTitle.period,
          `${t("accountCenter.machineUsage.left")} ${count(remaining)} (${percent})`,
          `${t("accountCenter.machineUsage.allowance")} ${count(minutes.allowanceMinutes)}`,
          usedText,
        ].filter(Boolean).join(", ");
        return (
          <div className="mb-6 flex flex-col gap-3">
            <PlanNotices member={member} catalog={catalog} hideEnding />
            <Card padding="none" className="ac-ring-card" data-level={level}>
              <div className="ac-ring-over">
                <div className="ac-ring-tally">
                  <AllowanceGauge pct={pct} percent={percent} label={t("accountCenter.machineUsage.left")} level={level} />
                  <div className="ac-ring-summary">
                    <div className="ac-ring-heading">
                      <div className="ac-ring-plan">
                        <span className="ac-ring-plan-name">{planTitle.name}</span>
                        {planTitle.period && <span className="ac-ring-plan-period">{planTitle.period}</span>}
                        {until && (
                          <time dateTime={until}>
                            {t("common.credits.expiresOn", {
                              date: formatLocaleDateTime(until + "T00:00:00", { month: "short", day: "numeric" }),
                            })}
                          </time>
                        )}
                        {trial && <span>{trialText(t, trial)}</span>}
                      </div>
                      {(renew || state.plans.data?.length !== 0) && (
                        <Button
                          variant={renew || upgrade ? "default" : "ghost"}
                          size="sm"
                          className="ac-ring-action"
                          data-promoted={renew || upgrade}
                          disabled={renew && !!state.busyAction}
                          onPointerEnter={renew ? undefined : () => preloadPlanUpgrade()}
                          onFocus={renew ? undefined : () => preloadPlanUpgrade()}
                          onClick={renew ? () => void session.portal() : onPlans}
                        >
                          {renew ? t("accountCenter.renewPlan") : upgrade ? t("common.requestErrors.upgradePlan") : (
                            <>{t("accountCenter.seePlans")}<ChevronRightIcon className="size-3.5" aria-hidden /></>
                          )}
                        </Button>
                      )}
                    </div>
                    <QuickTooltip label={usedText} side="top">
                      <Button variant="ghost" className="ac-ring-amount" aria-label={tallyLabel} onClick={onUsage}>
                        <span className="ac-ring-num">{count(remaining)}</span>
                        <span className="ac-ring-allowance">/ {count(minutes.allowanceMinutes)}</span>
                      </Button>
                    </QuickTooltip>
                    <p className="ac-ring-stats">{t("common.credits.machineMinutesLeftLabel")}</p>
                  </div>
                </div>

                <div className="ac-ring-devices">
                  <ResourceView id="minutesUsage" height={72}>
                    {data => {
                      const computers = (data?.computers ?? []) as ComputerUsage[];
                      if (computers.length === 0) {
                        return <p className="ac-ring-empty">{t("accountCenter.machineUsage.empty")}</p>;
                      }
                      const visibleComputers = showAllComputers ? computers : computers.slice(0, 3);
                      return (
                        <>
                          {visibleComputers.map((computer, i) => {
                            const live = computer.periods.some(p => p.ongoing);
                            const spec = specCodeText(t, computer.spec);
                            return (
                              <button
                                key={computer.computerId || i}
                                type="button"
                                className="ac-ring-machine"
                                onClick={() => onComputer(computer)}
                              >
                                <span className="ac-ring-machine-copy">
                                  <span className="ac-ring-machine-title">
                                    <b>{computer.name || t("accountCenter.machineUsage.unnamed")}</b>
                                    {live && (
                                      <ComputerStatusIndicator
                                        status="ongoing"
                                        label={t("accountCenter.machineUsage.ongoing")}
                                      />
                                    )}
                                  </span>
                                  {spec && <span className="ac-ring-machine-spec">{spec}</span>}
                                </span>
                                <span className="ac-ring-machine-side">
                                  <ChevronRightIcon aria-hidden size={15} />
                                </span>
                              </button>
                            );
                          })}
                          {!showAllComputers && computers.length > 3 && (
                            <Button
                              variant="ghost"
                              size="xs"
                              className="self-start ml-2"
                              onClick={() => setShowAllComputers(true)}
                            >
                              {t("accountCenter.machineUsage.showAll", { n: computers.length })}
                            </Button>
                          )}
                        </>
                      );
                    }}
                  </ResourceView>
                </div>
              </div>

              {showCredits && (
                <div className="ac-ring-warning">
                  <div className="ac-credit-label">
                    <CreditsLabel paid={member.is_vip} onClick={onUsage} />
                    <strong>{points(state.wallet.data?.balance ?? Number(member.available_credits))}</strong>
                    {creditsSoon && (
                      <small className="text-[var(--text-tertiary)]">{t("accountCenter.benefit.useCredits")}</small>
                    )}
                    {!member.is_vip && standing === "freeExhausted" && (
                      <span className="ac-ring-hint">
                        <InfoLinedIcon aria-hidden size={14} />
                        {t("accountCenter.minutesUsedUpHint")}
                      </span>
                    )}
                    {exhausted && standing !== "freeExhausted" && (
                      <small className="ac-ring-warning-status">
                        {standingText(t, standing, computersRunning)}
                      </small>
                    )}
                  </div>
                  {(member.is_vip || state.plans.data?.length === 0) && (
                    <Button variant={paused ? "default" : level === "ok" ? "ghost" : "outline"} size="sm" onClick={onTopUp}>
                      {t("accountCenter.topup")}
                    </Button>
                  )}
                </div>
              )}
            </Card>
          </div>
        );
      }}
    </ResourceView>
  );
}
