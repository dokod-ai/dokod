import assert from "node:assert/strict";
import test from "node:test";

import { TabLockRegistry } from "./locks.ts";
import { BROWSER_DEFAULT_PARTITION } from "./partitions.ts";

test("多 Agent 并发持有不同 Tab，同一 Tab 强独占并 fail-fast 返回 TAB_BUSY", () => {
  let clock = 1_000;
  const locks = new TabLockRegistry({ now: () => clock });

  locks.registerTab({
    tabId: "tab-1",
    partition: BROWSER_DEFAULT_PARTITION,
    createdBy: "agent",
    agent: { controllerId: "ctrl-A", threadId: "th-A", label: "Agent A" },
  });
  locks.registerTab({
    tabId: "tab-2",
    partition: BROWSER_DEFAULT_PARTITION,
    createdBy: "agent",
    agent: { controllerId: "ctrl-B", threadId: "th-B", label: "Agent B" },
  });
  assert.equal(locks.agentTabCount(), 2);

  // Agent A and Agent B operate their own tabs simultaneously.
  assert.equal(locks.authorizeAgentCommand("tab-1", "ctrl-A").ok, true);
  assert.equal(locks.authorizeAgentCommand("tab-2", "ctrl-B").ok, true);

  // Agent B attempting to touch Agent A's tab fails fast with TAB_BUSY.
  const collision = locks.authorizeAgentCommand("tab-1", "ctrl-B", { action: "click" });
  assert.equal(collision.ok, false);
  if (!collision.ok) {
    assert.equal(collision.error.code, "TAB_BUSY");
    assert.equal(collision.error.details.held_by, "Agent A");
  }
});

test("显式人工接管立即递增 epoch 并生成包含完整现场细节的 BROWSER_USER_CONTROL", () => {
  let clock = 10_000;
  const locks = new TabLockRegistry({ now: () => clock });
  locks.registerTab({
    tabId: "tab-1",
    partition: BROWSER_DEFAULT_PARTITION,
    createdBy: "agent",
    agent: { controllerId: "ctrl-A", threadId: "th-A", label: "Agent A" },
    url: "https://example.com/checkout",
    title: "Checkout",
  });

  const epochBefore = locks.get("tab-1")!.epoch;
  const takeover = locks.humanTakeover("tab-1", { interruptedWriteInFlight: true });
  assert.ok(takeover);
  assert.equal(takeover.tab.epoch, epochBefore + 1);
  assert.equal(takeover.tab.unsettled, true);

  const err = locks.buildInterruptedError("tab-1", {
    controllerId: "ctrl-A",
    action: "click",
    executionStage: "in_flight",
    uncertain: true,
  });
  assert.equal(err.code, "BROWSER_USER_CONTROL");
  assert.equal(err.details.tab_id, "tab-1");
  assert.equal(err.details.controller_id, "ctrl-A");
  assert.equal(err.details.interrupted_action, "click");
  assert.equal(err.details.execution_stage, "in_flight");
  assert.equal(err.details.uncertain, true);
  // Where the user goes meanwhile is not for the Agent.
  assert.doesNotMatch(JSON.stringify(err), /checkout/i);
  assert.equal(err.details.epoch, takeover.tab.epoch);

  // The agent is told to wait until the user asks it to continue.
  assert.match(err.message, /Only when the user explicitly asks you to continue, run `dokod-browser tab claim tab-1`/);

  // Explicit humanHandback restores control and emits handback payload.
  const handback = locks.humanHandback("tab-1");
  assert.ok(handback);
  assert.equal(handback.controllerId, "ctrl-A");
  assert.equal(locks.get("tab-1")!.unsettled, false);
  assert.equal(locks.authorizeAgentCommand("tab-1", "ctrl-A").ok, true);
});

