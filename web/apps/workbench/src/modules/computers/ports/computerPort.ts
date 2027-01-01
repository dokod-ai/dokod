import type { GitHubAuthorization, GitHubAuthorizationOptions, GitHubConnection } from "@dokod/sdk";
import { t } from "../../../i18n";
import type { AccountSkillsPort } from "../domain/managedSkill";
import type {
  AccountConnector,
  BeginAuthorizationOptions,
  ConnectorAccount,
  ConnectorDirectoryPage,
  ConnectorDirectoryQuery,
  ConnectorRequestDetail,
} from "../domain/connector";

/**
 * dokod observations and pure account-level Connector operations.
 * None of these methods ever wake, create, resume, or renew a sandbox.
 */
export interface ComputerPort {
  readonly accountSkills: AccountSkillsPort;
  /** Searches and paginates the Connector directory (built-in connectors + Composio). */
  directory(
    query: ConnectorDirectoryQuery,
    signal: AbortSignal,
  ): Promise<ConnectorDirectoryPage>;
  /** Account-level enabled connector rows. */
  accountConnectors(signal: AbortSignal): Promise<AccountConnector[]>;
  /** Enables or disables a connector at the account level. */
  setAccountConnector(
    key: string,
    enabled: boolean,
    signal: AbortSignal,
  ): Promise<AccountConnector>;
  /** Reads one conversation-originated connector request; never activates a computer. */
  connectorRequest(
    id: string,
    signal: AbortSignal,
  ): Promise<ConnectorRequestDetail>;
  /** Saves the connector chosen for a blocked task; never activates a computer. */
  selectForRequest(
    id: string,
    threadId: string,
    key: string,
    signal: AbortSignal,
  ): Promise<void>;
  /** Dismisses one pending connector request without waking any sandbox. */
  dismissRequest(
    id: string,
    signal: AbortSignal,
  ): Promise<ConnectorRequestDetail>;
  listAuthorizations(key: string, signal: AbortSignal): Promise<ConnectorAccount[]>;
  beginAuthorization(
    key: string,
    signal: AbortSignal,
    options?: BeginAuthorizationOptions,
  ): Promise<ConnectorAccount>;
  watchMCPReturn(redirectUrl: string, signal: AbortSignal, onReturn: () => void): void;
  refreshAuthorization(id: string, signal: AbortSignal): Promise<ConnectorAccount>;
  disconnectAuthorization(id: string, signal: AbortSignal): Promise<ConnectorAccount>;
  setDefaultAuthorization(id: string, signal: AbortSignal): Promise<ConnectorAccount>;
  updateAuthorizationLabel(
    id: string,
    label: string,
    signal: AbortSignal,
  ): Promise<ConnectorAccount>;
  /** Reads the Account's dokod GitHub connection; never activates a computer. */
  githubConnectionConnection(signal: AbortSignal): Promise<GitHubConnection>;
  /** Probes GitHub to verify whether the stored OAuth token is still valid. */
  verifyGitHubConnection(signal: AbortSignal, options?: { force?: boolean }): Promise<GitHubConnection>;
  authorizeGitHubConnection(signal: AbortSignal, options?: GitHubAuthorizationOptions): Promise<GitHubAuthorization>;
  disconnectGitHubConnection(signal: AbortSignal): Promise<void>;
  openExternalUrl(url: string): boolean;
}

/** The deployment has not enabled the Connector service. */
export class ConnectorsUnavailable extends Error {
  constructor() {
    super(t("computers.connectors.unavailable"));
  }
}
