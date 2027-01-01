import { connectGitHub, githubConnectionError } from "../../../shared/githubConnection";
import { desktopReturnTarget, isDesktopShell } from "../../../shared/desktopShell";
import { AccountSkillsService, type AccountSkillUpdates } from "./managedSkillsService";
import { proxy, subscribe } from "valtio/vanilla";
import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../../../i18n";
import { actionErrorMessage, actionPending, isSelectable, type AgentManagementService, type AgentRef, type ManagedAgent } from "../../agent-management/contract";
import { DokodRequestError, type WorkRegion } from "@dokod/sdk";
import { preloadChatImageUrl } from "../../../shared/chat/imagePreloadCache";
import {
  resetAccountSkillChipCatalog,
  syncAccountSkillChipCatalog,
} from "../../../shared/chat/skillChipCatalog";
import { errorMessage } from "../../../shared/errors";
import { retryDynamicImport } from "../../../shared/preloadableLazy";
import type {
  AuthorizationState,
  ConnectorDirectoryState,
  ConnectorIntentState,
  ChatSetupInput,
  ComputersService as IComputersService,
  ComputersState,
  FirstInstallContinuation,
} from "../contract";
import {
  FEATURED_CONNECTOR_KEYS,
  isNoAuthConnector,
  needsAccountAuthorization,
  type AccountConnector,
  type BeginAuthorizationOptions,
  type ConnectorAccount,
  type ConnectorDirectoryItem,
  type ConnectorDirectoryPage,
} from "../domain/connector";
import {
  type ComputerTab,
} from "../domain/computer";
import { matchesConnectorGuidanceQuery } from "../domain/connectorGuidance";
import { accountAgentInstallation, firstInstallReadyDeadlineMs } from "../domain/agentInstallation";
import { chatSetupRunning, type ChatSetup, type ChatSetupPlace } from "../domain/chatSetup";
import {
  ConnectorsUnavailable,
  type ComputerPort,
} from "../ports/computerPort";
import { cloudComputers, mostRecentComputer, type CloudComputerSize, type IComputerDirectory } from "../../computer-directory/contract";

const DIRECTORY_PAGE_SIZE = 60;
// Overview mode: connectors sampled per category by the server; matches the
// discover page preview count so every section renders full.
const DIRECTORY_OVERVIEW_CATEGORY_LIMIT = 4;
const DIRECTORY_CACHE_MAX_ENTRIES = 32;
const DIRECTORY_CACHE_FRESH_MS = 60_000;
const SEARCH_DEBOUNCE_MS = 250;

/** Loaded once a user without a computer picks one in the conversation; everyone else never downloads it. */
const loadChatSetupFlow = () => retryDynamicImport(() => import("./chatSetupFlow"));

function emptyDirectoryState(): ConnectorDirectoryState {
  return {
    phase: "idle",
    q: "",
    category: "",
    categories: [],
    categoryCounts: {},
    items: [],
    nextCursor: "",
    total: 0,
    dynamicCatalogUnavailable: false,
    error: "",
    refreshing: false,
    loadingMore: false,
    loadMoreError: "",
  };
}

const GITHUB_MANAGE_RETURN_TIMEOUT_MS = 15 * 60_000;

export interface GitHubConnectionUpdates {
  onChanged(changed: () => void): () => void;
}

/**
 * Owns computer selection, account Skills, and Account-level
 * Connectors (searchable directory, enablement, authorizations, GitHub import).
 * No connector operation ever wakes or contacts a sandbox.
 */
export class ComputersService implements IComputersService {
  readonly _serviceBrand = undefined;
  readonly accountSkills: AccountSkillsService;
  readonly store: ComputersState = proxy({
    createError: "",
    firstInstallInstalling: false,
    firstInstallLogin: null,
    firstInstallSignedIn: null,
    firstInstallError: "",
    firstInstallResumeHome: 0,
    chatSetup: null,
    chatSetupDeclined: false,
    pendingComputer: null,
    view: {
      computerId: "",
      tab: "agents" as ComputerTab,
    },
    directory: emptyDirectoryState(),
    guidanceDirectory: emptyDirectoryState(),
    accountConnectors: {
      phase: "idle" as ComputersState["accountConnectors"]["phase"],
      items: [],
      error: "",
      refreshing: false,
    },
    connectorIntents: {},
    authorizations: {},
    githubConnection: {
      phase: "idle" as ComputersState["githubConnection"]["phase"],
      connection: null,
      busy: "",
      error: "",
    },
  });
  private readonly lifetime = new AbortController();
  private readonly directoryController: DirectoryQueryController;
  private readonly guidanceDirectoryController: DirectoryQueryController;
  private accountConnectorsRead: Promise<void> | null = null;
  private githubConnectionRead: Promise<void> | null = null;
  private githubConnectionGeneration = 0;
  private githubConnectionReloadQueued = false;
  private githubConnectionVerify: { force: boolean; promise: Promise<void> } | null = null;
  private githubManageReturn: AbortController | null = null;
  private readonly mcpReturns = new Map<string, AbortController>();
  private readonly authorizationReads = new Map<string, Promise<void>>();
  private readonly authorizationGenerations = new Map<string, number>();
  private readonly connectorIntentGenerations = new Map<string, number>();
  private readonly connectorIntentChains = new Map<string, Promise<unknown>>();
  private readonly authOptimisticChains = new Map<string, Promise<unknown>>();
  private readonly unsubscribe: (() => void)[] = [];
  private computerCardSeq = 0;
  private firstInstallLoginTarget: ManagedAgent | null = null;
  private firstInstallLoginOpened = false;
  private captureFirstInstallDraft: (() => FirstInstallContinuation | undefined) | undefined;
  private firstInstallContinuation: FirstInstallContinuation | undefined;
  private stopFirstInstallLogin: (() => void) | null = null;

  constructor(
    private readonly port: ComputerPort,
    private readonly computers: IComputerDirectory,
    private readonly management: AgentManagementService,
    accountSkillUpdates: AccountSkillUpdates,
    gitHubConnectionUpdates?: GitHubConnectionUpdates,
  ) {
    this.accountSkills = new AccountSkillsService(this.port.accountSkills, this.lifetime.signal, accountSkillUpdates);
    if (gitHubConnectionUpdates) {
      this.unsubscribe.push(
        gitHubConnectionUpdates.onChanged(() => {
          if (this.store.githubConnection.phase !== "idle") {
            void this.loadGitHubConnection({ force: true });
          }
        }),
      );
    }
    const syncSkillChipCatalog = () => {
      syncAccountSkillChipCatalog({
        skills: this.accountSkills.store.skills,
        builtinSkills: this.accountSkills.store.builtinSkills,
      });
    };
    syncSkillChipCatalog();
    this.unsubscribe.push(
      subscribe(this.accountSkills.store, syncSkillChipCatalog),
      () => resetAccountSkillChipCatalog(),
    );
    this.directoryController = new DirectoryQueryController(
      this.store.directory,
      this.port,
      this.lifetime.signal,
      (items) => this.seedDirectoryAuthorizations(items),
      FEATURED_CONNECTOR_KEYS,
    );
    this.guidanceDirectoryController = new DirectoryQueryController(
      this.store.guidanceDirectory,
      this.port,
      this.lifetime.signal,
      (items) => this.seedDirectoryAuthorizations(items),
      [],
      (query) => this.localGuidanceDirectoryMatches(query),
    );
    const followFocus = () => {
      const computerId = focusedComputer(management.store.focusedAgentKey);
      if (computerId) {
        this.store.view.computerId = computerId;
        this.store.view.tab = "agents";
      } else if (
        !this.store.view.computerId ||
        !computers.store.directory.computers.some((computer) => computer.computerId === this.store.view.computerId)
      ) {
        this.store.view.computerId = mostRecentComputer(computers.store.directory.computers)?.computerId ?? "";
      }
    };
    this.unsubscribe.push(subscribe(management.store, followFocus), subscribe(computers.store.directory, followFocus));
    followFocus();
  }

  select(computerId: string): void {
    this.management.focus();
    this.store.view.computerId = computerId;
  }

  bindFirstInstallDraft(capture: () => FirstInstallContinuation | undefined): () => void {
    this.captureFirstInstallDraft = capture;
    return () => { if (this.captureFirstInstallDraft === capture) this.captureFirstInstallDraft = undefined; };
  }

  installAgent(ref: AgentRef, continuation?: FirstInstallContinuation | null): boolean {
    const installation = accountAgentInstallation(this.computers.store.directory.computers, this.management.store);
    if (installation === "unknown") {
      continuation?.cancel();
      return false;
    }
    // The conversation's setup already follows the account's first Agent.
    const firstInstall = installation === "empty" && !chatSetupRunning(this.store.chatSetup);
    const target = this.management.agent(ref);
    this.select(ref.computerId);
    const intent = continuation === undefined && firstInstall ? this.captureFirstInstallDraft?.() : continuation;
    this.startAgentInstall(target, firstInstall, intent ?? undefined);
    return firstInstall;
  }

