import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { UpdateState } from "./updater.ts";
import type { AppUpdater } from "electron-updater";
import { DaemonUnavailableError } from "../../../daemon/src/control-client.ts";
import { desktopDaemon } from "../../computer/daemon.ts";

// electron-updater is a CommonJS package with no default export, and it stays
// external in the bundle, so a named ESM import crashes the main process on
// startup. This imports the module the same way the built app does.
const updater = await import("./updater.ts");

test("更新模块能在 ESM 主进程里加载", () => {
  assert.equal(typeof updater.installUpdater, "function");
});

const feedUrl = updater.defaultFeedUrl ?? "https://dokod.ai/desktop/stable";

test("默认 feed 指向稳定渠道", () => {
  assert.equal(updater.defaultFeedUrl, "https://dokod.ai/desktop/stable");
});

test("未配置 DOKOD_APPLE_TEAM_ID 时解包更新直接拒绝", { skip: Boolean(process.env.DOKOD_APPLE_TEAM_ID) }, async () => {
  await assert.rejects(updater.unpackUpdate("missing.zip", "/tmp/unused"), /DOKOD_APPLE_TEAM_ID/);
});

function fixture(t: test.TestContext, fail?: "prepare" | "late" | "exit" | "install" | "later" | "download" | "signature") {
  const events: string[] = [];
  const states: UpdateState[] = [];
  let downloads = 0;
  let later = fail === "later";
  const electron = Object.assign(new EventEmitter(), {
    setFeedURL() {},
    async checkForUpdates() {
      return { isUpdateAvailable: true, updateInfo: { version: "1.2.3" } };
    },
    async downloadUpdate() {
      downloads++;
      electron.emit("download-progress", { percent: 37.5 });
      if (fail === "download" && downloads === 1) throw new Error("offline");
      return ["desktop.zip"];
    },
    quitAndInstall() {
      events.push("install");
      if (fail === "install") setImmediate(() => electron.emit("error", new Error("native updater")));
    },
  });
  const daemon = desktopDaemon(undefined, async route => {
    if (route === "GET /status") throw new DaemonUnavailableError();
    assert.fail("unexpected request");
  });
  daemon.exit = async () => {
    events.push("exit");
    if (fail === "exit") throw new Error("failed to stop");
  };
  daemon.resume = async () => { events.push("resume"); };
  let staging = "";
  const controller = updater.installUpdater({
    feedUrl, daemon,
    confirm: async () => {
      events.push("prompt");
      if (!later) return true;
      later = false;
      return false;
    },
    onChange: state => states.push(state),
    log: async stage => { events.push("log-" + stage); },
  }, electron as unknown as AppUpdater, async (zip, directory) => {
    assert.equal(zip, "desktop.zip");
    staging = directory;
    if (fail === "signature") throw new Error("invalid signature");
    return async () => {
      const step = events.includes("prompt") ? "late" : "prepare";
      events.push(step);
      if (fail === step) throw new Error("component failed");
    };
  });
  t.after(controller.close);
  return {
    events, daemon, states, controller,
    get downloads() { return downloads; },
    async run() {
      await controller.check();
      await Promise.all([controller.download(), controller.download(), controller.restart()]);
      if (fail === "install") await new Promise(resolve => setImmediate(resolve));
      if (staging) await assert.rejects(stat(staging), { code: "ENOENT" });
    },
  };
}

test("点击才下载，进度来自下载器，稍后仍能再次确认且不重复下载", async t => {
  const f = fixture(t, "later");
  await f.run();
  assert.deepEqual(f.states, [
    { status: "available", version: "1.2.3" },
    { status: "downloading", version: "1.2.3", percent: 0 },
    { status: "downloading", version: "1.2.3", percent: 37.5 },
    { status: "preparing", version: "1.2.3" },
    { status: "ready", version: "1.2.3" },
  ]);
  await f.controller.check();
  await Promise.all([f.controller.restart(), f.controller.restart(), f.controller.download()]);
  assert.equal(f.downloads, 1);
  assert.deepEqual(f.events, ["prepare", "prompt", "prompt", "late", "exit", "install"]);
});

