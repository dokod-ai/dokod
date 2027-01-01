import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { computerDirectory, enabled, productionOrigin, setEnabled } from "../../daemon/src/account.ts";
import { SESSION_EXPIRED_MESSAGE, writeSessionExpiredMarker } from "../../daemon/src/computer/session-keeper.ts";
import { installedComputer } from "../../daemon/src/computer/installed.ts";
import { callDaemon, DaemonUnavailableError } from "../../daemon/src/control-client.ts";
import type { ComputerStatus } from "../../daemon/src/computer/control.ts";
import type { Session } from "../../daemon/src/control-contract.ts";
import { launchUserAgent, renderLaunchAgentPlist } from "./launch-agent.ts";
import { desktopDaemon } from "./daemon.ts";
import { localComputer } from "./computer.ts";

const login: Session = {
  dokodOrigin: "https://dokod.test", accountOrigin: "https://account.test",
  appId: "dokod", accountId: "owner", sessionId: "test-session",
};

test("本机未登录时不能开启工作区", async () => {
  const computer = localComputer({
    diskAccess: async () => assert.fail("unexpected permission request"),
    daemon: desktopDaemon(undefined, async () => assert.fail("unexpected daemon request")),
    currentSession: async () => { throw Object.assign(new Error("Signed out"), { code: "UNAUTHENTICATED" }); },
  });
  await assert.rejects(computer.start(), {code: "UNAUTHENTICATED"});
});

async function fixture(t: TestContext, busyChecks = 0) {
  const root = await mkdtemp("/tmp/dokod-desktop-");
  const socket = join(root, "daemon.sock");
  const calls: string[] = [];
  const starts: { automatic?: boolean; prewarm?: boolean }[] = [];
  const state: ComputerStatus = {
    component: { installed: false, expected: "1.0.0" },
    registration: {saved: false}, desired: "standby",
    channel: "stopped", gateway: false, services: { workspace: false, agent: false }, remoteExecutionAvailable: false, log: "",
  };
  const server = createServer(async (req, res) => {
    const route = req.method + " " + req.url;
    calls.push(route);
    let body = "";
    for await (const chunk of req) body += chunk;
    switch (route) {
      case "GET /status": return res.end(JSON.stringify({code: "OK", data: {version: "1.0.0", busy: busyChecks-- > 0}}));
      case "POST /resume": break;
      case "GET /components/computer": break;
      case "POST /components/computer/start":
        starts.push(JSON.parse(body));
        assert.equal(JSON.parse(body).dokodOrigin, login.dokodOrigin);
        assert.equal(JSON.parse(body).accountId, login.accountId);
        state.component.installed = true;
        state.desired = "online";
        state.channel = "connected";
        state.remoteExecutionAvailable = true;
        break;
      case "POST /components/computer/stop":
        state.desired = "standby";
        state.channel = "stopped";
        state.remoteExecutionAvailable = false;
        break;
      default: assert.fail(route);
    }
    res.end(JSON.stringify({code: "OK", data: state}));
  });
  t.after(async () => {
    server.closeAllConnections();
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(root, {force: true, recursive: true});
  });
  const call: typeof callDaemon = (route, data, signal) => callDaemon(route, data, signal, socket);
  const register = async () => {
    calls.push("register");
    server.listen(socket);
    await once(server, "listening");
  };
  const options = {
    root, currentSession: async () => login, daemon: desktopDaemon("1.0.0", call, register, root),
    diskAccess: async () => assert.fail("unexpected permission request"),
  };
  return {options, calls, state, call, register, starts};
}

async function computerInstaller(root: string) {
  const resources = join(root, "Resources");
  const helpers = join(root, "Helpers");
  const installed = join(root, "components/computer/1.0.0");
  await mkdir(resources);
  await mkdir(helpers);
  await writeFile(join(resources, "components.json"), JSON.stringify({
    computer: { version: "1.0.0", url: "https://dokod.test/computer.zip", sha256: "a".repeat(64) },
  }));
  const helper = join(helpers, "dokod-daemon");
  await writeFile(helper, `#!/bin/sh
set -eu
test "$1" = --install-computer
echo 0
echo 68
echo 100
mkdir -p "${installed}"
`, { mode: 0o700 });
  return { resources, helper };
}

