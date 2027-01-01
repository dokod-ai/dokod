import assert from "node:assert/strict";
import test, { before, after } from "node:test";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "esbuild";

const fixtureTunnel = resolve("tests/fixtures/tunnel-native.mjs");
let dir, internal, agentFixture;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "dokod-session-tests-"));
  const bundled = join(dir, "harness.mjs");
  await build({
    stdin: {
      contents: [
        "computer/session-keeper",
          "computer/computer",
        "computer/runtime",
        "computer/rpc",
        "control-server",
        "control-client",
        "control-contract",
        "diagnostic-fields",
        "node-transport",
        "node-channel",
        "account",
        "log",
      ].map(name => `export * from "./src/${name}.ts";`).join("\n"),
      resolveDir: process.cwd(),
    },
    outfile: bundled,
    bundle: true,
    platform: "node",
    format: "esm",
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
    define: { DEFAULT_SERVICE: "undefined" },
  });
  agentFixture = join(dir, "agent.mjs");
  await copyFile(new URL("./fixtures/computer-service.mjs", import.meta.url), agentFixture);
  await chmod(agentFixture, 0o700);
  internal = await import(pathToFileURL(bundled));
});

after(async () => {
  await rm(dir, { recursive: true, force: true });
});

const waitFor = async (predicate, timeout = 10_000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await predicate()) return;
    await delay(20);
  }
  assert.fail("Timed out waiting for observed state");
};

// Full DokodDaemon + Computer integration fixture (Linux & macOS compatible, no macOS-only binaries needed).
async function daemonFixture(t, { workspaceScript } = {}) {
  const support = await mkdtemp(join(dir, "daemon-"));
  const stateDir = await mkdtemp(join(dir, "auth-"));
  const socketDir = await mkdtemp("/tmp/dokod-ctrl-");
  const controlSocket = join(socketDir, "daemon.sock");
  t.after(() => rm(socketDir, { recursive: true, force: true }));

  const computerId = "ws-private";
  const endpoint = { path: `/v1/local-computers/${computerId}`, credential: "computer-credential" };
  const publicKey = () => generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" });
  const configuration = {
    computerId,
    tunnelId: "tunnel-test",
    service: "local-computer",
    relayUrl: "https://127.0.0.1:9",
    relayIssuer: "https://dokod.test",
    relayKeys: { keys: [{ ...publicKey(), alg: "ES256", kid: "relay", use: "sig" }] },
    signingDocument: {
      authority_id: computerId,
      issuer: "https://dokod.test",
      primary_kid: "fixture",
      audiences: ["local-computer"],
      jwks: { keys: [{ ...publicKey(), alg: "ES256", kid: "fixture", use: "sig" }] },
    },
  };
  const snapshot = { ...configuration, preview: {} };

  const requests = [];
  const streams = [];
  let onStream;
  let opened = new Promise(r => { onStream = r; });
  let validSession = "fixture-cookie-1";
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const part of req) chunks.push(part);
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = raw ? JSON.parse(raw) : undefined;
    requests.push({
      path: req.url,
      method: req.method,
      cookie: req.headers.cookie,
      credential: req.headers["x-dokod-node-credential"],
      body,
    });
    const reply = (code = "OK", data = null, errmsg = "") => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ code, errmsg, data }));
    };
    if (req.url.endsWith("/channel/results") || req.url.endsWith("/report")) {
      return reply("OK", null);
    }
    if (req.url.includes("/channel?release=")) {
      if (req.headers.cookie !== `session_id=${validSession}`) return reply("UNAUTHENTICATED", null, "expired");
      if (req.headers["x-dokod-node-credential"] !== endpoint.credential) return reply("PERMISSION_DENIED", null, "revoked");
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      const send = frame => res.write(JSON.stringify(frame) + "\n");
      send({ type: "snapshot", connection_id: `c${streams.length}`, configuration: snapshot });
      send({ type: "noop" });
      const stream = {
        send,
        close: reason => { send({ type: "close", reason }); res.end(); },
        ended: new Promise(r => res.once("close", r)),
      };
      streams.push(stream);
      const resolveOpened = onStream;
      opened = new Promise(r => { onStream = r; });
      resolveOpened(stream);
      return;
    }
    reply("OK", {});
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    return new Promise(r => server.close(r));
  });

  const origin = `http://127.0.0.1:${server.address().port}`;
  const deployment = { dokodOrigin: origin, accountOrigin: origin, appId: "dokod" };
  const computerDir = internal.computerDirectory(support, { dokodOrigin: origin, accountId: "owner" });
  await mkdir(computerDir, { recursive: true, mode: 0o700 });
  await writeFile(join(computerDir, "node.json"), JSON.stringify({ ...endpoint, configuration }), { mode: 0o600 });
  const key = generateKeyPairSync("ed25519").privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
  await writeFile(join(computerDir, "owner.key"), key, { mode: 0o600 });
  const root = join(computerDir, "workspace");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const access = join(root, "dokod-access");
  await writeFile(access, `#!/bin/sh\ncase "$1" in exec) shift; exec "$@" ;; check) echo granted ;; *) exit 2 ;; esac\n`, { mode: 0o700 });
  const dummyGateway = join(root, "gateway.mjs");
  await writeFile(dummyGateway, `#!/usr/bin/env node\nprocess.on("SIGTERM", () => process.exit(0)); setInterval(() => {}, 1000);\n`, { mode: 0o700 });

  const wsFile = join(root, "workspace-fixture.mjs");
  await writeFile(wsFile, workspaceScript, { mode: 0o700 });

  const writeAuth = async (accountId = "owner", sessionId = validSession) => {
    const tmp = join(stateDir, `auth.tmp.${Math.random().toString(16).slice(2)}`);
    await writeFile(tmp, JSON.stringify({ ...deployment, accountId, sessionId }), { mode: 0o600 });
    await rename(tmp, join(stateDir, "auth.json"));
  };
  await writeAuth("owner", validSession);

  const programs = {
    workspace: wsFile,
    access,
    gateway: dummyGateway,
    tools: join(root, "tools"),
    tunnel: fixtureTunnel,
    agent: agentFixture,
    version: "1.0.0",
  };
  const components = {
    expected: "1.0.0",
    current: async () => programs,
    restore: async () => programs,
    ensure: async () => programs,
    prepareUpdate: async () => {},
    removeOlder: async () => {},
  };
  const log = internal.DaemonLog.open(root);
  let exits = 0;
  const service = new internal.Computer({
    root: support,
    home: { root: support, directory: join(support, "alice") },
    auth: { ...deployment, stateDir },
    components: async () => components,
    log,
    logFile: internal.logPath(root),
    version: "test",
    onIdle: () => { exits++; },
  });
  const control = await internal.serveControl(controlSocket, service, { version: "test", log });
  t.after(async () => {
    await control.close();
    await service.close();
  });

  const callControl = (route, body) => internal.callDaemon(route, body, undefined, controlSocket);
  const start = () => callControl("POST /components/computer/start", { dokodOrigin: origin, accountId: "owner" });
  const status = () => callControl("GET /components/computer");
  const results = () => requests.filter(r => r.path.endsWith("/channel/results")).map(r => r.body);

  return {
    origin,
    computerId,
    computerDir,
    stateDir,
    root,
    requests,
    streams,
    stream: () => opened,
    writeAuth,
    setValidSession: s => { validSession = s; },
    service,
    callControl,
    start,
    status,
    results,
    exits: () => exits,
  };
}

