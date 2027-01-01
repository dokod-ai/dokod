import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function hash(data) {
  return createHash("sha256").update(data).digest("hex");
}

function tarArchive(cwd, names) {
  const tar = spawnSync("tar", ["-czf", "-", ...names], { cwd });
  assert.equal(tar.status, 0, String(tar.stderr));
  return tar.stdout;
}

async function createVoiceFixture(t) {
  const root = await mkdtemp(join(tmpdir(), "voice-input-sync-"));
  t.after(() => rm(root, { force: true, recursive: true }));

  const toolsDir = join(root, "tools", "voice-input");
  await mkdir(toolsDir, { recursive: true });
  await cp(new URL("../asset-cache.mjs", import.meta.url), join(root, "tools", "asset-cache.mjs"));
  await cp(new URL("sync-voice-input.mjs", import.meta.url), join(toolsDir, "sync-voice-input.mjs"));

  const runtimeBytes = Buffer.from("fixture runtime script");
  const wasmBytes = Buffer.from("fixture runtime wasm");
  const modelBytes = Buffer.from("fixture-onnx-model-bytes");
  const noticeBytes = Buffer.from("fixture-license-notice");

  const runtimeStage = join(root, "runtime-stage");
  await mkdir(join(runtimeStage, "assets"), { recursive: true });
  await writeFile(join(runtimeStage, "assets", "runtime.js"), runtimeBytes);
  await writeFile(join(runtimeStage, "assets", "runtime.wasm"), wasmBytes);
  const runtimeArchive = tarArchive(runtimeStage, ["assets/runtime.js", "assets/runtime.wasm"]);

  const modelStage = join(root, "model-stage");
  await mkdir(join(modelStage, "pkg"), { recursive: true });
  await writeFile(join(modelStage, "pkg", "encoder.int8.onnx"), modelBytes);
  await writeFile(join(modelStage, "pkg", "unused.onnx"), Buffer.from("not locked"));
  const modelArchive = tarArchive(modelStage, ["pkg/encoder.int8.onnx", "pkg/unused.onnx"]);

  await writeFile(join(root, "runtime.tar.gz"), runtimeArchive);
  await writeFile(join(root, "model.tar.gz"), modelArchive);
  await writeFile(join(root, "notice.txt"), noticeBytes);

  const punctuationBytes = Buffer.from("fixture-punctuation-model");
  const punctuationStage = join(root, "punctuation-stage");
  await mkdir(join(punctuationStage, "punct"), { recursive: true });
  await writeFile(join(punctuationStage, "punct", "model.int8.onnx"), punctuationBytes);
  const punctuationArchive = tarArchive(punctuationStage, ["punct/model.int8.onnx"]);
  await writeFile(join(root, "punctuation.tar.gz"), punctuationArchive);

  const lock = {
    punctuation: {
      id: "punctuation-xx",
      packages: ["xx-streaming"],
      archive: {
        name: "fixture-punctuation",
        url: "https://fixture.invalid/punctuation.tar.gz",
        sizeBytes: punctuationArchive.length,
        sha256: hash(punctuationArchive),
      },
      files: {
        "model.onnx": { member: "punct/model.int8.onnx", sizeBytes: punctuationBytes.length, sha256: hash(punctuationBytes) },
      },
    },
    runtime: {
      name: "fixture-runtime",
      url: "https://fixture.invalid/runtime.tar.gz",
      sizeBytes: runtimeArchive.length,
      sha256: hash(runtimeArchive),
      files: {
        "runtime.js": { member: "assets/runtime.js", sizeBytes: runtimeBytes.length, sha256: hash(runtimeBytes) },
        "runtime.wasm": { member: "assets/runtime.wasm", sizeBytes: wasmBytes.length, sha256: hash(wasmBytes) },
      },
    },
    notices: {
      "NOTICE.txt": { url: "https://fixture.invalid/notice.txt", sizeBytes: noticeBytes.length, sha256: hash(noticeBytes) },
    },
    packages: [
      {
        id: "xx-streaming",
        kind: "streaming",
        modelType: "transducer",
        languages: ["xx", "yy"],
        archive: {
          name: "fixture-model",
          url: "https://fixture.invalid/model.tar.gz",
          sizeBytes: modelArchive.length,
          sha256: hash(modelArchive),
        },
        files: {
          "encoder.onnx": { member: "pkg/encoder.int8.onnx", sizeBytes: modelBytes.length, sha256: hash(modelBytes) },
        },
      },
    ],
  };
  await writeFile(join(toolsDir, "lock.json"), JSON.stringify(lock));

  const mock = join(root, "mock-fetch.mjs");
  await writeFile(
    mock,
    `
    import { appendFileSync, readFileSync } from "node:fs";
    globalThis.fetch = async (url) => {
      if (process.env.ALLOW_NETWORK !== "1") {
        throw new Error("unexpected network fetch: " + url);
      }
      appendFileSync("fetch.log", url + "\\n");
      if (String(url).endsWith("runtime.tar.gz")) return new Response(readFileSync("runtime.tar.gz"));
      if (String(url).endsWith("punctuation.tar.gz")) return new Response(readFileSync("punctuation.tar.gz"));
      if (String(url).endsWith("model.tar.gz")) return new Response(readFileSync("model.tar.gz"));
      if (String(url).endsWith("notice.txt")) return new Response(readFileSync("notice.txt"));
      return new Response("not found", { status: 404 });
    };
    `,
  );

  const runSync = (env = {}, ...args) =>
    spawnSync(process.execPath, ["--import", mock, join(toolsDir, "sync-voice-input.mjs"), ...args], {
      cwd: root,
      encoding: "utf8",
      env: { PATH: process.env.PATH, ...env },
    });

  return { root, runtimeBytes, wasmBytes, modelBytes, noticeBytes, punctuationBytes, runSync };
}

