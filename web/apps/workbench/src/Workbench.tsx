import { toast } from "@dokod/ui-system/components/sonner";
import { attachUiSoundDelegation, playUiSound } from "@dokod/ui-system/sound";
import type { InboxAssetInput, InboxNoteInput } from "@dokod/sdk";
import { IHandoffsApi } from "./modules/handoffs/contract";
import { ConnectorGuidanceDialog, ConnectorsPage } from "./modules/computers/presentation";
import { signalTelemetry } from "./shared/telemetry/signals";
import { apiTimeAt } from "./shared/dokodClient";
import type { AssistantPageVisibility } from "./modules/assistant/contract";
import { AssistantScope } from "./host/assistant-scope";
import { bindRightPaneCoordination, createAssistantDraftPort, registerAssistantSettingsService, registerRouterMigrationService, RIGHT_PANE_SUSPEND_INBOX_DETAIL, RIGHT_PANE_SUSPEND_PR_DRAWER } from "./modules/assistant/composition";
import { RailSettingsButton, warmGeneralSettingsData } from "./host/RailSettingsButton";
import { AssistantChannelsPage, AssistantPage, AssistantPageSkeleton, AssistantFeishuDialogs, AssistantFeishuIntegrationsProvider, AssistantHostedConnectorsProvider, AssistantSettingsDialog, AssistantTimeZoneSettings, AssistantTopbarRouterConversations, DeveloperSettings, InboxItemDetailDrawer, LocalGitDiffDrawer, NeedsYouTasksDriver, PrimaryRouterDialog, ThreadMentionPeekProvider, WorkbenchTaskDetailDrawers, loadTaskDetailDrawers, preloadAssistantSettingsDialog, preloadPrimaryRouterDialog, requestLocateAssistantConversation, requestOpenCreateAssistantProject, type OpenRouterThread } from "./modules/assistant/presentation";
import { ServiceRegistry, type IInstantiationService } from "@dokod/infra/di";
import { type ComponentProps, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { RecoverableSilentHintBoundary, WorkbenchProactiveHintHost } from "./host/WorkbenchProactiveHintHost";
import { isGitHubStarPreviewVisible, resolveGitHubStarRepoUrl, subscribeGitHubStarPreview } from "./shared/githubStarPrompt";
import { useLocation, useNavigate } from "react-router";
import { useSnapshot } from "valtio";
import { proxy, subscribe } from "valtio/vanilla";
import { InstantiationContext, useService } from "@dokod/infra/di";
import type { AccountScope } from "./app/runtime";
import { createAgentWorkbenchScope, createDokodHttp } from "./modules/agent/composition";
import { AgentWorkbench } from "./modules/agent/presentation/AgentWorkbench";
import { ComposerAskAssistantContext } from "./modules/agent/presentation/composerAskAssistantContext";
import { IAgentWorkbench, threadAcceptsInput, threadSidebarScopeKey, type AgentWorkbenchService, type WorkbenchLocation, type WorkbenchSurface } from "./modules/agent/contract";
import type { NavigationPreloadIntent } from "./modules/agent/domain/navigationPreload";
import { resolveSyncedWorkbenchLocation, workbenchPath } from "./host/workbench-location";
import { FirstInstallLoginNavigation } from "./host/FirstInstallLoginNavigation";
import { observeInitialPrimary } from "./host/initialPrimaryNotice";
import { voiceCallMainConversation } from "./host/voiceCallMainConversation";
import { preloadSurfaceChunk } from "./host/surfacePreload";
import { ICompanionSidebar } from "./modules/companion-sidebar/contract";
import { openDesktopBrowserPanel } from "./modules/browser/application/openPanel";
import { IWebsiteAnnotations, IWebPreview, type PreviewSaveInboxExcerptInput } from "./modules/web-preview/contract";
import { IConnectorGuidance, IComputers, type ConnectorReference } from "./modules/computers/contract";
import { ICustomMCP } from "./modules/custom-mcp/contract";
import {
  assistantRouterAgentsFromProfile,
  sameAgentRef,
  type AssistantRouterAgents,
} from "./modules/agent-management/contract";
import { createComputerSidebarContent, IWorkspaceCatalog, IWorkspaceLiveThreads } from "./modules/workspaces/contract";
import {
  CreateWorkspaceDialogGate,
  CreateWorkspaceDialogProvider,
  preloadCreateWorkspaceDialog,
  type CreateWorkspaceDialogController,
  type CreateWorkspaceDialogModalState,
  type WorkspaceCreateMode,
} from "./modules/workspaces/presentation";
import { KeepComputersDialogMount } from "./modules/workspaces/presentation";
import { ISettings } from "./modules/settings/contract";
import { IVoiceCall } from "./modules/voice-call/contract";
import { IAccountCredits } from "./modules/account-credits/contract";
import { preloadUnifiedAgentWorkspacePage } from "./modules/agent/presentation/unifiedAgentWorkspaceLazy";
import { WorkbenchShellProvider, requestToggleWorkbenchRail } from "./modules/workbench-shell/presentation";
import { createWebWorkspacePort, registerWorkspaceServices } from "./modules/workspaces/composition";
import { inboxItemMentionMarkdown, IAssistantAgentPreference, IAssistantInboxSettings, IAssistantInbox, IAssistantMatters, IAssistantPullRequestStatuses, IAssistantRouterProfile, IAssistantService, IAssistantSettings, IAssistantTimeZone, ILocalGitDiffDrawer, IPullRequestViewerService, resolveAssistantSettingsSection, resolveAssistantSettingsUrlIntent, type AssistantSettingsSection } from "./modules/assistant/contract";
import { driveItemAskAssistantPrompt, IDriveItemSummaryCatalog, IDriveItemViewer, type DriveItem } from "./modules/drive/contract";
import { DriveItemViewerDialog } from "./modules/drive/presentation";
import { beginSurfaceTransition, onCurrentSurfaceReady } from "./host/bootLoader";
import { shouldSkipBackgroundPreload } from "./shared/fileContentPreloadCache";
import type { IdlePreloadQueueHandle } from "./shared/idlePreloadQueue";
import {
  DEFAULT_IDLE_PREFETCH_BATCH_GZIP_BYTES,
  DEFAULT_TIER_3_ENGINE_IDLE_DELAY_MS,
  boostSurfaceStaticAssets,
  buildTieredIdlePrefetchPlan,
  groupIdlePrefetchBatches,
  isStaticAssetAlreadyLoaded,
  prefetchStaticAssetBatch,
} from "./shared/surfaceAssetPrefetch";
import {
  hasValidSubpageAssistantHomePrefetch,
  hasValidSubpageAutomationsListPrefetch,
  hasValidSubpageDriveRootPrefetch,
  invalidateSubpagePrewarm,
  prefetchSubpageAssistantHome,
  prefetchSubpageAutomationsList,
  prefetchSubpageDriveRoot,
} from "./shared/bootPrefetch";
import { prefetchAssistantLastScreenPreview } from "./shared/assistantLastScreenCache";
import type { WorkbenchSurfacePrewarmer } from "./shared/workbenchSurfacePrewarm";
import { allowReloadAfter, preloadableLazy, retryDynamicImport } from "./shared/preloadableLazy";
import { OverlayErrorBoundary, SurfaceErrorBoundary } from "./shared/SurfaceErrorBoundary";
import { requestOpenPromptTemplatesModal } from "./shared/chat/promptTemplatesIntent";
import { requestOpenWorkflowPalette } from "./shared/chat/workflowPaletteIntent";
import { preloadInlineCards } from "./shared/chat/lazyInlineCard";
import { preloadQuickPromptLibraryModal } from "./shared/chat/quickPromptLibraryLazy";
import {
  resetImConnectionState,
  setImConnectionAccount,
} from "./shared/imConnectionState";
import {
  resetUxGuidanceAccount,
  setUxGuidanceAccount,
} from "./shared/uxDiscoveryGuidance";
import { registerCommandPalette } from "./modules/command-palette/composition";
import { createPaletteSearchApi } from "./modules/command-palette/infrastructure/web/searchApi";
import { TopbarSearchDock, TopbarSearchModalHost, preloadCommandPaletteModal } from "./modules/command-palette/presentation";
import { ICommandPalette } from "./modules/command-palette/contract";
import { PanelLoadingSkeleton } from "./shared/LoadingSkeleton";
import {
  AssistantRoutingPreferenceDialogProvider,
  type OpenPrimaryRouterOptions, type PrimaryRouterTarget,
  type SwitchActiveModelToOfficialResult,
} from "./shared/AssistantRoutingInlineLink";
import { ensureI18nNamespaces, useDokodI18n } from "./i18n";
import { deferredI18nNamespaceSet, isDeferredI18nNamespace } from "./i18n/namespaceLoaders";
import {
  MarkdownPullRequestContext,
  openPullRequestWithGitHubCheck,
  type MarkdownPullRequestBridge,
  type OpenPullRequestOptions,
  type PreviewOriginTarget,
  type PullRequestLinkTab,
  type QuoteOriginLocate,
} from "./shared/chat/MarkdownPullRequestContext";
import { NeedsYouTasksContext, NO_NEEDS_YOU_TASKS } from "./shared/needsYouTasks";
import { OpenComputerStatusContext } from "./shared/openComputerStatusContext";
import { WorkspaceNameContext } from "./shared/chat/workspaceNameContext";
import { scheduleDeferredWhenVisible } from "./shared/deferredForegroundTask";
import { VoiceInputPickerGate } from "./shared/voiceInput/VoiceInputPickerGate";
import { isVoiceInputSupported } from "./shared/voiceInput/voiceInputSupport";
import { subscribeStoreFields } from "./shared/valtioFieldSubscribe";
import { computerTitle, IComputerDirectory, isLocalComputer } from "./modules/computer-directory/contract";

type AgentScope = ReturnType<typeof createAgentWorkbenchScope>;

interface AssistantSettingsModalState {
  open: boolean;
  section: AssistantSettingsSection;
  mounted: boolean;
  memoryPath: string;
}

interface PrimaryRouterModalState {
  open: boolean;
  mounted: boolean;
  openModelPickerToken: number;
  requestedModelPickerTab: string | null;
  switchTo: PrimaryRouterTarget | null;
}

const LAST_ASSISTANT_SETTINGS_SECTION_KEY = "dokod.assistant.settings.lastSection";

function readLastAssistantSettingsSection(): AssistantSettingsSection {
  try {
    return resolveAssistantSettingsSection(
      window.localStorage.getItem(LAST_ASSISTANT_SETTINGS_SECTION_KEY) ?? undefined,
    );
  } catch {
    return "general";
  }
}

function writeLastAssistantSettingsSection(section: AssistantSettingsSection): void {
  try {
    window.localStorage.setItem(LAST_ASSISTANT_SETTINGS_SECTION_KEY, section);
  } catch {
    // Ignore storage failures.
  }
}

/** Agent business resources exist only while its page is leased by the Account. */
export function Workbench({
  accountScope,
  renderAccountMenu,
  renderAssets,
  renderUsage,
  renderAutomations,
  location,
  initialThreadId,
  initialAttachmentId,
  onConsumedInitialThread,
  initialMatterId,
  onConsumedInitialMatter,
  connectorGuidance = null,
  onDismissConnector = () => {},
  onOpenDriveFolder,
  onNavigate,
  fallback = null,
}: {
  accountScope: AccountScope;
  renderAccountMenu: (
    detail: string,
    developerSettings?: ReactNode,
    navigation?: {
      surface: WorkbenchSurface;
      onNavigate(surface: WorkbenchSurface): void;
      onPreloadSurface?(
        surface: WorkbenchSurface,
        intent?: NavigationPreloadIntent,
      ): Promise<boolean | void> | boolean | void;
      onOpenAssistantSettings?(): void;
      onPreloadAssistantSettings?(): void;
    },
    accountSettings?: ReactNode,
  ) => ReactNode;
  renderUsage?: () => ReactNode;
  renderAssets?: (actions: {
    askAssistant(item: DriveItem): void;
    addAnnotatedImage(file: File): boolean;
  }) => ReactNode;
  renderAutomations?: (options: { onOpenAssistantSettings(): void }) => ReactNode;
  location: WorkbenchLocation;
  initialThreadId?: string;
  initialAttachmentId?: string;
  onConsumedInitialThread?(): void;
  initialMatterId?: string;
  onConsumedInitialMatter?(): void;
  connectorGuidance?: ConnectorReference | null;
  onDismissConnector?(): void;
  onOpenDriveFolder?(folderId: string, trashed: boolean): void;
  onNavigate(location: WorkbenchLocation): void;
  /** Shown until the Agent scope is leased, in the same frame as the loaded page. */
  fallback?: ReactNode;
}) {
  const { t } = useDokodI18n();
  useEffect(() => signalTelemetry("shell_ms"), []);
  const [lease, setLease] = useState<{
    parent: AccountScope;
    scope: AgentScope;
    assistant: AssistantScope;
    palette: IInstantiationService;
    started: Promise<void>;
    openRouterThread: (
      threadId: string,
      options?: Parameters<IAssistantService["openRouterThread"]>[1],
    ) => Promise<boolean>;
  } | null>(null);
  // The palette outlives renders; it reads the latest navigation callbacks through this.
  const pageVisibility = useRef<AssistantPageVisibility>(null);
  const navigation = useRef(onNavigate);
  navigation.current = onNavigate;
  const routerNavigate = useNavigate();
  const modalStoreRef = useRef<{
    assistantSettings: AssistantSettingsModalState;
    primaryRouter: PrimaryRouterModalState;
    createWorkspace: CreateWorkspaceDialogModalState;
    voiceLanguage: { open: boolean };
  } | null>(null);
  if (!modalStoreRef.current) {
    const intent = resolveAssistantSettingsUrlIntent(location);
    modalStoreRef.current = proxy({
      assistantSettings: {
        open: Boolean(intent),
        section: intent ? intent.section : readLastAssistantSettingsSection(),
        mounted: Boolean(intent),
        memoryPath: intent?.memoryPath ?? "",
      },
      primaryRouter: {
        open: false,
        mounted: false,
        openModelPickerToken: 0,
        requestedModelPickerTab: null,
        switchTo: null,
      },
      createWorkspace: {
        open: false,
        mounted: false,
        mode: "cloud" as WorkspaceCreateMode,
      },
      voiceLanguage: { open: false },
    });
  }
  const modalStore = modalStoreRef.current;
  const openCreateWorkspace = useCallback(
    (mode: WorkspaceCreateMode) => {
      void preloadCreateWorkspaceDialog().catch(() => undefined);
      modalStore.createWorkspace.mode = mode;
      modalStore.createWorkspace.mounted = true;
      modalStore.createWorkspace.open = true;
    },
    [modalStore],
  );
  const handleCreateWorkspaceOpenChange = useCallback(
    (nextOpen: boolean) => {
      modalStore.createWorkspace.open = nextOpen;
    },
    [modalStore],
  );
  const createWorkspaceController = useMemo<CreateWorkspaceDialogController>(
    () => ({
      open: openCreateWorkspace,
      preload: () => {
        void preloadCreateWorkspaceDialog().catch(() => undefined);
      },
    }),
    [openCreateWorkspace],
  );
  const preloadPrimaryRouter = useCallback(() => {
    void preloadPrimaryRouterDialog().catch(() => undefined);
    if (shouldSkipBackgroundPreload()) return;
    accountScope.container.invokeFunction((accessor) => {
      const routerProfile = accessor.get(IAssistantRouterProfile);
      if (!routerProfile.store.profile && routerProfile.store.phase === "idle") {
        void routerProfile.refresh({ silent: true }).catch(() => undefined);
      }
      const agentPreference = accessor.get(IAssistantAgentPreference);
      if (!agentPreference.store.loaded && !agentPreference.store.loading) {
        void agentPreference.refresh({ silent: true }).catch(() => undefined);
      }
    });
  }, [accountScope]);
  const primaryRouterSavedRef = useRef<OpenPrimaryRouterOptions["onSaved"]>(undefined);
  const openPrimaryRouter = useCallback((options?: OpenPrimaryRouterOptions) => {
    preloadPrimaryRouter();
    modalStore.primaryRouter.switchTo = options?.switchTo ?? null;
    primaryRouterSavedRef.current = options?.onSaved;
    if (options?.openModelPicker) {
      modalStore.primaryRouter.requestedModelPickerTab = options.requestedModelPickerTab ?? null;
      modalStore.primaryRouter.openModelPickerToken += 1;
    } else {
      modalStore.primaryRouter.requestedModelPickerTab = null;
    }
    modalStore.primaryRouter.mounted = true;
    modalStore.primaryRouter.open = true;
  }, [modalStore, preloadPrimaryRouter]);
  useEffect(() => {
    if (!lease || lease.parent !== accountScope) return;
    return observeInitialPrimary({
      routerProfile: accountScope.container.invokeFunction((accessor) => accessor.get(IAssistantRouterProfile)),
      workbench: lease.scope.service,
      onChange: () => openPrimaryRouter(),
    });
  }, [accountScope, lease, openPrimaryRouter]);
  const handlePrimaryRouterOpenChange = useCallback((nextOpen: boolean) => {
    modalStore.primaryRouter.open = nextOpen;
  }, [modalStore]);
  useEffect(() => {
    const intent = resolveAssistantSettingsUrlIntent({
      surface: location.surface,
      assistantSettings: location.assistantSettings,
      memoryPath: location.memoryPath,
    });
    if (intent) {
      writeLastAssistantSettingsSection(intent.section);
      const s = modalStore.assistantSettings;
      s.section = intent.section;
      s.memoryPath = intent.memoryPath;
      s.mounted = true;
      s.open = true;
    } else if (location.surface !== "home" && modalStore.assistantSettings.open) {
      modalStore.assistantSettings.open = false;
    }
  }, [location.surface, location.assistantSettings, location.memoryPath, modalStore]);
  const openAssistantSettingsRef = useRef<(section?: AssistantSettingsSection, memory?: { path?: string }) => void>(() => {});
  useEffect(() => attachUiSoundDelegation(document), []);
  useEffect(() => {
    if (accountScope.lifetime.aborted) return;
    const activeAccountId = accountScope.account.id;
    setUxGuidanceAccount(activeAccountId);
    setImConnectionAccount(activeAccountId);
    let assistantScopeRef: AssistantScope | null = null;
    const scope = createAgentWorkbenchScope(
      accountScope.account,
      accountScope.dokod,
      accountScope.container,
      location.surface,
      (registry, workbench) => {
        registerWorkspaceServices(registry, { directory: workbench.computers, port: createWebWorkspacePort(accountScope.dokod), workbench });
        registerAssistantSettingsService(registry, accountScope.dokod, accountScope.container);
        registerRouterMigrationService(registry, {
          dokod: accountScope.dokod,
          workbench,
          accountContainer: accountScope.container,
          currentAssistant: () =>
            assistantScopeRef?.current?.invokeFunction(accessor => accessor.get(IAssistantService)) ?? null,
        });
      },
    );
    const started = scope.start();
    const computers = scope.container.invokeFunction(accessor => accessor.get(IComputers));
    const pullRequestStatuses = accountScope.container.invokeFunction(accessor => accessor.get(IAssistantPullRequestStatuses));
    const syncGitHubStatus = () => {
      const gh = computers.store.githubConnection;
      if (gh.connection) {
        pullRequestStatuses.setConnectionStatus(gh.connection.status);
      } else if (gh.phase === "error") {
        pullRequestStatuses.setConnectionStatus("disconnected");
      } else {
        pullRequestStatuses.setConnectionStatus("unknown");
      }
    };
    syncGitHubStatus();
    const unsubscribeGitHub = subscribe(computers.store.githubConnection, syncGitHubStatus);
    const seedThreadPullRequests = () => {
      for (const thread of Object.values(scope.service.store.threadsById)) {
        if (thread.pullRequests?.length) {
          pullRequestStatuses.recordTaskPullRequests(thread.pullRequests);
        }
      }
    };
    seedThreadPullRequests();
    const unsubscribeThreadPullRequests = subscribeStoreFields(scope.service.store, ["threadsById"], seedThreadPullRequests);
    const sidebar = accountScope.container.invokeFunction(accessor => accessor.get(ICompanionSidebar));
    const inbox = scope.container.invokeFunction(accessor => accessor.get(IAssistantInbox));
    const pullRequestViewer = scope.container.invokeFunction(accessor => accessor.get(IPullRequestViewerService));
    const localGitDiff = scope.container.invokeFunction(accessor => accessor.get(ILocalGitDiffDrawer));
    const liveThreads = scope.container.invokeFunction(accessor => accessor.get(IWorkspaceLiveThreads));
    const unsubscribeRightPanes = bindRightPaneCoordination({
      workbench: scope.service,
      inbox,
      pullRequestViewer,
      localGitDiff,
      liveThreads,
      sidebar,
    });
    const unsubscribePullRequestObserved = pullRequestViewer.onPullRequestObserved((pr, options) => {
      if (options?.authoritative) scope.service.notePullRequest(pr);
    });
    const driveViewer = scope.container.invokeFunction(accessor => accessor.get(IDriveItemViewer));
    const webPreview = scope.container.invokeFunction(accessor => accessor.get(IWebPreview));
    const assistant = new AssistantScope(scope.container, {
      dokod: accountScope.dokod,
      handoffsApi: accountScope.container.invokeFunction(accessor => accessor.get(IHandoffsApi)),
      account: accountScope.account,
      workbench: scope.service,
      homeOutputs: { sidebar, driveViewer, webPreview, openDesktopBrowserPanel },
      draft: createAssistantDraftPort(scope.service),
      routerProfile: accountScope.container.invokeFunction(accessor => accessor.get(IAssistantRouterProfile)),
      onRetireRouter: (threadId) => sidebar.dropScope(threadSidebarScopeKey(threadId, "home")),
    });
    assistantScopeRef = assistant;
    const releaseFirstInstallDraft = computers.bindFirstInstallDraft(() => assistant.current?.invokeFunction(accessor => {
      const service = accessor.get(IAssistantService);
      const timeZone = accessor.get(IAssistantTimeZone);
      return service.captureFirstInstallDraft(() => timeZone.ready());
    }));
    const releaseVoiceCall = scope.container.invokeFunction(accessor => accessor.get(IVoiceCall)).bindMainConversation(
      () => voiceCallMainConversation(assistant.current?.invokeFunction(accessor => accessor.get(IAssistantService))),
    );
    const settings = accountScope.container.invokeFunction(accessor => accessor.get(ISettings));
    const openRouterThread = async (
      threadId: string,
      options?: Parameters<IAssistantService["openRouterThread"]>[1],
    ) => {
      const service = assistant.open().invokeFunction(accessor => accessor.get(IAssistantService));
      const result = await service.openRouterThread(threadId, options).catch(() => {
        if (!accountScope.lifetime.aborted) toast.error(t("assistant.tasksRail.actions.locateFailed"));
        return "cancelled" as const;
      });
      // The palette opens a drawer on false. A superseded navigation is handled.
      if (accountScope.lifetime.aborted || result === "cancelled") return true;
      if (result === "archived") return false;
      pageVisibility.current?.closeOverlay();
      scope.service.closeTaskDrawer();
      scope.service.navigate("home");
      navigation.current({ surface: "home" });
      return true;
    };
    let paletteScopeRef: IInstantiationService | null = null;
    const palette = new ServiceRegistry();
    registerCommandPalette(palette, {
      workbench: scope.service,
      api: createPaletteSearchApi(
        createDokodHttp(accountScope.dokod),
        accountScope.dokod.assistant,
        accountScope.dokod.thread,
        accountScope.dokod.search,
      ),
      navigation: {
        openFile: itemId => scope.container.invokeFunction(accessor => accessor.get(IDriveItemViewer)).openById(itemId),
        openSurface: surface => {
          scope.service.navigate(surface);
          navigation.current(scope.service.location);
        },
        mainRouterConversationId: () =>
          assistantScopeRef?.current
            ?.invokeFunction(accessor => accessor.get(IAssistantService))
            .store.agent?.mainRouterConversationId ?? "",
        listAssistantThreads: () => {
          const assistantSvc = assistantScopeRef
            ?.open()
            .invokeFunction(accessor => accessor.get(IAssistantService));
          const agent = assistantSvc?.store.agent;
          if (!agent) return [];
          return agent.routers
            .filter(router => router.status === "active" && Boolean(router.routerConversationId))
            .map(router => ({
              threadId: router.routerConversationId,
              title:
                router.title.trim() ||
                (router.routerConversationId === agent.mainRouterConversationId
                  ? t("assistant.routerConversations.mainConversation")
                  : t("assistant.routerConversations.untitled")),
              createdAtMs: Date.parse(router.updatedAt || router.createdAt) || 0,
            }));
        },
        openRouterThread,
        locateConversation: target => {
          pageVisibility.current?.closeOverlay();
          scope.service.closeTaskDrawer();
          scope.service.navigate("home");
          navigation.current({ surface: "home" });
          requestLocateAssistantConversation(target);
        },
        openAssistantSettings: (section) => openAssistantSettingsRef.current(section),
        createAssistantProject: () => {
          scope.service.navigate("home");
          navigation.current({ surface: "home" });
          requestOpenCreateAssistantProject();
        },
        openArchivedHistory: () => {
          paletteScopeRef?.invokeFunction(accessor => accessor.get(ICommandPalette)).open("archived");
        },
        openPromptTemplates: () => {
          preloadQuickPromptLibraryModal();
          requestOpenPromptTemplatesModal();
          scope.service.navigate("home");
          navigation.current({ surface: "home" });
        },
        openWorkflows: () => {
          scope.service.navigate("home");
          navigation.current({ surface: "home" });
          requestOpenWorkflowPalette();
        },
        connectLocalMac: () => {
          void prewarmerRef.current?.prewarmIntent("workspaces", "pointerdown");
          scope.service.navigate("workspaces");
          navigation.current(scope.service.location);
          void routerNavigate("/workspaces?action=add-local");
        },
        createAutomation: () => {
          void prewarmerRef.current?.prewarmIntent("automations", "pointerdown");
          scope.service.navigate("automations");
          navigation.current(scope.service.location);
          void routerNavigate("/automations?action=create");
        },
        openAssistantMemory: () => openAssistantSettingsRef.current("memory"),
        openLiveWall: () => {
          liveThreads.openWall();
        },
        openSkills: () => {
          void prewarmerRef.current?.prewarmIntent("connectors", "pointerdown");
          scope.service.navigate("connectors");
          navigation.current(scope.service.location);
          void routerNavigate("/extensions/skills");
        },
        openShortcuts: () => {
          warmGeneralSettingsData(accountScope);
          accountScope.container
            .invokeFunction(accessor => accessor.get(ISettings))
            .setOpen(true, "shortcuts");
        },
        askAssistant: (prompt, target) => {
          const scopeContainer = assistantScopeRef?.open();
          const assistantSvc = scopeContainer?.invokeFunction(accessor => accessor.get(IAssistantService));
          scope.service.navigate("home");
          navigation.current({ surface: "home" });
          if (!assistantSvc) return;
          if (target === "newProject") {
            requestOpenCreateAssistantProject(prompt);
          } else {
            scopeContainer?.invokeFunction(accessor => accessor.get(IAssistantMatters)).exitMatter();
            const mainId = assistantSvc.store.agent?.mainRouterConversationId;
            if (mainId) assistantSvc.selectTab(mainId);
            assistantSvc.stagePrompt(prompt);
          }
        },
        openSettings: () => {
          warmGeneralSettingsData(accountScope);
          accountScope.container.invokeFunction(accessor => accessor.get(ISettings)).setOpen(true, "general");
        },
        openAppearanceSettings: () => {
          warmGeneralSettingsData(accountScope);
          accountScope.container
            .invokeFunction(accessor => accessor.get(ISettings))
            .setOpen(true, "appearance");
        },
        openVoiceInputLanguages: isVoiceInputSupported()
          ? () => { modalStore.voiceLanguage.open = true; }
          : undefined,
        toggleTheme: () => {
          const settings = accountScope.container.invokeFunction(accessor => accessor.get(ISettings));
          if (!settings.store.ready) return;
          const theme = settings.store.preferences.theme;
          const isDark = theme === "dark" ||
            (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
          const nextTheme = isDark ? "light" : "dark";
          settings.update("theme", nextTheme);
        },
        toggleSidebar: () => requestToggleWorkbenchRail(),
      },
    });
    const paletteScope = scope.container.createChild(palette.makeCollection());
    paletteScopeRef = paletteScope;
    const commandPalette = paletteScope.invokeFunction(accessor => accessor.get(ICommandPalette));
    const viewer = scope.container.invokeFunction(accessor => accessor.get(IDriveItemViewer));
    const assistantService = () => assistant.current?.invokeFunction(accessor => accessor.get(IAssistantService));
    const closeOverlays = () => {
      if (settings.store.open) settings.setOpen(false);
      if (modalStore.assistantSettings.open) {
        modalStore.assistantSettings.open = false;
        navigation.current({ surface: "home" });
      }
      modalStore.primaryRouter.open = false;
      modalStore.createWorkspace.open = false;
      modalStore.voiceLanguage.open = false;
      if (viewer.store.open) viewer.close();
      if (commandPalette.store.open) commandPalette.close({ restoreFocus: false });
      if (liveThreads.store.open) liveThreads.closeWall();
      if (localGitDiff.store.open) localGitDiff.close();
      if (inbox.store.preview) inbox.closePreview();
      if (inbox.store.selectedId) inbox.select(null);
      if (pullRequestViewer.store.active) pullRequestViewer.close();
      if (sidebar.store.open) sidebar.close();
      const service = assistantService();
      if (service?.store.guestHistory) service.closeGuestHistory();
      pageVisibility.current?.closeOverlay();
    };
    let notificationsDisposed = false;
    let unsubscribeNotifications: (() => void) | undefined;
    void retryDynamicImport(() => import("./host/desktopNotifications")).then(({ bindDesktopNotifications }) => {
      if (notificationsDisposed || accountScope.lifetime.aborted) return;
      unsubscribeNotifications = bindDesktopNotifications({
        accountId: activeAccountId,
        notifications: settings.notifications,
        lifetime: accountScope.lifetime,
        workbench: scope.service,
        dokod: accountScope.dokod,
        apiTimeAt,
        assistant: () => assistantService()?.store,
        covered: target => Boolean(
          settings.store.open || modalStore.assistantSettings.open || modalStore.primaryRouter.open ||
          modalStore.createWorkspace.open || modalStore.voiceLanguage.open ||
          viewer.store.open || commandPalette.store.open || liveThreads.store.open || localGitDiff.store.open ||
          inbox.store.selectedId || pullRequestViewer.store.active || inbox.store.preview ||
          (sidebar.store.scopeKey && sidebar.store.open) || pageVisibility.current?.overlayOpen ||
          (target === "router" && !pageVisibility.current?.routerVisible())
        ),
        openRouter: id => {
          closeOverlays();
          void openRouterThread(id);
        },
        openTask: id => {
          closeOverlays();
          void scope.service.openById(id);
        },
      });
    }, error => console.error("[dokod] Desktop notifications unavailable:", error));
    setLease({ parent: accountScope, scope, assistant, palette: paletteScope, started, openRouterThread });
    return () => {
      modalStore.createWorkspace.open = false;
      modalStore.voiceLanguage.open = false;
      notificationsDisposed = true;
      unsubscribeNotifications?.();
      unsubscribeGitHub();
      unsubscribeThreadPullRequests();
      resetImConnectionState();
      resetUxGuidanceAccount();
      unsubscribePullRequestObserved();
      releaseFirstInstallDraft();
      releaseVoiceCall();
      unsubscribeRightPanes();
      if (!accountScope.lifetime.aborted) scope.dispose();
    };
  }, [accountScope]);
  const preloadAssistantSettings = useCallback(() => {
    if (accountScope.lifetime.aborted || !lease || lease.parent !== accountScope) return;
    void preloadAssistantSettingsDialog().catch(() => undefined);
    const assistant = lease.assistant.current?.invokeFunction((accessor) =>
      accessor.get(IAssistantService),
    );
    lease.scope.container.invokeFunction((accessor) => {
      accessor.get(IAssistantSettings).preload(assistant);
    });
  }, [accountScope, lease]);
  const openAssistantSettings = useCallback((section?: AssistantSettingsSection, memory?: { path?: string }) => {
    if (!lease || lease.parent !== accountScope) return;
    preloadAssistantSettings();
    if (lease.scope.service.store.surface !== "home") {
      lease.scope.service.navigate("home");
      onNavigate({ surface: "home" });
    }
    if (section !== undefined) {
      writeLastAssistantSettingsSection(section);
      modalStore.assistantSettings.section = section;
    }
    if (memory) {
      modalStore.assistantSettings.memoryPath = memory.path ?? "";
    }
    modalStore.assistantSettings.mounted = true;
    modalStore.assistantSettings.open = true;
  }, [accountScope, lease, modalStore, onNavigate, preloadAssistantSettings]);
  openAssistantSettingsRef.current = openAssistantSettings;
  const openDispatchPreferences = useCallback(() => {
    openAssistantSettings("preferences");
  }, [openAssistantSettings]);
  const handleAssistantSettingsOpenChange = useCallback((nextOpen: boolean) => {
    modalStore.assistantSettings.open = nextOpen;
    if (!nextOpen) {
      modalStore.assistantSettings.memoryPath = "";
    }
    if (!nextOpen && location.assistantSettings) {
      void routerNavigate("/", { replace: true });
    }
  }, [location.assistantSettings, modalStore, routerNavigate]);
  const handleAssistantSettingsSectionChange = useCallback((nextSection: AssistantSettingsSection) => {
    writeLastAssistantSettingsSection(nextSection);
    modalStore.assistantSettings.section = nextSection;
  }, [modalStore]);
  const getPaletteAssistantScope = useCallback(
    () => lease?.assistant.current ?? null,
    [lease],
  );
  const subscribePaletteAssistantScope = useCallback(
    (listener: () => void) => (lease ? lease.assistant.subscribe(listener) : () => {}),
    [lease],
  );
  const handleOpenGeneralSettings = useCallback(() => {
    warmGeneralSettingsData(accountScope);
    accountScope.container.invokeFunction((accessor) => {
      accessor.get(ISettings).setOpen(true);
    });
  }, [accountScope]);
  useEffect(() => {
    if (!initialThreadId || !lease || lease.parent !== accountScope) return;
    if (
      initialAttachmentId &&
      initialThreadId === lease.scope.service.store.assistantThreadId &&
      location.surface === "home"
    ) {
      requestLocateAssistantConversation({
        routerConversationId: initialThreadId,
        attachmentId: initialAttachmentId,
      });
    } else {
      void lease.scope.service.openById(
        initialThreadId,
        initialAttachmentId ? { attachmentId: initialAttachmentId } : undefined,
      );
    }
    onConsumedInitialThread?.();
  }, [accountScope, initialAttachmentId, initialThreadId, lease, location.surface, onConsumedInitialThread]);
  // Tiered, byte-budgeted (500 KiB gzip per batch) idle low-priority `fetch`
  // ONLY after the currently active surface signals real readiness. Strictly
  // fetch-only: never parses/executes JS, never issues business requests, never
  // wakes sandboxes, and immediately aborts in-flight prefetch requests on
  // navigation, page hide, or account sign-out.
  //
  // L2 sidebar pages and the command palette are prewarmed directly by `WorkbenchSurfacePrewarmer`, so
  // this queue prioritizes:
  //   1. High-frequency L3 drawers/modals reachable from the
  //      current surface (packed into 500 KiB gzip concurrent batches)
  //   2. After an extra idle pause (4.5s), heavy engine assets (Inline HTML,
  //      Office WASM/viewers, workspace terminal, Mermaid) in 500 KiB gzip batches
  // Run before any child `useEffect` (`useSurfaceBootReady`) commits so warm keep-alive
  // switches and synchronous surfaces never fire `content_ms` ahead of `surface_transition`.
  // `computers` and `workspaces` share one unified physical pane.
  useLayoutEffect(() => {
    beginSurfaceTransition(location.surface === "workspaces" ? "computers" : location.surface);
  }, [location.surface]);

  useEffect(() => {
    if (!lease || lease.parent !== accountScope || accountScope.lifetime.aborted) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    let cancelled = false;
    let queueHandle: IdlePreloadQueueHandle | null = null;
    const cancelHandles: Array<() => void> = [];

    const cancelAll = () => {
      if (cancelled) return;
      cancelled = true;
      queueHandle?.cancel();
      for (const cancel of cancelHandles) cancel();
      cancelHandles.length = 0;
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        cancelAll();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
      cancelHandles.push(() => document.removeEventListener("visibilitychange", onVisibilityChange));
    }

    const surfaceReady = new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const release = onCurrentSurfaceReady(done);
      const fallbackTimer = setTimeout(done, 4500);
      cancelHandles.push(release, () => clearTimeout(fallbackTimer));
    });

    void Promise.all([lease.started.catch(() => undefined), surfaceReady])
      .then(async () => {
        if (cancelled || accountScope.lifetime.aborted || shouldSkipBackgroundPreload()) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        const { observeUserTypingActivity, startIdlePreloadQueue } = await retryDynamicImport(
          () => import("./shared/idlePreloadQueue"),
        );
        if (cancelled || accountScope.lifetime.aborted || shouldSkipBackgroundPreload()) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        const typingActivity = observeUserTypingActivity({ quietWindowMs: 800 });
        cancelHandles.push(() => typingActivity.dispose());
        const plan = buildTieredIdlePrefetchPlan(location.surface, undefined, undefined, {
          includeTier1: false,
        });
        const batches = groupIdlePrefetchBatches(plan, {
          batchGzipBytes: DEFAULT_IDLE_PREFETCH_BATCH_GZIP_BYTES,
        });
        if (batches.length === 0) return;
        queueHandle = startIdlePreloadQueue({
          items: batches,
          maxConcurrent: 1,
          maxItems: batches.length,
          initialDelayMs: 1200,
          stepGapMs: 120,
          getStepGapMs: (nextBatch, completedBatch) =>
            nextBatch.phase === "engine" && completedBatch.phase !== "engine"
              ? DEFAULT_TIER_3_ENGINE_IDLE_DELAY_MS
              : 120,
          shouldSkip: () =>
            accountScope.lifetime.aborted ||
            shouldSkipBackgroundPreload() ||
            (typeof document !== "undefined" && document.visibilityState === "hidden"),
          shouldSkipItem: (batch) =>
            batch.assets.every((asset) => isStaticAssetAlreadyLoaded(asset.href)),
          getDeferDelayMs: () => typingActivity.getDeferDelayMs(),
          signal: accountScope.lifetime,
          run: (batch, signal) => prefetchStaticAssetBatch(batch.assets, signal),
        });
      })
      .catch(() => undefined);

    return cancelAll;
  }, [accountScope, lease, location.surface]);
  const prewarmerRef = useRef<WorkbenchSurfacePrewarmer | null>(null);
  const [prewarmerReady, setPrewarmerReady] = useState(0);
  const initialSurfaceRef = useRef(location.surface);
  initialSurfaceRef.current = location.surface;
  useEffect(() => {
    if (!lease || lease.parent !== accountScope || accountScope.lifetime.aborted) {
      prewarmerRef.current?.dispose();
      prewarmerRef.current = null;
      return;
    }
    const accountId = accountScope.account.id;
    const dokod = accountScope.dokod;
    const computers = lease.scope.container.invokeFunction((accessor) => accessor.get(IComputers));
    const computerDirectory = lease.scope.service.computers;
    const directoryReady = () =>
      computerDirectory.store.directory.phase === "ready" &&
      !computerDirectory.store.directory.refreshing &&
      !computerDirectory.store.directory.error;
    const customMCP = lease.scope.container.invokeFunction((accessor) => accessor.get(ICustomMCP));
    const management = lease.scope.service.management;
    const routerProfile = accountScope.container.invokeFunction((accessor) =>
      accessor.get(IAssistantRouterProfile),
    );
    const routerProfileReady = () =>
      routerProfile.store.phase === "ready" && !routerProfile.store.error;
    const chunkLoadedSurfaces = new Set<WorkbenchSurface>();
    let workspacesPrewarmed = false;
    let agentSourceCatalogReady = false;
    let homeLocalDraftSkipped = false;
    const preloadChunk = async (surface: WorkbenchSurface): Promise<boolean> => {
      if (chunkLoadedSurfaces.has(surface)) return true;
      try {
        await preloadSurfaceChunk(surface);
        if (!accountScope.lifetime.aborted) {
          chunkLoadedSurfaces.add(surface);
          return true;
        }
        return false;
      } catch {
        return false;
      }
    };
    let disposed = false;
    let created: WorkbenchSurfacePrewarmer | null = null;
    void Promise.all([
      retryDynamicImport(() => import("./shared/workbenchSurfacePrewarm")),
      retryDynamicImport(() => import("./shared/idlePreloadQueue")),
    ]).then(
      ([{ WorkbenchSurfacePrewarmer }, { observeUserTypingActivity }]) => {
        if (disposed || accountScope.lifetime.aborted) return;
        const typingActivity = observeUserTypingActivity({ quietWindowMs: 800 });
        const prewarmer = new WorkbenchSurfacePrewarmer({
          accountId,
          initialSurface: initialSurfaceRef.current,
          preloadOverlays: () => Promise.all([
            loadTaskDetailDrawers(),
            preloadCommandPaletteModal(),
            preloadInlineCards(),
            // A toast keeps the text it was shown with, so its dictionary has to load before it.
            ensureI18nNamespaces([...deferredI18nNamespaceSet].filter(isDeferredI18nNamespace)),
          ]),
          signal: accountScope.lifetime,
          getDeferDelayMs: () => typingActivity.getDeferDelayMs(),
          isSurfaceWarm: (surface) => {
            if (!chunkLoadedSurfaces.has(surface)) return false;
            switch (surface) {
              case "home": {
                const assistantSvc = lease.assistant.current?.invokeFunction((accessor) =>
                  accessor.get(IAssistantService),
                );
                return Boolean(
                  assistantSvc?.store.homeReady ||
                    homeLocalDraftSkipped ||
                    hasValidSubpageAssistantHomePrefetch(dokod, accountId),
                );
              }
              case "workspaces":
                return workspacesPrewarmed && directoryReady();
              case "computers":
                return (
                  agentSourceCatalogReady &&
                  management.store.directory.phase === "ready" &&
                  !management.store.directory.error &&
                  routerProfileReady()
                );
              case "connectors":
                return (
                  computers.store.accountConnectors.phase === "ready" &&
                  computers.store.directory.phase === "ready" &&
                  customMCP.store.phase === "ready"
                );
              case "channels": {
                const assistantSvc = lease.assistant.current?.invokeFunction((accessor) =>
                  accessor.get(IAssistantService),
                );
                return Boolean(assistantSvc?.store.agent);
              }
              case "usage":
                return true;
              case "assets":
                return hasValidSubpageDriveRootPrefetch(dokod, accountId);
              case "automations":
                return hasValidSubpageAutomationsListPrefetch(dokod, accountId);
            }
          },
          prewarmSurface: async (surface) => {
            if (accountScope.lifetime.aborted) return false;
            const chunkPromise = preloadChunk(surface);
            switch (surface) {
              case "home": {
                const assistantSvc = lease.assistant.current?.invokeFunction((accessor) =>
                  accessor.get(IAssistantService),
                );
                if (assistantSvc?.store.homeReady) {
                  return chunkPromise;
                }
                const homePrefetch = prefetchSubpageAssistantHome(dokod, accountId, {
                  signal: accountScope.lifetime,
                });
                if (homePrefetch.skippedReason === "local_draft") {
                  homeLocalDraftSkipped = true;
                }
                const previewPrefetch = prefetchAssistantLastScreenPreview(accountId).catch(
                  () => undefined,
                );
                const [chunkOk] = await Promise.all([
                  chunkPromise,
                  homePrefetch.promise,
                  previewPrefetch,
                ]);
                return (
                  chunkOk &&
                  !accountScope.lifetime.aborted &&
                  Boolean(
                    homeLocalDraftSkipped ||
                      hasValidSubpageAssistantHomePrefetch(dokod, accountId),
                  )
                );
              }
              case "workspaces": {
                const [chunkOk] = await Promise.all([
                  chunkPromise,
                  computerDirectory.load(),
                ]);
                const dataOk = !accountScope.lifetime.aborted && directoryReady();
                if (dataOk) {
                  workspacesPrewarmed = true;
                }
                return chunkOk && dataOk;
              }
              case "computers": {
                const routerProfileWarm = routerProfileReady()
                  ? Promise.resolve(true)
                  : routerProfile.refresh({ silent: true }).then(
                      () => !accountScope.lifetime.aborted && routerProfileReady(),
                      () => false,
                    );
                const [chunkOk, directoryOk, sourcesOk, routerProfileOk] = await Promise.all([
                  chunkPromise,
                  management.start().then(
                    () =>
                      !accountScope.lifetime.aborted &&
                      management.store.directory.phase === "ready" &&
                      !management.store.directory.error,
                    () => false,
                  ),
                  management.refreshSourceCatalog({ force: false }).then(
                    () => !accountScope.lifetime.aborted,
                    () => false,
                  ),
                  routerProfileWarm,
                ]);
                if (!accountScope.lifetime.aborted && directoryReady()) {
                  workspacesPrewarmed = true;
                }
                if (sourcesOk) {
                  agentSourceCatalogReady = true;
                }
                return chunkOk && directoryOk && sourcesOk && routerProfileOk;
              }
              case "connectors": {
                const [chunkOk] = await Promise.all([
                  chunkPromise,
                  computers.openConnectors().catch(() => undefined),
                  customMCP.loadServers().catch(() => undefined),
                ]);
                return (
                  chunkOk &&
                  !accountScope.lifetime.aborted &&
                  computers.store.accountConnectors.phase === "ready" &&
                  computers.store.directory.phase === "ready" &&
                  customMCP.store.phase === "ready"
                );
              }
              case "channels": {
                const assistantSvc = lease.assistant
                  .open()
                  .invokeFunction((accessor) => accessor.get(IAssistantService));
                const bindings = assistantSvc.store.agent
                  ? Promise.resolve()
                  : assistantSvc.refreshBindings().catch(() => undefined);
                const [chunkOk] = await Promise.all([chunkPromise, bindings]);
                return (
                  chunkOk &&
                  !accountScope.lifetime.aborted &&
                  Boolean(assistantSvc.store.agent)
                );
              }
              case "usage":
                return chunkPromise;
              case "assets": {
                const drivePrefetch = prefetchSubpageDriveRoot(dokod, accountId, {
                  signal: accountScope.lifetime,
                });
                const [chunkOk] = await Promise.all([chunkPromise, drivePrefetch.promise]);
                return (
                  chunkOk &&
                  !accountScope.lifetime.aborted &&
                  hasValidSubpageDriveRootPrefetch(dokod, accountId)
                );
              }
              case "automations": {
                const automationsPrefetch = prefetchSubpageAutomationsList(dokod, accountId, {
                  signal: accountScope.lifetime,
                });
                const [chunkOk] = await Promise.all([
                  chunkPromise,
                  automationsPrefetch.promise,
                ]);
                return (
                  chunkOk &&
                  !accountScope.lifetime.aborted &&
                  hasValidSubpageAutomationsListPrefetch(dokod, accountId)
                );
              }
            }
          },
          onDispose: () => {
            typingActivity.dispose();
            invalidateSubpagePrewarm(dokod);
          },
        });
        created = prewarmer;
        prewarmerRef.current = prewarmer;
        setPrewarmerReady((n) => n + 1);
      },
      () => undefined,
    );
    return () => {
      disposed = true;
      if (created && prewarmerRef.current === created) {
        prewarmerRef.current = null;
      }
      created?.dispose();
    };
  }, [accountScope, lease]);
  // Universal staggered idle surface prewarming: once the currently active
  // surface settles, gently prewarm remaining unmounted surfaces (prioritizing
  // `home` first whenever landing on a subpage). Strictly read-only, never
  // wakes sandboxes, never starts polling, and pauses/cancels when hidden.
  useEffect(() => {
    if (!lease || lease.parent !== accountScope || accountScope.lifetime.aborted) return;
    const prewarmer = prewarmerRef.current;
    if (!prewarmer) return;
    if (location.surface === "computers" || location.surface === "workspaces") {
      prewarmer.markActiveSurface(
        location.surface === "computers" ? "workspaces" : "computers",
      );
    }
    prewarmer.markActiveSurface(location.surface);

    let cancelled = false;
    let surfaceSettled = false;
    const cleanups: Array<() => void> = [];

    if (location.surface !== "home") {
      const releaseRouterHint = lease.scope.service.onRealtimeHint("dokod.router.state.changed", {
        apply: () => invalidateSubpagePrewarm(accountScope.dokod, "home"),
        reread: () => invalidateSubpagePrewarm(accountScope.dokod, "home"),
      });
      cleanups.push(releaseRouterHint);
    }

    const onVisibilityChange = () => {
      if (cancelled || accountScope.lifetime.aborted) return;
      if (document.visibilityState === "hidden") {
        prewarmer.cancelIdle();
      } else if (surfaceSettled) {
        prewarmer.scheduleIdlePrewarm();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
      cleanups.push(() => document.removeEventListener("visibilitychange", onVisibilityChange));
    }

    const surfaceReady = new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      const release = onCurrentSurfaceReady(finish);
      const fallbackTimer = setTimeout(finish, 4500);
      cleanups.push(release, () => clearTimeout(fallbackTimer));
    });

    void Promise.all([lease.started.catch(() => undefined), surfaceReady]).then(() => {
      if (cancelled || accountScope.lifetime.aborted) return;
      surfaceSettled = true;
      prewarmer.scheduleIdlePrewarm();
    });

    return () => {
      cancelled = true;
      prewarmer.cancelIdle();
      for (const cleanup of cleanups) cleanup();
      cleanups.length = 0;
    };
  }, [accountScope, lease, location.surface, prewarmerReady]);
  const prClickSeqRef = useRef(0);
  useEffect(() => {
    if (!lease || lease.parent !== accountScope || accountScope.lifetime.aborted) return;
    const computers = lease.scope.container.invokeFunction((accessor) => accessor.get(IComputers));
    if (computers.store.githubConnection.phase !== "idle") return;
    if (
      location.surface === "connectors" ||
      location.surface === "computers" ||
      location.surface === "workspaces"
    ) {
      void computers.loadGitHubConnection();
      return;
    }
    let cancelled = false;
    let cancelDeferred: (() => void) | null = null;
    const release = onCurrentSurfaceReady(() => {
      if (cancelled || accountScope.lifetime.aborted) return;
      cancelDeferred = scheduleDeferredWhenVisible(
        1200,
        () => {
          void computers.loadGitHubConnection();
        },
        {
          shouldRun: () =>
            !cancelled &&
            !accountScope.lifetime.aborted &&
            computers.store.githubConnection.phase === "idle",
        },
      );
    });
    return () => {
      cancelled = true;
      release();
      cancelDeferred?.();
    };
  }, [accountScope, lease, location.surface]);
  const openPullRequest = useCallback((
    repository: string,
    number: number,
    tab: PullRequestLinkTab,
    options?: OpenPullRequestOptions,
  ) => {
    if (!lease || accountScope.lifetime.aborted) return false;
    const clickSeq = ++prClickSeqRef.current;
    return lease.scope.container.invokeFunction(accessor => {
      const computers = accessor.get(IComputers);
      const companionSidebar = accessor.get(ICompanionSidebar);
      const pullRequestViewer = accessor.get(IPullRequestViewerService);
      return openPullRequestWithGitHubCheck({
        repository,
        number,
        tab,
        options,
        computers,
        isStale: () =>
          accountScope.lifetime.aborted ||
          prClickSeqRef.current !== clickSeq,
        openInDrawer: () => {
          companionSidebar.suspend(RIGHT_PANE_SUSPEND_PR_DRAWER);
          pullRequestViewer.open(repository, number, tab, options);
        },
        openExternal: (url) => {
          if (openDesktopBrowserPanel(companionSidebar, companionSidebar.store.scopeKey, url)) return;
          if (typeof window !== "undefined") {
            window.open(url, "_blank", "noopener,noreferrer");
          }
        },
      });
    });
  }, [accountScope, lease]);
  const openPreviewOrigin = useCallback(
    (
      target: PreviewOriginTarget,
      options?: {
        readonly title?: string;
        readonly locate?: QuoteOriginLocate;
      },
    ) => {
      if (!lease || accountScope.lifetime.aborted) return false;
      return lease.scope.container.invokeFunction((accessor) => {
        const companionSidebar = accessor.get(ICompanionSidebar);
        const webPreview = accessor.get(IWebPreview);
        const inbox = accessor.get(IAssistantInbox);
        const pullRequestViewer = accessor.get(IPullRequestViewerService);
        const driveViewer = accessor.get(IDriveItemViewer);
        if (inbox.store.selectedId) {
          inbox.select(null);
        }
        if (pullRequestViewer.store.active) {
          pullRequestViewer.close();
        }
        companionSidebar.clearSuspend(RIGHT_PANE_SUSPEND_INBOX_DETAIL);
        companionSidebar.clearSuspend(RIGHT_PANE_SUSPEND_PR_DRAWER);
        if (
          webPreview.openArtifactOrigin({
            kind: target.kind,
            id: target.id,
            name: options?.title,
            locate: options?.locate,
          })
        ) {
          return true;
        }
        if (target.kind === "drive-item") {
          driveViewer.openById(
            target.id,
            undefined,
            options?.locate?.text
              ? {
                  locateText: options.locate.text,
                  locateLocation: options.locate.location,
                }
              : undefined,
          );
          return true;
        }
        const peeked = lease.scope.service.previewAttachments.peekContent(target.id);
        driveViewer.openAttachment({
          attachmentId: target.id,
          name: peeked?.fileName || options?.title || t("agent.conversation.attachmentFallbackName"),
          mimeType: peeked?.mimeType || undefined,
          resolver: lease.scope.service.previewAttachments,
          ...(options?.locate?.text
            ? {
                locateText: options.locate.text,
                locateLocation: options.locate.location,
              }
            : {}),
        });
        return true;
      });
    },
    [accountScope, lease, t],
  );
  useEffect(() => {
    if (!lease || lease.parent !== accountScope) return;
    const webPreview = lease.scope.container.invokeFunction((accessor) => accessor.get(IWebPreview));
    const inbox = lease.scope.container.invokeFunction((accessor) => accessor.get(IAssistantInbox));
    const MAX_INBOX_NOTE_BODY_RUNES = 4000;
    const trimRunes = (value: string, maxRunes: number, ellipsis = false): string => {
      const chars = Array.from(value);
      if (chars.length <= maxRunes) return value;
      return ellipsis && maxRunes > 1
        ? `${chars.slice(0, maxRunes - 1).join("")}…`
        : chars.slice(0, maxRunes).join("");
    };
    const buildPreviewInboxNote = (input: PreviewSaveInboxExcerptInput): InboxNoteInput | null => {
      const body = input.text.trim();
      if (!body || Array.from(body).length > MAX_INBOX_NOTE_BODY_RUNES) return null;
      const assets: InboxAssetInput[] = [];
      if (input.artifact?.kind === "drive-item" && input.artifact.id) {
        assets.push({
          type: "drive_item",
          driveItemId: input.artifact.id,
          name: input.name || input.title,
        });
      } else if (input.resourceId) {
        assets.push({
          type: "resource",
          resourceId: input.resourceId,
          name: input.name || input.title,
        });
      } else {
        return null;
      }
      const firstLine = body
        .split(/\r?\n/u)
        .map((line) => line.replace(/\s+/gu, " ").trim())
        .find(Boolean);
      const fallbackTitle = input.title.trim() || input.name.trim() || t("assistant.inbox.ownerNote");
      const title = trimRunes(firstLine || fallbackTitle, 120, true);
      return {
        title,
        body,
        assets,
      };
    };
    const resolveScopeThread = (scopeKey: string) => {
      const sep = scopeKey.indexOf(":");
      const threadId = sep >= 0 ? scopeKey.slice(sep + 1) : "";
      return threadId ? lease.scope.service.peekLoadedThread(threadId) : undefined;
    };
    webPreview.bindSelectionHost({
      canQuoteIn: (scopeKey) => {
        if (scopeKey.startsWith("thread:")) {
          const thread = resolveScopeThread(scopeKey);
          return Boolean(
            thread && !thread.store.thread.readOnlyReason && threadAcceptsInput(thread.store.thread.status),
          );
        }
        if (scopeKey.startsWith("assistant:") || scopeKey === "surface:home") {
          if (scopeKey.startsWith("assistant:")) {
            const thread = resolveScopeThread(scopeKey);
            if (thread) {
              return !thread.store.thread.readOnlyReason && threadAcceptsInput(thread.store.thread.status);
            }
          }
          return (
            lease.assistant.current
              ?.invokeFunction((accessor) => accessor.get(IAssistantService))
              .canInsertMessageQuote() ?? false
          );
        }
        return false;
      },
      insertQuoteIn: (scopeKey, payload, options) => {
        if (scopeKey.startsWith("thread:")) {
          const thread = resolveScopeThread(scopeKey);
          return thread ? thread.insertMessageQuote(payload, options) : false;
        }
        if (scopeKey.startsWith("assistant:") || scopeKey === "surface:home") {
          if (scopeKey.startsWith("assistant:")) {
            const thread = resolveScopeThread(scopeKey);
            if (thread && !thread.store.thread.readOnlyReason && threadAcceptsInput(thread.store.thread.status)) {
              return thread.insertMessageQuote(payload, options);
            }
          }
          const assistant = lease.assistant.current?.invokeFunction((accessor) =>
            accessor.get(IAssistantService),
          );
          return assistant ? assistant.insertMessageQuote(payload, options) : false;
        }
        return false;
      },
      saveExcerptToInbox: (input) => {
        const note = buildPreviewInboxNote(input);
        if (!note) return false;
        playUiSound("tick", { volume: 0.65 });
        void inbox.createNote(note).then((saved) => {
          if (!saved) return;
          toast.success(t("agent.conversation.savedToInboxToast"), {
            action: {
              label: t("common.actions.view"),
              onClick: () => inbox.select(saved.id),
            },
          });
        });
        return true;
      },
    });
    return () => webPreview.bindSelectionHost(null);
  }, [accountScope, lease, t]);
  const openComputerStatus = useCallback((computerId: string, opener?: HTMLElement | null) => {
    if (lease?.scope.service.store.surface !== "home") return false;
    const sidebar = lease.scope.container.invokeFunction(accessor => accessor.get(ICompanionSidebar));
    const { scopeKey } = sidebar.store;
    return scopeKey !== null && sidebar.open(scopeKey, createComputerSidebarContent(computerId), { opener });
  }, [lease]);
  const pullRequestBridge = useMemo<MarkdownPullRequestBridge>(() => {
    const statuses = lease?.scope.container.invokeFunction(accessor => accessor.get(IAssistantPullRequestStatuses));
    return {
      openPullRequest,
      openPreviewOrigin,
      statusStore: statuses?.store,
      observePullRequest: statuses
        ? (repository, number) => statuses.observe(repository, number)
        : undefined,
    };
  }, [lease, openPreviewOrigin, openPullRequest]);
  /**
   * Intent-driven preloading for navigation targets:
   * - `hover` / `focus` / `pointerdown`: boosts static asset priority and runs
   *   the target surface's idempotent read-only chunk + list-data prewarm
   *   (never activates page DI scopes, never wakes sandboxes, never starts polling).
   */
  const preloadSurface = useCallback(
    (
      target: WorkbenchSurface,
      intent: NavigationPreloadIntent = "pointerdown",
    ): Promise<boolean> => {
      if (accountScope.lifetime.aborted || !lease || lease.parent !== accountScope) {
        return Promise.resolve(false);
      }
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return Promise.resolve(false);
      }
      const prewarmer = prewarmerRef.current;
      if (target === "computers" || target === "workspaces") {
        void preloadUnifiedAgentWorkspacePage().catch(() => undefined);
        const other: WorkbenchSurface = target === "computers" ? "workspaces" : "computers";
        if (!prewarmer) {
          void boostSurfaceStaticAssets(target).catch(() => undefined);
          void boostSurfaceStaticAssets(other).catch(() => undefined);
          void preloadSurfaceChunk(target).catch(() => undefined);
          void preloadSurfaceChunk(other).catch(() => undefined);
          return Promise.resolve(false);
        }
        const boost = Promise.all([
          boostSurfaceStaticAssets(target).catch(() => undefined),
          boostSurfaceStaticAssets(other).catch(() => undefined),
        ]);
        const warm = Promise.all([
          prewarmer.prewarmIntent(target, intent),
          prewarmer.prewarmIntent(other, intent),
        ]).then(([a, b]) => Boolean(a && b));
        return Promise.all([boost, warm]).then(([, warmed]) => warmed);
      }
      if (!prewarmer) {
        void boostSurfaceStaticAssets(target).catch(() => undefined);
        void preloadSurfaceChunk(target).catch(() => undefined);
        return Promise.resolve(false);
      }
      if (prewarmer.currentSurface === target || prewarmer.isMounted(target)) {
        return Promise.resolve(true);
      }
      if (target === "usage") {
        accountScope.container.invokeFunction(accessor => accessor.get(IAccountCredits)).preloadCenter("usage");
      }
      const boost = boostSurfaceStaticAssets(target).catch(() => undefined);
      const warm = prewarmer.prewarmIntent(target, intent);
      return Promise.all([boost, warm]).then(([, warmed]) => warmed);
    },
    [accountScope, lease],
  );
  const assistantRouterAgents = useAssistantRouterAgents(
    accountScope.container,
    lease && lease.parent === accountScope ? lease.assistant : null,
    location.surface === "computers" || location.surface === "workspaces",
  );
  const switchActiveModelToOfficial = useCallback(
    async (target: {
      readonly computerId: string;
      readonly agentKey: string;
    }): Promise<SwitchActiveModelToOfficialResult> => {
      if (!lease || lease.parent !== accountScope) {
        return { ok: false };
      }
      const { switchActiveModelToOfficial: switchRouterModelToOfficial } =
        await retryDynamicImport(() => import("./host/switchActiveModelToOfficial"));
      return switchRouterModelToOfficial({
        management: lease.scope.service.management,
        assistantScope: lease.assistant,
        target,
      });
    },
    [accountScope, lease],
  );
  const askWithPrompt = useCallback(
    (prompt: string, target?: "main", options?: { readonly dismissRightPane?: boolean }) => {
      if (!lease) return;
      const scope = lease.assistant.open();
      scope.invokeFunction((accessor) => accessor.get(IAssistantMatters)).exitMatter();
      scope.invokeFunction((accessor) => accessor.get(IAssistantService)).stagePrompt(prompt, target, options);
      lease.scope.service.navigate("home");
      onNavigate(lease.scope.service.location);
    },
    [lease, onNavigate],
  );
  if (!lease || lease.parent !== accountScope) return fallback;
  const askAssistant = (item: DriveItem) => {
    lease.scope.container
      .invokeFunction((accessor) => accessor.get(IDriveItemSummaryCatalog))
      .upsert(item);
    const prompt = driveItemAskAssistantPrompt(item);
    if (!prompt) return;
    const scope = lease.assistant.open();
    scope.invokeFunction((accessor) => accessor.get(IAssistantMatters)).exitMatter();
    scope.invokeFunction((accessor) => accessor.get(IAssistantService)).stagePrompt(prompt);
    lease.scope.service.navigate("home");
    onNavigate(lease.scope.service.location);
  };
  const addAnnotatedImage = (file: File): boolean => {
    const annotations = lease.scope.container.invokeFunction((accessor) =>
      accessor.get(IWebsiteAnnotations),
    );
    const workbenchState = lease.scope.service.store;
    if (
      workbenchState.taskDrawerThreadId &&
      annotations.attachFiles(workbenchState.taskDrawerThreadId, [file])
    ) {
      return true;
    }
    const scope = lease.assistant.open();
    if (workbenchState.surface !== "home") {
      scope.invokeFunction((accessor) => accessor.get(IAssistantMatters)).exitMatter();
    }
    const assistant = scope.invokeFunction((accessor) => accessor.get(IAssistantService));
    const activeThread = assistant.thread;
    if (
      activeThread &&
      annotations.attachFiles(activeThread.store.thread.id, [file])
    ) {
      if (workbenchState.surface !== "home") {
        lease.scope.service.navigate("home");
        onNavigate(lease.scope.service.location);
      }
      return true;
    }
    if (!activeThread) {
      assistant.draft.addFiles([file]);
      if (workbenchState.surface !== "home") {
        lease.scope.service.navigate("home");
        onNavigate(lease.scope.service.location);
      }
      return true;
    }
    return false;
  };
  const handoffInboxItem: ComponentProps<typeof InboxItemDetailDrawer>["onHandoff"] = (item, title, promptTemplate, options) => {
    const mention = inboxItemMentionMarkdown(item.id, item.originKind === "guest" ? t("assistant.inbox.guestNote") : title);
    if (!mention) return;
    const scope = lease.assistant.open();
    scope.invokeFunction((accessor) => accessor.get(IAssistantMatters)).exitMatter();
    const assistant = scope.invokeFunction((accessor) => accessor.get(IAssistantService));
    if (promptTemplate) assistant.stagePrompt(promptTemplate(mention), undefined, options);
    else if (item.originKind === "guest") assistant.stagePrompt(t("assistant.inbox.guestPrompt", { mention }), undefined, options);
    else assistant.stageMention(mention, options);
    lease.scope.service.navigate("home");
    onNavigate(lease.scope.service.location);
  };
  const handoffPullRequest: ComponentProps<typeof InboxItemDetailDrawer>["onPullRequestHandoff"] = (url, prompt, options) =>
    askWithPrompt(prompt ?? url, undefined, options);
  const pullRequestQuoteTarget: ComponentProps<typeof InboxItemDetailDrawer>["pullRequestQuoteTarget"] = {
    // Selecting text never opens the assistant; before it is open there is nothing to refuse the quote.
    canInsert: () =>
      lease.assistant.current?.invokeFunction((accessor) => accessor.get(IAssistantService)).canInsertMessageQuote() ?? true,
    insert: (payload, options) => {
      const scope = lease.assistant.open();
      if (lease.scope.service.store.surface !== "home") {
        scope.invokeFunction((accessor) => accessor.get(IAssistantMatters)).exitMatter();
      }
      const assistant = scope.invokeFunction((accessor) => accessor.get(IAssistantService));
      const inserted = assistant.insertMessageQuote(payload, options);
      if (inserted && lease.scope.service.store.surface !== "home") {
        lease.scope.service.navigate("home");
        onNavigate(lease.scope.service.location);
      }
      return inserted;
    },
  };
  return (
    <InstantiationContext instantiationService={lease.scope.container}>
      <WorkbenchShellProvider>
      <ComposerAskAssistantContext value={askWithPrompt}>
      <CreateWorkspaceDialogProvider controller={createWorkspaceController}>
      <AssistantRoutingPreferenceDialogProvider
        onOpenPreferences={openDispatchPreferences}
        onPreloadPreferences={preloadAssistantSettings}
        onOpenPrimaryRouter={openPrimaryRouter}
        onPreloadPrimaryRouter={preloadPrimaryRouter}
        onSwitchActiveModelToOfficial={switchActiveModelToOfficial}
      >
      <WorkbenchHostedConnectorsBridge assistant={lease.assistant} onNavigate={onNavigate}>
      <MarkdownPullRequestContext.Provider value={pullRequestBridge}>
      <WorkspaceNames>
      <OpenComputerStatusContext value={openComputerStatus}>
      <WorkbenchLocationSync
        service={lease.scope.service}
        started={lease.started}
        location={location}
        onNavigate={onNavigate}
      />
      <AgentWorkbench
        renderAccountMenu={(detail) => (
          <InstantiationContext instantiationService={lease.assistant.open()}>
            {renderAccountMenu(
              detail,
              <DeveloperSettings />,
              {
                surface: location.surface,
                onNavigate: (target) => {
                  lease.scope.service.navigate(target);
                  onNavigate(lease.scope.service.location);
                },
                onPreloadSurface: preloadSurface,
                onOpenAssistantSettings: () => openAssistantSettings("general"),
                onPreloadAssistantSettings: () => {
                  preloadAssistantSettings();
                  lease.assistant.current?.invokeFunction(accessor => {
                    const inbox = accessor.get(IAssistantInboxSettings);
                    if (!inbox.store.saved) void inbox.load().catch(() => undefined);
                  });
                },
              },
              <AssistantTimeZoneSettings />,
            )}
          </InstantiationContext>
        )}
        renderHomeHeaderCenter={() => (
          <InstantiationContext instantiationService={lease.assistant.open()}>
            <SurfaceErrorBoundary>
              <Suspense fallback={null}>
                <AssistantTopbarRouterConversations />
              </Suspense>
            </SurfaceErrorBoundary>
          </InstantiationContext>
        )}
        home={
          <AssistantHome
            pageVisibility={pageVisibility}
            accountScope={accountScope}
            assistant={lease.assistant}
            location={location}
            initialMatterId={initialMatterId}
            onConsumedInitialMatter={onConsumedInitialMatter}
            onOpenRouterThread={lease.openRouterThread}
            onOpenSettings={openAssistantSettings}
            onPreloadSettings={preloadAssistantSettings}
          />
        }
        renderUsage={renderUsage}
        renderAssets={renderAssets ? () => renderAssets({ askAssistant, addAnnotatedImage }) : undefined}
        renderAutomations={renderAutomations ? () => (
          <InstantiationContext instantiationService={lease.assistant.open()}>{renderAutomations({ onOpenAssistantSettings: () => openAssistantSettings("general") })}</InstantiationContext>
        ) : undefined}
        renderChannels={() => (
          <AssistantChannelsSurface
            assistant={lease.assistant}
          />
        )}
        onAskAssistant={askWithPrompt}
        renderConnectors={() => (
          <AccountConnectorsSurface
            assistant={lease.assistant}
            onAskAssistant={askWithPrompt}
          />
        )}
        onNavigate={() => onNavigate(lease.scope.service.location)}
        onPreloadSurface={preloadSurface}
        onOpenAssistantSettings={() => openAssistantSettings("general")}
        assistantRouterAgents={assistantRouterAgents}
        onOpenSearch={() => lease.palette.invokeFunction(accessor => accessor.get(ICommandPalette)).open()}
        settingsTrigger={<RailSettingsButton accountScope={accountScope} />}
        searchBar={
          <InstantiationContext instantiationService={lease.palette}>
            <TopbarSearchDock />
          </InstantiationContext>
        }
      />
      <WorkbenchConnectorGuidance assistant={lease.assistant} initial={connectorGuidance} onDismiss={onDismissConnector} />
      <DriveItemViewerDialog
        onAskAssistant={askAssistant}
        onAddAnnotatedImage={addAnnotatedImage}
        onOpenFolder={onOpenDriveFolder}
      />
      <CreateWorkspaceDialogGate
        modalState={modalStore.createWorkspace}
        onOpenChange={handleCreateWorkspaceOpenChange}
      />
      <KeepComputersDialogMount />
      <VoiceLanguagePickerHost modalState={modalStore.voiceLanguage} />
      <WorkbenchProactiveHintHostGate
        accountId={accountScope.account.id}
        modalStore={modalStore}
        onConnectLocal={() => openCreateWorkspace("local")}
        onPreloadConnectLocal={createWorkspaceController.preload}
        onOpenChannels={() => {
          lease.scope.service.navigate("channels");
          onNavigate(lease.scope.service.location);
        }}
      />
      <InboxItemDetailDrawer
        onHandoff={handoffInboxItem}
        onPullRequestHandoff={handoffPullRequest}
        onOpenRouterThread={lease.openRouterThread}
        pullRequestQuoteTarget={pullRequestQuoteTarget}
      />
      <LocalGitDiffDrawer onNavigateLocation={onNavigate} />
      <WorkbenchTaskDetailDrawers
        getAssistantScope={() => lease.assistant.open()}
        onNavigateLocation={onNavigate}
      />
      <AssistantSettingsDialogHost
        assistant={lease.assistant}
        modalState={modalStore.assistantSettings}
        onSectionChange={handleAssistantSettingsSectionChange}
        onOpenChange={handleAssistantSettingsOpenChange}
        onOpenGeneralSettings={handleOpenGeneralSettings}
      />
      <PrimaryRouterDialogHost
        assistant={lease.assistant}
        modalState={modalStore.primaryRouter}
        onOpenChange={handlePrimaryRouterOpenChange}
        onPrimarySaved={(saved) => {
          void lease.scope.service.management.refresh({ silent: true });
          primaryRouterSavedRef.current?.(saved);
        }}
      />
      </OpenComputerStatusContext>
      {/* Search covers the chat, so a computer link in its preview goes to the Computers page. */}
      <InstantiationContext instantiationService={lease.palette}>
        <TopbarSearchModalHost
          getAssistantScope={getPaletteAssistantScope}
          subscribeAssistantScope={subscribePaletteAssistantScope}
        />
      </InstantiationContext>
      </WorkspaceNames>
      </MarkdownPullRequestContext.Provider>
      </WorkbenchHostedConnectorsBridge>
      </AssistantRoutingPreferenceDialogProvider>
      </CreateWorkspaceDialogProvider>
      </ComposerAskAssistantContext>
      </WorkbenchShellProvider>
    </InstantiationContext>
  );
}

