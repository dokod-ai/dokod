import type { AgentHandoff, AssistantWorkSnapshot, HandoffMessageLocation, HandoffScope } from "../contract";

export interface HandoffsApiPort {
  /** Reads the handoffs of the scope's Router Runs and Tasks. */
  listSnapshot(routerConversationId: string, scope: HandoffScope, signal: AbortSignal): Promise<AssistantWorkSnapshot>;
  get(taskThreadId: string, signal: AbortSignal): Promise<AgentHandoff | null>;
  /** Locates the Task's latest Router message, or the one that sent `taskInputId`. */
  locate(taskThreadId: string, signal: AbortSignal, taskInputId?: string): Promise<HandoffMessageLocation | null>;
}
