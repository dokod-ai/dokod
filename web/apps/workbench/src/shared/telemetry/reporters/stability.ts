import { normalizeTelemetryCode, type TelemetryProperties } from "@dokod/telemetry";
import {
  extractTopFrame,
  fnv1aHex,
  isNavigatorOnline,
  sanitizeAssetPath,
  sanitizeCspBlockedOrigin,
  sanitizeCspDirective,
  type TelemetryGuard,
} from "../guard.ts";
import type { AssetErrorSignalDetail, RuntimeErrorKind, RuntimeErrorSignalDetail } from "../signals.ts";

const ERROR_DEDUP_WINDOW_MS = 60_000;

const CHUNK_ERR_RE =
  /failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|unable to preload css for|loading (?:css )?chunk [\w-]+ failed|\bChunkLoadError\b/i;

export interface RuntimeStabilityOptions {
  readonly eventPrefix: "dokod.web" | "dokod.site";
  readonly report: (name: string, properties: TelemetryProperties) => void;
  readonly guard: TelemetryGuard;
  readonly getScopeProperties: () => TelemetryProperties;
  readonly isPostBoot: () => boolean;
}

function classifyErrorName(error: unknown): string {
  if (error instanceof Error && error.name) {
    return normalizeTelemetryCode(error.name) ?? "error";
  }
  if (error && typeof error === "object" && typeof (error as { name?: unknown }).name === "string") {
    return normalizeTelemetryCode((error as { name: string }).name) ?? "error";
  }
  if (typeof error === "string") return "string_error";
  return error === null || error === undefined ? "unknown" : "non_error";
}

function classifyErrorKind(error: unknown, explicit?: RuntimeErrorKind, httpStatus?: number): RuntimeErrorKind {
  if (explicit) return explicit;
  if (httpStatus === 404) return "not_found";
  if (typeof httpStatus === "number" && httpStatus >= 400) return "http";
  const text =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === "string"
        ? error
        : "";
  if (text && CHUNK_ERR_RE.test(text)) return "chunk";
  return "runtime";
}

function extractErrorCode(error: unknown, explicit?: string, kind?: RuntimeErrorKind, httpStatus?: number): string | undefined {
  const normalizedExplicit = normalizeTelemetryCode(explicit);
  if (normalizedExplicit) return normalizedExplicit;
  if (error && typeof error === "object") {
    const { reason, kind: errKind, code } = error as Record<string, unknown>;
    const found = [reason, errKind, code].map(normalizeTelemetryCode).find(Boolean);
    if (found) return found;
  }
  if (kind === "chunk") return "chunk";
  if (typeof httpStatus === "number" && httpStatus >= 400) return `http_${httpStatus}`;
  return undefined;
}

function lookupResourceHttpStatus(url: string): number {
  if (typeof performance === "undefined" || typeof performance.getEntriesByName !== "function") return 0;
  try {
    const entries = performance.getEntriesByName(url, "resource") as (PerformanceResourceTiming & { responseStatus?: number })[];
    const last = entries[entries.length - 1];
    return typeof last?.responseStatus === "number" && Number.isFinite(last.responseStatus)
      ? last.responseStatus
      : 0;
  } catch {
    return 0;
  }
}

function classifyResourceElement(target: EventTarget | null): { assetKind: AssetErrorSignalDetail["assetKind"]; url: string } | null {
  if (!target || typeof target !== "object" || !("tagName" in target)) return null;
  const el = target as { tagName?: unknown; src?: unknown; href?: unknown; rel?: unknown; getAttribute?: (name: string) => string | null };
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "SCRIPT") {
    const url = (typeof el.src === "string" && el.src) || el.getAttribute?.("src") || "";
    return url ? { assetKind: "script", url } : null;
  }
  if (tag === "LINK") {
    const dataset = (target as { dataset?: { dokodCssRecovery?: string } }).dataset;
    if (dataset?.dokodCssRecovery === "1") return null;
    const rel = (typeof el.rel === "string" ? el.rel : el.getAttribute?.("rel") ?? "").toLowerCase();
    const url = (typeof el.href === "string" && el.href) || el.getAttribute?.("href") || "";
    if (!url) return null;
    if (rel === "stylesheet") return { assetKind: "style", url };
    if (rel === "modulepreload") return { assetKind: "js_chunk", url };
    return null;
  }
  if (tag === "IMG") {
    const url = (typeof el.src === "string" && el.src) || el.getAttribute?.("src") || "";
    return url ? { assetKind: "img", url } : null;
  }
  if (tag === "AUDIO" || tag === "VIDEO") {
    const url = (typeof el.src === "string" && el.src) || el.getAttribute?.("src") || "";
    return url ? { assetKind: "media", url } : null;
  }
  return null;
}

function isAbortError(reason: unknown): boolean {
  if (!reason || typeof reason !== "object") return false;
  return (reason as { name?: unknown }).name === "AbortError";
}

/**
 * Installs runtime stability observers (`window.error`, `unhandledrejection`,
 * capture-phase resource errors, and `securitypolicyviolation`) and handles
 * structured ErrorBoundary / chunk-recovery signals.
 */
