import type { MCPOAuthCallbackInput } from "../../shared/mcpOAuthCallback";
import type { AuthorizationReturnTarget, GitHubConnection, WorkRegion } from "@dokod/sdk";
import type { AccountSkillsState } from "./domain/managedSkill";
import { createDecorator } from "@dokod/infra/di";
import type { AgentRef, ManagedAgent } from "../agent-management/contract";
import type { CloudComputerSize } from "../computer-directory/contract";
import type {
  AccountConnector,
  BeginAuthorizationOptions,
  ConnectorAccount,
  ConnectorDirectoryItem,
} from "./domain/connector";
import type { ComputerTab } from "./domain/computer";
import type { ChatSetup, ChatSetupPlace } from "./domain/chatSetup";
export type { ComputerTab } from "./domain/computer";
export { chatSetupRunning, type ChatSetup, type ChatSetupPlace } from "./domain/chatSetup";
export { accountAgentInstallation } from "./domain/agentInstallation";

export type ReadonlyState<T> = T extends readonly (infer Value)[]
  ? readonly ReadonlyState<Value>[]
  : T extends object
    ? { readonly [Key in keyof T]: ReadonlyState<T[Key]> }
    : T;

export interface AuthorizationState {
  phase: "loading" | "ready" | "error";
  /** `null` when the Account has never authorized this Connector. */
  value: ConnectorAccount | null;
  /** All active/visible ConnectorAccounts under this Connector key. */
  accounts: ConnectorAccount[];
  error: string;
  busy: "" | "begin" | "refresh" | "disconnect" | "default" | "rename";
}

export interface GitHubConnectionState {
  phase: "idle" | "loading" | "ready" | "error";
  connection: GitHubConnection | null;
  busy: "" | "authorize" | "disconnect";
  error: string;
}

export interface ConnectorIntentState {
  busy: "" | "enable" | "disable";
  error: string;
}

export interface ConnectorDirectoryState {
  phase: "idle" | "loading" | "ready" | "error" | "unavailable";
  q: string;
  category: string;
  categories: string[];
  categoryCounts: Record<string, number>;
  items: ConnectorDirectoryItem[];
  nextCursor: string;
  total: number;
  dynamicCatalogUnavailable: boolean;
  error: string;
  refreshing: boolean;
  loadingMore: boolean;
  loadMoreError: string;
}

export interface ComputersState {
  createError: string;
  firstInstallInstalling: boolean;
  firstInstallLogin: AgentRef | null;
  firstInstallSignedIn: AgentRef | null;
  firstInstallError: string;
  firstInstallResumeHome: number;
  /** The setup started from the main conversation; null until the user picks a computer there. */
  chatSetup: ChatSetup | null;
  /** The user turned the conversation's setup offer down. */
  chatSetupDeclined: boolean;
  /**
   * Agents still queued for a computer this page is creating. Once a computer is
   * in the directory the computer card is that computer; this queue is only the
   * Agent keys not yet shown on it. `cardKey` is the React key shared by the
   * placeholder and that computer card.
   */
  pendingComputer: {
    name: string;
    agentKeys: string[];
    existingComputerIds: string[];
    cardKey: string;
  } | null;
  view: {
    computerId: string;
    tab: ComputerTab;
  };
  /** Searchable, paginated Connector directory (built-in connectors + full Composio catalog). The overview also carries the featured connectors. */
  directory: ConnectorDirectoryState;
  /** Independent directory search state for the conversation ConnectorGuidanceDialog. */
  guidanceDirectory: ConnectorDirectoryState;
  /** Account-level connector enablement state, shared across all Cloud Computers and Workspaces. */
  accountConnectors: {
    phase: "idle" | "loading" | "ready" | "error" | "unavailable";
    items: AccountConnector[];
    error: string;
    refreshing: boolean;
  };
  /** Requests in flight and their errors, per Connector key. */
  connectorIntents: Record<string, ConnectorIntentState>;
  /** Account-owned authorizations keyed by Connector key, shared by every computer. */
  authorizations: Record<string, AuthorizationState>;
  /** Account-owned GitHub OAuth connection for git and GitHub CLI. */
  githubConnection: GitHubConnectionState;
}

export type CompleteConnectorMCPAuthorization = (
  input: MCPOAuthCallbackInput,
) => Promise<{ ok: boolean; message: string; returnTarget: AuthorizationReturnTarget }>;

