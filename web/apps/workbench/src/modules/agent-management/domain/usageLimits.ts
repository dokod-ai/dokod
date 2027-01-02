import type { AgentUsageWindow } from "./models";

export type UsageQuotaLevel = "normal" | "warn" | "low";

const KIND_ORDER: Record<string, number> = {
  session: 0,
  weekly: 1,
  monthly: 2,
};

export function clampUsagePercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

/** Exact remaining percentage (0..100) derived from API `usedPercent`. */
export function remainingUsagePercent(usedPercent: number): number {
  return clampUsagePercent(100 - clampUsagePercent(usedPercent));
}

/** Rounded integer remaining percentage (0..100) for text and meter ARIA values. */
export function displayRemainingPercent(usedPercent: number): number {
  return Math.round(remainingUsagePercent(usedPercent));
}

/**
 * Thresholds on displayed remaining percentage:
 * - <= 10%: low / danger
 * - <= 30%: warning
 * - > 30%: healthy / normal
 */
export function usageRemainingLevel(remainingPercent: number): UsageQuotaLevel {
  if (remainingPercent <= 10) return "low";
  if (remainingPercent <= 30) return "warn";
  return "normal";
}

function normalizedScope(window: AgentUsageWindow): string {
  return window.scope?.trim().toLowerCase() ?? "";
}

/** A global cap blocks the subscription. Model-specific caps only block their own group. */
export function hasRemainingOfficialQuota(windows: readonly AgentUsageWindow[], now: number): boolean {
  const scopes = new Set<string>();
  const exhausted = new Set<string>();
  for (const window of windows) {
    const scope = normalizedScope(window);
    if (scope) scopes.add(scope);
    if (remainingUsagePercent(window.usedPercent) > 0) continue;
    if (window.resetsAt && Date.parse(window.resetsAt) <= now) continue;
    if (!scope) return false;
    exhausted.add(scope);
  }
  return scopes.size === 0 || exhausted.size < scopes.size;
}

function isAntigravityGeminiWindow(window: AgentUsageWindow): boolean {
  const scope = normalizedScope(window);
  if (scope) return scope.includes("gemini");
  return window.id.trim().toLowerCase().startsWith("gemini");
}

function shouldPrioritizeGemini(
  windows: readonly AgentUsageWindow[],
  agentKey?: string,
): boolean {
  if (agentKey?.trim().toLowerCase() === "antigravity") return true;
  if (windows.length === 0) return false;
  return (
    windows.every((w) => normalizedScope(w) !== "") &&
    windows.some(isAntigravityGeminiWindow)
  );
}

function windowScopeTier(
  window: AgentUsageWindow,
  prioritizeGemini: boolean,
): 0 | 1 | 2 {
  if (normalizedScope(window) === "") return 0;
  if (prioritizeGemini && isAntigravityGeminiWindow(window)) return 1;
  return 2;
}

function windowKindRank(kind: string): number {
  return kind in KIND_ORDER ? KIND_ORDER[kind] : 3;
}

function pickLowestRemaining(
  windows: readonly AgentUsageWindow[],
): AgentUsageWindow {
  return windows.reduce((best, current) =>
    remainingUsagePercent(current.usedPercent) <
    remainingUsagePercent(best.usedPercent)
      ? current
      : best,
  );
}

/**
 * Orders official-account quota windows by subscription priority and cadence:
 * 1. Main subscription group first: unscoped windows, or Gemini Models for Antigravity.
 * 2. Secondary/bonus scoped groups below, keeping windows of the same scope grouped
 *    in their first-seen order.
 * 3. Within each group: session (e.g. 5h) -> weekly -> monthly -> other.
 */
export function orderUsageWindows(
  windows: readonly AgentUsageWindow[],
  agentKey?: string,
): readonly AgentUsageWindow[] {
  if (windows.length <= 1) return [...windows];
  const prioritizeGemini = shouldPrioritizeGemini(windows, agentKey);
  const scopeFirstSeen = new Map<string, number>();
  windows.forEach((w, index) => {
    const scope = normalizedScope(w);
    if (!scopeFirstSeen.has(scope)) scopeFirstSeen.set(scope, index);
  });

  return windows
    .map((window, index) => ({
      window,
      index,
      tier: windowScopeTier(window, prioritizeGemini),
      scopeOrder: scopeFirstSeen.get(normalizedScope(window)) ?? index,
      kindRank: windowKindRank(window.kind),
    }))
    .sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.scopeOrder !== b.scopeOrder) return a.scopeOrder - b.scopeOrder;
      if (a.kindRank !== b.kindRank) return a.kindRank - b.kindRank;
      const aMin = a.window.windowMinutes ?? 0;
      const bMin = b.window.windowMinutes ?? 0;
      if (aMin > 0 && bMin > 0 && aMin !== bMin) return aMin - bMin;
      return a.index - b.index;
    })
    .map((entry) => entry.window);
}

/**
 * Selects up to 2 windows for the compact Agent card summary pill (preferring
 * session + weekly from the main subscription group before bonus/scoped groups).
 */
export function selectCompactUsageWindows(
  windows: readonly AgentUsageWindow[],
  agentKey?: string,
): readonly AgentUsageWindow[] {
  const ordered = orderUsageWindows(windows, agentKey);
  if (ordered.length <= 2) return ordered;

  const prioritizeGemini = shouldPrioritizeGemini(ordered, agentKey);
  const topTier = windowScopeTier(ordered[0], prioritizeGemini);
  const primary =
    topTier < 2
      ? ordered.filter((w) => windowScopeTier(w, prioritizeGemini) === topTier)
      : [];

  const pickBest = (kind: string): AgentUsageWindow | null => {
    const primaryMatches = primary.filter((w) => w.kind === kind);
    if (primaryMatches.length > 0) return pickLowestRemaining(primaryMatches);
    const matches = ordered.filter((w) => w.kind === kind);
    if (matches.length > 0) return pickLowestRemaining(matches);
    return null;
  };

  const selected: AgentUsageWindow[] = [];
  const pushUnique = (window: AgentUsageWindow | null) => {
    if (window && !selected.some((existing) => existing.id === window.id)) {
      selected.push(window);
    }
  };

  pushUnique(pickBest("session"));
  pushUnique(pickBest("weekly"));

  if (selected.length < 2) {
    for (const window of primary) {
      if (selected.length >= 2) break;
      pushUnique(window);
    }
  }

  if (selected.length < 2) {
    const rest = ordered
      .filter((w) => !selected.some((existing) => existing.id === w.id))
      .sort(
        (a, b) =>
          remainingUsagePercent(a.usedPercent) -
          remainingUsagePercent(b.usedPercent),
      );
    for (const window of rest) {
      if (selected.length >= 2) break;
      selected.push(window);
    }
  }

  return selected;
}

/**
 * Picks the summary window shown when the usage well is folded: the lowest
 * remaining window within the main subscription group (or across all windows
 * when no main group is distinguished).
 */
export function selectFoldSummaryWindow(
  windows: readonly AgentUsageWindow[],
  agentKey?: string,
): AgentUsageWindow | null {
  const ordered = orderUsageWindows(windows, agentKey);
  if (ordered.length === 0) return null;

  const prioritizeGemini = shouldPrioritizeGemini(ordered, agentKey);
  const topTier = windowScopeTier(ordered[0], prioritizeGemini);
  const candidates =
    topTier < 2
      ? ordered.filter((w) => windowScopeTier(w, prioritizeGemini) === topTier)
      : ordered;

  return pickLowestRemaining(candidates);
}
