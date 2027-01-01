import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test, { type TestContext } from "node:test";
import { createAuth } from "@dokod/auth";
import { authMessage, connectDesktopAuth } from "./desktop-auth.ts";
import { messages } from "../i18n/messages.ts";
import { authOptions } from "../../../daemon/src/account.ts";

async function fixture(t: TestContext) {
  const stateDir = await mkdtemp(join(tmpdir(), "dokod-desktop-session-"));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const state = { cookie: "legacy", disk: "legacy", expired: [] as string[], accountReads: 0, reloads: 0, events: [] as string[], fail: false,
    /** Server's answer about this version; "offline" is none. */
    admission: "UNAUTHENTICATED", asked: 0 };
  const origin = "https://dokod.test";
  const options = {
    stateDir, accountOrigin: origin, dokodOrigin: origin, appId: "dokod",
    fetch: async (url: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      const send = (data: object) => Response.json({ code: 0, data });
      if (path.endsWith("/logout-web-session")) {
        if (state.fail) throw new TypeError("offline");
        state.events.push("revoke");
        return send({ success: true });
      }
      assert.equal(path, "/v1/account");
      const cookie = new Headers(init?.headers).get("cookie");
      if (cookie === null) {
        state.asked++;
        if (state.admission === "offline") throw new TypeError("offline");
      }
      if (cookie === null || state.admission === "DESKTOP_UPGRADE_REQUIRED") return Response.json({ errmsg: "", code: state.admission });
      state.accountReads++;
      const id = cookie.replace("session_id=test-", "");
      return Response.json({ errmsg: "", code: state.fail || state.expired.includes(id) ? "UNAUTHENTICATED" : "OK",
        data: { id, displayName: "Test", avatarUrl: "" } });
    },
  };
  const connect = async (onSession?: Parameters<typeof connectDesktopAuth>[4]) => {
    const desktop = await connectDesktopAuth(options, {
      async set(value) { state.cookie = value.value; },
      async remove() { state.cookie = ""; },
      async flushStore() { state.disk = state.cookie; },
    }, () => { state.reloads++; }, error => assert.fail(String(error)), onSession);
    t.after(desktop.close);
    return desktop;
  };
  return { state, connect, other: createAuth(options) };
}

async function until(done: () => boolean) {
  for (let i = 0; i < 200 && !done(); i++) await delay(20);
  assert.ok(done());
}

test("Desktop restores the shared account before navigation and follows external logout and switch", async t => {
  const { state, connect, other } = await fixture(t);
  await other.adopt("test-1", t.signal);
  const changes: unknown[] = [];
  const desktop = await connect(session => changes.push(session?.accountId));
  assert.equal((await desktop.currentSession()).accountId, "1");
  assert.deepEqual(changes, ["1"]);
  assert.equal(state.cookie, "test-1");
  // A restarted network service only finds what reached the cookie store on disk.
  assert.equal(state.disk, "test-1");
  assert.equal(state.reloads, 0);
  await other.logout(t.signal);
  await until(() => !state.disk);
  assert.equal(state.cookie, "");
  await assert.rejects(desktop.currentSession(), { code: "UNAUTHENTICATED" });
  await other.adopt("test-2", t.signal);
  await until(() => state.disk === "test-2");
  assert.equal(state.cookie, "test-2");
  assert.equal((await desktop.currentSession()).accountId, "2");
  assert.equal(state.reloads, 2);
  assert.deepEqual(changes, ["1", undefined, "2"]);
  const reads = state.accountReads;
  state.fail = true;
  assert.equal((await desktop.currentSession()).accountId, "2");
  assert.equal(state.accountReads, reads);
  // The page still has account 2 if its watcher is closed during a switch.
  desktop.close();
  state.fail = false;
  await other.logout(t.signal);
  await other.adopt("test-3", t.signal);
  await assert.rejects(desktop.currentSession(), { code: "UNAUTHENTICATED" });
});

test("Desktop ignores old cookies and keeps the shared login when revocation fails", async t => {
  const { state, connect, other } = await fixture(t);
  const desktop = await connect();
  assert.equal(state.cookie, "");
  state.cookie = "test-1";
  await desktop.adopt("test-1", t.signal);
  assert.equal((await other.status(t.signal))?.id, "1");
  state.fail = true;
  await assert.rejects(desktop.logout(t.signal), { code: "NETWORK" });
  assert.deepEqual(state.events, []);
  assert.equal(state.cookie, "test-1");
  assert.equal((await other.readSession())?.accountId, "1");
  state.fail = false;
  await desktop.logout(t.signal);
  assert.deepEqual(state.events, ["revoke"]);
  assert.equal(await other.readSession(), undefined);
  assert.equal(state.cookie, "");
  assert.equal(state.disk, "");
  // The page finishes signing in and out by itself.
  assert.equal(state.reloads, 0);
});