  private startAgentInstall(target: ManagedAgent, followLogin: boolean, continuation?: FirstInstallContinuation): void {
    void target.install();
    if (followLogin) this.followFirstInstallLogin(target, continuation);
    else continuation?.cancel();
  }

  prepareCreate(): void {
    if (this.lifetime.signal.aborted || this.computers.store.activity.creating) return;
    this.store.createError = "";
    this.store.firstInstallError = "";
  }

  async createComputerWithAgents(
    agentKeys: readonly string[],
    name: string,
    options?: {
      openLoginAfterInstall?: boolean;
      continuation?: FirstInstallContinuation | null;
      size?: CloudComputerSize;
      workRegion?: WorkRegion;
      /** The server took the create; the start and the installs follow. */
      onAccepted?: () => void;
      onCreated?: (computer: {
        computerId: string;
        confirmed: boolean;
      }) => void;
    },
  ): Promise<boolean> {
    const trimmedName = name.trim();
    if (
      !trimmedName ||
      this.store.pendingComputer ||
      this.computers.store.activity.creating
    ) {
      options?.continuation?.cancel();
      return false;
    }
    const firstInstall = options?.openLoginAfterInstall && agentKeys.length === 1 &&
      !chatSetupRunning(this.store.chatSetup) &&
      accountAgentInstallation(this.computers.store.directory.computers, this.management.store) === "empty";
    const intent = options?.continuation === undefined && firstInstall ? this.captureFirstInstallDraft?.() : options?.continuation;
    this.store.createError = "";
    const existingComputerIds = cloudComputers(this.computers.store).map(
      (computer) => computer.computerId,
    );
    const cardKey = `creating-computer-${++this.computerCardSeq}`;
    this.store.pendingComputer = {
      name: trimmedName,
      agentKeys: [...agentKeys],
      existingComputerIds,
      cardKey,
    };
    const existing = new Set(existingComputerIds);
    try {
      const confirmedComputer = await this.computers.createCloud(trimmedName, options?.size, options?.workRegion);
      if (this.lifetime.signal.aborted) return false;
      const created = confirmedComputer ?? cloudComputers(this.computers.store).find(
        (computer) => !existing.has(computer.computerId),
      );
      if (!created) {
        intent?.cancel();
        this.store.createError =
          this.computers.store.activity.createError ||
          t("computers.computer.errors.createFailed");
        this.clearPendingComputer();
        return false;
      }
      options?.onAccepted?.();
      const confirmed = Boolean(confirmedComputer);
      // Install wakes the computer, and a wake joins a start still in progress, so
      // installing before the first start ends would hold the request for minutes.
      const ready = await this.computers.started(created.computerId);
      if (this.lifetime.signal.aborted) return false;
      if (!ready) {
        // A failed or timed-out start shows on the computer's card or the directory's error.
        intent?.cancel();
        this.clearPendingComputer();
        return false;
      }
      // A new computer lists its Agents before its first report; read them to install.
      await this.management.refreshComputer(created.computerId).catch(() => {});
      if (this.lifetime.signal.aborted) return false;
      options?.onCreated?.({
        computerId: created.computerId,
        confirmed,
      });
      this.select(created.computerId);
      this.store.view.tab = "agents";
      const agents = this.management.agents(created.computerId);
      const targets = agentKeys.map((agentKey) =>
        agents.find((item) => item.ref.agentKey === agentKey),
      );
      if (targets.some((target) => !target)) {
        intent?.cancel();
        this.store.createError = t("computers.computer.errors.createdAgentNotFound");
      }
      // The Agent service runs one action per Agent, so different Agents install in parallel.
      // begin() marks submitting before the request, which is what puts the card on screen.
      const started: string[] = [];
      for (let index = 0; index < agentKeys.length; index += 1) {
        const target = targets[index];
        const agentKey = agentKeys[index];
        if (!target || !agentKey) continue;
        this.startAgentInstall(target, Boolean(firstInstall && confirmed), intent ?? undefined);
        if (target.store.operation.phase !== "idle") started.push(agentKey);
      }
      if (this.lifetime.signal.aborted) return false;
      const pending = this.store.pendingComputer;
      const startedAll = targets.every(Boolean);
      if (!pending) return startedAll;
      // Keep the queue until those Agents have been painted on the same card.
      // A key that never left idle will not appear there, so drop it now.
      if (started.length === 0) this.clearPendingComputer();
      else if (started.length !== pending.agentKeys.length) {
        this.store.pendingComputer = {
          name: pending.name,
          agentKeys: started,
          existingComputerIds: pending.existingComputerIds,
          cardKey: pending.cardKey,
        };
      }
      return startedAll;
    } catch (error) {
      intent?.cancel();
      if (this.lifetime.signal.aborted) return false;
      this.store.createError = errorMessage(error);
      // The queue is not the card. A computer already in the directory keeps the
      // card; with no computer, dropping the queue removes the placeholder.
      this.clearPendingComputer();
      return false;
    }
  }

  private followFirstInstallLogin(target: ManagedAgent, continuation?: FirstInstallContinuation): void {
    this.clearFirstInstallLogin();
    this.store.firstInstallSignedIn = null;
    this.store.firstInstallError = "";
    this.firstInstallLoginTarget = target;
    this.firstInstallContinuation = continuation;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let watchedDeadline = 0;
    let attemptId: string | undefined;
    const observation = new AbortController();
    let directoryReread = false;
    let preparing = false;
    let readyDeadline = 0;
    let signedIn = false;
    const initialLogin = target.account.store.login?.state === "pending" ? undefined : target.account.store.login?.id;
    let loginRequested = false;
    const initialError = target.account.store.mutationError;
    const initialCancellation = target.account.store.loginCancellationRevision;
    const deadline = (at: number) => {
      if (watchedDeadline === at) return;
      watchedDeadline = at;
      clearTimeout(timeout);
      timeout = at ? setTimeout(update, Math.max(0, at - Date.now())) : undefined;
    };

    const awaitReady = () => {
      if (!readyDeadline) readyDeadline = Date.now() + firstInstallReadyDeadlineMs;
      if (Date.now() >= readyDeadline) {
        if (continuation && !continuation.signal.aborted) {
          toast.info(t(preparing ? "agent.errors.modelCatalogNotReady" : "assistant.errors.agentInstallSourceNotReady"));
        }
        this.clearFirstInstallLogin();
        return;
      }
      deadline(readyDeadline);
      if (!directoryReread) {
        directoryReread = true;
        void this.management.refreshComputer(target.ref.computerId, observation.signal).catch(() => {});
      }
    };

    const update = () => {
      if (observation.signal.aborted || this.firstInstallLoginTarget !== target) return;
      const { management, operation, action } = target.store;
      const account = target.account.store;
      const computerExists = Boolean(this.computers.find(target.ref.computerId));
      const installAction = action?.kind === "install" ? action : null;
      if (!computerExists) {
        this.clearFirstInstallLogin();
        return;
      }
      const submittingInstall = operation.phase !== "idle" && operation.kind === "install";
      const pendingInstall = actionPending(installAction);
      if (submittingInstall || pendingInstall) {
        this.store.firstInstallInstalling = true;
        deadline(pendingInstall && !submittingInstall ? Date.parse(installAction.expiresAt) : 0);
        return;
      }
      this.store.firstInstallInstalling = false;
      if (management.state !== "installed" || installAction?.state === "failed" || installAction?.state === "pending") {
        this.store.firstInstallError = t("assistant.errors.agentInstallFailed");
        if (installAction?.state === "pending") this.store.firstInstallError += ` ${actionErrorMessage("INSTALLATION_TIMEOUT")}`;
        this.clearFirstInstallLogin();
        return;
      }

      const login = account.login;
      if (this.firstInstallLoginOpened) {
        if (login?.state === "pending") attemptId ??= login.id;
        loginRequested ||= account.busy === "login" || login?.state === "pending";
        if (account.busy === "cancel" || account.loginCancellationRevision !== initialCancellation ||
            (attemptId && login && login.id !== attemptId) ||
            (attemptId && !login && !account.busy && account.status !== "signed_in") ||
            (login && (login.id !== initialLogin || attemptId === login.id) &&
              (login.state === "failed" || login.state === "cancelled" || login.state === "expired")) ||
            (account.mutationError && !account.busy && (loginRequested || account.mutationError !== initialError))) {
          this.clearFirstInstallLogin();
          return;
        }
        if (login?.state === "pending" || account.busy) return;
      }

      const accountReady = account.status === "signed_in" ||
        (account.status === "unknown" && management.account === "signed_in");
      const targetAvailable = () => !observation.signal.aborted && isSelectable(target.store) &&
        Boolean(this.computers.find(target.ref.computerId));
      if (preparing) {
        if (!targetAvailable() || continuation?.signal.aborted || (this.firstInstallLoginOpened && !accountReady)) this.clearFirstInstallLogin();
        else awaitReady();
        return;
      }
      if (this.firstInstallLoginOpened && !accountReady && login?.state === "succeeded" &&
          login.id !== initialLogin) {
        awaitReady();
        return;
      }
      if (targetAvailable()) {
        if (this.firstInstallLoginOpened && !accountReady) return;
        if (this.firstInstallLoginOpened && !signedIn) this.store.firstInstallSignedIn = target.ref;
        if (!continuation || continuation.signal.aborted ||
            (!this.firstInstallLoginOpened && !continuation.sendWithoutLogin)) {
          this.clearFirstInstallLogin();
          return;
        }
        preparing = true;
        directoryReread = true;
        if (!readyDeadline) readyDeadline = Date.now() + firstInstallReadyDeadlineMs;
        deadline(readyDeadline);
        void continuation.ready(target, targetAvailable, () => { this.store.firstInstallResumeHome++; })
          .finally(() => { if (!observation.signal.aborted) this.clearFirstInstallLogin(); });
        return;
      }
      if (accountReady) {
        if (!signedIn) {
          signedIn = true;
          if (this.firstInstallLoginOpened) this.store.firstInstallSignedIn = target.ref;
        }
        if (!continuation || continuation.signal.aborted ||
            (!this.firstInstallLoginOpened && !continuation.sendWithoutLogin)) {
          this.clearFirstInstallLogin();
        } else {
          awaitReady();
        }
        return;
      }
      deadline(0);
      if (account.unsupported || (!account.loginMethods.length && login?.state !== "pending")) {
        this.clearFirstInstallLogin();
      } else if (!this.firstInstallLoginOpened) {
        this.store.firstInstallLogin = target.ref;
      }
    };
    const stops = [
      subscribe(target.store, update),
      subscribe(target.account.store, update),
      subscribe(this.computers.store.directory, update),
    ];
    continuation?.signal.addEventListener("abort", update);
    this.stopFirstInstallLogin = () => {
      clearTimeout(timeout);
      observation.abort();
      continuation?.signal.removeEventListener("abort", update);
      stops.forEach((stop) => stop());
    };
    update();
  }

