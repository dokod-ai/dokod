import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import {
  bootPrefetchDefaults,
  bootPrefetchRoutes,
  buildAssistantHomePrefetchPath,
  canonicalBootPrefetchKey,
} from "../../../../../clients/sdk/output/boot-prefetch.js";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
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
});

const { readPaymentReturn, readWorkbenchLocation, resolveBootTarget, signedOutEntry, workbenchPath } = await import(
  "./workbench-location.ts"
);
const {
  clearBootApiPrefetchPool,
  createWebDokodClient,
  confirmBootPrefetchAccount,
  withBootApiPrefetch,
} = await import("../shared/dokodClient.ts");
const {
  ASSISTANT_TABS_STORAGE_KEY_PREFIX,
  isRestoredInboxRailVisible,
  readExplicitUrlRouterConversationId,
  readLastAccountSideRouterId,
  readSavedRouterTabTarget,
  readShowHomeOutputsTabPref,
} = await import("../shared/assistantBootPrefs.ts");
const { ACCOUNT_MARKER_KEY } = await import("../shared/localReadCache.ts");
const { readAssistantPanelTab } = await import("../modules/assistant/domain/rightRailTabOrder.ts");
const {
  prefetchAccountSideRouterHome,
  prefetchBootRead,
  startBootReads,
} = await import("../shared/bootPrefetch.ts");

const BOOT_PREFETCH_SCRIPT = readFileSync(
  new URL("../../boot/boot-prefetch.inline.js", import.meta.url),
  "utf8",
);

interface BootPrefetchRunOptions {
  readonly localStorage?: Record<string, string>;
  readonly origin?: string;
  readonly innerWidth?: number;
  readonly ttlMs?: number;
  readonly fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
}

function runBootPrefetchScript(
  pathname: string,
  search = "",
  options: BootPrefetchRunOptions = {},
) {
  const fetched: Array<{ url: string; init?: RequestInit }> = [];
  const timers = new Map<number, () => void>();
  let nextTimerId = 1;
  const storageMap = new Map(Object.entries(options.localStorage ?? {}));
  const manifestJson = JSON.stringify({
    apiRoutes: bootPrefetchRoutes,
    ttlMs: options.ttlMs ?? bootPrefetchDefaults.ttlMs,
    homeDefaults: {
      pageSize: bootPrefetchDefaults.assistantHomePageSize,
      maxBodyBytes: bootPrefetchDefaults.assistantHomeMaxBodyBytes,
    },
  });
  const pagehideListeners: Array<() => void> = [];
  const windowObj: Record<string, unknown> = {
    location: { pathname, search, origin: options.origin ?? "https://dokod.ai" },
    ...(options.innerWidth !== undefined ? { innerWidth: options.innerWidth } : {}),
    __dokodBootFinished: true,
    localStorage: {
      getItem: (key: string) => storageMap.get(key) ?? null,
    },
    fetch: (url: string, init?: RequestInit) => {
      fetched.push({ url, init });
      if (options.fetchImpl) return options.fetchImpl(url, init);
      return Promise.resolve(new Response(JSON.stringify({ code: "OK", data: {}, errmsg: "" }), { status: 200 }));
    },
    setTimeout: (fn: () => void) => {
      const id = nextTimerId++;
      timers.set(id, fn);
      return id;
    },
    clearTimeout: (id: number) => {
      timers.delete(id);
    },
    addEventListener: (event: string, listener: () => void) => {
      if (event === "pagehide") pagehideListeners.push(listener);
    },
  };
  const documentObj = {
    documentElement: { setAttribute() {}, removeAttribute() {} },
    getElementById: (id: string) =>
      id === "dokod-boot-manifest" ? { textContent: manifestJson } : null,
  };
  const context = vm.createContext({
    window: windowObj,
    document: documentObj,
    URL,
    URLSearchParams,
    AbortController,
    Date,
  });
  vm.runInContext(BOOT_PREFETCH_SCRIPT, context);
  return {
    urls: fetched.map((f) => f.url),
    fetched,
    windowObj,
    timers,
    firePagehide: () => {
      for (const fn of pagehideListeners) fn();
    },
  };
}

describe("payment page returns", () => {
  it("reads the order, its outcome and what it was for at the address payment pages return to only", () => {
    for (const outcome of ["success", "cancel"]) {
      const query = `?checkout=${outcome}&orderNo=ord%2B1&skuCode=foo`;
      assert.deepEqual(readPaymentReturn("/computers", query), { orderNo: "ord+1", outcome, sku: "foo" });
      for (const path of ["/", "/drive"]) assert.equal(readPaymentReturn(path, query), null);
    }
  });

  it("takes neither other addresses nor unreadable orders for a payment", () => {
    assert.equal(readPaymentReturn("/computers", ""), null);
    assert.equal(readPaymentReturn("/computers", "?orderNo=ord-1"), null);
    assert.equal(readPaymentReturn("/computers", "?checkout=paid&orderNo=ord-1"), null);
    assert.equal(readPaymentReturn("/computers", "?checkout=success&orderNo=%7BORDER_NO%7D")?.orderNo, undefined);
    assert.equal(readPaymentReturn("/computers", "?checkout=success&orderNo=%3Cb%3E")?.orderNo, undefined);
  });

  it("reads a billing portal return as one without an order", () => {
    assert.deepEqual(readPaymentReturn("/computers", "?billingPortalReturn=1"), {});
  });
});

