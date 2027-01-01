import "./taskPeekCard.css";
import "../../agent/presentation/taskTrace.css";
import { EarlierRoundsToggle, EarlierTaskRounds } from "../../../shared/chat/TaskEarlierRounds";
import { RollingNumber, RollingText } from "@dokod/ui-system/components/rolling-number";
import { taskPeekPromptWindow, type TaskPromptRound } from "../../../shared/chat/taskPromptHistory";
import { useTaskPromptRounds } from "../../../shared/chat/useTaskPromptRounds";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Avatar } from "@dokod/ui-system/components/avatar";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { Spinner } from "@dokod/ui-system/components/spinner";
import {
  FloatingHoverPopover,
  useFloatingHoverZIndex,
} from "../../../shared/FloatingHoverPopover";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useActionPreview } from "../../../shared/actionPreview";
import { previewInComposer } from "../../../shared/chat/composerPreview";
import { createAgentThreadMarkdownLink } from "../../../shared/chat/mentions";
import {
  ArchiveBoxLinedIcon,
  ArchiveRestoreLinedIcon,
  ArrowDownIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  FileTextIcon,
  GitBranchIcon,
  MoreHorizontalIcon,
  OpenLinkLinedIcon,
  PinIcon,
  SendToChatLinedIcon,
  StopIcon,
  SuccessLinedIcon,
  TodoLinedIcon,
  WebIcon,
} from "@dokod/ui-system/icons";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { accountPlanStore } from "../../../shared/planUpgrade";
import type { TaskWorkspaceLocation } from "../../../shared/taskWorkspaceLocation";
import { AgentAvatar, resolveAgentArtwork } from "../../../shared/chat/ChatLayout";
import { runFailureMessage } from "../../../shared/chat/failure";
import { formatVersionedModelLabel, resolveThreadDisplayModel } from "../../../shared/chat/compactModelLabel";
import { ModelLabel } from "../../../shared/chat/ModelLabel";
import { formatReasoningEffortLabel } from "../../../shared/chat/reasoningEffortLabel";
import { computerDisplayName } from "../../../shared/chat/mentions";
import { AgentMessageMarkdown } from "../../../shared/chat/ChatMarkdown";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import type { HandoffQuestionOption } from "../../handoffs/contract";
import { QuestionDetails } from "../../../shared/chat/QuestionDetails";
import { QuestionOptionCopy } from "../../../shared/chat/QuestionOptionCopy";
import { QuestionOptionIndicator, flyOptionPlane } from "../../../shared/chat/QuestionOptionIndicator";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { describeTaskPeekToolAction } from "../../../shared/chat/ToolResult";
import {
  workspaceIsRunning,
  workspaceStatusLabel,
  type Computer,
} from "../../workspaces/contract";
import {
  IAgentWorkbench,
  threadLabel,
  type ConversationMessage,
  type HistoricalAttachmentService,
  type Thread,
  type ThreadService,
} from "../../agent/contract";
import { IAccountProfile } from "../../account-profile/contract";
import {
  extractLatestPeekTodoList,
  resolveTaskPeekSummaryState,
  retainHomeTaskPeekActivity,
  type HomeTaskPeekActivity,
  type PeekTodoExtraction,
  type HomeTaskDeliverable,
  type HomeTaskPeekData,
  type HomeTaskPrimaryArtifact,
  type HomeTaskStatus,
} from "../domain/homeTaskPeek";
import { resolveHomeTaskStatus } from "../domain/homeTaskStatus";
export { resolveHomeTaskStatus };
import {
  TASK_PEEK_ACTIONS_MENU_CLASS,
  TASK_PEEK_OVERLAY_BOUNDARY,
  TASK_PEEK_OVERLAY_BOUNDARY_SELECTOR,
  resolveTaskPeekMenuSections,
  type TaskPeekActions,
} from "../domain/taskPeekActions";
import {
  observeHomeTaskPeekProgress,
  peekCachedHomeTaskProgress,
  seedHomeTaskPeekActivity,
  type HomeTaskPeekProgress,
} from "../application/homeTaskPeekProgress";
import { HomeTaskPeekDeliverables } from "./HomeTaskPeekDeliverables";
import { TaskPullRequestList } from "./TaskPullRequests";
import { markHomeTaskPeekRead } from "../domain/homeTasksUnread";
import { AssistantProfileAvatar } from "./AssistantAvatar";
import {
  preloadLocalGitDiffDrawer,
} from "./LocalGitDiffDrawerGate";
import { IAssistantService, type LocalGitDiffController } from "../contract";
import {
  RIGHT_PANE_SUSPEND_LOCAL_GIT_DIFF,
} from "../application/right-pane-coordinator";
import {
  computerTitle,
  IComputerDirectory,
  isCloudComputer as isCloudWorkspaceKind,
  isLocalComputer,
  type ComputerRecord,
} from "../../computer-directory/contract";

export const TASK_PEEK_AUXILIARY_OVERLAY_SELECTOR = [
  ".dokod-home-task-peek__deliverable-preview",
  ".dokod-home-task-peek__followup-popover",
  `.${TASK_PEEK_ACTIONS_MENU_CLASS}`,
  TASK_PEEK_OVERLAY_BOUNDARY_SELECTOR,
  ".drive-lightbox-shell",
  ".drive-lightbox-overlay",
  ".dokod-inbox-detail-drawer",
  ".dokod-inbox-preview-drawer",
  ".dokod-local-git-diff-drawer",
  ".dokod-home-task-detail-drawer",
  '[data-companion-panel="true"]',
].join(", ");

export const RUNNING_ONE_MINUTE_MS = 60_000;
const PEEK_READ_DWELL_MS = 5_000;
const FOLLOWUP_HOVER_OPEN_DELAY_MS = 80;
const FOLLOWUP_HOVER_CLOSE_DELAY_MS = 140;
const DETAIL_PREFETCH_HOVER_DELAY_MS = 80;

export const TASK_PEEK_WIDTH = 438;

export const EMPTY_PEEK_DATA: HomeTaskPeekData = {
  summary: "",
  diff: null,
  deliverables: [],
  primaryArtifact: null,
  pullRequests: [],
};

export function useHomeTaskPeekReadDwell(
  enabled: boolean,
  threadId: string,
  token: string,
  onMarkRead?: () => void,
): void {
  const onMarkReadRef = useRef(onMarkRead);
  onMarkReadRef.current = onMarkRead;
  useEffect(() => {
    if (!enabled || !threadId || !token || typeof window === "undefined") return;
    let remainingMs = PEEK_READ_DWELL_MS;
    let startedAtMs: number | null = null;
    let timer: number | null = null;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const schedule = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      clearTimer();
      startedAtMs = Date.now();
      timer = window.setTimeout(() => {
        timer = null;
        startedAtMs = null;
        remainingMs = 0;
        markHomeTaskPeekRead(threadId, token);
        onMarkReadRef.current?.();
      }, remainingMs);
    };

    const pause = () => {
      if (startedAtMs !== null) {
        remainingMs = Math.max(0, remainingMs - (Date.now() - startedAtMs));
        startedAtMs = null;
      }
      clearTimer();
    };

    const handleVisibilityChange = () => {
      if (remainingMs <= 0) return;
      if (document.visibilityState === "hidden") {
        pause();
      } else {
        schedule();
      }
    };

    schedule();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      clearTimer();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [enabled, threadId, token]);
}

export interface HomeTaskAgentMeta {
  readonly agentComputerId: string;
  readonly agentKey: string;
  readonly agentLabel: string;
  readonly computerLabel: string;
  readonly computerLocation: "cloud" | "local";
  readonly model: string;
  readonly reportedModel?: string;
  readonly reasoningEffort: string;
  readonly workspaceComputerId: string;
  readonly workspaceLabel: string;
  readonly workspaceLocation: "cloud" | "local";
  readonly workspaceStatus?: {
    readonly text: string;
    readonly positive: boolean;
  };
}

export function isHomeTaskUnreadDone(thread: Thread, status: HomeTaskStatus): boolean {
  return (
    status === "done" &&
    Boolean(
      thread.progress?.canMarkDone ||
        (thread.progress?.section === "needs_me" && thread.progress?.state === "finished"),
    )
  );
}

/** The computer directory as Home task cards read it. */
export interface HomeTaskComputers {
  /** Cloud Computers in creation order; their position numbers unnamed computers. */
  readonly computers: readonly ComputerRecord[];
  /** Every computer of either kind, by computer ID. */
  readonly computerById: ReadonlyMap<string, ComputerRecord>;
}

export function useHomeTaskComputers(visible: boolean): HomeTaskComputers {
  const directory = useService(IComputerDirectory);
  const { computers } = useVisibleSnapshot(directory.store.directory, visible);
  return useMemo(
    () => ({
      computers: computers.filter((computer) => isCloudWorkspaceKind(computer.kind)),
      computerById: new Map(computers.map((computer) => [computer.computerId, computer])),
    }),
    [computers],
  );
}

export function buildHomeTaskAgentMeta(
  thread: Thread,
  input: HomeTaskComputers & {
    readonly management: import("../../agent-management/contract").AgentManagementService;
    readonly t: DokodTranslateFn;
  },
): HomeTaskAgentMeta {
  const { management, computers, computerById, t } = input;
  const rawKey = thread.agentKey?.trim() || "";
  const artwork = rawKey ? resolveAgentArtwork(rawKey, "threadColorful") : null;
  const agentComputerId = thread.agentComputerId?.trim() || "";
  const managed = rawKey
    ? management
        .agents(agentComputerId)
        .find((item) => item.ref.agentKey === rawKey)
    : undefined;
  const label = managed?.label || artwork?.displayName || rawKey || "";
  const displayModel = resolveThreadDisplayModel(thread);
  const model = displayModel.model;
  const reportedModel = displayModel.reportedModel;
  const reasoningEffort = displayModel.reasoningEffort;
  const agentComputer = computerById.get(agentComputerId);
  const computerLabel = agentComputerId
    ? computerTitle(agentComputer ?? { computerId: agentComputerId }, computers)
    : "";
  const computerLocation: "cloud" | "local" =
    agentComputer && isLocalComputer(agentComputer.kind) ? "local" : "cloud";
  const workspaceComputerId = thread.workspaceComputerId?.trim() || agentComputerId;
  const workspace = workspaceComputerId ? computerById.get(workspaceComputerId) : undefined;
  const workspaceLabel = workspace
    ? isCloudWorkspaceKind(workspace.kind)
      ? computerTitle(workspace, computers)
      : workspace.name.trim() || t("agent.composer.controls.workspaceFallback")
    : "";
  const workspaceLocation: "cloud" | "local" =
    workspace && isLocalComputer(workspace.kind) ? "local" : "cloud";
  const workspaceStatus = workspace
    ? {
        text: workspaceStatusLabel(workspace.status),
        positive: workspaceIsRunning(workspace.status),
      }
    : undefined;
  return {
    agentComputerId,
    agentKey: rawKey,
    agentLabel: label,
    computerLabel,
    computerLocation,
    model,
    reportedModel,
    reasoningEffort,
    workspaceComputerId,
    workspaceLabel,
    workspaceLocation,
    workspaceStatus,
  };
}