  chooseChatSetupPlace(place: ChatSetupPlace | null): void {
    if (this.lifetime.signal.aborted || chatSetupRunning(this.store.chatSetup)) return;
    if (place) void loadChatSetupFlow().catch(() => {});
    this.store.chatSetupDeclined = false;
    this.store.chatSetup = place && {
      place, phase: "choosing", computerId: "", agentKey: "", request: "", requestInComposer: false, requestReturned: false, failedStep: "", error: "",
    };
  }

  declineChatSetup(declined: boolean): void {
    if (this.lifetime.signal.aborted || chatSetupRunning(this.store.chatSetup)) return;
    this.store.chatSetup = null;
    this.store.chatSetupDeclined = declined;
  }

  async startChatSetup(agentKey: string, input: ChatSetupInput): Promise<void> {
    const chosen = this.store.chatSetup;
    if (
      this.lifetime.signal.aborted || !chosen || (chosen.phase !== "choosing" && chosen.phase !== "failed") ||
      this.store.pendingComputer || this.computers.store.activity.creating
    ) return;
    this.store.chatSetup = {
      ...chosen,
      phase: chosen.place === "cloud" && !input.resume ? "creating" : "installing",
      computerId: input.resume ? chosen.computerId : "", agentKey, request: input.request, requestInComposer: input.requestInComposer ?? false, requestReturned: false, failedStep: "", error: "",
    };
    const setup = this.store.chatSetup;
    const continuation = input.capture();
    try {
      const { runChatSetup } = await loadChatSetupFlow();
      await runChatSetup(setup, input, continuation, {
        computers: this.computers,
        management: this.management,
        signal: this.lifetime.signal,
        show: (computerId) => {
          this.select(computerId);
          this.store.view.tab = "agents";
        },
        removed: () => {
          this.store.chatSetup = null;
          this.store.firstInstallLogin = null;
        },
        finished: () => {
          this.store.firstInstallLogin = null;
          this.store.firstInstallResumeHome++;
        },
      });
    } catch (error) {
      continuation?.cancel();
      if (this.lifetime.signal.aborted) return;
      Object.assign(setup, {
        phase: "failed", failedStep: setup.phase === "creating" ? "create" : "install", error: errorMessage(error),
      } satisfies Partial<ChatSetup>);
    }
  }

  openChatSetupLogin(): void {
    const setup = this.store.chatSetup;
    if (setup?.phase !== "sign_in") return;
    this.store.firstInstallLogin = { computerId: setup.computerId, agentKey: setup.agentKey };
  }

  takeReturnedChatSetupRequest(): string {
    const setup = this.store.chatSetup;
    if (setup?.phase !== "ready" || !setup.requestReturned) return "";
    const { request, requestInComposer } = setup;
    setup.request = "";
    // What the user made of it in the composer since then is theirs to send.
    return requestInComposer ? "" : request;
  }

  consumeFirstInstallLogin(): AgentRef | null {
    const target = this.store.firstInstallLogin;
    if (!target) return null;
    this.firstInstallLoginOpened = !chatSetupRunning(this.store.chatSetup);
    this.store.firstInstallLogin = null;
    return target;
  }

  cancelFirstInstallLogin(): void {
    if (this.firstInstallLoginOpened) this.clearFirstInstallLogin();
  }

  consumeFirstInstallSignedIn(): AgentRef | null {
    const target = this.store.firstInstallSignedIn;
    this.store.firstInstallSignedIn = null;
    return target;
  }

  private clearFirstInstallLogin(): void {
    this.stopFirstInstallLogin?.();
    this.stopFirstInstallLogin = null;
    this.firstInstallContinuation?.cancel();
    this.firstInstallContinuation = undefined;
    this.firstInstallLoginTarget = null;
    this.firstInstallLoginOpened = false;
    this.store.firstInstallInstalling = false;
    this.store.firstInstallLogin = null;
  }

  clearPendingComputer(): void {
    if (this.lifetime.signal.aborted) return;
    this.store.pendingComputer = null;
  }

  showTab(tab: ComputerTab): void {
    this.management.focus();
    this.store.view.tab = tab;
  }

  /** Concurrently loads account-level connectors, directory, authorizations, and GitHub import state. */
  async openConnectors(options?: { force?: boolean }): Promise<void> {
    if (this.lifetime.signal.aborted) return;
    void this.loadGitHubConnection(options);
    await Promise.all([
      this.loadAccountConnectors(options),
      this.directoryController.load(options),
    ]);
  }

  /** Concurrently loads account-level connectors and guidance directory search results. */
  async openGuidanceConnectors(initialQuery: string): Promise<void> {
    if (this.lifetime.signal.aborted) return;
    void this.loadGitHubConnection();
    await Promise.all([
      this.loadAccountConnectors(),
      this.guidanceDirectoryController.resetAndLoad(initialQuery),
    ]);
  }

  setDirectoryQuery(q: string, options?: { immediate?: boolean }): void {
    this.directoryController.setQuery(q, options);
  }

  setDirectoryFilter(filter: { category?: string }): void {
    this.directoryController.setFilter(filter);
  }

  loadMoreDirectory(): Promise<void> {
    return this.directoryController.loadMore();
  }

  setGuidanceQuery(q: string, options?: { immediate?: boolean }): void {
    this.guidanceDirectoryController.setQuery(q, options);
  }

  loadMoreGuidanceDirectory(): Promise<void> {
    return this.guidanceDirectoryController.loadMore();
  }

