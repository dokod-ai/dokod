import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { useSnapshot } from "valtio";
import type { Snapshot } from "valtio/vanilla";
import { useService } from "@dokod/infra/di";
import type { MatterConversationReply, MatterMilestone, MatterSummary, Thread } from "@dokod/sdk";
import { menuItemClassName } from "@dokod/ui-system/components/menu-surface";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { ViewportMenuSurface } from "@dokod/ui-system/components/viewport-menu-surface";
import {
  ArchiveBoxLinedIcon,
  ArchiveRestoreLinedIcon,
  CopyIcon,
  LocateCrosshairLinedIcon,
  PinIcon,
} from "@dokod/ui-system/icons";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { formatLocaleDateTime, useDokodI18n } from "../../../i18n";
import { useVisibleInterval } from "../../../shared/useVisibleInterval";
import { requestAgentSpotlight } from "../../../shared/agentSpotlight";
import { splitWaitingStatus, useNeedsYouTasks } from "../../../shared/needsYouTasks";
import { accountPlanStore } from "../../../shared/planUpgrade";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { resolveAgentArtwork } from "../../../shared/chat/ChatLayout";
import { brandlessModelLabel, resolveThreadDisplayModel, threadDisplayModelLabel } from "../../../shared/chat/compactModelLabel";
import { runFailureMessage } from "../../../shared/chat/failure";
import { formatReasoningEffortLabel } from "../../../shared/chat/reasoningEffortLabel";
import type { TaskPromptRound } from "../../../shared/chat/taskPromptHistory";
import { getHoverPrefetcher, isMouseHoverPointer } from "../../../shared/hoverPrefetch";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import {
  IAgentWorkbench,
  isWorkingAfterRunEnded,
  progressTimeLabel,
  threadLabel,
  threadWorkDurationMs,
  threadWorkStartMs,
} from "../../agent/contract";
import { agentRefKey } from "../../agent-management/contract";
import {
  computerTitle,
  computerUnavailable,
  isLocalComputer,
  type ComputerRecord,
} from "../../computer-directory/contract";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { IWebPreview } from "../../web-preview/contract";
import { openTaskWebPreview } from "./openTaskWebPreview";
import { IDriveItemViewer, isPreviewImageResource, type DriveViewerEntry } from "../../drive/contract";
import { IAssistantInbox, IAssistantService, ILocalGitDiffDrawer } from "../contract";
import { isRunningTask } from "../domain/computerTasks";
import {
  buildHomeTaskPeekData,
  type HomeTaskDeliverable,
  type HomeTaskStatus,
} from "../domain/homeTaskPeek";
import { resolveHomeTaskStatus } from "../domain/homeTaskStatus";
import {
  buildNeedsYouItemQuote,
  formatNeedsYouItemTitle,
  type NeedsYouItem,
} from "../domain/needsYouItems";
import {
  limitMatterPeekTasks,
  matterPeekComputerId,
  selectMatterPeekTasks,
  selectMatterPrimaryTask,
  selectMatterTitleTask,
  withMilestoneFailure,
  type MatterPeekTask,
} from "../domain/matterPeek";
import { resolveMatterTaskPrompt } from "../domain/matterTaskPrompt";
import type { MatterTaskWorkspaceEnv } from "./HomeMatterDetail";
import { TaskStatusIcon, waitingLaterLabel } from "./homeTaskRailShared";
import type { HomeTaskContextMenuState } from "./HomeTaskRailContextMenu";
import { HomeTaskPeekDeliverables } from "./HomeTaskPeekDeliverables";
import { HomeTaskRailPeekShell } from "./HomeTaskRailPeekHost";
import { MatterCardLiveProgress } from "./MatterCardLiveProgress";
import { deliverableToViewerEntry } from "./useHomeTaskArtifactActions";
import { openDesktopBrowserPanel } from "../../browser/application/openPanel";
import {
  buildHomeTaskAgentMeta,
  createHomeTasksElapsedClock,
  EMPTY_PEEK_DATA,
  formatTaskElapsed,
  gitDiffIdentityKey,
  HomeTaskElapsedTime,
  HomeTasksElapsedClockContext,
  homeTaskAgentTitle,
  HomeTaskPeekArtifactButton,
  HomeTaskPeekAssistantAvatar,
  HomeTaskPeekAvatar,
  PeekHandoffButton,
  HomeTaskPeekHeaderDiff,
  HomeTaskPeekStepsReveal,
  HomeTaskPeekStepsTrigger,
  HomeTaskPeekUserAvatar,
  HomeTaskPeekUserPrompts,
  NeedsYouPeekCardContent,
  openHomeTaskGitArtifact,
  resolveTaskActivityTime,
  RUNNING_ONE_MINUTE_MS,
  useHomeTaskComputers,
  useHomeTaskPeekProgress,
  type PeekPendingQuestion,
  type PeekRelatedTask,
} from "./TaskPeekCard";
import { TaskPullRequestList } from "./TaskPullRequests";
import type { useHomeTaskHoverPeek } from "./useHomeTaskHoverPeek";

type HoverPeek = ReturnType<typeof useHomeTaskHoverPeek>;

const NO_EARLIER_ROUNDS: readonly TaskPromptRound[] = [];

export interface MatterPeekDetailSlice {
  readonly milestones?: readonly MatterMilestone[];
  readonly conversation?: Snapshot<MatterConversationReply>;
}

/** The state the card names. A Matter without Tasks has none to finish, so it names nothing. */
function resolvePill(
  matter: MatterSummary,
  primaryTask: Thread | undefined,
  primaryStopping: boolean,
  asksOwner: boolean,
): HomeTaskStatus | "later" | null {
  if (asksOwner) return "waiting";
  if (primaryStopping) return "stopping";
  // Something waits for the owner that no open question accounts for.
  if (matter.hasWaitingInput) return "later";
  if (primaryTask) {
    const status = resolveHomeTaskStatus(primaryTask);
    return status === "waiting" ? "later" : status;
  }
  if (matter.hasRunningTask) return "running";
  return matter.taskCount > 0 ? "done" : null;
}

/** The model a Task runs on and its reasoning effort; either is left out while it is unknown. */
function MatterPeekTaskModel({
  thread,
  onOpenAgent,
}: {
  readonly thread: Thread;
  readonly onOpenAgent?: (computerId: string, agentKey: string) => void;
}) {
  const displayModel = resolveThreadDisplayModel(thread);
  const agentKey = thread.agentKey?.trim() || "";
  const agentComputerId = thread.agentComputerId?.trim() || "";
  const agentLabel = agentKey ? resolveAgentArtwork(agentKey, "threadColorful").displayName : "";
  if (!displayModel.model) return null;
  const title = homeTaskAgentTitle({ agentLabel, ...displayModel });
  const name = threadDisplayModelLabel(displayModel);
  const effort = formatReasoningEffortLabel(displayModel.reasoningEffort);
  const text = (
    <span className="dokod-matter-peek__task-model">
      {[brandlessModelLabel(name), effort].filter(Boolean).join(" ")}
    </span>
  );
  return (
    <QuickTooltip label={title} side="top">
      {onOpenAgent && agentKey && agentComputerId ? (
        <button
          type="button"
          className="dokod-home-task-peek__env-btn"
          aria-label={title}
          onClick={(event) => {
            event.stopPropagation();
            playUiSound("tick");
            onOpenAgent(agentComputerId, agentKey);
          }}
        >
          {text}
        </button>
      ) : (
        text
      )}
    </QuickTooltip>
  );
}

