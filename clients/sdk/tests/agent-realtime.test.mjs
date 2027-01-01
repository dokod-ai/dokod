import assert from "node:assert/strict";
import { test } from "node:test";
import { AgentRealtime, DokodServerError } from "@dokod/sdk";

async function connectRealtime(t) {
  const handlers = new Map();
  const service = new AgentRealtime(
    { endpoint: async () => ({ url: "wss://realtime.example/socket", tenantId: "tenant" }) },
    "account",
    "page",
    () => ({
      on(name, handler) {
        handlers.set(name, handler);
        return () => handlers.delete(name);
      },
      onStateChange: () => () => {},
      onReadyChange: () => () => {},
      async connect() {},
      close() {},
    }),
  );
  t.after(() => service.dispose());
  service.start(
    () => {},
    () => {},
    () => {},
  );
  await new Promise((resolve) => setImmediate(resolve));
  return {
    service,
    emit(name, payload) {
      const handler = handlers.get(name);
      assert.ok(handler, `${name} handler not registered`);
      handler({
        ...payload,
        _wsDelivery: { tenant_id: "tenant", user_id: "account", device_id: "page", scope: "user" },
      });
    },
  };
}

test("dokod.thread.changed version parsing forwards valid uint64 strings, omits zero/absent, and rereads on malformed values", async (t) => {
  const live = await connectRealtime(t);
  const applied = [];
  let rereads = 0;
  live.service.on("dokod.thread.changed", {
    apply: (summary) => applied.push(summary),
    reread: () => {
      rereads += 1;
    },
  });

  // 1. Valid positive uint64 strings (including values > Number.MAX_SAFE_INTEGER and max uint64) pass through to apply.
  for (const version of ["1", "42", "9007199254740993", "18446744073709551615"]) {
    live.emit("dokod.thread.changed", {
      threadId: "thread-1",
      version,
      currentRunState: "running",
    });
  }
  assert.equal(rereads, 0);
  assert.deepEqual(applied, [
    { threadId: "thread-1", version: "1", currentRunState: "running" },
    { threadId: "thread-1", version: "42", currentRunState: "running" },
    { threadId: "thread-1", version: "9007199254740993", currentRunState: "running" },
    { threadId: "thread-1", version: "18446744073709551615", currentRunState: "running" },
  ]);

  // 2. "0" and absent version are omitted from the applied ThreadSummary.
  applied.length = 0;
  live.emit("dokod.thread.changed", {
    threadId: "thread-2",
    version: "0",
    currentRunState: "completed",
  });
  live.emit("dokod.thread.changed", {
    threadId: "thread-3",
    currentRunState: "completed",
  });
  assert.equal(rereads, 0);
  assert.deepEqual(applied, [
    { threadId: "thread-2", currentRunState: "completed" },
    { threadId: "thread-3", currentRunState: "completed" },
  ]);
  assert.equal("version" in applied[0], false);
  assert.equal("version" in applied[1], false);

  // 3. Malformed version values are rejected (return null) and trigger reread() without calling apply().
  applied.length = 0;
  const malformed = ["-1", "abc", "01", "18446744073709551616", 123, null, {}];
  for (const badVersion of malformed) {
    live.emit("dokod.thread.changed", {
      threadId: "thread-bad",
      version: badVersion,
      currentRunState: "running",
    });
  }
  assert.deepEqual(applied, []);
  assert.equal(rereads, malformed.length);
});

test("dokod.thread.changed preserves waitingSummary and voice origin via descriptor-generated readers", async (t) => {
  const live = await connectRealtime(t);
  const applied = [];
  let rereads = 0;
  live.service.on("dokod.thread.changed", {
    apply: (summary) => applied.push(summary),
    reread: () => {
      rereads += 1;
    },
  });

  live.emit("dokod.thread.changed", {
    threadId: "voice-thread-1",
    version: "5",
    currentRunState: "running",
    progress: {
      section: "needs_me",
      state: "waiting",
      runId: "run-9",
      lastActivityAt: "2026-12-02T08:00:00Z",
      waitingSummary: "Approve deployment to production",
    },
    threadState: {
      id: "voice-thread-1",
      origin: "voice",
      status: "open",
      title: "Voice call",
    },
  });

  assert.equal(rereads, 0);
  assert.deepEqual(applied, [
    {
      threadId: "voice-thread-1",
      version: "5",
      currentRunState: "running",
      progress: {
        section: "needs_me",
        state: "waiting",
        runId: "run-9",
        lastActivityAt: "2026-12-02T08:00:00Z",
        canMarkDone: false,
        canUnmarkDone: false,
        waitingSummary: "Approve deployment to production",
      },
      threadState: {
        id: "voice-thread-1",
        origin: "voice",
        status: "open",
        title: "Voice call",
      },
    },
  ]);
});

test("a failed connection stays connecting while it is retried and not once the endpoint refuses it", async (t) => {
  const connecting = async (error) => {
    const service = new AgentRealtime(
      { endpoint: async () => { throw error; } },
      "account",
      "page",
      () => assert.fail("no endpoint, no socket"),
    );
    t.after(() => service.dispose());
    service.start(() => {}, () => {}, () => {});
    assert.equal(service.isConnecting, true);
    await new Promise((resolve) => setImmediate(resolve));
    return service.isConnecting;
  };
  assert.equal(await connecting(new Error("offline")), true);
  assert.equal(await connecting(new DokodServerError("signed out", 401, "UNAUTHENTICATED", false)), false);
});
