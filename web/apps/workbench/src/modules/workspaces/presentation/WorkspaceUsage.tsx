import { Fragment, useMemo, useState } from "react";
import { useService } from "@dokod/infra/di";
import type { Snapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { Empty, EmptyTitle } from "@dokod/ui-system/components/empty";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { ArrowRightIcon } from "@dokod/ui-system/icons/system-icons";
import { formatLocaleDateTime, formatLocaleNumber, getDokodRuntime, useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { ISettings } from "../../settings/contract";
import type { WorkspaceDetail } from "../contract";
import { localMidnight, usagePeriods, type UsageEvent, type UsagePeriod } from "../domain/usage";

const date = (at: number) => formatLocaleDateTime(at, { year: "numeric", month: "short", day: "numeric" });
const clock = (at: number, start: number) => formatLocaleDateTime(at, {
  ...(localMidnight(at) !== localMidnight(start) && { month: "numeric", day: "numeric" }),
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function duration(ms: number) {
  const unit = (n: number, unit: string) => formatLocaleNumber(n, { style: "unit", unit, unitDisplay: "short" });
  const seconds = Math.round(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [
    hours && unit(hours, "hour"),
    minutes && unit(minutes, "minute"),
    (seconds % 60 || !seconds) && unit(seconds % 60, "second"),
  ].filter(Boolean).join(" ");
}

function reason(event: UsageEvent) {
  const { has, t } = getDokodRuntime();
  if (event.kind === "end") return t("workspaces.usage.end");
  const key = `workspaces.usage.actions.${event.action}`;
  return has(key) ? t(key) : event.action;
}

const eventPageSize = 50;

function UsageRow({ period, detailed, latest }: { period: UsagePeriod; detailed: boolean; latest: boolean }) {
  const { t, locale } = useDokodI18n();
  const expandable = period.events.length > 0;
  const [visible, setVisible] = useState(latest && expandable && period.events.length <= eventPageSize ? eventPageSize : 0);
  const open = visible > 0;
  const end = clock(period.end, period.start);
  const range = period.continued
    ? t(period.ongoing ? "workspaces.usage.continued" : "workspaces.usage.continuedUntil", { time: end })
    : `${clock(period.start, period.start)} – ${period.ongoing ? t("workspaces.usage.ongoing") : end}`;
  const platform = period.end - period.start - period.userMs;
  const reasons = new Set(period.events.filter(e => e.action && e.kind !== "stop").map(reason));
  const summary = new Intl.ListFormat(locale).format(reasons);
  return (
    <div className="border-t border-[var(--border-1)]">
      <button
        type="button"
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        className="flex w-full items-center gap-2 rounded-lg px-1 py-3 text-left enabled:hover:bg-[var(--background-hover)]"
        onClick={() => setVisible(open ? 0 : eventPageSize)}
      >
        <ArrowRightIcon aria-hidden size={14} className={!expandable ? "invisible shrink-0" : open ? "shrink-0 rotate-90" : "shrink-0"} />
        <span className="min-w-0 flex-1">
          <span className="type-small-strong">{range}</span>
          <span className="block truncate type-meta text-[var(--text-secondary)]">{summary}</span>
        </span>
        <span className="max-w-[43%] text-right type-small-strong">
          {(!detailed || period.userMs > 0) && (
            <span className="block">{detailed && t("workspaces.usage.user")} {duration(period.userMs)}</span>
          )}
          {detailed && platform > 0 && (
            <span className="block type-meta text-[var(--status-warning-strong)]">{t("workspaces.usage.platform")} {duration(platform)}</span>
          )}
        </span>
      </button>
      <div className="dokod-reveal-grid" data-open={open} aria-hidden={!open}>
        <div className="dokod-reveal-clip">
          <ol className="mt-1.5 mb-3 ml-5 rounded-[10px] bg-[var(--surface-inset)] p-4 type-meta last:mb-1.5">
            {period.events.slice(0, visible).map((event, i) => (
              <li key={i} className="relative flex items-baseline gap-2 pb-3 last:pb-0">
                <time className="shrink-0 text-[var(--text-secondary)]">{clock(event.at, period.start)}</time>
                <span className="relative w-2 shrink-0 self-stretch">
                  {i < period.events.length - 1 && <span className="absolute top-3.5 -bottom-4 left-1 w-px bg-[var(--border-2)]" />}
                  <StatusDot className="absolute top-1.5" tone={event.kind === "platform" ? "amber" : event.until ? "blue" : "neutral"} />
                </span>
                <span className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-2">
                  <span>{reason(event)}</span>
                  {event.until ? (
                    <span className="text-[var(--text-secondary)]">
                      {t(`workspaces.usage.${event.kind}`, { time: clock(event.until, period.start) })}
                    </span>
                  ) : event.kind === "platform" ? (
                    <span className="text-[var(--status-warning-strong)]">{t("workspaces.usage.free")}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ol>
          {open && visible < period.events.length && (
            <Button size="sm" variant="ghost" className="mb-1.5 w-full" onClick={() => setVisible(visible + eventPageSize)}>
              {t("workspaces.usage.moreEvents")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function WorkspaceUsage({ usage, onRefresh, onLoadOlder }: {
  usage: Snapshot<WorkspaceDetail["usage"]>;
  onRefresh(): void;
  onLoadOlder(): void;
}) {
  const { t } = useDokodI18n();
  const settings = useService(ISettings);
  const detailed = usePaneSnapshot(settings.store).preferences.showDetailedUsage;
  const { days, todayUser, todayPlatform } = useMemo(
    () => usagePeriods(usage.items, usage.observedAt, !!usage.cursor, detailed),
    [usage.items, usage.observedAt, usage.cursor, detailed],
  );
  if (usage.phase === "loading" || usage.phase === "idle") {
    return <PanelLoadingSkeleton label={t("workspaces.page.tabs.usage")} rows={3} />;
  }
  return (
    <div className="tabular-nums" aria-busy={usage.refreshing}>
      {usage.error && (
        <WorkbenchError
          className="mb-3"
          message={usage.error}
          note={usage.phase === "ready" ? `${t("workspaces.metrics.errorWithSnapshot", { error: "" }).trim()} ${t("workspaces.metrics.sampledAt")} ${formatLocaleDateTime(usage.observedAt, { dateStyle: "medium", timeStyle: "short" })}` : undefined}
          retryLabel={t("workspaces.page.retry")}
          retryDisabled={usage.refreshing}
          onRetry={onRefresh}
        />
      )}
      {usage.phase === "ready" && <>
        <div className="mb-5 flex flex-wrap items-start gap-3">
          <div className="flex-1">
            <div className="flex items-center gap-1.5 type-meta text-[var(--text-secondary)]">
              <StatusDot tone="blue" />{t("workspaces.usage.todayUser")}
            </div>
            <div className="mt-1 type-metric text-xl">{duration(todayUser)}</div>
          </div>
          {detailed && (
            <div className="flex-1 border-l border-[var(--border-1)] pl-4">
              <div className="flex items-center gap-1.5 type-meta text-[var(--text-secondary)]">
                <StatusDot tone="amber" />{t("workspaces.usage.todayPlatform")}
              </div>
              <div className="mt-1 type-metric text-xl">{duration(todayPlatform)}</div>
            </div>
          )}
          {usage.windowMinutes !== null && (
            <div className="flex-1 border-l border-[var(--border-1)] pl-4">
              <div className="type-meta text-[var(--text-secondary)]">{t("workspaces.usage.windowMinutes")}</div>
              <div className="mt-1 type-metric text-xl">{formatLocaleNumber(usage.windowMinutes.minutes)}</div>
              {usage.windowMinutes.rate && (
                <div className="mt-1 type-meta text-[var(--text-tertiary)]">
                  {t("workspaces.usage.windowRate", { spec: usage.windowMinutes.rate.spec, count: usage.windowMinutes.rate.weight })}
                </div>
              )}
            </div>
          )}
        </div>
        {days.size === 0 && !usage.cursor && <Empty><EmptyTitle>{t("workspaces.usage.empty")}</EmptyTitle></Empty>}
        {[...days].map(([day, rows], dayIndex) => (
          <Fragment key={day}>
            <div className="flex justify-between py-2 type-meta text-[var(--text-secondary)]">
              <span>{date(day)}</span>
              <span>{t(detailed ? "workspaces.usage.runs" : "workspaces.usage.sessions", { total: rows.length })}</span>
            </div>
            {rows.map((period, index) => (
              <UsageRow key={period.start} period={period} detailed={detailed} latest={dayIndex === 0 && index === 0} />
            ))}
          </Fragment>
        ))}
        {usage.cursor && (
          <div className="mt-3">
            {usage.olderError && <WorkbenchError layout="compact" className="mb-1.5" message={usage.olderError} />}
            <Button className="w-full" size="sm" variant="ghost" disabled={usage.refreshing} onClick={onLoadOlder}>
              {usage.olderError ? t("workspaces.page.retry") : t("workspaces.usage.older")}
            </Button>
          </div>
        )}
      </>}
    </div>
  );
}
