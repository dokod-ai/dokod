import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DokodClientError, DokodServerError } from "@dokod/sdk";
import type { AgentWorkbenchService } from "../../agent/contract";
import type {
  AssistantRouterProfile,
  AssistantRouterProfileState,
  SaveAssistantRouterProfileInput,
} from "../ports/router-profile.ts";

const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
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

const { AssistantRouterProfileService, hintRefreshMinIntervalMs } = await import("./router-profile-service.ts");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeProfile(overrides: Partial<AssistantRouterProfile> = {}): AssistantRouterProfile {
  return {
    computerId: "computer-1",
    agentKey: "codex",
    modelSourceId: "src-1",
    model: "gpt-5",
    reasoningEffort: "medium",
    speed: "",
    compactThreshold: "0",
    backup: null,
    ...overrides,
  };
}

function makeState(profile: AssistantRouterProfile | null): AssistantRouterProfileState {
  return {
    profile,
  };
}

describe("AssistantRouterProfileService backup when the primary changes computer", () => {
  const backup = { computerId: "computer-2", agentKey: "antigravity", modelSourceId: "src-2", model: "gemini", reasoningEffort: "", speed: "" };
  const move = async (saved: typeof backup, modelSourceId = "src-3") => {
    const service = new AssistantRouterProfileService({
      get: async () => makeState(makeProfile({ backup: saved })),
      save: async (input) => makeState(makeProfile({ ...input, backup: input.backup ?? null } as Partial<AssistantRouterProfile>)),
    });
    try {
      await service.refresh();
      const result = await service.save({ computerId: "computer-3", agentKey: "claude", modelSourceId, model: "opus" });
      assert.equal(result.ok, true);
      assert.equal(service.store.profile?.computerId, "computer-3");
      return service.store.profile?.backup;
    } finally {
      service.dispose();
    }
  };

  it("keeps a backup with its own computer unchanged", async () => {
    assert.deepEqual(await move(backup), backup);
  });

  it("drops a backup saved without a computer, and one whose model source the primary takes", async () => {
    assert.equal(await move({ ...backup, computerId: "" }), null);
    assert.equal(await move(backup, "src-2"), null);
  });
});

