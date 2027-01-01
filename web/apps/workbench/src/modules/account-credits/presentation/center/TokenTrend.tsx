import { useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { TaskIcon } from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { formatLocaleNumber, useDokodI18n } from "../../../../i18n";
import { curves, type Count, type TrendDay } from "../../domain/tokenTrend";
import { day as dayLabel, shortTokens } from "./format";
import { useReveal } from "./reveal";

const series = ["tasks", "router"] as const;
const legendSeries = ["router", "tasks"] as const;
export type UsageSeriesKey = (typeof legendSeries)[number];

/** Consistent icon for Router (cat silhouette) and Tasks (task list), tinted by currentColor. */
export function UsageSeriesIcon({ kind, size = 14 }: { kind: UsageSeriesKey; size?: number }) {
  const maskId = useId();
  if (kind === "tasks") {
    return <TaskIcon aria-hidden size={size} className="usage-series-icon" />;
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="usage-series-icon"
    >
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <ellipse cx="8.9" cy="13.8" rx="1.35" ry="1.85" fill="black" />
          <ellipse cx="15.1" cy="13.8" rx="1.35" ry="1.85" fill="black" />
        </mask>
      </defs>
      <path
        d="M4.6 4.1c-.4-.3-.95.02-.9.52l.65 6.45C3.8 12.1 3.5 13.2 3.5 14.3c0 3.9 3.8 6.7 8.5 6.7s8.5-2.8 8.5-6.7c0-1.1-.3-2.2-.85-3.23l.65-6.45c.05-.5-.5-.82-.9-.52l-4.25 3.15a9.4 9.4 0 0 0-6.3 0L4.6 4.1Z"
        fill="currentColor"
        mask={`url(#${maskId})`}
      />
    </svg>
  );
}
const exact = (value: Count) => value === null ? "—" : formatLocaleNumber(value) + " tokens";

const count = (value: Count) => value === null ? "—" : formatLocaleNumber(value);

/** Picking a day shows what made it up. */
export function TokenTrend({ days, selected, onSelect }: {
  days: readonly TrendDay[]; selected: string; onSelect(date: string): void;
}) {
  const { t } = useDokodI18n();
  const plot = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ date: string; side: "left" | "right"; offset: number }>();
  function highlight(button: HTMLButtonElement | null) {
    if (!button) return setHover(undefined);
    const bounds = button.getBoundingClientRect();
    const area = plot.current!.getBoundingClientRect();
    const x = bounds.left + bounds.width / 2 - area.left;
    const side = x < area.width / 2 ? "left" : "right";
    if (x < 0 || x > area.width) return setHover(undefined);
    setHover({ date: button.value, side, offset: (side === "left" ? x : area.width - x) + 10 });
  }
  const peak = Math.max(...days.flatMap(day => series.map(key => Number(day[key]))));
  const unit = 10 ** Math.floor(Math.log10(Math.max(1, peak / 4)));
  const step = Math.max(1, Math.ceil(peak / (4 * unit))) * unit;
  const ceiling = step * 4;
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (isImeKeyboardEvent(event)) return;
    const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: days.length - 1 }[event.key];
    if (target == null) return;
    event.preventDefault();
    const buttons = event.currentTarget.parentElement?.querySelectorAll("button");
    buttons?.[target]?.focus();
  }
  const long = days.length > 7;
  const ref = useReveal(days.map(day => [day.date, day.router, day.tasks].join("/")).join(","));
  const tip = days.find(day => day.date === hover?.date);
  // Seven-day plots align their endpoints to the page insets, leaving half a grid cell on each side.
  const halfStep = Math.max(1, days.length - 1) * 2;
  const gridTemplateColumns = `repeat(${days.length}, minmax(0,1fr))`;
  return <figure className="usage-trend">
    <figcaption>
      <h3>{t("accountCenter.usageReport.trend")}</h3>
      <div className="usage-legend">
        {legendSeries.map(key => (
          <span key={key} data-tone={key}>
            <UsageSeriesIcon kind={key} size={14} />
            {t("accountCenter.usageReport." + key)}
          </span>
        ))}
      </div>
    </figcaption>
    <div ref={plot} className="usage-plot">
      <div className="usage-grid" aria-hidden>
        {[0, 1, 2, 3, 4].map(i => <div key={i} style={{ bottom: i * 25 + "%" }}>
          {(peak > 0 || i === 0) && <span>{i ? shortTokens(step * i) : "0"}</span>}
        </div>)}
      </div>
      <div className="usage-window" onScroll={event => {
        const viewport = event.currentTarget;
        highlight(viewport.querySelector<HTMLButtonElement>("button:focus-visible") ?? viewport.querySelector("button:hover"));
      }}>
        <div ref={ref} className="usage-series" data-long={long}
          style={{ "--half-step": `calc((100% - 23px) / ${halfStep})` } as CSSProperties}>
          <div className="usage-days" style={{ gridTemplateColumns }}>
            <svg data-reveal="" aria-hidden viewBox={`0 0 ${days.length * 100} 100`} preserveAspectRatio="none">
              {series.map(key => {
                const { lines, dashed, baseline } = curves(days.map(day => day[key]), ceiling);
                return <g key={key} data-tone={key}>
                  {lines.map(path => <path key={path} d={path} />)}
                  {/* Stagger coincident zero runs so both series remain visible. */}
                  {baseline.map(path => <path key={path} d={path} strokeDasharray="5 11"
                    strokeDashoffset={key === "router" ? 8 : 0} />)}
                  {dashed.map(path => <path key={path} d={path} strokeDasharray="5 5" />)}
                </g>;
              })}
            </svg>
            {days.map((day, index) => <button type="button" key={day.date} value={day.date}
              aria-label={`${day.date}, ${exact(day.total)}, ${series.map(key => t("accountCenter.usageReport." + key) + " " + exact(day[key])).join(", ")}${day.partial ? ", " + t("accountCenter.usageReport.partial") : ""}`}
              tabIndex={day.date === (selected || days.at(-1)?.date) ? 0 : -1}
              onKeyDown={event => move(event, index)}
              data-highlighted={day.date === (tip?.date ?? selected)}
              aria-pressed={day.date === selected} onClick={() => onSelect(day.date)}
              onPointerEnter={event => highlight(event.currentTarget)} onPointerLeave={() => setHover(undefined)}
              onFocus={event => highlight(event.currentTarget)} onBlur={() => setHover(undefined)}>
              {day.partial && <span className="usage-partial" />}
              {series.map(key => day[key] !== null && <i key={key} data-tone={key}
                data-isolated={days[index - 1]?.[key] == null && days[index + 1]?.[key] == null}
                style={{ bottom: Number(day[key]) / ceiling * 100 + "%" }} />)}
            </button>)}
          </div>
          <div className="usage-dates" style={{ gridTemplateColumns }} aria-hidden>
            {days.map(({date}, i) => <span key={date}>
              {(!long || (i % 7 === 0 && i < days.length - 2) || i === days.length - 1) && dayLabel(date)}
            </span>)}
          </div>
        </div>
      </div>
      {tip && hover && <div className="usage-tip" style={{
        [hover.side]: `min(${hover.offset}px, 100% - var(--tip-width))`,
      }}>
        <strong>{dayLabel(tip.date)} <span>{count(tip.total)}</span></strong>
        {legendSeries.map(key => (
          <div key={key} data-tone={key}>
            <UsageSeriesIcon kind={key} size={13} />
            {t("accountCenter.usageReport." + key)} <span>{count(tip[key])}</span>
          </div>
        ))}
        {tip.partial && t("accountCenter.usageReport.partial")}
      </div>}
    </div>
  </figure>;
}