test("a page sign-in reaches this Mac before the page asks about it", async t => {
  const { connect } = await fixture(t);
  const changes: unknown[] = [];
  const desktop = await connect(session => changes.push(session?.accountId));
  await until(() => changes.length === 1);
  const adopted = desktop.adopt("test-1", t.signal);
  assert.equal((await desktop.currentSession()).accountId, "1");
  await adopted;
  await desktop.adopt("test-1", t.signal);
  assert.deepEqual(changes, [undefined, "1"]);
});

test("a page can renew an expired login but never replace a valid one", async t => {
  const { state, connect, other } = await fixture(t);
  await other.adopt("test-1", t.signal);
  const desktop = await connect();
  state.cookie = "test-2";
  await desktop.adopt("test-2", t.signal);
  assert.equal(state.cookie, "test-1");
  assert.equal(state.reloads, 1);
  assert.equal((await desktop.currentSession()).accountId, "1");
  state.expired.push("1");
  state.cookie = "test-2";
  await desktop.adopt("test-2", t.signal);
  assert.equal(state.cookie, "test-2");
  assert.equal(state.reloads, 1);
  assert.equal((await desktop.currentSession()).accountId, "2");
});

test("a sign-in this Mac could not keep also ends on the page", async t => {
  const { state, connect, other } = await fixture(t);
  const desktop = await connect();
  state.cookie = "test-1";
  state.fail = true;
  await assert.rejects(desktop.adopt("test-1", t.signal), error => authMessage(error, messages.en.auth) === messages.en.auth.network);
  assert.equal(state.cookie, "");
  assert.equal(state.reloads, 1);
  assert.equal(await other.readSession(), undefined);
});

test("a version below the minimum gives this Mac no login, and lowering the minimum gives it back", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { state, connect, other } = await fixture(t);
  await other.adopt("test-1", t.signal);
  const changes: unknown[] = [];
  state.admission = "DESKTOP_UPGRADE_REQUIRED";
  const desktop = await connect(session => changes.push(session?.accountId));
  await assert.rejects(desktop.currentSession(), { code: "UNAUTHENTICATED" });
  // Nothing on this Mac ever saw the login, while the page keeps it for after the update.
  assert.deepEqual(changes, [undefined]);
  assert.equal(state.cookie, "test-1");
  // Another login does not get past it either.
  await other.logout(t.signal);
  await until(() => state.cookie === "");
  assert.deepEqual(changes, [undefined]);
  state.admission = "UNAUTHENTICATED";
  await other.adopt("test-2", t.signal);
  await until(() => state.cookie === "test-2");
  assert.equal((await desktop.currentSession()).accountId, "2");
  assert.deepEqual(changes, [undefined, "2"]);
});

test("raising the minimum takes the login from a running app; no answer changes nothing", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { state, connect, other } = await fixture(t);
  await other.adopt("test-1", t.signal);
  const changes: unknown[] = [];
  state.admission = "offline";
  const desktop = await connect(session => changes.push(session?.accountId));
  // An app that starts offline works as before.
  assert.equal((await desktop.currentSession()).accountId, "1");
  const after = async (minutes: number, admission: string) => {
    state.admission = admission;
    const { asked } = state;
    t.mock.timers.tick((minutes - 1) * 60_000);
    await delay(20);
    assert.equal(state.asked, asked);
    t.mock.timers.tick(60_000);
    await until(() => state.asked === asked + 1);
    await delay(20);
  };
  await after(10, "DESKTOP_UPGRADE_REQUIRED");
  assert.deepEqual(changes, ["1", undefined]);
  // A refused app asks every minute, so that a lowered minimum brings it back soon.
  await after(1, "offline");
  assert.deepEqual(changes, ["1", undefined]);
  await assert.rejects(desktop.currentSession(), { code: "UNAUTHENTICATED" });
  await after(1, "UNAUTHENTICATED");
  assert.deepEqual(changes, ["1", undefined, "1"]);
  await after(10, "offline");
  assert.equal((await desktop.currentSession()).accountId, "1");
  // Only the page's own requests decide what the page shows.
  assert.equal(state.reloads, 0);
  desktop.close();
  const { asked } = state;
  t.mock.timers.tick(10 * 60_000);
  await delay(20);
  assert.equal(state.asked, asked);
});

