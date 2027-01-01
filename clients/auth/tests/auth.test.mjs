import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { AuthError, createAuth } from "@dokod/auth";

const account = { id: "alice", displayName: "Alice", avatarUrl: "" };
const posix = process.platform !== "win32";

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), "dokod-auth-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const state = { revoked: [], account, code: "OK", expired: [], revokeStatus: 200 };
  const server = createServer(async (req, res) => {
    for await (const _ of req);
    function send(data, status = 200) {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    }
    const session = req.headers.cookie.replace("session_id=", "");
    if (req.url.endsWith("/logout-web-session")) {
      state.revoked.push(session);
      return send({ code: 0, data: { success: true } }, state.revokeStatus);
    }
    assert.equal(req.url, "/v1/account");
    if (state.beforeAccount) await state.beforeAccount();
    return send({ code: state.expired.includes(session) ? "UNAUTHENTICATED" : state.code, data: state.account, errmsg: "" });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const deployment = { accountOrigin: origin, dokodOrigin: origin, appId: "dokod" };
  const dir = join(home, ".dokod");
  const options = { ...deployment, stateDir: dir };
  const auth = createAuth(options);
  const file = join(dir, "auth.json");
  const saved = { ...deployment, accountId: account.id, sessionId: "fixture" };
  return { home, dir, deployment, options, auth, state, file, saved };
}

test("two processes share one login, observe atomic changes", { timeout: 15_000 }, async t => {
  const { auth, home, dir, deployment, state, file, saved } = await fixture(t);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (posix) await chmod(dir, 0o755);
  assert.equal(await auth.readSession(), undefined);
  const run = code => promisify(execFile)(process.execPath, ["--input-type=module", "-e",
    'import { createAuth } from "@dokod/auth"; const auth = createAuth(' + JSON.stringify(deployment) + ');' + code],
    { env: { ...process.env, HOME: home, USERPROFILE: home }, signal: t.signal });
  let change = Promise.withResolvers();
  const stop = await auth.watchSession(() => change.resolve(), err => change.reject(err));
  t.after(stop);
  await run('await auth.adopt("fixture", AbortSignal.timeout(8000))');
  await change.promise;
  assert.deepEqual(await auth.readSession(), saved);
  assert.deepEqual(await auth.status(t.signal), account);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), saved);
  if (posix) {
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal((await stat(dir)).mode & 0o777, 0o755);
  }
  change = Promise.withResolvers();
  await run('await auth.logout(AbortSignal.timeout(8000))');
  await change.promise;
  assert.equal(await auth.readSession(), undefined);
  assert.equal(await auth.status(t.signal), undefined);
  await auth.logout(t.signal);
  assert.deepEqual(state.revoked, ["fixture"]);
});

test("a session stays private until dokod confirms its account", async t => {
  const { auth, state, dir } = await fixture(t);
  state.beforeAccount = async () => assert.equal(await auth.readSession(), undefined);
  assert.deepEqual(await auth.adopt("fixture", t.signal), account);
  if (posix) assert.equal((await stat(dir)).mode & 0o777, 0o700);
});

test("a page cannot replace a login that is still valid, only an expired one", async t => {
  const { auth, state } = await fixture(t);
  await auth.adopt("fixture", t.signal);
  await auth.adopt("planted", t.signal);
  assert.equal((await auth.readSession()).sessionId, "fixture");
  state.expired.push("fixture");
  await assert.rejects(auth.status(t.signal), { code: "UNAUTHENTICATED" });
  await auth.adopt("renewed", t.signal);
  assert.equal((await auth.readSession()).sessionId, "renewed");
  await assert.rejects(auth.adopt("not a session; Path=/", t.signal), { code: "INVALID_ACCOUNT" });
});

test("a competing writer cannot replace a login, cancellation releases the lock", async t => {
  const { auth, options, state } = await fixture(t);
  const controller = new AbortController();
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  state.beforeAccount = () => { started.resolve(); return finish.promise; };
  const login = auth.adopt("fixture", controller.signal);
  await started.promise;
  const other = createAuth(options);
  await assert.rejects(other.adopt("other", t.signal), { code: "BUSY" });
  await assert.rejects(other.logout(t.signal), { code: "BUSY" });
  controller.abort();
  await assert.rejects(login, { code: "CANCELED" });
  finish.resolve();
  assert.deepEqual(state.revoked, ["fixture"]);
  assert.equal(await other.readSession(), undefined);
  await other.logout(t.signal);
});

test("a failed atomic commit revokes the session without deleting the conflicting entry", async t => {
  const { auth, file, state } = await fixture(t);
  state.beforeAccount = () => mkdir(file);
  await assert.rejects(auth.adopt("fixture", t.signal), { code: "STORAGE" });
  assert.ok((await stat(file)).isDirectory());
  assert.equal(state.revoked.length, 1);
  await rm(file, { recursive: true });
  await auth.logout(t.signal);
  assert.equal(state.revoked.length, 1);
});

