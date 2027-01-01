import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { TerminalOpenError } from "@dokod/sdk";
import type { AgentDirectory, ManagedAgentEntry, ModelSource } from "../domain/models";
import type { ComputerRecord, IComputerDirectory } from "../../computer-directory/contract";
import type { AgentManagementPort } from "../ports/agentManagementPort";
import type { LoginTerminalPort } from "../ports/loginTerminal";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;}";
const SONNER_STUB_URL = "data:text/javascript,export const toast = { error(){}, success(){}, info(){}, warning(){} };";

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
      for (const candidate of [
        `${base.href}.tsx`,
        `${base.href}.ts`,
        `${base.href}/index.tsx`,
        `${base.href}/index.ts`,
      ]) {
        if (existsSync(fileURLToPath(candidate))) {
          return {
            url: pathToFileURL(fileURLToPath(candidate)).href,
            shortCircuit: true,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith(".css")) {
        return { format: "module", source: "export default '';", shortCircuit: true };
      }
      if (
        (parsed.pathname.endsWith(".ts") || parsed.pathname.endsWith(".tsx")) &&
        !parsed.pathname.includes("/node_modules/")
      ) {
        const filePath = fileURLToPath(parsed);
        const source = readFileSync(filePath, "utf8");
        const transformed = esbuild.transformSync(source, {
          loader: parsed.pathname.endsWith(".tsx") ? "tsx" : "ts",
          jsx: "automatic",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return {
          format: "module",
          source: transformed.code,
          shortCircuit: true,
        };
      }
    }
    return nextLoad(url, context);
  },
});

const { AgentManagementService } = await import("./agentManagementService.ts");
const { LoginTerminalService } = await import("./agentLoginTerminalService.ts");
const { ComputerUnavailable } = await import("../ports/agentManagementPort.ts");
const { proxy } = await import("valtio/vanilla");

function makeEmptyDirectory(): AgentDirectory {
  return { agents: [], catalog: [] };
}

function createStubTerminal(): LoginTerminalPort {
  return {
    open: () => {
      throw new Error("not implemented");
    },
  } as unknown as LoginTerminalPort;
}

function createStubPort(overrides: {
  listAgents?: (signal: AbortSignal, computerId?: string) => Promise<AgentDirectory>;
  sources?: (signal: AbortSignal) => Promise<ModelSource[]>;
  deleteSource?: (id: string, signal: AbortSignal) => Promise<void>;
}): AgentManagementPort {
  return {
    listAgents: overrides.listAgents ?? (async () => makeEmptyDirectory()),
    sources: overrides.sources ?? (async () => []),
    deleteSource: overrides.deleteSource ?? (async () => {}),
  } as unknown as AgentManagementPort;
}

/** A synced computer directory whose reads resolve at once; unexpected calls fail. */
function createFakeDirectory(computers: ComputerRecord[] = []) {
  const store = proxy({
    directory: { phase: "ready", synced: true, refreshing: false, error: "", computers },
    listed: { revision: 0, metrics: {} },
    activity: { creating: false, createError: "", deletingId: "", deleteError: "", renameTargetId: "", renameError: "" },
  });
  const unexpected = (name: string) => () => {
    throw new Error(`unexpected directory call: ${name}`);
  };
  return {
    _serviceBrand: undefined,
    store,
    load: async () => {},
    refresh: unexpected("refresh"),
    refreshComputer: async (id: string) => store.directory.computers.find((item) => item.computerId === id) ?? null,
    find: (id: string) => store.directory.computers.find((item) => item.computerId === id),
    accept: unexpected("accept"),
    prepareRename: unexpected("prepareRename"),
    rename: unexpected("rename"),
    createCloud: unexpected("createCloud"),
    prepareRemove: unexpected("prepareRemove"),
    remove: unexpected("remove"),
    follow: unexpected("follow"),
  } as unknown as IComputerDirectory & { store: { directory: { computers: ComputerRecord[] } } };
}

