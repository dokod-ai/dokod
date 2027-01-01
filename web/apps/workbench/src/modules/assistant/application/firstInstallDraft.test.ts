import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";
import type { ManagedAgentState } from "../../agent-management/contract.ts";
import { DokodServerError } from "@dokod/sdk";
import type { AssistantDraftPort } from "../ports/draft.ts";

const I18N_STUB_URL =
  "data:text/javascript,export function formatLocaleNumber(n){return String(n);} export function t(key){return key;} export function compareLocaleStrings(a,b){return a.localeCompare(b);} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toastErrors = []; export const toast = { error(m){toastErrors.push(m);}, info(){}, success(){} };";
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

const {
  ComposerDraftRegistry,
  ROUTER_SETUP_DRAFT_KEY,
  routerDraftKey,
} = await import("../../../shared/chat/composerDraftStore.ts");
const { workbenchDraftSlotConfig } = await import("../../../shared/chat/workbenchDraftSlotConfig.ts");
const { ThreadService } = await import("../../agent/application/threadService.ts");
const { AssistantDraftService } = await import("./draft-service.ts");
const { AssistantService } = await import("./assistant-service.ts");
const { HandoffListService } = await import("../../handoffs/application/handoffs-service.ts");
const { RouterConversationsService } = await import("./router-conversations-service.ts");
const { ComputersService } = await import("../../computers/application/computersService.ts");

const { ManagedAgent } = await import("../../agent-management/application/managedAgent.ts");
const { AgentDraftService } = await import("../../agent/application/agentDraftService.ts");

