import { NoticeBanner, NoticeGroup } from "../../../shared/NoticeBanner";
import "../../agent/presentation/environment.css";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { useService } from "@dokod/infra/di";
import { cloudComputerAccessStore } from "../../../shared/cloudComputerAccess";
import { PaneVisibilityProvider, usePaneSnapshot, usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
} from "@dokod/ui-system/components/empty";
import { Button } from "@dokod/ui-system/components/button";
import { ComputerRetentionNotices } from "./ComputerRetention";
import {
  RIGHT_PANEL_MAX_VIEWPORT_RATIO,
  RIGHT_PANEL_TIERS,
} from "../../../shared/companionLayoutGeometry";
import { ResizableDrawerHandle, useResizableDrawerWidth } from "../../../shared/ResizableDrawerHandle";
import {
  Drawer,
  DrawerContent,
} from "@dokod/ui-system/components/drawer";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { toast } from "@dokod/ui-system/components/sonner";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { formatEntityDocumentTitle, useSurfaceDocumentTitle } from "../../../host/documentTitle";
import { useSurfaceBootReady } from "../../../shared/useSurfaceBootReady";
import {
  AddIcon,
} from "@dokod/ui-system/icons/system-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import {
  type AgentManagementService,
} from "../../agent-management/contract";
import { IAgentWorkbench } from "../../agent/contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import type { UnifiedComputerAgentsController } from "../../computers/presentation";
import { IComputers } from "../../computers/contract";
import { IWorkRegion } from "../../work-region/contract";
import { preferenceOrder, SortableGrid } from "../../../shared/SortableRail";
import {
  IWorkspaceCatalog,
  IWorkspaceLiveThreads,
  type Computer,
  type WorkspaceTab,
} from "../contract";
import {
  sortComputersByCreatedAt,
  workspaceDetailTabs,
} from "../domain/workspace";
import {
  clearWorkspaceSpotlight,
  workspaceSpotlightStore,
} from "../../../shared/workspaceSpotlight";
import { useCreateWorkspaceDialog, type WorkspaceCreateMode } from "./createWorkspaceDialogContext";
import { ComputerDeleteDialog, useComputerDeletion } from "./ComputerDeleteDialog";
import { ComputerDetailPanel } from "./ComputerDetailPanel";
import { ComputerDiskResizeDialog, useDiskResizeFor } from "./ComputerDiskResize";
import { useRunningThreads } from "./useRunningThreads";
import {
  InitializingWorkspaceCard,
  LocalInitializingBadge,
  WorkspaceCard,
  WorkspaceLocationIcon,
  type WorkspaceDiskResize,
} from "./WorkspaceCard";
import {
  acceptedComputerName,
  computerDirectoryGroups,
  computerTitle,
  IComputerDirectory,
  isCloudComputer,
  isLocalComputer,
} from "../../computer-directory/contract";

// Subscribe below SortableGrid so a telemetry sample cannot invalidate the
// drag context or the other cards in the directory.
const DirectoryCard = memo(function DirectoryCard({
  diskResizeFor, ...props
}: ComponentProps<typeof WorkspaceCard> & {
  diskResizeFor?(workspace: Computer): WorkspaceDiskResize | undefined;
}) {
  const service = useService(IWorkspaceCatalog);
  const state = usePaneSnapshot(service.store);
  const { t } = useDokodI18n();
  const id = props.workspace.computerId;
  const refreshMetrics = useCallback(async () => {
    const result = await service.refreshCardMetrics(id);
    if (result === "updated" || result === "unchanged") toast.success(t("workspaces.card.metricsRefreshed"));
    if (result === "failed") toast.error(t("workspaces.card.metricsRefreshFailed"));
  }, [service, id, t]);
  const diskResize = useMemo(() => diskResizeFor?.(props.workspace), [diskResizeFor, props.workspace]);
  return (
    <WorkspaceCard
      {...props}
      diskResize={diskResize}
      metrics={state.cardMetrics[id]}
      metricsRefreshing={state.cardMetricsRefreshing[id]}
      onRefreshMetrics={refreshMetrics}
    />
  );
});

