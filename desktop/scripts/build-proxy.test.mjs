import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { buildProxy, proxySourcePaths } from "./build-proxy.mjs";

async function seedSources(root) {
  for (const relative of proxySourcePaths) {
    const full = join(root, relative);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, "// stub\n", "utf8");
  }
}

test("原生源码不存在时跳过 dokod-proxy 编译", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dokod-proxy-absent-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let compiled = 0;
  const built = await buildProxy({
    root,
    platform: "darwin",
    compile: async () => { compiled += 1; },
  });
  assert.equal(built, false);
  assert.equal(compiled, 0);
});

test("按源码时间戳增量编译 dokod-proxy，并支持 force 强制重编", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dokod-proxy-build-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await seedSources(root);

  const out = join(root, "dist/computer/dokod-proxy");
  let builds = 0;
  const compile = async (sources, target) => {
    builds += 1;
    assert.equal(sources.length, proxySourcePaths.length);
    await writeFile(target, `binary-${builds}`, "utf8");
  };

  assert.equal(await buildProxy({ root, out, platform: "darwin", compile }), true);
  assert.equal(await readFile(out, "utf8"), "binary-1");

  // Unchanged sources skip recompilation.
  assert.equal(await buildProxy({ root, out, platform: "darwin", compile }), false);
  assert.equal(builds, 1);

  // Touching a source triggers recompilation.
  const future = new Date(Date.now() + 5_000);
  await utimes(join(root, proxySourcePaths[0]), future, future);
  assert.equal(await buildProxy({ root, out, platform: "darwin", compile }), true);
  assert.equal(await readFile(out, "utf8"), "binary-2");

  // Force always recompiles.
  assert.equal(await buildProxy({ root, out, platform: "darwin", force: true, compile }), true);
  assert.equal(await readFile(out, "utf8"), "binary-3");
});

test("编译失败时不覆盖已有产物也不残留临时文件", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dokod-proxy-fail-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await seedSources(root);

  const out = join(root, "dist/computer/dokod-proxy");
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, "previous", "utf8");

  await assert.rejects(
    buildProxy({
      root,
      out,
      platform: "darwin",
      force: true,
      compile: async (_sources, target) => {
        await writeFile(target, "partial", "utf8");
        throw new Error("clang failed");
      },
    }),
    /clang failed/,
  );
  assert.equal(await readFile(out, "utf8"), "previous");
});
