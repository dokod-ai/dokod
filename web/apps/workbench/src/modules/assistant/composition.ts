import { IntentRead } from "../../shared/intentRead";
import { IAssistantTaskThreads, type AssistantAccount } from "./contract";
import type { AgentWorkbenchService } from "../agent/contract";
import { AssistantDraftService } from "./application/draft-service";
import type { AssistantDraftPort } from "./ports/draft";

import { createHandoffListService, type HandoffsApiPort } from "../handoffs/composition";
import { ServiceOwnership, type IInstantiationService, type ServiceRegistry } from "@dokod/infra/di";
import { createAssistantThreadFactory } from "./application/assistant-thread-factory";
import { AssistantService } from "./application/assistant-service";
import { AssistantLastScreenPreviewService } from "./application/assistant-last-screen-preview-service";
import { RouterMigrationServiceImpl } from "./application/router-migration-service";
import { RouterConversationsService } from "./application/router-conversations-service";
import {
  createLazyFeishuResourcesService,
  createLazyRegistrationService,
  createLazyTelegramService,
} from "./application/lazy-channel-services";
import { type DokodClient, type FeishuClient } from "@dokod/sdk";
import { ArchivedHistoryService } from "./application/archived-history-service";
import { HomeOutputsEntry } from "./application/home-outputs-entry";
import { AssistantMattersService } from "./application/matters-service";
import { IAssistantAgentPreference, IAssistantArchivedHistory, IAssistantDocuments, IAssistantHomeOutputs, IAssistantLastScreenPreview, IAssistantMatters, IAssistantPersonas, IAssistantRouterProfile, IAssistantService, IAssistantSettings, IAssistantTimeZone, IRouterMigrationService, IRouterConversations, IComputerPreference, type AssistantRouterProfileController } from "./contract";
import { AssistantSettingsService } from "./application/assistant-settings-service";
import { createAssistantApi } from "./infrastructure/web/assistant-api";
import type { AssistantApiPort, ThreadFactory } from "./ports/assistant";
import type { HomeOutputsHost } from "./homeOutputsComposition";
import type { RegistrationApiPort } from "./ports/registration";
import { subscribe } from "valtio/vanilla";
import { retryDynamicImport } from "../../shared/preloadableLazy";
import {
  ROUTER_SETUP_DRAFT_KEY,
  routerDraftKey,
} from "../../shared/chat/composerDraftStore";
import { hasStoredDraft } from "../../shared/chat/composerDraftPersistence";
import { readExplicitUrlRouterConversationId } from "../../shared/assistantBootPrefs";
import { computerTitle, computerUnavailable } from "../computer-directory/contract";

