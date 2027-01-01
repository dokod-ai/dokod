import type {
  AgentLogin,
  AgentLoginTerminal,
  AgentModelSources,
  AgentChangeOptions,
  UninstallAgentOptions,
  AgentManagement,
  AgentUsageLimitsRefresh,
  InstallationAction,
  ModelSource,
  SourceModelCatalog,
  AgentDirectory,
  ModelSourceWrite,
} from "./management-models.js";
export interface AgentManageClient {
  listAgents(signal: AbortSignal, computerId?: string): Promise<AgentDirectory>;
  listModelSources(signal: AbortSignal): Promise<ModelSource[]>;
  saveModelSource(input: ModelSourceWrite, signal: AbortSignal): Promise<ModelSource>;
  deleteModelSource(id: string, signal: AbortSignal): Promise<void>;
  /** Reads Cloud Computer installation actions without waking or renewing the Cloud Computer. */
  installationActions(computerId: string, signal: AbortSignal): Promise<InstallationAction[]>;
  agent(computerId: string, agentKey: string, signal: AbortSignal): Promise<{ computerId: string; agent: AgentManagement; modelSources: ModelSource[] }>;
  /** An Agent change; see {@link AgentManageClient.install} for AGENT_BUSY and interrupt. */
  logoutAgentAccount(
    computerId: string,
    agentKey: string,
    signal: AbortSignal,
    options?: AgentChangeOptions,
  ): Promise<AgentManagement>;
  /**
   * Reads the official subscription's usage limits from the Cloud Computer and
   * returns the Agent with the snapshot and whether the Cloud Computer was contacted
   * live (`refreshed`). With wake (the user's explicit refresh) a sleeping
   * Cloud Computer is woken, billed to its owner; without it a sleeping Cloud Computer
   * is not contacted and the saved snapshot is returned with `refreshed: false`.
   */
  refreshAgentUsageLimits(
    computerId: string,
    agentKey: string,
    wake: boolean,
    signal: AbortSignal,
  ): Promise<AgentUsageLimitsRefresh>;
  /** An Agent change; see {@link AgentManageClient.install} for AGENT_BUSY and interrupt. */
  startAgentLogin(
    computerId: string,
    agentKey: string,
    method: string,
    signal: AbortSignal,
    options?: AgentChangeOptions,
  ): Promise<AgentLogin>;
  agentLogin(
    computerId: string,
    agentKey: string,
    login: string,
    signal: AbortSignal,
  ): Promise<AgentLogin>;
  currentAgentLogin(
    computerId: string,
    agentKey: string,
    signal: AbortSignal,
  ): Promise<AgentLogin | null>;
  submitAgentLoginCode(
    computerId: string,
    agentKey: string,
    login: string,
    code: string,
    signal: AbortSignal,
  ): Promise<AgentLogin>;
  cancelAgentLogin(
    computerId: string,
    agentKey: string,
    login: string,
    signal: AbortSignal,
  ): Promise<AgentLogin>;
  agentLoginTerminal(
    computerId: string,
    agentKey: string,
    login: string,
    signal: AbortSignal,
  ): Promise<AgentLoginTerminal>;
  sourceModels(
    computerId: string,
    agentKey: string,
    source: string,
    forceRefresh: boolean,
    signal: AbortSignal,
  ): Promise<SourceModelCatalog>;
  agentSources(
    computerId: string,
    agentKey: string,
    signal: AbortSignal,
  ): Promise<AgentModelSources>;
  setAgentSources(
    computerId: string,
    agentKey: string,
    input: { modelSourceIds: string[] },
    signal: AbortSignal,
  ): Promise<AgentModelSources>;
  /**
   * An Agent change, decided by the Cloud Computer. While the Agent has tasks in
   * progress or another change it is refused with AGENT_BUSY and nothing is
   * changed ({@link agentChangeRefusal}); repeating it with `interrupt` has
   * the Cloud Computer stop those tasks first.
   */
  install(
    computerId: string,
    agentKey: string,
    signal: AbortSignal,
    options?: AgentChangeOptions,
  ): Promise<AgentManagement>;
  /**
   * Forced update of an installed Agent to the releases dokod's public
   * channels name. The Cloud Computer stops the Agent's tasks first; a paused
   * Cloud Computer is woken briefly. The reply carries the Cloud Computer's action (kind upgrade).
   */
  upgrade(
    computerId: string,
    agentKey: string,
    signal: AbortSignal,
  ): Promise<AgentManagement>;
  /** An Agent change; see {@link AgentManageClient.install}. */
  uninstall(
    computerId: string,
    agentKey: string,
    signal: AbortSignal,
    options?: UninstallAgentOptions,
  ): Promise<AgentManagement>;
}
