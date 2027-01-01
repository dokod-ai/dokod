import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const dir = mkdtempSync(join(tmpdir(), "dokod-voice-engine-"));
const outfile = join(dir, "voiceInputEngine.mjs");
await build({
  entryPoints: [new URL("./voiceInputEngine.ts", import.meta.url).pathname],
  outfile,
  bundle: true,
  format: "esm",
  define: { "import.meta.env.BASE_URL": '"/workbench/"' },
  logLevel: "error",
});
after(() => rmSync(dir, { recursive: true, force: true }));

/** Node's own lock manager, before the cases replace `navigator`. */
const browserLocks = navigator.locks;
/** Node keeps running for an open channel; a page simply closes with its own. */
const NodeChannel = globalThis.BroadcastChannel;
globalThis.BroadcastChannel = class extends NodeChannel {
  constructor(name: string) {
    super(name);
    (this as unknown as { unref(): void }).unref();
  }
};
const { isVoiceInputSupported } = await import("./voiceInputSupport.ts");

type Engine = typeof import("./voiceInputEngine.ts");
type PackageInfo = import("./voiceInputEngine.ts").VoiceInputPackageInfo;
type ShellState = import("./voiceInputEngine.ts").VoiceInputShellState;

let instances = 0;
/** A fresh copy of the engine module, so each case starts with no recognizer or load state. */
async function loadEngine(): Promise<Engine> {
  instances += 1;
  return import(`${pathToFileURL(outfile).href}?case=${instances}`);
}

interface FakeWorker {
  readonly url: string;
  /** The worker's script, read from the blob before the page revokes its URL. */
  readonly script: Promise<string>;
  readonly posted: unknown[];
  readonly transferred: Transferable[][];
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  emit(data: unknown): void;
  terminate(): void;
}

let workers: FakeWorker[] = [];

class WorkerStub {
  readonly url: string;
  readonly script: Promise<string>;
  readonly posted: unknown[] = [];
  readonly transferred: Transferable[][] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;

  constructor(url: string) {
    this.url = url;
    const blob = resolveObjectURL(url);
    this.script = blob ? blob.text() : Promise.reject(new Error(`not a live blob URL: ${url}`));
    this.script.catch(() => {});
    workers.push(this as unknown as FakeWorker);
  }

  postMessage(data: unknown, transfer: Transferable[] = []): void {
    this.posted.push(data);
    this.transferred.push(transfer);
  }

  terminate(): void {
    this.terminated = true;
  }

  emit(data: unknown): void {
    this.onmessage?.({ data });
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const STREAMING: PackageInfo = {
  id: "en-streaming",
  kind: "streaming",
  modelType: "transducer",
  languages: ["en"],
  sizeBytes: 74_000_000,
  installed: true,
  files: [
    { role: "encoder", name: "encoder.onnx", sizeBytes: 70_092_599 },
    { role: "decoder", name: "decoder.onnx", sizeBytes: 617_488 },
    { role: "joiner", name: "joiner.onnx", sizeBytes: 336_817 },
    { role: "tokens", name: "tokens.txt", sizeBytes: 6_310 },
  ],
};

const OFFLINE: PackageInfo = {
  id: "ja-offline",
  kind: "offline",
  modelType: "transducer",
  languages: ["ja"],
  sizeBytes: 160_000_000,
  installed: false,
  files: [
    { role: "encoder", name: "encoder.onnx", sizeBytes: 154_670_139 },
    { role: "decoder", name: "decoder.onnx", sizeBytes: 2_959_337 },
    { role: "joiner", name: "joiner.onnx", sizeBytes: 2_696_970 },
    { role: "tokens", name: "tokens.txt", sizeBytes: 45_754 },
  ],
};

const READY = (packageId: string): ShellState => ({ packageId, status: "ready", progress: 1 });
const ABSENT = (packageId: string): ShellState => ({ packageId, status: "absent", progress: 0 });

interface Reply<T = undefined> {
  code: string;
  data?: T;
  errmsg?: string;
}

const encoder = new TextEncoder();
const RUNTIME_FILES: Record<string, Uint8Array> = {
  "runtime/sherpa-onnx-wasm-web.js": encoder.encode("var SherpaOnnx = function () {};"),
  "runtime/sherpa-onnx-asr.js": encoder.encode("function createOnlineRecognizer() {}"),
  "runtime/sherpa-onnx-wasm-web.wasm": Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0]),
};
const PUNCTUATION_PATH = "packages/punctuation-xx/model.onnx";
const RECOGNIZER_SOURCE = '"use strict";\nself.onmessage = () => {};';

/** What the shell has on disk: the runtime, and a few distinct bytes for every package file. */
function installedFile(path: string): Uint8Array | undefined {
  if (RUNTIME_FILES[path]) return RUNTIME_FILES[path];
  if (path === PUNCTUATION_PATH) return encoder.encode("punctuation model");
  const match = /^packages\/([^/]+)\/([^/]+)$/u.exec(path);
  if (!match) return undefined;
  const pkg = [STREAMING, OFFLINE].find((item) => item.id === match[1]);
  if (!pkg?.files.some((file) => file.name === match[2])) return undefined;
  return encoder.encode(`${match[1]}:${match[2]}`);
}

/** Small slices, so every file takes several reads like a real model does. */
const SLICE_BYTES = 5;

function readSlice(path: string, offset: number): Reply<{ size: number; bytes: Uint8Array }> {
  const file = installedFile(path);
  if (!file) return { code: "FAILED_PRECONDITION", errmsg: "The voice input file is not installed" };
  return { code: "OK", data: { size: file.byteLength, bytes: file.slice(offset, offset + SLICE_BYTES) } };
}

function shellBridge(options: {
  catalog?: PackageInfo[];
  prepare?: (packageId: string) => Promise<Reply<ShellState>>;
  state?: (packageId: string) => Promise<Reply<ShellState>>;
  read?: (path: string, offset: number) => Promise<Reply<{ size: number; bytes: Uint8Array }>>;
  requestMicrophone?: () => Promise<Reply<{ granted: boolean }>>;
}) {
  const listeners = new Set<(state: ShellState) => void>();
  const calls = { prepare: [] as string[], state: [] as string[], read: [] as string[], catalog: 0, requestMicrophone: 0 };
  const bridge = {
    catalog: async () => {
      calls.catalog += 1;
      return { code: "OK", data: options.catalog ?? [] };
    },
    state: (packageId: string) => {
      calls.state.push(packageId);
      return options.state?.(packageId) ?? Promise.resolve({ code: "OK", data: ABSENT(packageId) });
    },
    prepare: (packageId: string) => {
      calls.prepare.push(packageId);
      return options.prepare?.(packageId) ?? Promise.resolve({ code: "OK", data: READY(packageId) });
    },
    read: (path: string, offset: number) => {
      calls.read.push(`${path}@${offset}`);
      return options.read?.(path, offset) ?? Promise.resolve(readSlice(path, offset));
    },
    requestMicrophone: () => {
      calls.requestMicrophone += 1;
      return options.requestMicrophone?.() ?? Promise.resolve({ code: "OK", data: { granted: true } });
    },
    onState: (listener: (state: ShellState) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    bridge,
    calls,
    listeners,
    emit(state: ShellState) {
      for (const listener of [...listeners]) listener(state);
    },
  };
}

function installShell(bridge: unknown): void {
  (globalThis as { window?: unknown }).window = {
    dokodDesktop: { voiceInput: bridge },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
}

interface WorkletPort {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(data: unknown): void;
  close(): void;
  deliver(data: unknown): void;
}

let worklets: WorkletPort[] = [];
let fetched: string[] = [];

function installBrowser(): void {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => fakeStream() } },
  });
  (globalThis as { Worker?: unknown }).Worker = WorkerStub;
  fetched = [];
  (globalThis as { fetch?: unknown }).fetch = async (url: string) => {
    fetched.push(url);
    return url === "/workbench/voice-input/recognizer.js"
      ? new Response(RECOGNIZER_SOURCE, { status: 200 })
      : new Response("not found", { status: 404 });
  };
  worklets = [];
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = class {
    readonly port: WorkletPort;
    constructor() {
      const port: WorkletPort = {
        onmessage: null,
        postMessage() {},
        close() {},
        deliver: (data) => port.onmessage?.({ data }),
      };
      this.port = port;
      worklets.push(port);
    }
    connect(): void {}
    disconnect(): void {}
  };
  (globalThis as { AudioContext?: unknown }).AudioContext = class {
    readonly sampleRate = 48000;
    readonly state = "running";
    readonly destination = {};
    readonly audioWorklet = { addModule: async () => {} };
    createMediaStreamSource() {
      return { connect() {}, disconnect() {} };
    }
    createAnalyser() {
      return { fftSize: 1024, getFloatTimeDomainData() {} };
    }
    async resume() {}
    async close() {}
  };
}

function fakeStream() {
  const track = { stop() {}, addEventListener() {} };
  return { getTracks: () => [track], getAudioTracks: () => [track] };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

function withStorage(storage: ReturnType<typeof memoryStorage>): void {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
}

async function settled(): Promise<void> {
  for (let i = 0; i < 24; i += 1) await Promise.resolve();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

const SELECTED_KEY = "dokod.voiceInput.package";

/** The load message the worker gets for a package: its files' roles, then their bytes in order. */
function loadMessage(pkg: PackageInfo) {
  return {
    type: "load",
    package: {
      id: pkg.id,
      kind: pkg.kind,
      modelType: pkg.modelType,
      files: pkg.files.map(({ role, name }) => ({ role, name })),
    },
    wasm: RUNTIME_FILES["runtime/sherpa-onnx-wasm-web.wasm"],
    files: pkg.files.map((file) => installedFile(`packages/${pkg.id}/${file.name}`)),
  };
}

test("voice input is offered only when the shell provides its full bridge", () => {
  installBrowser();
  (globalThis as { window?: unknown }).window = {};
  assert.equal(isVoiceInputSupported(), false);

  installShell({ requestMicrophone: async () => ({ code: "OK", data: { granted: true } }) });
  assert.equal(isVoiceInputSupported(), false);

  // A shell from before `read` served the files on the workbench's own scheme; it is not offered.
  const { read: _read, ...withoutRead } = shellBridge({}).bridge;
  installShell(withoutRead);
  assert.equal(isVoiceInputSupported(), false);

  installShell(shellBridge({}).bridge);
  assert.equal(isVoiceInputSupported(), true);
});

test("without a picked package a start reports the recognizer as unavailable and asks the shell for nothing", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage());
  const shell = shellBridge({ catalog: [STREAMING, OFFLINE] });
  installShell(shell.bridge);

  assert.equal(engine.getSelectedVoiceInputPackage(), null);
  await assert.rejects(
    engine.startVoiceInput(
      () => {},
      () => {},
    ),
    (error: unknown) => {
      assert.equal((error as { reason?: string }).reason, "recognizer-unavailable");
      return true;
    },
  );
  assert.deepEqual(shell.calls.prepare, []);
  assert.equal(workers.length, 0);
});

test("loading a picked package asks the shell to install it right away, follows its progress, and only then starts the recognizer with that package", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const prepared = deferred<Reply<ShellState>>();
  const shell = shellBridge({
    catalog: [STREAMING, OFFLINE],
    prepare: () => prepared.promise,
    state: async (id) => ({ code: "OK", data: id === "en-streaming" ? ABSENT(id) : READY(id) }),
  });
  installShell(shell.bridge);

  engine.loadVoiceInputModel();
  // The prepare call happens inside the click that started the load, before any await.
  assert.deepEqual(shell.calls.prepare, ["en-streaming"]);
  assert.equal(workers.length, 0, "the recognizer must not fetch while the shell is still downloading");
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "loading", progress: 0 });

  shell.emit({ packageId: "en-streaming", status: "downloading", progress: 0.4 });
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "loading", progress: 0.4 });
  // Progress of another package the user might have started does not move this load.
  shell.emit({ packageId: "ja-offline", status: "downloading", progress: 0.9 });
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "loading", progress: 0.4 });

  prepared.resolve({ code: "OK", data: READY("en-streaming") });
  await settled();
  assert.equal(workers.length, 1);
  assert.deepEqual(workers[0].posted, [loadMessage(STREAMING)]);
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "loading", progress: 1 });

  workers[0].emit({ type: "ready" });
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "ready", progress: 1 });
});

test("an installed package the catalog already reported ready loads without asking the shell to download anything", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const shell = shellBridge({
    catalog: [STREAMING],
    state: async (id) => ({ code: "OK", data: READY(id) }),
  });
  installShell(shell.bridge);
  // The picker loaded the catalog on the previous visit, so the engine already knows what is on disk.
  await engine.loadVoiceInputCatalog(true);

  engine.loadVoiceInputModel();
  assert.deepEqual(shell.calls.prepare, []);
  await settled();
  assert.equal(workers.length, 1);
  assert.equal((workers[0].posted[0] as { type: string }).type, "load");
  assert.deepEqual(shell.calls.prepare, []);
});

test("after the shell has installed the package, reloading the recognizer does not ask it to download again", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const shell = shellBridge({ catalog: [STREAMING], state: async (id) => ({ code: "OK", data: READY(id) }) });
  installShell(shell.bridge);

  engine.loadVoiceInputModel();
  await settled();
  assert.equal(workers.length, 1);
  assert.deepEqual(shell.calls.prepare, ["en-streaming"]);
  workers[0].emit({ type: "load-failed" });
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "idle", progress: 0 });

  engine.loadVoiceInputModel();
  await settled();
  // The shell already answered that the package is installed, so the retry only reloads the worker.
  assert.deepEqual(shell.calls.prepare, ["en-streaming"]);
  assert.equal(workers.length, 1);
  assert.deepEqual(
    (workers[0].posted as Array<{ type: string }>).map((message) => message.type),
    ["load", "load"],
  );
});

test("hovering the microphone never downloads a package, but readies one the shell already has", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "ja-offline" }));
  const absent = shellBridge({ catalog: [OFFLINE], state: async (id) => ({ code: "OK", data: ABSENT(id) }) });
  installShell(absent.bridge);

  engine.prewarmVoiceInput();
  await settled();
  assert.deepEqual(absent.calls.prepare, []);
  assert.equal(workers.length, 0);
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "idle", progress: 0 });

  const installed = shellBridge({ catalog: [OFFLINE], state: async (id) => ({ code: "OK", data: READY(id) }) });
  installShell(installed.bridge);
  engine.prewarmVoiceInput();
  await settled();
  assert.deepEqual(installed.calls.prepare, []);
  assert.equal(workers.length, 1);
  assert.equal((workers[0].posted[0] as { package: { id: string } }).package.id, "ja-offline");
});

test("a package the shell cannot install fails a start that is opening the microphone", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const microphone = deferred<void>();
  const track = { stopped: false, stop() { this.stopped = true; }, addEventListener() {} };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: () =>
          microphone.promise.then(() => ({ getTracks: () => [track], getAudioTracks: () => [track] })),
      },
    },
  });
  const prepared = deferred<Reply<ShellState>>();
  const shell = shellBridge({ catalog: [STREAMING], prepare: () => prepared.promise });
  installShell(shell.bridge);

  const start = engine.startVoiceInput(
    () => assert.fail("no session is listening yet"),
    () => {},
  );
  await settled();
  prepared.resolve({ code: "UNAVAILABLE", errmsg: "Cannot download the voice input model." });
  await settled();
  microphone.resolve();
  await assert.rejects(start, (error: unknown) => {
    assert.equal((error as { reason?: string }).reason, "recognizer-unavailable");
    return true;
  });
  assert.equal(track.stopped, true);
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "idle", progress: 0 });
  assert.equal(workers.length, 0);
});

