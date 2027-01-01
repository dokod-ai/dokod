import type { AgentCatalogEntry, ModelSource } from "./models";

export const OPENAI_RESPONSES_API = "openai.responses";
export const OPENAI_CHAT_COMPLETIONS_API = "openai.chat_completions";
export const ANTHROPIC_MESSAGES_API = "anthropic.messages";

export interface ModelSourceProtocolDefaults {
  readonly protocol: "openai" | "anthropic";
  readonly wireApi: "responses" | "chat-completions";
}

export function apiModelProtocol(source: Pick<ModelSource, "protocol" | "wireApi">): string {
  const protocol = source.protocol.trim();
  const wireApi = source.wireApi.trim() || "responses";
  if (protocol === "openai" && wireApi === "responses") {
    return OPENAI_RESPONSES_API;
  }
  if (protocol === "openai" && wireApi === "chat-completions") {
    return OPENAI_CHAT_COMPLETIONS_API;
  }
  if (protocol === "anthropic" && wireApi === "responses") {
    return ANTHROPIC_MESSAGES_API;
  }
  return "";
}

export function catalogModelApis(
  catalog: readonly AgentCatalogEntry[],
  agentKey: string | undefined,
): readonly string[] | undefined {
  if (!agentKey) return undefined;
  const entry = catalog.find((item) => item.agentKey === agentKey);
  return entry?.modelApis && entry.modelApis.length > 0 ? entry.modelApis : undefined;
}

export function isApiSourceCompatibleWithModelApis(
  source: Pick<ModelSource, "protocol" | "wireApi">,
  modelApis: readonly string[] | undefined,
): boolean {
  if (!modelApis || modelApis.length === 0) return true;
  const api = apiModelProtocol(source);
  return Boolean(api && modelApis.includes(api));
}

export function supportedModelSourceOptions(modelApis: readonly string[] | undefined): {
  readonly protocols: readonly ("anthropic" | "openai")[];
  readonly openaiWireApis: readonly ("responses" | "chat-completions")[];
  readonly defaultDraft: ModelSourceProtocolDefaults;
} {
  if (!modelApis || modelApis.length === 0) {
    return {
      protocols: ["anthropic", "openai"],
      openaiWireApis: ["responses", "chat-completions"],
      defaultDraft: { protocol: "openai", wireApi: "responses" },
    };
  }
  const hasAnthropic = modelApis.includes(ANTHROPIC_MESSAGES_API);
  const hasOpenAIResponses = modelApis.includes(OPENAI_RESPONSES_API);
  const hasOpenAIChat = modelApis.includes(OPENAI_CHAT_COMPLETIONS_API);
  const protocols: ("anthropic" | "openai")[] = [];
  if (hasAnthropic) protocols.push("anthropic");
  if (hasOpenAIResponses || hasOpenAIChat) protocols.push("openai");
  const openaiWireApis: ("responses" | "chat-completions")[] = [];
  if (hasOpenAIResponses) openaiWireApis.push("responses");
  if (hasOpenAIChat) openaiWireApis.push("chat-completions");

  const defaultProtocol: "openai" | "anthropic" =
    protocols.includes("openai") ? "openai" : (protocols[0] ?? "openai");
  const defaultWireApi: "responses" | "chat-completions" =
    defaultProtocol === "openai"
      ? (openaiWireApis[0] ?? "responses")
      : "responses";

  return {
    protocols: protocols.length > 0 ? protocols : ["anthropic", "openai"],
    openaiWireApis: openaiWireApis.length > 0 ? openaiWireApis : ["responses", "chat-completions"],
    defaultDraft: { protocol: defaultProtocol, wireApi: defaultWireApi },
  };
}