  loadAccountConnectors(options?: { force?: boolean }): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.accountConnectorsRead) return this.accountConnectorsRead;
    const account = this.store.accountConnectors;
    if (!options?.force && account.phase === "ready") return Promise.resolve();
    if (account.phase === "ready" || account.phase === "error") account.refreshing = true;
    else account.phase = "loading";
    const read = (async () => {
      try {
        const items = await this.port.accountConnectors(this.lifetime.signal);
        if (this.lifetime.signal.aborted) return;
        const inFlightByKey = new Map<string, AccountConnector>();
        for (const key of this.connectorIntentChains.keys()) {
          const current = this.store.accountConnectors.items.find((item) => item.key === key);
          if (current) inFlightByKey.set(key, cloneAccountConnector(current));
        }
        const merged = items.map((item) => inFlightByKey.get(item.key) ?? item);
        for (const [key, item] of inFlightByKey) {
          if (!merged.some((entry) => entry.key === key)) {
            merged.push(item);
          }
        }
        merged.sort((a, b) => a.key.localeCompare(b.key));
        account.items = merged;
        account.phase = "ready";
        account.error = "";
        this.seedDirectoryAuthorizations(merged);
      } catch (error) {
        if (this.lifetime.signal.aborted) return;
        if (error instanceof ConnectorsUnavailable) {
          account.phase = "unavailable";
          account.error = "";
        } else {
          if (account.phase !== "ready") account.phase = "error";
          account.error = errorMessage(error);
        }
      } finally {
        if (!this.lifetime.signal.aborted) account.refreshing = false;
        this.accountConnectorsRead = null;
      }
    })();
    this.accountConnectorsRead = read;
    return read;
  }

  setConnectorEnabled(
    key: string,
    enabled: boolean,
  ): Promise<AccountConnector | null> {
    if (this.lifetime.signal.aborted) return Promise.resolve(null);
    const intent = this.intent(key);
    if (intent.busy) return Promise.resolve(null);
    const existing = this.store.accountConnectors.items.find((item) => item.key === key);
    const dir =
      this.store.directory.items.find((item) => item.key === key) ??
      this.store.guidanceDirectory.items.find((item) => item.key === key);
    const isOptimistic = !enabled || isNoAuthConnector(dir ?? existing ?? {});
    const generation = this.bumpConnectorIntentGeneration(key);
    const prevItem = existing ? cloneAccountConnector(existing) : null;
    const prevDirEnabled = dir?.enabled ?? existing?.enabled ?? false;
    intent.error = "";

    const optimistic: AccountConnector | null = isOptimistic
      ? existing
        ? { ...cloneAccountConnector(existing), enabled }
        : {
            key,
            enabled,
            updatedAt: "",
            displayName: dir?.displayName || "",
            description: dir?.description || "",
            iconUrl: dir?.iconUrl || "",
            implementation: dir?.implementation || "",
            authorizationKind: dir?.authorizationKind || "",
            accounts: dir?.accounts ? dir.accounts.map((a) => ({ ...a })) : [],
          }
      : null;

    if (optimistic) {
      this.upsertAccountConnector(optimistic);
      this.syncDirectoryEnabled(key, enabled);
    } else {
      intent.busy = "enable";
    }

    return this.enqueueConnectorIntent(key, async () => {
      try {
        if (this.lifetime.signal.aborted) return null;
        const saved = await this.port.setAccountConnector(key, enabled, this.lifetime.signal);
        if (
          this.lifetime.signal.aborted ||
          generation !== this.connectorIntentGeneration(key)
        ) {
          return null;
        }
        const latestExisting = this.store.accountConnectors.items.find((item) => item.key === key);
        const latestDir =
          this.store.directory.items.find((item) => item.key === key) ??
          this.store.guidanceDirectory.items.find((item) => item.key === key);
        const merged = mergeAccountConnector(saved, latestExisting, latestDir);
        this.upsertAccountConnector(merged);
        this.syncDirectoryEnabled(key, merged.enabled);
        if (merged.enabled && needsAccountAuthorization(merged.authorizationKind)) {
          void this.loadAuthorization(key);
        }
        return merged;
      } catch (error) {
        if (
          this.lifetime.signal.aborted ||
          generation !== this.connectorIntentGeneration(key)
        ) {
          return null;
        }
        if (error instanceof DokodRequestError && error.uncertain) {
          try {
            const items = await this.port.accountConnectors(this.lifetime.signal);
            if (
              this.lifetime.signal.aborted ||
              generation !== this.connectorIntentGeneration(key)
            ) {
              return null;
            }
            const latest = items.find((item) => item.key === key) ?? null;
            this.restoreAccountConnector(key, latest);
            this.syncDirectoryEnabled(key, latest?.enabled ?? false);
            if ((latest?.enabled ?? false) === enabled) {
              intent.error = "";
              if (latest && latest.enabled && needsAccountAuthorization(latest.authorizationKind)) {
                void this.loadAuthorization(key);
              }
              return latest ?? optimistic;
            }
          } catch {
            if (
              this.lifetime.signal.aborted ||
              generation !== this.connectorIntentGeneration(key)
            ) {
              return null;
            }
            if (isOptimistic) {
              this.restoreAccountConnector(key, prevItem);
              this.syncDirectoryEnabled(key, prevDirEnabled);
            }
          }
        } else if (isOptimistic) {
          this.restoreAccountConnector(key, prevItem);
          this.syncDirectoryEnabled(key, prevDirEnabled);
        }
        const reason = errorMessage(error);
        intent.error = reason;
        toast.error(reason);
        return null;
      } finally {
        if (
          !isOptimistic &&
          !this.lifetime.signal.aborted &&
          generation === this.connectorIntentGeneration(key)
        ) {
          intent.busy = "";
        }
      }
    });
  }

  private loadAuthorization(key: string): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    const running = this.authorizationReads.get(key);
    if (running) return running;
    const entry = this.authorization(key);
    if (entry.busy || this.authOptimisticChains.has(key)) return Promise.resolve();
    const generation = this.authorizationGeneration(key);
    const read = (async () => {
      try {
        const accounts = await this.port.listAuthorizations(key, this.lifetime.signal);
        if (
          this.lifetime.signal.aborted ||
          entry.busy ||
          generation !== this.authorizationGeneration(key)
        )
          return;
        const value = primaryAccountOf(accounts);
        entry.value = value;
        entry.accounts = accounts;
        entry.phase = "ready";
        entry.error = "";
        this.syncDirectoryAuthorization(key, accounts);
      } catch (error) {
        if (
          this.lifetime.signal.aborted ||
          entry.busy ||
          generation !== this.authorizationGeneration(key)
        )
          return;
        if (entry.phase !== "ready") entry.phase = "error";
        entry.error = errorMessage(error);
      } finally {
        this.authorizationReads.delete(key);
      }
    })();
    this.authorizationReads.set(key, read);
    return read;
  }

  async authorize(
    key: string,
    options?: BeginAuthorizationOptions,
  ): Promise<ConnectorAccount | undefined> {
    const returnTarget = desktopReturnTarget();
    const value = await this.authorizationIntent(key, "begin", (signal) =>
      this.port.beginAuthorization(key, signal, returnTarget ? { ...options, returnTarget } : options),
    );
    if (
      !this.lifetime.signal.aborted &&
      value &&
      (value.state === "pending" ||
        value.state === "creating" ||
        (value.state === "connected" && Boolean(options?.requiredScopes?.length))) &&
      value.redirectUrl
    ) {
      this.watchMCPAuthorization(value);
      this.port.openExternalUrl(value.redirectUrl);
    }
    return value ?? undefined;
  }

  private watchMCPAuthorization(value: ConnectorAccount): void {
    this.mcpReturns.get(value.id)?.abort();
    const remaining = Date.parse(value.expiresAt) - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) return;
    const watched = new AbortController();
    this.mcpReturns.set(value.id, watched);
    const signal = AbortSignal.any([this.lifetime.signal, watched.signal, AbortSignal.timeout(remaining)]);
    signal.addEventListener("abort", () => {
      if (this.mcpReturns.get(value.id) === watched) this.mcpReturns.delete(value.id);
    }, { once: true });
    this.port.watchMCPReturn(value.redirectUrl, signal, () => {
      watched.abort();
      void this.refreshAuthorization(value.key, value.id);
    });
    if (isDesktopShell() && typeof window !== "undefined") {
      // The callback runs in the system browser, so BroadcastChannel cannot
      // reach this window; ask the account again whenever the user returns.
      window.addEventListener("focus", () => {
        void this.refreshAuthorization(value.key, value.id);
      }, { signal });
    }
  }

  async refreshAuthorization(key: string, authorizationId?: string): Promise<void> {
    const id = authorizationId || this.store.authorizations[key]?.value?.id;
    if (!id) {
      await this.loadAuthorization(key);
      return;
    }
    await this.authorizationIntent(key, "refresh", (signal) =>
      this.port.refreshAuthorization(id, signal),
    );
  }

  async disconnect(key: string, authorizationId?: string): Promise<void> {
    const existingId = authorizationId || this.store.authorizations[key]?.value?.id;
    await this.authorizationIntent(key, "disconnect", async (signal) => {
      const id =
        existingId ||
        primaryAccountOf(await this.port.listAuthorizations(key, signal))?.id;
      if (!id) return null;
      return this.port.disconnectAuthorization(id, signal);
    });
  }

  async setDefaultAuthorization(key: string, authorizationId: string): Promise<void> {
    await this.changeAccountOptimistically(
      key,
      (accounts, value) => {
        const next = accounts.map((a) => ({ ...a, isDefault: a.id === authorizationId }));
        return { accounts: next, value: next.find((a) => a.id === authorizationId) ?? value };
      },
      async (entry, current) => {
        const value = await this.port.setDefaultAuthorization(
          authorizationId,
          this.lifetime.signal,
        );
        if (!current()) return false;
        entry.value = value;
        entry.phase = "ready";
        const accounts = await this.port
          .listAuthorizations(key, this.lifetime.signal)
          .catch(() => null);
        if (!current()) return false;
        if (accounts !== null) {
          entry.accounts = accounts;
        }
        this.syncDirectoryAuthorization(key, accounts ?? entry.accounts);
        return true;
      },
      (accounts) => accounts.find((a) => a.id === authorizationId)?.isDefault === true,
    );
  }

  async updateAuthorizationLabel(
    key: string,
    authorizationId: string,
    label: string,
  ): Promise<boolean> {
    return this.changeAccountOptimistically(
      key,
      (accounts, value) => ({
        accounts: accounts.map((a) => (a.id === authorizationId ? { ...a, label } : a)),
        value: value && value.id === authorizationId ? { ...value, label } : value,
      }),
      async (entry, current) => {
        const value = await this.port.updateAuthorizationLabel(
          authorizationId,
          label,
          this.lifetime.signal,
        );
        if (!current()) return false;
        const accounts = await this.port
          .listAuthorizations(key, this.lifetime.signal)
          .catch(() => null);
        if (!current()) return false;
        if (accounts !== null) {
          entry.accounts = accounts;
        } else {
          entry.accounts = entry.accounts.map((a) =>
            a.id === value.id ? { ...a, label: value.label ?? label } : a,
          );
        }
        if (!entry.value || entry.value.id === value.id) {
          entry.value = value;
        }
        entry.phase = "ready";
        this.syncDirectoryAuthorization(key, accounts ?? entry.accounts);
        return true;
      },
      (accounts) => accounts.find((a) => a.id === authorizationId)?.label === label,
    );
  }

  private async changeAccountOptimistically(
    key: string,
    preview: (
      accounts: readonly ConnectorAccount[],
      value: ConnectorAccount | null,
    ) => { accounts: ConnectorAccount[]; value: ConnectorAccount | null },
    save: (entry: AuthorizationState, current: () => boolean) => Promise<boolean>,
    isApplied: (accounts: readonly ConnectorAccount[]) => boolean,
  ): Promise<boolean> {
    if (this.lifetime.signal.aborted) return false;
    const entry = this.authorization(key);
    if (entry.busy) return false;
    const generation = this.bumpAuthorizationGeneration(key);
    const current = () =>
      !this.lifetime.signal.aborted && generation === this.authorizationGeneration(key);
    const prevValue = entry.value ? { ...entry.value } : null;
    const prevAccounts = this.currentAccountsForKey(key, entry).map((a) => ({ ...a }));
    const prevPhase = entry.phase;
    const rollBack = () => {
      entry.value = prevValue;
      entry.accounts = prevAccounts;
      entry.phase = prevPhase;
      this.syncDirectoryAuthorization(key, prevAccounts);
    };

    const next = preview(prevAccounts, prevValue);
    entry.accounts = next.accounts;
    entry.value = next.value;
    entry.phase = "ready";
    entry.error = "";
    this.syncDirectoryAuthorization(key, next.accounts);

    return this.enqueueAuthOptimistic(key, async () => {
      try {
        if (this.lifetime.signal.aborted) return false;
        return await save(entry, current);
      } catch (error) {
        if (!current()) return false;
        if (error instanceof DokodRequestError && error.uncertain) {
          const reconciled = await this.reconcileUncertainAuthorizationAndCheck(
            key,
            generation,
            isApplied,
          );
          if (!current()) return false;
          if (reconciled === "applied") {
            entry.error = "";
            return true;
          }
          if (reconciled === "failed_read") rollBack();
        } else {
          rollBack();
        }
        const reason = errorMessage(error);
        entry.error = reason;
        toast.error(reason);
        return false;
      }
    });
  }

  loadGitHubConnection(options?: { force?: boolean }): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.githubConnectionRead) {
      if (options?.force) this.githubConnectionReloadQueued = true;
      return this.githubConnectionRead;
    }
    const entry = this.store.githubConnection;
    if (!options?.force && entry.phase === "ready") return Promise.resolve();
    if (entry.phase === "idle") entry.phase = "loading";
    const generation = ++this.githubConnectionGeneration;
    const read = (async () => {
      try {
        const connection = await this.port.githubConnectionConnection(this.lifetime.signal);
        if (this.lifetime.signal.aborted || generation !== this.githubConnectionGeneration) return;
        entry.connection = connection;
        entry.phase = "ready";
        entry.error = "";
        if (connection.status !== "connected") {
          this.stopGitHubManageReturnWatch();
        }
      } catch (error) {
        if (this.lifetime.signal.aborted || generation !== this.githubConnectionGeneration) return;
        if (entry.phase !== "ready") entry.phase = "error";
        entry.error = githubConnectionError(error);
      } finally {
        this.githubConnectionRead = null;
        if (this.githubConnectionReloadQueued && !this.lifetime.signal.aborted) {
          this.githubConnectionReloadQueued = false;
          void this.loadGitHubConnection({ force: true });
        }
      }
    })();
    this.githubConnectionRead = read;
    return read;
  }

  verifyGitHubConnection(options?: { force?: boolean }): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    const entry = this.store.githubConnection;
    if (entry.busy) return Promise.resolve();
    if (entry.phase === "ready" && entry.connection && entry.connection.status !== "connected") {
      this.stopGitHubManageReturnWatch();
      return Promise.resolve();
    }
    const force = Boolean(options?.force);
    if (this.githubConnectionVerify) {
      if (force && !this.githubConnectionVerify.force) {
        return this.githubConnectionVerify.promise.then(() => this.verifyGitHubConnection({ force: true }));
      }
      return this.githubConnectionVerify.promise;
    }
    const generation = this.githubConnectionGeneration;
    const run = {
      force,
      promise: Promise.resolve(),
    };
    run.promise = (async () => {
      try {
        const connection = await this.port.verifyGitHubConnection(this.lifetime.signal, { force });
        if (this.lifetime.signal.aborted || entry.busy || generation !== this.githubConnectionGeneration) {
          return;
        }
        entry.connection = connection;
        entry.phase = "ready";
        entry.error = "";
        if (connection.status !== "connected") {
          this.stopGitHubManageReturnWatch();
        }
      } catch {
        // Transient verification failures fail open and preserve the current view.
      } finally {
        if (this.githubConnectionVerify === run) {
          this.githubConnectionVerify = null;
        }
      }
    })();
    this.githubConnectionVerify = run;
    return run.promise;
  }

  private stopGitHubManageReturnWatch(): void {
    this.githubManageReturn?.abort();
    this.githubManageReturn = null;
  }

  openGitHubManageAccess(manageUrl?: string): void {
    const url = manageUrl || this.store.githubConnection.connection?.manageUrl;
    if (!url || this.lifetime.signal.aborted) return;
    this.port.openExternalUrl(url);
    this.stopGitHubManageReturnWatch();
    const watched = new AbortController();
    this.githubManageReturn = watched;
    const signal = AbortSignal.any([
      this.lifetime.signal,
      watched.signal,
      AbortSignal.timeout(GITHUB_MANAGE_RETURN_TIMEOUT_MS),
    ]);
    signal.addEventListener("abort", () => {
      if (this.githubManageReturn === watched) this.githubManageReturn = null;
    }, { once: true });
    // Keep checking on each return within the 15-minute window until the
    // connection leaves "connected"; the server's 2s force window coalesces
    // duplicate focus + visibilitychange events.
    const verifyOnReturn = () => {
      if (signal.aborted) return;
      void this.verifyGitHubConnection({ force: true });
    };
    if (typeof window !== "undefined") {
      window.addEventListener("focus", verifyOnReturn, { signal });
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") verifyOnReturn();
      }, { signal });
    }
  }

  async authorizeGitHubConnection(options?: {
    beforeSelect?(): Promise<boolean>;
    onConnected?(): void;
  }): Promise<void> {
    const signal = this.lifetime.signal;
    const entry = this.store.githubConnection;
    if (signal.aborted || entry.busy) return;
    entry.busy = "authorize";
    entry.error = "";
    this.githubConnectionGeneration++;
    this.stopGitHubManageReturnWatch();
    try {
      if (!await connectGitHub(
        this.port.authorizeGitHubConnection,
        signal,
        options?.beforeSelect,
        this.port.githubConnectionConnection,
      )) return;
      await this.loadGitHubConnection({ force: true });
      options?.onConnected?.();
    } catch (error) {
      if (!signal.aborted) entry.error = githubConnectionError(error);
    } finally {
      if (!signal.aborted) entry.busy = "";
    }
  }

  async disconnectGitHubConnection(): Promise<void> {
    const signal = this.lifetime.signal;
    const entry = this.store.githubConnection;
    if (signal.aborted || entry.busy) return;
    entry.busy = "disconnect";
    entry.error = "";
    this.githubConnectionGeneration++;
    this.stopGitHubManageReturnWatch();
    try {
      await this.port.disconnectGitHubConnection(signal);
      if (signal.aborted) return;
      const generation = ++this.githubConnectionGeneration;
      const connection = await this.port.githubConnectionConnection(signal);
      if (signal.aborted || generation !== this.githubConnectionGeneration) return;
      entry.connection = connection;
      entry.phase = "ready";
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof DokodRequestError && error.uncertain) {
        await this.loadGitHubConnection({ force: true });
      }
      entry.error = githubConnectionError(error);
    } finally {
      if (!signal.aborted) entry.busy = "";
    }
  }

  dispose(): void {
    this.lifetime.abort();
    this.githubManageReturn?.abort();
    this.githubManageReturn = null;
    this.clearFirstInstallLogin();
    this.connectorIntentChains.clear();
    this.authOptimisticChains.clear();
    this.directoryController.dispose();
    this.guidanceDirectoryController.dispose();
    for (const stop of this.unsubscribe.splice(0)) stop();
  }

  private localGuidanceDirectoryMatches(query: string): ConnectorDirectoryItem[] {
    const seen = new Set<string>();
    const pool: ConnectorDirectoryItem[] = [];
    for (const item of this.store.directory.items) {
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      pool.push(item);
    }
    for (const item of this.directoryController.allCachedItems()) {
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      pool.push(item);
    }
    if (pool.length === 0) return [];
    const trimmed = query.trim();
    if (!trimmed) return pool;
    const needle = trimmed.toLowerCase();
    const exact: ConnectorDirectoryItem[] = [];
    const matched: ConnectorDirectoryItem[] = [];
    for (const item of pool) {
      if (item.key.toLowerCase() === needle) {
        exact.push(item);
      } else if (matchesConnectorGuidanceQuery(trimmed, item.key, item.displayName, item.description)) {
        matched.push(item);
      }
    }
    return exact.length > 0 ? [...exact, ...matched] : matched;
  }

  private connectorIntentGeneration(key: string): number {
    return this.connectorIntentGenerations.get(key) ?? 0;
  }

  private bumpConnectorIntentGeneration(key: string): number {
    const next = this.connectorIntentGeneration(key) + 1;
    this.connectorIntentGenerations.set(key, next);
    return next;
  }

  private enqueueConnectorIntent<T>(key: string, run: () => Promise<T>): Promise<T> {
    const prev = this.connectorIntentChains.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(run);
    const tail = next.finally(() => {
      if (this.connectorIntentChains.get(key) === tail) {
        this.connectorIntentChains.delete(key);
      }
    });
    this.connectorIntentChains.set(key, tail);
    return next;
  }

  private enqueueAuthOptimistic<T>(key: string, run: () => Promise<T>): Promise<T> {
    const prev = this.authOptimisticChains.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(run);
    const tail = next.finally(() => {
      if (this.authOptimisticChains.get(key) === tail) {
        this.authOptimisticChains.delete(key);
      }
    });
    this.authOptimisticChains.set(key, tail);
    return next;
  }

  private upsertAccountConnector(item: AccountConnector): void {
    const next = this.store.accountConnectors.items.filter((entry) => entry.key !== item.key);
    next.push(item);
    next.sort((a, b) => a.key.localeCompare(b.key));
    this.store.accountConnectors.items = next;
  }

  private restoreAccountConnector(key: string, prevItem: AccountConnector | null): void {
    const next = this.store.accountConnectors.items.filter((entry) => entry.key !== key);
    if (prevItem) {
      next.push(prevItem);
      next.sort((a, b) => a.key.localeCompare(b.key));
    }
    this.store.accountConnectors.items = next;
  }

  private currentAccountsForKey(key: string, entry: AuthorizationState): readonly ConnectorAccount[] {
    if (entry.accounts.length > 0) return entry.accounts;
    return (
      this.store.accountConnectors.items.find((item) => item.key === key)?.accounts ??
      this.store.directory.items.find((item) => item.key === key)?.accounts ??
      this.store.guidanceDirectory.items.find((item) => item.key === key)?.accounts ??
      []
    );
  }

  private intent(key: string): ConnectorIntentState {
    this.store.connectorIntents[key] ??= { busy: "", error: "" };
    return this.store.connectorIntents[key];
  }

  private authorization(key: string): AuthorizationState {
    this.store.authorizations[key] ??= {
      phase: "loading",
      value: null,
      accounts: [],
      error: "",
      busy: "",
    };
    return this.store.authorizations[key];
  }

  private authorizationGeneration(key: string): number {
    return this.authorizationGenerations.get(key) ?? 0;
  }

  private bumpAuthorizationGeneration(key: string): number {
    const next = this.authorizationGeneration(key) + 1;
    this.authorizationGenerations.set(key, next);
    return next;
  }

  private seedDirectoryAuthorizations(
    items: readonly {
      readonly key: string;
      readonly enabled: boolean;
      readonly authorizationKind: string;
      readonly accounts: readonly ConnectorAccount[];
    }[],
  ): void {
    for (const item of items) {
      if (!needsAccountAuthorization(item.authorizationKind)) continue;
      const existing = this.store.authorizations[item.key];
      if (existing?.busy || this.authOptimisticChains.has(item.key)) continue;
      // Skip seeding empty shells for untouched directory cards so paginating
      // does not mutate `store.authorizations` and trigger card re-renders.
      if (!existing && !item.enabled && item.accounts.length === 0) continue;
      const accounts = [...item.accounts];
      const primary = primaryAccountOf(accounts);
      if (existing) {
        existing.value = primary;
        existing.accounts = accounts;
        existing.phase = "ready";
        existing.error = "";
      } else {
        this.store.authorizations[item.key] = {
          phase: "ready",
          value: primary,
          accounts,
          error: "",
          busy: "",
        };
      }
    }
  }

  private patchDirectoryItem(
    key: string,
    patch: (item: ConnectorDirectoryItem) => ConnectorDirectoryItem,
  ): void {
    for (const list of [this.store.directory.items, this.store.guidanceDirectory.items]) {
      const idx = list.findIndex((item) => item.key === key);
      if (idx >= 0) {
        list[idx] = patch(list[idx]);
      }
    }
    this.directoryController.syncItem(key, patch);
    this.guidanceDirectoryController.syncItem(key, patch);
  }

  private syncDirectoryEnabled(key: string, enabled: boolean): void {
    this.patchDirectoryItem(key, (item) => ({ ...item, enabled }));
  }

  private syncDirectoryAuthorization(
    key: string,
    accounts: readonly ConnectorAccount[],
  ): void {
    this.patchDirectoryItem(key, (item) => ({ ...item, accounts: [...accounts] }));
    const accIdx = this.store.accountConnectors.items.findIndex((item) => item.key === key);
    if (accIdx >= 0) {
      this.store.accountConnectors.items[accIdx] = {
        ...this.store.accountConnectors.items[accIdx],
        accounts: [...accounts],
      };
    }
  }

  private async reconcileUncertainAuthorization(
    key: string,
    generation: number,
  ): Promise<ConnectorAccount[] | null> {
    try {
      const accounts = await this.port.listAuthorizations(key, this.lifetime.signal);
      if (
        this.lifetime.signal.aborted ||
        generation !== this.authorizationGeneration(key)
      )
        return null;
      const entry = this.authorization(key);
      entry.value = primaryAccountOf(accounts);
      entry.accounts = accounts;
      entry.phase = "ready";
      this.syncDirectoryAuthorization(key, accounts);
      return accounts;
    } catch {
      return null;
    }
  }

  private async reconcileUncertainAuthorizationAndCheck(
    key: string,
    generation: number,
    isApplied: (accounts: readonly ConnectorAccount[]) => boolean,
  ): Promise<"applied" | "not_applied" | "failed_read"> {
    const accounts = await this.reconcileUncertainAuthorization(key, generation);
    if (accounts === null) {
      return this.lifetime.signal.aborted || generation !== this.authorizationGeneration(key)
        ? "not_applied"
        : "failed_read";
    }
    return isApplied(accounts) ? "applied" : "not_applied";
  }

  private async authorizationIntent(
    key: string,
    busy: AuthorizationState["busy"],
    run: (signal: AbortSignal) => Promise<AuthorizationState["value"]>,
  ): Promise<AuthorizationState["value"] | undefined> {
    if (this.lifetime.signal.aborted) return undefined;
    const entry = this.authorization(key);
    if (entry.busy) return undefined;
    const generation = this.bumpAuthorizationGeneration(key);
    entry.busy = busy;
    entry.error = "";
    try {
      const value = await run(this.lifetime.signal);
      if (
        this.lifetime.signal.aborted ||
        generation !== this.authorizationGeneration(key)
      )
        return undefined;
      const accounts = await this.port
        .listAuthorizations(key, this.lifetime.signal)
        .catch(() => null);
      if (
        this.lifetime.signal.aborted ||
        generation !== this.authorizationGeneration(key)
      )
        return undefined;
      entry.value = value;
      entry.phase = "ready";
      if (accounts !== null) {
        entry.accounts = accounts;
        // Keep entry.value pointed at the active/primary account after disconnecting
        // one account while another connected account remains.
        if (busy === "disconnect" && accounts.length > 0) {
          entry.value = primaryAccountOf(accounts);
        }
        this.syncDirectoryAuthorization(key, accounts);
      }
      return value;
    } catch (error) {
      if (
        this.lifetime.signal.aborted ||
        generation !== this.authorizationGeneration(key)
      )
        return undefined;
      if (error instanceof DokodRequestError && error.uncertain) {
        await this.reconcileUncertainAuthorization(key, generation);
      }
      if (!this.lifetime.signal.aborted && generation === this.authorizationGeneration(key)) {
        entry.error = errorMessage(error);
      }
      return undefined;
    } finally {
      if (
        !this.lifetime.signal.aborted &&
        generation === this.authorizationGeneration(key)
      )
        entry.busy = "";
    }
  }
}

