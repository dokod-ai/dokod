import { createDecorator } from "@dokod/infra/di";
import type { AgentRef } from "./domain/agentRef";
import type { Availability } from "./domain/availability";
import type {
  InstallationAction,
  InstallationState,
} from "./domain/installation";
import type { AgentOperation } from "./domain/operation";
import type { AgentBusyPrompt } from "./domain/agentChange";
import type {
  AgentCatalogEntry,
  AgentModelSources,
  AgentModelSourceSummary,
  AgentAccountState,
  AgentSourcesState,
  ModelSourceWrite,
  ModelSource,
  SourceModelCatalog,
} from "./domain/models";
export type ReadonlyState<T> = T extends readonly (infer Value)[]
  ? readonly ReadonlyState<Value>[]
  : T extends object
    ? { readonly [Key in keyof T]: ReadonlyState<T[Key]> }
    : T;
export interface AgentLoginTerminalService {
  readonly store: ReadonlyState<{
    state: "idle" | "connecting" | "connected" | "closed" | "error";
    error: string;
    /** The error only says to continue in the dokod app on the target Mac. */
    onTargetMac: boolean;
  }>;
  attach(rows: number, cols: number, onData: (data: Uint8Array) => void): void;
  write(data: Uint8Array): void;
  resize(rows: number, cols: number): void;
  detach(): void;
}
export interface AgentAccountService {
  readonly isLocal: boolean;
  readonly store: ReadonlyState<AgentAccountState>;
  readonly terminal: AgentLoginTerminalService;
  /** Automatic observation is silent; an explicit retry may show read errors. */
  refresh(silent?: boolean): Promise<void>;
  /**
   * Starts login with the Agent's sole declared login method when the computer is
   * online, recovering a login in progress; never wakes an offline computer.
   */
  startDefaultLogin(): Promise<void>;
  startLogin(methodId: string): Promise<void>;
  refreshLogin(): Promise<void>;
  submitCode(code: string): Promise<boolean>;
  cancelLogin(): Promise<void>;
  logout(): Promise<void>;
  /** Repeats the login/logout refused with AGENT_BUSY, stopping the Agent's tasks first. */
  interrupt(): Promise<void>;
  /** "稍后再试": clears the AGENT_BUSY prompt without sending anything. */
  dismissAgentBusy(): void;
  /** Manual refresh may start a local Agent VM. Waking a Cloud Computer requires confirmation. */
  refreshUsageLimits(mode: "auto" | "manual" | "confirmed"): Promise<"refreshed" | "needs-wake" | void>;
  suspend(): void;
}
export interface AgentSourcesService {
  readonly computerId?: string;
  readonly agentKey?: string;
  readonly store: ReadonlyState<AgentSourcesState>;
  canMutate(): boolean;
  refreshConfiguration(): Promise<void>;
  waitForModelObservation(modelSourceId: string, signal: AbortSignal): Promise<boolean>;
  refresh(): Promise<void>;
  refreshModels(
    modelSourceId: string,
    forceRefresh?: boolean,
    signal?: AbortSignal,
    options?: { readonly revalidate?: boolean },
  ): Promise<void>;
  /**
   * Returns bound model sources using the 60s in-memory cache when fresh.
   * Returns `null` when this service cannot read right now, letting callers
   * safely fall back to a direct API read.
   */
  readSources(options?: {
    readonly forceRefresh?: boolean;
    readonly signal?: AbortSignal;
  }): Promise<readonly ModelSource[] | null>;
  /**
   * Returns the model catalog for one source using the 60s in-memory cache when
   * fresh. Returns `null` when this service cannot read right now, letting
   * callers safely fall back to a direct API read.
   */
  readModels(
    modelSourceId: string,
    options?: {
      readonly forceRefresh?: boolean;
      readonly signal?: AbortSignal;
    },
  ): Promise<SourceModelCatalog | null>;
  /** Syncs a fallback direct sources read back into the 60s cache when idle. */
  seedSources(value: AgentModelSources): void;
  /** Syncs a fallback direct model catalog read back into the 60s cache when idle. */
  seedModelCatalog(modelSourceId: string, value: SourceModelCatalog): void;
  bind(id: string): Promise<boolean>;
  unbind(id: string): Promise<boolean>;
  save(
    input: ModelSourceWrite,
    options?: { readonly bind?: boolean },
  ): Promise<boolean>;
  clearError(): void;
}

