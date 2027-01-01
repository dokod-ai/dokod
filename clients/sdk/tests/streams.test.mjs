import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  AgentRealtime,
  DokodClientError,
  DokodServerError,
  TerminalOpenError,
  createTerminalTransport,
  createAgentLoginTerminal,
} from "@dokod/sdk";
import { BrowserLiveConnection } from "@dokod/sdk/browser-live";

// The host supplies this standard socket surface. Tests do not install window or a WebSocket global.
class Socket extends EventTarget {
  readyState = 0;
  binaryType = "blob";
  sent = [];
  closeCodes = [];
  send(value) {
    this.sent.push(value);
  }
  close(code = 1000) {
    this.closeCodes.push(code);
    this.readyState = 2;
  }
  emit(type, fields = {}) {
    const event = Object.assign(new Event(type), fields);
    this["on" + type]?.(event);
    this.dispatchEvent(event);
  }
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  text(value) {
    this.emit("message", { data: JSON.stringify(value) });
  }
  end(code = 1000) {
    this.readyState = 3;
    this.emit("close", { code });
  }
}
const grant = {
  websocketUrl: "wss://dokod.example/live",
  accessToken: "one-time",
  expiresAt: "",
};
const tick = () => new Promise((resolve) => setImmediate(resolve));

const agentTab = {
  type: "ready",
  tab_id: "tab",
  shown_tab_id: "tab",
  tabs: [{ id: "tab", title: "Example", url: "https://example.com/" }],
  control: { mode: "agent" },
  crashed: false,
  can_control: true,
};

test("Browser connection authenticates once, dispatches events and associates results with commands", async () => {
  const socket = new Socket(),
    events = [],
    ended = [];
  const connection = new BrowserLiveConnection(
    grant,
    (url) => {
      assert.equal(url, grant.websocketUrl);
      return socket;
    },
    {
      event: (value) => events.push(value),
      closed: (code) => ended.push(code),
    },
  );
  await assert.rejects(connection.send({ type: "takeover" }), {
    code: "disconnected",
    uncertain: false,
  });
  socket.open();
  assert.deepEqual(JSON.parse(socket.sent[0]), {
    type: "authenticate",
    token: "one-time",
  });
  socket.text(agentTab);
  const take = connection.send({ type: "takeover" });
  assert.deepEqual(JSON.parse(socket.sent[1]), { id: 1, type: "takeover" });
  socket.text({ type: "result", id: 1, ok: true });
  await take;
  const denied = connection.send({ type: "text", text: "hello" });
  socket.text({ type: "result", id: 2, ok: false, error: "control_required" });
  await assert.rejects(denied, { code: "control_required", uncertain: false });
  assert.equal(events.length, 1);
  socket.text({ type: "handed_back", outcome: "continued" });
  assert.deepEqual(events[1], { type: "handed_back", outcome: "continued" });
  const files = [
    { type: "editing", tab_id: "tab", editing: true },
    { type: "copied", text: "text" },
    { type: "file_chooser", chooser: "c", multiple: true, accept: "" },
    { type: "download", file: "d", name: "a.pdf", size: 3, state: "completed" },
    { type: "file_part", file: "d", offset: 0, data: "YWJj" },
  ];
  for (const event of files) socket.text(event);
  assert.deepEqual(events.slice(2), files);
  connection.close();
  socket.end();
  assert.deepEqual(ended, [1000]);
});

test("Browser images are acknowledged beside the commands, while the connection is open", () => {
  const socket = new Socket(),
    events = [],
    ended = [];
  const connection = new BrowserLiveConnection(grant, () => socket, {
    event: (value) => events.push(value),
    closed: (code) => ended.push(code),
  });
  connection.acknowledge(1);
  socket.open();
  const frame = { type: "frame", tab_id: "a", data: "", width: 1, height: 1 };
  socket.text(frame);
  socket.text({ ...frame, seq: 2 });
  assert.deepEqual(events, [frame, { ...frame, seq: 2 }]);
  connection.acknowledge(2);
  assert.deepEqual(socket.sent.slice(1).map((text) => JSON.parse(text)), [{ type: "ack", seq: 2 }]);
  connection.close();
  connection.acknowledge(3);
  assert.equal(socket.sent.length, 2);
});

test("Browser timeout and disconnect report uncertain commands without replay or automatic reconnect", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const socket = new Socket();
  let connections = 0;
  const connection = new BrowserLiveConnection(
    grant,
    () => {
      connections++;
      return socket;
    },
    { event() {}, closed() {} },
  );
  socket.open();
  const first = connection.send({ type: "text", text: "one" });
  const timedOut = assert.rejects(first, {
    code: "unconfirmed",
    uncertain: true,
  });
  t.mock.timers.tick(15_000);
  await timedOut;
  const second = connection.send({
    type: "navigate",
    url: "https://example.com",
  });
  socket.end(1006);
  await assert.rejects(second, { code: "disconnected", uncertain: true });
  t.mock.timers.tick(60_000);
  assert.equal(connections, 1);
  assert.equal(socket.sent.length, 3);
});

test("Browser connection closes stalled handshake and sends periodic ping keepalives after ready", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const stalled = new Socket();
  const closedCodes = [];
  new BrowserLiveConnection(
    grant,
    () => stalled,
    { event() {}, closed: (code) => closedCodes.push(code) },
    { handshakeTimeoutMs: 5000, pingIntervalMs: 0 },
  );
  stalled.open();
  t.mock.timers.tick(5000);
  assert.deepEqual(closedCodes, [4008]);

  const live = new Socket();
  const conn = new BrowserLiveConnection(
    grant,
    () => live,
    { event() {}, closed() {} },
    { handshakeTimeoutMs: 5000, pingIntervalMs: 1000 },
  );
  live.open();
  live.text(agentTab);
  t.mock.timers.tick(1000);
  assert.deepEqual(JSON.parse(live.sent[1]), { id: 1, type: "ping" });
  live.text({ type: "result", id: 1, ok: true });
  conn.close();

  // Default handshake timeout is 25s (above server's 20s setup timeout) and
  // covers sockets that hang in CONNECTING before onopen ever fires.
  const hanging = new Socket();
  const hangingCodes = [];
  new BrowserLiveConnection(
    grant,
    () => hanging,
    { event() {}, closed: (code) => hangingCodes.push(code) },
    { pingIntervalMs: 0 },
  );
  t.mock.timers.tick(20_000);
  assert.deepEqual(hangingCodes, []);
  t.mock.timers.tick(5_000);
  assert.deepEqual(hangingCodes, [4008]);
  assert.deepEqual(hanging.closeCodes, [4008]);
});

