import assert from "node:assert/strict";
import test from "node:test";

import type {
  DriverToParentMessage,
  ParentToDriverMessage,
} from "./protocol.ts";
import {
  DriverInvokeError,
  DriverSupervisor,
  type DriverProcessHandle,
} from "./supervisor.ts";

function createFakeProcess() {
  const sent: ParentToDriverMessage[] = [];
  const msgListeners: Array<(m: DriverToParentMessage) => void> = [];
  const exitListeners: Array<(code: number) => void> = [];
  let killed = false;

  const handle: DriverProcessHandle = {
    postMessage(msg) {
      sent.push(msg);
      if (msg.type === "init") {
        queueMicrotask(() => {
          for (const listener of msgListeners) listener({ type: "ready" });
        });
      }
      if (msg.type === "shutdown") {
        queueMicrotask(() => {
          for (const listener of exitListeners) listener(0);
        });
      }
    },
    kill() {
      killed = true;
      for (const listener of exitListeners) listener(137);
    },
    on(event, listener) {
      if (event === "message") msgListeners.push(listener as (m: DriverToParentMessage) => void);
      else exitListeners.push(listener as (code: number) => void);
    },
  };

  return {
    handle,
    sent,
    wasKilled: () => killed,
    emitMessage: (m: DriverToParentMessage) => {
      for (const listener of msgListeners) listener(m);
    },
    emitExit: (code: number) => {
      for (const listener of exitListeners) listener(code);
    },
  };
}

const CONFIG = { cdpEndpoint: "ws://127.0.0.1:45678", cdpToken: "secret-token" };
const SCRIPT = { controllerId: "ctrl-A", driverKey: "tab-1", method: "RunScript", input: { script: "" } } as const;

function createSupervisor(options: { hasActiveAgentTabs?: () => boolean; idleShutdownMs?: number } = {}) {
  const spawned: Array<ReturnType<typeof createFakeProcess>> = [];
  const supervisor = new DriverSupervisor({
    fork: () => {
      const fake = createFakeProcess();
      spawned.push(fake);
      return fake.handle;
    },
    getConfig: async () => CONFIG,
    hasActiveAgentTabs: options.hasActiveAgentTabs ?? (() => true),
    idleShutdownMs: options.idleShutdownMs,
  });
  return { supervisor, spawned };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

function lastInvoke(process: ReturnType<typeof createFakeProcess>) {
  const message = process.sent.findLast((m) => m.type === "invoke");
  assert.ok(message && message.type === "invoke");
  return message;
}

test("DriverSupervisor 首次调用才启动，token 只经内存首帧传递，崩溃后下次调用重启", async () => {
  const { supervisor, spawned } = createSupervisor();
  assert.equal(supervisor.isRunning(), false);
  assert.equal(spawned.length, 0);

  const call = supervisor.invoke(SCRIPT, new AbortController().signal);
  await settle();
  assert.deepEqual(spawned[0]!.sent[0], { type: "init", ...CONFIG });

  spawned[0]!.emitExit(1);
  await assert.rejects(call, (err: unknown) => {
    assert.ok(err instanceof DriverInvokeError);
    assert.equal(err.failure.code, "DRIVER_EXITED");
    // The script may have changed the page, so nothing promises that it did not.
    assert.equal(err.failure.variant, undefined);
    return true;
  });
  assert.equal(supervisor.isRunning(), false);

  const second = supervisor.invoke(SCRIPT, new AbortController().signal);
  await settle();
  assert.equal(spawned.length, 2);
  spawned[1]!.emitMessage({ type: "result", requestId: lastInvoke(spawned[1]!).requestId, ok: true, data: { shown_nodes: 3 } });
  assert.deepEqual(await second, { shown_nodes: 3 });
  await supervisor.shutdown();
});

test("DriverSupervisor 原样带回驱动报告的失败", async () => {
  const { supervisor, spawned } = createSupervisor();
  const call = supervisor.invoke(SCRIPT, new AbortController().signal);
  await settle();
  const failure = { code: "BROWSER_TARGET_STALE", reason: "e1 is gone", variant: "no_writes" };
  spawned[0]!.emitMessage({ type: "result", requestId: lastInvoke(spawned[0]!).requestId, ok: false, failure });
  await assert.rejects(call, (err: unknown) => {
    assert.ok(err instanceof DriverInvokeError);
    assert.deepEqual(err.failure, failure);
    return true;
  });
  await supervisor.shutdown();
});

test("DriverSupervisor 取消时通知驱动，并以取消原因结束", async () => {
  const { supervisor, spawned } = createSupervisor();
  const cancel = new AbortController();
  const call = supervisor.invoke(SCRIPT, cancel.signal);
  await settle();
  const { requestId } = lastInvoke(spawned[0]!);
  const reason = new Error("stopped");
  cancel.abort(reason);
  await assert.rejects(call, reason);
  assert.deepEqual(spawned[0]!.sent.at(-1), { type: "cancel", requestId });
  await supervisor.shutdown();
});

test("DriverSupervisor 没有 Agent 标签页后自行退出", async () => {
  let active = true;
  const { supervisor, spawned } = createSupervisor({ hasActiveAgentTabs: () => active, idleShutdownMs: 20 });
  const call = supervisor.invoke(SCRIPT, new AbortController().signal);
  await settle();
  spawned[0]!.emitMessage({ type: "result", requestId: lastInvoke(spawned[0]!).requestId, ok: true, data: {} });
  await call;
  active = false;
  supervisor.scheduleIdleCheck();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(supervisor.isRunning(), false);
  await supervisor.shutdown();
});
