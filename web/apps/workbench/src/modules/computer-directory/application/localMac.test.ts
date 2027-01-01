import assert from "node:assert/strict";
import test from "node:test";
import type { ComputerRecord } from "../contract";
import { LocalMac, type LocalMacBridge } from "./localMac.ts";

const ok = (phase: "started" | "initializing" | "failed" | "standby", computerId?: string) =>
  ({ code: "OK", data: { phase, computerId, name: "Mac", progress: null } });
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

function fixture(bridge: Partial<LocalMacBridge>) {
  const events = new EventTarget();
  Object.defineProperty(globalThis, "window", { configurable: true, value: events });
  const reads: string[] = [];
  const mac = new LocalMac("owner", {
    status: async () => assert.fail(),
    start: async () => assert.fail(),
    diskAccess: async () => ({code: "OK", data: {fullDiskAccess: "denied"}}),
    openDiskSettings: async () => assert.fail(),
    ...bridge,
  }, {
    isLocalMacOnline: () => false,
    find: id => reads.includes(id) ? {computerId: id, kind: "local"} as ComputerRecord : undefined,
    refreshComputer: async id => { reads.push(id); return null; },
  });
  return { mac, reads, focus: () => events.dispatchEvent(new Event("focus")) };
}

test("registration refreshes only this Mac, even before the channel is ready", async t => {
  let phase: "initializing" | "started" = "initializing";
  let guides = 0;
  const { mac, reads, focus } = fixture({
    initialization: async account => {
      assert.equal(account, "owner");
      return ok(phase, "here");
    },
    async openDiskSettings() {
      guides++;
      return { code: "OK", data: { fullDiskAccess: "granted" } };
    },
  });
  t.after(mac.watch());
  await tick();
  assert.deepEqual(reads, ["here"]);
  assert.equal(mac.store.disk, "unknown");
  phase = "started";
  focus();
  await tick();
  assert.equal(mac.store.disk, "denied");
  assert.equal(guides, 0);
  await Promise.all([mac.openDiskSettings(), mac.openDiskSettings()]);
  assert.equal(guides, 1);
  assert.equal(mac.store.disk, "granted");
  assert.deepEqual(reads, ["here"]);
});

test("lost start reply reconciles once, concurrent retries join and logout discards a late read", async t => {
  let starts = 0;
  const late = Promise.withResolvers<ReturnType<typeof ok>>();
  let reads = 0;
  const { mac, focus } = fixture({
    initialization: async () => ++reads === 1 ? ok("failed") : reads === 2 ? ok("started", "here") : late.promise,
    start: async account => {
      starts++;
      assert.equal(account, "owner");
      throw new Error("lost");
    },
  });
  t.after(mac.watch());
  await tick();
  await Promise.all([mac.retry(), mac.retry()]);
  assert.equal(starts, 1);
  assert.equal(mac.store.phase, "started");
  focus();
  mac.dispose();
  late.resolve(ok("started", "other"));
  await tick();
  assert.equal(mac.store.computerId, "here");
  assert.equal(reads, 3);
});

test("a directory update between progress samples joins the exact binding, deletion clears the guide", async t => {
  let id: string | undefined;
  const { mac, focus, reads } = fixture({
    initialization: async () => ok(id ? "started" : "initializing", id),
  });
  t.after(mac.watch());
  await tick();
  assert.equal(mac.store.computerId, "");
  id = "here";
  await mac.reconcileRegistration();
  assert.equal(mac.store.computerId, "here");
  reads.push(id);
  focus();
  await tick();
  assert.equal(mac.store.disk, "denied");
  mac.forget("other");
  assert.equal(mac.store.computerId, id);
  mac.forget(id);
  assert.equal(mac.store.phase, "standby");
  assert.equal(mac.store.disk, "unknown");
});

test("rechecking access on focus hides the guide without opening settings", async t => {
  let granted = false;
  const { mac, focus } = fixture({
    initialization: async () => ok("started", "here"),
    diskAccess: async () => ({ code: "OK", data: { fullDiskAccess: granted ? "granted" : "denied" } }),
  });
  t.after(mac.watch());
  await tick();
  assert.equal(mac.store.disk, "denied");
  granted = true;
  focus();
  await tick();
  assert.equal(mac.store.disk, "granted");
});

test("refreshConnectionPath reads matching local Mac status and clears on forget", async t => {
  let currentPath: { direct: number; relay: number; last?: "direct" | "relay" } | undefined = {
    direct: 1,
    relay: 0,
    last: "direct",
  };
  let statusComputerId = "here";
  const { mac } = fixture({
    initialization: async () => ok("started", "here"),
    status: async () => ({
      code: "OK",
      data: {
        desired: "online",
        registration: { computerId: statusComputerId },
        connectionPath: currentPath,
      },
    }),
  });
  t.after(mac.watch());
  await tick();
  assert.equal(mac.store.connectionPath, undefined);
  await mac.refreshConnectionPath();
  assert.deepEqual(mac.store.connectionPath, { direct: 1, relay: 0, last: "direct" });
  currentPath = { direct: 0, relay: 1, last: "relay" };
  await mac.refreshConnectionPath();
  assert.deepEqual(mac.store.connectionPath, { direct: 0, relay: 1, last: "relay" });
  statusComputerId = "other";
  await mac.refreshConnectionPath();
  assert.equal(mac.store.connectionPath, undefined);
  statusComputerId = "here";
  await mac.refreshConnectionPath();
  assert.deepEqual(mac.store.connectionPath, { direct: 0, relay: 1, last: "relay" });
  mac.forget("here");
  assert.equal(mac.store.connectionPath, undefined);
});