describe("AssistantRouterProfileService quota pauses", () => {
  it("expires the two sources independently and rejects a stale deadline on refresh", async (t) => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10_000 });
    const backup = { agentKey: "antigravity", modelSourceId: "src-2", model: "gemini", reasoningEffort: "", speed: "" };
    const state = {
      ...makeState(makeProfile({ backup })),
      primaryUsageLimitedUntil: new Date(11_000).toISOString(),
      backupUsageLimitedUntil: new Date(12_000).toISOString(),
    };
    const service = new AssistantRouterProfileService({
      get: async () => state,
      save: async () => assert.fail("reading usage limits must not save"),
    });
    t.after(() => service.dispose());

    await service.refresh();
    assert.deepEqual(service.store.usageLimits, { computerId: "computer-1", untilBySource: { "src-1": 11_000, "src-2": 12_000 } });
    t.mock.timers.tick(1_000);
    assert.deepEqual(service.store.usageLimits?.untilBySource, { "src-2": 12_000 });
    await service.refresh();
    assert.deepEqual(service.store.usageLimits?.untilBySource, { "src-2": 12_000 });
    t.mock.timers.tick(1_000);
    assert.equal(service.store.usageLimits, null);
  });

  it("keeps a backup's pause with the computer it runs on", async (t) => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10_000 });
    const backup = { computerId: "computer-2", agentKey: "antigravity", modelSourceId: "src-2", model: "gemini", reasoningEffort: "", speed: "" };
    const service = new AssistantRouterProfileService({
      get: async () => ({
        ...makeState(makeProfile({ backup })),
        primaryUsageLimitedUntil: new Date(11_000).toISOString(),
        backupUsageLimitedUntil: new Date(12_000).toISOString(),
      }),
      save: async () => assert.fail("reading usage limits must not save"),
    });
    t.after(() => service.dispose());

    await service.refresh();
    assert.deepEqual(service.store.usageLimits, {
      computerId: "computer-1",
      backupComputerId: "computer-2",
      untilBySource: { "src-1": 11_000, "src-2": 12_000 },
    });
    t.mock.timers.tick(1_000);
    assert.equal(service.store.usageLimits?.backupComputerId, "computer-2");
  });

  it("rereads after a hint received during an existing read and unsubscribes when the card closes", async (t) => {
    const first = deferred<AssistantRouterProfileState>();
    const second = deferred<AssistantRouterProfileState>();
    const initial = makeState(makeProfile());
    let reads = 0;
    const service = new AssistantRouterProfileService({
      get: () => [first.promise, second.promise][reads++] ?? assert.fail("unexpected profile read"),
      save: async () => assert.fail("responding to a hint must not save"),
    });
    t.after(() => service.dispose());
    const subscriptions = new Map<string, () => void>();
    const realtime: Pick<AgentWorkbenchService, "onRealtimeHint"> = {
      onRealtimeHint: (name, subscription) => {
        subscriptions.set(name, subscription.reread);
        return () => { subscriptions.delete(name); };
      },
    };
    const stop = service.observeUsageLimits(realtime, () => undefined);
    const opened = service.refresh();
    subscriptions.get("dokod.thread.changed")!();
    first.resolve(initial);
    await opened;
    assert.equal(reads, 2);

    const deadline = Date.now() + 60_000;
    second.resolve({ ...initial, primaryUsageLimitedUntil: new Date(deadline).toISOString() });
    await service.refresh();
    assert.equal(service.store.usageLimits?.untilBySource["src-1"], deadline);
    stop();
    assert.equal(subscriptions.size, 0);
  });

  it("rereads only for the profile's Routers and model sources, at most once per interval", async (t) => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10_000 });
    const initial = makeState(makeProfile({
      backup: { agentKey: "claude", modelSourceId: "src-2", model: "sonnet", reasoningEffort: "", speed: "" },
    }));
    let reads = 0;
    const service = new AssistantRouterProfileService({
      get: async () => { reads++; return initial; },
      save: async () => assert.fail("responding to a hint must not save"),
    });
    t.after(() => service.dispose());
    const hints = new Map<string, (payload: unknown) => void>();
    const realtime: Pick<AgentWorkbenchService, "onRealtimeHint"> = {
      onRealtimeHint: (name, subscription) => {
        hints.set(name, subscription.apply as (payload: unknown) => void);
        return () => { hints.delete(name); };
      },
    };
    const executions = {
      router: { agentComputerId: "computer-1", origin: "router", modelSourceId: "manually-changed" },
      unrelated: { agentComputerId: "computer-1", origin: "task", modelSourceId: "src-other" },
      shared: {
        agentComputerId: "computer-2",
        origin: "task",
        modelSourceId: "src-other",
        latestRunModel: { runSequence: "1", modelSourceId: "src-2", model: "sonnet" },
      },
    } as const;
    const stop = service.observeUsageLimits(realtime, id => executions[id as keyof typeof executions]);
    t.after(stop);
    await service.refresh();
    const thread = (payload: unknown) => hints.get("dokod.thread.changed")!(payload);
    const usage = (payload: unknown) => hints.get("dokod.agent.usage_limits.changed")!(payload);
    const settled = () => new Promise(resolve => setImmediate(resolve));
    thread({ threadId: "unrelated", currentRunState: "completed" });
    thread({ threadId: "unknown", currentRunState: "failed" });
    thread({ threadId: "other-router", threadState: { origin: "router", agentComputerId: "computer-2" } });
    usage({ computerId: "computer-2", agentKey: "codex" });
    await settled();
    assert.equal(reads, 1);

    thread({ threadId: "router", currentRunState: "completed" });
    await settled();
    assert.equal(reads, 2);
    // Hints arriving right after a read wait out the interval and share one read.
    thread({ threadId: "shared", currentRunState: "failed" });
    usage({ computerId: "computer-1", agentKey: "claude" });
    await settled();
    assert.equal(reads, 2);
    t.mock.timers.tick(hintRefreshMinIntervalMs);
    for (let turn = 0; turn < 5; turn++) await settled();
    assert.equal(reads, 3);
    t.mock.timers.tick(hintRefreshMinIntervalMs);
    usage({ computerId: "computer-1", agentKey: "claude" });
    await settled();
    assert.equal(reads, 4);
  });
});

