// First, so that running this file directly cannot reach the caller's HOME either.
import "./isolated-home.mjs";
import assert from "node:assert/strict";
import test, { before, after } from "node:test";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chmod, copyFile, appendFile, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import timers, { setTimeout as delay } from "node:timers/promises";
import { syncBuiltinESMExports } from "node:module";
import { build } from "esbuild";

const exec = promisify(execFile);
const mac = process.platform === "darwin" && process.arch === "arm64";
let dir, internal, bundled;
const serviceBinary = resolve("../dist/cloud/bin/dokod-workspace-service");
const fixtureTunnel = resolve("tests/fixtures/tunnel-native.mjs");

const readNode = async root => JSON.parse(await readFile(join(root, "node.json"), "utf8"));
let agentFixture;

async function component(f, gateway, tunnel = fixtureTunnel, workspaceBinary) {
  const pkg = await mkdtemp(join(dir, "component-"));
  const mac = join(pkg, "dokod Computer.app", "Contents", "MacOS");
  await mkdir(mac, { recursive: true });
  const service = join(mac, "dokod-workspace-service");
  const access = join(f.root, "dokod-access");
  if (!workspaceBinary) await copyFile(serviceBinary, service);
  await symlink(access, join(mac, "dokod-access"));
  await symlink(gateway, join(mac, "dokod-gateway"));
  await symlink(tunnel, join(pkg, "tunnel-native"));
  return { workspace: workspaceBinary ?? service, access, gateway, tools: join(pkg, "desktop"), tunnel, agent: agentFixture, version: "1.0.0" };
}

async function localService(t, { root } = {}) {
  const dir = await mkdtemp("/tmp/dokod-test-");
  const socket = join(dir, "rpc");
  const child = spawn(serviceBinary, ["serve","--socket",socket,"--computer-id","test",
    ...(root ? ["--workspace-root",root] : [])], {stdio:"inherit"});
  const exited = once(child,"exit");
  t.after(async () => { child.kill(); await exited; await rm(dir,{recursive:true,force:true}); });
  await waitFor(() => stat(socket).catch(() => false));
  return {execute: message => internal.connectRPC(socket, message, t.signal)};
}

async function files(t, root) {
  const service = await localService(t, { root });
  return async (method, request) => {
    const result = await service.execute(call("file", method, { accountId: "202", ...request }));
    assert.equal(result.error, undefined, result.message);
    return result.reply;
  };
}

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "dokod-pw-tests-"));
  bundled = join(dir, "harness.mjs");
  await build({ stdin: { contents: ["network-diagnostics", "node-channel", "node-transport", "mac-fetch", "path-measure", "computer/rpc", "computer/runtime", "computer/gateway", "computer/keep-awake", "service-process", "log",
    "account", "diagnostic-fields", "computer/tunnel", "computer/entry", "computer/components", "control-contract",
    "computer/computer", "control-server", "control-client"].map(name => `export * from "./src/${name}.ts";`).join("\n"),
    resolveDir: process.cwd() }, outfile: bundled, bundle: true, platform: "node", format: "esm",
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
    define: { DEFAULT_SERVICE: "undefined" } });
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
  while (Date.now() < end) { if (await predicate()) return; await delay(20); }
  assert.fail("Timed out waiting for observed state");
};

const computerEndpoint = { path: "/v1/local-computers/ws-private", credential: "computer-credential" };
async function enroll(directory, configuration) {
  await mkdir(directory, {recursive: true, mode: 0o700});
  await writeFile(join(directory, "node.json"), JSON.stringify({...computerEndpoint,configuration}), { mode: 0o600 });
  const key = generateKeyPairSync("ed25519").privateKey.export({format:"der",type:"pkcs8"}).subarray(-32);
  await writeFile(join(directory,"owner.key"),key,{mode:0o600});
}

async function fixture(t, { registered = true } = {}) {
  const support = await mkdtemp(join(dir, "daemon-"));
  const stateDir = await mkdtemp(join(dir, "auth-"));
  const requests = [];
  // Open node channel streams, newest last; each resolves `opened`.
  const streams = [];
  let onStream;
  let opened = new Promise(r => { onStream = r; });
  let channelRefusals = [];
  // Server's answer about this version alone, and the names it was asked under.
  const admission = { code: "UNAUTHENTICATED", asked: [] };
  const reportCodes = [], resultCodes = [];
  const gateway = { autoApply: true, reports: 0, confirmations: [] };
  // What the Server knows about this Mac's Runs. Each code refuses one question.
  const unsettled = { value: false, codes: [] };
  // Agents on the host Mac, and Server's refusals by Agent. "drop" loses the answer.
  const agents = { host: async () => [], detections: 0, answers: {} };
  const publicKey = () => generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" });
  const configuration = { computerId: "ws-private", tunnelId: "tunnel-test", service: "local-computer",
    relayUrl: "https://127.0.0.1:9", relayIssuer: "https://dokod.test",
    relayKeys: { keys: [{ ...publicKey(), alg: "ES256", kid: "relay", use: "sig" }] },
    signingDocument: { authority_id: "ws-private", issuer: "https://dokod.test",
      primary_kid: "fixture", audiences: ["local-computer"], jwks: { keys: [{ ...publicKey(), alg: "ES256", kid: "fixture", use: "sig" }] } } };
  const snapshot = { ...configuration, preview: {} };
  const clock = { offset: undefined };
  const serverTime = () => clock.offset === undefined ? undefined : Date.now() + clock.offset;
  const registration = { ...configuration, nodeCredential: computerEndpoint.credential, defaultCwd: "alice/dokod" };
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const body = raw ? JSON.parse(raw) : undefined;
    requests.push({ path: req.url, method: req.method, body, credential: req.headers["x-dokod-node-credential"] });
    const reply = (code = "OK", data = configuration, errmsg = "fixture") => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ code, errmsg: code === "OK" ? "" : errmsg, data: code === "OK" ? data : null }));
    };
    if (req.url.startsWith("/api/account/auth/v1/")) {
      res.setHeader("content-type", "application/json");
      const data = req.url.endsWith("/start")
        ? { deviceCode: `ABCDEF234.${"s".repeat(43)}`, userCode: "ABCDEF234", expiresAt: new Date(Date.now() + 60000).toISOString(), intervalSeconds: 1 }
        : req.url.endsWith("/poll") ? { status: "approved", sessionId: "fixture-cookie" } : { success: true };
      return res.end(JSON.stringify({ code: 0, data }));
    }
    if (req.method === "PUT" && /^\/v1\/local-computers\/owners\/[a-f0-9]{64}$/.test(req.url)) {
      if (req.headers.cookie !== "session_id=fixture-cookie") return reply("UNAUTHENTICATED");
      return reply("OK", registration);
    }
    const node = req.url.startsWith(computerEndpoint.path + "/") ||
      req.url.startsWith("/v1/local-computers/ws-second/");
    if (node && req.method === "POST") assert.equal(req.headers.cookie, undefined);
    if (node && req.headers["x-dokod-node-credential"] !== computerEndpoint.credential) return reply("UNAUTHENTICATED");
    if (node && req.url.endsWith("/feishu-credential")) return reply("NOT_FOUND");
    if (node && req.url.endsWith("/github-credential")) return reply("OK", { disconnected: true });
    if (node && req.url.endsWith("/report") && body.gateway_listening) {
      gateway.reports++;
      reply("OK", null);
      if (gateway.autoApply) streams.at(-1).send({
        ...call("startup-" + gateway.reports, "ApplyEnvironmentVariables", { gatewayToken: "fixture-control" }),
        deadline_unix_ms: (serverTime() ?? Date.now()) + 15_000,
      });
      return;
    }
    if (node && req.url.endsWith("/channel/results") && body.call_id.startsWith("startup-")) {
      gateway.confirmations.push(body);
      return reply("OK", null);
    }
    if (node && req.url.endsWith("/report")) return reply(reportCodes.shift() ?? "OK", null);
    if (node && req.url.endsWith("/channel/results")) return reply(resultCodes.shift() ?? "OK", null);
    if (node && req.url.endsWith("/unsettled-runs")) {
      assert.equal(req.method, "GET");
      assert.equal(req.headers.cookie, undefined);
      return reply(unsettled.codes.shift() ?? "OK", { has_unsettled_runs: unsettled.value });
    }
    if (req.url === "/v1/account" && req.headers.cookie === undefined) {
      admission.asked.push(req.headers["user-agent"]);
      return reply(admission.code);
    }
    if (req.headers.cookie !== "session_id=fixture-cookie") return reply("UNAUTHENTICATED");
    if (node && req.url.includes("/channel?release=")) {
      const refusal = await channelRefusals.shift();
      if (refusal) return reply(refusal);
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      const send = frame => res.write(JSON.stringify(frame) + "\n");
      send({ type: "snapshot", connection_id: `c${streams.length}`, configuration: snapshot, server_unix_ms: serverTime() });
      send({ type: "noop", server_unix_ms: serverTime() });
      const stream = { send, close: reason => { send({ type: "close", reason }); res.end(); }, drop: () => res.destroy(), end: () => res.end(), socket: req.socket,
        ended: new Promise(r => res.once("close", r)) };
      streams.push(stream);
      const resolve = onStream;
      opened = new Promise(r => { onStream = r; });
      resolve(stream);
      return;
    }
    if (req.url === "/v1/agent-manage/installation" && req.method === "PUT") {
      const answer = agents.answers[body.agentKey];
      if (answer === "drop") return res.destroy();
      return reply(answer ?? "OK", { agentKey: body.agentKey, installationState: "not_installed",
        action: { id: `action-${body.agentKey}`, agentKey: body.agentKey, kind: "install", state: "pending", phase: "downloading" } });
    }
    if (req.url === "/v1/account") return reply("OK", { id: "owner", displayName: "Test owner" });
    reply();
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); return new Promise(r => server.close(r)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const deployment = { dokodOrigin: origin, accountOrigin: origin, appId: "233749" };
  const computer = internal.computerDirectory(support, { dokodOrigin: origin, accountId: "owner" });
  if (registered) await enroll(computer, configuration);
  const root = join(computer, "workspace");
  await mkdir(root, { recursive: true, mode: 0o700 });
  // Stands in for the component's dokod-access: exec turns into the program,
  // check prints dokod-access.answer.
  await writeFile(join(root, "dokod-access"), `#!/bin/sh
case "$1" in exec) shift; exec "$@" ;; check) cat "$0.answer" ;; *) exit 2 ;; esac
`, { mode: 0o700 });
  await writeFile(join(root, "dokod-access.answer"), "granted\n");
  const config = { root, stateDir, ...deployment, accountId: "owner" };
  const login = accountId => writeFile(join(stateDir, "auth.json"),
    JSON.stringify({ ...deployment, accountId, sessionId: "fixture-cookie" }), { mode: 0o600 });
  const readSession = async () => JSON.parse(await readFile(join(stateDir,"auth.json"),"utf8"));
  await login("owner");
  const results = () => requests.filter(r => r.path.endsWith("/channel/results") && !r.body.call_id.startsWith("startup-")).map(r => r.body);
  let state = {};
  const report = next => { state = { ...state, ...next }; };
  const channels = () => requests.filter(r => r.path.startsWith(computerEndpoint.path + "/channel?")).length;
  return { support, computer, root, config, registration, snapshot, clock, gateway, unsettled, reportCodes, resultCodes, requests, admission, login, readSession, configuration, results, channels, report, agents, state: () => state,
    mockNode: async (signal, execute, log = () => {}, diagnostics, turnActivity) => {
      const transport = internal.nodeTransport(await readSession(), "test", diagnostics);
      const http = transport.channel(computerEndpoint);
      await internal.serveNodeChannel({ ...http, execute, diagnostics, turnActivity, snapshot: async () => {}, record:channel=>report({channel}),log },signal).catch(error=>{if(!signal.aborted) throw error;});
    },
    monitor: async (signal, release="test", tunnel=fixtureTunnel) => {
      const programs = await component({root}, await fixtureGateway(root),tunnel);
      return internal.runComputer({ ...programs, root, agentHost: () => {}, directory:computer, release, session:await readSession(),
        log:internal.DaemonLog.open(root), node:await readNode(computer),
        record: (channel, message) => report({channel, message}),
        serviceChanged: (name, available) => report({ [name]: available }) }, signal);
    },
    // The next stream to open (or the one just opened).
    stream: () => opened, streams,
    refuseChannel: (...codes) => { channelRefusals = codes; } };
}

const call = (id, method, request = {}) => ({ type: "call", call_id: id, method: `dokod.workspace.v1.WorkspaceService/${method}`,
  deadline_unix_ms: Date.now() + 15_000, request, route: `route-${id}` });

const status = async f => f.state() ?? {};

async function fixtureGateway(root, foreground = false) {
  const path = join(root, "fixture-gateway.mjs");
  await writeFile(path, `#!${process.execPath}
import { writeFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
const config = JSON.parse(readFileSync(process.argv[3], "utf8"));
writeFileSync(config.foregroundFd, JSON.stringify({ foregroundActive: ${foreground} }) + "\\n");
if (config.clockFromStdin) {
  const { createInterface } = await import("node:readline");
  createInterface({ input: process.stdin }).on("line", line => {
    writeFileSync(${JSON.stringify(join(root, "gateway-clock.json"))}, JSON.stringify({ ...JSON.parse(line), pid: process.pid }));
  });
}
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks));
  if (req.method !== "PUT" || req.url !== "/_internal/environment" || req.headers.authorization !== "Bearer fixture-control"
      || !(body.deadlineUnixMs > Date.now() && body.deadlineUnixMs < Date.now() + 16000)) {
    res.writeHead(403).end("rejected");
    return;
  }
  writeFileSync(${JSON.stringify(join(root, "gateway-variables.json"))}, JSON.stringify(body.secrets));
  res.end('{"status":"applied"}');
});
server.listen(0,"127.0.0.1",()=>{
  const report = JSON.stringify({address:"127.0.0.1:"+server.address().port, workspaceId:config.workspaceId, authorityId:config.authorityId, signingFile:config.signingDocumentFile, environment:config.environment, memoryPressure:config.memoryPressure, detachedDirectory:config.detachedDirectory, streamCompression:process.env.TSH_STREAM_COMPRESSION, pid:process.pid});
  writeFileSync(${JSON.stringify(join(root, "gateway-ready.json"))},report);
  console.log(report);
});
`, { mode: 0o700 });
  return path;
}

function tunnelTestLog(t, file) {
  const prior = process.env.TUNNEL_TEST_LOG;
  process.env.TUNNEL_TEST_LOG = file;
  t.after(() => { if (prior === undefined) delete process.env.TUNNEL_TEST_LOG; else process.env.TUNNEL_TEST_LOG = prior; });
}

test("Mac Agent commands follow PATH for gh, feishu-cli and lark-cli", { skip: !mac, timeout: 20000 }, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const monitoring = f.monitor(stop.signal, "1.2.3");
  t.after(async () => { stop.abort(); await monitoring; });
  await f.stream();
  await waitFor(() => f.state().workspace && f.state().published);
  const { environment } = JSON.parse(await readFile(join(f.root, "gateway-ready.json"), "utf8"));
  const original = join(f.root, "original");
  await mkdir(original);
  await writeFile(join(original, "gh"), '#!/bin/sh\nprintf "%s\\n" "$GH_TOKEN:$1"\n', { mode: 0o700 });
  assert.equal(environment.PATH.split(":")[0], environment.DOKOD_NATIVE_CONNECTOR_BIN);
  const env = { HOME: f.root, ...environment, GH_TOKEN: "local", ORIGINAL: original,
    PATH: environment.DOKOD_NATIVE_CONNECTOR_BIN + ":" + original + ":/usr/bin:/bin" };
  const { stdout } = await exec("/bin/bash", ["-c", 'gh "two words"'], { env });
  assert.equal(stdout, "local:two words\n");

  for (const brand of ["feishu", "lark"]) {
    await writeFile(join(original, brand + "-cli"), "#!/bin/sh\necho local\n", { mode: 0o700 });
    await assert.rejects(exec("/bin/bash", ["-c", brand + "-cli whoami"], { env }), { code: 126 });
    const request = f.requests.filter(r => r.path.endsWith("/feishu-credential")).at(-1);
    assert.equal(request.credential, computerEndpoint.credential);
    assert.deepEqual(request.body, { brand });
  }

  // A login profile can put the user's own commands first.
  await writeFile(join(f.root, ".bash_profile"), 'export PATH="$ORIGINAL:$PATH"\n');
  const local = await exec("/bin/bash", ["-elc", `
    gh direct
    command gh command
    env gh env
    feishu-cli whoami
    lark-cli whoami
  `], { env });
  assert.equal(local.stdout, "local:direct\nlocal:command\nlocal:env\nlocal\nlocal\n");

  // A direct Git command resolves a relative credential helper locally,
  // without going through the node even when dokod is first on PATH.
  await writeFile(join(original, "gh"), '#!/bin/sh\nprintf "username=user\\npassword=%s\\n" "$GH_TOKEN"\n');
  for (const git of ["git", "command git", "env git", "/usr/bin/git"]) {
    const result = await exec("/bin/bash", ["-ec", `
      printf 'protocol=https\\nhost=github.com\\n\\n' | ${git} -c credential.helper='!gh auth git-credential' credential fill
    `], {
      cwd: original,
      env: { ...env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
    });
    assert.match(result.stdout, /password=local/, git);
  }
  assert.equal(f.requests.filter(r => r.path.endsWith("/github-credential") && r.credential === computerEndpoint.credential).length, 1);
});

test("Computer forwards RPCs to the Go service and stops on revocation", { skip: process.platform === "win32", timeout: 20_000 }, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const monitoring = f.monitor(stop.signal, "1.2.3");
  t.after(async()=>{stop.abort();await monitoring;});
  const stream = await f.stream();
  await waitFor(() => f.state().workspace && f.state().published);
  stream.send(call("a", "ApplyPreviewPorts", { ports: [{ port: 5173, declarationId: "decl-dev" }] }));
  stream.send(call("b", "Describe"));
  stream.send(call("c", "ReadFileMetadata", { accountId: "202", path: "x" }));
  stream.send(call("d", "ApplyEnvironmentVariables", { gatewayToken: "fixture-control", values: { SAMPLE: "first" } }));
  await waitFor(() => f.results().length === 4);
  const byId = Object.fromEntries(f.results().map(r => [r.call_id, r]));
  assert.deepEqual(byId.a, { call_id: "a", route: "route-a", code: "OK", reply: { appliedDeclarationIds: ["decl-dev"] } });
  assert.equal(byId.b.reply.computerId, f.configuration.computerId);
  const gateway = JSON.parse(await readFile(join(f.root, "gateway-ready.json"), "utf8"));
  assert.equal(gateway.workspaceId, f.configuration.computerId);
  assert.equal(gateway.authorityId, f.configuration.computerId);
  assert.equal(gateway.streamCompression, "1");
  assert.equal(gateway.detachedDirectory, join(f.root, "detached"));
  assert.match(byId.b.reply.release, /^(v\d+\.\d+\.\d+|sha-)/);
  // A call without a reply Failure is refused as a whole.
  assert.deepEqual(byId.c, { call_id: "c", route: "route-c", code: "CONNECT_ERROR", connect_code: "unimplemented", errmsg: "unsupported on a personal Mac" });
  assert.deepEqual(byId.d.reply, {});
  assert.deepEqual(JSON.parse(await readFile(join(f.root, "gateway-variables.json"), "utf8")), { SAMPLE: "first" });
  assert.ok(f.requests.filter(r => r.path.endsWith("/channel/results")).every(r => r.credential === computerEndpoint.credential));
  f.refuseChannel("PERMISSION_DENIED");
  stream.close("revoked");
  await monitoring;
  const unbound = await status(f);
  assert.equal(unbound.channel, "unbound");
  assert.equal((await readNode(f.computer)).configuration.computerId, f.configuration.computerId);
  assert.ok(!(await readdir(f.computer)).some(name => name.startsWith("gateway-")));
  assert.equal(f.channels(), 2);
});

test("directory and change calls answer over the channel; invalid paths are refused before any file access", { timeout: 15_000 }, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const monitoring = f.monitor(stop.signal);
  try {
    const stream = await f.stream();
    await waitFor(async () => (await status(f)).channel === "connected");
    await waitFor(() => f.state().workspace);
    // These calls fill all four Workspace slots; the startup environment call must have left its own.
    await waitFor(() => f.gateway.confirmations.length > 0);
    stream.send(call("l", "ResolveDirectory", { accountId: "202", path: "../etc" }));
    stream.send(call("m", "ResolveDirectory", { accountId: "202", path: "/etc" }));
    stream.send(call("c", "ReadChanges", { accountId: "202", dir: "/workspace/app" }));
    stream.send(call("d", "ReadDiff", { accountId: "202", dir: "/Users/me", file: "/etc/passwd" }));
    await waitFor(() => f.results().length === 4);
    stream.send(call("p", "PutFile", {
      accountId: "202",
      path: "relative/report.html",
      ticket: { maxBytes: "1024", single: { url: "https://storage.example.com/upload" } },
    }));
    stream.send(call("p2", "PutFile", { accountId: "202", path: "/Users/me/report.html" }));
    await waitFor(() => f.results().length === 6);
    const byId = Object.fromEntries(f.results().map(r => [r.call_id, r]));
    assert.deepEqual(byId.l, { call_id: "l", route: "route-l", code: "OK", reply: { status: "invalid_path" } });
    assert.equal(byId.m.reply.status, "invalid_path");
    assert.deepEqual(byId.c.reply, { status: "invalid_path" });
    assert.equal(byId.d.reply.status, "invalid_path");
    assert.deepEqual(byId.p, { call_id: "p", route: "route-p", code: "OK", reply: { status: "failed", kind: "invalid_path", errorCode: "invalid_path" } });
    assert.equal(byId.p2.connect_code, "invalid_argument");
  } finally { stop.abort(); await monitoring.catch(() => {}); }
});

test("ReadMetrics returns the Mac sample through the node channel", { timeout: 15_000 }, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const monitoring = f.monitor(stop.signal);
  try {
    const stream = await f.stream();
    await waitFor(() => f.state().workspace);
    stream.send(call("sample", "ReadMetrics"));
    await waitFor(() => f.results().length === 1);
    const result = f.results()[0];
    assert.equal(result.route, "route-sample");
    assert.equal(result.code, "OK");
    assert.ok(result.reply.cpuCount > 0);
    assert.ok(Number(result.reply.memTotalBytes) > 0);
    assert.ok(Number(result.reply.diskTotalBytes) > 0);
    assert.ok(Number(result.reply.sampledAtUnixMs) > 0);
  } finally { stop.abort(); await monitoring; }
});

test("ResolveDirectory follows directory links and rejects invalid workspace paths", async t => {
  const root = await realpath(await mkdtemp(join(dir, "users-")));
  await mkdir(join(root, "me", "alpha"), { recursive: true });
  await writeFile(join(root, "me", "file.txt"), "x");
  await symlink(join(root, "me", "alpha"), join(root, "me", "linked"));
  const rpc = await files(t, root);
  const resolveDir = path => rpc("ResolveDirectory", { path });
  for (const path of ["../x", "/me", "me/../me", "me/"]) {
    assert.equal((await resolveDir(path)).status, "invalid_path", path);
  }
  assert.equal((await resolveDir("me/linked")).status, "ok");
  assert.equal((await resolveDir("me/missing")).status, "not_found");
  assert.equal((await resolveDir("me/file.txt")).status, "not_directory");
});

test("a diff finds its file past the change list's bound", { timeout: 60_000 }, async t => {
  const root = await realpath(await mkdtemp(join(dir, "users-")));
  const repo = join(root, "me", "repo");
  await mkdir(repo, { recursive: true });
  await exec("git", ["init", "-q"], { cwd: repo });
  for (let i = 0; i < 1100; i++) await writeFile(join(repo, `f${String(i).padStart(4, "0")}`), `line ${i}\n`);
  const rpc = await files(t, root);
  const changes = await rpc("ReadChanges", { dir: "/Users/me/repo" });
  assert.equal(changes.entries.length, 1000);
  assert.equal(changes.truncated, true);
  const diff = await rpc("ReadDiff", { dir: "/Users/me/repo", file: "/Users/me/repo/f1099" });
  assert.match(diff.diff, /^\+line 1099$/m);
});