export function formatTaskElapsed(
  elapsedMs: number,
  translate: DokodTranslateFn,
  options?: { minOneSecond?: boolean },
): string | null {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return null;
  const rawSeconds = Math.floor(elapsedMs / 1000);
  if (rawSeconds < 1 && !options?.minOneSecond) return null;
  const totalSeconds = Math.max(1, rawSeconds);
  if (totalSeconds < 60) {
    return translate("agent.conversation.taskTrace.durationSeconds", {
      seconds: totalSeconds,
    });
  }
  if (totalSeconds < 3600) {
    return translate("agent.conversation.taskTrace.durationMinutes", {
      minutes: Math.floor(totalSeconds / 60),
    });
  }
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  return minutes > 0
    ? translate("agent.conversation.taskTrace.durationHoursMinutes", {
        hours,
        minutes,
      })
    : translate("agent.conversation.taskTrace.durationHours", { hours });
}

export function resolveTaskActivityTime(thread: Thread): string {
  return thread.progress?.lastActivityAt || thread.createdAt || "";
}

export interface HomeTasksElapsedClock {
  subscribe(listener: () => void): () => void;
  getNowMs(): number;
  tick(): number;
}

export function createHomeTasksElapsedClock(): HomeTasksElapsedClock {
  let nowMs = Date.now();
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getNowMs() {
      return nowMs;
    },
    tick() {
      nowMs = Date.now();
      for (const listener of listeners) {
        listener();
      }
      return nowMs;
    },
  };
}

export const HomeTasksElapsedClockContext = createContext<HomeTasksElapsedClock | null>(null);
const subscribeNoop = () => () => {};

export const HomeTaskElapsedTime = memo(function HomeTaskElapsedTime({
  startedAtMs,
  className,
}: {
  startedAtMs: number;
  className: string;
}) {
  const { t } = useDokodI18n();
  const clock = useContext(HomeTasksElapsedClockContext);
  const label = useSyncExternalStore(
    clock ? clock.subscribe : subscribeNoop,
    () => {
      const nowMs = clock ? clock.getNowMs() : startedAtMs;
      return (
        formatTaskElapsed(Math.max(0, nowMs - startedAtMs), t) ??
        t("agent.tasks.time.now")
      );
    },
  );
  return <span className={className}>{label}</span>;
});

export function stripLeadingDuplicateTitle(summary: string, title: string): string {
  const s = summary.trim();
  const t = title.trim();
  if (!s || !t || !s.startsWith(t)) return s;
  const rest = s.slice(t.length).replace(/^[\s:：\-—]+/u, "").trim();
  return rest || s;
}

/** Why a failed task failed, else its question, report or reply. */
export function useTaskPeekSummary(
  peek: HomeTaskPeekData,
  title: string,
  workspaceLocation: TaskWorkspaceLocation | undefined,
): string {
  const { t } = useDokodI18n();
  const plan = useSnapshot(accountPlanStore);
  return peek.failureClass
    ? runFailureMessage(peek.failureClass, t, { ...plan, noLocal: workspaceLocation !== "local" })
    : stripLeadingDuplicateTitle(peek.summary, title);
}

/** The Agent, model and reasoning effort of a Task, as its hover cards show them. */
export function HomeTaskAgentModel({
  agentKey,
  agentLabel,
  model,
  reportedModel,
  reasoningEffort,
  labels,
}: Pick<
  HomeTaskAgentMeta,
  "agentKey" | "agentLabel" | "model" | "reportedModel" | "reasoningEffort"
> & { labels?: ReadonlyMap<string, string> }) {
  const name = formatVersionedModelLabel(model, model, reportedModel);
  return (
    <>
      {agentKey ? <AgentAvatar agentKey={agentKey} label={agentLabel} size={14} /> : null}
      {model ? (
        <ModelLabel
          className="dokod-home-task-peek__env-model truncate"
          label={name}
          display={labels?.get(name)}
          title={null}
        />
      ) : null}
      {reasoningEffort ? (
        <span className="dokod-home-task-peek__env-reasoning">
          {formatReasoningEffortLabel(reasoningEffort)}
        </span>
      ) : null}
    </>
  );
}

/** The full Agent, model and reasoning effort of a Task, for hover and assistive technology. */
export function homeTaskAgentTitle(
  meta: Pick<HomeTaskAgentMeta, "agentLabel" | "model" | "reportedModel" | "reasoningEffort">,
): string {
  const compactModel = meta.model ? formatVersionedModelLabel(meta.model, meta.model, meta.reportedModel) : "";
  const formattedReasoningEffort = meta.reasoningEffort
    ? formatReasoningEffortLabel(meta.reasoningEffort)
    : "";
  const modelWithReasoning =
    compactModel && formattedReasoningEffort
      ? `${compactModel} (${formattedReasoningEffort})`
      : compactModel || formattedReasoningEffort;
  return meta.agentLabel && modelWithReasoning
    ? `${meta.agentLabel} - ${modelWithReasoning}`
    : meta.agentLabel || modelWithReasoning;
}

function HomeTaskPeekMeta({
  meta,
  onDismiss,
  onOpenAgent,
  onOpenWorkspace,
}: {
  meta: HomeTaskAgentMeta;
  onDismiss(): void;
  onOpenAgent?(computerId: string, agentKey: string): void;
  onOpenWorkspace?(computerId: string): void;
}) {
  const { t } = useDokodI18n();
  const hasAgentSide = Boolean(meta.agentKey || meta.model || meta.reasoningEffort);
  const workspaceText = computerDisplayName(meta.workspaceLabel || meta.computerLabel);
  if (!hasAgentSide && !workspaceText) return null;

  const canOpenAgent = Boolean(meta.agentComputerId && meta.agentKey && onOpenAgent);
  const canOpenWorkspace = Boolean(meta.workspaceComputerId && onOpenWorkspace);

  const agentTitle = homeTaskAgentTitle(meta);

  const workspaceTitle = meta.workspaceStatus
    ? `${workspaceText} (${meta.workspaceStatus.text})`
    : workspaceText;

  const agentInner = (
    <HomeTaskAgentModel
      agentKey={meta.agentKey}
      agentLabel={meta.agentLabel}
      model={meta.model}
      reportedModel={meta.reportedModel}
      reasoningEffort={meta.reasoningEffort}
    />
  );

  const isOfflineWorkspace = Boolean(meta.workspaceStatus && !meta.workspaceStatus.positive);
  const workspaceIconClassName =
    meta.workspaceLocation === "local"
      ? `dokod-home-task-peek__env-ws-icon dokod-workspace-local-icon${isOfflineWorkspace ? " is-offline" : ""}`
      : `dokod-home-task-peek__env-ws-icon${isOfflineWorkspace ? " is-offline" : ""}`;

  const workspaceInner = (
    <>
      {meta.workspaceLocation === "local" ? (
        <LocalRuntimeLinedIcon
          aria-hidden
          size={13}
          className={workspaceIconClassName}
        />
      ) : (
        <CloudRuntimeLinedIcon
          aria-hidden
          size={13}
          className={workspaceIconClassName}
        />
      )}
      <span className="truncate">{workspaceText}</span>
    </>
  );

  return (
    <div className="dokod-home-task-peek__env">
      {hasAgentSide ? (
        canOpenAgent ? (
          <button
            type="button"
            className="dokod-home-task-peek__env-btn dokod-home-task-peek__env-left"
            aria-label={agentTitle || undefined}
            title={agentTitle}
            onClick={(event) => {
              event.stopPropagation();
              playUiSound("tick");
              onDismiss();
              onOpenAgent?.(meta.agentComputerId, meta.agentKey);
            }}
          >
            {agentInner}
          </button>
        ) : (
          <span
            className="dokod-home-task-peek__env-static dokod-home-task-peek__env-left"
            aria-label={agentTitle || undefined}
            title={agentTitle}
          >
            {agentInner}
          </span>
        )
      ) : null}
      {workspaceText ? (
        <div className="dokod-home-task-peek__env-right">
          <span className="dokod-home-task-peek__env-ws-label" aria-hidden="true">
            {t("assistant.tasksRail.peek.workspaceLabel")}
          </span>
          {canOpenWorkspace ? (
            <OverflowTooltip
              label={workspaceTitle}
              targetSelector=".truncate"
              alwaysShow={Boolean(meta.workspaceStatus)}
            >
              <button
                type="button"
                className="dokod-home-task-peek__env-btn dokod-home-task-peek__env-ws-pill"
                aria-label={`${t("common.chat.messages.profile.sectionWorkspace")} ${workspaceText}`}
                onClick={(event) => {
                  event.stopPropagation();
                  playUiSound("tick");
                  onDismiss();
                  onOpenWorkspace?.(meta.workspaceComputerId);
                }}
              >
                {workspaceInner}
              </button>
            </OverflowTooltip>
          ) : (
            <OverflowTooltip
              label={workspaceTitle}
              targetSelector=".truncate"
              alwaysShow={Boolean(meta.workspaceStatus)}
            >
              <span className="dokod-home-task-peek__env-static dokod-home-task-peek__env-ws-pill">
                {workspaceInner}
              </span>
            </OverflowTooltip>
          )}
        </div>
      ) : null}
    </div>
  );
}

export { copyTextToClipboard } from "../../../shared/useCopyFeedback";

