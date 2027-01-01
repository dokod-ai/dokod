import assert from "node:assert/strict";
import { it } from "node:test";
import { desktopUpdaterBridge, type DesktopUpdate, type DesktopUpdaterBridge } from "../contract.ts";
import { DesktopUpdater } from "./desktopUpdate.ts";

const version = "1.2.3";

function desktop() {
  const calls: string[] = [];
  const snapshot = Promise.withResolvers<DesktopUpdate>();
  const listeners = new Set<(state: DesktopUpdate) => void>();
  const bridge: DesktopUpdaterBridge = {
    onStateChange(listener) {
      calls.push("subscribe");
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getState() { calls.push("read"); return snapshot.promise; },
    async download() { calls.push("download"); },
    async restart() { calls.push("restart"); },
  };
  return { bridge, calls, snapshot, listeners, emit: (state: DesktopUpdate) => listeners.forEach(fn => fn(state)) };
}

it("hides the action in browsers and shells without the complete updater", context => {
  context.after(() => { Reflect.deleteProperty(globalThis, "window"); });
  for (const host of [{}, { dokodDesktop: {} }, { dokodDesktop: { updater: { getState() {} } } }]) {
    Reflect.set(globalThis, "window", host);
    assert.equal(desktopUpdaterBridge(), null);
  }
});

it("subscribes before reading, prefers live progress and releases the listener", async () => {
  const { bridge, calls, snapshot, emit, listeners } = desktop();
  const service = new DesktopUpdater(bridge);
  const progress = { status: "downloading", version, percent: 47.5 } as const;
  emit(progress);
  snapshot.resolve({ status: "available", version });
  await snapshot.promise;
  assert.deepEqual(calls, ["subscribe", "read"]);
  assert.deepEqual(service.store.state, progress);
  service.dispose();
  assert.equal(listeners.size, 0);
});

it("downloads once per gesture, ignores busy phases and retries a native failure", async () => {
  const { bridge, calls, snapshot, emit } = desktop();
  const service = new DesktopUpdater(bridge);
  await service.activate();
  snapshot.resolve({ status: "available", version });
  await snapshot.promise;
  assert.deepEqual(calls, ["subscribe", "read"]);
  const first = service.activate();
  assert.equal(service.store.pending, true);
  assert.deepEqual(calls, ["subscribe", "read", "download"]);
  await service.activate();
  await first;
  for (const state of [
    { status: "downloading", version, percent: 100 },
    { status: "preparing", version },
    { status: "installing", version },
  ] as const) {
    emit(state);
    await service.activate();
  }
  emit({ status: "error", version });
  await service.activate();
  assert.deepEqual(calls, ["subscribe", "read", "download", "download"]);
  service.dispose();
});

it("leaves the first prompt to Desktop, then lets the user request it again after Later", async () => {
  const { bridge, calls, snapshot, emit } = desktop();
  const prompt = Promise.withResolvers<void>();
  bridge.restart = () => { calls.push("restart"); return prompt.promise; };
  const service = new DesktopUpdater(bridge);
  snapshot.resolve({ status: "preparing", version });
  await snapshot.promise;
  emit({ status: "ready", version });
  assert.deepEqual(calls, ["subscribe", "read"]);
  const first = service.activate();
  void service.activate();
  assert.deepEqual(calls, ["subscribe", "read", "restart"]);
  prompt.resolve();
  await first;
  assert.equal(service.store.state.status, "ready");
  await service.activate();
  assert.deepEqual(calls, ["subscribe", "read", "restart", "restart"]);
  service.dispose();
});

it("survives IPC failures without losing a later event or the cached restart action", async () => {
  const { bridge, snapshot, emit, calls } = desktop();
  bridge.download = async () => { throw new Error("IPC"); };
  bridge.restart = async () => { calls.push("restart"); throw new Error("IPC"); };
  const service = new DesktopUpdater(bridge);
  snapshot.reject(new Error("IPC"));
  await snapshot.promise.catch(() => {});
  assert.equal(service.store.state.status, "idle");
  emit({ status: "available", version });
  await service.activate();
  assert.equal(service.store.state.status, "error");
  emit({ status: "ready", version });
  await service.activate();
  await service.activate();
  assert.equal(service.store.pending, false);
  assert.deepEqual(calls, ["subscribe", "read", "restart", "restart"]);
  service.dispose();
});

it("asks a shell that can look, and has what it found by the time the look is over", async () => {
  const { bridge, calls } = desktop();
  const asked = Promise.withResolvers<void>();
  let found: DesktopUpdate = { status: "idle" };
  bridge.getState = async () => found;
  bridge.check = () => { calls.push("check"); return asked.promise; };
  const service = new DesktopUpdater(bridge);
  const look = service.check();
  assert.equal(service.check(), look);
  assert.equal(service.store.looked, false);
  found = { status: "available", version };
  asked.resolve();
  await look;
  assert.deepEqual(service.store, { state: found, pending: false, looked: true });

  // A look that fails is over as well: the shell keeps what it last knew.
  bridge.check = async () => { calls.push("check"); throw new Error("offline"); };
  await service.check();
  assert.deepEqual(service.store, { state: found, pending: false, looked: true });
  assert.deepEqual(calls, ["subscribe", "check", "check"]);
  service.dispose();
});
