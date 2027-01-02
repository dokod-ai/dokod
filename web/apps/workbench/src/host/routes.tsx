import { legacyWorkbenchPrefix, stripWorkbenchPrefix, workbenchBase } from "../shared/workbenchBase";
import { ShortcutProvider } from "../shared/useShortcuts";
import { connectorReference, IComputers } from "../modules/computers/contract";
import { IInstantiationService, InstantiationContext, useService } from "@dokod/infra/di";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IAutomations, IAutomationSummaryCatalog } from "../modules/automations/contract";
import { AutomationsLoading, AutomationsPage } from "../modules/automations/presentation";
import {
  Navigate,
  Outlet,
  useOutletContext,
  useLocation,
  useNavigate,
  type RouteObject,
} from "react-router";
import { useSnapshot } from "valtio";
import { DokodApplication, type AccountScope } from "../app/runtime";
import { RetainedScope, RetainedScopeBoundary } from "./scope";
import { PanelLoadingSkeleton } from "../shared/LoadingSkeleton";
import { preloadableLazy, retryDynamicImport } from "../shared/preloadableLazy";
import { requestCardAttachmentId } from "../shared/chat/requestCardAttachmentId";
import { FallbackErrorBoundary, SurfaceErrorBoundary, SurfaceLoadErrorPanel } from "../shared/SurfaceErrorBoundary";
import { useDelayedLoading } from "../shared/useDelayedLoading";
import { signalTelemetry } from "../shared/telemetry/signals";
import { usePaneVisibility } from "../shared/useVisibleSnapshot";
import { RouteErrorPage } from "../shared/AppErrorPage";
import { invalidateSubpagePrewarm } from "../shared/bootPrefetch";
import { downloadFileFromUrl } from "../shared/fileDownload";
import { IAssistantService } from "../modules/assistant/contract";
import { requestLocateAssistantConversation } from "../modules/assistant/presentation/locateAssistantConversationIntent";
import { AssistantPageSkeleton } from "../modules/assistant/presentation/AssistantPageSkeleton";
const LazySignedOutWorkbenchHome = preloadableLazy(() =>
  import("./SignedOutWorkbenchHome").then(({ SignedOutWorkbenchHome }) => ({
    default: SignedOutWorkbenchHome,
  })),
  "signedOut",
).Component;
import { AccountMenu } from "./AccountMenu";
import { WorkbenchNavigationSession } from "../modules/agent/presentation/WorkbenchNavigationSession";
import { AccountPageShell } from "./AccountPageShell";
import { DesktopUpgradeBoundary } from "./DesktopUpgradeBoundary";
import { finishBootLoader, finishBootLoaderWhenReady } from "./bootLoader";
import { resolveWorkbenchRouteDocumentTitle, useRouteDocumentTitle } from "./documentTitle";
import {
  readPaymentReturn,
  readWorkbenchLocation,
  resolveBootTarget,
  signedOutEntry,
  taskTranscriptTarget,
  workbenchPath,
} from "./workbench-location";
import { USAGE_BILLS_PATH } from "../shared/usageBills";
import { IAccountCredits } from "../modules/account-credits/contract";
import { ISettings } from "../modules/settings/contract";
import { preloadUnifiedAgentWorkspacePage } from "../modules/agent/presentation/unifiedAgentWorkspaceLazy";
import {
  getPreloadedAutomationsComposition,
  getPreloadedDriveComposition,
  LazyWorkbench,
  loadAutomationsComposition,
  loadDriveComposition,
  preloadSurfaceChunk,
  preloadWorkbench,
} from "./surfacePreload";
import { IAgentWorkbench, type WorkbenchLocation } from "../modules/agent/contract";
import { IDriveItemSummaryCatalog, IDriveItemViewer, IDriveSaves, IDrivePreviewSourceCache, IDriveService, IDriveUploads, type DriveItem } from "../modules/drive/contract";
import { UsagePage } from "../modules/account-credits/presentation";
import { DrivePage, DriveUploads } from "../modules/drive/presentation";
import { isDesktopShell } from "../shared/desktopShell";
import { ensureI18nNamespaces, useDokodI18n } from "../i18n";
import { htmlPreviewPageTarget } from "../shared/htmlPreviewPage";
const UiShowcaseRoute = import.meta.env.DEV
  ? lazy(() =>
      import("../dev/UiShowcasePage").then(({ UiShowcasePage }) => ({ default: UiShowcasePage })),
    )
  : null;
