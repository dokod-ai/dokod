import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function formatLocaleNumber(n){return String(n);} export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toastErrors = []; export const toast = { error(m){toastErrors.push(m);}, success(){} };";
const LOCAL_CACHE_STUB_URL =
  "data:text/javascript,export async function readLocalReadCache(){return null;} export function writeLocalReadCache(){} export function getLocalReadCacheAccount(){return '';} export function getLocalReadCacheClearGeneration(){return 0;} export function isLocalReadCacheAccountCurrentForPersist(){return true;} export function onLocalReadCacheCleared(){return () => {};}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/localReadCache")) {
      return { url: LOCAL_CACHE_STUB_URL, shortCircuit: true };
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

const { ThreadService } = await import("./threadService.ts");
const { ThreadSettingsServiceImpl } = await import("../../threads/application/thread-settings-service.ts");
const { DokodClientError, DokodServerError } = await import("@dokod/sdk");
const { noticedPlanRefusal } = await import("../domain/conversationInputs.ts");
const { createDraftUploadTask } = await import("../../../shared/chat/composerDraftStore.ts");
const { threadDraftKey, writeStoredDraftNow } = await import("../../../shared/chat/composerDraftPersistence.ts");

function setup(startMove = true, uploadFile?: (file: File, signal: AbortSignal) => Promise<string>) {
  const thread = {
    id: "thread", status: "open", agentComputerId: "computer", workspaceComputerId: "old", agentKey: "codex",
    modelSourceId: "source", model: "model", reasoningEffort: "", readOnly: false,
  };
  const target = { agentComputerId: "computer", workspaceComputerId: "new", agentKey: "codex" } as const;
  const move = Promise.withResolvers<typeof thread>();
  const accepted: string[] = [];
  const retried: string[] = [];
  const service = new ThreadService({
    uploadFile,
    async retryQueuedInput(id: string) {
      retried.push(id);
      return { id, inputId: "queued", threadId: thread.id, state: "queued" };
    },
    async acceptInput(_: string, inputId: string) {
      accepted.push(inputId);
      return { inputId, threadId: thread.id, state: "queued" };
    },
  } as never, thread as never, "client", () => {}, () => {});
  const settings = new ThreadSettingsServiceImpl(thread.id, {
    getThread: async () => thread,
    moveExecution: () => move.promise,
  } as never);
  const release = service.configureComposerSettings(settings);
  const moving = startMove ? settings.moveExecution(target) : Promise.resolve({ ok: true });
  return { service, settings, release, moving, move, accepted, retried, thread, target };
}

describe("Thread delivery during MoveExecution", () => {
  for (const delayed of [false, true]) {
    it(`restores the draft and refuses admission on failed move (delayed pre-submit: ${delayed})`, async () => {
      const { service, settings, moving, move, accepted } = setup();
      const gate = Promise.withResolvers<void>();
      service.changeText("run on new workspace");
      const sending = service.send("auto", delayed ? { beforeSubmit: () => gate.promise } : undefined);
      assert.equal(service.store.switchingExecution, true);
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(accepted.length, 0);
      move.reject(new DokodServerError("busy", 200, "AGENT_BUSY"));
      assert.equal((await moving).ok, false);
      gate.resolve();
      await sending;
      assert.equal(accepted.length, 0);
      assert.equal(service.store.text, "run on new workspace");
      assert.equal(service.store.pendingInputs.length, 0);
      assert.equal(service.store.switchingExecution, false);
      assert.ok(service.store.commandError);
      settings.dispose();
      service.dispose();
    });
  }

  it("preserves a newer draft and rejects a waiting quick reply", async () => {
    const { service, settings, moving, move, accepted } = setup();
    service.changeText("original");
    const sending = service.send();
    let rejected = false;
    const quick = service.sendTextPreservingDraft("yes", "auto", { onRejected: () => { rejected = true; } });
    service.changeText("newer");
    await new Promise<void>(resolve => setImmediate(resolve));
    move.reject(new DokodServerError("unavailable", 200, "COMPUTER_UNAVAILABLE"));
    await Promise.all([moving, sending, quick]);
    assert.deepEqual(accepted, []);
    assert.equal(service.store.text, "newer");
    assert.equal(rejected, true);
    settings.dispose();
    service.dispose();
  });

  it("reports how a message sent from an inline HTML page ended and keeps the draft", async () => {
    const thread = { id: "task-page", title: "Task", status: "open", origin: "task" };
    const origins: unknown[] = [];
    let failure: Error | undefined;
    const service = new ThreadService({
      thread: async () => thread,
      snapshot: async () => ({ thread, changeCursor: "1", runs: [], interactions: [], messages: [], hasMore: false, nextHistoryCursor: "" }),
      changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
      queuedInputs: async () => ({ queuedInputs: [] }),
      async acceptInput(...args: unknown[]) {
        origins.push(args[8]);
        if (failure) throw failure;
        return { inputId: args[1], threadId: thread.id, state: "queued", version: "1", content: [] };
      },
    } as never, thread as never, "client", () => {}, () => {});
    try {
      service.changeText("half-written");
      const results: unknown[] = [];
      const send = (text: string) => service.sendTextPreservingDraft(text, "auto", {
        inputOrigin: "inline_html", onSettled: result => { results.push(result); },
      });
      const sending = send("会议安排：周四下午");
      const bubble = service.store.pendingInputs[0];
      assert.equal(bubble?.inputOrigin, "inline_html");
      assert.deepEqual(results, []);
      await sending;
      assert.deepEqual(results, [{ ok: true }]);

      failure = new DokodServerError("电脑不可用", 200, "COMPUTER_UNAVAILABLE");
      await send("会议安排：周五上午");
      assert.equal(results.length, 2);
      assert.deepEqual(results[1], { ok: false, reason: "failed", message: service.store.commandError });
      assert.ok(service.store.commandError);
      assert.deepEqual(origins, ["inline_html", "inline_html"]);
      assert.equal(service.store.text, "half-written");
    } finally {
      service.dispose();
    }
  });

  it("puts a rejected message back in front of what voice input wrote after it", async () => {
    const { service, settings, moving, move, accepted } = setup();
    service.changeText("said first");
    const sending = service.send();
    service.keepLastInputIfRejected();
    service.changeText("said next");
    await new Promise<void>(resolve => setImmediate(resolve));
    move.reject(new DokodServerError("unavailable", 200, "COMPUTER_UNAVAILABLE"));
    await Promise.all([moving, sending]);
    assert.deepEqual(accepted, []);
    assert.equal(service.store.text, "said first\nsaid next");
    assert.equal(service.store.pendingInputs.length, 0);
    settings.dispose();
    service.dispose();
  });

  it("blocks a rejected queue item's retry during the switch", async () => {
    const { service, settings, moving, move, retried } = setup();
    service.store.pendingInputs.push({
      id: "queued", status: "failed", text: "retry", attachments: [],
      queuedInput: { id: "queue-item", inputId: "queued", state: "queued", version: "1", errorClass: "AGENT_BUSY" },
    } as never);
    await service.retrySend("queued");
    assert.deepEqual(retried, []);
    move.reject(new DokodServerError("busy", 200, "AGENT_BUSY"));
    await moving;
    settings.dispose();
    service.dispose();
  });

  it("closing the drawer during ordinary send preparation keeps the input alive", async () => {
    const { service, settings, release, accepted } = setup(false);
    const gate = Promise.withResolvers<void>();
    service.changeText("continue after leaving");
    const sending = service.send("auto", { beforeSubmit: () => gate.promise });
    service.pauseLive(true);
    release();
    settings.dispose();
    gate.resolve();
    await sending;
    assert.equal(accepted.length, 1);
    assert.equal(service.store.text, "");
    service.dispose();
  });

  it("delivers exactly once after a successful move", async () => {
    const { service, settings, moving, move, accepted, thread, target } = setup();
    service.changeText("ready");
    let confirmations = 0;
    const sending = service.send("auto", { onConfirmed: () => { confirmations++; } });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(accepted, []);
    assert.equal(confirmations, 0);
    move.resolve({ ...thread, ...target });
    assert.equal((await moving).ok, true);
    await sending;
    assert.equal(accepted.length, 1);
    assert.equal(confirmations, 1);
    assert.equal(service.store.text, "");
    settings.dispose();
    service.dispose();
  });
});

for (const lateBinding of [true, false]) {
  it(`invalidates already queued sends on a newly bound settings failure (late binding: ${lateBinding})`, async () => {
    const { service, settings, release, thread, accepted, target } = setup(false);
    if (lateBinding) release();
    const hold = Promise.withResolvers<void>();
    service.changeText("do not send to old");
    const sending = service.send("auto", { beforeSubmit: () => hold.promise });
    let rejections = 0;
    const quick = service.sendTextPreservingDraft("yes", "auto", { onRejected() { rejections++; } });
    if (!lateBinding) release();
    settings.dispose();
    const next = new ThreadSettingsServiceImpl(thread.id, {
      getThread: async () => thread,
      moveExecution: async () => { throw new DokodServerError("busy", 200, "AGENT_BUSY"); },
    } as never);
    service.configureComposerSettings(next);
    assert.equal((await next.moveExecution(target)).ok, false);
    hold.resolve();
    await Promise.all([sending, quick]);
    assert.deepEqual(accepted, []);
    assert.equal(service.store.text, "do not send to old");
    assert.equal(rejections, 1);
    // The settings service rotates its abort signal after every failure.
    const second = service.send();
    const failed = next.moveExecution(target);
    await Promise.all([second, failed]);
    assert.deepEqual(accepted, []);
    assert.equal(service.store.text, "do not send to old");
    await service.send();
    assert.equal(accepted.length, 1);
    next.dispose();
    service.dispose();
  });
}

for (const stage of ["upload", "annotate"] as const) {
  it(`aborts ${stage} on move failure and restores the draft without waiting for the transport`, async () => {
    const signals: AbortSignal[] = [];
    const stall = (signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<never>(() => {});
    };
    const { service, settings, moving, move, accepted } = setup(true, (_, signal) => stall(signal));
    service.store.phase = "ready";
    service.changeText("review this");
    if (stage === "upload") {
      service.addFiles([new File(["attachment"], "document.txt")]);
    } else {
      service.configureWebsiteComments({
        annotate: async (_, _snapshot, _number, signal) => stall(signal),
        release() {},
      });
      assert.ok(service.saveWebsiteComment({
        id: "note", comment: "fix here", content: { type: "image", assetId: "capture" },
        source: { threadId: "thread", logicalUrl: "https://example.org", selection: { rect: { x: 0, y: 0, width: 1, height: 1 } } },
      } as never, new Blob(["png"], { type: "image/png" })));
    }
    const sending = service.send();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(signals.length, 1);
    move.reject(new DokodServerError("busy", 200, "AGENT_BUSY"));
    assert.equal((await moving).ok, false);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(signals[0].aborted, true);
    assert.equal(signals.length, 1);
    assert.equal(service.store.text, "review this");
    assert.equal(service.store.pendingInputs.length, 0);
    if (stage === "upload") assert.equal(service.store.attachments[0]?.name, "document.txt");
    else assert.equal(service.store.websiteComments[0]?.id, "note");
    await sending;
    assert.deepEqual(accepted, []);
    settings.dispose();
    service.dispose();
  });
}

it("keeps a confirmed move alive when the drawer closes during refresh", async () => {
  const { service, settings, release, accepted, target, thread } = setup(false);
  release();
  settings.dispose();
  const refreshing = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const active = new ThreadSettingsServiceImpl(thread.id, {
    getThread: async () => thread,
    moveExecution: async () => ({ ...thread, ...target }),
  } as never, { store: service.store, refresh: async () => { refreshing.resolve(); await finish.promise; } });
  const detach = service.configureComposerSettings(active);
  const moving = active.moveExecution(target);
  const signal = active.executionSignal;
  service.changeText("deliver after move");
  const sending = service.send();
  await refreshing.promise;
  active.dispose();
  detach();
  finish.resolve();
  assert.equal((await moving).ok, true);
  await sending;
  assert.equal(signal.aborted, false);
  assert.equal(accepted.length, 1);
  service.dispose();
});

it("closing before the move commits rejects preparation with a user-facing error", async () => {
  const { service, settings, release, move, moving, accepted } = setup();
  service.changeText("keep this");
  const gate = Promise.withResolvers<void>();
  const sending = service.send("auto", { beforeSubmit: () => gate.promise });
  await new Promise<void>(resolve => setImmediate(resolve));
  settings.dispose();
  release();
  gate.resolve();
  move.reject(new Error("connection closed"));
  await Promise.all([moving, sending]);
  assert.equal(service.store.commandError, "common.threadSettings.errorRequestFailed");
  assert.equal(service.store.text, "keep this");
  assert.deepEqual(accepted, []);
  service.dispose();
});

it("keeps a captured first input and the user's follow-up without restarting a canceled upload", async () => {
  const uploads: AbortSignal[] = [];
  const { service, settings, moving, move, accepted } = setup(true, (_, signal) => {
    uploads.push(signal);
    return new Promise<never>(() => {});
  });
  service.store.phase = "ready";
  const sending = service.sendCapturedDraft({ text: "first", files: [new File(["a"], "first.txt")] });
  service.changeText("follow-up");
  await new Promise<void>(resolve => setImmediate(resolve));
  move.reject(new DokodServerError("busy", 200, "AGENT_BUSY"));
  await Promise.all([moving, sending]);
  assert.deepEqual(accepted, []);
  assert.deepEqual(uploads.map(signal => signal.aborted), [true]);
  assert.equal(service.store.text, "first\n\nfollow-up");
  assert.equal(service.store.attachments[0]?.status, "pending");
  settings.dispose();
  service.dispose();
});

it("I1 Scene A: preserves ready attachment reference without re-uploading when a captured draft partially fails after user types a follow-up", async () => {
  const uploaded: string[] = [];
  let failB = true;
  const gateB = Promise.withResolvers<void>();
  const { service, settings, release, accepted } = setup(false, async (file) => {
    uploaded.push(file.name);
    if (file.name === "a.png") return "res-a";
    await gateB.promise;
    if (failB) throw new Error("b upload failed");
    return "res-b";
  });
  service.store.phase = "ready";
  const sending = service.sendCapturedDraft({
    text: "first",
    files: [
      new File(["img"], "a.png", { type: "image/png" }),
      new File(["doc"], "b.pdf", { type: "application/pdf" }),
    ],
  });
  // Wait for a.png to finish and b.pdf to start, then user types a follow-up sentence.
  await new Promise<void>(resolve => setImmediate(resolve));
  service.changeText("follow-up");
  gateB.resolve();
  await sending;

  // Must keep merged text, preserve a.png's ready reference, mark b.pdf failed, and NOT silently re-upload either file.
  assert.deepEqual(accepted, []);
  assert.deepEqual(uploaded, ["a.png", "b.pdf"]);
  assert.equal(service.store.text, "first\n\nfollow-up");
  assert.deepEqual(
    service.store.attachments.map((item) => ({
      name: item.name,
      status: item.status,
      resourceId: item.reference?.resourceId,
    })),
    [
      { name: "a.png", status: "ready", resourceId: "res-a" },
      { name: "b.pdf", status: "failed", resourceId: undefined },
    ],
  );

  // Explicit retry uploads ONLY b.pdf and submits both attachments with the merged text.
  failB = false;
  await service.send("auto");
  assert.deepEqual(uploaded, ["a.png", "b.pdf", "b.pdf"]);
  assert.equal(accepted.length, 1);
  release();
  settings.dispose();
  service.dispose();
});

it("I1 Scene B: does not silently re-upload a canceled captured draft attachment on subsequent Thread refresh", async () => {
  const uploads: Array<{ name: string; signal: AbortSignal }> = [];
  const thread = {
    id: "thread-cancel-refresh", status: "open", agentComputerId: "computer", workspaceComputerId: "old", agentKey: "codex",
    modelSourceId: "source", model: "model", reasoningEffort: "", readOnly: false,
  };
  const target = { agentComputerId: "computer", workspaceComputerId: "new", agentKey: "codex" } as const;
  const move = Promise.withResolvers<typeof thread>();
  const accepted: string[] = [];
  let allowFinish = false;
  const service = new ThreadService({
    uploadFile(file: File, signal: AbortSignal) {
      uploads.push({ name: file.name, signal });
      if (!allowFinish) return new Promise<string>(() => {});
      return Promise.resolve("res-after-explicit-send");
    },
    async getSnapshot() {
      return {
        thread,
        messages: [],
        runs: [],
        hasMore: false,
        cursor: "1",
        latestSeq: "1",
        version: "1",
        queuedInputs: [],
      };
    },
    async listQueuedInputs() {
      return { inputs: [], nextCursor: "" };
    },
    async acceptInput(_: string, inputId: string) {
      accepted.push(inputId);
      return { inputId, threadId: thread.id, state: "queued" };
    },
  } as never, thread as never, "client", () => {}, () => {});
  const settings = new ThreadSettingsServiceImpl(thread.id, {
    getThread: async () => thread,
    moveExecution: () => move.promise,
  } as never);
  const release = service.configureComposerSettings(settings);
  const moving = settings.moveExecution(target);
  service.store.phase = "ready";

  const sending = service.sendCapturedDraft({
    text: "cancel me",
    files: [new File(["data"], "cancel.pdf", { type: "application/pdf" })],
  });
  await new Promise<void>(resolve => setImmediate(resolve));
  move.reject(new DokodServerError("busy", 200, "AGENT_BUSY"));
  await Promise.all([moving, sending]);

  assert.equal(uploads.length, 1);
  assert.equal(uploads[0]?.signal.aborted, true);
  assert.equal(service.store.attachments[0]?.status, "pending");

  // Trigger a subsequent Thread refresh (which calls startPendingDraftUploads) -> MUST NOT re-upload!
  await service.refresh();
  assert.equal(uploads.length, 1);
  assert.equal(accepted.length, 0);
  assert.equal(service.store.attachments[0]?.status, "pending");

  // Explicit user send uploads the file and submits.
  allowFinish = true;
  release();
  await service.send("auto");
  assert.equal(uploads.length, 2);
  assert.equal(accepted.length, 1);
  settings.dispose();
  service.dispose();
});

describe("Dialogue send refused for the plan", () => {
  function refusedSetup(errorClass: string, origin = "router", answers?: string[]) {
    const thread = {
      id: "thread", status: "open", agentComputerId: "computer", workspaceComputerId: "computer", agentKey: "codex",
      modelSourceId: "source", model: "model", reasoningEffort: "", readOnly: false, origin,
    };
    const acceptInput = async (_: string, inputId: string) => {
      const state = answers?.shift() ?? "queued";
      return state === "queued"
        ? { inputId, threadId: "thread", state, version: "1", errorClass }
        : { inputId, threadId: "thread", state, version: "1", runId: "run-1" };
    };
    const service = new ThreadService({
      acceptInput,
      routerInputs: { acceptInput, async steer() {} },
      async cancelQueuedInput() {},
      async prewarmComposer() {},
    } as never, thread as never, "client", () => {}, () => {});
    service.configureRouterConversation("router-conversation");
    return service;
  }

  for (const [errorClass, refusal] of [["FAILURE_CLASS_COMPUTER_QUOTA", "time"], ["FAILURE_CLASS_PLAN_LIMIT", "limit"]] as const) {
    it(`shows ${refusal} as the composer notice instead of a toast and keeps the text`, async () => {
      const service = refusedSetup(errorClass);
      service.changeText("keep going");
      await service.send();
      assert.equal(service.store.planRefusal, refusal);
      assert.equal(service.store.commandError, "");
      assert.equal(service.store.text, "keep going");
      service.clearPlanRefusal();
      assert.equal(service.store.planRefusal, "");
      service.dispose();
    });
  }

  for (const [errorClass, before, after] of [["FAILURE_CLASS_COMPUTER_QUOTA", "time", ""], ["FAILURE_CLASS_PLAN_LIMIT", "limit", "limit"]] as const) {
    it(`${after ? "keeps" : "ends"} the ${before} notice when retyping prewarms the computer`, async (t) => {
      const service = refusedSetup(errorClass);
      try {
        service.changeText("keep going");
        await service.send();
        assert.equal(service.store.planRefusal, before);
        t.mock.timers.enable({ apis: ["setTimeout"] });
        service.changeText("", true);
        service.changeText("try again", true);
        t.mock.timers.tick(350);
        await new Promise<void>(resolve => setImmediate(resolve));
        assert.equal(service.store.planRefusal, after);
      } finally {
        service.dispose();
      }
    });
  }

  for (const origin of ["router", "task"]) {
    it(`returns a message refused before it was saved to the ${origin} composer, ahead of newer text`, async () => {
      const { refusedSendStore } = await import("../../../shared/planUpgrade.ts");
      const service = refusedSetup("", origin);
      let refuse = () => {};
      const port = (service as unknown as { port: { acceptInput: unknown; routerInputs: { acceptInput: unknown } } }).port;
      port.acceptInput = port.routerInputs.acceptInput = () => new Promise((_, reject) => {
        refuse = () => reject(new DokodServerError("used up", 200, "COMPUTER_QUOTA_EXHAUSTED"));
      });
      const before = refusedSendStore.nonce;
      service.changeText("hi");
      const sending = service.send("auto");
      await new Promise(resolve => setTimeout(resolve));
      service.changeText("and this");
      refuse();
      await sending;
      assert.equal(service.store.text, "hi\nand this");
      assert.equal(service.store.pendingInputs.length, 0);
      assert.equal(service.store.planRefusal, "time");
      assert.equal(service.store.commandError, "");
      assert.equal(refusedSendStore.nonce, before + 1);
      service.dispose();
    });
  }

  it("asks for the way past used-up time when a send is refused, not when a queue read shows an old refusal", async () => {
    const { refusedSendStore } = await import("../../../shared/planUpgrade.ts");
    const before = refusedSendStore.nonce;
    const service = refusedSetup("FAILURE_CLASS_COMPUTER_QUOTA");
    const old = {
      inputId: "old", threadId: "thread", state: "queued", version: "1", errorClass: "FAILURE_CLASS_COMPUTER_QUOTA",
      prompt: "earlier", content: [{ type: "text", text: "earlier" }], acceptedOrder: "1", acceptedAtUnixMs: "1",
    };
    (service as unknown as { acceptQueuedInput(input: unknown): void }).acceptQueuedInput(old);
    assert.equal(service.store.planRefusal, "time");
    assert.equal(refusedSendStore.nonce, before);
    service.changeText("keep going");
    await service.send();
    assert.equal(refusedSendStore.nonce, before + 1);
    service.dispose();
  });

  it("asks again when the retry of a refused message is refused", async () => {
    const { refusedSendStore } = await import("../../../shared/planUpgrade.ts");
    const old = {
      inputId: "old", threadId: "thread", state: "queued", version: "1", errorClass: "FAILURE_CLASS_COMPUTER_QUOTA",
      prompt: "earlier", content: [{ type: "text", text: "earlier" }], acceptedOrder: "1", acceptedAtUnixMs: "1",
    };
    const service = refusedSetup("FAILURE_CLASS_COMPUTER_QUOTA");
    const internals = service as unknown as { acceptQueuedInput(input: unknown): void; port: Record<string, unknown> };
    internals.port.retryQueuedInput = async () => ({ ...old, version: "2" });
    internals.acceptQueuedInput(old);
    const before = refusedSendStore.nonce;
    await service.retrySend("old");
    assert.equal(refusedSendStore.nonce, before + 1);
    service.dispose();
  });

  it("returns a refused message ahead of what the user typed while it was on its way", async () => {
    const service = refusedSetup("FAILURE_CLASS_COMPUTER_QUOTA");
    service.changeText("sent first");
    const sending = service.send();
    service.changeText("typed next");
    await sending;
    assert.equal(service.store.text, "sent first\ntyped next");
    assert.equal(service.store.pendingInputs.length, 0);
    service.dispose();
  });

  it("ends the notice once a send goes through", async () => {
    const service = refusedSetup("FAILURE_CLASS_COMPUTER_QUOTA", "router", ["queued", "admitted"]);
    service.changeText("keep going");
    await service.send();
    assert.equal(service.store.planRefusal, "time");
    service.changeText("keep going");
    await service.send();
    assert.equal(service.store.planRefusal, "");
    service.dispose();
  });

  it("does not bring back a withdrawn message from a queue read that started before the withdrawal", async () => {
    const thread = {
      id: "thread", status: "open", agentComputerId: "computer", workspaceComputerId: "computer", agentKey: "codex",
      modelSourceId: "source", model: "model", reasoningEffort: "", version: "1", origin: "router",
    };
    const refused = (inputId: string) => ({
      inputId, threadId: "thread", state: "queued", version: "2", errorClass: "FAILURE_CLASS_COMPUTER_QUOTA",
      prompt: "keep going", content: [{ type: "text", text: "keep going" }], acceptedOrder: "1", acceptedAtUnixMs: "1",
    });
    const stale = Promise.withResolvers<void>();
    let sent = "";
    const service = new ThreadService({
      routerInputs: { acceptInput: async (_: string, inputId: string) => refused(sent = inputId), async steer() {} },
      async cancelQueuedInput() {},
      thread: async () => thread,
      snapshot: async () => ({ thread, changeCursor: "1", runs: [], interactions: [], messages: [], hasMore: false }),
      queuedInputs: async () => { await stale.promise; return { queuedInputs: [refused(sent)] }; },
      changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
    } as never, thread as never, "client", () => {}, () => {});
    service.configureRouterConversation("router-conversation");
    try {
      service.changeText("keep going");
      await service.send();
      const read = service.refresh();
      await new Promise<void>(resolve => setImmediate(resolve));
      stale.resolve();
      await read;
      assert.equal(service.store.planRefusal, "time");
      assert.equal(service.store.text, "keep going");
      assert.deepEqual(service.store.pendingInputs, []);
    } finally {
      service.dispose();
    }
  });

  it("withdraws the refused message a conversation was created with, even once a queue read shows it", async () => {
    const { refusedSendStore } = await import("../../../shared/planUpgrade.ts");
    const thread = {
      id: "thread", status: "open", agentComputerId: "computer", workspaceComputerId: "computer", agentKey: "codex",
      modelSourceId: "source", model: "model", reasoningEffort: "", version: "1", origin: "router",
    };
    const first = {
      inputId: "first", threadId: "thread", state: "queued", version: "2", errorClass: "FAILURE_CLASS_COMPUTER_QUOTA",
      prompt: "hi", content: [{ type: "text", text: "hi" }], acceptedOrder: "1", acceptedAtUnixMs: "1",
    };
    const canceled: unknown[] = [];
    const service = new ThreadService({
      async cancelQueuedInput(id: string, version: string) { canceled.push([id, version]); },
      thread: async () => thread,
      snapshot: async () => ({ thread, changeCursor: "1", runs: [], interactions: [], messages: [], hasMore: false }),
      queuedInputs: async () => ({ queuedInputs: [first] }),
      changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
    } as never, thread as never, "client", () => {}, () => {});
    try {
      await service.refresh();
      assert.equal(service.store.queuedInputs.length, 1);
      const before = refusedSendStore.nonce;
      service.rejectCreatingInput(first as never);
      assert.deepEqual(canceled, [["first", "2"]]);
      assert.equal(service.store.planRefusal, "time");
      assert.equal(refusedSendStore.nonce, before + 1);
      assert.deepEqual([service.store.pendingInputs, service.store.queuedInputs], [[], []]);
      await service.refresh();
      assert.deepEqual([service.store.pendingInputs, service.store.queuedInputs], [[], []]);
    } finally {
      service.dispose();
    }
  });

  it("keeps the toast for other failures and shows a full conversation the same notice", async () => {
    const other = refusedSetup("FAILURE_CLASS_COMPUTER_UNAVAILABLE");
    other.changeText("keep going");
    await other.send();
    assert.equal(other.store.planRefusal, "");
    assert.equal(other.store.commandError, "common.chat.failures.computerUnavailable");
    other.dispose();
    const full = refusedSetup("FAILURE_CLASS_COMPUTER_QUOTA", "task");
    full.changeText("keep going");
    await full.send();
    assert.equal(noticedPlanRefusal(full.store), "time");
    assert.equal(full.store.commandError, "");
    full.dispose();
  });
});

describe("Message returned by a Run the computer never got", () => {
  const thread = {
    id: "thread", status: "open", agentComputerId: "computer", workspaceComputerId: "computer", agentKey: "codex",
    modelSourceId: "source", model: "model", reasoningEffort: "", version: "1",
  };
  const failure = { errorClass: "FAILURE_CLASS_COMPUTER_UNAVAILABLE" };
  const queued = (version = "3") => ({
    inputId: "first", threadId: "thread", state: "queued", version, prompt: "do it", acceptedOrder: "1", acceptedAtUnixMs: "1",
    content: [{ type: "text", text: "do it" }, { type: "file", attachmentId: "file-1", name: "notes.txt" }], ...failure,
  });
  const failedRun = { run: { id: "run-1", threadId: "thread", order: "1", state: "failed", ...failure }, interactions: [], guidance: [] };
  const message = {
    id: "first", threadId: "thread", runId: "run-1", commandId: "run-1", ordinal: "1", version: "1", role: "user", kind: "text",
    status: "failed", input: { inputId: "first", text: "do it", content: [{ type: "text", text: "do it" }] },
    occurredAtUnixMs: "1", createdAtUnixMs: "1",
  };

  function returnedSetup(answer: unknown = { ...queued("4"), state: "admitted", runId: "run-2", errorClass: undefined }) {
    const server = { queue: [queued()], run: failedRun as unknown, changes: [] as unknown[], sent: [] as unknown[] };
    const command = (name: string, reply: unknown) => async (id: string, version: string) => {
      server.sent.push([name, id, version]);
      server.queue = (reply as { state: string }).state === "queued" ? [reply as never] : [];
      return reply;
    };
    const service = new ThreadService({
      thread: async () => thread,
      snapshot: async () => ({ thread, changeCursor: "1", runs: [server.run], interactions: [], messages: [message], hasMore: false }),
      queuedInputs: async () => ({ queuedInputs: server.queue }),
      changes: async () => {
        const changes = server.changes.splice(0);
        // A queue read that started before the Run failed does not have its message yet.
        if (changes.length) server.queue = [queued()];
        return { changes, afterCursor: "1", throughCursor: changes.length ? "2" : "1", hasMore: false };
      },
      retryQueuedInput: command("retry", answer),
      cancelQueuedInput: command("cancel", { ...queued("4"), state: "canceled" }),
    } as never, thread as never, "client", () => {}, () => {});
    return { service, server };
  }

  it("shows in the timeline with its failed Run, not in the queue", async () => {
    const { service } = returnedSetup();
    await service.refresh();
    assert.equal(service.store.returnedInput?.runId, "run-1");
    assert.deepEqual([service.store.messages.length, service.store.queuedInputs.length, service.store.pendingInputs.length], [1, 0, 0]);
    assert.equal(service.store.commandError, "");
    service.dispose();
  });

  it("runs the same message again", async () => {
    const { service, server } = returnedSetup();
    await service.refresh();
    await service.retrySend("first");
    assert.deepEqual(server.sent, [["retry", "first", "3"]]);
    assert.equal(service.store.returnedInput, null);
    service.dispose();
  });

  it("says why a retry was refused and can be tried again", async () => {
    const { service } = returnedSetup(queued("4"));
    await service.refresh();
    await service.retrySend("first");
    assert.equal(service.store.commandError, "common.chat.failures.computerUnavailable");
    assert.equal(service.store.returnedInput?.queuedInput.version, "4");
    service.dispose();
  });

  it("leaves the queue for the composer with its text and files when edited", async () => {
    const { service, server } = returnedSetup();
    await service.refresh();
    await service.editQueuedInput("first");
    assert.deepEqual(server.sent, [["cancel", "first", "3"]]);
    assert.equal(service.store.text, "do it");
    assert.deepEqual(service.store.attachments.map(item => item.reference?.attachmentId), ["file-1"]);
    assert.equal(service.store.returnedInput, null);
    service.dispose();
  });

  it("is found when its Run fails while the Thread is open", async () => {
    const { service, server } = returnedSetup();
    server.queue = [];
    server.run = { ...failedRun, run: { ...failedRun.run, state: "pending", errorClass: undefined } };
    await service.refresh();
    assert.equal(service.store.returnedInput, null);
    server.changes = [{ cursor: "2", threadId: "thread", kind: "run", run: failedRun }];
    await service.refresh();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(service.store.returnedInput?.runId, "run-1");
    service.dispose();
  });
});

describe("Thread whose computer was deleted", () => {
  function deletedComputerSetup(acceptInput: (inputId: string) => Promise<unknown>) {
    const thread = {
      id: "thread", status: "open", agentComputerId: "computer", workspaceComputerId: "computer", agentKey: "codex",
      modelSourceId: "source", model: "model", reasoningEffort: "", readOnly: false,
    };
    const canceled: string[] = [];
    const service = new ThreadService({
      acceptInput: (_: string, inputId: string) => acceptInput(inputId),
      async cancelQueuedInput(id: string) {
        canceled.push(id);
      },
    } as never, thread as never, "client", () => {}, () => {});
    return { service, canceled };
  }

  it("turns a start blocked by the deleted computer into the read-only computer-deleted Thread", async () => {
    const { service } = deletedComputerSetup(async inputId => ({
      inputId, threadId: "thread", state: "queued", version: "1",
      errorClass: "FAILURE_CLASS_COMPUTER_DELETED", errorCode: "COMPUTER_DELETED",
    }));
    service.changeText("keep going");
    let confirmed = false;
    await service.send("auto", { onConfirmed: () => { confirmed = true; } });
    assert.equal(confirmed, false);
    assert.equal(service.store.thread.readOnlyReason, "computer_deleted");
    assert.equal(service.store.commandError, "common.chat.failures.computerDeleted");
    service.dispose();
  });

  it("turns a Run that failed because its computer was deleted into the read-only computer-deleted Thread", async () => {
    const thread = {
      id: "thread", status: "open", agentComputerId: "computer", workspaceComputerId: "computer", agentKey: "codex",
      modelSourceId: "source", model: "model", reasoningEffort: "", version: "1",
    };
    const page = {
      thread,
      changeCursor: "1",
      runs: [{
        run: { id: "run-1", threadId: "thread", order: "1", state: "failed", errorClass: "FAILURE_CLASS_COMPUTER_DELETED" },
        interactions: [], guidance: [],
      }],
      interactions: [], messages: [], hasMore: false,
    };
    const service = new ThreadService({
      thread: async () => thread,
      snapshot: async () => page,
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
    } as never, thread as never, "client", () => {}, () => {});
    try {
      await service.refresh();
      assert.equal(service.store.thread.readOnlyReason, "computer_deleted");
    } finally {
      service.dispose();
    }
  });

  it("reads a block by its class alone: another class keeps the Thread open, whatever the detail says", async () => {
    const { service } = deletedComputerSetup(async inputId => ({
      inputId, threadId: "thread", state: "queued", version: "1",
      errorClass: "FAILURE_CLASS_COMPUTER_UNAVAILABLE", errorCode: "COMPUTER_DELETED",
    }));
    service.changeText("keep going");
    await service.send();
    assert.equal(service.store.thread.readOnlyReason ?? "", "");
    assert.equal(service.store.commandError, "common.chat.failures.computerUnavailable");
    service.dispose();
  });

  it("turns a send refused with COMPUTER_DELETED into the read-only computer-deleted Thread", async () => {
    const { service } = deletedComputerSetup(async () => {
      throw new DokodServerError("deleted", 200, "COMPUTER_DELETED");
    });
    service.changeText("keep going");
    await service.send();
    assert.equal(service.store.thread.readOnlyReason, "computer_deleted");
    assert.equal(service.store.commandError, "common.requestErrors.computerDeleted");
    service.dispose();
  });

  it("keeps a Router Thread writable when a historical Run or send hits computer-deleted", async () => {
    const routerThread = {
      id: "router-thread", origin: "router", status: "open",
      agentComputerId: "deleted-computer", workspaceComputerId: "deleted-computer", agentKey: "codex",
      modelSourceId: "source", model: "model", reasoningEffort: "", version: "1",
    };
    const page = {
      thread: routerThread,
      changeCursor: "1",
      runs: [{
        run: { id: "run-1", threadId: "router-thread", order: "1", state: "failed", errorClass: "FAILURE_CLASS_COMPUTER_DELETED" },
        interactions: [], guidance: [],
      }],
      interactions: [], messages: [], hasMore: false,
    };
    const service = new ThreadService({
      thread: async () => routerThread,
      snapshot: async () => page,
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
      acceptInput: async () => {
        throw new DokodServerError("deleted", 200, "COMPUTER_DELETED");
      },
    } as never, routerThread as never, "client", () => {}, () => {});
    try {
      await service.refresh();
      assert.equal(service.store.thread.readOnlyReason ?? "", "");
      service.changeText("continue on rebound computer");
      await service.send();
      assert.equal(service.store.thread.readOnlyReason ?? "", "");
    } finally {
      service.dispose();
    }
  });

  it("direct settings.dispose() does not abort in-flight save or moveExecution HTTP write signals", async () => {
    const thread = { id: "t-w", status: "open", agentComputerId: "c1", workspaceComputerId: "old", agentKey: "codex", modelSourceId: "s", model: "old", reasoningEffort: "", readOnly: false };
    const saveGate = Promise.withResolvers<typeof thread>();
    const moveGate = Promise.withResolvers<typeof thread>();
    const signals: AbortSignal[] = [];
    const api = {
      getThread: async () => thread, listSources: async () => [], listModels: async () => [],
      save: (_id: string, _v: unknown, s: AbortSignal) => { signals.push(s); return saveGate.promise; },
      moveExecution: (_id: string, _t: unknown, s: AbortSignal) => { signals.push(s); return moveGate.promise; },
    } as never;

    const s1 = new ThreadSettingsServiceImpl(thread.id, api);
    await s1.load();
    const p1 = s1.applyOptimistic({ model: "new" });
    s1.dispose();
    assert.equal(signals[0]?.aborted, false);
    saveGate.resolve({ ...thread, model: "new" });
    await p1;

    const s2 = new ThreadSettingsServiceImpl(thread.id, api);
    await s2.load();
    const p2 = s2.moveExecution({ agentComputerId: "c1", workspaceComputerId: "new", agentKey: "codex" });
    await new Promise<void>(r => setImmediate(r));
    s2.dispose();
    assert.equal(signals[1]?.aborted, false);
    moveGate.resolve({ ...thread, workspaceComputerId: "new" });
    assert.equal((await p2).ok, false);
  });
});

describe("ThreadService failed attachment uploads", () => {
  it("keeps a failed upload separate from a newer draft until the user edits it", async (t) => {
    const upload = Promise.withResolvers<string>();
    const { service, settings, move, target } = setup(false, () => upload.promise);
    t.after(() => service.dispose());
    service.store.phase = "ready";
    service.changeText("first");
    service.addFiles([new File(["a"], "a.txt")]);
    const send = service.send("auto");
    service.changeText("next");
    await new Promise(resolve => setImmediate(resolve));
    upload.reject(new DokodServerError("storage busy", 200, "UPLOAD_STORAGE_UNAVAILABLE"));
    await send;
    assert.equal(service.store.text, "next");
    assert.equal(service.store.attachments.length, 0);
    const [failed] = service.store.queuedInputs;
    assert.equal(failed?.text, "first");
    assert.ok(failed?.failureDetail && failed.canEdit && failed.canCancel && !failed.canRetry);
    const switching = settings.moveExecution(target);
    move.reject(new DokodServerError("busy", 200, "AGENT_BUSY"));
    assert.equal((await switching).ok, false);
    service.changeText("");
    await service.editQueuedInput(failed.id);
    assert.equal(service.store.text, "first");
    assert.equal(service.store.queuedInputs.length, 0);
    assert.deepEqual(service.store.attachments.map(a => [a.name, a.status, a.recovery]), [["a.txt", "failed", "reupload"]]);
  });

  it("uploads one failed file again, or puts a newly picked one in its place, keeping text and other files", async (t) => {
    const uploaded: string[] = [];
    const failures = new Set(["b.txt"]);
    const { service } = setup(false, async (file) => {
      uploaded.push(file.name);
      if (failures.has(file.name)) throw new DokodClientError("Transfer failed", 0, "UPLOAD_TRANSFER_FAILED");
      return `res-${file.name}`;
    });
    t.after(() => service.dispose());
    const settle = () => new Promise<void>(resolve => setTimeout(resolve, 10));
    const shown = () => service.store.attachments.map(item => [item.name, item.status, item.recovery]);
    service.store.phase = "ready";
    service.changeText("draft");
    service.addFiles([new File(["a"], "a.txt"), new File(["b"], "b.txt")]);
    await settle();
    assert.deepEqual(shown(), [["a.txt", "ready", undefined], ["b.txt", "failed", "reupload"]]);

    service.reuploadAttachment(service.store.attachments[1]!.id);
    await settle();
    assert.deepEqual(uploaded, ["a.txt", "b.txt", "b.txt"]);
    assert.equal(service.store.attachments[1]!.status, "failed");

    service.replaceAttachment(service.store.attachments[1]!.id, new File(["c"], "c.txt"));
    await settle();
    assert.deepEqual(shown(), [["a.txt", "ready", undefined], ["c.txt", "ready", undefined]]);
    assert.equal(service.store.text, "draft");
  });

  it("offers every file that failed during one send again", async (t) => {
    const reject = new Map<string, (error: Error) => void>();
    const { service } = setup(false, (file) => new Promise((_, fail) => reject.set(file.name, fail)));
    t.after(() => service.dispose());
    const settle = () => new Promise<void>(resolve => setTimeout(resolve, 10));
    service.store.phase = "ready";
    const gone = new File(["c"], "c.txt");
    Object.defineProperty(gone, "slice", { value: () => ({ arrayBuffer: async () => { throw new Error("gone"); } }) });
    service.addFiles([new File(["a"], "a.txt"), new File(["b"], "b.txt"), gone]);
    await settle();
    void service.send();
    await settle();
    for (const name of ["c.txt", "b.txt", "a.txt"]) {
      reject.get(name)!(new DokodClientError("Transfer failed", 0, "UPLOAD_TRANSFER_FAILED"));
      await settle();
    }
    assert.deepEqual(service.store.attachments.map(item => [item.name, item.status, item.recovery]),
      [["a.txt", "failed", "reupload"], ["b.txt", "failed", "reupload"], ["c.txt", "failed", "reselect"]]);
  });

  it("advances composerDraftRevision immediately on first edit after opening a persisted draft", (t) => {
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const data = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => { data.set(k, v); },
        removeItem: (k: string) => { data.delete(k); },
      },
    });
    t.after(() => {
      if (prevStorage) Object.defineProperty(globalThis, "localStorage", prevStorage);
      else Reflect.deleteProperty(globalThis, "localStorage");
    });

    const thread = {
      id: "thread-persisted-rev", status: "open", agentComputerId: "computer", workspaceComputerId: "computer", agentKey: "codex",
      modelSourceId: "source", model: "model", reasoningEffort: "", readOnly: false,
    };
    writeStoredDraftNow(threadDraftKey(thread.id), "saved draft", undefined, "acct-rev");

    const service = new ThreadService({
      async acceptInput() { return { inputId: "in-1", threadId: thread.id, state: "queued" }; },
    } as never, thread as never, "client", () => {}, () => {}, () => false, "acct-rev");
    t.after(() => service.dispose());

    assert.equal(service.store.text, "saved draft");
    const revBeforeEdit = service.composerDraftRevision;
    service.changeText("saved draft edited", true);
    assert.equal(service.composerDraftRevision, revBeforeEdit + 1);
  });

  it("does not break canRestoreDraft rollback when a non-content error (oversized file) occurs after send()", async (t) => {
    const gate = Promise.withResolvers<never>();
    const thread = {
      id: "thread-restore-noncontent", status: "open", agentComputerId: "computer", workspaceComputerId: "computer", agentKey: "codex",
      modelSourceId: "source", model: "model", reasoningEffort: "", readOnly: false,
    };
    const service = new ThreadService({
      acceptInput: () => gate.promise,
    } as never, thread as never, "client", () => {}, () => {});
    t.after(() => service.dispose());

    service.changeText("original draft");
    const sending = service.send("auto");
    await new Promise<void>(resolve => setImmediate(resolve));
    const revAfterSend = service.composerDraftRevision;

    // Triggering a non-content rejection (oversized file) sets store.error without adding any attachment.
    const huge = new File([new Uint8Array(1)], "huge.png", { type: "image/png" });
    Object.defineProperty(huge, "size", { value: 20 * 1024 * 1024 });
    service.addFiles([huge]);
    assert.equal(service.store.attachments.length, 0);
    assert.equal(service.composerDraftRevision, revAfterSend);

    // When send fails with a definite server refusal, canRestoreDraft must still roll back the draft.
    gate.reject(new DokodServerError("bad request", 200, "INVALID_ARGUMENT"));
    await sending;
    assert.equal(service.store.text, "original draft");
  });

  it("preserves captured blob URLs and in-flight uploads without mutating draft.captured when sendCapturedDraft hits ROUTER_ARCHIVED with onArchived", async (t) => {
    const revoked: string[] = [];
    const origRevoke = URL.revokeObjectURL;
    URL.revokeObjectURL = (url: string) => { revoked.push(url); };
    t.after(() => { URL.revokeObjectURL = origRevoke; });

    const thread = {
      id: "router-thread-arch", status: "open", origin: "router",
      agentComputerId: "computer", workspaceComputerId: "computer", agentKey: "codex",
      modelSourceId: "source", model: "model", reasoningEffort: "", readOnly: false,
    };
    let archivedCalls = 0;
    const service = new ThreadService({
      routerInputs: {
        acceptInput: async () => { throw new DokodServerError("archived", 200, "ROUTER_ARCHIVED"); },
      },
      async getSnapshot() {
        return {
          thread: { ...thread, status: "closed", readOnly: true, readOnlyReason: "archived_router" },
          messages: [], runs: [], hasMore: false, cursor: "1", latestSeq: "1", version: "2", queuedInputs: [],
        };
      },
    } as never, thread as never, "client", () => {}, () => {});
    service.configureRouterConversation("rc-arch");
    t.after(() => service.dispose());

    const uploadLifetime = new AbortController();
    t.after(() => uploadLifetime.abort());
    const uploadGate = Promise.withResolvers<string>();
    const pendingTask = createDraftUploadTask(
      async () => uploadGate.promise,
      new File(["img"], "live.png", { type: "image/png" }),
      uploadLifetime.signal,
    );
    const imgFile = new File(["img"], "hero.png", { type: "image/png" });
    const capturedAttachment = {
      id: "att-ready",
      name: "hero.png",
      type: "image" as const,
      mimeType: "image/png",
      sizeBytes: 3,
      status: "ready" as const,
      previewUrl: "blob:captured-hero",
      reference: { resourceId: "res-hero" },
    };
    const captured = {
      text: "hello router",
      attachments: [capturedAttachment],
      files: new Map<string, File>([["att-ready", imgFile]]),
      uploads: new Map([["att-live", pendingTask]]),
      draftMessageQuotes: {},
    };

    await service.sendCapturedDraft(
      { text: captured.text, files: [imgFile], captured },
      {
        onArchived: async () => {
          archivedCalls += 1;
          assert.deepEqual(revoked, [], "blob URL must still be live when onArchived restores captured draft");
          assert.equal(pendingTask.controller.signal.aborted, false, "in-flight upload task must not be aborted");
          assert.equal(captured.attachments[0]?.previewUrl, "blob:captured-hero");
          assert.equal(captured.uploads.get("att-live"), pendingTask);
        },
      },
    );

    assert.equal(archivedCalls, 1);
    assert.deepEqual(revoked, []);
    assert.equal(pendingTask.controller.signal.aborted, false);
    uploadGate.resolve("res-live");
  });
});
