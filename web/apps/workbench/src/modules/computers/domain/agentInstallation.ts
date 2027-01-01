import { actionPending, isInstalled, type AgentManagementState, type ReadonlyState } from "../../agent-management/contract";

/** How long an installed, signed-in first Agent may take to become usable. */
export const firstInstallReadyDeadlineMs = 60_000;

/** `computers` includes both cloud and local computers. */
export function accountAgentInstallation(
  computers: readonly { readonly computerId: string }[],
  state: ReadonlyState<Pick<AgentManagementState, "directory" | "agentsByComputer">>,
): "unknown" | "empty" | "installing" | "installed" {
  if (state.directory.phase !== "ready") return "unknown";
  let installing = false;
  for (const { computerId } of computers) {
    for (const agent of Object.values(state.agentsByComputer[computerId] ?? {})) {
      if (isInstalled(agent.management.state)) return "installed";
      if (
        (agent.operation.phase !== "idle" && agent.operation.kind === "install") ||
        (agent.action?.kind === "install" && actionPending(agent.action))
      ) installing = true;
    }
  }
  return installing ? "installing" : "empty";
}