test("malformed Browser frames close the connection and settle outstanding commands", async () => {
  for (const message of [
    null,
    { type: "result", id: 1, ok: "yes" },
    { type: "state" },
    { ...agentTab, shown_tab_id: undefined },
    { ...agentTab, control: { mode: "taking" } },
    { ...agentTab, tabs: [{ id: "tab" }] },
  ]) {
    const socket = new Socket(),
      events = [];
    const connection = new BrowserLiveConnection(grant, () => socket, {
      event: (value) => events.push(value),
      closed() {},
    });
    socket.open();
    const pending = connection.send({ type: "text", text: "one" });
    socket.text(message);
    await assert.rejects(pending, { uncertain: true });
    assert.deepEqual(socket.closeCodes, [4004]);
    assert.deepEqual(events, []);
  }
});

test("the end of the tab settles the command that closed it", async () => {
  const socket = new Socket(),
    events = [];
  const connection = new BrowserLiveConnection(grant, () => socket, {
    event: (value) => events.push(value),
    closed() {},
  });
  socket.open();
  socket.text(agentTab);
  const end = connection.send({ type: "end" });
  socket.text({ type: "closed" });
  await end;
  assert.deepEqual(events.at(-1), { type: "closed" });
  connection.close();
});

test("Workspace terminal waits for readiness, streams bounded bytes and returns the authoritative exit", async () => {
  const socket = new Socket(),
    data = [],
    controller = new AbortController();
  const transport = createTerminalTransport(
    () => socket,
    "https://dokod.example",
  );
  const opening = transport.open(
    { url: grant.websocketUrl, token: grant.accessToken, expiresAt: "" },
    { rows: 24, cols: 80 },
    (bytes) => data.push([...bytes]),
    controller.signal,
  );
  socket.open();
  assert.deepEqual(JSON.parse(socket.sent[0]), {
    type: "authenticate",
    token: "one-time",
    rows: 24,
    cols: 80,
  });
  socket.emit("message", { data: Uint8Array.of(9).buffer });
  socket.text({ type: "ready" });
  const stream = await opening;
  controller.abort(); // Opening scope no longer owns an established stream.
  assert.deepEqual(socket.closeCodes, []);
  stream.write(new Uint8Array(33_000));
  assert.deepEqual(
    socket.sent.slice(1).map((bytes) => bytes.byteLength),
    [16384, 16384, 232],
  );
  socket.emit("message", { data: Uint8Array.of(1, 2).buffer });
  assert.deepEqual(data, [[1, 2]]);
  socket.text({ type: "exit", code: 7 });
  socket.end();
  assert.deepEqual(await stream.ended, { kind: "exit", code: 7 });
});

test("an already canceled terminal open creates no connection; an in-flight cancel closes it", async () => {
  const socket = new Socket();
  let connections = 0;
  const transport = createTerminalTransport(() => {
    connections++;
    return socket;
  }, "https://dokod.example");
  const access = {
    url: grant.websocketUrl,
    token: grant.accessToken,
    expiresAt: "",
  };
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    transport.open(access, { cols: 80, rows: 24 }, () => {}, controller.signal),
    { name: "TerminalOpenError", reason: "canceled" },
  );
  assert.equal(connections, 0);
  const running = new AbortController();
  const opening = transport.open(
    access,
    { cols: 80, rows: 24 },
    () => {},
    running.signal,
  );
  running.abort();
  await assert.rejects(opening, { reason: "canceled" });
  assert.deepEqual(socket.closeCodes, [1000]);
});

const terminalCloses = [
  [1000, "ended"],
  [1001, "disconnected"],
  [1006, "disconnected"],
  [1008, "unauthorized"],
  [4003, "unavailable"],
  [4004, "invalid_message"],
];
const openTerminal = (socket, { url = grant.websocketUrl, signal = new AbortController().signal } = {}) =>
  createTerminalTransport(() => socket, "https://dokod.example").open(
    { url, token: grant.accessToken, expiresAt: "" },
    { cols: 80, rows: 24 },
    () => {},
    signal,
  );

test("a terminal the relay closes reports the same reason before and after it is ready", async () => {
  for (const [code, reason] of terminalCloses) {
    const refused = new Socket();
    const opening = openTerminal(refused);
    refused.end(code);
    await assert.rejects(opening, (error) => error instanceof TerminalOpenError && error.reason === reason, `close ${code}`);

    const dropped = new Socket();
    const ready = openTerminal(dropped);
    dropped.text({ type: "ready" });
    const stream = await ready;
    dropped.end(code);
    assert.deepEqual(await stream.ended, { kind: "closed", reason });
  }
});

test("a terminal that fails on the host's side says which way", async () => {
  await assert.rejects(openTerminal(new Socket(), { url: "wss://elsewhere.example/live" }), { reason: "invalid_address" });
  await assert.rejects(
    openTerminal(new Socket(), { signal: AbortSignal.abort(new DOMException("too slow", "TimeoutError")) }),
    { reason: "timeout" },
  );

  const socket = new Socket();
  const ready = openTerminal(socket);
  socket.text({ type: "ready" });
  const stream = await ready;
  stream.close();
  socket.end(1000);
  assert.deepEqual(await stream.ended, { kind: "closed", reason: "canceled" });
});

test("Agent login terminal retains opaque bytes and closes without retaining its token handlers", () => {
  const socket = new Socket(),
    received = [];
  const terminal = createAgentLoginTerminal(
    () => socket,
    "https://dokod.example",
  );
  const connection = terminal.connect(
    grant,
    { rows: 24, cols: 80 },
    {
      open() {},
      data: (bytes) => received.push([...bytes]),
      close() {},
      error() {
        assert.fail("unexpected protocol failure");
      },
    },
  );
  socket.open();
  assert.equal(JSON.parse(socket.sent[0]).token, grant.accessToken);
  socket.emit("message", { data: Uint8Array.of(65).buffer });
  assert.deepEqual(received, [[65]]);
  connection.close();
  assert.equal(socket.onmessage, null);
  assert.equal(socket.onopen, null);
  connection.write(Uint8Array.of(1));
  assert.equal(socket.sent.length, 1);
});

