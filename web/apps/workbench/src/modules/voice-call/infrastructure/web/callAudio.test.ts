import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, describe, it, mock } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const dir = mkdtempSync(join(tmpdir(), "dokod-call-audio-"));
const outfile = join(dir, "callAudio.mjs");
await build({
  entryPoints: [new URL("./callAudio.ts", import.meta.url).pathname],
  outfile,
  bundle: true,
  format: "esm",
  define: { "import.meta.env.BASE_URL": '"/"' },
  logLevel: "error",
});
after(() => rmSync(dir, { recursive: true, force: true }));
const { openCallAudio } = (await import(pathToFileURL(outfile).href)) as typeof import("./callAudio.ts");

type Step = "capture" | "worklet" | "speaker" | "node" | "source";

describe("openCallAudio", () => {
  let clock = 0;
  let capture: (value: number) => void;
  let failing: Step | undefined;
  let microphoneOn: boolean;
  let openContexts: number;
  let capturing: boolean;
  let loading: Promise<void> | undefined;
  const restore: (() => void)[] = [];

  const reach = (step: Step) => {
    if (step === failing) throw new Error(step);
  };
  const replace = (name: string, value: unknown) => {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restore.push(() => {
      if (before) Object.defineProperty(globalThis, name, before);
      else Reflect.deleteProperty(globalThis, name);
    });
  };

  beforeEach(() => {
    failing = undefined;
    microphoneOn = false;
    openContexts = 0;
    capturing = false;
    loading = undefined;
    mock.timers.enable({ apis: ["setTimeout"] });
    replace("navigator", {
      mediaDevices: {
        getUserMedia: async () => {
          microphoneOn = true;
          const track = { enabled: true, stop: () => { microphoneOn = false; } };
          return { getTracks: () => [track], getAudioTracks: () => [track] };
        },
      },
    });
    replace("AudioContext", class {
      readonly state = "running";
      get currentTime() { return clock; }
      createBufferSource() { return { connect() {}, start() {}, stop() {} }; }
      createBuffer(_: number, length: number, rate: number) {
        const data = new Float32Array(length);
        return { duration: length / rate, copyToChannel: (pcm: Float32Array) => data.set(pcm), getChannelData: () => data };
      }
      readonly sampleRate = 48_000;
      readonly audioWorklet = { addModule: async () => { reach("worklet"); await loading; } };
      constructor(options?: { sampleRate?: number }) {
        reach(options ? "speaker" : "capture");
        openContexts += 1;
      }
      async resume() {}
      async close() { openContexts -= 1; }
      createMediaStreamSource() {
        reach("source");
        return { connect() {}, disconnect() {} };
      }
    });
    replace("AudioWorkletNode", class {
      readonly port = {
        onmessage: null as null | ((event: { data: { samples: Float32Array } }) => void),
        postMessage: (data: unknown) => { if (data === "flush") capturing = false; },
        close() {},
      };
      constructor() {
        reach("node");
        capture = (value) => this.port.onmessage?.({ data: { samples: new Float32Array(1920).fill(value) } });
        capturing = true;
      }
      connect() {}
      disconnect() {}
    });
  });
  afterEach(() => {
    mock.timers.reset();
    for (const undo of restore.splice(0)) undo();
  });

  const open = (signal = new AbortController().signal) => openCallAudio({ onHeard() {}, onLost() {} }, signal);

  it("meters actual input and scheduled output, ignoring silence, muted input and closed calls", async () => {
    const events: boolean[] = [];
    const audio = await openCallAudio({
      onHeard() {}, onLost() {}, onActivity: (on) => events.push(on),
    }, new AbortController().signal);
    clock = 0;
    capture(0);
    capture(0.25);
    audio.play(new Int16Array(2400).fill(5000).buffer);
    capture(0);
    clock = 0.22;
    capture(0);
    audio.silence();
    capture(0);
    audio.setMuted(true);
    capture(1);
    audio.close();
    capture(1);
    assert.deepEqual(events, [false, true, false, true, false]);
  });

  it("keeps the microphone until the call closes it", async () => {
    const audio = await open();
    assert.deepEqual([microphoneOn, openContexts, capturing], [true, 2, true]);
    audio.close();
    // The context of the capture goes on for a moment, so that the browser can let go of the node.
    assert.deepEqual([microphoneOn, openContexts, capturing], [false, 1, false]);
    mock.timers.runAll();
    assert.equal(openContexts, 0);
  });

  it("lets go of the microphone at once when the call is hung up while the worklet still loads", async () => {
    let loaded = () => {};
    loading = new Promise((resolve) => { loaded = resolve; });
    const opening = new AbortController();
    const audio = open(opening.signal);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual([microphoneOn, openContexts], [true, 2]);
    opening.abort();
    assert.deepEqual([microphoneOn, openContexts], [false, 0]);
    loaded();
    await assert.rejects(audio, { reason: "microphone-failed" });
    assert.deepEqual([microphoneOn, openContexts], [false, 0]);
  });

  for (const step of ["capture", "speaker", "worklet", "node", "source"] as const) {
    it(`lets go of the microphone when setting up fails at the ${step}`, async () => {
      failing = step;
      await assert.rejects(open(), { reason: "microphone-failed" });
      mock.timers.runAll();
      assert.deepEqual([microphoneOn, openContexts, capturing], [false, 0, false]);
    });
  }
});