const FixedWorkspacePreviewRoute = import.meta.env.DEV
  ? lazy(() =>
      import("../dev/FixedWorkspacePreviewPage").then(({ FixedWorkspacePreviewPage }) => ({
        default: FixedWorkspacePreviewPage,
      })),
    )
  : null;

const LazyAuthPopupPage = preloadableLazy(() =>
  import("./sign-in/AuthPopupPages").then(({ AuthPopupPage }) => ({ default: AuthPopupPage })),
).Component;

// The page loads before its loader takes the one-time code out of the address, so reloading after a failed load still has it.
const loadAuthCallbackRoutes = () => retryDynamicImport(() => import("./AuthCallbackRoutes"));

/** The same validated Account owns every capability route. */
function AccountBoundary({ application }: { application: DokodApplication }) {
  const { phase } = useSnapshot(application.store);
  useEffect(() => signalTelemetry("react_mount_ms"), []);
  return (
    <WorkbenchNavigationSession phase={phase}>
      <AccountContent application={application} phase={phase} />
    </WorkbenchNavigationSession>
  );
}

const TaskTranscriptRoute = lazy(() => import("./TaskTranscriptRoute"));
const HtmlPreviewRoute = lazy(async () => {
  const [module] = await Promise.all([import("./HtmlPreviewRoute"), ensureI18nNamespaces(["workspaces"])]);
  return module;
});

function AccountContent({ application, phase }: {
  application: DokodApplication;
  phase: DokodApplication["store"]["phase"];
}) {
  const location = useLocation();
  const scope = application.accountScope;
  useEffect(() => {
    if (phase === "loading") return;
    if (phase !== "ready" || !scope) {
      finishBootLoader({ immediate: true });
      return;
    }
    return finishBootLoaderWhenReady();
  }, [phase, scope]);
  const target = taskTranscriptTarget(location.pathname, location.search);
  if (target !== null) {
    return <Suspense fallback={null}>
      <TaskTranscriptRoute application={application} threadId={target} />
    </Suspense>;
  }
  const htmlTarget = htmlPreviewPageTarget(location.pathname, location.search);
  if (htmlTarget !== null) {
    return <Suspense fallback={null}>
      <HtmlPreviewRoute application={application} target={htmlTarget} />
    </Suspense>;
  }
  if (phase === "ready" && scope) {
    return (
      <InstantiationContext instantiationService={scope.container}>
        <Outlet context={scope} />
      </InstantiationContext>
    );
  }
  if (phase === "loading") return <WorkbenchLoading application={application} />;
  const entry = signedOutEntry(location.pathname, location.search, isDesktopShell());
  if (entry === "redirect") return <Navigate to={workbenchBase} replace />;
  return (
    <Suspense
      fallback={
        <AccountPageShell application={application} surface="home">
          <AssistantPageSkeleton />
        </AccountPageShell>
      }
    >
      <LazySignedOutWorkbenchHome
        promptSignIn={phase === "signed-out" && entry === "sign-in"}
        application={application}
        Shell={AccountPageShell}
        Fallback={AssistantPageSkeleton}
      />
    </Suspense>
  );
}

function PageLoadingShell({ label }: { label: string }) {
  return (
    <div className="dokod-page-surface h-full min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
      <div className="dokod-grid-page">
        <PanelLoadingSkeleton label={label} rows={5} />
      </div>
    </div>
  );
}

/**
 * One skeleton from refresh until the page renders: account loading and the Agent
 * scope lease both show the loading state of the page being opened.
 */