test("a login terminal outside this deployment does not open and says why", () => {
  const terminal = createAgentLoginTerminal(() => assert.fail("no socket"), "https://dokod.example");
  assert.throws(
    () => terminal.connect({ ...grant, websocketUrl: "wss://elsewhere.example/live" }, { rows: 24, cols: 80 }, {}),
    (error) => error instanceof TerminalOpenError && error.reason === "invalid_address",
  );
});

function fragments(
  afterCursor,
  throughCursor,
  changes = [{ threadId: "thread", cursor: throughCursor, kind: "message", message: { id: "message", textBody: { text: "" } } }],
  options = {},
) {
  const threadId = options.threadId ?? "thread";
  const body = {
    ...(afterCursor !== "0" ? { afterCursor } : {}),
    ...(changes && changes.length > 0 ? { changes } : {}),
    ...(options.hasMore ? { hasMore: true } : {}),
    throughCursor: options.bodyThroughCursor ?? throughCursor,
  };
  const bytes = Buffer.from(JSON.stringify(body)),
    split = Math.floor(bytes.length / 2);
  return [bytes.subarray(0, split), bytes.subarray(split)].map(
    (bytesPart, index) => ({
      _wsDelivery: {
        tenant_id: "tenant",
        user_id: "account",
        device_id: "node-host",
        scope: "user_device",
      },
      threadId,
      // protojson omits a zero afterCursor.
      ...(afterCursor !== "0" ? { afterCursor } : {}),
      throughCursor,
      part: {
        contentHash: createHash("sha256").update(bytes).digest("hex"),
        count: 2,
        // protojson omits a zero index.
        ...(index ? { index } : {}),
        data: bytesPart.toString("base64"),
      },
    }),
  );
}
async function realtime(onChanges = () => {}) {
  const handlers = new Map(),
    connections = [],
    changes = [],
    recoveries = [],
    summaries = [],
    states = [];
  let stateChangeHandler = null;
  let readyChangeHandler = null;
  let inboxChanged = 0;
  let inboxRereads = 0;
  let summaryRereads = 0;
  let closeCount = 0;
  const service = new AgentRealtime(
    {
      endpoint: async () => ({
        url: "wss://realtime.example/socket",
        tenantId: "tenant",
      }),
    },
    "account",
    "node-host",
    (url) => {
      connections.push(url);
      return {
        on(name, handler) {
          handlers.set(name, handler);
          return () => handlers.delete(name);
        },
        onStateChange(handler) {
          stateChangeHandler = handler;
          return () => {
            if (stateChangeHandler === handler) stateChangeHandler = null;
          };
        },
        onReadyChange(handler) {
          readyChangeHandler = handler;
          return () => {
            if (readyChangeHandler === handler) readyChangeHandler = null;
          };
        },
        async connect() {},
        close() {
          closeCount++;
        },
      };
    },
  );
  service.on("dokod.thread.changed", { apply: (value) => summaries.push(value), reread: () => { summaryRereads++; } });
  service.on("dokod.inbox.changed", { apply: () => { inboxChanged++; }, reread: () => { inboxRereads++; } });
  service.start(
    (value) => { changes.push(...value); onChanges(changes); },
    (id) => recoveries.push(id),
    (state) => states.push(state),
  );
  await tick();
  return {
    service,
    handlers,
    connections,
    changes,
    recoveries,
    summaries,
    summaryRereads: () => summaryRereads,
    states,
    emitState: (state) => stateChangeHandler?.(state),
    emitReady: (ready) => readyChangeHandler?.(ready),
    inboxChanged: () => inboxChanged,
    inboxRereads: () => inboxRereads,
    closeCount: () => closeCount,
  };
}

test("Agent summaries parse progress only with a known section and activity timestamp", async () => {
  const live = await realtime();
  try {
    const publish = progress => live.handlers.get("dokod.thread.changed")({
      _wsDelivery: { tenant_id: "tenant", user_id: "account", device_id: "node-host", scope: "user" },
      threadId: "thread",
      progress,
    });
    for (const section of ["needs_me", "working", "done"]) {
      const progress = { section, state: "finished", runId: "run", canMarkDone: true, canUnmarkDone: false, lastActivityAt: "2026-11-25T10:00:00Z" };
      publish(progress);
      assert.deepEqual(live.summaries.at(-1).progress, progress);
    }
    const working = { section: "working", state: "running", runId: "run", canMarkDone: false, canUnmarkDone: false, lastActivityAt: "2026-11-25T10:00:00Z" };
    for (const todoProgress of [{ completedSteps: 0, totalSteps: 2 }, { completedSteps: 1, totalSteps: 3 }, undefined]) {
      const progress = todoProgress ? { ...working, todoProgress } : working;
      publish(progress);
      assert.deepEqual(live.summaries.at(-1).progress, progress);
    }
    const before = live.summaries.length;
    const rereads = live.summaryRereads();
    publish({ ...working, todoProgress: { completedSteps: "1", totalSteps: 2 } });
    assert.equal(live.summaries.length, before);
    assert.equal(live.summaryRereads(), rereads + 1);
    for (const progress of [undefined, null, { section: "other", lastActivityAt: "now" }, { section: "working" }, { section: "done", lastActivityAt: 123 }]) {
      publish(progress);
      assert.deepEqual(live.summaries.at(-1), { threadId: "thread" });
    }
  } finally {
    live.service.dispose();
  }
});