describe("resolveBootTarget & inline boot-prefetch alignment", () => {
  it("routes /workbench/?assistantSettings=channels|im|platforms to channels and not home", () => {
    for (const alias of ["channels", "im", "platforms", " Channels "]) {
      const search = `?assistantSettings=${encodeURIComponent(alias)}`;
      const route = readWorkbenchLocation("/workbench/", search);
      const target = resolveBootTarget("/workbench/", search);
      assert.deepEqual(route, { surface: "channels" });
      assert.equal(target.isWorkbench, true);
      assert.equal(target.isHome, false);
      assert.equal(target.surface, "channels");

      const prefetched = runBootPrefetchScript("/workbench/", search).urls;
      assert.deepEqual(prefetched, ["/v1/account", "/v1/realtime/endpoint"]);
    }
  });

  it("dispatches the fixed home early-fetch set: the default Tasks tab reads its directory, never the inbox", () => {
    for (const path of ["/", "/workbench", "/workbench/", "/workbench/activity"]) {
      const target = resolveBootTarget(path, "");
      assert.equal(target.isWorkbench, true);
      assert.equal(target.isHome, true);
      assert.equal(target.surface, "home");

      const prefetched = runBootPrefetchScript(path, "").urls;
      assert.deepEqual(prefetched, [
        "/v1/account",
        "/v1/assistant/home?pageSize=20&maxBodyBytes=2048",
        "/v1/agent-manage/agents",
        bootPrefetchRoutes.computers,
        bootPrefetchRoutes.pendingItems,
        "/v1/realtime/endpoint",
        bootPrefetchRoutes.threadDirectory,
      ]);
    }
  });

  it("early-fetches the list of the tab a docked, open right rail restores, as the TypeScript twin and Home resolve it", () => {
    const layout = (value: unknown) => ({ "dokod.assistant.home-layout": JSON.stringify(value) });
    const closed = { "dokod.workbench.right-inspector-open": "0" };
    const cases: Array<{
      readonly name: string;
      readonly storage: Record<string, string>;
      readonly width?: number;
      readonly tab: "tasks" | "inbox" | null;
    }> = [
      { name: "empty storage", storage: {}, tab: "tasks" },
      { name: "open rail without a layout", storage: { "dokod.workbench.right-inspector-open": "1" }, tab: "tasks" },
      { name: "layout without a tab", storage: layout({ panelWidth: 320, panelCustomWidth: true }), tab: "tasks" },
      { name: "layout is not an object", storage: layout(null), tab: "tasks" },
      { name: "saved tasks tab", storage: layout({ activePanelTab: "tasks" }), tab: "tasks" },
      { name: "saved inbox tab", storage: layout({ activePanelTab: "inbox" }), tab: "inbox" },
      {
        name: "saved outputs tab skips inbox and task prefetch",
        storage: {
          ...layout({ activePanelTab: "outputs", panelTabOrder: ["inbox", "tasks"] }),
          "dokod.settings.general.v1": JSON.stringify({ showHomeOutputsTab: true }),
        },
        tab: null,
      },
      {
        name: "saved outputs tab falls back to inbox when matters is enabled",
        storage: {
          ...layout({ activePanelTab: "outputs", panelTabOrder: ["inbox", "tasks"] }),
          "dokod.settings.general.v1": JSON.stringify({ showHomeOutputsTab: true, mattersEnabled: true }),
        },
        tab: "inbox",
      },
      {
        name: "saved outputs tab falls back to tasks when matters is enabled",
        storage: {
          ...layout({ activePanelTab: "outputs", panelTabOrder: ["tasks", "inbox"] }),
          "dokod.settings.general.v1": JSON.stringify({ showHomeOutputsTab: true, mattersEnabled: true }),
        },
        tab: "tasks",
      },
      { name: "inbox-first order", storage: layout({ panelTabOrder: ["inbox", "tasks"] }), tab: "inbox" },
      { name: "tasks-first order", storage: layout({ panelTabOrder: ["tasks", "inbox"] }), tab: "tasks" },
      {
        name: "saved tab over order",
        storage: layout({ activePanelTab: "tasks", panelTabOrder: ["inbox", "tasks"] }),
        tab: "tasks",
      },
      { name: "closed rail on tasks", storage: { ...closed, ...layout({ activePanelTab: "tasks" }) }, tab: null },
      { name: "closed rail on inbox", storage: { ...closed, ...layout({ activePanelTab: "inbox" }) }, tab: null },
      { name: "390px viewport", storage: {}, width: 390, tab: null },
      { name: "719px viewport", storage: {}, width: 719, tab: null },
      { name: "720px viewport", storage: {}, width: 720, tab: "tasks" },
      { name: "1280px viewport on inbox", storage: layout({ activePanelTab: "inbox" }), width: 1280, tab: "inbox" },
      { name: "unreadable layout is not guessed", storage: { "dokod.assistant.home-layout": "{" }, tab: null },
    ];
    for (const { name, storage, width, tab } of cases) {
      const urls = runBootPrefetchScript("/workbench/", "", { localStorage: storage, innerWidth: width }).urls;
      const adapter = { getItem: (key: string) => storage[key] ?? null };
      assert.equal(urls.includes(bootPrefetchRoutes.threadDirectory), tab === "tasks", `${name}: inline tasks`);
      assert.equal(urls.includes(bootPrefetchRoutes.inbox), tab === "inbox", `${name}: inline inbox`);
      assert.equal(isRestoredInboxRailVisible(adapter, width ?? null), tab === "inbox", `${name}: JS inbox`);
      if (tab !== null) {
        assert.equal(
          readAssistantPanelTab(adapter, { allowOutputs: readShowHomeOutputsTabPref(adapter) }),
          tab,
          `${name}: Home restores the same tab`,
        );
      }
    }
  });

  it("claims the early-fetched Tasks directory with the read Home issues, once", async () => {
    const early = { threads: [{ id: "thr_early" }], counts: { working: 1 } };
    const run = runBootPrefetchScript("/workbench/", "", {
      fetchImpl: async (url) =>
        Response.json({ code: "OK", data: url === bootPrefetchRoutes.threadDirectory ? early : {}, errmsg: "" }),
    });
    await withMockWindow(run.windowObj, async () => {
      const previousFetch = globalThis.fetch;
      const fallbackUrls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        fallbackUrls.push(String(input));
        return Response.json({ code: "OK", data: { threads: [{ id: "thr_fallback" }] }, errmsg: "" });
      }) as typeof fetch;
      try {
        const { thread } = createWebDokodClient();
        const query = { includeRouter: false, includePreview: true };
        const first = await thread.directory(query, new AbortController().signal);
        assert.deepEqual(first.threads.map((item) => item.id), ["thr_early"]);
        assert.deepEqual(fallbackUrls, []);
        const second = await thread.directory(query, new AbortController().signal);
        assert.deepEqual(second.threads.map((item) => item.id), ["thr_fallback"]);
        assert.equal(fallbackUrls.length, 1);
      } finally {
        globalThis.fetch = previousFetch;
        clearBootApiPrefetchPool();
      }
    });
  });

  it("claims HTML early-fetch responses for computers and pendingItems on Home boot", async () => {
    const earlyComputers = {
      computers: [{ computerId: "h_1", name: "Cloud 1", kind: "cloud", status: "ready" }],
      hasMore: false,
    };
    const earlyPending = { pendingQuestions: [], pendingSetupRequests: [] };
    const run = runBootPrefetchScript("/workbench/", "", {
      fetchImpl: async (url) => {
        if (url === "/v1/account") {
          return Response.json({ code: "OK", data: { id: "u_1", displayName: "User" }, errmsg: "" });
        }
        if (url === bootPrefetchRoutes.computers) {
          return Response.json({ code: "OK", data: earlyComputers, errmsg: "" });
        }
        if (url === bootPrefetchRoutes.pendingItems) {
          return Response.json({ code: "OK", data: earlyPending, errmsg: "" });
        }
        return Response.json({ code: "OK", data: {}, errmsg: "" });
      },
    });
    const fallbackUrls: string[] = [];
    await withMockWindow(run.windowObj, async () => {
      const previousFetch = globalThis.fetch;
      globalThis.fetch = async (input) => {
        fallbackUrls.push(String(input));
        return Response.json({ code: "OK", data: {}, errmsg: "" });
      };
      try {
        const client = startBootReads("/workbench/", createWebDokodClient(withBootApiPrefetch(globalThis.fetch, { alwaysEnable: true })));
        const signal = new AbortController().signal;
        const account = await client.account.get(signal);
        assert.equal(account.id, "u_1");
        const [computers, pendingItems] = await Promise.all([
          client.computer.list(0, signal),
          client.assistant.pendingItems(signal),
        ]);
        assert.equal(computers.computers.length, 1);
        assert.equal(computers.computers[0]?.computerId, "h_1");
        assert.deepEqual(pendingItems.pendingQuestions, []);
        assert.deepEqual(pendingItems.pendingSetupRequests, []);
        assert.deepEqual(fallbackUrls, []);
      } finally {
        globalThis.fetch = previousFetch;
        clearBootApiPrefetchPool();
      }
    });
  });

  it("targets explicit URL routerConversationId directly in HTML early fetch", () => {
    const prefetched = runBootPrefetchScript("/workbench/", "?routerConversationId=rc_side_7").urls;
    assert.deepEqual(prefetched, [
      "/v1/account",
      "/v1/assistant/home?pageSize=20&maxBodyBytes=2048&routerConversationId=rc_side_7",
      "/v1/agent-manage/agents",
      bootPrefetchRoutes.computers,
      bootPrefetchRoutes.pendingItems,
      "/v1/realtime/endpoint",
      bootPrefetchRoutes.threadDirectory,
    ]);

    const legacyPrefetched = runBootPrefetchScript("/workbench/tasks", "?thread=thr_123").urls;
    assert.ok(legacyPrefetched.includes("/v1/assistant/home?pageSize=20&maxBodyBytes=2048"));
    assert.equal(legacyPrefetched.includes("/v1/threads/thr_123"), false);
  });

  it("early-fetches exactly the Task reads that the page asks for", () => {
    const early = runBootPrefetchScript("/workbench/tasks", "?thread=thr_123").urls;
    const asked: string[] = [];
    const fetchApi: typeof fetch = async (input) => {
      asked.push(String(input));
      return Response.json({ code: "OK", data: {}, errmsg: "" });
    };
    try {
      startBootReads("/workbench/tasks", createWebDokodClient(fetchApi), "?thread=thr_123");
      const taskKeys = (urls: readonly string[]) =>
        urls.filter((url) => url.includes("/threads/thr_123/")).map((url) => canonicalBootPrefetchKey("GET", url)).sort();
      assert.equal(taskKeys(asked).length, 2);
      assert.deepEqual(taskKeys(early), taskKeys(asked));
    } finally {
      clearBootApiPrefetchPool();
    }
  });

  it("classifies L2 direct URLs accurately without triggering home prefetch", () => {
    const cases: Array<[string, string, string, string[]]> = [
      [
        "/workbench/workspaces",
        "?computer=ws_1&tab=files",
        "workspaces",
        [
          "/v1/account",
          "/v1/realtime/endpoint",
          bootPrefetchRoutes.computers,
          bootPrefetchRoutes.agents,
          bootPrefetchRoutes.routerProfile,
        ],
      ],
      [
        "/workbench/computers",
        "?computer=h_1",
        "computers",
        [
          "/v1/account",
          "/v1/realtime/endpoint",
          bootPrefetchRoutes.computers,
          bootPrefetchRoutes.agents,
          bootPrefetchRoutes.routerProfile,
        ],
      ],
      ["/usage", "", "usage", ["/v1/account", "/v1/realtime/endpoint"]],
      ["/workbench/drive/folders/dir_1", "", "assets", ["/v1/account", "/v1/realtime/endpoint"]],
      ["/workbench/automations", "?automation=auto_1", "automations", ["/v1/account", "/v1/realtime/endpoint"]],
      ["/workbench/extensions/skills", "", "connectors", ["/v1/account", "/v1/realtime/endpoint"]],
      ["/workbench/channels", "", "channels", ["/v1/account", "/v1/realtime/endpoint"]],
    ];
    for (const [pathname, search, expectedSurface, expectedUrls] of cases) {
      const target = resolveBootTarget(pathname, search);
      assert.equal(target.isWorkbench, true);
      assert.equal(target.isHome, false);
      assert.equal(target.surface, expectedSurface);

      const prefetched = runBootPrefetchScript(pathname, search).urls;
      assert.deepEqual(prefetched, expectedUrls);
      assert.equal(
        prefetched.some((url) => url.startsWith("/v1/assistant/home")),
        false,
      );
    }
  });

  it("claims HTML early-fetch responses for computers, agents, and routerProfile on direct /computers boot", async () => {
    const earlyComputers = {
      computers: [{ computerId: "h_1", name: "Cloud 1", kind: "cloud", status: "running" }],
      hasMore: false,
    };
    const earlyAgents = { agents: [], catalog: [], defaultAgentKey: "" };
    const earlyRouterProfile = {
      profile: {
        computerId: "h_1",
        agentKey: "antigravity",
        modelSourceId: "src_1",
        model: "gemini",
        reasoningEffort: "",
        speed: "",
        compactThreshold: "0",
      },
    };
    const run = runBootPrefetchScript("/computers", "", {
      fetchImpl: async (url) => {
        if (url === "/v1/account") {
          return Response.json({ code: "OK", data: { id: "u_1", displayName: "User" }, errmsg: "" });
        }
        if (url === bootPrefetchRoutes.computers) {
          return Response.json({ code: "OK", data: earlyComputers, errmsg: "" });
        }
        if (url === bootPrefetchRoutes.agents) {
          return Response.json({ code: "OK", data: earlyAgents, errmsg: "" });
        }
        if (url === bootPrefetchRoutes.routerProfile) {
          return Response.json({ code: "OK", data: earlyRouterProfile, errmsg: "" });
        }
        return Response.json({ code: "OK", data: {}, errmsg: "" });
      },
    });
    const fallbackUrls: string[] = [];
    await withMockWindow(run.windowObj, async () => {
      const previousFetch = globalThis.fetch;
      globalThis.fetch = async (input) => {
        fallbackUrls.push(String(input));
        return Response.json({ code: "OK", data: {}, errmsg: "" });
      };
      try {
        const client = startBootReads("/computers", createWebDokodClient(withBootApiPrefetch(globalThis.fetch, { alwaysEnable: true })));
        const signal = new AbortController().signal;
        const account = await client.account.get(signal);
        assert.equal(account.id, "u_1");
        const [computers, agents, routerProfile] = await Promise.all([
          client.computer.list(0, signal),
          client.agentManage.listAgents(signal),
          client.assistant.routerProfile.get(signal),
        ]);
        assert.equal(computers.computers.length, 1);
        assert.equal(computers.computers[0]?.computerId, "h_1");
        assert.deepEqual(agents.agents, []);
        assert.equal(routerProfile.profile?.agentKey, "antigravity");
        assert.deepEqual(fallbackUrls, []);
      } finally {
        globalThis.fetch = previousFetch;
        clearBootApiPrefetchPool();
      }
    });
  });

  it("keeps OAuth callback routes independent of workbench and home prefetch", () => {
    for (const callbackPath of [
      "/github/callback",
      "/connectors/mcp-callback",
      "/custom-mcp/callback",
    ]) {
      const target = resolveBootTarget(callbackPath, "?code=abc&state=xyz");
      assert.equal(target.isWorkbench, false);
      assert.equal(target.isHome, false);
      assert.equal(target.surface, null);

      const prefetched = runBootPrefetchScript(callbackPath, "?code=abc&state=xyz").urls;
      assert.deepEqual(prefetched, []);
    }
  });
});

