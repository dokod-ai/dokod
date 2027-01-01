import assert from "node:assert/strict";
import { test } from "node:test";
import { holdMicrophone } from "./microphoneHold.ts";
import type { VoiceInputController, VoiceInputPhase } from "./voiceInputController.ts";
import { createVoiceInputActions } from "./voiceInputTurn.ts";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** A composer whose microphone opens and settles when the test says so. */
function composer() {
  let phase: VoiceInputPhase = "idle";
  let settling = Promise.resolve();
  const opened = deferred();
  const settled = deferred();
  const calls: string[] = [];
  const controller = {
    getView: () => ({ phase, session: null }),
    async start() {
      calls.push("start");
      phase = "starting";
      await opened.promise;
      if (phase === "starting") phase = "listening";
    },
    finish() {
      if (phase === "listening") {
        calls.push("finish");
        phase = "idle";
        settling = settled.promise;
      }
      return settling;
    },
    release() {
      if (phase === "listening") void this.finish();
      else if (phase === "starting") this.cancel();
    },
    cancel() {
      if (phase !== "idle") calls.push("cancel");
      phase = "idle";
    },
  };
  const waiting: boolean[] = [];
  const actions = createVoiceInputActions(controller as unknown as VoiceInputController, (next) => waiting.push(next));
  return { actions, calls, opened, settled, waiting, phase: () => phase };
}

async function flush() {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

test("starting in one composer finishes the other and waits for its last words", async () => {
  const first = composer();
  const second = composer();
  first.actions.start();
  await flush();
  first.opened.resolve();
  await flush();
  assert.equal(first.phase(), "listening");

  second.actions.start();
  await flush();
  assert.deepEqual(first.calls, ["start", "finish"]);
  assert.deepEqual(second.calls, []);
  assert.equal(second.actions.currentPhase(), "starting");

  first.settled.resolve();
  await flush();
  assert.deepEqual(second.calls, ["start"]);
  assert.deepEqual(second.waiting, [true, false]);
  second.actions.cancel();
  second.opened.resolve();
});

test("a composer that gives up its turn never opens the microphone", async () => {
  const first = composer();
  const second = composer();
  first.actions.start();
  await flush();
  second.actions.start();
  await flush();
  // The first one had not heard anything yet, so it is dropped, but its microphone still opens late.
  assert.deepEqual(first.calls, ["start", "cancel"]);
  second.actions.release();
  assert.equal(second.actions.currentPhase(), "idle");
  first.opened.resolve();
  await flush();
  assert.deepEqual(second.calls, []);
});

test("giving up a turn and starting again still waits for the previous microphone", async () => {
  const first = composer();
  const second = composer();
  const third = composer();
  first.actions.start();
  await flush();
  second.actions.start();
  await flush();
  second.actions.cancel();
  third.actions.start();
  second.actions.start();
  await flush();
  assert.deepEqual(first.calls, ["start", "cancel"]);
  assert.deepEqual(second.calls, []);
  assert.deepEqual(third.calls, []);
  first.opened.resolve();
  await flush();
  assert.deepEqual(second.calls, ["start"]);
  assert.deepEqual(third.calls, []);
});

test("does not listen while a call has the microphone", () => {
  const { actions } = composer();
  const release = holdMicrophone();
  actions.start();
  assert.equal(actions.currentPhase(), "idle");
  release();
  actions.start();
  assert.equal(actions.currentPhase(), "starting");
});
