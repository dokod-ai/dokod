/**
 * After a delivered stop the Run settles through the Agent service's report; past
 * this bound without settlement the outcome is unknown and the user may stop again.
 */
export const STOP_SETTLE_MS = 120_000;

export type StopOutcome = "" | "stopping" | "unknown";

export function stopOutcome(runState: string | undefined, requestedAtMs: number | undefined, nowMs: number): StopOutcome {
  if (runState === "cancel_requested") {
    if (requestedAtMs !== undefined && nowMs - requestedAtMs >= STOP_SETTLE_MS) return "unknown";
    return "stopping";
  }
  if (requestedAtMs === undefined || (runState !== "running" && runState !== "pending")) return "";
  if (nowMs - requestedAtMs >= STOP_SETTLE_MS) return "unknown";
  return "stopping";
}

/**
 * What the composer shows of the open Run's stop. Server records it, so
 * `stopRequested` holds on every page and after a reload. While the Run's
 * computer is away the stop waits for its return, however long that takes, and
 * asking again would change nothing.
 */
export function stopDisplay(input: {
  readonly outcome: StopOutcome;
  readonly stopRequested: boolean;
  readonly waitState?: string;
}): { readonly stopping: boolean; readonly waitsForComputer: boolean; readonly retryable: boolean } {
  const waitsForComputer = input.stopRequested && input.waitState === "waiting_reconnect";
  return {
    stopping: input.stopRequested || input.outcome === "stopping",
    waitsForComputer,
    retryable: input.outcome === "unknown" && !waitsForComputer,
  };
}