function createService(port: AgentManagementPort, directory = createFakeDirectory()) {
  return new AgentManagementService(directory, port, createStubTerminal());
}

function installedEntry(computerId: string, agentKey: string): ManagedAgentEntry {
  return {
    computerId,
    modelSources: [],
    management: {
      agentKey,
      displayName: agentKey,
      version: "1.0.0",
      agentVersion: "1.0.0",
      adapterDigest: "sha256:abc",
      installationState: "installed",
      installationErrorCode: "",
      availability: { status: "available" },
    },
  };
}

describe("AgentManagementService refreshing every computer", () => {
  const computers = ["computer-a", "computer-b"].map(
    (computerId) => ({ computerId, kind: "cloud", name: computerId, status: "ready" }) as ComputerRecord,
  );

  it("reads the computers and all their Agents once each", async (t) => {
    let agents = [installedEntry("computer-a", "codex")];
    const listed: (string | undefined)[] = [];
    const port = createStubPort({
      listAgents: async (_signal, computerId) => {
        listed.push(computerId);
        return { agents, catalog: [] };
      },
    });
    const directory = createFakeDirectory(computers);
    const directoryRefresh = t.mock.fn(async () => {});
    directory.refresh = directoryRefresh;
    const service = createService(port, directory);
    t.after(() => service.dispose());
    await service.refresh();
    assert.equal(service.agents("computer-b").length, 0);

    agents = [installedEntry("computer-a", "codex"), installedEntry("computer-b", "codex")];
    listed.length = 0;
    await service.refreshComputers();
    assert.deepEqual(listed, [undefined]);
    assert.equal(directoryRefresh.mock.callCount(), 1);
    assert.equal(service.agents("computer-b").length, 1);
  });

  it("keeps a newer read of one computer over an older batch", async (t) => {
    let answerBatch: (directory: AgentDirectory) => void = () => {};
    const port = createStubPort({
      listAgents: (_signal, computerId) =>
        computerId
          ? Promise.resolve({ agents: [installedEntry(computerId, "codex")], catalog: [] })
          : new Promise((resolve) => (answerBatch = resolve)),
    });
    const directory = createFakeDirectory(computers);
    directory.refresh = async () => {};
    const service = createService(port, directory);
    t.after(() => service.dispose());
    const batch = service.refreshComputers();
    await service.refreshComputer("computer-a");
    answerBatch({ agents: [installedEntry("computer-b", "codex")], catalog: [] });
    await batch;
    assert.equal(service.agents("computer-a").length, 1);
    assert.equal(service.agents("computer-b").length, 1);
  });

  it("deletes an account API source atomically, evicts it from loaded agents, and tolerates refresh failure", async (t) => {
    const deletedIds: string[] = [];
    let failList = false;
    const key: ModelSource = {
      modelSourceId: "bad-key",
      name: "Bad Key",
      kind: "api",
      agentKey: "",
      baseUrl: "https://broken.invalid/v1",
      protocol: "openai",
      wireApi: "responses",
    };
    const port = createStubPort({
      listAgents: async () => {
        if (failList) throw new Error("directory offline");
        return { agents: [installedEntry("computer-a", "codex")], catalog: [] };
      },
      sources: async () => [key],
      deleteSource: async (id) => {
        deletedIds.push(id);
      },
    });
    const service = createService(port, createFakeDirectory(computers));
    t.after(() => service.dispose());
    await service.refresh();
    await service.refreshSourceCatalog();
    const managed = service.agent({ computerId: "computer-a", agentKey: "codex" });
    managed.sources.seedSources({ modelSources: [key] });

    failList = true;
    const result = await service.deleteSource("bad-key");
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(deletedIds, ["bad-key"]);
    assert.equal(service.store.sources.length, 0);
    assert.equal(managed.sources.store.sources.length, 0);
  });

  it("returns structured failure when deleteSource rejects without removing the source", async (t) => {
    const { DokodServerError } = await import("@dokod/sdk");
    const key: ModelSource = {
      modelSourceId: "key-1",
      name: "Key 1",
      kind: "api",
      agentKey: "",
      baseUrl: "https://api.example.com/v1",
      protocol: "openai",
      wireApi: "responses",
    };
    const port = createStubPort({
      sources: async () => [key],
      deleteSource: async () => {
        throw new DokodServerError("unavailable", 200, "UNAVAILABLE");
      },
    });
    const service = createService(port, createFakeDirectory(computers));
    t.after(() => service.dispose());
    await service.refreshSourceCatalog();

    const result = await service.deleteSource("key-1");
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.errorCode, "UNAVAILABLE");
      assert.equal(result.error, "common.requestErrors.unavailable");
    }
    assert.equal(service.store.sources.length, 1);
  });

  it("resolves deleteSource immediately even if background refresh hangs, queues follow-up after an older refresh, and blocks stale resurrection", async (t) => {
    const key: ModelSource = {
      modelSourceId: "key-hang",
      name: "Hanging Refresh Key",
      kind: "api",
      agentKey: "",
      baseUrl: "https://api.example.com/v1",
      protocol: "openai",
      wireApi: "responses",
    };
    let listCalls = 0;
    let releaseSecondList: ((dir: AgentDirectory) => void) | null = null;
    const port = createStubPort({
      listAgents: () => {
        listCalls += 1;
        if (listCalls === 1) {
          return Promise.resolve({ agents: [installedEntry("computer-a", "codex")], catalog: [] });
        }
        if (listCalls === 2) {
          return new Promise<AgentDirectory>((resolve) => {
            releaseSecondList = resolve;
          });
        }
        // Third listAgents hangs forever to prove deleteSource does not wait for it.
        return new Promise<AgentDirectory>(() => {});
      },
      sources: async () => [key],
      deleteSource: async () => {},
    });
    const service = createService(port, createFakeDirectory(computers));
    t.after(() => service.dispose());
    await service.refresh();
    await service.refreshSourceCatalog();

    // Start an older refresh before deleteSource; deleteSource must still resolve immediately.
    const olderRefresh = service.refresh({ silent: true });
    assert.equal(listCalls, 2);
    const result = await service.deleteSource("key-hang");
    assert.deepEqual(result, { ok: true });
    assert.equal(service.store.sources.length, 0);

    // Late read-only acceptSource cannot resurrect the deleted source.
    service.acceptSource(key);
    assert.equal(service.store.sources.length, 0);

    // Once the older pre-delete refresh settles, a follow-up refresh runs automatically.
    releaseSecondList?.({ agents: [installedEntry("computer-a", "codex")], catalog: [] });
    await olderRefresh;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(listCalls, 3);
  });

  it("keeps a batch over the older first read of the Agent directory", async (t) => {
    const answers: ((directory: AgentDirectory) => void)[] = [];
    const port = createStubPort({ listAgents: () => new Promise((resolve) => answers.push(resolve)) });
    const directory = createFakeDirectory(computers);
    directory.refresh = async () => {};
    const service = createService(port, directory);
    t.after(() => service.dispose());
    const first = service.refresh();
    const batch = service.refreshComputers();
    const catalog = [{ agentKey: "codex" }] as unknown as AgentDirectory["catalog"];
    answers[1]({ agents: [installedEntry("computer-a", "codex")], catalog });
    await batch;
    answers[0]({ agents: [], catalog: [] });
    await first;
    assert.equal(service.agents("computer-a").length, 1);
    assert.equal(service.store.directory.catalog.length, 1);
    assert.equal(service.store.directory.phase, "ready");
  });
});

