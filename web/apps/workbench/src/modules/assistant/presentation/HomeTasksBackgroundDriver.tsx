import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useService } from "@dokod/infra/di";
import { TaskReportFootersContext } from "../../../shared/chat/taskReportFooters";
import { isDocumentWindowFocused } from "../../../shared/chat/unreadAssistantReplyState";
import { scheduleDeferredWhenVisible } from "../../../shared/deferredForegroundTask";
import { useNeedsYouTasks } from "../../../shared/needsYouTasks";
import { usePaneVisibility, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAgentWorkbench, listThreads } from "../../agent/contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { IAssistantInbox, IAssistantService, ILocalGitDiffDrawer, IPullRequestViewerService } from "../contract";
import { shouldDismissHomeTaskUnreadOnHover } from "../domain/homeTaskRowState";
import {
  HOME_TASK_UNREAD_DWELL_MS,
  attachWindowAttentionListeners,
  createConversationTaskDwellController,
  isConversationViewportInert,
  resolveConversationDwellDismissAction,
  resolveHomeTaskCompletionUnreadOptions,
  startedWaitingSince,
  type ConversationTaskDwellTarget,
  type WindowAttentionMonitor,
} from "../domain/homeTaskUnreadDwell";
import { countUnlistedActiveTasks } from "../domain/homeTasksOrder";
import {
  computeHomeTasksTabSummary,
  resolveEffectiveTaskDrawerThreadId,
} from "../domain/homeTasksProjection";
import {
  acknowledgeHomeTaskUnread,
  homeTasksUnreadStore,
  markHomeTaskPeekRead,
  markHomeTaskUnread,
  resolveHomeTaskCompletedRunId,
  resolveHomeTaskPeekReadToken,
} from "../domain/homeTasksUnread";
import {
  useAssistantConversationInteractive,
  useAssistantPanelActiveTab,
  useAssistantPanelHeaderContext,
  useAssistantPanelVisible,
  type HomeTasksTabSummary,
} from "./AssistantHomeLayout";
import { observeConversationTaskReports } from "./conversationTaskVisibility";
import { isDocumentForegroundVisible, useHomeTaskEntries } from "./homeTaskRailShared";

function useConversationTaskUnreadDwell({
  enabled,
  routerScopeKey,
  targets,
  getViewport,
  isConversationInteractive,
  onDwellCompleted,
}: {
  readonly enabled: boolean;
  readonly routerScopeKey: string;
  readonly targets: readonly ConversationTaskDwellTarget[];
  readonly getViewport: () => HTMLElement | null;
  readonly isConversationInteractive: () => boolean;
  readonly onDwellCompleted: (target: ConversationTaskDwellTarget) => void;
}): void {
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const targetsRef = useRef(targets);
  targetsRef.current = targets;
  const getViewportRef = useRef(getViewport);
  getViewportRef.current = getViewport;
  const isConversationInteractiveRef = useRef(isConversationInteractive);
  isConversationInteractiveRef.current = isConversationInteractive;
  const onDwellCompletedRef = useRef(onDwellCompleted);
  onDwellCompletedRef.current = onDwellCompleted;
  const footers = useContext(TaskReportFootersContext);
  const syncRef = useRef<(() => void) | null>(null);

  const isRawAttentionActive = useCallback((): boolean => {
    if (!enabledRef.current) return false;
    if (!isConversationInteractiveRef.current()) return false;
    const hasFocus =
      typeof document.hasFocus === "function" ? document.hasFocus() : true;
    return isDocumentWindowFocused({
      documentHidden: document.hidden,
      hasFocus,
    });
  }, []);

  const hasTargets = enabled && targets.length > 0;

  useLayoutEffect(() => {
    if (!hasTargets || !footers) return;

    let attentionMonitor: WindowAttentionMonitor | null = null;
    const visibility = observeConversationTaskReports(footers, () => controller.reconcile());
    const controller = createConversationTaskDwellController({
      dwellMs: HOME_TASK_UNREAD_DWELL_MS,
      isAttentionActive: () =>
        !isConversationViewportInert(visibility.viewport()) &&
        (attentionMonitor ? attentionMonitor.checkAttentive() : isRawAttentionActive()),
      isTaskReplyVisibleInViewport: visibility.isVisible,
      onDwellCompleted: (target) => onDwellCompletedRef.current(target),
      setTimeout: (callback, ms) => window.setTimeout(callback, ms),
      clearTimeout: (timerId) => window.clearTimeout(timerId),
    });
    const sync = () => {
      visibility.sync(getViewportRef.current(), targetsRef.current);
      controller.syncTargets(targetsRef.current);
    };
    syncRef.current = sync;

    attentionMonitor = attachWindowAttentionListeners({
      win: window,
      doc: document,
      isAttentive: isRawAttentionActive,
      onAttentionChange: (attentive) => {
        if (!attentive) {
          controller.resetAll();
          return;
        }
        sync();
      },
      setTimeout: (callback, ms) => window.setTimeout(callback, ms),
      clearTimeout: (timerId) => window.clearTimeout(timerId),
    });

    // A commit can mount several footers before the viewport ref is attached.
    let pending = false;
    const unsubscribe = footers.subscribe(() => {
      if (pending) return;
      pending = true;
      queueMicrotask(() => {
        pending = false;
        if (syncRef.current === sync) sync();
      });
    });
    return () => {
      syncRef.current = null;
      unsubscribe();
      visibility.dispose();
      attentionMonitor.dispose();
      controller.dispose();
    };
  }, [footers, hasTargets, isRawAttentionActive, routerScopeKey]);

  useLayoutEffect(() => {
    syncRef.current?.();
  }, [footers, hasTargets, routerScopeKey, targets]);
}

