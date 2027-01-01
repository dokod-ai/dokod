import { memo, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import type { MatterMilestone, MatterSummary, Thread } from "@dokod/sdk";
import { menuItemClassName } from "@dokod/ui-system/components/menu-surface";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { ViewportMenuSurface } from "@dokod/ui-system/components/viewport-menu-surface";
import {
  ArchiveBoxLinedIcon,
  ArchiveRestoreLinedIcon,
  LocateCrosshairLinedIcon,
  PinIcon,
} from "@dokod/ui-system/icons";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { accountPlanStore } from "../../../shared/planUpgrade";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { AgentAvatar, resolveAgentArtwork } from "../../../shared/chat/ChatLayout";
import { distinctModelLabels, resolveThreadDisplayModel, threadDisplayModelLabel } from "../../../shared/chat/compactModelLabel";
import { runFailureMessage } from "../../../shared/chat/failure";
import { taskPeekPromptWindow } from "../../../shared/chat/taskPromptHistory";
import { useTaskPromptRounds } from "../../../shared/chat/useTaskPromptRounds";
import { getHoverPrefetcher, isMouseHoverPointer } from "../../../shared/hoverPrefetch";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { progressTimeLabel, threadLabel } from "../../agent/contract";
import { IAssistantService } from "../contract";
import { buildHomeTaskPeekData, type HomeTaskStatus } from "../domain/homeTaskPeek";
import { resolveHomeTaskStatus } from "../domain/homeTaskStatus";
import {
  hasUnreadFailure,
  resolveMatterRowStatus,
  selectMatterCurrentTask,
  selectMatterPeekTasks,
  selectNewestTask,
} from "../domain/matterPeek";
import type { MatterTaskWorkspaceEnv } from "./HomeMatterDetail";
import { TaskStatusIcon } from "./homeTaskRailShared";
import type { HomeTaskContextMenuState } from "./HomeTaskRailContextMenu";
import { HomeTaskRailPeekShell } from "./HomeTaskRailPeekHost";
import { MatterCardLiveProgress } from "./MatterCardLiveProgress";
import {
  HomeTaskAgentModel,
  homeTaskAgentTitle,
  HomeTaskPeekAssistantAvatar,
  HomeTaskPeekAvatar,
  HomeTaskPeekUserAvatar,
  HomeTaskPeekUserPrompts,
} from "./TaskPeekCard";
import { TaskPullRequestList } from "./TaskPullRequests";
import type { useHomeTaskHoverPeek } from "./useHomeTaskHoverPeek";

type HoverPeek = ReturnType<typeof useHomeTaskHoverPeek>;

export interface MatterPeekDetailSlice {
  readonly milestones: readonly MatterMilestone[];
}

/** The state the card names. A Matter without Tasks has none to finish, so it names nothing. */
function resolvePill(
  matter: MatterSummary,
  summaryTask?: Thread,
  summaryStopping = false,
): HomeTaskStatus | null {
  const status = resolveMatterRowStatus(matter, hasUnreadFailure(matter.previewTasks ?? []));
  const taskStatus = summaryTask ? resolveHomeTaskStatus(summaryTask) : null;
  if (summaryStopping || taskStatus === "stopping") return "stopping";
  if (status === "waiting" || status === "failed" || status === "running") return status;
  if (taskStatus === "stopped" || taskStatus === "failed") return taskStatus;
  return matter.taskCount > 0 ? "done" : null;
}

/** The Agent and model a Task runs on; nothing while its model is unknown unless `showFallbackAgent` is set. */
function MatterPeekTaskModel({
  thread,
  labels,
  showFallbackAgent = false,
}: {
  readonly thread: Thread;
  readonly labels: ReadonlyMap<string, string>;
  readonly showFallbackAgent?: boolean;
}) {
  const displayModel = resolveThreadDisplayModel(thread);
  const agentKey = thread.agentKey?.trim() || "";
  const agentLabel = agentKey ? resolveAgentArtwork(agentKey, "threadColorful").displayName : "";
  if (!displayModel.model && !(showFallbackAgent && agentKey)) return null;
  return (
    <span
      className="dokod-matter-peek__task-model"
      title={homeTaskAgentTitle({ agentLabel, ...displayModel })}
    >
      {displayModel.model ? (
        <HomeTaskAgentModel
          agentKey={agentKey}
          agentLabel={agentLabel}
          labels={labels}
          {...displayModel}
        />
      ) : (
        <>
          <AgentAvatar agentKey={agentKey} label={agentLabel} size={14} />
          {agentLabel ? <span>{agentLabel}</span> : null}
        </>
      )}
    </span>
  );
}

/** The Task peek card's face for a Matter: its state, task progress/summary, PRs and Tasks. */
function MatterPeekCardContent({
  matter,
  tasks,
  detail,
  stoppingThreadIds,
  syncEnabled,
  workspaceEnv,
  onSelectTask,
  onPrefetchTask,
  onOpenPullRequest,
  onPeekCancelClose,
  onPeekRequestClose,
}: {
  readonly matter: MatterSummary;
  readonly tasks: readonly Thread[];
  readonly detail: MatterPeekDetailSlice | null;
  readonly stoppingThreadIds: ReadonlySet<string>;
  readonly syncEnabled: boolean;
  readonly workspaceEnv: MatterTaskWorkspaceEnv | undefined;
  readonly onSelectTask: (threadId: string) => void;
  readonly onPrefetchTask: (threadId: string) => Promise<void>;
  readonly onOpenPullRequest: (openedInDrawer: boolean) => void;
  readonly onPeekCancelClose: () => void;
  readonly onPeekRequestClose: () => void;
}) {
  const { t } = useDokodI18n();
  const assistantService = useService(IAssistantService);
  const handoffs = useSnapshot(assistantService.handoffs.store).handoffs;
  const accountPlan = useSnapshot(accountPlanStore);
  const resolvedTasks = useMemo(
    () => (tasks.length > 0 ? tasks : (matter.previewTasks ?? [])),
    [matter.previewTasks, tasks],
  );
  const shown = useMemo(
    () => selectMatterPeekTasks(resolvedTasks).shown,
    [resolvedTasks],
  );
  const summaryTask = useMemo(
    () => selectMatterCurrentTask(matter, resolvedTasks) ?? selectNewestTask(resolvedTasks),
    [matter, resolvedTasks],
  );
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
  const summaryTaskPeek = useMemo(
    () =>
      summaryTask && summaryTaskStatus
        ? buildHomeTaskPeekData({
            thread: summaryTask,
            status: summaryTaskStatus,
            handoffs,
          })
        : null,
    [handoffs, summaryTask, summaryTaskStatus],
  );
  const rounds = useTaskPromptRounds(
    assistantService.taskOriginalPrompts,
    summaryTaskPeek?.promptQuery,
    syncEnabled && Boolean(summaryTaskPeek?.promptQuery),
  );
  const { text: promptText, round: currentRound, earlier } = taskPeekPromptWindow(
    rounds ?? [],
    summaryTaskPeek?.promptQuery?.resultRunId,
    summaryTaskPeek?.originalPrompt,
  );
  const quotedPrompt =
    promptText ?? (rounds === undefined && summaryTaskPeek?.promptQuery ? undefined : "");
  const summaryAgentKey = summaryTask?.agentKey?.trim() || "";
  const summaryAgentLabel = summaryTask
    ? homeTaskAgentTitle({
        agentLabel: summaryAgentKey
          ? resolveAgentArtwork(summaryAgentKey, "threadColorful").displayName
          : "",
        ...resolveThreadDisplayModel(summaryTask),
      })
    : "";
  const matterTitle = matter.title || t("assistant.matters.untitled");
  const modelLabels = useMemo(
    () => distinctModelLabels(shown.map(({ thread }) => threadDisplayModelLabel(resolveThreadDisplayModel(thread)))),
    [shown],
  );
  const pill = resolvePill(matter, summaryTask, isSummaryStopping);
  const totalTaskCount = Math.max(
    matter.taskCount,
    matter.taskThreadIds.length,
    resolvedTasks.length,
  );
  const hiddenCount = Math.max(0, totalTaskCount - shown.length);
  const isSingleTask = totalTaskCount === 1 && shown.length === 1;
  const singleTask = isSingleTask ? shown[0]! : null;
  const showSingleTaskBar = Boolean(
    singleTask &&
      (resolveThreadDisplayModel(singleTask.thread).model ||
        singleTask.thread.agentKey?.trim()),
  );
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
        if (ms.taskThreadId && ms.taskThreadId !== summaryTask.id) continue;
        const excerpt = ms.replyExcerpt.trim();
        if (excerpt) return stripMarkdownForPlainText(excerpt);
      }
      for (let i = milestones.length - 1; i >= 0; i -= 1) {
        const ms = milestones[i]!;
        if (ms.kind !== "task_step") continue;
        const excerpt = ms.replyExcerpt.trim();
        if (excerpt) return stripMarkdownForPlainText(excerpt);
      }
    }
    if (summaryTaskStatus === "waiting") return t("assistant.tasksRail.status.waiting");
    if (summaryTaskStatus === "failed") return t("assistant.tasksRail.status.failed");
    if (summaryTaskStatus === "stopped") return t("assistant.tasksRail.status.stopped");
    return "";
  }, [
    accountPlan,
    detail?.milestones,
    isSummaryRunning,
    isSummaryStopping,
    summaryTask,
    summaryTaskPeek?.failureClass,
    summaryTaskPeek?.summary,
    summaryTaskStatus,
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

  const WorkspaceIcon =
    workspaceEnv?.location === "local" ? LocalRuntimeLinedIcon : CloudRuntimeLinedIcon;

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
            {matter.lastActivityAt ? (
              <span className="dokod-home-task-peek__time">
                {progressTimeLabel(matter.lastActivityAt)}
              </span>
            ) : null}
          </div>
          {workspaceEnv ? (
            <span className="dokod-matter-peek__env" title={workspaceEnv.label}>
              <span className="dokod-matter-peek__env-label">
                {t("assistant.tasksRail.peek.workspaceLabel")}
              </span>
              <WorkspaceIcon aria-hidden size={12} className="dokod-matter-peek__env-icon" />
              <span className="dokod-matter-peek__env-name">{workspaceEnv.label}</span>
            </span>
          ) : null}
        </div>
        <HomeTaskPeekUserPrompts
          identityKey={summaryTask?.id ?? matter.id}
          title={matterTitle}
          key={summaryTask?.id ?? matter.id}
          followup={quotedPrompt}
          followupSender={currentRound?.sender}
          earlier={earlier}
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
                  : pill === "waiting"
                    ? " is-waiting"
                    : pill === "failed"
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
                  enableStaleNotice={syncEnabled}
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
      </div>
      {isSingleTask ? (
        showSingleTaskBar && singleTask ? (
          <div className="dokod-home-task-peek__related-task-bar">
            <button
              type="button"
              className="dokod-home-task-peek__related-task dokod-matter-peek__single-task"
              onPointerEnter={(event) => {
                if (isMouseHoverPointer(event)) {
                  getHoverPrefetcher().schedule(`thread:${singleTask.thread.id}`, () =>
                    onPrefetchTask(singleTask.thread.id),
                  );
                }
              }}
              onPointerLeave={(event) => {
                if (event.pointerType === "mouse") {
                  getHoverPrefetcher().cancel(`thread:${singleTask.thread.id}`);
                }
              }}
              onPointerDown={(event) => {
                if (event.button === 0) {
                  getHoverPrefetcher().now(`thread:${singleTask.thread.id}`, () =>
                    onPrefetchTask(singleTask.thread.id),
                  );
                }
              }}
              onFocus={() =>
                getHoverPrefetcher().now(`thread:${singleTask.thread.id}`, () =>
                  onPrefetchTask(singleTask.thread.id),
                )
              }
              onClick={() => onSelectTask(singleTask.thread.id)}
            >
              <MatterPeekTaskModel
                thread={singleTask.thread}
                labels={modelLabels}
                showFallbackAgent
              />
            </button>
          </div>
        ) : null
      ) : shown.length > 0 ? (
        <div className="dokod-home-task-peek__related-task-bar">
          <div className="dokod-matter-peek__tasks-head">
            {t("assistant.matters.taskCount", { count: totalTaskCount })}
          </div>
          {shown.map(({ thread, status: taskStatus }) => {
            const todo = thread.progress?.todoProgress;
            const showSteps =
              (taskStatus === "running" || taskStatus === "waiting") &&
              todo &&
              todo.totalSteps > 0;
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
                <QuickTooltip label={t(`assistant.tasksRail.status.${taskStatus}`)} side="top">
                  <span
                    role="img"
                    aria-label={t(`assistant.tasksRail.status.${taskStatus}`)}
                    className="dokod-matter-peek__task-status"
                  >
                    <TaskStatusIcon status={taskStatus} size={14} />
                  </span>
                </QuickTooltip>
                <span className="dokod-home-task-peek__related-task-title">{threadLabel(thread)}</span>
                {showSteps ? (
                  <span className="dokod-matter-peek__task-steps">
                    {todo.completedSteps}/{todo.totalSteps}
                  </span>
                ) : null}
                <MatterPeekTaskModel thread={thread} labels={modelLabels} />
              </button>
            );
          })}
          {hiddenCount > 0 ? (
            <span className="dokod-matter-peek__more">
              {t("assistant.matters.moreTasks", { count: hiddenCount })}
            </span>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

export const HomeMatterPeekHost = memo(function HomeMatterPeekHost({
  hoverPeek,
  resolveRow,
  findMatter,
  findTasks,
  findDetail,
  stoppingThreadIds,
  resolveWorkspaceEnv,
  onSelectTask,
  onPrefetchTask,
}: {
  readonly hoverPeek: Pick<
    HoverPeek,
    | "peekController"
    | "isPeekHeldOpen"
    | "handlePeekClose"
    | "handlePeekCancelClose"
    | "handlePeekRequestClose"
    | "handlePeekMenuOpenChange"
    | "handlePullRequestOpen"
    | "dismissPeekAndRowTooltip"
  >;
  readonly resolveRow: (matterId: string) => HTMLElement | null;
  readonly findMatter: (matterId: string) => MatterSummary | undefined;
  readonly findTasks: (matter: MatterSummary) => readonly Thread[];
  readonly findDetail: (matterId: string) => MatterPeekDetailSlice | null;
  readonly stoppingThreadIds: ReadonlySet<string>;
  readonly resolveWorkspaceEnv: (matter: MatterSummary) => MatterTaskWorkspaceEnv | undefined;
  readonly onSelectTask: (threadId: string) => void;
  readonly onPrefetchTask: (threadId: string) => Promise<void>;
}) {
  const { peekController } = hoverPeek;
  const { threadId: matterId, syncEnabled } = useSyncExternalStore(
    peekController.subscribe,
    peekController.get,
    peekController.get,
  );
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
        matter={matter}
        tasks={findTasks(matter)}
        detail={findDetail(matterId)}
        stoppingThreadIds={stoppingThreadIds}
        syncEnabled={syncEnabled}
        workspaceEnv={resolveWorkspaceEnv(matter)}
        onSelectTask={(threadId) => {
          hoverPeek.dismissPeekAndRowTooltip();
          onSelectTask(threadId);
        }}
        onPrefetchTask={onPrefetchTask}
        onOpenPullRequest={(openedInDrawer) => {
          hoverPeek.handlePullRequestOpen(matterId, openedInDrawer);
        }}
        onPeekCancelClose={() => hoverPeek.handlePeekCancelClose(matterId)}
        onPeekRequestClose={() => hoverPeek.handlePeekRequestClose(matterId)}
      />
    </HomeTaskRailPeekShell>
  );
});

export const HomeMatterContextMenu = memo(function HomeMatterContextMenu({
  menu,
  matter,
  onClose,
  onLocateLatest,
  onTogglePin,
  onToggleArchive,
}: {
  readonly menu: HomeTaskContextMenuState | null;
  readonly matter: MatterSummary | null;
  readonly onClose: () => void;
  readonly onLocateLatest: (matterId: string) => void;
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
        estimatedSize: { width: 184, height: archived ? 96 : 132 },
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