test("a package the shell cannot install stops a start before the microphone is opened", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  let opened = 0;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => {
          opened += 1;
          return fakeStream();
        },
      },
    },
  });
  const permission = deferred<Reply<{ granted: boolean }>>();
  const shell = shellBridge({
    catalog: [STREAMING],
    prepare: async () => ({ code: "UNAVAILABLE" }),
    requestMicrophone: () => permission.promise,
  });
  installShell(shell.bridge);

  const start = engine.startVoiceInput(
    () => assert.fail("no session is listening yet"),
    () => {},
  );
  await settled();
  permission.resolve({ code: "OK", data: { granted: true } });
  await assert.rejects(start, (error: unknown) => {
    assert.equal((error as { reason?: string }).reason, "recognizer-unavailable");
    return true;
  });
  assert.equal(opened, 0);
  assert.equal(workers.length, 0);
});

test("a shell without an installed release reports the recognizer as unavailable", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const shell = shellBridge({
    catalog: [STREAMING],
    prepare: async (id) => ({ code: "OK", data: { packageId: id, status: "unavailable", progress: 0 } }),
    state: async (id) => ({ code: "OK", data: { packageId: id, status: "unavailable", progress: 0 } }),
  });
  installShell(shell.bridge);

  await assert.rejects(
    engine.startVoiceInput(
      () => {},
      () => {},
    ),
    (error: unknown) => {
      assert.equal((error as { reason?: string }).reason, "recognizer-unavailable");
      return true;
    },
  );
  assert.equal(workers.length, 0);
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "idle", progress: 0 });
});

test("a selection the shell no longer offers is reported as unavailable rather than loading a missing package", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "removed-package" }));
  const shell = shellBridge({
    catalog: [STREAMING],
    state: async (id) => ({ code: "OK", data: READY(id) }),
  });
  installShell(shell.bridge);

  engine.loadVoiceInputModel();
  await settled();
  assert.deepEqual(shell.calls.prepare, ["removed-package"]);
  assert.equal(workers.length, 0);
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "idle", progress: 0 });
});

test("what the microphone hears while the shell downloads waits for the model and reaches the recognizer once it is installed", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const prepared = deferred<Reply<ShellState>>();
  const shell = shellBridge({ catalog: [STREAMING], prepare: () => prepared.promise });
  installShell(shell.bridge);

  const session = await engine.startVoiceInput(
    () => {},
    () => {},
  );
  assert.equal(session.kind, "streaming");
  assert.equal(workers.length, 0, "the worker must not read files the shell has not installed yet");
  const port = worklets[0];
  port.deliver({ samples: new Float32Array([0.1, 0.2]), end: false });
  port.deliver({ samples: new Float32Array([0.3]), end: false });
  assert.equal(workers.length, 0);

  prepared.resolve({ code: "OK", data: READY("en-streaming") });
  await settled();
  assert.equal(workers.length, 1);
  const posted = workers[0].posted as Array<{ type: string; session?: string; samples?: Float32Array }>;
  assert.deepEqual(posted.map((message) => message.type), ["load", "audio", "audio"]);
  assert.equal(typeof posted[1].session, "string");
  assert.equal(posted[2].session, posted[1].session);
  assert.deepEqual([...posted[1].samples!], [Math.fround(0.1), Math.fround(0.2)]);

  const finished = session.finish();
  port.deliver({ end: true });
  await settled();
  const all = workers[0].posted as Array<{ type: string; session?: string }>;
  assert.deepEqual(all.map((message) => message.type), ["load", "audio", "audio", "finish"]);
  workers[0].emit({ type: "transcript", session: all[3].session, text: "hello" });
  assert.equal(await finished, "hello");
});

test("audio heard before the user cancels is not handed to the recognizer", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const prepared = deferred<Reply<ShellState>>();
  installShell(shellBridge({ catalog: [STREAMING], prepare: () => prepared.promise }).bridge);

  const session = await engine.startVoiceInput(
    () => {},
    () => {},
  );
  worklets[0].deliver({ samples: new Float32Array([0.1]), end: false });
  session.cancel();
  prepared.resolve({ code: "OK", data: READY("en-streaming") });
  await settled();
  assert.equal(workers.length, 1);
  assert.deepEqual(
    (workers[0].posted as Array<{ type: string }>).map((message) => message.type),
    ["load"],
  );
});

test("cancelling a start that still waits for the catalog closes its microphone at once", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const track = { stopped: false, stop() { this.stopped = true; }, addEventListener() {} };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) } },
  });
  const { bridge } = shellBridge({ catalog: [STREAMING] });
  installShell({ ...bridge, catalog: () => new Promise(() => {}) });

  const starting = new AbortController();
  const start = engine.startVoiceInput(() => {}, () => {}, starting.signal);
  await settled();
  assert.equal(track.stopped, false);
  starting.abort();
  await assert.rejects(start);
  assert.equal(track.stopped, true);
});

test("a model that failed while the microphone opened closes it without waiting for the catalog", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const microphone = deferred<void>();
  const track = { stopped: false, stop() { this.stopped = true; }, addEventListener() {} };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { mediaDevices: { getUserMedia: () => microphone.promise.then(() => stream) } },
  });
  const prepared = deferred<Reply<ShellState>>();
  const { bridge } = shellBridge({ catalog: [STREAMING], prepare: () => prepared.promise });
  installShell({ ...bridge, catalog: () => new Promise(() => {}) });

  const start = engine.startVoiceInput(() => {}, () => {});
  await settled();
  prepared.resolve({ code: "UNAVAILABLE" });
  await settled();
  microphone.resolve();
  await assert.rejects(start);
  assert.equal(track.stopped, true);
});

test("a cancelled utterance that breaks late leaves the one being spoken alone", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "ja-offline" }));
  installShell(shellBridge({ catalog: [OFFLINE], state: async (id) => ({ code: "OK", data: READY(id) }) }).bridge);
  const failures: string[] = [];
  const begin = () => engine.startVoiceInput((error) => failures.push(error.reason), () => {});

  (await begin()).cancel();
  await begin();
  await settled();
  const sessions = (workers[0].posted as Array<{ session?: string }>).map((message) => message.session);
  workers[0].emit({ type: "failed", session: sessions.find(Boolean) ?? "earlier" });
  assert.deepEqual(failures, []);
  assert.equal((workers[0] as unknown as WorkerStub).terminated, false);
});

test("a cancelled utterance that breaks while the next one is opening the microphone does not stop it", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "ja-offline" }));
  installShell(shellBridge({ catalog: [OFFLINE], state: async (id) => ({ code: "OK", data: READY(id) }) }).bridge);
  const begin = () => engine.startVoiceInput(() => assert.fail("it must go on"), () => {});

  (await begin()).cancel();
  await settled();
  const next = begin();
  workers[0].emit({ type: "failed", session: "earlier" });
  assert.equal((await next).kind, "offline");
  assert.equal((workers[0] as unknown as WorkerStub).terminated, false);
});

test("the session kind follows the picked package: offline packages answer after the utterance", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "ja-offline" }));
  const shell = shellBridge({ catalog: [STREAMING, OFFLINE], state: async (id) => ({ code: "OK", data: READY(id) }) });
  installShell(shell.bridge);

  const session = await engine.startVoiceInput(
    () => {},
    () => {},
  );
  assert.equal(session.kind, "offline");
  await settled();
  assert.equal(workers.length, 1);
  assert.deepEqual((workers[0].posted[0] as { package: { kind: string } }).package.kind, "offline");
  session.cancel();
});

test("picking another package reloads the recognizer with that package's model", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  const storage = memoryStorage();
  withStorage(storage);
  const shell = shellBridge({
    catalog: [STREAMING, OFFLINE],
    state: async (id) => ({ code: "OK", data: id === "ja-offline" ? READY(id) : ABSENT(id) }),
  });
  installShell(shell.bridge);

  engine.selectVoiceInputPackage("en-streaming");
  assert.equal(engine.getSelectedVoiceInputPackage(), "en-streaming");
  assert.equal(storage.getItem(SELECTED_KEY), "en-streaming");
  engine.loadVoiceInputModel();
  await settled();
  workers[0].emit({ type: "ready" });
  assert.equal(engine.getVoiceInputModelLoad().state, "ready");

  engine.selectVoiceInputPackage("ja-offline");
  assert.equal(storage.getItem(SELECTED_KEY), "ja-offline");
  // The old recognizer held the previous model; a fresh worker loads the new one.
  assert.equal((workers[0] as unknown as WorkerStub).terminated, true);
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "idle", progress: 0 });
  engine.loadVoiceInputModel();
  await settled();
  assert.equal(workers.length, 2);
  assert.equal((workers[1].posted[0] as { package: { id: string } }).package.id, "ja-offline");

  engine.selectVoiceInputPackage(null);
  assert.equal(engine.getSelectedVoiceInputPackage(), null);
  assert.equal(storage.getItem(SELECTED_KEY), null);
});

test("every surface hears about a language change, and an unchanged pick does not notify", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  const storage = memoryStorage();
  withStorage(storage);
  const shell = shellBridge({ catalog: [STREAMING, OFFLINE], state: async (id) => ({ code: "OK", data: READY(id) }) });
  installShell(shell.bridge);

  const seen: Array<string | null> = [];
  const unsubscribe = engine.subscribeVoiceInputSelection(() => {
    seen.push(engine.getSelectedVoiceInputPackage());
  });
  engine.selectVoiceInputPackage("en-streaming");
  engine.selectVoiceInputPackage("en-streaming");
  engine.selectVoiceInputPackage("ja-offline");
  engine.selectVoiceInputPackage(null);
  unsubscribe();
  engine.selectVoiceInputPackage("en-streaming");
  assert.deepEqual(seen, ["en-streaming", "ja-offline", null]);
});

test("the catalog lists only packages the shell can offer, derives installed states without per-package state probes, and follows the shell's reports", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  const shell = shellBridge({
    catalog: [
      STREAMING,
      { ...OFFLINE, kind: "bogus" as "offline" },
      { ...OFFLINE, id: "broken-offline", files: null as unknown as PackageInfo["files"] },
      OFFLINE,
    ],
    state: async (id) => ({ code: "OK", data: id === "ja-offline" ? { packageId: id, status: "downloading", progress: 0.1 } : ABSENT(id) }),
  });
  installShell(shell.bridge);

  let notified = 0;
  const unsubscribe = engine.subscribeVoiceInputPackageStates(() => {
    notified += 1;
  });
  const catalog = await engine.loadVoiceInputCatalog(true);
  assert.deepEqual(catalog.map((pkg) => pkg.id), ["en-streaming", "ja-offline"]);
  assert.deepEqual(shell.calls.state, []);
  assert.deepEqual(engine.getVoiceInputPackageState("en-streaming"), READY("en-streaming"));
  assert.deepEqual(engine.getVoiceInputPackageState("ja-offline"), ABSENT("ja-offline"));
  assert.equal(notified > 0, true);

  const before = notified;
  shell.emit({ packageId: "ja-offline", status: "downloading", progress: 0.6 });
  assert.equal(notified, before + 1);
  assert.equal(engine.getVoiceInputPackageState("ja-offline")?.progress, 0.6);
  // Refreshing catalog while a package is downloading preserves the live download state and does not probe bridge.state.
  await engine.loadVoiceInputCatalog(true);
  assert.deepEqual(shell.calls.state, []);
  assert.equal(engine.getVoiceInputPackageState("ja-offline")?.status, "downloading");
  assert.equal(engine.getVoiceInputPackageState("ja-offline")?.progress, 0.6);
  shell.emit({ packageId: "ja-offline", status: "ready", progress: 1 });
  assert.deepEqual(engine.getVoiceInputPackageState("ja-offline"), READY("ja-offline"));
  unsubscribe();
});

test("preparing a package downloads exactly that package and records the shell's answer", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  const prepared = deferred<Reply<ShellState>>();
  const shell = shellBridge({ catalog: [STREAMING, OFFLINE], prepare: () => prepared.promise });
  installShell(shell.bridge);

  const pending = engine.prepareVoiceInputPackage("ja-offline");
  // The shell only downloads during a user action, so prepare is called before the first await.
  assert.deepEqual(shell.calls.prepare, ["ja-offline"]);
  shell.emit({ packageId: "ja-offline", status: "downloading", progress: 0.5 });
  assert.equal(engine.getVoiceInputPackageState("ja-offline")?.progress, 0.5);
  prepared.resolve({ code: "OK", data: READY("ja-offline") });
  assert.deepEqual(await pending, READY("ja-offline"));
  assert.deepEqual(engine.getVoiceInputPackageState("ja-offline"), READY("ja-offline"));

  const failed = shellBridge({ catalog: [STREAMING], prepare: async () => ({ code: "UNAVAILABLE" }) });
  installShell(failed.bridge);
  assert.deepEqual(await engine.prepareVoiceInputPackage("en-streaming"), {
    packageId: "en-streaming",
    status: "failed",
    progress: 0,
  });
});

test("the worker runs the shell's runtime scripts and recognizer.js from a blob, and gets every file as bytes it now owns", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const shell = shellBridge({ catalog: [STREAMING], state: async (id) => ({ code: "OK", data: READY(id) }) });
  installShell(shell.bridge);

  engine.loadVoiceInputModel();
  await settled();
  assert.equal(workers.length, 1);
  assert.match(workers[0].url, /^blob:/);
  assert.equal(
    await workers[0].script,
    "var SherpaOnnx = function () {};\n;\nfunction createOnlineRecognizer() {}\n;\n" +
      `(function () {\n${RECOGNIZER_SOURCE}\n})();\n`,
  );
  // The page revokes the blob URL once the worker holds its script.
  assert.equal(resolveObjectURL(workers[0].url), undefined);
  assert.deepEqual(fetched, ["/workbench/voice-input/recognizer.js"]);

  // Every file is read whole, slice after slice, from the paths the release lays out.
  const wasm = RUNTIME_FILES["runtime/sherpa-onnx-wasm-web.wasm"];
  assert.deepEqual(
    shell.calls.read.filter((call) => call.startsWith("runtime/sherpa-onnx-wasm-web.wasm@")),
    ["runtime/sherpa-onnx-wasm-web.wasm@0", "runtime/sherpa-onnx-wasm-web.wasm@5"],
  );
  assert.equal(shell.calls.read.every((call) => call.startsWith("runtime/") || call.startsWith("packages/en-streaming/")), true);

  const message = workers[0].posted[0] as { wasm: Uint8Array; files: Uint8Array[] };
  assert.deepEqual(message, loadMessage(STREAMING));
  assert.equal(message.wasm.byteLength, wasm.byteLength);
  // Handed over, not copied: the page keeps no second copy of the model.
  assert.deepEqual(workers[0].transferred[0], [message.wasm.buffer, ...message.files.map((bytes) => bytes.buffer)]);
});

