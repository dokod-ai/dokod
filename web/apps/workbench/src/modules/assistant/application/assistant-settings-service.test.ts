import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AssistantSettings } from "@dokod/sdk";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleNumber(n){return String(n);}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = { error(){}, success(){}, info(){} };";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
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

const { AssistantRouterProfileService } = await import("./router-profile-service.ts");
const { AssistantDocumentsService } = await import("./documents-service.ts");
const { ComputerPreferenceService } = await import("./computer-preference-service.ts");
const { AssistantAgentPreferenceService } = await import("./agent-preference-service.ts");
const { AssistantTimeZoneService } = await import("./time-zone-service.ts");
const { AssistantPersonasService } = await import("./personas-service.ts");
const { AssistantSettingsService, ASSISTANT_SETTINGS_FRESHNESS_MS } = await import("./assistant-settings-service.ts");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function sampleSettings(overrides: Partial<AssistantSettings> = {}): AssistantSettings {
  return {
    routerProfile: {
      profile: {
        computerId: "computer-1",
        agentKey: "codex",
        modelSourceId: "src-1",
        model: "gpt-5.4",
        reasoningEffort: "medium",
        speed: "",
        compactThreshold: "0",
        backup: null,
      },
    },
    computerPreference: { note: "use cloud" },
    agentPreference: {
      note: "deep reasoning",
      usageLimitRelayPolicy: "ask",
      resolved: null,
    },
    timeZone: {
      browserTimeZone: "Asia/Shanghai",
      overrideTimeZone: "",
      effectiveTimeZone: "Asia/Shanghai",
    },
    personas: {
      activePersonaId: "preset:balanced",
      presets: [
        {
          id: "preset:balanced",
          name: "Balanced",
          description: "Natural default",
          prompt: "Respond clearly.",
        },
      ],
      customPersonas: [],
    },
    ...overrides,
  };
}

function createHarness(options: {
  settings: () => Promise<AssistantSettings>;
  memorySnapshot: () => Promise<{
    files: Array<{ path: string; content: string; sha256: string; size: number }>;
    manifestFiles: Array<{ path: string; sha256: string; size: number }>;
  }>;
  now?: () => number;
  saveAgentPreference?: (input: import("@dokod/sdk").AssistantAgentPreferenceInput) => Promise<AssistantSettings["agentPreference"]>;
}) {
  let now = 1_000;
  const clock = options.now ?? (() => now);
  const routerProfile = new AssistantRouterProfileService({
    get: async () => {
      throw new Error("unexpected standalone routerProfile.get");
    },
    save: async () => {
      throw new Error("unexpected write");
    },
  });
  const computerPreference = new ComputerPreferenceService({
    computerPreference: async () => {
      throw new Error("unexpected standalone computerPreference");
    },
    saveComputerPreference: async () => {
      throw new Error("unexpected write");
    },
  });
  const agentPreference = new AssistantAgentPreferenceService({
    get: async () => {
      throw new Error("unexpected standalone agentPreference.get");
    },
    save: async (input) => {
      if (options.saveAgentPreference) return options.saveAgentPreference(input);
      throw new Error("unexpected write");
    },
  });
  const timeZone = new AssistantTimeZoneService(
    {
      get: async () => {
        throw new Error("unexpected standalone timeZone.get");
      },
      update: async () => {
        throw new Error("unexpected write");
      },
    },
    undefined,
    "Asia/Shanghai",
  );
  const documents = new AssistantDocumentsService(
    {
      listMemoryFiles: async () => {
        throw new Error("unexpected standalone listMemoryFiles");
      },
      readMemoryFiles: async () => {
        throw new Error("unexpected standalone readMemoryFiles");
      },
      readMemorySnapshot: () => options.memorySnapshot(),
    },
    clock,
  );
  const personas = new AssistantPersonasService({
    get: async () => {
      throw new Error("unexpected standalone personas.get");
    },
    select: async () => {
      throw new Error("unexpected write");
    },
    saveCustom: async () => {
      throw new Error("unexpected write");
    },
    deleteCustom: async () => {
      throw new Error("unexpected delete");
    },
  });
  const settings = new AssistantSettingsService(
    { settings: () => options.settings() },
    { routerProfile, computerPreference, agentPreference, timeZone, personas, documents },
    clock,
  );
  return {
    settings,
    routerProfile,
    computerPreference,
    agentPreference,
    timeZone,
    personas,
    documents,
    advance(ms: number) {
      now += ms;
    },
    dispose() {
      settings.dispose();
      routerProfile.dispose();
      computerPreference.dispose();
      agentPreference.dispose();
      timeZone.dispose();
      personas.dispose();
      documents.dispose();
    },
  };
}

