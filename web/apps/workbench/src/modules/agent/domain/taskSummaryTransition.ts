import { conversationMessageText } from "../../../shared/chat/conversation";
import { isReplySkipToolCall } from "../../../shared/chat/toolPresentation";
import type { ConversationMessage, Thread } from "./models";
import type { PublishedReply } from "./publishedReplies";
import { isRunOpeningUserMessage, type TaskExecutionStatus } from "./taskContext";
import { isWorkingAfterRunEnded } from "./taskExecutionStatus";

export interface TaskSummaryDispatch {
  readonly handoffId?: string;
  readonly sourceRunId: string;
  readonly taskThreadId: string;
  readonly agentComputerId?: string;
  readonly title: string;
  readonly firstRunPromptExcerpt?: string;
  readonly target?: {
    readonly workspaceComputerId?: string;
    readonly cwd?: string;
    readonly baseCwd?: string;
  };
  readonly phase?: string;
  readonly updatedAt?: string;
  readonly taskThreadStatus?: string;
  readonly question?: { readonly pending?: boolean } | null;
  readonly topic?: { readonly status?: string } | null;
  readonly lastRun?: {
    readonly runId?: string;
    readonly sourceRunId?: string;
    readonly status?: string;
    readonly userPromptExcerpt?: string;
    readonly reportState?: "none" | "pending" | "processing" | "reported" | "skipped" | "failed";
    readonly reportRouterRunId?: string;
    readonly reportChannel?: string;
    readonly report?: {
      readonly routerRunId?: string;
      readonly replyId?: string;
    } | null;
  } | null;
}

export interface TaskSummaryPendingReport {
  readonly taskThreadId: string;
  readonly taskRunId?: string;
  readonly routerConversationId?: string;
  readonly reportState: "pending" | "processing";
  readonly routerRunId?: string;
  readonly reportChannel?: string;
}

export interface TaskSummaryReportBinding {
  readonly taskThreadId: string;
  readonly taskRunId?: string;
}

export interface PendingTaskSummaryItem {
  readonly threadId: string;
  readonly title: string;
}

export interface TaskSummaryTransitionResult {
  readonly pendingTasks: readonly PendingTaskSummaryItem[];
  /** True only after Router `run_started` + delay (or early `reasoning`) and while no tool activity is active. */
  readonly showSummarizingLabel: boolean;
  /** True while a background task-report Run without user guidance is using tools to inspect completed task results. */
  readonly reviewingTaskResults: boolean;
  /**
   * True while a Run the user is not waiting on (a Task report or question, a native wake) has
   * no tool work to show: it may end without a reply, so bare "Thinking" would flash for nothing.
   */
  readonly suppressEmptyProcessingIndicator: boolean;
  readonly nextExpiryInMs: number | null;
}

export interface TaskSummaryTracker {
  scopeKey: string;
  activeRunRunningSince: { readonly runId: string; readonly startedAtMs: number } | null;
}

export function createTaskSummaryTracker(): TaskSummaryTracker {
  return {
    scopeKey: "",
    activeRunRunningSince: null,
  };
}

/** Delay after Router `run_started` (`state === "running"`) before revealing the summarizing label. */
export const SUMMARY_LABEL_REVEAL_DELAY_MS = 5_000;

const ACTIVE_RUN_STATES = new Set(["pending", "running", "cancel_requested"]);
const FAILED_OR_CANCELED = new Set(["failed", "canceled", "interrupted"]);
const INELIGIBLE_THREAD_STATUSES = new Set(["closed", "deleted"]);

const EMPTY_RESULT: TaskSummaryTransitionResult = {
  pendingTasks: [],
  showSummarizingLabel: false,
  reviewingTaskResults: false,
  suppressEmptyProcessingIndicator: false,
  nextExpiryInMs: null,
};

function isVisibleAssistantReply(message: ConversationMessage): boolean {
  if (message.role !== "assistant" || message.kind !== "text") return false;
  if (message.child || message.notice) return false;
  if (message.status === "failed" || message.status === "canceled") return false;
  if (message.semantics?.memorySync) return false;
  if (message.semantics && !message.semantics.userVisibleAssistantResponse) return false;
  const assistantText = message.agentItem?.item?.assistantText;
  if (
    assistantText?.phase === "ASSISTANT_PHASE_COMMENTARY" ||
    assistantText?.userVisibleResponse === false
  ) {
    return false;
  }
  const text = conversationMessageText(message);
  return typeof text === "string" && text.trim().length > 0;
}