test("Agent event consumption uses the browser client identity and reassembles authenticated fragments in order", { timeout: 5000 }, async (t) => {
  let received;
  const complete = new Promise(resolve => { received = resolve; });
  const state = await realtime(pages => { if (pages.length === 2) received(); });
  t.after(() => state.service.dispose());
  assert.equal(
    new URL(state.connections[0]).searchParams.get("deviceId"),
    "node-host",
  );
  const emit = state.handlers.get("dokod.thread.conversation.changed");
  const first = fragments("0", "1", [
      { threadId: "thread", cursor: "1", kind: "message", message: { id: "m1", textBody: { text: "中文" } } },
      { threadId: "thread", cursor: "1", kind: "thread", thread: { id: "thread", status: "open" } },
    ]),
    second = fragments("1", "2", [
      { threadId: "thread", cursor: "2", kind: "message", message: { id: "m2", textBody: { text: "next" } } },
    ]);
  emit(first[0]);
  emit(second[0]);
  emit(second[1]);
  await tick();
  assert.deepEqual(state.changes, []);
  emit(first[1]);
  // Decompression completes on the runtime's async I/O queue. A fixed number
  // of setImmediate turns does not establish that completion under CI load.
  await complete;
  assert.deepEqual(
    state.changes.map((page) => [page.threadId, page.afterCursor, page.throughCursor, page.changes.map((c) => c.cursor)]),
    [
      ["thread", "0", "1", ["1", "1"]],
      ["thread", "1", "2", ["2"]],
    ],
  );
  assert.equal(state.changes[0].changes[0].message.textBody.text, "中文");
});

test("an empty pushed page advances cursors without triggering recovery, while invalid pages recover the Thread once per interval", { timeout: 5000 }, async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  let received;
  const complete = new Promise(resolve => { received = resolve; });
  const state = await realtime(pages => { if (pages.length === 1) received(); });
  t.after(() => state.service.dispose());
  const emit = state.handlers.get("dokod.thread.conversation.changed");
  // Empty pushed page (hot entity moved past throughCursor) is valid and delivered intact.
  for (const part of fragments("1", "2", [])) emit(part);
  await complete;
  assert.deepEqual(state.changes, [{
    threadId: "thread",
    afterCursor: "1",
    throughCursor: "2",
    hasMore: false,
    changes: [],
  }]);
  assert.deepEqual(state.recoveries, []);

  // Envelope cursor mismatch with body JSON recovers the Thread.
  for (const part of fragments("2", "3", [], { bodyThroughCursor: "4" })) emit(part);
  // A change whose cursor exceeds throughCursor is rejected and recovers the Thread.
  for (const part of fragments("2", "3", [{ threadId: "thread", cursor: "4", kind: "message", message: { id: "m-over", textBody: { text: "" } } }])) emit(part);
  // Non-advancing throughCursor <= afterCursor recovers immediately.
  emit({
    _wsDelivery: { tenant_id: "tenant", user_id: "account", device_id: "node-host", scope: "user_device" },
    threadId: "thread",
    afterCursor: "3",
    throughCursor: "3",
    part: { contentHash: "0".repeat(64), count: 1, data: "" },
  });
  for (let turn = 0; turn < 500 && state.recoveries.length < 1; turn++) await tick();
  for (let turn = 0; turn < 50; turn++) await tick();
  // Three unusable pages in a row read the Thread back once now and once when the interval ends.
  assert.deepEqual(state.recoveries, ["thread"]);
  t.mock.timers.tick(5_000);
  assert.deepEqual(state.recoveries, ["thread", "thread"]);
  t.mock.timers.tick(60_000);
  assert.deepEqual(state.recoveries, ["thread", "thread"]);
  assert.equal(state.changes.length, 1);
});

test("a pushed change whose entity does not match its kind is never delivered and recovers the Thread", { timeout: 5000 }, async (t) => {
  const state = await realtime();
  t.after(() => state.service.dispose());
  const emit = state.handlers.get("dokod.thread.conversation.changed");
  for (const part of fragments("0", "1", [{ threadId: "thread", cursor: "1", kind: "message", run: { run: { id: "run" } } }])) emit(part);
  // Hashing and decoding settle on the runtime's async queue.
  for (const end = Date.now() + 4000; state.recoveries.length === 0 && Date.now() < end;) await tick();
  assert.deepEqual(state.changes, []);
  assert.deepEqual(state.recoveries, ["thread"]);
});

test("other-identity events are ignored and disposal cancels incomplete assembly recovery", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const state = await realtime();
  const emit = state.handlers.get("dokod.thread.conversation.changed");
  for (const part of fragments("0", "1", [{ threadId: "thread", cursor: "1", kind: "message", message: { id: "m1", textBody: { text: "private" } } }]))
    emit({
      ...part,
      _wsDelivery: { ...part._wsDelivery, user_id: "someone-else" },
    });
  emit(fragments("1", "2", [{ threadId: "thread", cursor: "2", kind: "message", message: { id: "m2", textBody: { text: "partial" } } }])[0]);
  state.service.dispose();
  t.mock.timers.tick(20_000);
  await tick();
  assert.deepEqual(state.changes, []);
  assert.deepEqual(state.recoveries, []);
  assert.equal(state.handlers.size, 0);
  assert.equal(state.closeCount(), 1);
});

test("hints require the owner's user scope; an unreadable hint and a recovered connection reread", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const state = await realtime();
  t.after(() => state.service.dispose());
  const emit = state.handlers.get("dokod.inbox.changed");
  assert.ok(emit, "expected dokod.inbox.changed handler");
  const validDelivery = {
    tenant_id: "tenant",
    user_id: "account",
    device_id: "node-host",
    scope: "user",
  };
  emit({ _wsDelivery: { ...validDelivery, user_id: "other" } });
  emit({ _wsDelivery: { ...validDelivery, scope: "user_device" } });
  assert.equal(state.inboxChanged(), 0);
  emit({ _wsDelivery: validDelivery });
  assert.equal(state.inboxChanged(), 1);
  const router = [];
  const release = state.service.on("dokod.router.state.changed", { apply: (value) => router.push(value), reread: () => router.push("reread") });
  const route = state.handlers.get("dokod.router.state.changed");
  route({ _wsDelivery: validDelivery, resource: "ROUTER_RESOURCE_BINDINGS" });
  route({ _wsDelivery: validDelivery, resource: "ROUTER_RESOURCE_QUEUE", routerConversationId: "second" });
  route({ _wsDelivery: validDelivery, resource: "ROUTER_RESOURCE_LATER" });
  route({ _wsDelivery: validDelivery });
  assert.deepEqual(router, [{ resource: "bindings" }, { resource: "queue", routerConversationId: "second" }, "reread", "reread"]);
  release();
  route({ _wsDelivery: validDelivery, resource: "ROUTER_RESOURCE_QUEUE" });
  assert.equal(router.length, 4);
  state.emitReady(true);
  state.emitReady(true);
  assert.equal(state.inboxRereads(), 0);
  t.mock.timers.tick(400);
  assert.equal(state.inboxRereads(), 1);
});

