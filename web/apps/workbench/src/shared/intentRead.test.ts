import assert from "node:assert/strict";
import { test } from "node:test";
import { IntentRead } from "./intentRead.ts";

test("intent reads join in flight and expose a completed value synchronously", async () => {
  const intent = new IntentRead<string>();
  const signal = new AbortController().signal;
  const gate = Promise.withResolvers<string>();
  let reads = 0;
  const read = () => { reads++; return gate.promise; };
  intent.warm("a", read);
  intent.warm("a", read);
  const pending = intent.read("a", signal, read);
  gate.resolve("first");
  assert.equal(await pending, "first");
  assert.equal(reads, 1);
  intent.warm("b", async () => "second");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(intent.read("b", signal, read), "second");
});

test("keyed invalidation preserves an unrelated intent and aborts the matching read", async () => {
  const intent = new IntentRead<string>();
  let pending: AbortSignal | undefined;
  intent.warm("b", async signal => { pending = signal; return "old"; });
  intent.clear("a");
  assert.equal(pending?.aborted, false);
  intent.clear("b");
  assert.equal(pending?.aborted, true);
  assert.equal(await intent.read("b", new AbortController().signal, async () => "fresh"), "fresh");
});

test("superseded requests abort, and a failed preload can retry on open", async () => {
  const intent = new IntentRead<string>();
  const owner = new AbortController();
  let first: AbortSignal | undefined;
  intent.warm("a", async signal => { first = signal; return "old"; });
  intent.warm("b", async () => { throw new Error("offline"); });
  assert.equal(first?.aborted, true);
  assert.equal(await intent.read("b", owner.signal, async () => "retry"), "retry");
  intent.warm("c", () => { throw new Error("sync"); });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await intent.read("c", owner.signal, async () => "fresh"), "fresh");
});
