import type { Schemas } from "../transport/http.generated.js";
import type { DokodTransport } from "../transport/client.js";

export interface AssistantTimeZoneSettings {
  browserTimeZone: string;
  overrideTimeZone: string;
  effectiveTimeZone: string;
}

export interface AssistantTimeZoneClient {
  get(signal: AbortSignal): Promise<AssistantTimeZoneSettings>;
  update(
    patch: Partial<Pick<AssistantTimeZoneSettings, "browserTimeZone" | "overrideTimeZone">>,
    signal: AbortSignal,
  ): Promise<AssistantTimeZoneSettings>;
}

export function normalizeAssistantTimeZone(
  value: Schemas["dokod.v1.AssistantTimeZoneReply"] | null | undefined,
): AssistantTimeZoneSettings {
  return {
    browserTimeZone: value?.browserTimeZone ?? "",
    overrideTimeZone: value?.overrideTimeZone ?? "",
    effectiveTimeZone: value?.effectiveTimeZone ?? "",
  };
}

export function createAssistantTimeZoneClient({ api }: DokodTransport<"assistant">): AssistantTimeZoneClient {
  return {
    get: async signal => normalizeAssistantTimeZone(await api.getAssistantTimeZone(signal, { timeoutMs: 5_000 })),
    update: async (patch, signal) =>
      normalizeAssistantTimeZone(await api.saveAssistantTimeZone(signal, { body: patch, timeoutMs: 15_000 })),
  };
}
