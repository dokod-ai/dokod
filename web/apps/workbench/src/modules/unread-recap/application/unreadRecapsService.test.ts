import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { UnreadRecap } from "@dokod/sdk";
import type { UnreadRecapsPort } from "../ports/unreadRecapsPort";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export function t(key){return key;}", shortCircuit: true };
    }
    if (specifier === "./failure" && context.parentURL?.endsWith("/conversation.ts")) {
      return { url: "data:text/javascript,export function runFailureMessage() {}", shortCircuit: true };
    }
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const url = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { UnreadRecapsService } = await import("./unreadRecapsService.ts");

const recap = (throughOrdinal: number): UnreadRecap => ({
  routerConversationId: "main",
  items: [{ kind: "done", text: "Report sent", messageId: "m1" }],
  fromOrdinal: 1,
  throughOrdinal,
  createdAt: "2026-12-28T09:00:00Z",
  dismissed: false,
});

function setup(t: TestContext, port: Partial<UnreadRecapsPort>) {
  const unexpected = async () => assert.fail("unexpected request");
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  t.mock.method(console, "warn", () => {});
  return new UnreadRecapsService({ readSettings: unexpected, saveEnabled: unexpected, read: unexpected, dismiss: unexpected, ...port });
}

test("coming back within a minute does not read the recap again", async (t) => {
  let reads = 0;
  const service = setup(t, { read: async () => recap(++reads * 10) });
  await service.refresh("main");
  await service.refresh("main");
  assert.equal(reads, 1);
  t.mock.timers.tick(60_000);
  await service.refresh("main");
  assert.equal(service.store.recaps.main?.throughOrdinal, 20);
});

test("a failed read keeps what is shown and is tried again on the next return", async (t) => {
  const replies: Array<() => Promise<UnreadRecap | null>> = [
    async () => recap(10),
    async () => { throw new Error("offline"); },
    async () => null,
  ];
  const service = setup(t, { read: () => replies.shift()!() });
  await service.refresh("main");
  t.mock.timers.tick(60_000);
  await service.refresh("main");
  assert.equal(service.store.recaps.main?.throughOrdinal, 10);
  await service.refresh("main");
  assert.equal(service.store.recaps.main, undefined);
});

test("a closed recap stays folded until it is opened again, and a later one starts open", async (t) => {
  const dismissed: unknown[] = [];
  let latest = recap(10);
  const service = setup(t, {
    read: async () => latest,
    dismiss: async (id, throughOrdinal) => {
      dismissed.push([id, throughOrdinal]);
      throw new Error("offline");
    },
  });
  await service.refresh("main");
  const closing = service.dismiss("main");
  const folded = () => service.store.recaps.main?.dismissed;
  assert.equal(folded(), true);
  await closing;
  assert.deepEqual(dismissed, [["main", 10]]);
  t.mock.timers.tick(60_000);
  await service.refresh("main");
  assert.equal(folded(), true);
  service.reopen("main");
  assert.equal(folded(), false);
  latest = { ...recap(10), dismissed: true };
  t.mock.timers.tick(60_000);
  await service.refresh("main");
  assert.equal(folded(), false);
  latest = recap(20);
  t.mock.timers.tick(60_000);
  await service.refresh("main");
  assert.deepEqual([service.store.recaps.main?.throughOrdinal, folded()], [20, false]);
});

test("the switch shows what was saved, and why it was not", async (t) => {
  let fail = false;
  const service = setup(t, {
    readSettings: async () => ({ unreadRecapEnabled: true }),
    saveEnabled: async (enabled) => {
      if (fail) throw new Error("offline");
      return { unreadRecapEnabled: enabled };
    },
  });
  assert.equal(service.store.loaded, false);
  await service.load();
  await service.save(false);
  assert.deepEqual([service.store.loaded, service.store.enabled, service.store.error], [true, false, ""]);
  fail = true;
  await service.save(true);
  assert.equal(service.store.enabled, false);
  assert.ok(service.store.error);
});
