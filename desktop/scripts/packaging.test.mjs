import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));
const builder = require("../electron-builder.cjs");
const { preloads } = require("./preloads.cjs");

async function walkTsFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walkTsFiles(full)));
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

/** Every `*PreloadUrl` the main process points at, as the packaged file name. */
async function referencedPreloads() {
  const names = new Set();
  for (const file of await walkTsFiles(join(root, "src"))) {
    const text = await readFile(file, "utf8");
    for (const match of text.matchAll(
      /PreloadUrl\s*=\s*new URL\(\s*"\.\/([^"]+\.cjs)"/g,
    )) {
      names.add(match[1]);
    }
  }
  return [...names].sort();
}

test("打包清单包含构建脚本产出的全部 preload", () => {
  const files = new Set(builder.files);
  for (const [entry, outfile] of preloads) {
    assert.ok(entry.length > 0);
    assert.ok(files.has(`dist/${outfile}`), `missing dist/${outfile} in packaged files`);
  }
});

test("打包清单包含主进程引用的全部 *PreloadUrl", async () => {
  const referenced = await referencedPreloads();
  assert.ok(referenced.length > 0, "expected main-process sources to reference preload bundles");
  const files = new Set(builder.files);
  for (const name of referenced) {
    assert.ok(files.has(`dist/${name}`), `missing dist/${name} in packaged files`);
  }
});