describe("AssistantSettingsService", () => {
  it("coalesces hover preloads into 1 settings GET + 1 memory snapshot GET and hydrates all stores", async () => {
    let settingsCalls = 0;
    let memoryCalls = 0;
    let bindingCalls = 0;
    const settingsDeferred = deferred<AssistantSettings>();
    const memoryDeferred = deferred<{
      files: Array<{ path: string; content: string; sha256: string; size: number }>;
      manifestFiles: Array<{ path: string; sha256: string; size: number }>;
    }>();

    const h = createHarness({
      settings: () => {
        settingsCalls += 1;
        return settingsDeferred.promise;
      },
      memorySnapshot: () => {
        memoryCalls += 1;
        return memoryDeferred.promise;
      },
    });
    const assistant = {
      store: { agent: null, phase: "idle" as const },
      preloadBindings: async () => {
        bindingCalls += 1;
        assistant.store.agent = {} as never;
      },
      refreshBindings: async () => {
        bindingCalls += 1;
      },
    };

    // Rapid hover + focus + pointerdown coalesce into 1 settings GET + 1 memory snapshot GET.
    h.settings.preload(assistant as never);
    h.settings.preload(assistant as never);
    h.settings.preload(assistant as never);

    // Concurrent sub-panel mounts while snapshot is in flight coalesce with 0 standalone reads.
    void h.computerPreference.refresh();
    void h.agentPreference.refresh();
    void h.documents.refreshMemoryFiles();

    assert.equal(settingsCalls, 1);
    assert.equal(memoryCalls, 1);
    assert.equal(bindingCalls, 1);

    settingsDeferred.resolve(sampleSettings());
    memoryDeferred.resolve({
      files: [
        { path: "user/profile.md", content: "User doc", sha256: "sha-user", size: 8 },
      ],
      manifestFiles: [
        { path: "services/github.md", sha256: "sha-gh", size: 12 },
        { path: "user/profile.md", sha256: "sha-user", size: 8 },
      ],
    });
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(h.routerProfile.store.profile?.model, "gpt-5.4");
    assert.equal(h.computerPreference.store.saved?.note, "use cloud");
    assert.equal(h.agentPreference.store.loaded, true);
    assert.equal(h.agentPreference.store.preference.note, "deep reasoning");
    assert.equal(h.timeZone.store.settings?.effectiveTimeZone, "Asia/Shanghai");
    assert.equal(h.personas.store.loaded, true);
    assert.equal(h.personas.store.data.activePersonaId, "preset:balanced");
    assert.equal(h.documents.store.drafts.user.base?.content, "User doc");
    assert.equal(h.documents.store.memoryFilesLoaded, true);
    assert.equal(h.documents.store.memoryFiles.length, 2);

    // Subsequent hovers and open/revalidation within freshness window fire 0 extra requests.
    h.settings.preload(assistant as never);
    h.settings.loadOnOpen(assistant as never);
    h.advance(300);
    h.settings.revalidateIfStale(assistant as never);

    assert.equal(settingsCalls, 1);
    assert.equal(memoryCalls, 1);
    assert.equal(bindingCalls, 1);

    // Once freshness window expires, deferred revalidation refreshes with 1 settings + 1 memory GET.
    h.advance(ASSISTANT_SETTINGS_FRESHNESS_MS);
    h.settings.revalidateIfStale(assistant as never);
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(settingsCalls, 2);
    assert.equal(memoryCalls, 2);
    assert.equal(bindingCalls, 2);

    h.dispose();
  });

  it("treats a brand-new account with profile=null as loaded on subsequent hovers", async () => {
    let settingsCalls = 0;
    const h = createHarness({
      settings: async () => {
        settingsCalls += 1;
        return sampleSettings({
          routerProfile: { profile: null },
        });
      },
      memorySnapshot: async () => ({
        files: [
          { path: "user/profile.md", content: "", sha256: "", size: 0 },
        ],
        manifestFiles: [],
      }),
    });

    h.settings.preload();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(h.routerProfile.store.phase, "ready");
    assert.equal(h.routerProfile.store.profile, null);

    h.settings.preload();
    assert.equal(settingsCalls, 1);

    h.dispose();
  });

  it("keeps silent preload failures quiet and upgrades in-flight preload errors on dialog open", async () => {
    let settingsCalls = 0;
    let firstDeferred = deferred<AssistantSettings>();
    const h = createHarness({
      settings: () => {
        settingsCalls += 1;
        return firstDeferred.promise;
      },
      memorySnapshot: async () => {
        throw new Error("memory unavailable");
      },
    });

    // Silent hover failure must not poison any error state.
    h.settings.preload();
    firstDeferred.reject(new Error("transient network error"));
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(h.routerProfile.store.phase, "idle");
    assert.equal(h.routerProfile.store.error, "");
    assert.equal(h.computerPreference.store.error, "");
    assert.equal(h.agentPreference.store.error, "");
    assert.equal(h.documents.store.error, "");
    assert.equal(h.documents.store.memoryFilesError, "");

    // Hover starts a second silent load, then user opens dialog while still in flight:
    // coalesces to 1 call and surfaces errors when it fails.
    firstDeferred = deferred<AssistantSettings>();
    h.settings.preload();
    h.settings.loadOnOpen();
    assert.equal(settingsCalls, 2);

    firstDeferred.reject(new Error("still unavailable"));
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(h.routerProfile.store.phase, "error");
    assert.notEqual(h.routerProfile.store.error, "");
    assert.notEqual(h.computerPreference.store.error, "");
    assert.notEqual(h.agentPreference.store.error, "");
    assert.notEqual(h.documents.store.error, "");
    assert.notEqual(h.documents.store.memoryFilesError, "");

    h.dispose();
  });

  it("does not overwrite a newer agentPreference save with an older in-flight settings snapshot", async () => {
    const first = sampleSettings();
    let call = 0;
    const staleRevalidate = deferred<AssistantSettings>();
    const h = createHarness({
      settings: () => {
        call += 1;
        return call === 1 ? Promise.resolve(first) : staleRevalidate.promise;
      },
      memorySnapshot: async () => ({
        files: [
          { path: "user/profile.md", content: "", sha256: "", size: 0 },
        ],
        manifestFiles: [],
      }),
      saveAgentPreference: async (input) => ({
        note: input.note,
        usageLimitRelayPolicy: input.usageLimitRelayPolicy ?? "ask",
        resolved: null,
      }),
    });

    h.settings.preload();
    await new Promise((r) => setTimeout(r, 0));

    // Expire freshness and trigger background revalidation.
    h.advance(ASSISTANT_SETTINGS_FRESHNESS_MS);
    h.settings.revalidateIfStale();

    // User saves a newer note before the stale snapshot arrives.
    const saved = await h.agentPreference.save({
      note: "freshly saved note",
    });
    assert.equal(saved, true);

    // Stale revalidation resolves with the old note and must not clobber the saved value.
    staleRevalidate.resolve(first);
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(h.agentPreference.store.preference.note, "freshly saved note");
    assert.equal(h.agentPreference.store.preference.usageLimitRelayPolicy, "ask");

    // Partial policy toggle preserves the saved note without requiring callers to pass it.
    const toggled = await h.agentPreference.save({ usageLimitRelayPolicy: "auto_same_agent" });
    assert.equal(toggled, true);
    assert.equal(h.agentPreference.store.preference.note, "freshly saved note");
    assert.equal(h.agentPreference.store.preference.usageLimitRelayPolicy, "auto_same_agent");

    h.dispose();
  });

  it("exposes ComputerPreferenceService.store.refreshing during cached silent refresh while keeping busy=false and settles on success and failure", async () => {
    const first = deferred<AssistantSettings["computerPreference"]>();
    const second = deferred<AssistantSettings["computerPreference"]>();
    const third = deferred<AssistantSettings["computerPreference"]>();
    let calls = 0;
    const service = new ComputerPreferenceService({
      computerPreference: async () => {
        calls += 1;
        if (calls === 1) return first.promise;
        if (calls === 2) return second.promise;
        return third.promise;
      },
      saveComputerPreference: async () => {
        throw new Error("unexpected write");
      },
    });
    try {
      assert.equal(service.store.refreshing, false);
      const p1 = service.refresh({ silent: true });
      assert.equal(service.store.refreshing, true);
      assert.equal(service.store.busy, true);
      first.resolve({ note: "" });
      await p1;
      assert.equal(service.store.refreshing, false);
      assert.equal(service.store.busy, false);
      assert.deepEqual(service.store.saved, { note: "" });

      // Cached silent refresh: keeps saved intact and busy=false, but exposes refreshing=true until settled.
      const p2 = service.refresh({ silent: true });
      assert.equal(service.store.refreshing, true);
      assert.equal(service.store.busy, false);
      assert.deepEqual(service.store.saved, { note: "" });
      second.resolve({ note: "prefer cloud" });
      await p2;
      assert.equal(service.store.refreshing, false);
      assert.equal(service.store.busy, false);
      assert.deepEqual(service.store.saved, { note: "prefer cloud" });

      // Silent failure also resets refreshing=false cleanly without clobbering cached saved.
      const p3 = service.refresh({ silent: true });
      assert.equal(service.store.refreshing, true);
      assert.equal(service.store.busy, false);
      third.reject(new Error("network timeout"));
      await p3;
      assert.equal(service.store.refreshing, false);
      assert.equal(service.store.busy, false);
      assert.deepEqual(service.store.saved, { note: "prefer cloud" });
    } finally {
      service.dispose();
    }
  });
});

