import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { manifestFor, voiceInputRelease } from "./voice-input-manifest.mjs";

const run = promisify(execFile);
const roots = [];

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "dokod-voice-manifest-"));
  roots.push(directory);
  await mkdir(join(directory, "runtime"), { recursive: true });
  await writeFile(join(directory, "runtime", "sherpa-onnx-wasm-web.js"), "runtime-js");
  await writeFile(join(directory, "runtime", "sherpa-onnx-wasm-web.wasm"), "runtime-wasm");
  for (const id of ["zh-en-streaming", "ja-offline"]) {
    await mkdir(join(directory, "packages", id), { recursive: true });
  }
  await writeFile(join(directory, "packages", "zh-en-streaming", "encoder.onnx"), "encoder-bytes");
  await writeFile(join(directory, "packages", "zh-en-streaming", "tokens.txt"), "tokens");
  await writeFile(join(directory, "packages", "ja-offline", "model.onnx"), "model-bytes");
  await writeFile(join(directory, "packages", "ja-offline", "tokens.txt"), "tokens");
  await writeFile(
    join(directory, "release.json"),
    JSON.stringify({
      packages: [
        { id: "zh-en-streaming", kind: "streaming", modelType: "transducer", languages: ["zh", "en"] },
        { id: "ja-offline", kind: "offline", modelType: "senseVoice", languages: ["ja"] },
      ],
    }),
  );
  return directory;
}

test.after(async () => {
  await Promise.all(roots.map((directory) => rm(directory, { recursive: true, force: true })));
});

test("清单收齐运行时和每个语言包，文件按角色命名并带摘要", async () => {
  const release = await voiceInputRelease(await fixture());
  assert.deepEqual(release.runtime.map((file) => file.name), ["sherpa-onnx-wasm-web.js", "sherpa-onnx-wasm-web.wasm"]);
  assert.deepEqual(release.packages.map((pkg) => pkg.id), ["ja-offline", "zh-en-streaming"]);
  const streaming = release.packages.find((pkg) => pkg.id === "zh-en-streaming");
  assert.deepEqual(streaming.languages, ["zh", "en"]);
  assert.deepEqual(streaming.files.map((file) => [file.role, file.name]), [
    ["encoder", "encoder.onnx"],
    ["tokens", "tokens.txt"],
  ]);
  assert.equal(streaming.files[0].sizeBytes, "encoder-bytes".length);
  assert.match(streaming.files[0].sha256, /^[0-9a-f]{64}$/u);
});

test("不认识的模型文件名会被拒绝", async () => {
  const directory = await fixture();
  await writeFile(join(directory, "packages", "ja-offline", "mystery.onnx"), "x");
  await assert.rejects(voiceInputRelease(directory), /Unknown voice input file/u);
});

test("同样的输入写出同样的清单", async () => {
  const directory = await fixture();
  const first = manifestFor("2.0.0", "https://cdn.example.com/v/2.0.0/", await voiceInputRelease(directory));
  const second = manifestFor("2.0.0", "https://cdn.example.com/v/2.0.0/", await voiceInputRelease(directory));
  assert.equal(first, second);
  const manifest = JSON.parse(first);
  assert.equal(manifest.version, "2.0.0");
  assert.deepEqual(manifest.runtime.files.map((file) => file.name), ["sherpa-onnx-wasm-web.js", "sherpa-onnx-wasm-web.wasm"]);
  assert.deepEqual(manifest.packages.map((pkg) => pkg.id), ["ja-offline", "zh-en-streaming"]);
});

test("--check 认得出发布目录变过", async () => {
  const directory = await fixture();
  const out = join(await mkdtemp(join(tmpdir(), "dokod-voice-out-")), "voice-input.json");
  roots.push(join(out, ".."));
  const script = join(import.meta.dirname, "voice-input-manifest.mjs");
  await run(process.execPath, [
    script, "--from", directory, "--origin", "https://cdn.example.com/v/2.0.0/",
    "--version", "2.0.0", "--out", out,
  ]);
  await run(process.execPath, [script, "--from", directory, "--check", "--out", out]);

  await writeFile(join(directory, "packages", "zh-en-streaming", "encoder.onnx"), "different-bytes");
  await assert.rejects(
    run(process.execPath, [script, "--from", directory, "--check", "--out", out]),
    /does not match/u,
  );
});
