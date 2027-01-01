import type { AgentManagementState, ReadonlyState } from "../contract";
import type { Availability } from "@dokod/sdk";
export type { Availability } from "@dokod/sdk";

export function isSelectable(agent: {
  readonly availability: Availability;
}): boolean {
  return agent.availability.status === "available";
}

/** A directory snapshot is enough for guidance. Never start a login or fetch a catalog. */
export function agentSetupProgress(
  computers: readonly { readonly computerId: string }[],
  directory: ReadonlyState<Pick<AgentManagementState, "agentsByComputer">>,
) {
  let agentInstalled = false;
  for (const computer of computers) {
    for (const agent of Object.values(directory.agentsByComputer[computer.computerId] ?? {})) {
      if (agent.management.state !== "installed") continue;
      agentInstalled = true;
      if (!isSelectable(agent)) continue;
      if (
        agent.management.account === "signed_in" ||
        agent.sourceSummary.some(source => source.kind === "api")
      ) {
        return { agentInstalled, agentReady: true };
      }
    }
  }
  return { agentInstalled, agentReady: false };
}