test("failed validation and unavailable revoke are recovered across restarts", async t => {
  const { auth, options, state } = await fixture(t);
  state.code = "UNAVAILABLE";
  state.revokeStatus = 503;
  await assert.rejects(auth.adopt("fixture", t.signal), { code: "CLEANUP_PENDING" });
  assert.equal(await auth.readSession(), undefined);
  await assert.rejects(createAuth(options).adopt("fixture", t.signal));
  state.revokeStatus = 200;
  await createAuth(options).logout(t.signal);
  await createAuth(options).logout(t.signal);
  assert.equal(state.revoked.length, 3);
});

test("a session cannot silently switch accounts or deployments, failed logout is retryable", async t => {
  const { auth, state, options, saved } = await fixture(t);
  await auth.adopt("fixture", t.signal);
  for (const config of [{ appId: "other" }, { dokodOrigin: "https://other.test" }, { accountOrigin: "https://other.test" }]) {
    const other = createAuth({ ...options, ...config });
    await assert.rejects(other.readSession(), { code: "CONFIG" });
    await assert.rejects(other.logout(t.signal), { code: "CONFIG" });
  }
  assert.equal(state.revoked.length, 0);
  state.account = { ...account, id: "bob" };
  await assert.rejects(auth.adopt("fixture", t.signal), { code: "INVALID_ACCOUNT" });
  state.code = "UNAVAILABLE";
  await assert.rejects(auth.adopt("fixture", t.signal), { code: "UNAVAILABLE" });
  state.revokeStatus = 503;
  await assert.rejects(auth.logout(t.signal), { code: "UNAVAILABLE" });
  assert.deepEqual(await auth.readSession(), saved);
  state.revokeStatus = 401;
  await auth.logout(t.signal);
  assert.equal(await auth.readSession(), undefined);
});

test("refuses invalid directories, origins, unsafe or corrupt files without reading another deployment", async t => {
  const { auth, options, dir, file, saved } = await fixture(t);
  assert.throws(() => createAuth({ ...options, appId: undefined }), { code: "CONFIG" });
  assert.throws(() => createAuth({ ...options, stateDir: "relative" }), { code: "CONFIG" });
  assert.throws(() => createAuth({ ...options, accountOrigin: "http://example.com" }), { code: "CONFIG" });
  await mkdir(dir, { mode: 0o700, recursive: true });
  await writeFile(file, "not JSON", { mode: 0o600 });
  await assert.rejects(auth.readSession(), { code: "STORAGE" });
  if (posix) {
    await writeFile(file, JSON.stringify(saved));
    await chmod(file, 0o644);
    await assert.rejects(auth.readSession(), { code: "STORAGE" });
    await chmod(file, 0o600);
    await chmod(dir, 0o777);
    await assert.rejects(auth.readSession(), { code: "STORAGE" });
  }
});

test("another process recovers a killed login without stealing a live lock", { timeout: 12_000 }, async t => {
  const { auth, options, state } = await fixture(t);
  const verifying = Promise.withResolvers();
  state.beforeAccount = () => { verifying.resolve(); return new Promise(() => {}); };
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { createAuth } from "@dokod/auth";
    await createAuth(${JSON.stringify(options)}).adopt("killed", AbortSignal.timeout(8000));
  `], { stdio: ["ignore", "ignore", "inherit"], signal: t.signal });
  t.after(() => child.kill("SIGKILL"));
  const exited = once(child, "exit");
  await verifying.promise;
  await assert.rejects(auth.logout(t.signal), { code: "BUSY" });
  child.kill("SIGKILL");
  await exited;
  state.beforeAccount = undefined;
  const attempts = await Promise.allSettled(Array.from({ length: 6 }, () => auth.adopt("fixture", t.signal)));
  assert.equal(attempts.filter(item => item.status === "fulfilled").length, 1);
  for (const item of attempts) if (item.status === "rejected") assert.equal(item.reason.code, "BUSY");
  assert.deepEqual(await auth.status(t.signal), account);
  assert.deepEqual(state.revoked, ["killed"]);
});

test("network errors are public AuthErrors and leave the session intact", async t => {
  const { options, dir, file, saved } = await fixture(t);
  const auth = createAuth({ ...options, fetch: async () => { throw new Error("unreachable"); } });
  const network = error => error instanceof AuthError && error.code === "NETWORK";
  await mkdir(dir, { mode: 0o700, recursive: true });
  await writeFile(file, JSON.stringify(saved), { mode: 0o600 });
  await assert.rejects(auth.status(t.signal), network);
  await assert.rejects(auth.adopt("fixture", t.signal), network);
  await assert.rejects(auth.logout(t.signal), network);
  assert.deepEqual(await auth.readSession(), saved);
});
