import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";
import type { AgentManagementPort } from "../ports/agentManagementPort.ts";
import type { AgentManagementService } from "./agentManagementService.ts";
import type { ModelSource, SourceModelCatalog } from "../domain/models.ts";

const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;}";
const SONNER_STUB_URL = "data:text/javascript,export const toast={error(){},success(){}};";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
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

const { AgentSourcesService } = await import("./agentSourcesService.ts");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const sourceA: ModelSource = {
  modelSourceId: "src-a",
  name: "Source A",
  baseUrl: "https://a.example.com/v1",
  protocol: "openai",
  wireApi: "responses",
  kind: "api",
  agentKey: "",
};

const sourceB: ModelSource = {
  modelSourceId: "src-b",
  name: "Source B",
  baseUrl: "https://b.example.com/v1",
  protocol: "openai",
  wireApi: "responses",
  kind: "api",
  agentKey: "",
};

function createServiceHarness(options?: {
  canMutate?: () => boolean;
  port?: Partial<AgentManagementPort>;
}) {
  let mutable = true;
  const deletedIds = new Set<string>();
  const managementStore = proxy({
    sources: [sourceA, sourceB],
  });
  const management = {
    store: managementStore,
    isDeletedSource(id: string) {
      return deletedIds.has(id);
    },
    acceptSource(source: ModelSource, saved = false) {
      if (saved) deletedIds.delete(source.modelSourceId);
      else if (deletedIds.has(source.modelSourceId)) return;
      const index = managementStore.sources.findIndex(
        (item) => item.modelSourceId === source.modelSourceId,
      );
      if (index < 0) managementStore.sources.push(source);
      else Object.assign(managementStore.sources[index]!, source);
    },
    removeSource(id: string) {
      deletedIds.add(id);
      managementStore.sources = managementStore.sources.filter((item) => item.modelSourceId !== id);
    },
    refresh: async () => {},
    refreshSourceCatalog: async () => {},
  } as unknown as AgentManagementService;

  const port = {
    agentSources: async () => ({ modelSources: [sourceA] }),
    setAgentSources: async (_computerId: string, _agentKey: string, body: { modelSourceIds: string[] }) => ({
      modelSources: body.modelSourceIds
        .map((id) => managementStore.sources.find((s) => s.modelSourceId === id))
        .filter((s): s is ModelSource => Boolean(s)),
    }),
    sourceModels: async () => ({
      models: [],
      cached: false,
      observedAt: "",
      defaultModelId: "",
    }),
    ...options?.port,
  } as unknown as AgentManagementPort;

  const service = new AgentSourcesService(
    { computerId: "computer-1", agentKey: "codex" },
    port,
    management,
    async () => {},
    options?.canMutate ?? (() => mutable),
    () => true,
  );

  return {
    service,
    management,
    setMutable(next: boolean) {
      mutable = next;
    },
  };
}

describe("AgentSourcesService optimistic binding", () => {
  it("keeps store.busy false during background model refresh and optimistic bind/unbind writes", async () => {
    const modelsGate = deferred<SourceModelCatalog>();
    const bindGate = deferred<{ modelSources: ModelSource[] }>();
    const { service } = createServiceHarness({
      port: {
        sourceModels: () => modelsGate.promise,
        setAgentSources: () => bindGate.promise,
      },
    });

    await service.refresh();
    assert.equal(service.store.phase, "ready");
    assert.equal(service.canMutate(), true);

    // Background model catalog refresh tracks per-source refreshing without raising store.busy.
    const catalogPromise = service.refreshModels("src-a");
    assert.equal(service.store.busy, false);
    assert.equal(service.store.modelCatalogs["src-a"]?.refreshing, true);

    // Optimistic bind updates immediately without locking unrelated add/edit buttons via store.busy.
    const bindPromise = service.bind("src-b");
    assert.equal(service.store.busy, false);
    assert.deepEqual(
      service.store.sources.map((s) => s.modelSourceId),
      ["src-a", "src-b"],
    );

    bindGate.resolve({ modelSources: [sourceA, sourceB] });
    assert.equal(await bindPromise, true);
    assert.equal(service.store.busy, false);
    modelsGate.resolve({ models: [], cached: false, observedAt: "", defaultModelId: "" });
    await catalogPromise;
    assert.equal(service.store.busy, false);
    assert.equal(service.store.modelCatalogs["src-a"]?.refreshing, false);

    service.dispose();
  });

  it("blocks bind/unbind when canMutate() is false and rolls back on failure", async () => {
    const { service, setMutable } = createServiceHarness({
      port: {
        setAgentSources: async () => {
          throw new Error("save failed");
        },
      },
    });
    await service.refresh();

    setMutable(false);
    assert.equal(service.canMutate(), false);
    assert.equal(await service.bind("src-b"), false);
    assert.deepEqual(
      service.store.sources.map((s) => s.modelSourceId),
      ["src-a"],
    );

    setMutable(true);
    assert.equal(service.canMutate(), true);
    const pending = service.bind("src-b");
    assert.deepEqual(
      service.store.sources.map((s) => s.modelSourceId),
      ["src-a", "src-b"],
    );
    assert.equal(await pending, false);
    // Rolled back to confirmed sources.
    assert.deepEqual(
      service.store.sources.map((s) => s.modelSourceId),
      ["src-a"],
    );

    service.dispose();
  });
});

