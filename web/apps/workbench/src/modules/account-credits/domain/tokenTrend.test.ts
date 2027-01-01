import assert from "node:assert/strict";
import test from "node:test";
import { curves, tokenTrendFrom, trendDays, trendTotal, type TokenUsageOverview } from "./tokenTrend.ts";

const tokens = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
const day = (date: string, total: number) => ({ date, total, tokens });
const summary = (pairTotal?: string, partials = "0") => ({ observed: "1", pairCount: pairTotal ? "1" : "0", pairTotal, partials });

test("Tasks count with their SubTasks, nothing recorded is zero and an unreported count is unknown", () => {
  const overview = { days: [
    { day: "2026-12-01", total: summary("9"), router: summary("2"), task: summary("3"), subtask: summary("4") },
    { day: "2026-12-02", total: summary(undefined, "1"), router: summary() },
  ] } as unknown as TokenUsageOverview;
  assert.deepEqual(tokenTrendFrom(overview), [
    { date: "2026-12-01", router: 2, tasks: 7, partial: false },
    { date: "2026-12-02", router: null, tasks: 0, partial: true },
  ]);
});

test("the trend covers every day of the period and totals only those days", () => {
  const trend = [
    { date: "2026-12-01", router: 100, tasks: 100, partial: false },
    { date: "2026-12-03", router: 2, tasks: 5, partial: false },
  ];
  const days = trendDays([day("2026-12-02", 0), day("2026-12-03", 7), day("2026-12-04", 6)], trend);
  assert.deepEqual(days.map(({ router, tasks, total }) => [router, tasks, total]), [[0, 0, 0], [2, 5, 7], [null, null, 6]]);
  assert.equal(trendDays([day("2026-12-03", 3)], trend)[0]!.total, 7, "a total read before the trend is not below its parts");
  assert.equal(trendTotal(days, "router"), 2);
  assert.equal(trendTotal(days.slice(2), "tasks"), null);
  assert.equal(trendTotal([], "tasks"), 0);
});

test("only join bounded gaps with a dashed bridge and keep isolated endpoints", () => {
  assert.deepEqual(curves([null, 0, null, null, 4, 2, null], 4), {
    lines: ["M450,0 L550,50"],
    dashed: ["M150,100 L450,0"],
    baseline: [],
  });
});

test("only flat zero runs and unknown gaps are dashed, independently per series", () => {
  const router = curves([4, 2, 0, 0, 3, null, 1], 4);
  assert.deepEqual(router.lines, [
    "M50,0 L150,50 L250,100",
    "M350,100 L450,25",
  ]);
  assert.deepEqual(router.baseline, ["M250,100 L350,100"]);
  assert.deepEqual(router.dashed, ["M450,25 L650,75"]);
  const tasks = curves([1, 2, 2, 3, 1, 4, 3], 4);
  assert.equal(tasks.lines.length, 1);
  assert.deepEqual(tasks.baseline, []);
  assert.deepEqual(tasks.dashed, []);
});
