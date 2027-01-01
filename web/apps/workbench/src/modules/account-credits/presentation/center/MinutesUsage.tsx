import { useId } from "react";
import { Card } from "@dokod/ui-system/components/card";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@dokod/ui-system/components/drawer";
import { ResizableDrawerHandle } from "../../../../shared/ResizableDrawerHandle";
import { formatLocaleDateTime, formatLocaleNumber, useDokodI18n, type DokodTranslateFn as T } from "../../../../i18n";
import type { ComputerUsage, MachineMinutesUsage, MachineMinutesPeriod } from "../../domain/credits";
import { DayColumns, ResourceView, useCenterState } from "./Common";
import { ComputerStatusIndicator } from "./ComputerStatusIndicator";
import { day, points, specCodeText, specText } from "./format";

import "./computerRuns.css";

const count = (n: number) => formatLocaleNumber(n);
const instant = (iso: string) =>
  formatLocaleDateTime(iso, { year: "numeric", month: "2-digit", day: "2-digit" });
/** Minutes a computer or a period counted: one that ran without filling a minute is not "0". */
const minutesText = (t: T, minutes: number) => (minutes > 0 ? count(minutes) : t("accountCenter.machineUsage.underOne"));
const rateText = (t: T, spec: string, weight: number) => t("accountCenter.machineUsage.rate", { spec, minutes: weight, count: weight });

function Stats({ usage }: { usage: MachineMinutesUsage }) {
  const { t } = useDokodI18n();
  const { allowanceMinutes: allowance, usedMinutes: used, overageMinutes: overage } = usage;
  const collected = Number(usage.overageCredits);
  return (
    <Card padding="none" className="ac-bills ac-stats">
      <div>
        {t("accountCenter.machineUsage.allowance")}
        <b>{count(allowance)}</b>
      </div>
      <div>
        {t("accountCenter.machineUsage.used")}
        <b>{count(used)}</b>
      </div>
      <div>
        {t("accountCenter.machineUsage.left")}
        <b>{count(Math.max(0, allowance - used))}</b>
      </div>
      {/* The free plan never runs past its minutes. */}
      {(usage.windowEnd || overage > 0) && (
        <div>
          {t("accountCenter.machineUsage.overage")}
          <b>{count(overage)}</b>
          {collected > 0 && <small>{t("accountCenter.machineUsage.collected", { n: points(collected) })}</small>}
        </div>
      )}
    </Card>
  );
}

/** The machine minutes of each day, scaled to the busiest one. */
function DailyChart({ days }: { days: MachineMinutesUsage["days"] }) {
  const { t } = useDokodI18n();
  const max = Math.max(...days.map(d => d.minutes), 0);
  return (
    <DayColumns
      title={t("accountCenter.machineUsage.daily")}
      busiest={t("accountCenter.machineUsage.busiest", { n: count(max) })}
      days={days.map(({ date, minutes }) => ({
        date,
        label: t("accountCenter.machineUsage.onDay", { date: day(date), n: count(minutes) }),
        column: <span data-used={minutes > 0 || undefined} style={{ height: (minutes / (max || 1)) * 100 + "%" }} />,
      }))}
    />
  );
}

const clock = (iso: string) => formatLocaleDateTime(iso, { hour: "2-digit", minute: "2-digit" });
const shortDate = (iso: string) => formatLocaleDateTime(iso, { month: "2-digit", day: "2-digit" });

const periodMs = ({ startedAt, endedAt }: MachineMinutesPeriod) => Date.parse(endedAt) - Date.parse(startedAt);

function runtimeText(t: T, total: number) {
  if (total < 1) return t("accountCenter.machineUsage.duration.underOne");
  const hours = Math.floor(total / 60),
    minutes = total % 60;
  const form = !hours ? "minutes" : minutes ? "both" : "hours";
  return t("accountCenter.machineUsage.duration." + form, { hours, minutes });
}

function periodText(t: T, { startedAt, endedAt, ongoing }: MachineMinutesPeriod) {
  if (ongoing) return t("accountCenter.machineUsage.periodSince", { start: clock(startedAt) });
  const nextDay = shortDate(startedAt) !== shortDate(endedAt);
  return `${clock(startedAt)} – ${nextDay ? shortDate(endedAt) + " " : ""}${clock(endedAt)}`;
}

interface Run {
  readonly period: MachineMinutesPeriod;
  /** Whole minutes it ran. */
  readonly runtime: number;
}

/**
 * A computer's runs by the day they started, newest first. Run times are rounded on the running total, as the machine
 * minutes are, so the rows add up to `runtime`.
 */
function runsByDay({ periods, minutes }: ComputerUsage) {
  const days = new Map<string, Run[]>();
  let ms = 0;
  for (const period of [...periods].reverse()) {
    const before = Math.floor(ms / 60_000);
    ms += periodMs(period);
    const date = instant(period.startedAt);
    days.set(date, [{ period, runtime: Math.floor(ms / 60_000) - before }, ...(days.get(date) ?? [])]);
  }
  return {
    days: [...days].reverse(),
    runtime: Math.floor(ms / 60_000),
    // A window longer than the listed days counts minutes of runs that are not listed.
    complete: periods.length > 0 && periods.reduce((sum, p) => sum + p.minutes, 0) === minutes,
  };
}

function dayText(t: T, date: string) {
  const now = new Date();
  if (date === instant(now.toISOString())) return t("accountCenter.machineUsage.today");
  now.setDate(now.getDate() - 1);
  return date === instant(now.toISOString()) ? t("accountCenter.machineUsage.yesterday") : date;
}

function Ongoing() {
  const { t } = useDokodI18n();
  return <ComputerStatusIndicator label={t("accountCenter.machineUsage.ongoing")} />;
}