function WorkbenchLoading({ application }: { application: DokodApplication }) {
  const { locale, t } = useDokodI18n();
  const location = useLocation();
  useRouteDocumentTitle(
    resolveWorkbenchRouteDocumentTitle(location.pathname, location.search, locale, t),
  );
  const bootTarget = useMemo(
    () => resolveBootTarget(location.pathname, location.search),
    [location.pathname, location.search],
  );
  const surface = bootTarget.surface ?? "home";
  useEffect(() => {
    void preloadWorkbench().catch(() => undefined);
    void preloadSurfaceChunk(surface).catch(() => undefined);
    if (surface === "computers" || surface === "workspaces") {
      void preloadUnifiedAgentWorkspacePage().catch(() => undefined);
      void preloadSurfaceChunk(
        surface === "computers" ? "workspaces" : "computers",
      ).catch(() => undefined);
    }
  }, [surface]);
  return (
    <AccountPageShell application={application} surface={surface}>
      {surface === "home" ? (
        <AssistantPageSkeleton />
      ) : (
        <PageLoadingShell label={t("common.loading.default")} />
      )}
    </AccountPageShell>
  );
}

function readExternalTaskDeepLink(pathname: string, search: string) {
  const normalized = stripWorkbenchPrefix(pathname);
  if (normalized !== "/tasks" && normalized !== "/tasks/") {
    return null;
  }
  const params = new URLSearchParams(search);
  const threadId = params.get("thread")?.trim() ?? "";
  const matterId = params.get("matter")?.trim() ?? "";
  const envRequestId = params.get("environmentVariableRequest")?.trim() ?? "";
  const customMcpRequestId = params.get("customMcpRequest")?.trim() ?? "";
  const attachmentId = envRequestId
    ? requestCardAttachmentId("environment_variable", envRequestId)
    : customMcpRequestId
      ? requestCardAttachmentId("custom_mcp", customMcpRequestId)
      : "";
  const guidance = threadId
    ? connectorReference(
        threadId,
        params.get("connector") ?? "",
        params.get("connectorQuery") ?? "",
        params.get("connectorRequest") ?? "",
      )
    : null;
  return { threadId, matterId, attachmentId, guidance };
}

