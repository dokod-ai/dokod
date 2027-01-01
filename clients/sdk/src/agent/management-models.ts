export type AvailabilityReason =
  | "not_installed"
  | "installation_failed"
  | "no_source"
  | "credential_missing"
  | "source_incompatible"
  | "authentication_required";
export type Availability =
  | { readonly status: "available" }
  | { readonly status: "unavailable"; readonly reason: AvailabilityReason };
export type InstallationState =
  | "not_installed"
  | "installed"
  | "failed";
/** One installation action on a Cloud Computer, bounded by expiresAt. */
export interface InstallationAction {
  id: string;
  agentKey: string;
  kind: "install" | "upgrade" | "uninstall";
  state: "pending" | "succeeded" | "failed";
  phase: "" | "downloading" | "installing" | "uninstalling";
  expiresAt: string;
  errorCode: string;
}
/** An Agent change: install/upgrade, uninstall, official login or logout. */
export type AgentChange = "install" | "uninstall" | "login" | "logout";
/** An Agent change request. `interrupt` stops the Agent's tasks in progress instead of refusing with AGENT_BUSY. */
export interface AgentChangeOptions {
  interrupt?: boolean;
}
/** An Agent uninstall request. `clearRouterProfile` clears the account's RouterProfile when its primary target uses this Agent. */
export interface UninstallAgentOptions extends AgentChangeOptions {
  clearRouterProfile?: boolean;
}
/**
 * An Agent change the Cloud Computer refused without changing anything: the Agent has
 * tasks in progress or another change (`AGENT_BUSY`).
 */
export type AgentChangeRefusal = { code: "AGENT_BUSY" };
export interface AgentManagement {
  agentKey: string;
  displayName: string;
  version: string;
  agentVersion: string;
  adapterDigest: string;
  installationState: InstallationState;
  installationErrorCode: string;
  availability: Availability;
  /**
   * Installed, and dokod's public channels name another adapter shell or
   * native release (availableVersion / availableAgentVersion).
   */
  upgradeAvailable?: boolean;
  availableVersion?: string;
  availableAgentVersion?: string;
  /** The official account the Cloud Computer last reported; read without waking it. */
  officialAccount?: AgentOfficialAccount;
  /** Official login methods the installed Agent release declares; omitted when none. */
  loginMethods?: readonly AgentLoginMethod[];
  /** Only install/uninstall replies carry the installation action. */
  action?: InstallationAction;
  /** Whether the installed Agent release declares native next-prompt suggestions. */
  promptSuggestions?: boolean;
}
export interface AgentUsageLimitsRefresh {
  agent: AgentManagement;
  /** True when this call read live limits from the running Cloud Computer; false when a sleeping Cloud Computer returned its saved snapshot. */
  refreshed: boolean;
}
export type AgentModelSourceSummary = Pick<ModelSource, "modelSourceId" | "name" | "kind">;
export interface ManagedAgentEntry {
  computerId: string;
  management: AgentManagement;
  modelSources: readonly AgentModelSourceSummary[];
}
export interface AgentCatalogEntry {
  agentKey: string;
  displayName: string;
  modelApis?: readonly string[];
}
export interface AgentDirectory {
  agents: ManagedAgentEntry[];
  catalog: AgentCatalogEntry[];
  defaultAgentKey?: string;
}
export interface AgentLoginMethod {
  id: string;
  kind: "device_code" | "authorization_url" | "authorization_code" | "terminal";
}
/** accountLabel names the signed-in account (an email or display name); empty when signed out or not reported. */
export interface AgentOfficialAccount {
  state: "unknown" | "signed_in" | "signed_out";
  accountLabel: string;
  plan: string;
  /** The subscription's usage limits as last read; absent until read for this account. */
  usageLimits?: AgentUsageLimits;
}
export interface AgentUsageLimits {
  /** When the Cloud Computer read them, RFC 3339. */
  checkedAt: string;
  windows: readonly AgentUsageWindow[];
}
/** One limit of an official subscription. */
export interface AgentUsageWindow {
  id: string;
  kind: "session" | "weekly" | "monthly" | "other";
  /** What a narrower window covers (a model); empty for the whole subscription. */
  scope?: string;
  /** 0..100. */
  usedPercent: number;
  /** RFC 3339; absent when unknown. */
  resetsAt?: string;
  windowMinutes?: number;
}
export interface AgentLogin {
  id: string;
  methodId: string;
  methodKind: AgentLoginMethod["kind"];
  state: "pending" | "succeeded" | "failed" | "cancelled" | "expired";
  /** reporting: the sign-in succeeded and its account is not recorded yet. */
  phase: "" | "waiting_authorization" | "waiting_code" | "verifying" | "reporting";
  verificationUri: string;
  userCode: string;
  /** The authorization deadline; it no longer applies while reporting. */
  expiresAt: string;
  /** Present only when state is failed: stable machine-readable reason code. */
  errorCode?: string;
}
/** A single-use terminal connection credential; never place this DTO in UI state. */
export interface AgentLoginTerminal {
  websocketUrl: string;
  accessToken: string;
  expiresAt: string;
}
export interface ModelSource {
  modelSourceId: string;
  name: string;
  kind: "api" | "official_subscription";
  agentKey: string;
  baseUrl: string;
  protocol: string;
  wireApi: string;
}
export interface ModelSourceWrite {
  modelSourceId: string;
  name: string;
  kind: "api" | "official_subscription";
  agentKey: string;
  baseUrl: string;
  protocol: string;
  wireApi: string;
  apiKey: string;
}
export interface AgentModelSources {
  modelSources: ModelSource[];
}
export interface SourceModel {
  id: string;
  name: string;
  /** Versioned model an alias ID such as "opus" currently stands for; display only, omitted when unknown. */
  resolvedModel?: string;
  /**
   * The plan does not include the model, so it needs the account's extra usage: "off" cannot run,
   * "on" is billed on top of the plan. Omitted when the plan includes the model or this is unknown.
   */
  extraUsage?: "off" | "on";
  reasoningKnown?: boolean;
  reasoningEfforts?: { value: string; label: string; description?: string }[];
  defaultReasoningEffort?: string;
  speedsKnown?: boolean;
  speeds?: { value: string; label: string; description?: string }[];
  defaultSpeed?: string;
}
export interface SourceModelCatalog {
  models: SourceModel[];
  cached: boolean;
  observedAt: string;
  defaultModelId: string;
}
