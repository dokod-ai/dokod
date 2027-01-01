/**
 * The browser's half of voice input. A plain Web page has no desktop shell to install the
 * runtime and the language packages on disk, so the page downloads them itself, verifies every
 * file against the manifest the Web build publishes, and keeps the verified bytes in the
 * browser's Cache Storage. The desktop shell's bridge is unchanged; this one answers the same
 * questions from the cache instead of from disk.
 *
 * Files are fetched from the workbench's own origin (`/workbench/voice-input/cdn/...`): the
 * release CDN sends no CORS headers, so a cross-origin fetch from the page is refused. The
 * deployed Worker (and the dev server) streams those paths from the release origin the manifest
 * names. Nothing is downloaded here on its own except the runtime, which the page warms in the
 * background, and once the punctuation model of a package the user already has; a language package
 * is fetched only by `prepare`, which the picker calls from the user's click.
 *
 * `remove` deletes a package or stops its download the same way: from the user's click only, and
 * only what the user was asked about. Stopping a download never deletes a package that is all
 * there, whoever fetched it. Tabs share one cache, so a
 * download holds a shared Web Lock on the directories it needs, and so does a page reading a
 * package into memory; a deletion goes ahead only while no other tab holds one.
 *
 * The runtime and the punctuation model serve several packages, so one download at a time brings
 * each of them: it holds that part's turn, a Web Lock other tabs can see. The size shown for a
 * package counts a shared part only when picking the package would bring it, and a download never
 * fetches one its size left out. A model that a size left out, or whose download was begun before,
 * is fetched only after the user has seen its size.
 */

import type {
  VoiceInputBridge,
  VoiceInputFileSlice,
  VoiceInputKind,
  VoiceInputPackageFileInfo,
  VoiceInputPackageInfo,
  VoiceInputPunctuationOffer,
  VoiceInputRemoval,
  VoiceInputShellReply,
  VoiceInputShellState,
} from "./voiceInputEngine";

const MANIFEST_FILE = "voice-input.json";
/** Same-origin prefix the runtime and package files are streamed under. */
const CDN_PREFIX = "cdn/";
/** Cache Storage names are scoped to this origin; the prefix keeps voice input apart from other caches. */
const CACHE_PREFIX = "dokod-voice-input-";
/** Web Lock names: one per package directory, the punctuation model's included. */
const LOCK_PREFIX = "dokod-voice-input/";
/** Tabs tell each other here that a shared part is on its way, has arrived or is gone. */
const CHANNEL = "dokod-voice-input";
/** The name of the runtime's turn, beside the punctuation model's id. */
const RUNTIME = "runtime";
/** A download that stalls for this long fails; the user can pick the package again. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

interface ManifestFile {
  readonly name: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

interface ManifestPackageFile extends ManifestFile {
  readonly role: string;
}

interface ManifestPackage {
  readonly id: string;
  readonly kind: VoiceInputKind;
  readonly modelType: string;
  readonly languages: readonly string[];
  readonly files: readonly ManifestPackageFile[];
}

/** The model that writes punctuation into the text of packages that recognize none themselves. */
interface ManifestPunctuation {
  /** The directory its file is published under, next to the language packages. */
  readonly id: string;
  readonly packages: readonly string[];
  readonly files: readonly [ManifestPackageFile];
}

interface Manifest {
  readonly version: string;
  readonly runtime: { readonly files: readonly ManifestFile[] };
  readonly packages: readonly ManifestPackage[];
  readonly punctuation?: ManifestPunctuation;
}

/** What the engine needs from the browser bridge beyond the shared bridge contract. */
export interface BrowserVoiceInputBridge extends VoiceInputBridge {
  downloadBytes(packageId: string): number | undefined;
  stored(packageId: string): boolean;
  removal(packageId: string): VoiceInputRemoval | null;
  superseded(removal: VoiceInputRemoval): boolean;
  remove(removal: VoiceInputRemoval): Promise<VoiceInputShellReply<VoiceInputShellState>>;
  hold(packageId: string): Promise<(() => void) | null>;
  punctuationOffer(packageId: string): VoiceInputPunctuationOffer | null;
  addPunctuation(packageId: string): Promise<VoiceInputShellReply<VoiceInputShellState>>;
  /** Fetches the runtime into the cache in the background; never rejects. */
  warmRuntime(): Promise<void>;
}

const VERSION = /^\d+\.\d+\.\d+$/u;
const SHA256 = /^[0-9a-f]{64}$/u;
const PACKAGE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/u;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

function isManifestFile(value: unknown): value is ManifestFile {
  const file = value as Partial<ManifestFile> | null;
  return (
    typeof file?.name === "string" &&
    FILE_NAME.test(file.name) &&
    Number.isSafeInteger(file.sizeBytes) &&
    (file.sizeBytes as number) > 0 &&
    typeof file.sha256 === "string" &&
    SHA256.test(file.sha256)
  );
}

function isManifestPackage(value: unknown): value is ManifestPackage {
  const pkg = value as Partial<ManifestPackage> | null;
  return (
    typeof pkg?.id === "string" &&
    PACKAGE_ID.test(pkg.id) &&
    (pkg.kind === "streaming" || pkg.kind === "offline") &&
    typeof pkg.modelType === "string" &&
    Array.isArray(pkg.languages) &&
    pkg.languages.every((language) => typeof language === "string") &&
    Array.isArray(pkg.files) &&
    pkg.files.length > 0 &&
    pkg.files.every((file) => isManifestFile(file) && typeof (file as ManifestPackageFile).role === "string")
  );
}