// Answers Describe so the daemon sees a ready Workspace Service, and can be told
// to take its time over SIGTERM.
const workspaceFixture = ({ launchFile, shutdownMs = 0 } = {}) => `#!${process.execPath}
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const flag = name => args[args.indexOf(name) + 1];
${launchFile ? `writeFileSync(${JSON.stringify(launchFile)}, JSON.stringify({ args, env: process.env }));` : ""}
const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ computerId: flag("--computer-id") }));
});
server.listen(flag("--socket"));
process.once("SIGTERM", () => {
  setTimeout(() => { server.close(); server.closeAllConnections(); process.exit(0); }, ${shutdownMs});
});
`;

test("DokodDaemon starts the workspace service without credentials and reconnects with a rotated session", { timeout: 20_000 }, async t => {
  const launchFile = join(dir, "workspace-launch.json");
  const f = await daemonFixture(t, { workspaceScript: workspaceFixture({ launchFile }) });
  await f.start();
  await waitFor(async () => (await f.status()).services.workspace);

  const launch = await readFile(launchFile, "utf8");
  assert.ok(!launch.includes("fixture-cookie"));
  assert.ok(!launch.includes("computer-credential"));

  f.setValidSession("fixture-cookie-2");
  await f.writeAuth("owner", "fixture-cookie-2");
  await delay(150);
  assert.equal(f.service.running, true);
  const nextStream = f.stream();
  f.streams[0].close("lifetime");
  await nextStream;
  assert.equal(f.requests.findLast(r => r.path.includes("/channel?")).cookie, "session_id=fixture-cookie-2");
  assert.equal(f.exits(), 0);
});

test("DokodDaemon prompts sign-in once and keeps the registration when the server rejects the session", { timeout: 15_000 }, async t => {
  const f = await daemonFixture(t, { workspaceScript: workspaceFixture() });
  await f.start();
  await waitFor(async () => (await f.status()).services.workspace);

  // The server invalidates the session while auth.json still holds fixture-cookie-1.
  f.setValidSession("revoked-on-server");
  f.streams[0].close("lifetime");

  await waitFor(() => !f.service.running);
  assert.equal(f.exits(), 1);
  const state = await f.status();
  assert.equal(state.channel, "sign-in-required");
  assert.equal(state.message, "The sign-in expired. Sign in again.");
  assert.equal(state.desired, "online");
  assert.equal(state.registration.saved, true);
  assert.equal(state.registration.computerId, f.computerId);
  assert.equal(state.remoteExecutionAvailable, false);
  // auth.json was NOT cleared.
  assert.equal(JSON.parse(await readFile(join(f.stateDir, "auth.json"), "utf8")).sessionId, "fixture-cookie-1");
});