function ComputerRuns({ computer }: { computer: ComputerUsage }) {
  const { t } = useDokodI18n();
  const { days, runtime, complete } = runsByDay(computer);
  return (
    <div className="ac-runs">
      <dl className="ac-runs-totals">
        <div>
          <dt>{t("accountCenter.machineUsage.usedMinutes")}</dt>
          <dd>{minutesText(t, computer.minutes)}</dd>
        </div>
        {complete && (
          <div>
            <dt>{t("accountCenter.machineUsage.runtime")}</dt>
            <dd>{runtimeText(t, runtime)}</dd>
          </div>
        )}
        {computer.weight > 0 && (
          <div>
            <dt>{t("accountCenter.machineUsage.rateLabel")}</dt>
            <dd>{t("accountCenter.machineUsage.ratePerMinute", { minutes: count(computer.weight) })}</dd>
          </div>
        )}
      </dl>
      {days.length === 0 ? (
        <p className="ac-runs-empty">{t("accountCenter.machineUsage.noPeriods")}</p>
      ) : (
        <table className="ac-table ac-runs-table">
          <thead>
            <tr>
              <th scope="col">{t("accountCenter.machineUsage.period")}</th>
              <th scope="col">{t("accountCenter.machineUsage.runtime")}</th>
              <th scope="col">{t("accountCenter.machineUsage.minutes")}</th>
            </tr>
          </thead>
          {days.map(([date, runs], i) => (
            <tbody key={date}>
              <tr className="ac-runs-day">
                <th scope="rowgroup">{dayText(t, date)}</th>
                {/* Earlier runs of the oldest listed day may be missing. */}
                {complete || i < days.length - 1 ? (
                  <>
                    <td>
                      <small>{t("accountCenter.machineUsage.dayTotal")}</small>
                      {runtimeText(t, runs.reduce((sum, run) => sum + run.runtime, 0))}
                    </td>
                    <td>{minutesText(t, runs.reduce((sum, run) => sum + run.period.minutes, 0))}</td>
                  </>
                ) : (
                  <td colSpan={2} />
                )}
              </tr>
              {runs.map(({ period, runtime }) => (
                <tr key={period.startedAt}>
                  <td>
                    <span>
                      {period.ongoing
                        ? `${clock(period.startedAt)} – ${t("accountCenter.machineUsage.now")}`
                        : periodText(t, period)}
                      {period.ongoing && <Ongoing />}
                    </span>
                  </td>
                  <td>{runtimeText(t, runtime)}</td>
                  <td>{minutesText(t, period.minutes)}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      )}
    </div>
  );
}

/** Right-side drawer showing what one Cloud Computer used in this window and when it ran. */
export function ComputerPeriodsDrawer({
  computer,
  open,
  cycleText,
  onClose,
}: {
  computer: ComputerUsage | null;
  open: boolean;
  cycleText?: string;
  onClose(): void;
}) {
  const { t } = useDokodI18n();
  const drawerId = useId();
  const spec = computer ? specCodeText(t, computer.spec) : "";
  const title = computer ? computer.name || t("accountCenter.machineUsage.unnamed") : "";
  return (
    <Drawer direction="right" open={open && !!computer} onOpenChange={next => !next && onClose()}>
      <DrawerContent id={drawerId} className="ac-timeline-drawer">
        {computer && (
          <>
            <ResizableDrawerHandle
              label={title}
              controls={drawerId}
              resizable={false}
              minWidth={0}
              maxWidth={0}
              onToggle={onClose}
              onResize={() => {}}
              onResizeEnd={() => {}}
            />
            <DrawerHeader className="ac-runs-head">
              <div>
                <DrawerTitle>{title}</DrawerTitle>
                {computer.periods.some(p => p.ongoing) && <Ongoing />}
              </div>
              <DrawerDescription>
                {spec && <span>{spec}</span>}
                {cycleText && <span>{cycleText}</span>}
              </DrawerDescription>
            </DrawerHeader>
            <ComputerRuns computer={computer} />
          </>
        )}
      </DrawerContent>
    </Drawer>
  );
}

/** What this window's machine minutes came to, day by day. Absent while the account is not held to them. */
export function MinutesUsageSection() {
  const { t } = useDokodI18n();
  const { minutes, minutesUsage, tiers } = useCenterState();
  const example = tiers.data?.computerSizes.find(size => size.weight > 1);
  const usage = minutesUsage.data;
  if (usage === null || (usage === undefined && minutes.data === null)) return null;
  // Until it is known whether the account is held to its minutes, nothing is announced.
  if (usage === undefined && !minutes.data && !minutesUsage.error) return null;
  return (
    <section>
      <div className="ac-line ac-minutes-header">
        <div className="ac-minutes-title">
          <h3>{t("accountCenter.cloudUsage")} <span className="ac-minutes-unit">({t("accountCenter.machineMinutesUnit")})</span></h3>
          {usage && example && (
            <p className="ac-minutes-unit">
              {t("accountCenter.machineUsage.rateLead", { rate: rateText(t, specText(t, example), example.weight) })}
            </p>
          )}
        </div>
        {usage && (
          <span>
            {usage.windowEnd
              ? t("accountCenter.machineUsage.window", {
                  start: instant(usage.windowStart),
                  end: instant(usage.windowEnd),
                })
              : t("accountCenter.machineUsage.since", { start: instant(usage.windowStart) })}
          </span>
        )}
      </div>
      <ResourceView id="minutesUsage" height={90}>
        {data =>
          data && (
            <div className="ac-minutes">
              <Stats usage={data} />
              {data.days.length > 1 && <DailyChart days={data.days} />}
            </div>
          )
        }
      </ResourceView>
    </section>
  );
}
