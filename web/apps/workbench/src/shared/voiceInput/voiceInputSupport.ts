/**
 * Whether this page can offer voice input, kept apart from the engine that captures, downloads
 * and recognizes: the workbench shell and settings ask on every page, and only a composer or the
 * language picker needs the engine itself.
 */

import type { VoiceInputBridge, VoiceInputShellReply, VoiceInputShellState } from "./voiceInputEngine";

interface DesktopVoiceInputBridge extends VoiceInputBridge {
  removePackage?(packageId: string): Promise<VoiceInputShellReply<VoiceInputShellState>>;
}

/**
 * The shell's preload object also carries other features' bridges; only this field is ours.
 * Inside the shell the operating system only hands out audio once the shell's own microphone
 * request has been granted; a plain Web page has no such object and uses the browser's bridge.
 */
interface DesktopShellWindow {
  readonly dokodDesktop?: {
    readonly voiceInput?: Partial<DesktopVoiceInputBridge>;
  };
}

export function desktopVoiceInputBridge(): DesktopVoiceInputBridge | null {
  const bridge = (globalThis.window as DesktopShellWindow | undefined)?.dokodDesktop?.voiceInput;
  if (
    typeof bridge?.requestMicrophone !== "function" ||
    typeof bridge.catalog !== "function" ||
    typeof bridge.state !== "function" ||
    typeof bridge.prepare !== "function" ||
    typeof bridge.read !== "function" ||
    typeof bridge.onState !== "function"
  ) {
    return null;
  }
  return {
    catalog: bridge.catalog.bind(bridge),
    state: bridge.state.bind(bridge),
    prepare: bridge.prepare.bind(bridge),
    read: bridge.read.bind(bridge),
    removePackage: typeof bridge.removePackage === "function" ? bridge.removePackage.bind(bridge) : undefined,
    requestMicrophone: bridge.requestMicrophone.bind(bridge),
    onState: bridge.onState.bind(bridge),
  };
}

/**
 * Whether a plain Web page can keep the runtime and language packages. That takes the Cache
 * Storage API, `fetch` and WebCrypto (to verify each file's SHA-256), which a secure context provides.
 */
export function browserCanStoreVoiceInput(): boolean {
  const storage = (globalThis as { caches?: { open?: unknown } }).caches;
  return (
    typeof fetch === "function" &&
    typeof storage?.open === "function" &&
    typeof crypto?.subtle?.digest === "function"
  );
}

export function isVoiceInputSupported(): boolean {
  return (
    (desktopVoiceInputBridge() !== null || browserCanStoreVoiceInput()) &&
    typeof Worker !== "undefined" &&
    typeof WebAssembly === "object" &&
    typeof AudioWorkletNode !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}