describe("AgentManagementService upgrade offers", () => {
  async function loadAgent(t: TestContext, entry: ManagedAgentEntry, upgrade: AgentManagementPort["upgrade"]) {
    const port = createStubPort({
      listAgents: async () => ({ agents: [entry], catalog: [] }),
    });
    port.upgrade = upgrade;
    const directory = createFakeDirectory([
      { computerId: entry.computerId, kind: "cloud", name: "A", status: "ready" } as ComputerRecord,
    ]);
    const service = createService(port, directory);
    t.after(() => service.dispose());
    await service.refresh();
    const agent = service.agent({ computerId: entry.computerId, agentKey: entry.management.agentKey });
    return { service, agent };
  }

  it("withdraws the busy retry when only the adapter still differs", async (t) => {
    const { DokodServerError } = await import("@dokod/sdk");
    const entry = installedEntry("computer-a", "codex");
    entry.management.availableVersion = "2.0.0";
    entry.management.availableAgentVersion = "1.1.0";
    entry.management.upgradeAvailable = true;
    const upgrade = t.mock.fn(async () => {
      throw new DokodServerError("busy", 200, "AGENT_BUSY");
    });
    const { service, agent } = await loadAgent(t, entry, upgrade);
    await agent.upgrade();
    assert.equal(agent.store.agentBusy?.change, "upgrade");

    entry.management.agentVersion = "1.1.0";
    await service.refreshComputer("computer-a");
    assert.equal(agent.store.agentBusy, null);
    await agent.interrupt();
    assert.equal(upgrade.mock.callCount(), 1);
  });

  for (const [scenario, current, target, adapter, offered] of [
    ["adapter only", "1.0.0", "1.0.0", "2.0.0", false],
    ["native only", "1.0.0", "1.1.0", "1.0.0", true],
    ["both releases", "1.0.0", "1.1.0", "2.0.0", true],
    ["channel rollback", "1.0.0", "0.9.0", "1.0.0", true],
    ["missing installed version", "", "1.1.0", "2.0.0", false],
    ["missing target", "1.0.0", undefined, "2.0.0", false],
    ["blank target", "1.0.0", "  ", "2.0.0", false],
  ] as const) {
    it(`matches the native update indicator and request for ${scenario}`, async (t) => {
      const entry = installedEntry("computer-a", "codex");
      entry.management.agentVersion = current;
      entry.management.availableVersion = adapter;
      entry.management.availableAgentVersion = target;
      entry.management.upgradeAvailable = true;
      const upgrade = t.mock.fn(async () => entry.management);
      const { agent } = await loadAgent(t, entry, upgrade);
      assert.equal(agent.store.management.upgradeAvailable, offered);
      assert.equal(agent.store.management.availableVersion, adapter);
      assert.equal(upgrade.mock.callCount(), 0);
      await agent.upgrade();
      assert.equal(upgrade.mock.callCount(), offered ? 1 : 0);
    });
  }
});

