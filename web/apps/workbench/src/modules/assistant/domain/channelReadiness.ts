import type { Assistant } from "../contract";

export type ChannelReadinessState =
  | "ready"
  | "no_computer"
  | "setup_required"
  | "no_model_source";

export interface ChannelReadinessInput {
  readonly agent: Pick<
    Assistant,
    "mainRouterConversationId" | "routers" | "setupState"
  > | null;
  readonly directoryPhase: "loading" | "ready" | "error";
  readonly computerCount: number;
}

/**
 * Derives whether inbound IM messages can currently be answered without waking
 * any sandbox. While metadata is still loading it reports "ready" so the
 * channels page never flashes a false setup warning.
 */
export function resolveChannelReadiness({
  agent,
  directoryPhase,
  computerCount,
}: ChannelReadinessInput): ChannelReadinessState {
  if (!agent || directoryPhase !== "ready") return "ready";
  if (computerCount === 0) return "no_computer";

  const mainId = agent.mainRouterConversationId;
  const effectiveState = mainId
    ? agent.routers.find((router) => router.routerConversationId === mainId)
        ?.setupState ?? "unchecked"
    : agent.setupState;

  if (
    effectiveState === "setup_required" ||
    effectiveState === "retained_target_unavailable"
  ) {
    return "setup_required";
  }
  if (
    effectiveState === "setup_unusable" ||
    effectiveState === "setup_ambiguous" ||
    effectiveState === "retained_profile_unavailable"
  ) {
    return "no_model_source";
  }
  return "ready";
}