function isReportNoticeMessage(message: ConversationMessage): boolean {
  if (message.child) return false;
  const noticeKind = message.notice?.noticeKind;
  if (noticeKind === "handoff_report" || noticeKind === "subtask_report") {
    return true;
  }
  if (message.agentItem?.item?.notice?.kind === "NOTICE_KIND_BACKGROUND_REPORT") {
    return true;
  }
  if (noticeKind === "thread_input") {
    const content = (message.input ?? message.notice?.input)?.content;
    if (
      content?.some(
        (block) =>
          block.inputKind === "handoff_report" ||
          block.inputKind === "subtask_report",
      )
    ) {
      return true;
    }
  }
  return false;
}

const BACKGROUND_INPUT_KINDS: ReadonlySet<string> = new Set([
  "handoff_report",
  "handoff_question",
  "subtask_report",
  "subtask_question",
  "native_wake",
]);

/** Whether an input message carries only background work, nothing the user sent or just finished. */
function isBackgroundInputMessage(message: ConversationMessage): boolean {
  if (message.child) return false;
  const noticeKind = message.notice?.noticeKind ?? "";
  if (noticeKind !== "thread_input") return BACKGROUND_INPUT_KINDS.has(noticeKind);
  const content = (message.input ?? message.notice?.input)?.content;
  return Boolean(
    content?.length &&
      content.every((block) => BACKGROUND_INPUT_KINDS.has(block.inputKind ?? "")),
  );
}

function runHasNativeVisibleReply(
  runId: string,
  visibleMessages: readonly ConversationMessage[],
  activityMessages: readonly ConversationMessage[] | undefined,
): boolean {
  if (!runId) return false;

  const visibleReplies: ConversationMessage[] = [];
  const visibleReplyIds = new Set<string>();
  for (const m of visibleMessages) {
    if (m.runId === runId && isVisibleAssistantReply(m)) {
      visibleReplies.push(m);
      if (m.id) visibleReplyIds.add(m.id);
    }
  }
  if (visibleReplies.length === 0) return false;

  const timeline = activityMessages ?? visibleMessages;
  let lastReportIdx = -1;
  for (let i = 0; i < timeline.length; i += 1) {
    const m = timeline[i]!;
    if (m.runId === runId && isReportNoticeMessage(m)) {
      lastReportIdx = i;
    }
  }
  if (lastReportIdx < 0) return true;

  const seenInTimeline = new Set<string>();
  for (let i = 0; i < timeline.length; i += 1) {
    const m = timeline[i]!;
    if (m.id) seenInTimeline.add(m.id);
    if (i > lastReportIdx && m.id && visibleReplyIds.has(m.id)) {
      return true;
    }
  }

  const reportOrdinal = Number(timeline[lastReportIdx]?.ordinal ?? 0);
  for (const reply of visibleReplies) {
    if (reply.id && seenInTimeline.has(reply.id)) continue;
    const replyOrdinal = Number(reply.ordinal ?? 0);
    if (reportOrdinal > 0 && replyOrdinal > 0) {
      if (replyOrdinal > reportOrdinal) return true;
    } else {
      return true;
    }
  }
  return false;
}

function channelReplyMatchesTask(
  reply: PublishedReply,
  taskThreadId: string,
  handoffIdsForTask: ReadonlySet<string> | undefined,
): boolean {
  if (reply.kind === "question") return false;
  if (reply.taskThreadId || reply.handoffId) {
    return (
      reply.taskThreadId === taskThreadId ||
      Boolean(reply.handoffId && handoffIdsForTask?.has(reply.handoffId))
    );
  }
  return true;
}

function runHasChannelReplyForTask(
  runId: string,
  taskThreadId: string,
  handoffIdsForTask: ReadonlySet<string> | undefined,
  channelReplies: readonly PublishedReply[],
): boolean {
  if (!runId) return false;
  return channelReplies.some(
    (reply) =>
      reply.runId === runId &&
      channelReplyMatchesTask(reply, taskThreadId, handoffIdsForTask),
  );
}

