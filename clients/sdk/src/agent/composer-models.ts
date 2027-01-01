/** Read-only metadata for the selected Agent release and execution configuration. */
export interface AgentComposerRequest {
  agentComputerId: string;
  agentKey: string;
  /** Omit for the Agent's own computer. */
  workspaceComputerId?: string;
  modelSourceId: string;
  model: string;
  cwd: string;
}
export interface AgentThreadPrewarmTarget {
  threadId: string;
}

export interface AgentComposerCommand {
  name: string;
  description: string;
  inputHint: string;
}
export interface AgentComposerOptions {
  commands: AgentComposerCommand[];
  /** False means discovery did not establish an authoritative command catalog. */
  commandsKnown: boolean;
  observedAt: string;
}
