import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { WebSocket } from "ws";

import { CdpRelayServer, type CdpRelayHost, type CdpRelayTab } from "./cdp-relay.ts";
import { BROWSER_DEFAULT_PARTITION, WORKBENCH_PARTITION } from "../tabs/partitions.ts";

const TOKEN = "0123456789abcdef0123456789abcdef";

type Message = Record<string, any>;

/** One connection of the page driver, with the browser session it opens first. */
class Client {
  readonly events: Message[] = [];
  lastReply: Message = {};
  private readonly socket: WebSocket;
  private readonly replies = new Map<number, (message: Message) => void>();
  private nextId = 0;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on("message", (raw) => {
      const message = JSON.parse(raw.toString()) as Message;
      if (message["id"] === undefined) this.events.push(message);
      else this.replies.get(message["id"])?.(message);
    });
  }

  static async open(relay: CdpRelayServer, path: string, headers: Record<string, string> = {}): Promise<Client> {
    const socket = new WebSocket(relay.endpoint + path, { headers: { Authorization: `Bearer ${TOKEN}`, ...headers } });
    const client = new Client(socket);
    await new Promise((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    return client;
  }

  /** Connects like Playwright does, and returns once the tabs are attached. */
  static async attached(relay: CdpRelayServer, path: string): Promise<Client> {
    const client = await Client.open(relay, path);
    await client.call("Target.attachToBrowserTarget");
    await client.call("Target.setAutoAttach", { autoAttach: true, flatten: true });
    return client;
  }

  async call(method: string, params: Message = {}, sessionId?: string): Promise<Message> {
    const id = ++this.nextId;
    const reply = await new Promise<Message>((resolve) => {
      this.replies.set(id, resolve);
      this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
    this.lastReply = reply;
    if (reply["error"]) throw new Error(reply["error"].message);
    return reply["result"] as Message;
  }

  named(method: string): Message[] {
    return this.events.filter((event) => event["method"] === method);
  }

  sessionOf(targetId: string): string {
    const event = this.named("Target.attachedToTarget").findLast(({ params }) => params.targetInfo.targetId === targetId);
    assert.ok(event, `${targetId} is not attached`);
    return event["params"].sessionId;
  }
}

class FakeTab implements CdpRelayTab {
  readonly tabId: string;
  readonly partition: string;
  holder: { id: string; human: boolean } | null;
  readonly sent: { method: string; params: Message; sessionId?: string }[] = [];
  reloads = 0;
  closes = 0;
  inputStarts = 0;
  inputEnds = 0;
  private static sessions = 0;

  constructor(tabId: string, controllerId: string, partition: string = BROWSER_DEFAULT_PARTITION) {
    this.tabId = tabId;
    this.partition = partition;
    this.holder = { id: controllerId, human: false };
  }

  controller = () => this.holder;
  info = async () => ({ targetId: `target-${this.tabId}`, url: "https://example.com/", title: "Example" });
  sendCommand = async (method: string, params: Message, sessionId?: string) => {
    this.sent.push({ method, params, sessionId });
    return method === "Target.attachToTarget" ? { sessionId: `session-${++FakeTab.sessions}` } : {};
  };
  sizes: (Message | null)[] = [];
  setPageSize = async (metrics: Message | null) => void this.sizes.push(metrics);
  scale = 1;
  pageScale = () => this.scale;
  reload = () => void this.reloads++;
  stopLoading = () => {};
  close = () => void this.closes++;
  waits: number[] = [];
  beforeSyntheticInput = () => this.waits.shift() ?? 0;
  onPageUse = () => {};
  onSyntheticInputStart = () => void this.inputStarts++;
  onSyntheticInputEnd = () => void this.inputEnds++;
}

async function startRelay(t: TestContext, tabs: FakeTab[], overrides: Partial<CdpRelayHost> = {}): Promise<CdpRelayServer> {
  const relay = new CdpRelayServer(TOKEN, {
    openTab: () => assert.fail("unexpected openTab"),
    cookies: async () => assert.fail("unexpected cookies"),
    setPermission: () => {},
    stagedFilePath: (_controllerId, id) => `/staged/${id}`,
    saveFile: async () => assert.fail("unexpected saveFile"),
    ...overrides,
  });
  for (const tab of tabs) relay.registerTab(tab);
  await relay.start();
  t.after(() => relay.stop());
  return relay;
}

test("CdpRelay 拒绝工作台分区、带 Origin 的连接、错误的 token 与不认识的路径", async (t) => {
  const relay = await startRelay(t, []);
  assert.throws(() => relay.registerTab(new FakeTab("workbench", "A", WORKBENCH_PARTITION)));
  await assert.rejects(Client.open(relay, "/controller/A/main", { Origin: "https://evil.example" }), /403/);
  await assert.rejects(Client.open(relay, "/controller/A/main", { Authorization: "Bearer wrong" }), /401/);
  await assert.rejects(Client.open(relay, "/devtools/browser"), /404/);
});

test("CdpRelay 每条连接只看到自己会话的标签页，且各用各的 CDP session", async (t) => {
  const mine = new FakeTab("mine", "A");
  const other = new FakeTab("other", "B");
  const relay = await startRelay(t, [mine, other]);
  const first = await Client.attached(relay, "/controller/A/one");
  const second = await Client.attached(relay, "/controller/A/two");

  for (const client of [first, second]) {
    const { targetInfos } = await client.call("Target.getTargets");
    assert.deepEqual(targetInfos.map((info: Message) => info["targetId"]), ["target-mine"]);
  }
  const session = first.sessionOf("target-mine");
  assert.notEqual(session, second.sessionOf("target-mine"));
  await assert.rejects(second.call("Runtime.evaluate", {}, session), /Session with given id not found/);
  await assert.rejects(first.call("Target.attachToTarget", { targetId: "target-other" }), /No target/);

  relay.handleDebuggerEvent("mine", "Page.loadEventFired", {}, session);
  await first.call("Target.getTargets");
  await second.call("Target.getTargets");
  assert.equal(first.named("Page.loadEventFired").length, 1);
  assert.equal(second.named("Page.loadEventFired").length, 0);
});

test("CdpRelay 不抢焦点、由宿主重新加载、标记合成输入，并挡住越界的命令", async (t) => {
  const tab = new FakeTab("tab", "A");
  const relay = await startRelay(t, [tab]);
  const client = await Client.attached(relay, "/controller/A/main");
  const session = client.sessionOf("target-tab");
  const forwarded = () => tab.sent.filter((command) => command.sessionId === session);

  await client.call("Page.bringToFront", {}, session);
  await client.call("Page.reload", {}, session);
  assert.equal(tab.reloads, 1);
  await assert.rejects(client.call("Page.navigate", { url: "file:///etc/passwd" }, session), /only http and https/);
  assert.deepEqual(forwarded(), []);

  await client.call("Input.dispatchMouseEvent", { type: "mousePressed" }, session);
  assert.deepEqual([tab.inputStarts, tab.inputEnds], [1, 1]);
  await client.call("dokod.setStagedFileInputFiles", { backendNodeId: 7, stagedFileIds: ["f1"] }, session);
  assert.deepEqual(forwarded().at(-1), {
    method: "DOM.setFileInputFiles",
    params: { backendNodeId: 7, files: ["/staged/f1"] },
    sessionId: session,
  });

  await assert.rejects(client.call("Browser.close"), /wasn't found/);
});

test("CdpRelay 在自己的标签页里不限制命令，但碰不到浏览器设置、本机文件和其他标签页", async (t) => {
  const tab = new FakeTab("tab", "A");
  const relay = await startRelay(t, [tab, new FakeTab("other", "A")]);
  const client = await Client.attached(relay, "/controller/A/main");
  const session = client.sessionOf("target-tab");
  const forwarded = () => tab.sent.filter((command) => command.sessionId === session);

  const refused: [string, Message][] = [
    ["Network.getAllCookies", {}],
    ["Network.clearBrowserCookies", {}],
    ["Storage.getCookies", {}],
    ["Storage.clearDataForOrigin", { origin: "https://bank.example", storageTypes: "all" }],
    ["DOM.setFileInputFiles", { backendNodeId: 7, files: ["/etc/passwd"] }],
    ["Page.setDownloadBehavior", { behavior: "allow", downloadPath: "/tmp" }],
    ["Target.getTargets", {}],
    ["Target.attachToTarget", { targetId: "target-other", flatten: true }],
    ["Target.createTarget", { url: "https://example.com/" }],
    ["Browser.setPermission", { permission: { name: "camera" }, setting: "granted" }],
    ["Tracing.start", {}],
    ["ServiceWorker.enable", {}],
    ["ServiceWorker.unregister", { scopeURL: "https://bank.example/" }],
    ["Input.dispatchDragEvent", { type: "drop", x: 1, y: 1, data: { items: [], files: ["/etc/passwd"], dragOperationsMask: 1 } }],
    ["Network.loadNetworkResource", { url: "file:///etc/passwd", options: {} }],
    ["Fetch.continueRequest", { requestId: "1", url: "file:///etc/passwd" }],
  ];
  for (const [method, params] of refused) await assert.rejects(client.call(method, params, session), /reaches past this tab/, method);
  for (const method of ["Page.crash", "Page.setWebLifecycleState"]) await assert.rejects(client.call(method, {}, session), /it stops the page/, method);
  const otherSession = client.sessionOf("target-other");
  await assert.rejects(client.call("Target.detachFromTarget", { sessionId: otherSession }, session), /No session with given id/);
  assert.deepEqual(forwarded(), []);

  await client.call("Fetch.continueRequest", { requestId: "1", url: "https://example.com/b" }, session);
  await client.call("Overlay.enable", {}, session);
  const drag = { type: "drop", x: 1, y: 1, data: { items: [], files: [], dragOperationsMask: 1 } };
  await client.call("Input.dispatchDragEvent", drag, session);
  await client.call("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: false, filter: [{}] }, session);
  await client.call("Target.getTargetInfo", { targetId: "target-other" }, session).catch(() => {});
  assert.deepEqual(forwarded().map(({ method, params }) => [method, params]), [
    ["Fetch.continueRequest", { requestId: "1", url: "https://example.com/b" }],
    ["Overlay.enable", {}],
    ["Input.dispatchDragEvent", drag],
    ["Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }],
    ["Target.getTargetInfo", {}],
  ]);
});

test("CdpRelay 把 Cookie 命令连同是哪条连接一起交给宿主", async (t) => {
  const calls: unknown[] = [];
  const cookies = [{ name: "a", value: "1", domain: "example.com", path: "/" }];
  const relay = await startRelay(t, [new FakeTab("tab", "A")], {
    cookies: async (...call) => {
      calls.push(call);
      return { cookies };
    },
  });
  const client = await Client.attached(relay, "/controller/A/main");
  const context = { browserContextId: "dokod-local-browser" };
  assert.deepEqual(await client.call("Storage.getCookies", context), { cookies });
  await client.call("Storage.setCookies", { cookies, ...context });
  await client.call("Storage.clearCookies", context);
  assert.deepEqual(calls, [
    ["A", "main", "Network.getAllCookies", {}],
    ["A", "main", "Network.setCookies", { cookies }],
    ["A", "main", "Network.clearBrowserCookies", {}],
  ]);
});

test("CdpRelay 对已经结束的 session 的应答与 Chromium 一样，不带 sessionId", async (t) => {
  const tab = new FakeTab("mine", "A");
  const relay = await startRelay(t, [tab]);
  const client = await Client.attached(relay, "/controller/A/main");
  const session = client.sessionOf("target-mine");
  const error = { code: -32001, message: "Session with given id not found." };

  relay.handleDebuggerEvent("mine", "Target.attachedToTarget", { sessionId: "frame" }, session);
  await client.call("Runtime.enable", {}, "frame");
  // Chromium has ended it, and the relay has not heard yet.
  const { sendCommand } = tab;
  tab.sendCommand = async () => { throw new Error(error.message); };
  await assert.rejects(client.call("Network.setCacheDisabled", {}, "frame"));
  assert.deepEqual(client.lastReply, { id: client.lastReply["id"], error });
  tab.sendCommand = sendCommand;
  relay.handleDebuggerEvent("mine", "Target.detachedFromTarget", { sessionId: "frame" }, session);
  await assert.rejects(client.call("Network.setCacheDisabled", {}, "frame"));
  assert.deepEqual(client.lastReply, { id: client.lastReply["id"], error });

  // Other errors belong to their session.
  await assert.rejects(client.call("Tracing.start", {}, session));
  assert.partialDeepStrictEqual(client.lastReply, { sessionId: session });
});

test("CdpRelay 用户接管一个标签页时只断开它，交还后重新接上", async (t) => {
  const taken = new FakeTab("taken", "A");
  const kept = new FakeTab("kept", "A");
  const relay = await startRelay(t, [taken, kept]);
  const client = await Client.attached(relay, "/controller/A/main");
  const [takenSession, keptSession] = [client.sessionOf("target-taken"), client.sessionOf("target-kept")];

  taken.holder = { id: "A", human: true };
  // The command is refused even before the connection is told.
  await assert.rejects(client.call("Runtime.evaluate", {}, takenSession), /DOKOD_BROWSER_USER_CONTROL/);
  await relay.sync();
  await client.call("Runtime.evaluate", {}, keptSession);
  assert.deepEqual(client.named("dokod.controlChanged").map(({ params }) => params), [{ targetId: "target-taken", mode: "human" }]);
  assert.deepEqual(client.named("Target.detachedFromTarget").map(({ params }) => params), [
    { sessionId: takenSession, targetId: "target-taken" },
  ]);
  assert.deepEqual(await client.call("dokod.getControlState"), { mode: "agent", humanTabs: ["target-taken"] });

  taken.holder = { id: "A", human: false };
  await relay.sync();
  await client.call("Target.getTargets");
  assert.deepEqual(client.named("dokod.controlChanged").at(-1)!["params"], { targetId: "target-taken", mode: "agent" });
  assert.notEqual(client.sessionOf("target-taken"), takenSession);
});

test("CdpRelay 新标签页在应答之前已经接上，并记在发起的连接名下", async (t) => {
  const opened: string[][] = [];
  const relay: CdpRelayServer = await startRelay(t, [], {
    openTab: (controllerId, driverKey) => {
      opened.push([controllerId, driverKey]);
      relay.registerTab(new FakeTab("new", controllerId));
      return "new";
    },
  });
  const client = await Client.attached(relay, "/controller/A/main");
  assert.deepEqual(await client.call("Target.createTarget", { url: "about:blank" }), { targetId: "target-new" });
  assert.ok(client.sessionOf("target-new"));
  assert.deepEqual(opened, [["A", "main"]]);
});

test("CdpRelay 页面被弹框卡住时，新连接等弹框关闭再接上", async (t) => {
  const tab = new FakeTab("tab", "A");
  const relay = await startRelay(t, [tab]);
  relay.handleDebuggerEvent("tab", "Page.javascriptDialogOpening", {});
  const client = await Client.attached(relay, "/controller/A/main");
  assert.equal(client.named("Target.attachedToTarget").length, 0);
  relay.handleDebuggerEvent("tab", "Page.javascriptDialogClosed", {});
  await relay.sync();
  await client.call("Target.getTargets");
  assert.ok(client.sessionOf("target-tab"));
});

test("CdpRelay 等驱动设置好新标签页才放行加载，驱动失去它时也放行", async (t) => {
  const tab = new FakeTab("popup", "A");
  const relay = await startRelay(t, [tab]);
  await relay.waitForDriver("popup");
  const client = await Client.attached(relay, "/controller/A/main");

  let loads = 0;
  const loading = relay.waitForDriver("popup").then(() => loads++);
  await client.call("Page.enable", {}, client.sessionOf("target-popup"));
  assert.equal(loads, 0);
  await client.call("Runtime.runIfWaitingForDebugger", {}, client.sessionOf("target-popup"));
  await loading;

  const taken = new FakeTab("taken", "A");
  relay.registerTab(taken);
  await relay.sync();
  const released = relay.waitForDriver("taken");
  taken.holder = { id: "A", human: true };
  await relay.sync();
  await released;

  // A script that is busy does not answer for a tab. The popup loads all the same.
  relay.registerTab(new FakeTab("busy", "A"));
  const started = Date.now();
  await relay.waitForDriver("busy");
  assert.ok(Date.now() - started < 3000);
});

test("CdpRelay 等光标滑到位再点击：保持输入顺序，期间被接管就不再点击", async (t) => {
  const tab = new FakeTab("tab", "A");
  const relay = await startRelay(t, [tab]);
  const client = await Client.attached(relay, "/controller/A/main");
  const session = client.sessionOf("target-tab");
  const input = (type: string) => client.call("Input.dispatchMouseEvent", { type, x: 1, y: 1 }, session);
  const sent = () => tab.sent.filter(({ method }) => method.startsWith("Input.")).map(({ params }) => params["type"]);

  tab.waits = [0, 60];
  await Promise.all([input("mouseMoved"), input("mousePressed"), input("mouseReleased")]);
  assert.deepEqual(sent(), ["mouseMoved", "mousePressed", "mouseReleased"]);

  tab.waits = [60];
  const pressed = assert.rejects(input("mousePressed"), /DOKOD_BROWSER_USER_CONTROL/);
  await client.call("Target.getTargets");
  tab.holder = { id: "A", human: true };
  await pressed;
  assert.equal(sent().length, 3);
});

test("CdpRelay 按显示比例换算输入位置，尺寸和截图交给宿主自己的会话", async (t) => {
  const tab = new FakeTab("tab", "A");
  const relay = await startRelay(t, [tab]);
  const client = await Client.attached(relay, "/controller/A/main");
  const session = client.sessionOf("target-tab");
  const last = () => tab.sent.at(-1)!;

  const wheel = { type: "mouseWheel", x: 200, y: 100, deltaX: 0, deltaY: 40, button: "none" };
  await client.call("Input.dispatchMouseEvent", wheel, session);
  assert.deepEqual(last().params, wheel);
  tab.scale = 0.5;
  await client.call("Input.dispatchMouseEvent", wheel, session);
  assert.deepEqual(last().params, { ...wheel, x: 100, y: 50 });
  await client.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 10, y: 20, id: 3 }] }, session);
  assert.deepEqual(last().params, { type: "touchStart", touchPoints: [{ x: 5, y: 10, id: 3 }] });

  const size = { width: 700, height: 500, deviceScaleFactor: 0, mobile: false };
  await client.call("Emulation.setDeviceMetricsOverride", size, session);
  await client.call("Emulation.clearDeviceMetricsOverride", {}, session);
  assert.deepEqual(tab.sizes, [size, null]);
  await client.call("Page.captureScreenshot", { format: "png" }, session);
  assert.deepEqual(last(), { method: "Page.captureScreenshot", params: { format: "png" }, sessionId: undefined });
});

test("CdpRelay 只把下载通知给持有该标签页的会话", async (t) => {
  const relay = await startRelay(t, [new FakeTab("tab", "A")]);
  const owner = await Client.attached(relay, "/controller/A/main");
  const stranger = await Client.attached(relay, "/controller/B/main");
  const change = { downloadId: "d1", filename: "a.csv", url: "https://example.com/a.csv", state: "completed" } as const;
  relay.notifyDownload("tab", change);
  await owner.call("Target.getTargets");
  await stranger.call("Target.getTargets");
  assert.deepEqual(owner.named("dokod.downloadChanged").map(({ params }) => params), [{ ...change, targetId: "target-tab" }]);
  assert.equal(stranger.named("dokod.downloadChanged").length, 0);
});

test("CdpRelay 收下脚本生成的文件，回复它的 ID", async (t) => {
  const saved: unknown[] = [];
  const relay = await startRelay(t, [new FakeTab("mine", "A")], {
    saveFile: async (controllerId, filename, data) => {
      saved.push([controllerId, filename, Buffer.from(data).toString()]);
      return "dl_1";
    },
  });
  const client = await Client.open(relay, "/controller/A/main");
  assert.deepEqual(await client.call("dokod.saveFile", { filename: "home.png", data: Buffer.from("png").toString("base64") }), { fileId: "dl_1" });
  assert.deepEqual(saved, [["A", "home.png", "png"]]);
});
