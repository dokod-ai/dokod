import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { writeAssetCacheWorker } from "./build.mjs";

async function builtWorkbench(html, assets) {
  const outDir = await mkdtemp(join(tmpdir(), "dokod-asset-cache-"));
  await mkdir(join(outDir, "assets"));
  await writeFile(join(outDir, "index.html"), html);
  for (const [file, bytes] of Object.entries(assets)) await writeFile(join(outDir, "assets", file), bytes);
  return outDir;
}

/** The list the built worker fetches on install. */
async function precacheOf(outDir) {
  const script = await readFile(join(outDir, "asset-cache.js"), "utf8");
  return JSON.parse(/const precache = (\[.*?\]);/.exec(script)[1]);
}

test("the install precache is every asset the page's own tags load, and nothing the boot manifest lists", async (t) => {
  const outDir = await builtWorkbench(
    `<!doctype html><html><head>
      <script type="application/json" id="dokod-boot-manifest">{"surfaceAssets":{"files":["/workbench/assets/files-AbCd1234.js"]}}</script>
      <script type="module" crossorigin src="/workbench/assets/index-AbCd1234.js"></script>
      <link rel="modulepreload" crossorigin href="/workbench/assets/vendor-AbCd1234.js">
      <link rel="modulepreload" crossorigin href="/workbench/assets/vendor-AbCd1234.js">
      <link rel="stylesheet" crossorigin href="/workbench/assets/index-AbCd1234.css">
      <link rel="preload" as="font" type="font/woff2" href="/workbench/assets/inter-latin-AbCd1234.woff2" crossorigin />
      <link rel="preconnect" href="https://logos.composio.dev" crossorigin />
    </head><body><img src="/workbench/voice-input/icon.svg"></body></html>`,
    {
      "index-AbCd1234.js": "export {}",
      "vendor-AbCd1234.js": "export {}",
      "index-AbCd1234.css": "body{}",
      "inter-latin-AbCd1234.woff2": "font",
      "files-AbCd1234.js": "export {}",
    },
  );
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await writeAssetCacheWorker(outDir);
  assert.deepEqual(await precacheOf(outDir), [
    "index-AbCd1234.js",
    "vendor-AbCd1234.js",
    "index-AbCd1234.css",
    "inter-latin-AbCd1234.woff2",
  ]);
});

test("the build fails when the page references an asset it did not emit", async (t) => {
  const outDir = await builtWorkbench('<script type="module" src="/workbench/assets/gone-AbCd1234.js"></script>', {});
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await assert.rejects(writeAssetCacheWorker(outDir), /ENOENT/);
});

test("the build fails when the page's assets outgrow the install precache", async (t) => {
  const outDir = await builtWorkbench('<script type="module" src="/workbench/assets/huge-AbCd1234.js"></script>', {
    "huge-AbCd1234.js": new Uint8Array(64 * 1024 * 1024 + 1),
  });
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await assert.rejects(writeAssetCacheWorker(outDir), /install precache allows 512 assets and 67108864 bytes/);
});

test("only root asset tags enter the app precache", async (t) => {
  const outDir = await builtWorkbench(
    '<script src="/assets/main-AbCd1234.js"></script><link href="/workbench/assets/ignored.css">',
    { "main-AbCd1234.js": "export {}" },
  );
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await writeAssetCacheWorker(outDir, "/");
  assert.deepEqual(await precacheOf(outDir), ["main-AbCd1234.js"]);
});
