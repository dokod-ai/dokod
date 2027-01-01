import { createHash } from "node:crypto";
import { createWriteStream, statSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

import type {
  VoiceInputFile,
  VoiceInputFileRole,
  VoiceInputKind,
  VoiceInputModelType,
  VoiceInputPackage,
  VoiceInputRelease,
} from "./release.ts";

export type VoiceInputStatus = "unavailable" | "absent" | "downloading" | "ready" | "failed";

export interface VoiceInputState {
  /** Which package the status describes; null when no package is named. */
  readonly packageId: string | null;
  readonly status: VoiceInputStatus;
  /** Share of the package (and the runtime it needs) already on disk, 0 to 1. */
  readonly progress: number;
}

/** What the page needs to offer one package and ask the worker to load it. */
export interface VoiceInputPackageInfo {
  readonly id: string;
  readonly kind: VoiceInputKind;
  readonly modelType: VoiceInputModelType;
  readonly languages: readonly string[];
  readonly sizeBytes: number;
  readonly installed: boolean;
  readonly files: readonly {
    readonly role: VoiceInputFileRole;
    readonly name: string;
    readonly sizeBytes: number;
  }[];
}

export interface VoiceInputInstallerOptions {
  /** The app's user data directory; releases live in `voice-input/`. */
  readonly root: string;
  readonly release: VoiceInputRelease | null;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly onChange?: (state: VoiceInputState) => void;
}

export interface VoiceInputInstaller {
  /** Scans what is on disk, so `catalog()` reports which packages are installed. */
  refresh(): Promise<void>;
  catalog(): readonly VoiceInputPackageInfo[];
  state(packageId?: string | null): VoiceInputState;
  /** Fetches and verifies one package (and the runtime it needs); resolves once the page can read it. */
  prepare(packageId: string): Promise<VoiceInputState>;
  /** Removes an installed package or retries a failed cleanup. Never cancels a download. */
  removePackage(packageId: string): Promise<VoiceInputState | null>;
  /** Absolute path of an installed file by its path in the release (`runtime/<name>` or `packages/<id>/<name>`). */
  file(path: string): string | undefined;
  /** Stops a download in flight, for example when the app quits. */
  shutdown(): void;
}

export class VoiceInputError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "VoiceInputError";
  }
}

/**
 * No voice model ships in the app. The runtime arrives the first time the user
 * asks for voice input; each language package arrives only when the user picks
 * it. Everything is verified against what `voice-input.json` pins and kept
 * under the app's user data so later uses read it from disk.
 *
 * The runtime lives in `voice-input/runtime/<version>/`; a package in
 * `voice-input/packages/<id>/<digest>/` where the digest covers its pinned
 * files, so a changed package downloads fresh while an unchanged one stays.
 * A download that fails or is interrupted leaves nothing behind.
 */
