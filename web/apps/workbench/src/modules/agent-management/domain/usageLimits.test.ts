import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgentUsageWindow } from "./models";
import {
  clampUsagePercent,
  displayRemainingPercent,
  orderUsageWindows,
  remainingUsagePercent,
  selectCompactUsageWindows,
  selectFoldSummaryWindow,
  usageRemainingLevel,
} from "./usageLimits.ts";

describe("usageLimits domain helpers", () => {

  it("orders Antigravity Gemini Models above Claude and GPT models with session before weekly", () => {
    const raw: AgentUsageWindow[] = [
      { id: "3p-5h", kind: "session", scope: "Claude and GPT models", usedPercent: 0, windowMinutes: 300 },
      { id: "3p-weekly", kind: "weekly", scope: "Claude and GPT models", usedPercent: 100, windowMinutes: 10080 },
      { id: "gemini-weekly", kind: "weekly", scope: "Gemini Models", usedPercent: 45, windowMinutes: 10080 },
      { id: "gemini-5h", kind: "session", scope: "Gemini Models", usedPercent: 9, windowMinutes: 300 },
    ];

    assert.deepEqual(
      orderUsageWindows(raw, "antigravity").map((w) => w.id),
      ["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"],
    );
    // Also orders correctly even when agentKey is omitted.
    assert.deepEqual(
      orderUsageWindows(raw).map((w) => w.id),
      ["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"],
    );
  });

  it("keeps unscoped main windows above model-scoped windows for Claude Code", () => {
    const raw: AgentUsageWindow[] = [
      { id: "seven_day_sonnet", kind: "weekly", scope: "Sonnet", usedPercent: 95, windowMinutes: 10080 },
      { id: "seven_day", kind: "weekly", usedPercent: 40, windowMinutes: 10080 },
      { id: "five_hour", kind: "session", usedPercent: 20, windowMinutes: 300 },
      { id: "seven_day_opus", kind: "weekly", scope: "Opus", usedPercent: 10, windowMinutes: 10080 },
    ];

    assert.deepEqual(
      orderUsageWindows(raw, "claude-code").map((w) => w.id),
      ["five_hour", "seven_day", "seven_day_sonnet", "seven_day_opus"],
    );
  });

  it("selects main subscription windows for Agent card compact summary and folded well", () => {
    const antigravity: AgentUsageWindow[] = [
      { id: "3p-5h", kind: "session", scope: "Claude and GPT models", usedPercent: 0, windowMinutes: 300 },
      { id: "3p-weekly", kind: "weekly", scope: "Claude and GPT models", usedPercent: 100, windowMinutes: 10080 },
      { id: "gemini-5h", kind: "session", scope: "Gemini Models", usedPercent: 9, windowMinutes: 300 },
      { id: "gemini-weekly", kind: "weekly", scope: "Gemini Models", usedPercent: 45, windowMinutes: 10080 },
    ];

    assert.deepEqual(
      selectCompactUsageWindows(antigravity, "antigravity").map((w) => w.id),
      ["gemini-5h", "gemini-weekly"],
    );
    assert.equal(selectFoldSummaryWindow(antigravity, "antigravity")?.id, "gemini-weekly");

    const claude: AgentUsageWindow[] = [
      { id: "five_hour", kind: "session", usedPercent: 80, windowMinutes: 300 },
      { id: "seven_day", kind: "weekly", usedPercent: 30, windowMinutes: 10080 },
      { id: "seven_day_sonnet", kind: "weekly", scope: "Sonnet", usedPercent: 100, windowMinutes: 10080 },
    ];
    assert.deepEqual(
      selectCompactUsageWindows(claude, "claude-code").map((w) => w.id),
      ["five_hour", "seven_day"],
    );
    assert.equal(selectFoldSummaryWindow(claude, "claude-code")?.id, "five_hour");
  });

  it("falls back to lowest remaining across arbitrary scoped windows when no primary group exists", () => {
    const scopedOnly: AgentUsageWindow[] = [
      { id: "a-5h", kind: "session", scope: "Model A", usedPercent: 10, windowMinutes: 300 },
      { id: "b-5h", kind: "session", scope: "Model B", usedPercent: 85, windowMinutes: 300 },
      { id: "a-wk", kind: "weekly", scope: "Model A", usedPercent: 25, windowMinutes: 10080 },
      { id: "b-wk", kind: "weekly", scope: "Model B", usedPercent: 60, windowMinutes: 10080 },
    ];

    assert.deepEqual(
      selectCompactUsageWindows(scopedOnly, "custom-agent").map((w) => w.id),
      ["b-5h", "b-wk"],
    );
    assert.equal(selectFoldSummaryWindow(scopedOnly, "custom-agent")?.id, "b-5h");
  });
});
