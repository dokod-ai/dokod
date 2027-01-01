import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const RATE = 16000;
const source = readFileSync(new URL("../../../voice-input/recognizer.js", import.meta.url), "utf8");

/** The seconds of audio each decode of an offline utterance is given. */
async function decoded(modelType: string, samples: Float32Array): Promise<number[]> {
  const lengths: number[] = [];
  let received: (message: { type: string }) => void = () => {};
  const self = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: (message: { type: string }) => received(message),
  };
  const message = (type: string) => new Promise<void>((resolve, reject) => {
    received = (next) => {
      if (next.type === type) resolve();
      else reject(new Error(JSON.stringify(next)));
    };
  });
  runInNewContext(source, {
    self,
    setTimeout,
    console,
    Uint8Array,
    Float32Array,
    SherpaOnnx: async () => ({ FS: { writeFile() {}, unlink() {} } }),
    OfflineRecognizer: class {
      handle = 1;
      createStream() {
        return { acceptWaveform: (_rate: number, part: Float32Array) => lengths.push(part.length / RATE), free() {} };
      }
      decode() {}
      getResult() {
        return { text: "" };
      }
    },
  });
  const ready = message("ready");
  self.onmessage!({
    data: { type: "load", package: { id: "p", kind: "offline", modelType, files: [] }, wasm: new Uint8Array(), files: [] },
  });
  await ready;
  const transcript = message("transcript");
  self.onmessage!({ data: { type: "audio", session: "s", sampleRate: RATE, samples } });
  self.onmessage!({ data: { type: "finish", session: "s" } });
  await transcript;
  return lengths;
}

/** Audio made of stretches of [seconds, loudness]. */
function audio(...stretches: Array<readonly [number, number]>): Float32Array {
  return Float32Array.from(stretches.flatMap(([seconds, level]) =>
    Array.from({ length: Math.round(seconds * RATE) }, (_, index) => (index % 2 ? level : -level))));
}

const total = (parts: number[]) => parts.reduce((sum, part) => sum + part, 0);

test("a silent recording is not decoded and a long pause splits one", async () => {
  assert.deepEqual(await decoded("wenetCtc", audio([5, 0])), []);
  assert.equal((await decoded("wenetCtc", audio([2, 0.05], [3, 0], [2, 0.05]))).length, 2);
});

test("a few words in a minute of room noise are found", async () => {
  const parts = await decoded("wenetCtc", audio([1, 0.03], [44, 0.001], [1, 0.03], [14, 0.001]));
  assert.equal(parts.length, 2);
  assert.ok(total(parts) < 5);
});

test("two single words with a long pause between them are decoded apart", async () => {
  assert.equal((await decoded("wenetCtc", audio([0.4, 0.03], [9, 0.001], [0.4, 0.03]))).length, 2);
  assert.equal((await decoded("wenetCtc", audio([0.2, 0.03], [9, 0.001], [0.2, 0.03]))).length, 2);
});

test("a knock before or after soft speech does not make the speech count as silence", async () => {
  assert.ok(total(await decoded("wenetCtc", audio([0.1, 0.1], [4, 0.006]))) >= 4);
  assert.ok(total(await decoded("wenetCtc", audio([4, 0.006], [0.1, 0.1]))) >= 4);
  assert.ok(total(await decoded("wenetCtc", audio([0.1, 0.1], [0.5, 0.001], [4, 0.006]))) >= 4);
  assert.ok(total(await decoded("wenetCtc", audio([4.05, 0.006], [0.2, 0.1], [0.05, 0.001]))) >= 4);
});

test("Whisper gets every sample of a long stretch in pieces it can hear", async () => {
  assert.equal((await decoded("whisper", audio([28.5, 0.05]))).length, 1);
  const parts = await decoded("whisper", audio([60, 0.05]));
  assert.ok(parts.every((part) => part >= 1 && part <= 29));
  assert.ok(Math.abs(total(parts) - 60) < 0.001);
});