describe("boot early-fetch pool claim, expiration, fallback, and logout clearing", () => {
  it("claims once by canonical (method, path, normalized query) and falls back on second call", async () => {
    const earlyResponse = new Response(JSON.stringify({ code: "OK", data: { fromEarly: true }, errmsg: "" }), { status: 200 });
    const run = runBootPrefetchScript("/workbench/", "", {
      fetchImpl: async (url) =>
        url.startsWith("/v1/assistant/home")
          ? earlyResponse
          : new Response(JSON.stringify({ code: "OK", data: {}, errmsg: "" }), { status: 200 }),
    });

    await withMockWindow(run.windowObj, async () => {
      let fallbackCalls = 0;
      const wrapped = withBootApiPrefetch(
        async () => {
          fallbackCalls += 1;
          return new Response(JSON.stringify({ code: "OK", data: { fromFallback: true }, errmsg: "" }), { status: 200 });
        },
        { alwaysEnable: true },
      );

      // Reversed query parameter order must still claim the early fetch entry.
      const first = await wrapped("/v1/assistant/home?maxBodyBytes=2048&pageSize=20");
      assert.equal(fallbackCalls, 0);
      assert.deepEqual((await first.json()).data, { fromEarly: true });

      // Second identical read must NOT reuse the already-claimed entry.
      const second = await wrapped("/v1/assistant/home?pageSize=20&maxBodyBytes=2048");
      assert.equal(fallbackCalls, 1);
      assert.deepEqual((await second.json()).data, { fromFallback: true });
    });
  });

  it("drops expired pool entries past TTL and executes a fresh read", async () => {
    const run = runBootPrefetchScript("/workbench/", "", { ttlMs: 1_000 });
    await withMockWindow(run.windowObj, async () => {
      let fallbackCalls = 0;
      const futureNow = () => Date.now() + 5_000;
      const wrapped = withBootApiPrefetch(
        async () => {
          fallbackCalls += 1;
          return new Response(JSON.stringify({ code: "OK", data: { fresh: true }, errmsg: "" }), { status: 200 });
        },
        { alwaysEnable: true, now: futureNow },
      );

      const res = await wrapped("/v1/account");
      assert.equal(fallbackCalls, 1);
      assert.deepEqual((await res.json()).data, { fresh: true });
    });
  });

  it("silently degrades to one regular fetch on transient transport failure or 5xx, while preserving UNAUTHENTICATED", async () => {
    const run = runBootPrefetchScript("/workbench/", "", {
      fetchImpl: async (url) => {
        if (url === "/v1/account") {
          return new Response(JSON.stringify({ code: "UNAUTHENTICATED", data: null, errmsg: "sign in" }), { status: 200 });
        }
        if (url === "/v1/agent-manage/agents") {
          throw new TypeError("network reset");
        }
        if (url === "/v1/realtime/endpoint") {
          return new Response("bad gateway", { status: 502 });
        }
        return new Response(JSON.stringify({ code: "OK", data: {}, errmsg: "" }), { status: 200 });
      },
    });

    await withMockWindow(run.windowObj, async () => {
      const fallbackUrls: string[] = [];
      const wrapped = withBootApiPrefetch(
        async (input) => {
          fallbackUrls.push(String(input));
          return new Response(JSON.stringify({ code: "OK", data: { recovered: true }, errmsg: "" }), { status: 200 });
        },
        { alwaysEnable: true },
      );

      // UNAUTHENTICATED flows straight through to guest flow without triggering fallback fetch.
      const accountRes = await wrapped("/v1/account");
      assert.equal((await accountRes.json()).code, "UNAUTHENTICATED");
      assert.deepEqual(fallbackUrls, []);

      // Transient network rejection degrades silently once.
      const agentsRes = await wrapped("/v1/agent-manage/agents");
      assert.deepEqual((await agentsRes.json()).data, { recovered: true });
      assert.deepEqual(fallbackUrls, ["/v1/agent-manage/agents"]);

      // Transient 502 degrades silently once.
      const rtRes = await wrapped("/v1/realtime/endpoint");
      assert.deepEqual((await rtRes.json()).data, { recovered: true });
      assert.deepEqual(fallbackUrls, ["/v1/agent-manage/agents", "/v1/realtime/endpoint"]);
    });
  });

  it("cancels in-flight claimed fetch when caller aborts and clears pool completely on logout/account switch", async () => {
    const signals = new Map<string, AbortSignal | undefined>();
    const run = runBootPrefetchScript("/workbench/", "", {
      fetchImpl: (url, init) => {
        signals.set(url, init?.signal ?? undefined);
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError"));
          });
        });
      },
    });

    await withMockWindow(run.windowObj, async () => {
      const wrapped = withBootApiPrefetch(
        async () => new Response(JSON.stringify({ code: "OK", data: {}, errmsg: "" }), { status: 200 }),
        { alwaysEnable: true },
      );

      const caller = new AbortController();
      const pending = wrapped("/v1/account", { signal: caller.signal });
      caller.abort(new Error("caller-cancelled"));
      await assert.rejects(pending, /caller-cancelled/);
      assert.equal(signals.get("/v1/account")?.aborted, true);

      // Clearing pool on logout aborts all remaining unclaimed in-flight fetches.
      const pool = run.windowObj.__dokodBootApiPrefetch as {
        entries: Record<string, unknown>;
      };
      const homeKey = canonicalBootPrefetchKey("GET", "/v1/assistant/home?pageSize=20&maxBodyBytes=2048", "https://dokod.ai")!;
      assert.ok(pool.entries[homeKey]);

      clearBootApiPrefetchPool();
      assert.equal(run.windowObj.__dokodBootApiPrefetch, undefined);
      assert.equal(signals.get("/v1/assistant/home?pageSize=20&maxBodyBytes=2048")?.aborted, true);
      assert.equal(signals.get("/v1/agent-manage/agents")?.aborted, true);
      assert.equal(signals.get("/v1/realtime/endpoint")?.aborted, true);
    });
  });

  it("invalidates entire boot batch (HTML pool + claimed SDK Home promise) when /v1/account hits 503 and retries to a different account", async () => {
    const run = runBootPrefetchScript("/workbench/", "", {
      fetchImpl: async (url) => {
        if (url === "/v1/account") {
          return new Response("service unavailable", { status: 503 });
        }
        if (url.startsWith("/v1/assistant/home")) {
          // Early-fetched Home succeeded with OLD account A's payload!
          return new Response(
            JSON.stringify({ code: "OK", data: { owner: "account-A" }, errmsg: "" }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ code: "OK", data: {}, errmsg: "" }), { status: 200 });
      },
    });

    await withMockWindow(run.windowObj, async () => {
      const freshFetches: string[] = [];
      const transport = withBootApiPrefetch(
        async (input) => {
          const url = String(input);
          freshFetches.push(url);
          if (url === "/v1/account") {
            return new Response(
              JSON.stringify({ code: "OK", data: { id: "account-B" }, errmsg: "" }),
              { status: 200 },
            );
          }
          if (url.startsWith("/v1/assistant/home")) {
            return new Response(
              JSON.stringify({ code: "OK", data: { owner: "account-B" }, errmsg: "" }),
              { status: 200 },
            );
          }
          return new Response(JSON.stringify({ code: "OK", data: {}, errmsg: "" }), { status: 200 });
        },
        { alwaysEnable: true },
      );

      const mockDokod = {
        account: {
          get: async (signal: AbortSignal) => {
            const res = await transport("/v1/account", { signal });
            return (await res.json()).data as { id: string };
          },
        },
        realtime: {
          endpoint: async (signal: AbortSignal) => {
            const res = await transport("/v1/realtime/endpoint", { signal });
            return (await res.json()).data;
          },
        },
        assistant: {
          home: async (signal: AbortSignal) => {
            const res = await transport("/v1/assistant/home?pageSize=20&maxBodyBytes=2048", { signal });
            return (await res.json()).data as { owner: string };
          },
          pendingItems: async (signal: AbortSignal) => {
            const res = await transport("/v1/assistant/pending-items", { signal });
            return (await res.json()).data;
          },
        },
        computer: {
          list: async (_offset: number, signal: AbortSignal) => {
            const res = await transport("/v1/computer?limit=100&offset=0", { signal });
            return (await res.json()).data;
          },
        },
        inbox: {
          list: async () => ({ items: [], connectors: [], nextCursor: "" }),
        },
        agentManage: {
          listAgents: async (signal: AbortSignal) => {
            const res = await transport("/v1/agent-manage/agents", { signal });
            return (await res.json()).data;
          },
        },
      };

      // startBootReads claims BOTH /v1/account and /v1/assistant/home from the HTML pool synchronously.
      startBootReads("/workbench/", mockDokod as never, "");
      const account = await mockDokod.account.get(new AbortController().signal);
      assert.equal(account.id, "account-B");

      // Account B's Home MUST NOT receive Account A's early-fetched Home response.
      const home = await mockDokod.assistant.home(new AbortController().signal);
      assert.equal(home.owner, "account-B");
      assert.ok(freshFetches.includes("/v1/account"));
      assert.ok(freshFetches.includes("/v1/assistant/home?pageSize=20&maxBodyBytes=2048"));
    });
  });

  it("enforces confirmed account consistency when account changes between boot reads and Home consumption", async () => {
    clearBootApiPrefetchPool();
    confirmBootPrefetchAccount("account-A");
    let homeCalls = 0;
    const mockDokod = {
      assistant: {
        home: async (_signal: AbortSignal, _ps?: number, _mb?: number, routerId?: string) => {
          homeCalls += 1;
          return { owner: routerId ? `side-${homeCalls}` : `main-${homeCalls}` };
        },
      },
    };
    const fakeStorage = new Map<string, string>([
      [
        "dokod.assistant.tabs.v1.account-A",
        JSON.stringify({
          mainId: "rc-main",
          openTabOrder: ["rc-main", "rc-side-a"],
          activeTabId: "rc-side-a",
        }),
      ],
    ]);
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => fakeStorage.get(k) ?? null },
    });
    try {
      const prefetchedSide = prefetchAccountSideRouterHome(
        mockDokod as never,
        "account-A",
        "/workbench/",
        "",
      );
      assert.equal(prefetchedSide, "rc-side-a");
      assert.equal(homeCalls, 1);

      // Account switches to account-B before side Home is consumed -> stale side Home discarded.
      confirmBootPrefetchAccount("account-B");
      await assert.rejects(mockDokod.assistant.home(new AbortController().signal, undefined, undefined, "rc-side-a"), { name: "AbortError" });
      await assert.rejects(mockDokod.assistant.home(new AbortController().signal), { name: "AbortError" });
      assert.equal(homeCalls, 1);
    } finally {
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, "localStorage", prevLocalStorage);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
      clearBootApiPrefetchPool();
    }
  });

  it("degrades safely when window.localStorage getter throws SecurityError", () => {
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
    try {
      assert.equal(isRestoredInboxRailVisible(), false);
      assert.deepEqual(readSavedRouterTabTarget("acc-1"), {
        activeTabId: "",
        savedMainId: undefined,
        isLocalDraft: false,
        isLikelyMain: true,
      });
      const mockDokod = {
        account: { get: async () => ({ id: "acc-1" }) },
        realtime: { endpoint: async () => ({ url: "wss://example" }) },
        assistant: { home: async () => ({}), pendingItems: async () => ({}) },
        computer: { list: async () => ({ computers: [], hasMore: false, removed: [] }) },
        inbox: { list: async () => ({ items: [] }) },
        agentManage: { listAgents: async () => ({ agents: [] }) },
      };
      assert.doesNotThrow(() => startBootReads("/workbench/", mockDokod as never, ""));
    } finally {
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, "localStorage", prevLocalStorage);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
      clearBootApiPrefetchPool();
    }
  });

  it("enforces TTL, BFCache pagehide cleanup, and transient-failure release on SDK prefetchBootRead wrappers", async () => {
    // 1. TTL expiry discards unconsumed SDK prefetch.
    let nowMs = 1_000;
    let ttlCalls = 0;
    const ttlWrapped = prefetchBootRead(
      async () => {
        ttlCalls += 1;
        return `val-${ttlCalls}`;
      },
      { ttlMs: 500, now: () => nowMs },
    );
    assert.equal(ttlCalls, 1);
    nowMs = 2_000; // past TTL
    assert.equal(await ttlWrapped(new AbortController().signal), "val-2");
    assert.equal(ttlCalls, 2);

    // 2. BFCache pagehide clears unconsumed SDK prefetch via window pagehide listener.
    const pagehideListeners: Array<(event: { persisted: boolean }) => void> = [];
    const mockWindow = {
      location: { pathname: "/workbench/", search: "", origin: "https://dokod.ai" },
      addEventListener: (event: string, listener: (e: { persisted: boolean }) => void) => {
        if (event === "pagehide") pagehideListeners.push(listener);
      },
      clearTimeout,
    };
    await withMockWindow(mockWindow, async () => {
      let bfCalls = 0;
      let abortedOnPagehide = false;
      const bfWrapped = prefetchBootRead(async (signal) => {
        bfCalls += 1;
        signal.addEventListener("abort", () => {
          abortedOnPagehide = true;
        });
        return `bf-${bfCalls}`;
      });
      assert.equal(bfCalls, 1);
      for (const listener of pagehideListeners) {
        listener({ persisted: true });
      }
      assert.equal(abortedOnPagehide, true);
      await assert.rejects(bfWrapped(new AbortController().signal), { name: "AbortError" });
      assert.equal(bfCalls, 1);
    });

    // 3. Transient failure releases unconsumed entry so consumer runs a clean read.
    let transientCalls = 0;
    const transientWrapped = prefetchBootRead(async () => {
      transientCalls += 1;
      if (transientCalls === 1) throw new TypeError("socket reset");
      return "recovered";
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(await transientWrapped(new AbortController().signal), "recovered");
    assert.equal(transientCalls, 2);
  });

  it("early-fetches the Home of the side conversation the last account was on, as the TypeScript twin resolves it", () => {
    const tabs = (saved: unknown, account = "acc-1") => ({
      [ACCOUNT_MARKER_KEY]: "acc-1",
      [ASSISTANT_TABS_STORAGE_KEY_PREFIX + account]: typeof saved === "string" ? saved : JSON.stringify(saved),
    });
    const onSide = tabs({ mainId: "rc-main", openTabOrder: ["rc-main", "rc-side"], activeTabId: "rc-side" });
    const cases: Array<{
      readonly name: string;
      readonly storage: Record<string, string>;
      readonly search?: string;
      readonly routerId: string;
    }> = [
      { name: "side tab", storage: onSide, routerId: "rc-side" },
      { name: "no confirmed account", storage: { ...onSide, [ACCOUNT_MARKER_KEY]: "" }, routerId: "" },
      { name: "tabs of another account", storage: tabs({ mainId: "rc-main", openTabOrder: ["rc-main", "rc-side"], activeTabId: "rc-side" }, "acc-2"), routerId: "" },
      { name: "main tab", storage: tabs({ mainId: "rc-main", openTabOrder: ["rc-main", "rc-side"], activeTabId: "rc-main" }), routerId: "" },
      { name: "first tab without a saved main", storage: tabs({ openTabOrder: ["rc-a", "rc-b"], activeTabId: "rc-a" }), routerId: "" },
      { name: "later tab without a saved main", storage: tabs({ openTabOrder: ["rc-a", "rc-b"], activeTabId: "rc-b" }), routerId: "rc-b" },
      { name: "empty saved main", storage: tabs({ mainId: "", openTabOrder: ["rc-a"], activeTabId: "rc-a" }), routerId: "rc-a" },
      { name: "draft id", storage: tabs({ mainId: "rc-main", openTabOrder: ["rc-main", "draft-1"], activeTabId: "draft-1" }), routerId: "" },
      { name: "local draft", storage: tabs({ mainId: "rc-main", openTabOrder: ["rc-main", "rc-new"], activeTabId: "rc-new", drafts: { "rc-new": {} } }), routerId: "" },
      { name: "active tab not open", storage: tabs({ mainId: "rc-main", openTabOrder: ["rc-main"], activeTabId: "rc-side" }), routerId: "" },
      { name: "unreadable tabs", storage: tabs("{"), routerId: "" },
      { name: "URL conversation wins", storage: onSide, search: "?routerConversationId=rc-url", routerId: "rc-url" },
      { name: "URL draft", storage: onSide, search: "?routerConversationId=draft-9", routerId: "rc-side" },
    ];
    for (const { name, storage, search = "", routerId } of cases) {
      const adapter = { getItem: (key: string) => storage[key] ?? null };
      assert.equal(
        readExplicitUrlRouterConversationId(search) || readLastAccountSideRouterId(adapter),
        routerId,
        `${name}: TypeScript twin`,
      );
      const urls = runBootPrefetchScript("/workbench/", search, { localStorage: storage }).urls;
      const homeUrls = urls.filter((url) => url.startsWith(bootPrefetchRoutes.assistantHome));
      assert.deepEqual(homeUrls, [buildAssistantHomePrefetchPath(routerId)], `${name}: inline Home`);
    }
  });

  it("hands the boot Home of the last account's side conversation only to that account", async () => {
    const storage = new Map<string, string>([
      [ACCOUNT_MARKER_KEY, "account-A"],
      [
        ASSISTANT_TABS_STORAGE_KEY_PREFIX + "account-A",
        JSON.stringify({ mainId: "rc-main-a", openTabOrder: ["rc-main-a", "rc-side-a"], activeTabId: "rc-side-a" }),
      ],
      [
        ASSISTANT_TABS_STORAGE_KEY_PREFIX + "account-B",
        JSON.stringify({ mainId: "rc-main-b", openTabOrder: ["rc-main-b"], activeTabId: "rc-main-b" }),
      ],
    ]);
    const homeReads: string[] = [];
    const client = () => ({
      account: { get: async () => ({ id: "account-A" }) },
      realtime: { endpoint: async () => ({ url: "wss://example" }) },
      assistant: {
        home: async (_signal: AbortSignal, _pageSize?: number, _maxBodyBytes?: number, routerId?: string) => {
          homeReads.push(routerId ?? "main");
          return { routerId: routerId ?? "main" };
        },
        pendingItems: async () => ({ pendingQuestions: [], pendingSetupRequests: [] }),
      },
      computer: { list: async () => ({ computers: [], hasMore: false, removed: [] }) },
      inbox: { list: async () => ({ items: [] }) },
      agentManage: { listAgents: async () => ({ agents: [] }) },
    });
    const signal = new AbortController().signal;
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (key: string) => storage.get(key) ?? null },
    });
    try {
      // The same account claims the side Home read at boot; nothing waits for the account.
      const same = startBootReads("/workbench/", client() as never, "");
      assert.deepEqual(homeReads, ["rc-side-a"]);
      assert.equal(prefetchAccountSideRouterHome(same, "account-A", "/workbench/", ""), "rc-side-a");
      assert.deepEqual(await same.assistant.home(signal, undefined, undefined, "rc-side-a"), { routerId: "rc-side-a" });
      assert.deepEqual(homeReads, ["rc-side-a"]);
      clearBootApiPrefetchPool();

      // Another account on its main conversation leaves the guess unclaimed and reads its own Home.
      homeReads.length = 0;
      const other = startBootReads("/workbench/", client() as never, "");
      assert.equal(prefetchAccountSideRouterHome(other, "account-B", "/workbench/", ""), null);
      assert.deepEqual(await other.assistant.home(signal), { routerId: "main" });
      assert.deepEqual(homeReads, ["rc-side-a", "main"]);
    } finally {
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, "localStorage", prevLocalStorage);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
      clearBootApiPrefetchPool();
    }
  });

  it("unifies empty-value fallback for explicit routerConversationId/conversation across HTML and SDK", () => {
    for (const search of [
      "?routerConversationId=&conversation=rc_side_alias",
      "?routerConversationId=%20%20&conversation=rc_side_alias",
    ]) {
      assert.equal(readExplicitUrlRouterConversationId(search), "rc_side_alias");
      const urls = runBootPrefetchScript("/workbench/", search).urls;
      assert.ok(
        urls.includes("/v1/assistant/home?pageSize=20&maxBodyBytes=2048&routerConversationId=rc_side_alias"),
        `expected HTML early fetch to target rc_side_alias for ${search}`,
      );
    }
  });

  it("skips Inbox early fetch on narrow 390px viewports where right rail is undocked even if Inbox tab was saved", () => {
    const savedInboxStorage = {
      "dokod.workbench.right-inspector-open": "1",
      "dokod.assistant.home-layout": JSON.stringify({ activePanelTab: "inbox" }),
    };
    const narrowUrls = runBootPrefetchScript("/workbench/", "", {
      innerWidth: 390,
      localStorage: savedInboxStorage,
    }).urls;
    assert.equal(narrowUrls.includes(bootPrefetchRoutes.inbox), false);

    const desktopUrls = runBootPrefetchScript("/workbench/", "", {
      innerWidth: 1280,
      localStorage: savedInboxStorage,
    }).urls;
    assert.equal(desktopUrls.includes(bootPrefetchRoutes.inbox), true);

    const storageAdapter = {
      getItem: (k: string) => savedInboxStorage[k as keyof typeof savedInboxStorage] ?? null,
    };
    assert.equal(isRestoredInboxRailVisible(storageAdapter, 390), false);
    assert.equal(isRestoredInboxRailVisible(storageAdapter, 1280), true);
  });

  it("routes /workbench/?assistantSettings=memory to home with memory section and optional params", () => {
    assert.deepEqual(readWorkbenchLocation("/workbench/", "?assistantSettings=memory"), {
      surface: "home",
      assistantSettings: "memory",
    });
    assert.deepEqual(
      readWorkbenchLocation("/workbench/", "?assistantSettings=memory&memoryPath=user%2Fprofile.md&memoryRev=12"),
      {
        surface: "home",
        assistantSettings: "memory",
        memoryPath: "user/profile.md",
      },
    );
    assert.equal(
      workbenchPath({ surface: "home", assistantSettings: "memory" }),
      "/?assistantSettings=memory",
    );
    assert.equal(
      workbenchPath({
        surface: "home",
        assistantSettings: "memory",
        memoryPath: "workflows/pr-review.md",
      }),
      "/?assistantSettings=memory&memoryPath=workflows%2Fpr-review.md",
    );
    const target = resolveBootTarget("/workbench/", "?assistantSettings=memory");
    assert.equal(target.isWorkbench, true);
    assert.equal(target.isHome, true);
    assert.equal(target.surface, "home");
  });

  it("round-trips extensions skills tab routes and ?tab=skills query", () => {
    assert.deepEqual(readWorkbenchLocation("/workbench/extensions", ""), {
      surface: "connectors",
    });
    assert.deepEqual(
      readWorkbenchLocation("/workbench/extensions/connectors", "?view=connected"),
      { surface: "connectors" },
    );
    assert.deepEqual(readWorkbenchLocation("/workbench/extensions/skills", ""), {
      surface: "connectors",
      extensionsTab: "skills",
    });
    assert.deepEqual(readWorkbenchLocation("/workbench/extensions/skills/installed", ""), {
      surface: "connectors",
      extensionsTab: "skills",
    });
    assert.deepEqual(readWorkbenchLocation("/workbench/extensions", "?tab=skills"), {
      surface: "connectors",
      extensionsTab: "skills",
    });
    assert.equal(workbenchPath({ surface: "connectors" }), "/extensions");
    assert.equal(
      workbenchPath({ surface: "connectors", extensionsTab: "skills" }),
      "/extensions/skills",
    );
  });
});

