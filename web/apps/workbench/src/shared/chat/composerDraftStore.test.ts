import "../../../scripts/transformTestTypes.mjs";
import { stubLocalStorage } from "../../../scripts/stubLocalStorage.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const clearedListeners = new Set<() => void>();
let activeAccountId = "acct-1";

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../i18n") {
      return {
        url: "data:text/javascript,export function t(key){return key;}",
        shortCircuit: true,
      };
    }
    if (specifier.endsWith("/localReadCache") || specifier === "../localReadCache") {
      return {
        url: "data:text/javascript," + encodeURIComponent(
          "export const ACCOUNT_MARKER_KEY='dokod.readCache.account.v1';" +
          "export function getLocalReadCacheAccount(){return globalThis.__testAccountId ?? 'acct-1';}" +
          "export function onLocalReadCacheCleared(fn){globalThis.__testClearedListeners.add(fn);return()=>globalThis.__testClearedListeners.delete(fn);}",
        ),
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

(globalThis as Record<string, unknown>).__testAccountId = activeAccountId;
(globalThis as Record<string, unknown>).__testClearedListeners = clearedListeners;

const { subscribe } = await import("valtio/vanilla");
const {
  BOOT_PREVIEW_DRAFT_KEY,
  ComposerDraftRegistry,
  ComposerDraftStore,
  ROUTER_SETUP_DRAFT_KEY,
  matterDraftKey,
  routerDraftKey,
  threadDraftKey,
} = await import("./composerDraftStore.ts");
const { workbenchDraftSlotConfig } = await import("./workbenchDraftSlotConfig.ts");
const {
  THREAD_DRAFTS_STORAGE_KEY_PREFIX,
  flushAllPendingDrafts,
  migrateLegacyAssistantTabsDrafts,
  readStoredDraft,
  writeStoredDraftNow,
} = await import("./composerDraftPersistence.ts");
hooks.deregister();

function withStorage(t: TestContext, accountId = "acct-1") {
  const storage = stubLocalStorage(t);
  activeAccountId = accountId;
  (globalThis as Record<string, unknown>).__testAccountId = accountId;
  t.after(() => {
    flushAllPendingDrafts();
    for (const fn of clearedListeners) fn();
  });
  return storage;
}

function withMockObjectUrls(t: TestContext) {
  const created: string[] = [];
  const revoked: string[] = [];
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  let seq = 0;
  URL.createObjectURL = () => {
    const url = `blob:test-${++seq}`;
    created.push(url);
    return url;
  };
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url);
  };
  t.after(() => {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  });
  return { created, revoked };
}

function makeFile(name: string, type = "text/plain", bytes = 16): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

function flushTasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("ComposerDraftRegistry & ComposerDraftStore", () => {
  it("supports all 5 DraftKeys and activates deferred pre-uploads when preuploadEnabled flips to true", async (t) => {
    withStorage(t);
    const urls = withMockObjectUrls(t);
    const lifetime = new AbortController();
    const uploaded: string[] = [];
    const registry = new ComposerDraftRegistry({
      accountId: "acct-1",
      uploadFile: async (file) => {
        uploaded.push(file.name);
        return `res:${file.name}`;
      },
      lifetimeSignal: lifetime.signal,
      resolveSlotConfig: workbenchDraftSlotConfig,
    });

    try {
      const keys = [
        BOOT_PREVIEW_DRAFT_KEY,
        ROUTER_SETUP_DRAFT_KEY,
        routerDraftKey("draft-1"),
        threadDraftKey("thread-1"),
        matterDraftKey("matter-1"),
      ] as const;

      // Enable preupload BEFORE the slot is lazily instantiated to verify preupload override persistence.
      registry.setPreuploadEnabled(ROUTER_SETUP_DRAFT_KEY, false);
      const setup = registry.get(ROUTER_SETUP_DRAFT_KEY);
      setup.addFiles([makeFile("spec.png", "image/png", 1024)]);
      assert.equal(setup.store.attachments[0]?.status, "pending");
      assert.equal(uploaded.length, 0);
      assert.equal(urls.created.length, 1);

      // Turning on preuploadEnabled auto-starts pending uploads.
      registry.setPreuploadEnabled(ROUTER_SETUP_DRAFT_KEY, true);
      await flushTasks();
      assert.deepEqual(uploaded, ["spec.png"]);
      assert.equal(setup.store.attachments[0]?.status, "ready");
      assert.equal(setup.store.attachments[0]?.reference?.resourceId, "res:spec.png");

      // Non-persisted keys never write to localStorage; persisted keys do.
      for (const key of keys) {
        registry.get(key).setText(`draft-${key}`, { persist: true });
      }
      flushAllPendingDrafts();
      assert.equal(readStoredDraft(BOOT_PREVIEW_DRAFT_KEY, "acct-1").text, "");
      assert.equal(readStoredDraft(ROUTER_SETUP_DRAFT_KEY, "acct-1").text, "");
      assert.equal(readStoredDraft(routerDraftKey("draft-1"), "acct-1").text, "draft-router-draft:draft-1");
      assert.equal(readStoredDraft(threadDraftKey("thread-1"), "acct-1").text, "draft-thread:thread-1");
      assert.equal(readStoredDraft(matterDraftKey("matter-1"), "acct-1").text, "draft-matter:matter-1");
    } finally {
      registry.dispose();
      lifetime.abort();
    }
  });

  it("promotes slots in O(1) zero-copy while preserving blob URLs, File refs, quotes, and in-flight upload tasks", async (t) => {
    withStorage(t);
    const urls = withMockObjectUrls(t);
    const lifetime = new AbortController();
    const uploadGate = Promise.withResolvers<string>();
    let uploadCalls = 0;
    let uploadAborted = false;

    const registry = new ComposerDraftRegistry({
      accountId: "acct-1",
      uploadFile: async (_file, signal) => {
        uploadCalls += 1;
        signal.addEventListener("abort", () => {
          uploadAborted = true;
        });
        return uploadGate.promise;
      },
      lifetimeSignal: lifetime.signal,
      resolveSlotConfig: workbenchDraftSlotConfig,
    });

    try {
      // Stage in boot-preview -> promote to router-setup -> enable preupload -> promote to router-draft -> promote to thread.
      const boot = registry.get(BOOT_PREVIEW_DRAFT_KEY);
      const imageFile = makeFile("hero.png", "image/png", 512);
      boot.setText("Boot note [q](mention://message-quote/q1)");
      boot.insertMessageQuote("q1", { text: "quoted snippet", scope: "excerpt" });
      boot.addFiles([imageFile]);
      const originalPreviewUrl = boot.store.attachments[0]?.previewUrl;
      assert.ok(originalPreviewUrl?.startsWith("blob:"));
      assert.equal(urls.created.length, 1);
      assert.equal(urls.revoked.length, 0);

      // 1) boot-preview -> router-setup (still no upload started)
      assert.equal(registry.promote(BOOT_PREVIEW_DRAFT_KEY, ROUTER_SETUP_DRAFT_KEY), true);
      assert.equal(boot.hasContent(), false);
      const setup = registry.get(ROUTER_SETUP_DRAFT_KEY);
      assert.equal(setup.store.attachments[0]?.previewUrl, originalPreviewUrl);
      assert.equal(setup.localFile(setup.store.attachments[0]!.id), imageFile);
      assert.equal(setup.store.draftMessageQuotes.q1?.text, "quoted snippet");
      assert.equal(uploadCalls, 0);

      // 2) Enable preupload on router-setup so upload is IN-FLIGHT
      registry.setPreuploadEnabled(ROUTER_SETUP_DRAFT_KEY, true);
      assert.equal(uploadCalls, 1);
      assert.equal(setup.store.attachments[0]?.status, "uploading");

      // 3) Promote router-setup -> router-draft:d1 -> thread:t1 while upload is in-flight
      assert.equal(
        registry.promote(ROUTER_SETUP_DRAFT_KEY, routerDraftKey("d1"), {
          mergeMode: "append",
          separator: "\n",
          disposeSource: false,
        }),
        true,
      );
      assert.equal(
        registry.promote(routerDraftKey("d1"), threadDraftKey("t1"), {
          mergeMode: "append",
          separator: "\n",
          disposeSource: true,
        }),
        true,
      );

      // Zero-copy invariants: no abort, no second upload, no blob URL revoke/recreate.
      assert.equal(uploadAborted, false);
      assert.equal(uploadCalls, 1);
      assert.equal(urls.created.length, 1);
      assert.equal(urls.revoked.length, 0);

      const target = registry.get(threadDraftKey("t1"));
      assert.equal(target.store.attachments[0]?.previewUrl, originalPreviewUrl);
      assert.equal(target.store.attachments[0]?.status, "uploading");
      assert.equal(target.localFile(target.store.attachments[0]!.id), imageFile);
      assert.equal(target.store.draftMessageQuotes.q1?.text, "quoted snippet");

      // Settling the original in-flight upload updates the promoted target slot directly.
      uploadGate.resolve("res-promoted-1");
      await flushTasks();
      assert.equal(target.store.attachments[0]?.status, "ready");
      assert.equal(target.store.attachments[0]?.reference?.resourceId, "res-promoted-1");
    } finally {
      registry.dispose();
      lifetime.abort();
    }
  });

  it("enforces extraBudgetEntries (website screenshot image quota) and resumes preupload once trimmed", async (t) => {
    withStorage(t);
    withMockObjectUrls(t);
    const lifetime = new AbortController();
    const uploaded: string[] = [];
    let websiteScreenshotBytes = 98 * 1024 * 1024; // 98 MiB website screenshots already attached

    const registry = new ComposerDraftRegistry({
      accountId: "acct-1",
      uploadFile: async (file) => {
        uploaded.push(file.name);
        return `res:${file.name}`;
      },
      lifetimeSignal: lifetime.signal,
      resolveSlotConfig: workbenchDraftSlotConfig,
    });

    try {
      const slot = registry.get(threadDraftKey("t-budget"), {
        preuploadEnabled: true,
        extraBudgetEntries: () =>
          websiteScreenshotBytes > 0 ? [{ type: "image", size: websiteScreenshotBytes }] : [],
      });

      // Adding a 3 MiB image pushes total image bytes to 101 MiB (> 100 MiB combined image budget) -> stays pending.
      slot.addFiles([makeFile("chart.png", "image/png", 3 * 1024 * 1024)]);
      assert.equal(slot.store.attachments[0]?.status, "pending");
      assert.ok(slot.budgetError().length > 0);
      assert.equal(uploaded.length, 0);

      // Removing the website screenshot drops total back under budget -> startPendingUploads begins upload.
      websiteScreenshotBytes = 0;
      slot.startPendingUploads();
      await flushTasks();
      assert.deepEqual(uploaded, ["chart.png"]);
      assert.equal(slot.store.attachments[0]?.status, "ready");
    } finally {
      registry.dispose();
      lifetime.abort();
    }
  });

  it("preserves capture/prependRestored rollback semantics, follow-up edits, deferred cancel guard, and draftRevision", async (t) => {
    withStorage(t);
    const urls = withMockObjectUrls(t);
    const lifetime = new AbortController();
    let uploadCalls = 0;
    const registry = new ComposerDraftRegistry({
      accountId: "acct-1",
      uploadFile: async (file) => {
        uploadCalls += 1;
        return `res:${file.name}:${uploadCalls}`;
      },
      lifetimeSignal: lifetime.signal,
    });

    try {
      const slot = registry.get(threadDraftKey("t-rollback"), { preuploadEnabled: true });
      const fileA = makeFile("a.png", "image/png", 128);
      slot.setText("First message", { persist: true });
      slot.addFiles([fileA]);
      await flushTasks();
      assert.equal(slot.store.attachments[0]?.reference?.resourceId, "res:a.png:1");

      const revBeforeCapture = slot.revision;
      const captured = slot.capture();
      assert.ok(slot.revision > revBeforeCapture);
      assert.equal(slot.store.text, "");
      assert.equal(slot.store.attachments.length, 0);
      assert.equal(urls.revoked.length, 0);

      // User types follow-up and adds another file while send is in flight.
      const fileB = makeFile("b.txt", "text/plain", 64);
      slot.setText("Follow-up thought", { persist: true });
      slot.addFiles([fileB], { preupload: false });
      const revBeforeRestore = slot.revision;

      // Send fails and rolls back captured draft in front of follow-up.
      slot.prependRestored({
        text: captured.text,
        attachments: captured.attachments,
        files: captured.files,
        uploads: captured.uploads,
        quotes: captured.draftMessageQuotes,
        canceled: true,
        deferPendingOnFailure: true,
        persist: true,
      });

      assert.ok(slot.revision > revBeforeRestore);
      assert.equal(slot.store.text, "First message\nFollow-up thought");
      assert.deepEqual(
        slot.store.attachments.map((item) => item.name),
        ["a.png", "b.txt"],
      );
      assert.equal(slot.store.attachments[0]?.reference?.resourceId, "res:a.png:1");
      assert.equal(uploadCalls, 1, "ready attachment is not re-uploaded on rollback");
      assert.equal(urls.revoked.length, 0);
    } finally {
      registry.dispose();
      lifetime.abort();
    }
  });

  it("migrates legacy dokod.assistant.tabs.v1 drafts once and cleans legacy fields while preserving tab prefs", (t) => {
    const storage = withStorage(t, "acct-mig");
    const legacyKey = "dokod.assistant.tabs.v1.acct-mig";
    const unifiedKey = `${THREAD_DRAFTS_STORAGE_KEY_PREFIX}:acct-mig`;
    const profile = {
      computerId: "comp-1",
      agentKey: "codex",
      modelSourceId: "src-1",
      model: "gpt-5",
    };

    storage.setItem(
      legacyKey,
      JSON.stringify({
        mainId: "rc-main",
        openTabOrder: ["rc-main", "draft-old"],
        activeTabId: "rc-main",
        unreadCounts: { "rc-main": 2 },
        text: { "rc-main": "legacy main draft" },
        drafts: {
          "draft-old": { profile, text: "legacy local draft" },
        },
      }),
    );

    migrateLegacyAssistantTabsDrafts("acct-mig");

    assert.equal(readStoredDraft(threadDraftKey("rc-main"), "acct-mig").text, "legacy main draft");
    assert.equal(readStoredDraft(routerDraftKey("draft-old"), "acct-mig").text, "legacy local draft");

    const cleanedTabs = JSON.parse(storage.getItem(legacyKey)!);
    assert.equal("text" in cleanedTabs, false);
    assert.deepEqual(cleanedTabs.drafts["draft-old"], { profile });
    assert.equal(cleanedTabs.mainId, "rc-main");
    assert.deepEqual(cleanedTabs.openTabOrder, ["rc-main", "draft-old"]);
    assert.deepEqual(cleanedTabs.unreadCounts, { "rc-main": 2 });

    // If legacy key held ONLY draft text and no tab prefs, writing removes the legacy key altogether.
    const orphanKey = "dokod.assistant.tabs.v1.acct-orphan";
    storage.setItem(orphanKey, JSON.stringify({ text: { "rc-1": "orphan draft" } }));
    assert.equal(readStoredDraft(threadDraftKey("rc-1"), "acct-orphan").text, "orphan draft");
    writeStoredDraftNow(threadDraftKey("rc-2"), "new draft", undefined, "acct-orphan");
    assert.equal(storage.getItem(orphanKey), null);
    assert.ok(storage.getItem(unifiedKey));
  });

  it("keeps a legacy side draft beside 40 Thread drafts through the first load and the next write", (t) => {
    const storage = withStorage(t, "acct-limit");
    const saved = Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [
        threadDraftKey(`rc-${i}`),
        { text: `draft ${i}`, updatedAt: 1_000 + i },
      ]),
    );
    storage.setItem(`${THREAD_DRAFTS_STORAGE_KEY_PREFIX}:acct-limit`, JSON.stringify(saved));
    storage.setItem(
      "dokod.assistant.tabs.v1.acct-limit",
      JSON.stringify({ text: { "rc-side": "legacy side draft" } }),
    );
    const savedTexts = () =>
      [...Object.keys(saved), threadDraftKey("rc-side")].map(key => readStoredDraft(key, "acct-limit").text);
    const allTexts = [...Object.values(saved).map(entry => entry.text), "legacy side draft"];

    migrateLegacyAssistantTabsDrafts("acct-limit");
    assert.deepEqual(savedTexts(), allTexts);

    const registry = new ComposerDraftRegistry({ accountId: "acct-limit", resolveSlotConfig: workbenchDraftSlotConfig });
    registry.get(threadDraftKey("rc-new")).setText("next draft", { persist: true });
    flushAllPendingDrafts();
    assert.deepEqual(savedTexts(), allTexts);
    assert.equal(readStoredDraft(threadDraftKey("rc-new"), "acct-limit").text, "next draft");
  });

  it("releases File refs, revokes blob URLs, and aborts uploads on clearSlot, disposeSlot, disposeSlotsByPrefix, and dispose", (t) => {
    withStorage(t);
    const urls = withMockObjectUrls(t);
    const lifetime = new AbortController();
    const abortedFiles: string[] = [];

    const registry = new ComposerDraftRegistry({
      accountId: "acct-1",
      uploadFile: (file, signal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            abortedFiles.push(file.name);
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
      lifetimeSignal: lifetime.signal,
      resolveSlotConfig: workbenchDraftSlotConfig,
    });

    const s1 = registry.get(routerDraftKey("d1"));
    const s2 = registry.get(routerDraftKey("d2"));
    const s3 = registry.get(threadDraftKey("t1"), { preuploadEnabled: true });

    s1.addFiles([makeFile("d1.png", "image/png", 64)]);
    s2.addFiles([makeFile("d2.png", "image/png", 64)]);
    s3.addFiles([makeFile("t1.png", "image/png", 64)]);
    const id1 = s1.store.attachments[0]!.id;
    const id2 = s2.store.attachments[0]!.id;
    const id3 = s3.store.attachments[0]!.id;
    assert.equal(urls.created.length, 3);

    // Archive / dispose single slot
    registry.disposeSlot(routerDraftKey("d1"), { clearPersisted: true });
    assert.equal(s1.localFile(id1), undefined);
    assert.equal(urls.revoked.length, 1);
    assert.deepEqual(abortedFiles, ["d1.png"]);

    // Dispose by prefix (e.g., reset / cleanup all router-draft slots)
    registry.disposeSlotsByPrefix("router-draft:", { clearPersisted: true });
    assert.equal(s2.localFile(id2), undefined);
    assert.equal(urls.revoked.length, 2);
    assert.deepEqual(abortedFiles, ["d1.png", "d2.png"]);

    // Account switch / scope teardown
    registry.dispose();
    assert.equal(s3.localFile(id3), undefined);
    assert.equal(urls.revoked.length, 3);
    assert.deepEqual(abortedFiles, ["d1.png", "d2.png", "t1.png"]);
    lifetime.abort();
  });

  it("increments revision before mutating store so synchronous Valtio subscribers never lag or see dangling increments", (t) => {
    withStorage(t);
    withMockObjectUrls(t);
    const lifetime = new AbortController();
    const slot = new ComposerDraftStore("opaque-slot", {
      lifetimeSignal: lifetime.signal,
      config: { persist: false },
    });

    let lastSeenRevision = slot.revision;
    let syncBumps = 0;
    const stop = subscribe(
      slot.store,
      () => {
        if (slot.revision !== lastSeenRevision) {
          lastSeenRevision = slot.revision;
          syncBumps += 1;
        }
      },
      true,
    );

    try {
      slot.setText("hello");
      assert.equal(syncBumps, 1);
      assert.equal(lastSeenRevision, slot.revision);

      slot.insertMessageQuote("q1", { text: "quoted", scope: "excerpt" });
      assert.equal(syncBumps, 2);
      assert.equal(lastSeenRevision, slot.revision);

      slot.addFiles([makeFile("pic.png", "image/png", 64)]);
      assert.equal(syncBumps, 3);
      assert.equal(lastSeenRevision, slot.revision);

      slot.addResourceAttachment({ name: "doc.pdf", resourceId: "res-1" });
      assert.equal(syncBumps, 4);
      assert.equal(lastSeenRevision, slot.revision);

      slot.addAttachmentReference({ type: "file", name: "ref.txt", attachmentId: "att-1" });
      assert.equal(syncBumps, 5);
      assert.equal(lastSeenRevision, slot.revision);

      slot.removeAttachment(slot.store.attachments[0]!.id);
      assert.equal(syncBumps, 6);
      assert.equal(lastSeenRevision, slot.revision);

      const captured = slot.capture();
      assert.equal(syncBumps, 7);
      assert.equal(lastSeenRevision, slot.revision);

      // Non-content error right after capture must NOT see a dangling revision bump.
      const huge = new File([new Uint8Array(1)], "huge.png", { type: "image/png" });
      Object.defineProperty(huge, "size", { value: 20 * 1024 * 1024 });
      slot.addFiles([huge]);
      assert.equal(syncBumps, 7);
      assert.equal(lastSeenRevision, slot.revision);
      slot.setError("some error");
      assert.equal(syncBumps, 7);
      assert.equal(lastSeenRevision, slot.revision);

      slot.prependRestored({
        text: captured.text,
        attachments: captured.attachments,
        files: captured.files,
        uploads: captured.uploads,
        quotes: captured.draftMessageQuotes,
      });
      assert.equal(syncBumps, 8);
      assert.equal(lastSeenRevision, slot.revision);

      slot.takeAttachments();
      assert.equal(syncBumps, 9);
      assert.equal(lastSeenRevision, slot.revision);

      slot.clear();
      assert.equal(syncBumps, 10);
      assert.equal(lastSeenRevision, slot.revision);
    } finally {
      stop();
      slot.dispose();
      lifetime.abort();
    }
  });

  it("treats DraftKey as an opaque string inside ComposerDraftStore and ComposerDraftRegistry without prefix branching", (t) => {
    withStorage(t);
    withMockObjectUrls(t);
    const lifetime = new AbortController();
    let uploadCalls = 0;

    // Without resolveSlotConfig, router-draft:* gets neutral defaults (preuploadEnabled=false, persist=false, no saved text).
    writeStoredDraftNow(routerDraftKey("d-opaque"), "persisted text", undefined, "acct-1");
    const registry = new ComposerDraftRegistry({
      accountId: "acct-1",
      uploadFile: async () => {
        uploadCalls += 1;
        return "res-1";
      },
      lifetimeSignal: lifetime.signal,
    });

    try {
      const slot = registry.get(routerDraftKey("d-opaque"));
      assert.equal(slot.store.text, "", "does not read saved text by key prefix");
      assert.equal(slot.preuploadEnabled, false, "does not auto-enable preupload by key prefix");
      slot.addFiles([makeFile("a.txt", "text/plain", 32)]);
      assert.equal(uploadCalls, 0);
      assert.equal(slot.store.attachments[0]?.status, "pending");
    } finally {
      registry.dispose();
      lifetime.abort();
    }
  });
});
