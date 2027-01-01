/** Capitalizes lowercase plan slugs such as "pro" or "plus" while preserving explicit casing. */
export function formatPlanBadge(plan: string): string {
  const trimmed = plan.trim();
  if (!trimmed) return "";
  if (trimmed === trimmed.toLowerCase()) {
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }
  return trimmed;
}

/** Whether a formatted official subscription plan uses the elevated tier styling. */
export function isAccentPlan(planLabel: string): boolean {
  return /max|ultra|enterprise/i.test(planLabel);
}