it("warms IM read endpoints without opening dialogs, refreshing bindings or starting flows", async () => {
  const { FeishuResourcesService } = await import("./feishu-resources-service.ts");
  const { TelegramService } = await import("./telegram-service.ts");
  const { SlackService } = await import("./slack-service.ts");
  const { IntentRead } = await import("../../../shared/intentRead.ts");
  const calls: string[] = [];
  const refresh = async () => { calls.push("refresh"); };
  const registration = { status: "connected", connection: { connectionId: "id" } };
  const read = async () => { calls.push("get"); return registration; };
  const feishu = new FeishuResourcesService({
    authorization: async () => { calls.push("authorization"); return { status: "connected" }; },
  } as never, refresh);
  const telegram = new TelegramService({ get: read } as never, refresh);
  const slack = new SlackService({ get: read } as never, refresh);
  const intent = new IntentRead<typeof registration>();
  try {
    feishu.preload("id");
    feishu.preload("id");
    telegram.preload("id");
    intent.warm("id", read);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ["authorization", "get", "get"]);
    assert.ok(!feishu.store.open && !telegram.store.open && !slack.store.open);
    feishu.open("id");
    telegram.open("id");
    slack.open("id", { read: (id, signal) => intent.read(id, signal, read) as never });
    assert.equal(feishu.store.authorization?.status, "connected");
    assert.equal(telegram.store.registration?.status, "connected");
    assert.equal(slack.store.registration?.status, "connected");
    assert.ok(!feishu.store.busy && !telegram.store.busy && !slack.store.busy);
    assert.equal(calls.filter(value => value === "get").length, 2);
  } finally {
    feishu.dispose();
    telegram.close();
    slack.dispose();
  }
});

