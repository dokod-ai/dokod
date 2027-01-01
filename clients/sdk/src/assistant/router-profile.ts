import type { Schemas } from "../transport/http.generated.js";
import type { DokodTransport } from "../transport/client.js";

export type AssistantRouterProfileStatus =
  | "configured"
  | "inherited"
  | "uninitialized"
  | "cleared";

export interface AssistantRouterProfile {
  readonly computerId: string;
  readonly agentKey: string;
  readonly modelSourceId: string;
  readonly model: string;
  readonly reasoningEffort: string;
  readonly speed: string;
  readonly compactThreshold: string;
  /** The Router moves to it while the profile's model source has used up its quota. */
  readonly backup: AssistantRouterBackup | null;
}

/** The Router's backup computer, Agent, model source and model. */
export interface AssistantRouterBackup {
  /** Empty when the backup runs on the profile's computer. */
  readonly computerId: string;
  readonly agentKey: string;
  readonly modelSourceId: string;
  readonly model: string;
  readonly reasoningEffort: string;
  readonly speed: string;
}

export interface AssistantRouterProfileState {
  readonly profile: AssistantRouterProfile | null;
  readonly profileState: AssistantRouterProfileStatus;
  readonly primaryUsageLimitedUntil?: string;
  readonly backupUsageLimitedUntil?: string;
}

export interface SaveAssistantRouterProfileInput {
  readonly computerId: string;
  readonly agentKey: string;
  readonly modelSourceId: string;
  readonly model: string;
  readonly reasoningEffort?: string;
  readonly speed?: string;
  readonly compactThreshold?: string;
  /** Null or absent saves the profile without a backup. */
  readonly backup?: AssistantRouterBackup | null;
}

export interface AssistantRouterProfileClient {
  get(signal: AbortSignal): Promise<AssistantRouterProfileState>;
  save(
    input: SaveAssistantRouterProfileInput,
    signal: AbortSignal,
  ): Promise<AssistantRouterProfileState>;
}

export function normalizeAssistantRouterProfile(
  value: Schemas["dokod.v1.AssistantRouterProfile"] | null | undefined,
): AssistantRouterProfile | null {
  if (!value?.computerId || !value?.agentKey || !value?.modelSourceId || !value?.model) {
    return null;
  }
  return {
    computerId: value.computerId,
    agentKey: value.agentKey,
    modelSourceId: value.modelSourceId,
    model: value.model,
    reasoningEffort: value.reasoningEffort ?? "",
    speed: value.speed ?? "",
    compactThreshold: value.compactThreshold ? String(value.compactThreshold) : "0",
    backup: normalizeBackup(value.backup),
  };
}

function normalizeBackup(
  value: Schemas["dokod.v1.AssistantRouterBackupExecution"] | null | undefined,
): AssistantRouterBackup | null {
  if (!value?.agentKey || !value?.modelSourceId || !value?.model) {
    return null;
  }
  return {
    computerId: value.computerId ?? "",
    agentKey: value.agentKey,
    modelSourceId: value.modelSourceId,
    model: value.model,
    reasoningEffort: value.reasoningEffort ?? "",
    speed: value.speed ?? "",
  };
}

export function parseAssistantRouterProfileStatus(
  rawState: string | undefined,
  profile: AssistantRouterProfile | null,
): AssistantRouterProfileStatus {
  switch (rawState) {
    case "configured":
    case "inherited":
      return profile ? rawState : "uninitialized";
    case "cleared":
    case "uninitialized":
      return profile ? "configured" : rawState;
    default:
      return profile ? "configured" : "uninitialized";
  }
}

export function normalizeAssistantRouterProfileState(
  value: Schemas["dokod.v1.AssistantRouterProfileReply"] | null | undefined,
): AssistantRouterProfileState {
  const profile = normalizeAssistantRouterProfile(value?.profile);
  return {
    profile,
    profileState: parseAssistantRouterProfileStatus(value?.profileState, profile),
    ...(value?.primaryUsageLimitedUntil ? { primaryUsageLimitedUntil: value.primaryUsageLimitedUntil } : {}),
    ...(value?.backupUsageLimitedUntil ? { backupUsageLimitedUntil: value.backupUsageLimitedUntil } : {}),
  };
}

export function createAssistantRouterProfileClient({
  api,
}: DokodTransport<"assistant">): AssistantRouterProfileClient {
  return {
    get: async (signal) =>
      normalizeAssistantRouterProfileState(
        await api.getAssistantRouterProfile(signal, { timeoutMs: 10_000 }),
      ),
    save: async (input, signal) =>
      normalizeAssistantRouterProfileState(
        await api.saveAssistantRouterProfile(signal, {
          body: {
            computerId: input.computerId,
            agentKey: input.agentKey,
            modelSourceId: input.modelSourceId,
            model: input.model,
            reasoningEffort: input.reasoningEffort ?? "",
            speed: input.speed ?? "",
            compactThreshold: input.compactThreshold ?? "0",
            ...(input.backup ? { backup: { ...input.backup } } : {}),
          },
          timeoutMs: 20_000,
        }),
      ),
  };
}