test("启动即安装，无需账号、登录项或授权，重开复用本机版本", async t => {
  const { options, calls } = await fixture(t);
  const { resources, helper } = await computerInstaller(options.root);
  await options.daemon.prepareComputer(resources, t.signal);
  assert.ok(await installedComputer(options.root, "1.0.0"));
  await rm(helper);
  await options.daemon.prepareComputer(resources, t.signal);
  await options.daemon.sessionChanged(login);
  assert.equal(await localComputer(options).status(), null);
  assert.deepEqual(calls, []);
});

test("安装中开启只在文件就绪后接入", async t => {
  const { options, calls, register, call } = await fixture(t);
  const { resources } = await computerInstaller(options.root);
  const daemon = desktopDaemon("1.0.0", call, async () => {
    assert.ok(await installedComputer(options.root, "1.0.0"));
    await register();
  }, options.root);
  const client = localComputer({ ...options, daemon });
  const progress: Array<number | null> = [];
  const preparing = daemon.prepareComputer(resources, t.signal, percent => {
    assert.equal(daemon.installProgress, percent);
    progress.push(percent);
  });
  const starting = client.start();
  await preparing;
  assert.deepEqual(progress, [0, 68, 100, null]);
  assert.equal((await starting).desired, "online");
  assert.equal(calls.filter(route => route.endsWith("/start")).length, 1);
});

test("安装中切号不恢复旧账号，保留共享安装", async t => {
  const { options, calls } = await fixture(t);
  const { resources } = await computerInstaller(options.root);
  await setEnabled(computerDirectory(options.root, login), true);
  const preparing = options.daemon.prepareComputer(resources, t.signal);
  const previous = options.daemon.sessionChanged(login);
  const current = options.daemon.sessionChanged({ ...login, accountId: "other" });
  await Promise.all([preparing, previous, current]);
  assert.ok(await installedComputer(options.root, "1.0.0"));
  assert.deepEqual(calls, []);
});

test("后台失败后开启会重试，失败不接入，再次点击可恢复", async t => {
  const { options, calls } = await fixture(t);
  const { resources, helper } = await computerInstaller(options.root);
  const contents = await readFile(helper);
  await writeFile(helper, "#!/bin/sh\necho 12\nexit 1\n");
  const progress: Array<number | null> = [];
  await assert.rejects(options.daemon.prepareComputer(resources, t.signal, value => progress.push(value)));
  const client = localComputer(options);
  await assert.rejects(client.start(), {code: "INSTALL_FAILED"});
  assert.deepEqual(calls, []);
  assert.deepEqual(progress, [12, null, 12, null]);
  await writeFile(helper, contents);
  assert.equal((await client.start()).desired, "online");
  assert.deepEqual(progress.slice(-4), [0, 68, 100, null]);
});

test("读取状态不注册服务，首次开启一次完成安装和上线", async t => {
  const {options, calls} = await fixture(t);
  const client = localComputer(options);
  assert.equal(await client.status(), null);
  assert.deepEqual(calls, []);
  const started = await client.start();
  assert.equal(started.component.installed, true);
  assert.equal(started.desired, "online");
  assert.equal(started.remoteExecutionAvailable, true);
  assert.deepEqual(calls, ["register", "GET /status", "POST /components/computer/start"]);
});

test("主动停止后重开客户端保持待机，再次开启不重复安装", async t => {
  const {options, calls} = await fixture(t);
  const client = localComputer(options);
  await client.start();
  await client.stop();
  const reopened = localComputer(options);
  const stopped = await reopened.status();
  assert.ok(stopped && "component" in stopped && stopped.component.installed);
  assert.equal(stopped?.desired, "standby");
  assert.equal(stopped?.remoteExecutionAvailable, false);
  assert.equal((await reopened.start()).remoteExecutionAvailable, true);
  assert.equal(calls.filter(route => route === "POST /components/computer/start").length, 2);
});

test("新客户端能接管后台状态，断网重连时也能明确停止并保留组件", async t => {
  const {options, calls, state} = await fixture(t);
  await localComputer(options).start();
  const reopened = localComputer(options);
  assert.equal((await reopened.status())?.remoteExecutionAvailable, true);
  assert.equal(calls.length, 4);
  state.channel = "disconnected";
  state.remoteExecutionAvailable = false;
  assert.equal((await reopened.status())?.desired, "online");
  assert.equal((await reopened.stop())?.desired, "standby");
  const stopped = await reopened.status();
  assert.ok(stopped && "component" in stopped && stopped.component.installed);
});

