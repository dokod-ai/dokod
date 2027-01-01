import type { Schemas } from "../transport/http.generated.js";
import type { DokodTransport } from "../transport/client.js";

export interface AssistantPersonaPreset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly prompt: string;
}

export interface AssistantCustomPersona {
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly updatedAt: string;
}

export interface AssistantPersonasState {
  readonly activePersonaId: string;
  readonly presets: readonly AssistantPersonaPreset[];
  readonly customPersonas: readonly AssistantCustomPersona[];
}

export interface SaveCustomPersonaInput {
  readonly id?: string;
  readonly name: string;
  readonly prompt: string;
}

export interface AssistantPersonasClient {
  get(signal: AbortSignal): Promise<AssistantPersonasState>;
  select(personaId: string, signal: AbortSignal): Promise<AssistantPersonasState>;
  saveCustom(input: SaveCustomPersonaInput, signal: AbortSignal): Promise<AssistantPersonasState>;
  deleteCustom(personaId: string, signal: AbortSignal): Promise<AssistantPersonasState>;
}

export function normalizeAssistantPersonasState(
  value: Schemas["dokod.v1.AssistantPersonasReply"] | null | undefined,
): AssistantPersonasState {
  const presets: AssistantPersonaPreset[] = [];
  for (const item of value?.presets ?? []) {
    if (!item?.id) continue;
    presets.push({
      id: item.id,
      name: item.name ?? "",
      description: item.description ?? "",
      prompt: item.prompt ?? "",
    });
  }
  const customPersonas: AssistantCustomPersona[] = [];
  for (const item of value?.customPersonas ?? []) {
    if (!item?.id) continue;
    customPersonas.push({
      id: item.id,
      name: item.name ?? "",
      prompt: item.prompt ?? "",
      updatedAt: item.updatedAt ?? "",
    });
  }
  return {
    activePersonaId: value?.activePersonaId ?? "",
    presets,
    customPersonas,
  };
}

export function createAssistantPersonasClient({
  api,
}: DokodTransport<"assistant">): AssistantPersonasClient {
  return {
    get: async (signal) =>
      normalizeAssistantPersonasState(
        await api.getAssistantPersonas(signal, { timeoutMs: 10_000 }),
      ),
    select: async (personaId, signal) =>
      normalizeAssistantPersonasState(
        await api.selectAssistantPersona(signal, {
          body: { personaId },
          timeoutMs: 10_000,
        }),
      ),
    saveCustom: async (input, signal) =>
      normalizeAssistantPersonasState(
        await api.saveCustomPersona(signal, {
          body: {
            id: input.id ?? "",
            name: input.name,
            prompt: input.prompt,
          },
          timeoutMs: 10_000,
        }),
      ),
    deleteCustom: async (personaId, signal) =>
      normalizeAssistantPersonasState(
        await api.deleteCustomPersona(signal, {
          path: { personaId },
          timeoutMs: 10_000,
        }),
      ),
  };
}
