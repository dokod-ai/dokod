import { isLocalComputer } from "../../computer-directory/contract";

/** How a conversation the plan refuses goes on with the owner's Mac: over to an Agent there, or to setting one up. */
export type LocalHandoff =
  | { readonly kind: "switch"; readonly computerId: string; readonly agentKey: string; readonly name: string }
  | { readonly kind: "setUp"; readonly computerId: string; readonly name: string };

/**
 * The connected Mac this conversation can go on with, or null when none is. The main conversation can move to any of
 * them. A Task stays with its files, so only the Mac its Workspace is already on counts.
 */
export function localHandoff(
  thread: { readonly origin?: string; readonly agentKey: string; readonly workspaceComputerId: string },
  computers: readonly { readonly computerId: string; readonly kind: string; readonly status: string; readonly name: string }[],
  usableAgents: (computerId: string) => readonly string[],
): LocalHandoff | null {
  const macs = computers
    .filter(c => isLocalComputer(c.kind) && c.status === "ready")
    .filter(c => thread.origin === "router" || c.computerId === thread.workspaceComputerId)
    .map(c => ({ computerId: c.computerId, name: c.name, agents: usableAgents(c.computerId) }));
  const mac = macs.find(c => c.agents.includes(thread.agentKey)) ?? macs.find(c => c.agents.length > 0);
  if (mac) {
    const agentKey = mac.agents.includes(thread.agentKey) ? thread.agentKey : mac.agents[0]!;
    return { kind: "switch", computerId: mac.computerId, agentKey, name: mac.name };
  }
  return macs[0] ? { kind: "setUp", computerId: macs[0].computerId, name: macs[0].name } : null;
}