test("安装期间的停止请求不会被后续上线覆盖", async t => {
  const {options, calls, call, register} = await fixture(t);
  const pending = Promise.withResolvers<void>();
  const daemon = desktopDaemon(undefined, async (route, body, signal) => {
    if (route === "POST /components/computer/start") {
      pending.resolve();
      await once(signal!, "abort");
      throw signal!.reason;
    }
    return call(route, body, signal);
  }, register);
  const client = localComputer({ ...options, daemon });
  const cancelled = assert.rejects(client.start(), { name: "AbortError" });
  await pending.promise;
  assert.equal((await client.stop())?.desired, "standby");
  await cancelled;
  assert.deepEqual(calls, ["register", "GET /status", "POST /components/computer/stop"]);
});

test("恢复只看当前账号的开关，退出保留开关，服务未运行时手动关闭仍然生效", async t => {
  const { options, calls } = await fixture(t);
  const directory = computerDirectory(options.root, login);
  await mkdir(directory, {recursive: true, mode: 0o700});
  await setEnabled(directory, true);
  const { daemon } = options;
  await daemon.sessionChanged({ ...login, accountId: "B" });
  assert.deepEqual(calls, []);
  await daemon.sessionChanged(undefined);
  assert.deepEqual(calls, []);
  assert.ok(await enabled(directory));
  await daemon.sessionChanged(login);
  assert.deepEqual(calls, ["register", "GET /status"]);
  await daemon.sessionChanged(login);
  assert.deepEqual(calls.slice(-2), ["GET /status", "POST /resume"]);
  const unavailable = async () => { throw new DaemonUnavailableError(); };
  const disabled = desktopDaemon(undefined, unavailable, unavailable, options.root);
  const offline = localComputer({ ...options, daemon: disabled });
  await assert.rejects(disabled.sessionChanged(login), DaemonUnavailableError);
  assert.deepEqual(await offline.status(), {desired: "online", channel: "stopped", remoteExecutionAvailable: false});
  await offline.stop();
  assert.equal(await offline.status(), null);
  assert.equal(await enabled(directory), false);
});

test("自动恢复和手动开启同时请求启动只替换一次旧 Daemon，使用进程状态等待就绪", async t => {
  const {call, calls, register} = await fixture(t);
  let old = true;
  const daemon = desktopDaemon("1.0.0", (async (route, body, signal) => {
    if (!old) return call(route, body, signal);
    calls.push(route);
    if (route === "GET /status") return { version: "0.0.1" };
    assert.equal(route, "POST /exit");
    old = false;
  }) as typeof callDaemon, register);
  const first = Promise.withResolvers<void>();
  const waiting = daemon.start(t.signal, () => first.promise);
  await daemon.start(t.signal, async () => first.resolve());
  await waiting;
  assert.deepEqual(calls, ["GET /status", "POST /exit", "register", "GET /status"]);
});

test("升级时旧 Daemon 已关闭套接字但仍占用 LaunchAgent，首次唤起落空后自动恢复", { timeout: 5000 }, async t => {
  const { options, calls, call, register } = await fixture(t);
  await setEnabled(computerDirectory(options.root, login), true);
  let old = true;
  let attempts = 0;
  const daemon = desktopDaemon("1.0.0", (async (route, body, signal) => {
    if (!old) return call(route, body, signal);
    calls.push(route);
    if (route === "GET /status") return { version: "0.0.1", exiting: false };
    assert.equal(route, "POST /exit");
    old = false;
  }) as typeof callDaemon, async () => {
    attempts++;
    assert.deepEqual(await localComputer({ ...options, daemon }).status(), {
      desired: "online", channel: "starting", remoteExecutionAvailable: false,
    });
    // launchd can accept multiple kickstarts while the old process still owns the job.
    if (attempts < 3) return;
    await register();
  }, options.root);

  await daemon.sessionChanged(login);
  assert.equal(attempts, 3);
  assert.deepEqual(calls, ["GET /status", "POST /exit", "register", "GET /status"]);
});