function isTaskCompleted(
  dispatch: TaskSummaryDispatch | undefined,
  taskThread: Thread | undefined,
  resolvedStatus: TaskExecutionStatus | undefined,
): boolean {
  const completedAwaitingRelease = Boolean(
    taskThread &&
      taskThread.currentRunState === "completed" &&
      isWorkingAfterRunEnded(taskThread),
  );
  if (
    (resolvedStatus === "running" && !completedAwaitingRelease) ||
    resolvedStatus === "stopping" ||
    resolvedStatus === "stopped" ||
    resolvedStatus === "waiting" ||
    resolvedStatus === "failed" ||
    resolvedStatus === "closed"
  ) {
    return false;
  }
  if (dispatch?.question?.pending) return false;
  if (
    FAILED_OR_CANCELED.has(dispatch?.phase ?? "") ||
    FAILED_OR_CANCELED.has(dispatch?.lastRun?.status ?? "") ||
    FAILED_OR_CANCELED.has(taskThread?.currentRunState ?? "") ||
    FAILED_OR_CANCELED.has(taskThread?.activity?.latestRun?.status ?? "") ||
    FAILED_OR_CANCELED.has(taskThread?.progress?.state ?? "")
  ) {
    return false;
  }
  if (taskThread && INELIGIBLE_THREAD_STATUSES.has(taskThread.status)) return false;
  return (
    resolvedStatus === "completed" ||
    completedAwaitingRelease ||
    dispatch?.phase === "completed" ||
    dispatch?.lastRun?.status === "completed" ||
    taskThread?.progress?.state === "finished"
  );
}

function isEligibleWebSummaryDispatch(
  dispatch: TaskSummaryDispatch,
  taskThread: Thread | undefined,
): boolean {
  if (dispatch.taskThreadStatus === "deleted" || dispatch.taskThreadStatus === "preparing") return false;
  if (
    dispatch.lastRun?.reportState === "none" ||
    dispatch.lastRun?.reportState === "skipped" ||
    dispatch.lastRun?.reportState === "failed"
  ) {
    return false;
  }
  if (dispatch.topic?.status === "active" || dispatch.topic?.status === "opening") return false;
  if (dispatch.lastRun?.reportChannel && dispatch.lastRun.reportChannel !== "web") return false;
  if (taskThread && INELIGIBLE_THREAD_STATUSES.has(taskThread.status)) return false;
  return true;
}

function latestDispatchesByTask(
  dispatches: readonly TaskSummaryDispatch[],
  currentThreadId: string,
): Map<string, TaskSummaryDispatch> {
  const byId = new Map<string, TaskSummaryDispatch>();
  for (const dispatch of dispatches) {
    const id = dispatch.taskThreadId;
    if (!id || id === currentThreadId) continue;
    const prev = byId.get(id);
    if (!prev) {
      byId.set(id, dispatch);
      continue;
    }
    const prevMs = Date.parse(prev.updatedAt || "");
    const nextMs = Date.parse(dispatch.updatedAt || "");
    if (Number.isFinite(nextMs) && (!Number.isFinite(prevMs) || nextMs >= prevMs)) {
      byId.set(id, dispatch);
    }
  }
  return byId;
}

export interface ReconcileTaskSummaryInput {
  readonly enabled: boolean;
  readonly scopeKey: string;
  readonly nowMs: number;
  readonly currentThreadId: string;
  readonly preparingInputId: string | null;
  readonly workDispatches: readonly TaskSummaryDispatch[];
  readonly pendingReports?: readonly TaskSummaryPendingReport[];
  readonly threadById: ReadonlyMap<string, Thread>;
  readonly taskStatusById: ReadonlyMap<string, TaskExecutionStatus>;
  readonly runs: readonly {
    readonly run: { readonly id: string; readonly state: string; readonly createdAt?: string; readonly exposure?: string };
  }[];
  readonly startingRun?: { readonly id: string; readonly state: string; readonly createdAt?: string; readonly exposure?: string } | null;
  readonly visibleMessages: readonly ConversationMessage[];
  /** Unfiltered conversation messages (including reasoning and tool_call) for active-run event detection. */
  readonly activityMessages?: readonly ConversationMessage[];
  readonly channelReplies: readonly PublishedReply[];
  readonly reportCompletionBindingsByRun: ReadonlyMap<string, readonly TaskSummaryReportBinding[]>;
  readonly questionRunIds?: ReadonlySet<string>;
  readonly directUserInitiatedRuns: ReadonlySet<string>;
}

/**
 * Reconciles the Router summary transition for the currently active async
 * `handoff_report` Run using server-provided report lifecycle facts:
 * - Never reveals the summarizing label before Router `run_started` + 5s (or early `reasoning`).
 * - Suppresses bare "Thinking" for the whole of a background Run, leaving tool activity visible.
 */