function WorkbenchRoute({ application }: { application: DokodApplication }) {
  const { locale, t } = useDokodI18n();
  const account = useOutletContext<AccountScope>();
  const settings = account.container.invokeFunction(accessor => accessor.get(ISettings));
  const location = useLocation(),
    navigate = useNavigate();
  useRouteDocumentTitle(
    resolveWorkbenchRouteDocumentTitle(location.pathname, location.search, locale, t),
  );
  const homeDestination = "/";
  useEffect(() => {
    if (!legacyWorkbenchPrefix.test(location.pathname)) {
      return;
    }
    void navigate(
      stripWorkbenchPrefix(location.pathname) + location.search + location.hash,
      { replace: true },
    );
  }, [location.hash, location.pathname, location.search, navigate]);
  const route = useMemo(() => readWorkbenchLocation(location.pathname, location.search), [location.pathname, location.search]);
  useEffect(() => {
    const payment = readPaymentReturn(location.pathname, location.search);
    if (!payment) return;
    const credits = account.container.invokeFunction(accessor => accessor.get(IAccountCredits));
    credits.resumePayment(payment);
    void navigate(payment.orderNo ? homeDestination : USAGE_BILLS_PATH, { replace: true });
  }, [account, homeDestination, location.pathname, location.search, navigate]);
  const externalTaskLink = useMemo(
    () => readExternalTaskDeepLink(location.pathname, location.search),
    [location.pathname, location.search],
  );
  const [pendingThreadTarget, setPendingThreadTarget] = useState<{
    readonly threadId: string;
    readonly attachmentId?: string;
  } | null>(() =>
    externalTaskLink?.threadId
      ? {
          threadId: externalTaskLink.threadId,
          ...(externalTaskLink.attachmentId ? { attachmentId: externalTaskLink.attachmentId } : {}),
        }
      : null,
  );
  const [pendingMatterId, setPendingMatterId] = useState(
    () => externalTaskLink?.matterId ?? "",
  );
  const [pendingGuidance, setPendingGuidance] = useState(
    () => externalTaskLink?.guidance ?? null,
  );
  useEffect(() => {
    if (!externalTaskLink) return;
    if (externalTaskLink.threadId) {
      setPendingThreadTarget({
        threadId: externalTaskLink.threadId,
        ...(externalTaskLink.attachmentId ? { attachmentId: externalTaskLink.attachmentId } : {}),
      });
    }
    if (externalTaskLink.matterId) {
      setPendingMatterId(externalTaskLink.matterId);
    }
    if (externalTaskLink.guidance) {
      setPendingGuidance(externalTaskLink.guidance);
    }
    void navigate(homeDestination, { replace: true });
  }, [externalTaskLink, homeDestination, navigate]);
  const consumePendingThread = useCallback(() => {
    setPendingThreadTarget(null);
  }, []);
  const consumePendingMatter = useCallback(() => {
    setPendingMatterId("");
  }, []);
  const dismissGuidance = useCallback(() => {
    setPendingGuidance(null);
  }, []);
  const normalizedPathname = stripWorkbenchPrefix(location.pathname);
  const currentPath = normalizedPathname + location.search;
  const lastDrivePathRef = useRef<string>("/drive");
  if (
    normalizedPathname === "/drive" ||
    normalizedPathname.startsWith("/drive/")
  ) {
    lastDrivePathRef.current = normalizedPathname;
  }
  const effectiveRoute: WorkbenchLocation | null =
    route ?? (externalTaskLink ? { surface: "home" } : null);
  const currentSurface = effectiveRoute?.surface;
  useEffect(() => {
    void preloadWorkbench().catch(() => undefined);
    if (currentSurface) {
      void preloadSurfaceChunk(currentSurface).catch(() => undefined);
      if (currentSurface === "computers" || currentSurface === "workspaces") {
        void preloadUnifiedAgentWorkspacePage().catch(() => undefined);
        void preloadSurfaceChunk(currentSurface === "computers" ? "workspaces" : "computers").catch(() => undefined);
      }
    }
  }, [currentSurface]);
  const open = useCallback((target: WorkbenchLocation) => {
    const path =
      target.surface === "assets" && currentSurface !== "assets"
        ? (lastDrivePathRef.current || "/drive")
        : workbenchPath(target);
    if (path !== currentPath) void navigate(path);
  }, [navigate, currentPath, currentSurface]);
  const openDriveFolder = useCallback((id: string, trashed: boolean) => {
    const base = trashed ? "/drive/trash" : "/drive";
    void navigate(id === "root" ? base : base + (trashed ? "/" : "/folders/") + encodeURIComponent(id));
  }, [navigate]);
  const pages = useCapabilityPages(application, account);
  if (!effectiveRoute) return <Navigate to={homeDestination} replace />;
  const loadingFallback = <WorkbenchLoading application={application} />;
  return (
    <SurfaceErrorBoundary wholePage resetKey={currentSurface}>
      <ShortcutProvider store={settings.store}>
        <Suspense fallback={loadingFallback}>
          <LazyWorkbench
            accountScope={account}
            renderAccountMenu={(detail, developerSettings, navigation, accountSettings) => (
              <AccountMenu
                application={application}
                detail={detail}
                developerSettings={developerSettings}
                accountSettings={accountSettings}
                surface={navigation?.surface}
                onNavigateSurface={navigation?.onNavigate}
                onPreloadSurface={navigation?.onPreloadSurface}
                onOpenAssistantSettings={navigation?.onOpenAssistantSettings}
                onPreloadAssistantSettings={navigation?.onPreloadAssistantSettings}
              />
            )}
            location={effectiveRoute}
            initialThreadId={pendingThreadTarget?.threadId}
            initialAttachmentId={pendingThreadTarget?.attachmentId}
            onConsumedInitialThread={consumePendingThread}
            initialMatterId={pendingMatterId || undefined}
            onConsumedInitialMatter={consumePendingMatter}
            connectorGuidance={pendingGuidance}
            onDismissConnector={dismissGuidance}
            onOpenDriveFolder={openDriveFolder}
            renderAutomations={({ onOpenAssistantSettings }) => (
              <AutomationsPanel scope={pages?.automations} onOpenAssistantSettings={onOpenAssistantSettings} />
            )}
            renderUsage={() => (
              <Suspense fallback={<PageLoadingShell label={t("common.nav.usage")} />}><UsagePage /></Suspense>
            )}
            renderAssets={({ askAssistant, addAnnotatedImage }) => pages ? <DrivePanel scope={pages.drive} onAskAssistant={askAssistant} onAddAnnotatedImage={addAnnotatedImage} /> : <PageLoadingShell label={t("common.loading.drive")} />}
            onNavigate={open}
            fallback={loadingFallback}
          />
        </Suspense>
      </ShortcutProvider>
    </SurfaceErrorBoundary>
  );
}

