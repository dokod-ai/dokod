// Writes voice-input.json: what dokod.app pins for voice input, by name, size
// and digest. Neither the runtime nor any language model stays in the app; the
// shell downloads the runtime and only the language packages the user picks.
//
// The release directory has the layout the CDN publishes:
//
//   <dir>/release.json              { packages: [{ id, kind, modelType, languages }] }
//   <dir>/runtime/<name>
//   <dir>/packages/<id>/<name>
//
//   node scripts/voice-input-manifest.mjs --from <dir> --origin <url> --version 2.0.0
//   node scripts/voice-input-manifest.mjs --from <dir> --check
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

/** The file a role is published under; the recognizer builds its config from the role. */
const roleByFile = new Map([
  ["encoder.onnx", "encoder"],
  ["decoder.onnx", "decoder"],
  ["joiner.onnx", "joiner"],
  ["model.onnx", "model"],
  ["tokens.txt", "tokens"],
]);
const roleOrder = ["encoder", "decoder", "joiner", "model", "tokens"];

function parseArguments(argv) {
  const values = new Map();
  let check = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--check") {
      check = true;
      continue;
    }
    if (!argument.startsWith("--")) throw new Error(`Unexpected argument: ${argument}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${argument}`);
    values.set(argument.slice(2), value);
    index += 1;
  }
  return { values, check };
}

async function digest(file) {
  const hash = createHash("sha256");
  const size = await new Promise((done, fail) => {
    let bytes = 0;
    createReadStream(file)
      .on("data", (chunk) => {
        bytes += chunk.length;
        hash.update(chunk);
      })
      .on("end", () => done(bytes))
      .on("error", fail);
  });
  return { sizeBytes: size, sha256: hash.digest("hex") };
}

async function onlyFiles(directory) {
  const names = await readdir(directory);
  for (const name of names) {
    const info = await stat(join(directory, name));
    if (!info.isFile()) throw new Error(`Not a file: ${join(directory, name)}`);
  }
  return names.sort();
}

/** Every file of a directory, in a stable order. */
export async function voiceInputFiles(directory) {
  const names = await onlyFiles(directory);
  if (names.length === 0) throw new Error(`No voice input files in ${directory}`);
  const files = [];
  for (const name of names) files.push({ name, ...(await digest(join(directory, name))) });
  return files;
}

/** The runtime files under `<release>/runtime`. */
export async function voiceInputRuntimeFiles(directory) {
  return voiceInputFiles(join(directory, "runtime"));
}

/**
 * The packages under `<release>/packages`, with the kind, model type and
 * languages `release.json` declares for each. A file name that matches no role
 * is refused: the recognizer would have nowhere to load it.
 */
export async function voiceInputPackages(directory) {
  const declared = JSON.parse(await readFile(join(directory, "release.json"), "utf8"));
  if (!Array.isArray(declared.packages)) throw new Error("release.json has no packages");
  const known = new Set((await readdir(join(directory, "packages"))).filter((name) => !name.startsWith(".")));
  const listed = new Set(declared.packages.map((pkg) => pkg.id));
  for (const id of known) if (!listed.has(id)) throw new Error(`Package ${id} is published but not declared`);
  const packages = [];
  for (const meta of [...declared.packages].sort((a, b) => a.id.localeCompare(b.id))) {
    const files = [];
    for (const name of await onlyFiles(join(directory, "packages", meta.id))) {
      const role = roleByFile.get(name);
      if (!role) throw new Error(`Unknown voice input file: ${meta.id}/${name}`);
      files.push({ role, name, ...(await digest(join(directory, "packages", meta.id, name))) });
    }
    files.sort((a, b) => roleOrder.indexOf(a.role) - roleOrder.indexOf(b.role));
    packages.push({
      id: meta.id,
      kind: meta.kind,
      modelType: meta.modelType,
      languages: meta.languages,
      files,
    });
  }
  return packages;
}

/** Everything the manifest pins, in the shape `readVoiceInputRelease` reads. */
export async function voiceInputRelease(directory) {
  return {
    runtime: await voiceInputRuntimeFiles(directory),
    packages: await voiceInputPackages(directory),
  };
}

export function manifestFor(version, origin, release) {
  return `${JSON.stringify({ version, origin, runtime: { files: release.runtime }, packages: release.packages }, null, 2)}\n`;
}

async function main(argv) {
  const { values, check } = parseArguments(argv);
  const from = values.get("from");
  if (!from) throw new Error("Missing --from");
  const out = resolve(values.get("out") ?? "voice-input.json");
  const release = await voiceInputRelease(resolve(from));

  if (check) {
    if (values.get("version") || values.get("origin")) {
      throw new Error("--check reads the committed manifest; it takes no --version or --origin");
    }
    const committed = JSON.parse(await readFile(out, "utf8"));
    if (
      JSON.stringify(committed.runtime) !== JSON.stringify({ files: release.runtime }) ||
      JSON.stringify(committed.packages) !== JSON.stringify(release.packages)
    ) {
      throw new Error(`voice-input.json does not match ${from}`);
    }
    console.log(`voice-input.json matches ${from}`);
    return;
  }

  const version = values.get("version");
  const origin = values.get("origin");
  if (!version || !origin) throw new Error("Missing --version or --origin");
  await writeFile(out, manifestFor(version, origin, release));
  const files = [...release.runtime, ...release.packages.flatMap((pkg) => pkg.files)];
  const total = files.reduce((sum, file) => sum + file.sizeBytes, 0);
  console.log(
    `Wrote ${out}: ${release.packages.length} packages, ${files.length} files, ${(total / (1024 * 1024)).toFixed(1)} MiB`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main(process.argv.slice(2));
}
