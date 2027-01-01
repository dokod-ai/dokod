import { proxy } from "valtio";

interface AgentSpotlightState {
  agentRefKey: string;
  nonce: number;
}

/** Transient UI spotlight trigger when locating a specific Agent card. */
export const agentSpotlightStore = proxy<AgentSpotlightState>({
  agentRefKey: "",
  nonce: 0,
});

export function requestAgentSpotlight(agentRefKey: string): void {
  if (!agentRefKey) return;
  agentSpotlightStore.agentRefKey = agentRefKey;
  agentSpotlightStore.nonce += 1;
}

export function clearAgentSpotlight(nonce?: number): void {
  if (nonce !== undefined && agentSpotlightStore.nonce !== nonce) return;
  agentSpotlightStore.agentRefKey = "";
}
