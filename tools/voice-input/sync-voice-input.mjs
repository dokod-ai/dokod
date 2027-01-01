// Fetches the locked on-device speech recognition runtime (sherpa-onnx WebAssembly) and every
// language package into output/voice-input, verifying every byte against lock.json. The
// directory has the layout the CDN publishes and the shell's voice-input.json is generated from:
//
//   output/voice-input/release.json                  { packages: [{ id, kind, modelType, languages }] }
//   output/voice-input/runtime/<name>                the runtime scripts, wasm and license notices
//   output/voice-input/packages/<id>/<role file>     encoder.onnx, decoder.onnx, joiner.onnx, model.onnx, tokens.txt
//
// The punctuation model is laid out like a package but is not a language, so release.json does not list it.
//
// `--only=<id>` fetches just that package; the Web build takes the punctuation model this way.
// Reuses verified blobs across git worktrees via a shared content-addressed cache.
// `--check` verifies local files (hydrating from the shared cache if present) without touching the network.
import { spawnSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import {
  hydrateFromLocalCache,
  linkOrCopyAtomic,
  matchesExpectedFile,
  resolveAssetCacheDir,
  resolvePrimaryCheckout,
  storeCachedBlob,
} from "../asset-cache.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
const output = resolve(repoRoot, "output", "voice-input");
const lock = JSON.parse(await readFile(resolve(here, "lock.json"), "utf8"));
const checkOnly = process.argv.includes("--check");
const only = process.argv.find((argument) => argument.startsWith("--only="))?.slice("--only=".length);
const cacheDir = resolveAssetCacheDir();
const primaryCheckout = await resolvePrimaryCheckout(repoRoot);

function seedPathFor(path) {
  return primaryCheckout ? resolve(primaryCheckout, "output", "voice-input", path) : null;
}

async function ensureLocalOrHydrate(path, expected) {
  const destination = resolve(output, path);
  if (await matchesExpectedFile(destination, expected)) {
    if (!checkOnly) await storeCachedBlob(cacheDir, destination, expected);
    return true;
  }
  return hydrateFromLocalCache(destination, expected, {
    cacheDir,
    seedPath: seedPathFor(path),
  });
}

async function download(url, expected, destination) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`${url}: HTTP ${response.status}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(destination));
  if (!(await matchesExpectedFile(destination, expected))) throw new Error(`${url}: size or SHA-256 mismatch`);
}

/** Moves a verified file into place and populates the shared cache. */
async function install(source, path, expected) {
  if (!(await matchesExpectedFile(source, expected))) throw new Error(`${path}: size or SHA-256 mismatch`);
  const destination = resolve(output, path);
  await linkOrCopyAtomic(source, destination);
  await storeCachedBlob(cacheDir, destination, expected);
}

// Every file the release directory holds, by its path inside it, with the bytes it must have.
const runtimeFiles = only ? [] : [
  ...Object.entries(lock.runtime.files).map(([name, expected]) => ({ path: `runtime/${name}`, expected })),
  ...Object.entries(lock.notices).map(([name, expected]) => ({ path: `runtime/${name}`, expected, url: expected.url })),
];
const archives = [...lock.packages, ...(lock.punctuation ? [lock.punctuation] : [])].filter(
  (pkg) => !only || pkg.id === only,
);
if (only && archives.length === 0) throw new Error(`Unknown voice input package: ${only}`);
const packageFiles = archives.flatMap((pkg) =>
  Object.entries(pkg.files).map(([name, expected]) => ({ package: pkg, path: `packages/${pkg.id}/${name}`, expected })),
);

const staleRuntime = [];
for (const file of runtimeFiles) {
  if (!(await ensureLocalOrHydrate(file.path, file.expected))) staleRuntime.push(file);
}
const stalePackages = new Map();
for (const file of packageFiles) {
  if (await ensureLocalOrHydrate(file.path, file.expected)) continue;
  // One archive download brings every stale file of its package.
  const list = stalePackages.get(file.package.id) ?? [];
  list.push(file);
  stalePackages.set(file.package.id, list);
}

if (checkOnly) {
  const missing = [
    ...staleRuntime.map((file) => file.path),
    ...[...stalePackages.values()].flat().map((file) => file.path),
  ];
  if (missing.length) {
    console.error(
      `Voice input files are missing or do not match tools/voice-input/lock.json: ${missing.join(", ")}.\n` +
        "Run node tools/voice-input/sync-voice-input.mjs",
    );
    process.exit(1);
  }
  process.exit(0);
}

if (staleRuntime.length || stalePackages.size) {
  await mkdir(output, { recursive: true });
  const scratch = await mkdtemp(resolve(tmpdir(), "dokod-voice-input-"));
  try {
    for (const pkg of archives) {
      const stale = stalePackages.get(pkg.id);
      if (!stale) continue;
      const archive = resolve(scratch, `${pkg.id}.archive`);
      console.log(
        `Fetching ${pkg.id} (${Math.round(pkg.archive.sizeBytes / 1024 / 1024)} MiB archive, ${stale.length} file${stale.length === 1 ? "" : "s"})`,
      );
      await download(pkg.archive.url, pkg.archive, archive);
      const unpacked = resolve(scratch, `${pkg.id}-files`);
      await mkdir(unpacked);
      const members = stale.map((file) => file.expected.member);
      const tar = spawnSync("tar", ["-xf", archive, "-C", unpacked, ...members], { stdio: "inherit" });
      if (tar.status !== 0) throw new Error(`Cannot unpack ${pkg.archive.name}`);
      for (const file of stale) {
        await install(resolve(unpacked, file.expected.member), file.path, file.expected);
      }
      await rm(archive, { force: true });
      await rm(unpacked, { recursive: true, force: true });
    }
    if (staleRuntime.length) {
      const scratchFiles = await mkdtemp(resolve(scratch, "runtime-"));
      if (staleRuntime.some((file) => !file.url)) {
        const archive = resolve(scratch, "sherpa-onnx-web.archive");
        console.log(`Fetching ${lock.runtime.name} (${Math.round(lock.runtime.sizeBytes / 1024 / 1024)} MiB)`);
        await download(lock.runtime.url, lock.runtime, archive);
        for (const file of staleRuntime) {
          if (file.url) continue;
          const tar = spawnSync("tar", ["-xf", archive, "-C", scratchFiles, file.expected.member], { stdio: "inherit" });
          if (tar.status !== 0) throw new Error(`Cannot unpack ${lock.runtime.name}`);
          await install(resolve(scratchFiles, file.expected.member), file.path, file.expected);
        }
        await rm(archive, { force: true });
      }
      for (const file of staleRuntime) {
        if (!file.url) continue;
        const downloadPath = resolve(scratch, file.path.slice("runtime/".length));
        await download(file.url, file.expected, downloadPath);
        await install(downloadPath, file.path, file.expected);
      }
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

if (only) process.exit(0);

// The descriptor the shell's manifest generator reads: which packages exist and what each one is.
const release = {
  packages: lock.packages.map(({ id, kind, modelType, languages }) => ({ id, kind, modelType, languages })),
};
await writeFile(
  resolve(output, "release.json"),
  `${JSON.stringify(release, null, 2)}\n`,
);
console.log(`Voice input release: ${output}`);
