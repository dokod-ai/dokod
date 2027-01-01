import type { DokodClient } from "@dokod/sdk";
import type { TokenDay } from "./tokenUsage";

export type TokenUsageOverview = Awaited<ReturnType<DokodClient["account"]["getTokenUsageOverview"]>>;
type Summary = NonNullable<NonNullable<TokenUsageOverview["days"]>[number]["total"]>;
/** Tokens, or null when Agents ran but did not report how many. */
export type Count = number | null;
/** The days with usage: what the Router itself used, and its Tasks with their SubTasks. */
export type TokenTrend = readonly { date: string; router: Count; tasks: Count; partial: boolean }[];
export type TrendDay = { date: string; total: number; router: Count; tasks: Count; partial: boolean };

/** Nothing recorded is zero; recorded without a count is unknown. */
const counted = (summary: Summary | null | undefined): Count =>
  !summary ? 0 : summary.pairTotal == null ? null : Number(summary.pairTotal);
/** Adds what is known; null when nothing known is left of it. */
function add(counts: readonly Count[]): Count {
  const sum = counts.reduce<number>((all, count) => all + (count ?? 0), 0);
  return sum === 0 && counts.includes(null) ? null : sum;
}

export function tokenTrendFrom({ days = [] }: TokenUsageOverview): TokenTrend {
  return days.map(({ day, total, router, task, subtask }) => {
    if (!day || !total) throw new Error("Incomplete usage day");
    return {
      date: day,
      router: counted(router),
      tasks: add([counted(task), counted(subtask)]),
      partial: Number(total.partials ?? 0) > 0 || Number(total.pairCount ?? 0) < Number(total.observed ?? 0),
    };
  });
}

/** The trend on every day of the period, next to that day's total, which a trend read later can be ahead of. */
export function trendDays(days: readonly TokenDay[], trend: TokenTrend): TrendDay[] {
  const known = new Map(trend.map(row => [row.date, row]));
  return days.map(({ date, total }) => {
    const missing = total > 0 ? null : 0;
    const day = known.get(date) ?? { router: missing, tasks: missing, partial: false };
    return { ...day, date, total: Math.max(total, (day.router ?? 0) + (day.tasks ?? 0)) };
  });
}

export const trendTotal = (days: readonly TrendDay[], series: "router" | "tasks") => add(days.map(day => day[series]));

/** SVG paths of one series: solid between known days, dashed over unknown ones and along zero. */
export function curves(series: readonly Count[], ceiling: number) {
  const lines: string[] = [], dashed: string[] = [], baseline: string[] = [];
  let zeroStart: number | undefined;
  function finish(endX: number) {
    if (zeroStart !== undefined) {
      baseline.push(`M${zeroStart},100 L${endX},100`);
      zeroStart = undefined;
    }
    if (line) {
      lines.push(line);
      line = "";
    }
  }
  let last: { index: number; x: number; y: number; zero: boolean } | undefined;
  let line = "";
  series.forEach((value, index) => {
    if (value === null) return;
    const x = index * 100 + 50;
    const y = (1 - value / ceiling) * 100;
    const zero = value === 0;
    if (last) {
      const start = `M${last.x},${last.y}`;
      if (index !== last.index + 1) {
        finish(last.x);
        dashed.push(`${start} L${x},${y}`);
      } else if (last.zero && zero) {
        if (line) finish(last.x);
        zeroStart ??= last.x;
      } else {
        if (zeroStart !== undefined) finish(last.x);
        line = (line || start) + ` L${x},${y}`;
      }
    }
    last = { index, x, y, zero };
  });
  if (last) finish(last.x);
  return { lines, dashed, baseline };
}