it("never retries a claimed read after identity invalidation, even if transport ignores abort", async () => {
  for (const fail of [true, false]) {
    let calls = 0;
    const gate = Promise.withResolvers<string>();
    const home = prefetchBootRead(() => { calls++; return gate.promise; });
    const result = home(new AbortController().signal);
    clearBootApiPrefetchPool();
    if (fail) gate.reject(new Error("lost connection"));
    else gate.resolve("stale");
    await assert.rejects(result, { name: "AbortError" });
    assert.equal(calls, 1);
  }
});

it("keeps the SDK deadline connected to an HTML early fetch after headers", { timeout: 1500 }, async () => {
  let transport: AbortSignal | undefined;
  const run = runBootPrefetchScript("/workbench/", "", {
    fetchImpl: async (url, init) => {
      if (url !== "/v1/account") return Response.json({});
      transport = init?.signal ?? undefined;
      return new Response(new ReadableStream({
        start(controller) {
          transport?.addEventListener("abort", () => controller.error(transport?.reason));
        },
      }));
    },
  });
  await withMockWindow(run.windowObj, async () => {
    try {
      await assert.rejects(createWebDokodClient(fetch, 40).account.get(new AbortController().signal), { kind: "REQUEST_TIMEOUT" });
      assert.equal(transport?.aborted, true);
    } finally {
      clearBootApiPrefetchPool();
    }
  });
});

