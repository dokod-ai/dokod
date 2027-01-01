import type { Schemas } from "../transport/http.generated.js";
import type { DokodTransport } from "../transport/client.js";

export interface AssistantLocaleSettings {
  /** The account's language, shared by every client; empty until one has saved it. */
  locale: string;
}

export interface AssistantLocaleClient {
  get(signal: AbortSignal): Promise<AssistantLocaleSettings>;
  save(locale: string, signal: AbortSignal): Promise<AssistantLocaleSettings>;
}

const settings = (reply: Schemas["dokod.v1.AssistantLocaleReply"]): AssistantLocaleSettings => ({ locale: reply.locale ?? "" });

export function createAssistantLocaleClient({ api }: DokodTransport<"assistant">): AssistantLocaleClient {
  return {
    get: async signal => settings(await api.getAssistantLocale(signal, { timeoutMs: 5_000 })),
    save: async (locale, signal) =>
      settings(await api.saveAssistantLocale(signal, { body: { locale }, timeoutMs: 5_000 })),
  };
}
