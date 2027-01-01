import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

// The controller only talks to the engine through `startVoiceInput` and `VoiceInputError`; the
// bundle swaps the engine for a stub whose sessions the test drives directly.
const dir = mkdtempSync(join(tmpdir(), "dokod-voice-controller-"));
const outfile = join(dir, "voiceInputController.mjs");
await build({
  entryPoints: [new URL("./voiceInputController.ts", import.meta.url).pathname],
  outfile,
  bundle: true,
  format: "esm",
  logLevel: "error",
  plugins: [
    {
      name: "engine-stub",
      setup(buildApi) {
        buildApi.onResolve({ filter: /^\.\/voiceInputEngine$/ }, () => ({
          path: "engine-stub",
          namespace: "stub",
        }));
        buildApi.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: `
            export class VoiceInputError extends Error {
              constructor(reason) { super(reason); this.name = "VoiceInputError"; this.reason = reason; }
            }
            export async function startVoiceInput(onFailure, onPartial, signal) {
              return globalThis.__voiceStart(onFailure, onPartial, signal);
            }
          `,
          loader: "js",
        }));
      },
    },
  ],
});
after(() => rmSync(dir, { recursive: true, force: true }));

const { VoiceInputController } = (await import(
  pathToFileURL(outfile).href
)) as typeof import("./voiceInputController.ts");

