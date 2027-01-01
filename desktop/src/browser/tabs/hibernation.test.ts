import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_HIBERNATION_POLICY,
  evaluateHibernation,
  type HibernationTabCandidate,
} from "./hibernation.ts";

function makeTab(overrides: Partial<HibernationTabCandidate> = {}): HibernationTabCandidate {
  return {
    tabId: "tab-1",
    url: "https://example.com",
    isEphemeral: false,
    memoryState: "throttled",
    isForeground: false,
    ownerKind: "none",
    hasPausedAgent: false,
    isAudible: false,
    lifecycleBusy: false,
    lastActiveAt: 0,
    hiddenForMs: 0,
    lastAgentActivityAt: 0,
    ...overrides,
  };
}

test("Agent 闲置满 30 分钟才计入 6 个上限，保活不跟随用户查看续期", () => {
  const tabs = [
    makeTab({ tabId: "agent", ownerKind: "agent", lastAgentActivityAt: 60_000, lastActiveAt: 10 * 60_000 }),
    ...Array.from({ length: 6 }, (_, i) => makeTab({ tabId: String(i), lastActiveAt: 20 * 60_000 + i })),
  ];
  const sweep = (now: number) => evaluateHibernation(tabs, { now, panelVisible: true, panelHiddenSince: null });
  assert.deepEqual(sweep(31 * 60_000 - 1), []);
  assert.deepEqual(sweep(31 * 60_000), [{ tabId: "agent", action: "discard", reason: "lru_cap" }]);
});

test("面板收起或切到后台都按隐藏满 4 小时休眠，Agent 操作不重置隐藏时长", () => {
  const fourHours = 240 * 60_000;
  const now = 12 * 60 * 60_000;
  const tabs = [
    makeTab({ tabId: "waiting", hiddenForMs: fourHours - 1 }),
    makeTab({ tabId: "idle", hiddenForMs: fourHours }),
    makeTab({
      tabId: "agent",
      ownerKind: "agent",
      lastAgentActivityAt: now - 30 * 60_000,
      lastActiveAt: now - 30 * 60_000,
      hiddenForMs: fourHours,
    }),
  ];
  for (const panelVisible of [false, true]) {
    assert.deepEqual(evaluateHibernation(tabs, { now, panelVisible, panelHiddenSince: panelVisible ? null : 0 }), [
      { tabId: "idle", action: "discard", reason: "background_idle" },
      { tabId: "agent", action: "discard", reason: "background_idle" },
    ]);
  }
});

test("面板收起 30 秒关闭空白页，但不把 Agent 的页面当成空标签关掉", () => {
  const tabs = [
    makeTab({ tabId: "blank", url: "about:blank" }),
    makeTab({ tabId: "agent", url: "about:blank", ownerKind: "agent" }),
  ];
  const sweep = (now: number) => evaluateHibernation(tabs, { now, panelVisible: false, panelHiddenSince: 0 });
  assert.deepEqual(sweep(29_999), []);
  assert.deepEqual(sweep(30_000), [{ tabId: "blank", action: "close", reason: "blank_collapsed" }]);
  assert.deepEqual(sweep(60 * 60_000), [
    { tabId: "blank", action: "close", reason: "blank_collapsed" },
  ]);
});

test("受保护的 Tab（前台、Agent 刚操作、待人工协助、播放音频、操作临界区）绝不休眠", () => {
  const protectedTabs: HibernationTabCandidate[] = [
    makeTab({ tabId: "fg", isForeground: true }),
    makeTab({ tabId: "agent", ownerKind: "agent", lastAgentActivityAt: 59 * 60_000 }),
    makeTab({ tabId: "handoff", ownerKind: "human", hasPausedAgent: true }),
    makeTab({ tabId: "audio", isAudible: true }),
    makeTab({ tabId: "busy", lifecycleBusy: true }),
  ];

  const decisions = evaluateHibernation(
    protectedTabs.map((tab) => ({ ...tab, hiddenForMs: 5 * 60 * 60_000 })),
    {
      now: 60 * 60_000,
      panelVisible: true,
      panelHiddenSince: null,
    },
    DEFAULT_HIBERNATION_POLICY,
  );
  assert.deepEqual(decisions, []);
});

test("ephemeral 标签释放闲置 5 分钟直接关闭，超 6 个活跃上限按 LRU 休眠最老标签", () => {
  const now = 6 * 60_000;
  const tabs: HibernationTabCandidate[] = [
    makeTab({ tabId: "eph-idle", isEphemeral: true, lastActiveAt: 0 }),
    // 8 recent unprotected persistent tabs -> 2 oldest should be discarded by LRU cap (6).
    ...Array.from({ length: 8 }, (_, idx) =>
      makeTab({ tabId: `p-${idx}`, lastActiveAt: now - (8 - idx) * 10_000 }),
    ),
  ];

  const decisions = evaluateHibernation(
    tabs,
    { now, panelVisible: true, panelHiddenSince: null },
    DEFAULT_HIBERNATION_POLICY,
  );
  assert.deepEqual(decisions, [
    { tabId: "eph-idle", action: "close", reason: "ephemeral_idle" },
    { tabId: "p-0", action: "discard", reason: "lru_cap" },
    { tabId: "p-1", action: "discard", reason: "lru_cap" },
  ]);
});

test("数量超限只休眠 Agent 持有的无痕页，不关闭它", () => {
  const tabs = [
    makeTab({ tabId: "private", ownerKind: "agent", isEphemeral: true }),
    ...Array.from({ length: 6 }, (_, i) => makeTab({ tabId: String(i), lastActiveAt: i + 1 })),
  ];
  assert.deepEqual(evaluateHibernation(tabs, { now: 30 * 60_000, panelVisible: false, panelHiddenSince: 0 }), [
    { tabId: "private", action: "discard", reason: "lru_cap" },
  ]);
});