describe("AgentManagementService computer presence", () => {
  it("drops a computer's Agents once it leaves the synced directory", async () => {
    const directory = createFakeDirectory([
      { computerId: "computer-a", kind: "cloud", name: "A", status: "ready" } as ComputerRecord,
      { computerId: "computer-b", kind: "cloud", name: "B", status: "ready" } as ComputerRecord,
    ]);
    const service = createService(
      createStubPort({
        listAgents: async () => ({
          agents: [installedEntry("computer-a", "codex"), installedEntry("computer-b", "codex")],
          catalog: [{ agentKey: "codex", displayName: "Codex" }],
        }),
      }),
      directory,
    );
    await service.refresh();
    assert.deepEqual(Object.keys(service.store.agentsByComputer).sort(), ["computer-a", "computer-b"]);

    directory.store.directory.computers = directory.store.directory.computers.filter(
      (computer) => computer.computerId !== "computer-b",
    );
    await Promise.resolve();
    assert.deepEqual(Object.keys(service.store.agentsByComputer), ["computer-a"]);
    assert.equal(service.agents("computer-b").length, 0);
    service.dispose();
  });
});

describe("AgentManagementService directory & source catalog prewarm deduplication", () => {
  it("reuses completed startup refresh() without issuing a duplicate listAgents call on start()", async () => {
    let listCalls = 0;
    const service = createService(
      createStubPort({
        listAgents: async () => {
          listCalls += 1;
          return makeEmptyDirectory();
        },
      }),
    );

    // 1. Workbench startup calls refresh() directly.
    await service.refresh();
    assert.equal(listCalls, 1);
    assert.equal(service.store.directory.phase, "ready");
    assert.equal(service.store.directory.error, "");

    // 2. Idle/hover prewarm calls start() -> must be a zero-request no-op.
    await service.start();
    await service.start();
    assert.equal(listCalls, 1);

    // 3. Entering Agent page still runs silent revalidation without flipping refreshing=true.
    let sawRefreshingTrue = false;
    let resolveSilent: (() => void) | null = null;
    const silentService = createService(
      createStubPort({
        listAgents: async () => {
          listCalls += 1;
          if (listCalls === 3) {
            await new Promise<void>((resolve) => {
              resolveSilent = resolve;
            });
          }
          return makeEmptyDirectory();
        },
      }),
    );
    await silentService.refresh();
    assert.equal(listCalls, 2);
    const silentPromise = silentService.refresh({ silent: true });
    if (silentService.store.directory.refreshing) {
      sawRefreshingTrue = true;
    }
    resolveSilent?.();
    await silentPromise;
    assert.equal(listCalls, 3);
    assert.equal(sawRefreshingTrue, false);

    service.dispose();
    silentService.dispose();
  });

  it("shares an in-flight startup refresh() when prewarm calls start() concurrently", async () => {
    let listCalls = 0;
    let releaseRead: ((dir: AgentDirectory) => void) | null = null;
    const service = createService(
      createStubPort({
        listAgents: () => {
          listCalls += 1;
          return new Promise<AgentDirectory>((resolve) => {
            releaseRead = resolve;
          });
        },
      }),
    );

    const startupRefresh = service.refresh();
    const prewarmStart = service.start();
    assert.equal(listCalls, 1);
    assert.equal(prewarmStart, startupRefresh);

    releaseRead?.(makeEmptyDirectory());
    await Promise.all([startupRefresh, prewarmStart]);
    assert.equal(listCalls, 1);
    assert.equal(service.store.directory.phase, "ready");
    service.dispose();
  });

  it("retries listAgents on start() when startup refresh() failed", async () => {
    let listCalls = 0;
    const service = createService(
      createStubPort({
        listAgents: async () => {
          listCalls += 1;
          if (listCalls === 1) {
            throw new Error("transient network error");
          }
          return makeEmptyDirectory();
        },
      }),
    );

    await service.refresh();
    assert.equal(listCalls, 1);
    assert.equal(service.store.directory.phase, "error");
    assert.notEqual(service.store.directory.error, "");

    // Prewarm start() must recover missing directory instead of sticking on an old failure.
    await service.start();
    assert.equal(listCalls, 2);
    assert.equal(service.store.directory.phase, "ready");
    assert.equal(service.store.directory.error, "");

    // Subsequent start() is now a no-op.
    await service.start();
    assert.equal(listCalls, 2);
    service.dispose();
  });

  it("retries refreshSourceCatalog({ force: false }) after failure and deduplicates after success", async () => {
    let sourceCalls = 0;
    const service = createService(
      createStubPort({
        sources: async () => {
          sourceCalls += 1;
          if (sourceCalls === 1) {
            throw new Error("sources unavailable");
          }
          return [];
        },
      }),
    );

    await assert.rejects(() => service.refreshSourceCatalog({ force: false }), /sources unavailable/);
    assert.equal(sourceCalls, 1);

    await service.refreshSourceCatalog({ force: false });
    assert.equal(sourceCalls, 2);

    // Once loaded, force:false skips redundant fetches.
    await service.refreshSourceCatalog({ force: false });
    assert.equal(sourceCalls, 2);
    service.dispose();
  });

  it("stores policy defaultAgentKey from listAgents in directory state", async () => {
    const service = createService(
      createStubPort({
        listAgents: async () => ({
          agents: [],
          catalog: [
            { agentKey: "claude-code", displayName: "Claude Code" },
            { agentKey: "antigravity", displayName: "Antigravity" },
          ],
          defaultAgentKey: "antigravity",
        }),
      }),
    );

    await service.refresh();
    assert.equal(service.store.directory.defaultAgentKey, "antigravity");
    service.dispose();
  });

  it("records, bumps revision for, and consumes one-shot focus intents", () => {
    const service = createService(createStubPort({}));
    const ref = { computerId: "host-1", agentKey: "antigravity" };
    assert.equal(service.consumeFocusIntent(ref), null);

    service.focus(ref, { tab: "official", startOfficialLogin: true });
    assert.equal(service.store.focusRevision, 1);
    assert.equal(service.consumeFocusIntent({ computerId: "host-2", agentKey: "antigravity" }), null);
    assert.deepEqual(service.consumeFocusIntent(ref), {
      tab: "official",
      startOfficialLogin: true,
    });
    assert.equal(service.consumeFocusIntent(ref), null);

    // Refocusing the same agent with a new intent bumps focusRevision again; clearing drops it.
    service.focus(ref, { tab: "official" });
    assert.equal(service.store.focusRevision, 2);
    service.focus();
    assert.equal(service.store.focusedAgentKey, "");
    assert.equal(service.consumeFocusIntent(ref), null);
    service.dispose();
  });

  it("keeps API Key saving and binding enabled while an official account OAuth login is pending", async () => {
    const directory = createFakeDirectory([
      { computerId: "computer-a", kind: "cloud", name: "A", status: "running" } as ComputerRecord,
    ]);
    let savedId = "";
    const port = {
      ...createStubPort({
        listAgents: async () => ({
          agents: [installedEntry("computer-a", "antigravity")],
          catalog: [{ agentKey: "antigravity", displayName: "Antigravity" }],
        }),
      }),
      startAgentLogin: async () => ({
        id: "login-1",
        methodId: "oauth",
        methodKind: "browser" as const,
        state: "pending" as const,
        phase: "waiting_browser",
        verificationUri: "https://auth.example.com",
        userCode: "",
        errorCode: "",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      }),
      agentLogin: async () => ({
        id: "login-1",
        methodId: "oauth",
        methodKind: "browser" as const,
        state: "pending" as const,
        phase: "waiting_browser",
        verificationUri: "https://auth.example.com",
        userCode: "",
        errorCode: "",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      }),
      agentSources: async () => ({ modelSources: [] }),
      saveSource: async (input: ModelSource) => {
        savedId = input.modelSourceId;
        return {
          modelSourceId: input.modelSourceId,
          name: input.name,
          baseUrl: input.baseUrl,
          protocol: input.protocol,
          wireApi: input.wireApi,
          kind: "api" as const,
          agentKey: "",
        };
      },
      setAgentSources: async (_computerId: string, _agentKey: string, body: { modelSourceIds: string[] }) => ({
        modelSources: body.modelSourceIds.map((id) => ({
          modelSourceId: id,
          name: "Custom Key",
          baseUrl: "https://api.example.com",
          protocol: "anthropic" as const,
          wireApi: "responses" as const,
          kind: "api" as const,
          agentKey: "",
        })),
      }),
    } as unknown as AgentManagementPort;

    const service = createService(port, directory);
    await service.refresh();
    const managed = service.agent({ computerId: "computer-a", agentKey: "antigravity" });
    await managed.sources.refreshConfiguration();
    await managed.account.startLogin("oauth");

    assert.equal(managed.account.store.login?.state, "pending");
    assert.deepEqual(managed.store.operation, { phase: "running", kind: "login" });
    assert.equal(managed.sources.canMutate(), true);

    const ok = await managed.sources.save({
      modelSourceId: "src-custom-1",
      name: "呜呜呜",
      baseUrl: "https://baidu.com",
      apiKey: "sk-123456",
      protocol: "anthropic",
      wireApi: "responses",
      kind: "api",
      agentKey: "",
    });
    assert.equal(ok, true);
    assert.equal(savedId, "src-custom-1");
    service.dispose();
  });
});

