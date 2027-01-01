import type { AgentDraftService } from "../../agent/contract";
import type { AssistantDraftComputerChoice, AssistantDraftChoice } from "../contract";

/** Borrows the ordinary Workbench draft owner; there is no create/Ensure/send port. */
export interface AssistantDraftPort {
  computers(signal: AbortSignal): Promise<readonly AssistantDraftComputerChoice[]>;
  preferredComputer(): string;
  agents(computerId: string): readonly AssistantDraftChoice[];
  agent(computerId: string, agentKey?: string): AgentDraftService | null;
  /** The exact Agent, without recording it as the computer's preferred Tasks Agent. */
  retainedAgent(computerId: string, agentKey: string): AgentDraftService | null;
  pendingAgent(): AgentDraftService | null;
  openComputers(): void;
}