const releaseDirectory = (root) => join(root, "output", "voice-input");

test("cold sync lays out runtime, packages and the release descriptor, and another worktree hydrates during --check with zero network", async (t) => {
  const cacheDir = await mkdtemp(join(tmpdir(), "voice-input-cache-"));
  t.after(() => rm(cacheDir, { force: true, recursive: true }));

  const first = await createVoiceFixture(t);
  const cold = first.runSync({ ALLOW_NETWORK: "1", DOKOD_ASSET_CACHE_DIR: cacheDir });
  assert.equal(cold.status, 0, cold.stderr || cold.stdout);
  const output = releaseDirectory(first.root);
  assert.equal(await readFile(join(output, "runtime", "runtime.js"), "utf8"), first.runtimeBytes.toString("utf8"));
  assert.equal(await readFile(join(output, "runtime", "runtime.wasm"), "utf8"), first.wasmBytes.toString("utf8"));
  assert.equal(await readFile(join(output, "runtime", "NOTICE.txt"), "utf8"), first.noticeBytes.toString("utf8"));
  // Files are published under their role name, and archive members nobody locked stay behind.
  assert.deepEqual(
    await readFile(join(output, "packages", "xx-streaming", "encoder.onnx"), "utf8"),
    first.modelBytes.toString("utf8"),
  );
  await assert.rejects(stat(join(output, "packages", "xx-streaming", "unused.onnx")), { code: "ENOENT" });
  assert.deepEqual(await readFile(join(output, "packages", "punctuation-xx", "model.onnx")), first.punctuationBytes);
  assert.deepEqual(JSON.parse(await readFile(join(output, "release.json"), "utf8")), {
    packages: [{ id: "xx-streaming", kind: "streaming", modelType: "transducer", languages: ["xx", "yy"] }],
  });

  // Second worktree has ALLOW_NETWORK unset (fetch throws) and runs --check directly.
  const second = await createVoiceFixture(t);
  const checked = second.runSync({ DOKOD_ASSET_CACHE_DIR: cacheDir }, "--check");
  assert.equal(checked.status, 0, checked.stderr || checked.stdout);
  const hydratedOutput = releaseDirectory(second.root);
  const hydratedModel = join(hydratedOutput, "packages", "xx-streaming", "encoder.onnx");
  const hydratedNotice = join(hydratedOutput, "runtime", "NOTICE.txt");
  assert.equal(await readFile(hydratedModel, "utf8"), second.modelBytes.toString("utf8"));
  assert.equal(await readFile(hydratedNotice, "utf8"), second.noticeBytes.toString("utf8"));
  // --check only verifies; it does not write the descriptor.
  await assert.rejects(stat(join(hydratedOutput, "release.json")), { code: "ENOENT" });
  // Same-filesystem hydration reuses the cached blob inode via hardlink.
  const blobStat = await stat(join(cacheDir, "blobs", hash(second.modelBytes)));
  const modelStat = await stat(hydratedModel);
  assert.equal(modelStat.ino, blobStat.ino);
});