function VoiceLanguagePickerHost({ modalState }: { modalState: { open: boolean } }) {
  const { open } = useSnapshot(modalState);
  return <VoiceInputPickerGate open={open} onOpenChange={next => { modalState.open = next; }} />;
}

const githubStarPrompt = preloadableLazy(() =>
  import("./host/GitHubStarPromptHost").then(({ GitHubStarPromptHost }) => ({ default: GitHubStarPromptHost })),
);

function WorkbenchProactiveHintHostGate({
  accountId,
  modalStore,
  onConnectLocal,
  onPreloadConnectLocal,
  onOpenChannels,
}: {
  accountId: string;
  modalStore: {
    assistantSettings: AssistantSettingsModalState;
    primaryRouter: PrimaryRouterModalState;
    createWorkspace: CreateWorkspaceDialogModalState;
    voiceLanguage: { open: boolean };
  };
  onConnectLocal: () => void;
  onPreloadConnectLocal: () => void;
  onOpenChannels: () => void;
}) {
  const modal = useSnapshot(modalStore);
  const externalModalOpen =
    modal.assistantSettings.open ||
    modal.primaryRouter.open ||
    modal.createWorkspace.open ||
    modal.voiceLanguage.open;
  const previewStar = useSyncExternalStore(subscribeGitHubStarPreview, isGitHubStarPreviewVisible);
  return (
    <>
      <WorkbenchProactiveHintHost
        accountId={accountId}
        externalModalOpen={externalModalOpen}
        onConnectLocal={onConnectLocal}
        onPreloadConnectLocal={onPreloadConnectLocal}
        onOpenChannels={onOpenChannels}
      />
      {(previewStar || resolveGitHubStarRepoUrl()) && (
        <RecoverableSilentHintBoundary resetKey={accountId} onError={allowReloadAfter}>
          <Suspense fallback={null}>
            <githubStarPrompt.Component accountId={accountId} externalModalOpen={externalModalOpen} />
          </Suspense>
        </RecoverableSilentHintBoundary>
      )}
    </>
  );
}

