import { DokodClientError, DokodServerError, type DokodErrorReason } from "@dokod/sdk";

const TRANSIENT_SERVER_REASONS: ReadonlySet<DokodErrorReason> = new Set([
  "UNAVAILABLE",
  "INTERNAL",
  "UNKNOWN",
  "RESOURCE_EXHAUSTED",
]);

/** True when a read failed due to a transient network or server error rather than a definitive refusal. */
export function isTransientReadError(error: unknown): boolean {
  if (error instanceof DokodServerError) {
    return TRANSIENT_SERVER_REASONS.has(error.reason);
  }
  if (error instanceof DokodClientError) {
    return error.kind !== "INVALID_INPUT" && error.kind !== "RESOURCE_NOT_FOUND";
  }
  return true;
}
