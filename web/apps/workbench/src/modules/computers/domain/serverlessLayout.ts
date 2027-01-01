import {
  computerOnline,
  type AgentManagementState,
  type Computer,
  type ReadonlyState,
} from "../../agent-management/contract";
import { computerAgentStatus } from "../presentation/agentCatalog";
import { computerBooting } from "./computer";

type AgentsByComputer = ReadonlyState<AgentManagementState>["agentsByComputer"];

/**
 * Cloud Computers that do not yet have `agentKey` installed or installing, ordered with
 * running computers ahead of sleeping computers. Booting computers are excluded until ready.
 */
export function availableCloudComputersForAgent(
  agentKey: string,
  cloudComputers: readonly Computer[],
  agentsByComputer: AgentsByComputer,
): Computer[] {
  return cloudComputers
    .filter(
      (computer) =>
        !computerBooting(computer) &&
        computerAgentStatus(agentsByComputer, computer.computerId, agentKey) === "available",
    )
    .sort((left, right) => Number(computerOnline(right)) - Number(computerOnline(left)));
}

export type CloudInstallRoute =
  | { readonly kind: "create_new" }
  | { readonly kind: "install_direct"; readonly computer: Computer }
  | { readonly kind: "all_full" };

/**
 * Forward decision when clicking "Install" for a cloud Agent:
 * - 0 Cloud Computers -> create a cloud computer and install the selected Agent
 * - >= 1 available Cloud Computer -> install directly on `preferredComputerId` when available,
 *   otherwise on the best available one (running computers first; sleeping computers wake
 *   without extra confirmation)
 * - 0 available Cloud Computers (all full) -> inline confirmation to create & install
 */
export function resolveCloudInstallRoute(
  agentKey: string,
  cloudComputers: readonly Computer[],
  agentsByComputer: AgentsByComputer,
  preferredComputerId?: string,
): CloudInstallRoute {
  if (cloudComputers.length === 0) {
    return { kind: "create_new" };
  }
  const available = availableCloudComputersForAgent(agentKey, cloudComputers, agentsByComputer);
  if (preferredComputerId) {
    const preferred = available.find((computer) => computer.computerId === preferredComputerId);
    if (preferred) {
      return { kind: "install_direct", computer: preferred };
    }
  }
  if (available.length >= 1) {
    return { kind: "install_direct", computer: available[0]! };
  }
  return { kind: "all_full" };
}

