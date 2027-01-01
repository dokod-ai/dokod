import type { Computer, ManagedAgentState } from "../../agent-management/contract";
import { actionPending, isInstalled, isSelectable } from "../../agent-management/contract";

/** Cloud Computers are provisioned by dokod. */
export type ComputerTab = "agents";

export interface ComputerIdentity {
  readonly computerId: string;
  readonly status: string;
  /** Set when the last start failed; the record then is not a live start. */
  readonly startupErrorCode?: string;
}

export type ComputerPresence = "online" | "starting" | "offline" | "unknown";

/** The computer record exists and its sandbox is still coming up. */
export function computerBooting(computer: ComputerIdentity): boolean {
  return (
    (computer.status === "pending" || computer.status === "creating" || computer.status === "starting") &&
    !computer.startupErrorCode
  );
}

/**
 * `known` is false while the computer directory has no confirmed observation.
 * A start that already failed is not starting: the computer is offline and a
 * computer operation needs the wake confirmation again.
 */
export function computerPresence(
  computer: ComputerIdentity,
  known: boolean,
): ComputerPresence {
  if (!known) return "unknown";
  if (computer.status === "ready") return "online";
  if (computerBooting(computer)) return "starting";
  return "offline";
}

type AgentReadinessEntry = Pick<
  ManagedAgentState,
  "management" | "availability" | "operation" | "action" | "sourceSummary"
>;

/** Installed, reported available and not being uninstalled; says nothing about its model sources. */
export function isAgentInstalledAndAvailable(entry: AgentReadinessEntry): boolean {
  if (!isInstalled(entry.management.state)) return false;
  if (!entry.availability || !isSelectable(entry)) return false;
  if (entry.operation.phase === "submitting" && entry.operation.kind === "uninstall") {
    return false;
  }
  if (
    actionPending(entry.action) &&
    (entry.action.kind === "uninstall" || entry.action.phase === "uninstalling")
  ) {
    return false;
  }
  return true;
}

export function isReadyAgent(entry: AgentReadinessEntry): boolean {
  return (
    isAgentInstalledAndAvailable(entry) &&
    (entry.management.account === "signed_in" ||
      entry.sourceSummary.some((source) => source.kind === "api"))
  );
}

/** Counts installed and currently available Agents across the account's computers. */
export function countReadyAgents(
  computers: readonly Pick<Computer, "computerId">[],
  agentsByComputer: Readonly<
    Record<string, Readonly<Record<string, AgentReadinessEntry>>>
  >,
): number {
  let count = 0;
  for (const computer of computers) {
    const entries = agentsByComputer[computer.computerId];
    if (!entries) continue;
    for (const entry of Object.values(entries)) {
      if (isReadyAgent(entry)) {
        count += 1;
      }
    }
  }
  return count;
}

