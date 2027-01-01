import assert from "node:assert/strict";
import { mkdtemp, open, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  VOICE_INPUT_MANIFEST,
  voiceInputAssets,
  voiceInputManifest,
  writePunctuationModel,
  writeVoiceInputAssets,
} from "../../web/scripts/voice-input-assets.mjs";
import { voiceInputWebManifest } from "./web-manifest.mjs";

const repositoryRoot = resolve(import.meta.dirname, "../..");
const sourceDirectory = resolve(repositoryRoot, "web/apps/workbench/voice-input");

test("the manifest is refused when the lock does not pin a version or every file's digest", () => {
  const lock = {
    version: "2.0.0",
    runtime: { files: { "a.js": { sizeBytes: 1, sha256: "0".repeat(64) } } },
    packages: [
      {
        id: "en-streaming",
        kind: "streaming",
        modelType: "transducer",
        languages: ["en"],
        files: { "tokens.txt": { sizeBytes: 1, sha256: "1".repeat(64) } },
      },
    ],
  };
  assert.equal(voiceInputWebManifest(lock).packages[0].files[0].role, "tokens");
  assert.throws(() => voiceInputWebManifest({ ...lock, version: undefined }), /version/u);
  assert.throws(
    () =>
      voiceInputWebManifest({
        ...lock,
        packages: [{ ...lock.packages[0], files: { "encoder.onnx": { sizeBytes: 1, sha256: "1".repeat(64) } } }],
      }),
    /token table/u,
  );
  assert.throws(
    () =>
      voiceInputWebManifest({
        ...lock,
        packages: [{ ...lock.packages[0], files: { "tokens.txt": { sizeBytes: 0, sha256: "1".repeat(64) } } }],
      }),
    /size/u,
  );
  assert.throws(
    () =>
      voiceInputWebManifest({
        ...lock,
        runtime: { files: { "a.js": { sizeBytes: 1, sha256: "short" } } },
      }),
    /SHA-256/u,
  );
});

test("the punctuation model is published in parts a Workers asset can hold, with its license", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "voice-input-assets-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { id, files: [{ name, sizeBytes }], partBytes } = voiceInputManifest(repositoryRoot).punctuation;
  const source = join(directory, "model");
  const file = await open(source, "w");
  await file.truncate(sizeBytes);
  await file.write("end", sizeBytes - 3);
  await file.close();
  await writePunctuationModel(repositoryRoot, directory, source);

  const published = join(directory, "packages", id);
  const parts = (await readdir(published)).filter((entry) => entry.startsWith(name)).sort();
  assert.deepEqual(parts, Array.from({ length: Math.ceil(sizeBytes / partBytes) }, (_, part) => `${name}.${part}`));
  const bytes = await Promise.all(parts.map((part) => readFile(join(published, part))));
  for (const part of bytes) assert.ok(part.length <= 25 * 1024 * 1024);
  assert.ok(Buffer.concat(bytes).equals(await readFile(source)));
  const license = await readFile(join(published, "LICENSE.txt"), "utf8");
  assert.match(license, /FunASR project, Alibaba Group/u);
  assert.match(license, /Apache License\s+Version 2\.0/u);
});
