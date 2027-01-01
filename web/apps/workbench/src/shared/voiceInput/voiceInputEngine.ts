/**
 * Voice input turns speech into draft text on the user's own device: the page captures the
 * microphone and a worker runs the recognizer, so audio never leaves the browser. The recognizer
 * runtime and the language packages come from one of two bridges. In the desktop shell the shell
 * downloads a package only after the user picks it and hands the installed files to the page
 * from disk. On a plain Web page `voiceInputBrowserBridge.ts` fetches the runtime in the
 * background and a package only when the user picks it, and keeps the verified files in the
 * browser's Cache Storage.
 *
 * Nothing the shell installed is loaded by URL. The worker is a blob built from the runtime's
 * two scripts and `recognizer.js`, and it receives the WebAssembly module and the model as
 * bytes, all inside the workbench's existing CSP (`worker-src blob:`, `'wasm-unsafe-eval'`).
 * The shell used to answer those URLs on the workbench's own scheme, which meant taking over
 * every request the page made; the ones it passed on lost `Origin`, and the server refused
 * every write.
 */

import { shouldSkipBackgroundPreload } from "../backgroundPreloadPolicy";
import {
  addCaptureWorklet,
  CAPTURE_PROCESSOR,
  MICROPHONE_CONSTRAINTS,
  microphoneFailure,
  releaseCapture,
} from "./microphone";
import { createBrowserVoiceInputBridge, type BrowserVoiceInputBridge } from "./voiceInputBrowserBridge";
import { browserCanStoreVoiceInput, desktopVoiceInputBridge } from "./voiceInputSupport";

const ASSET_BASE = `${import.meta.env.BASE_URL}voice-input/`;
/** The sherpa-onnx scripts the worker runs before `recognizer.js`, in order. */
const RUNTIME_SCRIPTS = ["sherpa-onnx-wasm-web.js", "sherpa-onnx-asr.js"];
const RUNTIME_WASM = "sherpa-onnx-wasm-web.wasm";
/** The language package the user picked; the shell keeps the files across launches. */
const SELECTED_PACKAGE_KEY = "dokod.voiceInput.package";
const SELECTED_LANGUAGE_KEY = "dokod.voiceInput.language";

/** Streaming models answer while the user speaks; offline models answer once the utterance ends. */
export type VoiceInputKind = "streaming" | "offline";

export interface VoiceInputPackageFileInfo {
  readonly role: string;
  readonly name: string;
  readonly sizeBytes: number;
}

/** One language package as the shell lists it, with whether its files are already installed. */
export interface VoiceInputPackageInfo {
  readonly id: string;
  readonly kind: VoiceInputKind;
  readonly modelType: string;
  readonly languages: readonly string[];
  readonly sizeBytes: number;
  readonly installed: boolean;
  readonly files: readonly VoiceInputPackageFileInfo[];
  /** Path of the punctuation model for a package that recognizes no punctuation itself. */
  readonly punctuation?: string;
}

export type VoiceInputShellStatus = "unavailable" | "absent" | "downloading" | "ready" | "failed";

export interface VoiceInputShellState {
  readonly packageId: string | null;
  readonly status: VoiceInputShellStatus;
  /** Share of the package (and the runtime it needs) already on disk, 0 to 1. */
  readonly progress: number;
}

export interface VoiceInputShellReply<T = undefined> {
  readonly code: string;
  readonly data?: T;
  readonly errmsg?: string;
}

/** One slice of an installed file, with the whole file's size. */
export interface VoiceInputFileSlice {
  readonly size: number;
  readonly bytes: Uint8Array;
}

/** The punctuation model an installed package is still without, and what adding it downloads. */
export interface VoiceInputPunctuationOffer {
  readonly id: string;
  readonly sizeBytes: number;
  /** A size on show left the model out, or a download of it has begun before: only the user starts it. */
  readonly askFirst: boolean;
}

/**
 * One question to the user whether to delete a package, bound to what was there when it was asked:
 * that download, or the installed package. Its answer never reaches a package finished or a
 * download begun since.
 */
export interface VoiceInputRemoval {
  readonly packageId: string;
  /** Whether all of it was there; otherwise it was a download, or what one had left. */
  readonly installed: boolean;
  /** The download then under way, by identity; the question is then whether to stop it. */
  readonly download: object | null;
}

