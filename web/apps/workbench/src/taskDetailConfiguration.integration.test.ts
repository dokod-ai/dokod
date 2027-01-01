import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { after, it } from "node:test";
import { fileURLToPath } from "node:url";
import { proxy } from "valtio/vanilla";
import type { SettingsModelChoice, SettingsSource } from "./modules/threads/domain/thread-settings";

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/",
  pretendToBeVisual: true,
});
const { window } = dom;
for (const key of ["window", "document", "navigator", "Node", "NodeFilter", "HTMLElement", "HTMLInputElement", "Element", "MutationObserver",
  "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "DOMRect", "ShadowRoot", "getComputedStyle",
  "requestAnimationFrame", "cancelAnimationFrame", "Range", "DocumentFragment"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
}
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
window.HTMLElement.prototype.scrollIntoView = () => {};
window.HTMLCanvasElement.prototype.getContext = () => null;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
after(() => window.close());

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

// Load the production configuration bar and its UI system controls in jsdom.
// The Workbench shell, localization, and Agent art are supplied by the fixture.
const esbuild = createRequire(new URL("../../../package.json", import.meta.url))("esbuild");
const translations = "export async function ensureI18nNamespaces() {} export const t = key => key; export const formatLocaleNumber = String; export const formatLocaleDateTime = String; export const useDokodI18n = () => ({ t });";
const fixtures = {
  "../../i18n": translations,
  "../../../i18n": translations,
  "../../../../i18n": translations,
  "@dokod/infra/di": "export const useService = () => ({}); export const createDecorator = () => ({});",
  "./ChatLayout": "export const resolveAgentArtwork = () => ({});",
  "../../../shared/chat/ChatLayout": "export const AgentAvatar = ({ label }) => <img alt={label} />;",
  "../QuickTooltip": "export const QuickTooltip = ({ children }) => children;",
  "../../../shared/QuickTooltip": "export const QuickTooltip = ({ children }) => children;",
};
const result = await esbuild.build({
  stdin: {
    contents: `
      export { TaskDetailConfiguration } from "./modules/assistant/presentation/TaskDetailConfiguration";
      export { ThreadSettingsServiceImpl } from "./modules/threads/application/thread-settings-service";
      export { createThreadSettingsService } from "./modules/threads/composition";
      export { nextThreadRequestSequence } from "./shared/threadRequestSequence";
      export { DokodServerError } from "@dokod/sdk";
    `,
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
  },
  write: false,
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  external: ["react", "react-dom", "valtio", "@dokod/sdk"],
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  loader: { ".css": "empty", ".svg": "dataurl" },
  plugins: [{
    name: "fixtures",
    setup(build) {
      build.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(fixtures, path) ? { path, namespace: "fixture" } : null);
      build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: fixtures[path], loader: "jsx" }));
    },
  }],
});
const entry = new URL("./test-task-detail-components.js", import.meta.url).href;
const hooks = registerHooks({
  resolve: (id, ctx, next) => id === entry ? { url: entry, shortCircuit: true } : next(id, ctx),
  load: (url, ctx, next) => url === entry
    ? { format: "module", source: result.outputFiles[0].text, shortCircuit: true }
    : next(url, ctx),
});
const { TaskDetailConfiguration, ThreadSettingsServiceImpl, createThreadSettingsService, nextThreadRequestSequence, DokodServerError } = await import(entry);
hooks.deregister();

const container = document.querySelector("main")!;

const catalogThread = {
  id: "task-catalog",
  status: "open",
  agentKey: "antigravity",
  agentComputerId: "computer-1",
  workspaceComputerId: "computer-1",
  modelSourceId: "official",
  model: "gemini-4-hydrogen",
  reasoningEffort: "",
};
const catalogTaskProps = {
  thread: catalogThread,
  archived: false,
  running: false,
  meta: { agentKey: catalogThread.agentKey, agentLabel: "Antigravity", workspaceLabel: "Workspace" },
};

