import "../../../../scripts/transformTestTypes.mjs";
import { stubLocalStorage } from "../../../../scripts/stubLocalStorage.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/localReadCache")) {
      return {
        url: "data:text/javascript,export const ACCOUNT_MARKER_KEY='dokod.readCache.account.v1'; export function getLocalReadCacheAccount(){return 'owner';} export function onLocalReadCacheCleared(){return () => {};}",
        shortCircuit: true,
      };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});
const { RouterConversationsService } = await import("./router-conversations-service.ts");
const { ASSISTANT_TABS_STORAGE_KEY_PREFIX } = await import("../../../shared/assistantBootPrefs.ts");
const {
  THREAD_DRAFTS_STORAGE_KEY_PREFIX,
  readStoredDraft,
  routerDraftKey,
  threadDraftKey,
  writeStoredDraftNow,
} = await import("../../../shared/chat/composerDraftPersistence.ts");
hooks.deregister();

const profile = { computerId: "host", agentKey: "codex", modelSourceId: "source", model: "model" };

const tabsKey = ASSISTANT_TABS_STORAGE_KEY_PREFIX + "owner";
const draftsKey = `${THREAD_DRAFTS_STORAGE_KEY_PREFIX}:owner`;

test("brings a sending tab back unsent when its draft is saved, and saves none of its text itself", t => {
  const storage = stubLocalStorage(t);
  const tabs = new RouterConversationsService("owner");
  const emptyId = tabs.createDraft(profile);
  tabs.updateDraft(emptyId, { pending: { inputId: "in-0", text: "starter prompt" } });
  const id = tabs.createDraft(profile);
  writeStoredDraftNow(routerDraftKey(id), "typed text", undefined, "owner");
  tabs.updateDraft(id, { pending: { inputId: "in-1", text: "starter prompt" } });
  assert.equal(tabs.store.drafts[id]?.pending?.inputId, "in-1", "the page keeps the send's ID while it is open");
  const savedTabs = JSON.parse(storage.getItem(tabsKey)!);
  assert.equal("text" in savedTabs, false, "dokod.assistant.tabs.v1 must not mirror text");
  assert.deepEqual(savedTabs.drafts, { [id]: { profile } }, "dokod.assistant.tabs.v1 stores only the tab profile");
  const savedDrafts = JSON.parse(storage.getItem(draftsKey)!);
  assert.deepEqual(Object.keys(savedDrafts), [routerDraftKey(id)]);
  assert.equal(savedDrafts[routerDraftKey(id)].text, "typed text");

  const reloaded = new RouterConversationsService("owner");
  assert.ok(reloaded.store.drafts[id], "local draft tab is recovered when dokod.thread.drafts.v1 has text");
  assert.equal(reloaded.store.drafts[id]?.pending, undefined);
  assert.deepEqual(reloaded.store.openTabOrder, [id], "a tab without saved text does not come back");
});

test("migrates legacy dokod.assistant.tabs.v1 text and draft text and cleans the legacy fields", t => {
  const storage = stubLocalStorage(t);
  storage.setItem(
    tabsKey,
    JSON.stringify({
      mainId: "rc-main",
      openTabOrder: ["rc-main", "draft-legacy"],
      activeTabId: "rc-main",
      text: { "rc-main": "legacy main text" },
      drafts: { "draft-legacy": { profile, text: "legacy draft text" } },
    }),
  );

  // Smooth one-time migration on read without touching storage yet.
  assert.equal(readStoredDraft(threadDraftKey("rc-main"), "owner").text, "legacy main text");
  assert.equal(readStoredDraft(routerDraftKey("draft-legacy"), "owner").text, "legacy draft text");

  const tabs = new RouterConversationsService("owner");
  assert.ok(tabs.store.drafts["draft-legacy"], "legacy draft tab recovers cleanly");

  const migrated = JSON.parse(storage.getItem(draftsKey)!);
  assert.equal(migrated[threadDraftKey("rc-main")]?.text, "legacy main text");
  assert.equal(migrated[routerDraftKey("draft-legacy")]?.text, "legacy draft text");

  // Later writes of the tabs and of a draft keep what was migrated.
  tabs.select("draft-legacy");
  writeStoredDraftNow(routerDraftKey("draft-legacy"), "updated draft text", undefined, "owner");
  const cleanedTabs = JSON.parse(storage.getItem(tabsKey)!);
  assert.equal("text" in cleanedTabs, false);
  assert.deepEqual(cleanedTabs.drafts["draft-legacy"], { profile });
  assert.equal(readStoredDraft(threadDraftKey("rc-main"), "owner").text, "legacy main text");
  assert.equal(readStoredDraft(routerDraftKey("draft-legacy"), "owner").text, "updated draft text");
});

test("keeps background failures separate from other unread activity until the tab is opened", t => {
  stubLocalStorage(t);
  const tabs = new RouterConversationsService("owner");
  tabs.reconcile([{ routerConversationId: "main" }, { routerConversationId: "side" }] as Parameters<typeof tabs.reconcile>[0], "main");
  tabs.select("main");

  tabs.markUnread("side", { key: "report:task:run" });
  tabs.markUnread("side", { key: "failed:seen", viewed: true, failure: "run" });
  assert.equal(tabs.store.unreadCounts.side, 1);
  assert.equal(tabs.store.unreadFailures.side, undefined);

  tabs.markUnread("side", { failure: "send" });
  assert.equal(tabs.store.unreadFailures.side, "send");
  assert.equal(tabs.store.unreadCounts.side, 2);

  tabs.markUnread("side", { key: "failed:run", failure: "run" });
  tabs.markUnread("side", { key: "failed:run", failure: "run" });
  assert.equal(tabs.store.unreadFailures.side, "run");
  assert.equal(tabs.store.unreadCounts.side, 3);

  tabs.select("side");
  assert.equal(tabs.store.unreadFailures.side, undefined);
  assert.equal(tabs.store.unreadCounts.side, undefined);
  tabs.markUnread("side", { failure: "send" });
  assert.equal(tabs.store.unreadFailures.side, undefined);
});