test("SessionKeeper prevents stale sync() rollback and escalates session-expired to signed-out on logout", async () => {
  const base = { dokodOrigin: "https://dokod.test", accountOrigin: "https://dokod.test", appId: "dokod", accountId: "owner" };
  const s1 = { ...base, sessionId: "s1" };
  const s2 = { ...base, sessionId: "s2" };
  const slowSyncStarted = Promise.withResolvers();
  const slowSyncGate = Promise.withResolvers();
  let calls = 0;
  let onDisk = s1;
  const reasons = [];
  const keeper = new internal.SessionKeeper(s1, {
    readSession: async () => {
      const idx = ++calls;
      if (idx === 1) {
        slowSyncStarted.resolve();
        await slowSyncGate.promise;
        return s1; // Stale read from before s2 was written!
      }
      return onDisk;
    },
  }, reason => reasons.push(reason));

  // Start a slow sync() and wait until its readSession() is actually in flight.
  const slowSync = keeper.sync();
  await slowSyncStarted.promise;
  // Meanwhile disk rotates to s2 and recoverUnauthenticated("s1") reads s2.
  onDisk = s2;
  const recovery = await keeper.recoverUnauthenticated("s1");
  assert.equal(recovery.action, "retry");
  assert.equal(recovery.session.sessionId, "s2");
  assert.equal(keeper.current.sessionId, "s2");

  // Complete the stale sync(): it MUST NOT roll back s2 -> s1.
  slowSyncGate.resolve();
  await slowSync;
  assert.equal(keeper.current.sessionId, "s2");

  // Expire s2, then simulate logout removing auth.json: sync() must escalate to signed-out.
  const failed = await keeper.recoverUnauthenticated("s2");
  assert.equal(failed.action, "fail");
  assert.deepEqual(reasons, ["session-expired"]);

  onDisk = undefined;
  await keeper.sync();
  assert.deepEqual(reasons, ["session-expired", "signed-out"]);
});

test("DokodDaemon drains a session-expired run on same-account re-login during shutdown and reconnects cleanly", { timeout: 15_000 }, async t => {
  // Hold shutdown for 300ms to exercise re-login during the teardown window.
  const f = await daemonFixture(t, { workspaceScript: workspaceFixture({ shutdownMs: 300 }) });
  await f.start();
  await waitFor(async () => (await f.status()).services.workspace);

  f.setValidSession("fixture-cookie-2");
  f.streams[0].close("lifetime");
  await waitFor(async () => (await f.status()).channel === "sign-in-required");

  // While the old workspace child is still in its 300ms SIGTERM window,
  // re-login with the same account and new sessionId and invoke start().
  assert.equal(f.service.running, true);
  await f.writeAuth("owner", "fixture-cookie-2");
  const restarted = await f.start();
  assert.equal(restarted.channel, "connected");
  assert.equal(f.service.running, true);
  assert.equal(f.exits(), 0);
  // Session-expired marker was cleared on restart.
  assert.equal(await internal.readSessionExpiredMarker(f.computerDir, "fixture-cookie-2"), undefined);
});

test("SessionKeeper expires the session only when the rejected one is still current", () => {
  const s1 = { dokodOrigin: "https://dokod.test", accountOrigin: "https://dokod.test", appId: "dokod", accountId: "owner", sessionId: "s1" };
  const reasons = [];
  const keeper = new internal.SessionKeeper(s1, { readSession: async () => s1 }, reason => reasons.push(reason));
  keeper.markSessionExpired("s0");
  assert.deepEqual(reasons, []);
  keeper.markSessionExpired("s1");
  assert.deepEqual(reasons, ["session-expired"]);
  assert.equal(keeper.invalidReason, "session-expired");
});

test("SessionKeeper notices a sign-out or refresh whose file event never arrives, but not a failed read", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const s1 = { dokodOrigin: "https://dokod.test", accountOrigin: "https://dokod.test", appId: "dokod", accountId: "owner", sessionId: "s1" };
  let onDisk = async () => s1;
  let reads = 0;
  const reasons = [];
  const keeper = new internal.SessionKeeper(s1, {
    readSession: () => { reads++; return onDisk(); },
    watchSession: async () => () => {},
  }, reason => reasons.push(reason));
  const recheck = async () => {
    t.mock.timers.tick(5000);
    await new Promise(setImmediate);
  };
  await keeper.start();
  onDisk = async () => { throw new Error("busy"); };
  await recheck();
  assert.deepEqual(reasons, []);
  onDisk = async () => ({ ...s1, sessionId: "s2" });
  await recheck();
  assert.equal(keeper.current.sessionId, "s2");
  assert.deepEqual(reasons, []);
  onDisk = async () => undefined;
  await recheck();
  assert.deepEqual(reasons, ["signed-out"]);
  keeper.close();
  const closed = reads;
  await recheck();
  assert.equal(reads, closed);
});