test("确认升级时也等待上一个客户端留在 Daemon 的安装", async t => {
  const { options, calls, register } = await fixture(t, 1);
  await register();
  await options.daemon.pauseStarts();
  assert.deepEqual(calls, ["register", "GET /status", "GET /status"]);
});

test("确认升级后等待已开始的安装，暂停新启动，升级失败后可以继续", async t => {
  const {options} = await fixture(t);
  const {daemon} = options;
  const finished = Promise.withResolvers<void>();
  const events: string[] = [];
  const start = daemon.start(t.signal, async () => {
    await finished.promise;
    events.push("installed");
  });
  const paused = daemon.pauseStarts().then(() => events.push("paused"));
  await assert.rejects(daemon.start(t.signal, async () => {}), {code: "UNAVAILABLE"});
  finished.resolve();
  await Promise.all([paused, start]);
  assert.deepEqual(events, ["installed", "paused"]);
  daemon.allowStarts();
  await daemon.start(t.signal, async () => events.push("resumed"));
  assert.equal(events.at(-1), "resumed");
});

test("退出超时后等旧进程消失再启动，不向正在关停的同版进程发请求", async t => {
  const { options, call, register, calls } = await fixture(t);
  await setEnabled(computerDirectory(options.root, login), true);
  let draining = true;
  const daemon = desktopDaemon("1.0.0", (async (route, data, signal) => {
    if (draining) {
      assert.equal(route, "GET /status");
      calls.push("draining");
      draining = false;
      return { version: "1.0.0", exiting: true };
    }
    return call(route, data, signal);
  }) as typeof callDaemon, register, options.root);
  await daemon.sessionChanged(login);
  assert.deepEqual(calls, ["draining", "register", "GET /status"]);
});

test("Daemon 不可用时关闭 Computer 只影响当前账号", async t => {
  const {options} = await fixture(t);
  const disabled = async () => { throw new DaemonUnavailableError(); };
  const daemon = desktopDaemon(undefined, disabled, disabled, options.root);
  await daemon.sessionChanged(login);
  const computer = computerDirectory(options.root, login);
  const another = computerDirectory(options.root, { ...login, accountId: "B" });
  for (const directory of [computer, another]) await setEnabled(directory, true);
  await localComputer({...options, daemon}).stop();
  assert.equal(await enabled(computer), false);
  assert.ok(await enabled(another));
});

test("重复开启复用同一次手动请求", async t => {
  const { options, calls } = await fixture(t);
  const computer = localComputer(options);
  await Promise.all([computer.start(), computer.start()]);
  assert.deepEqual(calls, ["register", "GET /status", "POST /components/computer/start"]);
});

for (const action of ["stop", "cancel", "cancelGuide"] as const) {
  test("授权期间取消接入，不会继续启动 " + action, async t => {
    const { options, calls } = await fixture(t);
    const opened = Promise.withResolvers<void>();
    const computer = localComputer({ ...options, diskAccess: async signal => {
      opened.resolve();
      await once(signal, "abort");
      throw signal.reason;
    }});
    const cancelled = assert.rejects(computer.openDiskSettings(), { name: "AbortError" });
    await opened.promise;
    await computer[action]();
    await cancelled;
    assert.equal(calls.filter(route => route.endsWith("/start")).length, 0);
  });
}

test("查询和修改权限均不触发后台启动", async t => {
  const { options, calls } = await fixture(t);
  await options.daemon.sessionChanged(login);
  const computer = localComputer({ ...options, diskAccess: async (_, interactive) =>
    ({ fullDiskAccess: interactive ? "granted" : "denied" }) });
  assert.equal((await computer.diskAccess()).fullDiskAccess, "denied");
  await computer.openDiskSettings();
  assert.deepEqual(calls, []);
  await setEnabled(computerDirectory(options.root, login), true);
  await computer.openDiskSettings();
  assert.deepEqual(calls, []);
});

function legacyDirectory(root: string, origin: string) {
  const id = createHash("sha256").update(origin + "\0" + login.accountId).digest("hex");
  return join(root, "owners", id, "computer");
}

