import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { pruneLocalTurboCache, pruneTurboCache } from "./prune-turbo-cache.mjs";

const scriptPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "prune-turbo-cache.mjs"
);

function writeArtifact(cacheDir, hash, payload = "archive", mtimeMs) {
  const paths = [
    join(cacheDir, `${hash}.tar.zst`),
    join(cacheDir, `${hash}-meta.json`),
    join(cacheDir, `${hash}-manifest.json`)
  ];
  writeFileSync(paths[0], payload);
  writeFileSync(paths[1], "{}");
  writeFileSync(paths[2], "{}");
  if (typeof mtimeMs === "number") {
    const stamp = new Date(mtimeMs);
    for (const filePath of paths) {
      utimesSync(filePath, stamp, stamp);
    }
  }
}

function writeSummary(runsDir, name, tasks) {
  writeFileSync(join(runsDir, `${name}.json`), JSON.stringify({ tasks }));
}

describe("pruneTurboCache", () => {
  it("keeps hashes used across all run summaries and removes stale artifacts", () => {
    const root = mkdtempSync(join(tmpdir(), "dokod-turbo-prune-"));
    try {
      const cacheDir = join(root, "cache");
      const runsDir = join(root, "runs");
      mkdirSync(cacheDir, { recursive: true });
      mkdirSync(runsDir, { recursive: true });

      writeArtifact(cacheDir, "aaaa1111");
      writeArtifact(cacheDir, "bbbb2222");
      writeArtifact(cacheDir, "cccc3333");
      writeFileSync(join(cacheDir, "README.txt"), "keep non-artifact");

      writeSummary(runsDir, "run-1", [
        { taskId: "@dokod/sdk#build", hash: "aaaa1111", cache: { status: "HIT" } }
      ]);
      writeSummary(runsDir, "run-2", [
        { taskId: "@dokod/sdk#build", hash: "aaaa1111", cache: { status: "HIT" } },
        { taskId: "@dokod/web-workbench#build", hash: "bbbb2222", cache: { status: "MISS" } }
      ]);

      const result = pruneTurboCache({ cacheDir, runsDir });

      assert.deepEqual(result, {
        runCount: 2,
        activeHashes: 2,
        removedFiles: 3,
        shouldSave: true
      });
      assert.equal(existsSync(join(cacheDir, "aaaa1111.tar.zst")), true);
      assert.equal(existsSync(join(cacheDir, "bbbb2222.tar.zst")), true);
      assert.equal(existsSync(join(cacheDir, "cccc3333.tar.zst")), false);
      assert.equal(existsSync(join(cacheDir, "cccc3333-meta.json")), false);
      assert.equal(existsSync(join(cacheDir, "cccc3333-manifest.json")), false);
      assert.equal(existsSync(join(cacheDir, "README.txt")), true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("sets shouldSave to false when every task is a cache hit", () => {
    const root = mkdtempSync(join(tmpdir(), "dokod-turbo-prune-"));
    try {
      const cacheDir = join(root, "cache");
      const runsDir = join(root, "runs");
      mkdirSync(cacheDir, { recursive: true });
      mkdirSync(runsDir, { recursive: true });

      writeArtifact(cacheDir, "aaaa1111");
      writeSummary(runsDir, "run-1", [
        { taskId: "@dokod/sdk#build", hash: "aaaa1111", cache: { status: "HIT" } }
      ]);

      const result = pruneTurboCache({ cacheDir, runsDir });

      assert.deepEqual(result, {
        runCount: 1,
        activeHashes: 1,
        removedFiles: 0,
        shouldSave: false
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("is a no-op when run summaries are missing", () => {
    const root = mkdtempSync(join(tmpdir(), "dokod-turbo-prune-"));
    try {
      const cacheDir = join(root, "cache");
      mkdirSync(cacheDir, { recursive: true });
      writeArtifact(cacheDir, "aaaa1111");

      const result = pruneTurboCache({ cacheDir, runsDir: join(root, "missing") });

      assert.deepEqual(result, {
        runCount: 0,
        activeHashes: 0,
        removedFiles: 0,
        shouldSave: false
      });
      assert.equal(readdirSync(cacheDir).length, 3);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("pruneLocalTurboCache", () => {
  it("evicts expired hashes first and then oldest hashes exceeding maxBytes while keeping non-artifacts", () => {
    const root = mkdtempSync(join(tmpdir(), "dokod-turbo-local-prune-"));
    try {
      const cacheDir = join(root, "cache");
      mkdirSync(cacheDir, { recursive: true });
      const nowMs = Date.parse("2026-12-22T00:00:00Z");
      const dayMs = 24 * 60 * 60 * 1000;

      // Expired (10 days old)
      writeArtifact(cacheDir, "aaaa1111", "x".repeat(40), nowMs - 10 * dayMs);
      // Within age limit, older of the two remaining (2 days old, 54 bytes total)
      writeArtifact(cacheDir, "bbbb2222", "y".repeat(50), nowMs - 2 * dayMs);
      // Newest (1 hour old, 54 bytes total)
      writeArtifact(cacheDir, "cccc3333", "z".repeat(50), nowMs - 60 * 60 * 1000);
      writeFileSync(join(cacheDir, "README.txt"), "keep non-artifact");

      const result = pruneLocalTurboCache({
        cacheDir,
        maxAgeMs: 7 * dayMs,
        maxBytes: 70,
        nowMs
      });

      assert.equal(result.totalHashes, 3);
      assert.equal(result.keptHashes, 1);
      assert.equal(result.removedHashes, 2);
      assert.equal(result.removedFiles, 6);
      assert.equal(result.keptBytes, 54);
      assert.equal(result.removedBytes, 44 + 54);
      assert.equal(existsSync(join(cacheDir, "aaaa1111.tar.zst")), false);
      assert.equal(existsSync(join(cacheDir, "bbbb2222.tar.zst")), false);
      assert.equal(existsSync(join(cacheDir, "bbbb2222-meta.json")), false);
      assert.equal(existsSync(join(cacheDir, "cccc3333.tar.zst")), true);
      assert.equal(existsSync(join(cacheDir, "README.txt")), true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("is a no-op when cache directory is missing or within age and byte budgets", () => {
    const root = mkdtempSync(join(tmpdir(), "dokod-turbo-local-prune-"));
    try {
      const missingResult = pruneLocalTurboCache({
        cacheDir: join(root, "missing"),
        maxBytes: 100,
        maxAgeMs: 60_000,
        nowMs: Date.now()
      });
      assert.deepEqual(missingResult, {
        totalHashes: 0,
        keptHashes: 0,
        removedHashes: 0,
        removedFiles: 0,
        keptBytes: 0,
        removedBytes: 0
      });

      const cacheDir = join(root, "cache");
      mkdirSync(cacheDir, { recursive: true });
      const nowMs = Date.parse("2026-12-22T00:00:00Z");
      writeArtifact(cacheDir, "dddd4444", "ok", nowMs - 1000);

      const withinResult = pruneLocalTurboCache({
        cacheDir,
        maxBytes: 100,
        maxAgeMs: 60_000,
        nowMs
      });
      assert.equal(withinResult.keptHashes, 1);
      assert.equal(withinResult.removedFiles, 0);
      assert.equal(existsSync(join(cacheDir, "dddd4444.tar.zst")), true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("supports CLI local pruning via --max-bytes and --max-age-days without --runs-dir", () => {
    const root = mkdtempSync(join(tmpdir(), "dokod-turbo-local-cli-"));
    try {
      const cacheDir = join(root, "cache");
      mkdirSync(cacheDir, { recursive: true });
      const nowMs = Date.now();
      writeArtifact(cacheDir, "1111aaaa", "a".repeat(60), nowMs - 10_000);
      writeArtifact(cacheDir, "2222bbbb", "b".repeat(60), nowMs - 1_000);

      const stdout = execFileSync(
        process.execPath,
        [
          scriptPath,
          "--cache-dir",
          cacheDir,
          "--max-bytes",
          "70",
          "--max-age-days",
          "7"
        ],
        { encoding: "utf8" }
      );

      assert.match(stdout, /\[turbo-cache\] mode=local/u);
      assert.equal(existsSync(join(cacheDir, "1111aaaa.tar.zst")), false);
      assert.equal(existsSync(join(cacheDir, "2222bbbb.tar.zst")), true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