test("a file the shell cannot hand over fails the load without starting a worker", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const shell = shellBridge({
    catalog: [STREAMING],
    state: async (id) => ({ code: "OK", data: READY(id) }),
    read: async (path, offset) =>
      path.endsWith("joiner.onnx") ? { code: "FAILED_PRECONDITION" } : readSlice(path, offset),
  });
  installShell(shell.bridge);

  const failures: string[] = [];
  // The microphone is already open by the time the read fails, so the session is told.
  await engine.startVoiceInput(
    (error) => failures.push(error.reason),
    () => {},
  );
  await settled();
  assert.deepEqual(failures, ["recognizer-unavailable"]);
  assert.equal(workers.length, 0);
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "idle", progress: 0 });
});

test("a file that changes size while it is read is not loaded", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const shell = shellBridge({
    catalog: [STREAMING],
    state: async (id) => ({ code: "OK", data: READY(id) }),
    read: async (path, offset) => {
      const slice = readSlice(path, offset);
      if (!path.endsWith("encoder.onnx") || offset === 0 || slice.code !== "OK") return slice;
      return { code: "OK", data: { size: slice.data!.size + 1, bytes: slice.data!.bytes } };
    },
  });
  installShell(shell.bridge);

  engine.loadVoiceInputModel();
  await settled();
  assert.equal(workers.length, 0);
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "idle", progress: 0 });
});

test("picking another package while the first is still being read loads only the new one", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const held = deferred<void>();
  const shell = shellBridge({
    catalog: [STREAMING, OFFLINE],
    state: async (id) => ({ code: "OK", data: READY(id) }),
    read: async (path, offset) => {
      if (path.startsWith("packages/en-streaming/")) await held.promise;
      return readSlice(path, offset);
    },
  });
  installShell(shell.bridge);
  await engine.loadVoiceInputCatalog(true);

  engine.loadVoiceInputModel();
  await settled();
  assert.equal(workers.length, 0);
  engine.selectVoiceInputPackage("ja-offline");
  engine.loadVoiceInputModel();
  await settled();
  held.resolve();
  await settled();
  assert.equal(workers.length, 1);
  assert.deepEqual(workers[0].posted, [loadMessage(OFFLINE)]);
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "loading", progress: 1 });
});

test("re-calling loadVoiceInputModel while the worker is still initializing does not re-read shell files", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  let readCount = 0;
  const shell = shellBridge({
    catalog: [STREAMING],
    state: async (id) => ({ code: "OK", data: READY(id) }),
    read: async (path, offset) => {
      readCount += 1;
      return readSlice(path, offset);
    },
  });
  installShell(shell.bridge);
  await engine.loadVoiceInputCatalog(true);

  engine.loadVoiceInputModel();
  await settled();
  const readsAfterFirstLoad = readCount;
  assert.equal(workers.length, 1);
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "loading", progress: 1 });
  assert.ok(readsAfterFirstLoad > 0);

  // Clicking mic while the prewarmed worker has received the files but has not posted "ready" yet.
  engine.loadVoiceInputModel();
  await settled();
  assert.equal(readCount, readsAfterFirstLoad);
  assert.equal(workers.length, 1);
  assert.equal(workers[0].posted.length, 1);
});

test("a shortcut learns from the shell whether the package is installed, and a start after it downloads nothing", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: "ja-offline" }));
  const absent = shellBridge({ catalog: [OFFLINE], state: async (id) => ({ code: "OK", data: ABSENT(id) }) });
  installShell(absent.bridge);
  assert.equal(await engine.isVoiceInputPackageReady("ja-offline"), false);
  assert.deepEqual(absent.calls.prepare, []);

  const failing = shellBridge({ catalog: [OFFLINE], state: async () => ({ code: "UNAVAILABLE" }) });
  installShell(failing.bridge);
  assert.equal(await engine.isVoiceInputPackageReady("ja-offline"), false);

  const installed = shellBridge({ catalog: [OFFLINE], state: async (id) => ({ code: "OK", data: READY(id) }) });
  installShell(installed.bridge);
  assert.equal(await engine.isVoiceInputPackageReady("ja-offline"), true);
  // Once known, the answer is not asked for again, and loading reads the files without a download.
  assert.equal(await engine.isVoiceInputPackageReady("ja-offline"), true);
  assert.deepEqual(installed.calls.state, ["ja-offline"]);
  engine.loadVoiceInputModel();
  await settled();
  assert.deepEqual(installed.calls.prepare, []);
  assert.equal(workers.length, 1);
});

// --- The browser's bridge: a plain Web page keeps the runtime and packages in Cache Storage. ---

const WEB_VERSION = "2.0.0";
const WEB_CACHE = `dokod-voice-input-${WEB_VERSION}`;
const WEB_MANIFEST_URL = "/workbench/voice-input/voice-input.json";
const WEB_CDN_PREFIX = "/workbench/voice-input/cdn/";