const computerIdOf = (workspace: Computer) => workspace.computerId;
/** Full-width Workspace card grid page with a wide right-side detail drawer. */
export function WorkspacesPage({
  management,
  onAskAssistant,
  unifiedAgents,
}: {
  management?: AgentManagementService;
  onAskAssistant?(prompt: string): void;
  unifiedAgents: UnifiedComputerAgentsController;
}) {
  const { t } = useDokodI18n();
  const paneVisible = usePaneVisibility();
  const routerLocation = useLocation();
  const navigate = useNavigate();
  const service = useService(IWorkspaceCatalog);
  const state = usePaneSnapshot(service.store);
  const computerDirectory = useService(IComputerDirectory);
  const directoryState = usePaneSnapshot(computerDirectory.store);
  const mac = computerDirectory.localMac;
  const localMac = directoryState.localMac;
  useEffect(() => {
    if (paneVisible) return mac?.watch();
  }, [mac, paneVisible]);
  const liveThreads = useService(IWorkspaceLiveThreads);
  const liveState = usePaneSnapshot(liveThreads.store);
  const sidebar = useService(ICompanionSidebar);
  const sidebarState = usePaneSnapshot(sidebar.store);
  const workbench = useService(IAgentWorkbench);
  const workbenchState = usePaneSnapshot(workbench.store);
  const view = usePaneSnapshot(workbench.view.store);
  const mgmt = management ?? workbench.management;
  const mgmtState = usePaneSnapshot(mgmt.store);
  const spotlight = usePaneSnapshot(workspaceSpotlightStore);
  const workRegionService = useService(IWorkRegion);
  const computersService = useService(IComputers);
  const { pendingComputer } = usePaneSnapshot(computersService.store);

  useEffect(() => {
    void workRegionService.load();
  }, [workRegionService]);

  const globalCreateDialog = useCreateWorkspaceDialog();
  const { canCreate: cloudAllowed } = usePaneSnapshot(cloudComputerAccessStore);
  const openCreateDialog = useCallback(
    (mode: WorkspaceCreateMode) => globalCreateDialog?.open(mode),
    [globalCreateDialog],
  );
  useEffect(() => {
    const { pathname, search, hash } = routerLocation;
    const normalizedPathname = pathname.replace(/^\/workbench(?=\/|$)/, "").replace(/\/+$/, "");
    const onTargetRoute =
      normalizedPathname === "/workspaces" || normalizedPathname === "/computers";
    if (!onTargetRoute) return;
    const params = new URLSearchParams(search);
    const action = params.get("action");
    if (action !== "add-local" && action !== "add-cloud") return;
    params.delete("action");
    openCreateDialog(action === "add-local" ? "local" : "cloud");
    void navigate({ pathname: normalizedPathname, search: params.toString(), hash }, { replace: true });
  }, [routerLocation, navigate, openCreateDialog]);
  const deletion = useComputerDeletion();
  const [renameTarget, setRenameTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const urlWorkspaceId = useMemo(() => {
    const normalizedPathname = routerLocation.pathname
      .replace(/^\/workbench(?=\/|$)/, "")
      .replace(/\/+$/, "");
    if (normalizedPathname !== "/workspaces") return "";
    return new URLSearchParams(routerLocation.search).get("computer")?.trim() ?? "";
  }, [routerLocation.pathname, routerLocation.search]);
  const companionSidebarOpen = Boolean(sidebarState.scopeKey && sidebarState.open);
  const suspendedByOverlay = Boolean(workbenchState.taskDrawerThreadId) || companionSidebarOpen;
  const [drawerWorkspaceId, setDrawerWorkspaceId] = useState(() =>
    liveState.open ? "" : urlWorkspaceId,
  );
  const prevUrlWorkspaceIdRef = useRef(urlWorkspaceId);
  const prevViewWorkspaceIdRef = useRef(state.view.computerId);

  const syncWorkspaceUrl = useCallback(
    (nextWorkspaceId: string, nextTab?: WorkspaceTab) => {
      const normalizedPathname = routerLocation.pathname.replace(/^\/workbench(?=\/|$)/, "").replace(/\/+$/, "");
      if (normalizedPathname !== "/workspaces") return;
      const nextParams = new URLSearchParams(routerLocation.search);
      if (nextWorkspaceId) {
        nextParams.set("computer", nextWorkspaceId);
        if (nextTab !== undefined) {
          nextParams.set("tab", nextTab);
        }
      } else {
        nextParams.delete("computer");
        nextParams.delete("tab");
      }
      const nextSearch = nextParams.toString();
      const nextPath = nextSearch
        ? `${routerLocation.pathname}?${nextSearch}`
        : routerLocation.pathname;
      const currentPath = `${routerLocation.pathname}${routerLocation.search}`;
      prevUrlWorkspaceIdRef.current = nextWorkspaceId;
      if (nextPath !== currentPath) {
        void navigate(nextPath, { replace: true });
      }
    },
    [navigate, routerLocation.pathname, routerLocation.search],
  );

  const closeWorkspaceDrawer = useCallback(() => {
    setDrawerWorkspaceId("");
    service.select("");
  }, [service]);

  const dismissCompetingRightPanes = useCallback(() => {
    // Call `sidebar.close()` unconditionally so any suspended sidebar is cleared
    // before `closeTaskDrawer()` can trigger `sidebar.resume("task-drawer")`.
    sidebar.close();
    if (workbench.store.taskDrawerThreadId) workbench.closeTaskDrawer();
    if (liveThreads.store.open) liveThreads.closeWall();
  }, [liveThreads, sidebar, workbench]);

  useEffect(() => {
    if (urlWorkspaceId === prevUrlWorkspaceIdRef.current) return;
    prevUrlWorkspaceIdRef.current = urlWorkspaceId;
    if (!urlWorkspaceId) {
      setDrawerWorkspaceId("");
      return;
    }
    if (!liveState.open) {
      setDrawerWorkspaceId(urlWorkspaceId);
    }
  }, [liveState.open, urlWorkspaceId]);

  useEffect(() => {
    if (state.view.computerId === prevViewWorkspaceIdRef.current) return;
    prevViewWorkspaceIdRef.current = state.view.computerId;
    if (!state.view.computerId) {
      setDrawerWorkspaceId("");
      return;
    }
    if (!liveState.open) {
      setDrawerWorkspaceId(state.view.computerId);
    }
  }, [liveState.open, state.view.computerId]);

  // Focusing an Agent detail drawer always closes the Computer drawer.
  useEffect(() => {
    if (mgmtState.focusedAgentKey) {
      closeWorkspaceDrawer();
    }
  }, [closeWorkspaceDrawer, mgmtState.focusedAgentKey]);

  // Opening the Live Overview wall replaces any open or suspended Computer drawer;
  // Task Detail and CompanionSidebar only suspend it visually until closed.
  const prevLiveOpenRef = useRef(liveState.open);
  useEffect(() => {
    const wasOpen = prevLiveOpenRef.current;
    prevLiveOpenRef.current = liveState.open;
    if (liveState.open && !wasOpen) {
      closeWorkspaceDrawer();
    }
  }, [closeWorkspaceDrawer, liveState.open]);
  const prevDrawerWorkspaceIdRef = useRef(drawerWorkspaceId);
  useEffect(() => {
    const prev = prevDrawerWorkspaceIdRef.current;
    prevDrawerWorkspaceIdRef.current = drawerWorkspaceId;
    if (drawerWorkspaceId && drawerWorkspaceId !== prev) {
      dismissCompetingRightPanes();
    }
  }, [dismissCompetingRightPanes, drawerWorkspaceId]);
  const workspaceDrawerId = useId();
  const workspaceTier = RIGHT_PANEL_TIERS["code-preview"];
  const workspaceDrawerSize = useResizableDrawerWidth({
    storageKey: workspaceTier.storageKey,
    defaultWidth: workspaceTier.overlayDefaultWidth,
    minWidth: workspaceTier.minWidth,
    maxViewportRatio: RIGHT_PANEL_MAX_VIEWPORT_RATIO,
  });
  const [spotlightId, setSpotlightId] = useState("");
  const spotlightExists =
    Boolean(spotlight.computerId) &&
    directoryState.directory.computers.some(
      (workspace) => workspace.computerId === spotlight.computerId,
    );

  useEffect(() => {
    const targetId = spotlight.computerId;
    const nonce = spotlight.nonce;
    if (!targetId || !spotlightExists) return;
    if (spotlight.openDrawer) {
      const target = directoryState.directory.computers.find((workspace) => workspace.computerId === targetId);
      if (!target) return;
      const allowedTabs = workspaceDetailTabs(target.kind);
      const requestedTab = spotlight.tab && allowedTabs.includes(spotlight.tab)
        ? spotlight.tab
        : isLocalComputer(target.kind)
          ? allowedTabs[0]
          : allowedTabs.includes(state.view.tab)
            ? state.view.tab
            : allowedTabs[0];
      if (typeof mgmt.focus === "function") {
        mgmt.focus(undefined);
      }
      dismissCompetingRightPanes();
      service.select(target.computerId);
      service.showTab(requestedTab);
      setDrawerWorkspaceId(targetId);
      clearWorkspaceSpotlight(nonce);
      return;
    }
    closeWorkspaceDrawer();
    setSpotlightId("");
    const raf = window.requestAnimationFrame(() => {
      setSpotlightId(targetId);
    });
    const timer = window.setTimeout(() => {
      setSpotlightId((prev) => (prev === targetId ? "" : prev));
      clearWorkspaceSpotlight(nonce);
    }, 1850);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [
    closeWorkspaceDrawer,
    dismissCompetingRightPanes,
    mgmt,
    service,
    spotlight.openDrawer,
    spotlight.tab,
    spotlight.computerId,
    spotlight.nonce,
    spotlightExists,
    directoryState.directory.computers,
    state.view.tab,
  ]);

  useEffect(() => {
    void computerDirectory.refresh();
    workbench.taskProgress.activate();
    liveThreads.ensureCounts();
  }, [computerDirectory, workbench.taskProgress, liveThreads]);

  useEffect(() => {
    if (!paneVisible) return;
    return workbench.taskProgress.retainWorkingSectionConsumer?.();
  }, [paneVisible, workbench.taskProgress]);

  const running = useRunningThreads(workbench);

  const { cloud, local } = useMemo(
    () => computerDirectoryGroups(directoryState.directory.computers),
    [directoryState.directory.computers],
  );
  const listedMac = localMac?.computerId && local.some(item => item.computerId === localMac.computerId);
  const macError = localMac?.phase === "failed" || localMac?.phase === "readFailed"
    ? t(`workspaces.local.${localMac.phase}`) : undefined;
  // Everything this Mac reports sits at the end of its bar, so no state adds a row of its own.
  const macStatus = !mac || !localMac ? undefined : macError ? (
    <>
      <span role="alert" data-tone="error" className="dokod-computer-unit__notice">
        <StatusDot tone="amber" size="xs" />
        <span className="[overflow-wrap:anywhere]">{macError}</span>
      </span>
      <Button variant="outline" size="xs" onClick={(event) => { event.stopPropagation(); void mac.retry(); }}>
        {t("common.actions.retry")}
      </Button>
    </>
  ) : localMac.phase === "initializing" ? (
    <LocalInitializingBadge progress={localMac.progress} />
  ) : localMac.phase === "started" && (localMac.disk === "denied" || localMac.disk === "opening") ? (
    <OverflowTooltip label={t("workspaces.local.diskAccess")} targetSelector=".truncate">
      <Button
        variant="outline" size="xs" data-testid="local-mac-disk-access"
        className="max-w-full"
        disabled={localMac.disk === "opening"}
        onClick={(event) => { event.stopPropagation(); void mac.openDiskSettings(); }}
      >
        <span className="truncate">{t("workspaces.local.diskAccess")}</span>
      </Button>
    </OverflowTooltip>
  ) : undefined;
  const pendingMac = !listedMac && macStatus && localMac?.phase !== "started" ? (
    <div className="dokod-computer-unit">
      <div className="dokod-computer-unit__computer">
        <InitializingWorkspaceCard
          name={localMac?.name || t("workspaces.common.localComputerBadge")}
          status={macStatus}
          error={macError}
        />
      </div>
    </div>
  ) : null;
  const orderedUnifiedWorkspaces = useMemo(
    () =>
      preferenceOrder(
        sortComputersByCreatedAt(directoryState.directory.computers),
        view.workspaceOrder,
        (workspace) => workspace.computerId,
      ),
    [directoryState.directory.computers, view.workspaceOrder],
  );
  // A Cloud Computer being created (here or on the Agent page) shows a
  // placeholder until it is in the directory.
  const creatingComputer = useMemo(() => {
    if (!pendingComputer) return null;
    const created = cloud.some(
      (computer) => !pendingComputer.existingComputerIds.includes(computer.computerId),
    );
    return created ? null : { name: pendingComputer.name, cardKey: pendingComputer.cardKey };
  }, [cloud, pendingComputer]);
  const drawerWorkspace = useMemo(
    () =>
      drawerWorkspaceId
        ? directoryState.directory.computers.find(
            (workspace) => workspace.computerId === drawerWorkspaceId,
          ) ?? null
        : null,
    [drawerWorkspaceId, directoryState.directory.computers],
  );
  // A task detail drawer or companion sidebar opened over the computer drawer hides it;
  // closing that overlay restores the computer drawer right where it was.
  const workspaceDrawerSuspended = Boolean(drawerWorkspace) && suspendedByOverlay;
  const visibleDrawerWorkspace = workspaceDrawerSuspended ? null : drawerWorkspace;

  const [retainedDrawerWorkspace, setRetainedDrawerWorkspace] =
    useState<Computer | null>(drawerWorkspace);
  useEffect(() => {
    if (drawerWorkspace) {
      setRetainedDrawerWorkspace(drawerWorkspace);
      return;
    }
    if (retainedDrawerWorkspace) {
      const timer = window.setTimeout(() => {
        setRetainedDrawerWorkspace(null);
      }, 400);
      return () => window.clearTimeout(timer);
    }
  }, [drawerWorkspace, retainedDrawerWorkspace]);
  const activeDrawerWorkspace = drawerWorkspace ?? retainedDrawerWorkspace;
  useEffect(() => {
    if (drawerWorkspace) {
      service.select(drawerWorkspace.computerId);
      service.inspect(drawerWorkspace.computerId);
    }
  }, [service, drawerWorkspace?.computerId]);

  const displayNameFor = (workspace: Computer): string =>
    isCloudComputer(workspace.kind)
      ? computerTitle(workspace, cloud)
      : workspace.name;

  const docSectionTitle = t("agent.navigation.labels.unifiedAgentComputers");

  useSurfaceDocumentTitle(
    visibleDrawerWorkspace
      ? formatEntityDocumentTitle(
          displayNameFor(visibleDrawerWorkspace),
          docSectionTitle,
        )
      : null,
  );

  const openWorkspace = useCallback((workspace: Computer, preferredTab?: WorkspaceTab) => {
    if (typeof mgmt.focus === "function") {
      mgmt.focus(undefined);
    }
    dismissCompetingRightPanes();
    const allowedTabs = workspaceDetailTabs(workspace.kind);
    const resolvedTab =
      preferredTab && allowedTabs.includes(preferredTab)
        ? preferredTab
        : !isLocalComputer(workspace.kind) && allowedTabs.includes(state.view.tab)
          ? state.view.tab
          : allowedTabs[0];
    service.select(workspace.computerId);
    service.showTab(resolvedTab);
    setDrawerWorkspaceId(workspace.computerId);
  }, [dismissCompetingRightPanes, mgmt, service, state.view.tab]);

  const openWorkspaceStatus = useCallback(
    (workspace: Computer) => openWorkspace(workspace, "status"),
    [openWorkspace],
  );

  const directory = directoryState.directory;
  const directoryActivity = directoryState.activity;
  const managedComputerById = useMemo(
    () => new Map(directory.computers.map((computer) => [computer.computerId, computer])),
    [directory.computers],
  );
  const loading =
    directory.phase === "loading" && directory.computers.length === 0 && !pendingMac;
  useSurfaceBootReady(!loading, directory.phase === "failed" && directory.computers.length === 0);
  const openLiveWall = useCallback(() => {
    closeWorkspaceDrawer();
    liveThreads.openWall();
  }, [closeWorkspaceDrawer, liveThreads]);

  const diskResizeFor = useDiskResizeFor();

  const requestRename = useCallback((workspace: Computer, title: string) => {
    requestAnimationFrame(() => {
      computerDirectory.prepareRename();
      setRenameTarget({ id: workspace.computerId, name: title });
      setRenameDraft(title);
    });
  }, [computerDirectory]);
  const renameErrorFor = (id: string): string =>
    directoryActivity.renameTargetId === id ? directoryActivity.renameError : "";
  const renderWorkspaceCard = (
    workspace: Computer,
    wrapDragHandle?: (handle: ReactNode) => ReactNode,
    sortableCard = true,
    headerAction?: ReactNode,
  ) => {
    const renaming = renameTarget?.id === workspace.computerId;
    const title = displayNameFor(workspace);
    const thisMac = listedMac && workspace.computerId === localMac?.computerId;
    return (
      <DirectoryCard
        workspace={workspace}
        displayName={title}
        runningThreadCount={running.countByComputer.get(workspace.computerId) ?? 0}
        selected={visibleDrawerWorkspace?.computerId === workspace.computerId}
        highlighted={spotlightId === workspace.computerId}
        deleteDisabled={deletion.disabled}
        sortable={sortableCard}
        wrapDragHandle={wrapDragHandle}
        headerAction={thisMac && macStatus ? <>{macStatus}{headerAction}</> : headerAction}
        onOpen={openWorkspace}
        onOpenStatus={openWorkspaceStatus}
        onOpenLiveWall={openLiveWall}
        onRename={requestRename}
        renaming={renaming}
        renameValue={renaming ? renameDraft : ""}
        renameError={renaming ? renameErrorFor(workspace.computerId) : ""}
        onRenameChange={!renaming ? undefined : (val) => {
          setRenameDraft(val);
          if (renameErrorFor(workspace.computerId)) {
            computerDirectory.prepareRename();
          }
        }}
        onRenameSubmit={!renaming ? undefined : (submittedValue) => {
          const nextName = submittedValue ?? renameDraft;
          const accepted = acceptedComputerName(nextName);
          if (!accepted.ok) {
            setRenameDraft(nextName);
            void computerDirectory.rename(workspace.computerId, nextName);
            return;
          }
          setRenameTarget(null);
          void computerDirectory.rename(workspace.computerId, accepted.name);
        }}
        onRenameCancel={!renaming ? undefined : () => {
          computerDirectory.prepareRename();
          setRenameTarget(null);
        }}
        onDelete={deletion.request}
        diskResizeFor={diskResizeFor}
      />
    );
  };

  const totalUnifiedComputersCount =
    orderedUnifiedWorkspaces.length + (creatingComputer ? 1 : 0) + (pendingMac ? 1 : 0);

  const unifiedEmptyComputersBox = (
    <Empty
      variant="boxed"
      data-testid="unified-computers-empty"
      className="dokod-unified-empty"
    >
      <EmptyContent>
        <Button
          type="button"
          variant="default"
          size="sm"
          data-testid="unified-empty-add-computer-button"
          onPointerEnter={() => globalCreateDialog?.preload()}
          onFocus={() => globalCreateDialog?.preload()}
          onClick={() => {
            playUiSound("tick");
            openCreateDialog("cloud");
          }}
        >
          <AddIcon aria-hidden size={14} />
          <span>{t("agent.unifiedPage.addComputerAction")}</span>
        </Button>
      </EmptyContent>
      <EmptyHeader className="max-w-lg">
        <EmptyDescription>
          {t(cloudAllowed ? "agent.unifiedPage.emptyComputersDescription" : "workspaces.page.groupLocalEmptyHint")}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );

  const listedUnifiedWorkspaceIds = useMemo(
    () => new Set(orderedUnifiedWorkspaces.map((workspace) => workspace.computerId)),
    [orderedUnifiedWorkspaces],
  );
  const canReorderUnifiedComputers = orderedUnifiedWorkspaces.length >= 2;

  const unifiedLoadingSkeleton = (
    <div
      role="status"
      aria-busy="true"
      aria-label={t("workspaces.page.loadingAria")}
      className="dokod-computer-unit-list"
    >
      <div className="dokod-computer-unit" aria-hidden="true">
        <div className="dokod-ws-card dokod-ws-card--skeleton" data-compact-bar="true">
          <div className="dokod-ws-compact-bar">
            <div className="dokod-ws-compact-bar__lead">
              <Skeleton className="size-8 shrink-0 rounded-[8px]" />
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3 w-36" />
            </div>
            <div className="dokod-ws-compact-bar__tail">
              <Skeleton className="h-5 w-40 rounded-[6px]" />
              <Skeleton className="h-6 w-20 rounded-[6px]" />
            </div>
          </div>
        </div>
        <div className="dokod-computer-unit__agents">
          <div className="dokod-computer-unit__agents-panel" data-agent-count={2}>
            <div className="dokod-agent-grid">
              {[0, 1].map((idx) => (
                <div
                  key={idx}
                  className="dokod-agent-card flex w-full min-w-0 flex-col justify-start"
                >
                  <div className="dokod-agent-head flex items-center gap-2.5">
                    <Skeleton className="size-7 shrink-0 rounded-full" />
                    <Skeleton className="h-3.5 w-24" />
                  </div>
                  <div className="dokod-agent-brain-bar">
                    <Skeleton className="h-3.5 w-3/4" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  const retentionNoticesNode = (
    <ComputerRetentionNotices
      computers={directoryState.directory.computers}
      synced={directory.synced}
      displayName={displayNameFor}
      onOpen={computer => {
        openWorkspace(computer, "files");
        void service.wakeFiles(computer.computerId);
      }}
      pending={directory.synced ? directory.pendingSuspension : undefined}
      removed={directory.synced ? directory.removed : []}
    />
  );
  // With a single computer, the place where the next one would go says what adding it brings.
  const onlyComputer =
    orderedUnifiedWorkspaces.length === 1 && !pendingComputer && !pendingMac
      ? orderedUnifiedWorkspaces[0]!
      : null;
  const nextIsMac = onlyComputer ? !isLocalComputer(onlyComputer.kind) : false;
  const withAgents = unifiedAgents.hasSharedAgents;
  // Held until the Agents are known, so the wording doesn't change in place.
  const agentsKnown = withAgents || mgmtState.directory.phase !== "loading";
  const nextComputerSlot = onlyComputer && agentsKnown && (nextIsMac || cloudAllowed) ? (
    <div className="dokod-next-computer" data-testid="unified-next-computer">
      <WorkspaceLocationIcon local={nextIsMac} />
      <div className="dokod-next-computer__text">
        <p className="dokod-next-computer__title">
          {nextIsMac
            ? t(withAgents ? "agent.unifiedPage.connectMacTitleWithAgents" : "agent.unifiedPage.connectMacTitle")
            : t(withAgents ? "agent.unifiedPage.addCloudTitleWithAgents" : "agent.unifiedPage.addCloudTitle")}
        </p>
        <p className="dokod-next-computer__body">
          {nextIsMac
            ? t(withAgents ? "agent.unifiedPage.connectMacBodyWithAgents" : "agent.unifiedPage.connectMacBody")
            : t(withAgents ? "agent.unifiedPage.addCloudBodyWithAgents" : "agent.unifiedPage.addCloudBody")}
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="unified-next-computer-button"
        onPointerEnter={() => globalCreateDialog?.preload()}
        onFocus={() => globalCreateDialog?.preload()}
        onClick={() => openCreateDialog(nextIsMac ? "local" : "cloud")}
      >
        {nextIsMac ? t("common.actions.connect") : t("agent.unifiedPage.addComputerAction")}
      </Button>
    </div>
  ) : null;

  const unifiedContent = (
    <>
      <div className="flex min-w-0 flex-col gap-3 empty:hidden">
        <NoticeGroup>
          {retentionNoticesNode}
          {unifiedAgents.topAlerts}
          {directory.error && (
            <NoticeBanner tone="danger" icon={null} required>
              <WorkbenchError
                layout="compact"
                className="flex-[1_1_180px]"
                message={directory.error}
                retryLabel={t("workspaces.page.retry")}
                onRetry={() => void computerDirectory.refresh()}
              />
            </NoticeBanner>
          )}
        </NoticeGroup>
      </div>
      <section
        aria-label={t("agent.unifiedPage.computersSectionTitle")}
        data-testid="unified-computers-section"
        className="dokod-unified-section"
      >
        {loading ? (
          unifiedLoadingSkeleton
        ) : totalUnifiedComputersCount === 0 && !unifiedAgents.hasAnyComputerOrPending ? (
          !directory.error ? unifiedEmptyComputersBox : null
        ) : (
          <SortableGrid<Computer>
            items={orderedUnifiedWorkspaces}
            getId={computerIdOf}
            label={t("workspaces.page.myWorkspacesListAria")}
            className="dokod-computer-unit-list"
            itemLabel={displayNameFor}
            itemAsHandle={false}
            onChange={(items) =>
              workbench.view.setWorkspaceOrder(items.map((workspace) => workspace.computerId))
            }
            renderItem={(workspace, wrapHandle) => {
              const managedComputer = managedComputerById.get(workspace.computerId);
              const agentsPanel = managedComputer
                ? unifiedAgents.renderComputerAgents(managedComputer)
                : unifiedAgents.renderWorkspaceAgents(workspace, displayNameFor(workspace));
              return (
                <div
                  data-testid="unified-computer-unit"
                  data-computer-id={workspace.computerId}
                  data-focused={visibleDrawerWorkspace?.computerId === workspace.computerId ? "true" : undefined}
                  data-spotlight={spotlightId === workspace.computerId ? "true" : undefined}
                  className="dokod-computer-unit"
                >
                  <div className="dokod-computer-unit__computer">
                    {renderWorkspaceCard(
                      workspace,
                      canReorderUnifiedComputers ? wrapHandle : undefined,
                      canReorderUnifiedComputers,
                      managedComputer
                        ? unifiedAgents.renderInstallAction(managedComputer)
                        : undefined,
                    )}
                  </div>
                  {agentsPanel ? (
                    <div className="dokod-computer-unit__agents">{agentsPanel}</div>
                  ) : null}
                </div>
              );
            }}
            footer={
              <>
                {unifiedAgents.renderUnlistedComputerUnits(listedUnifiedWorkspaceIds)}
                {pendingMac}
                {nextComputerSlot}
              </>
            }
          />
        )}
      </section>
    </>
  );

  const overlays = (
    <>
      <ComputerDiskResizeDialog running={running} />
      {/* Resizable Right-Side Workspace Detail Drawer */}
      <Drawer
        modal={false}
        handleOnly
        open={visibleDrawerWorkspace !== null}
        onOpenChange={(open) => {
          if (!open && !workspaceDrawerSuspended) closeWorkspaceDrawer();
        }}
        onAnimationEnd={(open) => {
          if (!open && drawerWorkspace === null) {
            setRetainedDrawerWorkspace(null);
          }
        }}
        direction="right"
      >
        <DrawerContent
          ref={workspaceDrawerSize.drawerRef}
          id={workspaceDrawerId}
          withOverlay={false}
          keepMounted={workspaceDrawerSuspended}
          className="dokod-detail-drawer"
          style={{ "--drawer-width": `${workspaceDrawerSize.width}px` } as CSSProperties}
        >
          <ResizableDrawerHandle
            label={activeDrawerWorkspace ? displayNameFor(activeDrawerWorkspace) : t("workspaces.page.tabsAria")}
            controls={workspaceDrawerId}
            resizing={workspaceDrawerSize.resizing}
            width={workspaceDrawerSize.width}
            minWidth={workspaceDrawerSize.minWidth}
            maxWidth={workspaceDrawerSize.maxWidth}
            onToggle={closeWorkspaceDrawer}
            onDragCollapse={() => {
              workspaceDrawerSize.onResizeCancel();
              closeWorkspaceDrawer();
            }}
            onResizeStart={workspaceDrawerSize.onResizeStart}
            onResize={workspaceDrawerSize.onResize}
            onResizeEnd={workspaceDrawerSize.onResizeEnd}
            onResetWidth={workspaceDrawerSize.onResetWidth}
          />
          {activeDrawerWorkspace ? (
            <PaneVisibilityProvider visible={paneVisible && Boolean(visibleDrawerWorkspace)}>
              <ComputerDetailPanel
                inDrawer
                computer={activeDrawerWorkspace}
                displayName={displayNameFor(activeDrawerWorkspace)}
                view={service}
                layoutKey={`${drawerWorkspaceId}|${workspaceDrawerSize.width}`}
                deleteDisabled={deletion.disabled}
                onSelectTab={(tab) => {
                  service.showTab(tab);
                  syncWorkspaceUrl(activeDrawerWorkspace.computerId, tab);
                }}
                onDelete={() => deletion.request(activeDrawerWorkspace)}
                onClose={closeWorkspaceDrawer}
                onAskAssistant={
                  onAskAssistant
                    ? (prompt) => {
                        closeWorkspaceDrawer();
                        onAskAssistant(prompt);
                      }
                    : undefined
                }
              />
            </PaneVisibilityProvider>
          ) : null}
        </DrawerContent>
      </Drawer>

      {/* Uninstall / Delete Workspace Confirm Dialog */}
      {deletion.target ? (
        <ComputerDeleteDialog
          key={deletion.target.computerId}
          target={deletion.target}
          management={mgmt}
          onClose={deletion.clear}
          onDeleted={(computerId) => {
            deletion.clear();
            if (drawerWorkspaceId === computerId) closeWorkspaceDrawer();
          }}
        />
      ) : null}
    </>
  );

  return (
    <>
      {unifiedContent}
      {overlays}
    </>
  );
}