function makeRealPipelineHarness(options: {
  readonly uploadFile: (file: File, signal: AbortSignal) => Promise<string>;
  readonly existingMain?: boolean;
  readonly modelUnobserved?: boolean;
  readonly unconfirmedComputer?: boolean;
  readonly previouslyInstalled?: boolean;
  readonly initializeError?: string;
  readonly initializeReplyLost?: boolean;
}) {
  const acceptedInputs: Array<{ target: string; content: unknown[] }> = [];
  const managedByComputer = new Map<string, InstanceType<typeof ManagedAgent>[]>();
  const managementStore = proxy({
    sources: [] as unknown[],
    focus: "",
    focusedAgentKey: "",
    agentsByComputer: {} as Record<string, Record<string, ManagedAgentState>>,
    directory: {
      phase: "ready" as const,
      refreshing: false,
      error: "",
      catalog: [],
      defaultAgentKey: "codex",
    },
  });
  const directoryStore = proxy({
    directory: {
      phase: "ready" as const,
      synced: true,
      refreshing: false,
      error: "",
      computers: [] as Array<{ computerId: string; kind: string; name: string }>,
    },
    listed: { revision: 0, metrics: {} },
    activity: { creating: false, createError: "", deletingId: "", deleteError: "", renameTargetId: "", renameError: "" },
  });
  const target = { computerId: "first-computer", agentKey: "codex" };
  const source = { modelSourceId: "src-1", kind: "official_subscription", name: "Official account" };
  const model = { id: "gpt-5", name: "GPT-5" };
  const wire = {
    agentKey: target.agentKey,
    installationState: "not_installed",
    availability: { status: "unavailable", reason: "not_installed" },
    officialAccount: { state: "signed_out" },
    loginMethods: [{ id: "oauth", kind: "oauth" }],
  };
  let modelsObserved = !options.modelUnobserved;
  let bindingsReads = 0;
  let modelReads = 0;
  let beginLogin = Promise.withResolvers<unknown>();
  const port = {
    agentSources: async () => {
      bindingsReads++;
      const bound = agent.store.availability.status === "available";
      return { modelSources: bound ? [source] : [] };
    },
    sourceModels: async (_computerId: string, _agentKey: string, sourceId: string, force: boolean) => {
      assert.equal(sourceId, source.modelSourceId);
      assert.equal(force, false);
      modelReads++;
      if (!modelsObserved) throw new DokodServerError("Not observed yet", 200, "MODEL_CATALOG_UNOBSERVED");
      return { models: [model], defaultModelId: model.id, cached: true, observedAt: "2026-12-01T00:00:00Z" };
    },
    startAgentLogin: () => beginLogin.promise,
  };
  const computer = { computerId: target.computerId, kind: "cloud", name: "First computer" };
  let sourceReads = 0;
  // Creating the computer reads its Agents once; only later reads follow the login.
  let createReads = 0;
  let creates = 0;
  const faults = { refresh: "", create: "", start: false };
  const management = {
    store: managementStore,
    focus() {},
    agent: () => agent,
    agents: (computerId: string) => managedByComputer.get(computerId) ?? [],
    refreshComputer: async (computerId: string) => {
      assert.equal(computerId, target.computerId);
      sourceReads++;
      // This read may still observe the login report ahead of the bindings.
      agent.reconcile(wire as never, true, true, wire.availability.status === "available" ? [source] as never : []);
    },
    acceptSource: (item: unknown) => managementStore.sources.push(item),
  };
  const computerDirectory = {
    store: directoryStore,
    find: (id: string) => directoryStore.directory.computers.find((item) => item.computerId === id),
    refresh: async () => { directoryStore.directory.error = faults.refresh; },
    dismissCreateError: () => { directoryStore.activity.createError = ""; },
    createCloud: async () => {
      creates++;
      if (faults.create) {
        directoryStore.activity.createError = faults.create;
        return null;
      }
      registerComputer();
      return options.unconfirmedComputer ? null : computer;
    },
    started: async (id: string) =>
      faults.start ? null : directoryStore.directory.computers.find((item) => item.computerId === id) ?? null,
  };
  const agent = new ManagedAgent(target, wire as never, management as never, port as never, {} as never);
  agent.install = async () => { agent.store.operation = { phase: "submitting", kind: "install" }; };
  agent.reconcile(wire as never, true, true, []);
  const publishDirectory = (available: boolean, account = "signed_in") => {
    wire.availability = available ? { status: "available", reason: "" } : { status: "unavailable", reason: "no_source" };
    wire.officialAccount.state = account;
    agent.reconcile(wire as never, true, true, available ? [source] as never : []);
  };
  function registerComputer() {
    managedByComputer.set(computer.computerId, [agent]);
    managementStore.agentsByComputer[computer.computerId] = { codex: agent.store };
    directoryStore.directory.computers.push(computer);
  }

  const registryLifetime = new AbortController();
  const draftRegistry = new ComposerDraftRegistry({
    accountId: "first-install-test",
    lifetimeSignal: registryLifetime.signal,
    resolveSlotConfig: workbenchDraftSlotConfig,
  });
  const pendingSubmissionBox = { current: null };
  const agentDrafts = new Map<string, AgentDraftService>();
  const getAgentDraft = (computerId: string, agentKey: string): AgentDraftService | null => {
    const managed = (managedByComputer.get(computerId) ?? []).find(
      (a) => a.ref.agentKey === agentKey && a.store.availability.status === "available",
    );
    if (!managed) return null;
    const key = `${computerId}:${agentKey}`;
    const existing = agentDrafts.get(key);
    if (existing) return existing;
    const setupDraft = draftRegistry.get(ROUTER_SETUP_DRAFT_KEY);
    const draftAgent = new AgentDraftService(
      { computerId, agentKey },
      () => managed,
      setupDraft,
      () => null,
      pendingSubmissionBox,
    );
    agentDrafts.set(key, draftAgent);
    return draftAgent;
  };

  const draftPort: AssistantDraftPort = {
    computers: async () =>
      directoryStore.directory.computers.map((h) => ({
        value: h.computerId,
        label: h.name,
        computerLocation: "cloud" as const,
      })),
    preferredComputer: () => directoryStore.directory.computers[0]?.computerId ?? "",
    agents: (computerId) =>
      (managedByComputer.get(computerId) ?? [])
        .filter((a) => a.store.availability.status === "available")
        .map((a) => ({ value: a.ref.agentKey, label: a.label })),
    agent: (computerId, agentKey) => {
      const avail = (managedByComputer.get(computerId) ?? []).filter(
        (a) => a.store.availability.status === "available",
      );
      const chosen = agentKey
        ? avail.find((a) => a.ref.agentKey === agentKey)
        : avail[0];
      return chosen ? getAgentDraft(computerId, chosen.ref.agentKey) : null;
    },
    retainedAgent: () => null,
    pendingAgent: () => null,
    openComputers: () => {},
  };

  const draft = new AssistantDraftService(draftPort, draftRegistry.get(ROUTER_SETUP_DRAFT_KEY));
  const selection = { ...target, modelSourceId: "src-1", model: "gpt-5" };
  const main = { ...selection, routerConversationId: "main", status: "active", setupState: "ready", computerId: target.computerId };
  const side = { ...main, routerConversationId: "side" };
  let accountState = {
    mainRouterConversationId: options.existingMain ? "main" : "",
    routers: options.existingMain ? [main, side] : [],
    routersNextAfter: "",
    bindings: [],
    setupAvailable: true,
    setupState: "ready",
    routerProfile: null as typeof selection | null,
    routerProfileState: "uninitialized",
    pendingReports: [],
  };
  let activeTarget = main;
  const threads = new Map<string, InstanceType<typeof ThreadService>>();
  const observe = (id: string) => {
    let thread = threads.get(id);
    if (!thread) {
      thread = new ThreadService({
        uploadFile: options.uploadFile,
        routerInputs: {
          acceptInput: async (target: string, inputId: string, content: unknown[]) => {
            acceptedInputs.push({ target, content });
            return { inputId, threadId: id, state: "queued" };
          },
        },
        cancelQueuedInput: async () => {},
      } as never, { ...selection, agentComputerId: target.computerId, workspaceComputerId: target.computerId, id, origin: "router", status: "open" } as never, "client", () => {}, () => {}, () => false, "", undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, draftRegistry);
      thread.configureRouterConversation(id);
      thread.store.phase = "ready";
      threads.set(id, thread);
    }
    return { thread, settings: { store: proxy({ thread: null }), load: async () => {} }, dispose() {} };
  };
  const tabs = new RouterConversationsService(crypto.randomUUID());
  const service = new AssistantService({
    home: async (_signal: AbortSignal, id?: string) => {
      const router = id || accountState.mainRouterConversationId;
      return {
        assistant: accountState,
        routerConversation: router ? { id: router, status: "active" } : null,
        conversation: router ? { thread: { id: router } } : null,
        replies: [], handoffs: [], runLinks: [], guestConversations: [],
      };
    },
    get: async () => accountState,
    activeRouter: async (id: string) => id === "main" ? activeTarget : side,
    replies: async () => ({ replies: [], nextCursor: "" }),
    initialize: async (preferred: typeof selection) => {
      if (options.initializeError) throw new Error(options.initializeError);
      assert.deepEqual(preferred, selection);
      accountState = { ...accountState, mainRouterConversationId: "main", routers: [main] };
      if (options.initializeReplyLost) throw new Error("timed out");
      return accountState;
    },
  } as never, {
    observe: async (id: string) => observe(id), reconcileRouters() {}, dispose() {},
  } as never, new HandoffListService({
    listSnapshot: async () => ({ handoffs: [], runLinks: [] }),
    chain: async () => ({ handoffs: [], runLinks: [] }),
    get: async () => null,
    locate: async () => null,
  }), { id: crypto.randomUUID() } as never, draft, tabs, undefined, undefined, undefined, "", undefined, draftRegistry);
  if (options.previouslyInstalled) {
    registerComputer();
    managementStore.agentsByComputer[computer.computerId].claude = {
      management: { ...agent.store.management, state: "installed" }, operation: { phase: "idle" },
    } as ManagedAgentState;
  }
  const computers = new ComputersService(
    { accountSkills: {} } as never,
    computerDirectory as never,
    management as never,
    { onChanged: () => () => {} } as never,
  );
  return {
    service, computers, tabs, draft, target, agent, acceptedInputs, registerComputer,
    removeComputer: () => { directoryStore.directory.computers = []; },
    get sourceReads() { return sourceReads - createReads; },
    get bindingsReads() { return bindingsReads; },
    get modelReads() { return modelReads; },
    get creates() { return creates; },
    faults,
    startChatSetup(request = "Review the proposal", macId?: string, requestInComposer = false, resume = false) {
      return computers.startChatSetup("codex", {
        macId,
        resume,
        computerName: "First computer",
        request,
        requestInComposer,
        capture: () => request
          ? service.captureFirstInstallDraft(async () => {}, "", requestInComposer ? undefined : { starterText: request })
          : undefined,
      });
    },
    publishDirectory,
    publishModels() { modelsObserved = true; publishDirectory(true); },
    finishLogin() {
      beginLogin.resolve({ id: "new-login", state: "succeeded" });
      beginLogin = Promise.withResolvers();
    },
    configurePrimary: (agentKey: string, computerId = target.computerId) => {
      accountState = { ...accountState, routerProfile: { ...selection, computerId, agentKey }, routerProfileState: "configured" };
    },
    /** A second computer whose Claude Code is signed in. */
    registerOtherComputer() {
      const ref = { computerId: "other-computer", agentKey: "claude-code" };
      const ready = { ...wire, agentKey: ref.agentKey, installationState: "installed", availability: { status: "available", reason: "" }, officialAccount: { state: "signed_in" } };
      const other = new ManagedAgent(ref, ready as never, management as never, port as never, {} as never);
      other.reconcile(ready as never, true, true, [source] as never);
      managedByComputer.set(ref.computerId, [other]);
      managementStore.agentsByComputer[ref.computerId] = { [ref.agentKey]: other.store };
      directoryStore.directory.computers.push({ computerId: ref.computerId, kind: "local", name: "Other computer" });
      return ref;
    },
    changeExecution: () => { activeTarget = { ...main, computerId: "different-computer" }; },
    async install(route: "create_new" | "install_direct", fromSend = true) {
      const continuation = service.captureFirstInstallDraft(async () => {}, fromSend ? (options.existingMain ? "main" : "") : undefined);
      if (route === "create_new") {
        const before = sourceReads;
        assert.equal(await computers.createComputerWithAgents(["codex"], "First computer", {
          openLoginAfterInstall: true, continuation,
        }), true);
        createReads += sourceReads - before;
      } else {
        assert.equal(computers.installAgent(target, continuation), true);
      }
    },
    completeInstall() {
      wire.installationState = "installed";
      agent.store.operation = { phase: "idle" };
      publishDirectory(false, "signed_out");
    },
    dispose() {
      computers.dispose();
      service.dispose();
      tabs.dispose();
      for (const thread of threads.values()) thread.dispose();
      draft.dispose();
      for (const draftAgent of agentDrafts.values()) draftAgent.dispose();
      registryLifetime.abort();
      draftRegistry.dispose();
      agent.dispose();
    },
  };
}

