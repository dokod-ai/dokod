import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readVoiceInputFile } from "./read.ts";

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "dokod-voice-read-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const model = Uint8Array.from({ length: 10 }, (_, index) => index);
  await writeFile(join(dir, "encoder.onnx"), model);
  await writeFile(join(dir, "empty.txt"), new Uint8Array());
  const files = new Map([
    ["packages/en-streaming/encoder.onnx", join(dir, "encoder.onnx")],
    ["packages/en-streaming/tokens.txt", join(dir, "empty.txt")],
    ["runtime/gone.wasm", join(dir, "gone.wasm")],
  ]);
  const asked: string[] = [];
  const installer = {
    file(path: string) {
      asked.push(path);
      return files.get(path);
    },
  };
  return { dir, model, installer, asked };
}

test("按偏移分片读出已安装的文件，每片附带文件总大小", async (t) => {
  const { model, installer } = await fixture(t);
  const path = "packages/en-streaming/encoder.onnx";
  const slices: number[][] = [];
  for (let offset = 0; offset < model.length;) {
    const reply = await readVoiceInputFile(installer, path, offset, 4);
    assert.equal(reply.code, "OK");
    if (reply.code !== "OK") return;
    assert.equal(reply.data.size, 10);
    slices.push([...reply.data.bytes]);
    offset += reply.data.bytes.byteLength;
  }
  assert.deepEqual(slices, [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9]]);

  const end = await readVoiceInputFile(installer, path, 10, 4);
  assert.equal(end.code, "OK");
  if (end.code === "OK") assert.equal(end.data.bytes.byteLength, 0);

  const empty = await readVoiceInputFile(installer, "packages/en-streaming/tokens.txt", 0);
  assert.deepEqual(empty, { code: "OK", data: { size: 0, bytes: new Uint8Array() } });
});

test("参数不合法时不碰磁盘", async (t) => {
  const { installer, asked } = await fixture(t);
  for (const [path, offset] of [
    [42, 0],
    ["packages/en-streaming/encoder.onnx", -1],
    ["packages/en-streaming/encoder.onnx", 1.5],
    ["packages/en-streaming/encoder.onnx", "0"],
    ["packages/en-streaming/encoder.onnx", Number.MAX_VALUE],
  ] as const) {
    assert.equal((await readVoiceInputFile(installer, path, offset)).code, "INVALID_ARGUMENT");
  }
  assert.deepEqual(asked, []);
  assert.equal((await readVoiceInputFile(installer, "packages/en-streaming/encoder.onnx", 11)).code, "INVALID_ARGUMENT");
});

test("清单外或未装完的文件被拒绝，回复里不带本机路径", async (t) => {
  const { dir, installer } = await fixture(t);
  const outside = await readVoiceInputFile(installer, "../../etc/passwd", 0);
  assert.equal(outside.code, "FAILED_PRECONDITION");
  // Listed but missing on disk by the time it is opened.
  const gone = await readVoiceInputFile(installer, "runtime/gone.wasm", 0);
  assert.equal(gone.code, "UNAVAILABLE");
  for (const reply of [outside, gone]) {
    assert.equal(JSON.stringify(reply).includes(dir), false);
  }
});
