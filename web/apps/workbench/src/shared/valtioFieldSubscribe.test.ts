import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { proxy, subscribe } from "valtio/vanilla";
import {
  hasThreadMessageMetaChange,
  hasThreadMessageRunIdChange,
  subscribeStoreFields,
} from "./valtioFieldSubscribe.ts";

describe("subscribeStoreFields (Valtio 2.3.2 ops === [] safe)", () => {
  it("fires for primitive, array-replacement, push, and nested edits without enabling unstable_enableOp", async () => {
    const store = proxy({
      messages: [{ id: "m1", text: "hello" }],
      runs: [] as { id: string }[],
      conversationRuns: [] as { id: string }[],
      inputBusy: false,
      phase: "loading" as "loading" | "ready",
      text: "",
      unrelated: 0,
    });

    // Confirm raw Valtio 2.3.2 subscribe still yields empty ops (unstable_enableOp is NOT enabled).
    let rawOpsLen = -1;
    const stopRaw = subscribe(store, (ops) => {
      rawOpsLen = ops.length;
    });

    const events: string[][] = [];
    const stop = subscribeStoreFields(
      store,
      ["messages", "runs", "conversationRuns", "inputBusy", "phase", "text"],
      (changed) => {
        events.push([...changed].sort());
      },
    );

    // Unrelated field should NOT trigger callback
    store.unrelated = 1;
    await Promise.resolve();
    assert.equal(rawOpsLen, 0);
    assert.deepEqual(events, []);

    // Primitive field change
    store.text = "draft";
    await Promise.resolve();
    assert.deepEqual(events, [["text"]]);

    // In-place array push
    store.messages.push({ id: "m2", text: "world" });
    await Promise.resolve();
    assert.deepEqual(events, [["text"], ["messages"]]);

    // Nested element mutation
    store.messages[0]!.text = "hello!";
    await Promise.resolve();
    assert.deepEqual(events, [["text"], ["messages"], ["messages"]]);

    // Multiple fields batched in one microtask
    store.phase = "ready";
    store.inputBusy = true;
    await Promise.resolve();
    assert.deepEqual(events, [["text"], ["messages"], ["messages"], ["inputBusy", "phase"]]);

    // Unsubscribe stops notifications
    stop();
    stopRaw();
    store.runs.push({ id: "t1" });
    await Promise.resolve();
    assert.equal(events.length, 4);
  });

  it("ignores pure streaming assistant text deltas while triggering on runId, completion, new message, user input, and body hydration", async () => {
    interface TestMsg {
      id: string;
      role: "user" | "assistant";
      runId?: string;
      status: string;
      textBody?: { text: string };
      input?: { text: string };
      bodyTruncated?: boolean;
    }

    const store = proxy({
      messages: [
        { id: "u1", role: "user", runId: "t1", status: "accepted", input: { text: "check inbox" } },
        { id: "a1", role: "assistant", runId: "t1", status: "running", textBody: { text: "Hel" } },
      ] as TestMsg[],
      runs: [{ id: "t1" }],
    });

    let runChecks = 0;
    let backlinkChecks = 0;
    let previewChecks = 0;

    const stop = subscribeStoreFields(store, ["messages", "runs"], (changed, next, prev) => {
      if (changed.has("runs") || hasThreadMessageRunIdChange(prev.messages, next.messages)) {
        runChecks += 1;
      }
      if (
        changed.has("runs") ||
        hasThreadMessageMetaChange(prev.messages, next.messages, { checkUserInput: true })
      ) {
        backlinkChecks += 1;
      }
      if (
        changed.has("runs") ||
        hasThreadMessageMetaChange(prev.messages, next.messages, {
          checkUserInput: true,
          checkBodyTruncated: true,
        })
      ) {
        previewChecks += 1;
      }
    });

    // 1. Streaming assistant text deltas (array replaced with same historical refs + updated tail text)
    for (const chunk of ["Hello", "Hello world", "Hello world!"]) {
      store.messages = [
        store.messages[0]!,
        { ...store.messages[1]!, textBody: { text: chunk } },
      ];
      await Promise.resolve();
    }
    assert.equal(runChecks, 0);
    assert.equal(backlinkChecks, 0);
    assert.equal(previewChecks, 0);

    // 2. Assistant message transitions to completed
    store.messages = [
      store.messages[0]!,
      { ...store.messages[1]!, status: "completed", textBody: { text: "Hello world! Done." } },
    ];
    await Promise.resolve();
    assert.equal(runChecks, 0);
    assert.equal(backlinkChecks, 1);
    assert.equal(previewChecks, 1);

    // 3. Truncated body hydrated on an assistant message triggers preview persistence only
    store.messages = [
      store.messages[0]!,
      { ...store.messages[1]!, bodyTruncated: true },
    ];
    await Promise.resolve();
    assert.equal(runChecks, 0);
    assert.equal(backlinkChecks, 1);
    assert.equal(previewChecks, 2);

    // 4. New user message appended triggers all three
    store.messages = [
      ...store.messages,
      { id: "u2", role: "user", runId: "t2", status: "accepted", input: { text: "next" } },
    ];
    await Promise.resolve();
    assert.equal(runChecks, 1);
    assert.equal(backlinkChecks, 2);
    assert.equal(previewChecks, 3);

    // 5. User input text edit (e.g. mention added) triggers backlink + preview, not runId scan
    store.messages = [
      store.messages[0]!,
      store.messages[1]!,
      { ...store.messages[2]!, input: { text: "next [item](mention://inbox-item/i1)" } },
    ];
    await Promise.resolve();
    assert.equal(runChecks, 1);
    assert.equal(backlinkChecks, 3);
    assert.equal(previewChecks, 4);

    stop();
  });
});
