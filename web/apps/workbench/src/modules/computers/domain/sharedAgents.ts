import type { AgentManagementState, ManagedAgentState, ReadonlyState } from "../../agent-management/contract";
import { computerOnline } from "../../agent-management/contract";
import { isLocalComputer } from "../../computer-directory/contract";
import { isAgentInstalledAndAvailable, isReadyAgent } from "./computer";

export interface SharedAgents {
  /** Usable Agent kinds, each counted once however many computers hold it. */
  readonly agentKeys: readonly string[];
  /** Total usable Agent instances across reachable computers. */
  readonly count: number;
  /** The computers holding them, in the order given. */
  readonly hosts: readonly {
    readonly computerId: string;
    readonly agentKeys: readonly string[];
  }[];
  /** Some computer can't be operated right now. */
  readonly someOffline: boolean;
}

/** Statuses in which dispatch can run work on a Cloud Computer, waking it when needed. */
const EXECUTABLE_CLOUD_STATUSES = new Set(["ready", "starting", "waking", "paused", "pausing"]);

/** An official account nobody has observed yet counts as usable: a sleeping computer verifies it on dispatch. */
function isAgentUsable(entry: ReadonlyState<ManagedAgentState>): boolean {
  return (
    isReadyAgent(entry) ||
    (isAgentInstalledAndAvailable(entry) &&
      entry.management.account !== "signed_out" &&
      entry.sourceSummary.some((source) => source.kind === "official_subscription"))
  );
}

/**
 * The Agents the account can use from any of its reachable computers. A sleeping
 * Cloud Computer counts, since dispatch wakes it; a failed or lost one never runs
 * work, and an offline Mac can't be woken.
 */
export function sharedAgents(
  computers: readonly {
    readonly computerId: string;
    readonly kind: string;
    readonly status: string;
  }[],
  agentsByComputer: ReadonlyState<AgentManagementState>["agentsByComputer"],
  compareKeys: (left: string, right: string) => number,
): SharedAgents {
  const reachable = computers.filter((computer) =>
    isLocalComputer(computer.kind)
      ? computerOnline(computer)
      : EXECUTABLE_CLOUD_STATUSES.has(computer.status),
  );
  const hosts = reachable
    .map(({ computerId }) => ({
      computerId,
      agentKeys: Object.entries(agentsByComputer[computerId] ?? {})
        .filter(([, entry]) => isAgentUsable(entry))
        .map(([agentKey]) => agentKey)
        .sort(compareKeys),
    }))
    .filter((host) => host.agentKeys.length > 0);
  return {
    agentKeys: [...new Set(hosts.flatMap((host) => host.agentKeys))].sort(compareKeys),
    count: hosts.reduce((total, host) => total + host.agentKeys.length, 0),
    hosts,
    someOffline: reachable.length < computers.length,
  };
}
