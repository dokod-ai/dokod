import type { AgentRef } from "./agentRef";

export type AssistantAgentRole = "primary" | "backup" | "configured";

export interface AssistantRouterDraftTarget extends AgentRef {
  readonly modelSourceId: string;
}

export interface AssistantRouterAgents {
  /** Actual Agent bound to the main conversation, independent of the saved routing slots. */
  readonly currentMain?: AgentRef | null;
  readonly primary: AgentRef | null;
  readonly backup: AgentRef | null;
  readonly primaryModelSourceId?: string;
  readonly draft?: AssistantRouterDraftTarget | null;
  /** True while the account's primary router profile is still performing its initial load. */
  readonly loading?: boolean;
}

export interface ActiveRouterTarget {
  readonly kind: "primary" | "draft";
  readonly modelSourceId: string;
}

export function sameAgentRef(
  left: AgentRef | null | undefined,
  right: AgentRef | null | undefined,
): boolean {
  if (!left || !right) return false;
  return left.computerId === right.computerId && left.agentKey === right.agentKey;
}

/**
 * Resolves whether an installed Agent card serves as doko's primary or backup
 * orchestrator. Primary always takes precedence when both point to the same Agent.
 */
export function resolveAssistantAgentRole(
  ref: AgentRef,
  routerAgents?: AssistantRouterAgents | null,
): AssistantAgentRole | null {
  if (!routerAgents) return null;
  const main = routerAgents.currentMain === undefined ? routerAgents.primary : routerAgents.currentMain;
  if (sameAgentRef(main, ref)) return "primary";
  if (!main && sameAgentRef(routerAgents.primary, ref)) return "configured";
  if (sameAgentRef(routerAgents.backup, ref)) return "backup";
  return null;
}

/**
 * Returns the active routing slot (`primary`, or `draft` when no primary is
 * saved) matching `ref`, or `null` when `ref` is not currently active.
 */
export function resolveActiveRouterTarget(
  ref: AgentRef,
  routerAgents?: AssistantRouterAgents | null,
): ActiveRouterTarget | null {
  if (!routerAgents) return null;
  if (sameAgentRef(routerAgents.primary, ref)) {
    return { kind: "primary", modelSourceId: routerAgents.primaryModelSourceId ?? "" };
  }
  if (!routerAgents.primary && sameAgentRef(routerAgents.draft, ref)) {
    return { kind: "draft", modelSourceId: routerAgents.draft?.modelSourceId ?? "" };
  }
  return null;
}

export function assistantRouterAgentsFromProfile(
  profile:
    | {
        readonly computerId: string;
        readonly agentKey: string;
        readonly modelSourceId?: string;
        /** `computerId` is empty when the backup runs on the profile's computer. */
        readonly backup?: { readonly computerId?: string; readonly agentKey: string } | null;
      }
    | null
    | undefined,
): AssistantRouterAgents | null {
  if (!profile?.computerId || !profile.agentKey) return null;
  const primary: AgentRef = { computerId: profile.computerId, agentKey: profile.agentKey };
  const backupKey = profile.backup?.agentKey?.trim() || "";
  const backupRef: AgentRef | null = backupKey
    ? { computerId: profile.backup?.computerId || profile.computerId, agentKey: backupKey }
    : null;
  const backup = sameAgentRef(backupRef, primary) ? null : backupRef;
  return {
    primary,
    backup,
    ...(profile.modelSourceId !== undefined
      ? { primaryModelSourceId: profile.modelSourceId }
      : {}),
  };
}