for (const [scenario, previous, reasoningKnown, efforts, expected] of [
  ["supported", "high", true, ["high", "medium"], "high"],
  ["unsupported", "high", true, ["medium"], ""],
  ["unobserved", "high", false, ["high"], ""],
  ["following the model", "", true, ["medium"], ""],
] as const) {
  it(`optimistically previews carried reasoning effort on source switch while letting the server decide (${scenario})`, async () => {
    const thread = { ...catalogThread, reasoningEffort: previous, readOnly: false };
    const destination: SettingsSource = { value: "next-source", label: "Next", kind: "official_subscription", agentKey: "" };
    const models: SettingsModelChoice[] = [{
      value: thread.model,
      label: "Same Model Name",
      reasoningKnown,
      reasoningEfforts: efforts.map(value => ({ value, label: value })),
    }];
    const pending = Promise.withResolvers<typeof thread>();
    const requests: unknown[] = [];
    const settings = new ThreadSettingsServiceImpl(thread.id, {
      getThread: async () => thread,
      peekModelCatalogs: () => [{ ...destination, models }],
      listSources: async () => [destination],
      listModels: async () => models,
      save: (_id: string, change: unknown) => {
        requests.push(change);
        return pending.promise;
      },
    }, { store: proxy({ thread }), refresh: async () => {} });
    try {
      await settings.load();
      const saved = settings.applyOptimistic({ modelSourceId: destination.value, model: models[0]!.value });
      const shown = settings.store.draft.reasoningEffort;
      pending.resolve({ ...thread, modelSourceId: destination.value, model: models[0]!.value, reasoningEffort: expected });
      assert.equal((await saved).ok, true);
      assert.equal(shown, expected);
      assert.equal(settings.store.draft.reasoningEffort, expected);
      assert.deepEqual(requests, [{ modelSourceId: destination.value, model: models[0]!.value }]);
    } finally {
      pending.resolve(thread);
      settings.dispose();
    }
  });
}

it("sends explicit empty reasoningEffort when switching model then immediately choosing Default", async () => {
  const thread = { ...catalogThread, reasoningEffort: "high", readOnly: false };
  const models: SettingsModelChoice[] = [
    { value: thread.model, label: "Current", reasoningKnown: true, reasoningEfforts: [{ value: "high", label: "High" }] },
    { value: "model-next", label: "Next", reasoningKnown: true, reasoningEfforts: [{ value: "high", label: "High" }] },
  ];
  const firstSave = Promise.withResolvers<typeof thread>();
  const secondSave = Promise.withResolvers<typeof thread>();
  const requests: unknown[] = [];
  const settings = new ThreadSettingsServiceImpl(thread.id, {
    getThread: async () => thread,
    peekModelCatalogs: () => [{ ...officialSource, models }],
    listSources: async () => [officialSource],
    listModels: async () => models,
    save: (_id: string, change: unknown) => {
      requests.push(change);
      return requests.length === 1 ? firstSave.promise : secondSave.promise;
    },
  }, { store: proxy({ thread }), refresh: async () => {} });
  try {
    await settings.load();
    const p1 = settings.applyOptimistic({ modelSourceId: officialSource.value, model: "model-next" });
    const p2 = settings.applyOptimistic({ reasoningEffort: "" });
    assert.equal(settings.store.draft.reasoningEffort, "");
    firstSave.resolve({ ...thread, model: "model-next", reasoningEffort: "high" });
    secondSave.resolve({ ...thread, model: "model-next", reasoningEffort: "" });
    assert.equal((await p1).ok, true);
    assert.equal((await p2).ok, true);
    assert.equal(settings.store.draft.reasoningEffort, "");
    assert.deepEqual(requests, [
      { model: "model-next" },
      { reasoningEffort: "" },
    ]);
  } finally {
    firstSave.resolve(thread);
    secondSave.resolve(thread);
    settings.dispose();
  }
});