function webUrl(path: string): string {
  return new URL(`${WEB_CDN_PREFIX}${path}`, "http://localhost/").href;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The manifest the Web build publishes for these packages, with the bytes the CDN serves. */
function webManifest(packages: PackageInfo[], punctuated?: string[]) {
  const entry = (path: string) => {
    const bytes = installedFile(path)!;
    return { name: path.split("/").at(-1)!, sizeBytes: bytes.byteLength, sha256: sha256(bytes) };
  };
  return {
    version: WEB_VERSION,
    origin: "https://voice.example/release/2.0.0/",
    runtime: {
      files: Object.keys(RUNTIME_FILES).map((path) => entry(path)),
    },
    packages: packages.map((pkg) => ({
      id: pkg.id,
      kind: pkg.kind,
      modelType: pkg.modelType,
      languages: pkg.languages,
      files: pkg.files.map((file) => ({ role: file.role, ...entry(`packages/${pkg.id}/${file.name}`) })),
    })),
    ...(punctuated
      ? { punctuation: { id: "punctuation-xx", packages: punctuated, files: [{ role: "model", ...entry(PUNCTUATION_PATH) }] } }
      : {}),
  };
}

class MemoryCache {
  readonly entries = new Map<string, Uint8Array>();
  async keys(): Promise<Request[]> {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
  async match(url: string): Promise<Response | undefined> {
    const bytes = this.entries.get(url);
    return bytes ? new Response(bytes.slice()) : undefined;
  }
  async put(url: string, response: Response): Promise<void> {
    this.entries.set(url, new Uint8Array(await response.arrayBuffer()));
  }
  async delete(url: string): Promise<boolean> {
    return this.entries.delete(url);
  }
}

class MemoryCacheStorage {
  readonly caches = new Map<string, MemoryCache>();
  async open(name: string): Promise<MemoryCache> {
    let cache = this.caches.get(name);
    if (!cache) {
      cache = new MemoryCache();
      this.caches.set(name, cache);
    }
    return cache;
  }
  async keys(): Promise<string[]> {
    return [...this.caches.keys()];
  }
  async delete(name: string): Promise<boolean> {
    return this.caches.delete(name);
  }
}

function installCacheStorage(storage: MemoryCacheStorage | undefined): void {
  Object.defineProperty(globalThis, "caches", { configurable: true, value: storage });
}

/** A plain Web page: no desktop shell, a browser cache, and a fetch stub serving the manifest and CDN paths. */
function installWeb(options: {
  packages?: PackageInfo[];
  storage?: MemoryCacheStorage;
  missingManifest?: boolean;
  missing?: Set<string>;
  corrupt?: Set<string>;
  /** The packages whose text needs the punctuation model. */
  punctuated?: string[];
  /** Holds back the download of a file until its promise settles. */
  hold?: Record<string, Promise<unknown>>;
} = {}) {
  installBrowser();
  (globalThis as { window?: unknown }).window = {};
  const storage = options.storage ?? new MemoryCacheStorage();
  installCacheStorage(storage);
  const manifest = webManifest(options.packages ?? [STREAMING, OFFLINE], options.punctuated);
  fetched = [];
  (globalThis as { fetch?: unknown }).fetch = async (input: string, init?: RequestInit) => {
    // The bridge fetches the manifest by path and the cached files by their absolute URL.
    const resolved = new URL(input, "http://localhost/");
    const url = resolved.origin === "http://localhost" ? resolved.pathname : input;
    fetched.push(url);
    if (url === WEB_MANIFEST_URL) {
      return options.missingManifest
        ? new Response("not found", { status: 404 })
        : new Response(JSON.stringify(manifest), { status: 200 });
    }
    if (url === "/workbench/voice-input/recognizer.js") return new Response(RECOGNIZER_SOURCE, { status: 200 });
    if (url.startsWith(WEB_CDN_PREFIX)) {
      const path = url.slice(WEB_CDN_PREFIX.length);
      await new Promise((resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        void Promise.resolve(options.hold?.[path]).then(resolve);
      });
      const bytes = options.missing?.has(path) ? undefined : installedFile(path);
      if (!bytes) return new Response("not found", { status: 404 });
      const body = options.corrupt?.has(path) ? bytes.map((byte, index) => (index === 0 ? byte ^ 0xff : byte)) : bytes;
      return new Response(body, { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };
  return { storage, manifest };
}

/** Waits for a streamed download to finish: Response bodies deliver their chunks over several tasks. */
async function waitFor(check: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !check(); i += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
}

function cachedPaths(storage: MemoryCacheStorage): string[] {
  const cache = storage.caches.get(WEB_CACHE);
  if (!cache) return [];
  return [...cache.entries.keys()].map((url) => url.slice(webUrl("").length)).sort();
}

test("a plain Web page offers voice input from the browser cache and warms only the runtime in the background", async () => {
  const engine = await loadEngine();
  workers = [];
  withStorage(memoryStorage());
  installBrowser();
  (globalThis as { window?: unknown }).window = {};
  installCacheStorage(undefined);
  assert.equal(isVoiceInputSupported(), false);

  const storage = new MemoryCacheStorage();
  storage.caches.set("dokod-voice-input-1.9.0", new MemoryCache());
  const web = installWeb({ storage });
  assert.equal(isVoiceInputSupported(), true);

  engine.prefetchVoiceInputRuntime();
  await waitFor(() => cachedPaths(storage).length === 3);
  await settled();
  assert.equal(fetched[0], WEB_MANIFEST_URL);
  assert.deepEqual(
    fetched.slice(1).sort(),
    ["runtime/sherpa-onnx-asr.js", "runtime/sherpa-onnx-wasm-web.js", "runtime/sherpa-onnx-wasm-web.wasm"]
      .map((path) => `${WEB_CDN_PREFIX}${path}`)
      .sort(),
  );
  assert.equal(fetched.some((url) => url.includes("/packages/")), false);
  assert.deepEqual(cachedPaths(storage), [
    "runtime/sherpa-onnx-asr.js",
    "runtime/sherpa-onnx-wasm-web.js",
    "runtime/sherpa-onnx-wasm-web.wasm",
  ]);
  // The cache of a release the page no longer uses is dropped.
  assert.equal(storage.caches.has("dokod-voice-input-1.9.0"), false);

  // A second warm finds the runtime already cached and fetches nothing.
  fetched = [];
  engine.prefetchVoiceInputRuntime();
  await settled();
  await settled();
  assert.deepEqual(fetched, []);
  assert.equal(web.storage, storage);
});

test("on the Web the catalog lists what the browser cache holds, and a package is downloaded only when the user picks it", async () => {
  const engine = await loadEngine();
  workers = [];
  withStorage(memoryStorage());
  const web = installWeb({ packages: [STREAMING, OFFLINE] });

  const catalog = await engine.loadVoiceInputCatalog(true);
  assert.deepEqual(
    catalog.map((pkg) => [pkg.id, pkg.installed]),
    [
      ["en-streaming", false],
      ["ja-offline", false],
    ],
  );
  assert.equal(fetched.some((url) => url.includes("/packages/")), false);

  // Hovering the microphone never downloads a package.
  engine.prewarmVoiceInput();
  await settled();
  assert.equal(fetched.some((url) => url.includes("/packages/")), false);

  const events: string[] = [];
  const unsubscribe = engine.subscribeVoiceInputPackageStates(() => {
    const state = engine.getVoiceInputPackageState("en-streaming");
    if (state) events.push(`${state.status}:${state.progress}`);
  });
  const state = await engine.prepareVoiceInputPackage("en-streaming");
  unsubscribe();
  assert.deepEqual(state, READY("en-streaming"));
  assert.equal(events.find((event) => event !== "absent:0")!.startsWith("downloading:"), true);
  assert.equal(events.at(-1), "ready:1");

  // Picking one package downloads the runtime it needs and that package only.
  const packageRequests = fetched.filter((url) => url.startsWith(WEB_CDN_PREFIX));
  assert.equal(packageRequests.some((url) => url.includes("ja-offline")), false);
  assert.equal(packageRequests.some((url) => url.includes("packages/en-streaming/")), true);
  assert.deepEqual(cachedPaths(web.storage), [
    "packages/en-streaming/decoder.onnx",
    "packages/en-streaming/encoder.onnx",
    "packages/en-streaming/joiner.onnx",
    "packages/en-streaming/tokens.txt",
    "runtime/sherpa-onnx-asr.js",
    "runtime/sherpa-onnx-wasm-web.js",
    "runtime/sherpa-onnx-wasm-web.wasm",
  ]);

  // The catalog now reports the picked package as installed, and nothing is fetched again.
  fetched = [];
  const refreshed = await engine.loadVoiceInputCatalog(true);
  assert.deepEqual(
    refreshed.map((pkg) => [pkg.id, pkg.installed]),
    [
      ["en-streaming", true],
      ["ja-offline", false],
    ],
  );
  assert.deepEqual(fetched.filter((url) => url.startsWith(WEB_CDN_PREFIX)), []);
});

test("on the Web a file that does not match the manifest is never cached and the package reports a failed download", async () => {
  const engine = await loadEngine();
  workers = [];
  withStorage(memoryStorage());
  const web = installWeb({ packages: [STREAMING], corrupt: new Set(["packages/en-streaming/joiner.onnx"]) });

  assert.deepEqual(await engine.prepareVoiceInputPackage("en-streaming"), {
    packageId: "en-streaming",
    status: "failed",
    progress: 0,
  });
  const cached = cachedPaths(web.storage);
  assert.equal(cached.includes("packages/en-streaming/joiner.onnx"), false);
  // The verified files before it stay cached, so picking the package again resumes from there.
  assert.equal(cached.includes("packages/en-streaming/encoder.onnx"), true);
  assert.equal(cached.includes("packages/en-streaming/decoder.onnx"), true);

  fetched = [];
  assert.deepEqual(await engine.prepareVoiceInputPackage("en-streaming"), {
    packageId: "en-streaming",
    status: "failed",
    progress: 0,
  });
  assert.equal(fetched.some((url) => url.includes("encoder.onnx") || url.includes("decoder.onnx")), false);
});

test("on the Web loading a model reads the browser cache and never downloads a package, and a package the cache lost fails the load", async () => {
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  const storage = new MemoryCacheStorage();

  // Nothing cached yet: the load fails without asking for a package file.
  workers = [];
  const cold = await loadEngine();
  installWeb({ packages: [STREAMING], storage });
  const coldStates: string[] = [];
  cold.subscribeVoiceInputModelLoad(() => coldStates.push(cold.getVoiceInputModelLoad().state));
  cold.loadVoiceInputModel();
  await settled();
  assert.equal(workers.length, 0);
  // A failed load returns to idle: the attempt was made and did not produce a recognizer.
  assert.deepEqual(coldStates, ["loading", "idle"]);
  assert.equal(fetched.some((url) => url.startsWith(WEB_CDN_PREFIX)), false);

  // The user picks the package; the page downloads it into the cache.
  assert.deepEqual(await cold.prepareVoiceInputPackage("en-streaming"), READY("en-streaming"));

  // A later load runs the recognizer from the cached bytes alone.
  workers = [];
  fetched = [];
  const warm = await loadEngine();
  warm.loadVoiceInputModel();
  await settled();
  assert.equal(workers.length, 1);
  assert.equal(fetched.some((url) => url.startsWith(WEB_CDN_PREFIX)), false);
  assert.deepEqual(fetched, [WEB_MANIFEST_URL, "/workbench/voice-input/recognizer.js"]);
  assert.equal(
    await workers[0].script,
    "var SherpaOnnx = function () {};\n;\nfunction createOnlineRecognizer() {}\n;\n" +
      `(function () {\n${RECOGNIZER_SOURCE}\n})();\n`,
  );
  const message = workers[0].posted[0] as { wasm: Uint8Array; files: Uint8Array[] };
  assert.deepEqual(message, loadMessage(STREAMING));
  assert.deepEqual(workers[0].transferred[0], [message.wasm.buffer, ...message.files.map((bytes) => bytes.buffer)]);

  // The browser drops the package from its cache: the next load fails and downloads nothing.
  storage.caches.get(WEB_CACHE)!.entries.delete(webUrl("packages/en-streaming/joiner.onnx"));
  workers = [];
  fetched = [];
  const evicted = await loadEngine();
  const evictedStates: string[] = [];
  evicted.subscribeVoiceInputModelLoad(() => evictedStates.push(evicted.getVoiceInputModelLoad().state));
  evicted.loadVoiceInputModel();
  await settled();
  assert.equal(workers.length, 0);
  assert.deepEqual(evictedStates, ["loading", "idle"]);
  assert.equal(fetched.some((url) => url.startsWith(WEB_CDN_PREFIX)), false);
});

test("on the Web without the manifest nothing is offered and nothing is downloaded", async () => {
  const engine = await loadEngine();
  workers = [];
  withStorage(memoryStorage());
  const web = installWeb({ missingManifest: true });

  assert.deepEqual(await engine.loadVoiceInputCatalog(true), []);
  assert.deepEqual(await engine.prepareVoiceInputPackage("en-streaming"), {
    packageId: "en-streaming",
    status: "unavailable",
    progress: 0,
  });
  engine.prefetchVoiceInputRuntime();
  await settled();
  // Each entry point asks for the manifest again because none was available to keep.
  assert.ok(fetched.length >= 2);
  assert.equal(fetched.every((url) => url === WEB_MANIFEST_URL), true);
  assert.equal(cachedPaths(web.storage).length, 0);
});

test("inside the desktop shell the browser cache is never used and no runtime is prefetched", async () => {
  const engine = await loadEngine();
  installBrowser();
  const web = installWeb({ packages: [STREAMING] });
  const shell = shellBridge({ catalog: [STREAMING], state: async (id) => ({ code: "OK", data: ABSENT(id) }) });
  installShell(shell.bridge);
  fetched = [];

  engine.prefetchVoiceInputRuntime();
  await settled();
  assert.deepEqual(fetched, []);
  assert.equal(web.storage.caches.size, 0);
  assert.equal(isVoiceInputSupported(), true);
});

test("switching languages in one package updates all surfaces and survives reload without another download", async () => {
  withStorage(memoryStorage({ [SELECTED_KEY]: "europe-offline" }));
  const engine = await loadEngine();
  const shell = shellBridge({});
  installShell(shell.bridge);
  assert.equal(engine.getSelectedVoiceInputPackage(), "europe-offline");
  const seen: string[] = [];
  engine.subscribeVoiceInputSelection(() => seen.push(engine.getVoiceInputSelection()?.language ?? ""));
  engine.selectVoiceInputPackage("europe-offline", "it");
  engine.selectVoiceInputPackage("europe-offline", "pl");
  engine.selectVoiceInputPackage("europe-offline", "pl");
  assert.deepEqual(seen, ["it", "pl"]);
  assert.deepEqual(shell.calls.prepare, []);
  const restored = await loadEngine();
  assert.deepEqual(restored.getVoiceInputSelection(), { packageId: "europe-offline", language: "pl" });
  restored.selectVoiceInputPackage(null);
  assert.equal((await loadEngine()).getVoiceInputSelection(), null);
});

test("a failed download keeps the old selection and retry makes shared languages immediately selectable", async () => {
  withStorage(memoryStorage({ [SELECTED_KEY]: STREAMING.id }));
  const engine = await loadEngine();
  const europe = { ...OFFLINE, id: "europe-offline", languages: ["it", "pl"] };
  let fail = true;
  const shell = shellBridge({
    catalog: [STREAMING, europe],
    prepare: async id => fail ? { code: "INTERNAL" } : { code: "OK", data: READY(id) },
  });
  installShell(shell.bridge);
  await engine.loadVoiceInputCatalog();
  const first = engine.pickVoiceInputLanguage("it", europe);
  assert.equal(engine.getVoiceInputPick()?.language, "it");
  assert.equal(await engine.pickVoiceInputLanguage("pl", europe), false);
  assert.equal(await first, false);
  assert.equal(engine.getSelectedVoiceInputPackage(), STREAMING.id);
  assert.equal(engine.getVoiceInputPick()?.status, "failed");
  fail = false;
  assert.equal(await engine.pickVoiceInputLanguage("it", europe), true);
  assert.equal(await engine.pickVoiceInputLanguage("pl", europe), true);
  assert.equal(engine.getVoiceInputSelection()?.language, "pl");
  assert.deepEqual(shell.calls.prepare, [europe.id, europe.id]);
});

test("prefetchVoiceInputRuntime skips Save-Data and slow networks while explicit package prepare still downloads", async () => {
  for (const connection of [
    { saveData: true, effectiveType: "4g" },
    { saveData: false, effectiveType: "2g" },
    { saveData: false, effectiveType: "slow-2g" },
  ]) {
    const engine = await loadEngine();
    workers = [];
    withStorage(memoryStorage());
    const web = installWeb({ packages: [STREAMING] });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        mediaDevices: { getUserMedia: async () => fakeStream() },
        connection,
      },
    });

    fetched = [];
    engine.prefetchVoiceInputRuntime();
    await settled();
    assert.deepEqual(fetched, []);
    assert.equal(cachedPaths(web.storage).length, 0);

    // Explicit user package selection still downloads runtime and package, and its size says so.
    await engine.loadVoiceInputCatalog(true);
    const told = engine.voiceInputDownloadBytes(STREAMING);
    assert.equal(told, bytesOf([...RUNTIME_PATHS, ...filePaths(STREAMING)]));
    const state = await engine.prepareVoiceInputPackage(STREAMING.id);
    assert.deepEqual(state, READY(STREAMING.id));
    assert.ok(cachedPaths(web.storage).includes("packages/en-streaming/encoder.onnx"));
    assert.equal(askedBytes(), told);
  }
});

test("readShellFile zero-copies an exclusive full-file first slice and copies sub-views or multi-slice reads", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  withStorage(memoryStorage({ [SELECTED_KEY]: STREAMING.id }));

  const returnedBuffers = new Map<string, ArrayBuffer>();
  const sharedPool = new ArrayBuffer(128);
  const shell = shellBridge({
    catalog: [STREAMING],
    read: async (path, offset) => {
      const data = installedFile(path)!;
      if (path === "packages/en-streaming/encoder.onnx") {
        // Exclusive full-file ArrayBuffer (matches browser Cache Storage bridge).
        const exclusive = new Uint8Array(data.byteLength);
        exclusive.set(data);
        returnedBuffers.set(path, exclusive.buffer);
        return { code: "OK", data: { size: exclusive.byteLength, bytes: exclusive } };
      }
      if (path === "packages/en-streaming/decoder.onnx") {
        // Sub-view inside a larger shared ArrayBuffer: must copy into an exclusive buffer.
        const view = new Uint8Array(sharedPool, 8, data.byteLength);
        view.set(data);
        returnedBuffers.set(path, sharedPool);
        return { code: "OK", data: { size: data.byteLength, bytes: view } };
      }
      return readSlice(path, offset);
    },
  });
  installShell(shell.bridge);
  await engine.loadVoiceInputCatalog(true);

  engine.loadVoiceInputModel();
  await settled();
  assert.equal(workers.length, 1);
  const message = workers[0].posted[0] as { wasm: Uint8Array; files: Uint8Array[] };
  assert.equal(
    message.files[0].buffer,
    returnedBuffers.get("packages/en-streaming/encoder.onnx"),
    "exclusive full-file slice should be returned without copying",
  );
  assert.notEqual(
    message.files[1].buffer,
    sharedPool,
    "sub-view of a larger shared buffer must be copied into an exclusive ArrayBuffer",
  );
  assert.deepEqual(message, loadMessage(STREAMING));
});

test("a stale catalog refresh that resolves after a concurrent download finishes never overwrites ready with absent", async () => {
  const engine = await loadEngine();
  installBrowser();
  workers = [];
  const staleCatalog = deferred<Reply<PackageInfo[]>>();
  const shell = shellBridge({
    prepare: async (id) => ({ code: "OK", data: READY(id) }),
  });
  shell.bridge.catalog = () => {
    shell.calls.catalog += 1;
    return staleCatalog.promise;
  };
  installShell(shell.bridge);

  // Start catalog refresh before download finishes; catalog() will resolve later with installed=false.
  const catalogPromise = engine.loadVoiceInputCatalog(true);
  const prepared = await engine.prepareVoiceInputPackage(OFFLINE.id);
  assert.deepEqual(prepared, READY(OFFLINE.id));
  assert.deepEqual(engine.getVoiceInputPackageState(OFFLINE.id), READY(OFFLINE.id));

  // Late catalog response still reports OFFLINE as installed=false.
  staleCatalog.resolve({ code: "OK", data: [STREAMING, { ...OFFLINE, installed: false }] });
  await catalogPromise;

  assert.deepEqual(
    engine.getVoiceInputPackageState(OFFLINE.id),
    READY(OFFLINE.id),
    "late catalog() response must not overwrite fresher ready state with absent",
  );
  assert.deepEqual(engine.getVoiceInputPackageState(STREAMING.id), READY(STREAMING.id));
});

test("on the Web a package without punctuation of its own brings the punctuation model and hands it to the recognizer", async () => {
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  workers = [];
  const engine = await loadEngine();
  const web = installWeb({ punctuated: ["en-streaming"] });

  assert.deepEqual(await engine.prepareVoiceInputPackage("ja-offline"), READY("ja-offline"));
  assert.equal(cachedPaths(web.storage).includes(PUNCTUATION_PATH), false);
  assert.deepEqual(await engine.prepareVoiceInputPackage("en-streaming"), READY("en-streaming"));
  assert.equal(cachedPaths(web.storage).includes(PUNCTUATION_PATH), true);

  // The picker shows everything the pick downloads.
  const [streaming, offline] = await engine.loadVoiceInputCatalog(true);
  const size = (paths: string[]) => paths.reduce((sum, path) => sum + installedFile(path)!.byteLength, 0);
  assert.equal(streaming.sizeBytes, size([...STREAMING.files.map((file) => `packages/en-streaming/${file.name}`), PUNCTUATION_PATH]));
  assert.equal(offline.sizeBytes, size(OFFLINE.files.map((file) => `packages/ja-offline/${file.name}`)));

  engine.loadVoiceInputModel();
  await settled();
  const message = workers[0].posted[0] as { files: Uint8Array[]; wasm: Uint8Array; punctuation?: Uint8Array };
  assert.deepEqual(message.punctuation, installedFile(PUNCTUATION_PATH));
  assert.equal(workers[0].transferred[0].includes(message.punctuation!.buffer as ArrayBuffer), true);
});

test("on the Web voice input works without punctuation while its model cannot be downloaded", async () => {
  withStorage(memoryStorage({ [SELECTED_KEY]: "en-streaming" }));
  for (const broken of [{ missing: new Set([PUNCTUATION_PATH]) }, { corrupt: new Set([PUNCTUATION_PATH]) }]) {
    workers = [];
    const engine = await loadEngine();
    const web = installWeb({ packages: [STREAMING], punctuated: ["en-streaming"], ...broken });
    assert.deepEqual(await engine.prepareVoiceInputPackage("en-streaming"), READY("en-streaming"));
    assert.equal(cachedPaths(web.storage).includes(PUNCTUATION_PATH), false);
    engine.loadVoiceInputModel();
    await settled();
    assert.deepEqual(workers[0].posted[0], loadMessage(STREAMING));
  }
});

test("on the Web a package picked before gets its punctuation model in the background, and other pages do not", async () => {
  withStorage(memoryStorage());
  const storage = new MemoryCacheStorage();
  const before = await loadEngine();
  installWeb({ packages: [STREAMING, OFFLINE], storage });
  assert.deepEqual(await before.prepareVoiceInputPackage("en-streaming"), READY("en-streaming"));

  // The installed package does not need it.
  const other = await loadEngine();
  installWeb({ storage, punctuated: ["ja-offline"] });
  other.prefetchVoiceInputRuntime();
  await settled();
  assert.deepEqual(fetched.filter((url) => url.startsWith(WEB_CDN_PREFIX)), []);

  const engine = await loadEngine();
  installWeb({ storage, punctuated: ["en-streaming"] });
  engine.prefetchVoiceInputRuntime();
  await waitFor(() => cachedPaths(storage).includes(PUNCTUATION_PATH));
  engine.prefetchVoiceInputRuntime();
  await settled();
  assert.deepEqual(fetched.filter((url) => url.startsWith(WEB_CDN_PREFIX)), [`${WEB_CDN_PREFIX}${PUNCTUATION_PATH}`]);

  // One that cannot be downloaded is asked for once per page, not by every input.
  storage.caches.get(WEB_CACHE)!.entries.delete(webUrl(PUNCTUATION_PATH));
  const offline = await loadEngine();
  installWeb({ storage, punctuated: ["en-streaming"], missing: new Set([PUNCTUATION_PATH]) });
  for (let visit = 0; visit < 3; visit += 1) {
    offline.prefetchVoiceInputRuntime();
    await settled();
  }
  assert.equal(fetched.filter((url) => url.startsWith(WEB_CDN_PREFIX)).length, 1);
});

// --- Deleting packages from the browser. ---

const BOTH = [STREAMING.id, OFFLINE.id];
const RUNTIME_PATHS = Object.keys(RUNTIME_FILES);
const packageFetches = () => fetched.filter((url) => url.startsWith(`${WEB_CDN_PREFIX}packages/`));
const packagePaths = (storage: MemoryCacheStorage) => cachedPaths(storage).filter((path) => path.startsWith("packages/"));
const filePaths = (pkg: PackageInfo) => pkg.files.map((file) => `packages/${pkg.id}/${file.name}`);
const bytesOf = (paths: string[]) => paths.reduce((sum, path) => sum + installedFile(path)!.byteLength, 0);

/** The user's action on what is there now, confirmed at once. */
const remove = (engine: Engine, pkg: PackageInfo) => engine.removeVoiceInputPackage(engine.voiceInputRemoval(pkg)!);

/** Puts files into the browser's cache as an earlier visit left them. */
async function storedWeb(paths: string[]): Promise<MemoryCacheStorage> {
  const storage = new MemoryCacheStorage();
  const cache = await storage.open(WEB_CACHE);
  for (const path of [...Object.keys(RUNTIME_FILES), ...paths]) cache.entries.set(webUrl(path), installedFile(path)!);
  return storage;
}

/** Everything a visit does without the user picking a language. */
async function visit(engine: Engine): Promise<void> {
  engine.prefetchVoiceInputRuntime();
  await engine.loadVoiceInputCatalog(true);
  engine.prewarmVoiceInput();
  engine.loadVoiceInputModel();
  for (let i = 0; i < 4; i += 1) await settled();
}

test("a deleted package frees its memory and files, stays away across restarts and comes back only when picked", async () => {
  const disk = memoryStorage();
  withStorage(disk);
  workers = [];
  const engine = await loadEngine();
  const { storage } = installWeb({ punctuated: [STREAMING.id] });
  await engine.loadVoiceInputCatalog(true);
  assert.equal(await engine.pickVoiceInputLanguage("en", STREAMING), true);
  engine.loadVoiceInputModel();
  await waitFor(() => workers.length === 1);
  const worker = workers[0] as unknown as WorkerStub;
  assert.equal(worker.terminated, false);

  assert.equal(engine.voiceInputPackageRemovable(STREAMING), true);
  assert.equal(await remove(engine, STREAMING), "removed");
  assert.equal(worker.terminated, true);
  assert.deepEqual(engine.getVoiceInputModelLoad(), { state: "idle", progress: 0 });
  assert.deepEqual(cachedPaths(storage), Object.keys(RUNTIME_FILES).sort());
  assert.equal(engine.voiceInputPackageRemovable(STREAMING), false);
  assert.equal(engine.voiceInputPackageInstalled(STREAMING), false);
  assert.equal(disk.map.size, 0);

  for (let restart = 0; restart < 2; restart += 1) {
    const next = await loadEngine();
    installWeb({ punctuated: [STREAMING.id], storage });
    await visit(next);
    assert.deepEqual(packageFetches(), []);
    assert.equal(next.getSelectedVoiceInputPackage(), null);
  }

  const again = await loadEngine();
  installWeb({ punctuated: [STREAMING.id], storage });
  await again.loadVoiceInputCatalog(true);
  assert.equal(await again.pickVoiceInputLanguage("en", STREAMING), true);
  assert.deepEqual(packagePaths(storage), [...filePaths(STREAMING), PUNCTUATION_PATH].sort());
});

test("the page closing during a deletion does not bring the package back, and what is left can be deleted", async () => {
  const disk = memoryStorage({ [SELECTED_KEY]: STREAMING.id });
  withStorage(disk);
  const storage = await storedWeb([...filePaths(STREAMING), PUNCTUATION_PATH]);
  const engine = await loadEngine();
  installWeb({ punctuated: [STREAMING.id], storage });
  await engine.loadVoiceInputCatalog(true);
  // The page is gone after the first file.
  const cache = storage.caches.get(WEB_CACHE)!;
  let deleted = 0;
  cache.delete = (url) => {
    deleted += 1;
    return deleted > 1 ? new Promise(() => {}) : Promise.resolve(cache.entries.delete(url));
  };
  void remove(engine, STREAMING);
  await settled();
  Reflect.deleteProperty(cache, "delete");

  const next = await loadEngine();
  installWeb({ punctuated: [STREAMING.id], storage });
  await visit(next);
  assert.deepEqual(packageFetches(), []);
  assert.equal(next.getSelectedVoiceInputPackage(), null);
  assert.equal(next.voiceInputPackageRemovable(STREAMING), true);
  // The model stays for the retry; only the deleted file is missing.
  assert.equal(cachedPaths(storage).includes(PUNCTUATION_PATH), true);
  assert.equal(next.voiceInputDownloadBytes(STREAMING), bytesOf(filePaths(STREAMING).slice(0, 1)));
  assert.equal(await remove(next, STREAMING), "removed");
  assert.deepEqual(packagePaths(storage), []);
});

test("a punctuation model left without a package is deleted at the next visit, also where nothing is prefetched", async () => {
  withStorage(memoryStorage());
  for (const start of [
    (engine: Engine) => engine.prefetchVoiceInputRuntime(),
    (engine: Engine) => void engine.loadVoiceInputCatalog(true),
  ]) {
    const orphaned = await storedWeb([PUNCTUATION_PATH]);
    const engine = await loadEngine();
    installWeb({ punctuated: BOTH, storage: orphaned });
    start(engine);
    await waitFor(() => packagePaths(orphaned).length === 0);
    assert.deepEqual(packagePaths(orphaned), []);

    const partly = [PUNCTUATION_PATH, filePaths(OFFLINE)[0]].sort();
    const needed = await storedWeb(partly);
    const other = await loadEngine();
    installWeb({ punctuated: BOTH, storage: needed });
    start(other);
    await settled();
    await settled();
    assert.deepEqual(packagePaths(needed), partly);
  }
});

test("the shared punctuation model is counted once and goes with the last package that needs it", async () => {
  withStorage(memoryStorage());
  const engine = await loadEngine();
  const storage = await storedWeb([]);
  installWeb({ punctuated: BOTH, storage });
  await engine.loadVoiceInputCatalog(true);
  const own = { streaming: bytesOf(filePaths(STREAMING)), offline: bytesOf(filePaths(OFFLINE)), model: bytesOf([PUNCTUATION_PATH]) };
  const sizes = () => [engine.voiceInputDownloadBytes(STREAMING), engine.voiceInputDownloadBytes(OFFLINE)];
  assert.deepEqual(sizes(), [own.streaming + own.model, own.offline + own.model]);

  await engine.prepareVoiceInputPackage(STREAMING.id);
  assert.deepEqual(sizes(), [0, own.offline]);
  await engine.prepareVoiceInputPackage(OFFLINE.id);

  assert.equal(await remove(engine, STREAMING), "removed");
  assert.deepEqual(packagePaths(storage), [...filePaths(OFFLINE), PUNCTUATION_PATH].sort());
  assert.deepEqual(sizes(), [own.streaming, 0]);

  assert.equal(await remove(engine, OFFLINE), "removed");
  assert.deepEqual(packagePaths(storage), []);
  assert.deepEqual(sizes(), [own.streaming + own.model, own.offline + own.model]);
});

test("the punctuation model stays for a package that is still downloading, and is counted once meanwhile", async () => {
  withStorage(memoryStorage());
  const storage = await storedWeb([...filePaths(STREAMING), PUNCTUATION_PATH]);
  const engine = await loadEngine();
  const gate = deferred<void>();
  installWeb({ punctuated: BOTH, storage, hold: { [filePaths(OFFLINE)[0]]: gate.promise } });
  await engine.loadVoiceInputCatalog(true);
  const offline = engine.prepareVoiceInputPackage(OFFLINE.id);
  // Not a file of it is there yet.
  assert.equal(await remove(engine, STREAMING), "removed");
  assert.deepEqual(packagePaths(storage), [PUNCTUATION_PATH]);
  gate.resolve();
  assert.deepEqual(await offline, READY(OFFLINE.id));
  assert.deepEqual(packagePaths(storage), [...filePaths(OFFLINE), PUNCTUATION_PATH].sort());

  // A model on its way for one package is not cancelled with another.
  const both = await loadEngine();
  const [model, own] = [deferred<void>(), deferred<void>()];
  const fetching = installWeb({
    punctuated: BOTH, hold: { [PUNCTUATION_PATH]: model.promise, [filePaths(OFFLINE)[0]]: own.promise },
  });
  await both.loadVoiceInputCatalog(true);
  const packages = BOTH.map((id) => both.prepareVoiceInputPackage(id));
  await waitFor(() => fetched.some((url) => url.endsWith(PUNCTUATION_PATH)));
  assert.equal(await remove(both, STREAMING), "stopped");
  model.resolve();
  own.resolve();
  assert.deepEqual(await packages[1], READY(OFFLINE.id));
  await waitFor(() => cachedPaths(fetching.storage).includes(PUNCTUATION_PATH));
  assert.deepEqual(packagePaths(fetching.storage), [...filePaths(STREAMING), ...filePaths(OFFLINE), PUNCTUATION_PATH].sort());

  const fresh = await loadEngine();
  const first = deferred<void>();
  installWeb({ punctuated: BOTH, storage: await storedWeb([]), hold: { [filePaths(STREAMING)[0]]: first.promise } });
  await fresh.loadVoiceInputCatalog(true);
  void fresh.prepareVoiceInputPackage(STREAMING.id);
  await settled();
  assert.equal(fresh.voiceInputDownloadBytes(OFFLINE), bytesOf(filePaths(OFFLINE)));
  // Without the first one the second brings the model itself.
  await remove(fresh, STREAMING);
  assert.equal(fresh.voiceInputDownloadBytes(OFFLINE), bytesOf([...filePaths(OFFLINE), PUNCTUATION_PATH]));
});

const modelFetches = () => packageFetches().filter((url) => url.endsWith(PUNCTUATION_PATH)).length;
/** Bytes of everything the pages have asked for. */
const askedBytes = () =>
  bytesOf(fetched.filter((url) => url.startsWith(WEB_CDN_PREFIX)).map((url) => url.slice(WEB_CDN_PREFIX.length)));
const MODEL_BYTES = installedFile(PUNCTUATION_PATH)!.byteLength;
/** What an installed package is offered once its punctuation takes the user's word. */
const OFFER = { id: "punctuation-xx", sizeBytes: MODEL_BYTES, askFirst: true };

test("the size a package was picked for covers all it downloads when the model it counted on does not arrive", async () => {
  withStorage(memoryStorage());
  for (const [here, picked] of [[STREAMING, OFFLINE], [OFFLINE, STREAMING]]) {
    // The package already here gets its model in the background; the picked one counts on it.
    const storage = await storedWeb(filePaths(here));
    const engine = await loadEngine();
    const model = deferred<void>();
    const own = deferred<void>();
    const missing = new Set([PUNCTUATION_PATH]);
    installWeb({
      punctuated: BOTH, storage, missing,
      hold: { [PUNCTUATION_PATH]: model.promise, [filePaths(picked)[0]]: own.promise },
    });
    await engine.loadVoiceInputCatalog(true);
    engine.prefetchVoiceInputRuntime();
    await waitFor(() => modelFetches() === 1);
    const background = askedBytes();
    const told = engine.voiceInputDownloadBytes(picked);
    assert.equal(told, bytesOf(filePaths(picked)));
    const language = picked.languages[0];
    const download = engine.pickVoiceInputLanguage(language, picked);
    let renders = 0;
    const stop = engine.subscribeVoiceInputPackageStates(() => { renders += 1; });
    model.resolve();
    await waitFor(() => renders > 0);
    stop();
    // The connection is back, but nobody was told about another download of the model.
    missing.clear();
    own.resolve();
    assert.equal(await download, true);
    assert.equal(modelFetches(), 1);
    assert.equal(askedBytes() - background, told);

    // Nor does a later visit bring it unannounced: the user is told its size and asks for it.
    const next = await loadEngine();
    workers = [];
    installWeb({ punctuated: BOTH, storage });
    await visit(next);
    workers[0].emit({ type: "ready" });
    assert.equal(askedBytes(), 0);
    assert.deepEqual(next.voiceInputPunctuationOffer(picked), OFFER);
    assert.equal(await next.addVoiceInputPunctuation(language, picked), true);
    assert.equal(askedBytes(), OFFER.sizeBytes);
    assert.equal(next.voiceInputPunctuationOffer(picked), null);
    assert.deepEqual(packagePaths(storage), [...filePaths(here), ...filePaths(picked), PUNCTUATION_PATH].sort());
    // The page is still open: the next use of the microphone writes punctuation.
    next.loadVoiceInputModel();
    await waitFor(() => workers.length === 2);
    assert.ok("punctuation" in (workers[1].posted[0] as object));
    workers[1].emit({ type: "ready" });
    next.loadVoiceInputModel();
    for (let i = 0; i < 4; i += 1) await settled();
    assert.equal(workers.length, 2);
  }
});

test("a pick says at once that it brings the model when the one on its way has failed", async () => {
  withStorage(memoryStorage());
  const storage = await storedWeb(filePaths(STREAMING));
  const engine = await loadEngine();
  const model = deferred<void>();
  const missing = new Set([PUNCTUATION_PATH]);
  installWeb({ punctuated: BOTH, storage, missing, hold: { [PUNCTUATION_PATH]: model.promise } });
  await engine.loadVoiceInputCatalog(true);
  // What the picker shows: it renders again only when it is told to.
  let shown = engine.voiceInputDownloadBytes(OFFLINE);
  engine.subscribeVoiceInputPackageStates(() => { shown = engine.voiceInputDownloadBytes(OFFLINE); });
  assert.equal(shown, bytesOf([...filePaths(OFFLINE), PUNCTUATION_PATH]));
  engine.prefetchVoiceInputRuntime();
  await waitFor(() => modelFetches() === 1);
  assert.equal(shown, bytesOf(filePaths(OFFLINE)));
  model.resolve();
  await waitFor(() => shown !== bytesOf(filePaths(OFFLINE)));
  assert.equal(shown, bytesOf([...filePaths(OFFLINE), PUNCTUATION_PATH]));

  missing.clear();
  const before = askedBytes();
  const told = shown;
  assert.equal(await engine.pickVoiceInputLanguage("ja", OFFLINE), true);
  assert.equal(askedBytes() - before, told);
});

test("of two packages downloading at once the second brings the model only when it was picked for that", async () => {
  withStorage(memoryStorage());
  for (const [first, second] of [[STREAMING, OFFLINE], [OFFLINE, STREAMING]]) {
    for (const how of ["fails", "is deleted"]) {
      const engine = await loadEngine();
      const [one, two] = [deferred<void>(), deferred<void>()];
      const missing = new Set([filePaths(first)[0]]);
      const { storage } = installWeb({
        punctuated: BOTH, missing, hold: { [filePaths(first)[0]]: one.promise, [filePaths(second)[0]]: two.promise },
      });
      await engine.loadVoiceInputCatalog(true);
      // The first one picked also brings the runtime, which the second does not count again.
      assert.equal(engine.voiceInputDownloadBytes(first), bytesOf([...RUNTIME_PATHS, ...filePaths(first)]) + MODEL_BYTES);
      const dropped = engine.prepareVoiceInputPackage(first.id);
      const told = engine.voiceInputDownloadBytes(second);
      assert.equal(told, bytesOf(filePaths(second)));
      const kept = engine.prepareVoiceInputPackage(second.id);
      await waitFor(() => packageFetches().length === 2);
      if (how === "is deleted") await remove(engine, first);
      one.resolve();
      await dropped;
      two.resolve();
      assert.deepEqual(await kept, READY(second.id));
      assert.equal(modelFetches(), 0, `${first.id} ${how}`);
      assert.deepEqual(filePaths(second).filter((path) => !cachedPaths(storage).includes(path)), []);
      assert.deepEqual(engine.voiceInputPunctuationOffer(second), OFFER);
      // Picking the first again brings the model for both, and says so.
      missing.clear();
      const again = engine.voiceInputDownloadBytes(first);
      assert.equal(again, bytesOf(filePaths(first)) + MODEL_BYTES);
      const before = askedBytes();
      await engine.prepareVoiceInputPackage(first.id);
      assert.equal(askedBytes() - before, again);
    }
  }
});

/** Two tabs of one browser, both showing the picker. */
async function twoTabs(options: Parameters<typeof installWeb>[0]) {
  const [here, there] = [await loadEngine(), await loadEngine()];
  const { storage } = installWeb({ punctuated: BOTH, ...options });
  Object.assign(navigator, { locks: browserLocks });
  await here.loadVoiceInputCatalog(true);
  await there.loadVoiceInputCatalog(true);
  return { here, there, storage };
}

test("two tabs downloading both packages show together what they download, and shared files count once", async () => {
  withStorage(memoryStorage());
  for (const [first, second] of [[STREAMING, OFFLINE], [OFFLINE, STREAMING]]) {
    for (const outcome of ["arrives", "fails", "is stopped", "is stopped after its own files"]) {
      const [own, model, other] = [deferred<void>(), deferred<void>(), deferred<void>()];
      const missing = new Set<string>(outcome === "fails" ? [PUNCTUATION_PATH] : []);
      const { here, there, storage } = await twoTabs({
        missing,
        hold: { [filePaths(first)[0]]: own.promise, [PUNCTUATION_PATH]: model.promise, [filePaths(second)[0]]: other.promise },
      });
      const label = `${first.id} ${outcome}`;
      const all = bytesOf([...RUNTIME_PATHS, ...filePaths(second)]) + MODEL_BYTES;
      assert.equal(there.voiceInputDownloadBytes(second), all);
      let told = here.voiceInputDownloadBytes(first);
      const one = here.prepareVoiceInputPackage(first.id);
      // The other tab hears about it before anything has arrived.
      await waitFor(() => there.voiceInputDownloadBytes(second) !== all);
      assert.equal(there.voiceInputDownloadBytes(second), bytesOf(filePaths(second)), label);
      told += there.voiceInputDownloadBytes(second);
      const two = there.prepareVoiceInputPackage(second.id);
      await waitFor(() => fetched.some((url) => url.endsWith(filePaths(second)[0])));
      if (outcome === "is stopped") assert.equal(await remove(here, first), "stopped");
      own.resolve();
      if (outcome !== "is stopped") await waitFor(() => modelFetches() === 1);
      if (outcome === "is stopped after its own files") assert.equal(await remove(here, first), "stopped");
      model.resolve();
      await one;
      other.resolve();
      assert.deepEqual(await two, READY(second.id), label);
      assert.ok(askedBytes() <= told, label);
      if (outcome === "arrives") {
        assert.equal(askedBytes(), told);
        assert.deepEqual(packagePaths(storage), [...filePaths(first), ...filePaths(second), PUNCTUATION_PATH].sort());
        await waitFor(() => there.getVoiceInputPackageState("punctuation-xx")?.status === "ready");
        assert.equal(there.voiceInputPunctuationOffer(second), null);
        continue;
      }
      const left = outcome === "is stopped" ? [] : filePaths(first);
      assert.deepEqual(filePaths(first).filter((path) => cachedPaths(storage).includes(path)), left, label);
      // The second package works without punctuation until the user has seen what it takes.
      assert.equal(cachedPaths(storage).includes(PUNCTUATION_PATH), false, label);
      await waitFor(() => there.voiceInputPunctuationOffer(second) !== null);
      assert.deepEqual(there.voiceInputPunctuationOffer(second), OFFER, label);
      missing.clear();
      const before = askedBytes();
      assert.equal(await there.addVoiceInputPunctuation(second.languages[0], second), true);
      assert.equal(askedBytes() - before, OFFER.sizeBytes);
      assert.equal(there.voiceInputPunctuationOffer(second), null);
    }
  }
});

test("a pick that counted on another tab's runtime fails when it does not come, and its retry shows the runtime", async () => {
  withStorage(memoryStorage());
  for (const [first, second] of [[STREAMING, OFFLINE], [OFFLINE, STREAMING]]) {
    const runtime = deferred<void>();
    const missing = new Set([RUNTIME_PATHS[0]]);
    const { here, there } = await twoTabs({ missing, hold: { [RUNTIME_PATHS[0]]: runtime.promise } });
    const all = there.voiceInputDownloadBytes(second);
    const one = here.pickVoiceInputLanguage(first.languages[0], first);
    await waitFor(() => there.voiceInputDownloadBytes(second) !== all);
    const two = there.pickVoiceInputLanguage(second.languages[0], second);
    runtime.resolve();
    assert.deepEqual([await one, await two], [false, false]);
    await waitFor(() => there.voiceInputDownloadBytes(second) === all);
    assert.equal(there.voiceInputDownloadBytes(second), all);
    missing.clear();
    const before = askedBytes();
    assert.equal(await there.pickVoiceInputLanguage(second.languages[0], second), true);
    assert.equal(askedBytes() - before, all);
  }
});

test("two tabs that pick at the same moment still fetch the shared files once", async () => {
  withStorage(memoryStorage());
  const { here, there, storage } = await twoTabs({});
  const told = here.voiceInputDownloadBytes(STREAMING) + there.voiceInputDownloadBytes(OFFLINE);
  await Promise.all([here.prepareVoiceInputPackage(STREAMING.id), there.prepareVoiceInputPackage(OFFLINE.id)]);
  await waitFor(() => cachedPaths(storage).includes(PUNCTUATION_PATH));
  for (let i = 0; i < 4; i += 1) await settled();
  assert.equal(modelFetches(), 1);
  assert.equal(askedBytes(), told - bytesOf(RUNTIME_PATHS) - MODEL_BYTES);
});

test("a model download that fails or is cut off is not started again by a later visit, only by the user", async () => {
  withStorage(memoryStorage());
  for (const how of ["fails", "is cut off", "is cut off in the background"]) {
    const model = deferred<void>();
    const engine = await loadEngine();
    const storage = how.endsWith("background") ? await storedWeb(filePaths(STREAMING)) : new MemoryCacheStorage();
    installWeb({
      punctuated: BOTH, storage,
      ...(how === "fails" ? { missing: new Set([PUNCTUATION_PATH]) } : { hold: { [PUNCTUATION_PATH]: model.promise } }),
    });
    await engine.loadVoiceInputCatalog(true);
    if (how.endsWith("background")) {
      // From before there was punctuation: nobody has been asked, so one visit brings it.
      assert.equal(engine.voiceInputPunctuationOffer(STREAMING)?.askFirst, false);
      engine.prefetchVoiceInputRuntime();
    } else {
      const picked = engine.pickVoiceInputLanguage("en", STREAMING);
      if (how === "fails") {
        assert.equal(await picked, true);
        // At once, and also when trying again now fails too.
        assert.deepEqual(engine.voiceInputPunctuationOffer(STREAMING), OFFER);
        assert.equal(await engine.addVoiceInputPunctuation("en", STREAMING), false);
        assert.equal(engine.getVoiceInputPick()?.status, "failed");
        assert.deepEqual(engine.voiceInputPunctuationOffer(STREAMING), OFFER);
      }
    }
    if (how !== "fails") await waitFor(() => modelFetches() === 1);
    await settled();

    // The page is gone; these visits find what it left in the cache.
    for (let visits = 0; visits < 2; visits += 1) {
      const next = await loadEngine();
      installWeb({ punctuated: BOTH, storage });
      await visit(next);
      assert.equal(askedBytes(), 0, how);
      assert.deepEqual(next.voiceInputPunctuationOffer(STREAMING), OFFER, how);
      if (visits === 0) continue;
      assert.equal(await next.addVoiceInputPunctuation("en", STREAMING), true);
      assert.equal(askedBytes(), MODEL_BYTES);
      assert.deepEqual(packagePaths(storage), [...filePaths(STREAMING), PUNCTUATION_PATH].sort());
    }
    model.resolve();
    await settled();
  }
});

test("a package another tab has installed shows as installed here at once", async () => {
  withStorage(memoryStorage());
  for (const missing of [new Set<string>(), new Set([PUNCTUATION_PATH])]) {
    const { here, there } = await twoTabs({ missing });
    // Also when this tab's own try had failed.
    missing.add(filePaths(STREAMING)[0]);
    assert.equal(await there.pickVoiceInputLanguage("en", STREAMING), false);
    missing.delete(filePaths(STREAMING)[0]);
    const all = bytesOf(filePaths(STREAMING)) + MODEL_BYTES;
    await waitFor(() => here.voiceInputDownloadBytes(STREAMING) === all);
    assert.equal(here.voiceInputDownloadBytes(STREAMING), all);
    assert.equal(await here.pickVoiceInputLanguage("en", STREAMING), true);
    await waitFor(() => there.voiceInputPackageInstalled(STREAMING));
    assert.equal(there.voiceInputPackageInstalled(STREAMING), true);
    assert.equal(there.voiceInputPackageInstalled(OFFLINE), false);
    await waitFor(() => (there.voiceInputPunctuationOffer(STREAMING) !== null) === (missing.size > 0));
    assert.equal(there.voiceInputPunctuationOffer(STREAMING) !== null, missing.size > 0);
    const before = askedBytes();
    assert.equal(await there.pickVoiceInputLanguage("en", STREAMING), true);
    assert.equal(askedBytes(), before);
  }
});

test("a tab waiting for the model another tab fetches can still delete its package at once", async () => {
  withStorage(memoryStorage());
  const [here, there] = [await loadEngine(), await loadEngine()];
  const model = deferred<void>();
  const { storage } = installWeb({ punctuated: BOTH, hold: { [PUNCTUATION_PATH]: model.promise } });
  Object.assign(navigator, { locks: browserLocks });
  const one = here.prepareVoiceInputPackage(STREAMING.id);
  await waitFor(() => modelFetches() === 1);
  void there.prepareVoiceInputPackage(OFFLINE.id);
  await waitFor(() => filePaths(OFFLINE).every((path) => cachedPaths(storage).includes(path)));
  for (let i = 0; i < 4; i += 1) await settled();
  assert.equal(await remove(there, OFFLINE), "removed");
  model.resolve();
  assert.deepEqual(await one, READY(STREAMING.id));
  assert.deepEqual(packagePaths(storage), [...filePaths(STREAMING), PUNCTUATION_PATH].sort());
});

test("a download can be stopped at any point, and picking the package again starts over", async () => {
  for (const path of ["runtime/sherpa-onnx-asr.js", filePaths(STREAMING)[1], PUNCTUATION_PATH, null]) {
    withStorage(memoryStorage());
    const engine = await loadEngine();
    const gate = deferred<void>();
    const { storage } = installWeb({ punctuated: [STREAMING.id], hold: path ? { [path]: gate.promise } : {} });
    await engine.loadVoiceInputCatalog(true);
    const picked = engine.pickVoiceInputLanguage("en", STREAMING);
    // Without a held file the deletion comes before the download has even looked at the cache.
    if (path) await waitFor(() => fetched.includes(`${WEB_CDN_PREFIX}${path}`));
    assert.equal(engine.voiceInputPackageRemovable(STREAMING), true);
    assert.equal(await remove(engine, STREAMING), "stopped");
    assert.equal(await picked, false);
    assert.equal(engine.getVoiceInputPick(), null);
    assert.equal(engine.getSelectedVoiceInputPackage(), null);
    // Once all its own files are here the package stays and only the punctuation was stopped.
    const complete = path === PUNCTUATION_PATH;
    assert.equal(engine.getVoiceInputPackageState(STREAMING.id)?.status, complete ? "ready" : "absent");
    // The runtime goes on for others; nothing of the package follows it.
    gate.resolve();
    for (let i = 0; i < 4; i += 1) await settled();
    assert.deepEqual(filePaths(STREAMING).filter((file) => cachedPaths(storage).includes(file)), complete ? filePaths(STREAMING) : []);
    assert.equal(cachedPaths(storage).includes(PUNCTUATION_PATH), false);
    if (complete) assert.equal(await remove(engine, STREAMING), "removed");
    assert.deepEqual(packagePaths(storage), []);

    installWeb({ punctuated: [STREAMING.id], storage });
    assert.equal(await engine.pickVoiceInputLanguage("en", STREAMING), true);
    assert.deepEqual(packagePaths(storage), [...filePaths(STREAMING), PUNCTUATION_PATH].sort());
  }
});

test("a package picked while it is being deleted is downloaded once its files are gone", async () => {
  withStorage(memoryStorage());
  const storage = await storedWeb([...filePaths(STREAMING), PUNCTUATION_PATH]);
  const engine = await loadEngine();
  installWeb({ punctuated: [STREAMING.id], storage });
  await engine.loadVoiceInputCatalog(true);
  const removed = remove(engine, STREAMING);
  const prepared = engine.prepareVoiceInputPackage(STREAMING.id);
  assert.equal(await removed, "removed");
  assert.deepEqual(await prepared, READY(STREAMING.id));
  assert.equal(engine.getVoiceInputPackageState(STREAMING.id)?.status, "ready");
  assert.deepEqual(packagePaths(storage), [...filePaths(STREAMING), PUNCTUATION_PATH].sort());
});

test("a package deleted while the runtime is fetched in advance gets no punctuation model afterwards", async () => {
  withStorage(memoryStorage());
  for (const otherTab of [false, true]) {
    const storage = await storedWeb(filePaths(STREAMING));
    storage.caches.get(WEB_CACHE)!.entries.delete(webUrl("runtime/sherpa-onnx-asr.js"));
    const [engine, other] = [await loadEngine(), await loadEngine()];
    const gate = deferred<void>();
    installWeb({ punctuated: [STREAMING.id], storage, hold: { "runtime/sherpa-onnx-asr.js": gate.promise } });
    await other.loadVoiceInputCatalog(true);
    await engine.loadVoiceInputCatalog(true);
    engine.prefetchVoiceInputRuntime();
    await waitFor(() => fetched.length > 1);
    assert.equal(await remove(otherTab ? other : engine, STREAMING), "removed");
    gate.resolve();
    await waitFor(() => cachedPaths(storage).length === 3);
    for (let i = 0; i < 4; i += 1) await settled();
    assert.deepEqual(packageFetches(), []);
  }
});

/** Holds back only the next download of a file, so that another tab can finish the same one. */
function holdNext(path: string, gate: Promise<unknown>): { aborted: boolean } {
  const respond = globalThis.fetch;
  const held = { aborted: false };
  let next = true;
  (globalThis as { fetch?: unknown }).fetch = async (input: string, init?: RequestInit) => {
    if (next && input.endsWith(path)) {
      next = false;
      await new Promise((resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          held.aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        });
        void gate.then(resolve);
      });
    }
    return respond(input, init);
  };
  return held;
}