function WorkbenchHostedConnectorsBridge({
  assistant,
  onNavigate,
  children,
}: {
  assistant: AssistantScope;
  onNavigate?: (location: WorkbenchLocation) => void;
  children: ReactNode;
}) {
  const scope = useSyncExternalStore(
    useCallback((listener: () => void) => assistant.subscribe(listener), [assistant]),
    () => assistant.current,
    () => assistant.current,
  );
  const service = useMemo(
    () => scope?.invokeFunction((accessor) => accessor.get(IAssistantService)) ?? null,
    [scope],
  );
  const ensureService = useCallback(
    () => assistant.open().invokeFunction((accessor) => accessor.get(IAssistantService)),
    [assistant],
  );
  const getAssistantScope = useCallback(() => assistant.open(), [assistant]);
  const [needsYouTasks, setNeedsYouTasks] = useState(NO_NEEDS_YOU_TASKS);
  return (
    <NeedsYouTasksContext.Provider value={needsYouTasks}>
    {scope ? (
      <InstantiationContext instantiationService={scope}>
        <Suspense fallback={null}>
          <NeedsYouTasksDriver onChange={setNeedsYouTasks} />
        </Suspense>
      </InstantiationContext>
    ) : null}
    <AssistantHostedConnectorsProvider service={service} onEnsureService={ensureService}>
      <ThreadMentionPeekProvider
        assistantService={service ?? undefined}
        getInstantiationService={getAssistantScope}
        onNavigateLocation={onNavigate}
      >
        {children}
      </ThreadMentionPeekProvider>
    </AssistantHostedConnectorsProvider>
    </NeedsYouTasksContext.Provider>
  );
}

