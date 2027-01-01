import assert from "node:assert/strict";
import { createServer, request, type IncomingMessage } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { once } from "node:events";
import test, { type TestContext } from "node:test";

import { BrowserProxies, type ProxiedSession } from "./browser-proxies.ts";
import { connectProxy, ProxyEndedError } from "./connection.ts";
import type { SystemProxy } from "./pac.ts";
import { RELAY_TOKEN, startRelay } from "./relay.fixture.ts";
import { ProxySplitter } from "./splitter.ts";

/** An HTTP proxy, as Whistle is one, that answers every request itself. */
async function upstream(t: TestContext) {
  const seen: { method?: string; url?: string; headers: IncomingMessage["headers"] }[] = [];
  const note = ({ method, url, headers }: IncomingMessage) => seen.push({ method, url, headers });
  const server = createServer((req, res) => {
    note(req);
    const status = req.url?.endsWith("/locked") ? 407 : 201;
    req.pipe(res.writeHead(status, { "X-From": "whistle", "Proxy-Authenticate": "Basic realm=x" }));
  });
  server.on("connect", (req, socket: Socket) => {
    note(req);
    socket.on("error", () => {});
    if (req.url?.startsWith("locked.")) return void socket.end("HTTP/1.1 407 No\r\nContent-Length: 0\r\n\r\n");
    socket.write("HTTP/1.1 200 OK\r\n\r\nhello ");
    socket.pipe(socket);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { seen, server, port: (server.address() as AddressInfo).port };
}

const basic = ({ username, password }: { username: string; password: string }) => ({ "Proxy-Authorization": `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}` });

async function get(port: number, path: string, headers: Record<string, string> = {}, body = ""): Promise<{ status?: number; headers: IncomingMessage["headers"]; body: string }> {
  const sent = request({ host: "127.0.0.1", port, path, method: body ? "POST" : "GET", headers, agent: false });
  sent.end(body);
  const [response] = (await once(sent, "response")) as [IncomingMessage];
  return { status: response.statusCode, headers: response.headers, body: (await response.toArray()).join("") };
}

/** Opens a tunnel. `text` waits until it has sent something with this in it. */
async function tunnel(port: number, target: string, headers: Record<string, string> = {}) {
  const socket = connect(port, "127.0.0.1");
  let received = "";
  socket.on("data", (data) => { received += data; });
  socket.on("error", () => {});
  socket.write([`CONNECT ${target} HTTP/1.1`, `Host: ${target}`, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), "", ""].join("\r\n"));
  const text = async (part: string) => {
    while (!received.includes(part)) await once(socket, "data", { signal: AbortSignal.timeout(5_000) });
    return received;
  };
  return { socket, text };
}

test("the splitter forwards what it knows, and fails for the rest", async (t) => {
  const whistle = await upstream(t);
  const splitter = new ProxySplitter();
  await splitter.start();
  t.after(() => splitter.stop());
  const auth = basic(splitter);
  const dialed = { key: "a", dial: async () => connect(whistle.port, "127.0.0.1") };
  splitter.setRules(new Map([["*.app.test", dialed], ["down.app.test", { key: "b", dial: async () => { throw new Error("refused"); } }]]));
  const { port } = splitter;

  const reply = await get(port, "http://www.app.test/x?y=1", { ...auth, Host: "www.app.test", "X-Mine": "1" }, "body");
  assert.deepEqual([reply.status, reply.headers["x-from"], reply.body], [201, "whistle", "body"]);
  assert.equal(whistle.seen[0]?.url, "http://www.app.test/x?y=1");
  assert.equal(whistle.seen[0]?.headers["x-mine"], "1");
  assert.equal(whistle.seen[0]?.headers["proxy-authorization"], undefined);

  assert.equal((await get(port, "http://down.app.test/", auth)).status, 502);
  assert.equal((await get(port, "http://other.test/", auth)).status, 502);
  // Chromium would ask the user for the password of the splitter.
  const locked = await get(port, "http://www.app.test/locked", auth);
  assert.deepEqual([locked.status, locked.headers["proxy-authenticate"]], [502, undefined]);

  assert.equal((await get(port, "http://www.app.test/")).status, 407);
  assert.equal((await get(port, "http://www.app.test/", { "Proxy-Authorization": "Basic eDp5" })).status, 407);
  assert.equal((await get(port, "/")).status, 400);
  await (await tunnel(port, "www.app.test:443")).text(" 407 ");
  assert.equal(whistle.seen.length, 2, "a refused request reached the proxy");

  const open = await tunnel(port, "www.app.test:443", auth);
  await open.text("hello ");
  open.socket.write("ping");
  await open.text("ping");
  await (await tunnel(port, "down.app.test:443", auth)).text(" 502 ");
  await (await tunnel(port, "locked.app.test:443", auth)).text(" 502 ");

  // A rule for the same proxy keeps the connection, and another one ends it.
  splitter.setRules(new Map([["www.app.test", dialed]]));
  open.socket.write("pong");
  await open.text("pong");
  splitter.setRules(new Map([["www.app.test", { ...dialed, key: "c" }]]));
  await once(open.socket, "close");
});

function proxies(t: TestContext, port = 8899, tunnel = { url: "ws://127.0.0.1:1/relay", token: "none" }) {
  const state = { ended: new Set<string>(), offline: false, system: { kind: "direct" } as SystemProxy, changed: () => {}, watching: false };
  const sessions = new Map<string, { config: string; verify?: (host: string) => number }>();
  const all = new BrowserProxies({
    sessionOf: (partition): ProxiedSession => {
      const own = sessions.get(partition) ?? { config: "untouched" };
      sessions.set(partition, own);
      return {
        async setProxy(config) { own.config = config.mode === "system" ? "system" : Buffer.from(config.pacScript.split(",")[1]!, "base64").toString(); },
        async forceReloadProxyConfig() {},
        setCertificateVerifyProc(verify) { sessions.get(partition)!.verify = (hostname) => { let result = 1; verify({ hostname }, (value) => { result = value; }); return result; }; },
      };
    },
    connect: async (id) => {
      if (state.offline) throw new Error("offline");
      if (state.ended.has(id)) throw new ProxyEndedError();
      return { computerId: id.startsWith("far") ? "cloud" : "mac", port, tunnel };
    },
    computerId: async () => "mac",
    resolveProxy: async () => "DIRECT",
    systemProxy: { read: async () => state.system, watch: (changed) => { state.changed = changed; state.watching = true; return () => { state.watching = false; }; } },
  });
  t.after(() => all.shutdown());
  const set = async (partition: string, domains: string[], id = "p1", wanted?: () => boolean) => all.set(partition, await all.plan(domains, id), wanted);
  return { all, set, state, sessions, rules: (partition: string) => all.list(partition).map(({ pattern, proxyId, active }) => `${pattern} ${proxyId}${active ? "" : " ended"}`) };
}

test("normal tabs share their rules, and a private tab has its own", async (t) => {
  const { all, set, sessions, state, rules } = proxies(t);
  await set("main", ["App.test", "*.app.test"]);
  await set("private", ["app.test"], "p2");
  assert.deepEqual(rules("main"), ["app.test p1", "*.app.test p1"]);
  assert.deepEqual(rules("private"), ["app.test p2"]);
  assert.match(sessions.get("main")!.config, /"app\.test","\*\.app\.test"/u);
  assert.equal(sessions.get("main")!.verify!("www.app.test"), 0);
  assert.equal(sessions.get("private")!.verify!("www.app.test"), -3);
  assert.equal(sessions.get("main")!.verify!("bank.test"), -3);

  await set("main", ["app.test"], "p3");
  assert.deepEqual(rules("main"), ["app.test p3", "*.app.test p1"]);
  await all.remove("main", ["app.test", "*.app.test", "never.test"]);
  assert.equal(sessions.get("main")!.config, "system");
  assert.equal(sessions.get("main")!.verify!("app.test"), -3);
  assert.ok(state.watching);
  await all.clear("private");
  assert.equal(sessions.get("private")!.config, "system");
  assert.equal(state.watching, false);

  await all.remove("other", ["app.test"]);
  await all.clear("other");
  assert.equal(sessions.has("other"), false, "a session without rules was touched");
});

test("matchesUrl reflects active partition rules for landed HTTP(S) URLs only", async (t) => {
  const { all, set, state } = proxies(t);
  await set("main", ["App.test", "*.staging.test"]);
  await set("private-proxied", ["only-private.test"], "p2");

  // Exact and wildcard matches (case-insensitive, trailing dot, ports, paths, root of wildcard).
  assert.equal(all.matchesUrl("main", "https://app.test/dashboard?x=1"), true);
  assert.equal(all.matchesUrl("main", "http://APP.TEST.:8080/login"), true);
  assert.equal(all.matchesUrl("main", "https://api.staging.test/v1"), true);
  assert.equal(all.matchesUrl("main", "https://staging.test/"), true);

  // Unmatched hosts and isolated partitions stay false.
  assert.equal(all.matchesUrl("main", "https://public.example.org/"), false);
  assert.equal(all.matchesUrl("main", "https://only-private.test/"), false);
  assert.equal(all.matchesUrl("private-direct", "https://app.test/"), false);
  assert.equal(all.matchesUrl("private-proxied", "https://app.test/"), false);
  assert.equal(all.matchesUrl("private-proxied", "https://only-private.test/path"), true);

  // Non-HTTP(S) and invalid URLs never count as proxied landed pages.
  for (const url of ["", "about:blank", "chrome://settings", "data:text/html,ok", "file://app.test/index.html", "not a url"]) {
    assert.equal(all.matchesUrl("main", url), false, url);
  }

  // Chromium implicit bypass hosts (loopback / link-local) are refused as rules and never match.
  await set("main", ["*.0.2", "*.254.1.2"]);
  for (const bypassUrl of ["http://127.0.0.2/", "http://169.254.1.2/", "http://localhost/", "http://[::1]/", "http://[fe80::1]/"]) {
    assert.equal(all.matchesUrl("main", bypassUrl), false, bypassUrl);
  }
  for (const bypassHost of ["127.0.0.2", "169.254.1.2"]) {
    await assert.rejects(set("main", [bypassHost]), { code: "INVALID_ARGUMENT" });
  }

  // Removing rules or expiring a proxy_id immediately turns matchesUrl false.
  await all.remove("main", ["app.test"]);
  assert.equal(all.matchesUrl("main", "https://app.test/"), false);
  assert.equal(all.matchesUrl("main", "https://api.staging.test/"), true);
  state.ended.add("p1");
  await all.check();
  assert.equal(all.matchesUrl("main", "https://api.staging.test/"), false);
});

test("matchesUrl stays true while proxy removal is still being applied to Chromium", async (t) => {
  let releaseApply!: () => void;
  let holdNextApply = false;
  const all = new BrowserProxies({
    sessionOf: (): ProxiedSession => ({
      async setProxy() {
        if (holdNextApply) await new Promise<void>((resolve) => { releaseApply = resolve; });
      },
      async forceReloadProxyConfig() {},
      setCertificateVerifyProc() {},
    }),
    connect: async () => ({ computerId: "mac", port: 8899, tunnel: { url: "ws://127.0.0.1:1/relay", token: "none" } }),
    computerId: async () => "mac",
    resolveProxy: async () => "DIRECT",
    systemProxy: { read: async () => ({ kind: "direct" }), watch: () => () => {} },
  });
  t.after(() => all.shutdown());

  await all.set("main", await all.plan(["app.test"], "p1"));
  assert.equal(all.matchesUrl("main", "https://app.test/"), true);

  holdNextApply = true;
  const removing = all.remove("main", ["app.test"]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  // Chromium session has not finished switching back to system proxy yet.
  assert.equal(all.matchesUrl("main", "https://app.test/"), true);

  releaseApply();
  await removing;
  assert.equal(all.matchesUrl("main", "https://app.test/"), false);
});

test("refuses what cannot work, and keeps what there was", async (t) => {
  const { all, set, sessions, state, rules } = proxies(t);
  await set("main", ["app.test"]);
  await assert.rejects(set("main", ["localhost"]), { code: "INVALID_ARGUMENT" });
  await assert.rejects(set("main", []), { code: "INVALID_ARGUMENT" });
  await assert.rejects(set("main", Array.from({ length: 64 }, (_, i) => `a${i}.test`)), { code: "INVALID_ARGUMENT" });
  state.ended.add("old");
  await assert.rejects(set("main", ["a.test"], "old"), { code: "PROXY_UNAVAILABLE" });
  // The private tab closed while its rule was on the way: the next one must not get it.
  const late = set("private", ["app.test"], "p1", () => false);
  await assert.rejects(late, { code: "TAB_CLOSED" });
  assert.equal(sessions.has("private"), false);
  assert.deepEqual(rules("main"), ["app.test p1"]);
  assert.equal(all.credentials({ isProxy: true, host: "127.0.0.1", port: 1, realm: "dokod-browser-proxy" }), undefined);
});

test("follows the system, and ends the rules of a proxy_id that ended", async (t) => {
  const { all, set, sessions, state, rules } = proxies(t);
  await set("main", ["app.test"]);
  await set("main", ["other.test"], "p2");
  state.system = { kind: "manual", http: "corp:1", exceptions: [], excludeSimpleHostnames: false };
  state.changed();
  await all.check();
  assert.match(sessions.get("main")!.config, /corp:1/u);

  state.offline = true;
  await all.check();
  assert.deepEqual(rules("main"), ["other.test p2", "app.test p1"]);
  state.offline = false;
  state.ended.add("p1");
  await all.check();
  assert.deepEqual(rules("main"), ["other.test p2", "app.test p1 ended"]);
  assert.doesNotMatch(sessions.get("main")!.config, /"app\.test"/u);
  assert.equal(sessions.get("main")!.verify!("app.test"), -3);
  state.ended.add("p2");
  await all.check();
  assert.equal(sessions.get("main")!.config, "system");
  assert.equal(state.watching, false);
  await set("main", ["app.test"], "p3");
  assert.deepEqual(rules("main"), ["other.test p2 ended", "app.test p3"]);
});

test("goes through the tunnel only to another computer", async (t) => {
  const whistle = await upstream(t);
  const relay = await startRelay();
  t.after(relay.stop);
  const { all, set, sessions } = proxies(t, whistle.port, { url: `ws://127.0.0.1:${relay.port}/relay`, token: RELAY_TOKEN });
  await set("main", ["near.test"], "near");
  await set("main", ["far.test"], "far");
  const port = Number(/127\.0\.0\.1:(\d+)/u.exec(sessions.get("main")!.config)![1]);
  const auth = basic(all.credentials({ isProxy: true, host: "127.0.0.1", port, realm: "dokod-browser-proxy" })!);
  assert.equal((await get(port, "http://near.test/", auth)).status, 201);
  assert.deepEqual(relay.seen, []);

  // More than fits in any buffer on the way.
  const large = "x".repeat(5_000_000);
  const reply = await get(port, "http://far.test/", auth, large);
  assert.deepEqual([reply.status, reply.body.length], [201, large.length]);
  assert.deepEqual(relay.seen, [`/relay?port=${whistle.port}`]);
  const open = await tunnel(port, "far.test:443", auth);
  await open.text("hello ");
  open.socket.write("ping");
  await open.text("ping");

  relay.stop();
  await once(open.socket, "close");
  assert.equal((await get(port, "http://far.test/", auth)).status, 502);
});

test("asks dokod where a proxy listens", async () => {
  const answer = (body: unknown, status = 200) => ({
    getSession: async () => ({ dokodOrigin: "https://app.dokod.ai", sessionId: "s" }),
    fetch: async (target: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(target), "https://app.dokod.ai/v1/browser/proxy-connections");
      assert.deepEqual(JSON.parse(String(init?.body)), { proxyId: "p1" });
      return new Response(JSON.stringify(body), { status });
    },
  });
  const data = { computerId: "mac", port: 8899, relayUrl: "wss://t.test/relay", token: "secret" };
  assert.deepEqual(await connectProxy(answer({ code: "OK", data }), "p1"), { computerId: "mac", port: 8899, tunnel: { url: "wss://t.test/relay", token: "secret" } });
  await assert.rejects(connectProxy(answer({ code: "FAILED_PRECONDITION" }), "p1"), ProxyEndedError);
  for (const [body, status] of [[{ code: "UNAVAILABLE" }, 200], [{}, 502], [{ code: "OK", data: {} }, 200], [{ code: "OK", data: { ...data, relayUrl: "ws://t.test/relay" } }, 200]] as const) {
    await assert.rejects(connectProxy(answer(body, status), "p1"), { code: "PROXY_CHECK_FAILED" });
  }
});
