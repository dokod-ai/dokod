import type { ContextUsage } from "@dokod/sdk";

export interface ContextUsageDetails {
  readonly usedTokens: number;
  readonly windowTokens: number;
  readonly percentage: number;
}

/** Return the same context-window numbers used by the composer indicator. */
export function contextUsageDetails(
  usage: ContextUsage | undefined,
): ContextUsageDetails | null {
  const usedTokens = Number(usage?.usedTokens ?? 0);
  const windowTokens = Number(usage?.windowTokens ?? 0);
  if (
    !Number.isFinite(usedTokens) ||
    !Number.isFinite(windowTokens) ||
    usedTokens < 0 ||
    windowTokens <= 0
  ) {
    return null;
  }
  return {
    usedTokens,
    windowTokens,
    percentage: Math.min(100, Math.round((usedTokens / windowTokens) * 100)),
  };
}