test("AgentRealtime skips recovery on clean initial ready but recovers on reconnect, interruption, or delayed initial ready", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });

  // Clean cold start: first ready does not trigger a redundant full recovery.
  const clean = await realtime();
  t.after(() => clean.service.dispose());
  clean.emitState("connecting");
  assert.equal(clean.service.isReady, false);
  clean.emitReady(true);
  assert.equal(clean.service.isReady, true);
  assert.deepEqual(clean.states, ["connecting", "ready"]);
  assert.deepEqual(clean.recoveries, []);

  // Subsequent disconnect + reconnect triggers full recovery.
  clean.emitReady(false);
  assert.equal(clean.service.isReady, false);
  clean.emitReady(true);
  assert.equal(clean.service.isReady, true);
  assert.deepEqual(clean.recoveries, [undefined]);

  // Repeated ready after already connected also recovers, once the recovery interval ends.
  clean.emitReady(true);
  assert.deepEqual(clean.recoveries, [undefined]);
  t.mock.timers.tick(5_000);
  assert.deepEqual(clean.recoveries, [undefined, undefined]);

  // Interruption before first ready (e.g. initial connect had to retry) recovers on first ready.
  const retried = await realtime();
  t.after(() => retried.service.dispose());
  retried.emitState("reconnecting");
  retried.emitReady(true);
  assert.deepEqual(retried.recoveries, [undefined]);

  // Delayed first ready past the startup grace window recovers to close any event gap.
  const delayed = await realtime();
  t.after(() => delayed.service.dispose());
  t.mock.timers.tick(5_000);
  delayed.emitReady(true);
  assert.deepEqual(delayed.recoveries, [undefined]);
});

test("a flapping connection reads back at most once per recovery interval", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const live = await realtime();
  t.after(() => live.service.dispose());
  live.emitReady(true);
  assert.deepEqual(live.recoveries, []);

  for (let flap = 0; flap < 20; flap++) {
    live.emitReady(false);
    live.emitReady(true);
  }
  assert.deepEqual(live.recoveries, [undefined]);
  assert.equal(live.summaryRereads(), 0);
  assert.equal(live.inboxRereads(), 0);
  t.mock.timers.tick(150);
  assert.equal(live.summaryRereads(), 1);
  assert.equal(live.inboxRereads(), 0);
  t.mock.timers.tick(250);
  assert.equal(live.inboxRereads(), 1);

  // The flaps after the first recovery share one more recovery when the interval ends.
  t.mock.timers.tick(4_600);
  assert.deepEqual(live.recoveries, [undefined, undefined]);
  assert.equal(live.inboxRereads(), 1);
  t.mock.timers.tick(400);
  assert.equal(live.inboxRereads(), 2);
  t.mock.timers.tick(60_000);
  assert.equal(live.recoveries.length, 2);

  // Disposal drops a coalesced recovery and pending staggered rereads that have not run yet.
  live.emitReady(false);
  live.emitReady(true);
  live.emitReady(false);
  live.emitReady(true);
  assert.equal(live.recoveries.length, 3);
  live.service.dispose();
  t.mock.timers.tick(5_000);
  assert.equal(live.recoveries.length, 3);
  assert.equal(live.inboxRereads(), 2);
});

test("AgentRealtime staggers hint rereads across tiers on reconnect and delayed initial connect, and cancels pending tiers on disconnect or unsubscribe", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const live = await realtime();
  t.after(() => live.service.dispose());
  const order = [];
  live.service.on("dokod.router.state.changed", {
    apply() {},
    reread() { order.push("router"); },
  });
  live.service.on("dokod.workspace.git_summary.changed", {
    apply() {},
    reread() { order.push("git"); },
  });
  const releaseSkill = live.service.on("dokod.account_skill.changed", {
    apply() {},
    reread() { order.push("skill"); },
  });

  // Delayed initial ready (>= 5s) triggers tiered recovery without single-tick herd.
  t.mock.timers.tick(5_000);
  live.emitReady(true);
  assert.deepEqual(live.recoveries, [undefined]);
  assert.deepEqual(order, ["router"]);
  assert.equal(live.summaryRereads(), 0);
  assert.equal(live.inboxRereads(), 0);

  // Tier 1 fires at 150ms (thread/git/pr/subtask/outputs/pins together).
  t.mock.timers.tick(149);
  assert.deepEqual(order, ["router"]);
  assert.equal(live.summaryRereads(), 0);
  t.mock.timers.tick(1);
  assert.deepEqual(order, ["router", "git"]);
  assert.equal(live.summaryRereads(), 1);
  assert.equal(live.inboxRereads(), 0);

  // Unsubscribing before Tier 2 skips the released subscriber; remaining Tier 2 fires at 400ms.
  releaseSkill();
  t.mock.timers.tick(249);
  assert.equal(live.inboxRereads(), 0);
  t.mock.timers.tick(1);
  assert.equal(live.inboxRereads(), 1);
  assert.deepEqual(order, ["router", "git"]);

  // Disconnect before Tier 1/2 fires cancels pending staggered rereads.
  t.mock.timers.tick(5_000);
  live.emitReady(false);
  live.emitReady(true);
  assert.deepEqual(order, ["router", "git", "router"]);
  live.emitReady(false);
  t.mock.timers.tick(1_000);
  assert.equal(live.summaryRereads(), 1);
  assert.equal(live.inboxRereads(), 1);
});

