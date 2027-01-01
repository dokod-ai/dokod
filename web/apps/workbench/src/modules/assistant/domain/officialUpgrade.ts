import {
  agentDisplayName,
  compareAgentKeys,
  isInstalled,
  type AgentManagementService,
  type AgentManagementState,
  type ReadonlyState,
} from "../../agent-management/contract";

export interface OfficialUpgradeTarget {
  readonly computerId: string;
  readonly agentKey: string;
}

export interface RouterOfficialCandidate {
  readonly computerId: string;
  readonly agentKey: string;
  readonly label: string;
  readonly installed: boolean;
  readonly signedIn: boolean;
  readonly sameComputer: boolean;
}

/**
 * Collects official subscription candidates for the Router purely from dokod's
 * saved computer directory snapshot. Never wakes or probes any sandbox.
 */
export function collectRouterOfficialCandidates(
  management: AgentManagementService,
  managementState: ReadonlyState<AgentManagementState>,
  computers: readonly { readonly computerId: string }[],
  routerComputerId: string,
): RouterOfficialCandidate[] {
  const catalog = managementState.directory.catalog;
  const catalogKeys = new Set(catalog.map((entry) => entry.agentKey));
  const result: RouterOfficialCandidate[] = [];
  const seen = new Set<string>();
  const resolveLabel = (computerId: string, agentKey: string): string => {
    try {
      return management.agent({ computerId, agentKey }).label || agentDisplayName(agentKey, undefined, catalog);
    } catch {
      return agentDisplayName(agentKey, undefined, catalog);
    }
  };

  for (const computer of computers) {
    const sameComputer = computer.computerId === routerComputerId;
    const entries = managementState.agentsByComputer[computer.computerId] ?? {};
    const keys = Object.keys(entries).sort((left, right) => compareAgentKeys(left, right, catalog));
    for (const agentKey of keys) {
      const entry = entries[agentKey];
      if (!entry) continue;
      const installed = isInstalled(entry.management.state);
      const signedIn = installed && entry.management.account === "signed_in";

      if (installed) {
        // Cross-computer candidates are only surfaced when already signed in.
        if (!sameComputer && !signedIn) continue;
      } else {
        // Only offer installing missing official-subscription Agents on the Router's own computer.
        if (!sameComputer) continue;
        if (!entry.management.availableVersion || (catalogKeys.size > 0 && !catalogKeys.has(agentKey))) {
          continue;
        }
      }

      const key = `${computer.computerId}/${agentKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({
        computerId: computer.computerId,
        agentKey,
        label: resolveLabel(computer.computerId, agentKey),
        installed,
        signedIn,
        sameComputer,
      });
    }
  }

  return result.sort((left, right) => {
    if (left.sameComputer !== right.sameComputer) return left.sameComputer ? -1 : 1;
    if (left.signedIn !== right.signedIn) return left.signedIn ? -1 : 1;
    if (left.installed !== right.installed) return left.installed ? -1 : 1;
    return compareAgentKeys(left.agentKey, right.agentKey, catalog);
  });
}