export function startRuntimeStability(options: RuntimeStabilityOptions): {
  handleRuntimeError(detail: RuntimeErrorSignalDetail): void;
  handleAssetError(detail: AssetErrorSignalDetail): void;
  dispose(): void;
} {
  const { eventPrefix, report, guard, getScopeProperties, isPostBoot } = options;
  let disposed = false;

  const pageOrigin = () => (typeof window !== "undefined" ? window.location?.origin ?? "" : "");

  const handleRuntimeError = (detail: RuntimeErrorSignalDetail) => {
    if (disposed) return;
    if (detail.source === "unhandled_rejection" && isAbortError(detail.error)) return;

    const origin = pageOrigin();
    const errorKind = classifyErrorKind(detail.error, detail.errorKind, detail.httpStatus);
    const errorName = classifyErrorName(detail.error);
    const errorCode = extractErrorCode(detail.error, detail.errorCode, errorKind, detail.httpStatus);
    const topFrame = extractTopFrame(detail.error, origin, {
      filename: detail.filename,
      lineno: detail.lineno,
      colno: detail.colno,
    });
    const fingerprint = fnv1aHex(
      `${detail.source}|${errorKind}|${errorName}|${topFrame ?? errorCode ?? "none"}`,
    );

    const dedup = guard.checkDedup("runtime_error", fingerprint, ERROR_DEDUP_WINDOW_MS);
    if (!dedup.allowed) return;
    if (!guard.consumeBudget("error")) return;

    report(`${eventPrefix}.error`, {
      ...getScopeProperties(),
      source: detail.source,
      phase: isPostBoot() ? "runtime" : "boot",
      error_kind: errorKind,
      error_name: errorName,
      error_code: errorCode,
      http_status: detail.httpStatus,
      top_frame: topFrame,
      fingerprint,
      repeat_count: dedup.repeatCount,
      was_hidden: typeof document !== "undefined" && document.visibilityState === "hidden",
      online: isNavigatorOnline(),
    });
  };

  const handleAssetError = (detail: AssetErrorSignalDetail) => {
    if (disposed) return;
    const rawUrl = detail.url?.trim() ?? "";
    if (rawUrl && (/^(?:data|blob):/i.test(rawUrl))) return;

    const origin = pageOrigin();
    const { assetPath, sameOrigin } = sanitizeAssetPath(rawUrl || undefined, origin);
    const dedupKey = `${detail.assetKind}|${assetPath}|${detail.outcome}`;
    const dedup = guard.checkDedup("asset_error", dedupKey, Infinity);
    if (!dedup.allowed) return;

    const allowed = detail.assetKind === "img"
      ? guard.consumeBudget("asset_error_img", "asset_error")
      : guard.consumeBudget("asset_error");
    if (!allowed) return;

    const httpStatus =
      typeof detail.httpStatus === "number" && detail.httpStatus > 0
        ? detail.httpStatus
        : rawUrl
          ? lookupResourceHttpStatus(rawUrl)
          : 0;

    report(`${eventPrefix}.asset_error`, {
      ...getScopeProperties(),
      asset_kind: detail.assetKind,
      phase: isPostBoot() ? "runtime" : "boot",
      outcome: detail.outcome,
      retry_count: Math.max(0, Math.round(detail.retryCount)),
      http_status: httpStatus,
      same_origin: sameOrigin,
      asset_path: assetPath,
      online: isNavigatorOnline(),
    });
  };

  const onWindowError = (event: Event) => {
    if (event.target && event.target !== window) {
      const resource = classifyResourceElement(event.target);
      if (resource) {
        handleAssetError({
          assetKind: resource.assetKind,
          url: resource.url,
          outcome: "failed",
          retryCount: 0,
        });
      }
      return;
    }
    const errEvent = event as ErrorEvent;
    const isCrossOriginScript = errEvent.message === "Script error." && !errEvent.error;
    handleRuntimeError({
      source: "window_error",
      error: errEvent.error,
      errorCode: isCrossOriginScript ? "script_error_cross_origin" : undefined,
      filename: errEvent.filename,
      lineno: errEvent.lineno,
      colno: errEvent.colno,
    });
  };

  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    handleRuntimeError({
      source: "unhandled_rejection",
      error: event.reason,
    });
  };

  const onSecurityPolicyViolation = (event: Event) => {
    const csp = event as SecurityPolicyViolationEvent;
    const origin = pageOrigin();
    const blockedOrigin = sanitizeCspBlockedOrigin(csp.blockedURI, origin);
    if (blockedOrigin === null) return;
    const directive = sanitizeCspDirective(csp.effectiveDirective);
    const dedup = guard.checkDedup("csp_violation", `${directive}|${blockedOrigin}`, Infinity);
    if (!dedup.allowed) return;
    if (!guard.consumeBudget("csp_violation")) return;

    let sameOriginSource = false;
    if (csp.sourceFile && origin) {
      try {
        sameOriginSource = new URL(csp.sourceFile, origin).origin === origin;
      } catch {
        sameOriginSource = false;
      }
    }

    report(`${eventPrefix}.csp_violation`, {
      ...getScopeProperties(),
      directive,
      blocked_origin: blockedOrigin,
      disposition: csp.disposition === "report" ? "report" : "enforce",
      same_origin_source: sameOriginSource,
    });
  };

  if (typeof window !== "undefined") {
    window.addEventListener("error", onWindowError, true);
    window.addEventListener("unhandledrejection", onUnhandledRejection);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("securitypolicyviolation", onSecurityPolicyViolation);
  }

  return {
    handleRuntimeError,
    handleAssetError,
    dispose() {
      disposed = true;
      if (typeof window !== "undefined") {
        window.removeEventListener("error", onWindowError, true);
        window.removeEventListener("unhandledrejection", onUnhandledRejection);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("securitypolicyviolation", onSecurityPolicyViolation);
      }
    },
  };
}