test("canceling a download confirmed too late touches neither the finished package nor a newer download", async () => {
  withStorage(memoryStorage());
  for (const since of ["finished", "canceled and picked again", "canceled, picked again and finished"]) {
    const engine = await loadEngine();
    const [first, second] = [deferred<void>(), deferred<void>()];
    const { storage } = installWeb({ punctuated: BOTH, hold: { [filePaths(STREAMING)[1]]: second.promise } });
    holdNext(filePaths(STREAMING)[0], first.promise);
    await engine.loadVoiceInputCatalog(true);
    let picked = engine.pickVoiceInputLanguage("en", STREAMING);
    await waitFor(() => engine.getVoiceInputPackageState(STREAMING.id)?.status === "downloading");
    // The question is asked now and answered below.
    const asked = engine.voiceInputRemoval(STREAMING)!;
    assert.equal(engine.voiceInputRemovalSuperseded(asked), false);
    if (since.startsWith("canceled")) {
      assert.equal(await remove(engine, STREAMING), "stopped");
      assert.equal(await picked, false);
      picked = engine.pickVoiceInputLanguage("en", STREAMING);
      await waitFor(() => fetched.some((url) => url.endsWith(filePaths(STREAMING)[1])));
    }
    first.resolve();
    if (since.endsWith("finished")) {
      second.resolve();
      assert.equal(await picked, true);
    }
    const before = askedBytes();
    assert.equal(engine.voiceInputRemovalSuperseded(asked), true, since);
    assert.equal(await engine.removeVoiceInputPackage(asked), "superseded", since);
    second.resolve();
    assert.equal(await picked, true, since);
    assert.deepEqual(packagePaths(storage), [...filePaths(STREAMING), PUNCTUATION_PATH].sort(), since);
    assert.equal(engine.getSelectedVoiceInputPackage(), STREAMING.id);
    if (since.endsWith("finished")) assert.equal(askedBytes(), before);
    // Asked about the finished package, it goes.
    assert.equal(await remove(engine, STREAMING), "removed");
    assert.deepEqual(packagePaths(storage), []);
  }
});