test("Agent 可以用 claim 收回自己交出去的标签页；用户刚操作过、网页没有响应或其他会话来要时拒绝", () => {
  let clock = 50_000;
  const locks = new TabLockRegistry({ now: () => clock, humanRecentInputMs: 3_000 });
  locks.registerTab({
    tabId: "tab-login",
    partition: BROWSER_DEFAULT_PARTITION,
    createdBy: "agent",
    agent: { controllerId: "ctrl-A", threadId: "th-A", label: "Agent A" },
    url: "https://sso.company.com",
    title: "SSO",
  });

  const handoff = locks.agentHandoff("tab-login", "ctrl-A", "需要完成企业 SSO 登录");
  assert.equal(handoff.ok, true);
  if (handoff.ok) {
    assert.equal(handoff.value.status, "waiting_for_human");
    assert.equal(handoff.value.reason, "需要完成企业 SSO 登录");
  }
  const waiting = locks.authorizeAgentCommand("tab-login", "ctrl-A", { action: "snapshot" });
  assert.equal(waiting.ok, false);
  if (!waiting.ok) assert.match(waiting.error.message, /dokod-browser tab claim tab-login/);

  // Within 3s of human input: rejected with human_recently_active.
  clock += 1_000;
  locks.recordHumanInput("tab-login");
  clock += 2_000;
  const agentA = { controllerId: "ctrl-A", threadId: "th-A", label: "Agent A" };
  const tooSoon = locks.claimForAgent("tab-login", agentA);
  assert.equal(tooSoon.ok, false);
  if (!tooSoon.ok) {
    assert.equal(tooSoon.error.code, "BROWSER_USER_CONTROL");
    assert.equal(tooSoon.error.details.reason, "human_recently_active");
  }

  // Another session is refused with TAB_BUSY.
  clock += 5_000;
  const hijack = locks.claimForAgent("tab-login", {
    controllerId: "ctrl-B",
    threadId: "th-B",
    label: "Agent B",
  });
  assert.equal(hijack.ok, false);
  if (!hijack.ok) assert.equal(hijack.error.code, "TAB_BUSY");

  const silent = locks.claimForAgent("tab-login", agentA, { answers: false });
  assert.equal(silent.ok, false);
  if (!silent.ok) assert.equal(silent.error.details.reason, "page_not_responding");

  const epochBefore = locks.get("tab-login")!.epoch;
  assert.equal(locks.claimForAgent("tab-login", agentA).ok, true);
  assert.equal(locks.get("tab-login")!.epoch, epochBefore + 1);
  assert.equal(locks.authorizeAgentCommand("tab-login", "ctrl-A").ok, true);
});

test("用户点了「接管」后，原来的 Agent 可以用 claim 接回；用户刚操作过或其他会话来要时拒绝", () => {
  let clock = 50_000;
  const locks = new TabLockRegistry({ now: () => clock, humanRecentInputMs: 3_000 });
  const agentA = { controllerId: "ctrl-A", threadId: "th-A", label: "Agent A" };
  locks.registerTab({
    tabId: "tab-1",
    partition: BROWSER_DEFAULT_PARTITION,
    createdBy: "agent",
    agent: agentA,
    url: "https://example.com",
    title: "Example",
  });
  locks.humanTakeover("tab-1", { interruptedWriteInFlight: true });

  clock += 2_000;
  const tooSoon = locks.claimForAgent("tab-1", agentA);
  assert.equal(tooSoon.ok, false);
  if (!tooSoon.ok) {
    assert.equal(tooSoon.error.details.reason, "human_recently_active");
    assert.match(tooSoon.error.message, /Otherwise stop and wait/);
  }

  clock += 5_000;
  const hijack = locks.claimForAgent("tab-1", { controllerId: "ctrl-B", threadId: "th-B", label: "Agent B" });
  assert.equal(hijack.ok, false);
  if (!hijack.ok) assert.equal(hijack.error.code, "TAB_BUSY");
  // A command, unlike a claim, never takes the tab back.
  assert.equal(locks.authorizeAgentCommand("tab-1", "ctrl-A").ok, false);

  assert.equal(locks.claimForAgent("tab-1", agentA).ok, true);
  assert.equal(locks.get("tab-1")!.unsettled, false);
  assert.equal(locks.authorizeAgentCommand("tab-1", "ctrl-A").ok, true);
});

