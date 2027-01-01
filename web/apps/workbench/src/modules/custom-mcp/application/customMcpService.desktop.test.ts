import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function getDokodLocale(){return 'en';} export function getDokodRuntime(){return { t(k){return k;}, has(){return false;} };} export const supportedDokodLocales = ['en']; export function formatLocaleDateTime(v){return String(v ?? '');} export function subscribeDokodLocale(){return () => {};}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = { error() {}, success() {} };";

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

const { CustomMCPService } = await import("./customMcpService.ts");

test("editing credentials reconnects with the saved server and keeps header values out of the store", async () => {
  const server = { id: "s1", displayName: "Demo", status: "connected", tools: [], headerNames: [] };
  const calls: string[] = [];
  const service = new CustomMCPService({
    listServers: async () => [server],
    updateServer: async (id, input) => {
      calls.push("update " + id);
      return { ...server, status: "disconnected", authMode: input.authMode, headerNames: ["Authorization"] };
    },
    connectServer: async (id) => {
      calls.push("connect " + id);
      return { server: { ...server, authMode: "api_key", headerNames: ["Authorization"] } };
    },
  });
  try {
    await service.loadServers();
    assert.equal(await service.updateServer("s1", {
      authMode: "api_key", headers: { Authorization: "Bearer write-only" },
    }), true);
    assert.deepEqual(calls, ["update s1", "connect s1"]);
    assert.equal(service.store.servers[0].status, "connected");
    assert.equal(JSON.stringify(service.store).includes("write-only"), false);
  } finally {
    service.dispose();
  }
});

test("editing a rejected key reports reconnect failure and retains the server's current status", async () => {
  const server = { id: "s1", displayName: "Demo", status: "connected", tools: [], headerNames: [] };
  const service = new CustomMCPService({
    listServers: async () => [server],
    updateServer: async () => ({ ...server, status: "disconnected", authMode: "api_key" }),
    connectServer: async () => ({ server: { ...server, status: "failed", errorCode: "MCP_AUTH_REQUIRED" } }),
  });
  try {
    await service.loadServers();
    assert.equal(await service.updateServer("s1", {
      authMode: "api_key", headers: { Authorization: "Bearer rejected" },
    }), false);
    assert.equal(service.store.actionError, "computers.customMcp.errors.MCP_AUTH_REQUIRED");
    assert.equal(service.store.servers[0].status, "failed");
  } finally {
    service.dispose();
  }
});

test("custom MCP OAuth completion refreshes when the desktop window regains focus", async () => {
  const opened: string[] = [];
  const focusListeners = new Set<() => void>();
  const prevWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      dokodDesktop: {},
      open(url: string) {
        opened.push(url);
        return null;
      },
      addEventListener(type: string, listener: () => void, options?: { signal?: AbortSignal }) {
        if (type !== "focus") return;
        focusListeners.add(listener);
        options?.signal?.addEventListener("abort", () => focusListeners.delete(listener), { once: true });
      },
      removeEventListener(type: string, listener: () => void) {
        if (type === "focus") focusListeners.delete(listener);
      },
      setTimeout,
    },
  });
  let completions = 0;
  let listCalls = 0;
  const server = {
    id: "s1",
    displayName: "Demo",
    status: "needs_authorization",
    toolCount: 0,
    tools: [],
    headerNames: [],
  };
  const request = () => ({
    id: "request", state: "approved", requestedName: "Demo",
    serverStatus: server.status, serverEnabled: true, requiredScopes: [],
  });
  const service = new CustomMCPService({
    getRequest: async () => request(),
    approveRequest: async () => ({
      request: request(), server,
      authorization: {
        authorizeUrl: "https://example.com/oauth?state=request",
        expiresAtUnixMs: Date.now() + 60_000,
      },
    }),
    listServers: async () => {
      listCalls++;
      return [{ ...server }, { ...server, id: "other", status: "connected" }];
    },
    createServer: async () => ({
      server,
      authorization: {
        authorizeUrl: "https://example.com/oauth?state=st",
        expiresAtUnixMs: Date.now() + 60_000,
      },
    }),
  } as never);
  try {
    await service.createServer({} as never, { onAuthorized: () => completions++ });
    assert.deepEqual(opened, ["https://example.com/oauth?state=st"]);
    assert.ok(focusListeners.size > 0);
    for (const listener of [...focusListeners]) listener();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(listCalls, 1);
    assert.equal(completions, 0);
    server.status = "connected";
    for (const listener of [...focusListeners]) { listener(); listener(); }
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(completions, 1);
    assert.equal(listCalls, 2);
    assert.equal(focusListeners.size, 0);

    server.status = "needs_authorization";
    await service.refreshRequest("request");
    await service.approveRequest("request", false);
    const form = service.store.forms.request;
    for (const listener of focusListeners) listener();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(form.waitingAuth, true);
    assert.equal(form.authorizeUrl, "https://example.com/oauth?state=request");
    assert.ok(form.authorizeExpiresAtMs > 0);
    server.status = "connected";
    for (const listener of focusListeners) listener();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(form.waitingAuth, false);
    assert.equal(form.authorizeUrl, "");
    assert.equal(form.authorizeExpiresAtMs, 0);
    assert.equal(form.note, "computers.customMcp.notes.authSynced");
    assert.equal(focusListeners.size, 0);
    assert.equal(completions, 1);
  } finally {
    service.dispose();
    assert.equal(focusListeners.size, 0);
    Object.defineProperty(globalThis, "window", { configurable: true, value: prevWindow });
  }
});