function primaryAccountOf(
  accounts: readonly ConnectorAccount[],
): ConnectorAccount | null {
  return (
    accounts.find((a) => a.isDefault && a.state === "connected") ??
    accounts.find((a) => a.state === "connected") ??
    accounts.find((a) => a.isDefault) ??
    accounts[0] ??
    null
  );
}

interface CachedDirectoryEntry {
  items: ConnectorDirectoryItem[];
  categories: string[];
  categoryCounts: Record<string, number>;
  nextCursor: string;
  total: number;
  dynamicCatalogUnavailable: boolean;
  cachedAt: number;
}

interface PrefetchedNextPage {
  requestKey: string;
  cursor: string;
  controller: AbortController;
  promise: Promise<ConnectorDirectoryPage | null>;
  result: ConnectorDirectoryPage | null;
}

const OVERVIEW_CACHE_KEY = JSON.stringify({ q: "", category: "", overview: true });

class DirectoryQueryController {
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private requestController: AbortController | null = null;
  private loadMoreController: AbortController | null = null;
  private prefetchedNext: PrefetchedNextPage | null = null;
  private inFlightKey = "";
  private inFlightPromise: Promise<void> | null = null;
  private lastLoadedKey = "";
  private generation = 0;
  /** Cached directory results keyed by filter so switching categories is instant. */
  private readonly resultCache = new Map<string, CachedDirectoryEntry>();