test("先准备组件，再确认，补齐新安装的组件后才停止后台服务并切换", async t => {
  const f = fixture(t);
  await f.run();
  assert.deepEqual(f.events, ["prepare", "prompt", "late", "exit", "install"]);
  await assert.rejects(f.daemon.start(t.signal, async () => {}), {code: "UNAVAILABLE"});
});

test("下载到新客户端时先等当前首装，避免漏掉刚装好的组件", async t => {
  const f = fixture(t);
  const installed = Promise.withResolvers<void>();
  const waiting = Promise.withResolvers<void>();
  Object.defineProperty(f.daemon, "installing", { get() {
    waiting.resolve();
    return installed.promise;
  } });
  const update = f.run();
  await waiting.promise;
  assert.deepEqual(f.events, []);
  installed.resolve();
  await update;
  assert.equal(f.events[0], "prepare");
});

test("组件准备失败和用户选择稍后都不停止后台服务", async t => {
  const failure = fixture(t, "prepare");
  await failure.run();
  assert.deepEqual(failure.events, ["prepare", "log-prepare"]);
  const later = fixture(t, "later");
  await later.run();
  assert.deepEqual(later.events, ["prepare", "prompt"]);
});

for (const failure of ["late", "exit", "install"] as const) {
  test("切换中断时允许继续启动旧版组件 " + failure, async t => {
    const f = fixture(t, failure);
    await f.run();
    assert.deepEqual(f.events.slice(-2), ["log-" + (failure === "late" ? "recheck" : failure), "resume"]);
    assert.equal(f.controller.getState().status, "error");
    assert.equal(f.events.includes("exit"), failure !== "late");
    assert.equal(f.events.includes("install"), failure === "install");
    assert.equal(f.daemon.updating, false);
  });
}

test("后台更新日志只记录失败阶段和错误码", async t => {
  const root = await mkdtemp(join(tmpdir(), "dokod-updates-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  await updater.logUpdateError("prepare", Object.assign(new Error("private command line"), {code: "ENOSPC"}), root);
  const log = await readFile(join(root, "update.log"), "utf8");
  assert.match(log, /prepare failed \(ENOSPC\)/);
  assert.doesNotMatch(log, /private command/);
});

test("系统更新错误同时记录错误域", async t => {
  const root = await mkdtemp(join(tmpdir(), "dokod-updates-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  await updater.logUpdateError("install", Object.assign(new Error("private path"), {code: 8, domain: "SQRLUpdaterErrorDomain"}), root);
  const log = await readFile(join(root, "update.log"), "utf8");
  assert.match(log, /install failed \(SQRLUpdaterErrorDomain 8\)\n/);
  assert.doesNotMatch(log, /private path/);
});

test("定时检查只公布版本，不下载、不提示，不在退出时安装", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const versions: (string | undefined)[] = [];
  const electron = Object.assign(new EventEmitter(), {
    autoDownload: true, autoInstallOnAppQuit: true,
    setFeedURL() {},
    async checkForUpdates() {
      const version = versions.length === 0 ? "1.2.3" : undefined;
      return { isUpdateAvailable: !!version, updateInfo: { version } };
    },
  });
  const controller = updater.installUpdater({
    daemon: desktopDaemon(), feedUrl,
    confirm: async () => assert.fail("unexpected prompt"),
    onChange: state => versions.push(state.version),
  }, electron as unknown as AppUpdater);
  t.after(() => controller.close());
  assert.equal(electron.autoDownload, false);
  assert.equal(electron.autoInstallOnAppQuit, false);
  t.mock.timers.tick(29_999);
  assert.deepEqual(versions, []);
  t.mock.timers.tick(1);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(controller.getState(), { status: "available", version: "1.2.3" });
  t.mock.timers.tick(3600_000 - 30_000);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(controller.getState(), { status: "idle" });
  assert.deepEqual(versions, ["1.2.3", undefined]);
});

test("下载失败后仅点击重试，确认前不退出", async t => {
  const f = fixture(t, "download");
  await f.run();
  assert.deepEqual(f.controller.getState(), { status: "error", version: "1.2.3" });
  assert.deepEqual(f.events, ["log-download"]);
  await f.controller.restart();
  assert.equal(f.downloads, 1);
  await f.controller.download();
  assert.equal(f.downloads, 2);
  assert.deepEqual(f.events.slice(-3), ["late", "exit", "install"]);
});

test("应用验签失败时不准备组件，不提示或安装", async t => {
  const f = fixture(t, "signature");
  await f.run();
  assert.equal(f.controller.getState().status, "error");
  assert.deepEqual(f.events, ["log-prepare"]);
  assert.equal(f.daemon.updating, false);
});

/** Like electron-updater, downloads whatever the last check found. */
function movingFeed(t: test.TestContext, confirm: (version: string) => Promise<boolean> = async () => false) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000_000 });
  const states: UpdateState[] = [];
  const events: string[] = [];
  const feed = { version: "1.2.3" as string | undefined, offline: false, checks: 0, gate: undefined as Promise<void> | undefined };
  let found = "";
  const electron = Object.assign(new EventEmitter(), {
    setFeedURL() {},
    async checkForUpdates() {
      feed.checks++;
      await feed.gate;
      if (feed.offline) {
        const error = new Error("offline");
        electron.emit("error", error);
        throw error;
      }
      if (feed.version) found = feed.version;
      return { isUpdateAvailable: !!feed.version, updateInfo: { version: feed.version } };
    },
    async downloadUpdate() { events.push("download " + found); return [found + ".zip"]; },
    quitAndInstall() { events.push("install"); },
  });
  const daemon = desktopDaemon(undefined, async () => { throw new DaemonUnavailableError(); });
  daemon.exit = async () => {};
  daemon.resume = async () => {};
  const controller = updater.installUpdater({
    daemon, feedUrl,
    confirm: version => { events.push("confirm " + version); return confirm(version); },
    onChange: state => states.push(state),
    log: async stage => { events.push("log-" + stage); },
  }, electron as unknown as AppUpdater, async zip => {
    events.push("unpack " + zip);
    return async () => {};
  });
  t.after(controller.close);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return { feed, states, events, controller, settle };
}

