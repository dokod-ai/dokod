import assert from "node:assert/strict";
import { it } from "node:test";

import type { DesktopBrowserTabsSnapshot, DesktopBrowserTabSummary } from "../contract";
import { moveBrowserStripTab, stripOrderStore, syncLocalStripTabOrder } from "./stripTabOrder.ts";
import {
  activeVisibleDesktopBrowserTab,
  agentWentOn,
  clearsSignInOnClose,
  desktopBrowserTabLabel,
  distinctTabLabels,
  isHandedOver,
  showsNoticesOf,
  loadFailureReason,
  visibleDesktopBrowserTabs,
} from "./tabs.ts";

function tab(overrides: Partial<DesktopBrowserTabSummary> & { readonly tabId: string }): DesktopBrowserTabSummary {
  return {
    url: "https://example.com/",
    title: "Example",
    canGoBack: false,
    canGoForward: false,
    secure: true,
    partition: "persist:dokod-browser",
    isEphemeral: false,
    createdBy: "user",
    ownerKind: "none",
    active: false,
    ...overrides,
  };
}

it("shows a private tab of an Agent only in a client that opens it", () => {
  const snapshot: DesktopBrowserTabsSnapshot = {
    tabs: [
      tab({ tabId: "u1", createdBy: "user", ownerKind: "none" }),
      tab({ tabId: "a1", createdBy: "agent", ownerKind: "agent", isEphemeral: false }),
      tab({ tabId: "e1", createdBy: "agent", ownerKind: "agent", isEphemeral: true }),
    ],
    activeTabId: "a1",
    agentRunningCount: 2,
  };

  assert.deepEqual(
    visibleDesktopBrowserTabs(snapshot).map((t) => t.tabId),
    ["u1", "a1"],
  );
  assert.equal(activeVisibleDesktopBrowserTab(snapshot)?.tabId, "a1");
  assert.equal(
    activeVisibleDesktopBrowserTab({ ...snapshot, activeTabId: "e1" }),
    null,
  );
  assert.deepEqual(visibleDesktopBrowserTabs(null), []);
  const opens = { ...snapshot, activeTabId: "e1", opensPrivateTabs: true };
  assert.deepEqual(visibleDesktopBrowserTabs(opens).map((t) => t.tabId), ["u1", "a1", "e1"]);
  assert.equal(activeVisibleDesktopBrowserTab(opens)?.tabId, "e1");

  const tabs = snapshot.tabs.map((t) => (t.tabId === "e1" ? { ...t, ownerKind: "human" as const } : t));
  assert.equal(activeVisibleDesktopBrowserTab({ ...snapshot, tabs, activeTabId: "e1" })?.tabId, "e1");
});

it("shows the notices of a task in the task, and in the main conversation unless the task is on screen", () => {
  const task = { threadId: "task-a", isRouter: false, visibleTaskThreadId: null };
  const main = { threadId: "main", isRouter: true, visibleTaskThreadId: null };
  const besideTask = { ...main, visibleTaskThreadId: "task-a" };
  const shown = (scope: typeof task | typeof besideTask) =>
    ["task-a", "task-b", "main", undefined].filter((threadId) => showsNoticesOf(threadId, scope));
  assert.deepEqual(shown(task), ["task-a", undefined]);
  assert.deepEqual(shown(main), ["task-a", "task-b", "main", undefined]);
  assert.deepEqual(shown(besideTask), ["task-b", "main"]);
});

it("says that closing clears the sign-in only for the last tab of a private context", () => {
  const secret = tab({ tabId: "e1", isEphemeral: true, partition: "slot-0" });
  const popup = tab({ tabId: "e2", isEphemeral: true, partition: "slot-0" });
  const other = tab({ tabId: "e3", isEphemeral: true, partition: "slot-1" });
  const of = (...tabs: DesktopBrowserTabSummary[]) => ({ tabs, activeTabId: null, agentRunningCount: 0 });
  assert.equal(clearsSignInOnClose(secret, of(secret, other)), true);
  assert.equal(clearsSignInOnClose(secret, of(secret, popup)), false);
  assert.equal(clearsSignInOnClose(other, of(tab({ tabId: "u1" }), other)), true);
  assert.equal(clearsSignInOnClose(tab({ tabId: "u1" }), of()), false);
});

it("starts alike tab names where they differ, and names pages of the same title by their address", () => {
  const labels = (...tabs: [label: string, url: string][]) => distinctTabLabels(tabs.map(([label, url]) => ({ label, url })));
  assert.deepEqual(
    labels(["dokod – Pricing", "https://dokod.ai/pricing"], ["dokod – FAQ", "https://dokod.ai/faq"], ["Mail", "https://mail.example"]),
    ["Pricing", "FAQ", "Mail"],
  );
  assert.deepEqual(labels(["dokod", "https://dokod.ai/"], ["dokod", "https://dokod.ai/pricing"]), ["dokod.ai", "pricing"]);
  assert.deepEqual(
    labels(["Docs", "https://dokod.ai/docs"], ["Docs", "https://dokod.ai/docs/docs"]),
    ["dokod.ai/docs", "dokod.ai/docs/docs"],
  );
  assert.deepEqual(
    labels(["dokod - Home", "https://dokod.ai/"], ["dokod - FAQ", "https://dokod.ai/faq"], ["Home", "https://a.example/"]),
    ["dokod - Home", "FAQ", "Home"],
  );
  const full = ["Team - Home", "Team - FAQ", "Home", "Docs - Team - Home", "Docs - Help"];
  assert.deepEqual(
    labels(...full.map((label, at): [string, string] => [label, `https://a.example/${at}`])),
    ["Team - Home", "FAQ", "Home", "Docs - Team - Home", "Help"],
  );
  assert.deepEqual(labels(["New Tab", ""], ["New Tab", ""]), ["New Tab", "New Tab"]);
  assert.deepEqual(labels(["Issue", "https://a.example/i?id=1"], ["Issue", "https://a.example/i?id=2"]), ["Issue", "Issue"]);
});

it("keeps the desktop order across a hidden local tab without moving cloud slots", () => {
  const first = tab({ tabId: "first" });
  const hidden = tab({ tabId: "private", isEphemeral: true });
  const last = tab({ tabId: "last" });
  const cloud = tab({ tabId: "remote", cloudContextId: "context" });
  const original = stripOrderStore.order;
  try {
    stripOrderStore.order = ["local:first", "local:private", "cloud:context:remote", "local:last"];
    let sent: readonly string[] = [];
    moveBrowserStripTab(first, last, [first, cloud, last], (ids) => { sent = ids; });
    assert.deepEqual(sent, ["private", "last", "first"]);
    syncLocalStripTabOrder([last, hidden, first]);
    assert.deepEqual([...stripOrderStore.order], ["local:last", "cloud:context:remote", "local:private", "local:first"]);
  } finally {
    stripOrderStore.order = original;
  }
});
