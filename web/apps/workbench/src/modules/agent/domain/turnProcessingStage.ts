import type { Computer } from "@dokod/sdk";
import type { ConversationMessage } from "../contract";

export type TurnProcessingStage =
  | "waiting_reconnect"
  | "confirming_status"
  | "starting_computer"
  | "waking_computer"
  | "starting_agent"
  | "thinking";

/**
 * How long a brand-new session's first turn displays "Starting Agent…" before
 * advancing to the normal thinking label if the model itself is taking longer.
 */
export const FIRST_TURN_AGENT_STARTUP_WINDOW_MS = 6_000;

function isStartingCloudStatus(status: Computer["status"]): boolean {
  return status === "pending" || status === "creating" || status === "starting";
}

function isWakingCloudStatus(status: Computer["status"]): boolean {
  return status === "paused" || status === "pausing" || status === "waking";
}

function targetCloudComputers(
  computers: readonly Computer[],
  agentComputerId?: string,
  workspaceComputerId?: string,
): Computer[] {
  const ids = new Set<string>();
  if (agentComputerId) ids.add(agentComputerId);
  if (workspaceComputerId) ids.add(workspaceComputerId);
  if (ids.size === 0) return [];
  return computers.filter(
    (computer) => computer.kind === "cloud" && ids.has(computer.computerId),
  );
}

/**
 * True while a thread has never produced an assistant output or settled run yet,
 * so the first turn includes cold-starting the native Agent process and MCP tools.
 */
export function isFirstTurnAwaitingStartup(input: {
  readonly runStates: readonly string[];
  readonly messages: readonly Pick<ConversationMessage, "role">[];
  readonly hasMore?: boolean;
}): boolean {
  if (input.hasMore) return false;
  if (
    input.runStates.some(
      (state) => state !== "pending" && state !== "running" && state !== "cancel_requested",
    )
  ) {
    return false;
  }
  return input.messages.every((message) => message.role === "user");
}

/**
 * Classifies what the user is actually waiting on before the first model output
 * arrives so waking a sleeping Cloud Computer or cold-starting a new Agent
 * session is not hidden behind a generic "Thinking" label.
 */
export function resolveTurnProcessingStage(input: {
  readonly computers: readonly Computer[];
  readonly agentComputerId?: string;
  readonly workspaceComputerId?: string;
  readonly isFirstTurn: boolean;
  readonly startupWindowElapsed?: boolean;
  readonly recoveryState?: string;
}): TurnProcessingStage {
  if (input.recoveryState === "waiting_reconnect") {
    return "waiting_reconnect";
  }
  if (input.recoveryState === "confirming") {
    return "confirming_status";
  }
  const targets = targetCloudComputers(
    input.computers,
    input.agentComputerId,
    input.workspaceComputerId,
  );
  if (targets.some((computer) => isStartingCloudStatus(computer.status))) {
    return "starting_computer";
  }
  if (targets.some((computer) => isWakingCloudStatus(computer.status))) {
    return "waking_computer";
  }
  if (input.isFirstTurn && !input.startupWindowElapsed) {
    return "starting_agent";
  }
  return "thinking";
}
