// Builds the manifest the Web workbench pins for voice input from tools/voice-input/lock.json.
// It names the release version, every runtime file, and every language package with the size and
// SHA-256 the page verifies before it keeps a file in the browser's cache.
//
//   node tools/voice-input/web-manifest.mjs > output/voice-input/web.json

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The file a role is published under; the recognizer builds its config from the role. */
const ROLE_BY_FILE = new Map([
  ["encoder.onnx", "encoder"],
  ["decoder.onnx", "decoder"],
  ["joiner.onnx", "joiner"],
  ["model.onnx", "model"],
  ["tokens.txt", "tokens"],
]);
const ROLE_ORDER = ["encoder", "decoder", "joiner", "model", "tokens"];
const VERSION = /^\d+\.\d+\.\d+$/u;

function byName(a, b) {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

/** Workers assets hold at most 25 MiB each, so the Web build ships the punctuation model in parts this long. */
export const PUNCTUATION_PART_BYTES = 20 * 1024 * 1024;

function fileEntry(name, expected) {
  if (!Number.isSafeInteger(expected?.sizeBytes) || expected.sizeBytes <= 0) {
    throw new Error(`voice input file ${name} has no size`);
  }
  if (typeof expected.sha256 !== "string" || !/^[0-9a-f]{64}$/u.test(expected.sha256)) {
    throw new Error(`voice input file ${name} has no SHA-256`);
  }
  return { name, sizeBytes: expected.sizeBytes, sha256: expected.sha256 };
}

/** The package's files with the role the recognizer loads each one as. */
function packageFiles(pkg) {
  const files = Object.entries(pkg.files ?? {}).map(([name, expected]) => {
    const role = ROLE_BY_FILE.get(name);
    if (!role) throw new Error(`Unknown voice input file: ${pkg.id}/${name}`);
    return { role, ...fileEntry(name, expected) };
  });
  return files.sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));
}

/** The manifest the Web build publishes as `/workbench/voice-input/voice-input.json`. */
export function voiceInputWebManifest(lock) {
  if (typeof lock?.version !== "string" || !VERSION.test(lock.version)) {
    throw new Error("lock.json needs a voice input version");
  }
  if (!lock.runtime?.files || !Array.isArray(lock.packages) || lock.packages.length === 0) {
    throw new Error("lock.json has no voice input files");
  }
  const runtime = [
    ...Object.entries(lock.runtime.files).map(([name, expected]) => fileEntry(name, expected)),
    ...Object.entries(lock.notices ?? {}).map(([name, expected]) => fileEntry(name, expected)),
  ].sort(byName);
  const packages = lock.packages
    .map((pkg) => {
      const files = packageFiles(pkg);
      if (!files.some((file) => file.role === "tokens")) {
        throw new Error(`Voice input package ${pkg.id} has no token table`);
      }
      return {
        id: pkg.id,
        kind: pkg.kind,
        modelType: pkg.modelType,
        languages: [...pkg.languages],
        files,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  const punctuation = lock.punctuation && {
    id: lock.punctuation.id,
    packages: [...lock.punctuation.packages],
    files: packageFiles(lock.punctuation),
    partBytes: PUNCTUATION_PART_BYTES,
  };
  return {
    version: lock.version,
    runtime: { files: runtime },
    packages,
    ...(punctuation ? { punctuation } : {}),
  };
}

export function voiceInputLock(repositoryRoot) {
  return JSON.parse(readFileSync(resolve(repositoryRoot, "tools/voice-input/lock.json"), "utf8"));
}

export function voiceInputWebManifestFor(repositoryRoot) {
  return voiceInputWebManifest(voiceInputLock(repositoryRoot));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
  process.stdout.write(`${JSON.stringify(voiceInputWebManifestFor(root), null, 2)}\n`);
}
