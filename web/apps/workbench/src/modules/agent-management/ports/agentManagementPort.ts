import type {
  AgentLogin,
  AgentLoginTerminal,
  AgentModelSources,
  AgentChangeOptions,
  UninstallAgentOptions,
  AgentManagement,
  AgentUsageLimitsRefresh,
  ModelSource,
  ModelSourceWrite,
  SourceModelCatalog,
  AgentDirectory,
} from "../domain/models";
import type { InstallationAction } from "../domain/installation";
import { t } from "../../../i18n";

/** The computer is not running or could not be reached. */
export class ComputerUnavailable extends Error {
  constructor(message = t("computers.management.errors.computerUnavailable")) {
    super(message);
    this.name = "ComputerUnavailable";
  }
}
export interface AgentManagementPort {
  listAgents(signal: AbortSignal, computerId?: string): Promise<AgentDirectory>;
  logoutAgentAccount(
    computerId: string,
    agentKey: string,
    signal: AbortSignal,
    options?: AgentChangeOptions,
  ): Promise<AgentManagement>;
  /** Reads the usage limits from the computer; wake (the user's explicit refresh) wakes a sleeping computer. */
  refreshAgentUsageLimits(
    computerId: string,
    agentKey: string,
    wake: boolean,
    signal: AbortSignal,
  ): Promise<AgentUsageLimitsRefresh>;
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
  sources(signal: AbortSignal): Promise<ModelSource[]>;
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
  saveSource(
    input: ModelSourceWrite,
    signal: AbortSignal,
  ): Promise<ModelSource>;
  deleteSource(id: string, signal: AbortSignal): Promise<void>;
  /** Agent changes: AGENT_BUSY saves nothing; `interrupt` stops the Agent's tasks first. */
  install(
    computerId: string,
    agentKey: string,
    signal: AbortSignal,
    options?: AgentChangeOptions,
  ): Promise<AgentManagement>;
  upgrade(
    computerId: string,
    agentKey: string,
    signal: AbortSignal,
  ): Promise<AgentManagement>;
  uninstall(
    computerId: string,
    agentKey: string,
    signal: AbortSignal,
    options?: UninstallAgentOptions,
  ): Promise<AgentManagement>;
  /**
   * AgentManagement actions of a running computer; never wakes it. A stopped computer
   * throws {@link ComputerUnavailable}. A computer that predates actions has none.
   * Optional so computers without computer actions can omit it.
   */
  installationActions?(
    computerId: string,
    signal: AbortSignal,
  ): Promise<InstallationAction[]>;
}
export { agentChangeRefusal } from "@dokod/sdk";
