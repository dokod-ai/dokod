import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { launchUserAgent, renderLaunchAgentPlist, type LoginItemService } from "./launch-agent.ts";

const label = "ai.dokod.mac.daemon";
const plistName = `${label}.plist`;
const program = "/Applications/dokod.app/Contents/Helpers/dokod-daemon";
const domain = "gui/501";
const service = `${domain}/${label}`;

const launchctlError = (code: number, stderr: string) => Object.assign(new Error(stderr), { code, stderr });

async function fixture(t: TestContext, onRun?: (args: string[]) => void | Promise<void>) {
  const home = await mkdtemp(join(tmpdir(), "dokod-launch-agent-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const directory = join(home, "Library", "LaunchAgents");
  const path = join(directory, plistName);
  const calls: string[][] = [];
  const signal = new AbortController().signal;
  const launch = (previous?: LoginItemService) => launchUserAgent(signal, {
    previous,
    home, program, uid: 501,
    async run(file, args, options) {
      assert.equal(file, "/bin/launchctl");
      assert.equal(options.signal, signal);
      calls.push(args);
      await onRun?.(args);
    },
  });
  return { directory, path, calls, launch, stamp: join(home, "Library/Caches/ai.dokod.mac/login-item-version") };
}

test("renders the launchd plist and escapes XML characters in the program path", () => {
  const xml = renderLaunchAgentPlist(`/Applications/dokod & <dev> "test's".app/Contents/Helpers/dokod-daemon`);
  assert.match(xml, new RegExp(`<key>Label</key><string>${label}</string>`));
  assert.match(xml, /<key>AssociatedBundleIdentifiers<\/key><array><string>ai\.dokod\.mac<\/string><\/array>/);
  assert.match(xml, /<key>ProgramArguments<\/key><array><string>\/Applications\/dokod &amp; &lt;dev&gt; &quot;test&apos;s&quot;\.app\/Contents\/Helpers\/dokod-daemon<\/string><\/array>/);
  assert.match(xml, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(xml, /<key>KeepAlive<\/key><dict><key>SuccessfulExit<\/key><false\/><\/dict>/);
  assert.match(xml, /<key>ProcessType<\/key><string>Interactive<\/string>/);
  assert.match(xml, /<key>ExitTimeOut<\/key><integer>60<\/integer>/);
});

test("writes and loads the plist on first use", async t => {
  const { directory, path, calls, launch } = await fixture(t, async ([command]) => {
    if (command === "bootout") throw launchctlError(3, "Boot-out failed: 3: No such process");
    if (command === "bootstrap") assert.equal(await readFile(path, "utf8"), renderLaunchAgentPlist(program));
  });

  await launch();

  assert.deepEqual(calls, [["bootout", service], ["bootstrap", domain, path]]);
  assert.deepEqual(await readdir(directory), [plistName]);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
});

test("kickstarts an unchanged job without rewriting its plist", async t => {
  const { directory, path, calls, launch } = await fixture(t);
  await mkdir(directory, { recursive: true });
  await writeFile(path, renderLaunchAgentPlist(program));
  const { ino } = await stat(path);

  await launch();

  assert.deepEqual(calls, [["kickstart", service]]);
  assert.equal((await stat(path)).ino, ino);
});

test("bootstraps an unchanged job when kickstart reports the service missing", async t => {
  const { directory, path, calls, launch } = await fixture(t, ([command]) => {
    if (command === "kickstart") throw launchctlError(113, `Could not find service "${label}" in domain for user gui: 501`);
  });
  await mkdir(directory, { recursive: true });
  await writeFile(path, renderLaunchAgentPlist(program));

  await launch();

  assert.deepEqual(calls, [["kickstart", service], ["bootstrap", domain, path]]);
});

test("waits for bootout teardown before replacing the plist and bootstrapping a moved app", async t => {
  let prints = 0;
  const previous = renderLaunchAgentPlist(program.replace("/Applications", "/Other Applications"));
  const { directory, path, calls, launch } = await fixture(t, async ([command]) => {
    if (command === "print") {
      assert.equal(await readFile(path, "utf8"), previous);
      if (++prints === 1) return;
      throw launchctlError(113, `Could not find service "${label}" in domain for user gui: 501`);
    }
    if (command === "bootstrap") assert.equal(await readFile(path, "utf8"), renderLaunchAgentPlist(program));
  });
  await mkdir(directory, { recursive: true });
  await writeFile(path, previous);

  await launch();

  assert.deepEqual(calls, [
    ["bootout", service], ["print", service], ["print", service], ["bootstrap", domain, path],
  ]);
  assert.equal(await readFile(path, "utf8"), renderLaunchAgentPlist(program));
});

test("keeps the old plist on bootout failure and recovers on bootstrap failure", async t => {
  const bootoutFailed = launchctlError(1, "Operation not permitted");
  const bootstrapFailed = launchctlError(5, "Bootstrap failed: 5: Input/output error");
  let bootouts = 0;
  let bootstraps = 0;
  const previous = renderLaunchAgentPlist(program.replace("/Applications", "/Other Applications"));
  const { directory, path, calls, launch } = await fixture(t, ([command]) => {
    if (command === "bootout") throw ++bootouts === 1 ? bootoutFailed : launchctlError(3, "No such process");
    if (command === "kickstart") throw launchctlError(113, "Could not find service");
    if (command === "bootstrap" && ++bootstraps === 1) throw bootstrapFailed;
  });
  await mkdir(directory, { recursive: true });
  await writeFile(path, previous);

  await assert.rejects(launch(), error => error === bootoutFailed);
  assert.equal(await readFile(path, "utf8"), previous);

  await assert.rejects(launch(), error => error === bootstrapFailed);
  await launch();

  assert.deepEqual(calls, [
    ["bootout", service],
    ["bootout", service], ["bootstrap", domain, path],
    ["kickstart", service], ["bootstrap", domain, path],
  ]);
  assert.equal(await readFile(path, "utf8"), renderLaunchAgentPlist(program));
});

test("propagates unrelated kickstart failures", async t => {
  const forbidden = launchctlError(1, "Operation not permitted");
  const { directory, path, calls, launch } = await fixture(t, () => { throw forbidden; });
  await mkdir(directory, { recursive: true });
  await writeFile(path, renderLaunchAgentPlist(program));

  await assert.rejects(launch(), error => error === forbidden);
  assert.deepEqual(calls, [["kickstart", service]]);
});

test("an existing user job starts without consulting the bundled service", async t => {
  const { directory, path, calls, launch } = await fixture(t);
  await mkdir(directory, { recursive: true });
  await writeFile(path, renderLaunchAgentPlist(program));
  await launch({
    status: async () => assert.fail("unexpected SMAppService query"),
    unregister: async () => assert.fail("unexpected unregister"),
  });
  assert.deepEqual(calls, [["kickstart", service]]);
});

test("enabled alone does not retire an unloaded user LaunchAgent", async t => {
  const { directory, path, calls, launch } = await fixture(t, ([command]) => {
    if (command === "kickstart") throw launchctlError(113, "Could not find service");
  });
  await mkdir(directory, { recursive: true });
  await writeFile(path, renderLaunchAgentPlist(program));
  await launch({
    status: async () => "enabled",
    unregister: async () => assert.fail("legacy agent shares the label"),
  });
  assert.deepEqual(calls, [["kickstart", service], ["bootstrap", domain, path]]);
});

test("retires a registered app item, waits for release, and only uses the user job thereafter", async t => {
  let pending = true;
  const { path, stamp, calls, launch } = await fixture(t, ([command]) => {
    if (command === "print") {
      if (!pending) throw launchctlError(113, "Could not find service");
      pending = false;
    }
  });
  await mkdir(join(stamp, ".."), { recursive: true });
  await writeFile(stamp, "0.0.30\n");
  const previous: LoginItemService = {
    async status() { calls.push(["status"]); return "enabled"; },
    async unregister() { calls.push(["unregister"]); },
  };
  await launch(previous);
  await launch(previous);
  assert.deepEqual(calls, [
    ["status"], ["unregister"], ["print", service], ["print", service],
    ["bootstrap", domain, path], ["kickstart", service],
  ]);
  assert.equal(await readFile(path, "utf8"), renderLaunchAgentPlist(program));
  await assert.rejects(stat(stamp), { code: "ENOENT" });
});

test("does not bootstrap or override a login item awaiting approval", async t => {
  const { path, calls, launch } = await fixture(t);
  await assert.rejects(launch({
    status: async () => "requires-approval",
    unregister: async () => assert.fail("unexpected unregister"),
  }), /System Settings/);
  assert.deepEqual(calls, []);
  await assert.rejects(stat(path), { code: "ENOENT" });
});

test("preserves the original error and registration on failed cleanup", async t => {
  const { path, stamp, calls, launch } = await fixture(t);
  await mkdir(join(stamp, ".."), { recursive: true });
  await writeFile(stamp, "0.0.29\n");
  const failure = Object.assign(new Error("Operation not permitted"), { code: "login-item" });
  await assert.rejects(launch({
    status: async () => "enabled",
    unregister: async () => { throw failure; },
  }), error => error === failure);
  assert.deepEqual(calls, []);
  assert.equal(await readFile(stamp, "utf8"), "0.0.29\n");
  await assert.rejects(stat(path), { code: "ENOENT" });
});

test("a missing app registration is already retired", async t => {
  const { launch, path, calls } = await fixture(t, ([command]) => {
    if (command === "bootout") throw launchctlError(3, "No such process");
  });
  await launch({
    status: async () => "enabled",
    unregister: async () => { throw Object.assign(new Error("gone"), { code: "not-found" }); },
  });
  assert.deepEqual(calls, [["bootout", service], ["bootstrap", domain, path]]);
});

test("an interrupted upgrade with both files waits for approval and then retires the app item", async t => {
  const { directory, path, stamp, calls, launch } = await fixture(t, ([command]) => {
    if (command === "print") throw launchctlError(113, "Could not find service");
  });
  await mkdir(directory, { recursive: true });
  await writeFile(path, renderLaunchAgentPlist(program));
  await mkdir(join(stamp, ".."), { recursive: true });
  await writeFile(stamp, "0.0.30\n");
  let approved = false;
  const previous: LoginItemService = {
    status: async () => approved ? "enabled" : "requires-approval",
    async unregister() { calls.push(["unregister"]); },
  };
  await assert.rejects(launch(previous), /System Settings/);
  assert.deepEqual(calls, []);
  assert.equal(await readFile(stamp, "utf8"), "0.0.30\n");
  approved = true;
  await launch(previous);
  assert.deepEqual(calls, [["unregister"], ["print", service], ["bootstrap", domain, path]]);
  await assert.rejects(stat(stamp), { code: "ENOENT" });
});