/** Where the runtime and language packages live: the desktop shell's disk or the browser's cache. */
export interface VoiceInputBridge {
  catalog(): Promise<VoiceInputShellReply<VoiceInputPackageInfo[]>>;
  state(packageId?: string): Promise<VoiceInputShellReply<VoiceInputShellState>>;
  prepare(packageId: string): Promise<VoiceInputShellReply<VoiceInputShellState>>;
  /** Reads an installed file (`runtime/<name>` or `packages/<id>/<name>`) from `offset`. */
  read(path: string, offset: number): Promise<VoiceInputShellReply<VoiceInputFileSlice>>;
  requestMicrophone(): Promise<VoiceInputShellReply<{ granted: boolean }>>;
  onState(listener: (state: VoiceInputShellState) => void): () => void;
  /** What a question asked now would delete; null before `catalog`. */
  removal?(packageId: string): VoiceInputRemoval | null;
  /** Whether what the question was about has been finished, replaced or deleted since. */
  superseded?(removal: VoiceInputRemoval): boolean;
  /** Deletes the package or stops its download; answers `ABORTED` when it was superseded. */
  remove?(removal: VoiceInputRemoval): Promise<VoiceInputShellReply<VoiceInputShellState>>;
  /**
   * Keeps an installed package from being deleted, in any tab, until the answered function is
   * called; null when it is not installed. A bridge without it installs what a load asks for.
   */
  hold?(packageId: string): Promise<(() => void) | null>;
  /** Whether there is anything of a package to delete, parts of a download included. */
  stored?(packageId: string): boolean;
  /** What picking a package downloads now, without the files already here; undefined before `catalog`. */
  downloadBytes?(packageId: string): number | undefined;
  /** The punctuation an installed package could get now; null when it has it, needs none or it is on its way. */
  punctuationOffer?(packageId: string): VoiceInputPunctuationOffer | null;
  /** Downloads that punctuation, from the user's click only, and answers with the model's state. */
  addPunctuation?(packageId: string): Promise<VoiceInputShellReply<VoiceInputShellState>>;
}

let browserBridge: BrowserVoiceInputBridge | null = null;

/** The browser's bridge, for a plain Web page; in the desktop shell the shell's own is used instead. */
function browserVoiceInputBridge(): BrowserVoiceInputBridge | null {
  if (browserBridge) return browserBridge;
  if (!browserCanStoreVoiceInput()) return null;
  browserBridge = createBrowserVoiceInputBridge(ASSET_BASE);
  return browserBridge;
}

/** The shell's bridge when running inside it, otherwise the browser's cache-backed one. */
function voiceInputBridge(): VoiceInputBridge | null {
  const desktop = desktopVoiceInputBridge();
  if (!desktop) return browserVoiceInputBridge();
  const { removePackage } = desktop;
  if (!removePackage) return desktop;

  // Desktop keeps only complete installs. The catalog and state events already track those.
  const stored = (id: string) => packageStates.get(id)?.status === "ready";
  return {
    ...desktop,
    stored,
    removal: (packageId) => stored(packageId) ? { packageId, installed: true, download: null } : null,
    superseded: ({ packageId }) => {
      // A partial deletion reports failed. Keep the original question open for a retry.
      const status = packageStates.get(packageId)?.status;
      return status !== "ready" && status !== "failed";
    },
    async remove({ packageId }) {
      const before = packageStates.get(packageId);
      const reply = await removePackage(packageId);
      // A newer state event (including a fresh download) takes precedence over the reply.
      if (reply.data && packageStates.get(packageId) === before) recordPackageState(reply.data);
      return reply;
    },
  };
}

/**
 * Asks for the microphone: the desktop shell for the operating system's permission, a Web page
 * always (the browser asks the user itself when the page opens the microphone).
 */
async function requestMicrophonePermission(): Promise<boolean> {
  const bridge = voiceInputBridge();
  if (!bridge) return false;
  try {
    const result = await bridge.requestMicrophone();
    return result.code === "OK" && result.data?.granted === true;
  } catch {
    return false;
  }
}

export type VoiceInputFailure =
  | "microphone-denied"
  | "microphone-missing"
  | "microphone-failed"
  | "recognizer-unavailable";

export class VoiceInputError extends Error {
  constructor(readonly reason: VoiceInputFailure) {
    super(reason);
    this.name = "VoiceInputError";
  }
}

/** How far the selected package is from being loaded into the recognizer. */
export interface VoiceInputModelLoad {
  readonly state: "idle" | "loading" | "ready";
  /** Downloaded share of the package while the shell fetches it, 0 to 1. */
  readonly progress: number;
}

export interface VoiceInputSession {
  /** Whether the model answers while the user speaks or once the utterance ends. */
  readonly kind: VoiceInputKind;
  /** Loudness of the audio just heard, from 0 (silence) to 1. */
  level(): number;
  /** Stops listening and resolves with what was said. */
  finish(): Promise<string>;
  /** Stops listening and drops what was heard. */
  cancel(): void;
}

type RecognizerMessage =
  | { type: "ready" }
  | { type: "load-failed" }
  | { type: "partial"; session: string; text: string }
  | { type: "transcript"; session: string; text: string }
  | { type: "failed"; session: string };

interface ActiveSession {
  readonly id: string;
  /** Called when the recognizer can no longer serve this session. */
  readonly onFailure: (error: VoiceInputError) => void;
  /** Called with what has been heard so far while the user is still talking. */
  readonly onPartial: (text: string) => void;
  transcript?: { resolve(text: string): void; reject(error: VoiceInputError): void };
}

let recognizer: Worker | null = null;
/** Which package the worker was created for; a different package needs a fresh worker. */
let recognizerPackageId: string | null = null;
let activePackage: VoiceInputPackageInfo | null = null;
/** The punctuation model the worker was loaded without, because it was not there yet. */
let recognizerLacks: string | null = null;
let modelLoad: VoiceInputModelLoad = { state: "idle", progress: 0 };
const modelLoadListeners = new Set<() => void>();
let active: ActiveSession | null = null;
/** Starts still opening the microphone; the session they lead to is not `active` yet. */
let opening = 0;
/** Set once the worker has been handed the selected package's files. */
let shellModelReady = false;
/** Which package a start is currently preparing, so late replies for another one are dropped. */
let loadingPackageId: string | null = null;
let pendingLoad: string | null = null;
/** Settles once the current load can no longer lose its files to a deletion, or has found them gone. */
let filesHeld: Promise<unknown> = Promise.resolve();
/** Bumped when loading the recognizer fails, so a start still opening the microphone notices. */
let modelLoadFailures = 0;
/** Worker messages held back while the shell is still installing or handing over the package. */
const heldWorkerMessages: Array<{ message: unknown; transfer?: Transferable[] }> = [];