const settled = () => new Promise<void>(resolve => setImmediate(resolve));
const file = () => new File(["proposal"], "proposal.pdf", { type: "application/pdf" });

for (const route of ["create_new", "install_direct"] as const) {
  for (const content of ["text", "attachment", "both", "empty"] as const) {
    it(`${route} waits through a signed-in Agent without sources and resumes a ${content} draft at most once`, async (t) => {
      t.mock.timers.enable({ apis: ["setTimeout"] });
      const app = makeRealPipelineHarness({ uploadFile: async () => "res-proposal", modelUnobserved: true });
      try {
        if (route === "install_direct") app.registerComputer();
        await app.service.load();
        if (content === "text" || content === "both") app.draft.changeText("Review the proposal");
        if (content === "attachment" || content === "both") app.draft.addFiles([file()]);
        await app.install(route);
        app.completeInstall();
        await settled();
        assert.deepEqual(app.computers.consumeFirstInstallLogin(), app.target);
        assert.equal(app.computers.consumeFirstInstallLogin(), null);
        app.agent.account.store.login = { id: "login", state: "succeeded" } as never;
        app.publishDirectory(false);
        await settled();
        assert.deepEqual(await app.agent.sources.readSources(), []);
        assert.equal(app.agent.sources.store.phase, "ready");
        assert.deepEqual(app.agent.sources.store.sources, []);
        assert.equal(app.acceptedInputs.length, 0);
        assert.equal(app.computers.store.firstInstallResumeHome, 0);
        const count = content === "empty" ? 0 : 1;
        assert.equal(app.sourceReads, count);
        t.mock.timers.tick(30_000);
        await settled();
        assert.equal(app.sourceReads, count, "No repeated directory reads");
        const cachedReads = app.bindingsReads;
        app.publishDirectory(true);
        await settled();
        assert.ok(app.bindingsReads > cachedReads, "A changed summary reloads source details even while the account is unchanged");
        assert.equal(app.modelReads, count);
        assert.equal(app.acceptedInputs.length, 0);
        assert.equal(app.service.store.firstInstallSendPending ?? false, Boolean(count));
        if (count) assert.equal(app.agent.sources.store.modelCatalogs["src-1"]?.errorCode, "MODEL_CATALOG_UNOBSERVED");
        app.publishModels();
        await settled();
        assert.equal(app.modelReads, count * 2);
        assert.equal(app.sourceReads, count);
        assert.equal(app.computers.store.firstInstallResumeHome, count);
        assert.equal(app.acceptedInputs.length, count);
        const delivered = JSON.stringify(app.acceptedInputs);
        assert.equal(delivered.includes("Review the proposal"), content === "text" || content === "both");
        assert.equal(delivered.includes("res-proposal"), content === "attachment" || content === "both");
        app.publishDirectory(true);
        await settled();
        assert.equal(app.acceptedInputs.length, count);
      } finally { app.dispose(); }
    });
  }
}

