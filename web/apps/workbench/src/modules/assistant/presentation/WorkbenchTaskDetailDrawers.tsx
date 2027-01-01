import "./assistant.css";
import "./taskDetailDrawer.css";
import { Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { subscribe, useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@dokod/ui-system/components/drawer";
import {
  CollapseLinedIcon,
  SplitDockLinedIcon,
  ViewGridLinedIcon,
} from "@dokod/ui-system/icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { isSplitTransitionActive, subscribeSplitTransitionEnd } from "../../../shared/splitTransition";
import {
  RIGHT_PANEL_MAIN_HARD_MIN_WIDTH,
  RIGHT_PANEL_MAX_VIEWPORT_RATIO,
  RIGHT_PANEL_TIERS,
  resolveRightPanelSplitDefaultWidth,
} from "../../../shared/companionLayoutGeometry";
import { useSplitDrawerEdgeMotion, useWorkbenchShell } from "../../workbench-shell/presentation";
import { useDetachedCallback } from "../../../shared/useDetachedCallback";
import { PaneVisibilityProvider, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { previewInComposer } from "../../../shared/chat/composerPreview";
import { createAgentThreadMarkdownLink } from "../../../shared/chat/mentions";
import { useTaskArchive } from "./useTaskArchive";
import { useDetailConversationLocate } from "./useDetailConversationLocate";
import { IWorkspaceLiveThreads } from "../../workspaces/contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import {
  IAgentWorkbench,
  workbenchSidebarScopeKey,
  type Thread,
  type WorkbenchLocation,
} from "../../agent/contract";
import { IDriveItemViewer } from "../../drive/contract";
import {
  acknowledgeHomeTaskUnread,
  markHomeTaskPeekRead,
  resolveHomeTaskPeekReadToken,
} from "../domain/homeTasksUnread";
import { resolveEffectiveTaskDrawerThreadId } from "../domain/homeTasksProjection";
import {
  canAssistantSwitchComputer,
  resolveSwitchComputerTarget,
  type SwitchComputerTarget,
} from "../domain/taskSwitchComputer";
import { IHandoffsApi, type AgentHandoff } from "../../handoffs/contract";
import {
  IAssistantInbox,
  IAssistantMatters,
  IAssistantService,
  ILocalGitDiffDrawer,
  IPullRequestViewerService,
} from "../contract";
import { ResizableDrawerHandle, useResizableDrawerWidth } from "../../../shared/ResizableDrawerHandle";
import {
  buildHomeTaskAgentMeta,
  useHomeTaskComputers,
  isHomeTaskUnreadDone,
  resolveHomeTaskStatus,
  type HomeTaskAgentMeta,
} from "./TaskPeekCard";
import { HomeTaskDetailPane } from "./HomeTaskDetailPane";
import {
  LazyTaskLiveWallPanel,
  isDocumentForegroundVisible,
  preloadTaskLiveWallPanel,
} from "./homeTaskRailShared";

const DRAWER_CLOSE_TEARDOWN_SETTLE_MS = 260;
const DRAWER_CLOSE_TEARDOWN_FALLBACK_MS = 550;

export function WorkbenchTaskDetailDrawers({
  onNavigateLocation,
}: {
  onNavigateLocation?(location: WorkbenchLocation): void;
}) {
  const { t } = useDokodI18n();
  const assistant = useService(IAssistantService);
  const matters = useService(IAssistantMatters);
  const handoffApi = useService(IHandoffsApi);
  const workbench = useService(IAgentWorkbench);
  const liveThreads = useService(IWorkspaceLiveThreads);
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const localGitDiff = useService(ILocalGitDiffDrawer);
  const sidebar = useService(ICompanionSidebar);
  const driveViewer = useService(IDriveItemViewer);

  const {
    taskDrawerThreadId: rawTaskDrawerThreadId,
    surface: workbenchSurface,
  } = useSnapshot(workbench.store);
  const liveOverviewOpen = useSnapshot(liveThreads.store).open;
  const {
    selectedId: inboxSelectedId,
    preview: inboxPreview,
  } = useSnapshot(inbox.store);
  const prDrawerOpen = Boolean(useSnapshot(pullRequestViewer.store).active);
  const localDiffOpen = useSnapshot(localGitDiff.store).open;
  const { scopeKey: sidebarScopeKey, open: sidebarOpen } = useSnapshot(sidebar.store);

  const taskDrawerThreadId = rawTaskDrawerThreadId || null;
  const inboxDrawerActive = Boolean(
    inboxSelectedId || prDrawerOpen || inboxPreview,
  );
  const companionSidebarOpen = Boolean(sidebarScopeKey && sidebarOpen);
  const selectedThreadId = resolveEffectiveTaskDrawerThreadId({
    taskDrawerThreadId,
    inboxSelectedId,
    prDrawerOpen,
    inboxPreview,
    localDiffOpen,
    sidebarScopeKey,
    sidebarOpen,
  });
  // A preview opened over the drawer hides it; closing the preview brings it back as it was.
  const taskDrawerSuspended = !selectedThreadId && Boolean(taskDrawerThreadId) && companionSidebarOpen;
  const drawerActive = Boolean(selectedThreadId) || liveOverviewOpen;

  const workbenchState = useVisibleSnapshot(workbench.store, drawerActive);
  const driveViewerOpen = useVisibleSnapshot(driveViewer.store, drawerActive).open;
  const assistantState = useVisibleSnapshot(assistant.store, drawerActive);
  const handoffsState = useVisibleSnapshot(assistant.handoffs.store, drawerActive);

  const taskDetailDrawerId = useId();
  const liveOverviewDrawerId = useId();
  const {
    detailDrawerPinned,
    toggleDetailDrawerPinned,
    workbenchColumnWidth,
    detailSplitSlot,
    setActiveDetailDrawerWidth,
    setLiveDetailDrawerWidth,
  } = useWorkbenchShell();
  const isHomeSurface = workbenchSurface === "home";
  const taskTier = RIGHT_PANEL_TIERS.conversation;
  const liveTier = RIGHT_PANEL_TIERS["code-preview"];
  const splitAvailableWidth =
    isHomeSurface && workbenchColumnWidth > 0
      ? Math.max(0, workbenchColumnWidth - RIGHT_PANEL_MAIN_HARD_MIN_WIDTH)
      : 0;
  const taskCanPinSplit = splitAvailableWidth >= taskTier.minWidth;
  const liveCanPinSplit = splitAvailableWidth >= liveTier.minWidth;
  const maxSplitWidth = detailDrawerPinned ? splitAvailableWidth : 0;
  const taskCanSplit = maxSplitWidth >= taskTier.minWidth;
  const liveCanSplit = maxSplitWidth >= liveTier.minWidth;
  const taskSplitDocked = taskCanSplit && Boolean(detailSplitSlot);
  const liveSplitDocked = liveCanSplit && Boolean(detailSplitSlot);
  const taskSplitEdge = useSplitDrawerEdgeMotion({
    open: Boolean(selectedThreadId),
    canSplit: taskSplitDocked,
    hasOtherRightPane:
      liveOverviewOpen || inboxDrawerActive || localDiffOpen || companionSidebarOpen,
  });
  const liveSplitEdge = useSplitDrawerEdgeMotion({
    open: liveOverviewOpen,
    canSplit: liveSplitDocked,
    hasOtherRightPane:
      Boolean(selectedThreadId) || inboxDrawerActive || localDiffOpen || companionSidebarOpen,
  });
  const responsiveTaskDefaultWidth = taskCanPinSplit
    ? resolveRightPanelSplitDefaultWidth("conversation", workbenchColumnWidth)
    : taskTier.overlayDefaultWidth;
  const responsiveLiveDefaultWidth = liveCanPinSplit
    ? resolveRightPanelSplitDefaultWidth("code-preview", workbenchColumnWidth)
    : liveTier.overlayDefaultWidth;
  const handleLiveTaskWidth = useCallback(
    (nextWidth: number | null) => {
      setLiveDetailDrawerWidth(taskCanSplit ? nextWidth : null);
    },
    [setLiveDetailDrawerWidth, taskCanSplit],
  );
  const handleLiveLiveOverviewWidth = useCallback(
    (nextWidth: number | null) => {
      setLiveDetailDrawerWidth(liveCanSplit ? nextWidth : null);
    },
    [liveCanSplit, setLiveDetailDrawerWidth],
  );
  const detailDrawerSize = useResizableDrawerWidth({
    storageKey: taskTier.storageKey,
    defaultWidth: taskTier.overlayDefaultWidth,
    minWidth: taskTier.minWidth,
    maxViewportRatio: RIGHT_PANEL_MAX_VIEWPORT_RATIO,
    responsiveDefaultWidth: responsiveTaskDefaultWidth,
    maxWidthOverride: taskCanSplit ? maxSplitWidth : undefined,
    onLiveWidthChange: handleLiveTaskWidth,
  });
  const liveDrawerSize = useResizableDrawerWidth({
    storageKey: liveTier.storageKey,
    defaultWidth: liveTier.overlayDefaultWidth,
    minWidth: liveTier.minWidth,
    maxViewportRatio: RIGHT_PANEL_MAX_VIEWPORT_RATIO,
    responsiveDefaultWidth: responsiveLiveDefaultWidth,
    maxWidthOverride: liveCanSplit ? maxSplitWidth : undefined,
    onLiveWidthChange: handleLiveLiveOverviewWidth,
  });

  const activeHomeDrawerWidth = isHomeSurface
    ? selectedThreadId && taskCanSplit
      ? detailDrawerSize.width
      : liveOverviewOpen && liveCanSplit
        ? liveDrawerSize.width
        : 0
    : 0;
  useLayoutEffect(() => {
    if (!activeHomeDrawerWidth) return;
    setActiveDetailDrawerWidth(activeHomeDrawerWidth, "task");
    return () => {
      setActiveDetailDrawerWidth(0, "task");
      setLiveDetailDrawerWidth(null);
    };
  }, [activeHomeDrawerWidth, setActiveDetailDrawerWidth, setLiveDetailDrawerWidth]);

  const [drawerPortalContainer, setDrawerPortalContainer] = useState<HTMLElement | undefined>(
    undefined,
  );
  useLayoutEffect(() => {
    const container = document.querySelector<HTMLElement>(".dokod-workbench") ?? undefined;
    setDrawerPortalContainer((current) => (current === container ? current : container));
  }, []);

  // Moving the drawer to another container remounts its content, so it stays put while suspended.
  const taskPortalContainerRef = useRef<HTMLElement | undefined>(undefined);
  if (!taskDrawerSuspended) {
    taskPortalContainerRef.current =
      taskSplitDocked && detailSplitSlot ? detailSplitSlot : drawerPortalContainer;
  }

  const [renderedThreadId, setRenderedThreadId] = useState<string | null>(selectedThreadId);
  const [keptDetailThreadIds, setKeptDetailThreadIds] = useState<readonly string[]>(() =>
    selectedThreadId ? [selectedThreadId] : [],
  );
  const [bodyReady, setBodyReady] = useState(false);
  const activeRenderedThreadId = selectedThreadId ?? renderedThreadId;
  const immediateTaskDrawerClose = taskSplitDocked && !taskSplitEdge;

  useEffect(() => {
    if (!selectedThreadId || bodyReady) return;
    let cancelled = false;
    let frame2: number | null = null;
    let timer: number | null = null;
    let unsubscribeSplit: (() => void) | null = null;

    const commitReady = () => {
      if (cancelled) return;
      cancelled = true;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      unsubscribeSplit?.();
      unsubscribeSplit = null;
      setBodyReady(true);
    };

    // Wait until the opening animation is visibly moving before mounting heavy
    // ThreadConversation + ProseMirror body and model picker controls:
    // - Split mode: wait for the 240ms main-thread layout transition to settle.
    // - Overlay mode: wait 2 frames (Frame 1 ct=0 + Frame 2 ct>0 on compositor).
    const frame1 = window.requestAnimationFrame(() => {
      if (cancelled) return;
      if (taskSplitDocked && isSplitTransitionActive()) {
        unsubscribeSplit = subscribeSplitTransitionEnd(commitReady);
        timer = window.setTimeout(commitReady, 280);
        return;
      }
      frame2 = window.requestAnimationFrame(() => {
        frame2 = null;
        if (cancelled) return;
        timer = window.setTimeout(commitReady, 0);
      });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame1);
      if (frame2 !== null) window.cancelAnimationFrame(frame2);
      if (timer !== null) window.clearTimeout(timer);
      unsubscribeSplit?.();
    };
  }, [bodyReady, selectedThreadId, taskSplitDocked]);

  useEffect(() => {
    if (selectedThreadId) {
      setRenderedThreadId(selectedThreadId);
      setKeptDetailThreadIds((prev) => {
        if (prev[prev.length - 1] === selectedThreadId) return prev;
        const next = prev.filter((id) => id !== selectedThreadId);
        next.push(selectedThreadId);
        if (next.length > 3) next.splice(0, next.length - 3);
        return next;
      });
      return;
    }
    if (taskDrawerSuspended) return;
    if (!renderedThreadId && keptDetailThreadIds.length === 0) return;
    const delayMs = immediateTaskDrawerClose
      ? DRAWER_CLOSE_TEARDOWN_SETTLE_MS
      : DRAWER_CLOSE_TEARDOWN_FALLBACK_MS;
    const timer = window.setTimeout(() => {
      setRenderedThreadId(null);
      setKeptDetailThreadIds([]);
      setBodyReady(false);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [
    immediateTaskDrawerClose,
    keptDetailThreadIds.length,
    renderedThreadId,
    selectedThreadId,
    taskDrawerSuspended,
  ]);

  const [liveOverviewRendered, setLiveOverviewRendered] = useState(liveOverviewOpen);
  useEffect(() => {
    if (liveOverviewOpen) {
      preloadTaskLiveWallPanel();
      setLiveOverviewRendered(true);
      return;
    }
    if (liveOverviewRendered) {
      const timer = window.setTimeout(
        () => setLiveOverviewRendered(false),
        DRAWER_CLOSE_TEARDOWN_FALLBACK_MS,
      );
      return () => window.clearTimeout(timer);
    }
  }, [liveOverviewOpen, liveOverviewRendered]);

  const prevAcknowledgedThreadIdRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevAcknowledgedThreadIdRef.current;
    if (!selectedThreadId) {
      prevAcknowledgedThreadIdRef.current = null;
      return;
    }
    if (!isDocumentForegroundVisible()) return;
    if (selectedThreadId === prev) return;
    prevAcknowledgedThreadIdRef.current = selectedThreadId;
    acknowledgeHomeTaskUnread(selectedThreadId);
    const openedThread = workbench.peekThread(selectedThreadId);
    if (
      openedThread &&
      isHomeTaskUnreadDone(openedThread, resolveHomeTaskStatus(openedThread))
    ) {
      markHomeTaskPeekRead(selectedThreadId, resolveHomeTaskPeekReadToken(openedThread));
    }
    if (openedThread?.progress?.canMarkDone) {
      void workbench.taskProgress.markDone(openedThread, true);
    }
  }, [selectedThreadId, workbench]);

  const handleCloseDetail = useCallback(() => {
    workbench.closeTaskDrawer();
  }, [workbench]);

  const handleCloseLiveOverview = useCallback(() => {
    liveThreads.closeWall();
  }, [liveThreads]);

  const handleSelectThread = useCallback(
    (nextThreadId: string) => {
      if (!nextThreadId) return;
      void workbench.openById(nextThreadId);
    },
    [workbench],
  );

  const drawerHandoffByThreadId = useMemo(() => {
    const map = new Map<string, AgentHandoff>();
    if (!drawerActive) return map;
    for (const view of Object.values(assistantState.routerViews)) {
      for (const handoff of view.handoffs) {
        if (handoff.taskThreadId) map.set(handoff.taskThreadId, handoff);
      }
    }
    for (const handoff of handoffsState.handoffs) {
      if (handoff.taskThreadId) map.set(handoff.taskThreadId, handoff);
    }
    return map;
  }, [assistantState.routerViews, drawerActive, handoffsState.handoffs]);

  const handleHandoffTask = useDetachedCallback(
    (threadId: string, title: string, draft = "") => {
      if (!threadId) return;
      const mention = createAgentThreadMarkdownLink({
        agentThreadId: threadId,
        label: title.trim() || threadId,
        scopeId: "dokod",
        withAtPrefix: true,
      });
      if (!mention) return;
      playUiSound("tick");
      if (workbench.store.surface !== "home") matters.exitMatter();
      assistant.stageMention(draft ? `${mention} ${draft}` : mention);
      if (workbench.store.surface !== "home") {
        workbench.navigate("home");
        onNavigateLocation?.(workbench.location);
      }
    },
    [assistant, matters, onNavigateLocation, workbench],
  );

  const isHomeSurfaceRef = useRef(isHomeSurface);
  isHomeSurfaceRef.current = isHomeSurface;
  const taskSplitDockedRef = useRef(taskSplitDocked);
  taskSplitDockedRef.current = taskSplitDocked;

  const showConversation = useDetachedCallback(() => {
    if (!isHomeSurfaceRef.current) {
      onNavigateLocation?.({ surface: "home" });
    } else if (!taskSplitDockedRef.current) {
      handleCloseDetail();
    }
  }, [handleCloseDetail, onNavigateLocation]);
  const { locating: detailLocating, locate: handleLocateDetailInConversation } =
    useDetailConversationLocate(selectedThreadId, showConversation);

  const handleTogglePinned = useCallback(
    (threadId: string) => {
      playUiSound("tick");
      void workbench.toggleThreadPinned(threadId);
    },
    [workbench],
  );

  const { actions: taskArchive, dialog: taskArchiveDialog } = useTaskArchive(workbench);
  const handleToggleArchive = useDetachedCallback(
    (threadId: string, currentlyArchived: boolean) => {
      if (currentlyArchived) {
        void taskArchive.unarchive([threadId]);
        return;
      }
      const thread = workbench.peekThread(threadId);
      taskArchive.confirmThen(thread ? resolveHomeTaskStatus(thread) : undefined, () => {
        void taskArchive.archive([threadId]);
        if (workbench.store.taskDrawerThreadId === threadId) {
          workbench.closeTaskDrawer();
        }
      });
    },
    [taskArchive, workbench],
  );

  const homeComputers = useHomeTaskComputers(drawerActive);

  const resolveAgentMeta = useDetachedCallback(
    (thread: Thread): HomeTaskAgentMeta =>
      buildHomeTaskAgentMeta(thread, {
        ...homeComputers,
        management: workbench.management,
        t,
      }),
    [homeComputers, t, workbench.management],
  );

  const switchComputerAbortRef = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      switchComputerAbortRef.current?.abort();
    },
    [],
  );

  const switchComputerRequest = useDetachedCallback(
    (threadId: string, title: string) => {
      const mention = createAgentThreadMarkdownLink({
        agentThreadId: threadId,
        label: title.trim() || threadId,
        scopeId: "dokod",
        withAtPrefix: true,
      });
      const prompt = t("assistant.tasksRail.switchComputerPrompt").trim();
      return mention && prompt ? `${mention} ${prompt}` : mention;
    },
    [t],
  );

  /** Only when the click stays in the conversation on screen: it may also open the Task's own one. */
  const previewSwitchComputer = useDetachedCallback(
    (threadId: string, title: string, trigger: HTMLElement) => {
      const owner = drawerHandoffByThreadId.get(threadId)?.routerConversationId?.trim();
      const target = owner ? resolveSwitchComputerTarget(assistant.store, owner) : null;
      if (!target || target.needsOpen) return undefined;
      if (target.routerConversationId !== assistant.store.selectedRouterConversationId) return undefined;
      const text = switchComputerRequest(threadId, title);
      return text ? previewInComposer({ kind: "mention", text }, trigger) : undefined;
    },
    [assistant, drawerHandoffByThreadId, switchComputerRequest],
  );

  const handleSwitchComputer = useCallback(
    async (threadId: string, title: string) => {
      const request = switchComputerRequest(threadId, title);
      if (!request) return;

      switchComputerAbortRef.current?.abort();
      const controller = new AbortController();
      switchComputerAbortRef.current = controller;
      const { signal } = controller;

      playUiSound("tick");

      // Opening another Task drops this request; only closing the detail does not. Synchronous, so an
      // answer that lands before the next render cannot act on the Task just opened.
      const stopWatchingDrawer = subscribe(
        workbench.store,
        () => {
          const openThreadId = workbench.store.taskDrawerThreadId;
          if (openThreadId && openThreadId !== threadId) controller.abort();
        },
        true,
      );
      try {
        let ownerRouterId = drawerHandoffByThreadId.get(threadId)?.routerConversationId?.trim() ?? "";
        if (!ownerRouterId) {
          ownerRouterId = (await handoffApi.locate(threadId, signal))?.routerConversationId?.trim() ?? "";
          if (signal.aborted) return;
        }

        const activate = async (target: SwitchComputerTarget) => {
          if (target.needsOpen) {
            return assistant.openRouterThread(target.routerConversationId, { signal });
          }
          if (assistant.store.selectedRouterConversationId !== target.routerConversationId) {
            assistant.selectTab(target.routerConversationId);
          }
          return "opened" as const;
        };

        const resolveTarget = async (owner?: string) => {
          const immediate = resolveSwitchComputerTarget(assistant.store, owner);
          if (immediate) return immediate;
          if (!assistant.store.agent && assistant.store.phase === "loading") {
            await assistant.preloadBindings();
            if (signal.aborted) return null;
            return resolveSwitchComputerTarget(assistant.store, owner);
          }
          return null;
        };

        const primary = await resolveTarget(ownerRouterId);
        if (!primary) return;
        const primaryResult = await activate(primary);
        if (signal.aborted || primaryResult === "cancelled") return;
        if (primaryResult === "archived") {
          const fallback = await resolveTarget();
          if (!fallback) return;
          const fallbackResult = await activate(fallback);
          if (signal.aborted || fallbackResult !== "opened") return;
        }

        if (workbench.store.surface !== "home") {
          workbench.navigate("home");
          onNavigateLocation?.(workbench.location);
          workbench.closeTaskDrawer();
        } else if (!taskSplitDockedRef.current) {
          handleCloseDetail();
        }
        assistant.stageMention(request);
      } catch {
        // Locate or router activation failed; keep current tab untouched instead of writing to the wrong Router.
      } finally {
        stopWatchingDrawer();
        if (switchComputerAbortRef.current === controller) {
          switchComputerAbortRef.current = null;
        }
      }
    },
    [
      assistant,
      drawerHandoffByThreadId,
      handleCloseDetail,
      handoffApi,
      onNavigateLocation,
      switchComputerRequest,
      workbench,
    ],
  );
  const renderedDetailIds = useMemo(() => {
    if (!activeRenderedThreadId) return [];
    if (keptDetailThreadIds.includes(activeRenderedThreadId)) return keptDetailThreadIds;
    return [...keptDetailThreadIds.slice(-2), activeRenderedThreadId];
  }, [activeRenderedThreadId, keptDetailThreadIds]);
  const computerScopeKey = workbenchSidebarScopeKey({
    surface: workbenchState.surface,
    assistantThreadId: workbenchState.assistantThreadId,
  });

  return (
    <>
      <Drawer
        direction="right"
        modal={false}
        handleOnly
        open={Boolean(selectedThreadId)}
        onOpenChange={(open) => {
          if (!open) handleCloseDetail();
        }}
        onAnimationEnd={(open) => {
          if (!open && !selectedThreadId && !taskDrawerSuspended) {
            setRenderedThreadId(null);
            setKeptDetailThreadIds([]);
            setBodyReady(false);
          }
        }}
      >
        <DrawerContent
          ref={detailDrawerSize.drawerRef}
          id={taskDetailDrawerId}
          tabIndex={-1}
          withOverlay={false}
          data-split-mode={taskSplitDocked ? "true" : undefined}
          data-split-edge={taskSplitEdge ? "true" : undefined}
          className="dokod-page-surface dokod-home-task-detail-drawer"
          portalContainer={taskPortalContainerRef.current}
          keepMounted={taskDrawerSuspended}
          style={{ "--drawer-width": `${detailDrawerSize.width}px` } as CSSProperties}
          onEscapeKeyDown={(event) => {
            if (driveViewerOpen || document.querySelector(".drive-lightbox-shell")) {
              event.preventDefault();
            }
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            const target = event.currentTarget as HTMLElement | null;
            if (target && !target.contains(document.activeElement)) {
              target.focus({ preventScroll: true });
            }
          }}
        >
          <ResizableDrawerHandle
            className="dokod-drawer-resize-handle"
            label={t("assistant.tasksRail.title")}
            controls={taskDetailDrawerId}
            resizing={detailDrawerSize.resizing}
            width={detailDrawerSize.width}
            minWidth={detailDrawerSize.minWidth}
            maxWidth={detailDrawerSize.maxWidth}
            onToggle={handleCloseDetail}
            onDragCollapse={() => {
              detailDrawerSize.onResizeCancel();
              handleCloseDetail();
            }}
            onResizeStart={detailDrawerSize.onResizeStart}
            onResize={detailDrawerSize.onResize}
            onResizeEnd={detailDrawerSize.onResizeEnd}
            onResetWidth={detailDrawerSize.onResetWidth}
          />
          {activeRenderedThreadId
            ? renderedDetailIds.map((detailThreadId) => {
                const isActivePane = detailThreadId === activeRenderedThreadId;
                const paneVisible = Boolean(selectedThreadId && isActivePane);
                const canSwitchComputerRouter = canAssistantSwitchComputer(assistantState);
                return (
                  <div
                    key={detailThreadId}
                    className={isActivePane ? "contents" : "hidden"}
                    aria-hidden={!isActivePane || undefined}
                    inert={!isActivePane || undefined}
                  >
                    <PaneVisibilityProvider visible={paneVisible}>
                      <HomeTaskDetailPane
                        threadId={detailThreadId}
                        bodyReady={bodyReady}
                        knownThread={workbenchState.threadsById[detailThreadId]}
                        canPinSplit={taskCanPinSplit}
                        computerScopeKey={computerScopeKey}
                        resolveAgentMeta={resolveAgentMeta}
                        onSelectThread={handleSelectThread}
                        locating={detailLocating?.threadId === detailThreadId ? detailLocating : undefined}
                        onLocateInConversation={handleLocateDetailInConversation}
                        onHandoffTask={handleHandoffTask}
                        onSwitchComputer={canSwitchComputerRouter ? handleSwitchComputer : undefined}
                        onPreviewSwitchComputer={previewSwitchComputer}
                        onTogglePinned={handleTogglePinned}
                        onToggleArchive={handleToggleArchive}
                        onClose={handleCloseDetail}
                      />
                    </PaneVisibilityProvider>
                  </div>
                );
              })
            : null}
        </DrawerContent>
      </Drawer>

      <Drawer
        direction="right"
        modal={false}
        handleOnly
        open={liveOverviewOpen}
        onOpenChange={(open) => {
          if (!open) handleCloseLiveOverview();
        }}
        onAnimationEnd={(open) => {
          if (!open && !liveOverviewOpen) {
            setLiveOverviewRendered(false);
          }
        }}
      >
        <DrawerContent
          ref={liveDrawerSize.drawerRef}
          id={liveOverviewDrawerId}
          withOverlay={false}
          data-split-mode={liveSplitDocked ? "true" : undefined}
          data-split-edge={liveSplitEdge ? "true" : undefined}
          className="dokod-page-surface dokod-home-task-detail-drawer"
          portalContainer={liveSplitDocked && detailSplitSlot ? detailSplitSlot : drawerPortalContainer}
          style={{ "--drawer-width": `${liveDrawerSize.width}px` } as CSSProperties}
          onEscapeKeyDown={(event) => {
            if (driveViewerOpen || document.querySelector(".drive-lightbox-shell")) {
              event.preventDefault();
            }
          }}
        >
          <ResizableDrawerHandle
            className="dokod-drawer-resize-handle"
            label={t("agent.tasks.liveOverview")}
            controls={liveOverviewDrawerId}
            resizing={liveDrawerSize.resizing}
            width={liveDrawerSize.width}
            minWidth={liveDrawerSize.minWidth}
            maxWidth={liveDrawerSize.maxWidth}
            onToggle={handleCloseLiveOverview}
            onDragCollapse={() => {
              liveDrawerSize.onResizeCancel();
              handleCloseLiveOverview();
            }}
            onResizeStart={liveDrawerSize.onResizeStart}
            onResize={liveDrawerSize.onResize}
            onResizeEnd={liveDrawerSize.onResizeEnd}
            onResetWidth={liveDrawerSize.onResetWidth}
          />
          {liveOverviewRendered ? (
            <PaneVisibilityProvider visible={liveOverviewOpen}>
              <div className="dokod-home-task-detail dokod-home-task-detail--wide" data-testid="home-live-overview">
                <div className="dokod-home-task-detail__head">
                  <div className="dokod-home-task-detail__head-inner">
                    <div className="dokod-home-task-detail__head-left">
                      <ViewGridLinedIcon
                        aria-hidden
                        size={14}
                        className="shrink-0 text-[var(--text-secondary)]"
                      />
                      <DrawerTitle asChild>
                        <h3 className="dokod-home-task-detail__title">
                          {t("agent.tasks.liveOverview")}
                        </h3>
                      </DrawerTitle>
                      <DrawerDescription className="sr-only">
                        {t("agent.tasks.liveOverview")}
                      </DrawerDescription>
                    </div>
                    <div className="dokod-home-task-detail__head-actions">
                      {liveCanPinSplit ? (
                        <QuickTooltip
                          label={t(
                            detailDrawerPinned
                              ? "assistant.inbox.unpinSplit"
                              : "assistant.inbox.pinSplit",
                          )}
                        >
                          <BareIconButton
                            aria-label={t(
                              detailDrawerPinned
                                ? "assistant.inbox.unpinSplit"
                                : "assistant.inbox.pinSplit",
                            )}
                            aria-pressed={detailDrawerPinned}
                            title=""
                            className={
                              detailDrawerPinned
                                ? "rounded-full bg-[var(--nav-active-bg)] text-[var(--text-primary-strong,var(--text-primary))] hover:bg-[var(--nav-active-bg)]"
                                : undefined
                            }
                            onClick={toggleDetailDrawerPinned}
                          >
                            <SplitDockLinedIcon aria-hidden size={15} />
                          </BareIconButton>
                        </QuickTooltip>
                      ) : null}
                      <QuickTooltip label={t("common.actions.collapse")}>
                        <BareIconButton
                          aria-label={t("assistant.layout.collapseRail", {
                            label: t("agent.tasks.liveOverview"),
                          })}
                          title=""
                          onClick={handleCloseLiveOverview}
                        >
                          <CollapseLinedIcon aria-hidden size={15} />
                        </BareIconButton>
                      </QuickTooltip>
                    </div>
                  </div>
                </div>
                <Suspense
                  fallback={
                    <PanelLoadingSkeleton
                      label={t("agent.workbench.loading")}
                      className="p-5"
                      rows={4}
                    />
                  }
                >
                  <LazyTaskLiveWallPanel.Component
                    onOpenThread={(threadId) => {
                      handleCloseLiveOverview();
                      handleSelectThread(threadId);
                    }}
                    onOpenWorkspace={(workspace, tab) => {
                      handleCloseLiveOverview();
                      const target: WorkbenchLocation = {
                        surface: "workspaces",
                        computerId: workspace.computerId,
                        ...(tab === "status" ? { tab: "status" as const } : {}),
                      };
                      void workbench.restoreLocation(target);
                      onNavigateLocation?.(target);
                    }}
                  />
                </Suspense>
              </div>
            </PaneVisibilityProvider>
          ) : null}
        </DrawerContent>
      </Drawer>
      {taskArchiveDialog}
    </>
  );
}
