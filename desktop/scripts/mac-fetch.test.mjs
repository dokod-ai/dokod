import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { closeIdleConnections, macFetch } from "../daemon/src/mac-fetch.ts";

test("daemon follows Mac routing, never delivers directly after a policy failure", async t => {
  let hits = 0;
  const server = createServer((req, res) => { hits++; res.end("ok"); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = new URL("http://127.0.0.1:" + server.address().port);
  await assert.rejects(macFetch(async () => { throw new Error("PAC unavailable"); })(url, {}), /PAC unavailable/);
  await assert.rejects(macFetch(async () => "http://127.0.0.1:1")(url, {}));
  assert.equal(hits, 0);
  assert.equal(await (await macFetch(async () => "DIRECT")(url, {})).text(), "ok");
  assert.equal(hits, 1);
});

test("CFNetwork ignores disabled scopes and preserves explicit PAC choices", { skip: process.platform !== "darwin" }, async t => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const dir = await mkdtemp("/tmp/dokod-resolver-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  const binary = dir + "/fixture";
  execFileSync("xcrun", ["clang", "-framework", "Foundation", "-framework", "CFNetwork", "scripts/proxy-fixture.m", "-o", binary]);
  const resolve = settings => execFileSync(binary, settings ? [JSON.stringify(settings)] : [], { encoding: "utf8" }).trim();
  assert.equal(resolve(), "1"); // unavailable settings cannot authorize DIRECT
  assert.equal(resolve({}), "0\nDIRECT");
  assert.equal(resolve({ __SCOPED__: { en0: { HTTPEnable: 0, HTTPSEnable: 0 } },
    __SUPPLEMENTAL__: [{ SOCKSEnable: 0, ProxyAutoConfigEnable: 0 }] }), "0\nDIRECT");
  for (const key of ["HTTPEnable", "HTTPSEnable", "SOCKSEnable", "ProxyAutoConfigEnable", "ProxyAutoDiscoveryEnable"]) {
    const on = { [key]: 1 };
    for (const settings of [on, { __SCOPED__: { en0: {}, utun1: on } }, { __SUPPLEMENTAL__: [{}, on] }])
      assert.equal(resolve(settings)[0], "1", key);
  }
  const pac = script => resolve({ ProxyAutoConfigEnable: 1, ProxyAutoConfigJavaScript: script });
  assert.equal(pac("invalid script"), "1");
  assert.equal(pac('function FindProxyForURL(){return "PROXY one:123; DIRECT; PROXY two:456"}'),
    "1\nhttp://one:123\nDIRECT\nhttp://two:456");
  assert.equal(pac('function FindProxyForURL(){return "PROXY one:123"}'), "1\nhttp://one:123");
});

test("daemon only fails over before connection, in PAC order", async t => {
  async function listen(server) {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return "http://127.0.0.1:" + server.address().port;
  }
  let posts = 0, connects = 0;
  const target = await listen(createServer((req, res) => {
    posts++;
    if (req.url === "/lost") req.socket.destroy();
    else res.end("ok");
  }));
  const proxy = await listen(createServer().on("connect", (_, socket) => {
    connects++;
    socket.end("HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n");
  }));
  const dead = createServer();
  const closed = await listen(dead);
  await new Promise(resolve => dead.close(resolve));
  const post = (routes, path = "") => macFetch(async () => routes.join("\n"))(target + path, { method: "POST", body: "once" });
  await assert.rejects(post([closed, proxy, "DIRECT"]));
  assert.deepEqual([posts, connects], [0, 1]);
  assert.equal(await (await post([closed, "DIRECT", proxy])).text(), "ok");
  await assert.rejects(post(["DIRECT", proxy], "/lost"));
  assert.deepEqual([posts, connects], [2, 1]);
});

test("daemon HTTPS keeps default trust when adding Mac certificates", async t => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtemp, readFile, writeFile, rm } = await import("node:fs/promises");
  const { createServer: https } = await import("node:https");
  const { getCACertificates, setDefaultCACertificates } = await import("node:tls");
  const dir = await mkdtemp("/tmp/dokod-https-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(dir + "/req.cnf", "[req]\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\n[ext]\nsubjectAltName=IP:127.0.0.1\n");
  const cert = execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-keyout", dir + "/key.pem", "-days", "1", "-subj", "/CN=127.0.0.1", "-config", dir + "/req.cnf"], {
    encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
  });
  const server = https({ cert, key: await readFile(dir + "/key.pem") }, (req, res) => {
    if (req.method === "HEAD") {
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers.authorization, undefined);
      res.writeHead(503);
    }
    res.end("ok");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = "https://127.0.0.1:" + server.address().port;
  const direct = async () => "DIRECT";
  await assert.rejects(macFetch(direct)(url, {}), error => error.cause?.code === "DEPTH_ZERO_SELF_SIGNED_CERT");

  // A test-only default CA stands in for the public roots absent from the keychain.
  const { measure } = await import("../daemon/src/path-measure.ts");
  const rejected = await measure(macFetch(direct), new URL(url), t.signal);
  assert.equal(rejected.reason, "tls");
  assert.equal(typeof rejected.tcp_ms, "number");
  const defaults = getCACertificates("default");
  t.after(() => setDefaultCACertificates(defaults));
  setDefaultCACertificates([...defaults, cert]);
  // Pooled connections outlive a macFetch and keep the roots it read.
  closeIdleConnections();
  assert.equal(await (await macFetch(direct)(url, {})).text(), "ok");
  const reached = await measure(macFetch(direct), new URL(url), t.signal);
  assert.equal(reached.status, 503);
  assert.equal(typeof reached.tls_ms, "number");
  assert.equal(typeof reached.https_ms, "number");
});

