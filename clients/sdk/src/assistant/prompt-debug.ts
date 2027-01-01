import type { DokodTransport } from "../transport/client.js";
import { DokodClientError } from "../transport/errors.js";

export interface PromptDebugSkillOverride {
  root: string;
  name: string;
  files: Record<string, string>;
}
export interface PromptDebugSettings {
  systemPrompt: string | null;
  captureInput: boolean;
  policyOverrides?: Record<string, string>;
  skillOverrides?: PromptDebugSkillOverride[];
}
export interface ModelInputSnapshot { boundary: "dokod-input" | "model-request"; system_prompt: string; request: Record<string, unknown>; }
export function createPromptDebugClient({ api }: DokodTransport<"assistant">) {
  const options = { timeoutMs: 15_000 };
  function settings(value: {
    captureInput?: boolean;
    systemPrompt?: string | null;
    policyOverrides?: Record<string, string>;
    skillOverrides?: readonly { root?: string; name?: string; files?: Record<string, string> }[];
  }): PromptDebugSettings {
    if (typeof value?.captureInput !== "boolean" || (value.systemPrompt != null && typeof value.systemPrompt !== "string")) throw new DokodClientError("Invalid debug configuration", 200, "INVALID_RESPONSE");
    const skillOverrides = value.skillOverrides?.map((s) => ({
      root: s.root ?? "",
      name: s.name ?? "",
      files: s.files ?? {},
    }));
    return {
      systemPrompt: value.systemPrompt ?? null,
      captureInput: value.captureInput,
      ...(value.policyOverrides ? { policyOverrides: value.policyOverrides } : {}),
      ...(skillOverrides ? { skillOverrides } : {}),
    };
  }
  return {
    async get(signal: AbortSignal): Promise<PromptDebugSettings> {
      return settings(await api.getPromptDebugSettings(signal, options));
    },
    async save(value: PromptDebugSettings, signal: AbortSignal): Promise<PromptDebugSettings> {
      return settings(
        await api.savePromptDebugSettings(signal, {
          body: {
            captureInput: value.captureInput,
            systemPrompt: value.systemPrompt ?? undefined,
            policyOverrides: value.policyOverrides,
            skillOverrides: value.skillOverrides,
          },
          ...options,
        }),
      );
    },
    async input(threadId: string, runId: string, signal: AbortSignal): Promise<ModelInputSnapshot> {
      const reply = await api.getRunModelInput<{ snapshotJson: string }>(signal, {
        path: { threadId, runId },
        ...options,
      });
      let value: ModelInputSnapshot;
      try { value = JSON.parse(reply.snapshotJson); } catch { throw new DokodClientError("Invalid model input", 200, "INVALID_RESPONSE"); }
      if (!["dokod-input", "model-request"].includes(value?.boundary) || typeof value.system_prompt !== "string" || !value.request || typeof value.request !== "object" || Array.isArray(value.request)) throw new DokodClientError("Invalid model input", 200, "INVALID_RESPONSE");
      return value;
    },
  };
}
export type PromptDebugClient = ReturnType<typeof createPromptDebugClient>;