async function disabledRegistration(t: TestContext, legacyOrigin?: string) {
  const { options, calls } = await fixture(t);
  const dir = legacyOrigin ? legacyDirectory(options.root, legacyOrigin) : computerDirectory(options.root, login);
  await mkdir(join(dir, "agent"), { recursive: true });
  const disk = join(dir, "agent/data.img");
  const binding = join(dir, "node.json");
  const owner = join(dir, "owner.key");
  const node = { path: "/v1/local-computers/mac", credential: "original", configuration: { computerId: "mac" } };
  await writeFile(binding, JSON.stringify(node));
  await writeFile(owner, "owner");
  await writeFile(disk, "disk");
  return { daemon: options.daemon, root: options.root, dir, disk, binding, owner, node, calls };
}

const productionLogin = { ...login, dokodOrigin: productionOrigin, accountOrigin: productionOrigin };

test("本机电脑目录只按账号 ID 计算，工作台域名不参与", () => {
  const id = createHash("sha256").update(login.accountId).digest("hex");
  assert.equal(computerDirectory("/root", login), join("/root", "owners", id, "computer"));
  assert.equal(computerDirectory("/root", login), computerDirectory("/root", productionLogin));
});

test("工作台换域名后，同账号迁移整台电脑并按原开关恢复", async t => {
  const { daemon, root, dir, node, calls } = await disabledRegistration(t, "https://dokod.ai");
  await setEnabled(dir, true);
  const current = computerDirectory(root, productionLogin);
  await daemon.sessionChanged({ ...productionLogin, accountId: "B" });
  await daemon.sessionChanged(login);
  assert.deepEqual(calls, []);
  assert.ok(await enabled(dir));

  await daemon.sessionChanged(productionLogin);
  assert.deepEqual(calls, ["register", "GET /status"]);
  assert.ok(await daemon.isEnabled());
  assert.deepEqual(JSON.parse(await readFile(join(current, "node.json"), "utf8")), node);
  assert.equal(await readFile(join(current, "owner.key"), "utf8"), "owner");
  assert.equal(await readFile(join(current, "agent/data.img"), "utf8"), "disk");
  await assert.rejects(readFile(join(dir, "node.json")), { code: "ENOENT" });
});

test("升级前手动关闭的电脑迁移后仍关闭，用新域名查询原登记", async t => {
  const { daemon, root, calls } = await disabledRegistration(t, "https://dokod.ai");
  const urls: string[] = [];
  await daemon.sessionChanged(productionLogin, async url => {
    urls.push(String(url));
    return Response.json({ code: "OK" });
  });
  assert.deepEqual(urls, [productionOrigin + "/v1/computer/mac"]);
  assert.equal(await enabled(computerDirectory(root, productionLogin)), false);
  assert.deepEqual(calls, []);
});

test("0.0.7 已有电脑时以新目录为准，保留新开关和两边的数据盘", async t => {
  const { daemon, root, dir, disk, node, calls } = await disabledRegistration(t, "https://dokod.ai");
  await setEnabled(dir, true);
  const current = legacyDirectory(root, "https://app.dokod.ai");
  await mkdir(join(current, "agent"), { recursive: true });
  await writeFile(join(current, "agent/data.img"), "new disk");
  await writeFile(join(current, "node.json"), JSON.stringify({ ...node, configuration: { computerId: "new" } }));
  const urls: string[] = [];
  await daemon.sessionChanged(productionLogin, async url => {
    urls.push(String(url));
    return Response.json({ code: "OK" });
  });
  assert.deepEqual(urls, [productionOrigin + "/v1/computer/new"]);
  assert.equal(await daemon.isEnabled(), false);
  const target = computerDirectory(root, productionLogin);
  assert.equal(await readFile(join(target, "agent/data.img"), "utf8"), "new disk");
  await assert.rejects(readFile(join(current, "node.json")), { code: "ENOENT" });
  assert.equal(await readFile(disk, "utf8"), "disk");
  assert.deepEqual(calls, []);
});

test("已有账号目录时忽略旧域名的开关，重复登录不会覆盖", async t => {
  const { daemon, root, disk, calls } = await disabledRegistration(t);
  await setEnabled(legacyDirectory(root, "https://app.dokod.ai"), true);
  await daemon.sessionChanged(productionLogin, async () => Response.json({ code: "OK" }));
  assert.equal(await daemon.isEnabled(), false);
  assert.equal(await readFile(disk, "utf8"), "disk");
  assert.deepEqual(calls, []);
});