function isManifestPunctuation(value: unknown): value is ManifestPunctuation {
  const punctuation = value as Partial<ManifestPunctuation> | null;
  return (
    typeof punctuation?.id === "string" &&
    PACKAGE_ID.test(punctuation.id) &&
    Array.isArray(punctuation.packages) &&
    punctuation.packages.every((id) => typeof id === "string") &&
    Array.isArray(punctuation.files) &&
    punctuation.files.length === 1 &&
    punctuation.files.every(isManifestFile)
  );
}

function isManifest(value: unknown): value is Manifest {
  const manifest = value as Partial<Manifest> | null;
  return (
    typeof manifest?.version === "string" &&
    VERSION.test(manifest.version) &&
    Array.isArray(manifest.runtime?.files) &&
    manifest.runtime.files.length > 0 &&
    manifest.runtime.files.every(isManifestFile) &&
    Array.isArray(manifest.packages) &&
    manifest.packages.length > 0 &&
    manifest.packages.every(isManifestPackage) &&
    (manifest.punctuation === undefined || isManifestPunctuation(manifest.punctuation))
  );
}

function hex(buffer: ArrayBuffer): string {
  let out = "";
  for (const byte of new Uint8Array(buffer)) out += byte.toString(16).padStart(2, "0");
  return out;
}

function manifestFileAt(manifest: Manifest, path: string): ManifestFile | undefined {
  const parts = path.split("/");
  if (parts.length === 2 && parts[0] === "runtime") {
    return manifest.runtime.files.find((file) => file.name === parts[1]);
  }
  if (parts.length === 3 && parts[0] === "packages") {
    const { packages, punctuation } = manifest;
    const pkg = punctuation?.id === parts[1] ? punctuation : packages.find((item) => item.id === parts[1]);
    return pkg?.files.find((file) => file.name === parts[2]);
  }
  return undefined;
}

/** The punctuation model a package's text needs, and the path it is published and cached under. */
function punctuationFor(
  manifest: Manifest,
  packageId: string,
): { id: string; path: string; file: ManifestFile } | null {
  const { punctuation } = manifest;
  if (!punctuation?.packages.includes(packageId)) return null;
  const [file] = punctuation.files;
  return { id: punctuation.id, path: `packages/${punctuation.id}/${file.name}`, file };
}

function lockManager(): LockManager | undefined {
  return (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
}

/** Runs a download or a load while no other tab can delete these directories. */
function sharing<T>(ids: readonly string[], run: () => Promise<T>): Promise<T> {
  const [id, ...rest] = ids;
  const locks = lockManager();
  if (!locks || id === undefined) return run();
  return locks.request(LOCK_PREFIX + id, { mode: "shared" }, () => sharing(rest, run)) as Promise<T>;
}

/** Runs a deletion unless another tab is downloading or loading what it deletes; answers whether it ran. */
async function alone(id: string, run: () => Promise<void>): Promise<boolean> {
  const locks = lockManager();
  if (!locks) {
    await run();
    return true;
  }
  return locks.request(LOCK_PREFIX + id, { ifAvailable: true }, async (lock) => {
    if (lock) await run();
    return lock !== null;
  });
}

/** Rejects once `signal` aborts. */
function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    const stop = () => reject(new Error("voice input download canceled"));
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
}

/** This page's turn to bring a shared part, kept while anything here is about to fetch it or does. */
interface Turn {
  users: number;
  /** Whether no other tab has it any more. */
  here: boolean;
  readonly granted: Promise<void>;
  readonly over: Promise<void>;
  end(): void;
}

interface SharedPart {
  turn: Turn | null;
  /** Whether another tab is bringing it, as last seen. */
  elsewhere: boolean;
  watched: boolean;
}

/** One use of a turn; `done` may be called more than once. */
interface TurnUse {
  readonly granted: Promise<void>;
  done(): void;
}

interface PackageDownload {
  progress(): number;
  readonly abort: AbortController;
  /** The shared parts the size it was picked for included; null until the manifest is there. */
  brings: ReadonlyMap<string, TurnUse> | null;
  promise: Promise<VoiceInputShellReply<VoiceInputShellState>>;
}