describe("AssistantRouterProfileService snapshot sync and refresh ordering", () => {
  it("keeps concurrent Home and Settings reads composable in both orders, preserves foreground errors, rolls back profileState, and serializes distinct saves", async () => {
    const futureHold = new Date(Date.now() + 60_000).toISOString();
    const initialProfile = {
      computerId: "computer-1",
      agentKey: "codex",
      modelSourceId: "src-codex",
      model: "gpt-6.2-sol",
      reasoningEffort: "",
      speed: "",
      compactThreshold: "0",
      backup: null,
    };
    const updatedProfile = {
      computerId: "computer-1",
      agentKey: "antigravity",
      modelSourceId: "src-ag",
      model: "gemini-4-hydrogen",
      reasoningEffort: "",
      speed: "",
      compactThreshold: "0",
      backup: null,
    };
    let saveCalls: string[] = [];
    let failOptimistic = false;
    let firstSaveDeferred: ReturnType<typeof deferred<AssistantSettings["routerProfile"]>> | null = null;
    const settingsRead = deferred<AssistantSettings["routerProfile"]>();
    const service = new AssistantRouterProfileService({
      get: () => settingsRead.promise,
      save: async (input) => {
        saveCalls.push(`${input.computerId}:${input.agentKey}:${input.model}`);
        if (failOptimistic) throw new Error("optimistic rejected");
        if (firstSaveDeferred && input.computerId === "computer-a") {
          return firstSaveDeferred.promise;
        }
        return {
          profile: {
            computerId: input.computerId,
            agentKey: input.agentKey,
            modelSourceId: input.modelSourceId,
            model: input.model,
            reasoningEffort: input.reasoningEffort ?? "",
            speed: input.speed ?? "",
            compactThreshold: input.compactThreshold ?? "0",
            backup: input.backup ?? null,
          },
          profileState: "configured",
        };
      },
    });
    try {
      // Order 1: Settings read starts, Home arrives first, then Settings finishes with usageLimits.
      const homeCaptured = service.captureVersion();
      const settingsPromise = service.refresh();
      assert.equal(service.syncFromAssistant(initialProfile, "inherited", homeCaptured), true);
      settingsRead.resolve({
        profile: initialProfile,
        profileState: "inherited",
        primaryUsageLimitedUntil: futureHold,
      });
      await settingsPromise;
      assert.equal(service.store.profile?.model, "gpt-6.2-sol");
      assert.equal(service.store.profileState, "inherited");
      assert.equal(service.store.usageLimits?.computerId, "computer-1");

      // Order 2: Home read started before Settings settled, arrives AFTER Settings with newer cleared state.
      assert.equal(service.syncFromAssistant(null, "cleared", homeCaptured), true);
      assert.equal(service.store.profile, null);
      assert.equal(service.store.profileState, "cleared");
      assert.equal(service.store.usageLimits, null);

      // Optimistic rollback restores both profile and profileState ("inherited").
      service.syncFromAssistant(initialProfile, "inherited", service.captureVersion());
      failOptimistic = true;
      const optResult = await service.applyOptimistic({ model: "gpt-next" });
      assert.equal(optResult.ok, false);
      assert.equal(service.store.profile?.model, "gpt-6.2-sol");
      assert.equal(service.store.profileState, "inherited");
      failOptimistic = false;

      // Distinct concurrent saves serialize instead of returning A's receipt to B.
      firstSaveDeferred = deferred<AssistantSettings["routerProfile"]>();
      const saveA = service.save({
        computerId: "computer-a",
        agentKey: "codex",
        modelSourceId: "src-a",
        model: "gpt-a",
      });
      const saveB = service.save({
        computerId: "computer-b",
        agentKey: "antigravity",
        modelSourceId: "src-b",
        model: "gemini-b",
      });
      firstSaveDeferred.resolve({
        profile: { ...initialProfile, computerId: "computer-a", modelSourceId: "src-a", model: "gpt-a" },
        profileState: "configured",
      });
      const [resA, resB] = await Promise.all([saveA, saveB]);
      assert.equal(resA.ok, true);
      assert.equal(resA.state?.profile?.computerId, "computer-a");
      assert.equal(resB.ok, true);
      assert.equal(resB.state?.profile?.computerId, "computer-b");
      assert.equal(service.store.profile?.computerId, "computer-b");
      assert.deepEqual(saveCalls.slice(-2), ["computer-a:codex:gpt-a", "computer-b:antigravity:gemini-b"]);

      // Stale Home snapshot captured before save must be rejected.
      assert.equal(service.syncFromAssistant(updatedProfile, "configured", homeCaptured), false);
      assert.equal(service.store.profile?.computerId, "computer-b");
    } finally {
      service.dispose();
    }

    // Foreground refresh error must not be swallowed when a silent refresh({ load }) replaces it.
    const fgFail = deferred<AssistantSettings["routerProfile"]>();
    const silentFail = deferred<AssistantSettings["routerProfile"]>();
    const fgService = new AssistantRouterProfileService({
      get: () => fgFail.promise,
      save: async () => ({ profile: null, profileState: "uninitialized" }),
    });
    try {
      const p1 = fgService.refresh({ silent: false });
      const p2 = fgService.refresh({ silent: true, load: silentFail.promise });
      fgFail.reject(new Error("first failed"));
      silentFail.reject(new Error("second failed"));
      await Promise.all([p1, p2]);
      assert.equal(fgService.store.phase, "error");
      assert.notEqual(fgService.store.error, "");
    } finally {
      fgService.dispose();
    }
  });
});