for (const outcome of ["cancel send", "edit text", "add attachment", "remove attachment", "install failed", "cancel login", "expired", "failed login", "lost login"] as const) {
  it(`${outcome} keeps the draft and prevents an old automated send`, async () => {
    const app = makeRealPipelineHarness({ uploadFile: async () => "res-never" });
    try {
      app.registerComputer();
      await app.service.load();
      app.draft.changeText("Keep my draft");
      app.draft.addFiles([file()]);
      await app.install("install_direct");
      switch (outcome) {
        case "cancel send": app.service.cancelFirstInstallDraft(); break;
        case "edit text": app.draft.changeText("Revised draft"); break;
        case "add attachment": app.draft.addFiles([new File(["new"], "new.txt")]); break;
        case "remove attachment": app.draft.removeAttachment(app.draft.store.attachments[0].id); break;
        case "install failed":
          app.agent.store.operation = { phase: "idle" };
          await settled();
          assert.equal(app.computers.store.firstInstallError, "assistant.errors.agentInstallFailed");
          break;
      }
      if (
        outcome === "cancel send" ||
        outcome === "edit text" ||
        outcome === "add attachment" ||
        outcome === "remove attachment"
      ) {
        await settled();
        assert.equal(
          app.service.store.firstInstallSendPending,
          false,
          `${outcome} must immediately cancel the pending first-install auto-send`,
        );
      }
      app.completeInstall();
      await settled();
      if (outcome !== "install failed") assert.deepEqual(app.computers.consumeFirstInstallLogin(), app.target);
      app.agent.account.store.login = { id: "first", state: "pending" };
      app.agent.store.operation = { phase: "running", kind: "login" };
      await settled();
      assert.equal(app.computers.store.firstInstallInstalling, false);
      if (outcome === "cancel login") app.agent.account.store.loginCancellationRevision++;
      if (outcome === "expired") app.agent.account.store.login = { id: "first", state: "expired" };
      if (outcome === "failed login") app.agent.account.store.login = { id: "first", state: "failed" };
      if (outcome === "lost login") app.agent.account.store.login = null;
      await settled();
      app.agent.store.operation = { phase: "idle" };
      app.agent.account.store.login = { id: "second", state: "succeeded" };
      app.agent.account.store.status = "signed_in";
      app.publishDirectory(true);
      await settled();
      assert.equal(app.acceptedInputs.length, 0);
      assert.equal(app.computers.store.firstInstallResumeHome, 0);
      assert.match(app.draft.store.text, /draft/);
    } finally { app.dispose(); }
  });
}

for (const targetChanged of [false, true]) {
  it(`resumes only the main conversation after signed-in reinstall (profile changed: ${targetChanged})`, async () => {
    const app = makeRealPipelineHarness({ uploadFile: async () => "res-main", existingMain: true });
    try {
      app.registerComputer();
      await app.service.load();
      const main = app.service.thread!;
      main.changeText("Main draft A");
      main.addFiles([file()]);
      await app.install("install_direct");
      const sideId = app.tabs.createDraft({ ...app.target, modelSourceId: "side-source", model: "side-model" } as never);
      app.service.composerDraft(routerDraftKey(sideId)).setText("Side draft B", { persist: true });
      app.service.selectTab("side");
      await settled();
      assert.equal(app.tabs.store.activeTabId, "side");
      const side = app.service.thread!;
      side.changeText("Existing side draft C");
      if (targetChanged) app.changeExecution();
      app.completeInstall();
      app.agent.account.store.status = "signed_in";
      app.publishDirectory(true);
      await settled();
      assert.equal(app.computers.store.firstInstallLogin, null);
      assert.equal(app.acceptedInputs.length, targetChanged ? 0 : 1);
      assert.equal(app.service.composerDraft(routerDraftKey(sideId)).store.text, "Side draft B");
      assert.equal(side.store.text, "Existing side draft C");
      if (!targetChanged) {
        assert.equal(app.acceptedInputs[0].target, "main");
        assert.match(JSON.stringify(app.acceptedInputs[0]), /Main draft A/);
        assert.match(JSON.stringify(app.acceptedInputs[0]), /res-main/);
        assert.doesNotMatch(JSON.stringify(app.acceptedInputs[0]), /Side draft B/);
      } else {
        assert.equal(main.store.text, "Main draft A");
      }
    } finally { app.dispose(); }
  });
}


it("keeps the captured setup draft intact in the unified router-setup slot without colliding with other draft slots", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "res-never" });
  try {
    app.registerComputer();
    await app.service.load();
    app.draft.changeText("New draft A");
    const sideDraftId = app.tabs.createDraft({ ...app.target, modelSourceId: "side-source", model: "side-model" } as never);
    app.service.composerDraft(routerDraftKey(sideDraftId)).setText("Old draft B", { persist: true });
    app.service.selectTab("");
    await app.install("install_direct");
    app.completeInstall();
    app.agent.account.store.status = "signed_in";
    app.publishDirectory(true);
    await settled();
    assert.equal(app.acceptedInputs.length, 1);
    assert.match(JSON.stringify(app.acceptedInputs[0]), /New draft A/);
    assert.doesNotMatch(JSON.stringify(app.acceptedInputs[0]), /Old draft B/);
    assert.equal(app.service.composerDraft(routerDraftKey(sideDraftId)).store.text, "Old draft B");
  } finally { app.dispose(); }
});