interface VoiceInputSelection {
  readonly packageId: string;
  readonly language: string | null;
}

let selection: VoiceInputSelection | null | undefined;
let catalog: VoiceInputPackageInfo[] | null = null;
let catalogRequest: Promise<VoiceInputPackageInfo[]> | null = null;
let shellEvents: (() => void) | null = null;
const packageStates = new Map<string, VoiceInputShellState>();
const packageStateListeners = new Set<() => void>();
const selectionListeners = new Set<() => void>();

function notifyPackageStates(): void {
  for (const listener of packageStateListeners) listener();
}

function setModelLoad(next: VoiceInputModelLoad) {
  modelLoad = next;
  for (const listener of modelLoadListeners) listener();
}

function failActive() {
  const session = active;
  active = null;
  if (!session) return;
  const error = new VoiceInputError("recognizer-unavailable");
  if (session.transcript) session.transcript.reject(error);
  else session.onFailure(error);
}

function failModelLoad() {
  modelLoadFailures += 1;
  heldWorkerMessages.length = 0;
  shellModelReady = false;
  loadingPackageId = null;
  pendingLoad = null;
  setModelLoad({ state: "idle", progress: 0 });
  failActive();
}

function endRecognizer() {
  recognizer?.terminate();
  recognizer = null;
  recognizerPackageId = null;
  recognizerLacks = null;
  activePackage = null;
}

function dropRecognizer() {
  endRecognizer();
  failModelLoad();
}

/** Whether the idle recognizer could write punctuation now if it were loaded again. */
function punctuationArrived(): boolean {
  return (
    recognizerLacks !== null && modelLoad.state === "ready" && !active && packageStates.get(recognizerLacks)?.status === "ready"
  );
}

/**
 * Hands a message to the recognizer worker. Until the shell has installed the package and the
 * page has read it, there is no worker to take it, so what the microphone hears waits here and
 * follows the worker's load.
 */
function postToRecognizer(message: unknown, transfer?: Transferable[]): boolean {
  if (!shellModelReady || !recognizer) {
    heldWorkerMessages.push({ message, transfer });
    return false;
  }
  recognizer.postMessage(message, transfer ?? []);
  return true;
}

function flushHeldWorkerMessages(): void {
  const worker = recognizer;
  if (!worker) return;
  for (const { message, transfer } of heldWorkerMessages.splice(0)) {
    worker.postMessage(message, transfer ?? []);
  }
}

function dropHeldSession(session: string): void {
  for (let index = heldWorkerMessages.length - 1; index >= 0; index -= 1) {
    const message = heldWorkerMessages[index].message as { session?: string };
    if (message.session === session) heldWorkerMessages.splice(index, 1);
  }
}

function handleRecognizerMessage(message: RecognizerMessage) {
  if (message.type === "ready") {
    setModelLoad({ state: "ready", progress: 1 });
  } else if (message.type === "load-failed") {
    failModelLoad();
  } else if (message.type === "partial") {
    if (active?.id !== message.session) return;
    active.onPartial(message.text);
  } else if (message.type === "transcript") {
    if (active?.id !== message.session) return;
    const session = active;
    active = null;
    session.transcript?.resolve(message.text);
  } else {
    // A cancelled utterance that broke while it was still being decoded; the next one, which may
    // have started by now, reports its own failure if the recognizer is beyond use.
    if (active?.id !== message.session) return;
    // The recognizer broke mid-utterance; the next use starts a fresh one.
    dropRecognizer();
  }
}

function ensureShellEvents(bridge: VoiceInputBridge): void {
  if (shellEvents) return;
  shellEvents = bridge.onState((state) => {
    if (typeof state?.packageId !== "string") return;
    packageStates.set(state.packageId, state);
    notifyPackageStates();
    if (state.packageId === loadingPackageId && state.status === "downloading" && modelLoad.state === "loading") {
      setModelLoad({ state: "loading", progress: state.progress });
    }
  });
}

export function getVoiceInputModelLoad(): VoiceInputModelLoad {
  return modelLoad;
}

export function subscribeVoiceInputModelLoad(listener: () => void): () => void {
  modelLoadListeners.add(listener);
  return () => modelLoadListeners.delete(listener);
}