export interface ManagedAgentState {
  readonly sourceSummary: readonly AgentModelSourceSummary[];
  readonly management: {
    state: InstallationState;
    errorCode: string;
    adapterDigest: string;
    version: string;
    agentVersion: string;
    /** Installed, with a known native Agent version different from dokod's channel. */
    upgradeAvailable: boolean;
    availableVersion: string;
    availableAgentVersion: string;
    account: "unknown" | "signed_in" | "signed_out";
    /** Official subscription plan reported while signed in; empty when unknown, API-only, or unreported. */
    accountPlan?: string;
    /** Whether the installed Agent release declares native next-prompt suggestions. */
    promptSuggestions: boolean;
  };
  readonly availability: Availability;
  readonly operation: AgentOperation;
  /** The computer action this page follows: pending, or the last one that ended. */
  readonly action: InstallationAction | null;
  /** Install/upgrade/uninstall refused because the Agent has tasks in progress. */
  readonly agentBusy: AgentBusyPrompt | null;
  readonly error: string;
}
/** Whether a source still has models locked for lack of extra usage; nothing when it could not be read. */
export type ExtraUsageRefresh = "needs-wake" | "locked" | "unlocked" | void;
export interface ManagedAgent {
  readonly ref: AgentRef;
  readonly label: string;
  readonly store: ReadonlyState<ManagedAgentState>;
  readonly account: AgentAccountService;
  readonly sources: AgentSourcesService;
  /**
   * The user turned on extra usage: reads the account's usage limits again, then
   * the models they lock. Waking a sleeping Cloud Computer requires confirmation.
   */
  refreshExtraUsage(modelSourceId: string, wakeConfirmed: boolean): Promise<ExtraUsageRefresh>;
  /** Account and sources observation while the Agent's panel is open. */
  observe(): () => void;
  /**
   * While its row is shown: recovers an in-progress computer action once when
   * the computer runs, and follows a pending one until it ends. An action this
   * page's own change started is followed without a shown row.
   */
  watch(): () => void;
  install(): Promise<void>;
  uninstall(options?: { readonly clearRouterProfile?: boolean }): Promise<void>;
  /** Upgrades the adapter and its pinned native Agent when an upgrade is offered. */
  upgrade(): Promise<void>;
  /** Installs again after a failed or refused install. */
  retry(): Promise<void>;
  /** Repeats the change refused with AGENT_BUSY, stopping the Agent's tasks first. */
  interrupt(): Promise<void>;
  /** "稍后再试": clears the AGENT_BUSY prompt without sending anything. */
  dismissAgentBusy(): void;
}
export interface AgentManagementState {
  /** The owning Agent stores, indexed for reactive computer-level projections. */
  agentsByComputer: Record<string, Record<string, ManagedAgentState>>;
  /** The Agent catalog and every computer's Agents; computers come from the computer directory. */
  directory: {
    phase: "loading" | "ready" | "error";
    refreshing: boolean;
    error: string;
    catalog: AgentCatalogEntry[];
    defaultAgentKey: string;
  };
  sources: ModelSource[];
  focusedAgentKey: string;
  /** Incremented whenever `focus()` records a one-shot navigation intent. */
  focusRevision?: number;
}
export interface AgentFocusOptions {
  readonly tab?: "official";
  readonly startOfficialLogin?: boolean;
}
export interface AgentManagementService {
  readonly _serviceBrand: undefined;
  readonly store: ReadonlyState<AgentManagementState>;
  agent(ref: AgentRef): ManagedAgent;
  agents(computerId: string): readonly ManagedAgent[];
  selectable(computerId: string): readonly ManagedAgent[];
  start(): Promise<void>;
  refresh(options?: { silent?: boolean }): Promise<void>;
  /** Reads every computer's record and Agents again in one list read each; a failed read keeps what is shown. */
  refreshComputers(): Promise<void>;
  refreshSourceCatalog(options?: { force?: boolean }): Promise<void>;
  /** Deletes an account-level API model source and cascades unbinding across all Agents. */
  deleteSource(id: string): Promise<
    | { readonly ok: true }
    | { readonly ok: false; readonly error: string; readonly errorCode: string }
  >;
  /** Reads one computer's record and its Agents again. */
  refreshComputer(computerId: string, signal?: AbortSignal): Promise<void>;
  focus(ref?: AgentRef, options?: AgentFocusOptions): void;
  /** Returns and clears any one-shot focus intent recorded for `ref`. */
  consumeFocusIntent?(ref: AgentRef): AgentFocusOptions | null;
}
export const IAgentManagement = createDecorator<AgentManagementService>(
  "dokod-agent-management",
);
export { agentRefKey } from "./domain/agentRef";
export {
  assistantRouterAgentsFromProfile,
  resolveActiveRouterTarget,
  resolveAssistantAgentRole,
  sameAgentRef,
  type ActiveRouterTarget,
  type AssistantAgentRole,
  type AssistantRouterAgents,
} from "./domain/assistantRole";
export {
  agentDisplayName,
  compareAgentKeys,
} from "./domain/agentOrder";
export {
  agentSetupProgress,
  isSelectable,
} from "./domain/availability";
export {
  actionPending,
  actionErrorMessage,
  computerOnline,
  computerStarting,
  installationProgressPhase,
  installationStatusLabel,
  isInstalled,
} from "./domain/installation";
export {
  formatPlanBadge,
  isAccentPlan,
} from "./domain/plan";
export type { AgentRef };
export type * from "./domain/models";
export { errorMessage } from "../../shared/errors";
