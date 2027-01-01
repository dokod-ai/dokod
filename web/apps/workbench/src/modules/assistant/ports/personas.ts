import type {
  AssistantCustomPersona,
  AssistantPersonaPreset,
  AssistantPersonasState,
  SaveCustomPersonaInput,
} from "@dokod/sdk";

export type {
  AssistantCustomPersona,
  AssistantPersonaPreset,
  AssistantPersonasState,
  SaveCustomPersonaInput,
};

export interface AssistantPersonasPort {
  get(signal: AbortSignal): Promise<AssistantPersonasState>;
  select(personaId: string, signal: AbortSignal): Promise<AssistantPersonasState>;
  saveCustom(input: SaveCustomPersonaInput, signal: AbortSignal): Promise<AssistantPersonasState>;
  deleteCustom(personaId: string, signal: AbortSignal): Promise<AssistantPersonasState>;
}