it("starts a Mac terminal login through Server and attaches only on the target Mac", async t => {
  const directory = createFakeDirectory([
    { computerId: "mac", kind: "local", name: "My Mac", status: "ready" } as ComputerRecord,
  ]);
  const agent = installedEntry("mac", "claude-code");
  agent.management.loginMethods = [{ id: "cli", kind: "terminal" }];
  const login = {
    id: "login", methodId: "cli", methodKind: "terminal", state: "pending",
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  };
  const logins: string[] = [];
  const service = createService({
    ...createStubPort({ listAgents: async () => ({ agents: [agent], catalog: [] }) }),
    startAgentLogin: async (id: string) => { logins.push(id); return login; },
    agentLogin: async () => login,
    agentLoginTerminal: () => assert.fail("no remote terminal grant for a Mac"),
  } as unknown as AgentManagementPort, directory);
  t.after(() => service.dispose());
  await service.refresh();
  const account = service.agent({ computerId: "mac", agentKey: "claude-code" }).account;
  let here = "other";
  let attached;
  const window = { dokodDesktop: {
    localWorkspace: { status: async () => ({ data: { registration: { computerId: here } } }) },
    agentLogin: { connect(request: unknown) { attached = request; return { close() {} }; } },
  } };
  Object.defineProperty(globalThis, "window", { configurable: true, value: window });
  t.after(() => Reflect.deleteProperty(globalThis, "window"));
  await account.startLogin("cli");
  assert.deepEqual(logins, []);
  assert.equal(account.store.mutationError?.message, "computers.management.loginTerminal.targetMac");
  here = "mac";
  await account.startLogin("cli");
  assert.deepEqual(logins, ["mac"]);
  account.terminal.attach(25, 90, () => {});
  await account.terminal.settled();
  assert.deepEqual(attached, {
    agentKey: "claude-code", computerId: "mac", adapterDigest: "sha256:abc", loginId: "login", rows: 25, cols: 90,
  });
});