it("reconciles uncertain model switch using server-resolved reasoningEffort and rolls back on explicit failure", async () => {
  const thread = { ...catalogThread, reasoningEffort: "high", readOnly: false };
  const models: SettingsModelChoice[] = [
    { value: thread.model, label: "Current", reasoningKnown: true, reasoningEfforts: [{ value: "high", label: "High" }] },
    { value: "model-timeout", label: "Timeout", reasoningKnown: false, reasoningEfforts: [] },
    { value: "model-fail", label: "Fail", reasoningKnown: true, reasoningEfforts: [{ value: "high", label: "High" }] },
  ];
  let current = thread;
  const settings = new ThreadSettingsServiceImpl(thread.id, {
    getThread: async () => current,
    peekModelCatalogs: () => [{ ...officialSource, models }],
    listSources: async () => [officialSource],
    listModels: async () => models,
    save: async (_id: string, change: { model?: string }) => {
      if (change.model === "model-timeout") {
        // Server actually persisted the model and retained "high" even though frontend catalog was unobserved.
        current = { ...current, model: "model-timeout", reasoningEffort: "high" };
        throw new Error("network timeout");
      }
      throw new DokodServerError("rejected", 400, "INVALID_ARGUMENT");
    },
  }, { store: proxy({ thread }), refresh: async () => {} });
  try {
    await settings.load();
    const timeoutResult = await settings.applyOptimistic({ modelSourceId: officialSource.value, model: "model-timeout" });
    assert.equal(timeoutResult.ok, true);
    assert.equal(settings.store.draft.model, "model-timeout");
    assert.equal(settings.store.draft.reasoningEffort, "high");

    const failResult = await settings.applyOptimistic({ modelSourceId: officialSource.value, model: "model-fail" });
    assert.equal(failResult.ok, false);
    assert.equal(settings.store.draft.model, "model-timeout");
    assert.equal(settings.store.draft.reasoningEffort, "high");
  } finally {
    settings.dispose();
  }
});

for (const [label, explicitPick, wantFinalEffort] of [
  ["explicit Default", "", ""],
  ["explicit low", "low", "low"],
] as const) {
  it(`preserves queued ${label} when a follow-up model switch arrives while an earlier switch is in flight`, async () => {
    const thread = { ...catalogThread, reasoningEffort: "high", readOnly: false };
    const efforts = [{ value: "low", label: "Low" }, { value: "high", label: "High" }];
    const models: SettingsModelChoice[] = [
      { value: thread.model, label: "A", reasoningKnown: true, reasoningEfforts: efforts },
      { value: "model-b", label: "B", reasoningKnown: true, reasoningEfforts: efforts },
      { value: "model-c", label: "C", reasoningKnown: true, reasoningEfforts: efforts },
    ];
    const firstSave = Promise.withResolvers<typeof thread>();
    const secondSave = Promise.withResolvers<typeof thread>();
    const requests: Array<{ model?: string; reasoningEffort?: string }> = [];
    const settings = new ThreadSettingsServiceImpl(thread.id, {
      getThread: async () => thread,
      peekModelCatalogs: () => [{ ...officialSource, models }],
      listSources: async () => [officialSource],
      listModels: async () => models,
      save: (_id: string, change: { model?: string; reasoningEffort?: string }) => {
        requests.push(change);
        return requests.length === 1 ? firstSave.promise : secondSave.promise;
      },
    }, { store: proxy({ thread }), refresh: async () => {} });
    try {
      await settings.load();
      const p1 = settings.applyOptimistic({ modelSourceId: officialSource.value, model: "model-b" });
      const p2 = settings.applyOptimistic({ reasoningEffort: explicitPick });
      const p3 = settings.applyOptimistic({ modelSourceId: officialSource.value, model: "model-c" });
      assert.equal(settings.store.draft.reasoningEffort, wantFinalEffort);
      firstSave.resolve({ ...thread, model: "model-b", reasoningEffort: "high" });
      secondSave.resolve({ ...thread, model: "model-c", reasoningEffort: wantFinalEffort });
      assert.equal((await p1).ok, true);
      assert.equal((await p2).ok, true);
      assert.equal((await p3).ok, true);
      assert.equal(settings.store.draft.model, "model-c");
      assert.equal(settings.store.draft.reasoningEffort, wantFinalEffort);
      assert.deepEqual(requests, [
        { model: "model-b" },
        { model: "model-c", reasoningEffort: wantFinalEffort },
      ]);
    } finally {
      firstSave.resolve(thread);
      secondSave.resolve(thread);
      settings.dispose();
    }
  });
}