export function openHomeTaskGitArtifact(input: {
  readonly artifact: Extract<HomeTaskPrimaryArtifact, { kind: "git-diff" }>;
  readonly thread: Thread | null | undefined;
  readonly meta: HomeTaskAgentMeta;
  readonly workspace?: Pick<Computer, "computerId" | "name" | "kind" | "platform" | "defaultCwd">;
  readonly diff?: HomeTaskPeekData["diff"];
  readonly localGitDiff: Pick<LocalGitDiffController, "open">;
  readonly sidebar?: { suspend(reason: string): boolean };
}): void {
  const { artifact, thread, meta, workspace, diff, localGitDiff, sidebar } = input;
  playUiSound("tick");

  sidebar?.suspend(RIGHT_PANE_SUSPEND_LOCAL_GIT_DIFF);
  localGitDiff.open({
    threadId: thread?.id ?? "",
    taskTitle: thread ? threadLabel(thread) : "",
    computerId: meta.workspaceComputerId || thread?.workspaceComputerId || workspace?.computerId || "",
    workspaceLabel: meta.workspaceLabel || meta.computerLabel || workspace?.name || "",
    workspaceLocation: meta.workspaceLocation,
    computerKind: workspace?.kind,
    cwd: thread?.cwd || "",
    repoRoot: artifact.repoRoot || diff?.repoRoot || thread?.gitSummary?.repoRoot?.trim() || undefined,
    branch: artifact.label.trim() || diff?.branch || thread?.gitSummary?.branch?.trim() || undefined,
    baseRef: artifact.baseRef || diff?.baseRef || thread?.gitSummary?.baseRef?.trim() || undefined,
    additions: artifact.additions,
    deletions: artifact.deletions,
    files: artifact.files,
    branchFiles: diff?.branchFiles ?? thread?.gitSummary?.branchFiles,
    workingTreeFiles: diff?.workingTreeFiles ?? thread?.gitSummary?.workingTreeFiles,
  });
}

function HomeTaskPeekArtifactButton({
  artifact,
  identityKey,
  onOpen,
}: {
  artifact: HomeTaskPrimaryArtifact;
  identityKey?: unknown;
  onOpen(): void;
}) {
  const { t } = useDokodI18n();

  if (artifact.kind === "git-diff") {
    const gitBranchName = artifact.label.trim();
    const label =
      gitBranchName ||
      (artifact.files > 0
        ? t("assistant.inbox.cards.pullRequest.filesChanged", { count: artifact.files })
        : t("assistant.tasksRail.peek.gitChanges"));

    const hasLineStats = artifact.additions > 0 || artifact.deletions > 0;
    const diffStat = hasLineStats ? (
      <span className="dokod-home-task-diff shrink-0">
        <span className="dokod-home-task-diff__add">+<RollingNumber value={artifact.additions} identityKey={identityKey} /></span>
        <span className="dokod-home-task-diff__del">-<RollingNumber value={artifact.deletions} identityKey={identityKey} /></span>
      </span>
    ) : gitBranchName && artifact.files > 0 ? (
      <span className="dokod-home-task-diff shrink-0">
        <span className="dokod-home-task-diff__files">
          <RollingText text={t("assistant.inbox.cards.pullRequest.filesChanged", { count: artifact.files })} identityKey={identityKey} />
        </span>
      </span>
    ) : null;

    const actionHint = t("assistant.tasksRail.peek.openBranchDiff");

    return (
      <button
        type="button"
        className="dokod-home-task-peek__artifact is-git"
        aria-label={`${actionHint} ${label}`}
        onPointerEnter={preloadLocalGitDiffDrawer}
        onFocus={preloadLocalGitDiffDrawer}
        onPointerDown={preloadLocalGitDiffDrawer}
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
      >
        <GitBranchIcon aria-hidden size={13} className="dokod-home-task-peek__artifact-icon" />
        <span className="dokod-home-task-peek__artifact-text">
          <span className="dokod-home-task-peek__artifact-label truncate">{label}</span>
        </span>
        {diffStat}
        <ChevronRightIcon
          aria-hidden
          size={12}
          className="dokod-home-task-peek__artifact-chevron"
        />
      </button>
    );
  }

  const icon =
    artifact.kind === "web-preview" ? (
      <WebIcon aria-hidden size={13} className="dokod-home-task-peek__artifact-icon" />
    ) : artifact.kind === "external-link" ? (
      <OpenLinkLinedIcon aria-hidden size={13} className="dokod-home-task-peek__artifact-icon" />
    ) : (
      <FileTextIcon aria-hidden size={13} className="dokod-home-task-peek__artifact-icon" />
    );

  const label = artifact.label;

  const actionHint =
    artifact.kind === "web-preview"
      ? t("assistant.tasksRail.peek.openPreview")
      : artifact.kind === "external-link"
        ? t("assistant.tasksRail.peek.openLink")
        : t("assistant.tasksRail.peek.openFile");

  return (
    <button
      type="button"
      className="dokod-home-task-peek__artifact"
      aria-label={`${actionHint} ${label}`}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
    >
      {icon}
      <span className="dokod-home-task-peek__artifact-text">
        <span className="dokod-home-task-peek__artifact-label truncate">{label}</span>
        {artifact.kind === "web-preview" || artifact.kind === "external-link" ? (
          <span className="dokod-home-task-peek__artifact-sub truncate">{artifact.subtitle}</span>
        ) : null}
      </span>
      <ArrowUpRightIcon
        aria-hidden
        size={12}
        className="dokod-home-task-peek__artifact-arrow"
      />
    </button>
  );
}

const EMPTY_GUEST_PARTICIPANTS: Readonly<Record<string, readonly { readonly userId: string; readonly displayName?: string; readonly avatarUrl?: string }[]>> = {};

export const HomeTaskPeekUserAvatar = memo(function HomeTaskPeekUserAvatar({
  sender,
  compact = false,
  size,
  slotClassName,
}: {
  sender?: TaskPromptRound["sender"];
  compact?: boolean;
  size?: number;
  slotClassName?: string;
} = {}) {
  const { t } = useDokodI18n();
  const accountProfile = useService(IAccountProfile);
  const { account } = useSnapshot(accountProfile.store);
  const assistant = useService(IAssistantService);
  const guestThreadId = sender?.guestThreadId ?? "";
  const senderUserId = sender?.userId ?? "";
  const participantsByThread = useSnapshot(assistant.store).guestParticipantsByThread ?? EMPTY_GUEST_PARTICIPANTS;
  useEffect(() => {
    if (guestThreadId) {
      assistant.ensureGuestParticipants?.(guestThreadId, senderUserId || undefined);
    }
  }, [assistant, guestThreadId, senderUserId]);

  let label: string;
  let src: string | undefined;
  if (sender) {
    const participant = guestThreadId
      ? participantsByThread[guestThreadId]?.find((item) => item.userId === sender.userId)
      : undefined;
    label =
      sender.displayName ||
      participant?.displayName ||
      (sender.isOwner ? account.displayName : "") ||
      t("assistant.guest.guestFallback");
    src = participant?.avatarUrl || (sender.isOwner ? account.avatarUrl : "") || undefined;
  } else {
    label = account.displayName || t("common.account.defaultName");
    src = account.avatarUrl || undefined;
  }

  const resolvedSize = size ?? (compact ? 20 : 22);
  const slotClass = [
    "dokod-home-task-peek__avatar-slot",
    compact ? "is-compact" : "",
    slotClassName ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={slotClass} aria-hidden="true">
      <Avatar
        label={label}
        src={src}
        size={resolvedSize}
        surfaceClassName={resolvedSize <= 20 ? "text-[10px]" : "text-[11px]"}
      />
    </span>
  );
});

const PEEK_AGENT_KEY_ALIASES: Readonly<Record<string, string>> = {
  claude: "claude-code",
  agy: "antigravity",
};

function canonicalPeekAgentKey(agentKey: string): string {
  const normalized = agentKey.trim().toLowerCase().replace(/[_\s]+/g, "-");
  return PEEK_AGENT_KEY_ALIASES[normalized] ?? normalized;
}

export const HomeTaskPeekAssistantAvatar = memo(function HomeTaskPeekAssistantAvatar({
  compact = false,
}: {
  compact?: boolean;
} = {}) {
  return (
    <span
      className={`dokod-home-task-peek__avatar-slot${compact ? " is-compact" : ""}`}
      aria-hidden="true"
    >
      <AssistantProfileAvatar
        size={compact ? 22 : 24}
        viewBoxMode="tight"
        animated={false}
        followPointer={false}
      />
    </span>
  );
});

export const HomeTaskPeekAvatar = memo(function HomeTaskPeekAvatar({
  agentKey,
  agentLabel,
  compact = false,
}: {
  agentKey?: string;
  agentLabel?: string;
  compact?: boolean;
}) {
  const trimmedKey = agentKey?.trim() ?? "";
  if (!trimmedKey) {
    return <HomeTaskPeekAssistantAvatar compact={compact} />;
  }
  const canonicalKey = canonicalPeekAgentKey(trimmedKey);
  const size = compact ? 20 : 22;
  return (
    <span
      className={`dokod-home-task-peek__avatar-slot${compact ? " is-compact" : ""}`}
      aria-hidden="true"
    >
      <span
        className={`dokod-home-task-peek__agent-avatar${compact ? " is-compact" : ""}`}
        data-agent={canonicalKey}
      >
        <AgentAvatar
          agentKey={trimmedKey}
          label={agentLabel?.trim() || ""}
          size={size}
        />
      </span>
    </span>
  );
});