  constructor(
    private readonly state: ConnectorDirectoryState,
    private readonly port: ComputerPort,
    private readonly lifetimeSignal: AbortSignal,
    private readonly onItemsLoaded: (items: readonly ConnectorDirectoryItem[]) => void,
    /** Keys fetched with every overview so the featured section never depends on its pagination. */
    private readonly featuredKeys: readonly string[],
    /** Optional local item matcher used to seed uncached queries (e.g. guidance dialog) before silent refresh. */
    private readonly seedFromLocal?: (query: string) => ConnectorDirectoryItem[],
  ) {}

  allCachedItems(): ConnectorDirectoryItem[] {
    const seen = new Set<string>();
    const out: ConnectorDirectoryItem[] = [];
    for (const entry of this.resultCache.values()) {
      for (const item of entry.items) {
        if (seen.has(item.key)) continue;
        seen.add(item.key);
        out.push(item);
      }
    }
    return out;
  }

  private cacheKeyForState(): string {
    const state = this.state;
    const overview = !state.q.trim() && !state.category;
    return JSON.stringify({
      q: state.q.trim(),
      category: state.category,
      overview,
    });
  }

  private rememberPage(
    key: string,
    state: ConnectorDirectoryState,
  ): void {
    this.resultCache.delete(key);
    this.resultCache.set(key, {
      items: [...state.items],
      categories: [...state.categories],
      categoryCounts: { ...state.categoryCounts },
      nextCursor: state.nextCursor,
      total: state.total,
      dynamicCatalogUnavailable: state.dynamicCatalogUnavailable,
      cachedAt: Date.now(),
    });
    while (this.resultCache.size > DIRECTORY_CACHE_MAX_ENTRIES) {
      const oldest = this.resultCache.keys().next().value;
      if (oldest === undefined) break;
      this.resultCache.delete(oldest);
    }
  }