it("prepareSend waits for a follow-up applyOptimistic queued on the same microtask turn", async () => {
  const thread = { ...catalogThread, reasoningEffort: "high", readOnly: false };
  const models: SettingsModelChoice[] = [
    { value: thread.model, label: "A", reasoningKnown: true, reasoningEfforts: [{ value: "high", label: "High" }] },
    { value: "model-b", label: "B", reasoningKnown: true, reasoningEfforts: [{ value: "high", label: "High" }] },
  ];
  const secondSave = Promise.withResolvers<typeof thread>();
  let secondSettled = false;
  let calls = 0;
  const settings = new ThreadSettingsServiceImpl(thread.id, {
    getThread: async () => thread,
    peekModelCatalogs: () => [{ ...officialSource, models }],
    listSources: async () => [officialSource],
    listModels: async () => models,
    save: (_id: string, change: { model?: string; reasoningEffort?: string }) => {
      calls += 1;
      if (calls === 1) return Promise.resolve({ ...thread, model: change.model ?? thread.model, reasoningEffort: "high" });
      return secondSave.promise;
    },
  }, { store: proxy({ thread }), refresh: async () => {} });
  try {
    await settings.load();
    await settings.applyOptimistic({ modelSourceId: officialSource.value, model: "model-b" });
    const pending = settings.applyOptimistic({ reasoningEffort: "" });
    const sendWait = settings.prepareSend().then(() => {
      assert.equal(secondSettled, true, "prepareSend must not resolve before the follow-up save settles");
    });
    await new Promise(resolve => setTimeout(resolve, 5));
    secondSettled = true;
    secondSave.resolve({ ...thread, model: "model-b", reasoningEffort: "" });
    await sendWait;
    assert.equal((await pending).ok, true);
    assert.equal(settings.hasPendingSave(), false);
  } finally {
    secondSave.resolve(thread);
    settings.dispose();
  }
});

it("reopens task model and reasoning choices from the shared catalog before the Thread read returns", async () => {
  const root = createRoot(container);
  const thread = { ...catalogThread, reasoningEffort: "high" };
  const pendingThread = Promise.withResolvers<typeof thread>();
  const models = [
    { id: thread.model, name: "Cached Hydrogen", reasoningKnown: true, reasoningEfforts: [{ value: "high", label: "High" }, { value: "medium", label: "Medium" }] },
    { id: "another-model", name: "Cached alternative" },
  ];
  const modelSources = [{ modelSourceId: "official", kind: "official_subscription", agentKey: thread.agentKey, name: "Official" }];
  const catalog = { phase: "ready", refreshing: false, models };
  const sharedSources = {
    store: { sources: modelSources, modelCatalogs: { official: catalog } },
    readSources: async () => modelSources,
    readModels: async () => catalog,
  };
  const management = {
    agents: (computerId: string) => computerId === thread.agentComputerId
      ? [{ ref: { agentKey: thread.agentKey }, sources: sharedSources }]
      : [],
  };
  const dokod = { thread: { thread: () => pendingThread.promise } };
  const threadService = { store: proxy({ thread }), refresh: async () => {} };
  const reopen = () => createThreadSettingsService(thread.id, { dokod, management, thread: threadService });
  reopen().dispose();
  const settings = reopen();
  try {
    await act(async () => {
      void settings.load();
      root.render(h(TaskDetailConfiguration, { ...catalogTaskProps, thread, settings }));
    });
    const model = container.querySelector<HTMLButtonElement>('button[aria-label="assistant.settings.modelConfig.selectModelAria, Cached Hydrogen"]')!;
    assert.equal(model.textContent, "Cached Hydrogen");
    assert.notEqual(model.getAttribute("aria-busy"), "true");
    await act(async () => model.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    assert.ok([...document.querySelectorAll('[role="menuitemradio"]')].some(item => item.textContent === "Cached alternative"));
    await act(async () => document.querySelector('[role="menu"]')?.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ));
    // The closed menu hands focus back on a timer, which would close a popover opened before it.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

    const reasoning = container.querySelector<HTMLButtonElement>('button[aria-label="assistant.settings.modelConfig.selectReasoningAria"]')!;
    assert.equal(reasoning.disabled, false);
    await act(async () => reasoning.click());
    assert.equal(document.querySelector('[role="slider"]')?.getAttribute("aria-disabled"), "false");
  } finally {
    settings.dispose();
    pendingThread.resolve(thread);
    await act(async () => root.unmount());
  }
});

const officialSource: SettingsSource = { value: "official", label: "Official", kind: "official_subscription", agentKey: "" };