test("a question about an installed package does not cancel a download of it that began since", async () => {
  withStorage(memoryStorage());
  const engine = await loadEngine();
  const storage = await storedWeb([...filePaths(STREAMING), PUNCTUATION_PATH]);
  const gate = deferred<void>();
  installWeb({ punctuated: BOTH, storage, hold: { [filePaths(STREAMING)[0]]: gate.promise } });
  await engine.loadVoiceInputCatalog(true);
  const asked = engine.voiceInputRemoval(STREAMING)!;
  assert.equal(await remove(engine, STREAMING), "removed");
  const picked = engine.pickVoiceInputLanguage("en", STREAMING);
  await waitFor(() => packageFetches().length === 1);
  assert.equal(await engine.removeVoiceInputPackage(asked), "superseded");
  gate.resolve();
  assert.equal(await picked, true);
  assert.deepEqual(packagePaths(storage), [...filePaths(STREAMING), PUNCTUATION_PATH].sort());
});

test("stopping a download that only waits for punctuation keeps the package, which another tab may use, and stops the punctuation", async () => {
  for (const [pkg, inUse] of [[STREAMING, true], [OFFLINE, true], [STREAMING, false]] as const) {
    withStorage(memoryStorage());
    const gate = deferred<void>();
    const { here, there, storage } = await twoTabs({ hold: { [PUNCTUATION_PATH]: gate.promise } });
    const language = pkg.languages[0];
    const picked = here.pickVoiceInputLanguage(language, pkg);
    await waitFor(() => modelFetches() === 1);
    if (inUse) {
      await there.loadVoiceInputCatalog(true);
      assert.equal(await there.pickVoiceInputLanguage(language, pkg), true);
    }
    assert.equal(await remove(here, pkg), "stopped");
    assert.equal(await picked, false);
    assert.equal(here.getVoiceInputPick(), null);
    assert.equal(here.voiceInputPackageInstalled(pkg), true);
    const kept = filePaths(pkg).filter((path) => cachedPaths(storage).includes(path));
    assert.deepEqual(kept, filePaths(pkg), pkg.id);
    // The transfer is over, here and on later visits, until the user has seen its size.
    gate.resolve();
    for (let i = 0; i < 4; i += 1) await settled();
    assert.equal(cachedPaths(storage).includes(PUNCTUATION_PATH), false);
    const next = await loadEngine();
    installWeb({ punctuated: BOTH, storage });
    Object.assign(navigator, { locks: browserLocks });
    await visit(next);
    assert.equal(askedBytes(), 0);
    for (const tab of inUse ? [here, there, next] : [here, next]) {
      await waitFor(() => tab.voiceInputPunctuationOffer(pkg) !== null);
      assert.deepEqual(tab.voiceInputPunctuationOffer(pkg), OFFER);
    }
    assert.equal(await next.addVoiceInputPunctuation(language, pkg), true);
    assert.equal(askedBytes(), MODEL_BYTES);
    // Deleting it is an action of its own.
    if (inUse) assert.equal(there.getSelectedVoiceInputPackage(), pkg.id);
    await here.loadVoiceInputCatalog(true);
    assert.equal(await remove(here, pkg), "removed");
    assert.deepEqual(packagePaths(storage), []);
  }
});