test("网页崩溃后 Agent 停下，用户刷新前不能接回，刷新后可以", () => {
  let clock = 50_000;
  const locks = new TabLockRegistry({ now: () => clock, humanRecentInputMs: 3_000 });
  const agentA = { controllerId: "ctrl-A", threadId: "th-A", label: "Agent A" };
  const page = { partition: BROWSER_DEFAULT_PARTITION, url: "https://example.com", title: "Example" };
  locks.registerTab({ ...page, tabId: "tab-1", createdBy: "agent", agent: agentA });
  locks.registerTab({ ...page, tabId: "tab-user", createdBy: "user" });

  assert.equal(locks.pageCrashed("tab-1"), true);
  const stopped = locks.authorizeAgentCommand("tab-1", "ctrl-A", { action: "snapshot" });
  assert.equal(stopped.ok, false);
  if (!stopped.ok) {
    assert.deepEqual([stopped.error.code, stopped.error.details.reason], ["BROWSER_USER_CONTROL", "page_crashed"]);
    assert.match(stopped.error.message, /do not retry.*reload/);
  }

  clock += 5_000;
  const refused = locks.claimForAgent("tab-1", agentA, { crashed: true });
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.equal(refused.error.details.reason, "page_crashed");
  assert.equal(locks.claimForAgent("tab-1", agentA).ok, true);
  assert.equal(locks.authorizeAgentCommand("tab-1", "ctrl-A").ok, true);

  // A tab of the user stays the user's.
  assert.equal(locks.pageCrashed("tab-user"), false);
  assert.equal(locks.get("tab-user")!.owner.kind, "none");
  const crashedUserTab = locks.claimForAgent("tab-user", agentA, { crashed: true });
  assert.equal(crashedUserTab.ok, false);
  if (!crashedUserTab.ok) assert.equal(crashedUserTab.error.details.reason, "page_crashed");
});