it("keeps cached model choices usable while the catalog revalidates", async () => {
  const thread = { ...catalogThread, readOnly: false };
  const sources = Promise.withResolvers<SettingsSource[]>();
  const models = Promise.withResolvers<SettingsModelChoice[]>();
  const cached = [{ value: thread.model, label: "Cached Hydrogen" }];
  const updated = [{ value: thread.model, label: "Updated Hydrogen" }];
  const threadService = {
    store: proxy({ thread, threadConfirmation: undefined as { sequence: number; thread: typeof thread } | undefined }),
    refresh: async () => {},
  };
  let getThreadCalls = 0;
  let confirmedCalls = 0;
  const settings = new ThreadSettingsServiceImpl(thread.id, {
    async getThread() { getThreadCalls += 1; return thread; },
    peekModelCatalogs: () => [{ ...officialSource, models: cached }],
    listSources: () => sources.promise,
    listModels: () => models.promise,
  }, threadService, () => { confirmedCalls += 1; });
  try {
    const loading = settings.load();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(getThreadCalls, 0, "load() with attached threadService must reuse known thread instead of issuing duplicate GET /v1/threads/{id}");
    assert.equal(settings.store.modelSourcesLoading, false);
    threadService.store.threadConfirmation = { sequence: nextThreadRequestSequence(), thread };
    assert.equal(confirmedCalls, 1, "first threadConfirmation must still invoke onConfirmed after pre-seeded load()");
    sources.resolve([officialSource]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settings.store.modelsLoading, false);
    assert.equal(settings.store.modelGroups[0].loading, false);
    assert.deepEqual(settings.store.modelGroups[0].models, cached);
    models.resolve(updated);
    await loading;
    assert.deepEqual(settings.store.modelGroups[0].models, updated);
    assert.equal(getThreadCalls, 0);
  } finally {
    settings.dispose();
  }
});

for (const targetChange of ["computer", "Agent"] as const) {
  it(`uses only the new model catalog after changing the ${targetChange}`, async () => {
    const thread = { ...catalogThread, readOnly: false };
    const next = {
      ...thread,
      agentComputerId: targetChange === "computer" ? "computer-2" : thread.agentComputerId,
      agentKey: targetChange === "Agent" ? "codex" : thread.agentKey,
    };
    const oldModels = Promise.withResolvers<SettingsModelChoice[]>();
    const nextModels = Promise.withResolvers<SettingsModelChoice[]>();
    const oldCached = [{ value: thread.model, label: "Old catalog" }];
    const nextCached = [{ value: thread.model, label: "New catalog" }];
    const isOld = (target: typeof thread) => target.agentComputerId === thread.agentComputerId && target.agentKey === thread.agentKey;
    const store = proxy({ thread, threadConfirmation: undefined as { sequence: number; thread: typeof thread } | undefined });
    const settings = new ThreadSettingsServiceImpl(thread.id, {
      async getThread() { return thread; },
      peekModelCatalogs: (target: typeof thread) => [{ ...officialSource, models: isOld(target) ? oldCached : nextCached }],
      listSources: async () => [officialSource],
      listModels: (target: typeof thread) => isOld(target) ? oldModels.promise : nextModels.promise,
    }, { store, refresh: async () => {} });
    try {
      const loading = settings.load();
      await new Promise(resolve => setImmediate(resolve));
      store.threadConfirmation = { sequence: nextThreadRequestSequence(), thread: next };
      assert.equal(settings.store.modelGroups[0]?.models?.[0]?.label, "New catalog");
      oldModels.resolve([{ value: thread.model, label: "Late old response" }]);
      await loading;
      assert.equal(settings.store.modelGroups[0]?.models?.[0]?.label, "New catalog");
      nextModels.resolve([{ value: thread.model, label: "Validated new catalog" }]);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(settings.store.modelGroups[0]?.models?.[0]?.label, "Validated new catalog");
    } finally {
      settings.dispose();
    }
  });
}