export function registerAssistantServices(registry: ServiceRegistry, input: {
  account: AssistantAccount;
  dokod: DokodClient;
  api?: AssistantApiPort;
  handoffsApi: HandoffsApiPort;
  registrationApi?: RegistrationApiPort;
  feishuApi?: FeishuClient;
  threads?: ThreadFactory;
  draft: AssistantDraftPort;
  workbench: AgentWorkbenchService;
  homeOutputs: Omit<HomeOutputsHost, "workbench" | "api">;
  routerProfile?: AssistantRouterProfileController;
  onRetireRouter?: (threadId: string) => void;
}): void {
  const dokod = input.dokod;
  const threads: ThreadFactory = input.threads ?? createAssistantThreadFactory({
    dokod,
    workbench: input.workbench,
    onConfirmedRouterSettings: (value) => service.confirmRouterSettings(value),
  });
  const api = input.api ?? createAssistantApi(dokod);
  const draftRegistry = input.workbench.draftRegistry;
  const draft = new AssistantDraftService(
    input.draft,
    draftRegistry?.get(ROUTER_SETUP_DRAFT_KEY),
  );
  const explicitBootRouterId =
    typeof window !== "undefined"
      ? readExplicitUrlRouterConversationId(window.location.search)
      : "";
  const routerConversations = new RouterConversationsService(
    input.account.id,
    (draftId) =>
      Boolean(draftRegistry?.hasContent(routerDraftKey(draftId))) ||
      hasStoredDraft(routerDraftKey(draftId), input.account.id),
  );
  const lastScreenPreview = new AssistantLastScreenPreviewService(
    input.account.id,
    routerConversations,
    explicitBootRouterId,
  );
  const workbench = input.workbench;
  const archivedHistory = workbench ? new ArchivedHistoryService({ reopenThread: id => workbench.reopenThread(id) }) : undefined;
  const homeOutputs = new HomeOutputsEntry(
    {
      api: {
        outputs: (query, signal, options) =>
          dokod.search.outputs(query, signal, options?.cursor ? { cursor: options.cursor } : undefined),
      },
      workbench,
      ...input.homeOutputs,
    },
    () => retryDynamicImport(() => import("./homeOutputsComposition")).then(mod => mod.createHomeOutputs),
  );
  const matters = new AssistantMattersService(
    dokod.assistant.matters,
    workbench,
    {
      leave: () => service.leaveMatter(),
      move: (from, to) => service.moveMatterDraft(from, to),
    },
    (threadId, signal) => dokod.thread.publishedFiles(threadId, signal, { outputKind: "deliverable" }),
  );
  const service = new AssistantService(
    api,
    threads,
    createHandoffListService(input.handoffsApi),
    input.account,
    draft,
    routerConversations,
    input.workbench,
    input.onRetireRouter,
    lastScreenPreview,
    explicitBootRouterId,
    input.routerProfile,
  );
  const refreshChannel = async (connectedId?: string) => {
    await service.refreshBindings();
    if (connectedId) service.followBinding(connectedId);
  };
  const resources = createLazyFeishuResourcesService((Service, state) =>
    new Service(input.feishuApi ?? dokod.channel.feishu, () => service.refreshBindings(), state),
  );
  const registration = createLazyRegistrationService((Service, state) =>
    new Service(
      input.registrationApi ?? dokod.channel.feishu.registrations,
      async connection => {
        registration.close();
        resources.open(connection.id, registration.store.brand);
        await refreshChannel(connection.id);
      },
      connectionId => Boolean(service.store.agent?.bindings.some(binding => binding.connectionId === connectionId)),
      state,
    ),
  );
  const slackRegistration = new IntentRead<import("@dokod/sdk").SlackRegistration>();
  const discordRegistration = new IntentRead<import("@dokod/sdk").DiscordRegistration>();
  const telegram = createLazyTelegramService((Service, state) =>
    new Service(
      dokod.channel.telegram,
      refreshChannel,
      connectionId => {
        void service.checkChannelPermissions(connectionId, true).catch(() => {});
      },
      state,
    ),
  );
  // The page sidebar belongs to the Thread the Router currently runs in.
  const syncAssistantThread = () => input.workbench?.setAssistantThread(service.store.currentRouterThreadId);
  const releaseAssistantThread = input.workbench ? subscribe(service.store, syncAssistantThread, true) : null;
  syncAssistantThread();
  let releaseBrowserAttention: (() => void) | undefined;
  let disposed = false;
  if (workbench && typeof document !== "undefined") {
    void retryDynamicImport(() => import("./infrastructure/web/bind-assistant-browser-attention")).then(
      ({ bindAssistantBrowserAttention }) => {
        if (!disposed) releaseBrowserAttention = bindAssistantBrowserAttention(document, service, routerConversations, workbench);
      },
      error => console.error("[dokod] Browser tab attention unavailable:", error),
    );
  }
  const dispose = service.dispose.bind(service);
  const owned = Object.assign(service, {
    preloadSlackRegistration(id: string) {
      if (!disposed) slackRegistration.warm(id, signal => dokod.channel.slack.get(id, signal));
    },
    readSlackRegistration(id: string, signal: AbortSignal) {
      return slackRegistration.read(id, signal, () => dokod.channel.slack.get(id, signal));
    },
    preloadDiscordRegistration(id: string) {
      if (!disposed) discordRegistration.warm(id, signal => dokod.channel.discord.get(id, signal));
    },
    readDiscordRegistration(id: string, signal: AbortSignal) {
      return discordRegistration.read(id, signal, () => dokod.channel.discord.get(id, signal));
    },
    registration, slackApi: dokod.channel.slack, discordApi: dokod.channel.discord, telegram, feishuResources: resources,
    dispose() {
      disposed = true;
      releaseBrowserAttention?.();
      releaseAssistantThread?.();
      workbench?.setAssistantThread("");
      draft.dispose();
      registration.dispose();
      slackRegistration.clear();
      discordRegistration.clear();
      telegram.dispose();
      resources.dispose();
      dispose();
    },
  });
  registry.registerInstance(IAssistantService, owned, { ownership: ServiceOwnership.Owned });
  registry.registerInstance(IAssistantTaskThreads, {
    _serviceBrand: undefined,
    observe: async (threadId, signal, options) => {
      if (options?.router) {
        const reader = owned.observeRouterConversationReader(threadId);
        return threads.observe(threadId, "", signal, undefined, "dialogue", reader);
      }
      const handle = await threads.observe(threadId, "", signal, undefined, "outline");
      const baseInitialRead = handle.initialRead.bind(handle);
      return {
        ...handle,
        async initialRead() {
          await baseInitialRead();
          if (signal.aborted || handle.thread.store.thread.origin !== "router") return;
          const reader = owned.observeRouterConversationReader(threadId);
          if (reader) handle.thread.configureConversationReader?.(reader);
          await owned.hydrateRouterConversationSnapshot(
            threadId,
            {
              messages: handle.thread.store.messages,
              runs: handle.thread.store.conversationRuns,
            },
            signal,
          );
        },
      };
    },
  });
  registry.registerInstance(IRouterConversations, routerConversations);
  registry.registerInstance(IAssistantLastScreenPreview, lastScreenPreview, { ownership: ServiceOwnership.Owned });
  registry.registerInstance(IAssistantHomeOutputs, homeOutputs, { ownership: ServiceOwnership.Owned });
  registry.registerInstance(IAssistantMatters, matters, { ownership: ServiceOwnership.Owned });
  if (archivedHistory) registry.registerInstance(IAssistantArchivedHistory, archivedHistory, { ownership: ServiceOwnership.Owned });
}