  private clearPrefetch(): void {
    if (!this.prefetchedNext) return;
    this.prefetchedNext.controller.abort();
    this.prefetchedNext = null;
  }

  private invalidatePagination(): void {
    this.generation += 1;
    this.inFlightKey = "";
    this.inFlightPromise = null;
    this.loadMoreController?.abort();
    this.loadMoreController = null;
    this.clearPrefetch();
    this.state.nextCursor = "";
    this.state.loadingMore = false;
    this.state.loadMoreError = "";
  }

  private applyCachedEntry(cached: CachedDirectoryEntry): void {
    const state = this.state;
    state.items = [...cached.items];
    if (cached.categories.length > 0) state.categories = [...cached.categories];
    if (Object.keys(cached.categoryCounts).length > 0) {
      state.categoryCounts = { ...cached.categoryCounts };
    }
    state.nextCursor = cached.nextCursor;
    state.total = cached.total;
    state.dynamicCatalogUnavailable = cached.dynamicCatalogUnavailable;
    state.phase = "ready";
    state.error = "";
  }

  private applyLoadMorePage(page: ConnectorDirectoryPage): void {
    const state = this.state;
    const seen = new Set(state.items.map((item) => item.key));
    const appended = page.items.filter((item) => !seen.has(item.key));
    if (appended.length > 0) {
      // Mutate in place so Valtio preserves snapshot references for already rendered items.
      state.items.push(...appended);
    }
    if (page.categories.length > 0 && state.categories.length === 0) {
      state.categories = [...page.categories];
    }
    if (
      Object.keys(page.categoryCounts).length > 0 &&
      Object.keys(state.categoryCounts).length === 0
    ) {
      state.categoryCounts = { ...page.categoryCounts };
    }
    state.nextCursor = page.nextCursor;
    state.total = page.total;
    state.dynamicCatalogUnavailable = page.dynamicCatalogUnavailable;
    this.rememberPage(this.cacheKeyForState(), state);
    if (appended.length > 0) {
      this.onItemsLoaded(appended);
    }
  }

  private prefetchNext(): void {
    if (this.lifetimeSignal.aborted) return;
    const state = this.state;
    const trimmedQ = state.q.trim();
    const overview = !trimmedQ && !state.category;
    if (overview || !state.nextCursor) return;
    const requestKey = this.cacheKeyForState();
    const cursor = state.nextCursor;
    if (
      this.prefetchedNext &&
      this.prefetchedNext.requestKey === requestKey &&
      this.prefetchedNext.cursor === cursor
    ) {
      return;
    }
    this.clearPrefetch();
    const controller = new AbortController();
    const generation = this.generation;
    const entry: PrefetchedNextPage = {
      requestKey,
      cursor,
      controller,
      result: null,
      promise: Promise.resolve(null),
    };
    entry.promise = this.port
      .directory(
        {
          q: trimmedQ || undefined,
          category: state.category || undefined,
          cursor,
          limit: DIRECTORY_PAGE_SIZE,
        },
        controller.signal,
      )
      .then((page) => {
        if (
          this.lifetimeSignal.aborted ||
          controller.signal.aborted ||
          generation !== this.generation
        ) {
          return null;
        }
        entry.result = page;
        return page;
      })
      .catch(() => {
        if (this.prefetchedNext === entry) {
          this.prefetchedNext = null;
        }
        return null;
      });
    this.prefetchedNext = entry;
  }

  syncItem(
    key: string,
    patch: (item: ConnectorDirectoryItem) => ConnectorDirectoryItem,
  ): void {
    for (const cached of this.resultCache.values()) {
      const idx = cached.items.findIndex((item) => item.key === key);
      if (idx >= 0) {
        cached.items[idx] = patch(cached.items[idx]);
      }
    }
    if (this.prefetchedNext) {
      if (this.prefetchedNext.result) {
        const idx = this.prefetchedNext.result.items.findIndex((item) => item.key === key);
        if (idx >= 0) {
          const items = [...this.prefetchedNext.result.items];
          items[idx] = patch(items[idx]);
          this.prefetchedNext.result = { ...this.prefetchedNext.result, items };
        }
      } else {
        this.clearPrefetch();
      }
    }
  }