test("stopping a download while its last file is being stored keeps the package and fetches no punctuation", async () => {
  withStorage(memoryStorage());
  const engine = await loadEngine();
  const { storage } = installWeb({ punctuated: BOTH });
  await engine.loadVoiceInputCatalog(true);
  const cache = storage.caches.get(WEB_CACHE)!;
  const put = cache.put.bind(cache);
  const [storing, stored] = [deferred<void>(), deferred<void>()];
  cache.put = async (url: string, response: Response) => {
    if (url === webUrl(filePaths(STREAMING).at(-1)!)) {
      storing.resolve();
      await stored.promise;
    }
    return put(url, response);
  };
  const picked = engine.pickVoiceInputLanguage("en", STREAMING);
  await storing.promise;
  const stopped = remove(engine, STREAMING);
  stored.resolve();
  assert.equal(await stopped, "stopped");
  assert.equal(await picked, false);
  for (let i = 0; i < 4; i += 1) await settled();
  assert.equal(modelFetches(), 0);
  assert.equal(engine.voiceInputPackageInstalled(STREAMING), true);
  assert.deepEqual(engine.voiceInputPunctuationOffer(STREAMING)?.sizeBytes, MODEL_BYTES);
});

test("stopping one download leaves the punctuation another one here counts on, fetched once", async () => {
  withStorage(memoryStorage());
  for (const [first, second] of [[STREAMING, OFFLINE], [OFFLINE, STREAMING]]) {
    const engine = await loadEngine();
    const [model, own] = [deferred<void>(), deferred<void>()];
    const { storage } = installWeb({
      punctuated: BOTH, hold: { [PUNCTUATION_PATH]: model.promise, [filePaths(second)[0]]: own.promise },
    });
    await engine.loadVoiceInputCatalog(true);
    const one = engine.prepareVoiceInputPackage(first.id);
    const two = engine.prepareVoiceInputPackage(second.id);
    await waitFor(() => modelFetches() === 1);
    assert.equal(await remove(engine, first), "stopped");
    await one;
    model.resolve();
    own.resolve();
    assert.deepEqual(await two, READY(second.id));
    await waitFor(() => cachedPaths(storage).includes(PUNCTUATION_PATH));
    assert.equal(modelFetches(), 1);
    assert.deepEqual(packagePaths(storage), [...filePaths(first), ...filePaths(second), PUNCTUATION_PATH].sort());
  }
});

test("stopping a download stops its punctuation although a finished package here lacks it too, which is offered it", async () => {
  withStorage(memoryStorage());
  const engine = await loadEngine();
  const storage = await storedWeb(filePaths(OFFLINE));
  const model = deferred<void>();
  installWeb({ punctuated: BOTH, storage, hold: { [PUNCTUATION_PATH]: model.promise } });
  await engine.loadVoiceInputCatalog(true);
  const picked = engine.pickVoiceInputLanguage("en", STREAMING);
  await waitFor(() => modelFetches() === 1);
  assert.equal(await remove(engine, STREAMING), "stopped");
  assert.equal(await picked, false);
  model.resolve();
  for (let i = 0; i < 4; i += 1) await settled();
  assert.equal(cachedPaths(storage).includes(PUNCTUATION_PATH), false);
  for (const pkg of [STREAMING, OFFLINE]) {
    assert.equal(engine.voiceInputPackageInstalled(pkg), true);
    assert.deepEqual(engine.voiceInputPunctuationOffer(pkg), OFFER);
  }
});

test("stopping a download works while another tab downloads the same package, which goes on", async () => {
  withStorage(memoryStorage());
  const { here, there, storage } = await twoTabs({});
  const [mine, theirs] = [deferred<void>(), deferred<void>()];
  const held = holdNext(filePaths(STREAMING)[0], mine.promise);
  const one = here.pickVoiceInputLanguage("en", STREAMING);
  await waitFor(() => here.getVoiceInputPackageState(STREAMING.id)?.status === "downloading" && fetched.some((url) => url.endsWith("runtime/sherpa-onnx-asr.js")));
  holdNext(filePaths(STREAMING)[1], theirs.promise);
  const two = there.pickVoiceInputLanguage("en", STREAMING);
  await waitFor(() => cachedPaths(storage).includes(filePaths(STREAMING)[0]));
  const asked = here.voiceInputRemoval(STREAMING)!;
  assert.equal(await here.removeVoiceInputPackage(asked), "stopped");
  assert.equal(await one, false);
  assert.equal(held.aborted, true);
  assert.equal(cachedPaths(storage).includes(filePaths(STREAMING)[0]), true, "the other tab counts on what is here");
  // That question has been answered.
  assert.equal(here.voiceInputRemovalSuperseded(asked), true);
  theirs.resolve();
  assert.equal(await two, true);
  await waitFor(() => here.voiceInputPackageInstalled(STREAMING));
  assert.equal(await here.removeVoiceInputPackage(asked), "superseded");
  assert.deepEqual(filePaths(STREAMING).filter((path) => !cachedPaths(storage).includes(path)), []);
});

test("a question about an installed package lapses once another tab has deleted it", async () => {
  withStorage(memoryStorage());
  const { here, there, storage } = await twoTabs({ storage: await storedWeb([...filePaths(STREAMING), PUNCTUATION_PATH]) });
  const asked = here.voiceInputRemoval(STREAMING)!;
  assert.equal(here.voiceInputRemovalSuperseded(asked), false);
  let lapsed = false;
  here.subscribeVoiceInputPackageStates(() => { lapsed ||= here.voiceInputRemovalSuperseded(asked); });
  assert.equal(await remove(there, STREAMING), "removed");
  await waitFor(() => lapsed);
  assert.equal(lapsed, true, "whoever shows the question hears about it");
  assert.equal(await here.removeVoiceInputPackage(asked), "superseded");
  assert.deepEqual(packagePaths(storage), []);
});

test("canceling a download stops it and keeps the same package when another tab has finished it", async () => {
  for (const at of [filePaths(STREAMING)[1], PUNCTUATION_PATH]) {
    const disk = memoryStorage();
    withStorage(disk);
    const { here, there, storage } = await twoTabs({});
    const gate = deferred<void>();
    const held = holdNext(at, gate.promise);
    const one = here.pickVoiceInputLanguage("en", STREAMING);
    await waitFor(() => fetched.length > 0 && here.getVoiceInputPackageState(STREAMING.id)?.status === "downloading");
    await waitFor(() => cachedPaths(storage).includes(filePaths(STREAMING)[0]));
    // Everything this tab fetches itself is there, or not yet; the other tab finishes the package.
    if (at === PUNCTUATION_PATH) await waitFor(() => filePaths(STREAMING).every((path) => cachedPaths(storage).includes(path)));
    assert.equal(await there.pickVoiceInputLanguage("en", STREAMING), true, at);
    await settled();
    assert.notEqual(here.getVoiceInputPick(), null, "this tab is still downloading");
    assert.equal(await remove(here, STREAMING), "stopped", at);
    assert.equal(await one, false);
    if (at !== PUNCTUATION_PATH) assert.equal(held.aborted, true);
    assert.deepEqual(filePaths(STREAMING).filter((path) => !cachedPaths(storage).includes(path)), [], at);
    assert.equal(here.voiceInputPackageInstalled(STREAMING), true);
    assert.equal(there.getSelectedVoiceInputPackage(), STREAMING.id);
    gate.resolve();
    await settled();
    assert.equal(await remove(here, STREAMING), "removed");
  }
});

test("deleting what a failed download left keeps the package when another tab has finished it, heard of or not", async () => {
  withStorage(memoryStorage());
  for (const heard of [false, true]) {
    const missing = new Set([filePaths(STREAMING)[1]]);
    const { here, there, storage } = await twoTabs({ missing });
    assert.equal(await here.pickVoiceInputLanguage("en", STREAMING), false);
    const asked = here.voiceInputRemoval(STREAMING)!;
    missing.clear();
    if (heard) {
      assert.equal(await there.pickVoiceInputLanguage("en", STREAMING), true);
      await waitFor(() => here.voiceInputRemovalSuperseded(asked));
    } else {
      // Only the cache tells.
      const cache = storage.caches.get(WEB_CACHE)!;
      for (const path of filePaths(STREAMING)) cache.entries.set(webUrl(path), installedFile(path)!);
      assert.equal(here.voiceInputRemovalSuperseded(asked), false);
    }
    assert.equal(await here.removeVoiceInputPackage(asked), "superseded");
    assert.deepEqual(filePaths(STREAMING).filter((path) => !cachedPaths(storage).includes(path)), []);
    assert.equal(here.voiceInputPackageInstalled(STREAMING), true);
  }
});

test("canceling one package while another tab finishes the other stops it and shares one punctuation model", async () => {
  withStorage(memoryStorage());
  for (const [first, second] of [[STREAMING, OFFLINE], [OFFLINE, STREAMING]]) {
    const gate = deferred<void>();
    const { here, there, storage } = await twoTabs({ hold: { [filePaths(first)[0]]: gate.promise } });
    const one = here.pickVoiceInputLanguage(first.languages[0], first);
    await waitFor(() => there.voiceInputDownloadBytes(second) === bytesOf(filePaths(second)));
    assert.equal(await there.pickVoiceInputLanguage(second.languages[0], second), true);
    await waitFor(() => here.voiceInputPackageInstalled(second));
    assert.equal(await remove(here, first), "stopped");
    assert.equal(await one, false);
    gate.resolve();
    for (let i = 0; i < 4; i += 1) await settled();
    assert.deepEqual(filePaths(second).filter((path) => !cachedPaths(storage).includes(path)), []);
    assert.deepEqual(filePaths(first).filter((path) => cachedPaths(storage).includes(path)), []);
    assert.equal(modelFetches(), 0);
    await waitFor(() => there.voiceInputPunctuationOffer(second) !== null);
    assert.equal(await there.addVoiceInputPunctuation(second.languages[0], second), true);
    assert.equal(modelFetches(), 1);
  }
});