/** The language packages the bridge can install, in the order it lists them. */
export function loadVoiceInputCatalog(refresh = false): Promise<VoiceInputPackageInfo[]> {
  if (catalog && !refresh) return Promise.resolve(catalog);
  if (catalogRequest) return catalogRequest;
  const bridge = voiceInputBridge();
  if (!bridge) return Promise.resolve(catalog ?? []);
  ensureShellEvents(bridge);
  const statesBeforeCatalog = new Map(packageStates);
  catalogRequest = (async () => {
    try {
      const reply = await bridge.catalog();
      if (reply.code !== "OK" || !Array.isArray(reply.data)) return catalog ?? [];
      catalog = reply.data.filter(
        (pkg) =>
          typeof pkg?.id === "string" &&
          (pkg.kind === "streaming" || pkg.kind === "offline") &&
          Array.isArray(pkg.files),
      );
      const pendingStateChecks: Promise<void>[] = [];
      for (const pkg of catalog) {
        const current = packageStates.get(pkg.id);
        if (current?.status === "downloading") continue;
        // Skip packages whose state updated while catalog() was in flight (e.g. finished downloading).
        if (current !== statesBeforeCatalog.get(pkg.id)) continue;
        if (typeof pkg.installed === "boolean") {
          if (pkg.installed) {
            packageStates.set(pkg.id, { packageId: pkg.id, status: "ready", progress: 1 });
          } else if (current?.status !== "failed") {
            packageStates.set(pkg.id, { packageId: pkg.id, status: "absent", progress: 0 });
          }
          continue;
        }
        pendingStateChecks.push(
          (async () => {
            try {
              const before = packageStates.get(pkg.id);
              const state = await bridge.state(pkg.id);
              // A download may have reported a newer state during this catalog refresh.
              if (state.code === "OK" && state.data && packageStates.get(pkg.id) === before) {
                packageStates.set(pkg.id, state.data);
              }
            } catch {
              // Without a state the package's installed flag from the catalog still stands.
            }
          })(),
        );
      }
      if (pendingStateChecks.length > 0) {
        await Promise.all(pendingStateChecks);
      }
      notifyPackageStates();
      return catalog;
    } catch {
      return catalog ?? [];
    }
  })().finally(() => {
    catalogRequest = null;
  });
  return catalogRequest;
}

/** Older selections only have a package ID. Retain that ID for the recognizer. */
function savedVoiceInputSelection(): VoiceInputSelection | null {
  try {
    const packageId = localStorage.getItem(SELECTED_PACKAGE_KEY);
    if (packageId && /^[a-z0-9][a-z0-9-]{0,39}$/u.test(packageId)) {
      const saved = localStorage.getItem(SELECTED_LANGUAGE_KEY);
      return { packageId, language: saved?.startsWith(packageId + ":") ? saved.slice(packageId.length + 1) : null };
    }
  } catch {
    // Storage is optional.
  }
  return null;
}

export function getVoiceInputSelection(): VoiceInputSelection | null {
  if (selection === undefined) selection = savedVoiceInputSelection();
  return selection;
}

export function getSelectedVoiceInputPackage(): string | null {
  return getVoiceInputSelection()?.packageId ?? null;
}

export function selectVoiceInputPackage(packageId: string | null, language: string | null = null): void {
  const previous = getVoiceInputSelection();
  const changedPackage = (previous?.packageId ?? null) !== packageId;
  if (!changedPackage && (previous?.language ?? null) === language) return;
  selection = packageId ? { packageId, language } : null;
  const saved = savedVoiceInputSelection();
  // Giving up a package leaves alone what another tab has picked since.
  const keepsSaved = !packageId && saved !== null && saved.packageId !== previous?.packageId;
  try {
    if (packageId) localStorage.setItem(SELECTED_PACKAGE_KEY, packageId);
    else if (!keepsSaved) localStorage.removeItem(SELECTED_PACKAGE_KEY);
    if (packageId && language) localStorage.setItem(SELECTED_LANGUAGE_KEY, packageId + ":" + language);
    else if (!keepsSaved) localStorage.removeItem(SELECTED_LANGUAGE_KEY);
  } catch {
    // Without storage the pick lasts for this visit only.
  }
  if (changedPackage && (modelLoad.state !== "idle" || recognizer)) dropRecognizer();
  for (const listener of selectionListeners) listener();
}

/** Notifies when the chosen package changes, so every surface shows the same language. */
export function subscribeVoiceInputSelection(listener: () => void): () => void {
  selectionListeners.add(listener);
  return () => selectionListeners.delete(listener);
}

export function getVoiceInputPackageState(packageId: string): VoiceInputShellState | undefined {
  return packageStates.get(packageId);
}

export function subscribeVoiceInputPackageStates(listener: () => void): () => void {
  packageStateListeners.add(listener);
  return () => packageStateListeners.delete(listener);
}

interface VoiceInputPick {
  language: string;
  packageId: string;
  status: "downloading" | "failed" | "unavailable";
  /** Set when only this punctuation model is being added to the installed package. */
  punctuation?: string;
}

let pick: VoiceInputPick | null = null;

export function getVoiceInputPick(): VoiceInputPick | null {
  return pick;
}

export function voiceInputPackageInstalled(pkg: VoiceInputPackageInfo): boolean {
  const live = packageStates.get(pkg.id);
  return live ? live.status === "ready" : pkg.installed;
}

/** What picking the package downloads, given what is already here. */
export function voiceInputDownloadBytes(pkg: VoiceInputPackageInfo): number {
  return voiceInputBridge()?.downloadBytes?.(pkg.id) ?? pkg.sizeBytes;
}

