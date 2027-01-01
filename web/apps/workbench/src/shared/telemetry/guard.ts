import { normalizeTelemetryCode } from "@dokod/telemetry";

export type TelemetryBudgetBucket =
  | "vitals"
  | "surface_nav"
  | "api_timing"
  | "error"
  | "asset_error"
  | "asset_error_img"
  | "api_error"
  | "csp_violation";

export interface RuntimeTelemetryConfig {
  readonly runtimeEnabled: boolean;
  readonly apiTimingSampleRate: number;
  readonly slowApiThresholdMs: number;
}

export const DEFAULT_RUNTIME_TELEMETRY_CONFIG: RuntimeTelemetryConfig = {
  runtimeEnabled: true,
  apiTimingSampleRate: 0.05,
  slowApiThresholdMs: 3_000,
};

export const DEFAULT_SESSION_BUDGETS: Readonly<Record<TelemetryBudgetBucket, number>> = {
  vitals: 1,
  surface_nav: 100,
  api_timing: 60,
  error: 20,
  asset_error: 15,
  asset_error_img: 5,
  api_error: 30,
  csp_violation: 10,
};

export const DEFAULT_MAX_TOTAL_RUNTIME_EVENTS = 200;
const MAX_DEDUP_ENTRIES = 512;

export interface TelemetryGuardOptions {
  readonly now?: () => number;
  readonly random?: () => number;
  readonly maxTotal?: number;
  readonly budgets?: Partial<Readonly<Record<TelemetryBudgetBucket, number>>>;
}

export interface DedupDecision {
  readonly allowed: boolean;
  readonly repeatCount: number;
}

export interface TelemetryGuard {
  /** Checks and consumes session + global budgets for `bucket` (and optional parent bucket). */
  consumeBudget(bucket: TelemetryBudgetBucket, parentBucket?: TelemetryBudgetBucket): boolean;
  /** Checks whether `key` in `scope` may emit under `windowMs` (`Infinity` = once per session). */
  checkDedup(scope: string, key: string, windowMs: number): DedupDecision;
  /** Deterministic/injectable sampling helper for rates in `[0, 1]`. */
  shouldSample(rate: number): boolean;
}

interface DedupEntry {
  lastEmittedAt: number;
  skipped: number;
}

export function createTelemetryGuard(options: TelemetryGuardOptions = {}): TelemetryGuard {
  const now = options.now ?? (() => Date.now());
  const random = options.random ?? (() => Math.random());
  const maxTotal = Math.max(0, options.maxTotal ?? DEFAULT_MAX_TOTAL_RUNTIME_EVENTS);
  const limits: Record<TelemetryBudgetBucket, number> = {
    ...DEFAULT_SESSION_BUDGETS,
    ...options.budgets,
  };
  const counts: Record<TelemetryBudgetBucket, number> = {
    vitals: 0,
    surface_nav: 0,
    api_timing: 0,
    error: 0,
    asset_error: 0,
    asset_error_img: 0,
    api_error: 0,
    csp_violation: 0,
  };
  let total = 0;
  const dedup = new Map<string, DedupEntry>();

  const pruneDedup = () => {
    if (dedup.size < MAX_DEDUP_ENTRIES) return;
    const oldestKey = dedup.keys().next().value;
    if (oldestKey !== undefined) dedup.delete(oldestKey);
  };

  return {
    consumeBudget(bucket, parentBucket) {
      if (total >= maxTotal) return false;
      if (counts[bucket] >= limits[bucket]) return false;
      if (parentBucket && counts[parentBucket] >= limits[parentBucket]) return false;
      total += 1;
      counts[bucket] += 1;
      if (parentBucket) counts[parentBucket] += 1;
      return true;
    },

    checkDedup(scope, key, windowMs) {
      const composite = `${scope}\0${key}`;
      const ts = now();
      const existing = dedup.get(composite);
      if (!existing) {
        pruneDedup();
        dedup.set(composite, { lastEmittedAt: ts, skipped: 0 });
        return { allowed: true, repeatCount: 1 };
      }
      if (!Number.isFinite(windowMs) || ts - existing.lastEmittedAt < windowMs) {
        existing.skipped += 1;
        return { allowed: false, repeatCount: existing.skipped + 1 };
      }
      const repeatCount = existing.skipped + 1;
      existing.lastEmittedAt = ts;
      existing.skipped = 0;
      return { allowed: true, repeatCount };
    },

    shouldSample(rate) {
      if (!Number.isFinite(rate) || rate <= 0) return false;
      if (rate >= 1) return true;
      return random() < rate;
    },
  };
}