test("a package is not deleted while it is recording or transcribing, and another one can be", async () => {
  withStorage(memoryStorage({ [SELECTED_KEY]: STREAMING.id }));
  const storage = await storedWeb([...filePaths(STREAMING), ...filePaths(OFFLINE)]);
  workers = [];
  const engine = await loadEngine();
  installWeb({ storage });
  (globalThis as { window?: unknown }).window = { setTimeout, clearTimeout };
  const microphone = deferred<ReturnType<typeof fakeStream>>();
  (navigator.mediaDevices as { getUserMedia: unknown }).getUserMedia = () => microphone.promise;
  await engine.loadVoiceInputCatalog(true);

  const starting = engine.startVoiceInput(() => assert.fail("the recording failed"), () => {});
  await settled();
  assert.equal(await remove(engine, STREAMING), "in-use");
  microphone.resolve(fakeStream());
  const session = await starting;
  assert.equal(await remove(engine, STREAMING), "in-use");
  assert.equal(await remove(engine, OFFLINE), "removed");

  const text = session.finish();
  worklets[0].deliver({ end: true });
  await settled();
  assert.equal(await remove(engine, STREAMING), "in-use");
  assert.deepEqual(packagePaths(storage), filePaths(STREAMING).sort());
  const id = (workers[0].posted.at(-1) as { session: string }).session;
  workers[0].emit({ type: "transcript", session: id, text: "hello" });
  assert.equal(await text, "hello");
  assert.equal(await remove(engine, STREAMING), "removed");
  assert.deepEqual(packagePaths(storage), []);
});

test("a deletion that fails says so, keeps an intact package selected and can be tried again", async () => {
  const disk = memoryStorage({ [SELECTED_KEY]: STREAMING.id });
  withStorage(disk);
  const storage = await storedWeb([...filePaths(STREAMING), PUNCTUATION_PATH]);
  const engine = await loadEngine();
  installWeb({ punctuated: [STREAMING.id], storage });
  await engine.loadVoiceInputCatalog(true);
  const cache = storage.caches.get(WEB_CACHE)!;
  let allowed = 0;
  cache.delete = async (url) => {
    if (allowed-- <= 0) throw new Error("the disk said no");
    return cache.entries.delete(url);
  };
  assert.equal(await remove(engine, STREAMING), "failed");
  assert.equal(engine.getSelectedVoiceInputPackage(), STREAMING.id);
  assert.equal(disk.map.get(SELECTED_KEY), STREAMING.id);
  assert.equal(engine.voiceInputPackageInstalled(STREAMING), true);

  allowed = 1;
  assert.equal(await remove(engine, STREAMING), "failed");
  assert.equal(engine.getSelectedVoiceInputPackage(), null);
  assert.equal(engine.voiceInputPackageInstalled(STREAMING), false);
  assert.equal(engine.voiceInputPackageRemovable(STREAMING), true);
  assert.equal(cachedPaths(storage).includes(PUNCTUATION_PATH), true);

  allowed = Infinity;
  assert.equal(await remove(engine, STREAMING), "removed");
  assert.deepEqual(packagePaths(storage), []);
});

test("a deletion leaves alone what another tab is downloading", async () => {
  withStorage(memoryStorage());
  const storage = await storedWeb([...filePaths(STREAMING), PUNCTUATION_PATH]);
  const here = await loadEngine();
  const there = await loadEngine();
  const gate = deferred<void>();
  installWeb({ punctuated: BOTH, storage, hold: { [filePaths(OFFLINE)[0]]: gate.promise } });
  Object.assign(navigator, { locks: browserLocks });
  await here.loadVoiceInputCatalog(true);
  const elsewhere = there.prepareVoiceInputPackage(OFFLINE.id);
  await waitFor(() => packageFetches().length > 0);

  assert.equal(await remove(here, OFFLINE), "failed");
  assert.equal(await remove(here, STREAMING), "removed");
  assert.deepEqual(packagePaths(storage), [PUNCTUATION_PATH]);
  gate.resolve();
  assert.deepEqual(await elsewhere, READY(OFFLINE.id));

  // Both tabs are done with it now.
  await here.loadVoiceInputCatalog(true);
  assert.equal(await remove(here, OFFLINE), "removed");
  assert.deepEqual(packagePaths(storage), []);
});

/** Counts the microphones opened from here on. */
function microphones(): () => number {
  let opened = 0;
  (navigator.mediaDevices as { getUserMedia: unknown }).getUserMedia = async () => {
    opened += 1;
    return fakeStream();
  };
  return () => opened;
}

test("another tab cannot delete a package while this one loads it, and what was said meanwhile is heard", async () => {
  withStorage(memoryStorage({ [SELECTED_KEY]: STREAMING.id }));
  const storage = await storedWeb([...filePaths(STREAMING), PUNCTUATION_PATH]);
  const [here, there] = [await loadEngine(), await loadEngine()];
  installWeb({ punctuated: [STREAMING.id], storage });
  Object.assign(navigator, { locks: browserLocks });
  workers = [];
  await there.loadVoiceInputCatalog(true);
  const cache = storage.caches.get(WEB_CACHE)!;
  const read = deferred<void>();
  const match = cache.match.bind(cache);
  cache.match = async (url: string) => {
    if (url.includes("/packages/")) await read.promise;
    return match(url);
  };

  const session = await here.startVoiceInput(() => assert.fail("the recording failed"), () => {});
  worklets.at(-1)!.deliver({ samples: new Float32Array([0.5]) });
  assert.equal(await remove(there, STREAMING), "failed");
  assert.equal(there.getSelectedVoiceInputPackage(), STREAMING.id);
  assert.deepEqual(packagePaths(storage), [...filePaths(STREAMING), PUNCTUATION_PATH].sort());
  read.resolve();
  await waitFor(() => workers.length === 1);
  assert.deepEqual((workers[0].posted as { type: string }[]).map(({ type }) => type), ["load", "audio"]);

  // The model is in memory now; the files may go and the recording goes on.
  assert.equal(await remove(there, STREAMING), "removed");
  assert.deepEqual(packagePaths(storage), []);
  assert.equal((workers[0] as unknown as WorkerStub).terminated, false);
  session.cancel();
});

test("a package another tab deleted, or is deleting, fails the start before the microphone opens", async () => {
  for (const underWay of [false, true]) {
    withStorage(memoryStorage({ [SELECTED_KEY]: STREAMING.id }));
    const storage = await storedWeb(filePaths(STREAMING));
    const [here, there] = [await loadEngine(), await loadEngine()];
    installWeb({ storage });
    Object.assign(navigator, { locks: browserLocks });
    const opened = microphones();
    await here.loadVoiceInputCatalog(true);
    await there.loadVoiceInputCatalog(true);
    assert.equal(here.getSelectedVoiceInputPackage(), STREAMING.id);
    const cache = storage.caches.get(WEB_CACHE)!;
    const gate = deferred<void>();
    let deleting = false;
    cache.delete = async (url: string) => {
      deleting = true;
      if (underWay) await gate.promise;
      return cache.entries.delete(url);
    };
    const removed = remove(there, STREAMING);
    if (underWay) await waitFor(() => deleting);
    else await removed;

    const start = here.startVoiceInput(() => {}, () => {});
    const failed = assert.rejects(start, { reason: "recognizer-unavailable" });
    await settled();
    if (underWay) {
      // Giving up does not wait for the other tab.
      const stop = new AbortController();
      const abandoned = assert.rejects(here.startVoiceInput(() => {}, () => {}, stop.signal));
      stop.abort();
      await abandoned;
    }
    gate.resolve();
    await failed;
    assert.equal(await removed, "removed");
    assert.equal(opened(), 0);
    assert.deepEqual(packageFetches(), []);
  }
});

test("a package this tab is loading in advance can be deleted, whatever the load still waits for", async () => {
  for (const afterReads of [false, true]) {
    withStorage(memoryStorage({ [SELECTED_KEY]: STREAMING.id }));
    const storage = await storedWeb(filePaths(STREAMING));
    const engine = await loadEngine();
    installWeb({ storage });
    Object.assign(navigator, { locks: browserLocks });
    workers = [];
    // The worker's script never arrives.
    const respond = globalThis.fetch;
    (globalThis as { fetch?: unknown }).fetch = (input: string, init?: RequestInit) =>
      input.endsWith("recognizer.js") ? new Promise(() => {}) : respond(input, init);
    await engine.loadVoiceInputCatalog(true);
    const cache = storage.caches.get(WEB_CACHE)!;
    const match = cache.match.bind(cache);
    let last = "";
    cache.match = (url: string) => match((last = url));
    engine.loadVoiceInputModel();
    if (afterReads) await waitFor(() => last === webUrl(filePaths(STREAMING).at(-1)!));
    assert.equal(await remove(engine, STREAMING), "removed");
    assert.deepEqual(packagePaths(storage), []);
    assert.equal(workers.length, 0);
  }
});

test("a punctuation model another tab was fetching in the background goes when its last package is gone", async () => {
  withStorage(memoryStorage());
  const storage = await storedWeb(filePaths(STREAMING));
  const [here, there] = [await loadEngine(), await loadEngine()];
  const gate = deferred<void>();
  installWeb({ punctuated: BOTH, storage, hold: { [PUNCTUATION_PATH]: gate.promise } });
  Object.assign(navigator, { locks: browserLocks });
  await here.loadVoiceInputCatalog(true);
  there.prefetchVoiceInputRuntime();
  await waitFor(() => packageFetches().length === 1);
  assert.equal(await remove(here, STREAMING), "removed");
  const cache = storage.caches.get(WEB_CACHE)!;
  let stored = false;
  const put = cache.put.bind(cache);
  cache.put = async (url: string, response: Response) => {
    await put(url, response);
    stored = true;
  };
  gate.resolve();
  await waitFor(() => stored && packagePaths(storage).length === 0);
  assert.equal(stored, true);
  assert.deepEqual(packagePaths(storage), []);
});

test("giving up a package keeps the choice another tab has saved since", async () => {
  const disk = memoryStorage({ [SELECTED_KEY]: STREAMING.id });
  withStorage(disk);
  const storage = await storedWeb([...filePaths(STREAMING), ...filePaths(OFFLINE)]);
  const newer = async () => {
    const engine = await loadEngine();
    installWeb({ storage });
    await engine.loadVoiceInputCatalog(true);
    assert.equal(engine.getSelectedVoiceInputPackage(), STREAMING.id);
    const other = await loadEngine();
    other.selectVoiceInputPackage(OFFLINE.id, "ja");
    return { engine, saved: new Map(disk.map) };
  };
  const again = () => {
    disk.map.clear();
    disk.map.set(SELECTED_KEY, STREAMING.id);
  };

  // The microphone found the package gone and asks for a language.
  const cleared = await newer();
  cleared.engine.selectVoiceInputPackage(null);
  assert.equal(cleared.engine.getSelectedVoiceInputPackage(), null);
  assert.deepEqual(disk.map, cleared.saved);

  again();
  const refused = await newer();
  const cache = storage.caches.get(WEB_CACHE)!;
  cache.delete = () => Promise.reject(new Error("the disk said no"));
  assert.equal(await remove(refused.engine, STREAMING), "failed");
  Reflect.deleteProperty(cache, "delete");
  assert.deepEqual(disk.map, refused.saved);

  again();
  const deleted = await newer();
  assert.equal(await remove(deleted.engine, STREAMING), "removed");
  assert.deepEqual(deleted.engine.getVoiceInputSelection(), { packageId: OFFLINE.id, language: "ja" });
  assert.deepEqual(disk.map, deleted.saved);
});

test("older desktop shells keep their packages without offering deletion", async () => {
  withStorage(memoryStorage({ [SELECTED_KEY]: STREAMING.id }));
  installBrowser();
  const engine = await loadEngine();
  const shell = shellBridge({ catalog: [STREAMING] });
  installShell(shell.bridge);
  await engine.loadVoiceInputCatalog(true);
  assert.equal(engine.voiceInputPackageRemovable(STREAMING), false);
  assert.equal(engine.voiceInputDownloadBytes(OFFLINE), OFFLINE.sizeBytes);
  assert.equal(engine.voiceInputRemoval(STREAMING), null);
  assert.equal(engine.getSelectedVoiceInputPackage(), STREAMING.id);
});

test("the desktop deletes the selected pack by ID and only downloads it again on demand", async () => {
  withStorage(memoryStorage({ [SELECTED_KEY]: STREAMING.id }));
  installBrowser();
  const engine = await loadEngine();
  const shell = shellBridge({ catalog: [STREAMING, OFFLINE] });
  const removed: string[] = [];
  installShell({
    ...shell.bridge,
    removePackage: async (id: string) => {
      removed.push(id);
      return { code: "OK", data: ABSENT(id) };
    },
  });
  await engine.loadVoiceInputCatalog(true);
  assert.equal(engine.voiceInputPackageRemovable(STREAMING), true);
  assert.equal(engine.voiceInputPackageRemovable(OFFLINE), false);
  const result = remove(engine, STREAMING);
  assert.deepEqual(removed, [STREAMING.id], "IPC starts inside the confirmation click");
  assert.equal(await result, "removed");
  assert.equal(engine.getSelectedVoiceInputPackage(), null);
  assert.equal(engine.voiceInputPackageInstalled(STREAMING), false);
  assert.equal(engine.voiceInputPackageRemovable(STREAMING), false);
  assert.equal(engine.voiceInputRemoval(STREAMING), null);
  assert.deepEqual(shell.calls.prepare, []);
  assert.equal(await engine.pickVoiceInputLanguage("en", STREAMING), true);
  assert.deepEqual(shell.calls.prepare, [STREAMING.id]);
  assert.equal(engine.voiceInputPackageRemovable(STREAMING), true);
});

test("desktop removal restores an intact selection on failure and ignores an outdated confirmation", async () => {
  withStorage(memoryStorage({ [SELECTED_KEY]: STREAMING.id }));
  installBrowser();
  const engine = await loadEngine();
  const shell = shellBridge({ catalog: [STREAMING] });
  let attempts = 0;
  installShell({
    ...shell.bridge,
    removePackage: async (id: string) => {
      attempts++;
      return { code: "UNAVAILABLE", data: READY(id) };
    },
  });
  await engine.loadVoiceInputCatalog(true);
  assert.equal(await remove(engine, STREAMING), "failed");
  assert.equal(engine.getSelectedVoiceInputPackage(), STREAMING.id);
  const question = engine.voiceInputRemoval(STREAMING)!;
  shell.emit({ packageId: STREAMING.id, status: "downloading", progress: 0 });
  assert.equal(engine.voiceInputPackageRemovable(STREAMING), false);
  assert.equal(await engine.removeVoiceInputPackage(question), "superseded");
  assert.equal(attempts, 1);
});

test("a partial desktop removal keeps the confirmation available for retry without selecting a broken pack", async () => {
  withStorage(memoryStorage({ [SELECTED_KEY]: STREAMING.id }));
  installBrowser();
  const engine = await loadEngine();
  const shell = shellBridge({ catalog: [STREAMING] });
  let attempts = 0;
  installShell({
    ...shell.bridge,
    removePackage: async (packageId: string) => {
      if (++attempts === 1) {
        const data = { packageId, status: "failed" as const, progress: 0 };
        shell.emit(data);
        return { code: "UNAVAILABLE", data };
      }
      return { code: "OK", data: ABSENT(packageId) };
    },
  });
  await engine.loadVoiceInputCatalog(true);
  const question = engine.voiceInputRemoval(STREAMING)!;
  assert.equal(await engine.removeVoiceInputPackage(question), "failed");
  assert.equal(engine.getSelectedVoiceInputPackage(), null);
  assert.equal(engine.voiceInputPackageInstalled(STREAMING), false);
  assert.equal(engine.voiceInputRemovalSuperseded(question), false);
  assert.equal(await engine.removeVoiceInputPackage(question), "removed");
});