  setQuery(q: string, options?: { immediate?: boolean }): void {
    if (this.lifetimeSignal.aborted) return;
    this.state.q = q;
    clearTimeout(this.debounceTimer);
    this.debounceTimer = undefined;
    this.invalidatePagination();
    if (options?.immediate) {
      void this.load();
      return;
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = undefined;
      void this.load();
    }, SEARCH_DEBOUNCE_MS);
  }

  setFilter(filter: { category?: string }): void {
    if (this.lifetimeSignal.aborted) return;
    const nextCategory = filter.category !== undefined ? filter.category : this.state.category;
    const hasPendingSearch = this.debounceTimer !== undefined;
    if (
      !hasPendingSearch &&
      nextCategory === this.state.category &&
      this.state.phase === "ready" &&
      this.lastLoadedKey === this.cacheKeyForState()
    ) {
      return;
    }
    clearTimeout(this.debounceTimer);
    this.debounceTimer = undefined;
    this.invalidatePagination();
    if (filter.category !== undefined) this.state.category = filter.category;
    void this.load();
  }

  resetAndLoad(q: string): Promise<void> {
    if (this.lifetimeSignal.aborted) return Promise.resolve();
    clearTimeout(this.debounceTimer);
    this.debounceTimer = undefined;
    const changed = this.state.q !== q || this.state.category !== "";
    this.state.q = q;
    this.state.category = "";
    if (changed) {
      this.clearPrefetch();
      this.lastLoadedKey = "";
      this.state.items = [];
      this.state.nextCursor = "";
      this.state.total = 0;
      this.state.phase = "idle";
      this.state.error = "";
    }
    return this.load();
  }

  load(options?: { force?: boolean }): Promise<void> {
    if (this.lifetimeSignal.aborted) return Promise.resolve();
    const state = this.state;
    const trimmedQ = state.q.trim();
    const overview = !trimmedQ && !state.category;
    const requestKey = this.cacheKeyForState();
    if (!options?.force && state.phase === "ready" && this.lastLoadedKey === requestKey) {
      return Promise.resolve();
    }
    if (this.inFlightPromise && this.inFlightKey === requestKey) {
      return this.inFlightPromise;
    }
    this.requestController?.abort();
    this.requestController = null;
    this.loadMoreController?.abort();
    this.loadMoreController = null;
    this.clearPrefetch();
    const cached = this.resultCache.get(requestKey);
    const cacheFresh =
      cached !== undefined &&
      !options?.force &&
      Date.now() - cached.cachedAt < DIRECTORY_CACHE_FRESH_MS;
    if (cacheFresh) {
      this.generation += 1;
      this.inFlightKey = "";
      this.inFlightPromise = null;
      state.loadingMore = false;
      state.loadMoreError = "";
      state.refreshing = false;
      this.applyCachedEntry(cached);
      this.lastLoadedKey = requestKey;
      this.prefetchNext();
      return Promise.resolve();
    }
    const controller = new AbortController();
    this.requestController = controller;
    const generation = ++this.generation;
    state.loadingMore = false;
    state.loadMoreError = "";
    if (cached) {
      this.applyCachedEntry(cached);
      state.refreshing = true;
    } else {
      // When switching to an uncached category, seed the view immediately with
      // the matching items already fetched in overview so switching categories
      // avoids flashing a full-page skeleton.
      const overviewCached =
        !trimmedQ && state.category ? this.resultCache.get(OVERVIEW_CACHE_KEY) : undefined;
      const categoryPreview = overviewCached
        ? overviewCached.items.filter((item) => item.categories.includes(state.category))
        : [];
      const localPreview =
        categoryPreview.length === 0 && !state.category && this.seedFromLocal
          ? this.seedFromLocal(trimmedQ)
          : [];
      const preview = categoryPreview.length > 0 ? categoryPreview : localPreview;
      if (preview.length > 0) {
        state.items = [...preview];
        state.nextCursor = "";
        state.total =
          categoryPreview.length > 0
            ? (state.categoryCounts[state.category] ?? preview.length)
            : preview.length;
        state.phase = "ready";
        state.error = "";
        state.refreshing = true;
      } else if (state.phase === "ready" || state.phase === "error") {
        state.refreshing = true;
      } else {
        state.phase = "loading";
      }
    }
    const run = (async () => {
      try {
        const [listed, featured] = await Promise.all([
          this.port.directory(
            {
              q: trimmedQ || undefined,
              category: state.category || undefined,
              limit: overview ? undefined : DIRECTORY_PAGE_SIZE,
              overview,
              overviewCategoryLimit: overview ? DIRECTORY_OVERVIEW_CATEGORY_LIMIT : undefined,
            },
            controller.signal,
          ),
          // Featured connectors are a convenience: when their read fails
          // the directory still shows, without them.
          overview && this.featuredKeys.length > 0
            ? this.port
                .directory({ keys: this.featuredKeys }, controller.signal)
                .catch(() => null)
            : null,
        ]);
        const page = featured ? withFeatured(listed, featured.items) : listed;
        if (
          this.lifetimeSignal.aborted ||
          controller.signal.aborted ||
          generation !== this.generation
        )
          return;
        state.items = [...page.items];
        if (page.categories.length > 0) state.categories = [...page.categories];
        if (Object.keys(page.categoryCounts).length > 0) {
          state.categoryCounts = { ...page.categoryCounts };
        }
        state.nextCursor = page.nextCursor;
        state.total = page.total;
        state.dynamicCatalogUnavailable = page.dynamicCatalogUnavailable;
        state.phase = "ready";
        state.error = "";
        state.refreshing = false;
        this.lastLoadedKey = requestKey;
        this.rememberPage(requestKey, state);
        this.onItemsLoaded(page.items);
        let warmed = 0;
        for (const item of page.items) {
          if (warmed >= 24) break;
          if (!item.iconUrl) continue;
          warmed += 1;
          void preloadChatImageUrl(item.iconUrl, {
            signal: this.lifetimeSignal,
            priority: "idle",
          });
        }
        this.prefetchNext();
      } catch (error) {
        if (
          this.lifetimeSignal.aborted ||
          controller.signal.aborted ||
          generation !== this.generation
        )
          return;
        if (error instanceof ConnectorsUnavailable) {
          state.phase = "unavailable";
          state.error = "";
          state.nextCursor = "";
        } else {
          if (state.phase !== "ready") state.phase = "error";
          state.error = errorMessage(error);
          state.nextCursor = "";
        }
      } finally {
        if (this.requestController === controller) {
          this.requestController = null;
          this.inFlightKey = "";
          this.inFlightPromise = null;
        }
        if (!this.lifetimeSignal.aborted && generation === this.generation) {
          state.refreshing = false;
        }
      }
    })();
    this.inFlightKey = requestKey;
    this.inFlightPromise = run;
    return run;
  }

  async loadMore(): Promise<void> {
    const state = this.state;
    if (
      this.lifetimeSignal.aborted ||
      state.loadingMore ||
      state.refreshing ||
      !state.nextCursor
    )
      return;
    const generation = this.generation;
    const requestKey = this.cacheKeyForState();
    const cursor = state.nextCursor;
    state.loadMoreError = "";

    const matchingPrefetch =
      this.prefetchedNext &&
      this.prefetchedNext.requestKey === requestKey &&
      this.prefetchedNext.cursor === cursor
        ? this.prefetchedNext
        : null;
    if (matchingPrefetch) {
      this.prefetchedNext = null;
      // Fast path: next page is already prefetched in memory -> append synchronously.
      if (matchingPrefetch.result) {
        this.applyLoadMorePage(matchingPrefetch.result);
        this.prefetchNext();
        return;
      }
    }

    this.loadMoreController?.abort();
    let controller = matchingPrefetch ? matchingPrefetch.controller : new AbortController();
    this.loadMoreController = controller;
    state.loadingMore = true;
    try {
      let page: ConnectorDirectoryPage | null = matchingPrefetch
        ? await matchingPrefetch.promise
        : null;
      if (
        this.lifetimeSignal.aborted ||
        controller.signal.aborted ||
        generation !== this.generation
      )
        return;
      if (!page) {
        controller = new AbortController();
        this.loadMoreController = controller;
        page = await this.port.directory(
          {
            q: state.q.trim() || undefined,
            category: state.category || undefined,
            cursor,
            limit: DIRECTORY_PAGE_SIZE,
          },
          controller.signal,
        );
      }
      if (
        this.lifetimeSignal.aborted ||
        controller.signal.aborted ||
        generation !== this.generation
      )
        return;
      this.applyLoadMorePage(page);
      state.loadingMore = false;
      this.prefetchNext();
    } catch (error) {
      if (
        this.lifetimeSignal.aborted ||
        controller.signal.aborted ||
        generation !== this.generation
      )
        return;
      state.loadMoreError = errorMessage(error);
    } finally {
      if (this.loadMoreController === controller) this.loadMoreController = null;
      if (!this.lifetimeSignal.aborted && generation === this.generation) {
        state.loadingMore = false;
      }
    }
  }

  dispose(): void {
    clearTimeout(this.debounceTimer);
    this.debounceTimer = undefined;
    this.inFlightKey = "";
    this.inFlightPromise = null;
    this.requestController?.abort();
    this.requestController = null;
    this.loadMoreController?.abort();
    this.loadMoreController = null;
    this.clearPrefetch();
    this.resultCache.clear();
  }
}

/** The overview page with the featured connectors first, each listed once. */
function withFeatured(
  page: ConnectorDirectoryPage,
  featured: readonly ConnectorDirectoryItem[],
): ConnectorDirectoryPage {
  const keys = new Set(featured.map((item) => item.key));
  return { ...page, items: [...featured, ...page.items.filter((item) => !keys.has(item.key))] };
}

function cloneAccountConnector(item: AccountConnector): AccountConnector {
  return {
    ...item,
    accounts: item.accounts.map((account) => ({ ...account })),
  };
}

function mergeAccountConnector(
  saved: AccountConnector,
  existing: AccountConnector | undefined,
  dir: ConnectorDirectoryItem | undefined,
): AccountConnector {
  return {
    key: saved.key,
    enabled: saved.enabled,
    updatedAt: saved.updatedAt || existing?.updatedAt || "",
    displayName: saved.displayName || dir?.displayName || existing?.displayName || "",
    description: saved.description || dir?.description || existing?.description || "",
    iconUrl: saved.iconUrl || dir?.iconUrl || existing?.iconUrl || "",
    implementation: saved.implementation || dir?.implementation || existing?.implementation || "",
    authorizationKind:
      saved.authorizationKind || dir?.authorizationKind || existing?.authorizationKind || "",
    accounts:
      saved.accounts.length > 0
        ? saved.accounts
        : (dir?.accounts ?? existing?.accounts ?? []),
  };
}

function focusedComputer(key: string): string {
  if (!key) return "";
  try {
    const value: unknown = JSON.parse(key);
    return Array.isArray(value) && typeof value[0] === "string" ? value[0] : "";
  } catch {
    return "";
  }
}
