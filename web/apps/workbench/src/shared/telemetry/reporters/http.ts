import { PLAN_UPGRADE_REASONS, type DokodErrorReason, type DokodRequestObservation } from "@dokod/sdk";
import { normalizeTelemetryCode, type TelemetryProperties } from "@dokod/telemetry";
import {
  isNavigatorOnline,
  normalizeEndpointTemplate,
  readNetworkType,
  type RuntimeTelemetryConfig,
  type TelemetryGuard,
} from "../guard.ts";

const SLOW_API_DEDUP_WINDOW_MS = 10_000;
const API_ERROR_DEDUP_WINDOW_MS = 30_000;

/** Expected server business codes that are normal product flows rather than stability faults. */
const EXPECTED_SERVER_BUSINESS_CODES: ReadonlySet<string> = new Set<DokodErrorReason>([
  "UNAUTHENTICATED",
  "INVALID_ARGUMENT",
  "NOT_FOUND",
  "ALREADY_EXISTS",
  ...PLAN_UPGRADE_REASONS,
]);

export interface HttpTelemetryOptions {
  readonly report: (name: string, properties: TelemetryProperties) => void;
  readonly guard: TelemetryGuard;
  readonly config: RuntimeTelemetryConfig;
  readonly getSurface: () => string | undefined;
}

/**
 * Splits global SDK HTTP observations into:
 * - `dokod.web.api_timing` (100% slow requests + sampled normal requests)
 * - `dokod.web.api_error` (client/network/timeout/5xx/unexpected server errors)
 */
export function createHttpTelemetry(options: HttpTelemetryOptions): (observation: DokodRequestObservation) => void {
  const { report, guard, config, getSurface } = options;

  return (obs) => {
    if (!config.runtimeEnabled || obs.outcome === "aborted") return;

    const endpoint = normalizeEndpointTemplate(obs.template);
    const method = obs.method.toUpperCase();
    const durationMs = Math.max(0, Math.round(obs.durationMs));
    const surface = getSurface();

    if (obs.outcome === "ok") {
      const isSlow = durationMs >= config.slowApiThresholdMs;
      if (isSlow) {
        const dedup = guard.checkDedup("api_timing_slow", `${method}:${endpoint}`, SLOW_API_DEDUP_WINDOW_MS);
        if (!dedup.allowed) return;
        if (!guard.consumeBudget("api_timing")) return;
        report("dokod.web.api_timing", {
          endpoint,
          method,
          http_status: obs.status,
          duration_ms: durationMs,
          is_write: obs.isWrite,
          sample_reason: "slow",
          sample_rate: 1,
          surface,
          network_type: readNetworkType(),
        });
        return;
      }
      if (!guard.shouldSample(config.apiTimingSampleRate)) return;
      if (!guard.consumeBudget("api_timing")) return;
      report("dokod.web.api_timing", {
        endpoint,
        method,
        http_status: obs.status,
        duration_ms: durationMs,
        is_write: obs.isWrite,
        sample_reason: "sampled",
        sample_rate: config.apiTimingSampleRate,
        surface,
        network_type: readNetworkType(),
      });
      return;
    }

    // Error branch: exclude expected auth/validation/plan-limit responses.
    const rawCode = (obs.errorCode ?? "").trim().toUpperCase();
    if (obs.status === 401 || rawCode === "UNAUTHENTICATED") return;
    if (
      obs.errorSource === "server" &&
      obs.status < 500 &&
      EXPECTED_SERVER_BUSINESS_CODES.has(rawCode)
    ) {
      return;
    }

    const errorCode = normalizeTelemetryCode(obs.errorCode) ?? "unknown";
    const errorSource = obs.errorSource ?? "client";
    const dedup = guard.checkDedup(
      "api_error",
      `${method}:${endpoint}:${errorCode}:${obs.status}`,
      API_ERROR_DEDUP_WINDOW_MS,
    );
    if (!dedup.allowed) return;
    if (!guard.consumeBudget("api_error")) return;

    report("dokod.web.api_error", {
      endpoint,
      method,
      error_source: errorSource,
      error_code: errorCode,
      http_status: obs.status,
      duration_ms: durationMs,
      is_write: obs.isWrite,
      uncertain: obs.uncertain,
      online: isNavigatorOnline(),
      surface,
    });
  };
}