interface CapabilityPages {
  readonly account: AccountScope;
  readonly automations: RetainedScope;
  readonly drive: RetainedScope;
}

/**
 * These pages keep their services while the workbench stays open, so
 * switching surfaces shows the last result at once and refreshes it in the background.
 * Each scope is constructed on its first visit and released with the workbench.
 */
function useCapabilityPages(application: DokodApplication, account: AccountScope) {
  const navigate = useNavigate(),
    uploads = useService(IDriveUploads);
  const [pages, setPages] = useState<CapabilityPages | null>(null);
  useEffect(() => {
    if (account.lifetime.aborted) return;
    const open = (path: string) => void navigate(path);
    const next: CapabilityPages = {
      account,
      automations: new RetainedScope(account.container, (registry, parent) => {
        const apply = ({
          registerAutomationServices,
        }: NonNullable<ReturnType<typeof getPreloadedAutomationsComposition>>) => {
          if (account.lifetime.aborted) return;
          // The page opens inside the Workbench scope. A run uses the current assistant.
          const workbench = parent.invokeFunction(accessor => accessor.get(IAgentWorkbench));
          registerAutomationServices(registry, account.dokod, {
            openThread: id => void workbench.openById(id),
            async openRouterThread(routerConversationId, runId, signal) {
              const assistant = parent.invokeFunction(accessor => accessor.get(IAssistantService));
              if (await assistant.selectRouterThread(routerConversationId, signal)) {
                workbench.closeTaskDrawer();
                workbench.navigate("home");
                if (runId) requestLocateAssistantConversation({ routerConversationId, runId });
              } else if (!signal.aborted) {
                void workbench.openById(routerConversationId, runId ? { runId } : undefined);
              }
            },
            login: () => application.reauthenticate(),
            openGitHubManageAccess: (manageUrl) => {
              const computers = parent.invokeFunction(accessor => accessor.get(IComputers));
              computers.openGitHubManageAccess(manageUrl);
            },
            summaryCatalog: account.container.invokeFunction(accessor => accessor.get(IAutomationSummaryCatalog)),
            subscribeRunChanged: (handlers) =>
              workbench.onRealtimeHint("dokod.automation.run.changed", handlers),
            subscribeGitHubConnectionChanged: (changed) =>
              workbench.onRealtimeHint("dokod.github_connection.changed", {
                apply: changed,
                reread: changed,
              }),
          });
        };
        const preloaded = getPreloadedAutomationsComposition();
        if (preloaded) {
          apply(preloaded);
          return;
        }
        return loadAutomationsComposition().then(apply);
      }, account.lifetime),
      drive: new RetainedScope(account.container, (registry) => {
        const apply = ({
          registerDrivePage,
        }: NonNullable<ReturnType<typeof getPreloadedDriveComposition>>) => {
          if (account.lifetime.aborted) return;
          registerDrivePage(registry, {
            drive: account.dokod.drive,
            invalidateRootPrewarm: () => invalidateSubpagePrewarm(account.dokod, "assets"),
            uploads,
            saves: account.container.invokeFunction(accessor => accessor.get(IDriveSaves)),
            summaryCatalog: account.container.invokeFunction(accessor => accessor.get(IDriveItemSummaryCatalog)),
            previewSourceCache: account.container.invokeFunction(accessor => accessor.get(IDrivePreviewSourceCache)),
            navigation: {
              open(id, trashed) {
                const base = trashed ? "/drive/trash" : "/drive";
                open(id === "root" ? base
                  : base + (trashed ? "/" : "/folders/") + encodeURIComponent(id));
              },
              download: downloadFileFromUrl,
            },
          });
        };
        const preloaded = getPreloadedDriveComposition();
        if (preloaded) {
          apply(preloaded);
          return;
        }
        return loadDriveComposition().then(apply);
      }, account.lifetime),
    };
    setPages(next);
    return () => {
      if (account.lifetime.aborted) return;
      next.automations.dispose();
      next.drive.dispose();
    };
  }, [application, account, navigate, uploads]);
  return pages?.account === account && !account.lifetime.aborted ? pages : null;
}

