// Exercise the packaged daemon in a disposable home without registering a
// login item, opening a remote session or touching a developer's installation.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { callDaemon } from "../daemon/src/control-client.ts";
import { socketPath } from "../daemon/src/paths.ts";
import { signedBy, teamId } from "../daemon/src/computer/app.ts";
import { readComponentRelease } from "../daemon/src/computer/release.ts";
import { unpackUpdate } from "../src/app/updater/updater.ts";
import { desktopDaemon } from "../src/computer/daemon.ts";
import { localComputer } from "../src/computer/computer.ts";
import { agentVMLayers } from "./agent-vm-layers.mjs";

const adHoc = process.argv.includes("--ad-hoc");
if (!adHoc) assert.ok(teamId, "DOKOD_APPLE_TEAM_ID is required for signed release verification");
const verifyTeam = adHoc ? null : teamId;
const contents = resolve("release/mac-arm64/dokod.app/Contents");
const program = join(contents, "Helpers/dokod-daemon");
const resources = join(contents, "Resources");
const release = await readComponentRelease(join(resources, "components.json"));
// The app installs only from its own files, so it must carry the complete image.
const archive = join(resources, "computer.tar.xz");
const image = join(resources, "agent-vm");
const { agentVM, workspaceService } = JSON.parse(await readFile("workspace-release.json", "utf8"));
assert.deepEqual((await readdir(image)).sort(), (await agentVMLayers(image)).sort());
assert.equal(createHash("sha256").update(await readFile(join(image, "manifest.json"))).digest("hex"), agentVM.sha256);
const version = JSON.parse(await readFile("package.json")).version;
assert.equal(createHash("sha256").update(await readFile(archive)).digest("hex"), release.sha256);
assert.equal(execFileSync(program, ["--version"], { encoding: "utf8" }).trim(), "dokod-daemon " + version);
execFileSync("codesign", ["--verify", "--strict", "-R=" + signedBy("ai.dokod.mac.daemon", verifyTeam), program]);
const home = await mkdtemp("/tmp/dokod-ci-");
const root = join(home, "Library/Application Support/ai.dokod.mac");
const socket = socketPath(root);
const call = (route, body, signal) => callDaemon(route, body, signal, socket);
const computer = localComputer({
  diskAccess: async () => assert.fail("unexpected permission request"),
  currentSession: () => assert.fail("unexpected sign-in"),
  daemon: desktopDaemon(version, call, () => assert.fail("unexpected login item registration"), root),
});
let child, exited;
try {
  const component = join(home, "component");
  await mkdir(component);
  execFileSync("/usr/bin/tar", ["-xJf", archive, "-C", component]);
  const bundle = join(component, "dokod Computer.app");
  const service = join(bundle, "Contents/MacOS/dokod-workspace-service");
  const host = join(bundle, "Contents/MacOS/dokod-agent-host");
  execFileSync("codesign", ["--verify", "--strict", '-R=identifier "ai.dokod.mac.agent-host"', host]);
  const entitlements = execFileSync("codesign", ["-d", "--entitlements", "-", "--xml", host]);
  assert.deepEqual(JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", "-"], {input: entitlements})),
    {"com.apple.security.virtualization":true});
  const info = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", join(bundle, "Contents/Info.plist")]));
  assert.equal(info.CFBundleDisplayName, "dokod Computer");
  assert.equal(info.CFBundleIdentifier, "ai.dokod.mac.computer");
  assert.ok((await readFile(join(bundle, "Contents/Resources", info.CFBundleIconFile))).length);
  for (const file of [bundle, service, join(bundle, "Contents/MacOS/dokod-access")]) {
    execFileSync("codesign", ["--verify", "--strict", "-R=identifier \"ai.dokod.mac.computer\"", file]);
  }
  const browserCli = join(component, "desktop/dokod-browser");
  execFileSync("codesign", ["--verify", "--strict", '-R=identifier "ai.dokod.mac.browser"', browserCli]);
  assert.match(execFileSync(browserCli, ["--help"], { encoding: "utf8" }), /dokod-browser/);
  assert.equal(execFileSync(service, ["version"], { encoding: "utf8" }).trim(), workspaceService.version);
  // Verify the incoming ZIP layout, both identities and the isolated
  // helper entry before the signed release can reach the update feed.
  if (!adHoc) {
    const archives = (await readdir("release")).filter(name => name.endsWith(".zip"));
    assert.equal(archives.length, 1);
    const unpacked = await mkdtemp(join(home, "incoming-"));
    const incoming = await unpackUpdate(resolve("release", archives[0]), unpacked, home);
    await incoming();
    await rm(unpacked, { recursive: true, force: true });
  }
  const prepare = () => execFileSync(program, ["--prepare-update"], {
    env: { HOME: home, PATH: process.env.PATH }, stdio: "pipe",
  });
  // Incoming updates only prepare installed components. Desktop startup also
  // installs on a fresh Mac.
  const versions = join(root, "components", "computer");
  prepare();
  assert.ok(!existsSync(versions));
  await mkdir(join(versions, "0.0.0"), { recursive: true });
  prepare();
  // Launch only now: a daemon with nothing enabled exits after 15 seconds,
  // and unpacking the image can take longer.
  child = spawn(program, [], { env: { HOME: home, PATH: process.env.PATH }, stdio: "inherit" });
  exited = once(child, "exit");
  const ready = AbortSignal.timeout(30_000);
  let state;
  while (!(state = await computer.status())) {
    assert.equal(child.exitCode, null, "daemon exited before becoming ready");
    await delay(100, undefined, { signal: ready });
  }
  assert.deepEqual(await call("GET /status"), { version, exiting: false });
  assert.deepEqual(state.component, { installed: true, version: release.version, expected: release.version });
  assert.equal(state.registration.saved, false);
  assert.equal(state.desired, "standby");
  assert.equal(state.remoteExecutionAvailable, false);
  const stopped = await computer.stop();
  assert.equal(stopped.component.installed, true);
  const limit = AbortSignal.timeout(5000);
  while (child.exitCode === null) await delay(50, undefined, { signal: limit });
  assert.equal(child.exitCode, 0);
  assert.equal(await computer.status(), null);
  console.log("Verified packaged daemon", version, "computer", release.version);
} finally {
  child?.kill("SIGTERM");
  await exited;
  await rm(home, { recursive: true, force: true });
}

// The signed daemon's resolver must also be available during --prepare-update.
const proxy = join(contents, "Helpers/dokod-proxy");
execFileSync("codesign", ["--verify", "--strict", "-R=" + signedBy("ai.dokod.mac.proxy", verifyTeam), proxy]);
assert.equal(execFileSync("codesign", ["-d", "--entitlements", "-", "--xml", proxy], { encoding: "utf8" }).trim(), "");