test("diagnostic HEAD follows PAC, distinguishes proxy refusal and never carries credentials", async t => {
  const { measure } = await import("../daemon/src/path-measure.ts");
  let hits = 0;
  const proxy = createServer().on("connect", (_, socket) => {
    hits++;
    socket.end("HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n");
  });
  await new Promise(resolve => proxy.listen(0, "127.0.0.1", resolve));
  t.after(() => proxy.close());
  const request = macFetch(async () => "http://127.0.0.1:" + proxy.address().port + "\nDIRECT");
  const data = await measure(request, new URL("https://127.0.0.1:443/private"), AbortSignal.timeout(2000));
  assert.equal(data.route, "http_proxy");
  assert.equal(data.reason, "proxy_rejected");
  assert.equal(data.proxy_status, 407);
  assert.equal(data.tls_ms, "unknown");
  assert.equal(typeof data.tcp_ms, "number");
  assert.equal(hits, 1);
  assert.doesNotMatch(JSON.stringify(data), /127\.0|private/);
});

test("diagnostic path reports DNS and TCP failure, times out a stalled peer and honors PAC failure", async t => {
  const { measure } = await import("../daemon/src/path-measure.ts");
  const direct = macFetch(async () => "DIRECT");
  const server = createServer(() => {});
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const target = new URL("http://localhost:" + server.address().port);
  const stalled = await measure(direct, target, AbortSignal.timeout(300));
  assert.equal(stalled.reason, "timeout");
  assert.equal(typeof stalled.dns_ms, "number");
  assert.equal(typeof stalled.tcp_ms, "number");
  const blocked = await measure(macFetch(async () => { throw Error("private"); }), target, t.signal);
  assert.equal(blocked.phase, "policy");
  assert.equal(blocked.attempts, 0);
  await new Promise(resolve => server.close(resolve));
  const refused = await measure(direct, target, AbortSignal.timeout(2000));
  assert.equal(refused.reason, "ECONNREFUSED");
});

test("Mac monitor emits only categories and exits on parent EOF", {skip: process.platform !== "darwin", timeout: 20000}, async t => {
  const { execFileSync, spawn } = await import("node:child_process");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { once } = await import("node:events");
  const dir = await mkdtemp("/tmp/dokod-watch-");
  t.after(() => rm(dir, {recursive:true, force:true}));
  const helper = dir + "/monitor";
  execFileSync("xcrun", ["clang", "-framework", "Foundation", "-framework", "CFNetwork", "-framework", "AppKit",
    "-framework", "SystemConfiguration", "native/network-monitor.m", "agent-host/proxy_darwin.m", "native/proxy.m", "-o", helper]);
  const child = spawn(helper, ["--monitor"], {signal: t.signal});
  t.after(() => child.kill());
  const exit = once(child,"exit");
  const [first] = await once(child.stdout,"data");
  assert.match(first.toString().split("\n")[0], /^initial (v4|v6|dual|none|unknown) (off|configured|unknown)$/);
  child.stdin.end();
  assert.equal((await exit)[0],0);
});
