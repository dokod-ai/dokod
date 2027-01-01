import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { minifySync } from "vite";
import { WORKBENCH_BOOT_REPORT_SCRIPT_HASH, WORKBENCH_BOOT_SCRIPT_HASH } from "../../../../deployment/web-worker/worker.mjs";
import { BOOT_REPORT_SCRIPT_ID, computeInlineScriptCspHash, extractInlineExecutableScripts } from "../boot/inlineBootPrefetch.mjs";
import { checkBudget, collectStaticAssets, findStaticLeaks, findUnhintedEntryChunks, measureAsset } from "./workbenchPerformance.mjs";

test("the production prefetch script matches the Workbench Worker CSP", () => {
  const source = readFileSync(new URL("../boot/boot-prefetch.inline.js", import.meta.url), "utf8");
  const emitted = minifySync("boot-prefetch.js", source).code.trim();
  assert.equal(computeInlineScriptCspHash(emitted), WORKBENCH_BOOT_SCRIPT_HASH);
});

test("the startup report script in index.html matches the Workbench Worker CSP", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const report = extractInlineExecutableScripts(html).find(({ id }) => id === BOOT_REPORT_SCRIPT_ID);
  assert.equal(report.hash, WORKBENCH_BOOT_REPORT_SCRIPT_HASH);
});

test("static closure deduplicates shared JS and CSS and leaves lazy modules out", () => {
  const bundle = {
    "entry.js": {
      type: "chunk",
      imports: ["shared.js"],
      dynamicImports: ["lazy.js"],
      viteMetadata: { importedCss: new Set(["common.css"]) },
    },
    "route.js": {
      type: "chunk",
      imports: ["shared.js"],
      viteMetadata: { importedCss: new Set(["common.css", "route.css"]) },
    },
    "shared.js": { type: "chunk", imports: [], modules: {} },
    "common.css": { type: "asset" },
    "route.css": { type: "asset" },
  };
  assert.deepEqual([...collectStaticAssets(bundle, ["entry.js", "route.js"]).keys()], [
    "entry.js", "route.js", "shared.js", "common.css", "route.css",
  ]);
  assert.throws(() => collectStaticAssets(bundle, ["lazy.js"]), /Missing static Workbench asset: lazy\.js/);
});

test("every static JS chunk of the entry needs an HTML modulepreload hint", () => {
  const bundle = {
    "entry.js": { type: "chunk", imports: ["vendor.js", "layout.js"], viteMetadata: { importedCss: new Set(["entry.css"]) } },
    "layout.js": { type: "chunk", imports: ["handle.js"] },
    "vendor.js": { type: "chunk", imports: [] },
    "handle.js": { type: "chunk", imports: [] },
    "entry.css": { type: "asset" },
  };
  assert.deepEqual(findUnhintedEntryChunks(bundle, "entry.js", ["vendor.js", "layout.js", "handle.js", "entry.css"]), []);
  assert.deepEqual(findUnhintedEntryChunks(bundle, "entry.js", ["vendor.js", "entry.css"]), [
    "entry.js → layout.js",
    "entry.js → layout.js → handle.js",
  ]);
});

test("a protected module folded into a static shared chunk reports its import chain", () => {
  const editor = "/repo/node_modules/@tiptap/core/index.js";
  const bundle = {
    "entry.js": { type: "chunk", imports: ["neutral-name.js"], modules: {} },
    "neutral-name.js": {
      type: "chunk",
      imports: [],
      modules: {
        "/repo/node_modules/@tiptap/unused/index.js": { renderedLength: 0 },
        [editor]: { renderedLength: 42 },
      },
    },
  };
  const paths = collectStaticAssets(bundle, ["entry.js"]);
  assert.deepEqual(findStaticLeaks(bundle, paths, id => id.includes("/@tiptap/")), [
    "entry.js → neutral-name.js contains " + editor,
  ]);
});

test("raw and gzip limits are independent and name the offending asset", () => {
  const css = measureAsset("entry.css", Buffer.alloc(1025, 65));
  const js = measureAsset("entry.js", Buffer.from("const answer = 42;\n"));
  assert.equal(css.raw, 1025);
  assert.ok(css.gzip < 1024);
  assert.equal(checkBudget("entry JS", [js], [1, 1]), undefined);
  assert.match(checkBudget("entry CSS", [css], [1, 1]), /entry CSS: .* exceeds .* entry\.css/);
  assert.match(checkBudget("entry JS", [js], [1, 0]), /entry JS: .* exceeds .* entry\.js/);
  assert.match(checkBudget("route JS", [{ ...js, raw: 600 }, { ...js, file: "vendor.js", raw: 700 }], [1, 1]),
    /route JS: .*vendor\.js.*entry\.js/);
});
