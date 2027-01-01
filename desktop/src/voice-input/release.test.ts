import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  readVoiceInputRelease,
  voiceInputPackageSizeLimit,
  voiceInputRuntimeSizeLimit,
} from "./release.ts";

const sha = "a".repeat(64);

async function manifest(value: unknown): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "dokod-voice-release-"));
  const file = join(directory, "voice-input.json");
  await writeFile(file, JSON.stringify(value));
  return file;
}

const valid = {
  version: "2.0.0",
  origin: "https://cdn.example.com/dokod/voice-input/2.0.0/",
  runtime: {
    files: [
      { name: "sherpa-onnx-wasm-web.js", sizeBytes: 94185, sha256: sha },
      { name: "sherpa-onnx-wasm-web.wasm", sizeBytes: 15660910, sha256: sha },
    ],
  },
  packages: [
    {
      id: "zh-en-streaming",
      kind: "streaming",
      modelType: "transducer",
      languages: ["zh", "en"],
      files: [
        { role: "encoder", name: "encoder.onnx", sizeBytes: 42980793, sha256: sha },
        { role: "tokens", name: "tokens.txt", sizeBytes: 56317, sha256: sha },
      ],
    },
    {
      id: "ja-offline",
      kind: "offline",
      modelType: "whisper",
      languages: ["ja"],
      files: [
        { role: "encoder", name: "encoder.onnx", sizeBytes: 29120534, sha256: sha },
        { role: "decoder", name: "decoder.onnx", sizeBytes: 130672026, sha256: sha },
        { role: "tokens", name: "tokens.txt", sizeBytes: 816730, sha256: sha },
      ],
    },
  ],
};

test("读得懂发布了运行时和多个语言包的清单", async () => {
  const file = await manifest(valid);
  try {
    const release = await readVoiceInputRelease(file);
    assert.equal(release.version, "2.0.0");
    assert.equal(release.runtime.length, 2);
    assert.equal(release.packages.length, 2);
    assert.equal(release.packages[0]?.id, "zh-en-streaming");
    assert.deepEqual(release.packages[0]?.languages, ["zh", "en"]);
    assert.equal(release.packages[1]?.files[1]?.role, "decoder");
  } finally {
    await rm(join(file, ".."), { recursive: true, force: true });
  }
});

const withPackage = (patch: Record<string, unknown>) => ({
  ...valid,
  packages: [{ ...valid.packages[0], ...patch }],
});

test("清单缺字段或字段不合法时整份拒绝", async () => {
  const cases: unknown[] = [
    {},
    { ...valid, version: "v2" },
    { ...valid, version: "2.0" },
    { ...valid, origin: "http://cdn.example.com/x/" },
    { ...valid, origin: "https://cdn.example.com/x" },
    { ...valid, runtime: undefined },
    { ...valid, runtime: { files: [] } },
    { ...valid, runtime: { files: [{ name: "a/b", sizeBytes: 1, sha256: sha }] } },
    { ...valid, runtime: { files: [{ name: "ok", sizeBytes: 0, sha256: sha }] } },
    { ...valid, runtime: { files: [{ name: "ok", sizeBytes: 1, sha256: "nope" }] } },
    { ...valid, runtime: { files: [valid.runtime.files[0], valid.runtime.files[0]] } },
    { ...valid, packages: [] },
    { ...valid, packages: [valid.packages[0], valid.packages[0]] },
    { ...valid, packages: [{ ...valid.packages[0], id: "Bad_Id" }] },
    { ...valid, packages: [{ ...valid.packages[0], kind: "realtime" }] },
    // 流式配置里没有 SenseVoice；离线配置里没有流式 CTC。
    { ...valid, packages: [{ ...valid.packages[0], modelType: "senseVoice" }] },
    { ...valid, packages: [{ ...valid.packages[0], modelType: "zipformerCtc" }] },
    withPackage({ languages: [] }),
    withPackage({ languages: ["zh", "zh"] }),
    withPackage({ languages: ["Chinese"] }),
    withPackage({ files: [] }),
    withPackage({ files: [{ role: "encoder", name: "encoder.onnx", sizeBytes: 1, sha256: sha }] }),
    withPackage({
      files: [
        { role: "encoder", name: "encoder.onnx", sizeBytes: 1, sha256: sha },
        { role: "encoder", name: "encoder.onnx", sizeBytes: 1, sha256: sha },
        { role: "tokens", name: "tokens.txt", sizeBytes: 1, sha256: sha },
      ],
    }),
    // 文件名必须与角色对应，否则识别器找不到它。
    withPackage({
      files: [
        { role: "encoder", name: "model.onnx", sizeBytes: 1, sha256: sha },
        { role: "tokens", name: "tokens.txt", sizeBytes: 1, sha256: sha },
      ],
    }),
    withPackage({
      files: [
        { role: "encoder", name: "encoder.onnx", sizeBytes: 1, sha256: sha },
        { role: "tokens", name: "tokens.txt", sizeBytes: 1, sha256: "x" },
      ],
    }),
    withPackage({
      files: [
        { role: "mystery", name: "mystery.onnx", sizeBytes: 1, sha256: sha },
        { role: "tokens", name: "tokens.txt", sizeBytes: 1, sha256: sha },
      ],
    }),
  ];
  for (const value of cases) {
    const file = await manifest(value);
    try {
      await assert.rejects(readVoiceInputRelease(file), /voice input manifest/u, JSON.stringify(value));
    } finally {
      await rm(join(file, ".."), { recursive: true, force: true });
    }
  }
});

test("运行时、单个语言包和整份清单都有下载上限", async () => {
  const runtime = await manifest({
    ...valid,
    runtime: { files: [{ name: "huge.wasm", sizeBytes: voiceInputRuntimeSizeLimit + 1, sha256: sha }] },
  });
  const pkg = await manifest(
    withPackage({
      files: [
        { role: "encoder", name: "encoder.onnx", sizeBytes: voiceInputPackageSizeLimit + 1, sha256: sha },
        { role: "tokens", name: "tokens.txt", sizeBytes: 1, sha256: sha },
      ],
    }),
  );
  try {
    await assert.rejects(readVoiceInputRelease(runtime), /voice input manifest/u);
    await assert.rejects(readVoiceInputRelease(pkg), /voice input manifest/u);
  } finally {
    await rm(join(runtime, ".."), { recursive: true, force: true });
    await rm(join(pkg, ".."), { recursive: true, force: true });
  }
});

test("读不到清单时报错，而不是当成空清单", async () => {
  await assert.rejects(
    readVoiceInputRelease(join(tmpdir(), "dokod-voice-missing", "voice-input.json")),
    /ENOENT/u,
  );
});