test("AgentRealtime retries initial WS endpoint fetch with backoff and recovers on connect", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let endpointAttempts = 0;
  let readyHandler = null;
  let stateHandler = null;
  const connections = [];
  const states = [];
  const recoveries = [];
  let hintRereads = 0;

  const service = new AgentRealtime(
    {
      endpoint: async () => {
        endpointAttempts += 1;
        if (endpointAttempts <= 2) {
          throw new Error(`offline-${endpointAttempts}`);
        }
        return {
          url: "wss://realtime.example/socket",
          tenantId: "tenant",
        };
      },
    },
    "account",
    "node-host",
    (url) => {
      connections.push(url);
      return {
        on: () => () => {},
        onStateChange(handler) {
          stateHandler = handler;
          return () => {
            if (stateHandler === handler) stateHandler = null;
          };
        },
        onReadyChange(handler) {
          readyHandler = handler;
          return () => {
            if (readyHandler === handler) readyHandler = null;
          };
        },
        async connect() {},
        close() {},
      };
    },
  );
  t.after(() => service.dispose());
  service.on("dokod.inbox.changed", {
    apply() {},
    reread() {
      hintRereads += 1;
    },
  });

  service.start(
    () => {},
    (threadId) => recoveries.push(threadId),
    (state) => states.push(state),
  );
  await tick();
  assert.equal(endpointAttempts, 1);
  assert.deepEqual(states, ["offline-1"]);
  assert.equal(connections.length, 0);

  // First retry fires after 1000ms initial backoff.
  t.mock.timers.tick(999);
  await tick();
  assert.equal(endpointAttempts, 1);
  t.mock.timers.tick(1);
  await tick();
  assert.equal(endpointAttempts, 2);
  assert.deepEqual(states, ["offline-1", "offline-2"]);
  assert.equal(connections.length, 0);

  // Second retry backs off by 1.5x (1500ms) and succeeds.
  t.mock.timers.tick(1499);
  await tick();
  assert.equal(endpointAttempts, 2);
  t.mock.timers.tick(1);
  await tick();
  assert.equal(endpointAttempts, 3);
  assert.equal(connections.length, 1);
  assert.ok(readyHandler);

  // Becoming ready after initial endpoint failures must trigger full recovery & staggered hint reread.
  readyHandler(true);
  assert.equal(service.isReady, true);
  assert.deepEqual(states, ["offline-1", "offline-2", "ready"]);
  assert.deepEqual(recoveries, [undefined]);
  assert.equal(hintRereads, 0);
  t.mock.timers.tick(400);
  assert.equal(hintRereads, 1);
});

test("AgentRealtime stops endpoint retries on dispose and cleans up failed socket connect attempts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let endpointAttempts = 0;
  let abortedSignals = 0;
  let closeCalls = 0;
  let releasedHandlers = 0;
  let connectAttempts = 0;

  // Case 1: failed socket.connect() cleans up partial socket/handlers and retries cleanly.
  const recovering = new AgentRealtime(
    {
      endpoint: async () => {
        endpointAttempts += 1;
        return { url: "wss://realtime.example/socket", tenantId: "tenant" };
      },
    },
    "account",
    "node-host",
    () => {
      connectAttempts += 1;
      const attempt = connectAttempts;
      return {
        on: () => () => {
          releasedHandlers += 1;
        },
        onStateChange: () => () => {
          releasedHandlers += 1;
        },
        onReadyChange: () => () => {
          releasedHandlers += 1;
        },
        async connect() {
          if (attempt === 1) throw new Error("handshake failed");
        },
        close() {
          closeCalls += 1;
        },
      };
    },
  );
  recovering.start(() => {}, () => {}, () => {});
  await tick();
  assert.equal(connectAttempts, 1);
  assert.equal(closeCalls, 1);
  assert.ok(releasedHandlers > 0);
  t.mock.timers.tick(1000);
  await tick();
  assert.equal(connectAttempts, 2);
  recovering.dispose();

  // Case 2: dispose() cancels pending retry timer and aborts in-flight endpoint fetch.
  let pendingAttempts = 0;
  const statesAfterDispose = [];
  const disposed = new AgentRealtime(
    {
      endpoint: async (signal) => {
        pendingAttempts += 1;
        signal.addEventListener("abort", () => {
          abortedSignals += 1;
        });
        throw new Error("network down");
      },
    },
    "account",
    "node-host",
    () => {
      assert.fail("socket must never be created when endpoint keeps failing");
    },
  );
  disposed.start(
    () => {},
    () => {},
    (state) => statesAfterDispose.push(state),
  );
  await tick();
  assert.equal(pendingAttempts, 1);
  assert.deepEqual(statesAfterDispose, ["network down"]);
  disposed.dispose();
  assert.equal(abortedSignals, 1);

  t.mock.timers.tick(60_000);
  await tick();
  assert.equal(pendingAttempts, 1);
  assert.deepEqual(statesAfterDispose, ["network down"]);

  // Calling start() after dispose() must remain a no-op.
  disposed.start(
    () => {},
    () => {},
    (state) => statesAfterDispose.push(state),
  );
  await tick();
  assert.equal(pendingAttempts, 1);

  // Case 3: dispose() called synchronously inside onState() must not schedule a retry timer.
  let syncDisposeAttempts = 0;
  const syncDisposed = new AgentRealtime(
    {
      endpoint: async () => {
        syncDisposeAttempts += 1;
        throw new Error("fatal-auth");
      },
    },
    "account",
    "node-host",
    () => {
      assert.fail("socket must not be created after sync dispose");
    },
  );
  syncDisposed.start(
    () => {},
    () => {},
    () => syncDisposed.dispose(),
  );
  await tick();
  assert.equal(syncDisposeAttempts, 1);
  t.mock.timers.tick(60_000);
  await tick();
  assert.equal(syncDisposeAttempts, 1);

  // Case 4: backoff caps at 15_000ms across repeated failures.
  let cappedAttempts = 0;
  const capped = new AgentRealtime(
    {
      endpoint: async () => {
        cappedAttempts += 1;
        throw new Error("still-offline");
      },
    },
    "account",
    "node-host",
    () => {
      assert.fail("socket must not be created while endpoint fails");
    },
  );
  t.after(() => capped.dispose());
  capped.start(() => {}, () => {}, () => {});
  await tick();
  assert.equal(cappedAttempts, 1);
  // Exhaust initial backoff steps (1000, 1500, 2250, 3375, 5063, 7594, 11391, 15000).
  for (const expectedDelay of [1000, 1500, 2250, 3375, 5063, 7594, 11391, 15000, 15000]) {
    const before = cappedAttempts;
    t.mock.timers.tick(expectedDelay - 1);
    await tick();
    assert.equal(cappedAttempts, before);
    t.mock.timers.tick(1);
    await tick();
    assert.equal(cappedAttempts, before + 1);
  }
  capped.dispose();

  // Case 5: dispose() while socket.connect() is pending ignores late rejection and schedules no retry.
  let rejectPendingConnect;
  let pendingConnectAttempts = 0;
  const pendingConnectStates = [];
  const pendingConnect = new AgentRealtime(
    {
      endpoint: async () => {
        pendingConnectAttempts += 1;
        return { url: "wss://realtime.example/socket", tenantId: "tenant" };
      },
    },
    "account",
    "node-host",
    () => ({
      on: () => () => {},
      onStateChange: () => () => {},
      onReadyChange: () => () => {},
      connect: () =>
        new Promise((_, reject) => {
          rejectPendingConnect = reject;
        }),
      close() {},
    }),
  );
  pendingConnect.start(
    () => {},
    () => {},
    (state) => pendingConnectStates.push(state),
  );
  await tick();
  assert.equal(pendingConnectAttempts, 1);
  pendingConnect.dispose();
  rejectPendingConnect(new Error("closed during connect"));
  await tick();
  t.mock.timers.tick(60_000);
  await tick();
  assert.equal(pendingConnectAttempts, 1);
  assert.deepEqual(pendingConnectStates, []);
});

