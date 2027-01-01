import assert from "node:assert/strict";
import test from "node:test";

import {
  activatesAgentTab,
  isEmptyUserTab,
  isInTabStrip,
  pickAdjacentTabId,
  pickCycledTabId,
  pickFallbackActiveTabId,
} from "./presentation-policy.ts";

test("an agent tab becomes active only when no tab is, whether persistent or private", () => {
  assert.equal(activatesAgentTab({ isEphemeral: false, hasActiveTab: false }), true);
  assert.equal(activatesAgentTab({ isEphemeral: false, hasActiveTab: true }), false);
  assert.equal(activatesAgentTab({ isEphemeral: true, hasActiveTab: false }), true);
  assert.equal(activatesAgentTab({ isEphemeral: true, hasActiveTab: true }), false);
});

test("a private tab stays in the tab strip while controlled by an agent or the user", () => {
  assert.equal(isInTabStrip({ isEphemeral: false, ownerKind: "none" }), true);
  assert.equal(isInTabStrip({ isEphemeral: true, ownerKind: "agent" }), true);
  assert.equal(isInTabStrip({ isEphemeral: true, ownerKind: "human" }), true);
  assert.equal(isInTabStrip({ isEphemeral: true, ownerKind: "none" }), false);
});

test("the fallback is the preferred tab or the most recent one, skipping unowned private tabs", () => {
  const first = { tabId: "first", isEphemeral: false, ownerKind: "none" } as const;
  const last = { tabId: "last", isEphemeral: false, ownerKind: "agent" } as const;
  const privateAgent = { tabId: "private-agent", isEphemeral: true, ownerKind: "agent" } as const;
  const unownedPrivate = { tabId: "private-none", isEphemeral: true, ownerKind: "none" } as const;
  assert.equal(pickFallbackActiveTabId([first, last, unownedPrivate]), "last");
  assert.equal(pickFallbackActiveTabId([first, last, unownedPrivate], "first"), "first");
  assert.equal(pickFallbackActiveTabId([first, last, unownedPrivate], "private-none"), "last");
  assert.equal(pickFallbackActiveTabId([first, privateAgent]), "private-agent");
  assert.equal(pickFallbackActiveTabId([first, { ...unownedPrivate, ownerKind: "human" }]), "private-none");
  assert.equal(pickFallbackActiveTabId([unownedPrivate]), null);
});

test("only a person's blank tab gives way to the workbench empty state", () => {
  const blank = { url: "about:blank", createdBy: "user", ownerKind: "none" } as const;
  assert.equal(isEmptyUserTab(blank), true);
  assert.equal(isEmptyUserTab({ ...blank, url: "" }), true);
  assert.equal(isEmptyUserTab({ ...blank, ownerKind: "human" }), true);
  assert.equal(isEmptyUserTab({ ...blank, url: "https://example.com/" }), false);
  assert.equal(isEmptyUserTab({ ...blank, ownerKind: "agent" }), false);
  assert.equal(isEmptyUserTab({ ...blank, createdBy: "agent" }), false);
});

test("closing a tab prefers its right neighbor, then its left neighbor, including controlled private tabs", () => {
  const tabs = [
    { tabId: "a", isEphemeral: false, ownerKind: "none" },
    { tabId: "b", isEphemeral: false, ownerKind: "none" },
    { tabId: "hidden", isEphemeral: true, ownerKind: "none" },
    { tabId: "private-agent", isEphemeral: true, ownerKind: "agent" },
    { tabId: "c", isEphemeral: false, ownerKind: "agent" },
  ] as const;
  assert.equal(pickAdjacentTabId(tabs, "a"), "b");
  assert.equal(pickAdjacentTabId(tabs, "b"), "private-agent");
  assert.equal(pickAdjacentTabId(tabs, "private-agent"), "c");
  assert.equal(pickAdjacentTabId(tabs, "c"), "private-agent");
  assert.equal(pickAdjacentTabId(tabs, "hidden"), null);
  assert.equal(pickAdjacentTabId([tabs[0]], "a"), null);
});

test("cycling tabs wraps cleanly across visible strip tabs including controlled private tabs", () => {
  const tabs = [
    { tabId: "a", isEphemeral: false, ownerKind: "none" },
    { tabId: "hidden", isEphemeral: true, ownerKind: "none" },
    { tabId: "private-agent", isEphemeral: true, ownerKind: "agent" },
    { tabId: "b", isEphemeral: false, ownerKind: "none" },
    { tabId: "c", isEphemeral: false, ownerKind: "agent" },
  ] as const;
  assert.equal(pickCycledTabId(tabs, "a", 1), "private-agent");
  assert.equal(pickCycledTabId(tabs, "private-agent", 1), "b");
  assert.equal(pickCycledTabId(tabs, "c", 1), "a");
  assert.equal(pickCycledTabId(tabs, "a", -1), "c");
  assert.equal(pickCycledTabId([tabs[0]], "a", 1), null);
});