/** Bound to the installation that received the original send intent. */
export interface FirstInstallContinuation {
  readonly signal: AbortSignal;
  readonly sendWithoutLogin: boolean;
  ready(target: ManagedAgent, targetAvailable: () => boolean, onSending: () => void): Promise<void>;
  cancel(): void;
}

export interface ChatSetupInput {
  /** The Mac to install on; unused for a Cloud Computer. */
  readonly macId?: string;
  /** The display name of a new Cloud Computer. */
  readonly computerName: string;
  readonly request: string;
  readonly requestInComposer?: boolean;
  /** Goes on with the picked Agent after an install reported as failed did finish; creates and installs nothing. */
  readonly resume?: boolean;
  /** Binds the user's request, so it is sent at most once. */
  capture(): FirstInstallContinuation | undefined;
}

export interface ComputersService {
  readonly _serviceBrand: undefined;
  readonly store: ReadonlyState<ComputersState>;
  readonly accountSkills: AccountSkills;
  select(computerId: string): void;
  /** Installs on an existing computer and returns whether this starts the first-Agent flow. */
  installAgent(ref: AgentRef, continuation?: FirstInstallContinuation | null): boolean;
  bindFirstInstallDraft(capture: () => FirstInstallContinuation | undefined): () => void;
  /**
   * Creates a new cloud computer with the chosen display name and immediately
   * starts installing each selected Agent on it. No Agent keys creates an
   * empty Cloud Computer. A refusal (such as the account's computer limit) is
   * left in `createError` and resolves false.
   */
  createComputerWithAgents(
    agentKeys: readonly string[],
    name: string,
    options?: {
      openLoginAfterInstall?: boolean;
      continuation?: FirstInstallContinuation | null;
      /** The Cloud Computer size; the default size when omitted. */
      size?: CloudComputerSize;
      /** Where it is created; the region new Cloud Computers go to when omitted. */
      workRegion?: WorkRegion;
      /** The server took the create; the start and the installs follow. */
      onAccepted?: () => void;
      onCreated?: (computer: {
        computerId: string;
        /** True only when `computerId` came directly from this request's create API response. */
        confirmed: boolean;
      }) => void;
    },
  ): Promise<boolean>;
  /** Takes the login target once, if it still needs official account login. */
  consumeFirstInstallLogin(): AgentRef | null;
  cancelFirstInstallLogin(): void;
  /** Picks the kind of computer the conversation sets up; null goes back to the choice. Creates nothing. */
  chooseChatSetupPlace(place: ChatSetupPlace | null): void;
  /** Turns the conversation's setup offer down until the user takes it up again. */
  declineChatSetup(declined: boolean): void;
  /**
   * Creates the Cloud Computer when the account has none, installs the one Agent the user picked and sends their
   * request once it can run. Called again after a failure, it continues with the computer an earlier attempt left.
   */
  startChatSetup(agentKey: string, input: ChatSetupInput): Promise<void>;
  /** Takes the user to the Agent's sign-in on the computers page. Leaving that page does not end the setup. */
  openChatSetupLogin(): void;
  /** Hands back, once, a request the setup ended without sending. */
  takeReturnedChatSetupRequest(): string;
  consumeFirstInstallSignedIn(): AgentRef | null;
  /**
   * Drops the create queue after its Agents are already visible on the
   * computer card. Does not remove the card.
   */
  clearPendingComputer(): void;
  /** Clears the previous create failure before creating a computer. */
  prepareCreate(): void;
  showTab(tab: ComputerTab): void;
  /** Loads only account-level enabled connectors without fetching the full directory. Never touches any sandbox. */
  loadAccountConnectors(options?: { force?: boolean }): Promise<void>;
  /** Concurrently loads account-level connectors, directory, and authorizations. Never touches any sandbox. */
  openConnectors(options?: { force?: boolean }): Promise<void>;
  /** Concurrently loads account-level connectors and guidance directory search results. Never touches any sandbox. */
  openGuidanceConnectors(initialQuery: string): Promise<void>;
  /** Updates the directory search query with debounce and cancels stale requests. */
  setDirectoryQuery(q: string, options?: { immediate?: boolean }): void;
  /** Updates the directory category filter and fetches immediately. */
  setDirectoryFilter(filter: { category?: string }): void;
  /** Fetches the next page of directory results when `nextCursor` is present. */
  loadMoreDirectory(): Promise<void>;
  /** Updates the guidance dialog search query with debounce and cancels stale requests. */
  setGuidanceQuery(q: string, options?: { immediate?: boolean }): void;
  /** Fetches the next page of guidance directory results when `nextCursor` is present. */
  loadMoreGuidanceDirectory(): Promise<void>;
  /** Enables or disables an account-level connector. Never touches any sandbox. */
  setConnectorEnabled(key: string, enabled: boolean): Promise<AccountConnector | null>;
  /** Starts or resumes Account OAuth authorization by key; the user follows `redirectUrl`. */
  authorize(key: string, options?: BeginAuthorizationOptions): Promise<ConnectorAccount | undefined>;
  /** Explicitly asks the Server to verify a pending authorization. */
  refreshAuthorization(key: string, authorizationId?: string): Promise<void>;
  /** Disconnects an Account authorization (specific ID or default). */
  disconnect(key: string, authorizationId?: string): Promise<void>;
  /** Sets one connected authorization as the default account for its Connector. */
  setDefaultAuthorization(key: string, authorizationId: string): Promise<void>;
  /** Renames one ConnectorAccount's user-facing label. */
  updateAuthorizationLabel(key: string, authorizationId: string, label: string): Promise<boolean>;
  /** Reads the Account's dokod GitHub connection. */
  loadGitHubConnection(options?: { force?: boolean }): Promise<void>;
  /** Probes GitHub to verify whether the stored OAuth token is still active. */
  verifyGitHubConnection(options?: { force?: boolean }): Promise<void>;
  /** Opens GitHub's authorization management page and re-verifies on return. */
  openGitHubManageAccess(manageUrl?: string): void;
  /** Connects the account to GitHub. */
  authorizeGitHubConnection(options?: {
    beforeSelect?(): Promise<boolean>;
    onConnected?(): void;
  }): Promise<void>;
  /** Disconnects the Account's dokod GitHub connection. */
  disconnectGitHubConnection(): Promise<void>;
}