test("AgentRealtime aborts in-flight endpoint fetch on dispose, stops retrying permanent auth failures, and skips recovery if disposed in onState('ready')", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });

  // Case 1: True in-flight endpoint(signal) fetch is aborted by dispose() and never schedules retries or creates sockets.
  let inflightSignal = null;
  let inflightCalls = 0;
  const inflightStates = [];
  const inflight = new AgentRealtime(
    {
      endpoint: (signal) => {
        inflightCalls += 1;
        inflightSignal = signal;
        return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
      },
    },
    "account",
    "node-host",
    () => {
      assert.fail("socket must never be created after in-flight endpoint abort");
    },
  );
  inflight.start(
    () => {},
    () => {},
    (state) => inflightStates.push(state),
  );
  await tick();
  assert.equal(inflightCalls, 1);
  assert.equal(inflightSignal.aborted, false);
  inflight.dispose();
  assert.equal(inflightSignal.aborted, true);
  await tick();
  t.mock.timers.tick(60_000);
  await tick();
  assert.equal(inflightCalls, 1);
  assert.deepEqual(inflightStates, []);

  // Case 2: Permanent auth/permission errors stop retrying instead of looping every 15s.
  // Backend business errors return HTTP 200 with reason UNAUTHENTICATED / PERMISSION_DENIED;
  // gateways may also return bare HTTP 401 / 403 non-JSON responses.
  for (const error of [
    new DokodServerError("unauthenticated", 200, "UNAUTHENTICATED"),
    new DokodServerError("forbidden", 200, "PERMISSION_DENIED"),
    new DokodClientError("Request failed", 401, "INVALID_RESPONSE"),
    new DokodClientError("Request failed", 403, "INVALID_RESPONSE"),
  ]) {
    let attempts = 0;
    const states = [];
    const authFail = new AgentRealtime(
      {
        endpoint: async () => {
          attempts += 1;
          throw error;
        },
      },
      "account",
      "node-host",
      () => {
        assert.fail("socket must not be created on auth failure");
      },
    );
    t.after(() => authFail.dispose());
    authFail.start(
      () => {},
      () => {},
      (state) => states.push(state),
    );
    await tick();
    assert.equal(attempts, 1);
    assert.deepEqual(states, [error.message]);
    t.mock.timers.tick(60_000);
    await tick();
    assert.equal(attempts, 1);
    authFail.dispose();
  }

  // Case 3: Transient 5xx errors continue backoff retry.
  let transientAttempts = 0;
  const transient = new AgentRealtime(
    {
      endpoint: async () => {
        transientAttempts += 1;
        throw new DokodServerError("service unavailable", 503, "UNAVAILABLE");
      },
    },
    "account",
    "node-host",
    () => {
      assert.fail("socket must not be created while 503 persists");
    },
  );
  t.after(() => transient.dispose());
  transient.start(() => {}, () => {}, () => {});
  await tick();
  assert.equal(transientAttempts, 1);
  t.mock.timers.tick(1000);
  await tick();
  assert.equal(transientAttempts, 2);
  transient.dispose();

  // Case 4: dispose() called synchronously inside onState("ready") must prevent onRecovery() and hint rereads.
  let readyHandler = null;
  let recoveryCalls = 0;
  let rereadCalls = 0;
  let readyAttempts = 0;
  const disposeOnReady = new AgentRealtime(
    {
      endpoint: async () => {
        readyAttempts += 1;
        if (readyAttempts === 1) throw new Error("transient-offline");
        return { url: "wss://realtime.example/socket", tenantId: "tenant" };
      },
    },
    "account",
    "node-host",
    () => ({
      on: () => () => {},
      onStateChange: () => () => {},
      onReadyChange(handler) {
        readyHandler = handler;
        return () => {
          if (readyHandler === handler) readyHandler = null;
        };
      },
      async connect() {},
      close() {},
    }),
  );
  disposeOnReady.on("dokod.inbox.changed", {
    apply() {},
    reread() {
      rereadCalls += 1;
    },
  });
  disposeOnReady.start(
    () => {},
    () => {
      recoveryCalls += 1;
    },
    (state) => {
      if (state === "ready") disposeOnReady.dispose();
    },
  );
  await tick();
  t.mock.timers.tick(1000);
  await tick();
  assert.ok(readyHandler);
  readyHandler(true);
  assert.equal(recoveryCalls, 0);
  assert.equal(rereadCalls, 0);
});

