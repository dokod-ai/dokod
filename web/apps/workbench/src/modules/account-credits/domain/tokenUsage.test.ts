import assert from "node:assert/strict";
import { test } from "node:test";
import type { AccountTokenUsageEntry } from "@dokod/sdk";
import { cacheHitRate, sumTokens, tokensByDay, tokensByModel } from "./tokenUsage.ts";

const entry = (date: string, model: string, modelSourceKind: string, input: number, output = 0): AccountTokenUsageEntry => ({
  date,
  agentKey: "claude-code",
  model,
  modelSourceKind,
  tokens: { input, cacheWrite: 1, cacheRead: 10, output },
});

test("every day of the period has a column, days without usage and across a month end included", () => {
  const days = tokensByDay({
    firstDate: "2026-11-29",
    lastDate: "2026-12-02",
    entries: [entry("2026-11-30", "opus", "api", 5, 2), entry("2026-11-30", "sonnet", "api", 3, 1)],
    conversations: [],
  });
  assert.deepEqual(days.map(d => d.date), ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
  assert.deepEqual(days[1]!.tokens, { input: 8, cacheWrite: 2, cacheRead: 20, output: 3 });
  assert.deepEqual(days[2]!.tokens, { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });
});

test("models add up over the days, sort by total, and stay apart per source kind", () => {
  const entries = [
    entry("2026-12-22", "opus", "official_subscription", 5),
    entry("2026-12-22", "opus", "api", 40),
    entry("2026-12-23", "sonnet", "api", 20),
    entry("2026-12-23", "opus", "official_subscription", 100),
  ];
  assert.deepEqual(
    tokensByModel(entries).map(row => [row.model, row.modelSourceKind, row.tokens.input, row.tokens.cacheRead]),
    [
      ["opus", "official_subscription", 105, 20],
      ["opus", "api", 40, 10],
      ["sonnet", "api", 20, 10],
    ]
  );
  assert.deepEqual(sumTokens(entries), { input: 165, cacheWrite: 4, cacheRead: 40, output: 0 });
});

test("the cache hit rate is the share of all input read from the cache", () => {
  assert.equal(cacheHitRate({ input: 20, cacheWrite: 5, cacheRead: 75, output: 900 }), 0.75);
  assert.equal(cacheHitRate({ input: 0, cacheWrite: 0, cacheRead: 0, output: 9 }), undefined);
});