test("停用时登录只确认本账号的删除，不拉起服务，保留工作区和共享安装", async t => {
  const { daemon, root, dir, disk, binding, owner, calls } = await disabledRegistration(t);
  const other = computerDirectory(root, { ...login, accountId: "B" });
  await mkdir(other, { recursive: true });
  const kept = [join(other, "owner.key"), join(dir, "user.txt"), join(root, "component")];
  for (const file of kept) await writeFile(file, "keep");
  for (const code of ["OK", "NOT_FOUND", "UNAVAILABLE", "UNAUTHENTICATED", "PERMISSION_DENIED", "offline"]) {
    await daemon.sessionChanged(login, async () => {
      if (code === "offline") throw new Error("offline");
      return Response.json({code, data: { status: "deleting" }});
    });
    assert.equal(await readFile(disk, "utf8"), "disk");
  }
  await daemon.sessionChanged(login, async (url, init) => {
    assert.equal(String(url), login.dokodOrigin + "/v1/computer/mac");
    assert.equal(new Headers(init?.headers).get("cookie"), "session_id=" + login.sessionId);
    return Response.json({code: "COMPUTER_DELETED"});
  });
  for (const file of [disk, binding, owner]) await assert.rejects(readFile(file), { code: "ENOENT" });
  for (const file of kept) assert.equal(await readFile(file, "utf8"), "keep");
  assert.equal(await enabled(dir), false);
  assert.deepEqual(calls, []);
});

test("停用电脑的旧响应不能跨登录、登记变化或手动开启清理数据", async t => {
  for (const change of ["switch", "logout", "rotate", "start"]) {
    const { daemon, disk, binding, node } = await disabledRegistration(t);
    const read = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<Response>();
    const sync = daemon.sessionChanged(login, () => { read.resolve(); return reply.promise; });
    await read.promise;
    if (change === "switch") await daemon.sessionChanged({ ...login, accountId: "B" });
    if (change === "logout") await daemon.sessionChanged();
    if (change === "rotate") await writeFile(binding, JSON.stringify({ ...node, credential: "rotated" }));
    if (change === "start") await daemon.start(t.signal, async () => {});
    reply.resolve(Response.json({code: "COMPUTER_DELETED"}));
    await sync;
    assert.equal(await readFile(disk, "utf8"), "disk");
  }
});

test("自动初始化等待共享安装，切号或退出后不再提交旧账号", async t => {
  const { options, calls } = await fixture(t);
  const client = localComputer(options);
  const ready = Promise.withResolvers<void>();
  const waiting = Promise.withResolvers<void>();
  options.daemon.prepareForStart = async () => { waiting.resolve(); await ready.promise; };
  const init = client.sessionChanged(login);
  await waiting.promise;
  assert.equal((await client.initialization(login.accountId)).phase, "initializing");
  await assert.rejects(client.initialization("B"), { code: "UNAUTHENTICATED" });
  await client.sessionChanged();
  ready.resolve();
  await init;
  await assert.rejects(client.start("B"), {code: "UNAUTHENTICATED"});
  assert.equal(calls.length, 0);
  await client.sessionChanged(login);
  assert.equal(calls.filter(route => route.endsWith("/start")).length, 1);
});

test("每次打开 Desktop 只在首次自动接入时请求预热，刷新登录和手动启用不追加请求", async t => {
  const { options, starts } = await fixture(t);
  const client = localComputer(options);
  await client.sessionChanged(undefined);
  await client.sessionChanged(login);
  await client.sessionChanged({ ...login, sessionId: "refreshed" });
  await client.start();
  await localComputer(options).sessionChanged(login);
  assert.deepEqual(starts.map(s => [s.automatic, s.prewarm]), [
    [true, true], [true, undefined], [undefined, undefined], [true, true],
  ]);
});

