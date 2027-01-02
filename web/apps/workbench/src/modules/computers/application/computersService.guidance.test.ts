import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DokodServerError } from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import type { ConnectorAccount } from "../domain/connector";
import type { ConnectorDirectoryItem, ConnectorDirectoryPage } from "../domain/connector";
import type { ComputerPort } from "../ports/computerPort";
import type { AgentManagementService } from "../../agent-management/contract";
import type { IComputerDirectory } from "../../computer-directory/contract";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function compareLocaleStrings(a, b){return a.localeCompare(b);}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = { error() {}, success() {} };";
const IMAGE_PRELOAD_STUB_URL =
  "data:text/javascript,export async function preloadChatImageUrl(){}";
const GITHUB_STUB_URL =
  "data:text/javascript,export async function connectGitHub(){} export function githubConnectionError(e){return String(e);}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/imagePreloadCache")) {
      return { url: IMAGE_PRELOAD_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/githubConnection")) {
      return { url: GITHUB_STUB_URL, shortCircuit: true };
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
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith(".ts") && !parsed.pathname.includes("/node_modules/")) {
        const filePath = fileURLToPath(parsed);
        const transformed = esbuild.transformSync(readFileSync(filePath, "utf8"), {
          loader: "ts",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return { format: "module", source: transformed.code, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const { ComputersService } = await import("./computersService.ts");

/** A synced computer directory; a create appends `created`. Unexpected calls fail. */
function makeComputerDirectory(
  computers: { computerId: string; kind: string; status: string }[] = [],
  created?: { computerId: string; kind: string; status: string },
): IComputerDirectory {
  const store = proxy({
    directory: { phase: "ready", synced: true, refreshing: false, error: "", computers },
    listed: { revision: 0, metrics: {} },
    activity: { creating: false, createError: "", deletingId: "", deleteError: "", renameTargetId: "", renameError: "" },
  });
  return {
    store,
    find: (id: string) => store.directory.computers.find((item) => item.computerId === id),
    createCloud: async () => {
      if (!created) assert.fail("unexpected computer create");
      store.directory.computers.push(created);
      return created;
    },
    started: async (id: string) => store.directory.computers.find((item) => item.computerId === id) ?? null,
  } as unknown as IComputerDirectory;
}

const accountSkillUpdates = {
  onChanged: () => () => {},
  onForeground: () => assert.fail("Connectors should not activate the Skill list"),
};

describe("ComputersService first-install login", () => {
  function setup(existingComputer = false, previouslyInstalled = false) {
    const ref = { computerId: "new-computer", agentKey: "codex" };
    const computer = { computerId: ref.computerId, kind: "cloud", status: "ready" };
    const directory = makeComputerDirectory(existingComputer ? [computer] : [], computer);
    const store = proxy({
      directory: { phase: "ready" },
      agentsByComputer: {} as Record<string, unknown>,
      focusedAgentKey: "",
    });
    const makeAgent = (agentRef: typeof ref, installed = false) => ({
      ref: agentRef,
      store: proxy({
        management: { state: installed ? "installed" : "not_installed", account: "signed_out" },
        availability: { status: "unavailable" },
        operation: { phase: "idle", kind: "install" },
        action: null as { kind: string; state: string; expiresAt?: string } | null,
      }),
      account: {
        store: proxy({ status: "signed_out", unsupported: false, loginMethods: [{ id: "oauth" }], login: null as { state: string } | null, busy: "" }),
      },
      install: async () => { agentsByKey[agentRef.agentKey].store.operation.phase = "submitting"; },
    });
    const agent = makeAgent(ref, previouslyInstalled);
    const agentsByKey: Record<string, ReturnType<typeof makeAgent>> = { [ref.agentKey]: agent };
    store.agentsByComputer[computer.computerId] = { [ref.agentKey]: agent.store };
    const management = {
      store,
      focus() {},
      agent: (r: typeof ref) => agentsByKey[r.agentKey] ?? agent,
      agents: () => Object.values(agentsByKey),
      refreshComputer: async () => {},
    } as unknown as AgentManagementService;
    const service = new ComputersService(
      makePort({ directory: async () => assert.fail("Agent install should not read Connector directory") }),
      directory,
      management,
      accountSkillUpdates,
    );
    const addAgent = (agentKey: string) => {
      const next = makeAgent({ computerId: computer.computerId, agentKey });
      agentsByKey[agentKey] = next;
      (store.agentsByComputer[computer.computerId] as Record<string, unknown>)[agentKey] = next.store;
      return next;
    };
    return { agent, addAgent, directory, ref, service, store };
  }

  it("allows installing another Agent while the first Agent is still installing without replacing first-install login", async () => {
    const { agent: firstAgent, addAgent, ref: firstRef, service } = setup(true);
    const secondAgent = addAgent("claude-code");
    const secondRef = secondAgent.ref;

    let extraContinuationCancelled = false;
    try {
      assert.equal(service.installAgent(firstRef), true);
      assert.equal(firstAgent.store.operation.phase, "submitting");
      assert.equal(service.store.firstInstallInstalling, true);

      assert.equal(
        service.installAgent(secondRef, {
          signal: new AbortController().signal,
          sendWithoutLogin: false,
          ready: async () => assert.fail("Second concurrent install must not hijack draft continuation"),
          cancel: () => { extraContinuationCancelled = true; },
        }),
        false,
      );
      assert.equal(secondAgent.store.operation.phase, "submitting");
      assert.equal(extraContinuationCancelled, true);

      // Even if the second Agent finishes first, first-install login stays bound to the first Agent.
      secondAgent.store.operation.phase = "idle";
      secondAgent.store.management.state = "installed";
      await Promise.resolve();
      assert.equal(service.consumeFirstInstallLogin(), null);

      firstAgent.store.operation.phase = "idle";
      firstAgent.store.management.state = "installed";
      await Promise.resolve();
      assert.deepEqual(service.consumeFirstInstallLogin(), firstRef);
    } finally {
      service.dispose();
    }
  });

  it("tracks first login when installing directly on an existing empty computer", async () => {
    const { agent, ref, service } = setup(true);
    try {
      assert.equal(service.installAgent(ref), true);
      assert.equal(service.store.firstInstallInstalling, true);
      assert.equal(service.consumeFirstInstallLogin(), null);
      agent.store.operation.phase = "idle";
      agent.store.management.state = "installed";
      await Promise.resolve();
      assert.deepEqual(service.consumeFirstInstallLogin(), ref);
      agent.account.store.status = "signed_in";
      await Promise.resolve();
      assert.deepEqual(service.consumeFirstInstallSignedIn(), ref);
      assert.equal(service.consumeFirstInstallSignedIn(), null);
    } finally {
      service.dispose();
    }
  });

  it("installs only once the new computer's first start ends", async () => {
    const { agent, directory, service } = setup();
    let finishStart!: (record: unknown) => void;
    (directory as { started: unknown }).started = () => new Promise((resolve) => { finishStart = resolve; });
    try {
      const creating = service.createComputerWithAgents(["codex"], "Computer 1");
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(agent.store.operation.phase, "idle", "no install while the computer is still starting");
      finishStart(directory.find("new-computer"));
      assert.equal(await creating, true);
      assert.equal(agent.store.operation.phase, "submitting");
    } finally {
      service.dispose();
    }
  });

  it("starts no install when the new computer's start fails, it is deleted or the start deadline passes", async () => {
    const { agent, directory, service } = setup();
    (directory as { started: unknown }).started = async () => null;
    try {
      assert.equal(await service.createComputerWithAgents(["codex"], "Computer 1"), false);
      assert.equal(agent.store.operation.phase, "idle");
      assert.equal(service.store.pendingComputer, null);
    } finally {
      service.dispose();
    }
  });

  it("waits for installation to finish and consumes the exact target once", async () => {
    const { agent, ref, service } = setup();
    try {
      assert.equal(await service.createComputerWithAgents(["codex"], "Computer 1", { openLoginAfterInstall: true }), true);
      assert.equal(service.store.firstInstallInstalling, true);
      assert.equal(service.consumeFirstInstallLogin(), null);
      agent.store.action = { kind: "install", state: "pending", expiresAt: new Date(Date.now() + 60_000).toISOString() };
      agent.store.management.state = "installed";
      agent.store.operation.phase = "idle";
      await Promise.resolve();
      assert.equal(service.store.firstInstallLogin, null);

      agent.store.action = { kind: "install", state: "succeeded" };
      await Promise.resolve();
      assert.equal(service.store.firstInstallInstalling, false);
      assert.deepEqual(service.store.firstInstallLogin, ref);
      assert.deepEqual(service.consumeFirstInstallLogin(), ref);
      agent.store.operation.phase = "idle";
      await Promise.resolve();
      assert.equal(service.consumeFirstInstallLogin(), null);
      agent.account.store.busy = "login";
      agent.account.store.login = { state: "pending" };
      agent.account.store.status = "signed_in";
      await Promise.resolve();
      assert.equal(service.consumeFirstInstallSignedIn(), null);
      agent.account.store.login = { state: "succeeded" };
      agent.account.store.busy = "";
      await Promise.resolve();
      assert.deepEqual(service.consumeFirstInstallSignedIn(), ref);
      assert.equal(service.consumeFirstInstallSignedIn(), null);
    } finally {
      service.dispose();
    }
  });

  it("releases a pending install that expires without another action report", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
    const { agent, ref, service } = setup(true);
    try {
      assert.equal(service.installAgent(ref), true);
      agent.store.action = { kind: "install", state: "pending", expiresAt: new Date(Date.now() + 1000).toISOString() };
      agent.store.operation.phase = "idle";
      await Promise.resolve();
      t.mock.timers.tick(1000);
      assert.equal(service.store.firstInstallInstalling, false);
      assert.match(service.store.firstInstallError, /INSTALLATION_TIMEOUT/);
      assert.equal(service.consumeFirstInstallLogin(), null);
    } finally { service.dispose(); }
  });

  for (const outcome of ["already signed in", "already available", "installation failed", "appended install"]) {
    it(`clears or skips the login intent when ${outcome}`, async () => {
      const { agent, service } = setup();
      try {
        await service.createComputerWithAgents(["codex"], "Computer 1", { openLoginAfterInstall: outcome !== "appended install" });
        agent.store.operation.phase = "idle";
        if (outcome === "installation failed") {
          agent.store.action = { kind: "install", state: "failed" };
        } else {
          agent.store.management.state = "installed";
          if (outcome === "already signed in") agent.account.store.status = "signed_in";
          if (outcome === "already available") agent.store.availability.status = "available";
        }
        await Promise.resolve();
        assert.equal(service.store.firstInstallLogin, null);
        if (outcome === "already signed in") agent.store.availability.status = "available";
        await Promise.resolve();
        agent.account.store.status = "signed_out";
        agent.store.availability.status = "unavailable";
        agent.store.management.state = "installed";
        agent.store.action = { kind: "install", state: "succeeded" };
        await Promise.resolve();
        assert.equal(service.consumeFirstInstallLogin(), null);
      } finally {
        service.dispose();
      }
    });
  }
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeDirectoryItem(key: string, displayName: string, description = ""): ConnectorDirectoryItem {
  return {
    key,
    displayName,
    description,
    iconUrl: "",
    implementation: "mcp",
    authorizationKind: "oauth",
    authorizationState: "",
    authorizationId: "",
    accounts: [],
    categories: ["productivity"],
    hasHostPackage: true,
    featured: false,
  };
}

function makeManagementStub(): AgentManagementService {
  const store = proxy({
    directory: { phase: "ready" },
    agentsByComputer: {},
    focusedAgentKey: "",
  });
  return {
    store,
    focus() {},
  } as unknown as AgentManagementService;
}

function makePort(handlers: {
  directory: ComputerPort["directory"];
  accountConnectors?: ComputerPort["accountConnectors"];
}): ComputerPort {
  return {
    directory: handlers.directory,
    accountConnectors: handlers.accountConnectors ?? (async () => []),
    setConnectorEnabled: async () => {
      throw new Error("unexpected");
    },
    beginAuthorization: async () => {
      throw new Error("unexpected");
    },
    authorization: async () => null,
    disconnectAuthorization: async () => undefined,
    setDefaultAuthorization: async () => undefined,
    updateAuthorizationLabel: async () => undefined,
    githubConnectionConnection: async () => ({
      userId: "",
      status: "disconnected" as const,
      login: "",
      enabled: true,
      manageUrl: "",
      scopes: [],
      revision: "0",
    }),
    verifyGitHubConnection: async () => ({
      userId: "",
      status: "disconnected" as const,
      login: "",
      enabled: true,
      manageUrl: "",
      scopes: [],
      revision: "0",
    }),
    authorizeGitHubConnection: async () => {
      throw new Error("unexpected");
    },
    disconnectGitHubConnection: async () => undefined,
    openExternalUrl: () => true,
    accountSkills: {
      listAll: async () => ({ skills: [], builtinSkills: [] }),
      inspect: async () => [],
      create: async () => {
        throw new Error("unexpected");
      },
      detail: async () => {
        throw new Error("unexpected");
      },
      setEnabled: async () => {
        throw new Error("unexpected");
      },
      remove: async () => undefined,
      listMarket: async () => [],
      installFromMarket: async () => {
        throw new Error("unexpected");
      },
    },
  };
}

describe("ComputersService connectors preload & guidance local-first SWR", () => {
  it("keeps openConnectors() idempotent across hover/pointerdown/open calls", async () => {
    const dirGate = deferred<ConnectorDirectoryPage>();
    const accountGate = deferred<[]>();
    let overviewCalls = 0;
    let accountCalls = 0;

    const service = new ComputersService(
      makePort({
        directory: (query) => {
          if (query.overview) {
            overviewCalls += 1;
            return dirGate.promise;
          }
          return Promise.resolve({
            items: [],
            categories: [],
            categoryCounts: {},
            nextCursor: "",
            total: 0,
            dynamicCatalogUnavailable: false,
          });
        },
        accountConnectors: () => {
          accountCalls += 1;
          return accountGate.promise;
        },
      }),
      makeComputerDirectory(),
      makeManagementStub(),
      accountSkillUpdates,
    );

    const p1 = service.openConnectors();
    const p2 = service.openConnectors();
    assert.equal(overviewCalls, 1);
    assert.equal(accountCalls, 1);

    dirGate.resolve({
      items: [makeDirectoryItem("slack", "Slack", "Team messaging")],
      categories: ["productivity"],
      categoryCounts: { productivity: 1 },
      nextCursor: "",
      total: 1,
      dynamicCatalogUnavailable: false,
    });
    accountGate.resolve([]);
    await Promise.all([p1, p2]);

    // Ready state stays warm without re-fetching on subsequent hover/open.
    await service.openConnectors();
    assert.equal(overviewCalls, 1);
    assert.equal(accountCalls, 1);

    service.dispose();
  });

  it("seeds guidanceDirectory immediately from loaded directory items then silently refreshes", async () => {
    const slack = makeDirectoryItem("slack", "Slack", "Team chat");
    const linear = makeDirectoryItem("linear", "Linear", "Issue tracker");
    const linearFull = makeDirectoryItem("linear", "Linear", "Issue tracker (fresh)");
    const guidanceGate = deferred<ConnectorDirectoryPage>();

    const service = new ComputersService(
      makePort({
        directory: (query) => {
          if (query.overview) {
            return Promise.resolve({
              items: [slack, linear],
              categories: ["productivity"],
              categoryCounts: { productivity: 2 },
              nextCursor: "",
              total: 2,
              dynamicCatalogUnavailable: false,
            });
          }
          if (query.q === "linear") {
            return guidanceGate.promise;
          }
          return Promise.resolve({
            items: [],
            categories: [],
            categoryCounts: {},
            nextCursor: "",
            total: 0,
            dynamicCatalogUnavailable: false,
          });
        },
      }),
      makeComputerDirectory(),
      makeManagementStub(),
      accountSkillUpdates,
    );

    // Preload main directory first (e.g. from sidebar hover or prior Extensions visit).
    await service.openConnectors();
    assert.equal(service.store.directory.items.length, 2);

    // Open guidance for "linear": must immediately seed matching local item without loading skeleton.
    const guidancePromise = service.openGuidanceConnectors("linear");
    assert.equal(service.store.guidanceDirectory.phase, "ready");
    assert.equal(service.store.guidanceDirectory.refreshing, true);
    assert.deepEqual(
      service.store.guidanceDirectory.items.map((item) => item.key),
      ["linear"],
    );
    assert.equal(service.store.guidanceDirectory.items[0]?.description, "Issue tracker");

    // Silent background refresh resolves with authoritative server payload.
    guidanceGate.resolve({
      items: [linearFull],
      categories: ["productivity"],
      categoryCounts: {},
      nextCursor: "",
      total: 1,
      dynamicCatalogUnavailable: false,
    });
    await guidancePromise;

    assert.equal(service.store.guidanceDirectory.phase, "ready");
    assert.equal(service.store.guidanceDirectory.refreshing, false);
    assert.equal(service.store.guidanceDirectory.items[0]?.description, "Issue tracker (fresh)");

    // Dispose clears directory caches cleanly on logout.
    service.dispose();
  });
});

describe("ComputersService connector authorization return target", () => {
  it("asks the callback page to return to the Mac app only when the shell takes dokod://open back", async () => {
    const prevWindow = globalThis.window;
    try {
      for (const [bridge, expected] of [
        [{ appLink: true }, { label: "Work", returnTarget: "mac_app" }],
        [{}, { label: "Work" }],
      ] as const) {
        Object.defineProperty(globalThis, "window", { configurable: true, value: { dokodDesktop: bridge } });
        const begun: unknown[] = [];
        const port = makePort({ directory: async () => { throw new Error("unexpected"); } });
        port.beginAuthorization = async (key, _signal, options) => {
          begun.push(options);
          return { id: "a", key, label: "Work", handle: "", state: "connected", isDefault: true, redirectUrl: "", expiresAt: "", errorCode: "" };
        };
        port.listAuthorizations = async () => [];
        const service = new ComputersService(port, makeComputerDirectory(), makeManagementStub(), accountSkillUpdates);
        try {
          await service.authorize("linear", { label: "Work" });
          assert.deepEqual(begun, [expected]);
        } finally {
          service.dispose();
        }
      }
    } finally {
      Object.defineProperty(globalThis, "window", { configurable: true, value: prevWindow });
    }
  });
});

describe("ComputersService connector account changes", () => {
  const account = (id: string, isDefault: boolean): ConnectorAccount =>
    ({ id, key: "linear", label: id, handle: "", state: "connected", isDefault, redirectUrl: "", expiresAt: "", errorCode: "" });
  const before = [account("work", true), account("home", false)];
  const changes = [
    {
      name: "setDefaultAuthorization",
      method: "setDefaultAuthorization",
      run: (service: InstanceType<typeof ComputersService>) => service.setDefaultAuthorization("linear", "home"),
      after: [account("work", false), account("home", true)],
      saved: account("home", true),
      shownValue: account("home", true),
      results: { applied: undefined, rejected: undefined },
    },
    {
      name: "updateAuthorizationLabel",
      method: "updateAuthorizationLabel",
      run: (service: InstanceType<typeof ComputersService>) => service.updateAuthorizationLabel("linear", "work", "Office"),
      after: [{ ...account("work", true), label: "Office" }, account("home", false)],
      saved: { ...account("work", true), label: "Office" },
      shownValue: { ...account("work", true), label: "Office" },
      results: { applied: true, rejected: false },
    },
  ] as const;

  for (const change of changes) {
    async function setup(save: () => Promise<ConnectorAccount>, list: () => Promise<ConnectorAccount[]>) {
      const port = makePort({ directory: async () => assert.fail("unexpected directory read") });
      port.authorization = async () => before[0]!;
      port.listAuthorizations = async () => before.map((item) => ({ ...item }));
      const service = new ComputersService(port, makeComputerDirectory(), makeManagementStub(), accountSkillUpdates);
      await service.loadAuthorization("linear");
      port[change.method] = save;
      port.listAuthorizations = list;
      const result = await change.run(service);
      const entry = service.store.authorizations.linear!;
      const state = { result, accounts: entry.accounts, value: entry.value, failed: entry.error !== "" };
      service.dispose();
      return state;
    }
    const unconfirmed = () => Promise.reject(new DokodServerError("timeout", 200, "", true));

    it(`${change.name} keeps what the server saved`, async () => {
      assert.deepEqual(await setup(async () => change.saved, async () => [...change.after]), {
        result: change.results.applied, accounts: change.after, value: change.shownValue, failed: false,
      });
    });

    it(`${change.name} rolls back and reports a refusal`, async () => {
      const refused = () => Promise.reject(new DokodServerError("refused", 200, ""));
      assert.deepEqual(await setup(refused, async () => assert.fail("a refusal needs no reread")), {
        result: change.results.rejected, accounts: before, value: before[0], failed: true,
      });
    });

    it(`${change.name} keeps an unconfirmed change the reread shows as saved`, async () => {
      const state = await setup(unconfirmed, async () => [...change.after]);
      assert.deepEqual([state.result, state.accounts, state.failed], [change.results.applied, change.after, false]);
    });

    it(`${change.name} reports an unconfirmed change the reread shows as not saved`, async () => {
      assert.deepEqual(await setup(unconfirmed, async () => [...before]), {
        result: change.results.rejected, accounts: before, value: before[0], failed: true,
      });
    });

    it(`${change.name} rolls back an unconfirmed change when the reread fails`, async () => {
      assert.deepEqual(await setup(unconfirmed, () => Promise.reject(new Error("offline"))), {
        result: change.results.rejected, accounts: before, value: before[0], failed: true,
      });
    });
  }
});

describe("ComputersService GitHub connection verification and realtime sync", () => {
  const connected = {
    userId: "42",
    status: "connected" as const,
    login: "octocat",
    enabled: true,
    manageUrl: "https://github.com/settings/connections/applications/cid-1",
    scopes: ["repo"],
    revision: "1",
  };
  const reauthRequired = {
    ...connected,
    status: "reauth_required" as const,
    revision: "2",
  };

  it("keeps verifying on repeated returns from GitHub manage access until no longer connected", async () => {
    const focusListeners = new Set<() => void>();
    const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
    const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: {
        addEventListener(event: string, listener: () => void, options?: { signal?: AbortSignal }) {
          if (event !== "focus") return;
          focusListeners.add(listener);
          options?.signal?.addEventListener("abort", () => focusListeners.delete(listener), { once: true });
        },
        removeEventListener(event: string, listener: () => void) {
          if (event === "focus") focusListeners.delete(listener);
        },
      },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    const openedUrls: string[] = [];
    const verifyCalls: boolean[] = [];
    let verifyReply = connected;
    const port = makePort({ directory: async () => assert.fail("unexpected directory read") });
    port.githubConnectionConnection = async () => connected;
    port.openExternalUrl = (url: string) => {
      openedUrls.push(url);
      return true;
    };
    port.verifyGitHubConnection = async (_signal, options) => {
      verifyCalls.push(Boolean(options?.force));
      return verifyReply;
    };

    const service = new ComputersService(port, makeComputerDirectory(), makeManagementStub(), accountSkillUpdates);
    try {
      await service.loadGitHubConnection();
      assert.equal(service.store.githubConnection.phase, "ready");
      assert.equal(service.store.githubConnection.connection?.status, "connected");

      service.openGitHubManageAccess();
      assert.deepEqual(openedUrls, [connected.manageUrl]);
      assert.equal(focusListeners.size, 1);

      // First return before revoking keeps the listener alive for subsequent returns.
      for (const listener of [...focusListeners]) listener();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(focusListeners.size, 1);
      assert.deepEqual(verifyCalls, [true]);
      assert.equal(service.store.githubConnection.connection?.status, "connected");

      // Second return after revoking transitions to reauth_required and removes the listener.
      verifyReply = reauthRequired;
      for (const listener of [...focusListeners]) listener();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(focusListeners.size, 0);
      assert.deepEqual(verifyCalls, [true, true]);
      assert.equal(service.store.githubConnection.connection?.status, "reauth_required");
      assert.equal(service.store.githubConnection.connection?.revision, "2");
    } finally {
      service.dispose();
      if (prevWindowDesc) Object.defineProperty(globalThis, "window", prevWindowDesc);
      else delete (globalThis as { window?: unknown }).window;
      if (prevDocDesc) Object.defineProperty(globalThis, "document", prevDocDesc);
      else delete (globalThis as { document?: unknown }).document;
    }
  });

  it("drops stale in-flight verify replies when a disconnect completes first", async () => {
    const disconnected = {
      userId: "",
      status: "disconnected" as const,
      login: "",
      enabled: true,
      manageUrl: connected.manageUrl,
      scopes: [],
      revision: "0",
    };
    const verifyGate = deferred<typeof connected>();
    let currentConnection: typeof connected | typeof disconnected = connected;
    const port = makePort({ directory: async () => assert.fail("unexpected directory read") });
    port.githubConnectionConnection = async () => currentConnection;
    port.verifyGitHubConnection = () => verifyGate.promise;
    port.disconnectGitHubConnection = async () => {
      currentConnection = disconnected;
    };

    const service = new ComputersService(port, makeComputerDirectory(), makeManagementStub(), accountSkillUpdates);
    try {
      await service.loadGitHubConnection();
      const pendingVerify = service.verifyGitHubConnection({ force: true });
      await service.disconnectGitHubConnection();
      assert.equal(service.store.githubConnection.connection?.status, "disconnected");

      verifyGate.resolve(connected);
      await pendingVerify;
      assert.equal(service.store.githubConnection.connection?.status, "disconnected");
    } finally {
      service.dispose();
    }
  });

  it("rereads on dokod.github_connection.changed hints and queues concurrent updates", async () => {
    let triggerHint: (() => void) | undefined;
    const firstRead = deferred<typeof connected>();
    let reads = 0;
    const port = makePort({ directory: async () => assert.fail("unexpected directory read") });
    port.githubConnectionConnection = async () => {
      reads++;
      if (reads === 1) return firstRead.promise;
      return reauthRequired;
    };
    const service = new ComputersService(
      port,
      makeComputerDirectory(),
      makeManagementStub(),
      accountSkillUpdates,
      {
        onChanged: (changed) => {
          triggerHint = changed;
          return () => { triggerHint = undefined; };
        },
      },
    );
    try {
      const initial = service.loadGitHubConnection();
      assert.equal(reads, 1);
      // Hint arrives while initial read is still in flight -> queued for follow-up.
      triggerHint?.();
      firstRead.resolve(connected);
      await initial;
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(reads, 2);
      assert.equal(service.store.githubConnection.connection?.status, "reauth_required");
    } finally {
      service.dispose();
    }
  });

  it("fails open on transient verify errors and skips verify when not connected", async () => {
    let verifyCalls = 0;
    const port = makePort({ directory: async () => assert.fail("unexpected directory read") });
    port.githubConnectionConnection = async () => connected;
    port.verifyGitHubConnection = async () => {
      verifyCalls++;
      throw new Error("network timeout");
    };
    const service = new ComputersService(port, makeComputerDirectory(), makeManagementStub(), accountSkillUpdates);
    try {
      await service.loadGitHubConnection();
      await service.verifyGitHubConnection();
      assert.equal(verifyCalls, 1);
      assert.equal(service.store.githubConnection.phase, "ready");
      assert.equal(service.store.githubConnection.connection?.status, "connected");

      port.githubConnectionConnection = async () => reauthRequired;
      await service.loadGitHubConnection({ force: true });
      await service.verifyGitHubConnection({ force: true });
      assert.equal(verifyCalls, 1);
    } finally {
      service.dispose();
    }
  });
});
