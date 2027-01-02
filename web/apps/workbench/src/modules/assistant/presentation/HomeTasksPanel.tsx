import { AssistantNeedsYouSection } from "./AssistantNeedsYouSection";
import { useNeedsYouItems } from "./useNeedsYouItems";
import {
  foldNeedsYouItems,
  formatNeedsYouItemTitle,
  needsYouRowKey,
  type NeedsYouItem,
} from "../domain/needsYouItems";
import {
  ASSISTANT_HOME_LAYOUT_STORAGE_KEY,
  readHomeTaskSectionsCollapsed,
  revealHomeTaskSectionEphemerally,
  toggleHomeTaskSectionCollapsed,
  type HomeTaskSectionKind,
  type HomeTaskSectionsCollapsedState,
} from "../domain/rightRailTabOrder";
import "./assistant.css";
import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref, type TransitionEvent as ReactTransitionEvent } from "react";
import { subscribe } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { toast } from "@dokod/ui-system/components/sonner";
import { TooltipOncePerVisitProvider } from "@dokod/ui-system/components/tooltip";
import {
  ChevronDownIcon,
  TaskIcon,
} from "@dokod/ui-system/icons";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { RunningBars } from "../../../shared/RunningBars";
import { StopTaskConfirmPopover, togglePendingTaskStop, type PendingTaskStop } from "../../../shared/StopTaskConfirmPopover";
import { ListLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { useDetachedCallback } from "../../../shared/useDetachedCallback";
import { useNeedsYouTasks } from "../../../shared/needsYouTasks";
import { usePaneVisibility, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { taskHandoffMention } from "./TaskPeekCard";
import { HomeTaskLoadMore } from "./HomeTaskListPaging";
import { ArchiveAllCompletedAction, LiveOverviewAction } from "./HomeTasksHeaderActions";
import { useMarkWaitDone } from "./useMarkWaitDone";
import { useTaskArchive } from "./useTaskArchive";
import { agentRefKey } from "../../agent-management/contract";
import { requestAgentSpotlight } from "../../../shared/agentSpotlight";
import { requestWorkspaceSpotlight } from "../../../shared/workspaceSpotlight";
import { IWorkspaceLiveThreads, isThreadWorking } from "../../workspaces/contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import {
  IAgentWorkbench,
  errorMessage,
  isWorkThreadVisible,
  listThreads,
  progressTimeLabel,
  workbenchSidebarScopeKey,
} from "../../agent/contract";
import { IDriveItemViewer } from "../../drive/contract";
import { scheduleDeferredWhenVisible } from "../../../shared/deferredForegroundTask";
import { IWebPreview } from "../../web-preview/contract";
import {
  acknowledgeHomeTaskUnread,
  homeTasksUnreadStore,
  markHomeTaskPeekRead,
  resolveHomeTaskPeekReadToken,
} from "../domain/homeTasksUnread";
import { shouldDismissHomeTaskUnreadOnHover } from "../domain/homeTaskRowState";
import {
  canArchiveAsTask,
  countUnlistedActiveTasks,
  countUnlistedTasks,
  resolveHomeTaskSectionDisplayCount,
} from "../domain/homeTasksOrder";
import { shouldShowLiveOverview } from "../domain/homeTasksProjection";
import {
  AssistantPanelHeaderActions,
  useAssistantPanelActiveTab,
  useAssistantPanelHeaderContext,
  useAssistantPanelVisible,
} from "./AssistantHomeLayout";
import {
  IAssistantInbox,
  IAssistantService,
  ILocalGitDiffDrawer,
  IPullRequestViewerService,
} from "../contract";
import {
  TaskHeightRowSlot,
  TaskHeightSectionSlot,
  useHeightPresenceList,
  useHeightPresenceSection,
  type HeightPresenceItem,
} from "./HomeTasksHeightMotion";
import {
  HomeTasksTabVisibilityDriver,
  TASK_LOCATE_HIGHLIGHT_DURATION_MS,
  TASK_LOCATE_RAIL_SETTLE_DELAY_MS,
  type PendingHomeTaskLocate,
} from "./HomeTasksTabVisibilityDriver";
import { useRailScrollFade } from "./useRailScrollFade";
import { TASK_PEEK_OVERLAY_BOUNDARY } from "../domain/taskPeekActions";
import type { ArchiveUndoPrompt } from "../domain/archiveUndo";
import { ArchivedRowNotice, useArchivedRows, withArchivedRows, type ArchivePress } from "./ArchivedRows";
import {
  EMPTY_PEEK_DATA,
  HomeTasksElapsedClockContext,
  createHomeTasksElapsedClock,
} from "./TaskPeekCard";
import { preloadTaskDetailDrawers } from "./WorkbenchTaskDetailDrawersGate";
import {
  preloadTaskDetailConfiguration,
  preloadTaskLiveWallPanel,
  recordTaskListPointerY,
  type HomeTaskEntry,
} from "./homeTaskRailShared";
import { HomeTaskCard, TaskCardsList } from "./HomeTaskCard";
import { HomeTaskRow, type HomeTaskRowActions } from "./HomeTaskRow";
import { HomeTaskRailContextMenu, HomeTaskRailTooltipHost } from "./HomeTaskRailContextMenu";
import { HomeTaskRailPeekHost } from "./HomeTaskRailPeekHost";
import { useHomeTaskArtifactActions } from "./useHomeTaskArtifactActions";
import { useHomeTaskHoverPeek } from "./useHomeTaskHoverPeek";
import { useHomeTaskListKeyboard } from "./useHomeTaskListKeyboard";
import { useHomeTaskNeedsYouActions } from "./useHomeTaskNeedsYouActions";
import { useHomeTaskRailProjection } from "./useHomeTaskRailProjection";

export interface HomeTaskRailLocateOptions {
  readonly settleDelayMs?: number;
}

export type HomeTaskRailLocator = (
  threadId: string,
  options?: HomeTaskRailLocateOptions,
) => boolean;

/** `--duration-tactile`, the fade of `.dokod-row-collapse__inner`. */
const ARCHIVING_ROW_FADE_MS = 120;

const homeTaskEntryId = (entry: HomeTaskEntry) => entry.thread.id;

export const HomeTasksPanel = memo(function HomeTasksPanel({
  locateTaskRef,
  locatingTaskId,
  onSelectThread,
  onLocateInConversation,
  onLocateNeedsYouItem,
  onCloseDetail,
}: {
  locateTaskRef?: Ref<HomeTaskRailLocator | null>;
  locatingTaskId?: string;
  onSelectThread(threadId: string): void;
  onLocateInConversation?(threadId: string): void;
  onLocateNeedsYouItem(item: NeedsYouItem, options?: { readonly customAnswer?: boolean }): void;
  onCloseDetail(): void;
}) {
  const { locale, t } = useDokodI18n();
  const panelHeader = useAssistantPanelHeaderContext();
  const panelVisible = useAssistantPanelVisible();
  const activePanelTab = useAssistantPanelActiveTab();
  const homeVisible = usePaneVisibility();
  const assistant = useService(IAssistantService);
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const localGitDiff = useService(ILocalGitDiffDrawer);
  const sidebar = useService(ICompanionSidebar);
  const driveViewer = useService(IDriveItemViewer);
  const webPreview = useService(IWebPreview);
  const workbench = useService(IAgentWorkbench);
  const liveThreads = useService(IWorkspaceLiveThreads);
  const liveOverviewOpen = useVisibleSnapshot(liveThreads.store, homeVisible).open;
  const inboxState = useVisibleSnapshot(inbox.store, homeVisible);
  const homeVisibleRef = useRef(homeVisible);
  homeVisibleRef.current = homeVisible;
  const panelHeaderRef = useRef(panelHeader);
  panelHeaderRef.current = panelHeader;
  const getIsTasksTabVisible = useCallback(
    () =>
      Boolean(
        homeVisibleRef.current &&
          panelHeaderRef.current &&
          panelHeaderRef.current.getPanelVisible() &&
          panelHeaderRef.current.getActiveTab() === "tasks",
      ),
    [],
  );
  const assistantState = useVisibleSnapshot(assistant.store, homeVisible);
  const handoffsState = useVisibleSnapshot(assistant.handoffs.store, homeVisible);
  const workbenchState = useVisibleSnapshot(workbench.store, homeVisible);
  const viewState = useVisibleSnapshot(workbench.view.store, homeVisible);
  const progressState = useVisibleSnapshot(workbench.taskProgress.store, homeVisible);
  const unreadState = useVisibleSnapshot(homeTasksUnreadStore, homeVisible);
  const needsYouItems = useNeedsYouItems({ visible: homeVisible && panelVisible });
  const [needsYouExpanded, setNeedsYouExpanded] = useState(false);
  const needsYouFolded = useMemo(
    () => foldNeedsYouItems(needsYouItems, { expanded: needsYouExpanded }),
    [needsYouExpanded, needsYouItems],
  );
  const needsYouByKey = useMemo(
    () => new Map(needsYouFolded.visible.map((item) => [needsYouRowKey(item), item])),
    [needsYouFolded],
  );
  const needsYouByKeyRef = useRef(needsYouByKey);
  needsYouByKeyRef.current = needsYouByKey;
  const needsYouItemsRef = useRef(needsYouItems);
  needsYouItemsRef.current = needsYouItems;
  const needsYouTasks = useNeedsYouTasks();
  const needsYouTasksRef = useRef(needsYouTasks);
  needsYouTasksRef.current = needsYouTasks;
  const isAnyRightDrawerOpen = useCallback(
    () =>
      Boolean(
        inbox.store.selectedId ||
          pullRequestViewer.store.active ||
          inbox.store.preview ||
          localGitDiff.store.open ||
          (sidebar.store.scopeKey && sidebar.store.open) ||
          workbench.store.taskDrawerThreadId ||
          liveThreads.store.open,
      ),
    [inbox, liveThreads, localGitDiff, pullRequestViewer, sidebar, workbench],
  );

  const [pendingStop, setPendingStop] = useState<PendingTaskStop | null>(null);
  const requestStopTask = useCallback(
    (threadId: string, control: Element) => setPendingStop(togglePendingTaskStop(threadId, control)),
    [],
  );
  const [collapsedSections, setCollapsedSections] =
    useState<HomeTaskSectionsCollapsedState>(() =>
      readHomeTaskSectionsCollapsed(),
    );
  const waitingCollapsed = collapsedSections.waiting;
  const activeCollapsed = collapsedSections.active;
  const doneCollapsed = collapsedSections.completed;
  const collapsedSectionsRef = useRef(collapsedSections);
  collapsedSectionsRef.current = collapsedSections;
  const toggleTaskSectionCollapsed = useCallback((section: HomeTaskSectionKind) => {
    const next = toggleHomeTaskSectionCollapsed(
      collapsedSectionsRef.current,
      section,
    );
    collapsedSectionsRef.current = next;
    setCollapsedSections(next);
  }, []);
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== ASSISTANT_HOME_LAYOUT_STORAGE_KEY) return;
      const next = readHomeTaskSectionsCollapsed();
      if (
        next.waiting === collapsedSectionsRef.current.waiting &&
        next.active === collapsedSectionsRef.current.active &&
        next.completed === collapsedSectionsRef.current.completed
      ) {
        return;
      }
      collapsedSectionsRef.current = next;
      setCollapsedSections(next);
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);
  const [exitingIds, setExitingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [recentlyArchivedIds, setRecentlyArchivedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [recentlyCompletedIds, setRecentlyCompletedIds] = useState<ReadonlySet<string>>(() => new Set());
  const defaultCardElementByIdRef = useRef<Map<string, HTMLElement>>(new Map());
  const selectedThreadIdRef = useRef<string | null>(workbench.store.taskDrawerThreadId || null);
  const syncSelectedCardAttr = useCallback((threadId: string | null, selected: boolean) => {
    if (!threadId) return;
    const node = defaultCardElementByIdRef.current.get(threadId);
    if (!node) return;
    node.ariaCurrent = selected ? "true" : null;
    if (selected) node.setAttribute("data-selected", "true");
    else node.removeAttribute("data-selected");
  }, []);
  const registerCardElement = useCallback((threadId: string, node: HTMLElement) => {
    defaultCardElementByIdRef.current.set(threadId, node);
    node.ariaCurrent = selectedThreadIdRef.current === threadId ? "true" : null;
    if (selectedThreadIdRef.current === threadId) {
      node.setAttribute("data-selected", "true");
    } else {
      node.removeAttribute("data-selected");
    }
  }, []);
  const resolveCardElement = useCallback(
    (threadId: string) => defaultCardElementByIdRef.current.get(threadId) ?? null,
    [],
  );
  const pendingFocusRafRef = useRef<number | null>(null);
  const exitTimersRef = useRef<Map<string, number>>(new Map());
  const recentlyArchivedTimersRef = useRef<Map<string, number>>(new Map());
  const completedTimersRef = useRef<Map<string, number>>(new Map());
  const [locateRequest, setLocateRequest] = useState<PendingHomeTaskLocate | null>(null);
  const locateNonceRef = useRef(0);
  const handledLocateNonceRef = useRef(0);
  const locatedCardRef = useRef<HTMLElement | null>(null);
  const locateHighlightTimerRef = useRef<number | null>(null);

  const clearLocatedHighlight = useCallback(() => {
    if (locateHighlightTimerRef.current !== null) {
      window.clearTimeout(locateHighlightTimerRef.current);
      locateHighlightTimerRef.current = null;
    }
    if (locatedCardRef.current) {
      locatedCardRef.current.removeAttribute("data-locate-highlight");
      locatedCardRef.current = null;
    }
  }, []);

  const triggerCardHighlight = useCallback(
    (card: HTMLElement) => {
      clearLocatedHighlight();
      card.removeAttribute("data-locate-highlight");
      void card.offsetWidth;
      card.setAttribute("data-locate-highlight", "true");
      locatedCardRef.current = card;
      locateHighlightTimerRef.current = window.setTimeout(() => {
        locateHighlightTimerRef.current = null;
        if (locatedCardRef.current === card) {
          locatedCardRef.current = null;
        }
        card.removeAttribute("data-locate-highlight");
      }, TASK_LOCATE_HIGHLIGHT_DURATION_MS);
    },
    [clearLocatedHighlight],
  );

  const lastTaskUndoKey = useRef<string | null>(null);
  const displayedRowIdsRef = useRef<readonly string[]>([]);
  const { rows: archivedRows, show: showArchivedRow, hold: holdArchivedRow } = useArchivedRows<HomeTaskEntry>();
  const [archivingRowId, setArchivingRowId] = useState<string | null>(null);
  useEffect(() => {
    if (archivingRowId === null) return;
    const timer = window.setTimeout(() => setArchivingRowId(null), ARCHIVING_ROW_FADE_MS);
    return () => window.clearTimeout(timer);
  }, [archivingRowId]);

  const clearRecentlyArchived = useCallback((threadIds: readonly string[]) => {
    if (threadIds.length === 0) return;
    for (const threadId of threadIds) {
      inbox.archiveUndo.withdraw(`task:${threadId}`);
      const existingTimer = recentlyArchivedTimersRef.current.get(threadId);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        recentlyArchivedTimersRef.current.delete(threadId);
      }
    }
    setRecentlyArchivedIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const threadId of threadIds) {
        if (next.delete(threadId)) changed = true;
      }
      return changed ? next : prev;
    });
  }, [inbox]);

  const {
    actions: taskArchive,
    dialog: taskArchiveDialog,
    confirmOpen: archiveConfirmOpen,
  } = useTaskArchive(workbench, {
    onBeforeUnarchive: clearRecentlyArchived,
    interactionBoundary: TASK_PEEK_OVERLAY_BOUNDARY,
  });

  const {
    homeComputers,
    workspaceEnvironmentById,
    workbenchThreadById,
    allHandoffs,
    entries,
    activeEntries: allActiveEntries,
    completedEntries,
    unpinnedCompletedEntries,
    entryById,
    entryByIdRef,
    peekSnapshot,
    peekByThreadId,
    topWarmupKey,
    newestRunningStartedAtMs,
    computeCardDerived,
    cardDerivedByThreadId,
    resolveUnlistedPeek,
  } = useHomeTaskRailProjection({
    showRouterThreads: viewState.showRouterThreads,
    homeVisible,
    assistantState,
    handoffsState,
    inboxState,
    workbench,
    workbenchState,
    progressState,
    unreadState,
    locale,
    t,
  });

  // A Task stopped on a question or setup request shows once, in "Needs you", until that is settled.
  // Other waiting Tasks form their own "Waiting on you" section; "In progress" holds only running/stopping Tasks.
  const waitingEntries = useMemo(
    () => allActiveEntries.filter(({ status, thread }) => status === "waiting" && !needsYouTasks.taskIds.has(thread.id)),
    [allActiveEntries, needsYouTasks],
  );
  const activeEntries = useMemo(
    () => allActiveEntries.filter(({ status }) => status !== "waiting"),
    [allActiveEntries],
  );
  const unlistedNeedsYouCount = [...needsYouTasks.taskIds].filter((id) => !entryById.has(id)).length;

  const listedRowIds = useMemo(
    () =>
      new Set([
        ...needsYouByKey.keys(),
        ...[...waitingEntries, ...activeEntries, ...completedEntries].map(homeTaskEntryId),
      ]),
    [activeEntries, completedEntries, needsYouByKey, waitingEntries],
  );
  const dismissUnreadOnHover = useCallback(
    (threadId: string) => {
      const entry = entryByIdRef.current.get(threadId);
      if (
        !entry ||
        !shouldDismissHomeTaskUnreadOnHover({
          status: entry.status,
          unreadDone: entry.unreadDone,
          peekRead: Boolean(entry.peekRead),
        })
      ) {
        return;
      }
      markHomeTaskPeekRead(threadId, resolveHomeTaskPeekReadToken(entry.thread));
      if (entry.thread.progress?.canMarkDone) {
        void workbench.taskProgress.markDone(entry.thread, true);
      }
    },
    [entryByIdRef, workbench],
  );
  const handleRowSettled = useCallback(
    (rowId: string) => {
      const needsYouItem = needsYouByKeyRef.current.get(rowId);
      const threadId = needsYouItem ? needsYouItem.taskThreadId : rowId;
      if (!threadId) return;
      dismissUnreadOnHover(threadId);
      workbench.taskProgress.refreshPreview(threadId);
      preloadTaskDetailDrawers();
      preloadTaskDetailConfiguration();
      workbench.prefetchThread(threadId);
    },
    [dismissUnreadOnHover, needsYouByKeyRef, workbench],
  );
  const readTaskDrawerOpenSeq = useCallback(() => workbench.store.taskDrawerOpenSeq, [workbench]);
  const {
    contextMenu,
    menuThreadId,
    menuThreadIdRef,
    peekController,
    hoverCoordinator,
    rowTooltip,
    lastPointerRef,
    suspendedPeekRef,
    sharedThreadPeek,
    isPeekHeldOpen,
    clearRowTooltip,
    clearRowTooltipForCard,
    syncRowTooltipFromAnchor,
    clearPeekTimers,
    clearSuspendedPeek,
    clearSuspendVerifyRaf,
    dismissPeekAndRowTooltip,
    suspendPeekForDrawer,
    handleCardPeekCancelOpen,
    handlePeekCancelClose,
    handlePeekRequestOpen,
    handlePeekClose,
    handlePeekRequestClose,
    handlePeekBridgePointer,
    handleOpenContextMenu,
    handleCloseContextMenu,
    handleDismissContextMenu,
    handleLeftControlFocus,
    handlePullRequestOpen,
    handleRowTooltipPointerOver,
    handleRowTooltipPointerOut,
    handleRowTooltipFocus,
    handleRowTooltipBlur,
    handleRowTooltipKeyDown,
    handlePeekScroll,
  } = useHomeTaskHoverPeek({
    homeVisible,
    waitingCollapsed,
    activeCollapsed,
    doneCollapsed,
    confirmDialogOpen: pendingStop !== null || archiveConfirmOpen,
    listedRowIds,
    onRowSettled: handleRowSettled,
    resolveCardElement,
    isAnyRightDrawerOpen,
    assistant,
    driveViewer,
    readTaskDrawerOpenSeq,
  });

  const unregisterCardElement = useCallback(
    (threadId: string, node: HTMLElement) => {
      if (defaultCardElementByIdRef.current.get(threadId) === node) {
        defaultCardElementByIdRef.current.delete(threadId);
      }
      clearRowTooltipForCard(node);
    },
    [clearRowTooltipForCard],
  );

  useEffect(() => {
    const exitTimers = exitTimersRef.current;
    const recentlyArchivedTimers = recentlyArchivedTimersRef.current;
    const completedTimers = completedTimersRef.current;
    return () => {
      clearLocatedHighlight();
      if (pendingFocusRafRef.current !== null) {
        window.cancelAnimationFrame(pendingFocusRafRef.current);
        pendingFocusRafRef.current = null;
      }
      if (lastTaskUndoKey.current) inbox.archiveUndo.withdraw(lastTaskUndoKey.current);
      for (const timer of exitTimers.values()) window.clearTimeout(timer);
      exitTimers.clear();
      for (const timer of recentlyArchivedTimers.values()) window.clearTimeout(timer);
      recentlyArchivedTimers.clear();
      for (const timer of completedTimers.values()) window.clearTimeout(timer);
      completedTimers.clear();
    };
  }, [clearLocatedHighlight, inbox]);

  useEffect(() => {
    const applySelection = () => {
      const next = workbench.store.taskDrawerThreadId || null;
      const prev = selectedThreadIdRef.current;
      if (prev === next) return;
      selectedThreadIdRef.current = next;
      syncSelectedCardAttr(prev, false);
      syncSelectedCardAttr(next, true);
      if (next) {
        hoverCoordinator.cancelPendingOpen(undefined, undefined, true);
        clearLocatedHighlight();
        acknowledgeHomeTaskUnread(next);
      }
    };
    applySelection();
    return subscribe(workbench.store, applySelection);
  }, [clearLocatedHighlight, hoverCoordinator, syncSelectedCardAttr, workbench]);

  const isTasksRailVisible = Boolean(
    homeVisible && (!panelHeader || (panelVisible && activePanelTab === "tasks")),
  );

  const tasksListActive =
    isTasksRailVisible ||
    (homeVisible && (Boolean(workbenchState.taskDrawerThreadId) || liveOverviewOpen));

  useEffect(() => {
    workbench.taskProgress.setListVisible?.(tasksListActive);
    return () => {
      workbench.taskProgress.setListVisible?.(false);
    };
  }, [tasksListActive, workbench]);

  useEffect(() => {
    if (tasksListActive) {
      workbench.taskProgress.activate();
      return;
    }
    if (panelHeader || !homeVisible || !panelVisible || !assistantState.homeReady) return;
    return scheduleDeferredWhenVisible(800, () => {
      workbench.taskProgress.activateCounts();
    });
  }, [assistantState.homeReady, homeVisible, panelHeader, panelVisible, tasksListActive, workbench]);

  const assistantSettledForDone =
    assistantState.homeReady || assistantState.phase !== "loading";

  useEffect(() => {
    if (!tasksListActive || !assistantSettledForDone) return;
    if (!workbench.taskProgress.store.sections.completed.loaded) {
      void workbench.taskProgress.loadMore("completed");
    }
  }, [assistantSettledForDone, tasksListActive, workbench]);

  const sidebarScopeKey = workbenchSidebarScopeKey({
    surface: workbenchState.surface,
    assistantThreadId: workbenchState.assistantThreadId,
  });

  const { handleOpenArtifact, handleOpenDeliverable } = useHomeTaskArtifactActions({
    entryById,
    workbenchThreadById,
    homeComputers,
    peekByThreadId,
    sidebarScopeKey,
    t,
    dismissPeekAndRowTooltip,
    suspendPeekForDrawer,
    onSelectThread,
    driveViewer,
    localGitDiff,
    sidebar,
    webPreview,
    workbench,
  });

  const baselineReadyRef = useRef(false);
  const baselineAtMsRef = useRef<number>(Date.now());
  const seenActiveIdsRef = useRef<Set<string>>(new Set());
  const seenCompletedAtRef = useRef<Map<string, string>>(new Map());
  const sectionsLoaded =
    progressState.sections.active.loaded && progressState.sections.completed.loaded;

  useEffect(() => {
    if (!baselineReadyRef.current) {
      for (const entry of entries) {
        if (entry.archived) continue;
        if (entry.isCompleted) {
          seenCompletedAtRef.current.set(entry.thread.id, entry.lastActivityAt);
        } else {
          seenActiveIdsRef.current.add(entry.thread.id);
        }
      }
      if (sectionsLoaded) {
        baselineReadyRef.current = true;
        baselineAtMsRef.current = Date.now();
      }
      return;
    }

    for (const entry of entries) {
      const id = entry.thread.id;
      if (entry.archived) {
        seenActiveIdsRef.current.delete(id);
        continue;
      }

      if (entry.isCompleted) {
        const prevAt = seenCompletedAtRef.current.get(id);
        const wasActive = seenActiveIdsRef.current.has(id);
        const activityMs = Date.parse(entry.lastActivityAt);
        const finishedAfterBaseline =
          Number.isFinite(activityMs) && activityMs >= baselineAtMsRef.current - 2_000;
        const newlyCompleted =
          (prevAt === undefined && (wasActive || finishedAfterBaseline)) ||
          (prevAt !== undefined &&
            entry.lastActivityAt !== prevAt &&
            (wasActive || finishedAfterBaseline));
        seenCompletedAtRef.current.set(id, entry.lastActivityAt);
        seenActiveIdsRef.current.delete(id);
        if (newlyCompleted && entry.status === "done") {
          setRecentlyCompletedIds((prev) => {
            if (prev.has(id)) return prev;
            const next = new Set(prev);
            next.add(id);
            return next;
          });
          const prevTimer = completedTimersRef.current.get(id);
          if (prevTimer !== undefined) window.clearTimeout(prevTimer);
          completedTimersRef.current.set(
            id,
            window.setTimeout(() => {
              completedTimersRef.current.delete(id);
              setRecentlyCompletedIds((prev) => {
                if (!prev.has(id)) return prev;
                const next = new Set(prev);
                next.delete(id);
                return next;
              });
            }, 950),
          );
        }
        continue;
      }

      seenActiveIdsRef.current.add(id);
    }
  }, [entries, sectionsLoaded]);

  const { cursor: activeCursor, ids: activeIds } = progressState.sections.active;
  const unlistedActive = countUnlistedActiveTasks(
    { cursor: activeCursor, threads: listThreads(activeIds, workbenchState.threadsById) },
    progressState.counts,
  );

  const onSelectThreadRef = useRef(onSelectThread);
  onSelectThreadRef.current = onSelectThread;
  const handleSelectThreadStable = useCallback(
    (threadId: string) => {
      clearLocatedHighlight();
      onSelectThreadRef.current(threadId);
    },
    [clearLocatedHighlight],
  );
  const handlePrefetchThreadStable = useCallback(
    (threadId: string) => workbench.prefetchThread(threadId),
    [workbench],
  );

  const handleOpenAgent = useCallback(
    (computerId: string, agentKey: string) => {
      if (!computerId || !agentKey) return;
      playUiSound("tick");
      requestAgentSpotlight(agentRefKey({ computerId, agentKey }));
      void workbench.restoreLocation({ surface: "computers" });
    },
    [workbench],
  );

  const handleOpenWorkspace = useCallback(
    (computerId: string) => {
      if (!computerId) return;
      playUiSound("tick");
      requestWorkspaceSpotlight(computerId);
      void workbench.restoreLocation({ surface: "workspaces" });
    },
    [workbench],
  );

  const markRecentlyArchived = useCallback((threadIds: readonly string[]) => {
    if (threadIds.length === 0) return;
    setRecentlyArchivedIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const id of threadIds) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    for (const id of threadIds) {
      const prevTimer = recentlyArchivedTimersRef.current.get(id);
      if (prevTimer !== undefined) window.clearTimeout(prevTimer);
      recentlyArchivedTimersRef.current.set(
        id,
        window.setTimeout(() => {
          recentlyArchivedTimersRef.current.delete(id);
          setRecentlyArchivedIds((prev) => {
            if (!prev.has(id)) return prev;
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        }, 1500),
      );
    }
  }, []);

  const handleToggleArchive = useCallback(
    (threadId: string, currentlyArchived: boolean, press?: ArchivePress) => {
      const entry = entryByIdRef.current.get(threadId);
      if (!entry || !canArchiveAsTask(entry.thread)) return false;
      const undoKey = `task:${threadId}`;
      const pendingExit = exitTimersRef.current.get(threadId);
      if (pendingExit !== undefined) {
        window.clearTimeout(pendingExit);
        exitTimersRef.current.delete(threadId);
      }
      const settleExit = () => {
        setExitingIds((prev) => {
          if (!prev.has(threadId)) return prev;
          const next = new Set(prev);
          next.delete(threadId);
          return next;
        });
      };
      if (currentlyArchived) {
        inbox.archiveUndo.withdraw(undoKey);
        settleExit();
        void taskArchive.unarchive([threadId]);
        return false;
      }

      let prompt: ArchiveUndoPrompt | undefined;
      let archived: Promise<readonly string[]> | undefined;
      let archiveSettled = false;
      const commitArchive = () => {
        exitTimersRef.current.delete(threadId);
        // With a prompt the row stays, and collapses only when that closes.
        if (!prompt) markRecentlyArchived([threadId]);
        settleExit();
        archived = taskArchive.archive([threadId], { quiet: prompt !== undefined });
        void archived.then((archivedIds) => {
          archiveSettled = true;
          if (archivedIds.length === 0) {
            prompt?.close();
            inbox.archiveUndo.withdraw(undoKey);
          }
        });
        if (selectedThreadIdRef.current === threadId) {
          onCloseDetail();
        }
      };

      const startArchive = () => {
        if (peekController.getThreadId() === threadId) {
          dismissPeekAndRowTooltip();
        }
        // As before, the shortcut restores the most recent task. Each visible prompt owns its own undo.
        if (lastTaskUndoKey.current) inbox.archiveUndo.withdraw(lastTaskUndoKey.current);
        lastTaskUndoKey.current = undoKey;
        let undone = false;
        const undo = () => {
          if (undone) return false;
          const exitTimer = exitTimersRef.current.get(threadId);
          if (exitTimer !== undefined) {
            window.clearTimeout(exitTimer);
            exitTimersRef.current.delete(threadId);
            settleExit();
            return true;
          }
          if (!archived || (archiveSettled && !entryByIdRef.current.get(threadId)?.archived)) {
            prompt?.close();
            return false;
          }
          undone = true;
          // Reopening overtakes an archive still on its way to the server unless it waits for it.
          void archived.then((archivedIds) => {
            if (archivedIds.length > 0) void taskArchive.unarchive([threadId], { fromUndo: true });
            prompt?.close();
          });
          return true;
        };
        inbox.archiveUndo.offer(undoKey, undo);
        prompt = press && showArchivedRow(
          press,
          {
            id: threadId,
            item: entry,
            orderedIds: displayedRowIdsRef.current,
          },
          () => {
            inbox.archiveUndo.withdraw(undoKey);
            if (undo()) playUiSound("tick");
          },
        );
        if (prompt && !prefersReducedMotion()) setArchivingRowId(threadId);
        if (prompt || prefersReducedMotion()) {
          commitArchive();
          return;
        }
        setExitingIds((prev) => {
          if (prev.has(threadId)) return prev;
          const next = new Set(prev);
          next.add(threadId);
          return next;
        });
        exitTimersRef.current.set(threadId, window.setTimeout(commitArchive, 180));
      };

      const hasActiveRun =
        entry.thread.currentRunState === "pending" ||
        entry.thread.currentRunState === "running" ||
        entry.thread.currentRunState === "cancel_requested";
      const isWaitingLater =
        entry.status === "waiting" &&
        !hasActiveRun &&
        !needsYouTasksRef.current.taskIds.has(entry.thread.id);
      return taskArchive.confirmThen(entry.status, startArchive, {
        skipWaitingConfirm: isWaitingLater,
      });
    },
    [dismissPeekAndRowTooltip, inbox, markRecentlyArchived, onCloseDetail, peekController, showArchivedRow, taskArchive],
  );

  const handleTogglePinned = useCallback(
    (threadId: string) => {
      playUiSound("tick");
      void workbench.toggleThreadPinned(threadId);
    },
    [workbench],
  );

  const handleHandoffTask = useCallback(
    (threadId: string, title: string) => {
      const mention = taskHandoffMention(threadId, title);
      if (!mention) return;
      playUiSound("tick");
      assistant.stageMention(mention);
    },
    [assistant],
  );

  const {
    handleQuoteNeedsYou,
    needsYouHandoffMention,
    handleLocateNeedsYou,
    handleAnswerNeedsYou,
    handleAnswerNeedsYouInConversation,
    isNeedsYouDismissing,
    handleDismissNeedsYou,
  } = useHomeTaskNeedsYouActions({
    needsYouByKeyRef,
    visible: homeVisible,
    onLocateNeedsYouItem,
    t,
  });

  const handleStopTask = useCallback(
    (threadId: string) => {
      playUiSound("tick");
      void workbench
        .stopThread(threadId)
        .then((outcome) => {
          if (outcome === "already_ended") {
            toast(t("agent.conversation.taskTrace.alreadyEndedToast"));
            return;
          }
          toast.success(t("agent.conversation.taskTrace.stopRequestedToast"));
        })
        .catch((error: unknown) => {
          toast.error(errorMessage(error, t("agent.conversation.taskTrace.stopFailed")));
        });
    },
    [t, workbench],
  );
  const unpinnedCompletedEntriesRef = useRef(unpinnedCompletedEntries);
  unpinnedCompletedEntriesRef.current = unpinnedCompletedEntries;
  const handleArchiveAllCompleted = useCallback(() => {
    const ids = unpinnedCompletedEntriesRef.current.map((entry) => entry.thread.id);
    if (ids.length === 0) {
      toast(t("assistant.tasksRail.toast.noCompletedToArchive"));
      return;
    }
    markRecentlyArchived(ids);
    if (selectedThreadIdRef.current && ids.includes(selectedThreadIdRef.current)) {
      onCloseDetail();
    }
    void taskArchive.archive(ids);
  }, [markRecentlyArchived, onCloseDetail, t, taskArchive]);

  const listError =
    entries.length === 0 && !progressState.sections.active.cursor && !progressState.sections.completed.cursor
      ? progressState.sections.active.error || progressState.sections.completed.error
      : "";
  const initialLoading =
    entries.length === 0 &&
    !listError &&
    (!progressState.sections.active.loaded ||
      !progressState.sections.completed.loaded);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollElRef = useRef<HTMLDivElement | null>(null);
  const handleOpenLiveOverview = useCallback(() => {
    if (selectedThreadIdRef.current) onCloseDetail();
    preloadTaskLiveWallPanel();
    liveThreads.openWall();
  }, [liveThreads, onCloseDetail]);
  const scrollLayoutKey = `${initialLoading ? 1 : 0}:${listError ? 1 : 0}:${waitingEntries.length}:${activeEntries.length}:${completedEntries.length}:${progressState.sections.active.cursor}:${progressState.sections.completed.cursor}`;
  const {
    ref: setScrollElRef,
    sync: syncScrollFade,
    syncOnScroll: syncScrollFadeOnScroll,
  } = useRailScrollFade(scrollLayoutKey, scrollElRef);

  const handleRevealTransitionEnd = useCallback(
    (event: ReactTransitionEvent<HTMLDivElement>) => {
      if (event.target === event.currentTarget && event.propertyName === "grid-template-rows") {
        syncScrollFade();
      }
    },
    [syncScrollFade],
  );

  const waitingEntriesRef = useRef(waitingEntries);
  waitingEntriesRef.current = waitingEntries;
  const activeEntriesRef = useRef(activeEntries);
  activeEntriesRef.current = activeEntries;
  const completedEntriesRef = useRef(completedEntries);
  completedEntriesRef.current = completedEntries;
  const exitingIdsRef = useRef(exitingIds);
  exitingIdsRef.current = exitingIds;

  const locateTaskInRail = useCallback<HomeTaskRailLocator>(
    (targetThreadId, options) => {
      if (!targetThreadId) return false;
      if (
        entryByIdRef.current.get(targetThreadId)?.archived ||
        exitingIdsRef.current.has(targetThreadId)
      ) {
        return false;
      }
      const inWaiting = waitingEntriesRef.current.some((entry) => entry.thread.id === targetThreadId);
      const inActive =
        !inWaiting &&
        activeEntriesRef.current.some((entry) => entry.thread.id === targetThreadId);
      const inCompleted =
        !inWaiting &&
        !inActive &&
        completedEntriesRef.current.some((entry) => entry.thread.id === targetThreadId);
      const needsYouItem =
        inWaiting || inActive || inCompleted
          ? undefined
          : needsYouItemsRef.current.find((item) => item.taskThreadId === targetThreadId);
      if (!inWaiting && !inActive && !inCompleted && !needsYouItem) {
        return false;
      }

      dismissPeekAndRowTooltip();
      const rowId = needsYouItem ? needsYouRowKey(needsYouItem) : targetThreadId;
      if (needsYouItem) {
        if (!needsYouByKeyRef.current.has(rowId)) setNeedsYouExpanded(true);
      } else {
        const nextCollapsed = revealHomeTaskSectionEphemerally(
          collapsedSectionsRef.current,
          inWaiting ? "waiting" : inActive ? "active" : "completed",
        );
        if (nextCollapsed !== collapsedSectionsRef.current) {
          collapsedSectionsRef.current = nextCollapsed;
          setCollapsedSections(nextCollapsed);
        }
      }

      const nonce = ++locateNonceRef.current;
      const settleDelayMs =
        options?.settleDelayMs ??
        (!getIsTasksTabVisible() ? TASK_LOCATE_RAIL_SETTLE_DELAY_MS : 0);
      setLocateRequest({
        threadId: rowId,
        nonce,
        settleDelayMs,
        requestedAt: Date.now(),
      });
      return true;
    },
    [dismissPeekAndRowTooltip, getIsTasksTabVisible],
  );

  useImperativeHandle(locateTaskRef, () => locateTaskInRail, [locateTaskInRail]);

  const [elapsedClock] = useState(createHomeTasksElapsedClock);

  const liveOverviewOpenRef = useRef(liveOverviewOpen);
  liveOverviewOpenRef.current = liveOverviewOpen;
  const canPrefetchTaskPromptRef = useMemo(
    () => ({
      get current() {
        return (
          assistant.store.phase !== "loading" &&
          getIsTasksTabVisible() &&
          !selectedThreadIdRef.current &&
          !liveOverviewOpenRef.current
        );
      },
    }),
    [assistant, getIsTasksTabVisible],
  );

  const handleSyncScrollFadeStable = useCallback(() => {
    syncScrollFade();
  }, [syncScrollFade]);

  const needsYouVisibleCount = needsYouFolded.visible.length;
  useLayoutEffect(() => {
    handleSyncScrollFadeStable();
  }, [handleSyncScrollFadeStable, needsYouVisibleCount]);

  const needsYouSourceTitle = (item: NeedsYouItem): string => {
    const id = item.taskThreadId;
    if (!id) return "";
    return (
      entryById.get(id)?.thread.title?.trim() ||
      workbenchThreadById.get(id)?.title?.trim() ||
      allHandoffs.find((handoff) => handoff.taskThreadId === id)?.title.trim() ||
      ""
    );
  };

  const renderNeedsYouRow = (item: NeedsYouItem) => {
    const key = needsYouRowKey(item);
    const sourceTitle = needsYouSourceTitle(item);
    return (
      <HomeTaskCard
        key={key}
        threadId={key}
        needsYouKind={item.kind}
        title={formatNeedsYouItemTitle(item, t)}
        detail={sourceTitle ? t("assistant.needsYou.fromTask", { task: sourceTitle }) : undefined}
        restingTimeLabel={item.timestamp ? progressTimeLabel(item.timestamp) : ""}
        status="waiting"
        stopping={false}
        timeLabel=""
        peek={EMPTY_PEEK_DATA}
        prefetchPrompt={false}
        canPrefetchRef={canPrefetchTaskPromptRef}
        pinned={false}
        archived={false}
        isMenuOpen={false}
        workspaceLabel=""
        dismissing={isNeedsYouDismissing(item)}
        onDismiss={item.dismissible ? handleDismissNeedsYou : undefined}
        onRegisterCardElement={registerCardElement}
        onUnregisterCardElement={unregisterCardElement}
        onPeekRequestOpen={handlePeekRequestOpen}
        onPeekRequestClose={handlePeekRequestClose}
        onPeekCancelOpen={handleCardPeekCancelOpen}
        onPeekClose={handlePeekClose}
        onPeekDismiss={dismissPeekAndRowTooltip}
        onLeftControlFocus={handleLeftControlFocus}
        onPullRequestOpen={handlePullRequestOpen}
        onCloseContextMenu={handleCloseContextMenu}
        onSelectThread={handleLocateNeedsYou}
        locating={false}
        onLocateInConversation={handleLocateNeedsYou}
        onHandoffTask={handleQuoteNeedsYou}
        handoffMention={needsYouHandoffMention}
        onToggleArchive={handleToggleArchive}
        onStopTask={requestStopTask}
      />
    );
  };

  const markWaitDone = useMarkWaitDone(workbench);
  const handleMarkDone = useCallback(
    (threadId: string) => {
      const thread = workbench.store.threadsById[threadId];
      if (thread?.progress?.canMarkWaitDone) void markWaitDone([thread]);
    },
    [markWaitDone, workbench],
  );
  const rowActions = useMemo<HomeTaskRowActions>(
    () => ({
      canPrefetchRef: canPrefetchTaskPromptRef,
      onRegisterCardElement: registerCardElement,
      onUnregisterCardElement: unregisterCardElement,
      onPeekRequestOpen: handlePeekRequestOpen,
      onPeekRequestClose: handlePeekRequestClose,
      onPeekCancelOpen: handleCardPeekCancelOpen,
      onPeekClose: handlePeekClose,
      onPeekDismiss: dismissPeekAndRowTooltip,
      onLeftControlFocus: handleLeftControlFocus,
      onPullRequestOpen: handlePullRequestOpen,
      onOpenContextMenu: handleOpenContextMenu,
      onCloseContextMenu: handleCloseContextMenu,
      onSelectThread: handleSelectThreadStable,
      onLocateInConversation,
      onPrefetchThread: handlePrefetchThreadStable,
      onHandoffTask: handleHandoffTask,
      handoffMention: taskHandoffMention,
      onToggleArchive: handleToggleArchive,
      onMarkDone: handleMarkDone,
      onStopTask: requestStopTask,
    }),
    [
      canPrefetchTaskPromptRef,
      dismissPeekAndRowTooltip,
      handleCardPeekCancelOpen,
      handleCloseContextMenu,
      handleHandoffTask,
      handleLeftControlFocus,
      handleMarkDone,
      handleOpenContextMenu,
      handlePeekClose,
      handlePeekRequestClose,
      handlePeekRequestOpen,
      handlePrefetchThreadStable,
      handlePullRequestOpen,
      handleSelectThreadStable,
      handleToggleArchive,
      onLocateInConversation,
      registerCardElement,
      unregisterCardElement,
    ],
  );

  const renderRow = (
    { id, entry, phase }: HeightPresenceItem<HomeTaskEntry>,
    section: HomeTaskSectionKind,
    prefetchPrompt: boolean,
    finishExit: (id: string) => void,
    sectionExiting: boolean,
  ) => {
    const archivedRow = archivedRowById.get(id);
    const archiving = archivingRowId === id && archivedRow?.phase === "notice";
    if (archivedRow && !archiving && (archivedRow.phase === "notice" || (entryById.get(id)?.archived ?? true))) {
      return (
        <TaskHeightRowSlot
          key={id}
          itemId={id}
          phase={phase}
          onExitCompleteId={finishExit}
          onTransitionSettled={handleSyncScrollFadeStable}
        >
          <div className="dokod-home-tasks__row-slot-body">
            <ArchivedRowNotice row={archivedRow} onHold={holdArchivedRow} />
          </div>
        </TaskHeightRowSlot>
      );
    }
    const derived = cardDerivedByThreadId.get(id) ?? computeCardDerived(entry);
    const { workspaceComputerId } = derived.meta;
    return (
      <HomeTaskRow
        key={id}
        entry={entry}
        phase={phase}
        exitingGhost={sectionExiting || phase === "exiting" || archiving}
        waitingSection={section === "waiting"}
        completedSection={section === "completed"}
        derived={derived}
        peek={peekByThreadId.get(id) ?? EMPTY_PEEK_DATA}
        workspaceEnvironment={
          workspaceComputerId ? workspaceEnvironmentById.get(workspaceComputerId) : undefined
        }
        stopping={workbenchState.stoppingThreadIds.includes(id)}
        justCompleted={recentlyCompletedIds.has(id)}
        collapsing={exitingIds.has(id)}
        archiving={archiving}
        isMenuOpen={menuThreadId === id}
        locating={id === locatingTaskId}
        prefetchPrompt={prefetchPrompt}
        actions={rowActions}
        onExitCompleteId={finishExit}
        onTransitionSettled={handleSyncScrollFadeStable}
      />
    );
  };

  const { cursor, loaded, loading, error } = progressState.sections.completed;
  const completedList = useMemo(() => ({ cursor, loaded, loading, error }), [cursor, error, loaded, loading]);
  const loadAllCompleted = useCallback(
    () => void workbench.taskProgress.loadAll("completed"),
    [workbench],
  );
  const archiveAllAction =
    unpinnedCompletedEntries.length > 0 || cursor ? (
      <ArchiveAllCompletedAction
        listRef={rootRef}
        list={completedList}
        count={unpinnedCompletedEntries.length}
        onLoadAll={loadAllCompleted}
        onArchiveAll={handleArchiveAllCompleted}
      />
    ) : null;

  const liveOverviewRunningCount = useMemo(() => {
    if (progressState.sections.active.loaded) {
      return activeEntries.filter((entry) => entry.status === "running").length + unlistedActive.running;
    }
    const fallbackCount = Object.values(workbenchState.threadsById).filter(
      (thread) =>
        isThreadWorking(thread) &&
        isWorkThreadVisible(thread, viewState.showRouterThreads),
    ).length;
    return Math.max(fallbackCount, progressState.counts.working ?? 0);
  }, [
    activeEntries,
    progressState.counts.working,
    progressState.sections.active.loaded,
    unlistedActive.running,
    viewState.showRouterThreads,
    workbenchState.threadsById,
  ]);

  const archivedRowById = useMemo(() => new Map(archivedRows.map((row) => [row.id, row])), [archivedRows]);
  // A leaving row is left out, so that it collapses like any other row that left the list.
  const waitingRows = useMemo(
    () =>
      withArchivedRows(
        waitingEntries,
        archivedRows.filter((row) => row.phase !== "leaving" && !row.item.isCompleted && row.item.status === "waiting"),
        homeTaskEntryId,
      ),
    [archivedRows, waitingEntries],
  );
  const activeRows = useMemo(
    () =>
      withArchivedRows(
        activeEntries,
        archivedRows.filter((row) => row.phase !== "leaving" && !row.item.isCompleted && row.item.status !== "waiting"),
        homeTaskEntryId,
      ),
    [activeEntries, archivedRows],
  );
  const completedRows = useMemo(
    () =>
      withArchivedRows(
        completedEntries,
        archivedRows.filter((row) => row.phase !== "leaving" && row.item.isCompleted),
        homeTaskEntryId,
      ),
    [archivedRows, completedEntries],
  );
  displayedRowIdsRef.current = [...waitingRows, ...activeRows, ...completedRows].map(homeTaskEntryId);
  const hasWaitingSection = waitingRows.length > 0;
  // Waiting Tasks come first in the shared list, so running ones may all be on a later page.
  const hasActiveSection =
    activeRows.length > 0 || (Boolean(activeCursor) && (!hasWaitingSection || unlistedActive.running > 0));
  const hasCompletedSection = completedRows.length > 0 || Boolean(cursor);
  const hasAnySection = hasWaitingSection || hasActiveSection || hasCompletedSection;

  const animateTaskTransitions =
    homeVisible &&
    !initialLoading &&
    !listError;
  const suppressBackgroundMotion = !getIsTasksTabVisible();
  const archiveSkipExitIds = useMemo(() => {
    const combined = new Set<string>(exitingIds);
    for (const id of recentlyArchivedIds) combined.add(id);
    return combined;
  }, [exitingIds, recentlyArchivedIds]);
  const filterNonArchivedEntries = useDetachedCallback(
    (previous: readonly HomeTaskEntry[]) =>
      previous.filter((entry) => !archiveSkipExitIds.has(entry.thread.id)),
    [archiveSkipExitIds],
  );

  const waitingSection = useHeightPresenceSection(hasWaitingSection, waitingRows, {
    enabled: animateTaskTransitions,
    suppressNewMotion: suppressBackgroundMotion,
    resolveExitingSnapshot: filterNonArchivedEntries,
  });
  const activeSection = useHeightPresenceSection(hasActiveSection, activeRows, {
    enabled: animateTaskTransitions,
    suppressNewMotion: suppressBackgroundMotion,
    resolveExitingSnapshot: filterNonArchivedEntries,
  });
  const completedSection = useHeightPresenceSection(hasCompletedSection, completedRows, {
    enabled: animateTaskTransitions,
    suppressNewMotion: suppressBackgroundMotion,
    resolveExitingSnapshot: filterNonArchivedEntries,
  });

  const unlistedActiveCount = countUnlistedTasks(
    progressState.sections.active.cursor,
    progressState.counts.active,
    activeIds.length,
  );
  const unlistedCompletedCount = countUnlistedTasks(
    progressState.sections.completed.cursor,
    progressState.counts.completed,
    progressState.sections.completed.ids.length,
  );
  const countListed = (snapshot: readonly HomeTaskEntry[]) =>
    snapshot.filter(({ thread }) => !archivedRowById.has(thread.id) || entryById.get(thread.id)?.archived === false).length;
  const hiddenNeedsYouWaitingCount =
    allActiveEntries.length - waitingEntries.length - activeEntries.length + unlistedNeedsYouCount;
  const waitingDisplayCount = resolveHomeTaskSectionDisplayCount({
    listed: countListed(waitingSection.snapshot),
    total:
      progressState.counts.active === undefined || progressState.counts.working === undefined
        ? undefined
        : Math.max(0, progressState.counts.active - progressState.counts.working - hiddenNeedsYouWaitingCount),
    incomplete:
      !progressState.sections.active.loaded || Boolean(progressState.sections.active.cursor),
    exiting: waitingSection.phase === "exiting",
  });
  const activeDisplayCount = resolveHomeTaskSectionDisplayCount({
    listed: countListed(activeSection.snapshot),
    total: progressState.counts.working,
    incomplete:
      !progressState.sections.active.loaded || Boolean(progressState.sections.active.cursor),
    exiting: activeSection.phase === "exiting",
  });
  const completedDisplayCount = resolveHomeTaskSectionDisplayCount({
    listed: countListed(completedSection.snapshot),
    total: progressState.counts.completed,
    incomplete:
      !progressState.sections.completed.loaded || Boolean(progressState.sections.completed.cursor),
    exiting: completedSection.phase === "exiting",
  });

  const waitingRowList = useHeightPresenceList(waitingSection.snapshot, homeTaskEntryId, {
    enabled: animateTaskTransitions && !waitingCollapsed && waitingSection.mounted,
    suppressNewMotion: suppressBackgroundMotion || waitingSection.phase === "exiting",
    paginationLoading: progressState.sections.active.loading,
    skipExitIds: archiveSkipExitIds,
  });
  const activeRowList = useHeightPresenceList(activeSection.snapshot, homeTaskEntryId, {
    enabled: animateTaskTransitions && !activeCollapsed && activeSection.mounted,
    suppressNewMotion: suppressBackgroundMotion || activeSection.phase === "exiting",
    paginationLoading: progressState.sections.active.loading,
    skipExitIds: archiveSkipExitIds,
  });
  const completedRowList = useHeightPresenceList(completedSection.snapshot, homeTaskEntryId, {
    enabled: animateTaskTransitions && !doneCollapsed && completedSection.mounted,
    suppressNewMotion: suppressBackgroundMotion || completedSection.phase === "exiting",
    paginationLoading: progressState.sections.completed.loading,
    skipExitIds: archiveSkipExitIds,
  });

  const showEmptyTasksState =
    !hasAnySection &&
    !waitingSection.mounted &&
    !activeSection.mounted &&
    !completedSection.mounted;
  const isZeroHistoryEmpty =
    showEmptyTasksState &&
    (progressState.counts.done ?? 0) === 0 &&
    (progressState.counts.working ?? 0) === 0 &&
    (progressState.counts.needs_me ?? 0) === 0 &&
    !Object.values(workbenchState.threadsById).some((item) => isWorkThreadVisible(item, viewState.showRouterThreads));
  const emptyTasksSection = useHeightPresenceSection(showEmptyTasksState, true, {
    enabled: animateTaskTransitions,
    suppressNewMotion: suppressBackgroundMotion,
  });

  const flushExitingHeightMotionRef = useRef<() => void>(() => {});
  flushExitingHeightMotionRef.current = () => {
    if (waitingSection.phase === "exiting") {
      waitingSection.finishExit();
    }
    if (activeSection.phase === "exiting") {
      activeSection.finishExit();
    }
    if (completedSection.phase === "exiting") {
      completedSection.finishExit();
    }
    if (emptyTasksSection.phase === "exiting") {
      emptyTasksSection.finishExit();
    }
    for (const item of waitingRowList.items) {
      if (item.phase === "exiting") {
        waitingRowList.finishExit(item.id);
      }
    }
    for (const item of activeRowList.items) {
      if (item.phase === "exiting") {
        activeRowList.finishExit(item.id);
      }
    }
    for (const item of completedRowList.items) {
      if (item.phase === "exiting") {
        completedRowList.finishExit(item.id);
      }
    }
  };

  const liveOverviewAction = shouldShowLiveOverview(liveOverviewRunningCount) ? (
    <LiveOverviewAction open={liveOverviewOpen} onOpen={handleOpenLiveOverview} />
  ) : null;

  const hostHeaderActions = (
    <>
      {archiveAllAction}
      {hasActiveSection ? liveOverviewAction : null}
    </>
  );

  const activeSectionActions = liveOverviewAction && !panelHeader?.actionsHost ? (
    <div className="dokod-inspector-toolbar-right">
      {liveOverviewAction}
    </div>
  ) : null;

  const completedSectionActions =
    !panelHeader?.actionsHost && archiveAllAction ? (
      <div className="dokod-inspector-toolbar-right dokod-home-tasks__group-actions--hover">
        {archiveAllAction}
      </div>
    ) : null;

  const visibleTaskIds = useMemo(() => {
    const ids: string[] = [...needsYouByKey.keys()];
    if (!waitingCollapsed) {
      for (const entry of waitingEntries) ids.push(entry.thread.id);
    }
    if (!activeCollapsed) {
      for (const entry of activeEntries) ids.push(entry.thread.id);
    }
    if (!doneCollapsed) {
      for (const entry of completedEntries) ids.push(entry.thread.id);
    }
    return ids;
  }, [
    activeCollapsed,
    activeEntries,
    completedEntries,
    doneCollapsed,
    needsYouByKey,
    waitingCollapsed,
    waitingEntries,
  ]);

  const handleTasksListKeyDown = useHomeTaskListKeyboard({
    visibleTaskIds,
    entries,
    needsYouTaskIds: needsYouTasks.taskIds,
    pendingFocusRafRef,
    scrollElRef,
    selectedThreadIdRef,
    inbox,
    taskArchive,
    handleToggleArchive,
  });

  return (
    <div
      ref={rootRef}
      className="dokod-home-tasks"
      onDragStartCapture={dismissPeekAndRowTooltip}
      onPointerMove={(event) => {
        recordTaskListPointerY(event.clientY);
        if (event.pointerType === "mouse") {
          handlePeekBridgePointer(event.clientX, event.clientY, event.target, event.buttons);
        }
      }}
    >
      {panelHeader?.actionsHost ? (
        <AssistantPanelHeaderActions tab="tasks">{hostHeaderActions}</AssistantPanelHeaderActions>
      ) : null}
      <HomeTasksTabVisibilityDriver
        homeVisible={homeVisible}
        workbenchSurface={workbenchState.surface}
        liveOverviewOpen={liveOverviewOpen}
        entries={peekSnapshot.entries}
        peekByThreadId={peekByThreadId}
        topWarmupKey={topWarmupKey}
        locateRequest={locateRequest}
        newestRunningStartedAtMs={newestRunningStartedAtMs}
        rootRef={rootRef}
        scrollElRef={scrollElRef}
        lastPointerRef={lastPointerRef}
        menuThreadIdRef={menuThreadIdRef}
        entryByIdRef={entryByIdRef}
        needsYouByKeyRef={needsYouByKeyRef}
        exitingIdsRef={exitingIdsRef}
        suspendedPeekRef={suspendedPeekRef}
        handledLocateNonceRef={handledLocateNonceRef}
        peekController={peekController}
        hoverCoordinator={hoverCoordinator}
        elapsedClock={elapsedClock}
        sharedThreadPeek={sharedThreadPeek}
        clearPeekTimers={clearPeekTimers}
        clearRowTooltip={clearRowTooltip}
        clearLocatedHighlight={clearLocatedHighlight}
        clearSuspendedPeek={clearSuspendedPeek}
        clearSuspendVerifyRaf={clearSuspendVerifyRaf}
        setMenuThreadId={handleCloseContextMenu}
        syncScrollFade={syncScrollFade}
        triggerCardHighlight={triggerCardHighlight}
        flushExitingHeightMotionRef={flushExitingHeightMotionRef}
      />
      {taskArchiveDialog}

      <div
        ref={setScrollElRef}
        className="dokod-home-tasks__scroll"
        onPointerOver={handleRowTooltipPointerOver}
        onPointerOut={handleRowTooltipPointerOut}
        onFocusCapture={handleRowTooltipFocus}
        onBlurCapture={handleRowTooltipBlur}
        onPointerDownCapture={clearRowTooltip}
        onKeyDownCapture={handleRowTooltipKeyDown}
        onScroll={(event) => {
          const el = event.currentTarget;
          syncScrollFadeOnScroll(el);
          handlePeekScroll();
        }}
        onKeyDown={handleTasksListKeyDown}
      >
        <HomeTasksElapsedClockContext.Provider value={elapsedClock}>
            <AssistantNeedsYouSection
              count={needsYouItems.length}
              folded={needsYouFolded}
              expanded={needsYouExpanded}
              onToggleExpanded={() => setNeedsYouExpanded((prev) => !prev)}
              renderItem={renderNeedsYouRow}
            />
            {initialLoading ? (
              <ListLoadingSkeleton label={t("assistant.tasksRail.loading")} className="px-1 pt-1" rows={4} />
            ) : listError ? (
              <WorkbenchError
                layout="block"
                className="px-3"
                title={t("assistant.conversation.loadFailure.tasks")}
                message={listError}
                onRetry={() => {
                  workbench.taskProgress.activate();
                  void workbench.taskProgress.loadMore("completed");
                }}
              />
            ) : null}
            {!initialLoading && !listError ? (
              <div className="dokod-home-tasks__sections">
                {waitingSection.mounted ? (
                  <TaskHeightSectionSlot
                    phase={waitingSection.phase}
                    onExitComplete={waitingSection.finishExit}
                    onTransitionSettled={() => syncScrollFade()}
                  >
                    <section className="dokod-home-tasks__group dokod-home-tasks__group--height-flow">
                      <div className="dokod-home-tasks__group-bar">
                        <button
                          type="button"
                          className="dokod-home-tasks__group-head"
                          aria-expanded={!waitingCollapsed}
                          onClick={() => {
                            playUiSound("tick");
                            toggleTaskSectionCollapsed("waiting");
                          }}
                        >
                          <span className="dokod-home-tasks__group-label">
                            <span>{t("assistant.tasksRail.status.later")}</span>
                            <span className="dokod-home-tasks__group-count">
                              <RollingNumber value={waitingDisplayCount} />
                            </span>
                          </span>
                          <ChevronDownIcon
                            aria-hidden
                            size={14}
                            className={`dokod-home-tasks__chevron${waitingCollapsed ? " is-collapsed" : ""}`}
                          />
                        </button>
                      </div>
                      <div
                        className="dokod-reveal-grid"
                        data-open={!waitingCollapsed ? "true" : "false"}
                        inert={waitingCollapsed || undefined}
                        onTransitionEnd={handleRevealTransitionEnd}
                      >
                        <div className="dokod-reveal-clip">
                          <TaskCardsList heightFlow>
                            {waitingRowList.items.map((item, index) =>
                              renderRow(
                                item,
                                "waiting",
                                !waitingCollapsed && index < 6,
                                waitingRowList.finishExit,
                                waitingSection.phase === "exiting",
                              ),
                            )}
                            {waitingSection.phase !== "exiting" && (!hasActiveSection || activeCollapsed) ? (
                              <HomeTaskLoadMore
                                list={progressState.sections.active}
                                remaining={unlistedActiveCount}
                                onLoad={() => void workbench.taskProgress.loadMore("active")}
                              />
                            ) : null}
                          </TaskCardsList>
                        </div>
                      </div>
                    </section>
                  </TaskHeightSectionSlot>
                ) : null}

                {activeSection.mounted ? (
                  <TaskHeightSectionSlot
                    phase={activeSection.phase}
                    onExitComplete={activeSection.finishExit}
                    onTransitionSettled={() => syncScrollFade()}
                  >
                    <section className="dokod-home-tasks__group dokod-home-tasks__group--height-flow">
                      <div className="dokod-home-tasks__group-bar">
                        <button
                          type="button"
                          className="dokod-home-tasks__group-head"
                          aria-expanded={!activeCollapsed}
                          onClick={() => {
                            playUiSound("tick");
                            toggleTaskSectionCollapsed("active");
                          }}
                        >
                          <span className="dokod-home-tasks__group-label">
                            <span>{t("assistant.tasksRail.sections.active")}</span>
                            <span className="dokod-home-tasks__group-count">
                              <RollingNumber value={activeDisplayCount} />
                            </span>
                            {activeSection.snapshot.some((entry) => entry.status === "running") ? (
                              <RunningBars className="dokod-thread-status-eq" aria-hidden="true" />
                            ) : null}
                          </span>
                          <ChevronDownIcon
                            aria-hidden
                            size={14}
                            className={`dokod-home-tasks__chevron${activeCollapsed ? " is-collapsed" : ""}`}
                          />
                        </button>
                        {activeSection.phase !== "exiting" ? activeSectionActions : null}
                      </div>
                      <div
                        className="dokod-reveal-grid"
                        data-open={!activeCollapsed ? "true" : "false"}
                        inert={activeCollapsed || undefined}
                        onTransitionEnd={handleRevealTransitionEnd}
                      >
                        <div className="dokod-reveal-clip">
                          <TaskCardsList heightFlow>
                            {activeRowList.items.map((item, index) =>
                              renderRow(
                                item,
                                "active",
                                !activeCollapsed && index < 6,
                                activeRowList.finishExit,
                                activeSection.phase === "exiting",
                              ),
                            )}
                            {activeSection.phase !== "exiting" ? (
                              <HomeTaskLoadMore
                                list={progressState.sections.active}
                                remaining={unlistedActiveCount}
                                onLoad={() => void workbench.taskProgress.loadMore("active")}
                              />
                            ) : null}
                          </TaskCardsList>
                        </div>
                      </div>
                    </section>
                  </TaskHeightSectionSlot>
                ) : null}

                {completedSection.mounted ? (
                  <TaskHeightSectionSlot
                    phase={completedSection.phase}
                    onExitComplete={completedSection.finishExit}
                    onTransitionSettled={() => syncScrollFade()}
                  >
                    <section className="dokod-home-tasks__group dokod-home-tasks__group--height-flow">
                      <div className="dokod-home-tasks__group-bar">
                        <button
                          type="button"
                          className="dokod-home-tasks__group-head"
                          aria-expanded={!doneCollapsed}
                          onClick={() => {
                            playUiSound("tick");
                            toggleTaskSectionCollapsed("completed");
                          }}
                        >
                          <span className="dokod-home-tasks__group-label">
                            <span>{t("assistant.tasksRail.sections.completed")}</span>
                            <span className="dokod-home-tasks__group-count">
                              <RollingNumber value={completedDisplayCount} />
                            </span>
                          </span>
                          <ChevronDownIcon
                            aria-hidden
                            size={14}
                            className={`dokod-home-tasks__chevron${doneCollapsed ? " is-collapsed" : ""}`}
                          />
                        </button>
                        {completedSection.phase !== "exiting" ? completedSectionActions : null}
                      </div>
                      <div
                        className="dokod-reveal-grid"
                        data-open={!doneCollapsed ? "true" : "false"}
                        inert={doneCollapsed || undefined}
                        onTransitionEnd={handleRevealTransitionEnd}
                      >
                        <div className="dokod-reveal-clip">
                          <TaskCardsList heightFlow>
                            {completedRowList.items.map((item, index) =>
                              renderRow(
                                item,
                                "completed",
                                !doneCollapsed && index < 6,
                                completedRowList.finishExit,
                                completedSection.phase === "exiting",
                              ),
                            )}
                            {completedSection.phase !== "exiting" ? (
                              <HomeTaskLoadMore
                                list={progressState.sections.completed}
                                remaining={unlistedCompletedCount}
                                onLoad={() => void workbench.taskProgress.loadMore("completed")}
                              />
                            ) : null}
                          </TaskCardsList>
                        </div>
                      </div>
                    </section>
                  </TaskHeightSectionSlot>
                ) : null}

                {emptyTasksSection.mounted ? (
                  <TaskHeightSectionSlot
                    phase={emptyTasksSection.phase}
                    onExitComplete={emptyTasksSection.finishExit}
                    onTransitionSettled={() => syncScrollFade()}
                  >
                    <div className="dokod-home-tasks__empty-plain">
                      <TaskIcon aria-hidden size={18} />
                      {isZeroHistoryEmpty ? (
                        <>
                          <p className="dokod-home-tasks__empty-guide">
                            {t("assistant.ux.tasksEmptyGuide")}
                          </p>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            className="mt-1"
                            data-testid="tasks-empty-parallel-example"
                            onClick={() => {
                              playUiSound("tick");
                              assistant.stagePrompt(
                                t("assistant.tasksRail.parallelExamplePrompt"),
                              );
                            }}
                          >
                            {t("assistant.tasksRail.tryParallelExample")}
                          </Button>
                        </>
                      ) : (
                        <span>{t("assistant.tasksRail.emptyActive")}</span>
                      )}
                    </div>
                  </TaskHeightSectionSlot>
                ) : null}
              </div>
            ) : null}
          <TooltipOncePerVisitProvider scope={null}>
            <HomeTaskRailTooltipHost
              controller={rowTooltip}
              onSyncFromAnchor={syncRowTooltipFromAnchor}
              onDismiss={clearRowTooltip}
            />
            <HomeTaskRailPeekHost
              peekController={peekController}
              resolveCardElement={resolveCardElement}
              entryById={entryById}
              cardDerivedByThreadId={cardDerivedByThreadId}
              computeCardDerived={computeCardDerived}
              peekByThreadId={peekByThreadId}
              needsYouByKey={needsYouByKey}
              resolveUnlistedPeek={resolveUnlistedPeek}
              onOpenNeedsYou={handleLocateNeedsYou}
              onQuoteNeedsYou={handleQuoteNeedsYou}
              onDismissNeedsYou={handleDismissNeedsYou}
              isNeedsYouDismissing={isNeedsYouDismissing}
              onAnswerNeedsYou={handleAnswerNeedsYou}
              onAnswerNeedsYouInConversation={handleAnswerNeedsYouInConversation}
              answeringQuestionOptionIds={assistantState.answeringQuestionOptionIds}
              isPeekHeldOpen={isPeekHeldOpen}
              previewAttachments={workbench.previewAttachments}
              onPeekClose={handlePeekClose}
              onPeekDismiss={dismissPeekAndRowTooltip}
              onPeekSuspendForDrawer={suspendPeekForDrawer}
              onPeekCancelClose={handlePeekCancelClose}
              onPeekRequestClose={handlePeekRequestClose}
              onSelectThread={handleSelectThreadStable}
              onOpenDeliverable={handleOpenDeliverable}
              onOpenArtifact={handleOpenArtifact}
              onOpenAgent={handleOpenAgent}
              onOpenWorkspace={handleOpenWorkspace}
            />
            <HomeTaskRailContextMenu
              menu={contextMenu}
              entry={contextMenu ? (entryById.get(contextMenu.threadId) ?? null) : null}
              title={
                contextMenu
                  ? (cardDerivedByThreadId.get(contextMenu.threadId)?.title ?? "")
                  : ""
              }
              stopping={
                contextMenu
                  ? workbenchState.stoppingThreadIds.includes(contextMenu.threadId)
                  : false
              }
              onClose={handleDismissContextMenu}
              onHandoffTask={handleHandoffTask}
              onTogglePinned={handleTogglePinned}
              onToggleArchive={handleToggleArchive}
              onStopTask={requestStopTask}
            />
          </TooltipOncePerVisitProvider>
        </HomeTasksElapsedClockContext.Provider>
      </div>
      <StopTaskConfirmPopover
        pending={pendingStop}
        interactionBoundary={TASK_PEEK_OVERLAY_BOUNDARY}
        onClose={() => setPendingStop(null)}
        onConfirm={(id) => {
          setPendingStop(null);
          if (peekController.getThreadId() === id) {
            dismissPeekAndRowTooltip();
          }
          handleStopTask(id);
        }}
      />
    </div>
  );
});