for (const status of ["not-found", "not-registered", "enabled"] as const) {
  test(`登录项状态为 ${status} 时，启动用户 LaunchAgent，接入并预热一次`, async t => {
    const { options, starts, calls, call, register } = await fixture(t);
    const program = "/Applications/dokod.app/Contents/Helpers/dokod-daemon";
    const path = join(options.root, "Library/LaunchAgents/ai.dokod.mac.daemon.plist");
    const actions: string[] = [];
    const daemon = desktopDaemon("1.0.0", call, signal => launchUserAgent(signal, {
      program, home: options.root, uid: 501,
      previous: {
        status: async () => status,
        async unregister() { actions.push("unregister"); },
      },
      async run(_, [command, domain, plist]) {
        actions.push(command);
        if (command === "bootout" || command === "print") throw Object.assign(new Error(), { code: 113 });
        assert.deepEqual([command, domain, plist], ["bootstrap", "gui/501", path]);
        assert.equal(await readFile(path, "utf8"), renderLaunchAgentPlist(program));
        await register();
      },
    }), options.root);
    t.after(() => daemon.close());
    const client = localComputer({ ...options, daemon });
    await client.sessionChanged(login);
    assert.equal((await client.initialization(login.accountId)).phase, "started");
    assert.deepEqual(actions, status === "enabled" ? ["unregister", "print", "bootstrap"] : ["bootout", "bootstrap"]);
    assert.deepEqual(calls, ["register", "GET /status", "POST /components/computer/start"]);
    assert.deepEqual(starts.map(s => [s.automatic, s.prewarm]), [[true, true]]);
  });
}

test("自动启动复用已有登记，显式停止后不会在重开时自动接入", async t => {
  const { options, calls } = await fixture(t);
  const dir = computerDirectory(options.root, login);
  await setEnabled(dir, true);
  await writeFile(join(dir, "node.json"), JSON.stringify({
    path: "/v1/local-computers/mac", credential: "test", configuration: { computerId: "mac" },
  }));
  const client = localComputer(options);
  await client.sessionChanged(login);
  const state = await client.initialization(login.accountId);
  assert.equal(state.phase, "started");
  assert.equal(state.computerId, "mac");
  assert.deepEqual(Object.keys(state).sort(), ["computerId", "name", "phase", "progress"]);
  await setEnabled(dir, false);
  const reopened = localComputer(options);
  await reopened.sessionChanged(login, async () => Response.json({ code: "COMPUTER_DELETED" }));
  assert.equal((await reopened.initialization(login.accountId)).phase, "standby");
  await reopened.sessionChanged(login);
  assert.equal(calls.filter(route => route.endsWith("/start")).length, 1);
  await reopened.start();
  assert.equal(calls.filter(route => route.endsWith("/start")).length, 2);
});

test("手动覆盖后组件安装失败，已启用的 Mac 仍拉起 Daemon 恢复原登记", async t => {
  const { options, calls } = await fixture(t);
  const directory = computerDirectory(options.root, login);
  await setEnabled(directory, true);
  await writeFile(join(directory, "node.json"), JSON.stringify({
    path: "/v1/local-computers/mac", credential: "test", configuration: { computerId: "mac" },
  }));
  await mkdir(join(options.root, "components/computer/0.9.0"), { recursive: true });
  const { resources, helper } = await computerInstaller(options.root);
  await writeFile(helper, "#!/bin/sh\nexit 1\n");
  await assert.rejects(options.daemon.prepareComputer(resources, t.signal));

  const client = localComputer(options);
  await client.sessionChanged(login);
  assert.equal(calls.filter(route => route === "register").length, 1);
  const state = await client.initialization(login.accountId);
  assert.equal(state.phase, "started");
  assert.equal(state.computerId, "mac");
});

test("后台组件安装失败可见，显式重试复用同一次安装和启动", async t => {
  const { options, calls } = await fixture(t);
  const { resources, helper } = await computerInstaller(options.root);
  const contents = await readFile(helper);
  await writeFile(helper, "#!/bin/sh\nexit 1\n");
  await assert.rejects(options.daemon.prepareComputer(resources, t.signal));
  const client = localComputer(options);
  await assert.rejects(client.sessionChanged(login), {code: "INSTALL_FAILED"});
  assert.equal((await client.initialization(login.accountId)).phase, "failed");
  assert.equal(calls.length, 0);
  await writeFile(helper, contents);
  await Promise.all([client.start(), client.start()]);
  assert.equal((await client.initialization(login.accountId)).phase, "started");
  assert.equal(calls.filter(route => route.endsWith("/start")).length, 1);
});

