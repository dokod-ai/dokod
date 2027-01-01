import { net, session as electronSession } from "electron";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { connect, type AddressInfo, type Socket } from "node:net";
import { join } from "node:path";
import { WebSocketServer } from "ws";

import type { DesktopBrowserHost } from "../../src/browser/host.ts";
import { postToDokod } from "../../src/browser/dokod-client.ts";
import { BROWSER_DEFAULT_PARTITION } from "../../src/browser/tabs/partitions.ts";
import type { ProxyConnection } from "../../src/browser/proxy/connection.ts";
import { RELAY_TOKEN, startRelay } from "../../src/browser/proxy/relay.fixture.ts";
import type { Session } from "./pages.ts";

const listen = async (server: Server): Promise<number> => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
};

/** Checks the proxy rules with a proxy in place of Whistle: it sends every site to a "dev" server. */
export async function proxies({ test, session, host, published, home }: {
  test: (name: string, run: () => Promise<void>) => Promise<void>;
  session: (space: string) => Session;
  host: DesktopBrowserHost;
  published: Map<string, ProxyConnection>;
  home: string;
}): Promise<void> {
  const [key, cert] = [join(home, "key.pem"), join(home, "cert.pem")];
  execFileSync("/usr/bin/openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=app.live.test", "-keyout", key, "-out", cert], { stdio: "ignore" });
  // Nobody vouches for this certificate, neither here nor behind the proxy.
  const tls = { key: readFileSync(key), cert: readFileSync(cert) };
  let holdImgArrived: (() => void) | null = null;
  let holdImgReleased: Promise<void> | null = null;
  const site = (title: string): RequestListener => (request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (path === "/redirect-proxied") {
      response.writeHead(302, { Location: `https://app.live.test:${liveSecurePort}/` });
      return void response.end();
    }
    if (path === "/hold-img") {
      holdImgArrived?.();
      void Promise.resolve(holdImgReleased).then(() => {
        response.writeHead(204).end();
      });
      return;
    }
    if (path === "/cached") {
      response.setHeader("Content-Type", "text/html");
      response.setHeader("Cache-Control", "public, max-age=300");
      return void response.end(`<!doctype html><title>${title}</title>`);
    }
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><title>${title}</title>`);
  };
  const [live, liveSecure, dev, devSecure] = [createServer(site("live")), createSecureServer(tls, site("live")), createServer(site("dev")), createSecureServer(tls, site("dev"))];
  new WebSocketServer({ server: devSecure }).on("connection", (socket) => socket.on("message", (data) => socket.send(`dev ${data}`)));
  const [livePort, liveSecurePort, devPort, devSecurePort] = await Promise.all([live, liveSecure, dev, devSecure].map(listen));

  const startWhistle = async (onHttp?: (request: Parameters<RequestListener>[0], response: Parameters<RequestListener>[1]) => boolean | Promise<boolean>) => {
    const seen: string[] = [];
    const sockets = new Set<Socket>();
    const server = createServer((request, response) => {
      seen.push(`${request.method} ${new URL(request.url!).hostname} ${request.headers["proxy-authorization"] ?? "open"}`);
      void Promise.resolve(onHttp?.(request, response)).then((handled) => {
        if (!handled) site("dev")(request, response);
      });
    });
    server.on("connection", (socket) => { sockets.add(socket); socket.once("close", () => sockets.delete(socket)); });
    server.on("connect", (request, socket: Socket) => {
      seen.push(`CONNECT ${request.url!.split(":")[0]} ${request.headers["proxy-authorization"] ?? "open"}`);
      const remote = connect(request.url!.endsWith(`:${liveSecurePort}`) ? devSecurePort! : devPort!, "127.0.0.1", () => {
        socket.write("HTTP/1.1 200 OK\r\n\r\n");
        remote.pipe(socket).pipe(remote);
      });
      remote.on("error", () => socket.destroy());
      socket.on("error", () => remote.destroy());
    });
    const port = await listen(server);
    return { port, seen, stop: () => { server.close(); for (const socket of sockets) socket.destroy(); } };
  };
  const [plain, secure] = [`http://app.live.test:${livePort}/`, `https://app.live.test:${liveSecurePort}/`];
  const other = `http://other.live.test:${livePort}/`;
  const clean = async () => { await host.proxies.clear(BROWSER_DEFAULT_PARTITION); published.clear(); };

  await test("a proxied domain shows the Workspace, and other sites do not notice", async () => {
    const whistle = await startWhistle();
    published.set("p1", { computerId: "this-mac", port: whistle.port, tunnel: { url: "ws://127.0.0.1:1/relay", token: "unused" } });
    const agent = session("proxied");
    try {
      assert.equal((await agent.call("tab new", { url: plain })).title, "live");
      const live = (await agent.call("tab new", { url: secure }));
      assert.match(live.navigation_error, /CERT/u);

      const opened = await agent.call("tab new", { url: secure, proxy_id: "p1" });
      assert.equal(opened.title, "dev", JSON.stringify(opened));
      const socket = `new Promise((done, fail) => { const s = new WebSocket("wss://app.live.test:${liveSecurePort}/"); s.onopen = () => s.send("hi"); s.onmessage = (e) => done(e.data); s.onerror = fail; })`;
      assert.equal((await agent.script(`return page.evaluate(${JSON.stringify(socket)})`)).result, "dev hi");
      assert.equal((await agent.call("tab new", { url: plain })).title, "dev");
      assert.equal((await agent.call("tab new", { url: other })).title, "live");
      assert.ok(whistle.seen.length >= 3 && whistle.seen.every((line) => line.includes("app.live.test") && line.endsWith("open")), whistle.seen.join("\n"));
      const [rule] = (await agent.call("proxy list", {}, agent.last)).rules;
      assert.deepEqual(rule, { domain: "app.live.test", proxy_id: "p1", scope: "browser", status: "active", runs_on: "workspace", port: whistle.port });

      // The proxy stops: the live site must not take its place.
      whistle.stop();
      const down = await agent.call("tab new", { url: secure });
      assert.match(down.navigation_error, /ERR_TUNNEL_CONNECTION_FAILED/u);
      assert.equal((await agent.call("tab new", { url: plain })).http_status, 502);

      // Without the rule the live site is back, and its certificate is refused again.
      assert.deepEqual((await agent.call("proxy write", { action: "remove", domains: ["app.live.test"] }, agent.last)).rules, []);
      assert.equal((await agent.call("tab new", { url: plain })).title, "live");
      assert.match((await agent.call("tab new", { url: secure })).navigation_error, /CERT/u);
      assert.equal(await electronSession.fromPartition(BROWSER_DEFAULT_PARTITION).resolveProxy(plain), "DIRECT");
    } finally {
      whistle.stop();
      await clean();
    }
  });

  await test("a private tab keeps its proxy to itself, and an ended proxy_id opens nothing", async () => {
    const whistle = await startWhistle();
    published.set("p1", { computerId: "this-mac", port: whistle.port, tunnel: { url: "ws://127.0.0.1:1/relay", token: "unused" } });
    const agent = session("private-proxy");
    try {
      const secret = await agent.call("tab new", { url: plain, proxy_id: "p1", ephemeral: true });
      assert.equal(secret.title, "dev");
      assert.equal((await agent.call("proxy list", {}, secret.tab_id)).rules[0].scope, "tab");
      const normal = await agent.call("tab new", { url: plain });
      assert.equal(normal.title, "live");
      assert.deepEqual((await agent.call("proxy list", {}, normal.tab_id)).rules, []);
      assert.equal((await session("someone-else").fails("proxy list", {}, normal.tab_id)).code, "TAB_NOT_FOUND");

      // The next private tab gets the same space again.
      await host.closeTab(secret.tab_id);
      assert.equal((await agent.call("tab new", { url: plain, ephemeral: true })).title, "live");

      const tabs = host.snapshot().tabs.length;
      assert.equal((await agent.fails("tab new", { url: plain, proxy_id: "gone" })).code, "PROXY_UNAVAILABLE");
      assert.equal(host.snapshot().tabs.length, tabs);

      await agent.call("proxy write", { action: "set", domains: ["*.live.test"], proxy_id: "p1" }, normal.tab_id);
      assert.equal((await agent.call("tab new", { url: other })).title, "dev");
      published.delete("p1");
      await host.proxies.check();
      assert.equal((await agent.call("tab new", { url: other })).title, "live");
      assert.equal((await agent.call("proxy list", {}, normal.tab_id)).rules[0].status, "expired");
    } finally {
      whistle.stop();
      await clean();
    }
  });

  await test("a page that an Agent left in the cloud opens through its proxy, or not at all", async () => {
    const whistle = await startWhistle();
    published.set("p1", { computerId: "this-mac", port: whistle.port, tunnel: { url: "ws://127.0.0.1:1/relay", token: "unused" } });
    try {
      const refused = (page: { url: string; proxyId: string; domains: string[] }, code: string) =>
        assert.rejects(host.openDeliveredPage(page), (error: Error & { code?: string }) => error.code === code);
      await refused({ url: plain, proxyId: "gone", domains: ["app.live.test"] }, "PROXY_UNAVAILABLE");
      await refused({ url: other, proxyId: "p1", domains: ["app.live.test"] }, "INVALID_ARGUMENT");
      await refused({ url: "file:///etc/hosts", proxyId: "p1", domains: ["app.live.test"] }, "INVALID_ARGUMENT");
      assert.deepEqual(host.snapshot().tabs, []);
      assert.deepEqual(host.proxies.list(BROWSER_DEFAULT_PARTITION), []);

      const tabId = await host.openDeliveredPage({ url: secure, proxyId: "p1", domains: ["*.app.live.test"] });
      const shown = () => host.snapshot().tabs.find((tab) => tab.tabId === tabId)!;
      while (shown().title !== "dev") await new Promise((done) => setTimeout(done, 20));
      assert.equal(host.snapshot().activeTabId, tabId);
      assert.deepEqual([shown().url, shown().createdBy, shown().ownerKind], [secure, "user", "none"]);
    } finally {
      whistle.stop();
      await clean();
    }
  });

  await test("a Workspace on another computer is reached through the tunnel", async () => {
    const whistle = await startWhistle();
    const relay = await startRelay();
    published.set("far", { computerId: "cloud", port: whistle.port, tunnel: { url: `ws://127.0.0.1:${relay.port}/relay`, token: RELAY_TOKEN } });
    const agent = session("far-proxy");
    try {
      assert.equal((await agent.call("tab new", { url: secure, proxy_id: "far" })).title, "dev");
      assert.equal((await agent.call("tab new", { url: plain })).title, "dev");
      assert.ok(relay.seen.length >= 2 && relay.seen.every((url) => url === `/relay?port=${whistle.port}`), relay.seen.join("\n"));
      relay.stop();
      assert.match((await agent.call("tab new", { url: secure })).navigation_error, /ERR_TUNNEL_CONNECTION_FAILED/u);
    } finally {
      relay.stop();
      whistle.stop();
      await clean();
    }
  });

  await test("proxy_active reflects committed document origin across rule removal/expiry, concurrent removal, redirect failures, and Chromium implicit bypasses", async () => {
    let releaseHold!: () => void;
    const arrived = new Promise<void>((resolve) => { holdImgArrived = resolve; });
    holdImgReleased = new Promise<void>((resolve) => { releaseHold = resolve; });
    const whistle = await startWhistle(async (request, response) => {
      const path = new URL(request.url!).pathname;
      if (path === "/redirect-direct") {
        response.writeHead(302, { Location: `https://other.live.test:${liveSecurePort}/` });
        response.end();
        return true;
      }
      if (path === "/hold") {
        // Main document comes from the dev proxy; a direct subresource pauses `load` so a rule
        // removal can complete before `tab new` finishes without ProxySplitter resetting the page.
        response.setHeader("Content-Type", "text/html");
        response.end(`<!doctype html><title>dev</title><img src="http://other.live.test:${livePort}/hold-img">`);
        return true;
      }
      return false;
    });
    published.set("p1", { computerId: "this-mac", port: whistle.port, tunnel: { url: "ws://127.0.0.1:1/relay", token: "unused" } });
    const agent = session("proxy-active");
    try {
      // 1. Proxied main document stays proxy_active=true after rule removal without reload.
      const opened = await agent.call("tab new", { url: plain, proxy_id: "p1" });
      assert.deepEqual([opened.title, opened.proxy_active], ["dev", true]);
      const tabId = opened.tab_id;

      await agent.call("proxy write", { action: "remove", domains: ["app.live.test"] }, tabId);
      const inlineAfterRemove = await agent.script("return page.title()", tabId);
      assert.deepEqual([inlineAfterRemove.result, inlineAfterRemove.proxy_active], ["dev", true]);
      const spilledAfterRemove = await agent.script("return 'x'.repeat(20_000)", tabId);
      assert.ok(spilledAfterRemove.output_file);
      assert.deepEqual([spilledAfterRemove.proxy_active, spilledAfterRemove.summary?.proxy_active], [true, true]);

      await agent.call("tab release", {}, tabId);
      const claimedAfterRemove = await agent.call("tab claim", {}, tabId);
      assert.equal(claimedAfterRemove.proxy_active, true);

      // Reloading after rule removal commits a direct document -> proxy_active=false.
      const afterReload = await agent.script("await page.reload(); return page.title()", tabId);
      assert.deepEqual([afterReload.result, afterReload.proxy_active], ["live", false]);

      // 2. Expiring a proxy_id without reload keeps the already-loaded document proxy_active=true until reloaded.
      await agent.call("proxy write", { action: "set", domains: ["app.live.test"], proxy_id: "p1" }, tabId);
      const reloadedDev = await agent.script("await page.reload(); return page.title()", tabId);
      assert.deepEqual([reloadedDev.result, reloadedDev.proxy_active], ["dev", true]);

      published.delete("p1");
      await host.proxies.check();
      const afterExpiryNoReload = await agent.script("return page.title()", tabId);
      assert.deepEqual([afterExpiryNoReload.result, afterExpiryNoReload.proxy_active], ["dev", true]);
      const afterExpiryReload = await agent.script("await page.reload(); return page.title()", tabId);
      assert.deepEqual([afterExpiryReload.result, afterExpiryReload.proxy_active], ["live", false]);

      // 3. Concurrent rule removal during an in-flight `tab new` still commits as proxy_active=true.
      published.set("p1", { computerId: "this-mac", port: whistle.port, tunnel: { url: "ws://127.0.0.1:1/relay", token: "unused" } });
      await agent.call("proxy write", { action: "set", domains: ["app.live.test"], proxy_id: "p1" }, tabId);
      const opening = agent.call("tab new", { url: `http://app.live.test:${livePort}/hold` });
      await arrived;
      await agent.call("proxy write", { action: "remove", domains: ["app.live.test"] }, tabId);
      releaseHold();
      const raced = await opening;
      assert.deepEqual([raced.title, raced.proxy_active], ["dev", true]);
      const nextDirect = await agent.call("tab new", { url: plain });
      assert.deepEqual([nextDirect.title, nextDirect.proxy_active], ["live", false]);

      // 4. Chromium implicit bypass addresses (IPv4 + IPv4-mapped IPv6):
      //    refused as rules, resolve to DIRECT in Electron, and never match host.proxies.matchesUrl().
      await agent.call("proxy write", { action: "set", domains: ["app.live.test", "*.0.2", "*.254.1.2"], proxy_id: "p1" }, tabId);
      for (const bypassHost of ["127.0.0.2", "169.254.1.2", "::ffff:127.0.0.2", "::ffff:169.254.1.2"]) {
        const refused = await agent.fails("proxy write", { action: "set", domains: [bypassHost], proxy_id: "p1" }, tabId);
        assert.equal(refused.code, "INVALID_ARGUMENT", bypassHost);
      }
      const browserSession = electronSession.fromPartition(BROWSER_DEFAULT_PARTITION);
      assert.notEqual(await browserSession.resolveProxy(plain), "DIRECT");
      assert.equal(host.proxies.matchesUrl(BROWSER_DEFAULT_PARTITION, plain), true);
      for (const bypassUrl of [
        "http://127.0.0.2/",
        "http://169.254.1.2/",
        "http://[::1]/",
        "http://[fe80::1]/",
        "http://[::ffff:127.0.0.2]/",
        "http://[::ffff:169.254.1.2]/",
      ]) {
        assert.equal(await browserSession.resolveProxy(bypassUrl), "DIRECT", bypassUrl);
        assert.equal(host.proxies.matchesUrl(BROWSER_DEFAULT_PARTITION, bypassUrl), false, bypassUrl);
      }

      // 5. HTTP cache hit (new tab) and history back after rule removal omit proxy_active instead of
      //    reporting false while still displaying cached dev content.
      const cachedUrl = `http://app.live.test:${livePort}/cached`;
      const cachedOriginTab = await agent.call("tab new", { url: cachedUrl, proxy_id: "p1" });
      assert.deepEqual([cachedOriginTab.title, cachedOriginTab.proxy_active], ["dev", true]);

      await agent.call("proxy write", { action: "remove", domains: ["app.live.test"] }, cachedOriginTab.tab_id);
      const cachedNewTab = await agent.call("tab new", { url: cachedUrl });
      assert.equal(cachedNewTab.title, "dev");
      assert.equal("proxy_active" in cachedNewTab, false);
      const cachedScript = await agent.script("return page.title()", cachedNewTab.tab_id);
      assert.equal(cachedScript.result, "dev");
      assert.equal("proxy_active" in cachedScript, false);

      const wentOther = await agent.script(`await page.goto(${JSON.stringify(other)}); return page.title()`, cachedOriginTab.tab_id);
      assert.deepEqual([wentOther.result, wentOther.proxy_active], ["live", false]);
      const wentBack = await agent.script("await page.goBack(); return page.title()", cachedOriginTab.tab_id);
      assert.equal(wentBack.result, "dev");
      assert.equal("proxy_active" in wentBack, false);
      await agent.call("tab release", {}, cachedOriginTab.tab_id);
      const claimedBack = await agent.call("tab claim", {}, cachedOriginTab.tab_id);
      assert.equal("proxy_active" in claimedBack, false);
      const reloadedLive = await agent.script("await page.reload(); return page.title()", cachedOriginTab.tab_id);
      assert.deepEqual([reloadedLive.result, reloadedLive.proxy_active], ["live", false]);

      // 6. Cross-domain redirect failures omit proxy_active instead of judging by the initial request URL.
      await agent.call("proxy write", { action: "set", domains: ["app.live.test"], proxy_id: "p1" }, tabId);
      const proxyToDirectFail = await agent.call("tab new", { url: `http://app.live.test:${livePort}/redirect-direct` });
      assert.match(proxyToDirectFail.navigation_error, /CERT/u);
      assert.equal("proxy_active" in proxyToDirectFail, false);

      whistle.stop();
      const directToProxyFail = await agent.call("tab new", { url: `http://other.live.test:${livePort}/redirect-proxied` });
      assert.match(directToProxyFail.navigation_error, /ERR_TUNNEL_CONNECTION_FAILED/u);
      assert.equal("proxy_active" in directToProxyFail, false);
    } finally {
      holdImgArrived = null;
      holdImgReleased = null;
      releaseHold();
      whistle.stop();
      await clean();
    }
  });

  await test("a request of the main process says that no page sent it, which the Server asks for", async () => {
    let headers: Record<string, unknown> = {};
    const server = createServer((request, response) => { headers = request.headers; response.end('{"code":"OK"}'); });
    const dokodOrigin = `http://127.0.0.1:${await listen(server)}`;
    const reply = await postToDokod({
      getSession: async () => ({ dokodOrigin, sessionId: "s" }),
      fetch: (target, init) => net.fetch(target instanceof URL ? target.href : (target as string), init),
    }, "/v1/browser/proxy-connections", { proxyId: "p" });
    server.close();
    assert.ok(reply.ok, JSON.stringify(reply));
    assert.equal(headers["cookie"], "session_id=s");
    assert.equal(headers["origin"], undefined);
    assert.equal(headers["sec-fetch-site"], "none");
  });

  for (const server of [live, liveSecure, dev, devSecure]) { server.close(); server.closeAllConnections(); }
}