function DriveLocation({
  folderId,
  trash,
  onAskAssistant,
  onAddAnnotatedImage,
}: {
  folderId: string;
  trash: boolean;
  onAskAssistant?(item: DriveItem): void;
  onAddAnnotatedImage?(file: File): boolean;
}) {
  const service = useService(IDriveService);
  const visible = usePaneVisibility();
  const prevTargetRef = useRef<{ folderId: string; trash: boolean } | null>(null);
  const wasVisibleRef = useRef(visible);
  useEffect(() => {
    const prevTarget = prevTargetRef.current;
    const targetChanged =
      !prevTarget || prevTarget.folderId !== folderId || prevTarget.trash !== trash;
    prevTargetRef.current = { folderId, trash };
    const becameVisible = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (targetChanged) {
      const alreadyAtTarget =
        prevTarget === null &&
        service.store.directory.loaded &&
        service.store.folderId === folderId &&
        (service.store.mode === "trash") === trash;
      if (!alreadyAtTarget) {
        service.activate(folderId, trash);
      } else if (visible) {
        service.refresh();
      }
      return;
    }
    if (becameVisible) {
      service.refresh();
    }
  }, [service, folderId, trash, visible]);
  return <DrivePage onAskAssistant={onAskAssistant} onAddAnnotatedImage={onAddAnnotatedImage} />;
}

/** The existing assets surface owns only the right panel; primary navigation stays with Workbench. */
function DrivePanel({
  scope,
  onAskAssistant,
  onAddAnnotatedImage,
}: {
  scope: RetainedScope;
  onAskAssistant?(item: DriveItem): void;
  onAddAnnotatedImage?(file: File): boolean;
}) {
  const { t } = useDokodI18n();
  const visible = usePaneVisibility();
  const location = useLocation();
  const navigate = useNavigate();
  const driveViewer = useService(IDriveItemViewer);
  const normalizedPathname = stripWorkbenchPrefix(location.pathname);
  const isDriveRoute =
    normalizedPathname === "/drive" ||
    normalizedPathname.startsWith("/drive/");
  const lastTargetRef = useRef<{ folderId: string; trash: boolean }>({
    folderId: "root",
    trash: false,
  });
  if (isDriveRoute) {
    const segments = normalizedPathname.split("/");
    lastTargetRef.current = {
      folderId: segments[3] || "root",
      trash: segments[2] === "trash",
    };
  }
  const { folderId, trash } = lastTargetRef.current;
  const linkedItemId = useMemo(
    () =>
      isDriveRoute
        ? new URLSearchParams(location.search).get("item")?.trim() || ""
        : "",
    [isDriveRoute, location.search],
  );
  useEffect(() => {
    if (!visible || !linkedItemId) return;
    driveViewer.openById(linkedItemId);
    void navigate(normalizedPathname, { replace: true });
  }, [linkedItemId, driveViewer, navigate, normalizedPathname, visible]);
  const showSkeleton = useDelayedLoading(true);
  const fallback = showSkeleton ? (
    <PageLoadingShell label={t("common.loading.drive")} />
  ) : (
    <div className="dokod-page-surface h-full min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]" />
  );
  return (
    <>
      <RetainedScopeBoundary
        scope={scope}
        fallback={fallback}
        renderError={(error) => <SurfaceLoadErrorPanel error={error} />}
      >
        <Suspense fallback={fallback}>
          <DriveLocation folderId={folderId} trash={trash} onAskAssistant={onAskAssistant} onAddAnnotatedImage={onAddAnnotatedImage} />
        </Suspense>
      </RetainedScopeBoundary>
      {visible ? (
        <FallbackErrorBoundary fallback={null}>
          <Suspense fallback={null}>
            <DriveUploads />
          </Suspense>
        </FallbackErrorBoundary>
      ) : null}
    </>
  );
}

