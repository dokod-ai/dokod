import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

export async function buildAnnotationAssets(directory) {
  await mkdir(directory, { recursive: true });
  await build({
    absWorkingDir: resolve(import.meta.dirname, ".."),
    entryPoints: { bridge: "runtime/source-entry.ts", renderer: "runtime/renderer-entry.ts" },
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    legalComments: "eof",
    minify: true,
    outdir: directory,
  });
  await writeFile(resolve(directory, "capture.html"), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; connect-src 'self' blob:; img-src blob: data:; font-src blob: data:; style-src 'unsafe-inline'; frame-src about:; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>dokod annotation capture</title>
<script src="./renderer.js" defer></script></head><body></body></html>
`);
}