/** Deterministic 32-bit FNV-1a hash formatted as 8 lowercase hex characters. */
export function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Parses optional runtime telemetry overrides from `/web-config.json` without breaking old configs. */
export function readRuntimeTelemetryConfig(webConfig: Record<string, unknown> | null): RuntimeTelemetryConfig {
  const raw = webConfig?.telemetry;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return DEFAULT_RUNTIME_TELEMETRY_CONFIG;
  }
  const record = raw as Record<string, unknown>;
  const runtimeEnabled = typeof record.runtimeEnabled === "boolean"
    ? record.runtimeEnabled
    : DEFAULT_RUNTIME_TELEMETRY_CONFIG.runtimeEnabled;
  const apiTimingSampleRate =
    typeof record.apiTimingSampleRate === "number" &&
    Number.isFinite(record.apiTimingSampleRate) &&
    record.apiTimingSampleRate >= 0 &&
    record.apiTimingSampleRate <= 1
      ? record.apiTimingSampleRate
      : DEFAULT_RUNTIME_TELEMETRY_CONFIG.apiTimingSampleRate;
  const slowApiThresholdMs =
    typeof record.slowApiThresholdMs === "number" &&
    Number.isFinite(record.slowApiThresholdMs) &&
    record.slowApiThresholdMs >= 100
      ? Math.round(record.slowApiThresholdMs)
      : DEFAULT_RUNTIME_TELEMETRY_CONFIG.slowApiThresholdMs;
  return { runtimeEnabled, apiTimingSampleRate, slowApiThresholdMs };
}

/** Strips Vite build content hashes from a pathname (e.g. `/assets/vendor-editor-a1b2c3d4.js` -> `/assets/vendor-editor.js`). */
export function stripAssetHash(pathname: string): string {
  return pathname
    .replace(/-(?:(?=[A-Za-z0-9_]*[0-9A-Z_])[A-Za-z0-9_]{6,16}|[a-f0-9]{8,16})(?=\.[a-z0-9]+$)/, "")
    .replace(/\.[a-f0-9]{8,16}(?=\.[a-z0-9]+$)/i, "");
}

export function sanitizeAssetPath(
  rawUrl: string | undefined,
  origin: string,
): { readonly assetPath: string; readonly sameOrigin: boolean } {
  if (!rawUrl) return { assetPath: "unknown", sameOrigin: false };
  try {
    const parsed = new URL(rawUrl, origin || "https://dokod.invalid");
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { assetPath: parsed.protocol.replace(/:$/, "") || "unknown", sameOrigin: false };
    }
    if (origin && parsed.origin === origin) {
      const apiPrefix = /^\/(v1|api)\//.exec(parsed.pathname)?.[1];
      if (apiPrefix) return { assetPath: `/${apiPrefix}/*`, sameOrigin: true };
      const normalized = stripAssetHash(parsed.pathname) || "/";
      return { assetPath: normalized.slice(0, 128), sameOrigin: true };
    }
    return { assetPath: (parsed.host || "external").slice(0, 128), sameOrigin: false };
  } catch {
    return { assetPath: "unknown", sameOrigin: false };
  }
}

