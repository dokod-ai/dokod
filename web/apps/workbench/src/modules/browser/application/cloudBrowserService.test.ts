import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { BrowserTabs, BrowserTabSummary } from "@dokod/sdk";

import { receiveTelemetrySignals } from "../../../shared/telemetry/signals.ts";
import { cloudBrowserTabFromLink } from "../contract.ts";
import { CloudBrowserService, type CloudBrowserPort } from "./cloudBrowserService.ts";
import { cloudBrowserTab } from "./cloudBrowserTab.ts";
import { isHandedOver } from "./tabs.ts";

const tab = (more: Partial<BrowserTabSummary> = {}): BrowserTabSummary => ({
  id: "tab-1",
  contextId: "context-1",
  url: "https://example.com/a",
  title: "Example",
  createdBy: "agent",
  control: "agent",
  controlReason: "",
  handoffNote: "",
  private: false,
  crashed: false,
  ...more,
});

test("recognizes only links of dokod to a cloud tab that the user can work on", () => {
  const origin = "https://dokod.example";
  const payload = { tabId: "tab 1", contextId: "context-1" };
  assert.deepEqual(cloudBrowserTabFromLink("/browser/live?context=context-1&tab=tab+1", origin), payload);
  assert.deepEqual(cloudBrowserTabFromLink(origin + "/browser/live/?context=context-1&tab=tab+1", origin), payload);
  for (const href of [
    "https://elsewhere.example/browser/live?context=a&tab=b",
    "/browser/live?context=a",
    "/browser/live?context=a&tab=b&watch=1",
    "/browser/lively?context=a&tab=b",
    "http://[",
  ])
    assert.equal(cloudBrowserTabFromLink(href, origin), null, href);
});

test("a crashed tab waits for the user without a note of the Agent", () => {
  const crashed = cloudBrowserTab(tab({ control: "human", controlReason: "page_crashed", crashed: true }));
  assert.deepEqual([isHandedOver(crashed), crashed.pageCrashed, crashed.handoffReason], [true, true, undefined]);
  const asked = cloudBrowserTab(tab({ control: "human", controlReason: "agent_handoff", handoffNote: "Enter the code" }));
  assert.deepEqual([isHandedOver(asked), asked.pageCrashed, asked.handoffReason], [true, undefined, "Enter the code"]);
  assert.equal(isHandedOver(cloudBrowserTab(tab({ control: "human", controlReason: "user_takeover" }))), false);
});

test("reads the tabs once after a start and once for changes that come together", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  let changed = () => {};
  let released = false;
  let reads = 0;
  let answer: () => Promise<BrowserTabs> = async () => ({ running: true, tabs: [tab()] });
  const port = {
    tabs: () => {
      reads += 1;
      return answer();
    },
    handBackTab: async (tabId: string) => {
      if (tabId === "lost") throw new Error("offline");
      return "continued" as const;
    },
  } as unknown as CloudBrowserPort;
  const settle = async (ms: number) => {
    mock.timers.tick(ms);
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  };
  const service = new CloudBrowserService(port, (listener) => {
    changed = listener;
    return () => {
      released = true;
    };
  });
  try {
    await settle(2_999);
    assert.equal(reads, 0);
    await settle(1);
    assert.deepEqual([reads, service.store.running, service.store.tabs.length], [1, true, 1]);

    changed();
    changed();
    await settle(100);
    assert.equal(reads, 2);

    // What is known stays when a read fails.
    answer = () => Promise.reject(new Error("offline"));
    changed();
    await settle(100);
    assert.deepEqual([reads, service.store.tabs.length], [3, 1]);

    // A change during a read is not lost.
    let finish: (tabs: BrowserTabs) => void = () => {};
    answer = () => new Promise((resolve) => (finish = resolve));
    changed();
    await settle(100);
    changed();
    answer = async () => ({ running: false, tabs: [] });
    finish({ running: true, tabs: [tab(), tab({ id: "tab-2" })] });
    await settle(0);
    assert.equal(service.store.tabs.length, 2);
    await settle(100);
    assert.deepEqual([reads, service.store.running, service.store.tabs.length], [5, false, 0]);

    // The tabs are known again by the time the user learns the outcome, also of a lost answer.
    assert.equal(await service.handBack("tab-1"), "continued");
    assert.equal(reads, 6);
    await assert.rejects(service.handBack("lost"));
    assert.equal(reads, 7);

    service.dispose();
    changed();
    await settle(1_000);
    assert.deepEqual([reads, released], [7, true]);
  } finally {
    mock.timers.reset();
  }
});

test("stopping an Agent tab rechecks the task and run and respects a dismissed confirmation", async () => {
  const target = cloudBrowserTab(tab({ threadId: "child" }));
  const expected = { taskThreadId: "parent", runId: "run" };
  let current = expected;
  const stops: string[] = [];
  const controller = new AbortController();
  const service = new CloudBrowserService({
    tabTask: async (tabId: string, threadId: string, contextId: string) => {
      assert.deepEqual([tabId, threadId, contextId], ["tab-1", "child", "context-1"]);
      return current;
    },
  } as unknown as CloudBrowserPort, () => () => {}, {
    peek: () => undefined,
    read: async () => undefined,
    stop: async id => {
      stops.push(id);
      return "stopped";
    },
  });
  try {
    const confirm = () => service.stopTabTask(target, expected, controller.signal);
    current = { ...expected, taskThreadId: "other" };
    assert.equal(await confirm(), "changed");
    current = { ...expected, runId: "later" };
    assert.equal(await confirm(), "changed");
    assert.deepEqual(stops, []);
    current = expected;
    assert.equal(await confirm(), "stopped");
    const pending = confirm();
    controller.abort();
    assert.equal(await pending, "changed");
    assert.deepEqual(stops, ["parent"]);
  } finally {
    service.dispose();
  }
});

test("closes a tab, and takes a paused Browser for one without tabs", async () => {
  const answers: Record<string, string> = { paused: "BROWSER_NOT_RUNNING", lost: "UNAVAILABLE" };
  const port = {
    tabs: async () => ({ running: true, tabs: [] }),
    closeTab: async (tabId: string) => {
      if (answers[tabId]) throw Object.assign(new Error(tabId), { code: answers[tabId] });
    },
  } as unknown as CloudBrowserPort;
  const service = new CloudBrowserService(port, () => () => {});
  try {
    service.store.tabs = ["one", "paused", "lost"].map((id) => cloudBrowserTab(tab({ id })));
    await service.closeTab("one");
    await service.closeTab("paused");
    await assert.rejects(service.closeTab("lost"));
    assert.deepEqual(service.store.tabs.map((left) => left.tabId), ["paused", "lost"]);
  } finally {
    service.dispose();
  }
});

