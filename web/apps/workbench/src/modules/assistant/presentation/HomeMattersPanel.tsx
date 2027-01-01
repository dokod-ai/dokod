import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import type { MatterMilestone, MatterSummary, Thread } from "@dokod/sdk";
import type { AgentHandoff, RouterRunTaskLink } from "../../handoffs/contract";
import { createAssistantMattersClient } from "@dokod/sdk/assistant-matters";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { TooltipOncePerVisitProvider } from "@dokod/ui-system/components/tooltip";
import { toast } from "@dokod/ui-system/components/sonner";
import {
  ChevronDownIcon,
  Layers2LinedIcon,
} from "@dokod/ui-system/icons";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { accountPlanStore } from "../../../shared/planUpgrade";
import { errorMessage } from "../../../shared/errors";
import { ListLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { RunningBars } from "../../../shared/RunningBars";
import { observeDocumentVisibility } from "../../../shared/useVisibleInterval";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { usePaneVisibility, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { computerDisplayName } from "../../../shared/chat/mentions";
import { normalizeAgentKey } from "../../../shared/chat/agentArtwork";
import { runFailureMessage } from "../../../shared/chat/failure";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import {
  StopTaskConfirmPopover,
  togglePendingTaskStop,
  type PendingTaskStop,
} from "../../../shared/StopTaskConfirmPopover";
import {
  IAgentWorkbench,
  isActiveTaskThread,
  progressTimeLabel,
  threadLabel,
} from "../../agent/contract";
import {
  computerTitle,
  IComputerDirectory,
  isCloudComputer,
  isLocalComputer,
} from "../../computer-directory/contract";
import { IDriveItemViewer } from "../../drive/contract";
import { IWorkspaceLiveThreads } from "../../workspaces/contract";
import { AssistantMattersController } from "../application/matters-controller";
import {
  IAssistantInbox,
  IAssistantMatters,
  IAssistantService,
  IPullRequestViewerService,
} from "../contract";
import type { ArchiveUndoPrompt } from "../domain/archiveUndo";
import { resolveHomeTaskStatus } from "../domain/homeTaskStatus";
import {
  hasUnreadFailure,
  selectMatterCurrentTask,
  selectMatterSeenTasks,
  selectNewestTask,
  computeActiveMattersCount,
  withKnownFailure,
  withMilestoneFailure,
} from "../domain/matterPeek";
import { TASK_PEEK_OVERLAY_BOUNDARY } from "../domain/taskPeekActions";
import type { ConversationLocateTarget } from "../domain/taskConversationTarget";
import {
  foldNeedsYouItems,
  formatNeedsYouItemTitle,
  needsYouOutsideMatter,
  needsYouRowKey,
  type NeedsYouItem,
} from "../domain/needsYouItems";
import {
  AssistantPanelHeaderActions,
  useAssistantPanelVisible,
} from "./AssistantHomeLayout";
import { ArchivedRowNotice, useArchivedRows, withArchivedRows, type ArchivePress } from "./ArchivedRows";
import { AssistantNeedsYouSection } from "./AssistantNeedsYouSection";
import { HomeTaskCard } from "./HomeTaskCard";
import { LiveOverviewAction } from "./HomeTasksHeaderActions";
import type { HomeTaskRailLocator } from "./HomeTasksPanel";
import { recordTaskListPointerY, waitingLaterLabel } from "./homeTaskRailShared";
import { HomeMatterDetail, type MatterTaskWorkspaceEnv } from "./HomeMatterDetail";
import type { MatterLiveProgressInput } from "./MatterCardLiveProgress";
import { HomeMatterContextMenu, HomeMatterPeekHost } from "./HomeMatterPeekHost";
import { HomeMatterRow, type MatterRowHover } from "./HomeMatterRow";
import { HomeTaskRailTooltipHost } from "./HomeTaskRailContextMenu";
import { useMatterEntrance } from "./useMatterEntrance";
import { MatterDetailSlot } from "./MatterDetailSlot";
import { EMPTY_PEEK_DATA, taskHandoffMention } from "./TaskPeekCard";
import { useHomeTaskHoverPeek } from "./useHomeTaskHoverPeek";
import { useHomeTaskNeedsYouActions } from "./useHomeTaskNeedsYouActions";
import { useNeedsYouItems } from "./useNeedsYouItems";
import { useTaskArchive } from "./useTaskArchive";
import "./assistant.css";
import "./assistantMatters.css";

const NO_NEEDS_YOU_ITEMS: readonly NeedsYouItem[] = [];
const NEVER_PREFETCH = { current: false };
const noop = () => {};

function matterHoverReadToken(matter: MatterSummary): string {
  const taskTokens = (matter.previewTasks ?? [])
    .filter((task) => task.progress?.canMarkDone)
    .map((task) => `${task.id}:${task.progress?.runId ?? ""}`)
    .sort()
    .join(",");
  return `${matter.lastActivityAt ?? ""}|${matter.taskCount}|${matter.latestPreview ?? ""}|${taskTokens}`;
}
const NO_MATTER_IDS: ReadonlySet<string> = new Set();
const MAX_HOME_LIVE_PROGRESS_SUBSCRIPTIONS = 5;
/** Hold running look on an active Matter whose task just finished cleanly until the server moves it to recent. */
const ACTIVE_FINISHING_HOLD_MS = 60_000;

/**
 * Returns `matter.latestAssistantReply` only when causal links prove it was spoken
 * by the Router Run that dispatched this exact running Task Run (never a late report
 * or reply from an earlier round).
 */
function resolveCurrentRoundDokoReply(input: {
  readonly matter: MatterSummary;
  readonly taskThreadId: string;
  readonly taskRunId: string;
  readonly runLinks: readonly RouterRunTaskLink[];
  readonly handoffs: readonly AgentHandoff[];
  readonly milestones?: readonly MatterMilestone[];
}): string {
  const { matter, taskThreadId, taskRunId, runLinks, handoffs, milestones } = input;
  if (!matter.latestPreviewFromAssistant) return "";
  const replyText = matter.latestAssistantReply.trim();
  const replyRouterRunId = matter.latestMessageLocation?.routerRunId?.trim() || "";
  if (!replyText || !replyRouterRunId || !taskThreadId || !taskRunId) return "";

  const matchedDispatchLink = runLinks.some(
    (link) =>
      link.relation === "dispatch" &&
      link.routerRunId === replyRouterRunId &&
      link.taskThreadId === taskThreadId &&
      link.taskRunId === taskRunId,
  );
  if (matchedDispatchLink) return stripMarkdownForPlainText(replyText);

  const matchedHandoff = handoffs.some(
    (handoff) =>
      handoff.taskThreadId === taskThreadId &&
      handoff.lastRun?.runId === taskRunId &&
      handoff.lastRun.sourceRunId === replyRouterRunId,
  );
  if (matchedHandoff) return stripMarkdownForPlainText(replyText);

  const matchedMilestone = Boolean(
    milestones?.some(
      (ms) =>
        ms.kind === "task_step" &&
        ms.taskThreadId === taskThreadId &&
        ms.sourceRunId === replyRouterRunId &&
        ms.taskRunIds.includes(taskRunId),
    ),
  );
  return matchedMilestone ? stripMarkdownForPlainText(replyText) : "";
}

/** Whether a Task Thread currently has a running execution that can be stopped. */
function isStoppableMatterTask(task: Thread): boolean {
  if (task.readOnlyReason === "guest_conversation") return false;
  const status = resolveHomeTaskStatus(task);
  if (status === "running" || status === "stopping") return true;
  if (status === "waiting") {
    return (
      task.currentRunState === "pending" ||
      task.currentRunState === "running" ||
      task.currentRunState === "cancel_requested"
    );
  }
  return false;
}

/** The Tasks of a Matter that are already in memory. */
function loadedMatterTasks(
  matter: MatterSummary,
  loaded: {
    readonly threadsById: Readonly<Record<string, unknown>>;
    readonly detailById: Readonly<Record<string, { readonly tasks: readonly { readonly id: string }[] } | null | undefined>>;
  },
): readonly Thread[] {
  const detailTasks = loaded.detailById[matter.id]?.tasks;
  return matter.taskThreadIds.flatMap((taskId) => {
    const thread = (loaded.threadsById[taskId] ??
      detailTasks?.find((task) => task.id === taskId) ??
      matter.previewTasks.find((task) => task.id === taskId)) as Thread | undefined;
    return thread ? [thread] : [];
  });
}

/** The open questions and setup requests that are known to belong to a Matter. */
function matterNeedsYouItems(
  matter: MatterSummary,
  items: readonly NeedsYouItem[],
  milestones: readonly MatterMilestone[] = [],
): readonly NeedsYouItem[] {
  if (items.length === 0) return items;
  const latestReplyId = matter.latestMessageLocation?.replyId;
  const outside = new Set(
    needsYouOutsideMatter(items, {
      taskThreadIds: matter.taskThreadIds,
      milestones: [
        ...milestones,
        ...(latestReplyId ? [{ id: latestReplyId, kind: "owner_decision" as const, sourceRunId: "" }] : []),
      ],
    }),
  );
  return items.filter((item) => !outside.has(item));
}

function MatterSection({
  label,
  count,
  running = false,
  variant = "past",
  open,
  onToggle,
  onLoadMore,
  loadingMore = false,
  children,
}: {
  readonly label: string;
  readonly count?: number | string;
  readonly running?: boolean;
  readonly variant?: "active" | "past";
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onLoadMore?: () => void;
  readonly loadingMore?: boolean;
  readonly children: ReactNode;
}) {
  const { t } = useDokodI18n();
  return (
    <section className="dokod-home-tasks__group" data-section-kind={variant}>
      <div className="dokod-home-tasks__group-bar">
        <button
          type="button"
          className="dokod-home-tasks__group-head"
          aria-expanded={open}
          onClick={() => {
            playUiSound("tick");
            onToggle();
          }}
        >
          <span className="dokod-home-tasks__group-label">
            <span>{label}</span>
            {count !== undefined ? (
              <span className="dokod-home-tasks__group-count">
                <RollingNumber value={count} />
              </span>
            ) : null}
            {running ? <RunningBars className="dokod-thread-status-eq" aria-hidden="true" /> : null}
          </span>
          <ChevronDownIcon
            aria-hidden
            size={14}
            className={`dokod-home-tasks__chevron${open ? "" : " is-collapsed"}`}
          />
        </button>
      </div>
      <div className="dokod-reveal-grid" data-open={open ? "true" : "false"} inert={!open || undefined}>
        <div className="dokod-reveal-clip">
          <div className="dokod-home-tasks__group-cards">
            {children}
            {onLoadMore ? (
              <Button type="button" size="xs" variant="ghost" disabled={loadingMore} onClick={onLoadMore}>
                {t("assistant.tasksRail.loadMore")}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}

export const HomeMattersPanel = memo(function HomeMattersPanel({
  pageVisible,
  progressHost,
  actionsHost,
  locatingMatterId = "",
  onSelectThread,
  onLocateNeedsYouItem,
  onLocateMessage,
  onLocateFailed,
  locateTaskRef,
}: {
  /** Whether the home page shows, also with this panel folded away or behind another tab. */
  readonly pageVisible: boolean;
  readonly progressHost: HTMLDivElement | null;
  readonly actionsHost: HTMLDivElement | null;
  readonly locatingMatterId?: string;
  readonly onSelectThread: (threadId: string) => void;
  /** Shows a message in its conversation. */
  readonly onLocateMessage: (target: ConversationLocateTarget, matterId?: string) => void;
  readonly onLocateFailed: (reason: "missing" | "failed") => void;
  readonly onLocateNeedsYouItem: (
    item: NeedsYouItem,
    options?: { readonly customAnswer?: boolean },
  ) => void;
  readonly locateTaskRef?: Ref<HomeTaskRailLocator | null>;
}) {
  const { t } = useDokodI18n();
  const homeVisible = usePaneVisibility();
  const panelVisible = useAssistantPanelVisible();
  const assistant = useService(IAssistantService);
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const matters = useService(IAssistantMatters).open(AssistantMattersController, createAssistantMattersClient);
  const liveThreads = useService(IWorkspaceLiveThreads);
  const workbench = useService(IAgentWorkbench);
  const driveViewer = useService(IDriveItemViewer);
  const computerDirectory = useService(IComputerDirectory);
  const accountPlan = useSnapshot(accountPlanStore);

  /** An open Matter shows this panel's progress in its dialog, also while the rail is folded away. */
  const panelActive = homeVisible && (panelVisible || Boolean(progressHost));
  const mattersState = useVisibleSnapshot(matters.store, panelActive);
  /** The list stands still while an open Matter covers it. */
  const listVisible = panelActive && !mattersState.selectedMatterId;
  const listState = useVisibleSnapshot(matters.store, listVisible);
  const { answeringQuestionOptionIds } = useVisibleSnapshot(assistant.store, listVisible);
  const handoffsState = useVisibleSnapshot(assistant.handoffs.store, listVisible);
  const { threadsById, stoppingThreadIds } = useVisibleSnapshot(workbench.store, listVisible);
  const stoppingThreadIdSet = useMemo(() => new Set(stoppingThreadIds), [stoppingThreadIds]);
  const liveOverviewOpen = useVisibleSnapshot(liveThreads.store, panelActive).open;
  const { computers: directoryComputers } = useVisibleSnapshot(
    computerDirectory.store.directory,
    panelActive,
  );
  const workspaceEnvByComputerId = useMemo(() => {
    const cloudComputers = directoryComputers.filter((computer) => isCloudComputer(computer.kind));
    const map = new Map<string, MatterTaskWorkspaceEnv>();
    for (const computer of directoryComputers) {
      if (isLocalComputer(computer.kind)) {
        const label =
          computerDisplayName(computer.name.trim()) ||
          t("assistant.tasksRail.environment.localComputer");
        map.set(computer.computerId, { location: "local", label });
      } else if (isCloudComputer(computer.kind)) {
        const label = computerDisplayName(computerTitle(computer, cloudComputers));
        if (label) map.set(computer.computerId, { location: "cloud", label });
      }
    }
    return map;
  }, [directoryComputers, t]);
  /** The computer of the newest loaded Task that is in the state the Matter shows. */
  const resolveMatterWorkspaceEnv = useCallback(
    (matter: MatterSummary): MatterTaskWorkspaceEnv | undefined => {
      const tasks = loadedMatterTasks(matter, { threadsById, detailById: listState.detailById });
      const task = selectMatterCurrentTask(matter, tasks) ?? selectNewestTask(tasks);
      return task?.workspaceComputerId
        ? workspaceEnvByComputerId.get(task.workspaceComputerId)
        : undefined;
    },
    [listState.detailById, threadsById, workspaceEnvByComputerId],
  );
  const workspaceEnvByMatterId = useMemo(() => {
    const map = new Map<string, MatterTaskWorkspaceEnv>();
    for (const matter of [...listState.active, ...listState.recent, ...listState.archived]) {
      const env = resolveMatterWorkspaceEnv(matter);
      if (env) map.set(matter.id, env);
    }
    return map;
  }, [listState.active, listState.archived, listState.recent, resolveMatterWorkspaceEnv]);
  const agentKeyByMatterId = useMemo(() => {
    const map = new Map<string, string>();
    for (const matter of [...listState.active, ...listState.recent, ...listState.archived]) {
      const tasks = loadedMatterTasks(matter, { threadsById, detailById: listState.detailById });
      const task = selectMatterCurrentTask(matter, tasks) ?? selectNewestTask(tasks);
      const agentKey = task?.agentKey?.trim();
      if (agentKey) map.set(matter.id, agentKey);
    }
    return map;
  }, [listState.active, listState.archived, listState.detailById, listState.recent, threadsById]);
  const runningAgentKeysByMatterId = useMemo(() => {
    const map = new Map<string, readonly string[]>();
    for (const matter of listState.active) {
      const tasks = loadedMatterTasks(matter, { threadsById, detailById: listState.detailById });
      const running = tasks
        .filter(
          (task) => resolveHomeTaskStatus(task) === "running" && !stoppingThreadIdSet.has(task.id),
        )
        .sort(
          (a, b) =>
            (Date.parse(b.progress?.lastActivityAt || b.createdAt) || 0) -
            (Date.parse(a.progress?.lastActivityAt || a.createdAt) || 0),
        );
      const keys: string[] = [];
      const seen = new Set<string>();
      for (const task of running) {
        const raw = task.agentKey?.trim();
        if (!raw) continue;
        const norm = normalizeAgentKey(raw);
        if (seen.has(norm)) continue;
        seen.add(norm);
        keys.push(raw);
        if (keys.length >= 2) break;
      }
      if (keys.length > 0) map.set(matter.id, keys);
    }
    return map;
  }, [listState.active, listState.detailById, stoppingThreadIdSet, threadsById]);
  /** Matters with a failure the owner has not opened yet, as far as the Task directory has loaded their Tasks. */
  const unreadFailureIds = useMemo(() => {
    const ids = new Set<string>();
    for (const matter of [...listState.active, ...listState.recent, ...listState.archived]) {
      const tasks = matter.taskThreadIds.flatMap((id) => (threadsById[id] as Thread | undefined) ?? []);
      if (hasUnreadFailure(tasks)) ids.add(matter.id);
    }
    return ids;
  }, [listState.active, listState.archived, listState.recent, threadsById]);
  const { actions: taskArchive } = useTaskArchive(workbench);
  const needsYouItems = useNeedsYouItems({ visible: panelActive });
  const needsYouTaskIds = useMemo(
    () => new Set(needsYouItems.flatMap((item) => item.taskThreadId || [])),
    [needsYouItems],
  );
  const [needsYouExpanded, setNeedsYouExpanded] = useState(false);
  const needsYouFolded = useMemo(
    () => foldNeedsYouItems(needsYouItems, { expanded: needsYouExpanded }),
    [needsYouExpanded, needsYouItems],
  );
  const needsYouByKey = useMemo(
    () => new Map(needsYouFolded.visible.map((item) => [needsYouRowKey(item), item])),
    [needsYouFolded],
  );
  const needsYouByKeyRef = useRef<ReadonlyMap<string, NeedsYouItem>>(needsYouByKey);
  needsYouByKeyRef.current = needsYouByKey;
  /** Active Matters that wait only for what "Needs you" already lists, which shows them instead. */
  const needsYouByMatterId = useMemo(() => {
    const map = new Map<string, NeedsYouItem>();
    if (needsYouItems.length === 0) return map;
    for (const matter of listState.active) {
      if (matter.hasRunningTask) continue;
      const item = matterNeedsYouItems(
        matter,
        needsYouItems,
        listState.detailById[matter.id]?.milestones,
      )[0];
      const alsoWaitsElsewhere = loadedMatterTasks(matter, { threadsById, detailById: listState.detailById }).some(
        (task) => !needsYouTaskIds.has(task.id) && resolveHomeTaskStatus(task) === "waiting",
      );
      if (item && !alsoWaitsElsewhere) map.set(matter.id, item);
    }
    return map;
  }, [listState.active, listState.detailById, needsYouItems, needsYouTaskIds, threadsById]);
  const needsYouByMatterIdRef = useRef(needsYouByMatterId);
  needsYouByMatterIdRef.current = needsYouByMatterId;
  const [pendingStop, setPendingStop] = useState<{ readonly commit: () => void } | null>(null);
  const [pendingTaskStop, setPendingTaskStop] = useState<PendingTaskStop | null>(null);
  const [stopsSeveralTasks, setStopsSeveralTasks] = useState(false);
  /** Being stopped and archived: off the list from the confirmation on, however long its Tasks take to stop. */
  const [stoppingIds, setStoppingIds] = useState(NO_MATTER_IDS);
  const rowMetaByMatterId = useMemo(() => {
    const map = new Map<
      string,
      {
        readonly summary: string;
        readonly suppressAssistantReply: boolean;
        readonly liveProgress?: MatterLiveProgressInput;
        readonly canStop: boolean;
        readonly stopping: boolean;
        readonly waitsLater: boolean;
      }
    >();
    const stoppingSet = new Set(stoppingThreadIds);
    for (const matter of [...listState.active, ...listState.recent, ...listState.archived]) {
      const tasks = loadedMatterTasks(matter, { threadsById, detailById: listState.detailById });
      const stoppable = matter.archivedAt ? [] : tasks.filter(isStoppableMatterTask);
      const canStop = stoppable.length > 0;
      const stopping =
        canStop &&
        stoppable.every(
          (task) => resolveHomeTaskStatus(task) === "stopping" || stoppingSet.has(task.id),
        );

      // What "Needs you" lists is not repeated here: the row shows the Matter's other work.
      const shownTasks = tasks.filter(
        (task) => !needsYouTaskIds.has(task.id) || resolveHomeTaskStatus(task) !== "waiting",
      );
      const waitsLater =
        shownTasks.some((task) => resolveHomeTaskStatus(task) === "waiting") ||
        (matter.hasWaitingInput && !matter.hasRunningTask && shownTasks.length === tasks.length);
      const currentTask =
        selectMatterCurrentTask({ ...matter, hasWaitingInput: waitsLater }, shownTasks) ??
        selectNewestTask(tasks);
      const taskStatus = currentTask ? resolveHomeTaskStatus(currentTask) : null;
      const isCurrentStopping = Boolean(
        currentTask && (taskStatus === "stopping" || stoppingSet.has(currentTask.id)),
      );
      const currentRunId =
        currentTask?.progress?.runId || currentTask?.activity?.activeRun?.runId || "";
      const hasMatchingCurrentRunPreview = Boolean(
        currentTask?.preview?.currentRun &&
          (!currentRunId || currentTask.preview.currentRun.runId === currentRunId),
      );
      const currentRunReplyText =
        hasMatchingCurrentRunPreview && currentRunId
          ? currentTask?.preview?.currentRun?.reply?.excerpt?.trim() || ""
          : "";
      const isRunningActive = Boolean(
        matter.section === "active" &&
          currentTask &&
          taskStatus === "running" &&
          !isCurrentStopping,
      );

      let summary = "";
      let suppressAssistantReply = false;
      let liveProgress: MatterLiveProgressInput | undefined;

      if (matter.section === "active" && isCurrentStopping) {
        suppressAssistantReply = true;
        summary = t("assistant.tasksRail.status.stopping");
      } else if (isRunningActive && currentTask) {
        // While a task is running, never show the previous round's Router reply.
        suppressAssistantReply = true;
        const bgDescription =
          [...(currentTask.backgroundTasks ?? [])]
            .reverse()
            .find((item) => item.description?.trim())
            ?.description?.trim() || "";
        const todo = currentTask.progress?.todoProgress;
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
        const rawLive = currentRunReplyText || bgDescription || todoText;
        const dokoReply = resolveCurrentRoundDokoReply({
          matter,
          taskThreadId: currentTask.id,
          taskRunId: currentRunId,
          runLinks: handoffsState.runLinks,
          handoffs: handoffsState.handoffs,
          milestones: listState.detailById[matter.id]?.milestones,
        });
        liveProgress = {
          threadId: currentTask.id,
          runId: currentRunId,
          startedAt:
            currentTask.progress?.runStartedAt ||
            currentTask.activity?.activeRun?.createdAt ||
            currentTask.progress?.workStartedAt ||
            currentTask.createdAt ||
            "",
          lastActivityAt: currentTask.progress?.lastActivityAt || "",
          label: rawLive ? stripMarkdownForPlainText(rawLive) : "",
          dokoReply,
          active: listVisible,
        };
      } else if (matter.section === "active" && waitsLater) {
        suppressAssistantReply = true;
        summary = waitingLaterLabel(taskStatus === "waiting" ? currentTask?.progress : undefined, t);
      } else if (!matter.latestAssistantReply.trim()) {
        const failure =
          taskStatus === "failed" && hasMatchingCurrentRunPreview
            ? currentTask?.preview?.currentRun?.failure
            : undefined;
        const failureText = failure
          ? runFailureMessage(failure.errorClass ?? "FAILURE_CLASS_UNKNOWN", t, {
              ...accountPlan,
              noLocal:
                workspaceEnvByComputerId.get(currentTask?.workspaceComputerId ?? "")?.location !==
                "local",
            })
          : "";
        const completedReplyText = hasMatchingCurrentRunPreview
          ? currentTask?.preview?.currentRun?.reply?.excerpt?.trim() || ""
          : "";
        const milestoneExcerpt = (() => {
          const milestones = listState.detailById[matter.id]?.milestones;
          if (!milestones?.length) return "";
          for (let i = milestones.length - 1; i >= 0; i -= 1) {
            const ms = milestones[i]!;
            if (currentTask && ms.taskThreadId && ms.taskThreadId !== currentTask.id) continue;
            const excerpt = ms.replyExcerpt.trim();
            if (excerpt) return excerpt;
          }
          for (let i = milestones.length - 1; i >= 0; i -= 1) {
            const excerpt = milestones[i]!.replyExcerpt.trim();
            if (excerpt) return excerpt;
          }
          return "";
        })();

        const rawReal = failureText || completedReplyText || milestoneExcerpt;
        if (rawReal) {
          summary = stripMarkdownForPlainText(rawReal);
        } else if (matter.section === "active") {
          if (taskStatus === "failed" || unreadFailureIds.has(matter.id)) {
            summary = t("assistant.tasksRail.status.failed");
          } else {
            summary = t("assistant.conversation.processing");
          }
        }
      }

      map.set(matter.id, {
        summary,
        suppressAssistantReply,
        liveProgress,
        canStop,
        stopping,
        waitsLater,
      });
    }
    return map;
  }, [
    accountPlan,
    handoffsState.handoffs,
    handoffsState.runLinks,
    listState.active,
    listState.archived,
    listState.detailById,
    listState.recent,
    listVisible,
    needsYouTaskIds,
    stoppingThreadIds,
    t,
    threadsById,
    unreadFailureIds,
    workspaceEnvByComputerId,
  ]);
  const lastRunningAgentsRef = useRef(new Map<string, readonly string[]>());
  const finishingHoldDeadlineRef = useRef(new Map<string, number>());
  const [finishingHoldTick, setFinishingHoldTick] = useState(0);
  const finishingHoldByMatterId = useMemo(() => {
    void finishingHoldTick;
    const now = Date.now();
    const activeIds = new Set(listState.active.map((matter) => matter.id));
    for (const id of [...lastRunningAgentsRef.current.keys()]) {
      if (!activeIds.has(id)) lastRunningAgentsRef.current.delete(id);
    }
    for (const id of [...finishingHoldDeadlineRef.current.keys()]) {
      if (!activeIds.has(id)) finishingHoldDeadlineRef.current.delete(id);
    }
    const held = new Map<string, { readonly agentKeys?: readonly string[]; readonly deadline: number }>();
    for (const matter of listState.active) {
      const meta = rowMetaByMatterId.get(matter.id);
      const runningAgents = runningAgentKeysByMatterId.get(matter.id);
      if (meta?.liveProgress) {
        if (runningAgents && runningAgents.length > 0) {
          lastRunningAgentsRef.current.set(matter.id, runningAgents);
        }
        finishingHoldDeadlineRef.current.delete(matter.id);
        continue;
      }
      if (matter.hasWaitingInput || unreadFailureIds.has(matter.id) || meta?.stopping) {
        finishingHoldDeadlineRef.current.delete(matter.id);
        continue;
      }
      const tasks = loadedMatterTasks(matter, { threadsById, detailById: listState.detailById });
      const currentTask = selectMatterCurrentTask(matter, tasks) ?? selectNewestTask(tasks);
      const taskStatus = currentTask ? resolveHomeTaskStatus(currentTask) : null;
      if (
        taskStatus === "failed" ||
        taskStatus === "waiting" ||
        taskStatus === "stopping" ||
        meta?.waitsLater
      ) {
        finishingHoldDeadlineRef.current.delete(matter.id);
        continue;
      }
      const observedRunning = lastRunningAgentsRef.current.has(matter.id);
      if (!observedRunning && !matter.hasUnreadDone && taskStatus !== "done") {
        continue;
      }
      let deadline = finishingHoldDeadlineRef.current.get(matter.id);
      if (deadline === undefined) {
        if (observedRunning) {
          deadline = now + ACTIVE_FINISHING_HOLD_MS;
        } else {
          const finishedAt =
            Date.parse(
              currentTask?.progress?.lastActivityAt ||
                matter.lastActivityAt ||
                "",
            ) || 0;
          deadline =
            finishedAt > 0 && now - finishedAt < ACTIVE_FINISHING_HOLD_MS
              ? finishedAt + ACTIVE_FINISHING_HOLD_MS
              : 0;
        }
        finishingHoldDeadlineRef.current.set(matter.id, deadline);
      }
      if (deadline > now) {
        const fallbackAgent = agentKeyByMatterId.get(matter.id);
        held.set(matter.id, {
          agentKeys:
            lastRunningAgentsRef.current.get(matter.id) ??
            (fallbackAgent ? [fallbackAgent] : undefined),
          deadline,
        });
      }
    }
    return held;
  }, [
    agentKeyByMatterId,
    finishingHoldTick,
    listState.active,
    listState.detailById,
    rowMetaByMatterId,
    runningAgentKeysByMatterId,
    threadsById,
    unreadFailureIds,
  ]);
  useEffect(() => {
    let earliest = Infinity;
    for (const entry of finishingHoldByMatterId.values()) {
      if (entry.deadline < earliest) earliest = entry.deadline;
    }
    if (!Number.isFinite(earliest)) return;
    const timer = setTimeout(() => {
      setFinishingHoldTick((tick) => tick + 1);
    }, Math.max(0, earliest - Date.now()) + 20);
    return () => clearTimeout(timer);
  }, [finishingHoldByMatterId]);
  const { rows: archivedRows, show: showArchivedRow, hold: holdArchivedRow } = useArchivedRows<MatterSummary>();
  const displayedRowIdsRef = useRef<readonly string[]>([]);
  const lastMatterUndoKeyRef = useRef("");

  useEffect(() => {
    if (panelActive) matters.activate();
  }, [matters, panelActive]);
  useEffect(() => {
    if (!pageVisible) {
      matters.setPageVisible(false);
      return;
    }
    const sync = (documentVisible: boolean) => matters.setPageVisible(documentVisible);
    sync(document.visibilityState === "visible");
    return observeDocumentVisibility(sync);
  }, [matters, pageVisible]);

  const [activeCollapsed, setActiveCollapsed] = useState(false);
  const [recentCollapsed, setRecentCollapsed] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [visibleRunningIds, setVisibleRunningIds] = useState<ReadonlySet<string>>(NO_MATTER_IDS);
  const [highlightedNeedsYouKey, setHighlightedNeedsYouKey] = useState("");
  const [highlightedMatterId, setHighlightedMatterId] = useState("");
  const [highlightedTaskId, setHighlightedTaskId] = useState("");
  const [highlightedMilestoneId, setHighlightedMilestoneId] = useState("");
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current);
      }
      if (lastMatterUndoKeyRef.current) {
        inbox.archiveUndo.withdraw(lastMatterUndoKeyRef.current);
        lastMatterUndoKeyRef.current = "";
      }
    };
  }, [inbox]);

  const flashLocate = useCallback(
    (kind: "needs-you" | "matter" | "task" | "milestone", id: string, settleDelayMs = 0) => {
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current);
      }
      const run = () => {
        const behavior: ScrollBehavior = prefersReducedMotion() ? "auto" : "smooth";
        setHighlightedNeedsYouKey(kind === "needs-you" ? id : "");
        if (kind === "needs-you") {
          setHighlightedMatterId("");
          setHighlightedTaskId("");
          setHighlightedMilestoneId("");
          panelRef.current
            ?.querySelector<HTMLElement>(`[data-home-task-id="${CSS.escape(id)}"]`)
            ?.scrollIntoView({ block: "nearest", behavior });
        } else if (kind === "matter") {
          setHighlightedMatterId(id);
          setHighlightedTaskId("");
          setHighlightedMilestoneId("");
          const el = panelRef.current?.querySelector<HTMLElement>(
            `.dokod-home-task-card[data-matter-id="${CSS.escape(id)}"]`,
          );
          if (!matters.store.selectedMatterId) el?.scrollIntoView({ block: "nearest", behavior });
        } else if (kind === "milestone") {
          setHighlightedMilestoneId(id);
          setHighlightedTaskId("");
          setHighlightedMatterId("");
        } else {
          setHighlightedTaskId(id);
          setHighlightedMilestoneId("");
          setHighlightedMatterId("");
        }
        highlightTimerRef.current = setTimeout(() => {
          setHighlightedNeedsYouKey("");
          setHighlightedMatterId("");
          setHighlightedTaskId("");
          setHighlightedMilestoneId("");
          highlightTimerRef.current = null;
        }, 1800);
      };
      if (settleDelayMs > 0) {
        highlightTimerRef.current = setTimeout(run, settleDelayMs);
      } else {
        run();
      }
    },
    [matters],
  );

  useImperativeHandle(
    locateTaskRef,
    () => (taskThreadId, options) => {
      if (!taskThreadId) return false;
      const delay = options?.settleDelayMs ?? 0;
      const selected = matters.store.selectedMatterId;
      if (selected) {
        const detail = matters.store.detailById[selected];
        if (detail?.tasks.some((task) => task.id === taskThreadId)) {
          flashLocate("task", taskThreadId, delay);
          return true;
        }
      }
      const inActive = matters.store.active.find((m) => m.taskThreadIds.includes(taskThreadId));
      const needsYouItem = inActive && needsYouByMatterIdRef.current.get(inActive.id);
      if (needsYouItem) {
        const key = needsYouRowKey(needsYouItem);
        if (!needsYouByKeyRef.current.has(key)) setNeedsYouExpanded(true);
        flashLocate("needs-you", key, delay);
        return true;
      }
      if (inActive) {
        setActiveCollapsed(false);
        flashLocate("matter", inActive.id, delay);
        return true;
      }
      const inRecent = matters.store.recent.find((m) => m.taskThreadIds.includes(taskThreadId));
      if (inRecent) {
        setRecentCollapsed(false);
        flashLocate("matter", inRecent.id, delay);
        return true;
      }
      const inArchived = matters.store.archived.find((m) => m.taskThreadIds.includes(taskThreadId));
      if (inArchived) {
        setArchivedOpen(true);
        flashLocate("matter", inArchived.id, delay);
        return true;
      }
      return false;
    },
    [flashLocate, matters],
  );

  const archiveMatter = useCallback(
    (item: MatterSummary, press?: ArchivePress, stopTasks = false): Promise<boolean> => {
      const undoKey = `matter:${item.id}`;
      if (lastMatterUndoKeyRef.current) {
        inbox.archiveUndo.withdraw(lastMatterUndoKeyRef.current);
      }
      lastMatterUndoKeyRef.current = undoKey;

      let prompt: ArchiveUndoPrompt | undefined;
      let archivedPromise: Promise<boolean> | undefined;
      let undone = false;
      let stoppedTaskIds: readonly string[] = [];
      const undo = () => {
        if (undone || !archivedPromise) return false;
        undone = true;
        void archivedPromise.then((ok) => {
          if (ok) {
            restoreStoppedTasks();
            void matters.setArchived(item.id, false).catch((err) => {
              toast.error(errorMessage(err, t("assistant.matters.actionFailed")));
            });
          }
          prompt?.close();
        });
        return true;
      };

      inbox.archiveUndo.offer(undoKey, undo);
      const orderedIds = displayedRowIdsRef.current;
      const showUndoRow = (from: ArchivePress) =>
        showArchivedRow(from, { id: item.id, item, orderedIds }, () => {
          inbox.archiveUndo.withdraw(undoKey);
          if (undo()) playUiSound("tick");
        });
      // Without a pressed row the list is not on screen yet, so its notice waits for the archive.
      if (press?.button?.isConnected) prompt = showUndoRow(press);

      const stopRunning = async (tasks: readonly Thread[]) => {
        const ids = tasks.filter(isActiveTaskThread).map((task) => task.id);
        stoppedTaskIds = await taskArchive.archive(ids, { quiet: true });
        if (stoppedTaskIds.length === ids.length) return true;
        toast.error(t("assistant.matters.actionFailed"));
        return false;
      };
      /** The Matter stays in the list, so the Tasks archived for it come back too. */
      const restoreStoppedTasks = () => {
        if (stoppedTaskIds.length > 0) {
          void taskArchive.unarchive(stoppedTaskIds, { fromUndo: true, quiet: true });
        }
      };
      if (stopTasks) setStoppingIds((prev) => new Set(prev).add(item.id));

      archivedPromise = matters
        .setArchived(item.id, true, stopTasks ? stopRunning : undefined)
        .then((ok) => {
          if (!ok) {
            prompt?.close();
            inbox.archiveUndo.withdraw(undoKey);
            restoreStoppedTasks();
            return false;
          }
          if (press && !press.button) {
            if (!undone) prompt = showUndoRow(press);
          } else if (!prompt) {
            toast(item.title || t("assistant.matters.untitled"), {
              action: {
                label: t("common.actions.undo"),
                onClick: () => {
                  inbox.archiveUndo.withdraw(undoKey);
                  if (undo()) playUiSound("tick");
                },
              },
            });
          }
          return true;
        })
        .catch((err) => {
          prompt?.close();
          inbox.archiveUndo.withdraw(undoKey);
          restoreStoppedTasks();
          toast.error(errorMessage(err, t("assistant.matters.actionFailed")));
          return false;
        });
      if (stopTasks) {
        void archivedPromise
          // The lists may still be from before the archive.
          .then((ok) => (ok ? matters.refresh({ includeSelected: false }) : undefined))
          .finally(() =>
            setStoppingIds((prev) => {
              const next = new Set(prev);
              next.delete(item.id);
              return next;
            }),
          );
      }
      return archivedPromise;
    },
    [inbox, matters, showArchivedRow, t, taskArchive],
  );

  const handleCardToggleArchive = useCallback(
    (item: MatterSummary, press?: ArchivePress): Promise<boolean> => {
      if (item.archivedAt) {
        inbox.archiveUndo.withdraw(`matter:${item.id}`);
        return matters.setArchived(item.id, false).catch((err) => {
          toast.error(errorMessage(err, t("assistant.matters.actionFailed")));
          return false;
        });
      }
      const matter = matters.findSummary(item.id) ?? item;
      const running =
        matter.hasRunningTask ||
        matter.previewTasks.some(isActiveTaskThread) ||
        matter.taskThreadIds.some((id) => {
          const task = workbench.store.threadsById[id];
          return Boolean(task && isActiveTaskThread(task));
        });
      if (!running) return archiveMatter(item, press);
      setPendingStop({
        commit: () => void archiveMatter(matters.findSummary(item.id) ?? item, press, true),
      });
      return Promise.resolve(false);
    },
    [archiveMatter, inbox, matters, t, workbench],
  );

  const requestStopMatter = useCallback(
    (item: MatterSummary, control: Element) => {
      setStopsSeveralTasks(item.taskCount > 1);
      setPendingTaskStop(togglePendingTaskStop(item.id, control));
    },
    [],
  );

  const handleStopMatter = useCallback(
    async (matterId: string) => {
      playUiSound("tick");
      let tasks: readonly Thread[] | null;
      try {
        tasks = await matters.readTasksToStop(matterId);
      } catch (err) {
        toast.error(errorMessage(err, t("agent.conversation.taskTrace.stopFailed")));
        return;
      }
      if (!tasks) return;
      const targetIds = tasks.filter(isStoppableMatterTask).map((task) => task.id);
      if (targetIds.length === 0) {
        toast(t("agent.conversation.taskTrace.alreadyEndedToast"));
        return;
      }
      void Promise.allSettled(targetIds.map((taskId) => workbench.stopThread(taskId))).then(
        (results) => {
          let stoppedCount = 0;
          let endedCount = 0;
          let firstError: unknown = null;
          for (const result of results) {
            if (result.status === "fulfilled") {
              if (result.value === "stopped") stoppedCount += 1;
              else endedCount += 1;
            } else if (firstError === null) {
              firstError = result.reason;
            }
          }
          if (stoppedCount > 0) {
            toast.success(t("agent.conversation.taskTrace.stopRequestedToast"));
            void matters.refresh({ includeSelected: false });
          } else if (endedCount > 0 && firstError === null) {
            toast(t("agent.conversation.taskTrace.alreadyEndedToast"));
            void matters.refresh({ includeSelected: false });
          }
          if (firstError !== null) {
            toast.error(errorMessage(firstError, t("agent.conversation.taskTrace.stopFailed")));
          }
        },
      );
    },
    [matters, t, workbench],
  );

  const handleCardTogglePin = useCallback(
    (matterId: string, pinned: boolean) => {
      void matters.setPinned(matterId, pinned).catch((err) => {
        toast.error(errorMessage(err, t("assistant.matters.actionFailed")));
      });
    },
    [matters, t],
  );

  const handlePrefetchTask = useCallback(
    (threadId: string) => workbench.prefetchThread(threadId),
    [workbench],
  );

  const handleToggleArchived = useCallback(() => {
    setArchivedOpen((prev) => {
      const next = !prev;
      if (next && !matters.store.archivedLoaded) {
        void matters.loadArchived(false);
      }
      return next;
    });
  }, [matters]);

  const handleSelectMatter = useCallback(
    (matterId: string) => {
      const mainId = assistant.store.agent?.mainRouterConversationId;
      if (mainId && assistant.store.selectedRouterConversationId !== mainId) {
        assistant.selectTab(mainId);
      }
      matters.selectMatter(matterId);
    },
    [assistant, matters],
  );

  const [fallbackLocatingMatterId, setFallbackLocatingMatterId] = useState("");
  const locateSeqRef = useRef(0);
  const handleLocateLatest = useCallback(
    async (matterId: string) => {
      const seq = ++locateSeqRef.current;
      const direct = matters.resolveLoadedLatestMessageTarget(matterId);
      if (direct) {
        setFallbackLocatingMatterId("");
        onLocateMessage(direct, matterId);
        return;
      }
      setFallbackLocatingMatterId(matterId);
      try {
        const latest = await matters.readLatestMessage(matterId);
        if (seq !== locateSeqRef.current) return;
        if (latest) onLocateMessage(latest.target, matterId);
        else onLocateFailed("missing");
      } catch {
        if (seq === locateSeqRef.current) onLocateFailed("failed");
      } finally {
        if (seq === locateSeqRef.current) setFallbackLocatingMatterId("");
      }
    },
    [matters, onLocateFailed, onLocateMessage],
  );

  const { copy: copyMatterLink } = useCopyFeedback({
    copiedLabel: t("assistant.matters.linkCopied"),
    failedLabel: t("assistant.matters.copyLinkFailed"),
  });

  const handleCopyMatterLink = useCallback(
    (matterId: string) => {
      if (!matterId || typeof window === "undefined") return;
      const url = `${window.location.origin}/tasks?matter=${encodeURIComponent(matterId)}`;
      void copyMatterLink(url);
    },
    [copyMatterLink],
  );

  /** The Task a Matter row hands over, as a mention; empty when none of its Tasks is left. */
  const matterHandoffMention = useCallback(
    (matter: MatterSummary): string => {
      const tasks = loadedMatterTasks(matter, {
        threadsById: workbench.store.threadsById,
        detailById: matters.store.detailById,
      });
      const task = selectMatterCurrentTask(matter, tasks) ?? selectNewestTask(tasks);
      return task ? taskHandoffMention(task.id, threadLabel(task)) : "";
    },
    [matters, workbench],
  );
  const handleHandoffMatter = useCallback(
    (matter: MatterSummary) => {
      playUiSound("tick");
      const mention = matterHandoffMention(matter);
      if (mention) assistant.stageMention(mention);
      else toast.error(t("assistant.matters.actionFailed"));
    },
    [assistant, matterHandoffMention, t],
  );

  /** What the owner has seen the result of stops asking for a look, as a Task row does. */
  const markTasksSeen = useCallback(
    async (tasks: readonly Thread[]) => {
      const unread = tasks.filter((task) => task.progress?.canMarkDone);
      if (unread.length === 0) return;
      // One that fails still asks for a look, and is marked the next time it is seen.
      await Promise.allSettled(
        unread.map((task) => {
          // The directory's copy also says how the Run ended, which marking the Matter's copy would erase.
          const listed = workbench.store.threadsById[task.id];
          const same = listed?.progress?.canMarkDone && listed.progress.runId === task.progress?.runId;
          return workbench.taskProgress.markDone(same ? listed : task, true);
        }),
      );
      void matters.refresh({ includeSelected: false });
    },
    [matters, workbench],
  );
  const [hoverReadTokenByMatterId, setHoverReadTokenByMatterId] = useState<
    Readonly<Record<string, string>>
  >({});
  const hoverSeenInFlightRef = useRef(new Set<string>());

  const handleHoverSeenRecentMatter = useCallback(
    (matter: MatterSummary) => {
      if (matter.section !== "recent" || matter.archivedAt || !matter.hasUnreadDone) return;
      const token = matterHoverReadToken(matter);
      const inFlightKey = `${matter.id}:${token}`;
      if (hoverSeenInFlightRef.current.has(inFlightKey)) return;
      hoverSeenInFlightRef.current.add(inFlightKey);

      const readLoadedTasks = () =>
        loadedMatterTasks(matter, {
          threadsById: workbench.store.threadsById,
          detailById: matters.store.detailById,
        });

      const run = async () => {
        try {
          let tasks = readLoadedTasks();
          const unreadTasks = tasks.filter((task) => task.progress?.canMarkDone);
          // Only the directory or the Matter's steps say whether a Run failed.
          if (
            unreadTasks.length === 0 ||
            unreadTasks.some((task) => !workbench.store.threadsById[task.id])
          ) {
            await matters.prefetchMatter(matter.id);
            const milestones = matters.store.detailById[matter.id]?.milestones;
            if (!milestones) return;
            tasks = readLoadedTasks().map((task) => withMilestoneFailure(task, milestones));
          }
          const seen = selectMatterSeenTasks(tasks, needsYouTaskIds);
          const unread = tasks.filter((task) => task.progress?.canMarkDone);
          // The dot goes at once only when nothing unread is left behind it.
          if (seen.length > 0 && seen.length === unread.length && tasks.length >= matter.taskCount) {
            setHoverReadTokenByMatterId((prev) =>
              prev[matter.id] === token ? prev : { ...prev, [matter.id]: token },
            );
          }
          await markTasksSeen(seen);
        } finally {
          hoverSeenInFlightRef.current.delete(inFlightKey);
        }
      };
      void run();
    },
    [markTasksSeen, matters, needsYouTaskIds, workbench],
  );

  const handlePrefetchMatter = useCallback(
    (matterId: string) => matters.prefetchMatter(matterId),
    [matters],
  );

  /** Hovering previews; settling on an unread recent Matter also marks its done dot read. */
  const handleRowSettled = useCallback(
    (matterId: string) => {
      if (needsYouByKeyRef.current.has(matterId)) return;
      void matters.prefetchMatter(matterId);
      const matter = matters.findSummary(matterId);
      if (matter && matter.section === "recent" && !matter.archivedAt && matter.hasUnreadDone) {
        handleHoverSeenRecentMatter(matter);
      }
    },
    [handleHoverSeenRecentMatter, matters],
  );

  const rowByIdRef = useRef(new Map<string, HTMLElement>());
  const resolveRow = useCallback((id: string) => rowByIdRef.current.get(id) ?? null, []);
  const listed = useMemo(
    () =>
      new Map(
        [...mattersState.active, ...mattersState.recent, ...mattersState.archived].map((item) => [
          item.id,
          item,
        ]),
      ),
    [mattersState.active, mattersState.archived, mattersState.recent],
  );
  const listedRowIds = useMemo(
    () => new Set([...listed.keys(), ...needsYouByKey.keys()]),
    [listed, needsYouByKey],
  );
  const isAnyRightDrawerOpen = useCallback(
    () =>
      Boolean(
        inbox.store.selectedId ||
          pullRequestViewer.store.active ||
          inbox.store.preview ||
          workbench.store.taskDrawerThreadId ||
          liveThreads.store.open,
      ),
    [inbox, liveThreads, pullRequestViewer, workbench],
  );
  const readTaskDrawerOpenSeq = useCallback(() => workbench.store.taskDrawerOpenSeq, [workbench]);
  const hoverPeek = useHomeTaskHoverPeek({
    homeVisible,
    activeCollapsed,
    doneCollapsed: recentCollapsed,
    confirmDialogOpen: pendingStop !== null || pendingTaskStop !== null,
    listedRowIds,
    onRowSettled: handleRowSettled,
    resolveCardElement: resolveRow,
    isAnyRightDrawerOpen,
    assistant,
    driveViewer,
    readTaskDrawerOpenSeq,
  });
  const { clearRowTooltipForCard, dismissPeekAndRowTooltip } = hoverPeek;
  const registerRow = useCallback(
    (id: string, node: HTMLElement) => {
      rowByIdRef.current.set(id, node);
      return () => {
        if (rowByIdRef.current.get(id) === node) rowByIdRef.current.delete(id);
        clearRowTooltipForCard(node);
      };
    },
    [clearRowTooltipForCard],
  );
  const registerCardElement = useCallback((id: string, node: HTMLElement) => {
    rowByIdRef.current.set(id, node);
  }, []);
  const unregisterCardElement = useCallback(
    (id: string, node: HTMLElement) => {
      if (rowByIdRef.current.get(id) === node) rowByIdRef.current.delete(id);
      clearRowTooltipForCard(node);
    },
    [clearRowTooltipForCard],
  );
  const rowHover = useMemo<MatterRowHover>(
    () => ({
      handlePeekRequestOpen: hoverPeek.handlePeekRequestOpen,
      handlePeekRequestClose: hoverPeek.handlePeekRequestClose,
      handleCardPeekCancelOpen: hoverPeek.handleCardPeekCancelOpen,
      handleLeftControlFocus: hoverPeek.handleLeftControlFocus,
      handlePullRequestOpen: hoverPeek.handlePullRequestOpen,
      handleOpenContextMenu: hoverPeek.handleOpenContextMenu,
      handleCloseContextMenu: hoverPeek.handleCloseContextMenu,
      dismissPeekAndRowTooltip,
    }),
    [
      dismissPeekAndRowTooltip,
      hoverPeek.handleCardPeekCancelOpen,
      hoverPeek.handleCloseContextMenu,
      hoverPeek.handleLeftControlFocus,
      hoverPeek.handleOpenContextMenu,
      hoverPeek.handlePeekRequestClose,
      hoverPeek.handlePeekRequestOpen,
      hoverPeek.handlePullRequestOpen,
    ],
  );
  const archivedRowById = useMemo(
    () => new Map(archivedRows.map((row) => [row.id, row])),
    [archivedRows],
  );
  const activeRows = useMemo(
    () =>
      withArchivedRows(
        listState.active.filter((item) => !stoppingIds.has(item.id) && !needsYouByMatterId.has(item.id)),
        archivedRows.filter((row) => row.phase !== "leaving" && row.item.section === "active"),
        (item) => item.id,
      ),
    [archivedRows, listState.active, needsYouByMatterId, stoppingIds],
  );
  const recentRows = useMemo(
    () =>
      withArchivedRows(
        listState.recent.filter((item) => !stoppingIds.has(item.id)),
        archivedRows.filter((row) => row.phase !== "leaving" && row.item.section !== "active"),
        (item) => item.id,
      ),
    [archivedRows, listState.recent, stoppingIds],
  );
  displayedRowIdsRef.current = [...activeRows, ...recentRows].map((item) => item.id);

  const runningActiveMatterIds = useMemo(
    () =>
      activeRows
        .filter((item) => {
          const lp = rowMetaByMatterId.get(item.id)?.liveProgress;
          return Boolean(lp && lp.threadId && lp.runId);
        })
        .map((item) => item.id),
    [activeRows, rowMetaByMatterId],
  );
  const runningActiveIdsKey = runningActiveMatterIds.join(",");

  useEffect(() => {
    if (!listVisible || activeCollapsed || runningActiveMatterIds.length === 0) {
      setVisibleRunningIds((prev) => (prev.size === 0 ? prev : NO_MATTER_IDS));
      return;
    }
    if (typeof IntersectionObserver === "undefined") {
      setVisibleRunningIds(new Set(runningActiveMatterIds.slice(0, MAX_HOME_LIVE_PROGRESS_SUBSCRIPTIONS)));
      return;
    }
    const root = scrollContainerRef.current;
    const intersecting = new Set<string>();
    const syncVisible = () => {
      setVisibleRunningIds((prev) => {
        if (prev.size === intersecting.size && [...prev].every((id) => intersecting.has(id))) {
          return prev;
        }
        return new Set(intersecting);
      });
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.matterId;
          if (!id) continue;
          if (entry.isIntersecting) intersecting.add(id);
          else intersecting.delete(id);
        }
        syncVisible();
      },
      { root, threshold: 0 },
    );
    for (const id of runningActiveMatterIds) {
      const node = rowByIdRef.current.get(id);
      if (node) observer.observe(node);
    }
    return () => observer.disconnect();
  }, [activeCollapsed, listVisible, runningActiveIdsKey]);

  const subscribedRunningMatterIds = useMemo(() => {
    if (!listVisible || activeCollapsed || runningActiveMatterIds.length === 0) {
      return NO_MATTER_IDS;
    }
    const ids = new Set<string>();
    for (const id of runningActiveMatterIds) {
      if (!visibleRunningIds.has(id)) continue;
      ids.add(id);
      if (ids.size >= MAX_HOME_LIVE_PROGRESS_SUBSCRIPTIONS) break;
    }
    return ids;
  }, [activeCollapsed, listVisible, runningActiveMatterIds, visibleRunningIds]);

  const activeLocatingMatterId = fallbackLocatingMatterId || locatingMatterId;
  const renderMatterRow = (item: MatterSummary) => {
    const meta = rowMetaByMatterId.get(item.id);
    const held = item.section === "active" ? finishingHoldByMatterId.get(item.id) : undefined;
    const holdRunningVisual = Boolean(held);
    const subscribeLive = subscribedRunningMatterIds.has(item.id);
    const liveProgress = meta?.liveProgress
      ? {
          ...meta.liveProgress,
          subscribeLive,
          enableStaleNotice: subscribeLive,
        }
      : undefined;
    return (
      <HomeMatterRow
        key={item.id}
        item={item}
        summaryMode="hover"
        taskProgressSummary={meta?.summary}
        suppressAssistantReply={meta?.suppressAssistantReply}
        liveProgress={liveProgress}
        holdRunningVisual={holdRunningVisual}
        unreadFailure={unreadFailureIds.has(item.id)}
        hoverRead={
          item.section === "recent" &&
          hoverReadTokenByMatterId[item.id] === matterHoverReadToken(item)
        }
        agentKey={agentKeyByMatterId.get(item.id)}
        runningAgentKeys={runningAgentKeysByMatterId.get(item.id) ?? held?.agentKeys}
        workspaceEnv={workspaceEnvByMatterId.get(item.id)}
        highlighted={item.id === highlightedMatterId}
        locating={item.id === activeLocatingMatterId}
        busy={Boolean(mattersState.busyById[item.id])}
        canStop={meta?.canStop}
        stopping={meta?.stopping}
        isMenuOpen={hoverPeek.menuThreadId === item.id}
        hover={rowHover}
        onRegisterRow={registerRow}
        onSelect={handleSelectMatter}
        onPrefetch={handlePrefetchMatter}
        onLocateLatest={handleLocateLatest}
        handoffMention={matterHandoffMention}
        onHandoff={handleHandoffMatter}
        onStop={requestStopMatter}
        onToggleArchive={handleCardToggleArchive}
      />
    );
  };

  const renderRow = (item: MatterSummary) => {
    const archivedRow = archivedRowById.get(item.id);
    if (archivedRow && archivedRow.phase !== "leaving") {
      return <ArchivedRowNotice key={item.id} row={archivedRow} onHold={holdArchivedRow} />;
    }
    return renderMatterRow(item);
  };

  const handleNeedsYouClick = useCallback(
    (item: NeedsYouItem, options?: { readonly customAnswer?: boolean }) => {
      if (matters.store.selectedMatterId) {
        matters.exitMatter();
      }
      onLocateNeedsYouItem(item, options);
    },
    [matters, onLocateNeedsYouItem],
  );

  const needsYouActions = useHomeTaskNeedsYouActions({
    needsYouByKeyRef,
    visible: panelActive,
    onLocateNeedsYouItem: handleNeedsYouClick,
    t,
  });
  const needsYouSourceTitle = ({ taskThreadId }: NeedsYouItem): string => {
    if (!taskThreadId) return "";
    const matter = [...listState.active, ...listState.recent].find((item) => item.taskThreadIds.includes(taskThreadId));
    return (
      threadsById[taskThreadId]?.title?.trim() ||
      matter?.previewTasks.find((task) => task.id === taskThreadId)?.title?.trim() ||
      handoffsState.handoffs.find((handoff) => handoff.taskThreadId === taskThreadId)?.title.trim() ||
      matter?.title ||
      ""
    );
  };

  const runningTaskCount = useMemo(
    () => mattersState.active.reduce((acc, m) => acc + m.runningTaskCount, 0),
    [mattersState.active],
  );

  const hasAnyRunning = useMemo(
    () => mattersState.active.some((m) => m.hasRunningTask),
    [mattersState.active],
  );

  const hostHeaderActions = useMemo(() => {
    if (runningTaskCount === 0 && !liveOverviewOpen) return null;
    return (
      <LiveOverviewAction
        open={liveOverviewOpen}
        onOpen={() => {
          if (liveThreads.store.open) liveThreads.closeWall();
          else liveThreads.openWall();
        }}
      />
    );
  }, [liveOverviewOpen, liveThreads, runningTaskCount]);

  const allUnarchived = useMemo(
    () => [...mattersState.active, ...mattersState.recent],
    [mattersState.active, mattersState.recent],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.defaultPrevented || isImeKeyboardEvent(event)) return;
      // Ignore synthetic events bubbled from portaled Dialogs / Menus rendered under this tree.
      if (event.target instanceof Node && panelRef.current && !panelRef.current.contains(event.target)) {
        return;
      }
      if (!matters.store.selectedMatterId && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        const root = panelRef.current;
        if (!root) return;
        const rows = [...root.querySelectorAll<HTMLElement>(".dokod-home-task-card[data-matter-id]")].filter(
          (el) => !el.closest("[inert]"),
        );
        if (rows.length === 0) return;
        const activeEl = document.activeElement as HTMLElement | null;
        const currentIndex = rows.findIndex((el) => el === activeEl);
        if (currentIndex < 0 && !root.contains(activeEl)) return;
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const nextIndex =
          currentIndex < 0
            ? delta > 0
              ? 0
              : rows.length - 1
            : (currentIndex + delta + rows.length) % rows.length;
        rows[nextIndex]?.focus();
      }
    },
    [matters],
  );

  const selectedId = mattersState.selectedMatterId;
  const entrance = useMatterEntrance(Boolean(selectedId && progressHost));
  const selectedSummary = selectedId ? matters.findSummary(selectedId) : null;
  const selectedDetail = selectedId ? (mattersState.detailById[selectedId] ?? null) : null;
  const selectedSlice = selectedDetail ? (mattersState.sliceById[selectedId] ?? null) : null;
  // Without the detail, a question of this very Matter could pass for one from outside.
  const othersWaiting = useMemo(
    () =>
      selectedDetail
        ? needsYouOutsideMatter(needsYouItems, {
            taskThreadIds: selectedDetail.matter.taskThreadIds,
            milestones: selectedDetail.milestones,
          })
        : NO_NEEDS_YOU_ITEMS,
    [needsYouItems, selectedDetail],
  );

  // A card or menu of a row goes with the list it belongs to.
  useEffect(() => {
    if (selectedId) dismissPeekAndRowTooltip();
  }, [dismissPeekAndRowTooltip, selectedId]);

  useEffect(() => {
    // Render cached progress immediately, but only count it as seen after the dialog opens.
    if (homeVisible && progressHost && entrance.ready && selectedDetail) {
      void markTasksSeen(selectedDetail.tasks as readonly Thread[]);
    }
  }, [entrance.ready, homeVisible, markTasksSeen, progressHost, selectedDetail]);

  const milestoneTarget = mattersState.milestoneLocateTarget;
  useEffect(() => {
    if (!homeVisible || !progressHost || !selectedDetail || !milestoneTarget || milestoneTarget.matterId !== selectedId) return;
    flashLocate("milestone", milestoneTarget.milestoneId);
    matters.milestoneLocated();
  }, [flashLocate, homeVisible, matters, milestoneTarget, progressHost, selectedDetail, selectedId]);

  const isEmpty =
    mattersState.loaded &&
    !mattersState.error &&
    activeRows.length === 0 &&
    recentRows.length === 0 &&
    needsYouItems.length === 0;

  return (
    <div
      ref={panelRef}
      className="dokod-home-tasks dokod-matters-panel"
      onKeyDown={handleKeyDown}
      onPointerMove={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return;
        recordTaskListPointerY(event.clientY);
        if (event.pointerType === "mouse") {
          hoverPeek.handlePeekBridgePointer(event.clientX, event.clientY, event.target, event.buttons);
        }
      }}
    >
      <AssistantPanelHeaderActions tab="tasks">{hostHeaderActions}</AssistantPanelHeaderActions>

      {progressHost && createPortal(
        <MatterDetailSlot ref={entrance.ref} hidden={Boolean(mattersState.detailTaskThreadId)}>
          {selectedId ? (
            <HomeMatterDetail
              actionsHost={actionsHost}
              matterId={selectedId}
              summary={selectedSummary}
              detail={selectedDetail}
              slice={selectedSlice}
              loading={mattersState.detailLoading}
              error={mattersState.detailError}
              busy={Boolean(mattersState.busyById[selectedId])}
              highlightedTaskId={highlightedTaskId}
              highlightedMilestoneId={highlightedMilestoneId}
              mergeCandidates={allUnarchived}
              workspaceEnvByComputerId={workspaceEnvByComputerId}
              othersWaiting={othersWaiting}
              onOpenNeedsYou={handleNeedsYouClick}
              onRetry={() => matters.selectMatter(selectedId)}
              onSelectThread={(threadId, locate) => matters.selectTaskDetail(threadId, locate)}
              onLocateMilestone={(milestone) => matters.locateMilestoneInSlice(selectedId, milestone)}
              onLocateMessage={(messageId) => matters.locateSliceMessage(selectedId, messageId)}
              onReadTaskPublishedFiles={(threadId) => matters.readTaskPublishedFiles(threadId)}
              onRename={(id, title) => matters.rename(id, title)}
              onTogglePin={(id, pinned) => matters.setPinned(id, pinned)}
              onToggleArchive={(id, archived) => {
                if (!archived) {
                  inbox.archiveUndo.withdraw(`matter:${id}`);
                  return matters.setArchived(id, false);
                }
                const item = selectedDetail?.matter ?? selectedSummary ?? listed.get(id);
                if (!item) return matters.setArchived(id, true);
                return handleCardToggleArchive(item, {
                  title: item.title || t("assistant.matters.untitled"),
                });
              }}
              onMerge={(targetId, sourceId) => matters.merge(targetId, sourceId)}
            />
          ) : null}
        </MatterDetailSlot>,
        progressHost,
      )}
      <div className="dokod-matters-list">
        <div
          ref={scrollContainerRef}
          className="dokod-home-tasks__scroll"
          onPointerOver={hoverPeek.handleRowTooltipPointerOver}
          onPointerOut={hoverPeek.handleRowTooltipPointerOut}
          onFocusCapture={hoverPeek.handleRowTooltipFocus}
          onBlurCapture={hoverPeek.handleRowTooltipBlur}
          onPointerDownCapture={hoverPeek.clearRowTooltip}
          onKeyDownCapture={hoverPeek.handleRowTooltipKeyDown}
          onScroll={hoverPeek.handlePeekScroll}
        >
          <AssistantNeedsYouSection
            count={needsYouItems.length}
            folded={needsYouFolded}
            expanded={needsYouExpanded}
            onToggleExpanded={() => setNeedsYouExpanded((prev) => !prev)}
            renderItem={(item) => {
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
                  canPrefetchRef={NEVER_PREFETCH}
                  pinned={false}
                  archived={false}
                  isMenuOpen={false}
                  workspaceLabel=""
                  highlighted={key === highlightedNeedsYouKey}
                  dismissing={needsYouActions.isNeedsYouDismissing(item)}
                  onDismiss={item.dismissible ? needsYouActions.handleDismissNeedsYou : undefined}
                  onRegisterCardElement={registerCardElement}
                  onUnregisterCardElement={unregisterCardElement}
                  onPeekRequestOpen={hoverPeek.handlePeekRequestOpen}
                  onPeekRequestClose={hoverPeek.handlePeekRequestClose}
                  onPeekCancelOpen={hoverPeek.handleCardPeekCancelOpen}
                  onPeekClose={hoverPeek.handlePeekClose}
                  onPeekDismiss={dismissPeekAndRowTooltip}
                  onLeftControlFocus={hoverPeek.handleLeftControlFocus}
                  onPullRequestOpen={noop}
                  onCloseContextMenu={noop}
                  onSelectThread={needsYouActions.handleLocateNeedsYou}
                  locating={false}
                  onLocateInConversation={needsYouActions.handleLocateNeedsYou}
                  onHandoffTask={needsYouActions.handleQuoteNeedsYou}
                  handoffMention={needsYouActions.needsYouHandoffMention}
                  onToggleArchive={noop}
                  onStopTask={noop}
                />
              );
            }}
          />

          {mattersState.loading && !mattersState.loaded ? (
            <ListLoadingSkeleton label={t("assistant.matters.loading")} className="px-1 pt-1" rows={4} />
          ) : mattersState.error && !mattersState.loaded ? (
            <div className="dokod-home-tasks__empty">
              <p className="m-0">{mattersState.error}</p>
              <Button type="button" size="sm" variant="outline" onClick={() => void matters.refresh()}>
                {t("assistant.conversation.retry")}
              </Button>
            </div>
          ) : (
            <div className="dokod-home-tasks__sections">
              {activeRows.length > 0 ? (
                <MatterSection
                  label={t("assistant.matters.sections.active")}
                  count={computeActiveMattersCount({
                    active: mattersState.active,
                    activeTotalCount: mattersState.activeTotalCount,
                    visibleActiveCount: activeRows.length,
                    excludedNeedsYouCount: needsYouByMatterId.size,
                  })}
                  running={hasAnyRunning}
                  variant="active"
                  open={!activeCollapsed}
                  onToggle={() => setActiveCollapsed((prev) => !prev)}
                >
                  {activeRows.map(renderRow)}
                </MatterSection>
              ) : null}

              {recentRows.length > 0 ? (
                <MatterSection
                  label={t("assistant.tasksRail.sections.completed")}
                  count={mattersState.recentTotalCount || mattersState.recent.length}
                  variant="past"
                  open={!recentCollapsed}
                  onToggle={() => setRecentCollapsed((prev) => !prev)}
                  onLoadMore={mattersState.nextRecentCursor ? () => void matters.loadMoreRecent() : undefined}
                  loadingMore={mattersState.loadingMoreRecent}
                >
                  {recentRows.map(renderRow)}
                </MatterSection>
              ) : null}

              {isEmpty ? (
                <div className="dokod-home-tasks__empty-plain">
                  <Layers2LinedIcon aria-hidden size={18} />
                  <span>{t("assistant.matters.empty")}</span>
                </div>
              ) : null}

              <MatterSection
                label={t("assistant.matters.sections.archived")}
                count={
                  mattersState.archivedLoaded
                    ? `${mattersState.archived.length}${mattersState.nextArchivedCursor ? "+" : ""}`
                    : undefined
                }
                open={archivedOpen}
                onToggle={handleToggleArchived}
                onLoadMore={mattersState.nextArchivedCursor ? () => void matters.loadArchived(true) : undefined}
                loadingMore={mattersState.loadingArchived}
              >
                {mattersState.loadingArchived && !mattersState.archivedLoaded ? (
                  <ListLoadingSkeleton label={t("assistant.matters.loading")} rows={2} />
                ) : listState.archived.length === 0 ? (
                  <span className="dokod-matter-empty">{t("assistant.matters.emptyArchived")}</span>
                ) : (
                  listState.archived.map(renderMatterRow)
                )}
              </MatterSection>
            </div>
          )}
          <TooltipOncePerVisitProvider scope={null}>
            <HomeTaskRailTooltipHost
              controller={hoverPeek.rowTooltip}
              onSyncFromAnchor={hoverPeek.syncRowTooltipFromAnchor}
              onDismiss={hoverPeek.clearRowTooltip}
            />
            <HomeMatterPeekHost
              hoverPeek={hoverPeek}
              resolveRow={resolveRow}
              findNeedsYou={(key) => needsYouByKey.get(key)}
              resolveNeedsYouTask={(item) => {
                const taskThreadId = item.taskThreadId;
                if (!taskThreadId) return undefined;
                const title = needsYouSourceTitle(item);
                if (!title) return undefined;
                const thread = threadsById[taskThreadId] as Thread | undefined;
                return {
                  threadId: taskThreadId,
                  title,
                  ...(thread ? { status: resolveHomeTaskStatus(thread) } : {}),
                };
              }}
              answeringQuestionOptionIds={answeringQuestionOptionIds}
              onOpenNeedsYou={needsYouActions.handleLocateNeedsYou}
              onQuoteNeedsYou={needsYouActions.handleQuoteNeedsYou}
              onDismissNeedsYou={needsYouActions.handleDismissNeedsYou}
              isNeedsYouDismissing={needsYouActions.isNeedsYouDismissing}
              onAnswerNeedsYou={needsYouActions.handleAnswerNeedsYou}
              onAnswerNeedsYouInConversation={needsYouActions.handleAnswerNeedsYouInConversation}
              findMatter={(id) => {
                const matter = listed.get(id);
                return (
                  matter && {
                    ...matter,
                    previewTasks: matter.previewTasks.map((task) =>
                      withKnownFailure(task, threadsById[task.id] as Thread | undefined),
                    ),
                  }
                );
              }}
              findTasks={(matter) =>
                loadedMatterTasks(matter, {
                  threadsById,
                  detailById: mattersState.detailById,
                })
              }
              findDetail={(id) => ({
                milestones: mattersState.detailById[id]?.milestones,
                conversation: mattersState.sliceById[id],
              })}
              stoppingThreadIds={stoppingThreadIdSet}
              asksOwner={(matter) =>
                matterNeedsYouItems(
                  matter,
                  needsYouItems,
                  mattersState.detailById[matter.id]?.milestones,
                ).length > 0
              }
              resolveWorkspaceEnv={(task) =>
                workspaceEnvByComputerId.get(task.workspaceComputerId ?? "")
              }
              onSelectTask={onSelectThread}
              onPrefetchTask={handlePrefetchTask}
              onPrefetchMatter={handlePrefetchMatter}
            />
            <HomeMatterContextMenu
              menu={hoverPeek.contextMenu}
              matter={hoverPeek.contextMenu ? (listed.get(hoverPeek.contextMenu.threadId) ?? null) : null}
              onClose={hoverPeek.handleDismissContextMenu}
              onLocateLatest={handleLocateLatest}
              onCopyLink={handleCopyMatterLink}
              onTogglePin={handleCardTogglePin}
              onToggleArchive={handleCardToggleArchive}
            />
          </TooltipOncePerVisitProvider>
        </div>
      </div>
      <StopTaskConfirmPopover
        pending={pendingTaskStop}
        interactionBoundary={TASK_PEEK_OVERLAY_BOUNDARY}
        title={stopsSeveralTasks ? t("assistant.matters.stopAllTitle") : undefined}
        description={stopsSeveralTasks ? t("assistant.matters.stopAllDescription") : undefined}
        onClose={() => setPendingTaskStop(null)}
        onConfirm={(id) => {
          setPendingTaskStop(null);
          if (hoverPeek.peekController.getThreadId() === id) {
            dismissPeekAndRowTooltip();
          }
          void handleStopMatter(id);
        }}
      />
      <ConfirmationDialog
        open={pendingStop !== null}
        layer={progressHost ? "nested" : "default"}
        onOpenChange={(open) => {
          if (!open) setPendingStop(null);
        }}
        interactionBoundary={TASK_PEEK_OVERLAY_BOUNDARY}
        tone="destructive"
        title={t("assistant.matters.archiveStopTitle")}
        description={t("assistant.matters.archiveStopDescription")}
        confirmLabel={t("assistant.tasksRail.archiveStopConfirm.confirm")}
        cancelLabel={t("common.actions.cancel")}
        onConfirm={() => {
          const commit = pendingStop?.commit;
          setPendingStop(null);
          commit?.();
        }}
      />
    </div>
  );
});