it("preserves a draft on an ordinary install when the Agent is already signed in", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "res-never" });
  try {
    app.registerComputer();
    await app.service.load();
    app.draft.changeText("Wait for me to send");
    await app.install("install_direct", false);
    app.completeInstall();
    app.agent.account.store.status = "signed_in";
    app.publishDirectory(true);
    await settled();
    assert.equal(app.acceptedInputs.length, 0);
    assert.equal(app.computers.store.firstInstallResumeHome, 0);
    assert.equal(app.draft.store.text, "Wait for me to send");
  } finally { app.dispose(); }
});


it("does not resume into a computer whose creation was never confirmed", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "res-never", unconfirmedComputer: true });
  try {
    await app.service.load();
    app.draft.changeText("Don't send to an unconfirmed computer");
    await app.install("create_new");
    app.completeInstall();
    app.agent.account.store.status = "signed_in";
    app.publishDirectory(true);
    await settled();
    assert.equal(app.computers.store.firstInstallLogin, null);
    assert.equal(app.computers.store.firstInstallResumeHome, 0);
    assert.deepEqual(app.acceptedInputs, []);
    assert.equal(app.draft.store.text, "Don't send to an unconfirmed computer");
  } finally { app.dispose(); }
});

it("does not open login or send a draft when adding an Agent to an already configured account", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "res-never", previouslyInstalled: true });
  try {
    await app.service.load();
    app.draft.changeText("Do not send");
    const draftIntent = app.service.captureFirstInstallDraft(async () => {}, "");
    assert.equal(app.computers.installAgent(app.target, draftIntent), false);
    app.completeInstall();
    await settled();
    assert.equal(app.computers.store.firstInstallLogin, null);
    assert.equal(app.computers.store.firstInstallResumeHome, 0);
    assert.equal(app.acceptedInputs.length, 0);
  } finally { app.dispose(); }
});


it("captures the preserved draft again on explicit install retry and sends once after login", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "res-retry" });
  try {
    app.registerComputer();
    await app.service.load();
    app.draft.changeText("Keep this for the install retry");
    app.draft.addFiles([file()]);
    await app.install("install_direct");
    app.agent.store.operation = { phase: "idle" };
    await settled();
    assert.equal(app.computers.store.firstInstallError, "assistant.errors.agentInstallFailed");
    assert.equal(app.service.store.firstInstallSendPending, false);
    assert.equal(app.acceptedInputs.length, 0);

    app.computers.prepareCreate();
    await app.install("install_direct", false);
    app.completeInstall();
    await settled();
    assert.deepEqual(app.computers.consumeFirstInstallLogin(), app.target);
    const login = app.agent.account.startLogin("oauth");
    app.publishDirectory(true);
    app.finishLogin();
    await login;
    await settled();

    assert.equal(app.acceptedInputs.length, 1);
    assert.match(JSON.stringify(app.acceptedInputs[0].content), /Keep this for the install retry/);
    assert.match(JSON.stringify(app.acceptedInputs[0].content), /res-retry/);
    app.publishDirectory(true);
    await settled();
    assert.equal(app.acceptedInputs.length, 1);
  } finally { app.dispose(); }
});

for (const oldState of ["failed", "expired"] as const) {
  it(`ignores an old ${oldState} attempt while a reinstalled Agent starts a new login`, async () => {
    const app = makeRealPipelineHarness({ uploadFile: async () => "res-never" });
    try {
      app.registerComputer();
      await app.service.load();
      app.agent.account.store.login = { id: "old-login", state: oldState } as never;
      app.draft.changeText("Send this after the new login");
      await app.install("install_direct");
      app.completeInstall();
      await settled();
      assert.deepEqual(app.computers.consumeFirstInstallLogin(), app.target);
      const login = app.agent.account.startLogin("oauth");
      await settled();
      assert.equal(app.agent.account.store.busy, "login");
      assert.equal(app.agent.account.store.login, null);
      assert.equal(app.service.store.firstInstallSendPending, true);
      assert.equal(app.acceptedInputs.length, 0);
      app.publishDirectory(true);
      app.finishLogin();
      await login;
      await settled();
      assert.equal(app.acceptedInputs.length, 1);
      assert.match(JSON.stringify(app.acceptedInputs[0].content), /Send this after the new login/);
    } finally { app.dispose(); }
  });
}


it("retains the main draft when execution changes while the model catalog is unobserved", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "res-never", existingMain: true, modelUnobserved: true });
  try {
    app.registerComputer();
    await app.service.load();
    const main = app.service.thread!;
    main.changeText("Keep this on the main conversation");
    await app.install("install_direct");
    app.completeInstall();
    await settled();
    assert.deepEqual(app.computers.consumeFirstInstallLogin(), app.target);
    app.agent.account.store.status = "signed_in";
    app.publishDirectory(true);
    await settled();
    assert.equal(app.agent.sources.store.modelCatalogs["src-1"].errorCode, "MODEL_CATALOG_UNOBSERVED");
    assert.equal(app.acceptedInputs.length, 0);
    app.changeExecution();
    app.publishModels();
    await settled();
    assert.equal(app.acceptedInputs.length, 0);
    assert.equal(app.computers.store.firstInstallResumeHome, 0);
    assert.equal(main.store.text, "Keep this on the main conversation");
  } finally { app.dispose(); }
});

it("preserves the draft when no model catalog is observed before the continuation expires", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const app = makeRealPipelineHarness({ uploadFile: async () => "res-never", modelUnobserved: true });
  try {
    app.registerComputer();
    await app.service.load();
    app.draft.changeText("Keep this if the catalog does not arrive");
    await app.install("install_direct");
    app.completeInstall();
    await settled();
    assert.deepEqual(app.computers.consumeFirstInstallLogin(), app.target);
    app.publishDirectory(true);
    await settled();
    assert.equal(app.service.store.firstInstallSendPending, true);
    assert.equal(app.modelReads, 1);

    t.mock.timers.tick(60_001);
    await settled();
    assert.equal(app.service.store.firstInstallSendPending, false);
    assert.equal(app.modelReads, 1);
    assert.equal(app.acceptedInputs.length, 0);

    app.publishModels();
    await settled();
    assert.equal(app.acceptedInputs.length, 0);
    assert.equal(app.draft.store.text, "Keep this if the catalog does not arrive");
  } finally { app.dispose(); }
});