export function createVoiceInputInstaller(options: VoiceInputInstallerOptions): VoiceInputInstaller {
  const { root, release, onChange, fetch: fetcher = fetch, timeoutMs = 10 * 60_000 } = options;
  const base = join(root, "voice-input");
  const packagesById = new Map<string, VoiceInputPackage>(
    (release?.packages ?? []).map((pkg) => [pkg.id, pkg]),
  );
  const stop = new AbortController();
  const states = new Map<string, VoiceInputState>();
  for (const id of packagesById.keys()) states.set(id, { packageId: id, status: "absent", progress: 0 });
  let runtimeInstalled = false;
  let pendingRuntime: Promise<void> | null = null;
  const pendingPackages = new Map<string, Promise<VoiceInputState>>();
  const removals = new Map<string, Promise<VoiceInputState>>();

  function setState(next: VoiceInputState): void {
    if (next.packageId) states.set(next.packageId, next);
    onChange?.(next);
  }

  const runtimeDirectory = (): string => join(base, "runtime", release!.version);

  /** Identifies a package's pinned bytes; a different manifest gets its own directory. */
  function packageDigest(pkg: VoiceInputPackage): string {
    const hash = createHash("sha256");
    for (const file of pkg.files) hash.update(`${file.name}\0${file.sizeBytes}\0${file.sha256}\n`);
    return hash.digest("hex").slice(0, 16);
  }

  const packageDirectory = (pkg: VoiceInputPackage): string =>
    join(base, "packages", pkg.id, packageDigest(pkg));

  async function entries(directory: string): Promise<string[]> {
    return readdir(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [] as string[];
      throw error;
    });
  }

  /**
   * Whether the files are fully on disk. Sizes only: the digest was checked
   * when the bytes were written, and re-reading hundreds of MiB on every launch
   * would cost more than it could catch.
   */
  async function complete(directory: string, files: readonly VoiceInputFile[]): Promise<boolean> {
    for (const file of files) {
      const info = await stat(join(directory, file.name)).catch(() => null);
      if (!info?.isFile() || info.size !== file.sizeBytes) return false;
    }
    return true;
  }

  async function downloadFile(
    file: VoiceInputFile,
    url: URL,
    destination: string,
    onBytes: (count: number) => void,
  ): Promise<void> {
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(timeoutMs)]);
    let response: Response;
    try {
      response = await fetcher(url, {
        credentials: "omit",
        redirect: "error",
        signal,
      });
    } catch (error) {
      throw new VoiceInputError("Cannot download the voice input model", { cause: error });
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new VoiceInputError(`Cannot download the voice input model (HTTP ${response.status})`);
    }
    const hash = createHash("sha256");
    let size = 0;
    await pipeline(
      response.body,
      async function* (chunks: AsyncIterable<Uint8Array>) {
        for await (const chunk of chunks) {
          size += chunk.byteLength;
          // A server that answers with more than it listed is not the release.
          if (size > file.sizeBytes) throw new VoiceInputError("The voice input model does not match what dokod.app pins");
          hash.update(chunk);
          onBytes(chunk.byteLength);
          yield chunk;
        }
      },
      createWriteStream(destination, { mode: 0o600 }),
      { signal },
    );
    if (size !== file.sizeBytes) throw new VoiceInputError("The voice input model does not match what dokod.app pins");
    if (hash.digest("hex") !== file.sha256) {
      await rm(destination, { force: true });
      throw new VoiceInputError("The voice input model does not match what dokod.app pins");
    }
  }

  async function download(
    files: readonly VoiceInputFile[],
    urlFor: (name: string) => URL,
    staging: string,
    onBytes: (count: number) => void,
  ): Promise<void> {
    for (const file of files) {
      await downloadFile(file, urlFor(file.name), join(staging, file.name), onBytes);
    }
  }

  /** Downloads into a staging directory beside the install and swaps it in only when whole. */
  async function staged(
    target: string,
    prepareParent: () => Promise<unknown>,
    fill: (staging: string) => Promise<void>,
  ): Promise<void> {
    await mkdir(base, { recursive: true, mode: 0o700 });
    await prepareParent();
    const staging = await mkdtemp(join(base, ".stage-"));
    try {
      await fill(staging);
      // A target already there was found incomplete before the download started, so it is
      // replaced rather than merged: merging could leave one stale file behind.
      await rm(target, { recursive: true, force: true });
      await rename(staging, target);
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function installRuntime(onBytes: (count: number) => void): Promise<void> {
    if (runtimeInstalled || !release) return;
    if (await complete(runtimeDirectory(), release.runtime)) {
      runtimeInstalled = true;
      return;
    }
    await staged(runtimeDirectory(), () => mkdir(join(base, "runtime"), { recursive: true, mode: 0o700 }), (staging) =>
      download(release.runtime, (name) => new URL(`runtime/${name}`, release.origin), staging, onBytes),
    );
    runtimeInstalled = true;
    for (const name of await entries(join(base, "runtime"))) {
      if (name !== release.version) await rm(join(base, "runtime", name), { recursive: true, force: true });
    }
  }

  async function installPackage(pkg: VoiceInputPackage, onBytes: (count: number) => void): Promise<void> {
    const target = packageDirectory(pkg);
    if (await complete(target, pkg.files)) return;
    await staged(target, () => mkdir(join(base, "packages", pkg.id), { recursive: true, mode: 0o700 }), (staging) =>
      download(pkg.files, (name) => new URL(`packages/${pkg.id}/${name}`, release!.origin), staging, onBytes),
    );
    const digest = packageDigest(pkg);
    for (const name of await entries(join(base, "packages", pkg.id))) {
      if (name !== digest) await rm(join(base, "packages", pkg.id, name), { recursive: true, force: true });
    }
  }

  async function install(pkg: VoiceInputPackage): Promise<VoiceInputState> {
    const packageId = pkg.id;
    const runtimeBytes = runtimeInstalled
      ? 0
      : release!.runtime.reduce((sum, file) => sum + file.sizeBytes, 0);
    const total = runtimeBytes + pkg.files.reduce((sum, file) => sum + file.sizeBytes, 0);
    let loaded = 0;
    let reported = 0;
    const report = (force = false): void => {
      const now = Date.now();
      if (!force && now - reported < 100) return;
      reported = now;
      setState({ packageId, status: "downloading", progress: total > 0 ? Math.min(1, loaded / total) : 1 });
    };
    report(true);
    try {
      if (!runtimeInstalled) {
        pendingRuntime ??= installRuntime((count) => {
          loaded += count;
          report();
        }).finally(() => {
          pendingRuntime = null;
        });
        await pendingRuntime;
        // The runtime was already complete on disk, so no bytes were reported for it.
        if (runtimeBytes > 0) loaded = Math.max(loaded, runtimeBytes);
      }
      report(true);
      await installPackage(pkg, (count) => {
        loaded += count;
        report();
      });
      report(true);
      const ready: VoiceInputState = { packageId, status: "ready", progress: 1 };
      setState(ready);
      return ready;
    } catch (error) {
      setState({ packageId, status: "failed", progress: 0 });
      throw error;
    }
  }

  function prepare(packageId: string): Promise<VoiceInputState> {
    if (!release) return Promise.resolve({ packageId, status: "unavailable", progress: 0 });
    const pkg = packagesById.get(packageId);
    if (!pkg) return Promise.reject(new VoiceInputError("Unknown voice input package"));
    const removing = removals.get(packageId);
    if (removing) return removing.then(() => prepare(packageId));
    const existing = pendingPackages.get(packageId);
    if (existing) return existing;
    if (runtimeInstalled && states.get(packageId)?.status === "ready") return Promise.resolve(states.get(packageId)!);
    const pending = install(pkg).finally(() => pendingPackages.delete(packageId));
    pendingPackages.set(packageId, pending);
    return pending;
  }

  async function uninstall(pkg: VoiceInputPackage): Promise<VoiceInputState> {
    const directory = packageDirectory(pkg);
    try {
      await rm(directory, { recursive: true, force: true });
    } catch (error) {
      // A partial deletion must not leave prepare() taking the ready shortcut.
      if (!(await complete(directory, pkg.files))) {
        setState({ packageId: pkg.id, status: "failed", progress: 0 });
      }
      throw error;
    }
    const absent: VoiceInputState = { packageId: pkg.id, status: "absent", progress: 0 };
    setState(absent);
    return absent;
  }

  async function removePackage(packageId: string): Promise<VoiceInputState | null> {
    const pkg = packagesById.get(packageId);
    const status = states.get(packageId)?.status;
    if (!pkg || (status !== "ready" && status !== "failed") || pendingPackages.has(packageId)) return null;
    const existing = removals.get(packageId);
    if (existing) return existing;
    const removing = uninstall(pkg).finally(() => removals.delete(packageId));
    removals.set(packageId, removing);
    return removing;
  }

  /** Clears what an earlier run left. One path that cannot be deleted must not keep the rest from being looked at. */
  async function discard(path: string): Promise<boolean> {
    return rm(path, { recursive: true, force: true }).then(() => true, () => false);
  }

  async function refresh(): Promise<void> {
    if (!release) return;
    await mkdir(base, { recursive: true, mode: 0o700 });
    // Staging directories left by a run that quit mid-download.
    for (const name of await entries(base)) {
      if (name.startsWith(".stage-")) await discard(join(base, name));
    }
    runtimeInstalled = await complete(runtimeDirectory(), release.runtime);
    for (const pkg of release.packages) {
      if (await complete(packageDirectory(pkg), pkg.files)) {
        states.set(pkg.id, { packageId: pkg.id, status: "ready", progress: 1 });
      }
    }
    const packagesRoot = join(base, "packages");
    for (const id of await entries(packagesRoot)) {
      const pkg = packagesById.get(id);
      if (!pkg) {
        await discard(join(packagesRoot, id));
        continue;
      }
      // Files that stay behind are not "absent": removePackage() only retries a failed package.
      const stranded = (): void => {
        states.set(id, { packageId: id, status: "failed", progress: 0 });
      };
      const ready = states.get(id)?.status === "ready";
      const digest = packageDigest(pkg);
      const names = await entries(join(packagesRoot, id)).catch(() => null);
      if (!names && !ready) stranded();
      for (const name of names ?? []) {
        const directory = join(packagesRoot, id, name);
        if (name !== digest) {
          await discard(directory);
          continue;
        }
        if (ready) continue;
        // A quit mid-removal can strand large files. Only clean a confirmed missing part:
        // a failed stat alone (for example, a permission error) is not enough.
        const remaining = await readdir(directory).catch(() => null);
        const partial = remaining !== null && !pkg.files.every((file) => remaining.includes(file.name));
        if (!partial || !(await discard(directory))) stranded();
      }
    }
    // A single-release layout from before packages existed is no longer served.
    for (const name of await entries(base)) {
      if (name !== "runtime" && name !== "packages") await discard(join(base, name));
    }
  }

  /** Whether an installed file is whole on disk; answers a read without trusting stale state. */
  function installed(directory: string, file: VoiceInputFile): string | undefined {
    const path = join(directory, file.name);
    try {
      const info = statSync(path);
      return info.isFile() && info.size === file.sizeBytes ? path : undefined;
    } catch {
      return undefined;
    }
  }

  function file(path: string): string | undefined {
    if (!release) return undefined;
    const parts = path.split("/");
    if (parts.length === 2 && parts[0] === "runtime") {
      const file = release.runtime.find((item) => item.name === parts[1]);
      return file ? installed(runtimeDirectory(), file) : undefined;
    }
    if (parts.length === 3 && parts[0] === "packages") {
      const pkg = packagesById.get(parts[1]!);
      const file = pkg?.files.find((item) => item.name === parts[2]);
      return pkg && file ? installed(packageDirectory(pkg), file) : undefined;
    }
    return undefined;
  }

  return {
    refresh,
    catalog() {
      if (!release) return [];
      return release.packages.map((pkg) => ({
        id: pkg.id,
        kind: pkg.kind,
        modelType: pkg.modelType,
        languages: [...pkg.languages],
        sizeBytes: pkg.files.reduce((sum, file) => sum + file.sizeBytes, 0),
        installed: states.get(pkg.id)?.status === "ready",
        files: pkg.files.map(({ role, name, sizeBytes }) => ({ role, name, sizeBytes })),
      }));
    },
    state(packageId) {
      if (!release) return { packageId: packageId ?? null, status: "unavailable", progress: 0 };
      if (packageId) return states.get(packageId) ?? { packageId, status: "absent", progress: 0 };
      return { packageId: null, status: "absent", progress: 0 };
    },
    prepare,
    removePackage,
    file,
    shutdown() {
      stop.abort();
    },
  };
}