export function reconcileTaskSummaryTracker(
  tracker: TaskSummaryTracker,
  input: ReconcileTaskSummaryInput,
): TaskSummaryTransitionResult {
  if (!input.enabled || !input.scopeKey) {
    tracker.scopeKey = "";
    tracker.activeRunRunningSince = null;
    return EMPTY_RESULT;
  }
  if (tracker.scopeKey !== input.scopeKey) {
    tracker.scopeKey = input.scopeKey;
    tracker.activeRunRunningSince = null;
  }

  const allDispatches = latestDispatchesByTask(input.workDispatches, input.currentThreadId);
  const handoffIdsByTask = new Map<string, Set<string>>();
  for (const dispatch of input.workDispatches) {
    if (!dispatch.taskThreadId || dispatch.taskThreadId === input.currentThreadId) continue;
    if (dispatch.handoffId) {
      let set = handoffIdsByTask.get(dispatch.taskThreadId);
      if (!set) {
        set = new Set();
        handoffIdsByTask.set(dispatch.taskThreadId, set);
      }
      set.add(dispatch.handoffId);
    }
  }

  const pendingReportByTask = new Map<string, TaskSummaryPendingReport>();
  for (const report of input.pendingReports ?? []) {
    const id = report.taskThreadId;
    if (!id || id === input.currentThreadId) continue;
    const prev = pendingReportByTask.get(id);
    if (!prev || prev.reportState !== "processing" || report.reportState === "processing") {
      pendingReportByTask.set(id, {
        ...report,
        taskRunId: report.taskRunId || prev?.taskRunId,
        routerRunId: report.routerRunId || prev?.routerRunId,
        reportChannel: report.reportChannel || prev?.reportChannel,
      });
    }
  }

  let activeRun: ReconcileTaskSummaryInput["runs"][number]["run"] | undefined;
  for (let i = input.runs.length - 1; i >= 0; i -= 1) {
    const candidate = input.runs[i]!.run;
    if (ACTIVE_RUN_STATES.has(candidate.state)) {
      activeRun = candidate;
      break;
    }
  }
  if (!activeRun && input.startingRun && ACTIVE_RUN_STATES.has(input.startingRun.state)) {
    activeRun = input.startingRun;
  }
  if (activeRun?.exposure === "reply_only") {
    tracker.activeRunRunningSince = null;
    return EMPTY_RESULT;
  }

  // Tasks explicitly bound to `activeRun.id`, preserving each report's exact taskRunId.
  const boundTaskRunByActiveTask = new Map<string, string>();
  const recordActiveBinding = (taskId: string, taskRunId?: string) => {
    if (!taskId || taskId === input.currentThreadId) return;
    const existing = boundTaskRunByActiveTask.get(taskId);
    if (existing === undefined || (!existing && taskRunId)) {
      boundTaskRunByActiveTask.set(taskId, taskRunId ?? "");
    }
  };
  if (activeRun) {
    for (const binding of input.reportCompletionBindingsByRun.get(activeRun.id) ?? []) {
      recordActiveBinding(binding.taskThreadId, binding.taskRunId);
    }
    for (const dispatch of allDispatches.values()) {
      const state = dispatch.lastRun?.reportState;
      if (
        dispatch.lastRun?.reportRouterRunId === activeRun.id &&
        (state === "processing" || state === "pending")
      ) {
        recordActiveBinding(dispatch.taskThreadId, dispatch.lastRun?.runId);
      }
    }
    for (const report of pendingReportByTask.values()) {
      if (report.routerRunId === activeRun.id) {
        recordActiveBinding(report.taskThreadId, report.taskRunId);
      }
    }
  }

  const isUserInitiatedRun = activeRun && (
    Boolean(input.preparingInputId) ||
    input.directUserInitiatedRuns.has(activeRun.id) ||
    input.visibleMessages.some((message) => {
      if (message.role !== "user" || message.child) return false;
      if (message.runId === activeRun.id) return isRunOpeningUserMessage(message);
      return message.optimisticPrompt === true &&
        !message.guidance &&
        message.status !== "failed" &&
        message.status !== "unconfirmed";
    })
  );

  if (!activeRun || isUserInitiatedRun) {
    tracker.activeRunRunningSince = null;
    return EMPTY_RESULT;
  }

  if (activeRun.state === "running") {
    if (tracker.activeRunRunningSince?.runId !== activeRun.id) {
      tracker.activeRunRunningSince = { runId: activeRun.id, startedAtMs: input.nowMs };
    }
  } else {
    tracker.activeRunRunningSince = null;
  }

  let hasReasoning = false;
  let hasToolActivity = false;
  let hasReplySkip = false;
  let hasBackgroundInput = false;
  for (const message of input.activityMessages ?? input.visibleMessages) {
    if (message.runId !== activeRun.id || message.child) continue;
    if (message.kind === "reasoning") hasReasoning = true;
    else if (message.kind === "tool_call") {
      if (isReplySkipToolCall(message.agentItem?.item)) hasReplySkip = true;
      else hasToolActivity = true;
    } else if (isBackgroundInputMessage(message)) hasBackgroundInput = true;
  }
  // Guidance the user sent into the Run is waiting for an answer.
  const userGuidedRun = input.visibleMessages.some(
    (message) =>
      message.runId === activeRun.id &&
      message.role === "user" &&
      !message.child &&
      message.status !== "failed" &&
      message.status !== "canceled",
  );
  const isQuietBackgroundRun = hasBackgroundInput && !userGuidedRun && !hasToolActivity;
  const withoutSummary: TaskSummaryTransitionResult = {
    ...EMPTY_RESULT,
    suppressEmptyProcessingIndicator: isQuietBackgroundRun,
  };

  if (runHasNativeVisibleReply(activeRun.id, input.visibleMessages, input.activityMessages)) return withoutSummary;

  // Scope pending tasks strictly to tasks bound to this active Run when known;
  // do not attribute unrelated queued tasks to a handoff_question Run.
  const isQuestionOnlyRun =
    boundTaskRunByActiveTask.size === 0 && Boolean(input.questionRunIds?.has(activeRun.id));
  if (isQuestionOnlyRun) return withoutSummary;

  const candidates = boundTaskRunByActiveTask.size > 0
    ? [...boundTaskRunByActiveTask.keys()]
    : [...new Set([
        ...[...allDispatches.values()]
          .filter((d) => d.lastRun?.reportState === "processing" && !d.lastRun?.reportRouterRunId)
          .map((d) => d.taskThreadId),
        ...[...pendingReportByTask.values()]
          .filter((r) => r.reportState === "processing" && !r.routerRunId)
          .map((r) => r.taskThreadId),
      ])];

  const pendingTasks: PendingTaskSummaryItem[] = [];
  for (const threadId of candidates) {
    if (runHasChannelReplyForTask(activeRun.id, threadId, handoffIdsByTask.get(threadId), input.channelReplies)) continue;
    const dispatch = allDispatches.get(threadId);
    const pendingReport = pendingReportByTask.get(threadId);
    const taskThread = input.threadById.get(threadId);
    if (dispatch && !isEligibleWebSummaryDispatch(dispatch, taskThread)) continue;
    const reportChannel =
      pendingReport?.taskRunId &&
      dispatch?.lastRun?.runId &&
      pendingReport.taskRunId === dispatch.lastRun.runId
        ? (dispatch.lastRun.reportChannel || pendingReport.reportChannel)
        : (pendingReport?.reportChannel || dispatch?.lastRun?.reportChannel);
    if (reportChannel && reportChannel !== "web") continue;
    if (!isTaskCompleted(dispatch, taskThread, input.taskStatusById.get(threadId))) continue;
    pendingTasks.push({
      threadId,
      title: taskThread?.title?.trim() || dispatch?.title?.trim() || "",
    });
  }

  if (pendingTasks.length === 0) return withoutSummary;

  const runningMs =
    activeRun.state === "running" && tracker.activeRunRunningSince?.runId === activeRun.id
      ? Math.max(0, input.nowMs - tracker.activeRunRunningSince.startedAtMs)
      : null;

  const showSummarizingLabel = Boolean(
    runningMs !== null &&
      !hasToolActivity &&
      !hasReplySkip &&
      (hasReasoning || runningMs >= SUMMARY_LABEL_REVEAL_DELAY_MS),
  );
  const reviewingTaskResults = Boolean(
    runningMs !== null &&
      hasToolActivity &&
      !hasReplySkip &&
      !userGuidedRun,
  );
  const suppressEmptyProcessingIndicator = !showSummarizingLabel && !hasToolActivity;
  const nextExpiryInMs =
    runningMs !== null &&
      !showSummarizingLabel &&
      !hasToolActivity &&
      !hasReplySkip &&
      !hasReasoning &&
      runningMs < SUMMARY_LABEL_REVEAL_DELAY_MS
      ? Math.max(50, SUMMARY_LABEL_REVEAL_DELAY_MS - runningMs)
      : null;

  return {
    pendingTasks,
    showSummarizingLabel,
    reviewingTaskResults,
    suppressEmptyProcessingIndicator,
    nextExpiryInMs,
  };
}