it("the conversation's setup creates one computer after an Agent is picked and sends the request once", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "" });
  try {
    await app.service.load();
    await app.startChatSetup();
    assert.equal(app.creates, 0, "Nothing is created before a computer was chosen");
    app.computers.chooseChatSetupPlace("cloud");
    assert.equal(app.creates, 0);
    await Promise.all([app.startChatSetup(), app.startChatSetup()]);
    assert.equal(app.creates, 1);
    assert.equal(app.computers.store.chatSetup?.phase, "installing");
    app.completeInstall();
    await settled();
    assert.equal(app.computers.store.chatSetup?.phase, "sign_in");
    assert.equal(app.computers.store.firstInstallLogin, null, "The sign-in page only opens on a click");

    app.computers.openChatSetupLogin();
    assert.deepEqual(app.computers.consumeFirstInstallLogin(), app.target);
    // Looking around or giving a sign-in up does not end the wait.
    app.computers.cancelFirstInstallLogin();
    app.agent.account.store.login = { id: "login", state: "cancelled" } as never;
    await settled();
    assert.equal(app.computers.store.chatSetup?.phase, "sign_in");

    app.publishDirectory(true);
    await settled();
    assert.equal(app.computers.store.chatSetup?.phase, "ready");
    assert.equal(app.computers.store.chatSetup?.requestReturned, false);
    assert.equal(app.computers.store.firstInstallResumeHome, 1);
    assert.equal(app.acceptedInputs.length, 1);
    assert.match(JSON.stringify(app.acceptedInputs[0].content), /Review the proposal/);
    app.publishDirectory(true);
    await settled();
    assert.equal(app.acceptedInputs.length, 1);
    assert.equal(app.computers.store.firstInstallResumeHome, 1);
  } finally { app.dispose(); }
});

for (const [primary, sent] of [["claude-code", 0], ["codex", 1]] as const) {
  it(`the conversation's setup of codex sends ${sent} requests after ${primary} became the primary meanwhile`, async () => {
    const app = makeRealPipelineHarness({ uploadFile: async () => "" });
    try {
      await app.service.load();
      app.computers.chooseChatSetupPlace("cloud");
      await app.startChatSetup();
      app.completeInstall();
      await settled();
      assert.equal(app.computers.store.chatSetup?.phase, "sign_in");
      app.configurePrimary(primary);
      app.publishDirectory(true);
      await settled();
      assert.equal(app.computers.store.chatSetup?.phase, "ready");
      assert.equal(app.acceptedInputs.length, sent);
      assert.equal(app.computers.store.chatSetup?.requestReturned, !sent);
    } finally { app.dispose(); }
  });
}

it("hands the request back when another primary is known only from the setup's reply", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "", modelUnobserved: true });
  try {
    await app.service.load();
    app.computers.chooseChatSetupPlace("cloud");
    await app.startChatSetup();
    app.completeInstall();
    app.publishDirectory(true);
    await settled();
    app.configurePrimary("claude-code");
    app.publishModels();
    await settled();
    await settled();
    assert.equal(app.acceptedInputs.length, 0);
    assert.equal(app.service.thread?.store.text, "Review the proposal");
  } finally { app.dispose(); }
});

it("keeps a draft with files when another primary is known only from the setup's reply", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "res-never", modelUnobserved: true });
  try {
    app.registerComputer();
    await app.service.load();
    app.draft.changeText("Review the proposal");
    app.draft.addFiles([file()]);
    await app.install("install_direct");
    app.completeInstall();
    app.publishDirectory(true);
    await settled();
    app.configurePrimary("claude-code");
    app.publishModels();
    await settled();
    await settled();
    assert.equal(app.acceptedInputs.length, 0);
    assert.equal(app.service.store.returnedDraft, true);
    app.service.restoreInitialDraft();
    assert.equal(app.service.thread?.store.text, "Review the proposal");
    assert.deepEqual(app.service.thread?.store.attachments.map((item) => item.name), ["proposal.pdf"]);
  } finally { app.dispose(); }
});

it("sends nothing on a retry when another Agent became the primary before it", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "" });
  try {
    await app.service.load();
    app.computers.chooseChatSetupPlace("cloud");
    app.faults.refresh = "offline";
    await app.startChatSetup();
    assert.equal(app.computers.store.chatSetup?.phase, "failed");
    app.configurePrimary("claude-code");
    await app.service.refresh();
    app.faults.refresh = "";
    await app.startChatSetup();
    app.completeInstall();
    app.publishDirectory(true);
    await settled();
    assert.equal(app.acceptedInputs.length, 0);
    assert.equal(app.computers.store.chatSetup?.requestReturned, true);
  } finally { app.dispose(); }
});

it("takes a returned draft and its files along to the primary's computer", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "res-never" });
  try {
    app.registerComputer();
    await app.service.load();
    app.draft.changeText("Review the proposal");
    app.draft.addFiles([file()]);
    await app.install("install_direct");
    app.completeInstall();
    await settled();
    const other = app.registerOtherComputer();
    app.configurePrimary(other.agentKey, other.computerId);
    app.publishDirectory(true);
    await settled();
    await settled();
    await app.service.refresh();
    await settled();
    assert.equal(app.acceptedInputs.length, 0);
    assert.equal(app.draft.store.selection.computerId, other.computerId);
    assert.equal(app.draft.store.text, "Review the proposal");
    assert.deepEqual(app.draft.store.attachments.map((item) => item.name), ["proposal.pdf"]);
  } finally { app.dispose(); }
});