test("AgentRealtime.reconnect tears down a half-open socket, cancels backoff, and triggers recovery once ready", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let endpointCalls = 0;
  const sockets = [];
  let recoveryCalls = 0;
  let rereadCalls = 0;
  const realtime = new AgentRealtime(
    {
      endpoint: async () => {
        endpointCalls += 1;
        return { url: `wss://realtime.example/socket?n=${endpointCalls}`, tenantId: "tenant" };
      },
    },
    "account",
    "web-tab:1",
    () => {
      const sock = {
        closed: false,
        readyHandler: null,
        on: () => () => {},
        onStateChange: () => () => {},
        onReadyChange(handler) {
          sock.readyHandler = handler;
          return () => {
            if (sock.readyHandler === handler) sock.readyHandler = null;
          };
        },
        async connect() {},
        close() {
          sock.closed = true;
        },
      };
      sockets.push(sock);
      return sock;
    },
  );
  t.after(() => realtime.dispose());
  realtime.on("dokod.thread.changed", {
    apply() {},
    reread() {
      rereadCalls += 1;
    },
  });
  realtime.start(
    () => {},
    () => {
      recoveryCalls += 1;
    },
    () => {},
  );
  await tick();
  assert.equal(sockets.length, 1);
  sockets[0].readyHandler(true);
  assert.equal(realtime.isReady, true);
  assert.equal(recoveryCalls, 0);
  assert.equal(rereadCalls, 0);

  // Force reconnect (e.g. browser online event while old socket is half-open).
  realtime.reconnect();
  await tick();
  assert.equal(sockets[0].closed, true);
  assert.equal(sockets.length, 2);
  assert.equal(realtime.isReady, false);

  // Stale ready callback on closed first socket must be ignored (released).
  assert.equal(sockets[0].readyHandler, null);

  // New socket becoming ready must run full recovery + staggered hint rereads.
  sockets[1].readyHandler(true);
  assert.equal(realtime.isReady, true);
  assert.equal(recoveryCalls, 1);
  assert.equal(rereadCalls, 0);
  t.mock.timers.tick(150);
  assert.equal(rereadCalls, 1);
});

test("AgentRealtime.isHealthy tracks ready state, recovery gaps, and inbound frame/heartbeat recency", async (t) => {
  const origNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  t.after(() => {
    Date.now = origNow;
  });

  let readyHandler = null;
  let stateHandler = null;
  const realtime = new AgentRealtime(
    {
      async endpoint() {
        return { url: "wss://realtime.example/ws", tenantId: "tenant-1" };
      },
    },
    "account-1",
    "web-tab:health",
    () => ({
      on() {
        return () => {};
      },
      onStateChange(cb) {
        stateHandler = cb;
        return () => {
          stateHandler = null;
        };
      },
      onReadyChange(cb) {
        readyHandler = cb;
        return () => {
          readyHandler = null;
        };
      },
      async connect() {},
      close() {},
    }),
  );
  t.after(() => realtime.dispose());

  assert.equal(realtime.isHealthy(90_000), false);
  realtime.start(() => {}, () => {}, () => {});
  await tick();
  readyHandler(true);
  assert.equal(realtime.isHealthy(90_000), true);

  // Silent past the staleness window -> unhealthy until transport activity (e.g. pong) refreshes it.
  now += 95_000;
  assert.equal(realtime.isHealthy(90_000), false);
  realtime.noteConnectionActivity(now);
  assert.equal(realtime.isHealthy(90_000), true);

  // Socket interruption marks unhealthy immediately.
  stateHandler("reconnecting");
  assert.equal(realtime.isHealthy(90_000), false);
});

test("AgentRealtime latches delivery gaps across late pongs until acknowledged or reconnected", async (t) => {
  const origNow = Date.now;
  let wallNow = 2_000_000;
  let monoNow = 10_000;
  Date.now = () => wallNow;
  t.after(() => {
    Date.now = origNow;
  });

  let readyHandler = null;
  let gapEvents = 0;
  const realtime = new AgentRealtime(
    {
      async endpoint() {
        return { url: "wss://realtime.example/ws", tenantId: "tenant-1" };
      },
    },
    "account-1",
    "web-tab:gap-test",
    () => ({
      on() {
        return () => {};
      },
      onStateChange() {
        return () => {};
      },
      onReadyChange(cb) {
        readyHandler = cb;
        return () => {
          readyHandler = null;
        };
      },
      async connect() {},
      close() {},
    }),
    {
      deliveryGapAfterMs: 60_000,
      monotonicNow: () => monoNow,
    },
  );
  t.after(() => realtime.dispose());
  const offGap = realtime.onDeliveryGap(() => {
    gapEvents += 1;
  });
  t.after(() => offGap());

  realtime.start(() => {}, () => {}, () => {});
  await tick();
  readyHandler(true);
  assert.equal(realtime.hasDeliveryGap(), false);
  assert.equal(realtime.isHealthy(60_000), true);

  // Normal 25s heartbeat cadence never latches a gap.
  wallNow += 25_000;
  monoNow += 25_000;
  realtime.noteConnectionActivity();
  assert.equal(realtime.hasDeliveryGap(), false);
  assert.equal(gapEvents, 0);

  // Background timer throttling delays pong past 60s (even with NTP wall-clock jump backwards).
  wallNow -= 5_000;
  monoNow += 85_000;
  assert.equal(realtime.isHealthy(60_000), false);
  assert.equal(realtime.hasDeliveryGap(), true);

  // Late pong revives the socket (isHealthy becomes true again), but the gap stays latched!
  realtime.noteConnectionActivity();
  assert.equal(realtime.isHealthy(60_000), true);
  assert.equal(realtime.hasDeliveryGap(), true);
  assert.equal(gapEvents, 1);

  // Another normal frame does not clear the latch or fire a duplicate callback.
  wallNow += 25_000;
  monoNow += 25_000;
  realtime.noteConnectionActivity();
  assert.equal(realtime.hasDeliveryGap(), true);
  assert.equal(gapEvents, 1);

  // Once HTTP recovery acknowledges the gap, healthy cadence resumes cleanly.
  realtime.acknowledgeDeliveryGap();
  assert.equal(realtime.hasDeliveryGap(), false);
});
