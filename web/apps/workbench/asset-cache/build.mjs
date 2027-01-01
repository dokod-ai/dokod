import { readFile, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const source = resolve(import.meta.dirname, "asset-cache.js");
const placeholder = "__DOKOD_ASSET_PRECACHE__";
export const maxPrecacheEntries = 512;
export const maxPrecacheBytes = 64 * 1024 * 1024;

/** The hashed files the page's own tags load: its entry, styles, module preloads and font preload. */
export function referencedAssets(html, base = "/workbench/") {
  const prefix = `${base}assets/`;
  const files = new Set();
  for (const [, url] of html.matchAll(/\s(?:src|href)="([^"]+)"/g)) {
    if (url.startsWith(prefix)) files.add(url.slice(prefix.length));
  }
  return [...files];
}

/**
 * Writes `asset-cache.js` next to the built `index.html`, with the assets that page references
 * as the list the desktop shell's asset cache fetches on install.
 */
export async function writeAssetCacheWorker(outDir, base) {
  const files = referencedAssets(await readFile(resolve(outDir, "index.html"), "utf8"), base);
  let bytes = 0;
  for (const file of files) bytes += (await stat(resolve(outDir, "assets", file))).size;
  if (files.length > maxPrecacheEntries || bytes > maxPrecacheBytes) {
    throw new Error(
      `[dokod-asset-cache] The workbench page references ${files.length} assets (${bytes} bytes); ` +
        `the install precache allows ${maxPrecacheEntries} assets and ${maxPrecacheBytes} bytes.`,
    );
  }
  const script = await readFile(source, "utf8");
  if (!script.includes(placeholder)) throw new Error(`[dokod-asset-cache] ${source} lost its ${placeholder} list`);
  await writeFile(resolve(outDir, "asset-cache.js"), script.replace(placeholder, () => JSON.stringify(files)));
  return { files, bytes };
}
