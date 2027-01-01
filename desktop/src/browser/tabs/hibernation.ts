/**
 * Memory hibernation (discard) & eviction policy for local browser tabs.
 *
 * Prevents idle Renderers from staying resident for hours (the 0.0.7 ~123 MB
 * leak) while protecting active user tabs, recent Agent work, human handoffs,
 * audible media, and in-flight captures.
 */

export type TabMemoryState = "active" | "throttled" | "discarded";

export interface HibernationTabCandidate {
  readonly tabId: string;
  readonly url: string;
  readonly isEphemeral: boolean;
  readonly memoryState: TabMemoryState;
  readonly isForeground: boolean;
  readonly ownerKind: "none" | "agent" | "human";
  readonly hasPausedAgent: boolean;
  readonly isAudible: boolean;
  readonly lifecycleBusy: boolean;
  readonly lastActiveAt: number;
  readonly lastAgentActivityAt: number;
  readonly hiddenForMs: number;
}

export interface HibernationPolicy {
  readonly agentHoldMs: number;
  readonly blankCollapseMs: number;
  readonly hiddenIdleMs: number;
  readonly ephemeralIdleMs: number;
  readonly maxLiveUnprotectedTabs: number;
}

export const DEFAULT_HIBERNATION_POLICY: HibernationPolicy = {
  agentHoldMs: 30 * 60_000,
  blankCollapseMs: 30_000,
  hiddenIdleMs: 4 * 60 * 60_000,
  ephemeralIdleMs: 5 * 60_000,
  maxLiveUnprotectedTabs: 6,
};

export interface HibernationDecision {
  readonly tabId: string;
  readonly action: "discard" | "close";
  readonly reason:
    | "blank_collapsed"
    | "background_idle"
    | "ephemeral_idle"
    | "lru_cap";
}

export function isBlankUrl(url: string): boolean {
  const trimmed = url.trim();
  return trimmed === "" || trimmed === "about:blank";
}

// An Agent's private session ends on release or close, not when its rendering hold expires.
function closeOnEviction(tab: HibernationTabCandidate): boolean {
  return tab.isEphemeral && tab.ownerKind !== "agent";
}

export function isProtectedFromHibernation(
  tab: HibernationTabCandidate,
  panelVisible: boolean,
  now: number,
  policy: HibernationPolicy,
): boolean {
  if (tab.isForeground && panelVisible) return true;
  if (tab.ownerKind === "agent" && now - tab.lastAgentActivityAt < policy.agentHoldMs) return true;
  if (tab.ownerKind === "human" && tab.hasPausedAgent) return true;
  if (tab.isAudible) return true;
  if (tab.lifecycleBusy) return true;
  return false;
}

/**
 * Computes which live (`active` or `throttled`) tabs should be discarded or
 * closed at `now`. Pure function so it can be deterministically unit-tested.
 */
export function evaluateHibernation(
  tabs: readonly HibernationTabCandidate[],
  input: {
    readonly now: number;
    readonly panelVisible: boolean;
    readonly panelHiddenSince: number | null;
  },
  policy: HibernationPolicy = DEFAULT_HIBERNATION_POLICY,
): HibernationDecision[] {
  const decisions: HibernationDecision[] = [];
  const decided = new Set<string>();
  const remainingUnprotectedLive: HibernationTabCandidate[] = [];

  for (const tab of tabs) {
    if (tab.memoryState === "discarded") continue;
    if (isProtectedFromHibernation(tab, input.panelVisible, input.now, policy)) continue;

    const idleMs = Math.max(0, input.now - tab.lastActiveAt);

    if (closeOnEviction(tab)) {
      if (idleMs >= policy.ephemeralIdleMs) {
        decisions.push({ tabId: tab.tabId, action: "close", reason: "ephemeral_idle" });
        decided.add(tab.tabId);
        continue;
      }
      remainingUnprotectedLive.push(tab);
      continue;
    }

    // Close unused blank tabs after the panel collapses.
    if (!input.panelVisible && tab.ownerKind === "none" && isBlankUrl(tab.url)) {
      const hiddenFor =
        input.panelHiddenSince !== null ? Math.max(0, input.now - input.panelHiddenSince) : idleMs;
      if (Math.min(idleMs, hiddenFor) >= policy.blankCollapseMs) {
        decisions.push({ tabId: tab.tabId, action: "close", reason: "blank_collapsed" });
        decided.add(tab.tabId);
        continue;
      }
    }

    // Hidden time includes the Agent hold, but excludes system sleep.
    if (tab.hiddenForMs >= policy.hiddenIdleMs) {
      decisions.push({ tabId: tab.tabId, action: "discard", reason: "background_idle" });
      decided.add(tab.tabId);
      continue;
    }

    remainingUnprotectedLive.push(tab);
  }

  // Hard LRU cap on remaining unprotected live Renderers.
  if (remainingUnprotectedLive.length > policy.maxLiveUnprotectedTabs) {
    const oldestFirst = [...remainingUnprotectedLive].sort(
      (a, b) => a.lastActiveAt - b.lastActiveAt || a.tabId.localeCompare(b.tabId),
    );
    const excess = oldestFirst.length - policy.maxLiveUnprotectedTabs;
    for (let i = 0; i < excess; i += 1) {
      const victim = oldestFirst[i]!;
      if (decided.has(victim.tabId)) continue;
      decisions.push({
        tabId: victim.tabId,
        action: closeOnEviction(victim) ? "close" : "discard",
        reason: "lru_cap",
      });
    }
  }

  return decisions;
}