export function voiceInputPackageRemovable(pkg: VoiceInputPackageInfo): boolean {
  return voiceInputBridge()?.stored?.(pkg.id) ?? false;
}

/** Binds a question about deleting the package to what there is of it now. */
export function voiceInputRemoval(pkg: VoiceInputPackageInfo): VoiceInputRemoval | null {
  return voiceInputBridge()?.removal?.(pkg.id) ?? null;
}

export function voiceInputRemovalSuperseded(removal: VoiceInputRemoval): boolean {
  return voiceInputBridge()?.superseded?.(removal) ?? false;
}

/**
 * Deletes a package from this device, or stops its download, as the user was asked. Stopping
 * always works and leaves a package that is all there, and the selection, alone. A deletion goes
 * on only while nothing is being recorded or transcribed with the package. The selection goes
 * first, which frees the recognizer and makes the next use of the microphone ask for a language
 * instead of missing the files; it comes back when the package stays. A newer choice from another
 * tab takes its place.
 */
export async function removeVoiceInputPackage(
  removal: VoiceInputRemoval,
): Promise<"removed" | "stopped" | "superseded" | "in-use" | "failed"> {
  const { packageId, download } = removal;
  const bridge = voiceInputBridge();
  if (!bridge?.remove) return "failed";
  if (voiceInputRemovalSuperseded(removal)) return "superseded";
  const previous = getVoiceInputSelection();
  const selected = !download && previous?.packageId === packageId;
  if (selected && (opening > 0 || active)) return "in-use";
  if (selected) selectVoiceInputPackage(null);
  if (pick?.packageId === packageId) pick = null;
  const code = await bridge.remove(removal).then((reply) => reply.code, () => "UNKNOWN");
  if (selected && !getVoiceInputSelection()) {
    const kept = code !== "OK" && packageStates.get(packageId)?.status === "ready" ? previous : null;
    const next = savedVoiceInputSelection() ?? kept;
    if (next) selectVoiceInputPackage(next.packageId, next.language);
  }
  notifyPackageStates();
  if (code === "ABORTED") return "superseded";
  if (code !== "OK") return "failed";
  return download ? "stopped" : "removed";
}

/** One download across both entry points, including while the picker is closed. */
export async function pickVoiceInputLanguage(language: string, pkg: VoiceInputPackageInfo): Promise<boolean> {
  if (pick?.status === "downloading" || !pkg.languages.includes(language)) return false;
  if (!voiceInputPackageInstalled(pkg)) {
    const started: VoiceInputPick = { language, packageId: pkg.id, status: "downloading" };
    pick = started;
    notifyPackageStates();
    // Start prepare synchronously from the click for desktop user activation.
    const { status } = await prepareVoiceInputPackage(pkg.id);
    // Deleted meanwhile: nothing is left to select or to retry.
    if (pick !== started) return false;
    if (status !== "ready") {
      pick = { language, packageId: pkg.id, status: status === "unavailable" ? status : "failed" };
      notifyPackageStates();
      return false;
    }
  }
  pick = null;
  selectVoiceInputPackage(pkg.id, language);
  notifyPackageStates();
  return true;
}

/** The punctuation the user can still add to an installed package, with its size. */
export function voiceInputPunctuationOffer(pkg: VoiceInputPackageInfo): VoiceInputPunctuationOffer | null {
  return voiceInputBridge()?.punctuationOffer?.(pkg.id) ?? null;
}

/** Adds it after the user has seen that size; the next use of the microphone writes it. */
export async function addVoiceInputPunctuation(language: string, pkg: VoiceInputPackageInfo): Promise<boolean> {
  if (pick?.status === "downloading") return false;
  const bridge = voiceInputBridge();
  const offer = voiceInputPunctuationOffer(pkg);
  if (offer && bridge?.addPunctuation) {
    const started: VoiceInputPick = { language, packageId: pkg.id, status: "downloading", punctuation: offer.id };
    pick = started;
    notifyPackageStates();
    const state = await bridge.addPunctuation(pkg.id).then((reply) => reply.data, () => undefined);
    // The package was deleted meanwhile.
    if (pick !== started) return false;
    if (state?.status !== "ready") {
      pick = { ...started, status: "failed" };
      notifyPackageStates();
      return false;
    }
    recordPackageState(state);
  }
  pick = null;
  notifyPackageStates();
  return true;
}

async function requestPrepare(bridge: VoiceInputBridge, packageId: string): Promise<VoiceInputShellState | null> {
  try {
    const reply = await bridge.prepare(packageId);
    if (reply.code === "OK" && reply.data) return reply.data;
  } catch {
    // Treated as a failed download, like a rejected transfer.
  }
  return null;
}

/**
 * Whether the package's files are already on disk, asking the shell when this page has not
 * heard yet. Keyboard shortcuts check this before starting: the shell downloads only inside a
 * click, and holding Option is not one, so a package that is not installed is picked again.
 */
export async function isVoiceInputPackageReady(packageId: string): Promise<boolean> {
  if (packageStates.get(packageId)?.status === "ready") return true;
  const bridge = desktopVoiceInputBridge();
  if (!bridge) return false;
  ensureShellEvents(bridge);
  try {
    const reply = await bridge.state(packageId);
    if (reply.code !== "OK" || !reply.data) return false;
    recordPackageState(reply.data);
    return reply.data.status === "ready";
  } catch {
    return false;
  }
}