test("点击下载时先重新检查，直接下载最新版，界面和确认框同步显示该版本", async t => {
  const f = movingFeed(t);
  await f.controller.check();
  f.feed.version = "1.2.8";
  await f.controller.download();
  assert.deepEqual(f.events, ["download 1.2.8", "unpack 1.2.8.zip", "confirm 1.2.8"]);
  assert.deepEqual(f.states, [
    { status: "available", version: "1.2.3" },
    { status: "available", version: "1.2.8" },
    { status: "downloading", version: "1.2.8", percent: 0 },
    { status: "preparing", version: "1.2.8" },
    { status: "ready", version: "1.2.8" },
  ]);
});

test("点击下载时检查失败则可重试，版本已撤回则隐藏入口", async t => {
  const f = movingFeed(t);
  await f.controller.check();
  f.feed.offline = true;
  await f.controller.download();
  assert.deepEqual(f.controller.getState(), { status: "error", version: "1.2.3" });
  assert.deepEqual(f.events, ["log-check"]);
  f.feed.offline = false;
  // A background check must not hide the failure before the user sees it.
  await f.controller.check();
  assert.equal(f.controller.getState().status, "error");
  f.feed.version = undefined;
  await f.controller.download();
  assert.deepEqual(f.controller.getState(), { status: "idle" });
  assert.deepEqual(f.events, ["log-check"]);
});

test("已下载待重启时继续检查：同版本保留，有新版本则改为下载新版", async t => {
  const f = movingFeed(t);
  await f.controller.check();
  await f.controller.download();
  await f.controller.check();
  assert.deepEqual(f.controller.getState(), { status: "ready", version: "1.2.3" });
  f.feed.offline = true;
  assert.deepEqual(await f.controller.checkManually(), { kind: "ready", version: "1.2.3" });
  f.feed.offline = false;
  f.feed.version = "1.2.8";
  t.mock.timers.tick(3600_000);
  await f.settle();
  assert.deepEqual(f.controller.getState(), { status: "available", version: "1.2.8" });
  await f.controller.restart();
  assert.ok(!f.events.includes("install"));
  await f.controller.download();
  assert.deepEqual(f.events.slice(-3), ["download 1.2.8", "unpack 1.2.8.zip", "confirm 1.2.8"]);
});