export const HomeTaskPeekUserPrompts = memo(function HomeTaskPeekUserPrompts({
  identityKey,
  title,
  initialTitle,
  followup,
  followupSender,
  earlier,
  agentKey,
  agentLabel,
  hasNext = false,
  isPeekOpen,
  onPeekCancelClose,
  onPeekRequestClose,
}: {
  identityKey?: unknown;
  title: string;
  initialTitle?: string;
  followup: string | undefined;
  followupSender?: TaskPromptRound["sender"];
  earlier: readonly TaskPromptRound[];
  agentKey?: string;
  agentLabel?: string;
  /** A result row follows the title. */
  hasNext?: boolean;
  isPeekOpen: boolean;
  onPeekCancelClose(): void;
  onPeekRequestClose(): void;
}) {
  const { t } = useDokodI18n();
  const promptLabel = t(earlier.length ? "assistant.tasksRail.peek.latestFollowup" : "assistant.tasksRail.peek.initialPrompt");
  const [expanded, setExpanded] = useState(false);
  const triggerRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLParagraphElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [isTruncated, setIsTruncated] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const measureTruncation = useCallback(() => {
    const el = textRef.current;
    const truncated = Boolean(
      el && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1),
    );
    setIsTruncated((prev) => (prev === truncated ? prev : truncated));
    if (!truncated) {
      clearTimers();
      setPopoverOpen(false);
    }
    return truncated;
  }, [clearTimers]);

  useLayoutEffect(() => {
    if (!isPeekOpen) {
      clearTimers();
      setPopoverOpen(false);
      return;
    }
    measureTruncation();
    const rafId = window.requestAnimationFrame(() => {
      measureTruncation();
    });
    const el = textRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return () => {
        window.cancelAnimationFrame(rafId);
      };
    }
    const observer = new ResizeObserver(() => {
      measureTruncation();
    });
    observer.observe(el);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [clearTimers, followup, isPeekOpen, measureTruncation]);

  useEffect(() => clearTimers, [clearTimers]);

  const scheduleOpen = useCallback(() => {
    if (!measureTruncation()) return;
    onPeekCancelClose();
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (popoverOpen) return;
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
    }
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      setPopoverOpen(true);
    }, FOLLOWUP_HOVER_OPEN_DELAY_MS);
  }, [measureTruncation, onPeekCancelClose, popoverOpen]);

  const scheduleClose = useCallback((relatedTarget?: EventTarget | null) => {
    const relatedEl = relatedTarget instanceof Element ? relatedTarget : null;
    if (
      relatedEl?.closest(
        ".dokod-home-task-peek__followup-popover, .dokod-home-task-peek__followup-trigger",
      )
    ) {
      return;
    }
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setPopoverOpen(false);
    }, FOLLOWUP_HOVER_CLOSE_DELAY_MS);
  }, []);

  const hasPromptRow = followup !== "";

  return (
    <div
      className="dokod-home-task-peek__user-prompts"
      data-runs-expanded={hasPromptRow && expanded && earlier.length > 0 ? "true" : undefined}
      data-has-prompt={hasPromptRow ? "true" : undefined}
      data-has-next={hasNext ? "true" : undefined}
      data-followup-expandable={isTruncated ? "true" : undefined}
      data-followup-active={isTruncated && popoverOpen ? "true" : undefined}
    >
      {hasPromptRow ? (
        <div className="dokod-home-task-peek__followup-row">
          {followup === undefined ? (
            <>
              <span
                className="dokod-home-task-peek__avatar-slot is-prompt"
                aria-hidden="true"
              >
                <span className="dokod-home-task-peek__prompt-avatar-skeleton" />
              </span>
              <span className="dokod-home-task-peek__prompt-skeleton" aria-hidden="true" />
            </>
          ) : (
            <>
              <HomeTaskPeekUserAvatar
                sender={followupSender}
                size={18}
                slotClassName="is-prompt"
              />
              <div
                ref={triggerRef}
                className={`dokod-home-task-peek__followup-trigger${
                  isTruncated ? " is-expandable" : ""
                }`}
                role={isTruncated ? "button" : undefined}
                tabIndex={isTruncated ? 0 : undefined}
                aria-expanded={isTruncated ? popoverOpen : undefined}
                aria-label={
                  isTruncated ? promptLabel : undefined
                }
                onPointerEnter={(event) => {
                  if (event.pointerType !== "mouse") return;
                  scheduleOpen();
                }}
                onPointerLeave={(event) => {
                  if (event.pointerType !== "mouse") return;
                  scheduleClose(event.relatedTarget);
                }}
                onFocus={(event) => {
                  let keyboardFocus = false;
                  try {
                    keyboardFocus = event.currentTarget.matches(":focus-visible");
                  } catch {
                    keyboardFocus = false;
                  }
                  if (!keyboardFocus || !measureTruncation()) return;
                  clearTimers();
                  onPeekCancelClose();
                  setPopoverOpen(true);
                }}
                onBlur={(event) => {
                  const relatedEl =
                    event.relatedTarget instanceof Element ? event.relatedTarget : null;
                  if (relatedEl?.closest(".dokod-home-task-peek__followup-popover")) return;
                  clearTimers();
                  setPopoverOpen(false);
                }}
                onClick={(event) => {
                  if (!isTruncated) return;
                  event.stopPropagation();
                  playUiSound("tick", { event });
                  clearTimers();
                  onPeekCancelClose();
                  setPopoverOpen((prev) => !prev);
                }}
                onKeyDown={(event) => {
                  if (!isTruncated) return;
                  if (event.key === "Escape" && popoverOpen) {
                    event.preventDefault();
                    event.stopPropagation();
                    clearTimers();
                    setPopoverOpen(false);
                  } else if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    event.stopPropagation();
                    playUiSound("tick", { event });
                    clearTimers();
                    onPeekCancelClose();
                    setPopoverOpen((prev) => !prev);
                  }
                }}
              >
                <p ref={textRef} className="dokod-home-task-peek__followup-text">
                  <SoftWrapText text={followup} />
                </p>
              </div>
              {isTruncated && popoverOpen ? (
                <FloatingHoverPopover
                  open
                  anchorElement={triggerRef.current}
                  side="bottom"
                  align="start"
                  sideOffset={6}
                  collisionPadding={12}
                  className="dokod-home-task-peek__followup-popover"
                  onEscapeKeyDown={(event) => {
                    event.preventDefault();
                    clearTimers();
                    setPopoverOpen(false);
                  }}
                  onDismiss={() => {
                    clearTimers();
                    setPopoverOpen(false);
                  }}
                  onPointerEnter={(event) => {
                    if (event.pointerType !== "mouse") return;
                    clearTimers();
                    onPeekCancelClose();
                  }}
                  onPointerLeave={(event) => {
                    if (event.pointerType !== "mouse") return;
                    const relatedEl =
                      event.relatedTarget instanceof Element ? event.relatedTarget : null;
                    scheduleClose(relatedEl);
                    if (!relatedEl?.closest(".dokod-home-task-peek")) {
                      onPeekRequestClose();
                    }
                  }}
                  onClick={(event) => event.stopPropagation()}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Escape") {
                      event.preventDefault();
                      clearTimers();
                      setPopoverOpen(false);
                    }
                  }}
                >
                  <div className="dokod-home-task-peek__followup-popover-head">
                    <span
                      className="dokod-home-task-peek__followup-popover-dot"
                      aria-hidden="true"
                    />
                    <span className="dokod-home-task-peek__followup-popover-label">
                      {promptLabel}
                    </span>
                  </div>
                  <p className="dokod-home-task-peek__followup-popover-body">{followup}</p>
                </FloatingHoverPopover>
              ) : null}
              <EarlierRoundsToggle count={earlier.length} identityKey={identityKey} expanded={expanded} onToggle={() => {
                clearTimers();
                setPopoverOpen(false);
                onPeekCancelClose();
                setExpanded(value => !value);
              }} />
            </>
          )}
        </div>
      ) : null}
      {hasPromptRow && expanded && earlier.length > 0 && <EarlierTaskRounds rounds={earlier}
        userAvatar={(round) => <HomeTaskPeekUserAvatar sender={round.sender} compact />}
        assistantAvatar={<HomeTaskPeekAvatar agentKey={agentKey} agentLabel={agentLabel} compact />} />}
      <div className="dokod-home-task-peek__title-row">
        <HomeTaskPeekAssistantAvatar />
        <div className="dokod-home-task-peek__title-group">
          <div className="dokod-home-task-peek__title dokod-clamp-text">
            <SoftWrapText text={title} />
          </div>
          {initialTitle && initialTitle !== title.trim() ? (
            <OverflowTooltip label={initialTitle}>
              <div className="dokod-home-task-peek__initial-title">
                {t("assistant.tasksRail.peek.initialTitle", { title: initialTitle })}
              </div>
            </OverflowTooltip>
          ) : null}
        </div>
      </div>
    </div>
  );
});

function cleanPeekStepText(raw: string | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return (stripMarkdownForPlainText(trimmed, { stripFencedCode: false }) || trimmed).trim();
}

function HomeTaskPeekStepsChecklistBody({
  thread,
  status,
  opening,
  openFailed,
  fallbackProgress,
}: {
  thread: ThreadService;
  status: HomeTaskStatus;
  opening: boolean;
  openFailed: boolean;
  fallbackProgress: { readonly completed: number; readonly total: number };
}) {
  const state = useSnapshot(thread.store);
  const targetRunId =
    state.thread.progress?.runId ||
    thread.activeRun?.id ||
    state.runs[state.runs.length - 1]?.run.id ||
    "";

  const scopedTodo = useMemo(
    () => extractLatestPeekTodoList(state.messages, targetRunId || undefined),
    [state.messages, targetRunId],
  );

  // The checklist can be among the steps the page has not read yet.
  const omittedSteps = scopedTodo === null && !openFailed ? state.omittedSteps[targetRunId] : undefined;
  const loadingSteps = omittedSteps === "unloaded" || omittedSteps === "loading";

  useEffect(() => {
    if (!opening && omittedSteps === "unloaded") void thread.loadRunSteps(targetRunId);
  }, [omittedSteps, opening, targetRunId, thread]);

  const activeRunFallbackTodo = useMemo(() => {
    if (scopedTodo !== null || !targetRunId || opening || loadingSteps) {
      return null;
    }
    const activeId = thread.activeRun?.id;
    if (activeId && activeId !== targetRunId) {
      return extractLatestPeekTodoList(state.messages, activeId);
    }
    return null;
  }, [loadingSteps, opening, scopedTodo, thread.activeRun?.id, state.messages, targetRunId]);

  const todo =
    scopedTodo?.kind === "found"
      ? scopedTodo
      : activeRunFallbackTodo?.kind === "found"
        ? activeRunFallbackTodo
        : null;

  return (
    <HomeTaskPeekChecklistContents
      todo={todo}
      loading={scopedTodo?.kind !== "cleared" && (opening || loadingSteps)}
      status={status}
      fallbackProgress={fallbackProgress}
    />
  );
}