for (const outcome of ["found", "failed", "missing"] as const) {
  it(`waits for the current catalog before showing the model name (${outcome})`, async () => {
    const root = createRoot(container);
    const sources = Promise.withResolvers<SettingsSource[]>();
    const currentCatalog = Promise.withResolvers<SettingsModelChoice[]>();
    const otherCatalog = Promise.withResolvers<SettingsModelChoice[]>();
    const settings = new ThreadSettingsServiceImpl(catalogThread.id, {
      async getThread() { return { ...catalogThread, readOnly: false }; },
      listSources: () => sources.promise,
      listModels: (_target: unknown, sourceId: string) =>
        sourceId === catalogThread.modelSourceId ? currentCatalog.promise : otherCatalog.promise,
      save: () => assert.fail("opening the picker must not save the Thread"),
      moveExecution: () => assert.fail("opening the picker must not move execution"),
    });
    try {
      await act(async () => root.render(h(TaskDetailConfiguration, { ...catalogTaskProps, settings })));
      const button = container.querySelector<HTMLButtonElement>('button[aria-label="assistant.settings.modelConfig.selectModelAria"]')!;
      assert.equal(button.textContent, "", "the initial button must not guess a short name from the model ID");
      assert.equal(button.getAttribute("aria-busy"), "true");

      let loaded!: Promise<void>;
      await act(async () => {
        loaded = settings.load();
      });
      assert.equal(button.textContent, "", "the name stays pending while the sources are being listed");

      await act(async () => {
        sources.resolve([
          { value: catalogThread.modelSourceId, label: "Official", kind: "official_subscription", agentKey: catalogThread.agentKey },
          { value: "other", label: "Other", agentKey: catalogThread.agentKey },
        ]);
      });
      assert.equal(button.textContent, "", "the name stays pending while the current model source is loading");
      await act(async () => button.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      assert.ok(document.querySelector('[role="menu"]'));
      assert.equal(document.querySelector('[role="menuitemradio"][aria-checked="true"]'), null);

      await act(async () => {
        if (outcome === "failed") currentCatalog.reject(new Error("Catalog unavailable"));
        else currentCatalog.resolve(outcome === "found" ? [{ value: catalogThread.model, label: "Hydrogen" }] : []);
      });

      const expected = outcome === "found" ? "Hydrogen" : "4 Hydrogen";
      const assertModelLabel = () => {
        const visible = button.cloneNode(true) as HTMLElement;
        visible.querySelectorAll(".sr-only").forEach(node => node.remove());
        assert.equal(visible.textContent, expected);
        const fullName = outcome === "found" ? "Hydrogen" : "Gemini 4 Hydrogen";
        assert.equal(button.getAttribute("aria-label"), `assistant.settings.modelConfig.selectModelAria, ${fullName}`);
      };
      assertModelLabel();
      assert.notEqual(button.getAttribute("aria-busy"), "true");
      const selected = document.querySelector('[role="menuitemradio"][aria-checked="true"]');
      assert.equal(selected?.textContent ?? null, outcome === "found" ? expected : null);
      assert.equal(Boolean(document.querySelector('[role="alert"]')), outcome === "failed");

      await act(async () => {
        otherCatalog.resolve([]);
        await loaded;
      });
      assertModelLabel();
    } finally {
      settings.dispose();
      await act(async () => root.unmount());
    }
  });
}

for (const [label, overrides] of [
  ["no router callback", { onSwitchComputer: undefined }],
  ["archived task", { archived: true, onSwitchComputer: () => {} }],
  ["closed task", { thread: { ...catalogThread, status: "closed" }, onSwitchComputer: () => {} }],
  ["deleted computer", { thread: { ...catalogThread, readOnlyReason: "computer_deleted" }, onSwitchComputer: () => {} }],
  ["guest conversation", { thread: { ...catalogThread, readOnlyReason: "guest_conversation" }, onSwitchComputer: () => {} }],
  ["router thread", { thread: { ...catalogThread, origin: "router" }, onSwitchComputer: () => {} }],
] as const) {
  it(`degrades the Computer capsule to a static locked badge (${label})`, async () => {
    const root = createRoot(container);
    try {
      await act(async () => root.render(h(TaskDetailConfiguration, {
        ...catalogTaskProps,
        ...overrides,
      })));

      assert.equal(document.querySelector('[data-testid="task-detail-switch-computer"]'), null);
      const computerCapsule = container.querySelector(".dokod-home-task-detail__runtime-capsule--computer");
      assert.ok(computerCapsule);
      assert.equal(computerCapsule.tagName, "DIV");
      assert.match(
        computerCapsule.getAttribute("aria-label") ?? "",
        /assistant\.tasksRail\.computerLockedTooltip/,
      );
    } finally {
      await act(async () => root.unmount());
    }
  });
}