export function appRoutes(application: DokodApplication): RouteObject[] {
  const bases = workbenchBase === "/" ? ["/"] : ["/", workbenchBase];
  return [
    {
      element: <DesktopUpgradeBoundary application={application} />,
      errorElement: <RouteErrorPage />,
      children: [
        ...(UiShowcaseRoute
          ? bases.map(base => ({
              path: `${base}ui-showcase`,
              element: (
                <Suspense fallback={null}>
                  <UiShowcaseRoute />
                </Suspense>
              ),
            }))
          : []),
        ...(FixedWorkspacePreviewRoute
          ? bases.map(base => ({
              path: `${base}fixed-workspace-preview`,
              element: (
                <Suspense fallback={null}>
                  <FixedWorkspacePreviewRoute application={application} />
                </Suspense>
              ),
            }))
          : []),
        {
          path: "/custom-mcp/callback",
          lazy: async () => (await loadAuthCallbackRoutes()).mcpCallbackRoute(application, "custom_mcp"),
        },
        {
          path: "/connectors/mcp-callback",
          lazy: async () => (await loadAuthCallbackRoutes()).mcpCallbackRoute(application, "connector"),
        },
        {
          path: "/github/callback",
          lazy: async () => (await loadAuthCallbackRoutes()).gitHubCallbackRoute(application),
        },
        ...bases.map(base => ({
          path: `${base}auth-popup/:step`,
          element: (
            <Suspense fallback={null}>
              <LazyAuthPopupPage />
            </Suspense>
          ),
        })),
        ...bases.map(base => ({ path: `${base}activity`, element: <Navigate to="/" replace /> })),
        {
          element: <AccountBoundary application={application} />,
          children: [
            {
              path: "*",
              element: <WorkbenchRoute application={application} />,
            },
          ],
        },
      ],
    },
  ];
}

function AutomationLocation() {
  const service = useService(IAutomations);
  const visible = usePaneVisibility();
  const location = useLocation();
  const navigate = useNavigate();
  const normalizedPathname = stripWorkbenchPrefix(location.pathname);
  const isAutomationsRoute =
    normalizedPathname === "/automations" ||
    normalizedPathname.startsWith("/automations/");
  const linkedId = useMemo(
    () =>
      isAutomationsRoute
        ? new URLSearchParams(location.search).get("automation")?.trim() || ""
        : "",
    [isAutomationsRoute, location.search],
  );
  const createAction = useMemo(
    () =>
      isAutomationsRoute &&
      new URLSearchParams(location.search).get("action") === "create",
    [isAutomationsRoute, location.search],
  );
  const wasVisibleRef = useRef(visible);
  useEffect(() => {
    const wasVisible = wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!visible) {
      service.deactivate();
      return;
    }
    if (!wasVisible) {
      void service.activate();
    }
  }, [service, visible]);
  useEffect(() => {
    if (!visible || !linkedId) return;
    void service.openById(linkedId);
  }, [service, linkedId, visible]);
  useEffect(() => {
    if (!visible || !createAction) return;
    const params = new URLSearchParams(location.search);
    params.delete("action");
    service.create();
    void navigate(
      { pathname: normalizedPathname, search: params.toString(), hash: location.hash },
      { replace: true },
    );
  }, [createAction, location.hash, normalizedPathname, location.search, navigate, service, visible]);
  return null;
}

function AutomationsPanel({ scope, onOpenAssistantSettings }: {
  scope?: RetainedScope;
  onOpenAssistantSettings(): void;
}) {
  const parent = useService(IInstantiationService);
  // Both boundaries and the first list read share the same delay from entering the tab.
  const showSkeleton = useDelayedLoading(true);
  const fallback = <AutomationsLoading showSkeleton={showSkeleton} />;
  if (!scope) return fallback;
  return (
    <RetainedScopeBoundary
      scope={scope}
      parent={parent}
      fallback={fallback}
      renderError={(error) => <SurfaceLoadErrorPanel error={error} />}
    >
      <Suspense fallback={fallback}>
        <AutomationLocation />
        <AutomationsPage showLoadingSkeleton={showSkeleton} onOpenAssistantSettings={onOpenAssistantSettings} />
      </Suspense>
    </RetainedScopeBoundary>
  );
}