test("OAuth started in a shell that takes dokod://open back returns to the Mac app", async () => {
  const prevWindow = globalThis.window;
  const server = { id: "s", displayName: "Demo", status: "connected", toolCount: 0, tools: [], headerNames: [] };
  const request = { id: "r", requestedName: "Demo", serverId: "s", state: "approved", serverStatus: "connected", serverEnabled: true, requiredScopes: [] };
  const targets: unknown[] = [];
  const client = {
    createServer: async (input: { returnTarget?: string }) => { targets.push(["create", input.returnTarget]); return { server }; },
    connectServer: async (_id: string, _signal: AbortSignal, options?: { returnTarget?: string }) => {
      targets.push(["connect", options?.returnTarget]);
      return { server };
    },
    approveRequest: async (_id: string, input: { returnTarget?: string }) => {
      targets.push(["approve", input.returnTarget]);
      return { request, server };
    },
    completeAuthorization: async () => ({ server, requestId: "", returnTarget: "mac_app" }),
    getRequest: async () => request,
    listServers: async () => [server],
  };
  try {
    for (const [bridge, expected] of [[{ appLink: true }, "mac_app"], [{}, undefined]] as const) {
      Object.defineProperty(globalThis, "window", { configurable: true, value: { dokodDesktop: bridge, setTimeout } });
      targets.length = 0;
      const service = new CustomMCPService(client as never);
      try {
        await service.createServer({ url: "https://mcp.example/mcp" });
        await service.connectServer("s");
        await service.refreshRequest("r");
        await service.approveRequest("r", false);
        assert.deepEqual(targets, [["create", expected], ["connect", expected], ["approve", expected]]);
        const completed = await service.completeAuthorization("state", "code", "");
        assert.equal(completed.returnTarget, "mac_app");
      } finally {
        service.dispose();
      }
    }
  } finally {
    Object.defineProperty(globalThis, "window", { configurable: true, value: prevWindow });
  }
});

