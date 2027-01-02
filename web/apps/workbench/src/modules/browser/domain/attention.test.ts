import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { DesktopBrowserTabSummary, DesktopBrowserTabsSnapshot } from "../contract.ts";
import {
  desktopBrowserOrbActionKey,
  desktopBrowserOrbState,
  formatDesktopBrowserHost,
  keepWorkingOrb,
  projectDesktopBrowserOrb,
} from "./attention.ts";

function makeTab(overrides: Partial<DesktopBrowserTabSummary>): DesktopBrowserTabSummary {
  return {
    tabId: "tab-1",
    url: "https://github.com/acme/repo",
    title: "acme/repo",
    canGoBack: false,
    canGoForward: false,
    secure: true,
    partition: "persist:dokod-browser",
    isEphemeral: false,
    createdBy: "agent",
    ownerKind: "agent",
    ownerLabel: "Agent (space-1)",
    active: false,
    ...overrides,
  };
}

function makeSnapshot(tabs: readonly DesktopBrowserTabSummary[]): DesktopBrowserTabsSnapshot {
  return {
    tabs,
    activeTabId: tabs[0]?.tabId ?? null,
    globalPaused: false,
    agentRunningCount: tabs.filter((t) => t.ownerKind === "agent").length,
  };
}

describe("projectDesktopBrowserOrb", () => {
  it("returns empty projection when an Agent uses no tab", () => {
    const snap = makeSnapshot([
      makeTab({ tabId: "user-1", createdBy: "user", ownerKind: "none" }),
      makeTab({ tabId: "eph-1", isEphemeral: true, ownerKind: "none" }),
    ]);
    const result = projectDesktopBrowserOrb(snap, null);
    assert.equal(result.totalCount, 0);
    assert.equal(result.attentionCount, 0);
    assert.equal(result.primaryTabId, null);
  });

  it("projects private tabs like regular tabs with isPrivate and canOpen flags", () => {
    const secret = { isEphemeral: true, title: "Stripe Billing", url: "https://dashboard.stripe.com/billing" };
    const snap = makeSnapshot([
      makeTab({ ...secret, tabId: "private-run", threadId: "thread-1" }),
      makeTab({ ...secret, tabId: "private-cloud", cloudContextId: "context-1", threadId: "thread-2" }),
    ]);
    const activity = { activeCount: 1, spaceId: "space-1", pageId: "private-run", method: "fill_form" };
    const running = projectDesktopBrowserOrb(snap, activity);
    assert.equal(running.totalCount, 2);
    assert.equal(desktopBrowserOrbState(running), "running");
    // Older desktop clients without opensPrivateTabs still cannot open local private tabs; cloud tabs can.
    assert.deepEqual(running.runningItems.map((item) => item.canOpen), [false, true]);
    assert.equal(running.primaryTabId, "private-cloud");
    assert.equal(projectDesktopBrowserOrb({ ...snap, opensPrivateTabs: true }, activity).primaryTabId, "private-run");
    assert.equal(running.runningItems.every((item) => item.isPrivate), true);
    assert.equal(running.runningItems[0]?.title, "Stripe Billing");
    assert.equal(running.runningItems[0]?.host, "dashboard.stripe.com");
    assert.equal(running.runningItems[0]?.actionMethod, "fill_form");

    const handedOver = projectDesktopBrowserOrb(
      makeSnapshot([
        makeTab({ ...secret, tabId: "private-handoff", ownerKind: "human", handoffReason: "Complete 2FA" }),
        makeTab({ tabId: "run-1" }),
      ]),
      null,
    );
    assert.equal(desktopBrowserOrbState(handedOver), "attention");
    assert.equal(handedOver.primaryTabId, "private-handoff");
    assert.equal(handedOver.attentionItems[0]?.isPrivate, true);
    assert.equal(handedOver.attentionItems[0]?.title, "Stripe Billing");
    assert.equal(handedOver.attentionItems[0]?.handoffReason, "Complete 2FA");
  });

  it("leads to a tab that waits for the user, then to a taken-over tab, then to a working Agent", () => {
    const target = (...tabs: DesktopBrowserTabSummary[]) =>
      projectDesktopBrowserOrb(makeSnapshot(tabs), null).primaryTabId;
    const taken = makeTab({ tabId: "taken", ownerKind: "human" });
    const run = makeTab({ tabId: "run" });
    assert.equal(target(taken), "taken");
    assert.equal(target(taken, run), "taken");
    const waits = makeTab({ tabId: "waits", ownerKind: "human", handoffReason: "Sign in" });
    assert.equal(target(run, waits), "waits");
    assert.equal(target(taken, waits), "waits");
    assert.equal(target(makeTab({ tabId: "private", isEphemeral: true })), null);
  });

  it("keeps only the tabs of a Thread at work, and what waits for the user", () => {
    const work = (working: readonly string[], ...tabs: DesktopBrowserTabSummary[]) => {
      const orb = keepWorkingOrb(projectDesktopBrowserOrb(makeSnapshot(tabs), null), working);
      return [orb.attentionItems, orb.runningItems].map((items) => items.map((tab) => tab.tabId));
    };
    const one = makeTab({ tabId: "one", threadId: "thread-1" });
    const two = makeTab({ tabId: "two", threadId: "thread-2", cloudContextId: "context-1" });
    const unknown = makeTab({ tabId: "unknown" });
    const waits = makeTab({ tabId: "waits", threadId: "thread-1", ownerKind: "human", handoffReason: "Sign in" });
    assert.deepEqual(work(["thread-1", "thread-2"], one, two), [[], ["one", "two"]]);
    assert.deepEqual(work(["thread-2"], one, two), [[], ["two"]]);
    assert.deepEqual(work([], one, two, unknown), [[], []]);
    assert.deepEqual(work([], one, waits), [["waits"], []]);
  });

  it("asks for the user in a crashed tab, whether or not the client also sends a sentence", () => {
    for (const handoffReason of [undefined, "The page crashed"]) {
      const crashed = makeTab({ tabId: "crashed", ownerKind: "human", pageCrashed: true, handoffReason });
      const orb = projectDesktopBrowserOrb(makeSnapshot([makeTab({ tabId: "run" }), crashed]), null);
      assert.equal(desktopBrowserOrbState(orb), "attention");
      assert.equal(orb.primaryTabId, "crashed");
      assert.equal(orb.attentionItems[0]?.pageCrashed, true);
    }
  });

  it("groups handoff tabs ahead of taken-over tabs and separates running tabs", () => {
    const snap = makeSnapshot([
      makeTab({ tabId: "run-1", title: "PR List", ownerKind: "agent", ownerLabel: "Agent (s1)" }),
      makeTab({
        tabId: "taken-1",
        title: "Paused Page",
        createdBy: "agent",
        ownerKind: "human",
      }),
      makeTab({
        tabId: "handoff-1",
        title: "Sign in to GitHub",
        url: "https://github.com/login",
        ownerKind: "human",
        handoffReason: "需要完成登录",
      }),
    ]);

    const result = projectDesktopBrowserOrb(snap, {
      activeCount: 1,
      spaceId: "s1",
      pageId: "run-1",
      method: "interact",
    });

    assert.equal(result.totalCount, 3);
    assert.equal(result.attentionCount, 1);
    assert.equal(result.hasRunning, true);
    assert.equal(result.hasActiveOperation, true);
    assert.equal(result.primaryTabId, "handoff-1");
    assert.deepEqual(
      result.attentionItems.map((i) => ({ id: i.tabId, handoff: i.isHandoff, taken: i.isTakenOver })),
      [
        { id: "handoff-1", handoff: true, taken: false },
        { id: "taken-1", handoff: false, taken: true },
      ],
    );
    assert.equal(result.runningItems.length, 1);
    assert.equal(result.runningItems[0]?.isActivelyOperating, true);
    assert.equal(result.runningItems[0]?.actionMethod, "interact");
  });

  it("prefers actively operating running tab as primary when no attention tabs exist", () => {
    const snap = makeSnapshot([
      makeTab({ tabId: "run-idle", ownerKind: "agent", ownerLabel: "Agent (s1)" }),
      makeTab({ tabId: "run-active", ownerKind: "agent", ownerLabel: "Agent (s2)" }),
    ]);

    const result = projectDesktopBrowserOrb(snap, {
      activeCount: 1,
      spaceId: "s2",
      pageId: "run-active",
      method: "navigate",
    });

    assert.equal(result.attentionCount, 0);
    assert.equal(result.primaryTabId, "run-active");
    assert.equal(desktopBrowserOrbActionKey(result.runningItems[1]?.actionMethod), "actionNavigate");
  });

});