/** Reuses AccountService target memory and AgentDraftService explicit source/model choices. */
export function createAssistantDraftPort(workbench: AgentWorkbenchService): AssistantDraftPort {
  const routerAgents = (computerId: string) => workbench.management.selectable(computerId);
  const routerAgentKeys = (computerId: string) => routerAgents(computerId).map(agent => agent.ref.agentKey);
  return {
    async computers(signal) {
      await workbench.management.refresh();
      if (signal.aborted) return [];
      const { error } = workbench.management.store.directory;
      if (error) throw new Error(error);
      const computers = workbench.computers.store.directory.computers;
      return computers.map(computer => ({
        value: computer.computerId,
        label: computerTitle(computer, computers),
        computerLocation: "cloud" as const,
        unavailable: computerUnavailable(computer) !== null,
      }));
    },
    preferredComputer: () => workbench.preferredDraftComputerId,
    agents: computerId => routerAgents(computerId).map(agent => ({ value: agent.ref.agentKey, label: agent.label })),
    agent: (computerId, agentKey) => workbench.draftAgent(computerId, agentKey, routerAgentKeys(computerId)),
    // Restricting the candidates selects the Agent without the explicit
    // choice that would update the Assistant's remembered Agent.
    retainedAgent: (computerId, agentKey) => routerAgentKeys(computerId).includes(agentKey) ? workbench.draftAgent(computerId, undefined, [agentKey]) : null,
    pendingAgent: () => workbench.pendingDraftAgent(),
    openComputers: () => workbench.navigate("computers"),
  };
}

/** Registers the narrow Workbench-scoped Router migration guard for environment pages. */
export function registerRouterMigrationService(
  registry: ServiceRegistry,
  input: {
    dokod: DokodClient;
    workbench: AgentWorkbenchService;
    accountContainer: IInstantiationService;
    currentAssistant: () => IAssistantService | null;
  },
): void {
  const routerProfile = input.accountContainer.invokeFunction((accessor) =>
    accessor.get(IAssistantRouterProfile),
  );
  registry.registerInstance(
    IRouterMigrationService,
    new RouterMigrationServiceImpl(
      input.dokod,
      input.workbench,
      routerProfile,
      input.currentAssistant,
    ),
  );
}

/** Registers the Workbench-scoped Assistant settings snapshot coordinator. */
export function registerAssistantSettingsService(
  registry: ServiceRegistry,
  dokod: DokodClient,
  accountContainer: IInstantiationService,
): void {
  const targets = accountContainer.invokeFunction((accessor) => ({
    routerProfile: accessor.get(IAssistantRouterProfile),
    computerPreference: accessor.get(IComputerPreference),
    agentPreference: accessor.get(IAssistantAgentPreference),
    timeZone: accessor.get(IAssistantTimeZone),
    personas: accessor.get(IAssistantPersonas),
    documents: accessor.get(IAssistantDocuments),
  }));
  registry.registerInstance(
    IAssistantSettings,
    new AssistantSettingsService(dokod.assistant, targets),
    { ownership: ServiceOwnership.Owned },
  );
}

export { registerAssistantDocumentServices } from "./documentComposition";

export {
  bindRightPaneCoordination,
  RIGHT_PANE_SUSPEND_INBOX_DETAIL,
  RIGHT_PANE_SUSPEND_LOCAL_GIT_DIFF,
  RIGHT_PANE_SUSPEND_PR_DRAWER,
  RIGHT_PANE_SUSPEND_TASK_DRAWER,
} from "./application/right-pane-coordinator";