function oauthHarness(t: import("node:test").TestContext, ttl = 60_000) {
  const original = globalThis.BroadcastChannel;
  const messages: string[] = [];
  let closed = false;
  let notify!: () => void;
  class Channel {
    onmessage?: (event: { data: string }) => void;
    constructor() { notify = () => this.onmessage?.({ data: "completed" }); }
    postMessage(message: string) { messages.push(message); }
    close() { closed = true; }
  }
  Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: Channel });
  const server = { id: "s", status: "needs_authorization", tools: [], headerNames: [] };
  const request = { id: "r", requestedName: "Demo", serverId: server.id, state: "approved", serverStatus: server.status, requiredScopes: [] };
  const authorization = { authorizeUrl: "https://example.org/?state=abc", expiresAtUnixMs: Date.now() + ttl };
  const client = {
    createServer: async () => ({ server, authorization }),
    approveRequest: async () => ({ server, request, authorization }),
    getRequest: async () => request,
    dismissRequest: async () => ({ ...request, state: "dismissed" }),
    deleteServer: async () => {},
    disconnectServer: async () => server,
    listServers: async () => [server],
  };
  const service = new CustomMCPService(client as never);
  t.after(() => {
    service.dispose();
    Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: original });
  });
  return { client, service, server, messages, notify: () => notify(), closed: () => closed };
}

test("OAuth completion rechecks a stale list and acknowledges only confirmed connection", async t => {
  const h = oauthHarness(t);
  const old = Promise.withResolvers<typeof h.server[]>();
  const fresh = Promise.withResolvers<typeof h.server[]>();
  let calls = 0;
  h.client.listServers = () => ++calls === 1 ? old.promise : fresh.promise;
  await h.service.refreshRequest("r");
  await h.service.approveRequest("r", false);
  assert.equal(h.service.store.forms.r.error, "");
  const reading = h.service.loadServers({ force: true });
  h.notify();
  assert.deepEqual(h.messages, []);
  old.resolve([h.server]);
  await reading;
  assert.equal(calls, 2);
  assert.equal(h.service.store.forms.r.waitingAuth, true);
  assert.deepEqual(h.messages, []);
  fresh.resolve([{ ...h.server, status: "connected" }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.messages, ["received"]);
  assert.equal(h.service.store.forms.r.waitingAuth, false);
  assert.ok(h.closed());
});

for (const action of ["delete", "disconnect", "dismiss", "missing", "expire", "cap"]) {
  test(`OAuth stops listening on ${action}`, async t => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 100_000 });
    const h = oauthHarness(t, action === "cap" ? 1e12 : 60_000);
    await h.service.refreshRequest("r");
    await h.service.approveRequest("r", false);
    assert.equal(h.service.store.forms.r.error, "");
    assert.equal(h.closed(), false);
    if (action === "delete") await h.service.deleteServer("s");
    if (action === "disconnect") await h.service.disconnectServer("s");
    if (action === "dismiss") await h.service.dismissRequest("r");
    if (action === "missing") {
      h.client.listServers = async () => [];
      h.notify();
      await new Promise(resolve => setImmediate(resolve));
    }
    if (action === "expire" || action === "cap") t.mock.timers.tick(action === "expire" ? 60_000 : 3_600_000);
    assert.ok(h.closed());
    assert.deepEqual(h.messages, []);
  });
}

for (const outcome of ["connected", "exhausted", "dismissed"]) {
  test(`Web OAuth retries failed reads after completed with bounded backoff (${outcome})`, async t => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 100_000 });
    const h = oauthHarness(t);
    let reads = 0;
    h.client.listServers = async () => {
      if (++reads === 2 && outcome === "connected") return [{ ...h.server, status: "connected" }];
      throw new Error("offline");
    };
    await h.service.refreshRequest("r");
    await h.service.approveRequest("r", false);
    h.notify();
    const advance = async (ms: number) => {
      t.mock.timers.tick(ms);
      await new Promise(resolve => setImmediate(resolve));
    };
    await advance(0);
    assert.equal(reads, 1);
    assert.equal(h.service.store.forms.r.waitingAuth, true);
    assert.deepEqual(h.messages, []);
    if (outcome === "dismissed") await h.service.dismissRequest("r");
    await advance(250);
    assert.equal(reads, outcome === "dismissed" ? 1 : 2);
    await advance(750);
    await advance(10_000);
    assert.equal(reads, outcome === "dismissed" ? 1 : outcome === "connected" ? 2 : 3);
    assert.deepEqual(h.messages, outcome === "connected" ? ["received"] : []);
    if (outcome !== "dismissed") assert.equal(h.service.store.forms.r.waitingAuth, outcome !== "connected");
  });
}