function recordPackageState(state: VoiceInputShellState): void {
  if (state.packageId) packageStates.set(state.packageId, state);
  notifyPackageStates();
}

/**
 * Asks the bridge to download and install one package. On the desktop this must be called while
 * the click that asked for it is still a user action; the shell only downloads on the user's
 * behalf. On the Web the page downloads it into the browser's cache.
 */
export async function prepareVoiceInputPackage(packageId: string): Promise<VoiceInputShellState> {
  const bridge = voiceInputBridge();
  if (!bridge) return { packageId, status: "unavailable", progress: 0 };
  ensureShellEvents(bridge);
  const state = (await requestPrepare(bridge, packageId)) ?? { packageId, status: "failed" as const, progress: 0 };
  recordPackageState(state);
  return state;
}

/** Everything one load needs: the worker's script parts and the bytes it loads. */
interface RecognizerInputs {
  readonly scripts: readonly BlobPart[];
  readonly wasm: Uint8Array<ArrayBuffer>;
  /** One per package file, in the order the catalog lists them. */
  readonly files: readonly Uint8Array<ArrayBuffer>[];
  /** Null when the package needs none, or its model is not there and the text goes without. */
  readonly punctuation: Uint8Array<ArrayBuffer> | null;
}

/** Reads one installed file whole, slice by slice; a single IPC message cannot carry a model. */
async function readShellFile(bridge: VoiceInputBridge, path: string): Promise<Uint8Array<ArrayBuffer>> {
  let bytes: Uint8Array<ArrayBuffer> | null = null;
  let offset = 0;
  do {
    const reply = await bridge.read(path, offset);
    const slice = reply.code === "OK" ? reply.data : undefined;
    if (!slice || !Number.isSafeInteger(slice.size) || slice.size < 0 || !ArrayBuffer.isView(slice.bytes)) {
      throw new Error(`voice input file unavailable: ${path}`);
    }
    const chunk = slice.bytes;
    if (
      offset === 0 &&
      chunk instanceof Uint8Array &&
      chunk.byteLength === slice.size &&
      chunk.byteOffset === 0 &&
      chunk.buffer.byteLength === slice.size &&
      chunk.buffer instanceof ArrayBuffer
    ) {
      return chunk as Uint8Array<ArrayBuffer>;
    }
    bytes ??= new Uint8Array(slice.size);
    // A file that changed size mid-read, or a slice that makes no progress, cannot be trusted.
    if (
      slice.size !== bytes.byteLength ||
      offset + chunk.byteLength > slice.size ||
      (chunk.byteLength === 0 && offset < slice.size)
    ) {
      throw new Error(`voice input file changed while reading: ${path}`);
    }
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  } while (offset < bytes.byteLength);
  return bytes;
}

async function readRecognizerInputs(
  bridge: VoiceInputBridge,
  entry: VoiceInputPackageInfo,
  onRead: () => void,
): Promise<RecognizerInputs> {
  const recognizerSource = fetch(`${ASSET_BASE}recognizer.js`, { credentials: "same-origin" }).then((response) => {
    if (!response.ok) throw new Error(`recognizer.js: HTTP ${response.status}`);
    return response.text();
  });
  // Read one after another: the package is up to 150 MiB and each read is a copy in flight.
  const runtime: Uint8Array<ArrayBuffer>[] = [];
  for (const name of RUNTIME_SCRIPTS) runtime.push(await readShellFile(bridge, `runtime/${name}`));
  const wasm = await readShellFile(bridge, `runtime/${RUNTIME_WASM}`);
  const files: Uint8Array<ArrayBuffer>[] = [];
  for (const file of entry.files) files.push(await readShellFile(bridge, `packages/${entry.id}/${file.name}`));
  const punctuation = entry.punctuation
    ? await readShellFile(bridge, entry.punctuation).catch(() => {
        // What was reported about it no longer holds; the next report says when it is there.
        packageStates.delete(punctuationId(entry)!);
        return null;
      })
    : null;
  onRead();
  const recognizerScript = await recognizerSource;
  return {
    // The runtime defines `SherpaOnnx` and the recognizers as globals; `recognizer.js` keeps
    // its own strict scope inside a function so its directive still applies after them.
    scripts: [...runtime.flatMap((script) => [script, "\n;\n"]), "(function () {\n", recognizerScript, "\n})();\n"],
    wasm,
    files,
    punctuation,
  };
}

/** The directory of the package's punctuation model, which its state is reported under. */
function punctuationId(entry: VoiceInputPackageInfo): string | null {
  return entry.punctuation?.split("/")[1] ?? null;
}

