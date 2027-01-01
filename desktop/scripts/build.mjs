import { build } from "esbuild";
import { copyFile, mkdir, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { buildDefines } from "./build-config.mjs";
import { buildProxy } from "./build-proxy.mjs";

const require = createRequire(import.meta.url);
const { preloads } = require("./preloads.cjs");

const root = new URL("../", import.meta.url);
const rootDir = fileURLToPath(root);
const dist = resolve(rootDir, "dist");

async function findHtmlSurfaces(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await findHtmlSurfaces(full)));
    } else if (entry.name.endsWith(".html")) {
      results.push(full);
    }
  }
  return results;
}

/** Every `src/**\/*.html` document is a surface the main process loads from disk. */
export async function copySurfaces() {
  const files = await findHtmlSurfaces(resolve(root.pathname, "src"));
  const seen = new Set();
  const names = [];
  for (const file of files) {
    const name = basename(file);
    if (seen.has(name)) throw new Error(`Duplicate HTML surface filename: ${name}`);
    seen.add(name);
    names.push(name);
    await copyFile(file, resolve(dist, name));
  }
  const artworkDir = resolve(root.pathname, "src/browser/overlay/artwork");
  const distArtworkDir = resolve(dist, "artwork");
  await mkdir(distArtworkDir, { recursive: true });
  for (const entry of await readdir(artworkDir, { withFileTypes: true })) {
    if (entry.isFile()) {
      await copyFile(join(artworkDir, entry.name), join(distArtworkDir, entry.name));
    }
  }
  return names;
}

export async function buildDesktop() {
  await build({
    absWorkingDir: root.pathname,
    entryPoints: ["src/main.ts"],
    outfile: resolve(dist, "main.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    external: ["electron", "electron-updater", "ws"],
    define: buildDefines(),
    sourcemap: true,
    logLevel: "info",
  });
  // Isolated utilityProcess child driving local browser tabs over scoped CDP.
  await build({
    absWorkingDir: root.pathname,
    entryPoints: ["src/browser/pagedriver/entry.ts"],
    outfile: resolve(dist, "local-browser-driver.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    external: ["@dokod/page-driver"],
    sourcemap: true,
    logLevel: "info",
  });
  // Preloads run in a sandboxed renderer: they must stay CommonJS and may only
  // reach for `electron`, so each one is its own bundle rather than part of the
  // main process output.
  await Promise.all(
    preloads.map(([entry, outfile]) =>
      build({
        absWorkingDir: root.pathname,
        entryPoints: [entry],
        outfile: resolve(dist, outfile),
        bundle: true,
        platform: "node",
        format: "cjs",
        target: "node22",
        external: ["electron"],
        logLevel: "info",
      }),
    ),
  );
  await mkdir(dist, { recursive: true });
  await copySurfaces();
  await buildProxy({ root: rootDir, out: resolve(dist, "computer/dokod-proxy") });
}

if (
  process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  await buildDesktop();
}
