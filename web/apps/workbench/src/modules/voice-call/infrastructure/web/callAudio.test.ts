import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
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
  let failing: Step | undefined;
  let microphoneOn: boolean;
  let openContexts: number;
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
      readonly sampleRate = 48_000;
      readonly audioWorklet = { addModule: async () => reach("worklet") };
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
      readonly port = {};
      constructor() { reach("node"); }
      connect() {}
    });
  });
  afterEach(() => {
    for (const undo of restore.splice(0)) undo();
  });

  const open = () => openCallAudio({ onHeard() {}, onLost() {} }, new AbortController().signal);

  it("keeps the microphone until the call closes it", async () => {
    const audio = await open();
    assert.deepEqual([microphoneOn, openContexts], [true, 2]);
    audio.close();
    assert.deepEqual([microphoneOn, openContexts], [false, 0]);
  });

  for (const step of ["capture", "speaker", "worklet", "node", "source"] as const) {
    it(`lets go of the microphone when setting up fails at the ${step}`, async () => {
      failing = step;
      await assert.rejects(open(), { reason: "microphone-failed" });
      assert.deepEqual([microphoneOn, openContexts], [false, 0]);
    });
  }
});