/** Work on these Tasks is held up: it changes files on a computer that is offline. */
function isHeldUpOffline(computer: ComputerRecord | undefined, tasks: readonly Thread[]): boolean {
  return Boolean(computer && computerUnavailable(computer) === "offline" && tasks.some(isRunningTask));
}

/** The computer that has the files of the Tasks below it. */
function MatterPeekComputer({
  computer,
  name,
  tasks,
}: {
  readonly computer: ComputerRecord;
  readonly name: string;
  readonly tasks: readonly Thread[];
}) {
  const { t } = useDokodI18n();
  const local = isLocalComputer(computer.kind);
  const offline = isHeldUpOffline(computer, tasks);
  const Icon = local ? LocalRuntimeLinedIcon : CloudRuntimeLinedIcon;
  const label = offline
    ? t("assistant.tasksRail.runtimeScene.offline", { computer: name })
    : local && tasks.some(isRunningTask)
      ? t("assistant.tasksRail.runtimeScene.keepOnline", { computer: name })
      : computer.name?.trim() || name;
  return (
    <QuickTooltip label={label} side="top">
      <span className="dokod-matter-peek__computer" data-offline={offline || undefined}>
        <Icon aria-hidden size={12} className="dokod-matter-peek__computer-icon" />
        <span className="dokod-matter-peek__computer-name">{name}</span>
        {offline ? (
          <span className="dokod-matter-peek__computer-note">
            {t("assistant.tasksRail.peek.filesOffline")}
          </span>
        ) : null}
      </span>
    </QuickTooltip>
  );
}

function deliverablesFromMilestones(
  milestones: readonly MatterMilestone[] | undefined,
  taskThreadId: string,
): HomeTaskDeliverable[] {
  if (!milestones?.length) return [];
  const seen = new Set<string>();
  const out: HomeTaskDeliverable[] = [];
  for (let i = milestones.length - 1; i >= 0; i -= 1) {
    const ms = milestones[i]!;
    if (ms.kind !== "task_step") continue;
    if (ms.taskThreadId !== taskThreadId) continue;
    for (const file of ms.files) {
      const id = file.attachmentId.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({
        kind: "attachment",
        key: `attachment:${id}`,
        attachmentId: id,
        label: file.name.trim() || id,
        ...(file.mimeType ? { mimeType: file.mimeType } : {}),
        ...(file.screenshotId ? { screenshotId: file.screenshotId } : {}),
      });
    }
    if (out.length > 0) break;
  }
  return out;
}

function isImageDeliverable(item: HomeTaskDeliverable): boolean {
  return isPreviewImageResource(item.label, "mimeType" in item ? item.mimeType : undefined);
}