const STACK_FRAME_LINE_RE = /^\s*(?:at\s|[^@\s]*@)/;
const STACK_FRAME_RE = /(https?:\/\/[^\s)>"']+):(\d+):(\d+)/;
const SCRIPT_EXT_RE = /\.(?:m?js|cjs|tsx?)$/i;

function formatSanitizedFrame(rawUrl: string, line: string | number | undefined, col: string | number | undefined, origin: string): string | undefined {
  try {
    const parsed = new URL(rawUrl, origin || "https://dokod.invalid");
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    if (origin && parsed.origin === origin) {
      const strippedPath = stripAssetHash(parsed.pathname);
      const file = SCRIPT_EXT_RE.test(strippedPath) ? (strippedPath.split("/").pop() || "index.js") : "inline";
      const lineNum = typeof line === "number" ? line : Number(line);
      const colNum = typeof col === "number" ? col : Number(col);
      const pos = Number.isFinite(lineNum) && lineNum > 0
        ? `:${lineNum}${Number.isFinite(colNum) && colNum > 0 ? `:${colNum}` : ""}`
        : "";
      return `${file}${pos}`.slice(0, 96);
    }
    return parsed.host ? `external:${parsed.host}`.slice(0, 96) : "external";
  } catch {
    return undefined;
  }
}

/** Extracts a single sanitized top stack frame without message text, full URLs, query params, or PII. */
export function extractTopFrame(
  error: unknown,
  origin: string,
  fallback?: { readonly filename?: string; readonly lineno?: number; readonly colno?: number },
): string | undefined {
  if (fallback?.filename) {
    const frame = formatSanitizedFrame(fallback.filename, fallback.lineno, fallback.colno, origin);
    if (frame) return frame;
  }
  const stack =
    error && typeof error === "object" && typeof (error as { stack?: unknown }).stack === "string"
      ? (error as { stack: string }).stack
      : "";
  if (!stack) return undefined;
  let externalFallback: string | undefined;
  const lines = stack.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (!STACK_FRAME_LINE_RE.test(line)) continue;
    const match = STACK_FRAME_RE.exec(line);
    if (!match) continue;
    const [, url, lineno, colno] = match;
    const frame = formatSanitizedFrame(url!, lineno, colno, origin);
    if (!frame) continue;
    if (!frame.startsWith("external:")) return frame;
    externalFallback ??= frame;
  }
  return externalFallback;
}

const CSP_DIRECTIVES = new Set([
  "script-src",
  "script-src-elem",
  "style-src",
  "style-src-elem",
  "img-src",
  "connect-src",
  "font-src",
  "frame-src",
  "media-src",
  "worker-src",
  "default-src",
]);

export function sanitizeCspDirective(effectiveDirective: string | undefined): string {
  const normalized = (effectiveDirective ?? "").trim().toLowerCase();
  return CSP_DIRECTIVES.has(normalized) ? normalized : "other";
}

const IGNORED_CSP_PREFIXES = [
  "chrome-extension:",
  "moz-extension:",
  "safari-extension:",
  "safari-web-extension:",
  "about:",
];

const CSP_KEYWORDS = new Set(["inline", "eval", "wasm-eval", "data", "blob", "self", "filesystem"]);

/**
 * Normalizes a CSP `blockedURI` to `scheme://host` or a safe keyword.
 * Returns `null` for browser-extension / `about:` noise that should be ignored.
 */
export function sanitizeCspBlockedOrigin(blockedURI: string | undefined, pageOrigin: string): string | null {
  const raw = (blockedURI ?? "").trim();
  if (!raw) return "unknown";
  const lower = raw.toLowerCase();
  if (IGNORED_CSP_PREFIXES.some((prefix) => lower.startsWith(prefix))) return null;
  if (CSP_KEYWORDS.has(lower)) return lower;
  if (lower.startsWith("data:")) return "data";
  if (lower.startsWith("blob:")) return "blob";
  try {
    const parsed = new URL(raw, pageOrigin || "https://dokod.invalid");
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      if (pageOrigin && parsed.origin === pageOrigin) return "self";
      return `${parsed.protocol}//${parsed.host}`.slice(0, 128);
    }
    return normalizeTelemetryCode(parsed.protocol.replace(/:$/, "")) ?? "unknown";
  } catch {
    return "unknown";
  }
}

export function normalizeEndpointTemplate(template: string): string {
  const cleaned = template.trim().split("?")[0] ?? "";
  if (!cleaned.startsWith("/")) return "/unknown";
  return cleaned.slice(0, 128);
}

export function readNetworkType(): string | undefined {
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { connection?: { effectiveType?: string } }) : undefined;
  return nav?.connection?.effectiveType;
}

export function isNavigatorOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}
