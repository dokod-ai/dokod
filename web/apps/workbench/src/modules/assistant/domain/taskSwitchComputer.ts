import type { Thread } from "../../agent/contract";
import type { AssistantSnapshot } from "../contract";

export type SwitchComputerAssistantState = Pick<
  AssistantSnapshot,
  "phase" | "homeReady" | "selectedRouterConversationId" | "agent"
>;

export interface SwitchComputerTarget {
  readonly routerConversationId: string;
  readonly needsOpen: boolean;
}

export function canTaskSwitchComputer(
  thread: Pick<Thread, "id" | "status" | "readOnlyReason" | "origin"> | undefined,
  archived: boolean,
): boolean {
  return Boolean(
    thread?.id &&
      !archived &&
      thread.status === "open" &&
      !thread.readOnlyReason &&
      (!thread.origin || thread.origin === "task"),
  );
}

export function canAssistantSwitchComputer(assistantState: SwitchComputerAssistantState): boolean {
  if (assistantState.phase === "signed_out" || assistantState.phase === "failed") return false;
  if (!assistantState.agent) return assistantState.phase === "loading" && !assistantState.homeReady;
  return assistantState.agent.routers.some((router) => router.status === "active");
}

export function resolveSwitchComputerRouterId(
  assistantState: Pick<AssistantSnapshot, "phase" | "selectedRouterConversationId" | "agent">,
  ownerRouterId?: string,
): string {
  if (assistantState.phase === "signed_out" || assistantState.phase === "failed") return "";
  const agent = assistantState.agent;
  if (!agent) return "";

  const activeRouters = agent.routers.filter((router) => router.status === "active");
  const activeIds = new Set(activeRouters.map((router) => router.routerConversationId));
  for (const candidate of [
    ownerRouterId?.trim(),
    assistantState.selectedRouterConversationId,
    agent.mainRouterConversationId,
    activeRouters[0]?.routerConversationId,
  ]) {
    if (candidate && activeIds.has(candidate)) return candidate;
  }
  return "";
}

export function resolveSwitchComputerTarget(
  assistantState: SwitchComputerAssistantState,
  ownerRouterId?: string,
): SwitchComputerTarget | null {
  if (!canAssistantSwitchComputer(assistantState)) return null;
  const trimmedOwner = ownerRouterId?.trim() ?? "";
  if (trimmedOwner) {
    const known = assistantState.agent?.routers.find(
      (router) => router.routerConversationId === trimmedOwner,
    );
    if (known?.status === "active") {
      return { routerConversationId: trimmedOwner, needsOpen: !assistantState.homeReady };
    }
    if (!known) return { routerConversationId: trimmedOwner, needsOpen: true };
  }

  const fallbackId = resolveSwitchComputerRouterId(assistantState);
  return fallbackId
    ? { routerConversationId: fallbackId, needsOpen: !assistantState.homeReady }
    : null;
}