test("旧版解绑留下空目录时，重开不重新登记", async t => {
  const { options, calls } = await fixture(t);
  await mkdir(computerDirectory(options.root, login), { recursive: true });
  const client = localComputer(options);
  await client.sessionChanged(login);
  assert.equal((await client.initialization(login.accountId)).phase, "standby");
  assert.deepEqual(calls, []);
});

test("首次登记中断后重新打开会继续，登录项不会提前恢复", async t => {
  const { options, calls } = await fixture(t);
  const directory = computerDirectory(options.root, login);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "enabled"), "pending");
  assert.equal(await enabled(directory), false);
  const client = localComputer(options);
  await client.sessionChanged(login);
  assert.equal(calls.filter(route => route.endsWith("/start")).length, 1);
});

test("连续打开三次 Desktop 都复用同版本 Daemon，保留运行中的任务并正常预热", async t => {
  const { options, call, calls, register, starts } = await fixture(t);
  await register();
  for (let i = 0; i < 3; i++) {
    const daemon = desktopDaemon("1.0.0", call, async () => assert.fail("不应操作登录项"), options.root);
    try {
      await localComputer({ ...options, daemon }).sessionChanged(login);
    } finally {
      daemon.close();
    }
  }
  assert.deepEqual(calls, ["register", ...Array(3).fill(["GET /status", "POST /components/computer/start"]).flat()]);
  assert.deepEqual(starts.map(start => start.prewarm), [true, true, true]);
});

test("会话过期导致 Daemon 退出后，桌面端单次提示重新登录且 status 保持 sign-in-required", async t => {
  const root = await mkdtemp("/tmp/dokod-desktop-expired-");
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = computerDirectory(root, login);
  await setEnabled(directory, true);

  let daemonAlive = true;
  let resumeCalls = 0;
  const prompts: string[] = [];
  const daemon = desktopDaemon(
    "1.0.0",
    (async (route: string) => {
      if (!daemonAlive) throw new DaemonUnavailableError();
      if (route === "GET /status") return { version: "1.0.0", exiting: false };
      if (route === "POST /resume") { resumeCalls++; return undefined; }
      throw new DaemonUnavailableError();
    }) as typeof callDaemon,
    async () => {},
    root,
    message => { prompts.push(message); },
  );
  t.after(() => daemon.close());

  let activeLogin = login;
  const client = localComputer({
    daemon,
    currentSession: async () => activeLogin,
    diskAccess: async () => assert.fail("unexpected permission request"),
  });

  // Start watching with the current session while DokodDaemon is online.
  await daemon.sessionChanged(activeLogin);
  assert.equal(resumeCalls, 1);
  assert.deepEqual(prompts, []);

  // DokodDaemon hits UNAUTHENTICATED, persists the marker, and exits.
  daemonAlive = false;
  await writeSessionExpiredMarker(directory, activeLogin.sessionId);
  const deadline = Date.now() + 5000;
  while (prompts.length === 0 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.deepEqual(prompts, [SESSION_EXPIRED_MESSAGE]);

  // Repeated marker writes for the same expired session never spam duplicate prompts.
  await writeSessionExpiredMarker(directory, activeLogin.sessionId);
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.deepEqual(prompts, [SESSION_EXPIRED_MESSAGE]);

  // Even though DokodDaemon has exited, status() reports sign-in-required with the message
  // instead of degrading to stopped, and resume does not loop relaunching with the expired session.
  await daemon.sessionChanged(activeLogin);
  assert.equal(resumeCalls, 1);
  assert.deepEqual(await client.status(), {
    desired: "online",
    remoteExecutionAvailable: false,
    channel: "sign-in-required",
    message: SESSION_EXPIRED_MESSAGE,
  });

  // Re-logging in with a new sessionId immediately clears the expired status and resumes without re-prompting.
  activeLogin = { ...login, sessionId: "refreshed-session" };
  daemonAlive = true;
  await daemon.sessionChanged(activeLogin);
  assert.equal(resumeCalls, 2);
  daemonAlive = false;
  assert.deepEqual(await client.status(), {
    desired: "online",
    remoteExecutionAvailable: false,
    channel: "stopped",
  });
  assert.deepEqual(prompts, [SESSION_EXPIRED_MESSAGE]);
});
