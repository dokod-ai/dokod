export interface AgentRef {
  readonly computerId: string;
  readonly agentKey: string;
}
export function agentRefKey(ref: AgentRef): string {
  return JSON.stringify([ref.computerId, ref.agentKey]);
}