test("a repository is found whatever spelling of its path macOS matched", { skip: process.platform !== "darwin", timeout: 20_000 }, async t => {
  const root = await realpath(await mkdtemp(join(dir, "users-")));
  // Stored decomposed (as older tools write it), requested precomposed.
  const stored = join(root, "me", "Cafe\u0301");
  await mkdir(join(stored, "repo"), { recursive: true });
  const repo = join(stored, "repo");
  await exec("git", ["init", "-q"], { cwd: repo });
  await writeFile(join(repo, "a.txt"), "x\n");
  const requested = "/Users/me/Caf\u00e9/repo";
  const rpc = await files(t, root);
  const changes = await rpc("ReadChanges", { dir: requested });
  assert.equal(changes.status, "ok");
  assert.equal(changes.root, requested);
  assert.deepEqual(changes.entries.map(e => e.path), [`${requested}/a.txt`]);
  const diff = await rpc("ReadDiff", { dir: requested, file: `${requested}/a.txt` });
  assert.match(diff.diff, /^\+x$/m);
});

test("change replies fit one node result in UTF-8 bytes", { timeout: 60_000 }, async t => {
  const root = await realpath(await mkdtemp(join(dir, "users-")));
  const repo = join(root, "me", "repo");
  // 1000 renamed files: with both sides, their Chinese paths exceed 1 MiB as
  // UTF-8 while staying well under it in characters.
  const part = "目录".repeat(40);
  await mkdir(join(repo, part, "旧"), { recursive: true });
  const git = (...args) => exec("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: repo });
  await git("init", "-q");
  for (let i = 0; i < 1000; i++) await writeFile(join(repo, part, "旧", `${"文件".repeat(40)}${i}`), `${i}\n`);
  await git("add", "-A");
  await git("commit", "-qm", "base");
  await rename(join(repo, part, "旧"), join(repo, part, "新".repeat(80)));
  await git("add", "-A");
  const rpc = await files(t, root);
  const changes = await rpc("ReadChanges", { dir: "/Users/me/repo" });
  assert.equal(changes.status, "ok");
  assert.ok(JSON.stringify(changes).length < 900 << 10);
  assert.ok(Buffer.byteLength(JSON.stringify(changes)) <= 900 << 10);
  assert.ok(changes.truncated && changes.entries.length > 0 && changes.entries.length < 1000);
});

test("escaped diff lines fit one node result", { timeout: 20_000 }, async t => {
  const root = await realpath(await mkdtemp(join(dir, "users-")));
  const repo = join(root, "me", "repo");
  await mkdir(repo, { recursive: true });
  await exec("git", ["init", "-q"], { cwd: repo });
  const line = '"'.repeat(125) + "界\n";
  await writeFile(join(repo, "file.txt"), line.repeat(4000));
  const rpc = await files(t, root);
  const diff = await rpc("ReadDiff", { dir: "/Users/me/repo", file: "/Users/me/repo/file.txt" });
  assert.equal(diff.status, "ok");
  assert.equal(diff.truncated, true);
  assert.ok(diff.diff.endsWith("+" + line));
  assert.ok(Buffer.byteLength(JSON.stringify(diff)) <= 900 << 10);
});

test("changes and diffs read the git repository beneath a directory", { timeout: 20_000 }, async t => {
  const root = await realpath(await mkdtemp(join(dir, "users-")));
  const repo = join(root, "me", "repo");
  await mkdir(join(repo, "src"), { recursive: true });
  const git = (...args) => exec("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: repo });
  await git("init", "-q");
  await writeFile(join(repo, "src", "kept.txt"), "one\n");
  await writeFile(join(repo, "src", "old.txt"), "moved\n");
  await writeFile(join(repo, "gone.txt"), "bye\n");
  await git("add", "-A");
  await git("commit", "-qm", "base");
  await writeFile(join(repo, "src", "kept.txt"), "one\ntwo\n");
  await writeFile(join(repo, "src", "new.txt"), "fresh\n");
  await rm(join(repo, "gone.txt"));
  await rename(join(repo, "src", "old.txt"), join(repo, "src", "renamed.txt"));
  await git("add", "src/old.txt", "src/renamed.txt");
  const pubRepo = "/Users/me/repo";
  const rpc = await files(t, root);
  const changes = await rpc("ReadChanges", { dir: pubRepo });
  assert.equal(changes.status, "ok");
  assert.equal(changes.root, pubRepo);
  assert.equal(changes.truncated ?? false, false);
  const kinds = Object.fromEntries(changes.entries.map(e => [e.path.slice(pubRepo.length + 1), [e.change, e.previousPath]]));
  assert.deepEqual(kinds, {
    "gone.txt": ["deleted", undefined], "src/kept.txt": ["modified", undefined],
    "src/new.txt": ["untracked", undefined], "src/renamed.txt": ["renamed", `${pubRepo}/src/old.txt`],
  });
  const modified = await rpc("ReadDiff", { dir: pubRepo, file: `${pubRepo}/src/kept.txt` });
  assert.equal(modified.status, "ok");
  assert.match(modified.diff, /^\+two$/m);
  const untracked = await rpc("ReadDiff", { dir: `${pubRepo}/src`, file: `${pubRepo}/src/new.txt` });
  assert.match(untracked.diff, /^\+fresh$/m);
  assert.deepEqual(await rpc("ReadDiff", { dir: pubRepo, file: `${pubRepo}/README` }), { status: "ok", path: `${pubRepo}/README` });
  assert.equal((await rpc("ReadChanges", { dir: "/Users/me" })).status, "not_repository");
  assert.equal((await rpc("ReadChanges", { dir: "/Users/me/missing" })).status, "not_found");
  assert.equal((await rpc("ReadChanges", { dir: "/etc" })).status, "invalid_path");
  assert.equal((await rpc("ReadDiff", { dir: pubRepo, file: "/etc/passwd" })).status, "invalid_path");
});

test("the channel forwards an unfamiliar method and keeps its return route across rotation", { timeout: 15_000 }, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const pending = Promise.withResolvers();
  const received = [];
  const monitoring = f.mockNode(stop.signal, async rpc => {
    received.push(rpc);
    if (rpc.request.seq === 1) await pending.promise;
    return { reply: { seq: rpc.request.seq } };
  });
  try {
    const stream = await f.stream();
    const method = "example.v1.Service/Run";
    const deadline_unix_ms = Date.now() + 15_000;
    const first = { method, deadline_unix_ms, request: { seq: 1 } };
    const second = { method, deadline_unix_ms, request: { seq: 2 } };
    stream.send({ type: "call", call_id: "expired", route: "skip", ...first, deadline_unix_ms: Date.now() - 1 });
    stream.send({ type: "call", call_id: "a", route: "first", ...first });
    await waitFor(() => received.length > 0);
    const next = f.stream();
    stream.close("lifetime");
    (await next).send({ type: "call", call_id: "b", route: "second", ...second });
    await waitFor(() => f.results().length > 0);
    pending.resolve();
    await waitFor(() => f.results().length >= 2);
    assert.deepEqual(received, [first, second]);
    assert.deepEqual(f.results(), [
      { call_id: "b", route: "second", code: "OK", reply: { seq: 2 } },
      { call_id: "a", route: "first", code: "OK", reply: { seq: 1 } },
    ]);
  } finally {
    pending.resolve();
    stop.abort();
    await monitoring;
  }
});

test("server time bounds local RPC and delivery across skew, heartbeat and reconnect", {timeout: 10_000}, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const offsets = [-900_000, 45_000, 900_000];
  f.clock.offset = offsets[0];
  const received = [];
  const run = f.mockNode(stop.signal, async rpc => {
    received.push({ id: rpc.request.id, remaining: rpc.deadline_unix_ms - Date.now() });
    return { reply: {} };
  });
  try {
    let stream = await f.stream();
    for (const [id, offset] of offsets.entries()) {
      if (id === 1) stream.send({ type: "noop", server_unix_ms: Date.now() + offset });
      if (id === 2) {
        f.clock.offset = offset;
        const next = f.stream();
        stream.close("lifetime");
        stream = await next;
      }
      const now = Date.now() + offset;
      if (id === 2) stream.send({ type: "noop", server_unix_ms: now - 10_000 });
      stream.send({ ...call("expired", "ReadFile", {id:"expired"}), deadline_unix_ms: now - 2000 });
      stream.send({ ...call(String(id), "ReadFile", {id}), deadline_unix_ms: now + 5000 });
      await waitFor(() => received.length > id);
      assert.equal(received[id].id, id);
      assert.ok(Math.abs(received[id].remaining - 5000) < 1000, JSON.stringify(received[id]));
      await waitFor(() => f.results().length > id);
    }
    assert.deepEqual(f.results().map(r => r.call_id), ["0","1","2"]);
  } finally {
    stop.abort();
    await run;
  }
});

test("a silent node stream reconnects within 30s without replaying a call", { timeout: 10_000 }, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const calls = [], events = [];
  const trace = new internal.NetworkDiagnostics({network: line => events.push(JSON.parse(line))}, f.config.dokodOrigin, stop.signal);
  t.after(() => trace.close());
  const run = f.mockNode(stop.signal, async request => {
    calls.push(request.method);
    return { reply: {} };
  }, undefined, trace);
  try {
    const stream = await f.stream();
    const next = f.stream();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    stream.send(call("write", "PutFile"));
    await waitFor(() => f.results().length === 1);
    t.mock.timers.tick(20_000);
    assert.equal(f.channels(), 1);
    t.mock.timers.tick(5_000);
    t.mock.timers.reset();
    (await next).send(call("read", "ReadFile"));
    await waitFor(() => f.results().length === 2);
    assert.deepEqual(calls.map(method => method.split("/").pop()), ["PutFile", "ReadFile"]);
    const closed = events.find(e => e.event === "closed");
    assert.equal(closed.reason, "idle");
    assert.equal(typeof closed.post_age_ms, "number");
  } finally {
    stop.abort();
    await run;
  }
});

test("a completed call gets one delivery on its original route after the stream stops", {timeout: 15_000}, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const accepted = Promise.withResolvers();
  const result = Promise.withResolvers();
  const run = f.mockNode(stop.signal, async () => {
    accepted.resolve();
    return result.promise;
  });
  const stream = await f.stream();
  stream.send(call("write", "PutFile"));
  await accepted.promise;
  stop.abort();
  await run;
  result.resolve({reply: {status: "ok"}});
  await waitFor(() => f.results().length > 0);
  assert.deepEqual(f.results(), [{call_id: "write", route: "route-write", code: "OK", reply: {status: "ok"}}]);
  assert.equal(f.channels(), 1);
});

test("Workspace and Agent admit four and eight calls independently of four PutFile calls and one PutUntouchedFile call", { timeout: 15_000 }, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const held = Promise.withResolvers();
  const monitoring = f.mockNode(stop.signal, async () => {
    await held.promise;
    return { reply: {} };
  });
  try {
    const stream = await f.stream();
    await waitFor(async () => (await status(f)).channel === "connected");
    for (const id of ["1", "2", "3", "4", "5"]) stream.send(call(id, "ApplyPreviewPorts", { ports: [{ port: 3000, declarationId: id }] }));
    await waitFor(() => f.results().length === 1);
    assert.deepEqual(f.results()[0], { call_id: "5", route: "route-5", code: "ERROR", failure: { code: "ERROR_CODE_BUSY" }, errmsg: "Too many calls in progress" });
    for (let i = 1; i <= 9; i++) {
      const method = i === 8 ? "dokod.agentvm.v1.AgentVM/Status" : "dokod.agent.v1.AgentService/QueryTurn";
      stream.send({ ...call("agent-" + i, ""), method });
    }
    await waitFor(() => f.results().length === 2);
    assert.equal(f.results()[1].call_id, "agent-9");
    assert.equal(f.results()[1].failure.code, "ERROR_CODE_BUSY");
    for (let i = 1; i <= 5; i++) stream.send(call("upload-" + i, "PutFile", { path: `/task-${i}/report.html` }));
    await waitFor(() => f.results().length > 2);
    assert.equal(f.results()[2].call_id, "upload-5");
    assert.equal(f.results()[2].failure.code, "ERROR_CODE_BUSY");
    for (const id of ["late-1", "late-2"]) stream.send(call(id, "PutUntouchedFile", { file: { path: "/" + id } }));
    await waitFor(() => f.results().length > 3);
    assert.equal(f.results()[3].call_id, "late-2");
    assert.equal(f.results()[3].failure.code, "ERROR_CODE_BUSY");
    held.resolve();
    await waitFor(() => f.results().length === 21);
    assert.ok(f.results().slice(4).every(r => r.code === "OK"));
  } finally {
    held.resolve();
    stop.abort();
    await monitoring;
  }
});

test("PutFile across tasks and rotation leaves StageAttachments and PrepareCWD available", { timeout: 15_000 }, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const first = Promise.withResolvers();
  const rest = Promise.withResolvers();
  const uploads = [];
  const run = f.mockNode(stop.signal, async ({ method, request }) => {
    if (method === "example.v1.Service/PutFile") return { error: "ERROR_CODE_UNSUPPORTED" };
    if (method === "dokod.workspace.v1.WorkspaceService/PutFile") {
      uploads.push(request.path);
      await (request.path.startsWith("/task-a/") ? first : rest).promise;
      if (request.path === "/task-a/2") throw new Error("upload failed");
    }
    return { reply: {} };
  });
  const result = id => f.results().find(r => r.call_id === id);
  try {
    let stream = await f.stream();
    const upload = path => stream.send(call(path, "PutFile", { path }));
    upload("/task-a/1");
    upload("/task-a/2");
    await waitFor(() => uploads.length === 2);
    const next = f.stream();
    stream.close("lifetime");
    stream = await next;
    upload("/task-b/1");
    upload("/task-b/2");
    upload("/task-c/1");
    stream.send(call("stage", "StageAttachments"));
    stream.send(call("cwd", "PrepareCWD"));
    stream.send({ ...call("other", ""), method: "example.v1.Service/PutFile" });
    await waitFor(() => f.results().length === 4);
    assert.equal(result("/task-c/1").failure.code, "ERROR_CODE_BUSY");
    assert.equal(result("stage").code, "OK");
    assert.equal(result("cwd").code, "OK");
    assert.equal(result("other").failure.code, "ERROR_CODE_UNSUPPORTED");

    first.resolve();
    await waitFor(() => f.results().length === 6);
    assert.equal(result("/task-a/1").code, "OK");
    assert.equal(result("/task-a/2").failure.code, "ERROR_CODE_INTERNAL");
    upload("/task-c/2");
    upload("/task-c/3");
    upload("/task-c/4");
    await waitFor(() => result("/task-c/4"));
    assert.equal(result("/task-c/4").failure.code, "ERROR_CODE_BUSY");
    assert.deepEqual(uploads, ["/task-a/1", "/task-a/2", "/task-b/1", "/task-b/2", "/task-c/2", "/task-c/3"]);
    rest.resolve();
    await waitFor(() => f.results().length === 11);
    for (const id of uploads.slice(2)) assert.equal(result(id).code, "OK", id);
  } finally {
    first.resolve();
    rest.resolve();
    stop.abort();
    await run;
  }
});

test("after close the node reads briefly on: a late end keeps the connection, a missing one holds up the rotation at most a second", { timeout: 10_000 }, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const monitoring = f.mockNode(stop.signal, async () => ({ reply: {} }));
  try {
    const first = await f.stream();
    let next = f.stream();
    // Through a proxy the end of the response can arrive apart from the close frame.
    first.send({ type: "close", reason: "lifetime" });
    await delay(50);
    first.end();
    const second = await next;
    await delay(50);
    assert.equal(first.socket.destroyed, false);

    next = f.stream();
    const closed = Date.now();
    second.send({ type: "close", reason: "lifetime" });
    await next;
    assert.ok(Date.now() - closed < 2000);
  } finally { stop.abort(); await monitoring; }
});

