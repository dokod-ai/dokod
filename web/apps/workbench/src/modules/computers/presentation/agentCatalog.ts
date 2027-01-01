import type {
  AgentCatalogEntry,
  AgentManagementState,
  ReadonlyState,
} from "../../agent-management/contract";
import { compareAgentKeys } from "../../agent-management/domain/agentOrder";
import {
  actionPending,
  isInstalled,
} from "../../agent-management/domain/installation";

type AgentsByComputer = ReadonlyState<AgentManagementState>["agentsByComputer"];

export type ComputerAgentStatus = "installed" | "installing" | "available";

/** What one Agent kind looks like on one computer; a computer holds each kind at most once. */
export function computerAgentStatus(
  agentsByComputer: AgentsByComputer,
  computerId: string,
  agentKey: string,
): ComputerAgentStatus {
  const entry = agentsByComputer[computerId]?.[agentKey];
  if (!entry) return "available";
  if (isInstalled(entry.management.state)) return "installed";
  if (entry.operation.phase !== "idle" || actionPending(entry.action)) {
    return "installing";
  }
  return "available";
}

export interface AgentKindOption {
  readonly agentKey: string;
  readonly label: string;
}

/**
 * The Agent kinds a person can install: the server's product catalog plus any
 * additional kind a computer reported with an available release.
 */
export function installableAgentKinds(
  catalog: readonly AgentCatalogEntry[],
  computers: readonly { readonly computerId: string }[],
  agentsByComputer: AgentsByComputer,
  labelOf: (agentKey: string) => string,
): AgentKindOption[] {
  const keys = new Set<string>(catalog.map((entry) => entry.agentKey));
  for (const computer of computers) {
    for (const [agentKey, entry] of Object.entries(
      agentsByComputer[computer.computerId] ?? {},
    )) {
      if (entry.management.availableVersion) keys.add(agentKey);
    }
  }
  return [...keys]
    .sort((left, right) => compareAgentKeys(left, right, catalog))
    .map((agentKey) => ({ agentKey, label: labelOf(agentKey) }));
}