it("refreshes Grok on the selected Mac without asking to wake a paused Cloud Computer", async t => {
  const { DokodServerError } = await import("@dokod/sdk");
  const directory = createFakeDirectory([
    { computerId: "cloud", kind: "cloud", name: "Cloud", status: "paused" } as ComputerRecord,
    { computerId: "mac", kind: "local", name: "Mac", status: "ready" } as ComputerRecord,
  ]);
  const agents = ["cloud", "mac"].map(id => installedEntry(id, "grok"));
  for (const entry of agents) entry.management.officialAccount = { state: "signed_in", accountLabel: "A", plan: "SuperGrok" };
  const calls: unknown[] = [];
  const service = createService({
    ...createStubPort({ listAgents: async () => ({ agents, catalog: [] }) }),
    refreshAgentUsageLimits: async (id, key, wake) => {
      calls.push([id, key, wake]);
      if (calls.length === 3) throw new DokodServerError("account not ready", 200, "UNAVAILABLE");
      throw new DokodServerError("unreachable", 200, "COMPUTER_UNAVAILABLE");
    },
  }, directory);
  t.after(() => service.dispose());
  await service.refresh();
  const account = service.agent({ computerId: "mac", agentKey: "grok" }).account;
  await account.refreshUsageLimits("auto");
  assert.equal(account.store.usageError, "");
  assert.equal(await account.refreshUsageLimits("manual"), undefined);
  assert.equal(account.store.usageError, "common.requestErrors.agentUnavailable");
  assert.equal(await account.refreshUsageLimits("manual"), undefined);
  assert.equal(account.store.usageError, "common.requestErrors.unavailable");
  assert.equal(account.store.usageRefreshing, false);
  assert.deepEqual(calls, [["mac", "grok", false], ["mac", "grok", true], ["mac", "grok", true]]);
});