export const HomeTasksBackgroundDriver = memo(function HomeTasksBackgroundDriver({
  onTasksSummaryChange,
}: {
  readonly onTasksSummaryChange?: (summary: HomeTasksTabSummary) => void;
}) {
  const panelHeader = useAssistantPanelHeaderContext();
  const panelVisible = useAssistantPanelVisible();
  const conversationInteractive = useAssistantConversationInteractive();
  const activePanelTab = useAssistantPanelActiveTab();
  const homeVisible = usePaneVisibility();
  const assistant = useService(IAssistantService);
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const localGitDiff = useService(ILocalGitDiffDrawer);
  const sidebar = useService(ICompanionSidebar);
  const workbench = useService(IAgentWorkbench);
  const {
    homeReady: assistantHomeReady,
    selectedRouterConversationId,
    routerThreadRevision,
  } = useVisibleSnapshot(assistant.store, homeVisible);
  const workbenchState = useVisibleSnapshot(workbench.store, homeVisible);
  const viewState = useVisibleSnapshot(workbench.view.store, homeVisible);
  const progressState = useVisibleSnapshot(workbench.taskProgress.store, homeVisible);
  const unreadState = useVisibleSnapshot(homeTasksUnreadStore, homeVisible);
  const {
    selectedId: inboxSelectedId,
    preview: inboxPreview,
  } = useVisibleSnapshot(inbox.store, homeVisible);
  const prDrawerOpen = Boolean(useVisibleSnapshot(pullRequestViewer.store, homeVisible).active);
  const localDiffOpen = useVisibleSnapshot(localGitDiff.store, homeVisible).open;
  const { scopeKey: sidebarScopeKey, open: sidebarOpen } = useVisibleSnapshot(
    sidebar.store,
    homeVisible,
  );

  const effectiveSelectedThreadId = resolveEffectiveTaskDrawerThreadId({
    taskDrawerThreadId: workbenchState.taskDrawerThreadId,
    inboxSelectedId,
    prDrawerOpen,
    inboxPreview,
    localDiffOpen,
    sidebarScopeKey,
    sidebarOpen,
  });

  const homeVisibleRef = useRef(homeVisible);
  homeVisibleRef.current = homeVisible;
  const panelHeaderRef = useRef(panelHeader);
  panelHeaderRef.current = panelHeader;
  const selectedThreadIdRef = useRef<string | null>(effectiveSelectedThreadId);
  selectedThreadIdRef.current = effectiveSelectedThreadId;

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

  useEffect(() => {
    if (!homeVisible || !panelVisible || !assistantHomeReady) return;
    if (activePanelTab === "tasks" || Boolean(effectiveSelectedThreadId)) return;
    return scheduleDeferredWhenVisible(800, () => {
      workbench.taskProgress.activateCounts();
    });
  }, [
    activePanelTab,
    assistantHomeReady,
    effectiveSelectedThreadId,
    homeVisible,
    panelVisible,
    workbench,
  ]);

  const entries = useHomeTaskEntries({
    showRouterThreads: viewState.showRouterThreads,
    threadsById: workbenchState.threadsById,
    unreadState,
  });

  const needsYou = useNeedsYouTasks();
  const baselineReadyRef = useRef(false);
  const baselineAtMsRef = useRef<number>(Date.now());
  const seenActiveIdsRef = useRef<Set<string>>(new Set());
  const seenWaitingIdsRef = useRef<Set<string>>(new Set());
  const seenCompletedAtRef = useRef<Map<string, string>>(new Map());
  const baselineLoaded =
    (progressState.sections.active.loaded && progressState.sections.completed.loaded) ||
    workbenchState.threadsFromNetwork;

  useEffect(() => {
    if (!baselineReadyRef.current) {
      for (const entry of entries) {
        if (entry.archived) continue;
        if (entry.isCompleted) {
          seenCompletedAtRef.current.set(entry.thread.id, entry.lastActivityAt);
        } else {
          seenActiveIdsRef.current.add(entry.thread.id);
          if (entry.status === "waiting") {
            seenWaitingIdsRef.current.add(entry.thread.id);
          }
        }
      }
      if (baselineLoaded) {
        baselineReadyRef.current = true;
        baselineAtMsRef.current = Date.now();
      }
      return;
    }

    const activeOrVisibleIds = new Set<string>();
    for (const entry of entries) {
      const id = entry.thread.id;
      if (entry.archived) {
        seenActiveIdsRef.current.delete(id);
        seenWaitingIdsRef.current.delete(id);
        acknowledgeHomeTaskUnread(id);
        continue;
      }
      activeOrVisibleIds.add(id);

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
        seenWaitingIdsRef.current.delete(id);
        // One already marked done, such as a wait the user set aside, has nothing new to show.
        if (newlyCompleted && !entry.thread.progress?.canUnmarkDone) {
          const isSelected = selectedThreadIdRef.current === id;
          if (
            isSelected &&
            entry.unreadDone &&
            entry.thread.progress?.canMarkDone &&
            isDocumentForegroundVisible()
          ) {
            markHomeTaskPeekRead(id, resolveHomeTaskPeekReadToken(entry.thread));
            void workbench.taskProgress.markDone(entry.thread, true);
          }
          const isVisibleInChat = panelHeader?.isTaskVisibleInConversation(id) ?? false;
          const unreadOptions = resolveHomeTaskCompletionUnreadOptions({
            isSelected,
            isTasksTabVisible: getIsTasksTabVisible(),
            isVisibleInChat,
          });
          if (unreadOptions) {
            markHomeTaskUnread(
              id,
              entry.status === "failed" ? "danger" : "info",
              unreadOptions,
            );
          }
        }
        continue;
      }

      if (entry.status === "waiting" && !needsYou.taskIds.has(id)) {
        // Not yet counted as waiting, so a question that arrives after the status still highlights its bubble.
        seenActiveIdsRef.current.add(id);
        continue;
      }

      if (entry.status === "waiting") {
        const startedWaiting = !seenWaitingIdsRef.current.has(id) && startedWaitingSince({
          wasRunning: seenActiveIdsRef.current.has(id),
          lastActivityAt: entry.lastActivityAt,
          baselineAtMs: baselineAtMsRef.current,
        });
        seenActiveIdsRef.current.add(id);
        seenWaitingIdsRef.current.add(id);
        if (startedWaiting) {
          const isSelected = selectedThreadIdRef.current === id;
          const isVisibleInChat = panelHeader?.isTaskVisibleInConversation(id) ?? false;
          if (!isSelected && !isVisibleInChat) {
            markHomeTaskUnread(id, "warning", {
              includeTabDot: false,
              includeBubbleHighlight: true,
            });
          }
        }
        continue;
      }

      seenActiveIdsRef.current.add(id);
      seenWaitingIdsRef.current.delete(id);
      acknowledgeHomeTaskUnread(id);
    }

    for (const id of homeTasksUnreadStore.tabUnreadDoneIds) {
      if (!activeOrVisibleIds.has(id)) {
        acknowledgeHomeTaskUnread(id);
      }
    }
  }, [baselineLoaded, entries, getIsTasksTabVisible, needsYou, panelHeader, workbench]);

  const { cursor: activeCursor, ids: activeIds } = progressState.sections.active;
  const unlistedActive = countUnlistedActiveTasks(
    { cursor: activeCursor, threads: listThreads(activeIds, workbenchState.threadsById) },
    progressState.counts,
  );
  // A hidden rail can receive just the counts on reconnect, leaving even a previously
  // complete list behind. The local cache also has no continuation cursor.
  const countsOnly = !progressState.sections.active.loaded || !panelVisible || activePanelTab !== "tasks";
  const reportedSummary = useMemo<HomeTasksTabSummary>(
    () =>
      computeHomeTasksTabSummary({
        entries,
        hasThreadData:
          entries.length > 0 ||
          progressState.sections.active.loaded ||
          workbenchState.threadsFromNetwork,
        workingCount: progressState.counts.working,
        activeCount: countsOnly ? progressState.counts.active : undefined,
        unlisted: unlistedActive,
        unreadDoneCount: unreadState.tabUnreadDoneIds.length,
      }),
    [
      entries,
      countsOnly,
      progressState.counts.active,
      progressState.counts.working,
      progressState.sections.active.loaded,
      unlistedActive.running,
      unlistedActive.waiting,
      unreadState.tabUnreadDoneIds.length,
      workbenchState.threadsFromNetwork,
    ],
  );

  const entryById = useMemo(
    () => new Map(entries.map((entry) => [entry.thread.id, entry])),
    [entries],
  );
  const entryByIdRef = useRef(entryById);
  entryByIdRef.current = entryById;

  const handleConversationDwellDismissUnread = useCallback(
    (target: ConversationTaskDwellTarget) => {
      const currentEntry = entryByIdRef.current.get(target.threadId) ?? null;
      const action = resolveConversationDwellDismissAction({
        target,
        entry: currentEntry
          ? {
              status: currentEntry.status,
              archived: currentEntry.archived,
              unreadDone: currentEntry.unreadDone,
              peekRead: Boolean(currentEntry.peekRead),
              completedRunId: resolveHomeTaskCompletedRunId(currentEntry.thread),
              peekReadToken: resolveHomeTaskPeekReadToken(currentEntry.thread),
            }
          : null,
        hasTabUnread: homeTasksUnreadStore.tabUnreadDoneIds.includes(target.threadId),
      });
      if (action.kind === "none") return;
      if (action.kind === "mark-peek-read" && currentEntry) {
        markHomeTaskPeekRead(target.threadId, action.token);
        if (currentEntry.thread.progress?.canMarkDone) {
          void workbench.taskProgress.markDone(currentEntry.thread, true);
        }
        return;
      }
      acknowledgeHomeTaskUnread(target.threadId);
    },
    [workbench],
  );

  const conversationUnreadTargets = useMemo<readonly ConversationTaskDwellTarget[]>(() => {
    const tabUnreadSet = new Set(unreadState.tabUnreadDoneIds);
    const out: ConversationTaskDwellTarget[] = [];
    for (const entry of entries) {
      if (entry.archived || !entry.isCompleted) continue;
      const hasRowBlueDot = shouldDismissHomeTaskUnreadOnHover({
        status: entry.status,
        unreadDone: entry.unreadDone,
        peekRead: Boolean(entry.peekRead),
      });
      const hasTabUnread = tabUnreadSet.has(entry.thread.id);
      if (!hasRowBlueDot && !hasTabUnread) continue;
      const runId = resolveHomeTaskCompletedRunId(entry.thread);
      if (!runId) continue;
      out.push({
        threadId: entry.thread.id,
        runId,
        token: resolveHomeTaskPeekReadToken(entry.thread),
      });
    }
    return out;
  }, [entries, unreadState.tabUnreadDoneIds]);

  const getActiveConversationViewport = useCallback(
    () => panelHeaderRef.current?.getActiveConversationViewport() ?? null,
    [],
  );

  const isConversationInteractive = useCallback(
    () => panelHeaderRef.current?.isConversationInteractive() ?? true,
    [],
  );

  useConversationTaskUnreadDwell({
    enabled: homeVisible && conversationInteractive && Boolean(panelHeader),
    routerScopeKey: `${selectedRouterConversationId}:${routerThreadRevision}`,
    targets: conversationUnreadTargets,
    getViewport: getActiveConversationViewport,
    isConversationInteractive,
    onDwellCompleted: handleConversationDwellDismissUnread,
  });

  const prevSummaryRef = useRef<HomeTasksTabSummary | null>(null);
  useEffect(() => {
    const prev = prevSummaryRef.current;
    if (
      prev &&
      prev.runningCount === reportedSummary.runningCount &&
      prev.waitingCount === reportedSummary.waitingCount &&
      prev.waitingThreadId === reportedSummary.waitingThreadId &&
      prev.unreadDoneCount === reportedSummary.unreadDoneCount
    ) {
      return;
    }
    prevSummaryRef.current = reportedSummary;
    onTasksSummaryChange?.(reportedSummary);
  }, [onTasksSummaryChange, reportedSummary]);

  return null;
});