function withMockWindow<T>(windowObj: Record<string, unknown>, fn: () => Promise<T>): Promise<T> {
  const previous = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = windowObj;
  return fn().finally(() => {
    (globalThis as { window?: unknown }).window = previous;
  });
}

it("keeps the identity refusal visible to the root so it can enter signed-out state", async () => {
  const transport = createWebDokodClient(async () =>
    Response.json({ code: "UNAUTHENTICATED", errmsg: "expired", data: {} }),
  );
  const client = startBootReads("/workbench/assets", transport);
  await assert.rejects(client.account.get(new AbortController().signal), { reason: "UNAUTHENTICATED" });
  clearBootApiPrefetchPool();
});

for (const outcome of ["recover", "fallback disconnect", "invalidate", "cancel"] as const) {
  it(`guards a claimed early-fetch body through completion (${outcome})`, async () => {
    let body!: ReadableStreamDefaultController<Uint8Array>;
    const early = new Response(new ReadableStream({ start(controller) { body = controller; } }));
    const run = runBootPrefetchScript("/workbench/", "", {
      fetchImpl: async url => url === "/v1/account" ? early : Response.json({}),
    });
    await withMockWindow(run.windowObj, async () => {
      let calls = 0;
      const caller = new AbortController();
      const transport = withBootApiPrefetch(async () => {
        calls++;
        if (outcome === "fallback disconnect") {
          return new Response(new ReadableStream({ start(c) { c.error(new Error("fallback reset")); } }));
        }
        return Response.json({ id: "fresh" });
      }, { alwaysEnable: true });
      const request = transport("/v1/account", { signal: caller.signal });
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.ok(early.bodyUsed);
      if (outcome === "invalidate" || outcome === "cancel") {
        if (outcome === "invalidate") clearBootApiPrefetchPool();
        else caller.abort();
        body.close(); // Transport ignores abort.
        await assert.rejects(request, { name: "AbortError" });
        assert.equal(calls, 0);
      } else {
        body.error(new Error("early reset"));
        if (outcome === "recover") assert.deepEqual(await (await request).json(), { id: "fresh" });
        else await assert.rejects(request, /fallback reset/);
        assert.equal(calls, 1);
        assert.equal(run.windowObj.__dokodBootApiPrefetch, undefined);
      }
    });
  });
}

it("prompts in place for app deep links and keeps the combined site's signed-out entry", () => {
  for (const [path, search] of [
    ["/drive", "?item=abc"],
    ["/computers", "?computer=abc"],
    ["/tasks", "?thread=work%20one"],
    ["/", "?assistantSettings=channels"],
  ]) {
    for (const desktop of [true, false]) {
      assert.equal(signedOutEntry(path, search, desktop, "/"), "sign-in");
      assert.equal(signedOutEntry(path, search, desktop, "/workbench/"), "redirect");
    }
  }
  assert.equal(signedOutEntry("/", "", true, "/"), "home");
  assert.equal(signedOutEntry("/", "", true, "/workbench/"), "redirect");
  assert.equal(signedOutEntry("/workbench/", "", true, "/workbench/"), "home");
});