function WorkbenchConnectorGuidance({ assistant, initial, onDismiss }: {
  assistant: AssistantScope;
  initial: ConnectorReference | null;
  onDismiss(): void;
}) {
  const service = useService(IConnectorGuidance);
  const { reference } = useSnapshot(service.store);
  const { surface } = useSnapshot(useService(IAgentWorkbench).store);
  const needsAssistant =
    surface === "home" || surface === "connectors" || reference !== null;
  const [scope, setScope] = useState<IInstantiationService | null>(null);
  useEffect(() => { if (needsAssistant) setScope(assistant.open()); }, [assistant, needsAssistant]);
  return <>
    {scope ? (
      <InstantiationContext instantiationService={scope}>
        <AssistantFeishuIntegrationsProvider
          eagerRead={surface !== "home" || reference !== null || initial !== null}
          onOpen={async () => {
            service.close();
            onDismiss();
            return true;
          }}
        >
          {(feishuIntegrations) => (
            <ConnectorGuidanceDialog
              initial={initial}
              onDismiss={onDismiss}
              feishuIntegrations={feishuIntegrations}
            />
          )}
        </AssistantFeishuIntegrationsProvider>
        <AssistantFeishuDialogs />
      </InstantiationContext>
    ) : (
      <ConnectorGuidanceDialog initial={initial} onDismiss={onDismiss} />
    )}
  </>;
}

