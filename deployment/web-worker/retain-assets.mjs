// Before a release is published, carries the hashed workbench assets of every build that was live
// within the last 14 days into it. A page of any of those builds (a browser tab left open, the page a
// desktop shell stored, at most 7 days old) then still finds the files it loads lazily after the
// release replaces the Worker's assets. The live Worker's asset-history.json lists each
// build's files and when it stopped being live; the release writes the next history next to them.
//
// Usage: node deployment/web-worker/retain-assets.mjs <output directory>
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const retentionMs = 14 * 24 * 60 * 60 * 1000;

// The bundler begins some names with an underscore, such as _heic2any-Gxv9UHE7.js.
const fileName = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

/** Rejects anything but `{ builds: [{ files: string[], retiredAt?: ISO time }] }` with plain file names. */
export function parseHistory(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.builds)) throw new Error("asset history has no builds");
  return {
    builds: value.builds.map((build) => {
      if (!build || !Array.isArray(build.files) || !build.files.every((file) => typeof file === "string" && fileName.test(file)))
        throw new Error("asset history lists an invalid file");
      if (build.retiredAt === undefined) return { files: build.files };
      if (typeof build.retiredAt !== "string" || Number.isNaN(Date.parse(build.retiredAt)))
        throw new Error("asset history has an invalid retiredAt");
      return { files: build.files, retiredAt: build.retiredAt };
    }),
  };
}

/**
 * The history after releasing `files` at `now`: the build that was live retires now, builds that
 * retired more than the retention ago are dropped, and the new build is live. `retained` are the
 * files of the kept builds that the new build does not ship itself.
 */
export function nextHistory(previous, files, now) {
  const retired = (previous?.builds ?? []).map((build) => build.retiredAt === undefined
    ? { files: build.files, retiredAt: new Date(now).toISOString() }
    : build);
  const kept = retired.filter((build) => now - Date.parse(build.retiredAt) <= retentionMs);
  const current = new Set(files);
  const retained = [...new Set(kept.flatMap((build) => build.files))].filter((file) => !current.has(file)).sort();
  return { history: { builds: [...kept, { files: [...files].sort() }] }, retained };
}

/** The history the live Worker serves; null when it has none yet (its first release with one). */
async function liveHistory(base, fetchImpl) {
  const url = new URL("asset-history.json", base);
  const response = await fetchImpl(url, { redirect: "error" });
  if (response.status >= 500) throw new Error(`${url} answered ${response.status}`);
  if (response.status !== 200 || !/^application\/json\b/i.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel();
    console.log(`::warning::${base.origin} serves no asset history; this release keeps no earlier build's assets`);
    return null;
  }
  return parseHistory(await response.json());
}

/** Downloads the retained files from the live Worker into the release, eight at a time. */
async function download(base, files, assetsDir, fetchImpl) {
  let next = 0;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (next < files.length) {
        const file = files[next++];
        const url = new URL(`assets/${file}`, base);
        const response = await fetchImpl(url, { redirect: "error" });
        if (response.status !== 200) throw new Error(`${url} answered ${response.status}`);
        await writeFile(join(assetsDir, file), new Uint8Array(await response.arrayBuffer()));
      }
    }),
  );
}

export async function retainAssets({ outDir, origin, base = "/", fetch: fetchImpl = fetch, now = Date.now() }) {
  const live = new URL(base, origin);
  const assetsDir = join(outDir, base, "assets");
  const files = await readdir(assetsDir);
  const { history, retained } = nextHistory(await liveHistory(live, fetchImpl), files, now);
  await download(live, retained, assetsDir, fetchImpl);
  await writeFile(join(outDir, base, "asset-history.json"), `${JSON.stringify(history)}\n`);
  return { builds: history.builds.length, retained: retained.length };
}

export async function retentionProfile() {
  const config = JSON.parse(
    (await readFile(new URL("wrangler.app.jsonc", import.meta.url), "utf8")).replace(/^\s*\/\/.*$/gm, ""),
  );
  if (!config.vars?.PUBLIC_ORIGIN) throw new Error("wrangler.app.jsonc has no PUBLIC_ORIGIN");
  return { origin: config.vars.PUBLIC_ORIGIN, base: "/" };
}

if (import.meta.main) {
  const [outDir] = process.argv.slice(2);
  if (!outDir) throw new Error("usage: retain-assets.mjs <output directory>");
  const profile = await retentionProfile();
  const { builds, retained } = await retainAssets({ outDir, ...profile });
  console.log(`Kept ${retained} asset(s) of ${builds - 1} earlier build(s) from ${profile.origin}`);
}
