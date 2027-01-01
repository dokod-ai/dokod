import type { AgentBusyPrompt } from "./agentChange";
import type { AgentLogin, AgentLoginMethod, AgentUsageLimits, ModelSource, SourceModelCatalog } from "@dokod/sdk";
export type {
  AgentCatalogEntry,
  AgentChangeOptions,
  UninstallAgentOptions,
  AgentManagement,
  Computer,
  ManagedAgentEntry,
  AgentDirectory,
  AgentModelSourceSummary,
  AgentLogin,
  AgentLoginMethod,
  AgentLoginTerminal,
  AgentUsageLimits,
  AgentUsageLimitsRefresh,
  AgentUsageWindow,
  ModelSource,
  ModelSourceWrite,
  AgentModelSources,
  SourceModelCatalog
} from "@dokod/sdk";
export interface AgentAccountState {
  /** The recorded sign-in, from the directory or a logout reply. */
  status: "unknown" | "signed_in" | "signed_out";
  /** Names the signed-in account (an email or display name); empty when signed out or not reported. */
  accountLabel: string;
  plan: string;
  /** Login methods the installed Agent release declares. */
  loginMethods: readonly AgentLoginMethod[];
  refreshing: boolean;
  error: string;
  /** `onTargetMac`: the sign-in continues in the dokod app on that Mac, so this is guidance, not a failure. */
  mutationError: { kind: "login" | "logout"; code: string; message: string; onTargetMac?: boolean } | null;
  errorCode: string;
  unsupported: boolean;
  busy: "" | "login" | "logout" | "cancel" | "code";
  cancelPendingStart?: boolean;
  login: AgentLogin | null;
  loginCancellationRevision?: number;
  /** Login/logout refused because the Agent has tasks in progress. */
  agentBusy: AgentBusyPrompt | null;
  /** The official subscription's usage limits as last read; null until read for this account. */
  usageLimits: AgentUsageLimits | null;
  usageRefreshing: boolean;
  /** Why the user's explicit usage limits refresh failed. */
  usageError: string;
}
export interface SourceModelCatalogState extends SourceModelCatalog {
  phase: "loading" | "ready" | "error";
  refreshing: boolean;
  error: string;
  errorCode: string;
}
export interface AgentSourcesState {
  sources: ModelSource[];
  modelCatalogs: Record<string, SourceModelCatalogState>;
  phase: "idle" | "loading" | "ready" | "error";
  refreshing: boolean;
  busy: boolean;
  error: string;
  errorCode: string;
}

export { errorMessage } from "../../../shared/errors";