function HomeTaskPeekChecklistContents({
  todo,
  loading,
  status,
  fallbackProgress,
}: {
  todo: PeekTodoExtraction;
  loading: boolean;
  status: HomeTaskStatus;
  fallbackProgress: { readonly completed: number; readonly total: number };
}) {
  const { t } = useDokodI18n();
  if (todo?.kind !== "found") {
    if (loading) {
      return (
        <div className="dokod-home-task-peek__checklist-status" role="status">
          <Spinner size={12} />
          <span>{t("common.loading.default")}</span>
        </div>
      );
    }
    return (
      <div className="dokod-home-task-peek__checklist-status">
        <span>
          {status === "running"
            ? t("assistant.tasksRail.peek.stepsProgressRunning", {
                current: resolveCurrentRunningStep(
                  fallbackProgress.completed,
                  fallbackProgress.total,
                ),
                total: fallbackProgress.total,
              })
            : t("assistant.tasksRail.peek.stepsProgress", {
                completed: fallbackProgress.completed,
                total: fallbackProgress.total,
              })}
        </span>
      </div>
    );
  }

  return (
    <>
      {todo.explanation ? <p className="chat-tool-note">{todo.explanation}</p> : null}
      <ul className="chat-tool-todos">
        {todo.steps.map((step, idx) => {
          const completed = step.status === "TODO_STATUS_COMPLETED";
          const inProgress = step.status === "TODO_STATUS_IN_PROGRESS";
          return (
            <li
              key={`${step.text ?? ""}:${idx}`}
              className="chat-tool-todo"
              data-status={completed ? "completed" : inProgress ? "in-progress" : "pending"}
            >
              <span className="chat-tool-todo__icon" aria-hidden>
                {completed ? (
                  <SuccessLinedIcon size={14} />
                ) : inProgress ? (
                  <Spinner size={12} />
                ) : (
                  <TodoLinedIcon size={14} />
                )}
              </span>
              <span>{cleanPeekStepText(step.text)}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

const HomeTaskPeekStepsChecklist = memo(function HomeTaskPeekStepsChecklist({
  threadId,
  status,
  fallbackProgress,
}: {
  threadId: string;
  status: HomeTaskStatus;
  fallbackProgress: { readonly completed: number; readonly total: number };
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const [observed, setObserved] = useState<ThreadService | null>(() =>
    workbench.peekLoadedThread(threadId),
  );
  const [opening, setOpening] = useState(true);
  const [openFailed, setOpenFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let release: (() => void) | null = null;
    const existing = workbench.peekLoadedThread(threadId);
    if (existing) {
      setObserved(existing);
    }
    setOpening(true);
    setOpenFailed(false);
    void workbench
      .observeThread(threadId, controller.signal)
      .then(async (handle) => {
        if (controller.signal.aborted) {
          handle.release();
          return;
        }
        release = handle.release;
        setObserved(handle.thread);
        await handle.opened;
        if (!controller.signal.aborted) {
          setOpening(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setOpenFailed(true);
          setOpening(false);
        }
      });
    return () => {
      controller.abort();
      release?.();
    };
  }, [threadId, workbench]);

  const activeThread = observed?.store.thread.id === threadId ? observed : null;

  return (
    <div className="dokod-home-task-peek__checklist" role="region">
      {activeThread ? (
        <HomeTaskPeekStepsChecklistBody
          thread={activeThread}
          status={status}
          opening={opening}
          openFailed={openFailed}
          fallbackProgress={fallbackProgress}
        />
      ) : opening ? (
        <div className="dokod-home-task-peek__checklist-status" role="status">
          <Spinner size={12} />
          <span>{t("common.loading.default")}</span>
        </div>
      ) : (
        <div className="dokod-home-task-peek__checklist-status">
          <span>
            {status === "running"
              ? t("assistant.tasksRail.peek.stepsProgressRunning", {
                  current: resolveCurrentRunningStep(
                    fallbackProgress.completed,
                    fallbackProgress.total,
                  ),
                  total: fallbackProgress.total,
                })
              : t("assistant.tasksRail.peek.stepsProgress", {
                  completed: fallbackProgress.completed,
                  total: fallbackProgress.total,
                })}
          </span>
        </div>
      )}
    </div>
  );
});

export interface HomeTaskPeekCardContentProps {
  readonly threadId: string;
  readonly title: string;
  readonly status: HomeTaskStatus;
  readonly statusLabel: string;
  readonly timeLabel: string;
  readonly runningStartedAtMs?: number;
  readonly peekTimeLabel?: string;
  readonly peek: HomeTaskPeekData;
  readonly peekSummary: string;
  readonly runningProgress: HomeTaskPeekProgressView;
  readonly meta: HomeTaskAgentMeta;
  readonly isPeekOpen: boolean;
  readonly remoteSyncEnabled?: boolean;
  readonly canToggleSteps: boolean;
  readonly stepsExpanded: boolean;
  readonly onToggleSteps: () => void;
  readonly showHeaderDiff: boolean;
  readonly hasDeliverables: boolean;
  readonly previewAttachments: HistoricalAttachmentService;
  readonly onPeekDismiss: () => void;
  readonly onPeekDismissOutside?: () => void;
  readonly onRestoreFocus?: () => void;
  readonly onPeekSuspendForDrawer?: () => void;
  readonly onPeekCancelClose: () => void;
  readonly onPeekRequestClose: (threadId: string) => void;
  readonly onSelectThread: (threadId: string) => void;
  readonly onPrefetchThread?: (threadId: string) => void;
  readonly onOpenDeliverable: (threadId: string, deliverable: HomeTaskDeliverable) => void;
  readonly onOpenArtifact: (threadId: string, artifact: HomeTaskPrimaryArtifact) => void;
  readonly onOpenAgent?: (computerId: string, agentKey: string) => void;
  readonly onOpenWorkspace?: (computerId: string) => void;
  readonly taskActions: TaskPeekActions;
  readonly onActionsMenuOpenChange?: (open: boolean) => void;
}

export interface PeekPendingQuestion {
  readonly key: string;
  readonly title?: string;
  readonly background?: string;
  readonly details?: string;
  readonly prompt: string;
  readonly options: readonly HandoffQuestionOption[];
  readonly onAnswer?: (optionId: string) => void;
  /** Option on its way to Server; every action on the card waits for it. */
  readonly answeringOptionId?: string;
  /** Opens the question in its conversation, ready for a typed answer. */
  readonly onAnswerInConversation?: () => void;
  readonly onDismiss?: () => void;
  readonly dismissing?: boolean;
}

/** Picks are answered here; a typed answer goes to the conversation, since this card closes when the pointer leaves. */
function PeekQuestionBody({ question }: { readonly question: PeekPendingQuestion }) {
  const { t } = useDokodI18n();
  const title = question.title?.trim() ?? "";
  const body = title ? (question.background?.trim() ?? "") : question.prompt;
  const details = title ? (question.details?.trim() ?? "") : "";
  const { onAnswer, onAnswerInConversation, answeringOptionId } = question;
  const busy = Boolean(answeringOptionId) || Boolean(question.dismissing);
  return (
    <div className="dokod-home-task-peek__question">
      {title ? (
        <div className="dokod-question-card__title">
          <AgentMessageMarkdown content={title} />
        </div>
      ) : null}
      {body ? <AgentMessageMarkdown content={body} /> : null}
      {details ? <QuestionDetails key={question.key} content={details} /> : null}
      {onAnswer || onAnswerInConversation ? (
        <div className="dokod-question-card__options">
          {question.options.map((option) => {
            const answering = option.id === answeringOptionId;
            return (
              <button
                key={option.id}
                type="button"
                className="dokod-question-card__option"
                data-recommended={option.recommended || undefined}
                data-answering={answering || undefined}
                aria-busy={answering || undefined}
                disabled={busy || !onAnswer}
                onClick={(event) => {
                  flyOptionPlane(event.currentTarget);
                  onAnswer?.(option.id);
                }}
              >
                {answering ? (
                  <Spinner size={16} className="dokod-question-card__option-spinner" />
                ) : (
                  <QuestionOptionIndicator />
                )}
                <QuestionOptionCopy option={option} />
              </button>
            );
          })}
          {onAnswerInConversation ? (
            <button
              type="button"
              className="dokod-question-card__option dokod-question-card__option--other"
              disabled={busy}
              onClick={onAnswerInConversation}
            >
              <span
                className="dokod-inline-card__indicator dokod-question-card__indicator--other"
                aria-hidden
              />
              <span>
                {question.options.length > 0
                  ? t("common.handoffs.otherAnswerOption")
                  : t("common.handoffs.answerPlaceholder")}
              </span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Same card face as a task peek, for a pending item that belongs to no task. */
/** The draft text that hands a Task over: a mention of its Thread. */
export function taskHandoffMention(threadId: string, title: string): string {
  if (!threadId) return "";
  return createAgentThreadMarkdownLink({
    agentThreadId: threadId,
    label: title.trim() || threadId,
    scopeId: "dokod",
    withAtPrefix: true,
  });
}

function PeekHandoffButton({
  mention,
  tooltipDisabled,
  onHandoff,
}: {
  readonly mention: () => string;
  readonly tooltipDisabled?: boolean;
  readonly onHandoff: () => void;
}) {
  const { t } = useDokodI18n();
  const preview = useActionPreview((trigger) => {
    const text = mention();
    return text ? previewInComposer({ kind: "mention", text }, trigger) : undefined;
  });
  return (
    <QuickTooltip label={t("assistant.inbox.handoffAction")} disabled={tooltipDisabled}>
      <BareIconButton
        aria-label={t("assistant.inbox.handoffAction")}
        title=""
        className="dokod-home-task-peek__handoff-btn"
        {...preview}
        onPointerDown={(event) => {
          event.stopPropagation();
        }}
        onClick={(event) => {
          event.stopPropagation();
          onHandoff();
        }}
      >
        <SendToChatLinedIcon aria-hidden size={14} />
      </BareIconButton>
    </QuickTooltip>
  );
}

export interface PeekRelatedTask {
  readonly threadId: string;
  readonly title: string;
  readonly status?: HomeTaskStatus;
  readonly statusLabel?: string;
  readonly onOpen: () => void;
}

export function NeedsYouPeekCardContent({
  timeLabel,
  question,
  quoteMention,
  onQuote,
  onOpenItem,
  relatedTask,
}: {
  readonly timeLabel: string;
  readonly question: PeekPendingQuestion;
  readonly quoteMention?: () => string;
  readonly onQuote?: () => void;
  readonly onOpenItem?: () => void;
  readonly relatedTask?: PeekRelatedTask;
}) {
  const { t } = useDokodI18n();
  const hasInlineQuestionActions = Boolean(question.onAnswer || question.onAnswerInConversation);
  return (
    <>
      <div className="dokod-home-task-peek__top">
        <div className="dokod-home-task-peek__head">
          <div className="dokod-home-task-peek__status-group">
            <span className="dokod-home-task-peek__status-pill is-waiting">
              <span className="dokod-home-task-peek__status-dot" aria-hidden="true" />
              <span className="dokod-home-task-peek__status-text">
                {t("assistant.tasksRail.status.waiting")}
              </span>
            </span>
            {timeLabel ? <span className="dokod-home-task-peek__time">{timeLabel}</span> : null}
          </div>
          <div className="dokod-home-task-peek__head-actions">
            {onQuote && quoteMention ? (
              <PeekHandoffButton mention={quoteMention} onHandoff={onQuote} />
            ) : null}
            {question.onDismiss ? (
              <QuickTooltip label={t("assistant.needsYou.dismissAria")}>
                <BareIconButton
                  aria-label={t("assistant.needsYou.dismissAria")}
                  title=""
                  disabled={question.dismissing}
                  className="dokod-home-task-peek__handoff-btn"
                  onClick={(event) => {
                    event.stopPropagation();
                    question.onDismiss?.();
                  }}
                >
                  <CloseIcon aria-hidden size={13} />
                </BareIconButton>
              </QuickTooltip>
            ) : null}
          </div>
        </div>
        <PeekQuestionBody question={question} />
        {!hasInlineQuestionActions && onOpenItem ? (
          <div className="dokod-home-task-peek__open-action-row">
            <button
              type="button"
              className="dokod-question-card__option dokod-question-card__option--other"
              disabled={question.dismissing}
              onClick={(event) => {
                event.stopPropagation();
                onOpenItem();
              }}
            >
              <ArrowUpRightIcon aria-hidden size={14} className="shrink-0" />
              <span>{t("assistant.needsYou.openToRespond")}</span>
            </button>
          </div>
        ) : null}
      </div>
      {relatedTask ? (
        <div className="dokod-home-task-peek__related-task-bar">
          <button
            type="button"
            className="dokod-home-task-peek__related-task"
            onClick={(event) => {
              event.stopPropagation();
              relatedTask.onOpen();
            }}
          >
            <span className="dokod-home-task-peek__related-task-label">
              {t("assistant.needsYou.relatedTask")}
            </span>
            <span className="dokod-home-task-peek__related-task-title" title={relatedTask.title}>
              {relatedTask.title}
            </span>
            {relatedTask.status && relatedTask.statusLabel ? (
              <span className={`dokod-home-task-peek__related-task-status is-${relatedTask.status}`}>
                {relatedTask.statusLabel}
              </span>
            ) : null}
            <ArrowUpRightIcon aria-hidden size={13} className="dokod-home-task-peek__related-task-arrow" />
          </button>
        </div>
      ) : null}
    </>
  );
}

interface HomeTaskPeekProgressView {
  readonly text: string;
  readonly current: HomeTaskPeekProgress | null | undefined;
}

export function useHomeTaskPeekProgress(
  threadId: string,
  status: HomeTaskStatus,
  peek: Pick<HomeTaskPeekData, "runningRunId" | "lastResultSummary">,
  open: boolean,
  options?: { readonly subscribeLive?: boolean },
): HomeTaskPeekProgressView {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const { runningRunId, lastResultSummary } = peek;
  const isActiveRunStatus = status === "running" || status === "stopping";
  const subscribeLive = options?.subscribeLive ?? isActiveRunStatus;
  const describeTool = useCallback(
    (message: ConversationMessage) => describeTaskPeekToolAction(message, t),
    [t],
  );
  const cached = useMemo(
    () =>
      open && isActiveRunStatus
        ? peekCachedHomeTaskProgress(workbench, threadId, runningRunId, describeTool)
        : null,
    [describeTool, isActiveRunStatus, open, runningRunId, threadId, workbench],
  );
  const [observed, setObserved] = useState<{
    threadId: string;
    runId: string | undefined;
    current: HomeTaskPeekProgress | null | undefined;
    activity: HomeTaskPeekActivity | null;
    cachedResultSummary: string;
  } | null>(null);

  useEffect(() => {
    if (!isActiveRunStatus) {
      setObserved(null);
      return;
    }
    if (!open) return;
    const publish = (current: HomeTaskPeekProgress | null | undefined) => {
      setObserved((previous) => {
        const known = previous?.threadId === threadId ? previous : null;
        return {
          threadId,
          runId: runningRunId,
          current: current === undefined && known?.runId === runningRunId ? known?.current : current,
          activity: retainHomeTaskPeekActivity(
            seedHomeTaskPeekActivity(known?.activity ?? null, cached?.activity ?? null),
            current?.activity ?? null,
          ),
          cachedResultSummary: cached?.resultSummary || known?.cachedResultSummary || "",
        };
      });
    };
    if (cached?.activity || cached?.resultSummary) publish(undefined);
    // Only open a live network snapshot/demand subscription while the actual
    // Worker Run is still executing (never for one that ended and awaits its Router).
    if (!subscribeLive || !runningRunId) return;
    return observeHomeTaskPeekProgress(workbench, threadId, runningRunId, describeTool, publish);
  }, [cached, describeTool, isActiveRunStatus, open, runningRunId, subscribeLive, threadId, workbench]);

  const threadProgress = isActiveRunStatus && observed?.threadId === threadId ? observed : null;
  return useMemo(() => {
    const activity = seedHomeTaskPeekActivity(threadProgress?.activity ?? null, cached?.activity ?? null);
    return {
      text: activity?.text || lastResultSummary || cached?.resultSummary || threadProgress?.cachedResultSummary || "",
      current: threadProgress?.runId === runningRunId ? threadProgress?.current : undefined,
    };
  }, [cached, lastResultSummary, runningRunId, threadProgress]);
}

function resolveCurrentRunningStep(
  completed: number,
  total: number,
  steps?: readonly { readonly status?: string }[],
): number {
  if (total <= 0) return 0;
  if (steps && steps.length > 0) {
    const inProgressIdx = steps.findIndex((step) => step.status === "TODO_STATUS_IN_PROGRESS");
    if (inProgressIdx >= 0) {
      return Math.min(inProgressIdx + 1, total);
    }
  }
  return Math.max(1, Math.min(completed + 1, total));
}

function gitDiffIdentityKey(
  threadId: string,
  diff: { readonly repoRoot?: string; readonly branch?: string; readonly baseRef?: string } | null | undefined,
): string {
  if (!diff) return threadId;
  return `${threadId}:${diff.repoRoot ?? ""}:${diff.branch ?? ""}:${diff.baseRef ?? ""}`;
}

function renderStepsProgressLabel(text: string, ratio: string, identityKey?: unknown): ReactNode {
  const idx = text.indexOf(ratio);
  if (idx === -1) return <RollingText text={text} identityKey={identityKey} />;
  const before = text.slice(0, idx);
  const after = text.slice(idx + ratio.length);
  return (
    <>
      {before}
      <span className="dokod-home-task-peek__steps-count">
        <RollingText text={ratio} identityKey={identityKey} />
      </span>
      {after}
    </>
  );
}

function PeekAsyncReveal({
  present,
  resetKey,
  children,
}: {
  readonly present: boolean;
  readonly resetKey: string;
  readonly children: ReactNode;
}) {
  const settledKeyRef = useRef<string | null>(null);
  const [animateKey, setAnimateKey] = useState<string | null>(null);

  useLayoutEffect(() => {
    settledKeyRef.current = resetKey;
    let raf2: number | null = null;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        if (settledKeyRef.current === resetKey) {
          setAnimateKey(resetKey);
        }
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2 !== null) {
        window.cancelAnimationFrame(raf2);
      }
    };
  }, [resetKey]);

  const animate = animateKey === resetKey;

  return (
    <div
      className="dokod-home-task-peek__reveal"
      data-open={present ? "true" : "false"}
      data-animate={animate ? "true" : undefined}
      aria-hidden={!present || undefined}
    >
      <div className="dokod-home-task-peek__reveal-inner">
        {present ? (
          <div className="dokod-home-task-peek__reveal-content">{children}</div>
        ) : null}
      </div>
    </div>
  );
}

export const HomeTaskPeekCardContent = memo(function HomeTaskPeekCardContent({
  threadId,
  title,
  status,
  statusLabel,
  timeLabel,
  runningStartedAtMs,
  peekTimeLabel,
  peek,
  peekSummary,
  runningProgress,
  meta,
  isPeekOpen,
  remoteSyncEnabled = true,
  canToggleSteps,
  stepsExpanded,
  onToggleSteps,
  showHeaderDiff,
  hasDeliverables,
  previewAttachments,
  onPeekDismiss,
  onPeekDismissOutside,
  onRestoreFocus,
  onPeekSuspendForDrawer,
  onPeekCancelClose,
  onPeekRequestClose,
  onSelectThread,
  onPrefetchThread,
  onOpenDeliverable,
  onOpenArtifact,
  onOpenAgent,
  onOpenWorkspace,
  taskActions,
  onActionsMenuOpenChange,
}: HomeTaskPeekCardContentProps) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const floatingHoverZIndex = useFloatingHoverZIndex();
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const actionsMenuDismissOnCloseRef = useRef<"none" | "peek" | "outside">("none");
  const actionsMenuSkipCloseCheckRef = useRef(false);
  const actionsMenuCloseReasonRef = useRef<
    "default" | "outside" | "item-dismiss" | "item-navigate" | "item-dialog"
  >("default");
  const onActionsMenuOpenChangeRef = useRef(onActionsMenuOpenChange);
  onActionsMenuOpenChangeRef.current = onActionsMenuOpenChange;
  const syncEnabled = isPeekOpen && remoteSyncEnabled;
  const rounds = useTaskPromptRounds(useService(IAssistantService).taskOriginalPrompts, peek.promptQuery, syncEnabled);
  const { text, round: currentRound, earlier } = taskPeekPromptWindow(rounds ?? [], peek.promptQuery?.resultRunId, peek.originalPrompt);
  const quotedPrompt = text ?? (rounds === undefined ? undefined : "");
  const runningRunId =
    isPeekOpen && (status === "running" || status === "stopping") ? peek.runningRunId : undefined;
  const progress = runningProgress.current;
  const loadedTodoSteps = useMemo(() => {
    if ((status !== "running" && status !== "stopping") || !canToggleSteps || !peek.stepsProgress) {
      return undefined;
    }
    if (runningRunId) {
      return progress?.todo?.kind === "found" ? progress.todo.steps : undefined;
    }
    const loadedThread = workbench.peekLoadedThread(threadId);
    if (!loadedThread) return undefined;
    const targetRunId = loadedThread.activeRun?.id ?? loadedThread.store.thread.progress?.runId;
    const found = extractLatestPeekTodoList(loadedThread.store.messages, targetRunId);
    return found?.kind === "found" ? found.steps : undefined;
  }, [canToggleSteps, peek.stepsProgress, progress, runningRunId, threadId, status, workbench]);
  const detailPrefetchTimerRef = useRef<number | null>(null);
  const cancelDetailPrefetch = useCallback(() => {
    if (detailPrefetchTimerRef.current !== null) {
      window.clearTimeout(detailPrefetchTimerRef.current);
      detailPrefetchTimerRef.current = null;
    }
  }, []);
  const scheduleDetailPrefetch = useCallback(() => {
    if (!onPrefetchThread || !threadId || !isPeekOpen) return;
    cancelDetailPrefetch();
    detailPrefetchTimerRef.current = window.setTimeout(() => {
      detailPrefetchTimerRef.current = null;
      onPrefetchThread(threadId);
    }, DETAIL_PREFETCH_HOVER_DELAY_MS);
  }, [cancelDetailPrefetch, isPeekOpen, onPrefetchThread, threadId]);
  useEffect(() => {
    if (!isPeekOpen) {
      cancelDetailPrefetch();
      setActionsMenuOpen(false);
      onActionsMenuOpenChangeRef.current?.(false);
    }
    return cancelDetailPrefetch;
  }, [cancelDetailPrefetch, isPeekOpen, threadId]);
  useEffect(() => {
    setActionsMenuOpen(false);
    onActionsMenuOpenChangeRef.current?.(false);
  }, [threadId]);
  useEffect(
    () => () => {
      onActionsMenuOpenChangeRef.current?.(false);
    },
    [],
  );
  const handleActionsMenuOpenChange = useCallback(
    (nextOpen: boolean) => {
      setActionsMenuOpen(nextOpen);
      onActionsMenuOpenChangeRef.current?.(nextOpen);
      if (nextOpen) {
        actionsMenuDismissOnCloseRef.current = "none";
        actionsMenuSkipCloseCheckRef.current = false;
        actionsMenuCloseReasonRef.current = "default";
        onPeekCancelClose();
        cancelDetailPrefetch();
        if (threadId) onPrefetchThread?.(threadId);
        return;
      }
      const dismissMode = actionsMenuDismissOnCloseRef.current;
      const skipCloseCheck = actionsMenuSkipCloseCheckRef.current;
      actionsMenuDismissOnCloseRef.current = "none";
      actionsMenuSkipCloseCheckRef.current = false;
      if (dismissMode === "outside") {
        (onPeekDismissOutside ?? onPeekDismiss)();
        return;
      }
      if (dismissMode === "peek") {
        onPeekDismiss();
        return;
      }
      if (skipCloseCheck) {
        return;
      }
      window.requestAnimationFrame(() => {
        if (typeof document === "undefined") return;
        if (!document.querySelector(".dokod-home-task-peek:hover")) {
          onPeekRequestClose(threadId);
        }
      });
    },
    [
      cancelDetailPrefetch,
      onPeekCancelClose,
      onPeekDismiss,
      onPeekDismissOutside,
      onPeekRequestClose,
      onPrefetchThread,
      threadId,
    ],
  );
  const canCopyThreadLink = Boolean(taskActions.onCopyThreadLink);
  const canLocateLatest = Boolean(taskActions.onLocateLatest);
  const menuSections = useMemo(
    () => resolveTaskPeekMenuSections(taskActions, canCopyThreadLink, canLocateLatest),
    [
      canCopyThreadLink,
      canLocateLatest,
      taskActions.archived,
      taskActions.canArchive,
      taskActions.canHandoff,
      taskActions.canViewDetails,
      taskActions.canStop,
      taskActions.pinned,
      taskActions.stopping,
    ],
  );
  const moreActionsLabel = t("assistant.inbox.moreAria");
  const pinLabel = taskActions.pinned
    ? t("agent.tasks.actions.unpin")
    : t("agent.tasks.actions.pin");
  const stopLabel = taskActions.stopping
    ? t("assistant.tasksRail.status.stopping")
    : t("agent.conversation.taskTrace.stopTask");
  const archiveLabel = taskActions.archived
    ? t("assistant.tasksRail.actions.unarchive")
    : t("assistant.tasksRail.actions.archive");
  const summary =
    status === "running" || status === "stopping" ? runningProgress.text : peekSummary;
  const summaryState = resolveTaskPeekSummaryState({ status, summary });
  const showChecklist = Boolean(canToggleSteps && stepsExpanded && peek.stepsProgress);
  const showArtifactSection = hasDeliverables || Boolean(peek.primaryArtifact);
  const headerDiffIdentityKey = gitDiffIdentityKey(threadId, peek.diff);
  const artifactDiffIdentityKey =
    peek.primaryArtifact?.kind === "git-diff"
      ? gitDiffIdentityKey(threadId, {
          repoRoot: peek.primaryArtifact.repoRoot,
          branch: peek.primaryArtifact.label,
          baseRef: peek.primaryArtifact.baseRef,
        })
      : threadId;
  return (
    <>
      <div className="dokod-home-task-peek__top">
        <div className="dokod-home-task-peek__head">
          <div className="dokod-home-task-peek__status-group">
            <span className={`dokod-home-task-peek__status-pill is-${status}`}>
              <span className="dokod-home-task-peek__status-dot" aria-hidden="true" />
              <span className="dokod-home-task-peek__status-text">{statusLabel}</span>
            </span>
            {status === "running" && runningStartedAtMs !== undefined ? (
              <HomeTaskElapsedTime
                startedAtMs={runningStartedAtMs}
                className="dokod-home-task-peek__time"
              />
            ) : (peekTimeLabel ?? timeLabel) ? (
              <span className="dokod-home-task-peek__time">
                {peekTimeLabel ?? timeLabel}
              </span>
            ) : null}
            {canToggleSteps && peek.stepsProgress ? (
              <button
                type="button"
                className="dokod-home-task-peek__steps-trigger"
                data-expanded={stepsExpanded ? "true" : undefined}
                aria-expanded={stepsExpanded}
                aria-label={
                  stepsExpanded
                    ? t("common.chat.messages.collapseStepsAria")
                    : t("common.chat.messages.expandStepsAria")
                }
                onClick={(event) => {
                  event.stopPropagation();
                  playUiSound("tick");
                  onToggleSteps();
                }}
              >
                <span className="dokod-home-task-peek__steps">
                  {status === "running"
                    ? (() => {
                        const current = resolveCurrentRunningStep(
                          peek.stepsProgress.completed,
                          peek.stepsProgress.total,
                          loadedTodoSteps,
                        );
                        return renderStepsProgressLabel(
                          t("assistant.tasksRail.peek.stepsProgressRunning", {
                            current,
                            total: peek.stepsProgress.total,
                          }),
                          `${current}/${peek.stepsProgress.total}`,
                          threadId,
                        );
                      })()
                    : renderStepsProgressLabel(
                        t("assistant.tasksRail.peek.stepsProgress", {
                          completed: peek.stepsProgress.completed,
                          total: peek.stepsProgress.total,
                        }),
                        `${peek.stepsProgress.completed} / ${peek.stepsProgress.total}`,
                        threadId,
                      )}
                </span>
                <ChevronDownIcon
                  size={12}
                  className="dokod-home-task-peek__steps-chevron"
                  aria-hidden
                />
              </button>
            ) : null}
            {showHeaderDiff && peek.diff ? (
              <span className="dokod-home-task-diff">
                {peek.diff.additions > 0 || peek.diff.deletions > 0 ? (
                  <>
                    <span className="dokod-home-task-diff__add">+<RollingNumber value={peek.diff.additions} identityKey={headerDiffIdentityKey} /></span>
                    <span className="dokod-home-task-diff__del">-<RollingNumber value={peek.diff.deletions} identityKey={headerDiffIdentityKey} /></span>
                  </>
                ) : peek.diff.files > 0 ? (
                  <span className="dokod-home-task-diff__files">
                    <RollingText
                      identityKey={headerDiffIdentityKey}
                      text={t("assistant.inbox.cards.pullRequest.filesChanged", {
                        count: peek.diff.files,
                      })}
                    />
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
          <div className="dokod-home-task-peek__head-actions">
            {threadId && taskActions.canHandoff !== false ? (
              <PeekHandoffButton
                mention={() => taskActions.handoffMention(threadId, title)}
                tooltipDisabled={actionsMenuOpen}
                onHandoff={() => {
                  onPeekDismiss();
                  taskActions.onHandoffTask(threadId, title);
                }}
              />
            ) : null}
            <DropdownMenu
              modal={false}
              open={actionsMenuOpen}
              onOpenChange={handleActionsMenuOpenChange}
            >
              <QuickTooltip label={moreActionsLabel} disabled={actionsMenuOpen}>
                <DropdownMenuTrigger asChild>
                  <BareIconButton
                    aria-label={moreActionsLabel}
                    title=""
                    className="dokod-home-task-peek__more-btn"
                    onMouseEnter={scheduleDetailPrefetch}
                    onMouseLeave={cancelDetailPrefetch}
                    onFocus={scheduleDetailPrefetch}
                    onBlur={cancelDetailPrefetch}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      cancelDetailPrefetch();
                      if (threadId) onPrefetchThread?.(threadId);
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                    }}
                  >
                    <MoreHorizontalIcon aria-hidden size={15} />
                  </BareIconButton>
                </DropdownMenuTrigger>
              </QuickTooltip>
            <DropdownMenuContent
              align="end"
              sideOffset={6}
              mobilePresentation="anchored"
              data-interaction-boundary={TASK_PEEK_OVERLAY_BOUNDARY}
              className={`${TASK_PEEK_ACTIONS_MENU_CLASS} min-w-[184px] p-1`}
              style={floatingHoverZIndex ? { zIndex: floatingHoverZIndex } : undefined}
              onCloseAutoFocus={(event) => {
                const reason = actionsMenuCloseReasonRef.current;
                actionsMenuCloseReasonRef.current = "default";
                if (reason === "item-navigate" || reason === "item-dialog" || reason === "outside") {
                  event.preventDefault();
                  return;
                }
                if (reason === "item-dismiss") {
                  event.preventDefault();
                  onRestoreFocus?.();
                  return;
                }
                if (onRestoreFocus) {
                  event.preventDefault();
                  onRestoreFocus();
                }
              }}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") {
                  onPeekCancelClose();
                }
              }}
              onPointerDownOutside={(event) => {
                const target = event.target instanceof Element ? event.target : null;
                if (target && !target.closest(".dokod-home-task-peek")) {
                  actionsMenuCloseReasonRef.current = "outside";
                  const insidePalette = Boolean(
                    target.closest(
                      '[data-composer-palette="true"], [data-composer-palette-portal="true"], .chat-mention-palette',
                    ),
                  );
                  actionsMenuDismissOnCloseRef.current = insidePalette ? "peek" : "outside";
                }
              }}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
            >
              {menuSections.primary.map((item) => {
                if (item.id === "locateLatest") {
                  return (
                    <DropdownMenuItem
                      key={item.id}
                      onSelect={(event) => {
                        event.stopPropagation();
                        actionsMenuSkipCloseCheckRef.current = true;
                        actionsMenuCloseReasonRef.current = "item-navigate";
                        onPeekDismiss();
                        taskActions.onLocateLatest?.();
                      }}
                    >
                      <ArrowDownIcon aria-hidden size={14} />
                      <span>{t("assistant.tasksRail.actions.locateLatest")}</span>
                    </DropdownMenuItem>
                  );
                }
                if (item.id !== "viewDetails") return null;
                return (
                  <DropdownMenuItem
                    key={item.id}
                    onSelect={(event) => {
                      event.stopPropagation();
                      actionsMenuSkipCloseCheckRef.current = true;
                      actionsMenuCloseReasonRef.current = "item-navigate";
                      cancelDetailPrefetch();
                      onPeekDismiss();
                      onSelectThread(threadId);
                    }}
                  >
                    <ArrowUpRightIcon aria-hidden size={14} />
                    <span>{t("assistant.tasksRail.actions.viewDetails")}</span>
                  </DropdownMenuItem>
                );
              })}
              {menuSections.primary.length > 0 ? <DropdownMenuSeparator /> : null}
              {menuSections.manage.map((item) => {
                switch (item.id) {
                  case "handoff":
                    return (
                      <DropdownMenuItem
                        key={item.id}
                        onSelect={(event) => {
                          event.stopPropagation();
                          actionsMenuSkipCloseCheckRef.current = true;
                          actionsMenuCloseReasonRef.current = "item-navigate";
                          onPeekDismiss();
                          taskActions.onHandoffTask(threadId, title);
                        }}
                      >
                        <SendToChatLinedIcon aria-hidden size={14} />
                        <span>{t("assistant.inbox.handoffAction")}</span>
                      </DropdownMenuItem>
                    );
                  case "pin":
                    return (
                      <DropdownMenuItem
                        key={item.id}
                        onSelect={(event) => {
                          event.stopPropagation();
                          actionsMenuSkipCloseCheckRef.current = true;
                          actionsMenuCloseReasonRef.current = "item-dismiss";
                          onPeekDismiss();
                          taskActions.onTogglePinned(threadId);
                        }}
                      >
                        <PinIcon
                          aria-hidden
                          size={14}
                          className={
                            taskActions.pinned ? "text-[var(--brand-ink)]" : undefined
                          }
                        />
                        <span>{pinLabel}</span>
                      </DropdownMenuItem>
                    );
                  case "copyLink":
                    return (
                      <DropdownMenuItem
                        key={item.id}
                        onSelect={(event) => {
                          event.stopPropagation();
                          actionsMenuSkipCloseCheckRef.current = true;
                          actionsMenuCloseReasonRef.current = "item-dismiss";
                          onPeekDismiss();
                          taskActions.onCopyThreadLink?.(threadId);
                        }}
                      >
                        <CopyIcon aria-hidden size={14} />
                        <span>{t("assistant.tasksRail.actions.copyThreadLink")}</span>
                      </DropdownMenuItem>
                    );
                  default:
                    return null;
                }
              })}
              <DropdownMenuSeparator />
              {menuSections.lifecycle.map((item) => {
                if (item.id !== "archive") return null;
                return (
                  <DropdownMenuItem
                    key={item.id}
                    onSelect={(event) => {
                      event.stopPropagation();
                      actionsMenuSkipCloseCheckRef.current = true;
                      const openedConfirm =
                        taskActions.onToggleArchive(threadId, taskActions.archived) === true;
                      actionsMenuCloseReasonRef.current = openedConfirm
                        ? "item-dialog"
                        : "item-dismiss";
                      if (!openedConfirm) {
                        onPeekDismiss();
                      }
                    }}
                  >
                    {taskActions.archived ? (
                      <ArchiveRestoreLinedIcon aria-hidden size={14} />
                    ) : (
                      <ArchiveBoxLinedIcon aria-hidden size={14} />
                    )}
                    <span>{archiveLabel}</span>
                  </DropdownMenuItem>
                );
              })}
              {menuSections.destructive.length > 0 ? (
                <>
                  <DropdownMenuSeparator />
                  {menuSections.destructive.map((item) => {
                    if (item.id !== "stop") return null;
                    return (
                      <DropdownMenuItem
                        key={item.id}
                        disabled={item.disabled}
                        variant={item.destructive ? "destructive" : "default"}
                        onSelect={(event) => {
                          event.stopPropagation();
                          actionsMenuSkipCloseCheckRef.current = true;
                          actionsMenuCloseReasonRef.current = "item-dialog";
                          taskActions.onStopTask(threadId, event.currentTarget as Element);
                        }}
                      >
                        {taskActions.stopping ? (
                          <Spinner size={13} />
                        ) : (
                          <StopIcon aria-hidden size={14} />
                        )}
                        <span>{stopLabel}</span>
                      </DropdownMenuItem>
                    );
                  })}
                </>
              ) : null}
            </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <PeekAsyncReveal present={showChecklist} resetKey={threadId}>
          {showChecklist && peek.stepsProgress ? (
            runningRunId ? (
              <div className="dokod-home-task-peek__checklist" role="region">
                <HomeTaskPeekChecklistContents
                  todo={progress?.todo ?? null}
                  loading={progress === undefined}
                  status={status}
                  fallbackProgress={peek.stepsProgress}
                />
              </div>
            ) : (
              <HomeTaskPeekStepsChecklist
                threadId={threadId}
                status={status}
                fallbackProgress={peek.stepsProgress}
              />
            )
          ) : null}
        </PeekAsyncReveal>
        <HomeTaskPeekUserPrompts
          identityKey={threadId}
          title={title}
          initialTitle={peek.initialTitle}
          key={threadId}
          followup={quotedPrompt}
          followupSender={currentRound?.sender}
          earlier={earlier}
          agentKey={meta.agentKey}
          agentLabel={meta.agentLabel}
          hasNext={summaryState !== "empty"}
          isPeekOpen={isPeekOpen}
          onPeekCancelClose={onPeekCancelClose}
          onPeekRequestClose={() => onPeekRequestClose(threadId)}
        />
        <PeekAsyncReveal present={summaryState !== "empty"} resetKey={threadId}>
          {summaryState !== "empty" ? (
            <div className="dokod-home-task-peek__summary-row">
              <HomeTaskPeekAvatar
                agentKey={meta.agentKey}
                agentLabel={meta.agentLabel}
              />
              <p
                className={`dokod-home-task-peek__summary dokod-clamp-text${
                  status === "running"
                    ? " is-running"
                    : status === "waiting"
                      ? " is-waiting"
                      : status === "failed"
                        ? " is-failed"
                        : ""
                }`}
              >
                <SoftWrapText
                  text={
                    summaryState === "content"
                      ? summary
                      : t("assistant.conversation.processing")
                  }
                />
              </p>
            </div>
          ) : null}
        </PeekAsyncReveal>
        <PeekAsyncReveal present={peek.pullRequests.length > 0} resetKey={threadId}>
          <TaskPullRequestList
            pullRequests={peek.pullRequests}
            identityKey={threadId}
            onOpen={(openedInDrawer) => {
              if (openedInDrawer && onPeekSuspendForDrawer) {
                onPeekSuspendForDrawer();
              } else {
                onPeekDismiss();
              }
            }}
          />
        </PeekAsyncReveal>
        <PeekAsyncReveal present={showArtifactSection} resetKey={threadId}>
          {hasDeliverables ? (
            <HomeTaskPeekDeliverables
              deliverables={peek.deliverables}
              attachments={previewAttachments}
              identityKey={threadId}
              isPeekOpen={isPeekOpen}
              remoteSyncEnabled={syncEnabled}
              onOpenDeliverable={(deliverable) => {
                if (
                  deliverable.kind === "web-preview" ||
                  deliverable.kind === "external-link"
                ) {
                  onPeekDismiss();
                } else {
                  onPeekCancelClose();
                }
                onOpenDeliverable(threadId, deliverable);
              }}
              onOpenAll={() => {
                onPeekDismiss();
                onSelectThread(threadId);
              }}
              onPeekCancelClose={onPeekCancelClose}
              onPeekRequestClose={() => onPeekRequestClose(threadId)}
            />
          ) : peek.primaryArtifact ? (
            <HomeTaskPeekArtifactButton
              artifact={peek.primaryArtifact}
              identityKey={artifactDiffIdentityKey}
              onOpen={() => {
                onOpenArtifact(threadId, peek.primaryArtifact!);
              }}
            />
          ) : null}
        </PeekAsyncReveal>
      </div>
      {meta.agentLabel || meta.model || meta.workspaceLabel || meta.computerLabel ? (
        <div className="dokod-home-task-peek__env-bar">
          <HomeTaskPeekMeta
            meta={meta}
            onDismiss={onPeekDismiss}
            onOpenAgent={onOpenAgent}
            onOpenWorkspace={onOpenWorkspace}
          />
        </div>
      ) : null}
    </>
  );
});