it("hands a typed request back in the composer of the primary's computer", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "" });
  try {
    await app.service.load();
    app.computers.chooseChatSetupPlace("cloud");
    await app.startChatSetup();
    app.completeInstall();
    await settled();
    const other = app.registerOtherComputer();
    app.configurePrimary(other.agentKey, other.computerId);
    app.publishDirectory(true);
    await settled();
    await settled();
    app.service.changeText(app.computers.takeReturnedChatSetupRequest());
    await app.service.refresh();
    await settled();
    assert.equal(app.acceptedInputs.length, 0);
    assert.equal(app.draft.store.selection.computerId, other.computerId);
    assert.equal(app.draft.store.text, "Review the proposal");
  } finally { app.dispose(); }
});

it("retrying the conversation's setup keeps the request and never adds a second computer", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "" });
  try {
    await app.service.load();
    app.computers.chooseChatSetupPlace("cloud");
    app.faults.refresh = "offline";
    await app.startChatSetup();
    assert.equal(app.creates, 0, "Without a current list nothing is created");
    assert.equal(app.computers.store.chatSetup?.failedStep, "create");
    assert.equal(app.computers.store.chatSetup?.error, "offline");

    app.faults.refresh = "";
    app.faults.create = "no capacity";
    await app.startChatSetup();
    assert.equal(app.creates, 1);
    assert.equal(app.computers.store.chatSetup?.error, "no capacity");

    app.faults.create = "";
    app.faults.start = true;
    await app.startChatSetup();
    assert.equal(app.creates, 2);
    assert.equal(app.computers.store.chatSetup?.error, "assistant.chatSetup.startTimedOut");

    app.faults.start = false;
    await app.startChatSetup();
    assert.equal(app.creates, 2, "The computer that was slow to start is used");
    app.agent.store.operation = { phase: "idle" };
    await settled();
    assert.equal(app.computers.store.chatSetup?.failedStep, "install");

    await app.startChatSetup();
    assert.equal(app.creates, 2);
    app.completeInstall();
    app.publishDirectory(true);
    await settled();
    assert.equal(app.computers.store.chatSetup?.phase, "ready");
    assert.equal(app.acceptedInputs.length, 1);
  } finally { app.dispose(); }
});

it("the conversation's setup on a connected Mac creates nothing and sends the request once", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "" });
  try {
    app.registerComputer();
    await app.service.load();
    app.computers.chooseChatSetupPlace("mac");
    await app.startChatSetup("Review the proposal", app.target.computerId);
    app.completeInstall();
    app.publishDirectory(true);
    await settled();
    assert.equal(app.creates, 0);
    assert.equal(app.computers.store.chatSetup?.phase, "ready");
    assert.equal(app.acceptedInputs.length, 1);
  } finally { app.dispose(); }
});

it("a declined or request-free setup sends nothing", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "" });
  try {
    await app.service.load();
    app.computers.chooseChatSetupPlace("cloud");
    app.computers.declineChatSetup(true);
    assert.equal(app.computers.store.chatSetupDeclined, true);
    await app.startChatSetup();
    assert.equal(app.creates, 0);
    app.computers.chooseChatSetupPlace("cloud");
    assert.equal(app.computers.store.chatSetupDeclined, false);
    await app.startChatSetup("");
    app.completeInstall();
    app.publishDirectory(true);
    await settled();
    assert.equal(app.computers.store.chatSetup?.phase, "ready");
    assert.equal(app.computers.store.chatSetup?.requestReturned, false);
    assert.equal(app.acceptedInputs.length, 0);
  } finally { app.dispose(); }
});

it("hands the request back when the Agent does not become usable in time", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const app = makeRealPipelineHarness({ uploadFile: async () => "" });
  try {
    await app.service.load();
    app.computers.chooseChatSetupPlace("cloud");
    await app.startChatSetup();
    app.completeInstall();
    app.publishDirectory(false);
    await settled();
    assert.equal(app.computers.store.chatSetup?.phase, "starting");
    t.mock.timers.tick(61_000);
    await settled();
    assert.equal(app.computers.store.chatSetup?.requestReturned, true);
    assert.equal(app.computers.takeReturnedChatSetupRequest(), "Review the proposal");
    assert.equal(app.computers.takeReturnedChatSetupRequest(), "");
    app.publishDirectory(true);
    await settled();
    assert.equal(app.acceptedInputs.length, 0);
  } finally { app.dispose(); }
});

it("keeps the request in the composer when its conversation cannot be set up", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "", initializeError: "refused" });
  try {
    await app.service.load();
    app.computers.chooseChatSetupPlace("cloud");
    await app.startChatSetup();
    app.completeInstall();
    app.publishDirectory(true);
    await settled();
    await settled();
    assert.equal(app.acceptedInputs.length, 0);
    assert.equal(app.draft.store.text, "Review the proposal");
  } finally { app.dispose(); }
});

it("puts the request in the new conversation's composer when only the setup reply was lost", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "", initializeReplyLost: true });
  try {
    await app.service.load();
    app.computers.chooseChatSetupPlace("cloud");
    await app.startChatSetup();
    app.completeInstall();
    app.publishDirectory(true);
    await settled();
    await settled();
    assert.equal(app.acceptedInputs.length, 0);
    assert.equal(app.service.thread?.store.text, "Review the proposal");
  } finally { app.dispose(); }
});

it("moves what was prepared while waiting to the new conversation when only the setup reply was lost", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "", initializeReplyLost: true });
  try {
    await app.service.load();
    app.computers.chooseChatSetupPlace("cloud");
    await app.startChatSetup();
    app.service.changeText("Then compare these");
    app.draft.addFiles([new File(["x"], "notes.txt", { type: "text/plain" })]);
    app.completeInstall();
    app.publishDirectory(true);
    await settled();
    await settled();
    assert.equal(app.acceptedInputs.length, 0);
    assert.equal(app.service.thread?.store.text, "Review the proposal\nThen compare these");
    assert.deepEqual(app.service.thread?.store.attachments.map((item) => item.name), ["notes.txt"]);
    assert.equal(app.draft.store.attachments.length, 0);
  } finally { app.dispose(); }
});

