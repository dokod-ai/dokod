import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { InboxItem } from "@dokod/sdk";

const requireWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const { build } = requireWeb("esbuild") as typeof import("esbuild");
const bundle = await build({
  entryPoints: [fileURLToPath(new URL("./inboxCard.ts", import.meta.url))],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  external: ["react", "react-dom"],
  loader: { ".svg": "text", ".css": "empty" },
  logLevel: "silent",
});
const cardModule = { exports: {} as typeof import("./inboxCard") };
new Function("module", "exports", "require", bundle.outputFiles[0]!.text)(cardModule, cardModule.exports, createRequire(import.meta.url));
const { describeInboxItem } = cardModule.exports;

const t = ((key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key)) as never;

function automationItem(run: NonNullable<InboxItem["facts"]["automationRun"]>): InboxItem {
  return { id: "i1", originKind: "automation", facts: { automationRun: run } } as unknown as InboxItem;
}

test("a run the plan refused names the plan's limit, the plan that lifts it, and offers the plan view", () => {
  const view = describeInboxItem(automationItem({
    automationId: "a1", runId: "r1", result: "failed", failureReason: "computer_quota", failureStreak: 1,
    planRefusal: { plan: "free", limit: 600, requiredPlan: "lite", requiredLimit: 12000 },
  }), t, "en");
  assert.match(view.summary, /^assistant\.inbox\.cards\.automation\.minutesFree /);
  assert.match(view.summary, /common\.requestErrors\.planTier\.lite/);
  assert.doesNotMatch(view.summary, /failedSummary/);
  assert.equal(view.paywall, "upgrade");
  assert.ok(!view.assets.some(asset => asset.type === "external_link"));
});

test("a paid plan refused for used-up time says its credits fell short and offers credits", () => {
  const view = describeInboxItem(automationItem({
    automationId: "a1", runId: "r1", result: "failed", failureReason: "computer_quota",
    planRefusal: { plan: "lite", limit: 12000, requiredPlan: "plus", requiredLimit: 60000 },
  }), t, "en");
  assert.match(view.summary, /^assistant\.inbox\.cards\.automation\.minutesCreditsShort /);
  assert.doesNotMatch(view.summary, /failedSummary/);
  assert.equal(view.paywall, "topUp");
});

test("a plan limit without a higher plan names only the limit, and still offers the plan view", () => {
  const view = describeInboxItem(automationItem({
    automationId: "a1", runId: "r1", result: "failed", failureReason: "plan_limit",
    planRefusal: { plan: "ultra", limit: 20 },
  }), t, "en");
  assert.match(view.summary, /^common\.requestErrors\.planLimitRunningTop /);
  assert.equal(view.paywall, "upgrade");
});

test("other failures keep their card without the plan view", () => {
  const view = describeInboxItem(automationItem({ automationId: "a1", runId: "r1", result: "failed", failureReason: "turn_failed" }), t, "en");
  assert.equal(view.paywall, undefined);
  assert.doesNotMatch(view.summary, /minutesFree|minutesCreditsShort|planLimitRunning/);
});