test("a signed-out app asks only when it starts and when someone signs in", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { state, connect, other } = await fixture(t);
  const changes: unknown[] = [];
  await connect(session => changes.push(session?.accountId));
  await until(() => changes.length === 1);
  t.mock.timers.tick(60 * 60_000);
  await delay(20);
  assert.equal(state.asked, 1);
  await other.adopt("test-1", t.signal);
  await until(() => state.asked === 2);
  assert.deepEqual(changes, [undefined, "1"]);
  // Signing out stops it again.
  await other.logout(t.signal);
  await until(() => changes.length === 3);
  t.mock.timers.tick(60 * 60_000);
  await delay(20);
  assert.equal(state.asked, 2);
});

test("a sign-in that Server refuses for the version leaves the update dialog, not an error", async t => {
  const { state, connect, other } = await fixture(t);
  const changes: unknown[] = [];
  const desktop = await connect(session => changes.push(session?.accountId));
  await until(() => changes.length === 1);
  state.admission = "DESKTOP_UPGRADE_REQUIRED";
  state.cookie = "test-1";
  await desktop.adopt("test-1", t.signal);
  assert.equal(state.cookie, "");
  assert.equal(state.reloads, 1);
  assert.deepEqual(state.events, ["revoke"]);
  assert.equal(await other.readSession(), undefined);
  assert.deepEqual(changes, [undefined]);
});

test("Desktop and Daemon share Application Support login state and isolate local workbenches", () => {
  const stateDir = join(homedir(), "Library", "Application Support", "ai.dokod.mac");
  assert.deepEqual(authOptions(), { dokodOrigin: "https://app.dokod.ai", accountOrigin: "https://app.dokod.ai", appId: "dokod", stateDir });
  assert.equal(authOptions("https://app.dokod.ai").stateDir, stateDir);
  assert.notEqual(authOptions("https://dokod.ai").stateDir, stateDir);
  const dev = authOptions("http://localhost:5173");
  assert.ok(dev.stateDir?.startsWith(join(stateDir, "desktop-dev") + "/"));
  assert.notEqual(dev.stateDir, authOptions("http://localhost:5174").stateDir);
  assert.equal(dev.accountOrigin, dev.dokodOrigin);
});