function createRecognizerWorker(scripts: readonly BlobPart[]): Worker {
  const url = URL.createObjectURL(new Blob([...scripts], { type: "text/javascript" }));
  try {
    // The constructor resolves the blob before it returns, so the URL is not needed afterwards.
    return new Worker(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function sendRecognizerLoad(entry: VoiceInputPackageInfo, inputs: RecognizerInputs): void {
  let worker = recognizer;
  if (!worker || recognizerPackageId !== entry.id) {
    worker?.terminate();
    worker = createRecognizerWorker(inputs.scripts);
    worker.onmessage = (event: MessageEvent<RecognizerMessage>) => handleRecognizerMessage(event.data);
    worker.onerror = () => {
      if (recognizer === worker) dropRecognizer();
    };
    recognizer = worker;
    recognizerPackageId = entry.id;
  }
  activePackage = entry;
  recognizerLacks = inputs.punctuation ? null : punctuationId(entry);
  shellModelReady = true;
  loadingPackageId = null;
  pendingLoad = null;
  setModelLoad({ state: "loading", progress: 1 });
  worker.postMessage(
    {
      type: "load",
      package: {
        id: entry.id,
        kind: entry.kind,
        modelType: entry.modelType,
        files: entry.files.map(({ role, name }) => ({ role, name })),
      },
      wasm: inputs.wasm,
      files: inputs.files,
      ...(inputs.punctuation ? { punctuation: inputs.punctuation } : {}),
    },
    [inputs.wasm, ...inputs.files, ...(inputs.punctuation ? [inputs.punctuation] : [])].map((bytes) => bytes.buffer),
  );
  flushHeldWorkerMessages();
}

/**
 * Loads the selected package into the recognizer. The desktop shell installs it first if its
 * files are not on disk yet, which works only while this call is still inside the user's click;
 * a package that is already installed loads without asking the shell to download anything. A
 * Web page only reads its cache here and never downloads a package.
 */
export function loadVoiceInputModel(): void {
  const packageId = getSelectedVoiceInputPackage();
  if (!packageId) return;
  const bridge = voiceInputBridge();
  if (!bridge) {
    failModelLoad();
    return;
  }
  if (punctuationArrived()) {
    // Loaded again rather than failed: a start under way keeps what it hears for the new worker.
    endRecognizer();
    shellModelReady = false;
    setModelLoad({ state: "idle", progress: 0 });
  }
  if (
    (modelLoad.state === "ready" || (modelLoad.state === "loading" && shellModelReady && recognizer)) &&
    activePackage?.id === packageId &&
    recognizerPackageId === packageId
  ) {
    return;
  }
  if (pendingLoad === packageId || loadingPackageId === packageId) return;
  ensureShellEvents(bridge);
  loadingPackageId = packageId;
  pendingLoad = packageId;
  if (modelLoad.state !== "loading") setModelLoad({ state: "loading", progress: modelLoad.progress });
  const known = packageStates.get(packageId);
  // On the desktop the prepare call is made synchronously here, inside the click, so the shell
  // accepts it. A Web page never downloads a model from here: packages come only from the
  // picker's click, so the page holds on to what its cache has and fails when that is not all.
  const held = bridge.hold?.(packageId).catch(() => null);
  const letGo = () => void held?.then((release) => release?.());
  const prepared: Promise<VoiceInputShellState | null> = held
    ? held.then((release) => release && { packageId, status: "ready", progress: 1 })
    : known?.status === "ready"
      ? Promise.resolve(known)
      : requestPrepare(bridge, packageId);
  filesHeld = held ?? Promise.resolve();
  void (async () => {
    const state = await prepared;
    if (pendingLoad !== packageId) return;
    if (state?.status !== "ready") {
      failModelLoad();
      return;
    }
    recordPackageState(state);
    const entry = (await loadVoiceInputCatalog()).find((pkg) => pkg.id === packageId);
    if (pendingLoad !== packageId) return;
    if (!entry) {
      failModelLoad();
      return;
    }
    let inputs: RecognizerInputs;
    try {
      inputs = await readRecognizerInputs(bridge, entry, letGo);
    } catch {
      if (pendingLoad === packageId) failModelLoad();
      return;
    }
    if (pendingLoad !== packageId) return;
    sendRecognizerLoad(entry, inputs);
  })().finally(letGo);
}

/**
 * Readies the recognizer when the user reaches for the microphone button. It acts only on a
 * package the bridge already has installed; nothing is downloaded without a click.
 */
export function prewarmVoiceInput(): void {
  if (modelLoad.state !== "idle" && !punctuationArrived()) return;
  const packageId = getSelectedVoiceInputPackage();
  const bridge = voiceInputBridge();
  if (!packageId || !bridge) return;
  void (async () => {
    try {
      const reply = await bridge.state(packageId);
      if (reply.code !== "OK" || reply.data?.status !== "ready") return;
      if ((modelLoad.state !== "idle" && !punctuationArrived()) || getSelectedVoiceInputPackage() !== packageId) return;
      recordPackageState(reply.data);
      loadVoiceInputModel();
    } catch {
      // Warming is optional; the click will ask again.
    }
  })();
}

/**
 * Starts fetching the recognizer runtime into the browser's cache in the background, so the
 * first package the user picks does not wait for it. Only a Web page does this: the desktop
 * shell installs the runtime together with the first package the user picks. No language
 * package is ever downloaded here, only the punctuation model of one picked earlier.
 */
export function prefetchVoiceInputRuntime(): void {
  if (desktopVoiceInputBridge()) return;
  if (shouldSkipBackgroundPreload()) return;
  const bridge = browserVoiceInputBridge();
  if (!bridge) return;
  void bridge.warmRuntime();
}

/**
 * Opens the microphone and starts a session. The model keeps loading in the background while
 * the user already speaks; the recognizer catches up on the audio once it is ready. Aborting
 * `signal` before the session is there closes the microphone at once and rejects.
 */
export async function startVoiceInput(
  onFailure: (error: VoiceInputError) => void,
  onPartial: (text: string) => void,
  signal?: AbortSignal,
): Promise<VoiceInputSession> {
  opening += 1;
  try {
    return await openVoiceInput(onFailure, onPartial, signal);
  } finally {
    opening -= 1;
  }
}

async function openVoiceInput(
  onFailure: (error: VoiceInputError) => void,
  onPartial: (text: string) => void,
  signal?: AbortSignal,
): Promise<VoiceInputSession> {
  /** Waits for a step, but not past an abort: a catalog that never answers must not hold the microphone. */
  const step = <T>(promise: Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      const abort = () => reject(new VoiceInputError("microphone-failed"));
      if (signal?.aborted) abort();
      signal?.addEventListener("abort", abort, { once: true });
      promise.then(resolve, reject).finally(() => signal?.removeEventListener("abort", abort));
    });
  const failuresBeforeLoad = modelLoadFailures;
  const packageId = getSelectedVoiceInputPackage();
  if (!packageId) throw new VoiceInputError("recognizer-unavailable");
  loadVoiceInputModel();
  if (!(await requestMicrophonePermission())) throw new VoiceInputError("microphone-denied");
  // Another tab can delete the package. From here on it cannot, or it already has and the load
  // has failed; either way nothing the user says is lost to it.
  await step(filesHeld);
  // The bridge may already have reported that it cannot provide the model while the
  // permission prompt was open; do not open a microphone that nothing will listen to.
  if (modelLoadFailures !== failuresBeforeLoad) throw new VoiceInputError("recognizer-unavailable");
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: MICROPHONE_CONSTRAINTS,
    });
  } catch (error) {
    throw new VoiceInputError(microphoneFailure(error));
  }
  let context: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | undefined;
  let capture: AudioWorkletNode | undefined;
  const stopCapture = () => {
    for (const track of stream.getTracks()) {
      track.onended = null;
      track.stop();
    }
    if (context) releaseCapture(context, capture, source);
    context = null;
  };
  let sampleRate: number;
  let analyser: AnalyserNode;
  try {
    context = new AudioContext();
    sampleRate = context.sampleRate;
    await step(addCaptureWorklet(context));
    await step(context.resume());
    source = context.createMediaStreamSource(stream);
    analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    capture = new AudioWorkletNode(context, CAPTURE_PROCESSOR, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: "explicit",
    });
    source.connect(analyser);
    source.connect(capture);
    // The node writes no output; the connection only keeps every browser pulling it.
    capture.connect(context.destination);
  } catch {
    stopCapture();
    throw new VoiceInputError("microphone-failed");
  }

  const checkModelLoad = () => {
    if (modelLoadFailures === failuresBeforeLoad) return;
    stopCapture();
    throw new VoiceInputError("recognizer-unavailable");
  };
  checkModelLoad();
  let entry = activePackage;
  if (entry?.id !== packageId) {
    try {
      entry = (await step(loadVoiceInputCatalog())).find((pkg) => pkg.id === packageId) ?? null;
    } catch (error) {
      stopCapture();
      throw error;
    }
    checkModelLoad();
  }
  const kind: VoiceInputKind = entry?.kind === "offline" ? "offline" : "streaming";
  const session: ActiveSession = { id: crypto.randomUUID(), onFailure, onPartial };
  active = session;
  let ended = false;
  let flushed: (() => void) | null = null;
  capture.port.onmessage = (event: MessageEvent<{ samples?: Float32Array; end?: boolean }>) => {
    const { samples, end } = event.data;
    if (samples && active === session) {
      postToRecognizer(
        { type: "audio", session: session.id, sampleRate, samples },
        [samples.buffer],
      );
    }
    if (end) flushed?.();
  };
  for (const track of stream.getAudioTracks()) {
    track.onended = () => {
      if (ended || active !== session) return;
      ended = true;
      stopCapture();
      active = null;
      if (!postToRecognizer({ type: "cancel", session: session.id })) dropHeldSession(session.id);
      onFailure(new VoiceInputError("microphone-failed"));
    };
  }

  const waveform = new Float32Array(analyser.fftSize);
  return {
    kind,
    level() {
      if (ended) return 0;
      analyser.getFloatTimeDomainData(waveform);
      let squares = 0;
      for (const sample of waveform) squares += sample * sample;
      return Math.min(1, Math.sqrt(squares / waveform.length) * 5);
    },
    async finish() {
      if (ended) return "";
      ended = true;
      // The capture node still holds the last fraction of a second.
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 300);
        flushed = () => {
          window.clearTimeout(timer);
          resolve();
        };
        capture.port.postMessage("flush");
      });
      stopCapture();
      if (active !== session) throw new VoiceInputError("recognizer-unavailable");
      return new Promise<string>((resolve, reject) => {
        session.transcript = { resolve, reject };
        postToRecognizer({ type: "finish", session: session.id });
      });
    },
    cancel() {
      ended = true;
      stopCapture();
      if (active !== session) return;
      active = null;
      if (!postToRecognizer({ type: "cancel", session: session.id })) dropHeldSession(session.id);
      session.transcript?.resolve("");
    },
  };
}