/** The Task peek card's face for a Matter: its state, task progress/summary, PRs and Tasks. */
function MatterPeekCardContent({
  headerAction,
  matter,
  tasks,
  detail,
  stoppingThreadIds,
  syncEnabled,
  asksOwner,
  resolveWorkspaceEnv,
  onSelectTask,
  onPrefetchTask,
  onPrefetchMatter,
  onOpenPullRequest,
  onPeekDismiss,
  onPeekCancelClose,
  onPeekRequestClose,
  peekUnreadIdsRef,
  onExpandTasks,
}: {
  readonly headerAction?: ReactNode;
  readonly matter: MatterSummary;
  readonly tasks: readonly Thread[];
  readonly detail: MatterPeekDetailSlice | null;
  readonly stoppingThreadIds: ReadonlySet<string>;
  readonly syncEnabled: boolean;
  /** A question or setup request of this Matter is open. */
  readonly asksOwner: boolean;
  readonly resolveWorkspaceEnv: (task: Thread) => MatterTaskWorkspaceEnv | undefined;
  readonly onSelectTask: (threadId: string) => void;
  readonly onPrefetchTask: (threadId: string) => Promise<void>;
  readonly onPrefetchMatter: (matterId: string) => Promise<void>;
  readonly onOpenPullRequest: (openedInDrawer: boolean) => void;
  readonly onPeekDismiss: () => void;
  readonly onPeekCancelClose: () => void;
  readonly onPeekRequestClose: () => void;
  readonly peekUnreadIdsRef: RefObject<ReadonlySet<string>>;
  readonly onExpandTasks: () => void;
}) {
  const { locale, t } = useDokodI18n();
  const needsYou = useNeedsYouTasks();
  const assistantService = useService(IAssistantService);
  const inbox = useService(IAssistantInbox);
  const workbench = useService(IAgentWorkbench);
  const driveViewer = useService(IDriveItemViewer);
  const sidebar = useService(ICompanionSidebar);
  const webPreview = useService(IWebPreview);
  const localGitDiff = useService(ILocalGitDiffDrawer);
  const homeComputers = useHomeTaskComputers(true);
  const handoffs = useSnapshot(assistantService.handoffs.store).handoffs;
  const inboxItems = useSnapshot(inbox.store).items;
  const accountPlan = useSnapshot(accountPlanStore);
  const resolvedTasks = useMemo(
    () =>
      (tasks.length > 0 ? tasks : (matter.previewTasks ?? [])).map((task) =>
        withMilestoneFailure(task, detail?.milestones),
      ),
    [detail?.milestones, matter.previewTasks, tasks],
  );
  const heldUnreadIdsRef = useRef(new Set<string>());
  useLayoutEffect(() => {
    peekUnreadIdsRef.current = heldUnreadIdsRef.current;
  }, [peekUnreadIdsRef]);
  const listed = useMemo(() => {
    for (const task of resolvedTasks) {
      if (task.progress?.canMarkDone) heldUnreadIdsRef.current.add(task.id);
    }
    return selectMatterPeekTasks(resolvedTasks, heldUnreadIdsRef.current);
  }, [resolvedTasks]);
  const [tasksExpanded, setTasksExpanded] = useState(false);
  const shown = useMemo(
    () =>
      tasksExpanded
        ? listed
        : limitMatterPeekTasks(listed, needsYou.taskIds, (id) => homeComputers.computerById.has(id)),
    [homeComputers, listed, needsYou.taskIds, tasksExpanded],
  );
  /** By the computer that has their files; a Task whose computer is not known is listed last, under no name. */
  const taskGroups = useMemo(() => {
    const groups = new Map<string, MatterPeekTask[]>();
    const unknown: MatterPeekTask[] = [];
    for (const item of shown) {
      const computerId = matterPeekComputerId(item.thread, (id) => homeComputers.computerById.has(id));
      const group = computerId ? (groups.get(computerId) ?? []) : unknown;
      group.push(item);
      if (group !== unknown) groups.set(computerId, group);
    }
    return [...groups, ...(unknown.length > 0 ? [["", unknown] as const] : [])];
  }, [homeComputers, shown]);
  const titleTask = useMemo(
    () => selectMatterTitleTask(matter, resolvedTasks),
    [matter, resolvedTasks],
  );
  /** What the card says around its title is about the Task the title names. */
  const summaryTask = useMemo(
    () => titleTask ?? selectMatterPrimaryTask(resolvedTasks, needsYou.taskIds),
    [needsYou.taskIds, resolvedTasks, titleTask],
  );
  const workspaceEnv = summaryTask ? resolveWorkspaceEnv(summaryTask) : undefined;
  const summaryTaskStatus = summaryTask ? resolveHomeTaskStatus(summaryTask) : null;
  const isSummaryStopping = Boolean(
    summaryTask && (summaryTaskStatus === "stopping" || stoppingThreadIds.has(summaryTask.id)),
  );
  const isSummaryRunning = Boolean(
    summaryTask && summaryTaskStatus === "running" && !isSummaryStopping,
  );
  const summaryRunId =
    summaryTask?.progress?.runId || summaryTask?.activity?.activeRun?.runId || "";
  const summaryStartedAt =
    summaryTask?.progress?.runStartedAt ||
    summaryTask?.activity?.activeRun?.createdAt ||
    summaryTask?.progress?.workStartedAt ||
    summaryTask?.createdAt ||
    "";
  const isSummaryCompleted = Boolean(
    summaryTask &&
      (summaryTaskStatus === "done" ||
        summaryTaskStatus === "stopped" ||
        summaryTaskStatus === "failed"),
  );
  const runningStartedAtMs = useMemo(() => {
    if (!isSummaryRunning || !summaryTask) return undefined;
    const fromWork = threadWorkStartMs(summaryTask);
    if (fromWork !== undefined) return fromWork;
    const parsed = summaryStartedAt ? Date.parse(summaryStartedAt) : Number.NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }, [isSummaryRunning, summaryStartedAt, summaryTask]);
  const [elapsedClock] = useState(createHomeTasksElapsedClock);
  const fastRunningTick =
    runningStartedAtMs !== undefined && Date.now() - runningStartedAtMs < RUNNING_ONE_MINUTE_MS;
  useLayoutEffect(() => {
    if (runningStartedAtMs === undefined) return;
    elapsedClock.tick();
  }, [elapsedClock, runningStartedAtMs]);
  useVisibleInterval(
    () => {
      elapsedClock.tick();
    },
    runningStartedAtMs === undefined ? null : fastRunningTick ? 1000 : 15_000,
    { enabled: runningStartedAtMs !== undefined },
  );
  const formatTaskTime = useCallback(
    (iso: string) => {
      if (!iso) return "";
      const relative = progressTimeLabel(iso);
      const parsed = Date.parse(iso);
      if (Number.isFinite(parsed) && Date.now() - parsed >= 7 * 24 * 60 * 60 * 1000) {
        return formatLocaleDateTime(iso, { month: "short", day: "numeric" }, locale);
      }
      return relative;
    },
    [locale],
  );
  const completedDurationMs = useMemo(
    () => (summaryTask && isSummaryCompleted ? threadWorkDurationMs(summaryTask) : undefined),
    [isSummaryCompleted, summaryTask],
  );
  const completedDurationLabel =
    completedDurationMs !== undefined
      ? formatTaskElapsed(completedDurationMs, t, { minOneSecond: true })
      : null;
  const summaryLastActivityAt =
    (summaryTask ? resolveTaskActivityTime(summaryTask) : "") || matter.lastActivityAt || "";
  const peekTimeLabel = isSummaryCompleted
    ? (completedDurationLabel ?? formatTaskTime(summaryLastActivityAt))
    : formatTaskTime(summaryLastActivityAt);
  const summaryTaskPeek = useMemo(
    () =>
      summaryTask && summaryTaskStatus
        ? buildHomeTaskPeekData({
            thread: summaryTask,
            status: summaryTaskStatus,
            handoffs,
            inboxItems,
          })
        : null,
    [handoffs, inboxItems, summaryTask, summaryTaskStatus],
  );
  // The prompt comes from the Matter's conversation, which the hover already reads. Nothing else is requested.
  const promptQuery = summaryTaskPeek?.promptQuery;
  const promptRounds = promptQuery && assistantService.taskOriginalPrompts.peek(promptQuery);
  const conversation = detail?.conversation;
  const prompt = useMemo(() => {
    if (!promptQuery) return null;
    const request = {
      taskThreadId: promptQuery.threadId,
      runId: promptQuery.resultRunId,
      milestones: detail?.milestones,
      works: handoffs,
      rounds: promptRounds,
    };
    const own = conversation ? resolveMatterTaskPrompt({ ...request, conversation }) : null;
    if (own?.text) return own;
    // Until it arrives, the open main conversation can already confirm a recent request.
    const mainId = assistantService.store.agent?.mainRouterConversationId ?? "";
    const view = assistantService.store.routerViews[mainId];
    const messages = assistantService.routerResources(mainId)?.thread.store.messages;
    const held = view && messages
      ? resolveMatterTaskPrompt({
          ...request,
          conversation: { segments: [{ messages, context: { handoffs: view.handoffs, runLinks: view.runLinks } }] },
          partial: true,
        })
      : null;
    return held?.text ? held : own;
  }, [assistantService, conversation, detail?.milestones, handoffs, promptQuery, promptRounds]);
  const [conversationSettled, setConversationSettled] = useState(false);
  useEffect(() => {
    if (!syncEnabled) return;
    let active = true;
    // Joins the read the hover started.
    void onPrefetchMatter(matter.id).then(() => {
      if (active) setConversationSettled(true);
    });
    return () => {
      active = false;
    };
  }, [matter.id, onPrefetchMatter, syncEnabled]);
  // Its line is held open until the conversation arrives, so the words land without moving the card.
  const quotedPrompt = prompt ? prompt.text : promptQuery && !conversationSettled ? undefined : "";
  const summaryAgentKey = summaryTask?.agentKey?.trim() || "";
  const summaryAgentLabel = summaryTask
    ? homeTaskAgentTitle({
        agentLabel: summaryAgentKey
          ? resolveAgentArtwork(summaryAgentKey, "threadColorful").displayName
          : "",
        ...resolveThreadDisplayModel(summaryTask),
      })
    : "";
  const matterTitle = titleTask?.title || matter.title || t("assistant.matters.untitled");
  const pill = resolvePill(matter, summaryTask, isSummaryStopping, asksOwner);
  const summaryTone =
    summaryTaskStatus && splitWaitingStatus(summaryTaskStatus, summaryTask?.id, needsYou);
  const totalTaskCount = Math.max(
    matter.taskCount,
    matter.taskThreadIds.length,
    resolvedTasks.length,
  );
  const hiddenCount = Math.max(0, totalTaskCount - shown.length);
  const isSingleTask = totalTaskCount === 1 && shown.length === 1;
  const pullRequests = matter.pullRequests ?? [];

  const summaryLiveFallbackLabel = useMemo(() => {
    if (!isSummaryRunning || !summaryTask) return "";
    const hasMatchingCurrentRunPreview = Boolean(
      summaryTask.preview?.currentRun &&
        (!summaryRunId || summaryTask.preview.currentRun.runId === summaryRunId),
    );
    const currentRunReplyText =
      hasMatchingCurrentRunPreview && summaryRunId
        ? summaryTask.preview?.currentRun?.reply?.excerpt?.trim() || ""
        : "";
    const bgDescription =
      [...(summaryTask.backgroundTasks ?? [])]
        .reverse()
        .find((item) => item.description?.trim())
        ?.description?.trim() || "";
    const todo = summaryTask.progress?.todoProgress;
    const todoText =
      todo && todo.totalSteps > 0
        ? todo.completedSteps < todo.totalSteps
          ? t("assistant.tasksRail.peek.stepsProgressRunning", {
              current: Math.min(todo.completedSteps + 1, todo.totalSteps),
              total: todo.totalSteps,
            })
          : t("assistant.tasksRail.peek.stepsProgress", {
              completed: todo.completedSteps,
              total: todo.totalSteps,
            })
        : "";
    const raw = currentRunReplyText || bgDescription || todoText;
    return raw ? stripMarkdownForPlainText(raw) : "";
  }, [isSummaryRunning, summaryRunId, summaryTask, t]);

  // Task-owned summary for non-running tasks (never doko's main-chat reply behind an Agent avatar).
  const taskStaticSummary = useMemo(() => {
    if (!summaryTask || isSummaryRunning) return "";
    if (isSummaryStopping) return t("assistant.tasksRail.status.stopping");
    if (summaryTone === "later") return waitingLaterLabel(summaryTask.progress, t);
    if (summaryTaskPeek?.failureClass) {
      return runFailureMessage(summaryTaskPeek.failureClass, t, {
        ...accountPlan,
        noLocal: workspaceEnv?.location !== "local",
      });
    }
    if (summaryTaskPeek?.summary.trim()) return summaryTaskPeek.summary.trim();
    const milestones = detail?.milestones;
    if (milestones?.length) {
      for (let i = milestones.length - 1; i >= 0; i -= 1) {
        const ms = milestones[i]!;
        if (ms.kind !== "task_step") continue;
        if (ms.taskThreadId !== summaryTask.id) continue;
        const excerpt = ms.replyExcerpt.trim();
        if (excerpt) return stripMarkdownForPlainText(excerpt);
      }
    }
    if (summaryTaskStatus === "waiting") {
      return t(`assistant.tasksRail.status.${splitWaitingStatus(summaryTaskStatus, summaryTask.id, needsYou)}`);
    }
    if (summaryTaskStatus === "failed") return t("assistant.tasksRail.status.failed");
    if (summaryTaskStatus === "stopped") return t("assistant.tasksRail.status.stopped");
    return "";
  }, [
    accountPlan,
    detail?.milestones,
    isSummaryRunning,
    isSummaryStopping,
    needsYou,
    summaryTask,
    summaryTaskPeek?.failureClass,
    summaryTaskPeek?.summary,
    summaryTaskStatus,
    summaryTone,
    t,
    workspaceEnv?.location,
  ]);

  // Pure main-chat Matter with no tasks at all falls back to latestPreview with doko/user avatar.
  const nonTaskLatestText = useMemo(
    () => (!summaryTask && matter.latestPreview ? stripMarkdownForPlainText(matter.latestPreview) : ""),
    [matter.latestPreview, summaryTask],
  );
  const showTaskRow = Boolean(summaryTask && (isSummaryRunning || taskStaticSummary));
  const hasSummaryRow = showTaskRow || Boolean(nonTaskLatestText);

  const { deliverables, deliverablesTask } = useMemo(() => {
    const resolveForTask = (task: Thread, existingPeek?: ReturnType<typeof buildHomeTaskPeekData> | null) => {
      const fromPeek = existingPeek
        ? existingPeek.deliverables
        : buildHomeTaskPeekData({ thread: task, status: resolveHomeTaskStatus(task), handoffs, inboxItems }).deliverables;
      if (fromPeek.length > 0) return fromPeek;
      return deliverablesFromMilestones(detail?.milestones, task.id);
    };

    if (summaryTask) {
      const own = resolveForTask(summaryTask, summaryTaskPeek);
      if (own.length > 0) {
        return { deliverables: own, deliverablesTask: summaryTask };
      }
    }
    const byRecency = [...resolvedTasks].sort(
      (a, b) =>
        (Date.parse(b.progress?.lastActivityAt || b.createdAt) || 0) -
        (Date.parse(a.progress?.lastActivityAt || a.createdAt) || 0),
    );
    for (const task of byRecency) {
      if (summaryTask && task.id === summaryTask.id) continue;
      const images = resolveForTask(task).filter(isImageDeliverable);
      if (images.length > 0) {
        return { deliverables: images, deliverablesTask: task };
      }
    }
    return { deliverables: [] as readonly HomeTaskDeliverable[], deliverablesTask: summaryTask ?? null };
  }, [detail?.milestones, handoffs, inboxItems, resolvedTasks, summaryTask, summaryTaskPeek]);

  // Changed lines, the first title and the Agent belong to one Task: only a Matter with a single Task shows them.
  // Steps also show when exactly one Task is running and it is the card's primary Task.
  const singleTask = isSingleTask ? summaryTask : undefined;
  const singleTaskId = singleTask?.id ?? "";
  const singleTaskPeek = (singleTask && summaryTaskPeek) || EMPTY_PEEK_DATA;
  const singleTaskMeta = useMemo(
    () =>
      singleTask
        ? buildHomeTaskAgentMeta(singleTask, { ...homeComputers, management: workbench.management, t })
        : null,
    [homeComputers, singleTask, t, workbench.management],
  );
  const activeRunningTasks = useMemo(
    () =>
      resolvedTasks.filter(
        (task) => resolveHomeTaskStatus(task) === "running" && !stoppingThreadIds.has(task.id),
      ),
    [resolvedTasks, stoppingThreadIds],
  );
  const stepsTask =
    activeRunningTasks.length === 1
      ? summaryTask && isSummaryRunning && summaryTask.id === activeRunningTasks[0]?.id
        ? summaryTask
        : undefined
      : activeRunningTasks.length === 0
        ? singleTask
        : undefined;
  const stepsTaskId = stepsTask?.id ?? "";
  const stepsTaskStatus = isSummaryStopping ? "stopping" : (summaryTaskStatus ?? "done");
  const stepsTaskPeek = (stepsTask && summaryTaskPeek) || EMPTY_PEEK_DATA;
  const canToggleSteps =
    Boolean(stepsTaskPeek.stepsProgress) &&
    (stepsTaskStatus === "running" ||
      stepsTaskStatus === "stopping" ||
      stepsTaskStatus === "waiting");
  const [stepsToggled, setStepsToggled] = useState(false);
  const stepsExpanded = canToggleSteps && stepsToggled;
  useEffect(() => {
    if (!canToggleSteps) setStepsToggled(false);
  }, [canToggleSteps]);
  // The checklist is read only once the owner unfolds it, never on hover.
  const liveStepsRunId =
    stepsTask && stepsTaskStatus === "running" && !isWorkingAfterRunEnded(stepsTask)
      ? stepsTaskPeek.runningRunId
      : undefined;
  const stepsView = useHomeTaskPeekProgress(
    stepsTaskId,
    stepsTaskStatus,
    stepsTaskPeek,
    stepsExpanded,
    { subscribeLive: Boolean(liveStepsRunId) },
  );
  const taskDiff =
    pullRequests.length === 0 && singleTaskPeek.pullRequests.length === 0 ? singleTaskPeek.diff : null;
  const gitArtifact =
    taskDiff && deliverables.length === 0 && singleTaskPeek.primaryArtifact?.kind === "git-diff"
      ? singleTaskPeek.primaryArtifact
      : null;
  const taskDiffIdentityKey = gitDiffIdentityKey(singleTaskId, taskDiff);
  const singleComputer = homeComputers.computerById.get(singleTask?.workspaceComputerId?.trim() || "");
  const hasFoot = Boolean(singleComputer || (singleTask && resolveThreadDisplayModel(singleTask).model));
  const handleOpenAgent = useCallback(
    (computerId: string, agentKey: string) => {
      requestAgentSpotlight(agentRefKey({ computerId, agentKey }));
      void workbench.restoreLocation({ surface: "computers" });
    },
    [workbench],
  );

  const handleOpenDeliverable = useCallback(
    (deliverable: HomeTaskDeliverable) => {
      playUiSound("tick");
      if (deliverable.kind === "web-preview") {
        openTaskWebPreview(sidebar, webPreview, deliverable.url);
        return;
      }
      if (deliverable.kind === "external-link") {
        if (!openDesktopBrowserPanel(sidebar, sidebar.store.scopeKey, deliverable.url)) {
          window.open(deliverable.url, "_blank", "noopener,noreferrer");
        }
        return;
      }

      const galleryEntries: DriveViewerEntry[] = [];
      let targetIndex = -1;
      for (const item of deliverables) {
        const entry = deliverableToViewerEntry(item, workbench.previewAttachments, inbox);
        if (!entry) continue;
        if (item.key === deliverable.key) {
          targetIndex = galleryEntries.length;
        }
        galleryEntries.push(entry);
      }

      if (targetIndex === -1) {
        const fallbackEntry = deliverableToViewerEntry(
          deliverable,
          workbench.previewAttachments,
          inbox,
        );
        if (fallbackEntry) {
          targetIndex = galleryEntries.length;
          galleryEntries.push(fallbackEntry);
        }
      }

      if (galleryEntries.length > 0 && targetIndex >= 0) {
        driveViewer.openGallery(galleryEntries, targetIndex);
        return;
      }

      if (deliverablesTask) {
        onSelectTask(deliverablesTask.id);
      }
    },
    [deliverables, deliverablesTask, driveViewer, inbox, onSelectTask, sidebar, webPreview, workbench.previewAttachments],
  );

  return (
    <>
      <div className="dokod-home-task-peek__top">
        <div className="dokod-home-task-peek__head">
          <div className="dokod-home-task-peek__status-group dokod-matter-peek__status">
            {pill ? (
              <span className={`dokod-home-task-peek__status-pill is-${pill}`}>
                <span className="dokod-home-task-peek__status-dot" aria-hidden="true" />
                <span className="dokod-home-task-peek__status-text">
                  {t(`assistant.tasksRail.status.${pill}`)}
                </span>
              </span>
            ) : null}
            {isSummaryRunning && runningStartedAtMs !== undefined ? (
              <HomeTasksElapsedClockContext.Provider value={elapsedClock}>
                <HomeTaskElapsedTime
                  startedAtMs={runningStartedAtMs}
                  className="dokod-home-task-peek__time"
                />
              </HomeTasksElapsedClockContext.Provider>
            ) : peekTimeLabel ? (
              <span className="dokod-home-task-peek__time">{peekTimeLabel}</span>
            ) : null}
            {canToggleSteps && stepsTaskPeek.stepsProgress ? (
              <HomeTaskPeekStepsTrigger
                threadId={stepsTaskId}
                status={stepsTaskStatus}
                stepsProgress={stepsTaskPeek.stepsProgress}
                loadedSteps={
                  // Folded, the checklist is no longer followed and its steps fall behind.
                  stepsExpanded && stepsView.current?.todo?.kind === "found"
                    ? stepsView.current.todo.steps
                    : undefined
                }
                expanded={stepsExpanded}
                onToggle={() => setStepsToggled((prev) => !prev)}
              />
            ) : null}
            {taskDiff && !gitArtifact ? (
              <HomeTaskPeekHeaderDiff diff={taskDiff} identityKey={taskDiffIdentityKey} />
            ) : null}
          </div>
          {headerAction}
        </div>
        <HomeTaskPeekStepsReveal
          threadId={stepsTaskId}
          status={stepsTaskStatus}
          stepsProgress={stepsExpanded ? stepsTaskPeek.stepsProgress : undefined}
          runningRunId={liveStepsRunId}
          progress={stepsView.current}
        />
        <HomeTaskPeekUserPrompts
          identityKey={summaryTask?.id ?? matter.id}
          title={matterTitle}
          initialTitle={singleTaskPeek.initialTitle}
          key={summaryTask?.id ?? matter.id}
          followup={quotedPrompt}
          followupSender={prompt?.sender}
          isFollowup={prompt?.isFollowup}
          earlier={NO_EARLIER_ROUNDS}
          agentKey={summaryAgentKey}
          agentLabel={summaryAgentLabel}
          hasNext={hasSummaryRow}
          isPeekOpen
          onPeekCancelClose={onPeekCancelClose}
          onPeekRequestClose={onPeekRequestClose}
        />
        {showTaskRow && summaryTask ? (
          <div className="dokod-home-task-peek__summary-row">
            <HomeTaskPeekAvatar
              agentKey={summaryAgentKey}
              agentLabel={summaryAgentLabel}
            />
            <p
              className={`dokod-home-task-peek__summary dokod-clamp-text${
                isSummaryRunning
                  ? " is-running"
                  : summaryTone === "waiting"
                    ? " is-waiting"
                    : summaryTone === "failed"
                      ? " is-failed"
                      : ""
              }`}
            >
              {isSummaryRunning ? (
                <MatterCardLiveProgress
                  className="dokod-clamp-text min-w-0"
                  threadId={summaryTask.id}
                  runId={summaryRunId}
                  startedAt={summaryStartedAt}
                  lastActivityAt={summaryTask.progress?.lastActivityAt || ""}
                  label={summaryLiveFallbackLabel}
                  active
                  subscribeLive={syncEnabled}
                  enableStaleNotice={false}
                  showElapsed={false}
                />
              ) : (
                <SoftWrapText text={taskStaticSummary} />
              )}
            </p>
          </div>
        ) : nonTaskLatestText ? (
          <div className="dokod-home-task-peek__summary-row">
            {matter.latestPreviewFromAssistant ? (
              <HomeTaskPeekAssistantAvatar />
            ) : (
              <HomeTaskPeekUserAvatar />
            )}
            <p
              className={`dokod-home-task-peek__summary dokod-clamp-text${
                pill === "waiting" ? " is-waiting" : pill === "failed" ? " is-failed" : ""
              }`}
            >
              <SoftWrapText text={nonTaskLatestText} />
            </p>
          </div>
        ) : null}
        {pullRequests.length > 0 ? (
          <div className="dokod-matter-peek__prs">
            <TaskPullRequestList
              pullRequests={pullRequests}
              identityKey={matter.id}
              onOpen={onOpenPullRequest}
            />
          </div>
        ) : null}
        {deliverables.length > 0 && deliverablesTask ? (
          <div style={{ marginTop: pullRequests.length > 0 ? 6 : 12 }}>
            {deliverablesTask !== summaryTask ? (
              <OverflowTooltip label={threadLabel(deliverablesTask)}>
                <div className="dokod-matter-peek__deliverables-source">
                  {t("assistant.matters.deliverablesFrom", { title: threadLabel(deliverablesTask) })}
                </div>
              </OverflowTooltip>
            ) : null}
            <HomeTaskPeekDeliverables
              deliverables={deliverables}
              attachments={workbench.previewAttachments}
              identityKey={deliverablesTask.id}
              isPeekOpen
              remoteSyncEnabled={syncEnabled}
              onOpenDeliverable={(deliverable) => {
                if (
                  deliverable.kind === "web-preview" ||
                  deliverable.kind === "external-link"
                ) {
                  onPeekRequestClose();
                } else {
                  onPeekCancelClose();
                }
                handleOpenDeliverable(deliverable);
              }}
              onOpenAll={() => onSelectTask(deliverablesTask.id)}
              onPeekCancelClose={onPeekCancelClose}
              onPeekRequestClose={onPeekRequestClose}
            />
          </div>
        ) : null}
        {gitArtifact && singleTask && singleTaskMeta ? (
          <div style={{ marginTop: 12 }}>
            <HomeTaskPeekArtifactButton
              artifact={gitArtifact}
              identityKey={taskDiffIdentityKey}
              onOpen={() => {
                onPeekDismiss();
                openHomeTaskGitArtifact({
                  artifact: gitArtifact,
                  thread: singleTask,
                  meta: singleTaskMeta,
                  workspace: homeComputers.computerById.get(singleTaskMeta.workspaceComputerId),
                  diff: taskDiff,
                  localGitDiff,
                  sidebar,
                });
              }}
            />
          </div>
        ) : null}
      </div>
      {isSingleTask && summaryTask ? (
        hasFoot ? (
          <div className="dokod-home-task-peek__env-bar dokod-matter-peek__foot">
            {singleComputer ? (
              <MatterPeekComputer
                computer={singleComputer}
                name={computerTitle(singleComputer, homeComputers.computers)}
                tasks={[summaryTask]}
              />
            ) : null}
            <MatterPeekTaskModel
              thread={summaryTask}
              onOpenAgent={(computerId, agentKey) => {
                onPeekDismiss();
                handleOpenAgent(computerId, agentKey);
              }}
            />
          </div>
        ) : null
      ) : shown.length > 0 ? (
        <div className="dokod-home-task-peek__related-task-bar dokod-matter-peek__tasks">
          {taskGroups.map(([computerId, items]) => {
            const computer = homeComputers.computerById.get(computerId);
            const threads = items.map(({ thread }) => thread);
            const offline = isHeldUpOffline(computer, threads);
            return (
              <div
                key={computerId}
                className={computer || taskGroups.length > 1 ? "dokod-matter-peek__computer-tasks" : undefined}
              >
                <div className="dokod-matter-peek__tasks-head">
                  {computer ? (
                    <MatterPeekComputer
                      computer={computer}
                      name={computerTitle(computer, homeComputers.computers)}
                      tasks={threads}
                    />
                  ) : taskGroups.length > 1 ? (
                    t("assistant.tasksRail.peek.computerUnknown")
                  ) : (
                    t("assistant.matters.taskCount", { count: totalTaskCount })
                  )}
                </div>
                {items.map(({ thread, status: taskStatus }) => {
                  const shownStatus = splitWaitingStatus(taskStatus, thread.id, needsYou);
                  const todo = thread.progress?.todoProgress;
                  const showSteps =
                    (taskStatus === "running" || taskStatus === "waiting") &&
                    todo &&
                    todo.totalSteps > 0;
                  const heldUp = offline && isRunningTask(thread);
                  return (
                    <button
                      key={thread.id}
                      type="button"
                      className="dokod-home-task-peek__related-task"
                      onPointerEnter={(event) => {
                        if (isMouseHoverPointer(event)) {
                          getHoverPrefetcher().schedule(`thread:${thread.id}`, () => onPrefetchTask(thread.id));
                        }
                      }}
                      onPointerLeave={(event) => {
                        if (event.pointerType === "mouse") {
                          getHoverPrefetcher().cancel(`thread:${thread.id}`);
                        }
                      }}
                      onPointerDown={(event) => {
                        if (event.button === 0) {
                          getHoverPrefetcher().now(`thread:${thread.id}`, () => onPrefetchTask(thread.id));
                        }
                      }}
                      onFocus={() => getHoverPrefetcher().now(`thread:${thread.id}`, () => onPrefetchTask(thread.id))}
                      onClick={() => onSelectTask(thread.id)}
                    >
                      <QuickTooltip label={t(`assistant.tasksRail.status.${shownStatus}`)} side="top">
                        <span
                          role="img"
                          aria-label={t(`assistant.tasksRail.status.${shownStatus}`)}
                          className="dokod-matter-peek__task-status"
                          data-held-up={heldUp || undefined}
                        >
                          <TaskStatusIcon status={heldUp ? "later" : shownStatus} size={14} />
                        </span>
                      </QuickTooltip>
                      <span className="dokod-home-task-peek__related-task-title">{threadLabel(thread)}</span>
                      {showSteps ? (
                        <span className="dokod-matter-peek__task-steps">
                          {todo.completedSteps}/{todo.totalSteps}
                        </span>
                      ) : null}
                      <MatterPeekTaskModel thread={thread} />
                    </button>
                  );
                })}
              </div>
            );
          })}
          {shown.length < listed.length ? (
            <button
              type="button"
              className="dokod-matter-peek__more"
              onClick={() => {
                playUiSound("tick");
                setTasksExpanded(true);
                onExpandTasks();
              }}
            >
              {t("assistant.matters.moreTasks", { count: hiddenCount })}
            </button>
          ) : hiddenCount > 0 ? (
            <span className="dokod-matter-peek__more">
              {t("assistant.matters.moreTasks", { count: hiddenCount })}
            </span>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function MatterNeedsYouPeek({
  rowKey,
  item,
  anchorElement,
  hoverPeek,
  resolveNeedsYouTask,
  answeringQuestionOptionIds,
  onOpenNeedsYou,
  onQuoteNeedsYou,
  isNeedsYouDismissing,
  onAnswerNeedsYou,
  onAnswerNeedsYouText,
  onSelectTask,
}: {
  readonly rowKey: string;
  readonly item: NeedsYouItem;
  readonly anchorElement: HTMLElement | null;
  readonly hoverPeek: Pick<
    HoverPeek,
    | "isPeekHeldOpen"
    | "handlePeekClose"
    | "handlePeekCancelClose"
    | "handlePeekRequestClose"
    | "holdPeekForAnswer"
    | "dismissPeekAndRowTooltip"
  >;
  readonly resolveNeedsYouTask: (
    item: NeedsYouItem,
  ) => { readonly threadId: string; readonly title: string } | undefined;
  readonly answeringQuestionOptionIds: Readonly<Record<string, string>>;
  readonly onOpenNeedsYou: (key: string) => void;
  readonly onQuoteNeedsYou: (key: string) => void;
  readonly isNeedsYouDismissing: (item: NeedsYouItem) => boolean;
  readonly onAnswerNeedsYou: (key: string, optionId: string) => void;
  readonly onAnswerNeedsYouText: (key: string, text: string) => void;
  readonly onSelectTask: (threadId: string) => void;
}) {
  const { t } = useDokodI18n();
  const handleOpenItem = useCallback(() => {
    hoverPeek.dismissPeekAndRowTooltip();
    onOpenNeedsYou(rowKey);
  }, [hoverPeek, onOpenNeedsYou, rowKey]);
  const handleQuote = useCallback(() => {
    hoverPeek.dismissPeekAndRowTooltip();
    onQuoteNeedsYou(rowKey);
  }, [hoverPeek, onQuoteNeedsYou, rowKey]);
  const canQuote =
    item.kind === "question" ||
    (item.kind === "setup-request" && Boolean(item.routerConversationId));
  const quoteMention = useCallback(
    () => buildNeedsYouItemQuote(item, t),
    [item, t],
  );
  const handleAnswer = useCallback(
    (optionId: string) => onAnswerNeedsYou(rowKey, optionId),
    [onAnswerNeedsYou, rowKey],
  );
  const { holdPeekForAnswer } = hoverPeek;
  const handleSubmitAnswer = useCallback(
    (text: string) => onAnswerNeedsYouText(rowKey, text),
    [onAnswerNeedsYouText, rowKey],
  );
  const dismissing = isNeedsYouDismissing(item);
  const answeringOptionId =
    item.kind === "question" ? answeringQuestionOptionIds[item.replyId] : undefined;

  const pendingQuestion = useMemo<PeekPendingQuestion>(() => {
    const q = item.kind === "question" ? item.reply?.question : undefined;
    return {
      key: rowKey,
      ...(q?.title?.trim() ? { title: q.title.trim() } : {}),
      ...(q?.background?.trim() ? { background: q.background.trim() } : {}),
      ...(q?.details?.trim() ? { details: q.details.trim() } : {}),
      prompt: q?.prompt || formatNeedsYouItemTitle(item, t),
      options: q?.options ?? [],
      ...(q ? { onAnswer: handleAnswer, onSubmitAnswer: handleSubmitAnswer, onAnswerEditingChange: holdPeekForAnswer } : {}),
      answeringOptionId,
      dismissing: dismissing || Boolean(answeringOptionId),
    };
  }, [
    answeringOptionId,
    dismissing,
    handleAnswer,
    handleSubmitAnswer,
    holdPeekForAnswer,
    item,
    rowKey,
    t,
  ]);

  const linkedTask = resolveNeedsYouTask(item);
  const relatedTask = useMemo<PeekRelatedTask | undefined>(() => {
    if (!linkedTask) return undefined;
    return {
      threadId: linkedTask.threadId,
      title: linkedTask.title,
      onOpen: () => {
        hoverPeek.dismissPeekAndRowTooltip();
        onSelectTask(linkedTask.threadId);
      },
    };
  }, [hoverPeek, linkedTask, onSelectTask]);

  return (
    <HomeTaskRailPeekShell
      threadId={rowKey}
      anchorElement={anchorElement}
      isPeekHeldOpen={hoverPeek.isPeekHeldOpen}
      onPeekClose={hoverPeek.handlePeekClose}
      onPeekCancelClose={hoverPeek.handlePeekCancelClose}
      onPeekRequestClose={hoverPeek.handlePeekRequestClose}
    >
      <NeedsYouPeekCardContent
        timeLabel={item.timestamp ? progressTimeLabel(item.timestamp) : ""}
        question={pendingQuestion}
        quoteMention={canQuote ? quoteMention : undefined}
        onQuote={canQuote ? handleQuote : undefined}
        onOpenItem={item.kind !== "question" ? handleOpenItem : undefined}
        relatedTask={relatedTask}
      />
    </HomeTaskRailPeekShell>
  );
}

export const HomeMatterPeekHost = memo(function HomeMatterPeekHost({
  hoverPeek,
  resolveRow,
  findNeedsYou,
  resolveNeedsYouTask,
  answeringQuestionOptionIds,
  onOpenNeedsYou,
  onQuoteNeedsYou,
  handoffMention,
  onHandoff,
  isNeedsYouDismissing,
  onAnswerNeedsYou,
  onAnswerNeedsYouText,
  findMatter,
  findTasks,
  findDetail,
  stoppingThreadIds,
  asksOwner,
  resolveWorkspaceEnv,
  onSelectTask,
  onPrefetchTask,
  onPrefetchMatter,
  peekUnreadIdsRef,
  onExpandTasks,
}: {
  readonly hoverPeek: Pick<
    HoverPeek,
    | "peekController"
    | "isPeekHeldOpen"
    | "handlePeekClose"
    | "handlePeekCancelClose"
    | "handlePeekRequestClose"
    | "holdPeekForAnswer"
    | "handlePullRequestOpen"
    | "dismissPeekAndRowTooltip"
  >;
  readonly resolveRow: (matterId: string) => HTMLElement | null;
  readonly findNeedsYou: (rowKey: string) => NeedsYouItem | undefined;
  readonly resolveNeedsYouTask: (
    item: NeedsYouItem,
  ) => { readonly threadId: string; readonly title: string } | undefined;
  readonly answeringQuestionOptionIds: Readonly<Record<string, string>>;
  readonly onOpenNeedsYou: (key: string) => void;
  readonly onQuoteNeedsYou: (key: string) => void;
  readonly handoffMention: (item: MatterSummary) => string;
  readonly onHandoff: (item: MatterSummary) => void;
  readonly isNeedsYouDismissing: (item: NeedsYouItem) => boolean;
  readonly onAnswerNeedsYou: (key: string, optionId: string) => void;
  readonly onAnswerNeedsYouText: (key: string, text: string) => void;
  readonly findMatter: (matterId: string) => MatterSummary | undefined;
  readonly findTasks: (matter: MatterSummary) => readonly Thread[];
  readonly findDetail: (matterId: string) => MatterPeekDetailSlice | null;
  readonly stoppingThreadIds: ReadonlySet<string>;
  readonly asksOwner: (matter: MatterSummary) => boolean;
  readonly resolveWorkspaceEnv: (task: Thread) => MatterTaskWorkspaceEnv | undefined;
  readonly onSelectTask: (threadId: string) => void;
  readonly onPrefetchTask: (threadId: string) => Promise<void>;
  readonly onPrefetchMatter: (matterId: string) => Promise<void>;
  /** Receives the Tasks that were unread when the card opened; they keep their place on it. */
  readonly peekUnreadIdsRef: RefObject<ReadonlySet<string>>;
  readonly onExpandTasks: (matterId: string) => void;
}) {
  const { peekController } = hoverPeek;
  const { threadId: matterId, syncEnabled } = useSyncExternalStore(
    peekController.subscribe,
    peekController.get,
    peekController.get,
  );
  const needsYouItem = matterId ? findNeedsYou(matterId) : undefined;
  if (matterId && needsYouItem) {
    return (
      <MatterNeedsYouPeek
        key={matterId}
        rowKey={matterId}
        item={needsYouItem}
        anchorElement={resolveRow(matterId)}
        hoverPeek={hoverPeek}
        resolveNeedsYouTask={resolveNeedsYouTask}
        answeringQuestionOptionIds={answeringQuestionOptionIds}
        onOpenNeedsYou={onOpenNeedsYou}
        onQuoteNeedsYou={onQuoteNeedsYou}
        isNeedsYouDismissing={isNeedsYouDismissing}
        onAnswerNeedsYou={onAnswerNeedsYou}
        onAnswerNeedsYouText={onAnswerNeedsYouText}
        onSelectTask={onSelectTask}
      />
    );
  }
  const matter = matterId ? findMatter(matterId) : undefined;
  if (!matterId || !matter) return null;
  return (
    <HomeTaskRailPeekShell
      threadId={matterId}
      anchorElement={resolveRow(matterId)}
      isPeekHeldOpen={hoverPeek.isPeekHeldOpen}
      onPeekClose={hoverPeek.handlePeekClose}
      onPeekCancelClose={hoverPeek.handlePeekCancelClose}
      onPeekRequestClose={hoverPeek.handlePeekRequestClose}
    >
      <MatterPeekCardContent
        key={matterId}
        headerAction={matter.taskThreadIds.length > 0 ? (
          <div className="dokod-home-task-peek__head-actions">
            <PeekHandoffButton
              mention={() => handoffMention(matter)}
              onHandoff={() => {
                hoverPeek.dismissPeekAndRowTooltip();
                onHandoff(matter);
              }}
            />
          </div>
        ) : null}
        matter={matter}
        tasks={findTasks(matter)}
        detail={findDetail(matterId)}
        stoppingThreadIds={stoppingThreadIds}
        syncEnabled={syncEnabled}
        asksOwner={asksOwner(matter)}
        resolveWorkspaceEnv={resolveWorkspaceEnv}
        onSelectTask={(threadId) => {
          hoverPeek.dismissPeekAndRowTooltip();
          onSelectTask(threadId);
        }}
        onPrefetchTask={onPrefetchTask}
        onPrefetchMatter={onPrefetchMatter}
        onOpenPullRequest={(openedInDrawer) => {
          hoverPeek.handlePullRequestOpen(matterId, openedInDrawer);
        }}
        onPeekDismiss={hoverPeek.dismissPeekAndRowTooltip}
        onPeekCancelClose={() => hoverPeek.handlePeekCancelClose(matterId)}
        onPeekRequestClose={() => hoverPeek.handlePeekRequestClose(matterId)}
        peekUnreadIdsRef={peekUnreadIdsRef}
        onExpandTasks={() => onExpandTasks(matterId)}
      />
    </HomeTaskRailPeekShell>
  );
});

export const HomeMatterContextMenu = memo(function HomeMatterContextMenu({
  menu,
  matter,
  onClose,
  onLocateLatest,
  onCopyLink,
  onTogglePin,
  onToggleArchive,
}: {
  readonly menu: HomeTaskContextMenuState | null;
  readonly matter: MatterSummary | null;
  readonly onClose: () => void;
  readonly onLocateLatest: (matterId: string) => void;
  readonly onCopyLink: (matterId: string) => void;
  readonly onTogglePin: (matterId: string, pinned: boolean) => void;
  readonly onToggleArchive: (matter: MatterSummary) => void;
}) {
  const { t } = useDokodI18n();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const open = Boolean(menu && matter);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.focus({ preventScroll: true });
  }, [open, menu?.threadId, menu?.x, menu?.y]);

  if (!menu || !matter) return null;

  const archived = Boolean(matter.archivedAt);
  const title = matter.title || t("assistant.matters.untitled");
  const runAction = (action: () => void, event: React.MouseEvent) => {
    event.stopPropagation();
    playUiSound("detent", { event });
    onClose();
    action();
  };

  return (
    <ViewportMenuSurface
      ref={menuRef}
      open={open}
      role="menu"
      tabIndex={-1}
      aria-label={title}
      className="min-w-[176px] p-1"
      placement={{
        type: "point",
        point: { x: menu.x, y: menu.y },
        alignX: "auto",
        alignY: "auto",
        padding: 12,
        estimatedSize: { width: 184, height: archived ? 132 : 168 },
      }}
      dismissOnPointerDownOutside
      dismissOnEscape
      dismissOnScroll
      onDismiss={onClose}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key !== "Escape") event.stopPropagation();
        const items = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(
            '[role="menuitem"]:not(:disabled)',
          ),
        );
        if (items.length === 0) return;
        const activeIndex = items.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === "ArrowDown") {
          event.preventDefault();
          items[(activeIndex + 1 + items.length) % items.length]?.focus();
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          items[(activeIndex - 1 + items.length) % items.length]?.focus();
        } else if (event.key === "Home") {
          event.preventDefault();
          items[0]?.focus();
        } else if (event.key === "End") {
          event.preventDefault();
          items[items.length - 1]?.focus();
        }
      }}
    >
      <button
        type="button"
        role="menuitem"
        className={`${menuItemClassName} w-full border-0 bg-transparent text-left`}
        onClick={(event) => runAction(() => onLocateLatest(matter.id), event)}
      >
        <LocateCrosshairLinedIcon aria-hidden size={14} />
        <span>{t("assistant.matters.locateLatest")}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className={`${menuItemClassName} w-full border-0 bg-transparent text-left`}
        onClick={(event) => runAction(() => onCopyLink(matter.id), event)}
      >
        <CopyIcon aria-hidden size={14} />
        <span>{t("assistant.matters.copyLink")}</span>
      </button>
      {!archived ? (
        <button
          type="button"
          role="menuitem"
          className={`${menuItemClassName} w-full border-0 bg-transparent text-left`}
          onClick={(event) => runAction(() => onTogglePin(matter.id, !matter.pinned), event)}
        >
          <PinIcon
            aria-hidden
            size={14}
            className={matter.pinned ? "text-[var(--brand-ink)]" : undefined}
          />
          <span>{matter.pinned ? t("assistant.matters.unpin") : t("assistant.matters.pin")}</span>
        </button>
      ) : null}
      <button
        type="button"
        role="menuitem"
        className={`${menuItemClassName} w-full border-0 bg-transparent text-left`}
        onClick={(event) => runAction(() => onToggleArchive(matter), event)}
      >
        {archived ? (
          <ArchiveRestoreLinedIcon aria-hidden size={14} />
        ) : (
          <ArchiveBoxLinedIcon aria-hidden size={14} />
        )}
        <span>{archived ? t("assistant.matters.unarchive") : t("assistant.matters.archive")}</span>
      </button>
    </ViewportMenuSurface>
  );
});