/** What the locked punctuation model answers for these texts, recorded from the 2.0.3 runtime. */
const PUNCTUATED: Record<string, string> = {
  "今天天气很好": "今天天气很好。",
  "今天天气很好我们下午去公园": "今天天气很好，我们下午去公园。",
  "今天天气很好我们下午去公园散步吧你觉得怎么样": "今天天气很好，我们下午去公园散步吧，你觉得怎么样？",
  "今天天气很好 我们去公园吧 你觉得呢": "今天天气很好，我们去公园吧，你觉得呢？",
  "你吃饭了吗": "你吃饭了吗？",
  "你吃饭了吗我还没吃要不要一起去楼下那家面馆": "你吃饭了吗？我还没吃，要不要一起去楼下那家面馆。",
  "请帮我打开 github 看一下 pull request 四千有没有合并": "请帮我打开github，看一下pull request四千有没有合并。",
  "版本是 2.0.3 价格是 3.5 元": "版本是2 . 0 . 3，价格是3 . 5元。",
  "访问 example.com 看看": "访问example . com看看。",
  "我买了苹果香蕉和橘子": "我买了苹果、香蕉和橘子。",
  "帮我打开 github": "帮我打开github。",
  "can you check the build status tell me if it passed": "can you check the build status？tell me if it passed。",
  "😀你好吗": "😀你好吗？",
  "答非所问": "完全不同。",
};

/**
 * One utterance on a streaming package whose model hears `steps` one after another, each `quiet`
 * more seconds of audio long. Returns everything the page is told.
 */
async function dictated(
  steps: ReadonlyArray<readonly [text: string, quiet?: number]>,
  { punctuation = true, kind = "streaming", broken }: {
    punctuation?: boolean;
    kind?: "streaming" | "offline";
    /** Where the runtime gives up on the punctuation model. */
    broken?: "load" | "run";
  } = {},
): Promise<{ partials: string[]; final: string; asked: string[] }> {
  const partials: string[] = [];
  const asked: string[] = [];
  let settle: (message: { type: string; text?: string }) => void = () => {};
  const self = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage(message: { type: string; text?: string }) {
      if (message.type === "partial") partials.push(message.text!);
      else settle(message);
    },
  };
  let heard = "";
  let now = 0;
  const strings = new Map<number, string>();
  let next = 1;
  const keep = (text: string) => {
    strings.set(next, text);
    return next++;
  };
  const stream = { acceptWaveform() {}, inputFinished() {}, free() {} };
  const model = {
    handle: 1,
    createStream: () => stream,
    isReady: () => false,
    decode() {},
    getResult: () => ({ text: heard }),
  };
  runInNewContext(source, {
    self,
    setTimeout,
    console,
    Uint8Array,
    Float32Array,
    Date: { now: () => now },
    SherpaOnnx: async () => ({
      FS: { writeFile() {}, unlink() {} },
      _malloc: () => next++,
      _free() {},
      setValue() {},
      lengthBytesUTF8: (text: string) => new TextEncoder().encode(text).length,
      stringToUTF8: (text: string, pointer: number) => strings.set(pointer, text),
      UTF8ToString: (pointer: number) => strings.get(pointer)!,
      _SherpaOnnxCreateOfflinePunctuation: () => {
        // The runtime throws the address of a C++ exception, not an Error.
        if (broken === "load") throw 15257960;
        return 7;
      },
      _SherpaOfflinePunctuationAddPunct(_handle: number, pointer: number) {
        const text = strings.get(pointer)!;
        asked.push(text);
        if (broken === "run") throw 15257960;
        assert.ok(text in PUNCTUATED, `no recorded answer for ${JSON.stringify(text)}`);
        return keep(PUNCTUATED[text]);
      },
      _SherpaOfflinePunctuationFreeText() {},
    }),
    createOnlineRecognizer: () => model,
    OfflineRecognizer: class {
      constructor() {
        return model;
      }
    },
  });
  const answer = () => new Promise<{ type: string; text?: string }>((resolve) => { settle = resolve; });
  const ready = answer();
  self.onmessage!({
    data: {
      type: "load",
      package: { id: "zh", kind, modelType: kind === "offline" ? "wenetCtc" : "transducer", files: [] },
      wasm: new Uint8Array(),
      files: [],
      ...(punctuation ? { punctuation: new Uint8Array([1]) } : {}),
    },
  });
  assert.equal((await ready).type, "ready");
  for (const [text, quiet = 0] of steps) {
    heard = text;
    for (const seconds of quiet > 0 ? [0.2, quiet] : [0.2]) {
      now += 1000;
      self.onmessage!({ data: { type: "audio", session: "s", sampleRate: RATE, samples: audio([seconds, 0.05]) } });
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }
  const transcript = answer();
  self.onmessage!({ data: { type: "finish", session: "s" } });
  const message = await transcript;
  assert.equal(message.type, "transcript", JSON.stringify(message));
  return { partials, final: message.text!, asked };
}

