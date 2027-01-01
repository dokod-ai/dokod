import type { PlanLimit } from "@dokod/sdk";

/** What one plan tier allows of Cloud Computers kept at once; 0 for no limit. */
export interface RetainedTier {
  readonly plan: string;
  readonly maxRetained: number;
}

/**
 * The plan limit an account keeping `kept` Cloud Computers would meet by creating one more, with the cheapest tier, in
 * published order, that lifts it. Null while there is room or the plan is unknown; the server still decides.
 */
export function retainedLimit(tiers: readonly RetainedTier[], plan: string | undefined, kept: number): PlanLimit | null {
  const at = tiers.findIndex(tier => tier.plan === plan);
  const current = tiers[at];
  if (!current || current.maxRetained <= 0 || kept < current.maxRetained) return null;
  const lifts = tiers.slice(at + 1).find(tier => tier.maxRetained <= 0 || tier.maxRetained > kept);
  return {
    kind: "retained",
    plan: current.plan,
    limit: current.maxRetained,
    requiredPlan: lifts?.plan ?? "",
    requiredLimit: lifts?.maxRetained ?? 0,
  };
}