test("三态流转：显式 claim 接管默认态、无自动超时回收与结束控制", () => {
  let clock = 200_000;
  const locks = new TabLockRegistry({ now: () => clock });

  // User-opened tab starts in default state ("none") and CANNOT be operated without explicit claim.
  locks.registerTab({
    tabId: "tab-user",
    partition: BROWSER_DEFAULT_PARTITION,
    createdBy: "user",
    url: "http://localhost:3000",
    title: "Local App",
  });
  const unclaimed = locks.authorizeAgentCommand("tab-user", "ps-A", { action: "snapshot" });
  assert.equal(unclaimed.ok, false);
  if (!unclaimed.ok) {
    assert.equal(unclaimed.error.code, "TAB_NOT_CLAIMED");
    assert.match(unclaimed.error.message, /dokod-browser tab claim tab-user/);
  }

  // Explicit claim transitions State 1 -> State 2 ("agent") and increments epoch.
  const epochBefore = locks.get("tab-user")!.epoch;
  const claimed = locks.claimForAgent("tab-user", {
    controllerId: "ps-A",
    threadId: "ps-A",
    label: "Agent (ps-A)",
  });
  assert.equal(claimed.ok, true);
  if (claimed.ok) assert.equal(claimed.value.epoch, epochBefore + 1);

  // Re-claiming by the same controller is idempotent and does not bump epoch.
  const reclaimSame = locks.claimForAgent("tab-user", {
    controllerId: "ps-A",
    threadId: "ps-A",
    label: "Agent (ps-A)",
  });
  assert.equal(reclaimSame.ok, true);
  if (reclaimSame.ok) assert.equal(reclaimSame.value.epoch, epochBefore + 1);

  // Another Agent cannot claim or operate State 2 ("agent").
  const busyClaim = locks.claimForAgent("tab-user", {
    controllerId: "ps-B",
    threadId: "ps-B",
    label: "Agent (ps-B)",
  });
  assert.equal(busyClaim.ok, false);
  if (!busyClaim.ok) assert.equal(busyClaim.error.code, "TAB_BUSY");
  const busyAuth = locks.authorizeAgentCommand("tab-user", "ps-B", { action: "click" });
  assert.equal(busyAuth.ok, false);
  if (!busyAuth.ok) assert.equal(busyAuth.error.code, "TAB_BUSY");

  // State 2 persists indefinitely until explicit release / handoff / end control.
  clock += 10 * 60 * 60_000;
  assert.equal(locks.authorizeAgentCommand("tab-user", "ps-A", { action: "snapshot" }).ok, true);

  // Explicit release returns to State 1 ("none"); subsequent commands require claim again.
  assert.equal(locks.releaseTab("tab-user", "ps-A"), true);
  assert.equal(locks.get("tab-user")!.owner.kind, "none");
  const afterRelease = locks.authorizeAgentCommand("tab-user", "ps-A", { action: "click" });
  assert.equal(afterRelease.ok, false);
  if (!afterRelease.ok) assert.equal(afterRelease.error.code, "TAB_NOT_CLAIMED");

  // Re-claim explicitly, then hand off to human (State 3).
  assert.equal(
    locks.claimForAgent("tab-user", {
      controllerId: "ps-A",
      threadId: "ps-A",
      label: "Agent (ps-A)",
    }).ok,
    true,
  );
  const handoff = locks.agentHandoff("tab-user", "ps-A", "请完成登录");
  assert.equal(handoff.ok, true);

  // releaseController does NOT clear tabs currently paused in State 3 ("human").
  assert.deepEqual(locks.releaseController("ps-A"), []);
  assert.equal(locks.get("tab-user")!.owner.kind, "human");

  // State 3 persists indefinitely: a command never ends it, nor does another session's claim.
  clock += 10 * 60 * 60_000;
  const stealClaim = locks.claimForAgent("tab-user", {
    controllerId: "ps-B",
    threadId: "ps-B",
    label: "Agent (ps-B)",
  });
  assert.equal(stealClaim.ok, false);
  if (!stealClaim.ok) assert.equal(stealClaim.error.code, "TAB_BUSY");
  const stealAuth = locks.authorizeAgentCommand("tab-user", "ps-A", { action: "snapshot" });
  assert.equal(stealAuth.ok, false);
  if (!stealAuth.ok) assert.equal(stealAuth.error.code, "BROWSER_USER_CONTROL");

  // humanHandback restores pausedLabel indefinitely and returns pageUrl/pageTitle.
  const handback = locks.humanHandback("tab-user");
  assert.ok(handback);
  assert.equal(handback.controllerId, "ps-A");
  assert.equal(handback.pageUrl, "http://localhost:3000");
  assert.equal(handback.pageTitle, "Local App");
  const restored = locks.get("tab-user")!;
  assert.equal(restored.owner.kind, "agent");
  if (restored.owner.kind === "agent") {
    assert.equal(restored.owner.label, "Agent (ps-A)");
  }
  clock += 10 * 60 * 60_000;
  assert.equal(locks.authorizeAgentCommand("tab-user", "ps-A", { action: "snapshot" }).ok, true);

  // humanEndAgentControl exits State 3 back to State 1 ("none").
  locks.humanTakeover("tab-user");
  assert.ok(locks.humanEndAgentControl("tab-user"));
  assert.equal(locks.get("tab-user")!.owner.kind, "none");
  assert.equal(locks.authorizeAgentCommand("tab-user", "ps-A").ok, false);
});

test("a tab like one that the user holds goes back to the same Agent, without its request for help", () => {
  const locks = new TabLockRegistry({ now: () => 5_000 });
  const agent = { controllerId: "A", threadId: "thread-a", label: "Agent A" };
  locks.registerTab({ tabId: "page", partition: "private", createdBy: "agent", agent });
  locks.agentHandoff("page", "A", "Sign in");
  const popup = locks.registerTab({ tabId: "popup", partition: "private", createdBy: "agent", likeTab: "page" });
  assert.deepEqual(popup.owner, {
    kind: "human", reason: "user_takeover", pausedControllerId: "A", pausedThreadId: "thread-a", pausedLabel: "Agent A",
    enteredAt: 5_000, lastHumanInputAt: 5_000,
  });
  assert.equal(locks.humanHandback("popup")?.controllerId, "A");
});

test("Agents can have any number of tabs", () => {
  const locks = new TabLockRegistry();
  const agent = { controllerId: "A", threadId: "thread-a", label: "Agent A" };
  for (let index = 0; index < 100; index += 1) {
    locks.registerTab({ tabId: `tab-${index}`, partition: BROWSER_DEFAULT_PARTITION, createdBy: "agent", agent });
  }
  locks.registerTab({ tabId: "tab-user", partition: BROWSER_DEFAULT_PARTITION, createdBy: "user" });
  assert.equal(locks.claimForAgent("tab-user", agent).ok, true);
  assert.equal(locks.agentTabCount(), 101);
});