test("several Chinese sentences and questions come out punctuated, streaming or offline", async () => {
  for (const kind of ["streaming", "offline"] as const) {
    const said = async (text: string) => (await dictated([[text]], { kind })).final;
    assert.equal(await said("今天天气很好我们下午去公园散步吧你觉得怎么样"), "今天天气很好，我们下午去公园散步吧，你觉得怎么样？");
    assert.equal(await said("你吃饭了吗"), "你吃饭了吗？");
    assert.equal(await said("你吃饭了吗我还没吃要不要一起去楼下那家面馆"), "你吃饭了吗？我还没吃，要不要一起去楼下那家面馆。");
    assert.equal(await said("我买了苹果香蕉和橘子"), "我买了苹果、香蕉和橘子。");
    assert.equal(await said("😀你好吗"), "😀你好吗？");
  }
});

test("text while speaking has marks inside it, and one at its end only once the user pauses", async () => {
  const { partials, final } = await dictated([
    ["今天天气很好"],
    ["今天天气很好我们下午去公园", 0.8],
    ["今天天气很好我们下午去公园散步吧你觉得怎么样"],
  ]);
  assert.deepEqual(partials, [
    "今天天气很好",
    "今天天气很好，我们下午去公园",
    "今天天气很好，我们下午去公园。",
    "今天天气很好，我们下午去公园散步吧，你觉得怎么样",
  ]);
  assert.equal(final, "今天天气很好，我们下午去公园散步吧，你觉得怎么样？");
});

test("the model is asked once for the same words, however long the pause", async () => {
  const { asked } = await dictated([["你吃饭了吗"], ["你吃饭了吗"], ["你吃饭了吗", 3]]);
  assert.deepEqual(asked, ["你吃饭了吗"]);
});

test("the words themselves keep their spaces, numbers and addresses", async () => {
  const said = async (text: string) => (await dictated([[text]])).final;
  assert.equal(await said("请帮我打开 github 看一下 pull request 四千有没有合并"), "请帮我打开 github，看一下 pull request 四千有没有合并。");
  assert.equal(await said("版本是 2.0.3 价格是 3.5 元"), "版本是 2.0.3，价格是 3.5 元。");
  assert.equal(await said("访问 example.com 看看"), "访问 example.com 看看。");
  assert.equal(await said("帮我打开 github"), "帮我打开 github。");
  assert.equal(
    await said("can you check the build status tell me if it passed"),
    "can you check the build status? tell me if it passed.",
  );
});

test("marks the recognizer already wrote are kept and never doubled", async () => {
  assert.equal((await dictated([["今天天气很好，我们去公园吧。你觉得呢？"]])).final, "今天天气很好，我们去公园吧。你觉得呢？");
  assert.equal((await dictated([["你吃饭了吗?"]])).final, "你吃饭了吗?");
  assert.equal((await dictated([["今天天气很好!我们去公园吧.你觉得呢?"]])).final, "今天天气很好!我们去公园吧.你觉得呢?");
});

test("without a punctuation model, or with an answer that does not match, the words come through as heard", async () => {
  const plain = await dictated([["你吃饭了吗", 1]], { punctuation: false });
  assert.deepEqual([plain.partials, plain.final], [["你吃饭了吗"], "你吃饭了吗"]);
  assert.equal((await dictated([["答非所问"]])).final, "答非所问");
});

test("a punctuation model that cannot be loaded or run leaves recognition working", async () => {
  for (const kind of ["streaming", "offline"] as const) {
    for (const broken of ["load", "run"] as const) {
      const { final, asked } = await dictated([["你吃饭了吗"], ["你吃饭了吗我还没吃要不要一起去楼下那家面馆"]], { kind, broken });
      assert.equal(final, "你吃饭了吗我还没吃要不要一起去楼下那家面馆");
      // Once it failed it is not asked again.
      assert.equal(asked.length, broken === "load" ? 0 : 1);
    }
  }
});