it("ends the wait when a sign-in succeeded but the Agent list never shows it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const app = makeRealPipelineHarness({ uploadFile: async () => "" });
  try {
    await app.service.load();
    app.computers.chooseChatSetupPlace("cloud");
    await app.startChatSetup();
    app.completeInstall();
    await settled();
    assert.equal(app.computers.store.chatSetup?.phase, "sign_in");
    app.agent.account.store.login = { id: "login", state: "succeeded" } as never;
    await settled();
    assert.equal(app.computers.store.chatSetup?.phase, "starting");
    t.mock.timers.tick(61_000);
    await settled();
    assert.equal(app.computers.store.chatSetup?.phase, "ready");
    assert.equal(app.computers.takeReturnedChatSetupRequest(), "Review the proposal");
  } finally { app.dispose(); }
});

/** A setup whose install was reported as failed, although it finished afterwards. */
async function lateInstall(app: ReturnType<typeof makeRealPipelineHarness>) {
  await app.service.load();
  app.computers.chooseChatSetupPlace("cloud");
  await app.startChatSetup();
  app.agent.store.operation = { phase: "idle" };
  await settled();
  assert.equal(app.computers.store.chatSetup?.failedStep, "install");
  let installs = 0;
  app.agent.install = async () => { installs++; };
  return {
    resume: () => app.startChatSetup(undefined, undefined, false, true),
    get installs() { return installs; },
  };
}

it("going on after a late install needs no computer list and sends the request once", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "" });
  try {
    const late = await lateInstall(app);
    app.completeInstall();
    app.faults.refresh = "offline";
    await late.resume();
    assert.equal(app.computers.store.chatSetup?.phase, "sign_in");
    app.publishDirectory(true);
    await settled();
    assert.equal(app.computers.store.chatSetup?.phase, "ready");
    assert.equal(app.acceptedInputs.length, 1);
    assert.equal(app.creates, 1);
    assert.equal(late.installs, 0);
  } finally { app.dispose(); }
});

it("going on after a late install reads the Agents once, signed in or not", async () => {
  for (const signedIn of [true, false]) {
    const app = makeRealPipelineHarness({ uploadFile: async () => "" });
    try {
      const late = await lateInstall(app);
      app.completeInstall();
      if (signedIn) app.publishDirectory(false);
      const before = app.sourceReads;
      await late.resume();
      assert.equal(app.computers.store.chatSetup?.phase, signedIn ? "starting" : "sign_in");
      assert.equal(app.sourceReads - before, 1);
    } finally { app.dispose(); }
  }
});

it("going on after a late install never creates or installs without a click", async () => {
  for (const gone of ["computer", "agent"]) {
    const app = makeRealPipelineHarness({ uploadFile: async () => "" });
    try {
      const late = await lateInstall(app);
      if (gone === "computer") {
        app.completeInstall();
        app.removeComputer();
      }
      await late.resume();
      await settled();
      // Without its computer the conversation asks again; without the Agent the failure keeps its retry.
      assert.equal(app.computers.store.chatSetup?.phase, gone === "computer" ? undefined : "failed");
      assert.equal(app.creates, 1);
      assert.equal(late.installs, 0);
      assert.equal(app.acceptedInputs.length, 0);
    } finally { app.dispose(); }
  }
});

for (const ended of ["before", "after"]) {
  it(`counts a sign-in begun during a late install that succeeded ${ended} the setup went on`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
    const app = makeRealPipelineHarness({ uploadFile: async () => "" });
    try {
      const late = await lateInstall(app);
      app.completeInstall();
      const login = (state: string) => { app.agent.account.store.login = { id: "login", state } as never; };
      login(ended === "before" ? "succeeded" : "pending");
      await late.resume();
      login("succeeded");
      await settled();
      assert.equal(app.computers.store.chatSetup?.phase, "starting");
      t.mock.timers.tick(61_000);
      await settled();
      assert.equal(app.computers.store.chatSetup?.phase, "ready");
      assert.equal(app.computers.takeReturnedChatSetupRequest(), "Review the proposal");
      assert.equal(app.acceptedInputs.length, 0);
    } finally { app.dispose(); }
  });
}

it("counts a sign-in already under way when the Agent was picked", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "" });
  try {
    app.registerComputer();
    await app.service.load();
    app.completeInstall();
    app.agent.account.store.login = { id: "login", state: "pending" } as never;
    app.computers.chooseChatSetupPlace("mac");
    await app.startChatSetup("Review the proposal", app.target.computerId);
    assert.equal(app.computers.store.chatSetup?.phase, "sign_in");
    app.agent.account.store.login = { id: "login", state: "succeeded" } as never;
    await settled();
    assert.equal(app.computers.store.chatSetup?.phase, "starting");
  } finally { app.dispose(); }
});

it("never brings back what the user removed from a request kept in the composer", async () => {
  const app = makeRealPipelineHarness({ uploadFile: async () => "" });
  try {
    await app.service.load();
    app.service.changeText("Email the customer");
    app.computers.chooseChatSetupPlace("cloud");
    await app.startChatSetup("Email the customer", undefined, true);
    app.service.changeText("Only check the file");
    app.completeInstall();
    app.publishDirectory(true);
    await settled();
    assert.equal(app.acceptedInputs.length, 0);
    assert.equal(app.computers.store.chatSetup?.requestReturned, true);
    assert.equal(app.computers.takeReturnedChatSetupRequest(), "");
    assert.equal(app.draft.store.text, "Only check the file");
  } finally { app.dispose(); }
});