test("Mac requests share a connection per route, probes and a network change start fresh ones", { timeout: 10_000 }, async t => {
  const ports = [];
  let release;
  const server = createServer((req, res) => {
    ports.push(req.socket.remotePort);
    if (req.url === "/slow") { release = () => res.end("slow"); return; }
    res.end("ok");
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(() => { internal.closeIdleConnections(); server.closeAllConnections(); return new Promise(r => server.close(r)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  // The real resolver runs the PAC helper before every request. Answering at
  // once would race undici's check of a just-released connection.
  const send = internal.macFetch(() => delay(5, "DIRECT"));
  const get = async (path = "/", init = {}) => {
    const measure = new internal.PathMeasure();
    await (await measure.run(() => send(origin + path, init))).text();
    return measure.summary();
  };

  assert.equal((await get()).reused, false);
  assert.equal((await get()).reused, true);
  await (await send(origin, { method: "HEAD", signal: AbortSignal.timeout(5000) })).arrayBuffer();
  assert.equal(ports[1], ports[0]);
  assert.notEqual(ports[2], ports[0]);

  const slow = get("/slow");
  await waitFor(() => release);
  internal.closeIdleConnections();
  const after = await get();
  release();
  await slow;
  // The slow request kept its pooled connection until it finished.
  assert.equal(ports[3], ports[0]);
  assert.equal(after.reused, false);
  assert.ok(![ports[0], ports[2]].includes(ports[4]));
});

test("the node keeps its gateway and reconnects after rotation, transport loss and stream EOF", { timeout: 20_000 }, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const monitoring = f.monitor(stop.signal);
  try {
    (await f.stream()).close("lifetime");
    (await f.stream()).close("shutdown");
    const established = await f.stream();
    await waitFor(() => f.state().workspace);
    established.send(call("before-reset", "Describe"));
    await waitFor(() => f.results().some(result => result.call_id === "before-reset"));
    const reopened = f.stream();
    established.drop();
    const latest = await reopened;
    assert.equal(f.channels(), 4);
    const reconnected = f.stream();
    latest.end();
    (await reconnected).send(call("after-eof", "Describe"));
    await waitFor(() => f.results().some(result => result.call_id === "after-eof" && result.code === "OK"));
    assert.equal((await status(f)).channel, "connected");

  } finally { stop.abort(); await monitoring.catch(() => {}); }
});

test("the Computer channel retries a temporary refusal and stops when revoked", { timeout: 15_000 }, async t => {
  const f = await fixture(t);
  f.refuseChannel("UNIMPLEMENTED");
  const stop = new AbortController();
  const monitoring = f.monitor(stop.signal);
  try {
    const stream = await f.stream();
    await waitFor(() => f.state().channel === "connected");
    assert.equal(f.channels(), 2);
    f.refuseChannel("PERMISSION_DENIED");
    stream.close("revoked");
    await monitoring;
    assert.equal(f.state().channel, "unbound");
  } finally { stop.abort(); await monitoring; }
});

test("first start registers once and retries an incomplete reply with the same Owner", { timeout: 20_000 }, async t => {
  const f = await fixture(t, { registered: false });
  const d = await daemonService(t, f);
  const start = () => d.call("POST /components/computer/start", sessionOf(f));
  const status = () => d.call("GET /components/computer");
  delete f.registration.relayKeys;
  await assert.rejects(start(), { code: "UNAVAILABLE" });
  assert.equal((await status()).desired, "standby");
  assert.equal((await status()).registration.saved, false);
  assert.equal(f.requests.length, 1);
  const put = f.requests[0];
  assert.equal(put.method, "PUT");
  assert.equal(put.body.home, "alice");
  assert.ok(put.body.name);
  assert.equal(put.credential, undefined);
  const seed = await readFile(join(f.computer, "owner.key"));
  const privateKey = createPrivateKey({ format: "der", type: "pkcs8",
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]) });
  const owner = createPublicKey(privateKey).export({format:"jwk"}).x;
  assert.equal(put.path, "/v1/local-computers/owners/" + Buffer.from(owner, "base64url").toString("hex"));

  f.registration.relayKeys = f.configuration.relayKeys;
  assert.equal((await start()).channel, "connected");
  assert.ok((await stat(join(f.support, "alice", "dokod"))).isDirectory());
  assert.deepEqual(await readNode(f.computer), { ...computerEndpoint, configuration: f.configuration });
  for (const file of ["node.json", "owner.key"])
    assert.equal((await stat(join(f.computer, file))).mode & 0o777, 0o600);
  await d.call("POST /components/computer/stop");
  await start();
  assert.deepEqual(f.requests.filter(r => r.method === "PUT"), [put, put]);
  assert.equal(f.channels(), 2);
});

test("registration cannot direct folder creation outside the Mac account home", async t => {
  const f = await fixture(t, { registered: false });
  f.registration.defaultCwd = "alice/../other/dokod";
  const d = await daemonService(t, f);
  await assert.rejects(d.call("POST /components/computer/start", sessionOf(f)), { code: "FAILED_PRECONDITION" });
  assert.equal((await d.call("GET /components/computer")).registration.saved, false);
  assert.equal(f.channels(), 0);
  await assert.rejects(stat(join(f.support, "other")), {code:"ENOENT"});
});

test("malformed Computer enrollment fails before connecting without logging the credential", async t => {
  const f = await fixture(t);
  await writeFile(join(f.computer, "node.json"), '{"credential":"sensitive","path":}');
  const d = await daemonService(t, f, {workspaceBinary: agentFixture});
  await assert.rejects(d.call("POST /components/computer/start", sessionOf(f)), { code: "INTERNAL" });
  assert.equal(f.requests.length, 0);
  assert.doesNotMatch(await readFile(internal.logPath(f.root), "utf8"), /sensitive/);
});

test("an invalid Workspace Owner cannot take Computer offline", async t => {
  const f = await fixture(t);
  await writeFile(join(f.computer, "owner.key"), "invalid");
  const d = await daemonService(t, f);
  await d.call("POST /components/computer/start", sessionOf(f));
  await waitFor(async () => /Owner key/.test(await readFile(internal.logPath(f.root), "utf8")));
  const state = await d.call("GET /components/computer");
  assert.equal(state.channel, "connected");
  await waitFor(async () => (await d.call("GET /components/computer")).services.workspace);
  assert.equal(state.remoteExecutionAvailable, false);

  // The Workspace accepted the call. A missing tunnel is not a capacity refusal.
  f.streams.at(-1).send(call("preview", "ApplyPreviewPorts", { ports: [{ port: 5173, declarationId: "web" }] }));
  await waitFor(() => f.results().length === 1);
  assert.equal(f.results()[0].connect_code, "unavailable");
});

test("an HTTP preview and TCP proxy share the command tunnel and withdraw independently", async t => {
  const journal = join(dir, "ports.log");
  tunnelTestLog(t, journal);
  const f = await fixture(t);
  const stop = new AbortController();
  const run = f.monitor(stop.signal);
  t.after(async () => { stop.abort(); await run; });
  const stream = await f.stream();
  await waitFor(() => f.state().workspace && f.state().published);
  let id = 0;
  async function apply(method, ports) {
    stream.send(call(String(++id), method, {ports}));
    await waitFor(() => f.results().length === id);
    const result = f.results().at(-1);
    assert.equal(result.code, "OK");
    return result.reply;
  }
  const web = createServer((_, res) => res.end("preview through Go"));
  web.listen(0, "127.0.0.1");
  await once(web, "listening");
  t.after(() => web.close());
  const port = web.address().port;
  const ports = [{ port, declarationId: "web" }];
  await apply("ApplyPreviewPorts",ports);
  const events = async () => (await readFile(journal, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  const preview = (await events()).find(e => e.service === `preview-${port}`);
  const page = await fetch("http://" + preview.addresses[0] + "/");
  assert.equal(await page.text(), "preview through Go");
  const proxy = await apply("ApplyProxyPorts", [{ port, declarationId: "proxy" }]);
  assert.deepEqual(proxy.appliedDeclarationIds, ["proxy"]);
  await apply("ApplyPreviewPorts",[]);
  await apply("ApplyProxyPorts",[]);
  await waitFor(async () => (await events()).some(e=>e.event==="withdraw" && e.service==="proxy-"+port));
  const calls = await events();
  assert.equal(calls.filter(e => e.event === "start").length, 1);
  assert.equal(calls.filter(e => e.event === "remove").length, 1);
  assert.ok(!calls.some(e => e.event === "remove" && e.service === "local-computer"));
});

const grant = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJvd25lciJ9.c2lnbmF0dXJl";

test("the daemon log is owner-only, bounded and never keeps a cookie or grant", { skip: process.platform === "win32" }, async t => {
  const f = await fixture(t);
  const path = internal.logPath(f.root);
  const prior = process.umask(0o022);
  t.after(() => process.umask(prior));
  const log = internal.DaemonLog.open(f.root, "1.2.3");
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  log.write("gateway", `rejected Authorization: Bearer ${grant}\ncookie session_id=fixture-cookie; theme=dark`);
  log.error("daemon", new Error(`relay grant ${grant} expired`));
  const text = await readFile(path, "utf8");
  for (const secret of [grant, "fixture-cookie", "c2lnbmF0dXJl"]) assert.ok(!text.includes(secret), secret);
  assert.match(text, /gateway: rejected Authorization: Bearer \[redacted\]/);
  assert.match(text, /session_id=\[redacted\]; theme=dark/);
  assert.match(text, /daemon: unknown/);
  assert.equal(
    internal.redact('{"X-Dokod-Node-Credential":"super-secret-token"}'),
    '{"X-Dokod-Node-Credential":"[redacted]"}',
  );
  assert.equal(
    internal.redact("X-Dokod-Node-Credential: super-secret-token"),
    "X-Dokod-Node-Credential: [redacted]",
  );
  const previous = `${path}.1`;
  log.write("gateway", "incident marker");
  const line = "x".repeat(1500);
  for (let i = 0; i < internal.LOG_LIMIT / line.length; i++) log.write("gateway", line);
  assert.ok((await stat(path)).size <= internal.LOG_LIMIT);
  // A full log keeps the previous generation instead of discarding it.
  assert.match(await readFile(previous, "utf8"), /gateway: incident marker/);
  // The new one still says which version wrote it.
  assert.match((await readFile(path, "utf8")).split("\n")[0], /^\S+ daemon: continued 1\.2\.3 \(pid \d+\)$/);
  assert.ok((await stat(previous)).size <= internal.LOG_LIMIT);
  assert.equal((await stat(previous)).mode & 0o777, 0o600);
  // A restart rotates a log that grew past the cap.
  await writeFile(path, "y".repeat(internal.LOG_LIMIT + 1), { flag: "a" });
  internal.DaemonLog.open(f.root);
  assert.ok((await stat(path)).size <= internal.LOG_LIMIT);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.ok((await readFile(previous, "utf8")).endsWith("y"));
  assert.ok((await stat(previous)).size <= internal.LOG_LIMIT);
});

async function daemonService(t, f, { installed = true, install, agent, workspaceBinary } = {}) {
  // A Unix socket path must stay short.
  const socketDir = await mkdtemp("/tmp/dokod-control-");
  const socket = join(socketDir, "daemon.sock");
  const programs = await component(f, await fixtureGateway(f.root), fixtureTunnel, workspaceBinary);
  if (agent) programs.agent = agent;
  const components = { expected: programs.version, current: async () => installed ? programs : undefined,
    async prepareUpdate() { f.prepared = true; },
    async removeOlder() { f.cleaned = true; },
    ensure: async signal => {
      await install?.(signal);
      installed = true;
      return programs;
    } };
  tunnelTestLog(t, join(f.root, "owner.log"));
  const log = internal.DaemonLog.open(f.root);
  let exits = 0;
  const service = new internal.Computer({
    root: f.support, home: { root: f.support, directory: join(f.support, "alice") }, auth: f.config, components: async () => components,
    log, logFile: internal.logPath(f.root), version: "test", onIdle: () => { exits++; },
    hostAgents: (path, signal) => { f.agents.detections++; return f.agents.host(path, signal); },
  });
  const server = await internal.serveControl(socket, service, { version: "test", log });
  t.after(async () => { await server.close(); await service.close(); await rm(socketDir, { recursive: true, force: true }); });
  const call = (route, body) => internal.callDaemon(route, body, undefined, socket);
  async function workspaceReady() {
    await waitFor(async () => {const state = await call("GET /components/computer");return state.remoteExecutionAvailable && state.services.workspace;});
    return call("GET /components/computer");
  }
  return { service, socket, exits: () => exits, call, workspaceReady };
}

const sessionOf = f => ({ dokodOrigin: f.config.dokodOrigin, accountId: "owner" });

test("preparing and cleaning installed Computer files requires no login or running service", async t => {
  const f = await fixture(t);
  const d = await daemonService(t, f);
  await rm(join(f.config.stateDir, "auth.json"));
  await d.service.prepareUpdate(t.signal);
  await d.service.removeOlder();
  assert.ok(f.prepared && f.cleaned);
  assert.equal(d.service.running, false);
  assert.equal(f.requests.length, 0);
});

for (const stop of [false, true]) {
  test("detached first install " + (stop ? "is interrupted by explicit stop" : "continues after Desktop quits"), { timeout: 10_000 }, async t => {
    const f = await fixture(t);
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const d = await daemonService(t, f, { installed: false, async install(signal) {
      started.resolve(signal);
      await Promise.race([release.promise, once(signal, "abort")]);
      signal.throwIfAborted();
    } });
    const desktop = new AbortController();
    const result = assert.rejects(internal.callDaemon("POST /components/computer/start", sessionOf(f), desktop.signal, d.socket),
      { name: "AbortError" });
    const signal = await started.promise;
    desktop.abort();
    await result;
    assert.equal((await d.call("GET /status")).busy, true);
    assert.ok(!signal.aborted);
    if (stop) {
      await d.call("POST /components/computer/stop");
      assert.ok(signal.aborted);
      assert.equal(f.requests.length, 0);
    } else {
      release.resolve();
      await waitFor(async () => !(await d.call("GET /status")).busy);
    }
    assert.equal(await internal.enabled(f.computer), !stop);
  });
}

test("exit aborts a pending installation, drains queued writes and keeps status readable", { timeout: 10_000 }, async t => {
  const f = await fixture(t);
  const cleanup = Promise.withResolvers();
  const started = Promise.withResolvers();
  let installs = 0;
  const d = await daemonService(t, f, { installed: false, async install(signal) {
    installs++;
    started.resolve(signal);
    await cleanup.promise;
    signal.throwIfAborted();
  } });
  const start = () => assert.rejects(d.call("POST /components/computer/start", sessionOf(f)), { code: "UNAVAILABLE" });
  const first = start();
  const signal = await started.promise;
  const queued = start();
  await d.call("GET /components/computer");
  const exiting = d.call("POST /exit");
  try {
    await waitFor(() => signal.aborted);
    assert.deepEqual(await d.call("GET /status"), { version: "test", exiting: true });
    assert.equal(d.exits(), 0);
  } finally { cleanup.resolve(); }
  await Promise.all([first, queued, exiting]);
  assert.equal(installs, 1);
  assert.equal(d.exits(), 1);
  assert.equal(await internal.enabled(f.computer), false);
  assert.equal(f.requests.length, 0);
});

test("automatic restore returns during installation and manual start shares the run", { timeout: 10_000 }, async t => {
  const f = await fixture(t);
  const proceed = Promise.withResolvers();
  let installs = 0;
  const d = await daemonService(t, f, { async install() { installs++; await proceed.promise; } });
  await internal.setEnabled(f.computer, true);
  await d.call("POST /resume");
  await waitFor(() => installs === 1);
  const start = d.call("POST /components/computer/start", sessionOf(f));
  assert.equal((await d.call("GET /components/computer")).channel, "starting");
  proceed.resolve();
  assert.equal((await start).channel, "connected");
  assert.equal(installs, 1);
  assert.equal(f.channels(), 1);
});

test("stop interrupts a background installation and clears only the preference", { timeout: 10_000 }, async t => {
  const f = await fixture(t);
  const started = Promise.withResolvers();
  const d = await daemonService(t, f, { async install(signal) {
    started.resolve(signal);
    await once(signal, "abort");
    signal.throwIfAborted();
  } });
  await internal.setEnabled(f.computer, true);
  await d.call("POST /resume");
  const signal = await started.promise;
  const state = await d.call("POST /components/computer/stop");
  assert.ok(signal.aborted);
  assert.equal(state.desired, "standby");
  assert.ok(state.registration.saved);
  assert.equal(f.requests.length, 0);
});

test("switching accounts during first install prevents enrollment and leaves the switch off", {timeout: 10_000}, async t => {
  const f = await fixture(t, {registered: false});
  const started = Promise.withResolvers();
  const d = await daemonService(t, f, { installed: false, async install(signal) {
    started.resolve();
    await once(signal, "abort");
    signal.throwIfAborted();
  } });
  const start = assert.rejects(d.call("POST /components/computer/start", sessionOf(f)), {code: "UNAUTHENTICATED"});
  await started.promise;
  await f.login("another-owner");
  await start;
  assert.equal(f.requests.length, 0);
  assert.equal(await internal.enabled(f.computer), false);
  assert.equal(d.service.running, false);
});

test("unreadable login keeps status available without disclosing a registration", async t => {
  const f = await fixture(t);
  const d = await daemonService(t, f);
  await writeFile(join(f.config.stateDir, "auth.json"), "{");
  const state = await d.call("GET /components/computer");
  assert.equal(state.channel, "sign-in-required");
  assert.equal(state.registration.saved, false);
  assert.equal(f.requests.length, 0);
});

test("DokodDaemon stays on standby and refuses steps out of order", async t => {
  const f = await fixture(t);
  const d = await daemonService(t, f, { installed: false });
  await rm(join(f.config.stateDir, "auth.json"));
  assert.deepEqual(await d.call("GET /status"), { version: "test", exiting: false });
  const initial = await d.call("GET /components/computer");
  assert.equal((await stat(d.socket)).mode & 0o777, 0o600);
  assert.deepEqual(initial, { component: { installed: false, expected: "1.0.0" },
    registration: { saved: false }, desired: "standby", channel: "stopped", gateway:false, services: {workspace: false, agent: false}, remoteExecutionAvailable: false,
    log: internal.logPath(f.root) });
  const refused = (code, pattern) => error => error.code === code && pattern.test(error.message);
  await assert.rejects(d.call("POST /components/computer/start", sessionOf(f)), refused("UNAUTHENTICATED", /Sign in to dokod/));
  assert.equal((await d.call("GET /components/computer")).component.installed, false);
  await assert.rejects(d.call("POST /status"), refused("NOT_FOUND", /Unknown route/));
  assert.equal(f.requests.length, 0);
});

async function freshWorkspace(t, installed = true) {
  const f = await fixture(t);
  return { f, d: await daemonService(t, f, { installed }) };
}

test("Computer uses a saved registration, stop and upgrade preserve the installation and registration", { skip: !mac, timeout: 30_000 }, async t => {
  const { f, d } = await freshWorkspace(t, false);
  const start = () => d.call("POST /components/computer/start", sessionOf(f));
  const started = await start();
  await d.workspaceReady();
  assert.equal((await readNode(f.computer)).configuration.computerId, "ws-private");
  assert.equal(started.channel, "connected");
  assert.equal((await start()).channel, "connected");
  await d.workspaceReady();
  assert.equal(f.channels(), 1);
  const stopped = await d.call("POST /components/computer/stop");
  assert.deepEqual([stopped.desired, stopped.channel, stopped.services.workspace], ["standby", "stopped", false]);
  assert.ok(stopped.component.installed && stopped.registration.saved);
  assert.ok(!(await readdir(f.computer)).some(name => name.startsWith("gateway-")));
  await d.service.resume();
  assert.equal((await d.call("GET /components/computer")).desired, "standby");
  assert.equal(d.service.running, false);
  assert.equal((await start()).channel, "connected");
  await d.workspaceReady();
  assert.ok(!f.requests.some(r=>r.method==="PUT"));
  assert.equal(f.channels(), 2);
  await d.call("POST /exit");
  const offline = await d.call("GET /components/computer");
  assert.ok(offline.registration.saved);
  assert.equal(offline.desired, "online");
  assert.equal(offline.channel, "stopped");
  assert.equal(d.exits(), 2);
  assert.ok(!f.requests.some(r => r.method === "DELETE"));
  await d.service.resume();
  await waitFor(async () => (await d.call("GET /components/computer")).remoteExecutionAvailable);
  assert.ok(!f.requests.some(r=>r.method==="PUT"));
});

test("a daemon restart resumes an enabled Mac and revocation returns it to standby", { skip: !mac, timeout: 30_000 }, async t => {
  const f = await fixture(t);
  const before = await daemonService(t, f);
  await before.call("POST /components/computer/start", sessionOf(f));
  await before.service.close();
  const other = await daemonService(t, f);
  await other.service.resume();
  const stream = await f.stream();
  await waitFor(async () => (await other.call("GET /components/computer")).channel === "connected");
  f.refuseChannel("PERMISSION_DENIED");
  stream.close("revoked");
  await waitFor(async () => (await other.call("GET /components/computer")).desired === "standby");
  const ended = await other.call("GET /components/computer");
  assert.equal(ended.channel, "unbound");
  assert.equal(ended.registration.saved, false);
  assert.equal(ended.remoteExecutionAvailable, false);
  assert.equal(await internal.enabled(f.computer), false);
});

test("a login during gateway shutdown restores the enabled workspace after the old run ends", { skip: !mac, timeout: 30_000 }, async t => {
  const { f, d } = await freshWorkspace(t);
  // Gateway cleanup can continue after the shared session has disappeared.
  const closing = join(f.root, "closing");
  await appendFile(join(f.root, "fixture-gateway.mjs"), `
process.once("SIGTERM", () => {
  writeFileSync(${JSON.stringify(closing)}, "closing");
  setTimeout(() => process.exit(0), 500);
});
`);
  const request = sessionOf(f);
  await d.call("POST /components/computer/start", request);
  await d.workspaceReady();
  await rm(join(f.config.stateDir, "auth.json"));
  await waitFor(() => stat(closing).catch(() => false));
  await f.login("owner");
  await d.call("POST /resume");
  await waitFor(async () => (await d.call("GET /components/computer")).remoteExecutionAvailable);
  assert.equal(f.channels(), 2);
  assert.equal(d.exits(), 0);
});

test("accounts share installation but resume only their own registration and choice", { skip: !mac, timeout: 30_000 }, async t => {
  const { f, d } = await freshWorkspace(t);
  const a = sessionOf(f);
  const b = { ...a, accountId: "another-owner" };
  const start = account => d.call("POST /components/computer/start", account);
  assert.equal((await start(a)).channel, "connected");
  await d.workspaceReady();
  const original = await readNode(f.computer);
  await rm(join(f.config.stateDir, "auth.json"));
  await waitFor(() => !d.service.running);
  await f.login(b.accountId);
  await d.service.resume();
  const inactive = await d.call("GET /components/computer");
  assert.ok(inactive.component.installed && !inactive.registration.saved && !inactive.remoteExecutionAvailable);
  await assert.rejects(start(a), { code: "UNAUTHENTICATED" });
  f.snapshot.computerId = f.registration.computerId = "ws-second";
  f.snapshot.signingDocument = f.registration.signingDocument = { ...f.configuration.signingDocument, authority_id: "ws-second" };
  const second = internal.computerDirectory(f.support, b);
  assert.equal((await start(b)).channel, "connected");
  await d.workspaceReady();
  const other = (await readNode(second)).configuration;
  assert.notEqual(other.computerId, original.configuration.computerId);
  assert.notDeepEqual(await readFile(join(second,"owner.key")), await readFile(join(f.computer,"owner.key")));
  await d.call("POST /components/computer/stop");
  await rm(join(f.config.stateDir, "auth.json"));
  Object.assign(f.snapshot, f.configuration);
  await f.login(a.accountId);
  await d.service.resume();
  await waitFor(async () => (await d.call("GET /components/computer")).remoteExecutionAvailable);
  assert.deepEqual(await readNode(f.computer), original);
  await rm(join(f.config.stateDir, "auth.json"));
  await waitFor(() => !d.service.running);
  await f.login(b.accountId);
  await d.service.resume();
  const stopped = await d.call("GET /components/computer");
  assert.ok(stopped.registration.saved && !stopped.remoteExecutionAvailable);
  assert.equal(other.computerId, "ws-second");
  assert.equal(stopped.desired, "standby");
  assert.ok(!f.requests.some(r => r.method === "DELETE"));
});

test("Full Disk Access denial allows registration, ordinary RPCs and restore", {timeout: 15000}, async t => {
  const { f, d, rpc, status } = await computerFixture(t, { registered: false });
  await writeFile(join(f.root, "dokod-access.answer"), "denied\n");
  const state = await d.call("POST /components/computer/start", { ...sessionOf(f), automatic: true });
  assert.equal(state.channel, "connected");
  await waitFor(async () => (await status()).services.workspace);
  assert.equal((await rpc("workspace")).code, "OK");
  await d.service.close();
  await d.service.resume();
  await waitFor(async () => (await status()).services.workspace);
  assert.equal((await status()).registration.saved, true);
  assert.equal(f.requests.filter(r => r.method === "PUT").length, 1);
});

test("automatic enrollment never replaces a deleted computer, including on relaunch", async t => {
  const { f, launch: auto, prewarms, start } = await recoveryFixture(t, { unsettled: false });
  await internal.setEnabled(f.computer, true);
  f.refuseChannel("COMPUTER_DELETED");
  await assert.rejects(auto(), {code: "FAILED_PRECONDITION"});
  await assert.rejects(auto(), {code: "FAILED_PRECONDITION"});
  assert.equal(await prewarms(), 0);
  assert.equal(f.requests.filter(r => r.method === "PUT").length, 0);
  assert.equal((await start()).channel, "connected");
});

test("startup failures retain signature rejection without program or installation paths", async t => {
  const root = await mkdtemp(join(dir, "private-install-"));
  const log = internal.DaemonLog.open(root);
  await assert.rejects(internal.verifySignatures(root, t.signal), error => {
    assert.equal(error.code, "FAILED_PRECONDITION");
    assert.equal(error.message, "The local component program is not signed by dokod");
    log.error("resume", error);
    return true;
  });
  const text = await readFile(internal.logPath(root), "utf8");
  assert.match(text, /resume: The local component program is not signed by dokod\n$/);
  assert.doesNotMatch(text, /private-install|dokod Computer\.app|codesign/);
});

test("startup failures keep safe categories but reject arbitrary error details", async () => {
  const root = await mkdtemp(join(dir, "startup-"));
  const log = internal.DaemonLog.open(root);
  const archive = join(root, "sensitive.zip");
  await writeFile(archive, "invalid");
  const packages = new internal.ComputerComponents(root, { version: "1.0.0", sha256: "0".repeat(64) }, archive);
  await assert.rejects(packages.ensure(AbortSignal.timeout(5000)), error => {
    log.error("install", error);
    return error.code === "INVALID_ARGUMENT";
  });
  log.error("image", new internal.ControlError("FAILED_PRECONDITION", "Could not prepare the Computer image"));
  log.error("directory", new Error("Expected an owner-private directory (0700) at /Users/sensitive"));
  log.error("unsafe", new internal.ControlError("FAILED_PRECONDITION", "The local component program is not signed by dokod\n/Users/private"));
  log.error("unsafe", new Error("Could not prepare the Computer image secret"));
  const text = await readFile(internal.logPath(root), "utf8");
  assert.match(text, /install: The local component archive does not match the version dokod.app pins/);
  assert.match(text, /image: Could not prepare the Computer image/);
  assert.match(text, /directory: Expected an owner-private directory \(0700\)\n/);
  assert.equal(text.match(/unsafe: unknown/g)?.length, 2);
  assert.doesNotMatch(text, /sensitive|Users|secret/);
});

test("the Computer component installs only the pinned archive whose programs dokod signed", { skip: process.platform !== "darwin" }, async () => {
  const work = await mkdtemp(join(dir, "component-"));
  const payload = join(work, "payload");
  await mkdir(join(payload, "desktop"), { recursive: true });
  await writeFile(join(payload, "dokod-workspace-service"), "service");
  await writeFile(join(payload, "tunnel-native"), "tunnel");
  const zip = join(work, "component.zip");
  await exec("/usr/bin/tar", ["-cJf", zip, "-C", payload, "."]);
  const sha256 = createHash("sha256").update(await readFile(zip)).digest("hex");
  const root = join(work, "support");
  await mkdir(root, { mode: 0o700 });
  const release = { version: "1.2.3", url: "https://dokod.invalid/component.zip", sha256 };
  const signal = new AbortController().signal;
  const unsigned = new internal.ComputerComponents(root, release, zip, async () => { throw new internal.ControlError("FAILED_PRECONDITION", "not signed by dokod"); });
  await assert.rejects(unsigned.ensure(signal), /not signed by dokod/);
  assert.equal(await unsigned.current(), undefined);
  const other = new internal.ComputerComponents(root, { ...release, sha256: "0".repeat(64) }, zip, async () => {});
  await assert.rejects(other.ensure(signal), /does not match the version dokod.app pins/);
  await mkdir(join(root, "components", "computer", "1.2.2"), { recursive: true });
  const verified = [];
  const components = new internal.ComputerComponents(root, release, zip, async directory => {
    verified.push(await readFile(join(directory, "tunnel-native"), "utf8"));
  });
  const old = new internal.ComputerComponents(root, { ...release, version: "1.2.2" }, zip);
  await assert.rejects(other.prepareUpdate(signal), /does not match/);
  await assert.rejects(unsigned.prepareUpdate(signal), /not signed by dokod/);
  assert.equal((await old.current()).version, "1.2.2");
  await components.prepareUpdate(signal);
  await old.removeOlder();
  // An installed release is not unpacked again.
  await components.prepareUpdate(signal);
  assert.equal((await old.current()).version, "1.2.2");
  const installed = await components.current();
  assert.deepEqual(verified, ["tunnel"]);
  assert.equal(installed.workspace, join(root, "components", "computer", "1.2.3", "dokod Computer.app", "Contents", "MacOS", "dokod-workspace-service"));
  assert.deepEqual((await readdir(join(root, "components", "computer"))).sort(), ["1.2.2", "1.2.3"]);
  const images = join(root, "components", "agent-vm");
  const makeImage = async (letter, ...versions) => {
    const name = "sha-" + letter.repeat(40);
    await mkdir(join(images, name), { recursive: true });
    for (const version of versions) await writeFile(join(images, name, ".computer-" + version), "");
    return name;
  };
  await makeImage("a", "1.2.2");
  const retained = [await makeImage("b", "1.2.2", "1.2.4"), await makeImage("c", "1.2.3"), await makeImage("d")];
  await mkdir(join(images, ".download-pending"));
  await components.removeOlder();
  assert.deepEqual((await readdir(images)).sort(), [".download-pending", ...retained]);
  assert.deepEqual(await readdir(join(root, "components", "computer")), ["1.2.3"]);
  // The real check requires dokod's Team and each program's identifier.
  await assert.rejects(internal.verifySignatures(join(root, "components", "computer", "1.2.3")), /not signed by dokod/);
});

test("prepare leaves a fresh Mac alone, keeps the old release after a failure and reuses the installed one", { skip: !mac }, async t => {
  const root = await mkdtemp(join(dir, "update-"));
  const payload = join(root, "payload");
  await mkdir(payload);
  await writeFile(join(payload, "program"), "v2");
  const archive = join(root, "computer.tar.xz");
  await exec("/usr/bin/tar", ["-cJf", archive, "-C", payload, "."]);
  const bytes = await readFile(archive);
  await rm(archive);
  const release = { version: "0.0.10", sha256: createHash("sha256").update(bytes).digest("hex") };
  const packages = new internal.ComputerComponents(root, release, archive, async directory => {
    assert.equal(await readFile(join(directory, "program"), "utf8"), "v2");
  });
  // A fresh Mac never reads the archive, so a missing one goes unnoticed.
  await packages.prepareUpdate(t.signal);
  const versions = join(root, "components", "computer");
  await mkdir(join(versions, "0.0.9"), { recursive: true });
  await assert.rejects(packages.prepareUpdate(t.signal), { code: "ENOENT" });
  assert.deepEqual(await readdir(versions), ["0.0.9"]);
  await writeFile(archive, bytes);
  await assert.rejects(packages.ensure(AbortSignal.abort()), { name: "AbortError" });
  assert.deepEqual(await readdir(versions), ["0.0.9"]);
  await packages.prepareUpdate(t.signal);
  await rm(archive);
  await packages.ensure(t.signal);
  assert.equal((await packages.current()).version, "0.0.10");
  await packages.removeOlder();
  assert.deepEqual(await readdir(versions), ["0.0.10"]);
});

test("dokod.app installs from the archive and image next to its manifest without a request", { skip: !mac }, async t => {
  const root = await mkdtemp(join(dir, "bundled-"));
  const resources = join(root, "Resources");
  const payload = join(root, "payload");
  await mkdir(resources);
  await mkdir(payload);
  await writeFile(join(payload, "program"), "preview");
  const archive = join(resources, "computer.tar.xz");
  await exec("/usr/bin/tar", ["-cJf", archive, "-C", payload, "."]);
  const version = "0.0.2-preview.2.1";
  const manifest = join(resources, "components.json");
  await writeFile(manifest, JSON.stringify({ computer: { version, url: "https://dokod.invalid/computer.tar.xz",
    sha256: createHash("sha256").update(await readFile(archive)).digest("hex") } }));
  const versions = join(root, "components", "computer");
  await mkdir(join(versions, "0.0.1"), { recursive: true });
  const request = t.mock.method(globalThis, "fetch", async () => assert.fail("unexpected request"));
  const packages = await internal.ComputerComponents.forApp(root, manifest);
  await assert.rejects(packages.ensure(t.signal), /not signed by dokod/);
  assert.equal(await packages.current(), undefined);
  assert.deepEqual(await readdir(versions), ["0.0.1"]);
  // The host reads the image from the app as well.
  const macOS = join(versions, version, "dokod Computer.app", "Contents", "MacOS");
  await mkdir(macOS, { recursive: true });
  await writeFile(join(macOS, "dokod-agent-host"),
    `#!/bin/sh\ntest "$4" = --source && test "$5" = "${join(resources, "agent-vm")}"\n`, { mode: 0o700 });
  assert.equal((await packages.ensure(t.signal)).version, version);
  assert.equal(request.mock.calls.length, 0);
});

test("readGitSummary keeps default base after pushing a feature branch with upstream tracking", async t => {
  const ws = await realpath(await mkdtemp(join(dir, "git-summary-ws-")));
  const bare = join(await mkdtemp(join(dir, "git-summary-origin-")), "origin.git");
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: "Tester",
    GIT_AUTHOR_EMAIL: "tester@example.com",
    GIT_COMMITTER_NAME: "Tester",
    GIT_COMMITTER_EMAIL: "tester@example.com",
    GIT_TERMINAL_PROMPT: "0",
  };
  const runGit = (cwd, ...args) => exec("git", args, { cwd, env: gitEnv });

  await runGit(dir, "init", "--bare", "-b", "main", bare);
  const repo = join(ws, "cloud");
  await runGit(ws, "clone", bare, repo);
  await runGit(repo, "checkout", "-b", "main");
  await writeFile(join(repo, "app.ts"), "export const a = 1;\n");
  await runGit(repo, "add", ".");
  await runGit(repo, "commit", "-m", "init");
  await runGit(repo, "push", "-u", "origin", "main");
  await runGit(repo, "remote", "set-head", "origin", "main");

  await runGit(repo, "checkout", "-b", "develop");
  await writeFile(join(repo, "dev.txt"), "base\n");
  await runGit(repo, "add", ".");
  await runGit(repo, "commit", "-m", "develop base");
  await runGit(repo, "push", "-u", "origin", "develop");

  // Feature branch pushed with `-u`: @{u} points at origin/dokod/fix-demo,
  // but summary must keep diffing against origin/main.
  await runGit(repo, "checkout", "-b", "dokod/fix-demo", "origin/main");
  await writeFile(join(repo, "app.ts"), "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n");
  await runGit(repo, "add", "app.ts");
  await runGit(repo, "commit", "-m", "implement fix");
  await runGit(repo, "push", "-u", "origin", "dokod/fix-demo");

  const rpc = await files(t, ws);
  const pushed = await rpc("ReadGitSummary", { dir: "cloud" });
  assert.equal(pushed.status, "ok");
  assert.equal(pushed.branch, "dokod/fix-demo");
  assert.equal(pushed.baseRef, "origin/main");
  assert.equal(pushed.branchFiles, 1);
  assert.equal(pushed.branchAdditions, 2);
  assert.equal(pushed.branchDeletions ?? 0, 0);
  assert.equal(pushed.workingTreeFiles ?? 0, 0);

  // Distinct-name upstream (origin/develop) remains preferred before push.
  await runGit(repo, "checkout", "-b", "feat/on-develop", "--track", "origin/develop");
  await writeFile(join(repo, "dev.txt"), "base\nextra\n");
  await runGit(repo, "add", "dev.txt");
  await runGit(repo, "commit", "-m", "update dev");

  const onDevelop = await rpc("ReadGitSummary", { dir: "cloud" });
  assert.equal(onDevelop.status, "ok");
  assert.equal(onDevelop.baseRef, "origin/develop");
  assert.equal(onDevelop.branchFiles, 1);
  assert.equal(onDevelop.branchAdditions, 1);
  assert.equal(onDevelop.branchDeletions ?? 0, 0);
});

test("readGitSummary reports the origin without credentials and empty without one", async t => {
  const ws = await realpath(await mkdtemp(join(dir, "git-summary-origin-ws-")));
  const runGit = (cwd, ...args) => exec("git", args, { cwd });
  for (const name of ["cloned", "plain"]) {
    await mkdir(join(ws, name, "sub"), { recursive: true });
    await runGit(join(ws, name), "init", "-b", "main");
  }
  await runGit(join(ws, "cloned"), "remote", "add", "origin", "https://x-access-token:ghs_secret@github.com/dokod-ai/example-repo.git?ref=1");

  const rpc = await files(t, ws);
  const cloned = await rpc("ReadGitSummary", { dir: "cloned/sub" });
  assert.equal(cloned.status, "ok");
  assert.equal(cloned.repoRoot, "cloned");
  assert.equal(cloned.originUrl, "https://github.com/dokod-ai/example-repo.git");

  const plain = await rpc("ReadGitSummary", { dir: "plain" });
  assert.equal(plain.status, "ok");
  assert.equal(plain.originUrl, "");
});

test("the packaged service runs its own files command end-to-end on /Users layout", { timeout: 60_000 }, async t => {

  const root = await realpath(await mkdtemp(join(dir, "real-service-")));
  const repo = join(root, "alice", "dokod", "cloud");
  await mkdir(join(repo, "src"), { recursive: true });
  const git = (...args) => exec("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: repo });
  await git("init", "-q", "-b", "main");
  await writeFile(join(repo, "src", "app.ts"), "v1\n");
  await git("add", "src");
  await git("commit", "-qm", "init");
  await git("update-ref", "refs/remotes/origin/main", "HEAD");


  const rpc = await files(t, root);
  const resolved = await rpc("ResolveDirectory", { path: "alice/dokod/cloud/src" });
  assert.deepEqual(resolved, { status: "ok", cwd: "alice/dokod/cloud/src", isGit: true, repoRoot: "alice/dokod/cloud" });

  const prepared = await rpc("PrepareCWD", {
    mode: "prepare", defaultCwd: "alice/dokod", requestedCwd: "alice/dokod/cloud/src",
    createWorktree: true, idempotencyKey: "e2e-mac-1", nameHint: "fix-ui",
  });
  assert.equal(prepared.status, "ok");
  assert.equal(prepared.created, true);
  assert.equal(prepared.baseCwd, "alice/dokod/cloud");
  assert.ok(prepared.worktreeRoot?.startsWith("alice/dokod/worktree/cloud/fix-ui-"));
  assert.equal(prepared.effectiveCwd, `${prepared.worktreeRoot}/src`);

  // Dirty edit + age past grace -> reclaim snapshots and removes worktree.
  await writeFile(join(root, prepared.worktreeRoot, "src", "app.ts"), "v2-dirty\n");
  const wtAbs = join(root, prepared.worktreeRoot);
  const gitDirRaw = (await exec("git", ["rev-parse", "--git-dir"], { cwd: wtAbs })).stdout.trim();
  const gitDir = gitDirRaw.startsWith("/") ? gitDirRaw : join(wtAbs, gitDirRaw);
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  await utimes(wtAbs, old, old);
  await utimes(join(wtAbs, ".git"), old, old);
  await utimes(join(gitDir, "dokod-active"), old, old).catch(() => {});

  const reclaimed = await rpc("ReclaimWorktrees", { managedBase: "alice/dokod/worktree", graceSeconds: 600 });
  assert.equal(reclaimed.status, "ok");
  assert.deepEqual(reclaimed.reclaimedWorktreeRoots, [prepared.worktreeRoot]);

  // M1 ensure: does not rebuild; returns worktree_missing + BaseCWD fallback + saved snapshot ref.
  const ensured = await rpc("PrepareCWD", {
    mode: "ensure", worktreeRoot: prepared.worktreeRoot, baseCwd: "alice/dokod/cloud", subpath: "src",
  });
  assert.equal(ensured.status, "worktree_missing");
  assert.equal(ensured.effectiveCwd, "alice/dokod/cloud");
  assert.equal(ensured.branch, prepared.branch);
  assert.ok(ensured.reclaimedRef?.startsWith("refs/dokod/reclaimed/"));
  assert.equal(ensured.hasUncommittedSnapshot, true);

  // Forced removeWorktree clears the reclaimed snapshot ref.
  const removed = await rpc("RemoveWorktree", { worktreeRoot: prepared.worktreeRoot, onlyIfCleanAndPushed: false, baseCwd: "alice/dokod/cloud" });
  assert.equal(removed.status, "ok");
  assert.equal(removed.skipped, true);
  assert.equal(removed.skipReason, "not_found");
  await assert.rejects(git("show-ref", "--verify", "--quiet", ensured.reclaimedRef));

  // Publish a regular file, including a symbolic link to it.
  const payload = Buffer.from("hello from local mac");
  await writeFile(join(root, "alice", "report.txt"), payload);
  await symlink(join(root, "alice", "report.txt"), join(root, "alice", "report-link.txt"));
  let uploadedBody;
  const uploadServer = createServer((req, res) => {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => {
      uploadedBody = Buffer.concat(chunks);
      res.writeHead(200, { etag: `"${createHash("md5").update(uploadedBody).digest("hex")}"` }).end();
    });
  });
  await new Promise(r => uploadServer.listen(0, "127.0.0.1", r));
  t.after(() => new Promise(r => uploadServer.close(r)));
  const uploadUrl = `http://127.0.0.1:${uploadServer.address().port}/put`;

  const parsed = ({
    path: join(root,"alice/report.txt"),
    deadline_unix: String(Math.floor(Date.now() / 1000) + 300),
    with_screenshot: true,
    ticket: { max_bytes: "1024", single: { url: uploadUrl } },
  });
  assert.ok(parsed);
  const putOk = await rpc("PutFile", parsed);
  assert.equal(putOk.status, "ok");
  assert.equal(Number(putOk.sizeBytes), payload.length);
  assert.equal(putOk.sha256, createHash("sha256").update(payload).digest("hex"));
  assert.deepEqual(uploadedBody, payload);

  uploadedBody = undefined;
  const same = ({ ...parsed, skipIfSha256: putOk.sha256 });
  const skipped = await rpc("PutFile", same);
  assert.equal(skipped.status, "skipped");
  assert.equal(Number(skipped.sizeBytes), payload.length);
  assert.equal(skipped.sha256, putOk.sha256);
  assert.equal(uploadedBody, undefined);
  const changed = Buffer.from("changed on Mac");
  await writeFile(join(root, "alice", "report.txt"), changed);
  const updated = await rpc("PutFile", same);
  assert.equal(updated.status, "ok");
  assert.deepEqual(uploadedBody, changed);

  const putLink = await rpc("PutFile", { path: join(root,"alice/report-link.txt"), ticket: { maxBytes: 1024, single: { url: uploadUrl } } });
  assert.equal(putLink.status, "ok");
  assert.deepEqual(uploadedBody,changed);

  const putOutside = await rpc("PutFile", { path: "relative/file", ticket: { maxBytes: 1024, single: { url: uploadUrl } } });
  assert.equal(putOutside.status, "failed");
  assert.equal(putOutside.errorCode, "invalid_path");
});

for (const change of ["logout", "switch"]) {
  test("online daemon drops the channel on shared " + change + " without a control call", { skip: !mac, timeout: 30_000 }, async t => {
    const { f, d } = await freshWorkspace(t);
    await d.call("POST /components/computer/start", sessionOf(f));
    await d.workspaceReady();
    if (change === "logout") await rm(join(f.config.stateDir, "auth.json"));
    else await f.login("another-owner");
    await waitFor(() => d.exits() === 1);
    const status = await d.call("GET /components/computer");
    assert.equal(status.remoteExecutionAvailable, false);
    assert.equal(status.channel, "sign-in-required");
    assert.equal(f.channels(), 1);
    assert.equal(f.requests.some(r => r.method === "DELETE"), false);
    await f.login("owner");
    assert.equal((await d.call("GET /components/computer")).desired, "online");
  });
}

test("an unreachable relay keeps the real native Owner offline but Computer connected", {
  skip: !process.env.DOKOD_TUNNEL_NATIVE_TEST_BINARY, timeout: 35_000,
}, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const run = f.monitor(stop.signal, "test", process.env.DOKOD_TUNNEL_NATIVE_TEST_BINARY);
  try {
    await f.stream();
    await waitFor(async () => /relay is temporarily unavailable/.test(await readFile(internal.logPath(f.root), "utf8")), 30_000);
    assert.equal(f.state().channel, "connected");
    assert.equal(f.state().workspace, true);
    assert.equal((await readNode(f.computer)).configuration.computerId, f.configuration.computerId);
  } finally { stop.abort(); await run; }
});

test("the node bounds silent reads even when the snapshot spans chunks", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let input;
  const body = new ReadableStream({
    start(controller) {
      input = controller;
      controller.enqueue(new TextEncoder().encode('{"type":"snap'));
      controller.enqueue(new TextEncoder().encode('shot","configuration":{}}\n'));
    },

  });
  t.mock.method(globalThis, "fetch", async (_url, {signal}) => {
    const response = new Response(body, { headers: {"content-type":"application/x-ndjson"} });
    signal.addEventListener("abort", () => input.error(signal.reason));
    return response;
  });
  const transport = internal.nodeTransport({dokodOrigin:"https://dokod.test",sessionId:"fixture"}, "test");
  const channel = transport.channel({ path: "/node", credential: "node" });
  const frames = await channel.open(t.signal);
  assert.equal((await frames.next()).value.type, "snapshot");
  const timedOut = assert.rejects(frames.next(), {code:"UNAVAILABLE"});
  t.mock.timers.tick(22_001);
  await timedOut;
  assert.equal((await frames.next()).done, true);
});

// A registered Computer node independent of either child. Use the real HTTP
// channel against the loopback fixture without assuming a new Server API.
async function computerFixture(t, { goWorkspace = false, registered = true } = {}) {
  const f = await fixture(t, { registered });
  async function binary(name) {
    const folder = join(f.computer, name);
    await mkdir(folder, {recursive:true, mode:0o700});
    const file = join(folder, "service.mjs");
    await copyFile("tests/fixtures/computer-service.mjs", file);
    await chmod(file, 0o700);
    return file;
  }
  const d = await daemonService(t, f, {agent: await binary("agent"),workspaceBinary:goWorkspace?undefined:await binary("workspace")});
  const status = () => d.call("GET /components/computer");
  const start = () => d.call("POST /components/computer/start", sessionOf(f));
  let seq = 0;
  async function rpc(name, request = {}) {
    const id = String(++seq);
    const method = name === "agent" ? "dokod.agent.v1.AgentService/Describe" : "dokod.workspace.v1.WorkspaceService/Describe";
    f.streams.at(-1).send({ ...call(id, "", request), method });
    await waitFor(() => f.results().some(result => result.call_id === id));
    return f.results().find(result => result.call_id === id);
  }
  const directory = name => join(f.computer, name);
  const events = name => readFile(join(directory(name), "events"), "utf8");
  return { f, d, status, start, rpc, directory, events };
}

test("Gateway receives the server clock at launch, on a heartbeat and after restart", {timeout: 15_000}, async t => {
  const { f, start, d } = await computerFixture(t);
  f.clock.offset = -900_000;
  await start();
  const sample = async () => JSON.parse(await readFile(join(f.root, "gateway-clock.json"), "utf8"));
  const recent = async (offset, previous) => {
    const clock = await sample().catch(() => null);
    return clock && clock.pid !== previous && Math.abs(clock.serverUnixMs - Date.now() - offset) < 3000;
  };
  await waitFor(() => recent(f.clock.offset));
  const first = (await sample()).pid;
  f.streams.at(-1).send({ type: "noop", server_unix_ms: Date.now() + 900_000 });
  await waitFor(() => recent(900_000));
  assert.equal((await sample()).pid, first);
  process.kill(first, "SIGTERM");
  await waitFor(() => recent(900_000, first));
  await d.call("POST /components/computer/stop");
});

test("Computer reconnects with the node credential and keeps both RPC services", {timeout: 15_000}, async t => {
  const { f, d, start, status, rpc } = await computerFixture(t);
  f.refuseChannel("UNAVAILABLE");
  const initial = await start();
  assert.equal(initial.desired, "online");
  await waitFor(async () => (await status()).remoteExecutionAvailable && (await status()).services.agent);
  const before = await Promise.all([rpc("workspace"), rpc("agent")]);
  for (const end of [stream => stream.close("lifetime"), stream => stream.drop()]) {
    const opened = f.stream();
    end(f.streams.at(-1));
    await opened;
    const after = await Promise.all([rpc("workspace"), rpc("agent")]);
    assert.deepEqual(after.map(r => r.reply.pid), before.map(r => r.reply.pid));
  }
  const streams = f.requests.filter(r => r.path.includes("/channel?"));
  assert.equal(streams.length, 4);
  for (const stream of streams) assert.equal(stream.path, computerEndpoint.path + "/channel?release=test");
  assert.ok(f.requests.every(r => r.credential === "computer-credential"));
  assert.deepEqual(f.requests.filter(r => r.path.endsWith("/report") && r.body.direct).map(r => r.body), [{ direct: { addresses: ["127.0.0.1:43000"] } }]);
  await d.call("POST /components/computer/stop");
});

async function rotate(f) {
  const opened = f.stream();
  f.streams.at(-1).close("lifetime");
  return opened;
}

test("snapshots rotate both verifiers in place and retain just the new keys for the next start", async t => {
  const { f, d, start, status } = await computerFixture(t);
  const gateway = async () => JSON.parse(await readFile(join(f.root, "gateway-ready.json"), "utf8"));
  const owner = async () => (await readFile(join(f.root, "owner.log"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  await start();
  await waitFor(async () => (await status()).remoteExecutionAvailable);
  const before = await gateway();
  const signing = async () => JSON.parse(await readFile(before.signingFile, "utf8"));
  assert.deepEqual(await signing(), f.configuration.signingDocument);
  const original = await readNode(f.computer);
  const rotated = { ...f.configuration, relayKeys: f.configuration.signingDocument.jwks,
    signingDocument: { ...f.configuration.signingDocument, primary_kid: "relay", jwks: f.configuration.relayKeys } };
  Object.assign(f.snapshot, rotated);
  await rotate(f);
  await waitFor(async () => (await owner()).some(e => e.event === "keys"));
  assert.deepEqual(await signing(), rotated.signingDocument);
  assert.deepEqual(await readNode(f.computer), { ...original, configuration: rotated });
  await rotate(f);
  await waitFor(async () => (await owner()).filter(e => e.event === "address").length >= 2);
  const messages = await owner();
  assert.deepEqual(messages.filter(e => e.event === "keys").map(e => e.jwks), [rotated.relayKeys]);
  assert.equal(messages.filter(e => e.event === "start").length, 1);
  assert.deepEqual(await gateway(), before);
  assert.equal((await status()).remoteExecutionAvailable, true);
  await d.call("POST /components/computer/stop");
  await start();
  await waitFor(async () => (await status()).remoteExecutionAvailable);
  assert.deepEqual((await owner()).findLast(e => e.event === "start").jwks, rotated.relayKeys);
  assert.ok(!f.requests.some(r => r.method === "PUT"));
});

test("direct address reports follow stream opens, retry failed changes and withdraw with an empty list", async t => {
  const { f, start, status, rpc } = await computerFixture(t);
  const file = join(f.root, "owner.log.addresses");
  const reports = () => f.requests.filter(r => r.path === computerEndpoint.path + "/report" && r.body.direct);
  const addresses = ["127.0.0.1:40001", "[::1]:40002"];
  await writeFile(file, JSON.stringify(addresses));
  f.reportCodes.push("UNAVAILABLE");
  await start();
  await waitFor(() => reports().length === 1);
  await waitFor(async () => (await readFile(internal.logPath(f.root), "utf8")).includes("direct address report"));
  await waitFor(async () => (await status()).remoteExecutionAvailable);
  await rotate(f);
  await waitFor(() => reports().length === 2);
  await writeFile(file, JSON.stringify([...addresses].reverse()));
  await rotate(f);
  await waitFor(async () => (await readFile(join(f.root, "owner.log"), "utf8")).match(/"event":"address"/g)?.length >= 2);
  await writeFile(file, "[]");
  await rotate(f);
  await waitFor(() => reports().length === 3);
  assert.deepEqual(reports().map(r => r.body.direct.addresses), [addresses, addresses, []]);
  assert.ok(reports().every(r => r.method === "POST" && r.credential === computerEndpoint.credential));
  assert.equal((await rpc("agent")).code, "OK");
});

test("the online Owner periodically refreshes direct addresses and clears its timer on abort", async t => {
  const f = await fixture(t);
  const file = join(f.root, "owner.log");
  tunnelTestLog(t, file);
  t.mock.timers.enable({ apis: ["setInterval"] });
  const stop = new AbortController();
  const reports = [], online = [];
  const owner = internal.runOwner(fixtureTunnel, f.computer, join(dir, "owner-periodic.sock"), f.configuration,
    internal.DaemonLog.open(f.root), stop.signal, value => online.push(value), async addresses => {
      reports.push(addresses);
    });
  t.after(async () => { stop.abort(); await owner.done; });

  await waitFor(() => reports.length === 1);
  const discovered = ["127.0.0.1:43000", "192.0.2.1:43000"];
  await writeFile(file + ".addresses", JSON.stringify(discovered));
  t.mock.timers.tick(15_000);
  await waitFor(() => reports.length === 2);
  t.mock.timers.tick(15_000);
  await waitFor(async () => (await readFile(file, "utf8")).match(/"event":"address"/g)?.length === 2);
  await writeFile(file + ".addresses", "[]");
  t.mock.timers.tick(15_000);
  await waitFor(() => reports.length === 3);
  assert.deepEqual(reports, [[discovered[0]], discovered, []]);

  stop.abort();
  await owner.done;
  t.mock.timers.tick(15_000);
  assert.equal((await readFile(file, "utf8")).match(/"event":"address"/g)?.length, 3);
  assert.deepEqual(online, [true, false]);
});

test("direct address reports pause while offline, deduplicate repeated errors, and log failure codes", async t => {
  const f = await fixture(t);
  const file = join(f.root, "owner.log");
  tunnelTestLog(t, file);
  t.mock.timers.enable({ apis: ["setInterval"] });
  const stop = new AbortController();
  let failReport = true;
  const reports = [];
  const owner = internal.runOwner(fixtureTunnel, f.computer, join(dir, "owner-offline.sock"), f.configuration,
    internal.DaemonLog.open(f.root), stop.signal, () => {}, async addresses => {
      reports.push(addresses);
      if (failReport) throw new internal.ControlError("UNAVAILABLE", "Node connection interrupted");
    });
  t.after(async () => { stop.abort(); await owner.done; });

  await waitFor(() => reports.length === 1);
  t.mock.timers.tick(15_000);
  await waitFor(() => reports.length === 2);
  const beforeOffline = await readFile(internal.logPath(f.root), "utf8");
  assert.equal((beforeOffline.match(/direct address report: UNAVAILABLE/g) ?? []).length, 1);

  owner.channelChanged(false);
  await writeFile(file + ".addresses", JSON.stringify(["192.0.2.2:43000"]));
  t.mock.timers.tick(15_000);
  t.mock.timers.tick(15_000);
  assert.equal(reports.length, 2);

  failReport = false;
  owner.channelChanged(true);
  await waitFor(() => reports.length === 3);
  assert.deepEqual(reports[2], ["192.0.2.2:43000"]);
});

test("snapshots restore a preview through Go and an empty snapshot removes it without touching a TCP proxy", async t => {
  const { f, start, status } = await computerFixture(t, { goWorkspace: true });
  const server = createServer((_, res) => res.end("restored"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const port = server.address().port;
  f.snapshot.preview = { ports: [{ port, declarationId: "web" }] };
  const events = async () => (await readFile(join(f.root, "owner.log"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  await start();
  await waitFor(async () => (await status()).remoteExecutionAvailable);
  const publication = async () => (await events()).find(e => e.service === "preview-" + port);
  await waitFor(publication);
  assert.equal(await (await fetch("http://" + (await publication()).addresses[0])).text(), "restored");
  assert.equal(f.results().length, 0);
  f.streams[0].send(call("proxy", "ApplyProxyPorts", { ports: [{ port, declarationId: "tcp" }] }));
  await waitFor(() => f.results().length === 1);
  assert.deepEqual(f.results()[0].reply.appliedDeclarationIds, ["tcp"]);
  f.snapshot.preview = {};
  await rotate(f);
  await waitFor(async () => (await events()).some(e => e.event === "remove" && e.service === "preview-" + port));
  assert.ok(!(await events()).some(e => e.service === "proxy-" + port && e.event !== "declare"));
  assert.equal(f.results().length, 1);
});

test("a live preview change supersedes a snapshot waiting for the Owner", async t => {
  const { f, start, status, events } = await computerFixture(t);
  const offline = join(f.root, "owner.log.offline");
  await writeFile(offline, "");
  f.snapshot.preview = { ports: [{ port: 5173, declarationId: "obsolete" }] };
  await start();
  await waitFor(async () => (await status()).services.workspace);
  f.streams[0].send(call("live", "ApplyPreviewPorts", { ports: [{ port: 8080, declarationId: "latest" }] }));
  await waitFor(() => f.results().length === 1);
  await rm(offline);
  await waitFor(async () => (await status()).remoteExecutionAvailable);
  const log = await events("workspace");
  assert.match(log, /latest/);
  assert.doesNotMatch(log, /obsolete/);
});

test("a restarted Workspace restores the latest server declarations on the next stream", async t => {
  const { f, start, rpc, status, events } = await computerFixture(t);
  f.snapshot.preview = { ports: [{ port: 5173, declarationId: "initial" }] };
  await start();
  await waitFor(async () => (await status()).remoteExecutionAvailable && (await status()).services.workspace);
  await waitFor(async () => (await events("workspace")).includes("initial"));
  const { reply: { pid } } = await rpc("workspace");
  process.kill(pid, "SIGKILL");
  await waitFor(async () => !(await status()).services.workspace);
  await waitFor(async () => (await status()).services.workspace);
  f.snapshot.preview = { ports: [{ port: 8080, declarationId: "current" }] };
  await rotate(f);
  await waitFor(async () => (await events("workspace")).includes("current"));
  assert.equal((await events("workspace")).split("initial").length, 2);
  assert.equal((await rpc("agent")).code, "OK");
});

test("Computer revocation stops both services and clears the switch", {timeout: 10_000}, async t => {
  const { f, d, start, status, events } = await computerFixture(t);
  await start();
  await waitFor(async () => Object.values((await status()).services).every(Boolean));
  const disk = join(f.computer, "agent", "data.img");
  await writeFile(disk, "preserve");
  f.streams[0].send(call("pending", "Describe", { hold: true }));
  await waitFor(async () => (await events("workspace")).includes('"hold":true'));
  f.refuseChannel("PERMISSION_DENIED");
  f.streams[0].close("revoked");
  await waitFor(() => !d.service.running);
  const state = await status();
  assert.equal(state.channel, "unbound");
  assert.equal(state.desired, "standby");
  assert.equal(state.remoteExecutionAvailable, false);
  for (const name of ["workspace", "agent"]) assert.match(await events(name), /closed\n$/);
  await d.service.resume();
  assert.equal(d.service.running, false);
  assert.equal(f.streams.length, 1);
  assert.equal(await readFile(disk, "utf8"), "preserve");
});

// Server closes an open stream as revoked and answers the next open with the reason.
test("raising the minimum version stops all local work, and lowering it brings the Mac back", {timeout: 20_000}, async t => {
  // Shortens only the minute between two questions.
  const wait = timers.setTimeout;
  t.mock.method(timers, "setTimeout", (ms, ...rest) => wait(ms === 60_000 ? 50 : ms, ...rest));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const { f, d, start, status, events } = await computerFixture(t);
  await start();
  await waitFor(async () => Object.values((await status()).services).every(Boolean));
  f.streams[0].send(call("pending", "Describe", { hold: true }));
  await waitFor(async () => (await events("workspace")).includes('"hold":true'));
  f.admission.code = "DESKTOP_UPGRADE_REQUIRED";
  f.refuseChannel("DESKTOP_UPGRADE_REQUIRED");
  f.streams[0].close("revoked");
  await waitFor(() => f.admission.asked.length === 3);
  const refused = await status();
  assert.equal(refused.channel, "disconnected");
  assert.deepEqual(refused.services, { workspace: false, agent: false });
  assert.equal(refused.remoteExecutionAvailable, false);
  // The Mac keeps its registration and its owner's choice for the updated app.
  assert.ok(refused.registration.saved);
  assert.equal(refused.desired, "online");
  // Asking again starts nothing here, and opens no stream on which Server could send this Mac a call.
  assert.equal(f.channels(), 2);
  assert.match(f.admission.asked[0], /^dokod-desktop\/\S+$/);
  for (const name of ["workspace", "agent"]) assert.match(await events(name), /closed\n$/);
  assert.equal(d.service.running, true);

  // No clear answer is not an admission.
  f.admission.code = "UNAVAILABLE";
  const { length } = f.admission.asked;
  await waitFor(() => f.admission.asked.length >= length + 2);
  assert.equal(f.channels(), 2);

  f.admission.code = "UNAUTHENTICATED";
  await waitFor(async () => {
    const state = await status();
    return state.channel === "connected" && Object.values(state.services).every(Boolean);
  });
  assert.equal(f.channels(), 3);
  assert.equal(f.streams.length, 2);
  assert.ok(!f.requests.some(r => r.method === "PUT"));
});

test("an outdated Mac that starts or quits while refused neither hangs nor loses its registration", {timeout: 15_000}, async t => {
  const { f, d, start, status } = await computerFixture(t);
  f.refuseChannel("DESKTOP_UPGRADE_REQUIRED");
  assert.equal((await start()).channel, "disconnected");
  assert.equal(f.streams.length, 0);
  // Desktop's updater asks the daemon to exit before it replaces the app.
  await d.service.exit();
  assert.equal(d.service.running, false);
  const state = await status();
  assert.ok(state.registration.saved);
  assert.equal(state.desired, "online");
});

test("account variables reach the current gateway during startup and restart, including a clear", { skip: !mac, timeout: 20_000 }, async t => {
  const f = await fixture(t);
  f.gateway.autoApply = false;
  f.clock.offset = -900_000;
  const stop = new AbortController();
  const monitoring = f.monitor(stop.signal);
  t.after(async () => { stop.abort(); await monitoring; });
  const stream = await f.stream();
  async function update(id, values, gatewayToken = "fixture-control") {
    const deadline = Date.now() + f.clock.offset + 10_000;
    stream.send({ ...call(id, "ApplyEnvironmentVariables", { gatewayToken, deadlineUnixMs: String(deadline), values }),
      deadline_unix_ms: deadline });
    const result = () => f.results().find(r => r.call_id === id);
    await waitFor(result, 12_000);
    return result().reply;
  }
  const snapshot = async () => JSON.parse(await readFile(join(f.root, "gateway-variables.json"), "utf8"));
  assert.deepEqual(await update("initial", { SAMPLE: "one", OTHER: "second" }), {});
  assert.deepEqual(await snapshot(), { SAMPLE: "one", OTHER: "second" });
  const { pid } = JSON.parse(await readFile(join(f.root, "gateway-ready.json"), "utf8"));
  process.kill(pid, "SIGTERM");
  await waitFor(() => !f.state().gateway);
  assert.deepEqual(await update("changed", { SAMPLE: "replacement" }), {});
  assert.deepEqual(await snapshot(), { SAMPLE: "replacement" });
  const denied = await update("refused", { SAMPLE: "private-test-value" }, "bad-control");
  assert.equal(denied.failure.detail, "ENVIRONMENT_UNCONFIRMED");
  assert.deepEqual(await snapshot(), { SAMPLE: "replacement" });
  assert.deepEqual(await update("deleted", undefined), {});
  assert.deepEqual(await snapshot(), {});
  assert.doesNotMatch(JSON.stringify([f.results(), await readNode(f.computer)]), /private-test-value|fixture-control|replacement/);
});

test("both command paths wait for the first update and remain open during reconnect", {skip: !mac, timeout: 25_000}, async t => {
  const { f, d, start, status, rpc } = await computerFixture(t, { goWorkspace: true });
  f.gateway.autoApply = false;
  await start();
  const agentPort = async () => (await rpc("agent", { checkGateway: true })).reply.gatewayPort;
  const update = async (id, token) => {
    f.streams.at(-1).send(call(id, "ApplyEnvironmentVariables", { gatewayToken: token }));
    const result = () => f.results().find(r => r.call_id === id);
    await waitFor(result);
    return result().reply;
  };
  const blocked = async () => {
    assert.equal((await status()).remoteExecutionAvailable, false);
    assert.equal(await agentPort(), 0);
  };
  await waitFor(async () => f.gateway.reports === 1 && (await status()).services.agent);
  await blocked();
  assert.equal((await update("denied", "invalid")).failure.detail, "ENVIRONMENT_UNCONFIRMED");
  await blocked();
  await rotate(f);
  await waitFor(() => f.gateway.reports === 2);
  await blocked();
  assert.deepEqual(await update("first", "fixture-control"), {});
  await waitFor(async () => (await status()).remoteExecutionAvailable);
  const port = await agentPort();
  assert.ok(port > 0);
  await rotate(f);
  assert.equal(await agentPort(), port);
  assert.equal(f.gateway.reports, 2);
  for (const end of [s => s.close("shutdown"), s => s.drop()]) {
    const reports = f.gateway.reports;
    const reconnect = Promise.withResolvers();
    f.refuseChannel(reconnect.promise);
    end(f.streams.at(-1));
    try {
      await waitFor(async () => (await status()).channel === "disconnected");
      const local = await internal.connectRPC((await status()).agentSocket, {
        method: "dokod.agent.v1.AgentService/Describe", request: { checkGateway: true }, deadline_unix_ms: Date.now() + 5000,
      }, t.signal);
      assert.equal(local.reply.gatewayPort, port);
    } finally { reconnect.resolve(); }
    await waitFor(() => f.gateway.reports === reports + 1);
    assert.equal((await status()).remoteExecutionAvailable, true);
    assert.equal(await agentPort(), port);
    assert.equal((await update("retry-" + reports, "invalid")).failure.detail, "ENVIRONMENT_UNCONFIRMED");
    assert.equal((await status()).remoteExecutionAvailable, true);
    assert.equal(await agentPort(), port);
    assert.deepEqual(await update("rejoined-" + reports, "fixture-control"), {});
  }
  const events = (await readFile(join(f.root, "owner.log"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(events.filter(e => e.service === f.configuration.service).map(e => e.event), ["declare"]);

  // A new Computer run waits even when a previous run left a local file.
  const reports = f.gateway.reports;
  await d.call("POST /components/computer/stop");
  await start();
  await waitFor(async () => f.gateway.reports > reports && (await status()).services.agent);
  await blocked();
  assert.deepEqual(await update("next-run", "fixture-control"), {});
  await d.workspaceReady();
});

test("a pending update cannot open the gateway after the channel disconnects", { timeout: 15_000 }, async t => {
  const { f, start, status, directory } = await computerFixture(t);
  await writeFile(join(directory("workspace"), "offline"), "");
  await start();
  await waitFor(() => f.gateway.reports === 1);
  f.gateway.autoApply = false;
  // The next call confirms the startup update has reached the daemon.
  f.streams.at(-1).send(call("probe", "Describe"));
  await waitFor(() => f.results().some(r => r.call_id === "probe"));
  f.streams.at(-1).drop();
  await waitFor(() => f.gateway.reports === 2);
  await rm(join(directory("workspace"), "offline"));
  await waitFor(async () => (await status()).services.workspace && f.gateway.confirmations.length === 1);
  assert.equal(f.gateway.confirmations[0].code, "ERROR");
  assert.equal((await status()).remoteExecutionAvailable, false);
  f.gateway.autoApply = true;
  await rotate(f);
  await waitFor(async () => (await status()).remoteExecutionAvailable);
});

test("a restarted gateway restores both command paths before the background refresh", {skip: !mac, timeout: 20_000}, async t => {
  const { f, d, start, status, rpc } = await computerFixture(t, {goWorkspace: true});
  await start();
  await waitFor(async () => Object.values((await status()).services).every(Boolean));
  const agent = (await rpc("agent")).reply;
  assert.equal((await rpc("workspace")).reply.computerId, f.configuration.computerId);
  await d.workspaceReady();
  const gateway = async () => JSON.parse(await readFile(join(f.root, "gateway-ready.json"), "utf8"));
  const port = async () => Number((await gateway()).address.split(":").at(-1));
  const agentPort = async () => (await rpc("agent", { checkGateway: true })).reply.gatewayPort;
  const { pid } = await gateway();
  assert.equal(await agentPort(), await port());
  f.gateway.autoApply = false;
  const reports = f.gateway.reports;
  process.kill(pid, "SIGTERM");
  await waitFor(async () => !(await status()).gateway);
  assert.equal(await agentPort(), 0);
  assert.equal((await status()).channel, "connected");
  assert.equal((await rpc("workspace")).reply.computerId, f.configuration.computerId);
  assert.deepEqual((await rpc("agent")).reply, agent);
  await waitFor(async () => (await status()).remoteExecutionAvailable);
  assert.equal((await rpc("workspace")).reply.computerId, f.configuration.computerId);
  assert.equal(await agentPort(), await port());
  await waitFor(() => f.gateway.reports === reports + 1);
  assert.equal(f.streams.length, 1);
  await d.call("POST /components/computer/stop");
});

test("one Computer keeps its channel and the sibling process across independent crashes", { timeout: 20_000 }, async t => {
  const { f, d, status, start, rpc, events } = await computerFixture(t);
  await start();
  const both = async () => Object.values((await status()).services).every(Boolean);
  await waitFor(both);
  for (const [name, sibling] of [["agent", "workspace"], ["workspace", "agent"]]) {
    const before = (await rpc(name)).reply;
    const unaffected = (await rpc(sibling)).reply;
    assert.equal(before.method, name === "agent" ? "dokod.agent.v1.AgentService/Describe" : "dokod.workspace.v1.WorkspaceService/Describe");
    assert.notEqual(before.pid, unaffected.pid);
    assert.equal((await rpc(name, { crash: true })).code, "ERROR");
    await waitFor(async () => !(await status()).services[name]);
    assert.equal((await status()).channel, "connected");
    assert.equal((await status()).desired, "online");
    assert.equal((await rpc(name)).failure.code, "ERROR_CODE_BUSY");
    assert.deepEqual((await rpc(sibling)).reply, unaffected);
    await waitFor(both);
    assert.notEqual((await rpc(name)).reply.pid, before.pid);
    assert.deepEqual((await rpc(sibling)).reply, unaffected);
    assert.equal(f.streams.length, 1);
    const raw = await events(name);
    assert.equal(raw.match(/"crash":true/g).length, 1);
    assert.doesNotMatch(raw, /fixture-cookie|fixture-credential|computer-credential|route-/);
  }
  await d.call("POST /exit");
  assert.equal(await internal.enabled(f.computer), true);
  for (const name of ["workspace", "agent"]) assert.match(await events(name), /closed\n$/);
  await f.streams[0].ended;
});

test("both services can fail at startup without clearing the Computer switch, and stop cancels recovery", {timeout: 15_000}, async t => {
  const { f, d, status, start, rpc, directory, events } = await computerFixture(t);
  for (const name of ["workspace", "agent"]) {
    await mkdir(directory(name), {recursive: true, mode: 0o700});
    await writeFile(join(directory(name), "offline"), "");
  }
  const state = await start();
  assert.equal(state.desired, "online");
  assert.equal(state.channel, "connected");
  assert.deepEqual(state.services, {workspace: false, agent: false});
  await waitFor(async () => (await Promise.all(["agent", "workspace"].map(name => events(name).catch(() => "")))).every(Boolean));
  await rm(join(directory("workspace"), "offline"));
  await waitFor(async () => (await status()).services.workspace);
  assert.equal((await rpc("workspace")).code, "OK");
  assert.equal((await status()).services.agent, false);
  assert.equal(f.streams.length, 1);
  await d.call("POST /components/computer/stop");
  assert.equal(await internal.enabled(f.computer), false);
  assert.equal(d.service.running, false);
  assert.match(await events("workspace"), /closed\n$/);
  await f.streams[0].ended;
});

test("a registered Computer stays enabled through a Workspace relay failure, then recovers without re-enrolling", { skip: !mac, timeout: 15_000 }, async t => {
  const { f, d } = await freshWorkspace(t);
  const offline = join(f.root,"owner.log.offline");
  await writeFile(offline,"");
  const state = await d.call("POST /components/computer/start", sessionOf(f));
  assert.equal(state.desired, "online");
  assert.equal(state.channel, "connected");
  await waitFor(async ()=>(await d.call("GET /components/computer")).services.workspace);
  assert.equal((await d.call("GET /components/computer")).remoteExecutionAvailable, false);
  await waitFor(async () => /relay/i.test(await readFile(internal.logPath(f.root), "utf8")));
  assert.equal(f.channels(), 1);
  await rm(offline);
  await waitFor(async () => (await d.call("GET /components/computer")).remoteExecutionAvailable);
  assert.ok(!f.requests.some(r => r.method==="PUT"));
  assert.equal(f.channels(), 1);
  await d.call("POST /components/computer/stop");
});

test("changing the shared account closes both RPC services and the Computer channel", {timeout: 10_000}, async t => {
  const { f, d, status, start, events } = await computerFixture(t);
  await start();
  await waitFor(async () => Object.values((await status()).services).every(Boolean));
  f.streams[0].send(call("old-account", "Describe", { hold: true }));
  await waitFor(async () => (await events("workspace")).includes('"hold":true'));
  await f.login("another-owner");
  await waitFor(() => !d.service.running);
  await f.streams[0].ended;
  await waitFor(() => f.results().length === 1);
  assert.equal(f.results()[0].route, "route-old-account");
  for (const name of ["workspace", "agent"]) assert.match(await events(name), /closed\n$/);
  assert.ok(await internal.enabled(f.computer));
  assert.equal((await status()).desired, "standby");
  assert.equal((await status()).registration.saved, false);
});

test("each child can restart without replacing the other three or the Computer stream", {timeout: 30_000}, async t => {
  const { f, d, start, status, rpc } = await computerFixture(t);
  const journal = async () => (await readFile(join(f.root, "owner.log"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  async function pids() {
    await waitFor(async () => {
      const s = await status();
      return s.services.agent && s.services.workspace && s.remoteExecutionAvailable;
    });
    const gateway = JSON.parse(await readFile(join(f.root, "gateway-ready.json"), "utf8"));
    const messages = await journal();
    const owner = messages.findLast(e => e.event === "start");
    const declaration = messages.findLast(e => e.event === "declare" && e.service === f.configuration.service);
    assert.equal(declaration.pid, owner.pid);
    assert.deepEqual(declaration.addresses, [gateway.address]);
    return { gateway: gateway.pid, owner: owner.pid,
      agent: (await rpc("agent")).reply.pid, workspace: (await rpc("workspace")).reply.pid };
  }
  await start();
  let before = await pids();
  for (const name of ["workspace", "agent", "gateway", "owner"]) {
    process.kill(before[name], "SIGKILL");
    await waitFor(async () => {
      const s = await status();
      return !(name in s.services ? s.services[name] : s.remoteExecutionAvailable);
    });
    const after = await pids();
    assert.notEqual(after[name], before[name]);
    assert.deepEqual(after, {...before, [name]: after[name]});
    assert.equal(f.streams.length, 1);
    before = after;
  }
  await d.call("POST /components/computer/stop");
  for (const pid of Object.values(before)) assert.throws(() => process.kill(pid, 0), {code:"ESRCH"});
  const exits = (await diagnosticEvents(f.root)).filter(e => e.event === "component.exit");
  for (const name of ["workspace", "agent", "gateway", "owner"]) {
    assert.ok(exits.some(e => e.component === name && e.signal === "SIGKILL" && !e.stopping));
    assert.ok(exits.some(e => e.component === name && e.stopping && e.duration_ms >= 0));
  }
});

// A Run interrupted together with the last Agent host stays open in dokod until
// the VM starts again and its Journal reports the end.
async function recoveryFixture(t, { unsettled = true } = {}) {
  const c = await computerFixture(t);
  c.f.unsettled.value = unsettled;
  const count = async (name, line) => (await c.events(name).catch(() => "")).split("\n").filter(l => l === line).length;
  return { ...c,
    launch: () => c.d.call("POST /components/computer/start", { ...sessionOf(c.f), automatic: true, prewarm: true }),
    questions: () => c.f.requests.filter(r => r.path === computerEndpoint.path + "/unsettled-runs").length,
    prewarms: () => count("agent", "prewarm"),
    hosts: () => count("agent", "start"),
    outcomes: async () => (await diagnosticEvents(c.f.root)).filter(e => e.event === "agent.recovery").map(e => e.outcome),
    // Both services answered on this stream, so what its opening triggered has been sent.
    settle: async () => { await c.rpc("agent"); await c.rpc("workspace"); await delay(100); },
    ready: () => waitFor(async () => Object.values((await c.status()).services).every(Boolean)),
    vm: state => writeFile(join(c.directory("agent"), "vm-state"), state),
    reconnect: async () => {
      const opened = c.f.stream();
      c.f.streams.at(-1).drop();
      await opened;
    },
  };
}

test("Desktop prewarms a login-item daemon once per launch, independently of recovery", {timeout: 25_000}, async t => {
  const r = await recoveryFixture(t, { unsettled: false });
  await internal.setEnabled(r.f.computer, true);
  await r.d.call("POST /resume");
  await r.ready();
  await waitFor(async () => (await r.outcomes()).length === 1);
  assert.equal(await r.prewarms(), 0);
  await r.launch();
  await waitFor(async () => await r.prewarms() === 1);
  await rotate(r.f);
  await r.reconnect();
  await r.rpc("agent", { crash: true });
  await waitFor(async () => await r.hosts() === 2);
  await r.ready();
  await r.settle();
  assert.equal(await r.prewarms(), 1);
  await r.launch();
  await waitFor(async () => await r.prewarms() === 2);
  assert.deepEqual(await r.outcomes(), ["not_needed", "not_needed"]);
});

test("Desktop waits for the channel, then a failed prewarm is not retried", {timeout: 20_000}, async t => {
  const r = await recoveryFixture(t, { unsettled: false });
  await writeFile(join(r.directory("agent"), "vm-broken"), "");
  const online = Promise.withResolvers();
  r.f.refuseChannel("UNAVAILABLE", online.promise);
  assert.equal((await r.launch()).channel, "disconnected");
  await r.ready();
  assert.equal(await r.prewarms(), 0);
  online.resolve();
  await waitFor(async () => (await diagnosticEvents(r.f.root)).some(e =>
    e.event === "agent.prewarm" && e.outcome === "start_failed"));
  await r.reconnect();
  await r.settle();
  assert.equal(await r.prewarms(), 1);
  assert.equal((await r.status()).channel, "connected");
});

test("Desktop waits for the host and a hung prewarm never blocks user input", {timeout: 20_000}, async t => {
  const r = await recoveryFixture(t, { unsettled: false });
  const offline = join(r.directory("agent"), "offline");
  await writeFile(offline, "");
  await writeFile(join(r.directory("agent"), "vm-hangs"), "");
  assert.equal((await r.launch()).channel, "connected");
  assert.equal(await r.prewarms(), 0);
  await rm(offline);
  await waitFor(async () => await r.prewarms() === 1);
  await r.launch();
  await waitFor(async () => await r.prewarms() === 2);
  r.f.streams.at(-1).send({ ...call("turn", "", { turnId: "first-turn" }), method: "dokod.agent.v1.AgentService/StartTurn" });
  await waitFor(() => r.f.results().some(result => result.call_id === "turn"));
  assert.match(await r.events("agent"), /first-turn/);
  await r.d.call("POST /components/computer/stop");
});

test("stopping before host readiness drops the pending Desktop prewarm", {timeout: 20_000}, async t => {
  const r = await recoveryFixture(t, { unsettled: false });
  const offline = join(r.directory("agent"), "offline");
  await writeFile(offline, "");
  await r.launch();
  await r.d.call("POST /components/computer/stop");
  await assert.rejects(r.launch(), { code: "FAILED_PRECONDITION" });
  await rm(offline);
  await r.start();
  await r.ready();
  await r.settle();
  assert.equal(await r.prewarms(), 0);
});

test("an idle VM that stopped before its report arrived starts again after a reconnect", {timeout: 30_000}, async t => {
  const r = await recoveryFixture(t);
  await r.start();
  await waitFor(async () => (await r.outcomes()).length === 1);
  await r.ready();
  let asked = 1;
  for (const state of ["STATE_STOPPED", "STATE_STOPPING", "STATE_FAILED"]) {
    // The network dropped after the VM started and stayed down past its idle window.
    await r.vm(state);
    await rotate(r.f);
    await r.settle();
    assert.equal(r.questions(), asked, "a normal rotation checks nothing");
    await r.reconnect();
    await waitFor(async () => (await r.outcomes()).length === asked + 1);
    asked++;
    assert.equal(r.questions(), asked);
    assert.equal(await r.prewarms(), asked);
    // A running VM delivers its own report.
    await r.reconnect();
    await r.settle();
    assert.equal(r.questions(), asked, "a running VM needs no question");
  }
  // The report did arrive before the VM went idle.
  r.f.unsettled.value = false;
  await r.vm("STATE_STOPPED");
  await r.reconnect();
  await waitFor(async () => (await r.outcomes()).at(-1) === "not_needed");
  assert.equal(r.questions(), asked + 1);
  assert.equal(await r.prewarms(), asked);
  assert.equal(await r.hosts(), 1);
});

test("an unsettled Run starts the VM once per Agent host, not per stream", {timeout: 20_000}, async t => {
  const r = await recoveryFixture(t);
  await r.start();
  await waitFor(async () => (await r.outcomes()).length === 1);
  assert.deepEqual(await r.outcomes(), ["started"]);
  assert.equal(await r.prewarms(), 1);
  for (let i = 0; i < 3; i++) { await rotate(r.f); await r.settle(); }
  await r.reconnect();
  await r.settle();
  assert.equal(r.questions(), 1);
  assert.equal(await r.prewarms(), 1);
  assert.ok(r.f.requests.filter(q => q.path.endsWith("/unsettled-runs")).every(q => q.credential === computerEndpoint.credential));
  // The next instance owes the same check, on the stream that is already open.
  const streams = r.f.streams.length;
  await r.rpc("agent", { crash: true });
  await waitFor(async () => await r.prewarms() === 2);
  assert.equal(r.questions(), 2);
  assert.equal(await r.hosts(), 2);
  assert.equal(r.f.streams.length, streams);
  // Recovery never sends a command of its own.
  assert.doesNotMatch(await r.events("agent"), /turnId/i);
});

test("a Mac without unsettled Runs leaves the VM stopped", {timeout: 15_000}, async t => {
  const r = await recoveryFixture(t, { unsettled: false });
  await r.start();
  await waitFor(async () => (await r.outcomes()).length === 1);
  assert.deepEqual(await r.outcomes(), ["not_needed"]);
  // A Run opened later reaches the VM by its own StartTurn.
  r.f.unsettled.value = true;
  await r.ready();
  await rotate(r.f);
  await r.settle();
  assert.equal(r.questions(), 1);
  assert.equal(await r.prewarms(), 0);
  // The VM can also idle out on that Run's report while the network is down.
  await r.reconnect();
  await waitFor(async () => await r.prewarms() === 1);
  assert.equal(r.questions(), 2);
});

test("a Mac that starts offline checks for unsettled Runs once connected", {timeout: 20_000}, async t => {
  const r = await recoveryFixture(t);
  const online = Promise.withResolvers();
  r.f.refuseChannel("UNAVAILABLE", online.promise);
  await r.start();
  await waitFor(async () => (await r.status()).services.agent);
  assert.equal(r.questions(), 0);
  assert.equal(await r.prewarms(), 0);
  online.resolve();
  await waitFor(async () => await r.prewarms() === 1);
  assert.equal(r.questions(), 1);
});

test("an unanswered question is asked again on the next stream, including by an older Server", {timeout: 20_000}, async t => {
  const r = await recoveryFixture(t);
  r.f.unsettled.codes.push("NOT_FOUND", "UNAVAILABLE");
  await r.start();
  await waitFor(async () => (await r.outcomes()).length === 1);
  for (let asked = 2; asked <= 3; asked++) {
    assert.equal(await r.prewarms(), 0);
    await r.settle();
    await rotate(r.f);
    await waitFor(() => r.questions() === asked);
  }
  await waitFor(async () => (await r.outcomes()).at(-1) === "started");
  assert.equal(await r.prewarms(), 1);
  assert.equal((await r.rpc("agent")).code, "OK");
});

test("a VM that cannot start is tried three times per Agent host", {timeout: 30_000}, async t => {
  const r = await recoveryFixture(t);
  await mkdir(r.directory("agent"), {recursive: true, mode: 0o700});
  await writeFile(join(r.directory("agent"), "vm-broken"), "");
  await r.start();
  for (let failed = 1; failed <= 3; failed++) {
    await waitFor(async () => (await r.outcomes()).length === failed);
    await r.settle();
    await rotate(r.f);
  }
  await r.settle();
  await r.reconnect();
  await r.settle();
  assert.deepEqual(await r.outcomes(), ["start_failed", "start_failed", "start_failed"]);
  assert.equal(await r.prewarms(), 3);
  assert.equal(r.questions(), 3);
  assert.equal((await r.status()).services.agent, true);
});

test("user input passes while recovery waits for the VM, and stop ends the wait", {timeout: 20_000}, async t => {
  const r = await recoveryFixture(t);
  await mkdir(r.directory("agent"), {recursive: true, mode: 0o700});
  await writeFile(join(r.directory("agent"), "vm-hangs"), "");
  await r.start();
  await waitFor(async () => await r.prewarms() === 1);
  await rotate(r.f);
  r.f.streams.at(-1).send({ ...call("turn", "", { turnId: "user-turn" }), method: "dokod.agent.v1.AgentService/StartTurn" });
  await waitFor(() => r.f.results().some(result => result.call_id === "turn"));
  await r.settle();
  assert.equal((await r.events("agent")).match(/user-turn/g).length, 1);
  assert.equal(await r.prewarms(), 1);
  assert.equal(r.questions(), 1);
  await r.d.call("POST /components/computer/stop");
  assert.deepEqual(await r.outcomes(), []);
  assert.match(await r.events("agent"), /closed\n$/);
});

async function setupFixture(t, host, options = { registered: false }) {
  const c = await computerFixture(t, options);
  const { f, d } = c;
  f.agents.host = async () => host;
  const managed = () => f.requests.filter(r => r.path.startsWith("/v1/agent-manage/"));
  return { ...c, managed,
    automatic: () => d.call("POST /components/computer/start", { ...sessionOf(f), automatic: true }),
    installs: () => managed().map(r => r.body?.agentKey).sort(),
    // The user changes an Agent from the workbench.
    change: async (kind, agentKey) => {
      const id = `${kind}-${agentKey}`;
      f.streams.at(-1).send({ ...call(id, "", { agentKey }), method: "dokod.agent.v1.AgentService/" + kind });
      await waitFor(() => f.results().some(result => result.call_id === id));
    },
    // Everything that brings a new stream, Agent Host or Daemon, with time to act on each.
    comeBack: async () => {
      const settle = async () => {
        await waitFor(async () => (await c.status()).services.agent && (await c.status()).services.workspace);
        await c.rpc("agent");
        await c.rpc("workspace");
        await delay(100);
      };
      await rotate(f);
      await settle();
      const opened = f.stream();
      f.streams.at(-1).drop();
      await opened;
      await settle();
      await c.rpc("agent", { crash: true });
      await settle();
      await d.service.close();
      const resumed = f.stream();
      await d.service.resume();
      await resumed;
      await settle();
    },
  };
}

test("first setup asks once for the Agents found on this Mac, so one the user removes stays removed", {timeout: 20_000}, async t => {
  const s = await setupFixture(t, ["codex", "grok"]);
  assert.equal((await s.automatic()).channel, "connected");
  await waitFor(() => s.managed().length === 2);
  assert.deepEqual(s.installs(), ["codex", "grok"]);
  // The workbench's own route, without permission to interrupt a running task.
  const [first] = s.managed();
  assert.deepEqual(first, { path: "/v1/agent-manage/installation", method: "PUT", credential: undefined,
    body: { computerId: "ws-private", agentKey: first.body.agentKey, interrupt: false } });
  // The VM forgets what was installed and removed whenever it restarts.
  await s.change("UninstallAgent", "codex");
  await s.comeBack();
  assert.equal(s.managed().length, 2);
  assert.equal(s.f.agents.detections, 1);
});

test("a refused or unanswered installation is not repeated and does not hold back the others", {timeout: 20_000}, async t => {
  const s = await setupFixture(t, ["codex", "claude-code", "grok", "antigravity"]);
  // The user is removing codex. For grok, nobody knows whether Server acted.
  s.f.agents.answers = { codex: "AGENT_BUSY", grok: "drop", antigravity: "UNAVAILABLE" };
  assert.equal((await s.automatic()).channel, "connected");
  await waitFor(() => s.managed().length === 4);
  s.f.agents.answers = {};
  await s.comeBack();
  assert.deepEqual(s.installs(), ["antigravity", "claude-code", "codex", "grok"]);
  assert.equal((await s.status()).channel, "connected");
});

for (const last of ["channel", "Agent Host"]) {
  test(`a first setup that starts offline installs once when the ${last} is the last to come up`, {timeout: 20_000}, async t => {
    const s = await setupFixture(t, ["codex"]);
    // Registration itself failed at first. Desktop retries it.
    s.f.registration.relayKeys = undefined;
    await assert.rejects(s.automatic());
    s.f.registration.relayKeys = s.f.configuration.relayKeys;
    const offline = join(s.directory("agent"), "offline");
    if (last === "Agent Host") await writeFile(offline, "");
    const online = Promise.withResolvers();
    s.f.refuseChannel("UNAVAILABLE", online.promise);
    assert.equal((await s.automatic()).channel, "disconnected");
    if (last === "channel") {
      await waitFor(async () => (await s.status()).services.agent);
      await delay(100);
      assert.equal(s.managed().length, 0);
    }
    online.resolve();
    await waitFor(async () => (await s.status()).channel === "connected");
    if (last === "Agent Host") {
      await s.rpc("workspace");
      assert.equal(s.managed().length, 0);
      await rm(offline);
    }
    await waitFor(() => s.managed().length === 1);
    await s.comeBack();
    assert.deepEqual(s.installs(), ["codex"]);
  });
}

test("a slow, empty or failed look for Agents never delays the connection or starts a VM", {timeout: 20_000}, async t => {
  for (const finish of [found => found.resolve([]), found => found.reject(new Error("fixture"))]) {
    const s = await setupFixture(t);
    const found = Promise.withResolvers();
    s.f.agents.host = () => found.promise;
    assert.equal((await s.automatic()).channel, "connected");
    await waitFor(async () => (await s.status()).services.agent);
    assert.equal((await s.rpc("agent")).code, "OK");
    finish(found);
    await s.comeBack();
    assert.deepEqual(s.managed(), []);
    assert.equal(s.f.agents.detections, 1);
    assert.doesNotMatch(await s.events("agent"), /^prewarm$/m);
  }
});

test("stopping does not wait for a look for Agents that hangs", {timeout: 20_000}, async t => {
  const s = await setupFixture(t);
  s.f.agents.host = () => new Promise(() => {});
  await s.automatic();
  assert.equal((await s.d.call("POST /components/computer/stop")).channel, "stopped");
});

test("an Agent the user changed before the look for Agents finished is theirs", {timeout: 20_000}, async t => {
  const s = await setupFixture(t);
  const found = Promise.withResolvers();
  s.f.agents.host = () => found.promise;
  await s.automatic();
  await waitFor(async () => (await s.status()).services.agent);
  await s.change("InstallAgent", "codex");
  await s.change("UninstallAgent", "codex");
  await s.change("InstallAgent", "grok");
  found.resolve(["codex", "claude-code", "grok"]);
  await waitFor(() => s.managed().length > 0);
  await s.comeBack();
  assert.deepEqual(s.installs(), ["claude-code"]);
});

// The profiles below are the ones zsh and bash read.
test("the login shell runs once for both Gateway and the look for Agents", { skip: !mac || !/\/(zsh|bash)$/.test(userInfo().shell), timeout: 20_000 }, async t => {
  const launches = join(process.env.HOME, "launches");
  const profiles = [".zprofile", ".bash_profile"].map(name => join(process.env.HOME, name));
  for (const profile of profiles) await writeFile(profile, `echo >> '${launches}'; export PATH="$HOME/my tools:$PATH"\n`);
  t.after(() => Promise.all([launches, ...profiles].map(path => rm(path, { force: true }))));
  const s = await setupFixture(t);
  const path = new Promise(resolve => { s.f.agents.host = async value => { resolve(value); return []; }; });
  await s.automatic();
  assert.ok((await path).split(":").includes(join(process.env.HOME, "my tools")));
  await waitFor(async () => (await s.status()).gateway);
  assert.equal(await readFile(launches, "utf8"), "\n");
});

test("only an account's first registration of this Mac sets up Agents", {timeout: 20_000}, async t => {
  const registered = await setupFixture(t, ["codex"], { registered: true });
  await registered.automatic();
  await registered.comeBack();
  assert.equal(registered.f.agents.detections, 0);
  // Stopped earlier: enabling it again is not its first setup.
  const stopped = await setupFixture(t, ["codex"]);
  await internal.setEnabled(stopped.f.computer, false);
  await stopped.start();
  await stopped.comeBack();
  assert.equal(stopped.f.agents.detections, 0);
  assert.deepEqual(stopped.managed(), []);
  // Deleted in the workbench and added back.
  const deleted = await setupFixture(t, ["codex"]);
  await deleted.automatic();
  await waitFor(() => deleted.managed().length === 1);
  deleted.f.refuseChannel("COMPUTER_DELETED");
  deleted.f.streams.at(-1).close("revoked");
  await waitFor(() => !deleted.d.service.running);
  assert.equal((await deleted.start()).channel, "connected");
  await deleted.comeBack();
  assert.equal(deleted.managed().length, 1);
  assert.equal(deleted.f.agents.detections, 1);
});

test("the Agent host probes Status and preserves Connect errors", async t => {
  const f = await fixture(t);
  const d = await daemonService(t,f);
  await d.call("POST /components/computer/start",sessionOf(f));
  await waitFor(async () => (await d.call("GET /components/computer")).services.agent);
  for (const method of ["Describe", "StartTurn", "QueryTurn"]) {
    const request = method === "StartTurn" ? { turnId: "turn", content: [{ attachment: {
      kind: "ATTACHMENT_KIND_IMAGE", sizeBytes: "8388608", downloadUrl: "https://example.invalid/image",
    } }] } : method === "QueryTurn" ? { turnId: "turn" } : {};
    f.streams[0].send({ ...call(method, "", request), method: "dokod.agent.v1.AgentService/" + method });
  }
  await waitFor(() => f.results().length === 3);
  const result = method => f.results().find(r => r.call_id === method);
  assert.equal(result("Describe").code, "OK");
  for (const method of ["StartTurn", "QueryTurn"]) assert.equal(result(method).connect_code, "not_found");
});

test("a registration without a computer ID requires manual enrollment with the same owner", async t => {
  const { f, d, start, status } = await computerFixture(t);
  const owner = await readFile(join(f.computer, "owner.key"));
  const node = await readNode(f.computer);
  delete node.configuration.computerId;
  await writeFile(join(f.computer, "node.json"), JSON.stringify(node));
  await internal.setEnabled(f.computer, true);
  await d.service.resume();
  await waitFor(() => !d.service.running);
  const state = await status();
  assert.equal(state.desired, "standby");
  assert.equal(state.registration.saved, false);
  await assert.rejects(readNode(f.computer), { code: "ENOENT" });
  assert.equal(f.requests.length, 0);
  assert.equal((await start()).channel, "connected");
  assert.equal(f.requests.filter(r => r.method === "PUT").length, 1);
  assert.deepEqual(await readFile(join(f.computer, "owner.key")), owner);
});

test("confirmed offline deletion clears private Agent data and uses a new owner on re-enrollment", async t => {
  const { f, d, start, status } = await computerFixture(t);
  await start();
  const owner = await readFile(join(f.computer, "owner.key"));
  await d.service.close();
  const disk = join(f.computer, "agent", "data.img");
  await mkdir(join(f.computer, "agent"), {recursive:true});
  await writeFile(disk, "test only");
  f.refuseChannel("COMPUTER_DELETED");
  await d.service.resume();
  await waitFor(() => !d.service.running);
  const state = await status();
  assert.equal(state.channel, "unbound");
  assert.equal(state.desired, "standby");
  assert.equal(state.registration.saved, false);
  await d.service.resume();
  assert.equal(d.service.running, false);
  assert.equal(f.channels(), 2);
  assert.equal(f.requests.filter(r => r.method === "PUT").length, 0);
  assert.equal((await start()).channel, "connected");
  assert.equal(f.requests.filter(r => r.method === "PUT").length, 1);
  await assert.rejects(stat(disk), {code:"ENOENT"});
  assert.notDeepEqual(await readFile(join(f.computer, "owner.key")), owner);
});

test("routing changes restart only the Owner and republish without re-enrolling", async t => {
  const { f, start, status } = await computerFixture(t);
  const gateway = () => readFile(join(f.root, "gateway-ready.json"), "utf8");
  await start();
  await waitFor(async () => (await status()).remoteExecutionAvailable);
  const before = await gateway();
  const saved = await readNode(f.computer);
  Object.assign(f.snapshot, { relayUrl: "https://relay2.example.test", relayIssuer: "new", service: "gateway2" });
  await rotate(f);
  await waitFor(async () => (await readFile(join(f.root, "owner.log"), "utf8")).includes('"service":"gateway2"'));
  const next = await readNode(f.computer);
  assert.equal(next.configuration.relayUrl, f.snapshot.relayUrl);
  assert.equal(next.credential, saved.credential);
  assert.equal((await status()).desired, "online");
  assert.equal(await gateway(), before);
  assert.ok(!f.requests.some(r => r.method === "PUT"));
});

test("only results retry after a temporary failure; a final rejection stops delivery", async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  let executions = 0;
  f.refuseChannel("RESOURCE_EXHAUSTED");
  f.resultCodes.push("UNAVAILABLE", "NOT_FOUND");
  const messages = [];
  const monitor = f.mockNode(stop.signal, async () => ({reply: { number: ++executions }}), message => messages.push(message));
  try {
    (await f.stream()).send(call("once", "Describe"));
    await waitFor(() => f.results().length === 2);
    await delay(600);
    assert.equal(executions, 1);
    assert.deepEqual(f.results(), [f.results()[0], f.results()[0]]);
    assert.ok(messages.includes("call result has no waiting caller"));
  } finally { stop.abort(); await monitor; }
});

test("result retries spread concurrent 429 bursts with bounded jitter and check the deadline against the jittered wait", async t => {
  const draws = [0, 0, 0.99, 0.99];
  t.mock.method(Math, "random", () => draws.shift() ?? 0.5);
  const stop = new AbortController();
  const attempts = new Map();
  let abandoned = 0;
  const fixedNow = 10_000;
  const run = internal.serveNodeChannel({
    clock: { now: () => fixedNow },
    snapshot: async () => {},
    execute: async () => ({ reply: {} }),
    record: () => {},
    log: message => { if (message === "call result not delivered") abandoned++; },
    async open(signal) {
      return (async function* () {
        yield { type: "snapshot", connection_id: "c1", configuration: {} };
        yield { ...call("min-fits", "Describe"), deadline_unix_ms: fixedNow + 200 };
        yield { ...call("min-floor", "Describe"), deadline_unix_ms: fixedNow + 125 };
        yield { ...call("max-spread", "Describe"), deadline_unix_ms: fixedNow + 200 };
        yield { ...call("max-cap", "Describe"), deadline_unix_ms: fixedNow + 250 };
        await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
      })();
    },
    async post(result) {
      const count = (attempts.get(result.call_id) ?? 0) + 1;
      attempts.set(result.call_id, count);
      if (count === 1) throw new internal.NodeError("RESOURCE_EXHAUSTED");
    },
  }, stop.signal).catch(error => { if (!stop.signal.aborted) throw error; });
  try {
    await waitFor(() =>
      attempts.get("min-fits") === 2 &&
      attempts.get("max-cap") === 2 &&
      abandoned === 2, 3_000);
    assert.equal(attempts.get("min-floor"), 1);
    assert.equal(attempts.get("max-spread"), 1);
  } finally {
    stop.abort();
    await run;
  }
});

test("an account refusal retains enrollment and the user's preference", async t => {
  const { f, d, start, status } = await computerFixture(t);
  await start();
  await d.service.close();
  f.refuseChannel("UNAUTHENTICATED");
  await assert.rejects(start(), { code: "UNAUTHENTICATED" });
  const state = await status();
  assert.ok(state.registration.saved);
  assert.equal(state.desired, "online");
  assert.equal((await start()).channel, "connected");
  assert.ok(!f.requests.some(r => r.method === "PUT"));
});

test("an incomplete snapshot cannot invalidate a saved registration", async t => {
  const { f, start, status } = await computerFixture(t);
  delete f.snapshot.relayUrl;
  assert.equal((await start()).channel, "disconnected");
  assert.ok((await status()).registration.saved);
  assert.ok(!f.requests.some(r => r.method === "PUT"));
});

test("install progress weights the actual archive and compressed VM bytes and skips a cached image", { skip: !mac }, async t => {
  const root = await mkdtemp(join(dir, "progress-"));
  const payload = join(root, "payload");
  await mkdir(payload);
  await writeFile(join(payload, "program"), "v1");
  const zip = join(root, "component.zip");
  await exec("/usr/bin/tar", ["-cJf", zip, "-C", payload, "."]);
  const bytes = await readFile(zip);
  const release = { version: "1.0.0", sha256: createHash("sha256").update(bytes).digest("hex"),
    archiveBytes: bytes.length, imageBytes: bytes.length * 4 };
  const progress = [];
  const report = value => progress.push(value);
  const packages = new internal.ComputerComponents(root, release, zip, async () => {},
    async (base, _host, _signal, receive) => {
      await mkdir(internal.agentImage(base), { recursive: true });
      receive?.(bytes.length * 2);
      receive?.(bytes.length * 4);
    });
  await packages.ensure(t.signal, report);
  assert.deepEqual(progress, [0, 20, 60, 100]);
  progress.length = 0;
  await packages.ensure(t.signal, report);
  assert.deepEqual(progress, []);
  const image = internal.agentImage(root);
  await mkdir(image, { recursive: true });
  await writeFile(join(image, "manifest.json"), "{}");
  const next = new internal.ComputerComponents(root, { ...release, version: "1.0.1" }, zip, async () => {});
  await next.ensure(t.signal, report);
  assert.deepEqual(progress, [0, 100]);
});

test("restoring an installed Computer checks the image without rewriting its cleanup reference", async t => {
  const root = await mkdtemp(join(dir, "installed-image-"));
  const version = "1.2.3";
  const manifest = join(root, "components.json");
  await writeFile(manifest, JSON.stringify({ computer: {
    version, url: "https://dokod.invalid/computer.zip", sha256: "0".repeat(64),
  } }));
  const packages = await internal.ComputerComponents.forApp(root, manifest);
  const macOS = join(root, "components", "computer", version, "dokod Computer.app", "Contents", "MacOS");
  await mkdir(macOS, { recursive: true });
  const host = join(macOS, "dokod-agent-host");
  const reference = join(internal.agentImage(root), ".computer-" + version);
  await mkdir(internal.agentImage(root), { recursive: true });
  await writeFile(reference, "keep", { mode: 0o400 });
  await writeFile(host, '#!/bin/sh\ntest "$1" = prepare\n', { mode: 0o700 });
  assert.equal((await packages.ensure(t.signal)).version, version);
  assert.equal(await readFile(reference, "utf8"), "keep");
  await writeFile(host, "#!/bin/sh\nexit 1\n");
  await assert.rejects(packages.ensure(t.signal), { code: "FAILED_PRECONDITION" });
});

test("Computer install and update commit only after preparing the VM image", { skip: !mac }, async t => {
  const root = await mkdtemp(join(dir, "image-"));
  const payload = join(root, "payload");
  await mkdir(payload);
  await writeFile(join(payload, "program"), "v2");
  const zip = join(root, "update.zip");
  await exec("/usr/bin/tar", ["-cJf", zip, "-C", payload, "."]);
  const release = { version: "0.0.2", sha256: createHash("sha256").update(await readFile(zip)).digest("hex") };
  let verified, ready = false;
  const packages = new internal.ComputerComponents(root, release, zip, async directory => {
    verified = directory;
  }, async (base, host) => {
    assert.equal(base, root);
    assert.equal(host, join(verified, "dokod Computer.app/Contents/MacOS/dokod-agent-host"));
    if (!ready) throw new Error("missing image");
    await mkdir(internal.agentImage(base), { recursive: true });
  });
  await assert.rejects(packages.ensure(t.signal), /missing image/);
  assert.equal(await packages.current(), undefined);
  const versions = join(root, "components", "computer");
  await mkdir(join(versions, "0.0.1"));
  await assert.rejects(packages.prepareUpdate(t.signal), /missing image/);
  assert.deepEqual(await readdir(versions), ["0.0.1"]);
  ready = true;
  await packages.prepareUpdate(t.signal);
  assert.equal((await packages.current()).version, "0.0.2");
  assert.ok((await stat(join(internal.agentImage(root), ".computer-0.0.2"))).isFile());
  assert.deepEqual((await readdir(versions)).sort(), ["0.0.1", "0.0.2"]);
});

test("Gateway reads only the login PATH and SSH agent socket and tolerates shell startup output", { skip: !mac }, async t => {
  const home = await mkdtemp(join(dir, "login-"));
  await writeFile(join(home, ".zprofile"), 'echo hello; export PATH="$HOME/tool dir:$PATH" SSH_AUTH_SOCK="$HOME/agent.sock" OTHER_VALUE=private\n');
  const env = { HOME: home, PATH: "/usr/bin:/bin", SSH_AUTH_SOCK: "/tmp/fallback" };
  const login = await internal.loginEnvironment(t.signal, "/bin/zsh", env);
  assert.deepEqual(Object.keys(login).sort(), ["PATH", "SSH_AUTH_SOCK"]);
  assert.ok(login.PATH.startsWith(home + "/tool dir:"));
  assert.equal(login.SSH_AUTH_SOCK, join(home, "agent.sock"));
  assert.deepEqual(await internal.loginEnvironment(t.signal, "/bin/false", env),
    { PATH: "/opt/homebrew/bin:/usr/local/bin:" + env.PATH, SSH_AUTH_SOCK: env.SSH_AUTH_SOCK });
  await writeFile(join(home, ".zshrc"), 'read value || export PATH="/saw-eof:$PATH"');
  assert.match((await internal.loginEnvironment(t.signal, "/bin/zsh", env)).PATH, /^\/saw-eof:/);
  await writeFile(join(home, ".zshrc"), "exec /bin/sleep 9");
  const slow = await internal.loginEnvironment(t.signal, "/bin/zsh", env);
  assert.match(slow.PATH, /^\/opt\/homebrew\/bin:\/usr\/local\/bin:/);
});

test("a Mac opts in to gateway memory pressure handling, and each gateway launch reads the choice again", { skip: !mac, timeout: 30_000 }, async t => {
  const f = await fixture(t);
  const choice = join(f.root, "memory-pressure");
  const stop = new AbortController();
  const log = internal.DaemonLog.open(f.root);
  const run = internal.runGateway({ access: join(f.root, "dokod-access"), gateway: await fixtureGateway(f.root), tools: f.root, root: f.root },
    internal.loginEnvironment(t.signal), join(f.root, "bin"), f.computer, f.configuration, join(f.root, "signing.json"), { attach() {} }, log, AbortSignal.any([t.signal, stop.signal]), internal.keepAwake(log),
    (_, running) => once(running, "abort"));
  t.after(async () => { stop.abort(); await run; });
  let previous;
  const launched = async () => {
    let report;
    await waitFor(async () => {
      report = JSON.parse(await readFile(join(f.root, "gateway-ready.json"), "utf8").catch(() => "{}"));
      return report.pid && report.pid !== previous;
    });
    previous = report.pid;
    return report.memoryPressure;
  };
  const relaunch = () => { process.kill(previous, "SIGTERM"); return launched(); };
  const timings = { criticalDelaySeconds: 10, minDetachedSeconds: 300 };

  assert.equal(await launched(), undefined);
  await writeFile(choice, "observe\n");
  assert.deepEqual(await relaunch(), { mode: "observe", ...timings });
  await writeFile(choice, "enforce");
  assert.deepEqual(await relaunch(), { mode: "enforce", ...timings });
  await writeFile(choice, "off\n");
  assert.equal(await relaunch(), undefined);
  assert.doesNotMatch(await readFile(internal.logPath(f.root), "utf8"), /memory-pressure/);
  // The gateway refuses to start on an unknown mode, so a typo must mean off.
  await writeFile(choice, "private-typo");
  assert.equal(await relaunch(), undefined);
  const text = await readFile(internal.logPath(f.root), "utf8");
  assert.match(text, /gateway: Ignored memory-pressure: expected off, observe or enforce/);
  assert.doesNotMatch(text, /private-typo/);
  await rm(choice);
  assert.equal(await relaunch(), undefined);
});

test("manual enable replaces a deleted saved registration once, without a second click", async t => {
  const { f, start } = await computerFixture(t);
  const owner = await readFile(join(f.computer, "owner.key"));
  f.refuseChannel("COMPUTER_DELETED");
  const state = await start();
  assert.equal(state.channel, "connected");
  assert.equal(state.desired, "online");
  assert.equal(f.requests.filter(r => r.method === "PUT").length, 1);
  assert.notDeepEqual(await readFile(join(f.computer, "owner.key")), owner);
});

test("manual enable survives a transient open before deletion and restores the replacement", async t => {
  const { f, d, start, status } = await computerFixture(t);
  const owner = await readFile(join(f.computer, "owner.key"));
  const next = Promise.withResolvers();
  f.refuseChannel("UNAVAILABLE", next.promise);
  assert.equal((await start()).desired, "online");
  next.resolve("COMPUTER_DELETED");
  await waitFor(async () => !d.service.running || (await status()).channel === "connected");
  assert.equal((await status()).channel, "connected");
  assert.equal((await status()).desired, "online");
  assert.notDeepEqual(await readFile(join(f.computer, "owner.key")), owner);

  await d.service.close();
  await d.service.resume();
  await waitFor(async () => !d.service.running || (await status()).channel === "connected");
  assert.equal((await status()).channel, "connected");
  assert.equal(f.requests.filter(r => r.method === "PUT").length, 1);
});

test("a deletion after enable never causes another enrollment", async t => {
  const { f, d, start, status } = await computerFixture(t);
  await start();
  f.refuseChannel("COMPUTER_DELETED");
  f.streams.at(-1).close("revoked");
  await waitFor(() => !d.service.running);
  assert.equal((await status()).registration.saved, false);
  assert.equal(f.requests.filter(r => r.method === "PUT").length, 0);
});

test("a disconnected Computer cannot replace a deletion after the manual start window", async t => {
  const { f, d, status } = await computerFixture(t);
  const window = new AbortController();
  const next = Promise.withResolvers();
  f.refuseChannel("UNAVAILABLE", next.promise);
  await d.service.start(sessionOf(f), window.signal);
  window.abort();
  next.resolve("COMPUTER_DELETED");
  await waitFor(() => !d.service.running);
  assert.equal((await status()).desired, "standby");
  assert.equal(f.requests.filter(r => r.method === "PUT").length, 0);
});

test("failed replacement after a transient open leaves the Computer disabled", async t => {
  const { f, d, start, status } = await computerFixture(t);
  f.registration.defaultCwd = "";
  const next = Promise.withResolvers();
  f.refuseChannel("UNAVAILABLE", next.promise);
  await start();
  next.resolve("COMPUTER_DELETED");
  await waitFor(() => !d.service.running);
  assert.equal((await status()).desired, "standby");
  assert.equal((await status()).registration.saved, false);
  assert.equal(f.requests.filter(r => r.method === "PUT").length, 1);
});

test("manual enable never loops if the new registration is also deleted", async t => {
  const { f, start, status } = await computerFixture(t);
  f.refuseChannel("COMPUTER_DELETED", "COMPUTER_DELETED");
  await assert.rejects(start(), { code: "FAILED_PRECONDITION" });
  assert.equal(f.requests.filter(r => r.method === "PUT").length, 1);
  assert.equal((await status()).registration.saved, false);
});

test("network diagnostics project child output without addresses, credentials, paths or commands", async t => {
  const root = await mkdtemp(join(dir, "private-"));
  const log = internal.DaemonLog.open(root);
  const { Readable } = await import("node:stream");
  const stream = Readable.from([
    'unstructured secret\n',
    ...["runtime.carrier.keepalive.unanswered", "command_gateway.session.closed"].map(event =>
      JSON.stringify({ event, carrier_id:"secret", dial_id:"secret", conn_id:"secret", cwd:"/Users/secret",
        remote_addr:"127.0.0.1", error:"secret", ping_elapsed_ms:10001, active_streams:4, argv0:"secret" }) + "\n"),
    '{"event":"secret","msg":"secret"}\n',
  ]);
  log.capture("gateway", stream);
  await once(stream, "end");
  log.error("control", new Error("secret"));
  const text = await readFile(internal.logPath(root), "utf8");
  assert.doesNotMatch(text, /secret|127\.0\.0\.1|Users/);
  const records = text.split("\n").filter(line => line.includes("gateway: {")).map(line => JSON.parse(line.split("gateway: ")[1]));
  assert.equal(records[0].ping_elapsed_ms,10001);
  assert.ok(records[0].carrier_id);
  assert.equal(records[0].carrier_id, records[1].dial_id);
  assert.equal(records[1].active_streams,4);
});

test("Owner diagnostics allowlist timeline events and redact private fields", () => {
  const { alias, ownerRecord } = internal;
  const peer = "private-peer-id";
  assert.deepEqual(ownerRecord({
    type: "event", event: "connection_opened", connection: 0, peer, side: "dial", candidates: 2,
    address: "192.0.2.1", token: "private-token",
  }), { event: "owner.connection_opened", connection: 0, peer: alias(peer), side: "dial", candidates: 2 });
  assert.deepEqual(ownerRecord({
    type: "event", event: "path_opened", connection: 0, path: "path_1-v4", kind: "direct_v4",
  }), { event: "owner.path_opened", connection: 0, path: "path_1-v4", kind: "direct_v4" });
  assert.deepEqual(ownerRecord({
    type: "event", event: "connection_closed", connection: 0, reason: "timed_out",
  }), { event: "owner.connection_closed", connection: 0, reason: "timed_out" });
  assert.deepEqual(ownerRecord({
    type: "event", event: "path_closed", connection: -1, path: "192.0.2.1", kind: "private-kind",
    peer: {}, side: "private-side", candidates: "2", tx_bytes: 2 ** 53, rx_bytes: 1.5, rtt_ms: 0, reason: "private-reason",
  }), { event: "owner.path_closed", rtt_ms: 0 });
  for (const path of ["[::1]:4321", "a".repeat(33), "/Users/secret"]) {
    assert.deepEqual(ownerRecord({ type: "event", event: "path_selected", path }), { event: "owner.path_selected" });
  }
  for (const frame of [null, "path_opened", [], { event: "path_opened" },
    { type: "reply", event: "path_opened" }, { type: "event", event: "private-event" }]) {
    assert.equal(ownerRecord(frame), undefined);
  }
});

test("Owner path timeline reaches daemon diagnostics alongside address replies", async t => {
  const f = await fixture(t);
  const file = join(f.root, "owner.log");
  tunnelTestLog(t, file);
  await writeFile(file + ".events", JSON.stringify([
    { type: "event", event: "connection_opened", connection: 7, peer: "private-peer-id", side: "owner", candidates: 3 },
    { type: "event", event: "path_selected", connection: 7, path: "p1", kind: "relay", remote_addr: "192.0.2.1" },
    { type: "event", event: "private-event", connection: 7 },
    { type: "event", event: "path_closed", connection: 7, path: "p1", kind: "relay", rtt_ms: 12, tx_bytes: 456, rx_bytes: 789,
      sent_packets: 40, lost_packets: 3, congestion_events: 2, cwnd: 14720 },
  ]));
  const log = internal.DaemonLog.open(f.root);
  const stop = new AbortController();
  const trace = new internal.NetworkDiagnostics(log, f.config.dokodOrigin, stop.signal);
  const reports = [];
  const owner = internal.runOwner(fixtureTunnel, f.computer, join(dir, "owner-timeline.sock"), f.configuration,
    log, stop.signal, () => {}, async addresses => { reports.push(addresses); });
  t.after(async () => { stop.abort(); await owner.done; trace.close(); });

  await waitFor(() => reports.length === 1);
  log.flushNetwork();
  const events = (await diagnosticEvents(f.root)).filter(e => e.event.startsWith("owner."));
  assert.deepEqual(events.map(e => e.event), ["owner.connection_opened", "owner.path_selected", "owner.path_closed"]);
  assert.ok(events.every(e => e.run === events[0].run && e.run && e.connection === 7));
  assert.equal(events[0].peer, internal.alias("private-peer-id"));
  assert.deepEqual(events.slice(1).map(e => [e.path, e.kind]), [["p1", "relay"], ["p1", "relay"]]);
  assert.deepEqual([events[2].rtt_ms, events[2].tx_bytes, events[2].rx_bytes], [12, 456, 789]);
  // What this side sent and lost on the path, so a slow path can be told from a lossy one.
  assert.deepEqual([events[2].sent_packets, events[2].lost_packets, events[2].congestion_events, events[2].cwnd], [40, 3, 2, 14720]);
  assert.doesNotMatch(await readFile(internal.logPath(f.root), "utf8"), /private-peer-id|private-event|192\.0\.2\.1/);
  assert.deepEqual(reports, [["127.0.0.1:43000"]]);
});

test("network diagnostics bound flaps, retain five minutes and separate service recovery", async t => {
  let now = 0;
  const events = [], probes = [];
  const log = {network: line => events.push(JSON.parse(line))};
  const trace = new internal.NetworkDiagnostics(log, "https://app.dokod.ai", t.signal, {
    now: () => now, probe: async (target, signal) => {
      probes.push([target.origin, signal]);
      return { status: probes.length === 1 ? 503 : 200 };
    },
  });
  t.after(() => trace.close());
  trace.service("workspace", true);
  trace.sample();
  now = 310000;
  trace.sample();
  trace.service("workspace", false);
  trace.begin();
  trace.lost("idle");
  for (let i = 0; i < 1000; i++) {
    trace.begin();
    trace.lost("eof");
  }
  await delay(10);
  assert.equal(probes.length, 2);
  assert.notEqual(probes[0][0], probes[1][0]);
  assert.ok(probes[0][1] instanceof AbortSignal);
  assert.ok(events.length < 90);
  const before = events.find(e => e.event === "before");
  assert.ok(before.incident);
  assert.equal(before.workspace, false);
  assert.equal(before.host, "unknown");
  assert.equal(before.samples.length, 1);
  assert.equal(events.find(e => e.event === "probe" && e.target === "entry").status, 503);
  now += 2400;
  trace.begin();
  trace.connected("secret");
  now += 600;
  trace.service("workspace", true);
  const recovered = events.find(e => e.event === "connected");
  assert.equal(recovered.reconnect_ms, 2400);
  assert.equal(recovered.workspace, false);
  assert.equal(recovered.incident, before.incident);
  assert.equal(events.at(-1).down_ms, 3000);
  assert.doesNotMatch(JSON.stringify(events), /secret/);
});

test("network diagnostics keep a rotation to one line unless the next stream fails to open", t => {
  let now = 0;
  const events = [];
  const trace = new internal.NetworkDiagnostics({network: line => events.push(JSON.parse(line))}, "http://localhost", t.signal,
    {now: () => now});
  t.after(() => trace.close());
  trace.begin();
  trace.connected("first");
  events.length = 0;
  now = 55000;
  trace.lost("lifetime", 0);
  trace.begin();
  now = 55300;
  trace.connected("second");
  assert.deepEqual(events.map(e => e.event), ["rotated"]);
  const [rotated] = events.splice(0);
  assert.deepEqual([rotated.generation, rotated.lifetime_ms, rotated.open_ms, rotated.reconnect_ms], [2, 55000, 300, 300]);
  assert.equal(rotated.connection, internal.alias("second"));

  now = 110300;
  trace.lost("lifetime", 0);
  trace.begin();
  now = 120300;
  trace.lost("open_timeout", 500);
  now = 120800;
  trace.begin();
  now = 121000;
  trace.connected("third");
  const line = events.filter(e => ["closed", "opening", "connected", "rotated"].includes(e.event));
  assert.deepEqual(line.map(e => [e.event, e.reason, e.generation, e.mono_ms]), [
    ["closed", "lifetime", 2, 110300], ["closed", "open_timeout", 3, 120300],
    ["opening", undefined, 4, 120800], ["connected", undefined, 4, 121000],
  ]);
  assert.equal(line[0].connection, internal.alias("second"));
  assert.equal(line[0].incident, undefined);
  assert.ok(line[1].incident);
  assert.equal(line[3].reconnect_ms, 10700);

  events.length = 0;
  trace.lost("lifetime", 0);
  trace.close();
  assert.equal(events.find(e => e.event === "closed").reason, "lifetime");
});

test("network diagnostics count dropped events by type", t => {
  let now = 0;
  const events = [];
  const trace = new internal.NetworkDiagnostics({network: line => events.push(JSON.parse(line))}, "http://localhost", t.signal,
    {now: () => now});
  t.after(() => trace.close());
  for (let i = 0; i < 9; i++) trace.rpc("call", "PutFile", 1, 0, "concurrency_limit");
  for (let i = 0; i < 7; i++) trace.rpc("call", "PutFile", 1, 6000);
  trace.sample();
  trace.sample();
  assert.deepEqual(events.filter(e => e.suppressed).map(e => [e.event, e.suppressed]),
    [["rpc.slow", { "rpc.failed": 3 }], ["sample", { "rpc.slow": 1 }]]);
});

test("network diagnostics record the size of a finished upload only", async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  const recorded = [];
  const trace = { rpc: (...args) => recorded.push([args[1].split("/").pop(), args[4], args[5]]), current: 1 };
  for (const name of ["begin", "posting", "received", "connected", "lost", "result"]) trace[name] = () => {};
  const replies = {
    done: { status: "ok", sizeBytes: "8388608" }, empty: { status: "ok" },
    same: { status: "skipped", sizeBytes: "12" }, odd: { status: "ok", sizeBytes: "private" },
  };
  const run = f.mockNode(stop.signal, async ({ request }) => ({ reply: replies[request.path] }), undefined, trace);
  try {
    const stream = await f.stream();
    for (const path of Object.keys(replies)) {
      stream.send(call(path, "PutFile", { path }));
      await waitFor(() => f.results().some(r => r.call_id === path));
    }
    stream.send(call("read", "ReadFile", { path: "done" }));
    await waitFor(() => f.results().length === 5);
  } finally {
    stop.abort();
    await run;
  }
  assert.deepEqual(recorded, [["PutFile", undefined, 8388608], ["PutFile", undefined, undefined],
    ["PutFile", undefined, undefined], ["PutFile", undefined, undefined], ["ReadFile", undefined, undefined]]);
});

test("network diagnostics observe first 503, heartbeat, broken stream and next snapshot", {timeout:10000}, async t => {
  let attempts = 0;
  const stop = new AbortController();
  const server = createServer((req, res) => {
    if (++attempts === 1) { res.writeHead(503); res.end("unavailable"); return; }
    res.writeHead(200, {"content-type":"application/x-ndjson"});
    res.write('{"type":"snapshot","connection_id":"secret","configuration":{}}\n{"type":"noop"}\n');
    if (attempts === 2) setTimeout(() => res.destroy(), 60);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { stop.abort(); server.closeAllConnections(); server.close(); });
  const session = {dokodOrigin:"http://127.0.0.1:"+server.address().port,sessionId:"secret"};
  const events = [];
  const diagnostics = new internal.NetworkDiagnostics({network: line => events.push(JSON.parse(line))}, session.dokodOrigin, stop.signal);
  t.after(() => diagnostics.close());
  const channel = internal.nodeTransport(session, "test", diagnostics).channel(computerEndpoint);
  const states = [];
  await internal.serveNodeChannel({...channel, diagnostics, snapshot: async () => {}, record: state => {
    states.push(state);
    if (states.length === 4) stop.abort();
  }},stop.signal).catch(e => {if (!stop.signal.aborted) throw e;});
  assert.deepEqual(states, ["disconnected","connected","disconnected","connected"]);
  const [first, second] = events.filter(e => e.event === "closed");
  assert.equal(first.path.status,503);
  assert.equal(second.heartbeats,1);
  assert.equal(second.reason,"read");
  assert.equal(typeof second.heartbeat_age_ms,"number");
  const last = events.filter(e => e.event === "connected").at(-1);
  assert.equal(last.generation,3);
  assert.equal(typeof last.reconnect_ms,"number");
  assert.ok(last.connection);
  assert.doesNotMatch(JSON.stringify(events), /secret|computer-credential/);
});

test("network diagnostics distinguish observed path, power and timer delay, ignoring private input", async t => {
  let now = 0;
  const events = [];
  const trace = new internal.NetworkDiagnostics({network: line => events.push(JSON.parse(line))}, "https://dokod.test", t.signal,
    {now: () => now});
  t.after(() => trace.close());
  trace.hostEvent("initial v4 configured");
  trace.hostEvent("interface dual configured");
  trace.hostEvent("route none off");
  trace.hostEvent("sleep");
  now = 12000;
  trace.tick();
  trace.hostEvent("wake");
  trace.hostEvent("route secret secret");
  trace.sample();
  assert.equal(events.at(-1).host, "none");
  assert.equal(events.at(-1).proxy, "off");
  assert.equal(events.at(-1).power, "wake");
  assert.equal(events.at(-1).loop_max_ms,10000);
  assert.equal(events.filter(e => e.event === "route").length,1);
  assert.equal(events.filter(e => e.event === "probe").length,0);
  assert.doesNotMatch(JSON.stringify(events),/secret/);
});

test("network diagnostics report each memory pressure step without commands, paths or raw identifiers", async t => {
  const root = await mkdtemp(join(dir, "pressure-"));
  const log = internal.DaemonLog.open(root);
  const trace = new internal.NetworkDiagnostics(log, "http://localhost", t.signal);
  const { Readable } = await import("node:stream");
  const step = "command_gateway.memory_pressure.";
  const selected = { execution_id: "private-execution", detached_trigger: "DETACHED_TRIGGER_TRANSPORT_LOSS", detached_age_ms: 300001 };
  const stream = Readable.from([
    { event: step + "started", mode: "observe" },
    { event: step + "unavailable", mode: "enforce", error: "private failure" },
    { event: step + "decision", mode: "observe", pressure: "critical", candidate_count: 0, decision: "none" },
    { event: step + "decision", mode: "observe", pressure: "critical", candidate_count: 2, decision: "would_stop", ...selected },
    { event: step + "decision", mode: "enforce", pressure: "critical", candidate_count: 1, decision: "stop", ...selected },
    { event: step + "stop_result", execution_id: "private-execution", result: "exited", duration_ms: 40 },
    { event: step + "stop_result", execution_id: "private-execution", result: "unconfirmed", duration_ms: 30000, error: "context deadline exceeded" },
    { event: step + "cleared", mode: "enforce", pressure: "unknown", critical_ms: 12000 },
    { event: step + "cleared", mode: "private", pressure: "private", decision: "private", result: "private", detached_trigger: "private",
      candidate_count: "private", detached_age_ms: "private", critical_ms: "private" },
  ].map(record => JSON.stringify({ time: "2026-12-22T00:00:00Z", level: "INFO", msg: "private", argv: ["private"], cwd: "/Users/private", ...record }) + "\n"));
  log.capture("gateway", stream);
  await once(stream, "end");
  trace.close();
  const text = await readFile(internal.logPath(root), "utf8");
  assert.doesNotMatch(text, /private|Users/);
  const records = text.trim().split("\n").map(line => JSON.parse(line.split(" network: ")[1])).filter(e => e.event.startsWith(step))
    .map(({ run, seq, mono_ms, generation, time, ...fields }) => ({ ...fields, event: fields.event.slice(step.length) }));
  const { execution_id } = records[3];
  assert.match(execution_id, /^[a-f0-9]{16}$/);
  const chosen = { ...selected, execution_id };
  assert.deepEqual(records, [
    { event: "started", mode: "observe" },
    { event: "unavailable", mode: "enforce", reason: "unknown" },
    { event: "decision", mode: "observe", pressure: "critical", candidate_count: 0, decision: "none" },
    { event: "decision", mode: "observe", pressure: "critical", candidate_count: 2, decision: "would_stop", ...chosen },
    { event: "decision", mode: "enforce", pressure: "critical", candidate_count: 1, decision: "stop", ...chosen },
    { event: "stop_result", execution_id, result: "exited", duration_ms: 40 },
    { event: "stop_result", execution_id, result: "unconfirmed", duration_ms: 30000, reason: "timeout" },
    { event: "cleared", mode: "enforce", pressure: "unknown", critical_ms: 12000 },
    { event: "cleared" },
  ]);
});

test("network diagnostics correlate gateway loss, recovery and bounded after snapshot independently", async t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  let now = 0;
  const log = internal.DaemonLog.open(dir);
  const trace = new internal.NetworkDiagnostics(log, "http://localhost", t.signal, {now: () => now});
  t.after(() => trace.close());
  const { Readable } = await import("node:stream");
  async function session(event, conn_id) {
    const lines = Readable.from([JSON.stringify({ event, conn_id, dial_id:"private", remote_addr:"private" })+"\n"]);
    log.capture("gateway", lines);
    await once(lines, "end");
  }
  trace.begin();
  trace.connected("private");
  await session("command_gateway.session.opened", "old");
  await session("command_gateway.session.closed", "old");
  now = 30000;
  t.mock.timers.tick(30000);
  now = 261770;
  await session("command_gateway.session.opened", "new");
  log.flushNetwork();
  const lines = await readFile(internal.logPath(dir),"utf8");
  assert.doesNotMatch(lines,/private/);
  const events = lines.trim().split("\n").map(line => JSON.parse(line.split("network: ")[1]));
  assert.equal(events.find(e => e.event === "before").trigger, "carrier");
  assert.equal(events.find(e => e.event === "after").control, "connected");
  assert.equal(events.find(e => e.event === "after").session,false);
  const recovered = events.filter(e => e.name === "session").at(-1);
  assert.equal(recovered.down_ms,261770);
  assert.equal(recovered.incident,events.find(e => e.event === "before").incident);
});

test("network diagnostics record an actual blocked event loop without declaring network loss", {timeout: 7000}, async t => {
  const events = [];
  const trace = new internal.NetworkDiagnostics({network: line => events.push(JSON.parse(line))}, "http://localhost", t.signal);
  t.after(() => trace.close());
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3200);
  await waitFor(() => events.some(e => e.event === "loop_delay"), 2000);
  assert.ok(events.find(e => e.event === "loop_delay").lag_ms >= 1000);
  assert.ok(!events.some(e => e.event === "closed" || e.event === "probe"));
});

test("network diagnostics cap queued output and discard overlong child lines before parsing", async () => {
  const root = await mkdtemp(join(dir, "bounded-"));
  const log = internal.DaemonLog.open(root);
  const { Readable } = await import("node:stream");
  const stream = Readable.from(["secret".repeat(4000), '{"event":"command_gateway.session.opened"}\n',
    '{"event":"command_gateway.session.closed","error":"secret"}\n']);
  log.capture("gateway", stream);
  await once(stream, "end");
  for (let i=0; i<5000; i++) log.network(JSON.stringify({seq:i}));
  log.flushNetwork();
  const text = await readFile(internal.logPath(root), "utf8");
  assert.equal(text.match(/network: /g).length,128);
  assert.match(text,/session.closed/);
  assert.doesNotMatch(text,/secret|session.opened/);
});

test("the Mac receives turn activity after the node channel rotates, without an RPC", { timeout: 15_000 }, async t => {
  const f = await fixture(t);
  const stop = new AbortController();
  let pulses = 0;
  const run = f.mockNode(stop.signal, assert.fail, undefined, undefined, () => pulses++);
  try {
    const stream = await f.stream();
    stream.send({ type: "turn_activity" });
    await waitFor(() => pulses === 1);
    const next = f.stream();
    stream.close("lifetime");
    (await next).send({ type: "turn_activity" });
    await waitFor(() => pulses === 2);
    assert.equal(f.results().length, 0);
  } finally {
    stop.abort();
    await run;
  }
});

test("a turn and foreground commands share one idle sleep assertion across gateway restarts", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const log = internal.DaemonLog.open(await mkdtemp(join(dir, "awake-")));
  const events = [];
  log.onComponent = record => events.push(record.held);
  let held = false;
  const awake = internal.keepAwake(log, () => { held = true; return () => { held = false; }; });
  awake.foreground(false);
  assert.equal(held, false);
  // Twelve minutes without running a command.
  for (let n = 0; n < 24; n++) {
    awake.turnActivity();
    t.mock.timers.tick(30_000);
    assert.equal(held, true);
  }
  awake.foreground(true);
  awake.gatewayExited();
  assert.equal(held, true);
  awake.foreground(true);
  t.mock.timers.tick(300_000);
  assert.equal(held, true);
  awake.foreground(false);
  t.mock.timers.tick(299_999);
  assert.equal(held, true);
  t.mock.timers.tick(1);
  assert.deepEqual(events, [true, false]);
  awake.turnActivity();
  t.mock.timers.tick(300_000);
  assert.equal(held, false);
  awake.foreground(true);
  awake.gatewayExited();
  assert.equal(held, false);
  awake.turnActivity();
  awake.close();
  assert.equal(held, false);
});

test("gateway foreground status takes a Mac idle sleep assertion until process exit", {
  skip: process.platform !== "darwin" || process.env.CI === "true",
  timeout: 15_000,
}, async t => {
  const f = await fixture(t);
  const log = internal.DaemonLog.open(f.root);
  const awake = internal.keepAwake(log);
  const stop = new AbortController();
  const programs = await component(f, await fixtureGateway(f.root, true));
  const gateway = internal.runGateway({ ...programs, root: f.root }, internal.loginEnvironment(t.signal),
    join(f.root, "bin"), f.computer, f.configuration, join(f.root, "signing.json"),
    { attach() {} }, log, AbortSignal.any([t.signal, stop.signal]), awake, (_, running) => once(running, "abort"));
  const holder = () => exec("/usr/bin/pgrep", ["-P", String(process.pid), "-x", "caffeinate"]).then(({ stdout }) => stdout.trim(), () => "");
  try {
    let pid;
    while (!(pid = await holder())) await delay(50, undefined, { signal: t.signal });
    assert.equal((await exec("/bin/ps", ["-o", "args=", "-p", pid])).stdout.trim(), `/usr/bin/caffeinate -i -w ${process.pid}`);
    const asserted = new RegExp(`pid ${pid}\\(caffeinate\\).* PreventUserIdleSystemSleep `);
    while (!asserted.test((await exec("/usr/bin/pmset", ["-g", "assertions"])).stdout)) await delay(50, undefined, { signal: t.signal });
  } finally {
    stop.abort();
    await gateway;
  }
  while (await holder()) await delay(50, undefined, { signal: t.signal });
});

test("network diagnostics follow Computer through entry failure, workspace startup and stream recovery", {timeout:15000}, async t => {
  const { f, start } = await computerFixture(t);
  f.refuseChannel("UNAVAILABLE");
  assert.equal((await start()).channel, "disconnected");
  const read = async () => (await readFile(internal.logPath(f.root), "utf8")).split("\n")
    .filter(line => line.includes(" network: ")).map(line => JSON.parse(line.split(" network: ")[1]));
  await waitFor(async () => {
    const events = await read();
    return events.some(e => e.event === "connected") && events.some(e => e.name === "workspace" && e.ready);
  });
  const events = await read();
  assert.ok(events.some(e => e.event === "before" && e.trigger === "control"));
  assert.ok(events.find(e => e.event === "connected").generation >= 2);
  assert.doesNotMatch(JSON.stringify(events), /127\.0\.0|fixture-cookie|computer-credential|alice|node\.json/);
});

async function diagnosticEvents(root) {
  const text = await readFile(internal.logPath(root), "utf8");
  return text.split("\n").filter(line => line.includes(" network: ")).map(line => JSON.parse(line.split(" network: ")[1]));
}

test("VM diagnostics keep original host time, failure stage and stop reason without raw stderr", async t => {
  const root = await mkdtemp(join(dir, "private-"));
  const log = internal.DaemonLog.open(root);
  const trace = new internal.NetworkDiagnostics(log, "http://localhost", t.signal);
  const { Readable } = await import("node:stream");
  const time = "2026-12-23T06:51:51.748Z";
  const stream = Readable.from([
    'Agent VM stopped: secret\n{"msg":"vm.start',
    'ing","version":"sha-' + "a".repeat(40) + '"}\n',
    JSON.stringify({time,msg:"vm.failure",stage:"control_read",reason:"eof",duration_ms:411,
      error:"/Users/secret", request:"secret", method:"/secret", code:"secret", domain:"secret"})+"\n",
    '{"msg":"vm.failure","stage":"activity_reply","reason":"timeout"}\n{"msg":"vm.reconnected","duration_ms":317}\n',
    '{"msg":"vm.vz","failed":true}\n{"msg":"vm.stopped","cause":"failure","duration_ms":125895}\n',
    '{"msg":"vm.unavailable","state":"STATE_FAILED","method":"ReadLogin"}\n',
    '{"msg":"vm.failure","stage":"secret","cause":"secret","reason":"secret","version":"secret","state":"secret"}\n',
  ]);
  log.capture("agent",stream);
  await once(stream,"end");
  trace.rpc("secret", "dokod.agent.v1.AgentService/ReadLogin", 1, 48770);
  trace.rpc("secret", "dokod.agent.v1.AgentService/ReadLogin", 1, 500);
  trace.close();
  const events = await diagnosticEvents(root);
  assert.deepEqual(events.filter(e => e.event === "rpc.slow").map(e => e.duration_ms), [48770]);
  const read = events.find(e => e.stage === "control_read");
  assert.equal(read.time, time);
  assert.equal(read.reason, "eof");
  assert.equal(read.duration_ms, 411);
  assert.equal(read.run, events[0].run);
  assert.ok(events.some(e => e.event === "vm.starting" && e.version === "sha-" + "a".repeat(40)));
  assert.ok(events.some(e => e.stage === "activity_reply" && e.reason === "timeout"));
  assert.ok(events.some(e => e.event === "vm.reconnected" && e.duration_ms === 317));
  assert.ok(events.some(e => e.event === "vm.vz" && e.failed));
  assert.ok(events.some(e => e.event === "vm.stopped" && e.cause === "failure"));
  assert.ok(events.some(e => e.method === "ReadLogin" && e.state === "STATE_FAILED"));
  assert.doesNotMatch(await readFile(internal.logPath(root), "utf8"), /secret|Users/);
});

function telemetryHarness(t) {
  const facts = [];
  const clock = {wall: 1_000_000};
  const log = {network() {}};
  const trace = new internal.NetworkDiagnostics(log, "http://localhost", t.signal, {wall: () => clock.wall});
  t.after(() => trace.close());
  trace.telemetry.report = fact => facts.push(fact);
  const connect = () => { trace.begin(); trace.received(false); trace.connected("c"); };
  return {trace, log, clock, connect, take: () => facts.splice(0)};
}

test("telemetry reports only the breaks of an open channel over 15 seconds, once it is back", t => {
  const {trace, clock, connect, take} = telemetryHarness(t);
  trace.hostEvent("initial v4 off");
  trace.begin();
  trace.received(false);
  trace.lost("snapshot");
  clock.wall += 60_000;
  connect();
  assert.deepEqual(take(), [], "the first connection of a run is no return");

  const broken = (reason, gap, retry) => {
    clock.wall += 5000;
    trace.lost(reason);
    clock.wall += gap;
    if (retry) { trace.begin(); trace.lost(retry); }
    connect();
    return take();
  };
  assert.deepEqual(broken("lifetime", 300), []);
  assert.deepEqual(broken("read", 15_000), []);
  const offline = (reason, offline_ms) => [{offline: {offline_ms, reason}}];
  assert.deepEqual(broken("read", 15_001), offline("network", 15_001));
  // A silent stream ended with its last frame, not when the idle timeout saw it.
  assert.deepEqual(broken("idle", 20_000), offline("network", 25_000));
  assert.deepEqual(broken("shutdown", 20_000, "request"), offline("server", 20_000));
  assert.deepEqual(broken("lifetime", 20_000, "http"), offline("server", 20_000));
  assert.deepEqual(broken("snapshot", 20_000), offline("unknown", 20_000));

  clock.wall += 5000;
  trace.lost("read");
  clock.wall += 60_000;
  trace.close();
  assert.deepEqual(take(), [], "a run that ends offline never came back");
});

test("telemetry tells sleep from a lost network and admits when it cannot", t => {
  const {trace, clock, connect, take} = telemetryHarness(t);
  trace.hostEvent("initial v4 off");
  connect();
  clock.wall += 1000;
  trace.hostEvent("sleep");
  clock.wall += 3_600_000;
  trace.hostEvent("wake");
  trace.lost("read");
  clock.wall += 2000;
  connect();
  assert.deepEqual(take(), [{offline: {offline_ms: 3_603_000, reason: "sleep"}}]);

  trace.lost("read");
  clock.wall += 5000;
  trace.hostEvent("sleep");
  clock.wall += 60_000;
  trace.hostEvent("wake");
  connect();
  assert.deepEqual(take(), [{offline: {offline_ms: 65_000, reason: "sleep"}}]);

  trace.hostEvent("unavailable");
  trace.lost("read");
  clock.wall += 20_000;
  connect();
  assert.deepEqual(take(), [{offline: {offline_ms: 20_000, reason: "unknown"}}]);
});

test("telemetry turns VM lines into one start or one stop", t => {
  const {log, take} = telemetryHarness(t);
  const line = value => { const record = internal.vmRecord(JSON.stringify(value)); if (record) log.onComponent(record); return JSON.parse(JSON.stringify(take())); };
  assert.deepEqual(line({msg: "vm.starting"}), []);
  assert.deepEqual(line({msg: "vm.ready", duration_ms: 4200, prepare_ms: 300, boot_ms: 2400, agent_ready_ms: 1500}),
    [{vm_start: {total_ms: 4200, prepare_ms: 300, boot_ms: 2400, agent_ready_ms: 1500}}]);
  assert.deepEqual(line({msg: "vm.stopped", cause: "failure", step: "boot", duration_ms: 60300, prepare_ms: 300, error: "secret"}),
    [{vm_start: {failed_step: "boot", total_ms: 60300, prepare_ms: 300}}]);
  assert.deepEqual(line({msg: "vm.stopped", cause: "idle", duration_ms: 904200, uptime_ms: 900000, memory_mb: 3100, memory_limit_mb: 8192}),
    [{vm_stop: {reason: "idle", uptime_ms: 900000, memory_mb: 3100, memory_limit_mb: 8192}}]);
  assert.deepEqual(line({msg: "vm.stopped", cause: "shutdown", duration_ms: 900}), [], "a cancelled start");
  assert.deepEqual(line({msg: "vm.stopped", cause: "failure", step: "/Users/secret", duration_ms: 900}), []);
});

test("Computer sends each VM start to dokod once and nothing while it stops", {timeout: 15_000}, async t => {
  const { f, start, d } = await computerFixture(t);
  await start();
  const sent = () => f.requests.filter(r => r.path.endsWith("/report") && (r.body.vm_start || r.body.vm_stop)).map(r => r.body);
  let calls = 0;
  // The host refuses calls until its process answers.
  const prewarm = () => waitFor(async () => {
    const id = "prewarm-" + ++calls;
    f.streams.at(-1).send({...call(id, "", {}), method: "dokod.agentvm.v1.AgentVM/Prewarm"});
    await waitFor(() => f.results().some(r => r.call_id === id));
    return f.results().find(r => r.call_id === id).code === "OK";
  });
  await prewarm();
  await prewarm();
  await waitFor(() => sent().length);
  const { app_version, ...started } = sent()[0];
  assert.ok(app_version);
  assert.deepEqual(started, {vm_start: {total_ms: 900, prepare_ms: 100, boot_ms: 500, agent_ready_ms: 300}});
  await d.call("POST /components/computer/stop");
  assert.equal(sent().length, 1);
});

test("RPC diagnostics distinguish execution failures, expired calls and lost results without logging payloads", async t => {
  const f = await fixture(t);
  const log = internal.DaemonLog.open(f.root);
  const stop = new AbortController();
  const trace = new internal.NetworkDiagnostics(log, f.config.dokodOrigin, stop.signal);
  const run = f.mockNode(stop.signal, async ({request}) => {
    if (request.id === 1) return {connectCode:"unavailable",message:"secret"};
    if (request.id === 2) throw Object.assign(new Error("secret"), {code:"ECONNRESET"});
    if (request.id === 3) return {reply:{failure:{code:"ERROR_CODE_BUSY", message:"secret"}}};
    return {reply:{}};
  }, undefined, trace);
  try {
    const stream = await f.stream();
    const send = id => stream.send({...call("secret-"+id, "", {id, value:"secret"}),
      method:"dokod.agent.v1.AgentService/ReadLogin", deadline_unix_ms:Date.now()+(id===0?-1000:10000)});
    for (let id=0;id<5;id++) send(id);
    await waitFor(() => f.results().length === 4);
    f.resultCodes.push("UNAVAILABLE", "OK", "NOT_FOUND");
    send(5);
    await waitFor(async () => (await diagnosticEvents(f.root)).some(e => e.outcome === "ack" && e.attempts === 2));
    send(6);
    await waitFor(async () => (await diagnosticEvents(f.root)).some(e => e.outcome === "no_caller"));
  } finally {
    stop.abort();
    await run;
    trace.close();
  }
  const events = await diagnosticEvents(f.root);
  const rpc = events.filter(e => e.event === "rpc.failed");
  assert.deepEqual(rpc.map(e => e.reason).sort(), ["ECONNRESET","ERROR_CODE_BUSY","expired_before_dispatch","unavailable"]);
  assert.ok(rpc.every(e => e.method.endsWith("/ReadLogin") && e.duration_ms >= 0 && e.call));
  assert.ok(events.some(e => e.outcome === "no_caller" && e.method.endsWith("/ReadLogin")));
  assert.ok(events.some(e => e.outcome === "ack" && e.reason === "UNAVAILABLE" && e.duration_ms >= 100));
  assert.doesNotMatch(await readFile(internal.logPath(f.root), "utf8"), /secret/);
});

test("runOwner tracks active direct and relay connections and preserves last path on close", { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const work = await mkdtemp(join(dir, "owner-paths-"));
  const socket = join(work, "owner.sock");
  const tunnelLog = join(work, "tunnel.log");
  await writeFile(join(work, "owner.key"), generateKeyPairSync("ed25519").privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32), { mode: 0o600 });
  await writeFile(tunnelLog + ".events", JSON.stringify([
    { type: "event", event: "connection_opened", connection: 1, side: "owner" },
    { type: "event", event: "path_selected", connection: 1, path: "p1", kind: "relay" },
    { type: "event", event: "path_selected", connection: 1, path: "p1b", kind: "relay" },
    { type: "event", event: "path_selected", connection: 2, path: "p2", kind: "direct_v4" },
    { type: "event", event: "path_selected", connection: 1, path: "p3", kind: "direct_v6" },
    { type: "event", event: "connection_closed", connection: 2, reason: "remote" },
    { type: "event", event: "connection_closed", connection: 1, reason: "timed_out" },
  ]));
  const prevLog = process.env.TUNNEL_TEST_LOG;
  process.env.TUNNEL_TEST_LOG = tunnelLog;
  t.after(() => {
    if (prevLog === undefined) delete process.env.TUNNEL_TEST_LOG;
    else process.env.TUNNEL_TEST_LOG = prevLog;
  });
  const log = internal.DaemonLog.open(f.root);
  const stop = new AbortController();
  const seen = [];
  const reportedEvents = [];
  const owner = internal.runOwner(fixtureTunnel, work, socket, f.configuration, log, stop.signal, () => {}, async () => {}, {
    onChange: path => {
      seen.push(path);
    },
    onReport: async event => {
      reportedEvents.push(event);
    },
  });
  try {
    await waitFor(() => seen.length >= 6 && reportedEvents.length >= 5);
    assert.deepEqual(seen, [
      { direct: 0, relay: 1, last: "relay" },
      { direct: 0, relay: 1, last: "relay" },
      { direct: 1, relay: 1, last: "direct" },
      { direct: 2, relay: 0, last: "direct" },
      { direct: 1, relay: 0, last: "direct" },
      { direct: 0, relay: 0, last: "direct" },
    ]);
    assert.deepEqual(reportedEvents[0], { event: "selected", path: "relay" });
    assert.deepEqual(reportedEvents[1], { event: "selected", path: "direct_v4" });
    assert.equal(reportedEvents[2].event, "selected");
    assert.equal(reportedEvents[2].path, "direct_v6");
    assert.equal(typeof reportedEvents[2].punch_ms, "number");
    assert.ok(reportedEvents[2].punch_ms >= 0);
    assert.deepEqual(reportedEvents[3], { event: "closed", path: "direct_v4", reason: "remote" });
    assert.deepEqual(reportedEvents[4], { event: "closed", path: "direct_v6", reason: "timed_out" });
  } finally {
    stop.abort();
    await owner.done;
  }
});