export function createBrowserVoiceInputBridge(baseUrl: string): BrowserVoiceInputBridge {
  const assetBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  let manifest: Manifest | null = null;
  let manifestRequest: Promise<Manifest | null> | null = null;
  let refreshing: Promise<void> | null = null;
  let runtimeReady = false;
  let runtimeWarm: Promise<void> | null = null;
  /** Bytes of the runtime fetched since the current warm began, and how many it fetches. */
  let runtimeLoaded = 0;
  let runtimeTotal = 0;
  let punctuationDownload: { readonly abort: AbortController; readonly promise: Promise<void> } | null = null;
  let punctuationProgress = 0;
  let punctuationWarmed = false;
  const states = new Map<string, VoiceInputShellState>();
  const listeners = new Set<(state: VoiceInputShellState) => void>();
  const downloads = new Map<string, PackageDownload>();
  /** This page's loads of a package; each is over once it has let the package go. */
  const holds = new Set<{ readonly packageId: string; readonly over: Promise<void> }>();
  /** The files the cache holds, as last read and changed by this page. */
  let cached: ReadonlySet<string> = new Set();
  /** Bumped by every file this page stores or deletes, so a listing read meanwhile is read again. */
  let changes = 0;
  /** Deletions run one after another, and a download started meanwhile waits for them. */
  let deletions: Promise<unknown> = Promise.resolve();
  const parts = new Map<string, SharedPart>();
  let looking: Promise<void> = Promise.resolve();
  const channel = lockManager() && typeof BroadcastChannel === "function" ? new BroadcastChannel(CHANNEL) : null;
  channel?.addEventListener("message", () => void lookAround());

  function fileUrl(path: string): string {
    const href = (globalThis as { location?: { href?: string } }).location?.href ?? "http://localhost/";
    return new URL(`${assetBase}${CDN_PREFIX}${path}`, href).href;
  }

  function cacheStorage(): CacheStorage | null {
    const storage = (globalThis as { caches?: CacheStorage }).caches;
    return typeof storage?.open === "function" ? storage : null;
  }

  function emit(next: VoiceInputShellState): void {
    for (const listener of [...listeners]) {
      try {
        listener(next);
      } catch {
        // A listener that throws must not break a download.
      }
    }
  }

  function setState(next: VoiceInputShellState): void {
    if (next.packageId) states.set(next.packageId, next);
    emit(next);
  }

  async function loadManifest(): Promise<Manifest | null> {
    if (manifest) return manifest;
    manifestRequest ??= (async () => {
      try {
        const response = await fetch(`${assetBase}${MANIFEST_FILE}`, { credentials: "same-origin" });
        if (!response.ok) return null;
        const value: unknown = await response.json();
        if (!isManifest(value)) return null;
        manifest = value;
        return value;
      } catch {
        return null;
      }
    })().finally(() => {
      manifestRequest = null;
    });
    return manifestRequest;
  }

  /** The cache holding the release's files; another release's cache is dropped so it cannot fill the quota. */
  async function openCache(version: string): Promise<Cache | null> {
    const storage = cacheStorage();
    if (!storage) return null;
    const name = `${CACHE_PREFIX}${version}`;
    try {
      const cache = await storage.open(name);
      if (typeof storage.keys === "function" && typeof storage.delete === "function") {
        void storage
          .keys()
          .then((names) =>
            Promise.all(
              names
                .filter((entry) => entry.startsWith(CACHE_PREFIX) && entry !== name)
                .map((entry) => storage.delete(entry)),
            ),
          )
          .catch(() => {});
      }
      return cache;
    } catch {
      return null;
    }
  }

  /** Lists the cache again, which other tabs and the browser change too; false when it cannot be read. */
  async function readCached(cache: Cache): Promise<boolean> {
    for (;;) {
      const before = changes;
      let urls: string[] | null = null;
      try {
        urls = (await cache.keys()).map((request) => request.url);
      } catch {
        // Nothing can be told to be there.
      }
      if (changes !== before) continue;
      cached = new Set(urls ?? []);
      return urls !== null;
    }
  }

  function noteFile(url: string, there: boolean): void {
    changes += 1;
    const next = new Set(cached);
    if (there) next.add(url);
    else next.delete(url);
    cached = next;
  }

  function runtimeCached(current: Manifest): boolean {
    return missingShared(current, RUNTIME).length === 0;
  }

  function missingShared(current: Manifest, name: string): ManifestFile[] {
    const [folder, files] =
      name === RUNTIME ? [RUNTIME, current.runtime.files] : [`packages/${name}`, current.punctuation?.files ?? []];
    return files.filter((file) => !cached.has(fileUrl(`${folder}/${file.name}`)));
  }

  function part(name: string): SharedPart {
    let shared = parts.get(name);
    if (!shared) parts.set(name, (shared = { turn: null, elsewhere: false, watched: false }));
    return shared;
  }

  function onItsWay(name: string): boolean {
    const { turn, elsewhere } = part(name);
    return turn !== null || elsewhere;
  }

  function turnLock(name: string): string {
    return `${LOCK_PREFIX}${name}/download`;
  }

  /** Takes this page's turn to bring a part, or joins it. From this call on no other size counts the part. */
  function takeTurn(name: string): TurnUse {
    const shared = part(name);
    const turn = (shared.turn ??= startTurn(name, shared));
    turn.users += 1;
    let used = true;
    return {
      granted: turn.granted,
      done() {
        if (!used) return;
        used = false;
        turn.users -= 1;
        if (turn.users === 0) turn.end();
      },
    };
  }

  function startTurn(name: string, shared: SharedPart): Turn {
    const waiting = new AbortController();
    let grant = () => {};
    let release = () => {};
    const granted = new Promise<void>((resolve) => (grant = resolve));
    const held = new Promise<void>((resolve) => (release = resolve));
    const run = () => {
      turn.here = true;
      grant();
      channel?.postMessage(name);
      return held;
    };
    const turn: Turn = {
      users: 0,
      here: false,
      granted,
      over: held,
      end() {
        shared.turn = null;
        waiting.abort();
        release();
        tell();
        void lock.then(() => channel?.postMessage(name));
      },
    };
    const lock = (lockManager()?.request(turnLock(name), { signal: waiting.signal }, run) ?? run()).catch(() => {});
    // The caller's own state follows in this task; the sizes on show follow after it.
    queueMicrotask(tell);
    return turn;
  }

  /** Resolves once no other tab is bringing the part any more, whether it arrived or not. */
  async function over(name: string, signal?: AbortSignal): Promise<void> {
    await lockManager()?.request(turnLock(name), { mode: "shared", signal }, () => {});
  }

  /** Reads again what the cache holds and what other tabs are bringing; the sizes on show follow. */
  function lookAround(): Promise<void> {
    looking = looking.then(async () => {
      const current = manifest;
      const cache = current && (await openCache(current.version));
      if (!current || !cache) return;
      await readCached(cache);
      runtimeReady ||= runtimeCached(current);
      for (const pkg of current.packages) {
        // Another tab has installed it; there is nothing left to pick here.
        if (downloads.has(pkg.id) || states.get(pkg.id)?.status === "ready") continue;
        const next = settledState(pkg);
        if (next.status === "ready") setState(next);
      }
      const held = (await lockManager()?.query())?.held ?? [];
      for (const name of [RUNTIME, ...(current.punctuation ? [current.punctuation.id] : [])]) {
        const shared = part(name);
        shared.elsewhere = !shared.turn?.here && held.some((lock) => lock.name === turnLock(name) && lock.mode === "exclusive");
        if (!shared.elsewhere || shared.watched) continue;
        // A tab that closes says nothing, but its lock is gone.
        shared.watched = true;
        void over(name).finally(() => {
          shared.watched = false;
          void lookAround();
        });
      }
      tell();
    }).catch(() => {});
    return looking;
  }

  /** Reports the shared parts like packages, for whoever shows a size or could use what has arrived. */
  function tell(): void {
    if (!manifest) return;
    for (const name of [RUNTIME, ...(manifest.punctuation ? [manifest.punctuation.id] : [])]) {
      const here = missingShared(manifest, name).length === 0;
      const progress = here ? 1 : name !== RUNTIME && punctuationDownload ? punctuationProgress : 0;
      emit({ packageId: name, status: here ? "ready" : onItsWay(name) ? "downloading" : "absent", progress });
    }
  }

  /** The shared parts a package needs that picking it now would bring: neither here nor on their way. */
  function missingParts(current: Manifest, packageId: string): string[] {
    const model = punctuationFor(current, packageId);
    return [RUNTIME, ...(model ? [model.id] : [])].filter(
      (name) => missingShared(current, name).length > 0 && !onItsWay(name),
    );
  }

  /** Where it is noted that the model takes the user's word: a size left it out, or a download of it has begun. */
  function askFirstUrl(modelId: string): string {
    return fileUrl(`packages/${modelId}/ask-first`);
  }

  async function askFirst(cache: Cache, modelId: string): Promise<void> {
    const url = askFirstUrl(modelId);
    if (cached.has(url)) return;
    await cache.put(url, new Response(""));
    noteFile(url, true);
  }

  function missingFiles(pkg: ManifestPackage): ManifestPackageFile[] {
    return pkg.files.filter((file) => !cached.has(fileUrl(`packages/${pkg.id}/${file.name}`)));
  }

  /** Records what the cache says about a package that is not downloading. */
  function settledState(pkg: ManifestPackage): VoiceInputShellState {
    if (runtimeReady && missingFiles(pkg).length === 0) return { packageId: pkg.id, status: "ready", progress: 1 };
    // A failure stays visible until the user retries; anything else is simply not installed.
    const failed = states.get(pkg.id)?.status === "failed";
    return { packageId: pkg.id, status: failed ? "failed" : "absent", progress: 0 };
  }

  async function refreshStates(): Promise<void> {
    const current = await loadManifest();
    if (!current) return;
    const cache = await openCache(current.version);
    if (!cache) return;
    await lookAround();
    runtimeReady = runtimeCached(current);
    for (const pkg of current.packages) {
      if (!downloads.has(pkg.id)) states.set(pkg.id, settledState(pkg));
    }
  }

  function refresh(): Promise<void> {
    refreshing ??= refreshStates().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  /**
   * Downloads one file, checks its size and SHA-256 against the manifest, and only then stores
   * it. A file that fails verification leaves nothing behind, so a partial download can never
   * pass for an installed one.
   */
  async function downloadFile(
    cache: Cache,
    path: string,
    file: ManifestFile,
    onBytes: (count: number) => void,
    canceled?: AbortSignal,
  ): Promise<void> {
    const url = fileUrl(path);
    const stop = new AbortController();
    const abort = () => stop.abort();
    if (canceled?.aborted) abort();
    canceled?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, DOWNLOAD_TIMEOUT_MS);
    try {
      await fetchFile(cache, url, path, file, onBytes, stop.signal);
    } finally {
      clearTimeout(timer);
      canceled?.removeEventListener("abort", abort);
    }
  }

  async function fetchFile(
    cache: Cache,
    url: string,
    path: string,
    file: ManifestFile,
    onBytes: (count: number) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const response = await fetch(url, { credentials: "same-origin", signal });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(`voice input file unavailable: ${path} (HTTP ${response.status})`);
    }
    const bytes = new Uint8Array(file.sizeBytes);
    let length = 0;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (signal.aborted) {
          await reader.cancel();
          throw new Error(`voice input download canceled: ${path}`);
        }
        if (length + value.byteLength > file.sizeBytes) {
          await reader.cancel();
          throw new Error(`voice input file is larger than the manifest pins: ${path}`);
        }
        bytes.set(value, length);
        length += value.byteLength;
        onBytes(value.byteLength);
      }
    } finally {
      reader.releaseLock();
    }
    if (length !== file.sizeBytes) throw new Error(`voice input file is shorter than the manifest pins: ${path}`);
    const digest = hex(await crypto.subtle.digest("SHA-256", bytes));
    if (digest !== file.sha256) throw new Error(`voice input file does not match the manifest: ${path}`);
    signal.throwIfAborted();
    await cache.put(
      url,
      new Response(bytes, {
        headers: { "Content-Type": "application/octet-stream", "Content-Length": String(file.sizeBytes) },
      }),
    );
    noteFile(url, true);
  }

  /** Fetches the runtime files that are not cached yet; concurrent callers share one download. */
  function ensureRuntime(current: Manifest, cache: Cache): Promise<void> {
    if (runtimeReady) return Promise.resolve();
    if (runtimeWarm) return runtimeWarm;
    const missing = missingShared(current, RUNTIME);
    runtimeLoaded = 0;
    runtimeTotal = missing.reduce((sum, file) => sum + file.sizeBytes, 0);
    if (missing.length === 0) {
      runtimeReady = true;
      return Promise.resolve();
    }
    const turn = takeTurn(RUNTIME);
    const run = (async () => {
      await turn.granted;
      await readCached(cache);
      for (const file of missingShared(current, RUNTIME)) {
        await downloadFile(cache, `runtime/${file.name}`, file, (count) => {
          runtimeLoaded += count;
        });
      }
      runtimeLoaded = runtimeTotal;
      runtimeReady = true;
    })();
    runtimeWarm = run;
    run
      .catch(() => {
        runtimeLoaded = 0;
        runtimeTotal = 0;
      })
      .finally(() => {
        runtimeWarm = null;
        turn.done();
      });
    return run;
  }

  /** Waits for the runtime another download brings; when it does not come, the user has to be told its size first. */
  async function joinRuntime(current: Manifest, cache: Cache, signal: AbortSignal): Promise<void> {
    await (part(RUNTIME).turn?.over ?? over(RUNTIME, signal));
    await readCached(cache);
    runtimeReady = runtimeCached(current);
    if (!runtimeReady) throw new Error("voice input runtime did not arrive");
  }

  /**
   * Fetches a package's punctuation model. Voice input works without it, only its text then has
   * no punctuation, so a failure never fails the package. `announced` says that the user has seen
   * its size. The background may fetch it too, for a package from before it existed, but only once:
   * a download that fails or is cut off starts over, so the next one is the user's to decide.
   * Once `signal` aborts it does not begin.
   */
  async function ensurePunctuation(
    current: Manifest,
    packageId: string,
    cache: Cache,
    announced: boolean,
    onBytes: (count: number) => void = () => {},
    signal?: AbortSignal,
  ): Promise<void> {
    const model = punctuationFor(current, packageId);
    const allowed = () => model && !signal?.aborted && !cached.has(fileUrl(model.path)) && (announced || !cached.has(askFirstUrl(model.id)));
    if (!model || !allowed()) return;
    while (punctuationDownload) await punctuationDownload.promise.catch(() => {});
    if (!allowed()) return;
    punctuationProgress = 0;
    let loaded = 0;
    const abort = new AbortController();
    const turn = takeTurn(model.id);
    const promise = sharing([model.id], async () => {
      await Promise.race([turn.granted, aborted(abort.signal)]);
      await readCached(cache);
      if (!allowed()) return;
      await askFirst(cache, model.id);
      await downloadFile(cache, model.path, model.file, (count) => {
        loaded += count;
        punctuationProgress = loaded / model.file.sizeBytes;
        onBytes(count);
      }, abort.signal);
      await deleteFile(cache, askFirstUrl(model.id));
    });
    const download = { abort, promise };
    punctuationDownload = download;
    const settle = () => {
      if (punctuationDownload === download) punctuationDownload = null;
      turn.done();
    };
    promise.then(settle, settle);
    await promise.catch(() => {});
  }

  /** Whether any file of the package is here, or on its way in this page. */
  function holdsFiles(pkg: ManifestPackage): boolean {
    return downloads.has(pkg.id) || missingFiles(pkg).length < pkg.files.length;
  }

  /**
   * Deletes the punctuation model once no package that needs it is left, a partly downloaded one
   * included. What another tab still downloads for keeps it; a later visit looks again.
   */
  async function dropUnusedPunctuation(current: Manifest, cache: Cache): Promise<void> {
    const { punctuation } = current;
    if (!punctuation) return;
    const needed = () => current.packages.some((pkg) => punctuation.packages.includes(pkg.id) && holdsFiles(pkg));
    if (needed()) return;
    const download = punctuationDownload;
    download?.abort.abort();
    await download?.promise.catch(() => {});
    const urls = [fileUrl(`packages/${punctuation.id}/${punctuation.files[0].name}`), askFirstUrl(punctuation.id)];
    if (!urls.some((url) => cached.has(url))) return;
    await alone(punctuation.id, async () => {
      if (!(await readCached(cache)) || needed()) return;
      for (const url of urls) await deleteFile(cache, url);
    });
  }

  async function deleteFile(cache: Cache, url: string): Promise<void> {
    await cache.delete(url);
    noteFile(url, false);
  }

  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const result = deletions.then(run);
    deletions = result.catch(() => {});
    return result;
  }

  async function warmRuntime(): Promise<void> {
    try {
      if (runtimeWarm || (runtimeReady && punctuationWarmed)) return;
      const current = await loadManifest();
      if (!current) return;
      const cache = await openCache(current.version);
      if (!cache) return;
      await readCached(cache);
      runtimeReady ||= runtimeCached(current);
      await ensureRuntime(current, cache);
      if (punctuationWarmed) return;
      punctuationWarmed = true;
      // Read again: another tab can have deleted a package while the runtime was on its way.
      await readCached(cache);
      const installed = current.packages.find(
        (pkg) => punctuationFor(current, pkg.id) && missingFiles(pkg).length === 0,
      );
      if (installed) {
        await ensurePunctuation(current, installed.id, cache, false);
        // Another tab that deleted the last package meanwhile had to leave the model to this one.
        await readCached(cache);
      }
      // An earlier page can also have closed before the model went with the last package.
      await inTurn(() => dropUnusedPunctuation(current, cache));
    } catch {
      // Warming is optional: a package picked later tries the runtime again and reports failure.
    }
  }

  async function catalog(): Promise<VoiceInputShellReply<VoiceInputPackageInfo[]>> {
    const current = await loadManifest();
    if (!current) return { code: "UNAVAILABLE", errmsg: "The voice input manifest is unavailable." };
    await refresh();
    const cache = await openCache(current.version);
    if (cache) void inTurn(() => dropUnusedPunctuation(current, cache)).catch(() => {});
    return {
      code: "OK",
      data: current.packages.map((pkg) => {
        const punctuation = punctuationFor(current, pkg.id);
        return {
          id: pkg.id,
          kind: pkg.kind,
          modelType: pkg.modelType,
          languages: [...pkg.languages],
          sizeBytes: pkg.files.reduce((sum, file) => sum + file.sizeBytes, punctuation?.file.sizeBytes ?? 0),
          installed: states.get(pkg.id)?.status === "ready",
          files: pkg.files.map(
            ({ role, name, sizeBytes }): VoiceInputPackageFileInfo => ({ role, name, sizeBytes }),
          ),
          ...(punctuation ? { punctuation: punctuation.path } : {}),
        };
      }),
    };
  }

  async function state(packageId?: string): Promise<VoiceInputShellReply<VoiceInputShellState>> {
    const current = await loadManifest();
    if (!current) {
      return { code: "OK", data: { packageId: packageId ?? null, status: "unavailable", progress: 0 } };
    }
    if (!packageId) return { code: "OK", data: { packageId: null, status: "absent", progress: 0 } };
    const active = downloads.get(packageId);
    if (active) {
      return { code: "OK", data: { packageId, status: "downloading", progress: active.progress() } };
    }
    await refresh();
    return { code: "OK", data: states.get(packageId) ?? { packageId, status: "absent", progress: 0 } };
  }

  function prepare(packageId: string): Promise<VoiceInputShellReply<VoiceInputShellState>> {
    const active = downloads.get(packageId);
    if (active) return active.promise;
    // Known from the first moment, so that a deletion can cancel it at any point.
    const download: PackageDownload = {
      progress: () => 0,
      abort: new AbortController(),
      // Decided by what the size on show counted at the click.
      brings: manifest && bring(manifest, packageId),
      promise: Promise.resolve({ code: "CANCELLED" }),
    };
    downloads.set(packageId, download);
    download.promise = install(packageId, download, deletions).finally(() => {
      if (downloads.get(packageId) === download) downloads.delete(packageId);
      for (const turn of download.brings?.values() ?? []) turn.done();
      channel?.postMessage(packageId);
    });
    return download.promise;
  }

  function bring(current: Manifest, packageId: string): ReadonlyMap<string, TurnUse> {
    return new Map(missingParts(current, packageId).map((name) => [name, takeTurn(name)]));
  }

  async function install(
    packageId: string,
    download: PackageDownload,
    deleted: Promise<unknown>,
  ): Promise<VoiceInputShellReply<VoiceInputShellState>> {
    const answer = (status: VoiceInputShellState["status"], progress = 0) =>
      ({ code: "OK", data: { packageId, status, progress } }) as const;
    const current = await loadManifest();
    if (!current) return answer("unavailable");
    const pkg = current.packages.find((item) => item.id === packageId);
    if (!pkg) return { code: "FAILED_PRECONDITION", errmsg: "Unknown voice input package" };
    const brings = (download.brings ??= bring(current, packageId));
    await deleted;
    const punctuation = punctuationFor(current, packageId);
    const bringsPunctuation = !!punctuation && brings.has(punctuation.id);
    return sharing([packageId, ...(punctuation ? [punctuation.id] : [])], async () => {
      const { signal } = download.abort;
      /** The last word on this download, unless a deletion has taken the package over. */
      const settle = (status: "ready" | "failed", progress = 0) => {
        if (signal.aborted) return answer("absent");
        downloads.delete(packageId);
        const reply = answer(status, progress);
        setState(reply.data);
        return reply;
      };
      const cache = await openCache(current.version);
      if (!cache) return answer("unavailable");
      await readCached(cache);
      if (signal.aborted) return answer("absent");
      runtimeReady = runtimeCached(current);
      if (runtimeReady) {
        runtimeLoaded = 0;
        runtimeTotal = 0;
      }
      const packageMissing = missingFiles(pkg);
      if (runtimeReady && packageMissing.length === 0) return settle("ready", 1);
      const canceled = aborted(signal);
      canceled.catch(() => {});
      // Joins a runtime warm already in flight, or starts one; `runtimeTotal` is set before it returns.
      const runtimeDownload = runtimeReady || brings.has(RUNTIME)
        ? ensureRuntime(current, cache)
        : joinRuntime(current, cache, signal);
      runtimeDownload.catch(() => {});
      const packageTotal = packageMissing.reduce(
        (sum, file) => sum + file.sizeBytes,
        bringsPunctuation && !cached.has(fileUrl(punctuation.path)) ? punctuation.file.sizeBytes : 0,
      );
      const total = packageTotal + (runtimeReady ? 0 : runtimeTotal);
      let packageLoaded = 0;
      let reported = 0;
      download.progress = () => (total > 0 ? Math.min(1, (runtimeLoaded + packageLoaded) / total) : 1);
      const report = (force = false): void => {
        if (downloads.get(packageId) !== download) return;
        const now = Date.now();
        if (!force && now - reported < 100) return;
        reported = now;
        setState({ packageId, status: "downloading", progress: download.progress() });
      };
      const onBytes = (count: number): void => {
        packageLoaded += count;
        report();
      };
      try {
        report(true);
        if (punctuation && !bringsPunctuation && !cached.has(fileUrl(punctuation.path))) {
          await askFirst(cache, punctuation.id);
        }
        // The runtime and the punctuation model go on for others when this download is canceled.
        await Promise.race([runtimeDownload, canceled]);
        brings.get(RUNTIME)?.done();
        for (const file of packageMissing) {
          await downloadFile(cache, `packages/${pkg.id}/${file.name}`, file, onBytes, signal);
        }
        const model = bringsPunctuation
          ? ensurePunctuation(current, packageId, cache, true, onBytes, signal)
          : punctuationDownload?.promise.catch(() => {});
        // Not worth waiting for while another tab still has its own package to finish first.
        if (punctuation && part(punctuation.id).turn?.here) await Promise.race([model, canceled]);
        return settle("ready", 1);
      } catch {
        return settle("failed");
      }
    });
  }

  /**
   * Keeps an installed package from being deleted until the answered function is called; null
   * when it is not all here. A deletion under way in another tab is over before this answers.
   */
  function hold(packageId: string): Promise<(() => void) | null> {
    return new Promise((answer, fail) => {
      const over = sharing([packageId], async () => {
        const current = await loadManifest();
        const pkg = current?.packages.find((item) => item.id === packageId);
        const cache = current && (await openCache(current.version));
        if (!pkg || !cache || downloads.has(packageId)) return answer(null);
        await readCached(cache);
        if (!runtimeCached(current) || missingFiles(pkg).length > 0) return answer(null);
        await new Promise<void>((release) => answer(release));
      }).catch(fail);
      const held = { packageId, over };
      holds.add(held);
      void over.then(() => holds.delete(held));
    });
  }

  function removal(packageId: string): VoiceInputRemoval | null {
    const pkg = manifest?.packages.find((item) => item.id === packageId);
    if (!pkg) return null;
    const download = downloads.get(packageId) ?? null;
    return { packageId, installed: !download && missingFiles(pkg).length === 0, download };
  }

  function superseded({ packageId, installed, download }: VoiceInputRemoval): boolean {
    const now = downloads.get(packageId) ?? null;
    if (now || download) return now !== download;
    const pkg = manifest?.packages.find((item) => item.id === packageId);
    if (!pkg) return false;
    // An installed package that is all gone was deleted elsewhere; one with files left can be deleted again.
    return missingFiles(pkg).length === (installed ? pkg.files.length : 0);
  }

  /** Stops the punctuation a stopped download was bringing, unless another one here counts on it. */
  function stopPunctuation(packageId: string, download: PackageDownload): void {
    const model = manifest && punctuationFor(manifest, packageId);
    if (!manifest || !model || !download.brings?.has(model.id)) return;
    for (const id of downloads.keys()) if (punctuationFor(manifest, id)) return;
    punctuationDownload?.abort.abort();
  }

  /**
   * Deletes a package's files, or stops its download and deletes what has arrived, and the
   * punctuation model with the last package that needs it. The runtime stays: every package runs
   * on it, and the page fetches it in advance anyway. Only a question about an installed package
   * deletes one that is all there, and the cache has the last word on that: a download can have
   * stored everything and wait for punctuation while another tab uses the package. A download has
   * been stopped whatever stays, so what another tab still downloads or uses is no failure then.
   */
  function remove(asked: VoiceInputRemoval): Promise<VoiceInputShellReply<VoiceInputShellState>> {
    const { packageId, installed } = asked;
    const stays = { code: "ABORTED", errmsg: "The voice input package is not what was to be deleted any more." };
    if (superseded(asked)) return Promise.resolve(stays);
    const download = downloads.get(packageId);
    if (download) {
      downloads.delete(packageId);
      download.abort.abort();
      stopPunctuation(packageId, download);
    }
    return inTurn(async () => {
      await download?.promise.catch(() => {});
      // The page has dropped these loads by now; each lets go after the reads it had begun.
      if (installed) await Promise.all([...holds].filter((held) => held.packageId === packageId).map((held) => held.over));
      const current = await loadManifest();
      const pkg = current?.packages.find((item) => item.id === packageId);
      const cache = current && (await openCache(current.version));
      if (!pkg || !cache) return { code: "FAILED_PRECONDITION", errmsg: "The voice input package is not there." };
      let free = false;
      let finished = false;
      try {
        free = await alone(packageId, async () => {
          if (!(await readCached(cache))) throw new Error("the voice input cache cannot be read");
          finished = !installed && missingFiles(pkg).length === 0;
          if (finished) return;
          for (const file of pkg.files) await deleteFile(cache, fileUrl(`packages/${pkg.id}/${file.name}`));
        });
      } catch {
        // Some files are left; the package can be deleted again.
      }
      await readCached(cache);
      if (free) await dropUnusedPunctuation(current, cache).catch(() => {});
      runtimeReady ||= runtimeCached(current);
      if (!downloads.has(packageId)) {
        states.delete(packageId);
        setState(settledState(pkg));
      }
      channel?.postMessage(packageId);
      if (finished && !download) return stays;
      return free || download
        ? { code: "OK", data: settledState(pkg) }
        : { code: "FAILED_PRECONDITION", errmsg: "The voice input package could not be deleted." };
    });
  }

  /** What picking the package fetches now: not the files already here or on their way for another one. */
  function downloadBytes(packageId: string): number | undefined {
    const current = manifest;
    const pkg = current?.packages.find((item) => item.id === packageId);
    if (!current || !pkg) return undefined;
    const shared = downloads.get(packageId)?.brings?.keys() ?? missingParts(current, packageId);
    return [...missingFiles(pkg), ...[...shared].flatMap((name) => missingShared(current, name))].reduce(
      (sum, file) => sum + file.sizeBytes,
      0,
    );
  }

  function punctuationOffer(packageId: string): VoiceInputPunctuationOffer | null {
    const pkg = manifest?.packages.find((item) => item.id === packageId);
    const model = manifest && punctuationFor(manifest, packageId);
    if (!pkg || !model || downloads.has(packageId) || missingFiles(pkg).length > 0) return null;
    if (cached.has(fileUrl(model.path)) || onItsWay(model.id)) return null;
    return { id: model.id, sizeBytes: model.file.sizeBytes, askFirst: cached.has(askFirstUrl(model.id)) };
  }

  /** Fetches the model for an installed package after the user has agreed to its size. */
  async function addPunctuation(packageId: string): Promise<VoiceInputShellReply<VoiceInputShellState>> {
    const current = await loadManifest();
    const model = current && punctuationFor(current, packageId);
    const cache = model && (await openCache(current.version));
    if (!cache) return { code: "FAILED_PRECONDITION", errmsg: "The punctuation model is unavailable." };
    await readCached(cache);
    let reported = 0;
    await ensurePunctuation(current, packageId, cache, true, () => {
      if (Date.now() - reported < 100) return;
      reported = Date.now();
      tell();
    });
    const here = cached.has(fileUrl(model.path));
    return { code: "OK", data: { packageId: model.id, status: here ? "ready" : "failed", progress: here ? 1 : 0 } };
  }

  function stored(packageId: string): boolean {
    const pkg = manifest?.packages.find((item) => item.id === packageId);
    return !!pkg && holdsFiles(pkg);
  }

  async function read(path: string, offset: number): Promise<VoiceInputShellReply<VoiceInputFileSlice>> {
    const current = await loadManifest();
    if (!current) return { code: "FAILED_PRECONDITION", errmsg: "The voice input manifest is unavailable." };
    const file = manifestFileAt(current, path);
    if (!file) return { code: "FAILED_PRECONDITION", errmsg: "Unknown voice input file." };
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > file.sizeBytes) {
      return { code: "INVALID_ARGUMENT", errmsg: "Invalid voice input file offset." };
    }
    const cache = await openCache(current.version);
    if (!cache) return { code: "FAILED_PRECONDITION", errmsg: "The browser cache is unavailable." };
    let response: Response | undefined;
    try {
      response = await cache.match(fileUrl(path));
    } catch {
      response = undefined;
    }
    if (!response) return { code: "FAILED_PRECONDITION", errmsg: "The voice input file is not installed." };
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength !== file.sizeBytes) {
      return { code: "FAILED_PRECONDITION", errmsg: "The voice input file is incomplete." };
    }
    // The whole remainder in one slice: Cache Storage has no partial read, and at offset 0 the
    // engine transfers this exclusive ArrayBuffer straight to the worker without another copy.
    return { code: "OK", data: { size: buffer.byteLength, bytes: new Uint8Array(buffer, offset) } };
  }

  async function requestMicrophone(): Promise<VoiceInputShellReply<{ granted: boolean }>> {
    // The browser asks the user itself when the page opens the microphone with getUserMedia.
    return { code: "OK", data: { granted: true } };
  }

  function onState(listener: (state: VoiceInputShellState) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    catalog,
    state,
    prepare,
    removal,
    superseded,
    remove,
    hold,
    downloadBytes,
    punctuationOffer,
    addPunctuation,
    stored,
    read,
    requestMicrophone,
    onState,
    warmRuntime,
  };
}