export const IComputers = createDecorator<ComputersService>("dokod-computers");

export interface AccountSkills {
  readonly store: ReadonlyState<AccountSkillsState>;
  open(options?: { force?: boolean }): Promise<void>;
  setListActive(active: boolean): void;
  inspect(files: readonly File[]): Promise<void>;
  selectImport(id: string, selected: boolean): void;
  clearImports(): void;
  importSelected(): Promise<void>;
  setEnabled(id: string, enabled: boolean): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  preloadDetail(id: string): void;
  openDetail(id: string): void;
  closeDetail(): void;
  openMarket(): Promise<void>;
  installFromMarket(id: string): Promise<void>;
}

export {
  connectorReference,
  parseConnectorMention,
  type ConnectorReference,
} from "./domain/connectorGuidance";
import type { ConnectorReference } from "./domain/connectorGuidance";
import type { ConnectorRequestDetail } from "./domain/connector";

export interface FeishuBrandIntegration {
  readonly connected: boolean;
  /** Resource authorization status: unauthorized | pending | connected | denied | expired | wrong_user. */
  readonly resourceStatus: string;
  readonly displayName: string;
  readonly onConnect: () => Promise<void> | void;
  readonly onManageResources: () => Promise<void> | void;
}

export interface FeishuIntegrations {
  readonly loading?: boolean;
  readonly error?: string;
  readonly onRetry?: () => void;
  readonly feishu: FeishuBrandIntegration;
  readonly lark: FeishuBrandIntegration;
}

export interface ConnectorGuidanceState {
  reference: ConnectorReference | null;
  setupError: string;
  selecting: boolean;
  requests: Record<string, ConnectorRequestDetail>;
  loadingRequestIds: Record<string, boolean>;
  dismissingRequestIds: Record<string, boolean>;
  requestErrors: Record<string, string>;
}

export type ConnectorRequestSelectResult =
  | { readonly status: "selected" }
  | { readonly status: "already_continued" }
  | { readonly status: "failed"; readonly error: string };

export interface ConnectorGuidance {
  readonly _serviceBrand: undefined;
  readonly store: ReadonlyState<ConnectorGuidanceState>;
  open(reference: ConnectorReference): void;
  prepareSetup(key: string): Promise<boolean>;
  selectRequest(
    requestId: string,
    threadId: string,
    key: string,
  ): Promise<ConnectorRequestSelectResult>;
  dismissRequest(requestId: string): Promise<boolean>;
  ensureRequest(requestId: string): void;
  refreshRequest(requestId: string): Promise<void>;
  close(): void;
}

export const IConnectorGuidance = createDecorator<ConnectorGuidance>("workbench-connector-guidance");
