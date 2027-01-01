import { readFile } from "node:fs/promises";

/** One published file of the voice input runtime or a language package. */
export interface VoiceInputFile {
  readonly name: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

/** Streaming models answer while the user speaks; offline models answer once the utterance ends. */
export type VoiceInputKind = "streaming" | "offline";

/** Which sherpa-onnx recognizer a package's files belong to. */
export type VoiceInputModelType =
  | "transducer"
  | "paraformer"
  | "zipformer2Ctc"
  | "toneCtc"
  | "nemoCtc"
  | "zipformerCtc"
  | "wenetCtc"
  | "senseVoice"
  | "whisper"
  | "canary";

/** Which input of the recognizer a file fills. */
export type VoiceInputFileRole = "encoder" | "decoder" | "joiner" | "model" | "tokens";

export interface VoiceInputPackageFile extends VoiceInputFile {
  readonly role: VoiceInputFileRole;
}

/** One language (or language group) the user can download on its own. */
export interface VoiceInputPackage {
  readonly id: string;
  readonly kind: VoiceInputKind;
  readonly modelType: VoiceInputModelType;
  readonly languages: readonly string[];
  readonly files: readonly VoiceInputPackageFile[];
}

/** What `dokod.app/Contents/Resources/voice-input.json` pins. */
export interface VoiceInputRelease {
  readonly version: string;
  /** Where the files are published; runtime lives under `runtime/`, packages under `packages/<id>/`. */
  readonly origin: string;
  /** The sherpa-onnx WebAssembly runtime every package needs. */
  readonly runtime: readonly VoiceInputFile[];
  readonly packages: readonly VoiceInputPackage[];
}

/**
 * The runtime is a little over 15 MiB; a package is one language's model, up to
 * about 160 MiB. The ceilings only have to be high enough for a real release
 * and low enough that a wrong or hostile manifest cannot fill the disk.
 */
export const voiceInputRuntimeSizeLimit = 64 * 1024 * 1024;
export const voiceInputPackageSizeLimit = 320 * 1024 * 1024;
export const voiceInputTotalSizeLimit = 2 * 1024 * 1024 * 1024;

const versionPattern = /^\d+\.\d+\.\d+$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;
/** Names become paths inside the installed directory, so no separators or relative parts. */
const namePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const packageIdPattern = /^[a-z0-9][a-z0-9-]{0,39}$/u;
const languagePattern = /^(?:multi|[a-z]{2,3})$/u;
const maxPackages = 64;
const maxFilesPerPackage = 8;
/** The NeMo European package covers ten languages at once. */
const maxLanguagesPerPackage = 12;

/**
 * A file's published name is fixed by its role, so the recognizer can build its
 * model configuration from the role alone and never guesses at a file name.
 */
export const voiceInputRoleNames: Readonly<Record<VoiceInputFileRole, string>> = {
  encoder: "encoder.onnx",
  decoder: "decoder.onnx",
  joiner: "joiner.onnx",
  model: "model.onnx",
  tokens: "tokens.txt",
};

const streamingModelTypes: ReadonlySet<string> = new Set([
  "transducer",
  "paraformer",
  "zipformer2Ctc",
  "toneCtc",
  "nemoCtc",
]);
const offlineModelTypes: ReadonlySet<string> = new Set([
  "transducer",
  "paraformer",
  "zipformerCtc",
  "wenetCtc",
  "nemoCtc",
  "senseVoice",
  "whisper",
  "canary",
]);

function invalid(): never {
  throw new Error("dokod.app carries an invalid voice input manifest");
}

function readFileEntry(file: unknown): VoiceInputFile {
  if (typeof file !== "object" || file === null) invalid();
  const { name, sizeBytes, sha256 } = file as Partial<VoiceInputFile>;
  if (typeof name !== "string" || !namePattern.test(name)) invalid();
  if (!Number.isSafeInteger(sizeBytes) || (sizeBytes as number) <= 0) invalid();
  if (typeof sha256 !== "string" || !sha256Pattern.test(sha256)) invalid();
  return { name, sizeBytes: sizeBytes as number, sha256 };
}

function readPackage(value: unknown): VoiceInputPackage {
  if (typeof value !== "object" || value === null) invalid();
  const pkg = value as Partial<VoiceInputPackage>;
  if (typeof pkg.id !== "string" || !packageIdPattern.test(pkg.id)) invalid();
  if (pkg.kind !== "streaming" && pkg.kind !== "offline") invalid();
  const allowed = pkg.kind === "streaming" ? streamingModelTypes : offlineModelTypes;
  if (typeof pkg.modelType !== "string" || !allowed.has(pkg.modelType)) invalid();
  if (!Array.isArray(pkg.languages) || pkg.languages.length === 0 || pkg.languages.length > maxLanguagesPerPackage) invalid();
  const languages: string[] = [];
  for (const language of pkg.languages as unknown[]) {
    if (typeof language !== "string" || !languagePattern.test(language) || languages.includes(language)) invalid();
    languages.push(language);
  }
  if (!Array.isArray(pkg.files) || pkg.files.length === 0 || pkg.files.length > maxFilesPerPackage) invalid();
  const roles = new Set<string>();
  const files: VoiceInputPackageFile[] = [];
  let bytes = 0;
  for (const entry of pkg.files as unknown[]) {
    if (typeof entry !== "object" || entry === null) invalid();
    const role = (entry as Partial<VoiceInputPackageFile>).role;
    if (typeof role !== "string" || !Object.hasOwn(voiceInputRoleNames, role) || roles.has(role)) invalid();
    const file = readFileEntry(entry);
    if (file.name !== voiceInputRoleNames[role as VoiceInputFileRole]) invalid();
    roles.add(role);
    bytes += file.sizeBytes;
    files.push({ role: role as VoiceInputFileRole, ...file });
  }
  // A model without its token table cannot decode anything.
  if (!roles.has("tokens")) invalid();
  if (bytes > voiceInputPackageSizeLimit) invalid();
  return { id: pkg.id, kind: pkg.kind, modelType: pkg.modelType, languages, files };
}

/**
 * Reads what the shell pins. A manifest that is missing, unreadable or wrong in
 * any field is refused whole: a partial release would download megabytes and
 * then fail with the user's microphone already open.
 */
export async function readVoiceInputRelease(manifest: string): Promise<VoiceInputRelease> {
  const value = JSON.parse(await readFile(manifest, "utf8")) as Partial<VoiceInputRelease>;
  if (typeof value !== "object" || value === null) invalid();
  const version = value.version;
  if (typeof version !== "string" || !versionPattern.test(version)) invalid();
  const origin = value.origin;
  if (typeof origin !== "string" || !origin.startsWith("https://") || !origin.endsWith("/")) invalid();

  const runtimeRaw = value.runtime as { files?: unknown } | undefined;
  if (typeof runtimeRaw !== "object" || runtimeRaw === null || !Array.isArray(runtimeRaw.files) || runtimeRaw.files.length === 0) invalid();
  const runtimeNames = new Set<string>();
  const runtime: VoiceInputFile[] = [];
  let total = 0;
  for (const entry of runtimeRaw.files as unknown[]) {
    const file = readFileEntry(entry);
    if (runtimeNames.has(file.name)) invalid();
    runtimeNames.add(file.name);
    total += file.sizeBytes;
    runtime.push(file);
  }
  if (total > voiceInputRuntimeSizeLimit) invalid();

  if (!Array.isArray(value.packages) || value.packages.length === 0 || value.packages.length > maxPackages) invalid();
  const ids = new Set<string>();
  const packages: VoiceInputPackage[] = [];
  for (const entry of value.packages as unknown[]) {
    const pkg = readPackage(entry);
    if (ids.has(pkg.id)) invalid();
    ids.add(pkg.id);
    total += pkg.files.reduce((sum, file) => sum + file.sizeBytes, 0);
    packages.push(pkg);
  }
  if (total > voiceInputTotalSizeLimit) invalid();
  return { version, origin, runtime, packages };
}