it("does not rebind a source when an earlier catalog reconciliation arrives after unbind", async () => {
  const stale = deferred<{ modelSources: ModelSource[] }>();
  const reading = deferred<void>();
  let reads = 0;
  const { service } = createServiceHarness({
    port: {
      agentSources: async () => {
        reads++;
        if (reads === 2) {
          reading.resolve();
          return stale.promise;
        }
        return { modelSources: reads === 1 ? [sourceA] : [] };
      },
    },
  });
  await service.refresh();
  const catalog = service.refreshModels("src-a", true);
  await reading.promise;
  assert.equal(await service.unbind("src-a"), true);
  stale.resolve({ modelSources: [sourceA] });
  await catalog;
  assert.deepEqual(service.store.sources, []);
  assert.equal(service.store.busy, false);
  service.dispose();
});

it("delays the binding reread until a write started during model discovery completes", async () => {
  const write = deferred<{ modelSources: ModelSource[] }>();
  const models = deferred<SourceModelCatalog>();
  let reads = 0;
  const { service } = createServiceHarness({
    port: {
      sourceModels: () => models.promise,
      setAgentSources: () => write.promise,
      agentSources: async () => ({
        modelSources: ++reads === 1 ? [sourceA] : [],
      }),
    },
  });
  await service.refresh();
  const catalog = service.refreshModels("src-a", true);
  const unbind = service.unbind("src-a");
  models.resolve({ models: [], cached: false, observedAt: "", defaultModelId: "" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1);
  write.resolve({ modelSources: [] });
  await Promise.all([catalog, unbind]);
  assert.equal(reads, 2);
  assert.deepEqual(service.store.sources, []);
  service.dispose();
});

describe("AgentSourcesService read-only model catalog loading", () => {
  it("loads model catalogs even when canMutate() is false while keeping bind/unbind blocked", async () => {
    const { service, setMutable } = createServiceHarness({
      port: {
        sourceModels: async () => ({
          models: [{ id: "gpt-5.4", name: "GPT-5.4" }],
          cached: true,
          observedAt: "2026-12-17T12:00:00Z",
          defaultModelId: "gpt-5.4",
        }),
      },
    });
    await service.refresh();
    setMutable(false);

    await service.refreshModels("src-a", true);
    assert.equal(service.store.modelCatalogs["src-a"]?.phase, "ready");
    assert.equal(service.store.modelCatalogs["src-a"]?.error, "");
    assert.deepEqual(
      service.store.modelCatalogs["src-a"]?.models.map((m) => m.id),
      ["gpt-5.4"],
    );
    assert.equal(await service.bind("src-b"), false);
    service.dispose();
  });

  it("waits for an in-flight source refresh or directory refresh instead of failing with AGENT_BUSY", async () => {
    const firstRefresh = deferred<{ modelSources: ModelSource[] }>();
    const directoryRefreshGate = deferred<{ modelSources: ModelSource[] }>();
    let pendingGate: Promise<{ modelSources: ModelSource[] }> | null = firstRefresh.promise;
    let modelReads = 0;
    const { service } = createServiceHarness({
      port: {
        agentSources: () => {
          if (pendingGate) {
            const gate = pendingGate;
            pendingGate = null;
            return gate;
          }
          return Promise.resolve({ modelSources: [sourceA] });
        },
        sourceModels: async () => {
          modelReads += 1;
          return {
            models: [{ id: `model-${modelReads}`, name: `Model ${modelReads}` }],
            cached: false,
            observedAt: "2026-12-17T12:00:00Z",
            defaultModelId: `model-${modelReads}`,
          };
        },
      },
    });

    // 1. Overlapping refresh() + single-source retry refreshModels()
    const refreshPromise = service.refresh();
    assert.equal(service.store.refreshing, true);
    const catalogPromise = service.refreshModels("src-a", true);
    firstRefresh.resolve({ modelSources: [sourceA] });
    await Promise.all([refreshPromise, catalogPromise]);
    assert.equal(service.store.modelCatalogs["src-a"]?.phase, "ready");
    assert.equal(service.store.modelCatalogs["src-a"]?.errorCode, "");
    assert.equal(modelReads, 1);

    // 2. Overlapping refreshAfterDirectoryChange() + single-source retry refreshModels()
    pendingGate = directoryRefreshGate.promise;
    const directoryPromise = service.refreshAfterDirectoryChange(false);
    const retryPromise = service.refreshModels("src-a", true);
    directoryRefreshGate.resolve({ modelSources: [sourceA] });
    await Promise.all([directoryPromise, retryPromise]);
    assert.equal(service.store.modelCatalogs["src-a"]?.phase, "ready");
    assert.equal(service.store.modelCatalogs["src-a"]?.errorCode, "");
    assert.equal(modelReads, 2);
    service.dispose();
  });

  it("recovers from a failed source refresh on forced retry and does not loop if refresh still fails", async () => {
    let sourceReads = 0;
    const { service } = createServiceHarness({
      port: {
        agentSources: async () => {
          sourceReads += 1;
          if (sourceReads <= 2) throw new Error("sources offline");
          return { modelSources: [sourceA] };
        },
        sourceModels: async () => ({
          models: [{ id: "gpt-5.4", name: "GPT-5.4" }],
          cached: false,
          observedAt: "2026-12-17T12:00:00Z",
          defaultModelId: "gpt-5.4",
        }),
      },
    });

    await service.refresh();
    assert.equal(service.store.phase, "error");

    // Retry while backend still fails -> surfaces source error cleanly without looping.
    await service.refreshModels("src-a", true);
    assert.equal(sourceReads, 2);
    assert.equal(service.store.modelCatalogs["src-a"]?.phase, "error");
    assert.equal(service.store.modelCatalogs["src-a"]?.error, "sources offline");

    // Next retry succeeds once agentSources recovers (read #3 loads sources, read #4 reconciles bindings after forceRefresh).
    await service.refreshModels("src-a", true);
    assert.equal(sourceReads, 4);
    assert.equal(service.store.phase, "ready");
    assert.equal(service.store.modelCatalogs["src-a"]?.phase, "ready");
    service.dispose();
  });

  it("revalidates cached models in-place without clearing previous models or forcing upstream probe", async () => {
    const forceFlags: boolean[] = [];
    const secondRead = deferred<{
      models: Array<{ id: string; name: string }>;
      cached: boolean;
      observedAt: string;
      defaultModelId: string;
    }>();
    const { service } = createServiceHarness({
      port: {
        agentSources: async () => ({ modelSources: [sourceA] }),
        sourceModels: async (_host, _agent, _source, forceRefresh) => {
          forceFlags.push(forceRefresh);
          if (forceFlags.length === 1) {
            return {
              models: [{ id: "m-old", name: "Old Model" }],
              cached: true,
              observedAt: "2026-12-17T12:00:00Z",
              defaultModelId: "m-old",
            };
          }
          return secondRead.promise;
        },
      },
    });

    await service.refresh();
    await service.refreshModels("src-a", false);
    assert.deepEqual(
      service.store.modelCatalogs["src-a"]?.models.map((m) => m.id),
      ["m-old"],
    );

    // Without revalidate, fresh 60s cache short-circuits cleanly.
    await service.refreshModels("src-a", false);
    assert.equal(forceFlags.length, 1);

    // With revalidate: true (settings page reopen), keeps cached models visible while fetching with forceRefresh=false.
    const swrPromise = service.refreshModels("src-a", false, undefined, { revalidate: true });
    assert.equal(service.store.modelCatalogs["src-a"]?.phase, "ready");
    assert.equal(service.store.modelCatalogs["src-a"]?.refreshing, true);
    assert.deepEqual(
      service.store.modelCatalogs["src-a"]?.models.map((m) => m.id),
      ["m-old"],
    );

    secondRead.resolve({
      models: [{ id: "m-new", name: "New Model" }],
      cached: true,
      observedAt: "2026-12-17T12:01:00Z",
      defaultModelId: "m-new",
    });
    await swrPromise;
    assert.deepEqual(forceFlags, [false, false]);
    assert.equal(service.store.modelCatalogs["src-a"]?.refreshing, false);
    assert.deepEqual(
      service.store.modelCatalogs["src-a"]?.models.map((m) => m.id),
      ["m-new"],
    );
    service.dispose();
  });

  it("saves and binds a new API Key even while background refresh() or refreshModels() is in flight", async () => {
    const modelsGate = deferred<SourceModelCatalog>();
    const refreshGate = deferred<{ modelSources: ModelSource[] }>();
    let useRefreshGate = false;
    let savedCount = 0;
    const { service } = createServiceHarness({
      port: {
        agentSources: () =>
          useRefreshGate
            ? refreshGate.promise
            : Promise.resolve({ modelSources: [sourceA] }),
        sourceModels: () => modelsGate.promise,
        saveSource: async (input) => {
          savedCount += 1;
          return {
            modelSourceId: input.modelSourceId,
            name: input.name,
            baseUrl: input.baseUrl,
            protocol: input.protocol,
            wireApi: input.wireApi,
            kind: "api",
            agentKey: "",
          };
        },
      },
    });

    await service.refresh();
    assert.equal(service.store.phase, "ready");

    // 1. In-flight background refreshModels() leaves store.busy false and does not block save().
    const catalogPromise = service.refreshModels("src-a");
    assert.equal(service.store.busy, false);

    const savedWhileCatalogBusy = await service.save({
      modelSourceId: "src-new-1",
      name: "New Key 1",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-test-1",
      protocol: "anthropic",
      wireApi: "responses",
      kind: "api",
      agentKey: "",
    });
    assert.equal(savedWhileCatalogBusy, true);
    assert.equal(savedCount, 1);
    assert.equal(service.store.busy, false);
    modelsGate.resolve({ models: [], cached: false, observedAt: "", defaultModelId: "" });
    await catalogPromise;
    assert.equal(service.store.busy, false);

    // 2. Overlapping background refresh() (store.refreshing === true) waits and completes save().
    useRefreshGate = true;
    const bgRefresh = service.refresh();
    assert.equal(service.store.refreshing, true);

    const saveDuringRefresh = service.save({
      modelSourceId: "src-new-2",
      name: "New Key 2",
      baseUrl: "https://api2.example.com/v1",
      apiKey: "sk-test-2",
      protocol: "openai",
      wireApi: "chat-completions",
      kind: "api",
      agentKey: "",
    });
    refreshGate.resolve({
      modelSources: [sourceA, {
        modelSourceId: "src-new-1",
        name: "New Key 1",
        baseUrl: "https://api.example.com/v1",
        protocol: "anthropic",
        wireApi: "responses",
        kind: "api",
        agentKey: "",
      }],
    });
    assert.equal(await saveDuringRefresh, true);
    await bgRefresh;
    assert.equal(savedCount, 2);
    assert.deepEqual(
      service.store.sources.map((s) => s.modelSourceId),
      ["src-a", "src-new-1", "src-new-2"],
    );

    service.dispose();
  });

  it("uses API-specific unavailable copy for custom API model catalog failures", async () => {
    const { DokodServerError } = await import("@dokod/sdk");
    const officialSource: ModelSource = {
      modelSourceId: "src-official",
      name: "",
      baseUrl: "",
      protocol: "",
      wireApi: "",
      kind: "official_subscription",
      agentKey: "codex",
    };
    const { service } = createServiceHarness({
      port: {
        agentSources: async () => ({ modelSources: [sourceA, officialSource] }),
        sourceModels: async () => {
          throw new DokodServerError("upstream unavailable", 200, "UNAVAILABLE");
        },
      },
    });
    try {
      await service.refresh();
      await service.refreshModels(sourceA.modelSourceId, true);
      assert.equal(
        service.store.modelCatalogs[sourceA.modelSourceId]?.error,
        "common.threadSettings.errorModelCatalogUnavailable",
      );
      await service.refreshModels(officialSource.modelSourceId, true);
      assert.equal(
        service.store.modelCatalogs[officialSource.modelSourceId]?.error,
        "common.requestErrors.unavailable",
      );
    } finally {
      service.dispose();
    }
  });

  it("records server errorCode on save failure, clears via clearError, and evicts deleted sources", async () => {
    const { DokodServerError } = await import("@dokod/sdk");
    const { service } = createServiceHarness({
      port: {
        saveSource: async () => {
          throw new DokodServerError("bad url", 200, "MODEL_SOURCE_BASE_URL_INVALID");
        },
      },
    });
    try {
      await service.refresh();
      const ok = await service.save({
        modelSourceId: "src-bad",
        name: "Bad",
        baseUrl: "https://bad.invalid",
        apiKey: "sk-1",
        protocol: "openai",
        wireApi: "responses",
        kind: "api",
        agentKey: "",
      });
      assert.equal(ok, false);
      assert.equal(service.store.errorCode, "MODEL_SOURCE_BASE_URL_INVALID");
      assert.equal(service.store.error, "common.chat.modelSource.errors.baseUrlInvalid");
      service.clearError();
      assert.equal(service.store.error, "");
      assert.equal(service.store.errorCode, "");

      service.seedModelCatalog("src-a", {
        models: [{ id: "m-1", name: "M1" }],
        cached: false,
        observedAt: "2026-12-29T00:00:00Z",
        defaultModelId: "m-1",
      });
      service.evictSource("src-a");
      assert.deepEqual(service.store.sources, []);
      assert.equal(service.store.modelCatalogs["src-a"], undefined);
    } finally {
      service.dispose();
    }
  });

  it("saves an unbound source without binding when bind is false", async () => {
    let setBindingsCalls = 0;
    const { service, management } = createServiceHarness({
      port: {
        saveSource: async (input) => ({
          modelSourceId: input.modelSourceId,
          name: input.name,
          baseUrl: input.baseUrl,
          protocol: input.protocol,
          wireApi: input.wireApi,
          kind: "api",
          agentKey: "",
        }),
        setAgentSources: async () => {
          setBindingsCalls += 1;
          return { modelSources: [sourceA] };
        },
      },
    });
    try {
      await service.refresh();
      const ok = await service.save(
        {
          modelSourceId: "src-b",
          name: "Source B Edited",
          baseUrl: "https://b.example.com/v1",
          apiKey: "",
          protocol: "anthropic",
          wireApi: "responses",
          kind: "api",
          agentKey: "",
        },
        { bind: false },
      );
      assert.equal(ok, true);
      assert.equal(setBindingsCalls, 0);
      assert.deepEqual(
        service.store.sources.map((s) => s.modelSourceId),
        ["src-a"],
      );
      assert.equal(
        management.store.sources.find((s) => s.modelSourceId === "src-b")?.name,
        "Source B Edited",
      );
    } finally {
      service.dispose();
    }
  });

  it("retries in-flight binding without a concurrently deleted source instead of rolling back", async () => {
    const { DokodServerError } = await import("@dokod/sdk");
    const firstWrite = deferred<{ modelSources: ModelSource[] }>();
    const writes: string[][] = [];
    const { service, management } = createServiceHarness({
      port: {
        setAgentSources: async (_computerId, _agentKey, body) => {
          writes.push([...body.modelSourceIds]);
          if (writes.length === 1) {
            return firstWrite.promise;
          }
          return { modelSources: [sourceB] };
        },
      },
    });
    try {
      await service.refresh();
      const bindPromise = service.bind("src-b");
      assert.deepEqual(writes, [["src-a", "src-b"]]);

      // Concurrently delete src-a while binding src-b is in flight.
      management.removeSource("src-a");
      service.evictSource("src-a");
      firstWrite.reject(new DokodServerError("src-a missing", 200, "NOT_FOUND"));

      assert.equal(await bindPromise, true);
      assert.deepEqual(writes, [["src-a", "src-b"], ["src-b"]]);
      assert.deepEqual(
        service.store.sources.map((s) => s.modelSourceId),
        ["src-b"],
      );
      assert.equal(service.store.error, "");
    } finally {
      service.dispose();
    }
  });

  it("preserves a form save error when a background model catalog reconciliation finishes", async () => {
    const { DokodServerError } = await import("@dokod/sdk");
    const modelsGate = deferred<SourceModelCatalog>();
    const { service } = createServiceHarness({
      port: {
        sourceModels: () => modelsGate.promise,
        saveSource: async () => {
          throw new DokodServerError("bad name", 200, "MODEL_SOURCE_NAME_INVALID");
        },
      },
    });
    try {
      await service.refresh();
      const catalogPromise = service.refreshModels("src-a", true);
      const saved = await service.save({
        modelSourceId: "src-bad",
        name: "bad",
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-1",
        protocol: "openai",
        wireApi: "responses",
        kind: "api",
        agentKey: "",
      });
      assert.equal(saved, false);
      assert.equal(service.store.errorCode, "MODEL_SOURCE_NAME_INVALID");

      modelsGate.resolve({ models: [], cached: false, observedAt: "", defaultModelId: "" });
      await catalogPromise;
      assert.equal(service.store.errorCode, "MODEL_SOURCE_NAME_INVALID");
      assert.equal(service.store.error, "common.chat.modelSource.errors.nameInvalid");
    } finally {
      service.dispose();
    }
  });
});