/** Host-owned URL synchronization; all selection and restoration remain with AccountService. */
/** Lets the cards in a conversation name the Workspace that a page comes from. */
function WorkspaceNames({ children }: { children: ReactNode }) {
  const { computers } = useSnapshot(useService(IComputerDirectory).store).directory;
  const nameOf = useCallback(
    (computerId: string) => {
      const computer = computers.find((other) => other.computerId === computerId);
      return computer && computerTitle(computer, computers);
    },
    [computers],
  );
  return <WorkspaceNameContext.Provider value={nameOf}>{children}</WorkspaceNameContext.Provider>;
}

function WorkbenchLocationSync({
  service,
  started,
  location,
  onNavigate,
}: {
  service: AgentWorkbenchService;
  started: Promise<void>;
  location: WorkbenchLocation;
  onNavigate(location: WorkbenchLocation): void;
}) {
  const { search: routerSearch } = useLocation();
  const hasPendingAction = useMemo(
    () => new URLSearchParams(routerSearch).has("action"),
    [routerSearch],
  );
  const state = useSnapshot(service.store);
  const computers = useService(IComputers), workspaces = useService(IWorkspaceCatalog);
  const computerState = useSnapshot(computers.store), workspaceState = useSnapshot(workspaces.store);
  const managementState = useSnapshot(service.management.store);
  const currentLocation = () =>
    resolveSyncedWorkbenchLocation({
      current: service.location,
      focusedAgentKey: service.management.store.focusedAgentKey,
      computerId: computers.store.view.computerId,
      workspaceComputerId: workspaces.store.view.computerId,
      workspaceTab: workspaces.store.view.tab,
    });
  const key = workbenchPath(location);
  const sync = useMemo(() => ({ locationKey: "", stateKey: "", applying: true }), [service]);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    sync.applying = true;
    sync.locationKey = key;
    if (location.surface === "workspaces") {
      service.management.focus(undefined);
    } else if (location.surface === "computers") {
      workspaces.select("");
    }
    void started.then(async () => {
      if (!active) return;
      await service.restoreLocation(location);
      if (!active) return;
      if (location.surface === "computers") {
        workspaces.select("");
        if (location.computerId) {
          computers.select(location.computerId);
          if (location.agentKey && location.tab !== "status") {
            const agent = service.management.agents(location.computerId).find(item => item.ref.agentKey === location.agentKey);
            service.management.focus(agent ? { computerId: location.computerId, agentKey: agent.ref.agentKey } : undefined);
          } else {
            service.management.focus(undefined);
          }
        } else {
          service.management.focus(undefined);
        }
      }
      if (location.surface === "workspaces") {
        service.management.focus(undefined);
        if (location.computerId) {
          workspaces.select(location.computerId);
          const workspace = service.computers.find(location.computerId);
          if (location.tab && workspaces.store.view.tab !== location.tab) {
            workspaces.showTab(location.tab);
          } else if (!location.tab && workspaces.store.view.tab !== "tasks" && !isLocalComputer(workspace?.kind ?? "")) {
            workspaces.showTab("tasks");
          }
        } else {
          workspaces.select("");
        }
      }
    }).finally(() => {
      if (!active) return;
      sync.stateKey = workbenchPath(currentLocation());
      sync.applying = false;
      setRevision(value => value + 1);
    });
    return () => { active = false; };
  }, [service, started, key, sync]);
  useEffect(() => {
    if (hasPendingAction) return;
    const nextLocation = currentLocation();
    const next = workbenchPath(nextLocation);
    if (sync.applying || sync.locationKey !== key || sync.stateKey === next) return;
    sync.stateKey = next;
    onNavigate(nextLocation);
  }, [hasPendingAction, state.surface, state.automationId, state.extensionsTab, managementState.focusedAgentKey, computerState.view.computerId, workspaceState.view.computerId, workspaceState.view.tab, revision, key, sync, service, onNavigate]);
  return (
    <FirstInstallLoginNavigation
      surface={location.surface}
      target={computerState.firstInstallLogin}
      resumeHome={computerState.firstInstallResumeHome}
      onNavigate={onNavigate}
    />
  );
}

