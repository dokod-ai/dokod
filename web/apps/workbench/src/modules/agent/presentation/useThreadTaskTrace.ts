import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RouterRunTaskLink } from "@dokod/sdk";
import { toast } from "@dokod/ui-system/components/sonner";
import { playUiSound } from "@dokod/ui-system/sound";
import type { DokodTranslateFn } from "../../../i18n";
import type { DokodTranscriptMessage, Transcript } from "../../../shared/chat/conversation";
import { distinctModelLabels } from "../../../shared/chat/compactModelLabel";
import type { ChatAvatarActivity } from "../../../shared/chat/toolPresentation";
import type { TaskWorkspaceEnvironment } from "../../../shared/taskWorkspaceLocation";
import { togglePendingTaskStop, type PendingTaskStop } from "../../../shared/StopTaskConfirmPopover";
import { useDetachedCallback } from "../../../shared/useDetachedCallback";
import type { AgentWorkbenchService, ConversationMessage, ThreadService } from "../contract";
import { computeAssistantTaskFooterDisplaySignature, sameStringSet, type ConversationDirectorySlice } from "../domain/conversationDirectoryProjection";
import { errorMessage } from "../domain/models";
import type { PublishedReply } from "../domain/publishedReplies";
import { computeAssistantChromeSignaturesByMessageId, stabilizeStringMap } from "../domain/runAttachmentStability";
import {
  anchorConversationDispatches,
  buildConversationTaskTrace,
  isLaterTaskFooter,
  type AssistantTaskLink,
  type TaskExecutionStatus,
  type TaskTraceCache,
} from "../domain/taskContext";
import {
  createTaskSummaryTracker,
  reconcileTaskSummaryTracker,
  type TaskSummaryDispatch,
  type TaskSummaryPendingReport,
  type TaskSummaryTracker,
} from "../domain/taskSummaryTransition";
import * as projection from "../domain/threadTaskTraceProjection";
import { LiveAssistantTaskFooter, type AssistantTaskFooterLiveContextValue } from "./LiveAssistantTaskFooter";
import { AssistantOriginHeader, type TaskHeaderUnreadTone } from "./TaskTraceBar";
import type { useConversationJump } from "./useConversationJump";

interface ThreadTaskTraceInput {
  readonly service: ThreadService;
  readonly currentThreadId: string;
  readonly readOnlyReason: ThreadService["store"]["thread"]["readOnlyReason"];
  readonly preparingInputId: ThreadService["store"]["preparingInputId"];
  readonly allMessages: ThreadService["store"]["messages"];
  readonly conversation: Transcript;
  readonly messages: readonly DokodTranscriptMessage[];
  readonly allChannelReplies: readonly PublishedReply[];
  readonly runReplies: readonly PublishedReply[];
  readonly dialogueOnly: boolean;
  readonly workDispatches: readonly TaskSummaryDispatch[];
  readonly pendingReports: readonly TaskSummaryPendingReport[];
  readonly runLinks: readonly RouterRunTaskLink[];
  readonly runLinkedThreads: readonly projection.RunLinkedThread[];
  readonly runActivities?: Readonly<Record<string, ChatAvatarActivity>>;
  readonly taskStatuses?: Readonly<Record<string, TaskExecutionStatus>>;
  readonly taskEnvironments?: Readonly<Record<string, TaskWorkspaceEnvironment>>;
  /** Agents the handoffs name, for Tasks the directory does not hold. */
  readonly handoffAgents?: Readonly<Record<string, projection.TaskAgentLabel>>;
  readonly unreadTaskTones?: Readonly<Record<string, TaskHeaderUnreadTone>>;
  readonly mentions: ReadonlyMap<string, string>;
  readonly pendingRequestRunIds: ReadonlySet<string>;
  readonly referencedTaskThreadIds: ReadonlySet<string>;
  readonly directorySlice: Pick<ConversationDirectorySlice, "referencedTasks" | "stoppingTaskIds">;
  readonly workspaceDirectory: readonly { readonly computerId: string }[];
  readonly computersSynced: boolean;
  readonly account: AgentWorkbenchService;
  readonly jumpTo: ReturnType<typeof useConversationJump>["to"];
  readonly openAgentThread: (threadId: string) => void;
  readonly prefetchAgentThread: (threadId: string) => Promise<void>;
  readonly onAcknowledgeUnreadTask?: (threadId: string) => void;
  readonly t: DokodTranslateFn;
  readonly locale: string;
}