for (const offline of [false, true]) {
  test("点击重启只安装按钮显示的版本，不受进行中的检查影响" + (offline ? "（检查失败）" : ""), async t => {
    let accept = false;
    const f = movingFeed(t, async () => accept);
    await f.controller.check();
    await f.controller.download();
    let release = () => {};
    f.feed.gate = new Promise(resolve => { release = resolve; });
    f.feed.version = "1.2.8";
    f.feed.offline = offline;
    const checking = f.controller.check();
    accept = true;
    f.events.length = 0;
    const restart = f.controller.restart();
    await f.settle();
    release();
    await Promise.all([checking, restart]);
    await f.settle();
    assert.deepEqual(f.events.filter(event => event !== "log-check"), ["confirm 1.2.3", "unpack 1.2.3.zip", "install"]);
    assert.deepEqual(f.controller.getState(), { status: "installing", version: "1.2.3" });
  });
}

test("窗口聚焦和唤醒会补查，五分钟内最多一次，失败后可再试", async t => {
  const f = movingFeed(t);
  f.controller.refresh();
  assert.equal(f.feed.checks, 0, "launch leaves the first check to its timer");
  t.mock.timers.tick(30_000);
  await f.settle();
  assert.equal(f.feed.checks, 1);
  t.mock.timers.tick(5 * 60_000 - 1);
  f.controller.refresh();
  assert.equal(f.feed.checks, 1);
  t.mock.timers.tick(1);
  f.feed.version = "1.2.8";
  f.controller.refresh();
  f.controller.refresh();
  await f.settle();
  assert.equal(f.feed.checks, 2);
  assert.deepEqual(f.controller.getState(), { status: "available", version: "1.2.8" });

  // Focus right after waking fails while the network is still down.
  t.mock.timers.tick(5 * 60_000);
  f.feed.offline = true;
  f.controller.refreshAfterWake();
  f.controller.refresh();
  await f.settle();
  assert.equal(f.feed.checks, 3);
  f.feed.offline = false;
  t.mock.timers.tick(30_000);
  await f.settle();
  assert.equal(f.feed.checks, 4);
});

test("手动检查：最新、发现新版本、检查失败分别如实回答", async t => {
  let answer: "none" | "new" | "offline" | "inactive" = "none";
  const logged: string[] = [];
  const electron = Object.assign(new EventEmitter(), {
    setFeedURL() {},
    async checkForUpdates() {
      if (answer === "offline") throw new Error("offline");
      if (answer === "inactive") return null;
      return { isUpdateAvailable: answer === "new", updateInfo: { version: "1.2.3" } };
    },
  });
  const controller = updater.installUpdater({
    daemon: desktopDaemon(), feedUrl,
    confirm: async () => false, onChange() {}, log: async stage => { logged.push(stage); },
  }, electron as unknown as AppUpdater);
  t.after(controller.close);
  assert.deepEqual(await controller.checkManually(), { kind: "up-to-date" });
  answer = "new";
  assert.deepEqual(await controller.checkManually(), { kind: "available", version: "1.2.3" });
  answer = "offline";
  assert.deepEqual(await controller.checkManually(), { kind: "failed" });
  assert.deepEqual(logged, ["check"]);
  // A failed check keeps what the page already shows.
  assert.deepEqual(controller.getState(), { status: "available", version: "1.2.3" });
  answer = "inactive";
  assert.deepEqual(await controller.checkManually(), { kind: "failed" });
});

test("手动检查遇到进行中或已就绪的更新时不重新下载", async t => {
  const f = fixture(t, "later");
  await f.controller.check();
  const download = f.controller.download();
  assert.deepEqual(await f.controller.checkManually(), { kind: "downloading", version: "1.2.3" });
  await download;
  assert.deepEqual(f.controller.getState(), { status: "ready", version: "1.2.3" });
  assert.deepEqual(await f.controller.checkManually(), { kind: "ready", version: "1.2.3" });
  assert.equal(f.downloads, 1);
});