function AssistantHome({
  pageVisibility,
  accountScope,
  assistant,
  location,
  initialMatterId,
  onConsumedInitialMatter,
  onOpenRouterThread,
  onOpenSettings,
  onPreloadSettings,
}: {
  accountScope: AccountScope;
  assistant: AssistantScope;
  location: WorkbenchLocation;
  pageVisibility: React.Ref<AssistantPageVisibility>;
  initialMatterId?: string;
  onConsumedInitialMatter?(): void;
  onOpenRouterThread: OpenRouterThread;
  onOpenSettings(section?: AssistantSettingsSection): void;
  onPreloadSettings(): void;
}) {
  const [lease, setLease] = useState<{ assistant: AssistantScope; container: IInstantiationService } | null>(() =>
    !accountScope.lifetime.aborted && assistant.current
      ? { assistant, container: assistant.current }
      : null,
  );
  useEffect(() => {
    if (!accountScope.lifetime.aborted) {
      setLease((prev) =>
        prev?.assistant === assistant ? prev : { assistant, container: assistant.open() },
      );
    }
  }, [accountScope, assistant]);
  if (accountScope.lifetime.aborted || lease?.assistant !== assistant) return location.surface === "home" ? <AssistantPageSkeleton /> : null;
  return (
    <InstantiationContext instantiationService={lease.container}>
      <Suspense fallback={location.surface === "home" ? <AssistantPageSkeleton /> : null}>
        <AssistantPage
          visibilityRef={pageVisibility}
          initialMatterId={initialMatterId}
          onConsumedInitialMatter={onConsumedInitialMatter}
          onOpenRouterThread={onOpenRouterThread}
          onOpenSettings={onOpenSettings}
          onPreloadSettings={onPreloadSettings}
        />
      </Suspense>
    </InstantiationContext>
  );
}