export function useThreadTaskTrace({
  service,
  currentThreadId,
  readOnlyReason,
  preparingInputId,
  allMessages,
  conversation,
  messages,
  allChannelReplies,
  runReplies,
  dialogueOnly,
  workDispatches,
  pendingReports,
  runLinks,
  runLinkedThreads,
  runActivities,
  taskStatuses,
  taskEnvironments,
  handoffAgents,
  unreadTaskTones,
  mentions,
  pendingRequestRunIds,
  referencedTaskThreadIds,
  directorySlice,
  workspaceDirectory,
  computersSynced,
  account,
  jumpTo,
  openAgentThread,
  prefetchAgentThread,
  onAcknowledgeUnreadTask,
  t,
  locale,
}: ThreadTaskTraceInput) {
  const { referencedTasks, stoppingTaskIds } = directorySlice;
  const previousRunIndexes = useRef<ReturnType<typeof projection.indexRunTaskLinks> | undefined>(undefined);
  const {
    runLinksByRunId,
    runDispatchThreads,
    runReportThreads,
    runCompletionReportBindings,
    questionRunIds,
  } = useMemo(() => (
    previousRunIndexes.current = projection.indexRunTaskLinks(runLinks, currentThreadId, previousRunIndexes.current)
  ), [currentThreadId, runLinks]);
  const { dispatchEntries, dispatchThreadsByRun } = useMemo(
    () => projection.groupTaskDispatches(conversation.runs, conversation.messages, runDispatchThreads, workDispatches),
    [conversation.messages, conversation.runs, runDispatchThreads, workDispatches],
  );
  const taskAgentKeysByIdRef = useRef(new Map<string, string>());
  const taskAgentKeysById = useMemo(() => (
    taskAgentKeysByIdRef.current = projection.projectTaskAgentKeys(referencedTasks, handoffAgents, taskAgentKeysByIdRef.current)
  ), [handoffAgents, referencedTasks]);
  const taskModelsByIdRef = useRef<ReadonlyMap<string, string> | undefined>(undefined);
  const taskModelsById = useMemo(() => (
    taskModelsByIdRef.current = projection.projectTaskModels(referencedTasks, handoffAgents, taskModelsByIdRef.current)
  ), [handoffAgents, referencedTasks]);
  const dispatchedTaskAgents = useMemo(
    () => ({
      agentKeys: taskAgentKeysById,
      models: taskModelsById,
      modelLabels: distinctModelLabels([...taskModelsById.values()]),
    }),
    [taskAgentKeysById, taskModelsById],
  );
  const threadTitlesByIdRef = useRef(new Map<string, string>());
  const threadTitlesById = useMemo(() => (
    threadTitlesByIdRef.current = projection.projectTaskTitles(
      referencedTasks, workDispatches, runLinkedThreads, threadTitlesByIdRef.current,
    )
  ), [referencedTasks, runLinkedThreads, workDispatches]);
  const threadIdByHandoffId = useMemo(
    () => projection.indexThreadsByHandoffId(workDispatches), [workDispatches],
  );
  const relatedThreadsByRun = useMemo(
    () => projection.groupRelatedThreads(currentThreadId, runLinkedThreads, runReportThreads),
    [currentThreadId, runLinkedThreads, runReportThreads],
  );
  const { reportOnlyThreadsByRun, reportTaskRunIdByRouterRun } = useMemo(
    () => projection.groupCompletionReports(currentThreadId, workDispatches, runCompletionReportBindings, runLinksByRunId),
    [currentThreadId, runCompletionReportBindings, runLinksByRunId, workDispatches],
  );
  const taskTraceCache = useMemo<TaskTraceCache>(() => ({ directReplies: new WeakMap() }), [service, locale]);
  const anchoringRunIdsRef = useRef<ReadonlySet<string>>(new Set());
  const { renderedConversation, taskTrace, channelReplies, dispatchedThreadsByChannelReplyId } = useMemo(() => {
    const { visibleMessages: filtered, visibleRuns: runs, runningRunIds } =
      projection.projectVisibleTaskConversation(conversation, dialogueOnly);
    const anchoringRunIds = anchoringRunIdsRef.current =
      projection.projectAnchoringRunIds(runningRunIds, runLinksByRunId, anchoringRunIdsRef.current);
    const anchoredDispatches = anchorConversationDispatches({
      visibleMessages: filtered,
      allMessages,
      channelReplies: runReplies,
      threadIdByHandoffId,
      currentThreadId,
      runLinksByRunId,
      dispatchThreadsByRun,
      runningRunIds: anchoringRunIds,
    });
    const trace = dialogueOnly
      ? buildConversationTaskTrace({
          cache: taskTraceCache,
          visibleMessages: filtered,
          allMessages: messages,
          currentThreadId,
          origin: window.location.origin,
          runLinksByRunId,
          dispatchThreadsByRun,
          runningRunIds: anchoringRunIds,
          relatedThreadsByRun,
          reportOnlyThreadsByRun,
          reportTaskRunIdByRouterRun,
          threadTitlesById,
          channelReplies: allChannelReplies,
          threadIdByHandoffId,
          dispatchedThreadsByMessageId: anchoredDispatches.byMessageId,
          mentions,
        })
      : null;
    return {
      renderedConversation: { ...conversation, messages: filtered, runs },
      taskTrace: trace,
      channelReplies: allChannelReplies,
      dispatchedThreadsByChannelReplyId: anchoredDispatches.byChannelReplyId,
    };
  }, [
    allChannelReplies,
    allMessages,
    runReplies,
    taskTraceCache,
    conversation,
    dialogueOnly,
    dispatchThreadsByRun,
    mentions,
    messages,
    relatedThreadsByRun,
    reportOnlyThreadsByRun,
    reportTaskRunIdByRouterRun,
    threadIdByHandoffId,
    threadTitlesById,
    currentThreadId,
    runLinksByRunId,
    locale,
  ]);
  const taskStatusByIdRef = useRef(new Map<string, TaskExecutionStatus>());
  const taskStatusById = useMemo(() => (
    taskStatusByIdRef.current = projection.projectTaskStatuses({
      tasks: referencedTasks,
      workspaceDirectory,
      computersSynced,
      referencedTaskThreadIds,
      taskStatuses,
      previous: taskStatusByIdRef.current,
    })
  ), [referencedTasks, workspaceDirectory, computersSynced, referencedTaskThreadIds, taskStatuses]);
  const effectiveRunActivityCacheRef = useRef<ReturnType<typeof projection.projectRunActivities> | undefined>(undefined);
  const { effectiveRunActivities, runningTaskIds } = useMemo(() => {
    const result = projection.projectRunActivities({
      runActivities,
      pendingRequestRunIds,
      taskTrace,
      taskStatusById,
      tasks: referencedTasks,
      workDispatches,
      runLinkedThreads,
      visibleMessages: renderedConversation.messages,
      previous: effectiveRunActivityCacheRef.current,
    });
    if (result.runningTaskIds.size) effectiveRunActivityCacheRef.current = result;
    return result;
  }, [
    pendingRequestRunIds,
    renderedConversation.messages,
    referencedTasks,
    taskStatusById,
    taskTrace,
    runActivities,
    runLinkedThreads,
    workDispatches,
  ]);
  const previousReplyGroups = useRef<ReadonlyMap<string, string> | undefined>(undefined);
  const {
    latestTaskFooterOwnerByThreadId,
    suppressedTaskHeaderKeys,
    directUserInitiatedRuns,
    channelReplyTaskLinks,
    replyGroupById,
  } = useMemo(() => {
    const result = projection.projectTaskFooterTimeline({
      dialogueOnly,
      taskTrace,
      visibleMessages: renderedConversation.messages,
      allMessages,
      runReportThreads,
      channelReplies,
      dispatchThreadsByRun,
      dispatchedThreadsByChannelReplyId,
      threadIdByHandoffId,
      runLinksByRunId,
      currentThreadId,
      relatedThreadsByRun,
      reportTaskRunIdByRouterRun,
      threadTitlesById,
      reportOnlyThreadsByRun,
      taskStatusById,
      pendingRequestRunIds,
      previousReplyGroups: previousReplyGroups.current,
    });
    previousReplyGroups.current = result.replyGroupById;
    return result;
  }, [
    allMessages,
    channelReplies,
    dialogueOnly,
    dispatchedThreadsByChannelReplyId,
    reportOnlyThreadsByRun,
    reportTaskRunIdByRouterRun,
    dispatchThreadsByRun,
    pendingRequestRunIds,
    relatedThreadsByRun,
    renderedConversation.messages,
    threadIdByHandoffId,
    threadTitlesById,
    currentThreadId,
    taskStatusById,
    taskTrace,
    runLinksByRunId,
    runReportThreads,
  ]);
  const hasLaterTaskFooter = useDetachedCallback(
    (threadId: string, ownerKey: string) => isLaterTaskFooter(
      taskTrace?.originContext.timeline, ownerKey, latestTaskFooterOwnerByThreadId.get(threadId)?.key,
    ),
    [taskTrace, latestTaskFooterOwnerByThreadId],
  );
  const resolveBubbleTaskStatuses = useDetachedCallback(
    (
      links: readonly Pick<AssistantTaskLink, "threadId">[],
      avatarActivity?: ChatAvatarActivity,
      ownerKey?: string,
    ) => projection.resolveBubbleTaskStatuses(
      links, avatarActivity, ownerKey, taskStatusById, runningTaskIds, hasLaterTaskFooter,
    ),
    [hasLaterTaskFooter, runningTaskIds, taskStatusById],
  );
  const previousMessageActivities = useRef<Readonly<Record<string, ChatAvatarActivity>>>({});
  const effectiveMessageActivities = useMemo(() => {
    const activities = projection.projectMessageActivities({
      dialogueOnly,
      taskTrace,
      visibleMessages: renderedConversation.messages,
      suppressedTaskHeaderKeys,
      effectiveRunActivities,
      taskStatusById,
      runningTaskIds,
      hasLaterTaskFooter,
      previous: previousMessageActivities.current,
    });
    if (activities) previousMessageActivities.current = activities;
    return activities;
  }, [
    dialogueOnly,
    effectiveRunActivities,
    renderedConversation.messages,
    hasLaterTaskFooter,
    runningTaskIds,
    suppressedTaskHeaderKeys,
    taskStatusById,
    taskTrace,
  ]);
  const threadById = useMemo(() => projection.projectTaskThreads(referencedTasks), [referencedTasks]);
  const threadByIdRef = useRef(threadById);
  threadByIdRef.current = threadById;
  const taskSummaryTrackerRef = useRef<TaskSummaryTracker>(createTaskSummaryTracker());
  const [taskSummaryExpiryTick, setTaskSummaryExpiryTick] = useState(0);
  const taskSummaryTransition = useMemo(() => {
    void taskSummaryExpiryTick;
    return reconcileTaskSummaryTracker(taskSummaryTrackerRef.current, {
      enabled: dialogueOnly,
      scopeKey: currentThreadId,
      nowMs: Date.now(),
      currentThreadId,
      preparingInputId,
      workDispatches,
      pendingReports,
      threadById,
      taskStatusById,
      runs: renderedConversation.runs,
      startingRun: renderedConversation.startingRun,
      visibleMessages: renderedConversation.messages,
      activityMessages: messages,
      channelReplies,
      reportCompletionBindingsByRun: runCompletionReportBindings,
      questionRunIds,
      directUserInitiatedRuns,
    });
  }, [
    channelReplies,
    dialogueOnly,
    directUserInitiatedRuns,
    messages,
    pendingReports,
    questionRunIds,
    renderedConversation.messages,
    renderedConversation.runs,
    renderedConversation.startingRun,
    threadById,
    preparingInputId,
    currentThreadId,
    taskStatusById,
    taskSummaryExpiryTick,
    runCompletionReportBindings,
    workDispatches,
  ]);
  useEffect(() => {
    if (taskSummaryTransition.nextExpiryInMs === null) return;
    const timer = window.setTimeout(() => {
      setTaskSummaryExpiryTick((value) => value + 1);
    }, taskSummaryTransition.nextExpiryInMs);
    return () => window.clearTimeout(timer);
  }, [taskSummaryTransition.nextExpiryInMs]);
  const pendingTransitionStatus = useMemo(() => {
    const pending = taskSummaryTransition.pendingTasks;
    if (!pending.length) return null;
    const count = pending.length;
    const titles = pending.map((item) => item.title.trim()).filter(Boolean);
    const tooltipSeparator = locale.startsWith("zh") || locale.startsWith("ja") ? "、" : ", ";
    const tooltip = titles.length > 0 ? titles.join(tooltipSeparator) : undefined;
    if (taskSummaryTransition.showSummarizingLabel) {
      const label =
        count === 1
          ? t("agent.conversation.taskCompletedSummarizing")
          : t("agent.conversation.tasksCompletedSummarizing", { count });
      return {
        kind: "task-summary" as const,
        label,
        tooltip,
        count,
      };
    }
    if (taskSummaryTransition.reviewingTaskResults) {
      const singleTitle = count === 1 ? titles[0] : "";
      const label =
        count === 1
          ? singleTitle
            ? t("agent.conversation.taskReviewingResult", { title: singleTitle })
            : t("agent.conversation.taskReviewingResultUntitled")
          : t("agent.conversation.tasksReviewingResults", { count });
      return {
        kind: "task-review" as const,
        label,
        tooltip,
        count,
      };
    }
    return null;
  }, [
    locale,
    t,
    taskSummaryTransition.pendingTasks,
    taskSummaryTransition.reviewingTaskResults,
    taskSummaryTransition.showSummarizingLabel,
  ]);

  const resolveTaskTodoProgress = useDetachedCallback(
    (links: readonly AssistantTaskLink[], ownerKey: string) =>
      projection.resolveTaskTodoProgress(links, ownerKey, threadByIdRef.current, hasLaterTaskFooter),
    [hasLaterTaskFooter],
  );
  const filterVisibleTaskLinks = useDetachedCallback(
    (links: readonly AssistantTaskLink[], ownerKey?: string) =>
      projection.filterVisibleTaskLinks(links, ownerKey, suppressedTaskHeaderKeys),
    [suppressedTaskHeaderKeys],
  );
  const resolveSupersededTaskIds = useDetachedCallback(
    (links: readonly AssistantTaskLink[], ownerKey: string) =>
      projection.resolveSupersededTaskIds(links, ownerKey, hasLaterTaskFooter),
    [hasLaterTaskFooter],
  );
  const jumpToTaskFooter = useCallback(
    (footerKey: string) => {
      if (footerKey.startsWith("reply:")) jumpTo({ targetId: `channel-reply:${footerKey.slice(6)}` });
      else if (footerKey.startsWith("msg:")) jumpTo({ targetId: footerKey.slice(4) });
    },
    [jumpTo],
  );
  const jumpToLatestTask = useDetachedCallback(
    (threadId: string, ownerKey: string) => {
      const latest = latestTaskFooterOwnerByThreadId.get(threadId);
      if (latest && hasLaterTaskFooter(threadId, ownerKey)) jumpToTaskFooter(latest.key);
    },
    [hasLaterTaskFooter, jumpToTaskFooter, latestTaskFooterOwnerByThreadId],
  );
  const taskTraceRef = useRef(taskTrace);
  taskTraceRef.current = taskTrace;
  const stableFooterOwnerRef = useRef<{
    owners: typeof latestTaskFooterOwnerByThreadId;
    suppressed: typeof suppressedTaskHeaderKeys;
    revision: number;
  }>({
    owners: latestTaskFooterOwnerByThreadId,
    suppressed: suppressedTaskHeaderKeys,
    revision: 0,
  });
  if (
    !projection.sameTaskFooterOwnerMap(
      stableFooterOwnerRef.current.owners,
      latestTaskFooterOwnerByThreadId,
    ) ||
    !sameStringSet(stableFooterOwnerRef.current.suppressed, suppressedTaskHeaderKeys)
  ) {
    stableFooterOwnerRef.current = {
      owners: latestTaskFooterOwnerByThreadId,
      suppressed: suppressedTaskHeaderKeys,
      revision: stableFooterOwnerRef.current.revision + 1,
    };
  }
  const [pendingStop, setPendingStop] = useState<PendingTaskStop | null>(null);
  const canStopDispatchedTask = !readOnlyReason;
  const handleConfirmStopTask = useDetachedCallback(
    (threadId: string) => {
      if (!threadId) return;
      playUiSound("tick");
      void account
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
    [account, t],
  );
  const requestStopDispatchedTask = useCallback(
    (threadId: string, control: Element) => {
      if (
        !threadId ||
        account.store.stoppingThreadIds.includes(threadId) ||
        taskStatusByIdRef.current.get(threadId) === "stopping"
      ) {
        return;
      }
      setPendingStop(togglePendingTaskStop(threadId, control));
    },
    [account],
  );
  const footerMetaRevision = stableFooterOwnerRef.current.revision;
  const footerCallbacks = {
    filterVisibleTaskLinks,
    resolveSupersededTaskIds,
    resolveBubbleTaskStatuses,
    resolveTaskTodoProgress,
    jumpToLatestTask,
    onAcknowledgeUnreadTask,
    requestStopDispatchedTask,
    openAgentThread,
    prefetchAgentThread,
  };
  const footerCallbackRef = useRef(footerCallbacks);
  footerCallbackRef.current = footerCallbacks;
  const footerDisplaySigRef = useRef("");
  const footerDisplayRevisionRef = useRef(0);
  const footerDisplayRevision = useMemo(() => {
    const nextSig = computeAssistantTaskFooterDisplaySignature({
      footerMetaRevision,
      referencedTaskThreadIds,
      taskTrace,
      threadById,
      taskStatusById,
      runningTaskIds,
      stoppingTaskIds,
      taskEnvironments,
      unreadTaskTones,
    });
    if (nextSig !== footerDisplaySigRef.current) {
      footerDisplaySigRef.current = nextSig;
      footerDisplayRevisionRef.current += 1;
    }
    return footerDisplayRevisionRef.current;
  }, [
    stoppingTaskIds,
    footerMetaRevision,
    referencedTaskThreadIds,
    runningTaskIds,
    threadById,
    taskEnvironments,
    taskStatusById,
    taskTrace,
    unreadTaskTones,
  ]);
  const assistantTaskFooterContextValue = useMemo<AssistantTaskFooterLiveContextValue>(
    () => {
      void footerDisplayRevision;
      return {
        taskTraceRef,
        filterVisibleTaskLinks: (links, ownerKey) =>
          footerCallbackRef.current.filterVisibleTaskLinks(links, ownerKey),
        resolveSupersededTaskIds: (links, ownerKey) =>
          footerCallbackRef.current.resolveSupersededTaskIds(links, ownerKey),
        resolveBubbleTaskStatuses: (links, avatarActivity, ownerKey) =>
          footerCallbackRef.current.resolveBubbleTaskStatuses(links, avatarActivity, ownerKey),
        resolveTaskTodoProgress: (links, ownerKey) =>
          footerCallbackRef.current.resolveTaskTodoProgress(links, ownerKey),
        taskStatusById,
        taskEnvironments,
        runningTaskIds,
        stoppingTaskIds,
        unreadTaskTones,
        onAcknowledgeUnreadTask: footerCallbackRef.current.onAcknowledgeUnreadTask,
        onStopTask: canStopDispatchedTask
          ? (threadId, control) => footerCallbackRef.current.requestStopDispatchedTask(threadId, control)
          : undefined,
        jumpToLatestTask: (threadId, key) => footerCallbackRef.current.jumpToLatestTask(threadId, key),
        openAgentThread: (threadId) => footerCallbackRef.current.openAgentThread(threadId),
        prefetchAgentThread: (threadId) =>
          footerCallbackRef.current.prefetchAgentThread(threadId),
      };
    },
    [canStopDispatchedTask, footerDisplayRevision, onAcknowledgeUnreadTask],
  );

  const assistantChromeMapRef = useRef<ReadonlyMap<string, string>>(new Map());
  const assistantChromeKeyByMessageId = useMemo(() => {
    const next = computeAssistantChromeSignaturesByMessageId({
      dialogueOnly,
      taskTrace,
      filterVisibleTaskLinks,
    });
    const stabilized = stabilizeStringMap(assistantChromeMapRef.current, next);
    assistantChromeMapRef.current = stabilized;
    return stabilized;
  }, [dialogueOnly, filterVisibleTaskLinks, taskTrace]);

  const jumpToMessage = useCallback((messageId: string) => jumpTo({ targetId: messageId }), [jumpTo]);
  const renderAssistantHeader = useCallback(
    (message: ConversationMessage) => {
      const currentTrace = taskTraceRef.current;
      if (!dialogueOnly || !currentTrace) return undefined;
      const trace = currentTrace.byMessageId.get(message.id);
      if (!trace) return undefined;
      if (!trace.originPrompts.length && !trace.originAutomation) return undefined;
      return createElement(AssistantOriginHeader, {
        origins: trace.originPrompts,
        automationOrigin: trace.originAutomation,
        onJump: jumpToMessage,
      });
    },
    [dialogueOnly, jumpToMessage],
  );
  const renderAssistantFooter = useCallback(
    (message: ConversationMessage, avatarActivity?: ChatAvatarActivity) => {
      const currentTrace = taskTraceRef.current;
      if (!dialogueOnly || !currentTrace) return undefined;
      const trace = currentTrace.byMessageId.get(message.id);
      if (!trace) return undefined;
      const hasDispatched = trace.taskLinks.some((link) => link.dispatched);
      const ownerKey = `msg:${message.id}`;
      const footerTaskLinks = footerCallbackRef.current.filterVisibleTaskLinks(
        trace.taskLinks,
        ownerKey,
      );
      if (!hasDispatched && !footerTaskLinks.length) return undefined;
      return createElement(LiveAssistantTaskFooter, {
        messageId: message.id,
        runId: message.runId || undefined,
        avatarActivity,
      });
    },
    [dialogueOnly],
  );

  return {
    renderedConversation,
    taskTrace,
    channelReplies,
    dispatchEntries,
    dispatchThreadsByRun,
    dispatchedTaskAgents,
    taskAgentKeysById,
    threadTitlesById,
    threadIdByHandoffId,
    relatedThreadsByRun,
    runLinksByRunId,
    runReportThreads,
    taskStatusById,
    effectiveRunActivities,
    runningTaskIds,
    channelReplyTaskLinks,
    replyGroupById,
    resolveBubbleTaskStatuses,
    effectiveMessageActivities,
    threadById,
    pendingTransitionStatus,
    resolveTaskTodoProgress,
    filterVisibleTaskLinks,
    resolveSupersededTaskIds,
    jumpToLatestTask,
    pendingStop,
    setPendingStop,
    canStopDispatchedTask,
    handleConfirmStopTask,
    requestStopDispatchedTask,
    assistantTaskFooterContextValue,
    assistantChromeKeyByMessageId,
    renderAssistantHeader,
    renderAssistantFooter,
    jumpToMessage,
    suppressEmptyProcessingIndicator: taskSummaryTransition.suppressEmptyProcessingIndicator,
  };
}
