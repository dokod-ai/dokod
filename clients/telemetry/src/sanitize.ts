export type TelemetryPrimitive = string | number | boolean;
export type TelemetryProperties = Record<string, TelemetryPrimitive | undefined>;

const MAX_STRING_LEN = 256;
const SAFE_CODE_RE = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;
const SAFE_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

export const DATAFINDER_RESERVED_KEYS: ReadonlySet<string> = new Set([
  "",
  "event",
  "event_name",
  "event_id",
  "app_id",
  "user_id",
  "user_unique_id",
  "session_id",
  "web_id",
  "device_id",
  "account_id",
  "local_time_ms",
  "datetime",
  "timestamp",
  "params",
]);

export function isAllowedTelemetryPropertyKey(key: string): boolean {
  const lower = key.toLowerCase();
  return !DATAFINDER_RESERVED_KEYS.has(lower) && !key.startsWith("$") && !key.startsWith("__");
}

/** Rounds finite durations into non-negative integer milliseconds. */
export function normalizeDurationMs(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.round(value));
}

/** Normalizes a failure code or reason into a bounded lowercase token (never raw messages). */
export function normalizeTelemetryCode(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  if (!normalized || !SAFE_CODE_RE.test(normalized)) return undefined;
  return normalized;
}

/** Normalizes an opaque correlation identifier into a bounded safe ASCII token. */
export function normalizeOpaqueId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || !SAFE_ID_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function sanitizeTelemetryValue(value: unknown): TelemetryPrimitive | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    return trimmed.length > MAX_STRING_LEN ? trimmed.slice(0, MAX_STRING_LEN) : trimmed;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "boolean") {
    return value;
  }
  return undefined;
}

/**
 * Single sanitization entry point for mutable common-property bags.
 * Passing `undefined` (or an invalid value) deletes the key; reserved keys are ignored.
 */
export function mergeSanitizedCommonProperties(
  target: Record<string, TelemetryPrimitive>,
  properties: TelemetryProperties,
): void {
  for (const [key, value] of Object.entries(properties)) {
    if (!isAllowedTelemetryPropertyKey(key)) continue;
    if (value === undefined) {
      delete target[key];
      continue;
    }
    const sanitized = sanitizeTelemetryValue(value);
    if (sanitized !== undefined) {
      target[key] = sanitized;
    } else {
      delete target[key];
    }
  }
}

/** Common properties win over an event's own, as in the Server's reporter. */
export function sanitizeTelemetryProperties(
  eventName: string,
  raw: TelemetryProperties | undefined,
  common: Readonly<Record<string, TelemetryPrimitive>>,
  onReservedKeyDropped?: (key: string, eventName: string) => void,
): Record<string, TelemetryPrimitive> {
  const out: Record<string, TelemetryPrimitive> = {};
  for (const [key, value] of Object.entries(raw ?? {})) {
    if (value === undefined) continue;
    if (!isAllowedTelemetryPropertyKey(key)) {
      try {
        onReservedKeyDropped?.(key, eventName);
      } catch {
        // Ignore callback failures.
      }
      continue;
    }
    const sanitized = sanitizeTelemetryValue(value);
    if (sanitized !== undefined) {
      out[key] = sanitized;
    }
  }
  return { ...out, ...common };
}