interface StubSession {
  kind: "streaming" | "offline";
  levelValue: number;
  level(): number;
  finish(): Promise<string>;
  cancel(): void;
  finishCalls: number;
  cancelCalls: number;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function createHarness(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  (globalThis as { window?: unknown }).window = globalThis;
  t.after(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  const drafts: string[] = [];
  /** What the draft held of each utterance when it was over. */
  const ends: Array<string | null> = [];
  let begun = 0;
  const notices: string[] = [];
  const controller = new VoiceInputController({
    onBegin: () => void (begun += 1),
    onDraft: (heard) => void drafts.push(heard),
    whenWritten: (action) => action(),
    onEnd: () => void ends.push(drafts.at(-1) ?? null),
    onNotice: (notice) => void notices.push(notice),
  });

  let handlers: { onFailure(error: { reason: string }): void; onPartial(text: string): void } | null = null;
  const sessions: StubSession[] = [];

  function installSession(kind: "streaming" | "offline") {
    const finished = deferred<string>();
    const session: StubSession = {
      kind,
      levelValue: 0,
      level() {
        return this.levelValue;
      },
      finish() {
        this.finishCalls += 1;
        return finished.promise;
      },
      cancel() {
        this.cancelCalls += 1;
        finished.resolve("");
      },
      finishCalls: 0,
      cancelCalls: 0,
    };
    sessions.push(session);
    (globalThis as { __voiceStart?: unknown }).__voiceStart = async (
      onFailure: (error: { reason: string }) => void,
      onPartial: (text: string) => void,
    ) => {
      handlers = { onFailure, onPartial };
      return session;
    };
    return { session, finished };
  }

  return {
    controller,
    drafts,
    ends,
    begun: () => begun,
    notices,
    sessions,
    installSession,
    partial: (text: string) => handlers!.onPartial(text),
    fail: (reason: string) => handlers!.onFailure({ reason }),
    tick: (ms: number) => t.mock.timers.tick(ms),
    // Timers rescheduled from inside a callback do not fire within the same tick call, so time is
    // advanced in steps shorter than the controller's poll interval.
    advance: (ms: number) => {
      for (let left = ms; left > 0; left -= 50) t.mock.timers.tick(Math.min(50, left));
    },
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

test("a streaming session fills the draft from partial results and completes it once settled", async (t) => {
  const h = createHarness(t);
  const { session, finished } = h.installSession("streaming");

  await h.controller.start();
  assert.equal(h.controller.getView().phase, "listening");
  h.partial("hello");
  h.partial("hello world");
  assert.deepEqual(h.drafts, [
    "hello",
    "hello world",
  ]);

  const done = h.controller.finish();
  assert.equal(session.finishCalls, 1);
  assert.equal(h.controller.getView().phase, "transcribing");
  finished.resolve("hello world!");
  await done;
  assert.equal(h.drafts.at(-1), "hello world!");
  assert.deepEqual(h.notices, []);
});

test("an offline session keeps listening through pauses until the user finishes it, then transcribes", async (t) => {
  const h = createHarness(t);
  const { session, finished } = h.installSession("offline");

  await h.controller.start();
  session.levelValue = 0.3;
  h.advance(500);
  session.levelValue = 0;
  h.advance(20_000);
  await flush();
  assert.equal(session.finishCalls, 0, "a pause does not end the utterance");
  assert.equal(h.controller.getView().phase, "listening");

  void h.controller.finish();
  assert.equal(session.finishCalls, 1);
  assert.equal(h.controller.getView().phase, "transcribing");
  assert.deepEqual(h.drafts, [], "offline models only answer once the utterance has ended");
  finished.resolve("こんにちは");
  await flush();
  assert.equal(h.controller.getView().phase, "idle");
  assert.deepEqual(h.drafts, ["こんにちは"]);
  assert.deepEqual(h.ends, ["こんにちは"]);
  assert.deepEqual(h.notices, []);
});

test("finishing an offline session in which nobody spoke reports that nothing was heard", async (t) => {
  const h = createHarness(t);
  const { finished } = h.installSession("offline");

  await h.controller.start();
  void h.controller.finish();
  finished.resolve("");
  await flush();
  assert.equal(h.controller.getView().phase, "idle");
  assert.deepEqual(h.drafts, []);
  assert.deepEqual(h.notices, ["nothing-heard"]);
});

test("cancelling while an offline utterance is being transcribed drops the late text", async (t) => {
  const h = createHarness(t);
  const { finished } = h.installSession("offline");

  await h.controller.start();
  void h.controller.finish();
  assert.equal(h.controller.getView().phase, "transcribing");

  h.controller.cancel();
  assert.equal(h.controller.getView().phase, "idle");
  finished.resolve("late words");
  await flush();
  assert.deepEqual(h.drafts, []);
  assert.deepEqual(h.notices, []);
});

test("cancelling an offline session closes the microphone without transcribing", async (t) => {
  const h = createHarness(t);
  const { session, finished } = h.installSession("offline");

  await h.controller.start();
  h.controller.cancel();
  assert.equal(session.cancelCalls, 1);
  await flush();
  assert.equal(session.finishCalls, 0, "a cancelled session is not transcribed");
  finished.resolve("ignored");
  await flush();
  assert.deepEqual(h.drafts, []);
});

test("the user limit ends an offline session even while speech continues", async (t) => {
  const h = createHarness(t);
  const { session } = h.installSession("offline");

  await h.controller.start();
  session.levelValue = 0.5;
  for (let elapsed = 0; elapsed < 59_000; elapsed += 100) h.tick(100);
  assert.equal(session.finishCalls, 0);
  for (let elapsed = 59_000; elapsed < 60_500; elapsed += 100) h.tick(100);
  await flush();
  assert.equal(session.finishCalls, 1);
  assert.deepEqual(h.notices, ["limit-reached"]);
});

test("releasing a push-to-talk keeps what was heard, and drops a start that has not opened the microphone", async (t) => {
  const h = createHarness(t);
  const { session, finished } = h.installSession("streaming");
  await h.controller.start();
  h.partial("hello");
  h.controller.release();
  assert.equal(session.finishCalls, 1);
  assert.equal(session.cancelCalls, 0);
  finished.resolve("hello there");
  await flush();
  assert.deepEqual(h.drafts, [
    "hello",
    "hello there",
  ]);
  // Nothing is running any more; letting go again changes nothing.
  h.controller.release();
  assert.equal(session.finishCalls, 1);

  const opening = deferred<StubSession>();
  (globalThis as { __voiceStart?: unknown }).__voiceStart = () => opening.promise;
  const starting = h.controller.start();
  assert.equal(h.controller.getView().phase, "starting");
  h.controller.release();
  assert.equal(h.controller.getView().phase, "idle");
  const late = h.installSession("streaming").session;
  opening.resolve(late);
  await starting;
  // The microphone that opened after the release is closed again right away.
  assert.equal(late.cancelCalls, 1);
  assert.equal(h.controller.getView().phase, "idle");
  assert.deepEqual(h.notices, []);
});

test("finishing again while the utterance settles waits for the same last words", async (t) => {
  const h = createHarness(t);
  const { finished } = h.installSession("streaming");
  await h.controller.start();
  h.partial("hello");
  void h.controller.finish();
  let settled = false;
  void h.controller.finish().then(() => {
    settled = true;
  });
  await flush();
  assert.equal(settled, false);
  finished.resolve("hello there");
  await flush();
  assert.equal(settled, true);
  assert.equal(h.drafts.at(-1), "hello there");
});

test("a guess that arrives after the user finished does not repeat the utterance", async (t) => {
  const h = createHarness(t);
  const { finished } = h.installSession("streaming");
  await h.controller.start();
  h.partial("hello");
  const done = h.controller.finish();
  h.partial("hello there");
  finished.resolve("hello there");
  await done;
  assert.deepEqual(h.drafts, [
    "hello",
    "hello there",
  ]);
});

test("cancelling a transcription does not leave the next wait on the dropped words", async (t) => {
  const h = createHarness(t);
  const { session } = h.installSession("offline");
  await h.controller.start();
  let settled = false;
  void h.controller.finish().then(() => {
    settled = true;
  });
  h.controller.cancel();
  await flush();
  assert.equal(session.cancelCalls, 1);
  assert.equal(settled, true);
  assert.deepEqual(h.drafts, []);
});

test("cancelling a start aborts it, and one that is listening is no longer aborted", async (t) => {
  const h = createHarness(t);
  const signals: AbortSignal[] = [];
  h.installSession("streaming");
  const stub = globalThis as { __voiceStart?: unknown };
  const open = stub.__voiceStart as (...args: unknown[]) => Promise<unknown>;
  stub.__voiceStart = (failure: unknown, partial: unknown, signal: AbortSignal) => {
    signals.push(signal);
    return signals.length === 1 ? new Promise(() => {}) : open(failure, partial);
  };
  void h.controller.start();
  h.controller.cancel();
  assert.equal(signals[0].aborted, true);
  void h.controller.start();
  await flush();
  assert.equal(h.controller.getView().phase, "listening");
  h.controller.cancel();
  assert.equal(signals[1].aborted, false);
});

test("cancelling takes back what the draft was given, and only then", async (t) => {
  const h = createHarness(t);
  h.installSession("streaming");
  await h.controller.start();
  assert.equal(h.begun(), 1);
  h.controller.cancel();
  assert.deepEqual(h.drafts, []);
  await h.controller.start();
  h.partial("hello");
  h.controller.cancel();
  assert.deepEqual(h.drafts, ["hello", ""]);
  assert.deepEqual(h.ends, [null, ""]);
});

test("finishing just before the limit clears that timer without disabling the next one", async (t) => {
  const h = createHarness(t);
  const first = h.installSession("streaming");
  await h.controller.start();
  h.partial("今天");
  h.tick(59_900);
  const done = h.controller.finish();
  h.tick(200);
  first.finished.resolve("今天下午");
  await done;
  assert.deepEqual(h.ends, ["今天下午"]);
  assert.deepEqual(h.notices, []);
  assert.equal(first.session.finishCalls, 1);

  const next = h.installSession("streaming");
  await h.controller.start();
  h.tick(59_999);
  assert.equal(next.session.finishCalls, 0);
  h.tick(1);
  assert.equal(next.session.finishCalls, 1);
  next.finished.resolve("明天");
  await flush();
  assert.deepEqual(h.ends, ["今天下午", "明天"]);
  assert.deepEqual(h.notices, ["limit-reached"]);
});

test("leaving the composer while a streaming transcript settles drops the pending tail", async (t) => {
  const h = createHarness(t);
  const { session, finished } = h.installSession("streaming");
  await h.controller.start();
  h.partial("今天");
  const done = h.controller.finish();
  h.controller.cancel();
  finished.resolve("今天下午");
  await done;
  assert.equal(session.cancelCalls, 1);
  assert.deepEqual(h.drafts, ["今天", ""]);
  assert.deepEqual(h.ends, [""]);
  assert.deepEqual(h.notices, []);
});

test("a stalled final transcript releases the recognizer and keeps the partial draft", async (t) => {
  const h = createHarness(t);
  const { session } = h.installSession("streaming");
  await h.controller.start();
  h.partial("今天");
  const done = h.controller.finish();
  h.tick(6001);
  await done;
  assert.equal(session.cancelCalls, 1);
  assert.equal(h.controller.getView().phase, "idle");
  assert.deepEqual(h.ends, ["今天"]);
  assert.deepEqual(h.notices, ["recognizer-unavailable"]);
});

test("a recognizer failure while flushing the microphone preserves displayed words", async (t) => {
  const h = createHarness(t);
  const { finished } = h.installSession("streaming");
  await h.controller.start();
  h.partial("今天");
  const done = h.controller.finish();
  h.fail("recognizer-unavailable");
  finished.resolve("今天下午");
  await done;
  assert.deepEqual(h.drafts, ["今天"]);
  assert.deepEqual(h.ends, ["今天"]);
  assert.deepEqual(h.notices, ["recognizer-unavailable"]);
  assert.equal(h.controller.getView().phase, "idle");
});
