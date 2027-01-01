import type { DokodRequestObservation } from "@dokod/sdk";
import type { TelemetryProperties } from "@dokod/telemetry";

export interface PageStart {
  /** The URL the page opened at, before any routing. */
  readonly pathname: string;
  readonly search: string;
  /** URL of the entry script: names the build, and tells a cached start from a downloaded one. */
  readonly entryUrl: string;
  /** When the entry script ran, in milliseconds since the navigation started. */
  readonly startedAt: number;
}

export type RuntimeErrorSource =
  | "window_error"
  | "unhandled_rejection"
  | "app_boundary"
  | "route_boundary"
  | "surface_boundary"
  | "overlay_boundary"
  | "fallback_boundary"
  | "doc_viewer_boundary"
  | "oauth_boundary";

export type RuntimeErrorKind = "runtime" | "chunk" | "http" | "not_found";

export interface RuntimeErrorSignalDetail {
  readonly source: RuntimeErrorSource;
  readonly error?: unknown;
  readonly errorKind?: RuntimeErrorKind;
  readonly errorCode?: string;
  readonly httpStatus?: number;
  readonly filename?: string;
  readonly lineno?: number;
  readonly colno?: number;
}

export type AssetErrorKind =
  | "js_chunk"
  | "css_chunk"
  | "wasm"
  | "script"
  | "style"
  | "font"
  | "img"
  | "media"
  | "sw";

export interface AssetErrorSignalDetail {
  readonly assetKind: AssetErrorKind;
  readonly url?: string;
  readonly outcome: "failed" | "recovered";
  readonly retryCount: number;
  readonly httpStatus?: number;
}

interface SignalDetails {
  /** React shows its first screen, usually a skeleton. */
  react_mount_ms: undefined;
  shell_ms: undefined;
  /** The opened page's own component is on screen, with or without its data. */
  page_mount_ms: undefined;
  home_data_ms: undefined;
  /** The visible page shows its content, empty state or error. */
  content_ms: undefined;
  /** The boot screen starts to leave. */
  loader_closed_ms: undefined;
  /** A message can be typed. */
  input_ms: undefined;
  /** The realtime connection is up for the first time. */
  realtime_ms: undefined;
  /** The boot screen gave up waiting; the page may still become ready later. */
  loader_timed_out: undefined;
  /** The user left the opened page, for another one or altogether. */
  left: undefined;
  /** `start`: reading the account, or opening its session. */
  failed: { stage: "start" | "mount" | "render" | "surface_load" | "surface_data"; error?: unknown };
  /** The signed-in account, or null for a visitor without a session. */
  identity: string | null;
  /** SPA route transition between two workbench surfaces after initial boot. */
  surface_transition: { from: string; to: string };
  /** Runtime or ErrorBoundary exception captured across the entire page lifecycle. */
  runtime_error: RuntimeErrorSignalDetail;
  /** Static asset, lazy JS/CSS chunk, or service worker failure/recovery. */
  asset_error: AssetErrorSignalDetail;
  /** Settled SDK HTTP RPC observation for timing and client-side error telemetry. */
  http_observation: DokodRequestObservation;
  /** Something the user did or was shown, reported as its own event. */
  event: { name: string; properties: TelemetryProperties };
}

export type TelemetrySignal = {
  [Name in keyof SignalDetails]: { name: Name; at: number; detail: SignalDetails[Name] };
}[keyof SignalDetails];

const MAX_WAITING_SIGNALS = 200;

let waiting: TelemetrySignal[] = [];
let receive: ((signal: TelemetrySignal) => void) | null = (signal) => {
  if (waiting.length < MAX_WAITING_SIGNALS) waiting.push(signal);
};
let cleanupReceiver: (() => void) | null = null;
let releaseEarlyCapture: (() => void) | null = null;

/**
 * Notes what happened and when, in milliseconds since the navigation started. This is all the telemetry
 * a page loads up front; the reporter arrives in its own chunk and catches up on what it missed.
 */
export function signalTelemetry<Name extends keyof SignalDetails>(
  name: Name,
  ...[detail]: undefined extends SignalDetails[Name] ? [] : [SignalDetails[Name]]
): void {
  receive?.({ name, at: performance.now(), detail } as TelemetrySignal);
}

/** Hands over the signals so far and every later one; null when nothing will read them. */
export function receiveTelemetrySignals(
  receiver: ((signal: TelemetrySignal) => void) | null,
  onCleanup?: () => void,
): void {
  releaseEarlyCapture?.();
  releaseEarlyCapture = null;
  cleanupReceiver?.();
  cleanupReceiver = onCleanup ?? null;
  const missed = waiting;
  waiting = [];
  receive = receiver;
  if (receiver) missed.forEach(receiver);
}

/**
 * Loads the reporter for this page. Not worth a retry: a visit whose reporter does not load goes unreported.
 * Call it before anything reads: browsers run `pagehide` listeners in the order they were added, and a
 * read cancelled by a later one would look like a failed startup.
 */
export function loadWebTelemetry(page: PageStart): void {
  window.addEventListener("pagehide", () => signalTelemetry("left"));
  const onEarlyError = (event: Event) => {
    if (event.target !== window) return;
    const err = event as ErrorEvent;
    signalTelemetry("runtime_error", {
      source: "window_error",
      error: err.error,
      errorCode: err.message === "Script error." && !err.error ? "script_error_cross_origin" : undefined,
      filename: err.filename,
      lineno: err.lineno,
      colno: err.colno,
    });
  };
  const onEarlyRejection = (event: PromiseRejectionEvent) => {
    signalTelemetry("runtime_error", { source: "unhandled_rejection", error: event.reason });
  };
  window.addEventListener("error", onEarlyError, true);
  window.addEventListener("unhandledrejection", onEarlyRejection);
  releaseEarlyCapture = () => {
    window.removeEventListener("error", onEarlyError, true);
    window.removeEventListener("unhandledrejection", onEarlyRejection);
  };
  import("./index.ts").then((reporter) => reporter.startWebTelemetry(page)).catch(() => receiveTelemetrySignals(null));
}