describe("LoginTerminalService", () => {
  it("says that the terminal could not connect when its address is refused", async () => {
    const service = new LoginTerminalService(
      "computer",
      "codex",
      () => "login",
      { agentLoginTerminal: async () => ({}) as never },
      {
        connect: () => {
          throw new TerminalOpenError("invalid_address");
        },
      },
    );
    service.attach(24, 80, () => {});
    await service.settled();
    assert.equal(service.store.state, "error");
    assert.equal(service.store.error, "computers.management.loginTerminal.connectFailed");
  });
});

describe("ManagedAgent installs", () => {
  /** An uninstalled Agent whose install answers with each of outcomes in turn. */
  async function loadAgent(t: TestContext, outcomes: (Error | null)[], onInstall: (directory: ReturnType<typeof createFakeDirectory>, entry: ManagedAgentEntry) => void = () => {}) {
    const entry = installedEntry("computer-a", "codex");
    entry.management.installationState = "not_installed";
    const directory = createFakeDirectory([
      { computerId: "computer-a", kind: "cloud", name: "A", status: "ready" } as ComputerRecord,
    ]);
    const port = createStubPort({ listAgents: async () => ({ agents: [structuredClone(entry)], catalog: [] }) });
    let calls = 0;
    port.install = (async () => {
      const outcome = outcomes[calls];
      calls += 1;
      onInstall(directory, entry);
      if (outcome) throw outcome;
      entry.management.installationState = "installed";
      return {};
    }) as unknown as AgentManagementPort["install"];
    const service = createService(port, directory);
    t.after(() => service.dispose());
    await service.refresh();
    return { agent: service.agent({ computerId: "computer-a", agentKey: "codex" }), calls: () => calls };
  }

  /** Runs change to its end, passing every wait at once. */
  async function settle(t: TestContext, change: () => Promise<void>) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let done = false;
    const running = change().finally(() => (done = true));
    for (let turn = 0; turn < 50 && !done; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(8000);
    }
    assert.equal(done, true);
    await running;
  }

  it("repeats an install a running computer could not be reached for", async (t) => {
    const { agent, calls } = await loadAgent(t, [new ComputerUnavailable(), new ComputerUnavailable(), null]);
    await settle(t, () => agent.install());
    assert.equal(calls(), 3);
    assert.equal(agent.store.error, "");
    assert.equal(agent.store.management.state, "installed");
    assert.equal(agent.store.operation.phase, "idle");
  });

  it("gives up after the last repeat and says why", async (t) => {
    const { agent, calls } = await loadAgent(t, Array.from({ length: 9 }, () => new ComputerUnavailable()));
    await settle(t, () => agent.install());
    assert.equal(calls(), 4);
    assert.notEqual(agent.store.error, "");
    assert.equal(agent.store.operation.phase, "idle");
  });

  it("does not wake a computer that stopped", async (t) => {
    const { agent, calls } = await loadAgent(t, [new ComputerUnavailable(), null], (directory) => {
      directory.store.directory.computers[0].status = "paused";
    });
    await settle(t, () => agent.install());
    assert.equal(calls(), 1);
    assert.notEqual(agent.store.error, "");
  });

  it("does not repeat an install that took effect", async (t) => {
    const { agent, calls } = await loadAgent(t, [new ComputerUnavailable(), null], (_directory, entry) => {
      entry.management.installationState = "installed";
    });
    await settle(t, () => agent.install());
    assert.equal(calls(), 1);
    assert.equal(agent.store.error, "");
    assert.equal(agent.store.management.state, "installed");
  });

  it("shows any other refusal at once and installs again on retry", async (t) => {
    const { agent, calls } = await loadAgent(t, [new Error("time is used up"), null]);
    await agent.retry();
    assert.equal(calls(), 0);
    await agent.install();
    assert.equal(calls(), 1);
    assert.equal(agent.store.error, "time is used up");
    await agent.retry();
    assert.equal(calls(), 2);
    assert.equal(agent.store.error, "");
    assert.equal(agent.store.management.state, "installed");
  });
});
