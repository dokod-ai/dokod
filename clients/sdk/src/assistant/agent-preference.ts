import type { Schemas } from "../transport/http.generated.js";
import type { DokodTransport } from "../transport/client.js";

export interface ResolvedExecutionRecommendation {
  readonly computerId: string;
  readonly agentKey: string;
  readonly modelSourceId: string;
  readonly sourceKind: string;
  readonly model: string;
  readonly modelName: string;
  readonly reasoningEffort: string;
}

export interface ResolvedRoutingSlot {
  readonly slot: string;
  readonly execution: ResolvedExecutionRecommendation;
}

export interface ResolvedAgentRouting {
  readonly routerRecommended: ResolvedExecutionRecommendation | null;
  readonly fallbackTask: ResolvedExecutionRecommendation | null;
  readonly slots: readonly ResolvedRoutingSlot[];
}

export type UsageLimitRelayPolicy = "ask" | "auto_same_agent";

export interface AssistantAgentPreferenceInput {
  note: string;
  usageLimitRelayPolicy?: UsageLimitRelayPolicy;
}

export interface AssistantAgentPreference extends Required<AssistantAgentPreferenceInput> {
  resolved?: ResolvedAgentRouting | null;
}

export interface AssistantAgentPreferenceClient {
  get(signal: AbortSignal, options?: { savedOnly?: boolean }): Promise<AssistantAgentPreference>;
  save(
    value: AssistantAgentPreferenceInput,
    signal: AbortSignal,
  ): Promise<AssistantAgentPreference>;
}

function normalizeExecution(
  value: Schemas["dokod.v1.ResolvedExecutionRecommendation"] | null | undefined,
): ResolvedExecutionRecommendation | null {
  if (!value?.agentKey || !value?.modelSourceId || !value?.model) {
    return null;
  }
  return {
    computerId: value.computerId ?? "",
    agentKey: value.agentKey,
    modelSourceId: value.modelSourceId,
    sourceKind: value.sourceKind ?? "",
    model: value.model,
    modelName: value.modelName || value.model,
    reasoningEffort: value.reasoningEffort ?? "",
  };
}

function normalizeResolved(
  value: Schemas["dokod.v1.ResolvedAgentRouting"] | null | undefined,
): ResolvedAgentRouting | null {
  if (!value) return null;
  const routerRecommended = normalizeExecution(value.routerRecommended);
  const fallbackTask = normalizeExecution(value.fallbackTask);
  const slots: ResolvedRoutingSlot[] = [];
  for (const rawSlot of value.slots ?? []) {
    const execution = normalizeExecution(rawSlot?.execution);
    if (rawSlot?.slot && execution) {
      slots.push({ slot: rawSlot.slot, execution });
    }
  }
  if (!routerRecommended && !fallbackTask && slots.length === 0) {
    return null;
  }
  return { routerRecommended, fallbackTask, slots };
}

export function normalizeAssistantAgentPreference(
  value: Schemas["dokod.v1.AssistantAgentPreferenceReply"] | null | undefined,
): AssistantAgentPreference {
  return {
    note: value?.note ?? "",
    usageLimitRelayPolicy: value?.usageLimitRelayPolicy === "auto_same_agent" ? "auto_same_agent" : "ask",
    resolved: normalizeResolved(value?.resolved),
  };
}

export function createAssistantAgentPreferenceClient({ api }: DokodTransport<"assistant">): AssistantAgentPreferenceClient {
  return {
    get: async (signal, options) =>
      normalizeAssistantAgentPreference(await api.getAssistantAgentPreference(signal, { query: { savedOnly: options?.savedOnly }, timeoutMs: 8_000 })),
    save: async (value, signal) => {
      const payload: Schemas["dokod.v1.SaveAssistantAgentPreferenceRequest"] = {
        note: value.note,
        usageLimitRelayPolicy: value.usageLimitRelayPolicy,
      };
      return normalizeAssistantAgentPreference(
        await api.saveAssistantAgentPreference(signal, { body: payload, timeoutMs: 8_000 }),
      );
    },
  };
}