function readAssistantRouterAgents(
  accountContainer: IInstantiationService,
  assistantContainer: IInstantiationService | null,
  active: boolean,
): AssistantRouterAgents | null {
  const routerProfile = accountContainer.invokeFunction((accessor) =>
    accessor.get(IAssistantRouterProfile),
  );
  const base = assistantRouterAgentsFromProfile(routerProfile.store.profile);
  const service = assistantContainer?.invokeFunction((accessor) => accessor.get(IAssistantService));
  const agent = service?.store.agent;
  const main = agent?.routers.find(router => router.routerConversationId === agent.mainRouterConversationId);
  const currentMain = main?.computerId && main.agentKey
    ? { computerId: main.computerId, agentKey: main.agentKey }
    : null;
  if (base) return { ...base, currentMain };
  const draftSel = service?.draft.store.selection;
  const draft =
    draftSel?.computerId && draftSel.agentKey
      ? {
          computerId: draftSel.computerId,
          agentKey: draftSel.agentKey,
          modelSourceId: draftSel.modelSourceId,
        }
      : null;
  const profileLoading =
    active &&
    !routerProfile.store.error &&
    (routerProfile.store.phase === "idle" || routerProfile.store.phase === "loading");
  if (profileLoading) {
    return {
      primary: null,
      backup: null,
      currentMain,
      ...(draft ? { draft } : {}),
      loading: true,
    };
  }
  return draft || currentMain ? { primary: null, backup: null, draft, currentMain } : null;
}