test("--only fetches one package and nothing else", async (t) => {
  const cacheDir = await mkdtemp(join(tmpdir(), "voice-input-only-cache-"));
  t.after(() => rm(cacheDir, { force: true, recursive: true }));
  const fixture = await createVoiceFixture(t);
  const env = { ALLOW_NETWORK: "1", DOKOD_ASSET_CACHE_DIR: cacheDir };
  const synced = fixture.runSync(env, "--only=punctuation-xx");
  assert.equal(synced.status, 0, synced.stderr || synced.stdout);
  const output = releaseDirectory(fixture.root);
  assert.deepEqual(await readFile(join(output, "packages", "punctuation-xx", "model.onnx")), fixture.punctuationBytes);
  assert.equal(await readFile(join(fixture.root, "fetch.log"), "utf8"), "https://fixture.invalid/punctuation.tar.gz\n");
  await assert.rejects(stat(join(output, "runtime")), { code: "ENOENT" });
  await assert.rejects(stat(join(output, "release.json")), { code: "ENOENT" });
  assert.notEqual(fixture.runSync(env, "--only=unknown").status, 0);
});

test("--check fails without network when a package file is missing", async (t) => {
  const empty = await mkdtemp(join(tmpdir(), "voice-input-empty-cache-"));
  t.after(() => rm(empty, { force: true, recursive: true }));
  const fixture = await createVoiceFixture(t);
  const checked = fixture.runSync({ DOKOD_ASSET_CACHE_DIR: empty }, "--check");
  assert.equal(checked.status, 1);
  assert.match(checked.stderr, /packages\/xx-streaming\/encoder\.onnx/u);
  assert.match(checked.stderr, /packages\/punctuation-xx\/model\.onnx/u);
  assert.match(checked.stderr, /runtime\/NOTICE\.txt/u);
});

test("corrupted cache blob is rejected and linked worktree can seed from primary checkout", async (t) => {
  const cacheDir = await mkdtemp(join(tmpdir(), "voice-input-corrupt-cache-"));
  t.after(() => rm(cacheDir, { force: true, recursive: true }));

  const primary = await createVoiceFixture(t);
  assert.equal(primary.runSync({ ALLOW_NETWORK: "1", DOKOD_ASSET_CACHE_DIR: "" }).status, 0);

  // Corrupt the blob in cacheDir -> an unlinked checkout fails --check cleanly without network.
  await mkdir(join(cacheDir, "blobs"), { recursive: true });
  await writeFile(join(cacheDir, "blobs", hash(primary.modelBytes)), "bad-bytes");
  const unlinked = await createVoiceFixture(t);
  assert.equal(unlinked.runSync({ DOKOD_ASSET_CACHE_DIR: cacheDir }, "--check").status, 1);

  // Link unlinked checkout as a git worktree of primary -> --check seeds from primary/output/voice-input.
  const worktreeGitDir = join(primary.root, ".git", "worktrees", "wt-voice");
  await mkdir(worktreeGitDir, { recursive: true });
  await writeFile(join(worktreeGitDir, "commondir"), "../..\n");
  await writeFile(join(unlinked.root, ".git"), `gitdir: ${worktreeGitDir}\n`);

  const seeded = unlinked.runSync({ DOKOD_ASSET_CACHE_DIR: cacheDir }, "--check");
  assert.equal(seeded.status, 0, seeded.stderr || seeded.stdout);
  assert.equal(
    await readFile(join(releaseDirectory(unlinked.root), "packages", "xx-streaming", "encoder.onnx"), "utf8"),
    primary.modelBytes.toString("utf8"),
  );
  // Seeding also healed the corrupted cache blob with the verified bytes.
  assert.equal(
    await readFile(join(cacheDir, "blobs", hash(primary.modelBytes)), "utf8"),
    primary.modelBytes.toString("utf8"),
  );
});