test("custom default origin isolates auth state from official deployment without CONFIG collision", async t => {
  const customOrigin = "https://app.corp.example";
  const output = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { authOptions } from "./daemon/src/account.ts";
       console.log(JSON.stringify({
         defaultOpts: authOptions(),
         explicitCustom: authOptions(${JSON.stringify(customOrigin)}),
         official: authOptions("https://app.dokod.ai"),
         otherCustom: authOptions("https://other.corp.example"),
       }));`,
    ],
    {
      env: { ...process.env, DOKOD_DEFAULT_APP_ORIGIN: customOrigin },
      encoding: "utf8",
    },
  );
  const { defaultOpts, explicitCustom, official, otherCustom } = JSON.parse(output);
  const supportDir = join(homedir(), "Library", "Application Support", "ai.dokod.mac");
  assert.equal(official.stateDir, supportDir);
  assert.equal(defaultOpts.dokodOrigin, customOrigin);
  assert.equal(defaultOpts.stateDir, explicitCustom.stateDir);
  assert.ok(defaultOpts.stateDir.startsWith(join(supportDir, "desktop-dev") + "/"));
  assert.notEqual(defaultOpts.stateDir, official.stateDir);
  assert.notEqual(defaultOpts.stateDir, otherCustom.stateDir);

  const root = await mkdtemp(join(tmpdir(), "dokod-custom-origin-auth-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const officialOpts = authOptions("https://app.dokod.ai", root);
  const customOpts = authOptions(customOrigin, root);
  assert.equal(officialOpts.stateDir, root);
  assert.notEqual(customOpts.stateDir, root);

  await writeFile(
    join(officialOpts.stateDir!, "auth.json"),
    JSON.stringify({
      dokodOrigin: "https://app.dokod.ai",
      accountOrigin: "https://app.dokod.ai",
      appId: "dokod",
      accountId: "official-user",
      sessionId: "official-session",
    }),
    { mode: 0o600 },
  );

  const officialAuth = createAuth(officialOpts);
  const customAuth = createAuth({
    ...customOpts,
    fetch: async () => Response.json({
      code: "OK",
      errmsg: "",
      data: { id: "corp-user", displayName: "Corp User" },
    }),
  });

  // Switching to a custom default deployment must not fail with CONFIG on the official auth.json.
  assert.equal(await customAuth.readSession(), undefined);
  await customAuth.adopt("corp-session", t.signal);
  assert.equal((await customAuth.readSession())?.accountId, "corp-user");
  assert.equal((await officialAuth.readSession())?.accountId, "official-user");
});

const legacy = { dokodOrigin: "https://dokod.ai", accountOrigin: "https://dokod.ai", appId: "dokod" };

async function upgradeFixture(t: TestContext) {
  const stateDir = await mkdtemp(join(tmpdir(), "dokod-auth-upgrade-"));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const active = join(stateDir, "auth.json");
  const pending = join(stateDir, "auth.pending.json");
  const revoked: string[] = [];
  let cookie = "";
  let offline = false;
  const options = { ...authOptions(), stateDir, fetch: async (target: RequestInfo | URL, init?: RequestInit) => {
    if (String(target) === "https://app.dokod.ai/v1/account") return Response.json({ code: "UNAUTHENTICATED", errmsg: "" });
    assert.equal(String(target), "https://app.dokod.ai/api/account/auth/v1/logout-web-session");
    if (offline) throw new TypeError("offline");
    revoked.push(new Headers(init?.headers).get("cookie")!);
    return Response.json({ code: 0, data: { success: true } });
  } };
  const connect = async () => {
    const desktop = await connectDesktopAuth(options, {
      async set(value) { cookie = value.value; },
      async remove() { cookie = ""; },
      async flushStore() {},
    }, () => {}, error => assert.fail(String(error)));
    t.after(desktop.close);
    return desktop;
  };
  return { active, pending, connect, revoked, cookie: () => cookie, setOffline(value: boolean) { offline = value; } };
}

test("upgrading requires sign-in again and retains pending revocation across network failure", async t => {
  const f = await upgradeFixture(t);
  await writeFile(f.active, JSON.stringify({ ...legacy, accountId: "42", sessionId: "active-42" }), { mode: 0o600 });
  await writeFile(f.pending, JSON.stringify({ ...legacy, sessionId: "pending-42" }), { mode: 0o600 });
  const desktop = await f.connect();
  assert.equal(f.cookie(), "");
  await assert.rejects(readFile(f.active), { code: "ENOENT" });
  await assert.rejects(desktop.currentSession(), { code: "UNAUTHENTICATED" });
  f.setOffline(true);
  await assert.rejects(desktop.adopt("new", t.signal), { code: "NETWORK" });
  assert.equal(JSON.parse(await readFile(f.pending, "utf8")).sessionId, "pending-42");
  f.setOffline(false);
  await desktop.logout(t.signal);
  assert.deepEqual(f.revoked, ["session_id=pending-42"]);
  await assert.rejects(readFile(f.pending), { code: "ENOENT" });
});

test("a pending-only production session survives the domain change until revocation", async t => {
  const f = await upgradeFixture(t);
  await writeFile(f.pending, JSON.stringify({ ...legacy, sessionId: "pending-42" }), { mode: 0o600 });
  const desktop = await f.connect();
  assert.equal(f.cookie(), "");
  assert.deepEqual(f.revoked, []);
  await desktop.logout(t.signal);
  assert.deepEqual(f.revoked, ["session_id=pending-42"]);
  await assert.rejects(readFile(f.pending), { code: "ENOENT" });
});

test("production startup leaves unrelated deployments and applications untouched", async t => {
  for (const change of [{ appId: "other" }, { accountOrigin: "https://other.test" }, { dokodOrigin: "https://other.test" }]) {
    const f = await upgradeFixture(t);
    const record = JSON.stringify({ ...legacy, ...change, accountId: "42", sessionId: "other-42" });
    for (const file of [f.active, f.pending]) await writeFile(file, record, { mode: 0o600 });
    await assert.rejects(f.connect(), { code: "CONFIG" });
    for (const file of [f.active, f.pending]) assert.equal(await readFile(file, "utf8"), record);
    assert.deepEqual(f.revoked, []);
  }
});
