import assert from "node:assert/strict";
import test from "node:test";
import type { createHomeOutputs, HomeOutputsHost } from "../homeOutputsComposition";
import { HomeOutputsEntry } from "./home-outputs-entry.ts";

const host = {} as HomeOutputsHost;

function createStub() {
  const calls: string[] = [];
  const create = (() => {
    calls.push("create");
    return {
      store: { loaded: true },
      prewarm: () => calls.push("prewarm"),
      dispose: () => calls.push("dispose"),
    };
  }) as unknown as typeof createHomeOutputs;
  return { calls, create };
}

test("the tab and its prewarm share one service", async () => {
  const { calls, create } = createStub();
  const entry = new HomeOutputsEntry(host, async () => create);
  assert.equal(entry.loaded, false);
  await entry.prewarm(() => true);
  assert.equal(entry.loaded, true);
  assert.equal(entry.open(create), entry.open(create));
  entry.dispose();
  assert.deepEqual(calls, ["create", "prewarm", "dispose"]);
});

test("a prewarm that arrives after sign-out opens nothing", async () => {
  const { calls, create } = createStub();
  const entry = new HomeOutputsEntry(host, async () => create);
  const pending = entry.prewarm(() => true);
  entry.dispose();
  await pending;
  assert.deepEqual(calls, []);
});

test("a prewarm checks that the tab is still wanted after the download", async () => {
  const { calls, create } = createStub();
  const entry = new HomeOutputsEntry(host, async () => create);
  let wanted = true;
  const pending = entry.prewarm(() => wanted);
  wanted = false;
  await pending;
  assert.deepEqual(calls, []);
  entry.open(create);
  assert.deepEqual(calls, ["create"]);
});

test("a failed prewarm download stays silent and the tab still opens", async () => {
  const { calls, create } = createStub();
  const entry = new HomeOutputsEntry(host, async () => {
    throw new Error("offline");
  });
  await entry.prewarm(() => true);
  entry.open(create);
  assert.deepEqual(calls, ["create"]);
});