function useAssistantRouterAgents(
  accountContainer: IInstantiationService,
  assistant: AssistantScope | null,
  active: boolean,
): AssistantRouterAgents | null {
  const [, setTick] = useState(0);
  const stableRef = useRef<AssistantRouterAgents | null>(null);

  useEffect(() => {
    const routerProfile = accountContainer.invokeFunction((accessor) =>
      accessor.get(IAssistantRouterProfile),
    );
    const assistantContainer = assistant ? (active ? assistant.open() : assistant.current) : null;
    const assistantService = assistantContainer?.invokeFunction((accessor) =>
      accessor.get(IAssistantService),
    );
    const notify = () => setTick((value) => value + 1);
    if (active && routerProfile.store.phase === "idle" && !routerProfile.store.profile) {
      // Non-silent when the Computers surface is active so an in-flight silent
      // prewarm upgrades cleanly without a duplicate request and a transient
      // failure settles to `error` instead of holding the skeleton open.
      void routerProfile.refresh();
    }
    notify();
    const unsubAgent = active && assistantService
      ? subscribeStoreFields(assistantService.store, ["agent"], notify)
      : undefined;
    const stopMain = active ? assistantService?.observeMainRouter() : undefined;
    const unsubProfile = subscribe(routerProfile.store, notify);
    const unsubDraft = assistantService
      ? subscribe(assistantService.draft.store as object, notify)
      : undefined;
    return () => {
      stopMain?.();
      unsubAgent?.();
      unsubProfile();
      unsubDraft?.();
    };
  }, [accountContainer, assistant, active]);

  const next = readAssistantRouterAgents(accountContainer, assistant?.current ?? null, active);
  const prev = stableRef.current;
  if (
    prev === next ||
    (prev &&
      next &&
      Boolean(prev.loading) === Boolean(next.loading) &&
      (prev.currentMain === next.currentMain || sameAgentRef(prev.currentMain, next.currentMain)) &&
      sameAgentRef(prev.primary, next.primary) &&
      sameAgentRef(prev.backup, next.backup) &&
      prev.primaryModelSourceId === next.primaryModelSourceId &&
      sameAgentRef(prev.draft, next.draft) &&
      prev.draft?.modelSourceId === next.draft?.modelSourceId)
  ) {
    return prev;
  }
  stableRef.current = next;
  return next;
}

function useAssistantScopeContainer(assistant: AssistantScope, mounted = true): IInstantiationService | null {
  const [lease, setLease] = useState<{ assistant: AssistantScope; container: IInstantiationService } | null>(() =>
    mounted && assistant.current ? { assistant, container: assistant.current } : null,
  );
  useEffect(() => {
    if (!mounted) return;
    setLease((prev) =>
      prev?.assistant === assistant ? prev : { assistant, container: assistant.open() },
    );
  }, [assistant, mounted]);
  if (!mounted) return null;
  return lease?.assistant === assistant ? lease.container : assistant.current;
}

function AssistantSettingsDialogHost({
  assistant,
  modalState,
  onSectionChange,
  onOpenChange,
  onOpenGeneralSettings,
}: {
  assistant: AssistantScope;
  modalState: AssistantSettingsModalState;
  onSectionChange(section: AssistantSettingsSection): void;
  onOpenChange(open: boolean): void;
  onOpenGeneralSettings?(): void;
}) {
  const modal = useSnapshot(modalState);
  const clearMemoryPath = useCallback(() => { modalState.memoryPath = ""; }, [modalState]);
  const container = useAssistantScopeContainer(assistant, modal.mounted);
  if (!container) return null;
  return (
    <InstantiationContext instantiationService={container}>
      <OverlayErrorBoundary open={modal.open} onDismiss={() => onOpenChange(false)}>
        <Suspense fallback={null}>
          <AssistantSettingsDialog
            open={modal.open}
            section={modal.section}
            initialMemoryPath={modal.memoryPath || undefined}
            onConsumedInitialMemoryPath={clearMemoryPath}
            onSectionChange={onSectionChange}
            onOpenChange={onOpenChange}
            onOpenGeneralSettings={onOpenGeneralSettings}
          />
        </Suspense>
      </OverlayErrorBoundary>
    </InstantiationContext>
  );
}

function AssistantChannelsSurface({
  assistant,
}: {
  assistant: AssistantScope;
}) {
  const { t } = useDokodI18n();
  const container = useAssistantScopeContainer(assistant);
  if (!container) return null;
  return (
    <InstantiationContext instantiationService={container}>
      <Suspense fallback={<PanelLoadingSkeleton label={t("assistant.settings.loading")} className="p-6" rows={5} />}>
        <AssistantChannelsPage />
      </Suspense>
    </InstantiationContext>
  );
}

function PrimaryRouterDialogHost({
  assistant,
  modalState,
  onOpenChange,
  onPrimarySaved,
}: {
  assistant: AssistantScope;
  modalState: PrimaryRouterModalState;
  onOpenChange(open: boolean): void;
  onPrimarySaved?(saved: PrimaryRouterTarget): void;
}) {
  const modal = useSnapshot(modalState);
  const container = useAssistantScopeContainer(assistant, modal.mounted);
  if (!container) return null;
  return (
    <InstantiationContext instantiationService={container}>
      <OverlayErrorBoundary open={modal.open} onDismiss={() => onOpenChange(false)}>
        <Suspense fallback={null}>
          <PrimaryRouterDialog
            open={modal.open}
            onOpenChange={onOpenChange}
            onPrimarySaved={onPrimarySaved}
            openModelPickerToken={modal.openModelPickerToken}
            requestedModelPickerTab={modal.requestedModelPickerTab}
            switchTo={modal.switchTo}
          />
        </Suspense>
      </OverlayErrorBoundary>
    </InstantiationContext>
  );
}

function AccountConnectorsSurface({
  assistant,
  onAskAssistant,
}: {
  assistant: AssistantScope;
  onAskAssistant?: (prompt: string, target?: "main") => void;
}) {
  const { t } = useDokodI18n();
  const container = useAssistantScopeContainer(assistant);
  if (!container) return null;
  return (
    <InstantiationContext instantiationService={container}>
      <AssistantFeishuIntegrationsProvider onOpen={async () => true}>
        {(feishuIntegrations) => (
          <Suspense fallback={<PanelLoadingSkeleton label={t("common.loading.extensions")} className="p-6" rows={5} />}>
            <ConnectorsPage
              feishuIntegrations={feishuIntegrations}
              onAskAssistant={onAskAssistant}
            />
          </Suspense>
        )}
      </AssistantFeishuIntegrationsProvider>
    </InstantiationContext>
  );
}
