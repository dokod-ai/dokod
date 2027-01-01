import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useService } from "@dokod/infra/di";
import { PageHeader } from "@dokod/ui-system/components/page-header";
import { GaugeLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { UnderlineTabs } from "@dokod/ui-system/components/underline-tabs";
import { formatLocaleDateTime, useDokodI18n } from "../../../../i18n";
import { isUsageBills, USAGE_BILLS_PATH, USAGE_PATH } from "../../../../shared/usageBills";
import { useSurfaceBootReady } from "../../../../shared/useSurfaceBootReady";
import { usePaneSnapshot, usePaneVisibility } from "../../../../shared/useVisibleSnapshot";
import { IAccountCredits, type AccountCreditsService } from "../../contract";
import { SurfaceErrorBoundary } from "../../../../shared/SurfaceErrorBoundary";
import type { UsageTab } from "../../domain/center";
import { CenterSession, Feedback, LoadingRows, useCenter, useCenterState } from "./Common";
import { Billing, CreditsHistoryPanel } from "./CreditUsage";
import { preloadableLazy } from "../../../../shared/preloadableLazy";
import { UsageOverviewCard } from "./UsageOverviewCard";
import "./accountCenter.css";

const tokenUsageSection = preloadableLazy(() =>
  import("./TokenUsage").then(mod => ({ default: mod.TokenUsageSection })),
);
const minutesUsageSection = preloadableLazy(() =>
  import("./MinutesUsage").then(mod => ({ default: mod.MinutesUsageSection })),
);
const computerPeriodsDrawer = preloadableLazy(() =>
  import("./MinutesUsage").then(mod => ({ default: mod.ComputerPeriodsDrawer })),
);
const TOKEN_PERIODS = [7, 30] as const;

const instant = (iso: string) =>
  formatLocaleDateTime(iso, { year: "numeric", month: "2-digit", day: "2-digit" });

function UsageContent({ credits, visible, bills }: { credits: AccountCreditsService; visible: boolean; bills: boolean }) {
  const { t } = useDokodI18n();
  const session = useCenter();
  const navigate = useNavigate();
  const { usageTab, usageComputer: opened } = usePaneSnapshot(credits.panel);
  const { member, minutes, billing, tokenUsage, minutesUsage, tokenDays } = useCenterState();
  const enforced = minutes.data != null;
  // The page stays mounted, so an open computer follows what was read since.
  const computer = opened && (minutesUsage.data?.computers.find(c => c.computerId && c.computerId === opened.computerId) ?? opened);
  const detailsRef = useRef<HTMLElement>(null);
  const active = usageTab === "token" ? "token" : bills ? "bills" : "plan";
  const [visited, setVisited] = useState(() => ({
    plan: active === "plan",
    bills: active === "bills",
    token: active === "token",
  }));
  if (!visited[active]) setVisited({ ...visited, [active]: true });
  const shown = usageTab === "token" ? tokenUsage : bills ? billing : member;
  useSurfaceBootReady(!!shown.data || !!shown.error, !shown.data);

  const usageLabel = t("accountCenter.usageTabs.credits");
  const tokenLabel = t("accountCenter.usageTabs.token");
  const tabs = useMemo(
    () => [
      { value: "credits" as const, label: usageLabel },
      { value: "token" as const, label: tokenLabel },
    ],
    [usageLabel, tokenLabel],
  );
  const planLabel = t("accountCenter.planTitle");
  const billsLabel = t("accountCenter.bills");
  const views = useMemo(
    () => [
      { value: "plan" as const, label: planLabel },
      { value: "bills" as const, label: billsLabel },
    ],
    [planLabel, billsLabel],
  );
  const preloadBills = (target: EventTarget) => {
    if (target instanceof Element && target.closest('[data-tab-value="bills"]')) credits.preloadCenter("billing");
  };

  const changeView = (view: "plan" | "bills") => {
    if ((view === "bills") === bills) return;
    void navigate(view === "bills" ? USAGE_BILLS_PATH : USAGE_PATH);
  };

  const jumpToUsageDetails = () => {
    credits.selectUsageTab("credits");
    detailsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const usage = minutesUsage.data;
  const cycleText = usage
    ? usage.windowEnd
      ? t("accountCenter.machineUsage.window", {
          start: instant(usage.windowStart),
          end: instant(usage.windowEnd),
        })
      : t("accountCenter.machineUsage.since", { start: instant(usage.windowStart) })
    : undefined;
  const switcher = (
    <SegmentBar<UsageTab>
      ariaLabel={t("accountCenter.usageTabs.aria")}
      size="default"
      role="tablist"
      width="auto"
      segments={tabs}
      value={usageTab}
      onValueChange={tab => credits.selectUsageTab(tab)}
    />
  );
  return (
    <div className="ac-shell ac-section">
      <PageHeader
        variant="editorial"
        icon={<GaugeLinedIcon size={18} />}
        title={t("accountCenter.usageTitle")}
        actions={switcher}
      />
      <Feedback />
      {(visited.plan || visited.bills) && (
        <div
          role="tabpanel"
          aria-label={usageLabel}
          className={usageTab === "credits" ? "dokod-page-content" : "hidden"}
          hidden={usageTab !== "credits"}
          aria-hidden={usageTab !== "credits" || undefined}
          inert={usageTab !== "credits" || undefined}
        >
          <div onPointerOver={event => preloadBills(event.target)} onFocus={event => preloadBills(event.target)}>
            <UnderlineTabs
              className="px-0"
              scrollLeftLabel={t("common.actions.scrollLeft")}
              scrollRightLabel={t("common.actions.scrollRight")}
              ariaLabel={usageLabel}
              tabs={views}
              value={bills ? "bills" : "plan"}
              onValueChange={changeView}
            />
          </div>
          {visited.plan && (
            <div
              role="tabpanel"
              aria-label={planLabel}
              className={bills ? "hidden" : "ac-stack"}
              hidden={bills}
              inert={bills || undefined}
            >
              <UsageOverviewCard
                enforced={enforced}
                onPlans={() => credits.openCenter("plan", "usage_page")}
                onTopUp={() => credits.openCenter("credit", "usage_page")}
                onUsage={jumpToUsageDetails}
                onBills={() => changeView("bills")}
                onComputer={next => credits.showUsageComputer(next)}
              />
              <SurfaceErrorBoundary>
                <Suspense fallback={<LoadingRows height={180} />}>
                  <minutesUsageSection.Component />
                </Suspense>
              </SurfaceErrorBoundary>
              <CreditsHistoryPanel
                sectionRef={detailsRef}
                overage={enforced && !!member.data?.is_vip && (minutes.data?.allowanceMinutes ?? 0) > 0}
              />
              {computer && (
                <SurfaceErrorBoundary>
                  <Suspense fallback={null}>
                    <computerPeriodsDrawer.Component
                      computer={computer}
                      open={visible && usageTab === "credits" && !bills}
                      cycleText={cycleText}
                      onClose={() => credits.showUsageComputer(null)}
                    />
                  </Suspense>
                </SurfaceErrorBoundary>
              )}
            </div>
          )}
          {visited.bills && (
            <div
              role="tabpanel"
              aria-label={billsLabel}
              className={bills ? "dokod-page-content" : "hidden"}
              hidden={!bills}
              inert={!bills || undefined}
            >
              <Billing />
            </div>
          )}
        </div>
      )}
      {visited.token && (
        <div
          role="tabpanel"
          aria-label={tokenLabel}
          className={usageTab === "token" ? "dokod-page-content" : "hidden"}
          hidden={usageTab !== "token"}
          aria-hidden={usageTab !== "token" || undefined}
          inert={usageTab !== "token" || undefined}
        >
          <div className="flex justify-end">
            <SegmentBar
              ariaLabel={t("accountCenter.tokenUsage.period")}
              className="ac-usage-period"
              size="compact"
              role="radiogroup"
              width="auto"
              segments={TOKEN_PERIODS.map(n => ({
                value: String(n),
                label: t("accountCenter.tokenUsage.lastDays", { n }),
              }))}
              value={String(tokenDays)}
              onValueChange={value => session.changeTokenPeriod(value === "30" ? 30 : 7)}
            />
          </div>
          <SurfaceErrorBoundary>
            <Suspense fallback={<LoadingRows height={180} />}>
              <tokenUsageSection.Component />
            </Suspense>
          </SurfaceErrorBoundary>
        </div>
      )}
    </div>
  );
}

/** What the account used: its plan/credits usage, and the tokens of its Agents. */
export default function UsagePage() {
  const credits = useService(IAccountCredits);
  const visible = usePaneVisibility();
  const { failed } = usePaneSnapshot(credits.panel);
  const { pathname, search } = useLocation();
  const bills = isUsageBills(pathname, search);
  useEffect(() => {
    if (!visible) return;
    credits.showUsage(true, bills ? "billing" : "usage");
    return () => credits.showUsage(false);
  }, [credits, visible, bills]);
  useSurfaceBootReady(failed, failed);
  return (
    <div className="dokod-page-surface ac-usage-page">
      <div className="dokod-grid-page">
        <CenterSession credits={credits}>
          <UsageContent credits={credits} visible={visible} bills={bills} />
        </CenterSession>
      </div>
    </div>
  );
}
