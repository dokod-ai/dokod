import { useEffect, useId, useState } from "react";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import {
  CheckIcon,
  ChevronDownIcon,
  RefreshIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import type { AgentAccountService } from "../contract";
import type { AgentUsageWindow } from "../domain/models";
import {
  displayRemainingPercent,
  orderUsageWindows,
  remainingUsagePercent,
  selectFoldSummaryWindow,
  usageRemainingLevel,
} from "../domain/usageLimits";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { formatLocaleDateTime, useDokodI18n } from "../../../i18n";

const SEGMENT_COUNT = 50;
const SEGMENT_INDICES = Array.from({ length: SEGMENT_COUNT }, (_, index) => index);

const windowLabelKeys = {
  session: "computers.management.officialAccount.usageSession",
  weekly: "computers.management.officialAccount.usageWeekly",
  monthly: "computers.management.officialAccount.usageMonthly",
} as const;

const timeFormat: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
};

/**
 * The official subscription's usage limits as last read. Opening it reads
 * them again from a running computer; only the refresh button wakes a sleeping
 * one, after the user confirms.
 */
export function AgentUsageLimits({
  service,
  agentKey,
  online,
  resetKey,
  layout = "well",
}: {
  service: AgentAccountService;
  agentKey?: string;
  online: boolean;
  resetKey?: string | number;
  layout?: "well" | "flat";
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store);
  const metersId = useId();
  const [confirming, setConfirming] = useState(false);
  const [folded, setFolded] = useState(true);
  const [prevReset, setPrevReset] = useState({ service, resetKey });
  if (prevReset.service !== service || prevReset.resetKey !== resetKey) {
    setPrevReset({ service, resetKey });
    setFolded(true);
  }
  const [refreshDone, setRefreshDone] = useState(false);
  useEffect(() => {
    if (online) void service.refreshUsageLimits("auto");
  }, [service, online, state.accountLabel, state.plan]);

  useEffect(() => {
    if (!refreshDone) return;
    const timer = window.setTimeout(() => setRefreshDone(false), 1100);
    return () => window.clearTimeout(timer);
  }, [refreshDone]);

  const limits = state.usageLimits;
  const windows = orderUsageWindows(limits?.windows ?? [], agentKey);
  const hasWindows = windows.length > 0;
  const emptyLimitsLabel = limits
    ? t("computers.management.officialAccount.usageNoWindows")
    : t("computers.management.officialAccount.usageEmpty");

  const periodBaseLabel = (w: AgentUsageWindow) => {
    if (
      w.kind === "session" &&
      typeof w.windowMinutes === "number" &&
      w.windowMinutes >= 60 &&
      w.windowMinutes % 60 === 0
    ) {
      return t("computers.management.officialAccount.usageWindowHours", {
        count: Math.round(w.windowMinutes / 60),
      });
    }
    return w.kind in windowLabelKeys
      ? t(windowLabelKeys[w.kind as keyof typeof windowLabelKeys])
      : w.id;
  };

  const fullWindowLabel = (w: AgentUsageWindow) => {
    const base = periodBaseLabel(w);
    return w.scope ? `${base} / ${w.scope}` : base;
  };

  const summaryWindow = selectFoldSummaryWindow(windows, agentKey);

  const foldLabel =
    folded && summaryWindow
      ? t("computers.management.officialAccount.usageSummary", {
          period: fullWindowLabel(summaryWindow),
          percent: displayRemainingPercent(summaryWindow.usedPercent),
        })
      : t("computers.management.officialAccount.usageDetails");

  const triggerRefresh = async (mode: "manual" | "confirmed") => {
    setRefreshDone(false);
    const result = await service.refreshUsageLimits(mode);
    if (result === "needs-wake") setConfirming(true);
    if (result === "refreshed") setRefreshDone(true);
  };

  const isFlat = layout === "flat";

  const refreshIcon = refreshDone ? (
    <CheckIcon aria-hidden size={14} />
  ) : (
    <RefreshIcon
      aria-hidden
      size={14}
      className={
        state.usageRefreshing
          ? "animate-spin motion-reduce:animate-none"
          : undefined
      }
    />
  );

  const requestRefresh = () => {
    if (online || service.isLocal) void triggerRefresh("manual");
    else setConfirming(true);
  };

  const refreshButton = isFlat ? (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="dokod-usage-flat__refresh"
      data-done={refreshDone ? "true" : undefined}
      aria-label={t("computers.management.officialAccount.usageRefresh")}
      aria-busy={state.usageRefreshing || undefined}
      disabled={state.usageRefreshing}
      onClick={requestRefresh}
    >
      {refreshIcon}
      <span>{t("computers.management.officialAccount.usageRefresh")}</span>
    </Button>
  ) : (
    <button
      type="button"
      className="dokod-usage-refresh"
      data-done={refreshDone ? "true" : undefined}
      aria-label={t("computers.management.officialAccount.usageRefresh")}
      aria-busy={state.usageRefreshing || undefined}
      disabled={state.usageRefreshing}
      onClick={requestRefresh}
    >
      {refreshIcon}
    </button>
  );

  const usageListNode = (
    <ul className="dokod-usage-list">
      {windows.map((w) => {
        const rawRemaining = remainingUsagePercent(w.usedPercent);
        const remainingPct = displayRemainingPercent(w.usedPercent);
        const level = usageRemainingLevel(remainingPct);
        const periodName = periodBaseLabel(w);
        const ariaLabel = fullWindowLabel(w);
        const remainingText = t("computers.management.officialAccount.usageRemaining", {
          percent: remainingPct,
        });
        return (
          <li
            key={w.id}
            className="dokod-usage-meter"
            data-level={level}
          >
            <div className="dokod-usage-measure">
              <div className="dokod-usage-period">
                <span className="dokod-usage-period__label">
                  <strong className="dokod-usage-period__name">{periodName}</strong>
                  {w.scope ? (
                    <span className="dokod-source-role-tag">{w.scope}</span>
                  ) : null}
                </span>
                {w.resetsAt ? (
                  <span className="dokod-usage-clock tabular-nums">
                    {t("computers.management.officialAccount.usageResets", {
                      time: formatLocaleDateTime(w.resetsAt, timeFormat),
                    })}
                  </span>
                ) : null}
              </div>

              <div className="dokod-usage-reading">
                <span className="dokod-usage-reading__label">
                  {level === "low" ? <WarningLinedIcon aria-hidden size={13} /> : null}
                  <span>{t("computers.management.officialAccount.usageRemainingLabel")}</span>
                </span>
                <b
                  className="dokod-usage-reading__value tabular-nums"
                  aria-label={remainingText}
                >
                  <RollingNumber value={remainingPct} identityKey={service} />
                  <small>%</small>
                </b>
              </div>
            </div>

            <div
              className="dokod-usage-track"
              role="meter"
              aria-label={ariaLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={remainingPct}
              aria-valuetext={remainingText}
            >
              {SEGMENT_INDICES.map((segmentIndex) => {
                const fillPct = Math.min(
                  100,
                  Math.max(0, (rawRemaining - 2 * segmentIndex) * 50),
                );
                return (
                  <i
                    key={segmentIndex}
                    style={{ "--dokod-seg-fill": `${fillPct}%` } as React.CSSProperties}
                  />
                );
              })}
            </div>
          </li>
        );
      })}
    </ul>
  );

  if (isFlat) {
    return (
      <section
        aria-label={t("computers.management.officialAccount.usageTitle")}
        className="dokod-usage-flat"
      >
        <div className="dokod-usage-flat__body">
          {hasWindows ? (
            usageListNode
          ) : (
            <p className="dokod-usage-empty">
              {emptyLimitsLabel}
            </p>
          )}

          {state.usageError ? (
            <p role="alert" className="dokod-usage-error">
              {state.usageError}
            </p>
          ) : null}
        </div>

        <div className="dokod-usage-flat__footer">
          <span className="tabular-nums">
            {limits
              ? t("computers.management.officialAccount.usageCheckedAt", {
                  time: formatLocaleDateTime(limits.checkedAt, timeFormat),
                })
              : t("computers.management.officialAccount.usageDetails")}
          </span>
          <ConfirmPopover
            open={confirming}
            onOpenChange={setConfirming}
            title={t("computers.management.officialAccount.usageConfirmWakeTitle")}
            description={t("computers.management.officialAccount.usageConfirmWakeDesc")}
            confirmLabel={t("computers.management.officialAccount.usageConfirmWakeButton")}
            cancelLabel={t("common.actions.cancel")}
            confirmDisabled={state.usageRefreshing}
            onConfirm={() => {
              setConfirming(false);
              void triggerRefresh("confirmed");
            }}
            anchor={refreshButton}
          />
        </div>

        <span aria-live="polite" className="sr-only">
          {refreshDone ? t("computers.management.officialAccount.usageRefreshed") : ""}
        </span>
      </section>
    );
  }

  return (
    <section
      aria-label={t("computers.management.officialAccount.usageTitle")}
      data-folded={hasWindows && folded ? "true" : undefined}
      className="dokod-usage-well"
    >
      <div className="dokod-usage-well__header">
        {hasWindows ? (
          <button
            type="button"
            className="dokod-usage-fold"
            aria-expanded={!folded}
            aria-controls={metersId}
            onClick={() => setFolded((prev) => !prev)}
          >
            <span className="truncate">{foldLabel}</span>
            <ChevronDownIcon aria-hidden size={14} className="dokod-usage-fold__chevron" />
          </button>
        ) : (
          <span className="dokod-usage-well__title">
            {t("computers.management.officialAccount.usageDetails")}
          </span>
        )}

        <span className="dokod-usage-well__meta">
          {limits ? (
            <span className="tabular-nums">
              {t("computers.management.officialAccount.usageCheckedAt", {
                time: formatLocaleDateTime(limits.checkedAt, timeFormat),
              })}
            </span>
          ) : null}
          <QuickTooltip label={t("computers.management.officialAccount.usageRefresh")} disabled={confirming}>
            <span className="dokod-usage-refresh-anchor">
              <ConfirmPopover
                open={confirming}
                onOpenChange={setConfirming}
                title={t("computers.management.officialAccount.usageConfirmWakeTitle")}
                description={t("computers.management.officialAccount.usageConfirmWakeDesc")}
                confirmLabel={t("computers.management.officialAccount.usageConfirmWakeButton")}
                cancelLabel={t("common.actions.cancel")}
                confirmDisabled={state.usageRefreshing}
                onConfirm={() => {
                  setConfirming(false);
                  void triggerRefresh("confirmed");
                }}
                anchor={refreshButton}
              />
            </span>
          </QuickTooltip>
        </span>
      </div>

      {hasWindows ? (
        <div
          id={metersId}
          className="dokod-usage-meters"
          aria-hidden={folded || undefined}
          inert={folded || undefined}
        >
          <div className="dokod-usage-meters__inner">{usageListNode}</div>
        </div>
      ) : (
        <p className="dokod-usage-empty">
          {emptyLimitsLabel}
        </p>
      )}

      {state.usageError ? (
        <p role="alert" className="dokod-usage-error">
          {state.usageError}
        </p>
      ) : null}

      <span aria-live="polite" className="sr-only">
        {refreshDone ? t("computers.management.officialAccount.usageRefreshed") : ""}
      </span>
    </section>
  );
}