describe("AssistantRouterProfileService.applyOptimistic", () => {
  it("optimistically updates model, reasoning, compactThreshold, and backup without setting saving=true", async () => {
    const initial = makeProfile();
    const pendingSaves: Array<{
      input: SaveAssistantRouterProfileInput;
      gate: ReturnType<typeof deferred<AssistantRouterProfileState>>;
    }> = [];

    const service = new AssistantRouterProfileService({
      get: async () => makeState(initial),
      save: (input) => {
        const gate = deferred<AssistantRouterProfileState>();
        pendingSaves.push({ input, gate });
        return gate.promise;
      },
    });
    await service.refresh();

    const p1 = service.applyOptimistic({
      modelSourceId: "src-3",
      model: "gpt-5.4",
      reasoningEffort: "high",
      compactThreshold: "120000",
    });

    // Synchronous optimistic update with zero saving lock.
    assert.equal(service.store.saving, false);
    assert.equal(service.store.profile?.modelSourceId, "src-3");
    assert.equal(service.store.profile?.model, "gpt-5.4");
    assert.equal(service.store.profile?.reasoningEffort, "high");
    assert.equal(service.store.profile?.compactThreshold, "120000");
    assert.equal(pendingSaves.length, 1);
    assert.equal(pendingSaves[0]!.input.modelSourceId, "src-3");

    const confirmed1 = makeProfile({
      modelSourceId: "src-3",
      model: "gpt-5.4",
      reasoningEffort: "high",
      compactThreshold: "120000",
    });
    pendingSaves[0]!.gate.resolve(makeState(confirmed1));
    const res1 = await p1;
    assert.equal(res1.ok, true);
    assert.equal(res1.primarySettingsSaved, true);
    assert.equal(res1.superseded, undefined);

    // Backup select & clear are also optimistic without saving=true.
    const backup = {
      agentKey: "claude",
      modelSourceId: "src-2",
      model: "claude-sonnet-4",
      reasoningEffort: "",
      speed: "",
    };
    const p2 = service.applyOptimistic({ backup });
    assert.equal(service.store.saving, false);
    assert.deepEqual(service.store.profile?.backup, backup);
    pendingSaves[1]!.gate.resolve(makeState({ ...confirmed1, backup }));
    const res2 = await p2;
    assert.equal(res2.ok, true);
    assert.equal(res2.primarySettingsSaved, false);

    const p3 = service.applyOptimistic({ backup: null });
    assert.equal(service.store.saving, false);
    assert.equal(service.store.profile?.backup, null);
    pendingSaves[2]!.gate.resolve(makeState({ ...confirmed1, backup: null }));
    const res3 = await p3;
    assert.equal(res3.ok, true);
    assert.equal(res3.primarySettingsSaved, false);

    service.dispose();
  });

  it("serializes rapid edits with latest-wins coalescing and ignores superseded errors", async () => {
    const initial = makeProfile({ model: "m0" });
    const saves: Array<{
      input: SaveAssistantRouterProfileInput;
      gate: ReturnType<typeof deferred<AssistantRouterProfileState>>;
    }> = [];

    const service = new AssistantRouterProfileService({
      get: async () => makeState(initial),
      save: (input) => {
        const gate = deferred<AssistantRouterProfileState>();
        saves.push({ input, gate });
        return gate.promise;
      },
    });
    await service.refresh();

    const p1 = service.applyOptimistic({ model: "m1" });
    const p2 = service.applyOptimistic({ model: "m2" });
    const p3 = service.applyOptimistic({ model: "m3" });

    assert.equal(service.store.profile?.model, "m3");
    // Only the first request is in flight while m2 is coalesced into m3.
    assert.equal(saves.length, 1);
    assert.equal(saves[0]!.input.model, "m1");

    // Even if m1 fails, it is superseded and must not roll back or surface error.
    saves[0]!.gate.reject(new DokodServerError("stale error", 500, "FAILED_PRECONDITION"));
    const res1 = await p1;
    assert.equal(res1.ok, true);
    assert.equal(res1.superseded, true);
    assert.equal(res1.primarySettingsSaved, undefined);
    assert.equal(service.store.profile?.model, "m3");
    assert.equal(service.store.error, "");

    // Next serial save jumps straight to latest (m3), skipping m2.
    assert.equal(saves.length, 2);
    assert.equal(saves[1]!.input.model, "m3");

    const finalProfile = makeProfile({ model: "m3" });
    saves[1]!.gate.resolve(makeState(finalProfile));
    const [res2, res3] = await Promise.all([p2, p3]);
    assert.equal(res2.ok, true);
    assert.equal(res2.primarySettingsSaved, undefined);
    assert.equal(res3.ok, true);
    assert.equal(res3.primarySettingsSaved, true);
    assert.equal(service.store.profile?.model, "m3");
    assert.equal(service.store.error, "");

    service.dispose();
  });

  it("rolls back to the last confirmed profile and reports error on failure", async () => {
    const initial = makeProfile({ model: "m0", reasoningEffort: "low" });
    const service = new AssistantRouterProfileService({
      get: async () => makeState(initial),
      save: async () => {
        throw new DokodServerError("bad model", 400, "INVALID_ARGUMENT");
      },
    });
    await service.refresh();

    const pending = service.applyOptimistic({ model: "m-bad", reasoningEffort: "high" });
    assert.equal(service.store.profile?.model, "m-bad");
    assert.equal(service.store.saving, false);

    const res = await pending;
    assert.equal(res.ok, false);
    assert.equal(res.primarySettingsSaved, undefined);
    assert.equal(res.error, "assistant.settings.modelConfig.invalidProfile");
    assert.equal(service.store.profile?.model, "m0");
    assert.equal(service.store.profile?.reasoningEffort, "low");
    assert.equal(service.store.error, "assistant.settings.modelConfig.invalidProfile");

    service.dispose();
  });

  it("reconciles uncertain failures against server truth before rolling back", async () => {
    const initial = makeProfile({ model: "m0" });
    let serverProfile = initial;

    const service = new AssistantRouterProfileService({
      get: async () => makeState(serverProfile),
      save: async (input) => {
        serverProfile = makeProfile({ model: input.model });
        throw new DokodClientError("timeout", 0, "REQUEST_TIMEOUT", true);
      },
    });
    await service.refresh();

    const res = await service.applyOptimistic({ model: "m1" });
    assert.equal(res.ok, true);
    assert.equal(res.primarySettingsSaved, true);
    assert.equal(service.store.profile?.model, "m1");
    assert.equal(service.store.error, "");

    service.dispose();
  });

  it("does not confirm a save when the user returns to the saved model after a failed write", async () => {
    const initial = makeProfile();
    const write = deferred<AssistantRouterProfileState>();
    const modelsWritten: string[] = [];
    const service = new AssistantRouterProfileService({
      get: async () => makeState(initial),
      save: ({ model }) => {
        modelsWritten.push(model);
        return write.promise;
      },
    });
    await service.refresh();

    const first = service.applyOptimistic({ model: "m1" });
    const last = service.applyOptimistic({ model: initial.model });
    write.reject(new DokodServerError("bad model", 400, "INVALID_ARGUMENT"));

    assert.equal((await first).superseded, true);
    const result = await last;
    assert.equal(result.ok, true);
    assert.equal(result.primarySettingsSaved, false);
    assert.deepEqual(modelsWritten, ["m1"]);
    assert.equal(service.store.profile?.model, initial.model);
    assert.equal(service.store.error, "");
    service.dispose();
  });

  it("confirms the latest automatic edit when it matches a write already in flight", async () => {
    const write = deferred<AssistantRouterProfileState>();
    const modelsWritten: string[] = [];
    const service = new AssistantRouterProfileService({
      get: async () => makeState(makeProfile()),
      save: ({ model }) => {
        modelsWritten.push(model);
        return write.promise;
      },
    });
    await service.refresh();

    const first = service.applyOptimistic({ model: "m1" });
    const middle = service.applyOptimistic({ model: "m2" });
    const last = service.applyOptimistic({ model: "m1" });
    write.resolve(makeState(makeProfile({ model: "m1" })));

    assert.equal((await first).superseded, true);
    assert.equal((await middle).primarySettingsSaved, undefined);
    assert.equal((await last).primarySettingsSaved, true);
    assert.deepEqual(modelsWritten, ["m1"]);
    assert.equal(service.store.profile?.model, "m1");
    service.dispose();
  });

  it("continues to report a primary save when the last queued edit changes only the backup", async () => {
    const initial = makeProfile();
    const write = deferred<AssistantRouterProfileState>();
    const backup = {
      agentKey: "claude",
      modelSourceId: "backup-source",
      model: "claude-sonnet-4",
      reasoningEffort: "",
      speed: "",
    };
    const writes: SaveAssistantRouterProfileInput[] = [];
    const service = new AssistantRouterProfileService({
      get: async () => makeState(initial),
      save: (input) => {
        writes.push(input);
        return writes.length === 1 ? write.promise : Promise.resolve(makeState({ ...initial, model: input.model, backup }));
      },
    });
    await service.refresh();

    const first = service.applyOptimistic({ model: "m1" });
    const last = service.applyOptimistic({ backup });
    write.resolve(makeState({ ...initial, model: "m1" }));

    assert.equal((await first).primarySettingsSaved, undefined);
    assert.equal((await last).primarySettingsSaved, true);
    assert.equal(writes.length, 2);
    assert.equal(writes[1]?.model, "m1");
    assert.deepEqual(writes[1]?.backup, backup);
    service.dispose();
  });

  it("does not report a primary save when only the backup was written and the model is unchanged", async () => {
    const initial = makeProfile();
    const write = deferred<AssistantRouterProfileState>();
    const backup = {
      agentKey: "claude",
      modelSourceId: "backup-source",
      model: "claude-sonnet-4",
      reasoningEffort: "",
      speed: "",
    };
    const writes: SaveAssistantRouterProfileInput[] = [];
    const service = new AssistantRouterProfileService({
      get: async () => makeState(initial),
      save: (input) => {
        writes.push(input);
        return write.promise;
      },
    });
    await service.refresh();

    const first = service.applyOptimistic({ backup });
    const middle = service.applyOptimistic({ model: "m1" });
    const last = service.applyOptimistic({ model: initial.model });
    write.resolve(makeState({ ...initial, backup }));

    assert.equal((await first).superseded, true);
    assert.equal((await middle).primarySettingsSaved, false);
    assert.equal((await last).primarySettingsSaved, false);
    assert.equal(writes.length, 1);
    assert.equal(writes[0]?.model, initial.model);
    service.dispose();
  });

  it("keeps a confirmed model save when the user cancels a timed-out backup change", async () => {
    const initial = makeProfile();
    const saved = { ...initial, model: "m1" };
    const firstWrite = deferred<AssistantRouterProfileState>();
    const reconciliation = deferred<AssistantRouterProfileState>();
    const readStarted = deferred<void>();
    let reads = 0;
    let writes = 0;
    const service = new AssistantRouterProfileService({
      get: async () => {
        if (++reads === 1) return makeState(initial);
        readStarted.resolve();
        return reconciliation.promise;
      },
      save: async () => {
        if (++writes === 1) return firstWrite.promise;
        throw new DokodClientError("timeout", 0, "REQUEST_TIMEOUT", true);
      },
    });
    await service.refresh();

    const model = service.applyOptimistic({ model: "m1" });
    const backup = service.applyOptimistic({
      backup: {
        agentKey: "claude", modelSourceId: "backup-source", model: "claude-sonnet-4", reasoningEffort: "", speed: "",
      },
    });
    firstWrite.resolve(makeState(saved));
    await readStarted.promise;
    const clear = service.applyOptimistic({ backup: null });
    reconciliation.resolve(makeState(saved));

    assert.equal((await model).superseded, true);
    assert.equal((await backup).superseded, true);
    assert.equal((await clear).primarySettingsSaved, true);
    assert.equal(writes, 2);
    assert.equal(service.store.profile?.model, "m1");
    assert.equal(service.store.profile?.backup, null);
    service.dispose();
  });

  it("does not flag primarySettingsSaved when only reasoningEffort changes, while preserving error rollback and model save notifications", async () => {
    const initial = makeProfile({ modelSourceId: "src-1", model: "m0", reasoningEffort: "low" });
    let failNext = false;
    const service = new AssistantRouterProfileService({
      get: async () => makeState(initial),
      save: async (input) => {
        if (failNext) {
          failNext = false;
          throw new DokodServerError("bad reasoning", 400, "INVALID_ARGUMENT");
        }
        return makeState(makeProfile({
          modelSourceId: input.modelSourceId,
          model: input.model,
          reasoningEffort: input.reasoningEffort,
        }));
      },
    });
    await service.refresh();

    // Reasoning-only change succeeds silently without primarySettingsSaved.
    const reasoningOnly = await service.applyOptimistic({ reasoningEffort: "high" });
    assert.equal(reasoningOnly.ok, true);
    assert.equal(reasoningOnly.primarySettingsSaved, false);
    assert.equal(service.store.profile?.reasoningEffort, "high");

    // Reasoning-only failure still rolls back and reports an error.
    failNext = true;
    const reasoningFailed = await service.applyOptimistic({ reasoningEffort: "max" });
    assert.equal(reasoningFailed.ok, false);
    assert.equal(reasoningFailed.error, "assistant.settings.modelConfig.invalidProfile");
    assert.equal(service.store.profile?.reasoningEffort, "high");

    // Changing modelSourceId alone flags primarySettingsSaved.
    const sourceChanged = await service.applyOptimistic({ modelSourceId: "src-2" });
    assert.equal(sourceChanged.ok, true);
    assert.equal(sourceChanged.primarySettingsSaved, true);

    // Changing model flags primarySettingsSaved.
    const modelChanged = await service.applyOptimistic({ model: "m1" });
    assert.equal(modelChanged.ok, true);
    assert.equal(modelChanged.primarySettingsSaved, true);

    service.dispose();
  });

  it("surfaces explicit save errors for host/agent switching", async () => {
    const initial = makeProfile({ computerId: "computer-1" });
    const service = new AssistantRouterProfileService({
      get: async () => makeState(initial),
      save: async () => {
        throw new DokodServerError("invalid target", 400, "INVALID_ARGUMENT");
      },
    });
    await service.refresh();

    const pending = service.save({
      computerId: "computer-2",
      agentKey: "claude",
      modelSourceId: "src-2",
      model: "claude-sonnet-4",
    });
    assert.equal(service.store.saving, true);

    const res = await pending;
    assert.equal(res.ok, false);
    assert.equal(service.store.saving, false);
    assert.equal(service.store.errorScope, "primary");
    assert.ok(res.error);

    service.dispose();
  });

  it("drops a failed save's error when its choice is given up, but not another scope's or a failed read's", async () => {
    let failRead = false;
    const service = new AssistantRouterProfileService({
      get: async () => {
        if (failRead) throw new Error("read failed");
        return makeState(makeProfile());
      },
      save: async () => {
        throw new DokodServerError("invalid target", 400, "INVALID_ARGUMENT");
      },
    });
    await service.refresh();
    await service.save({ computerId: "computer-2", agentKey: "claude", modelSourceId: "src-2", model: "claude-sonnet-4" });
    assert.ok(service.store.error);

    service.dismissSaveError("backup");
    assert.ok(service.store.error);
    service.dismissSaveError("primary");
    assert.equal(service.store.error, "");
    assert.equal(service.store.errorScope, null);

    failRead = true;
    await service.refresh();
    const readError = service.store.error;
    assert.ok(readError);
    service.dismissSaveError("primary");
    assert.equal(service.store.error, readError);

    service.dispose();
  });

  it("scopes optimistic save failures to backup when only backup changed and clears errorScope on recovery", async () => {
    const initial = makeProfile();
    let fail = true;
    const service = new AssistantRouterProfileService({
      get: async () => makeState(initial),
      save: async (input) => {
        if (fail) throw new DokodServerError("backup rejected", 400, "INVALID_ARGUMENT");
        return makeState({
          ...initial,
          model: input.model,
          backup: input.backup ?? null,
        });
      },
    });
    await service.refresh();

    const backupRes = await service.applyOptimistic({
      backup: {
        agentKey: "claude",
        modelSourceId: "src-backup",
        model: "claude-sonnet-4",
        reasoningEffort: "",
        speed: "",
      },
    });
    assert.equal(backupRes.ok, false);
    assert.ok(service.store.error);
    assert.equal(service.store.errorScope, "backup");

    const primaryRes = await service.applyOptimistic({ model: "gpt-next" });
    assert.equal(primaryRes.ok, false);
    assert.ok(service.store.error);
    assert.equal(service.store.errorScope, "primary");

    fail = false;
    const recovered = await service.applyOptimistic({ model: "gpt-next" });
    assert.equal(recovered.ok, true);
    assert.equal(service.store.error, "");
    assert.equal(service.store.errorScope, null);

    fail = true;
    const backupFailedAgain = await service.applyOptimistic({
      backup: {
        agentKey: "claude",
        modelSourceId: "src-backup",
        model: "claude-sonnet-4",
        reasoningEffort: "",
        speed: "",
      },
    });
    assert.equal(backupFailedAgain.ok, false);
    assert.equal(service.store.errorScope, "backup");
    assert.equal(service.syncFromAssistant(initial, "configured", service.captureVersion()), true);
    assert.equal(service.store.error, "");
    assert.equal(service.store.errorScope, null);

    service.dispose();
  });
});

for (const readFails of [false, true]) {
  it(`reconciles a superseded router timeout before restoring A (read fails: ${readFails})`, async () => {
    const events: string[] = [];
    let server = "A";
    const service = new AssistantRouterProfileService({
      get: async () => {
        events.push("read " + server);
        if (readFails && server === "B") throw new Error("offline");
        return makeState(makeProfile({ model: server }));
      },
      save: async ({ model }) => {
        events.push("save " + model);
        server = model;
        if (model === "B") throw new DokodClientError("timeout", 0, "REQUEST_TIMEOUT", true);
        return makeState(makeProfile({ model }));
      },
    });
    await service.refresh();
    const first = service.applyOptimistic({ model: "B" });
    const last = service.applyOptimistic({ model: "A" });
    assert.equal((await first).superseded, true);
    assert.equal((await last).ok, true);
    assert.deepEqual(events, ["read A", "save B", "read B", "save A"]);
    assert.equal(server, "A");
    assert.equal(service.store.profile?.model, server);
    service.dispose();
  });
}
