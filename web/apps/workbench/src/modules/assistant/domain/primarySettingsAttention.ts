import type { AssistantRouterProfileStatus } from "../contract";
import type { PrimaryRouterManagedAgentSnapshot } from "./primaryRouterSendGate";
import {
  catalogRulesOutModel,
  isComputerUsable,
  type RouterSlotAgentSnapshot,
  type RouterSlotComputerSnapshot,
  type RouterSlotTarget,
} from "./routerSlotAvailability";
import { retainedTargetUnavailable } from "./setup";

type SourceDetails = NonNullable<RouterSlotAgentSnapshot["sources"]> & {
  readonly refreshing?: boolean;
  readonly busy?: boolean;
};

type ByAgent<T> = Readonly<Record<string, Readonly<Record<string, T>>>>;

interface SettingsInput {
  readonly ready: boolean;
  readonly assistant: {
    readonly mainRouterConversationId: string;
    readonly setupState: string;
    readonly routers: readonly (RouterSlotTarget & { routerConversationId: string; setupState: string })[];
    readonly routerProfile: RouterSlotTarget | null;
    readonly routerProfileState?: AssistantRouterProfileStatus;
  } | null;
  readonly routerProfile?: RouterSlotTarget | null;
  readonly routerProfileState?: AssistantRouterProfileStatus | null;
  readonly computers: readonly RouterSlotComputerSnapshot[];
  readonly agentsByComputer: ByAgent<PrimaryRouterManagedAgentSnapshot>;
  readonly sourcesByComputer?: ByAgent<SourceDetails>;
}

// A send can attempt automatic setup with incomplete information. The settings
// badge needs a confirmed choice, without fetching sources or waking a computer.
export function primarySettingsAttention({
  ready, assistant, routerProfile, routerProfileState, computers, agentsByComputer, sourcesByComputer,
}: SettingsInput): boolean {
  if (!ready || !assistant) return false;
  const mainId = assistant.mainRouterConversationId;
  const main = mainId ? assistant.routers.find(item => item.routerConversationId === mainId) : null;
  const verdict = mainId ? main?.setupState : assistant.setupState;
  switch (verdict) {
    case "ready":
    case "setup_required":
    case "setup_ambiguous":
    case "setup_unusable":
    case retainedTargetUnavailable:
      break;
    default:
      return false;
  }
  const hasExplicitProfile = routerProfile !== undefined || routerProfileState !== undefined;
  const effectiveProfileState = hasExplicitProfile
    ? (routerProfileState ?? null)
    : (assistant.routerProfileState ?? null);
  const target =
    effectiveProfileState === "cleared"
      ? null
      : hasExplicitProfile
        ? (routerProfile ?? null)
        : (assistant.routerProfile ?? null);
  // Before the first conversation is created and without a saved/inherited
  // profile, the server computes the primary Agent on first send; do not badge
  // settings as requiring manual configuration first.
  if (!mainId && !target && effectiveProfileState !== "cleared" && verdict === "ready") {
    return false;
  }
  let hasChoice = false;
  for (const computer of computers) {
    if (!isComputerUsable(computer)) continue;
    for (const [key, agent] of Object.entries(agentsByComputer[computer.computerId] ?? {})) {
      if (agent.management.state !== "installed" || agent.availability.status !== "available") continue;
      const current = target?.computerId === computer.computerId && target.agentKey === key;
      const details = sourcesByComputer?.[computer.computerId]?.[key];
      if (details?.phase === "loading" || details?.phase === "error" || details?.refreshing || details?.busy) {
        if (current) return false;
        continue;
      }
      const sources: SourceDetails["sources"] = details?.phase === "ready" ? details.sources : agent.sourceSummary;
      for (const source of sources) {
        const id = source.modelSourceId;
        if (!id || (source.agentKey && source.agentKey !== key)) continue;
        const selected = current && target.modelSourceId === id;
        const catalog = details?.modelCatalogs[id];
        const official = source.kind === "official_subscription";
        const checking = catalog?.phase === "loading" || catalog?.refreshing ||
          catalog?.errorCode === "MODEL_CATALOG_UNOBSERVED" ||
          (official && agent.management.account === "unknown");
        if (checking) {
          if (selected) return false;
          continue;
        }
        if (source.kind !== "api" && !(official && agent.management.account === "signed_in")) continue;
        if (selected && target.model && verdict === "ready" &&
          !catalogRulesOutModel(catalog, source.kind, target.model)) return false;
        if (catalog?.phase === "error" || catalog?.models?.length === 0) continue;
        hasChoice = true;
      }
    }
  }
  return hasChoice;
}
