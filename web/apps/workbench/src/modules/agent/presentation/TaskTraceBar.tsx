import {
  TaskReportHistoryContext,
  useTaskPromptRounds,
  useTaskReportHistoryQuery,
} from "../../../shared/chat/useTaskPromptRounds";
import { RunningBars } from "../../../shared/RunningBars";
import { getHoverPrefetcher, isMouseHoverPointer } from "../../../shared/hoverPrefetch";
import { taskPromptWindow } from "../../../shared/chat/taskPromptHistory";
import { EarlierRoundsToggle, EarlierTaskRounds } from "../../../shared/chat/TaskEarlierRounds";
import { RollingNumber, RollingText } from "@dokod/ui-system/components/rolling-number";
import {
  createContext,
  useCallback,
  useContext,
  type ComponentProps,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import type { TodoProgress } from "@dokod/sdk";
import {
  CheckAllLinedIcon,
  ChevronDownIcon,
  FailedLinedIcon,
  RecentLinedIcon,
  StopIcon,
  SuccessLinedIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { playUiSound } from "@dokod/ui-system/sound";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { OverflowTooltip, QuickTooltip } from "@dokod/ui-system/components/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { usePromptThreadPeek, type PromptThreadPeekController } from "../../../shared/chat/promptThreadPeekContext";
import { useBubbleMatterAttribution } from "../../../shared/chat/bubbleMatterContext";
import { TaskReportFootersContext } from "../../../shared/chat/taskReportFooters";
import { splitWaitingStatus, useNeedsYouTasks, type NeedsYouTasks } from "../../../shared/needsYouTasks";
import { formatTaskReportRunsAttribute } from "../../../shared/chat/taskReportRunToken";
import { TaskWorkspaceEnvironmentTag } from "../../../shared/TaskWorkspaceEnvironment";
import { AgentMonoIcon } from "../../../shared/chat/AgentMonoIcon";
import { resolveAgentArtwork } from "../../../shared/chat/agentArtwork";
import { ModelLabel } from "../../../shared/chat/ModelLabel";
import { computerDisplayName } from "../../../shared/chat/mentions";
import type { TaskWorkspaceEnvironment } from "../../../shared/taskWorkspaceLocation";
import { DispatchKindBadge } from "./DispatchKindBadge";
import type {
  AssistantOriginAutomation,
  AssistantOriginPrompt,
  AssistantTaskLink,
  TaskExecutionStatus,
} from "../domain/taskContext";
import { resolveTaskLinkDisplayTitle } from "../domain/taskHandoffChain";
import { summarizeOverflowTasks } from "../domain/taskTraceOverflow";

const UNREAD_ACKNOWLEDGE_DWELL_MS = 320;
const UNREAD_FADE_DURATION_MS = 400;
const MAX_VISIBLE_DISPATCH_ROWS = 2;
// Avoid folding a single trailing item into a "+1" row that takes the same vertical space.
const MIN_FOLDED_DISPATCH_ROWS = 2;
const OVERFLOW_PEEK_KEEP_OPEN_SELECTOR =
  '.dokod-home-task-peek, .dokod-home-task-peek__deliverable-preview, .dokod-home-task-peek__followup-popover, [data-interaction-boundary="task-peek-overlay"], .drive-lightbox-shell, .drive-lightbox-overlay';
export type TaskHeaderUnreadTone = "info" | "warning" | "danger";

function TaskReportFooter(props: ComponentProps<"div"> & { "data-task-report-runs"?: string }) {
  const footers = useContext(TaskReportFootersContext);
  const runs = props["data-task-report-runs"];
  const register = useCallback((node: HTMLDivElement | null) => {
    if (node && runs) return footers?.register(node, runs);
  }, [footers, runs]);
  return <div {...props} ref={register} />;
}

function orderTaskLinksForOrigin(
  origins: readonly AssistantOriginPrompt[],
  taskLinks: readonly AssistantTaskLink[],
): readonly AssistantTaskLink[] {
  const matchedTaskId = origins[origins.length - 1]?.taskId;
  if (!matchedTaskId || taskLinks.length <= 1) return taskLinks;
  const matchIndex = taskLinks.findIndex((link) => link.threadId === matchedTaskId);
  if (matchIndex <= 0) return taskLinks;
  return [
    taskLinks[matchIndex]!,
    ...taskLinks.slice(0, matchIndex),
    ...taskLinks.slice(matchIndex + 1),
  ];
}

function formatTaskOverflowTrigger(
  overflowTasks: readonly AssistantTaskLink[],
  needsYou: NeedsYouTasks,
  translate: DokodTranslateFn,
  taskStatuses?: ReadonlyMap<string, TaskExecutionStatus>,
  runningThreadIds?: ReadonlySet<string>,
) {
  const summary = summarizeOverflowTasks(overflowTasks, needsYou, taskStatuses, runningThreadIds);
  const label =
    summary.waitingCount > 0 && summary.failedCount > 0
      ? translate("agent.conversation.taskTrace.moreTasksWaitingAndFailed", {
          count: summary.total,
          waiting: summary.waitingCount,
          failed: summary.failedCount,
        })
      : summary.waitingCount > 0
        ? translate("agent.conversation.taskTrace.moreTasksWaiting", {
            count: summary.total,
            waiting: summary.waitingCount,
          })
        : summary.failedCount > 0
          ? translate("agent.conversation.taskTrace.moreTasksFailed", {
              count: summary.total,
              failed: summary.failedCount,
            })
          : `+${summary.total}`;
  const baseAria = translate("agent.conversation.taskTrace.moreTasksAria", {
    count: summary.total,
  });
  return {
    summary,
    label,
    ariaLabel: summary.alertTone === "none" ? baseAria : `${baseAria} ${label}`,
  };
}

function resolveTaskRowMeta(
  link: AssistantTaskLink,
  translate: DokodTranslateFn,
  taskStatuses?: ReadonlyMap<string, TaskExecutionStatus>,
  runningThreadIds?: ReadonlySet<string>,
) {
  const rawTitle = link.title.trim();
  const title = rawTitle && rawTitle !== link.threadId ? rawTitle : "";
  const fallbackLabel = translate(
    link.dispatched
      ? link.dispatchKind === "continued"
        ? "agent.conversation.continuedTask"
        : "agent.conversation.dispatchedLabel"
      : "agent.conversation.fromTaskLabel",
  );
  const label = resolveTaskLinkDisplayTitle(link.title, link.threadId, fallbackLabel);
  const status: TaskExecutionStatus | undefined =
    taskStatuses?.get(link.threadId) ??
    (runningThreadIds?.has(link.threadId) ? "running" : undefined);
  const running = status === "running";
  return {
    title,
    label,
    status,
    running,
  };
}

const TASK_ROW_ACTION_SELECTOR =
  "[data-task-actions] :is(button, .dokod-dispatch-tail__stop-wrap)";

const TASK_ROW_TITLE_SELECTOR =
  ".dokod-task-footer__title, .dokod-dispatch-tail__title";

/** The row whose title the mouse is on; staying on it is one hover, even across renders. */
let hoveredTitleRow: HTMLElement | null = null;

/**
 * Whether the pointer is on the row's icon or title text. Measured rather than read from the
 * event target: the full-row click layer covers the icon, and the title box also takes the
 * row's spare width. An overflow menu item has no row title and counts as a whole.
 */
function isOnTaskTitle(row: HTMLElement, x: number, y: number): boolean {
  const title = row.querySelector<HTMLElement>(TASK_ROW_TITLE_SELECTOR);
  if (!title) return true;
  const range = title.ownerDocument.createRange();
  range.selectNodeContents(title);
  const text = range.getBoundingClientRect();
  const box = title.getBoundingClientRect();
  const icon = title.previousElementSibling?.getBoundingClientRect() ?? box;
  return (
    x >= Math.min(icon.left, Math.max(text.left, box.left)) &&
    x <= Math.max(icon.right, Math.min(text.right, box.right)) &&
    y >= Math.min(icon.top, box.top) &&
    y <= Math.max(icon.bottom, box.bottom)
  );
}

/** Task rows open the peek from their icon and title only. */
export function taskRowPeekHandlers(
  peek: PromptThreadPeekController | null,
  threadId: string,
  { prefetch, fallbackAnchorElement, onLocateLatest }: {
    readonly prefetch?: (id: string) => Promise<void>;
    readonly fallbackAnchorElement?: HTMLElement | null;
    /** Set when a later reply reports this task; the card's menu then goes there. */
    readonly onLocateLatest?: () => void;
  } = {},
) {
  let pointerX: number | undefined;
  const trackTitle = (event: ReactPointerEvent<HTMLElement>) => {
    const row = event.currentTarget;
    if (!isOnTaskTitle(row, event.clientX, event.clientY)) {
      hoveredTitleRow = null;
      // Each move restarts the close delay, so an open card outlasts the way to it across the row.
      peek?.onRowPointerLeave(threadId, null);
      return;
    }
    // Moving within the title is still the same hover; it must not reopen a card a click closed.
    if (hoveredTitleRow === row) return;
    hoveredTitleRow = row;
    peek?.onRowPointerEnter(threadId, row, {
      placementMode: "conversation",
      fallbackAnchorElement,
      pointerX: () => pointerX,
      onLocateLatest,
    });
  };
  return {
    onPointerMove(event: ReactPointerEvent<HTMLElement>) {
      pointerX = event.clientX;
      if (event.pointerType !== "mouse" || event.buttons !== 0) return;
      const target = event.target as Element;
      if (!event.currentTarget.contains(target) || target.closest(TASK_ROW_ACTION_SELECTOR)) return;
      trackTitle(event);
    },
    onPointerOver(event: ReactPointerEvent<HTMLElement>) {
      if (event.pointerType !== "mouse" || event.buttons !== 0) return;
      const target = event.target as Element;
      // The overflow menu is portaled, but its events still bubble to the row that owns it.
      if (!event.currentTarget.contains(target)) return;
      pointerX = event.clientX;
      if (target.closest(TASK_ROW_ACTION_SELECTOR)) {
        hoveredTitleRow = null;
        peek?.onDismiss(undefined, { respectHoldOpen: true, preserveSuspended: true });
        return;
      }
      const from = event.relatedTarget as Element | null;
      if (!from || !event.currentTarget.contains(from) || from.closest(TASK_ROW_ACTION_SELECTOR)) {
        if (prefetch && isMouseHoverPointer(event)) {
          getHoverPrefetcher().schedule(`thread:${threadId}`, () => prefetch(threadId));
        }
      }
      trackTitle(event);
    },
    onPointerLeave(event: ReactPointerEvent<HTMLElement>) {
      if (event.pointerType !== "mouse") return;
      // Leaving the portaled menu also reaches this row; it must not cancel the menu item's close.
      if (!event.currentTarget.contains(event.nativeEvent.target as Element)) return;
      hoveredTitleRow = null;
      getHoverPrefetcher().cancel(`thread:${threadId}`);
      peek?.onRowPointerLeave(threadId, event.relatedTarget);
    },
    onPointerCancel() {
      hoveredTitleRow = null;
      peek?.onDismiss(threadId);
    },
  };
}

function TaskHeaderRow({
  threadId,
  className,
  status,
  archived,
  superseded,
  running,
  stopping,
  unreadTone,
  onAcknowledgeUnread,
  onFocusCapture,
  children,
}: {
  threadId: string;
  className: string;
  status?: TaskExecutionStatus;
  archived?: boolean;
  superseded?: boolean;
  running: boolean;
  stopping?: boolean;
  unreadTone?: TaskHeaderUnreadTone;
  onAcknowledgeUnread?: (threadId: string) => void;
  onFocusCapture?: (event: ReactFocusEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [fadingTone, setFadingTone] = useState<TaskHeaderUnreadTone | null>(null);
  const onAcknowledgeUnreadRef = useRef(onAcknowledgeUnread);
  onAcknowledgeUnreadRef.current = onAcknowledgeUnread;

  useEffect(() => {
    if (!unreadTone) return;
    const node = rowRef.current;
    if (!node || typeof IntersectionObserver !== "function") return;
    const root = node.closest<HTMLElement>(".chat-viewport");
    let acknowledged = false;
    let ackTimer: ReturnType<typeof setTimeout> | null = null;
    const triggerAcknowledge = () => {
      if (acknowledged) return;
      acknowledged = true;
      setFadingTone(unreadTone);
      ackTimer = setTimeout(() => {
        ackTimer = null;
        onAcknowledgeUnreadRef.current?.(threadId);
      }, UNREAD_ACKNOWLEDGE_DWELL_MS);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          triggerAcknowledge();
          observer.disconnect();
        }
      },
      { root: root ?? null, threshold: 0.4 },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      if (ackTimer !== null) clearTimeout(ackTimer);
    };
  }, [threadId, unreadTone]);

  useEffect(() => {
    if (!fadingTone) return;
    const timer = setTimeout(() => {
      setFadingTone(null);
    }, UNREAD_FADE_DURATION_MS);
    return () => clearTimeout(timer);
  }, [fadingTone]);

  const activeUnreadTone = fadingTone ?? unreadTone;

  return (
    <div
      ref={rowRef}
      className={className}
      data-status={status}
      data-archived={archived ? "true" : undefined}
      data-superseded={superseded ? "true" : undefined}
      data-running={running ? "true" : undefined}
      data-stopping={stopping ? "true" : undefined}
      data-unread-tone={activeUnreadTone}
      data-unread-fading={fadingTone ? "true" : undefined}
      data-dispatch-thread-id={threadId}
      onFocusCapture={onFocusCapture}
    >
      {children}
    </div>
  );
}

/**
 * Full-width warm-stone top quote bar seated at the top of an async assistant bubble:
 * - User origin prompt: left vertical accent bar + single-line truncated prompt excerpt
 *   + hover/focus "View original" action (always visible on narrow panes) to jump & highlight.
 * - Scheduled / proactive automation push (no user origin prompt): clock icon + automation
 *   title or fallback label, non-interactive.
 * - Omitted entirely when adjacent to the user prompt or when no quote text is available.
 */
const originHeaderVisibilityListeners = new Map<Element, (visible: boolean) => void>();
let sharedOriginHeaderObserver: IntersectionObserver | null = null;

function observeOriginHeaderVisibility(
  node: Element,
  onVisibility: (visible: boolean) => void,
): () => void {
  if (!sharedOriginHeaderObserver && typeof IntersectionObserver === "function") {
    sharedOriginHeaderObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        originHeaderVisibilityListeners.get(entry.target)?.(entry.isIntersecting);
      }
    });
  }
  originHeaderVisibilityListeners.set(node, onVisibility);
  sharedOriginHeaderObserver?.observe(node);
  return () => {
    originHeaderVisibilityListeners.delete(node);
    sharedOriginHeaderObserver?.unobserve(node);
    if (originHeaderVisibilityListeners.size === 0 && sharedOriginHeaderObserver) {
      sharedOriginHeaderObserver.disconnect();
      sharedOriginHeaderObserver = null;
    }
  };
}

export function AssistantOriginHeader({
  origins = [],
  automationOrigin,
  onJump,
}: {
  origins?: readonly AssistantOriginPrompt[];
  automationOrigin?: AssistantOriginAutomation;
  onJump?: (messageId: string) => void;
}) {
  const { t } = useDokodI18n();

  const primaryOrigin = origins.length > 0 ? origins[origins.length - 1] : undefined;
  const history = useContext(TaskReportHistoryContext);
  const anchor = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const reportRunId = primaryOrigin?.taskRunId;
  const taskId = primaryOrigin?.taskId;
  const query = useTaskReportHistoryQuery(history, reportRunId && taskId ? taskId : undefined);
  const queryKey = query ? JSON.stringify(query) : "";
  const hasHistoryReader = Boolean(history);
  const cachedRounds = query && history ? history.reader.peek(query) : undefined;
  useEffect(() => {
    if (!reportRunId || !taskId || !hasHistoryReader || !anchor.current || cachedRounds !== undefined) {
      return;
    }
    let dwellTimer: number | undefined;
    const stopObserving = observeOriginHeaderVisibility(anchor.current, (isIntersecting) => {
      if (dwellTimer !== undefined) {
        window.clearTimeout(dwellTimer);
        dwellTimer = undefined;
      }
      if (isIntersecting) {
        // Wait briefly for scrolling to settle before fetching task prompt history
        // so rapidly scrolling past historical reports never spawns bursts of requests.
        dwellTimer = window.setTimeout(() => {
          dwellTimer = undefined;
          setVisible(true);
        }, 200);
      } else {
        setVisible(false);
      }
    });
    return () => {
      if (dwellTimer !== undefined) window.clearTimeout(dwellTimer);
      stopObserving();
    };
  }, [reportRunId, taskId, hasHistoryReader, queryKey, cachedRounds]);
  const isQuotedAssistantOrigin = primaryOrigin?.sourceRole === "assistant";
  const roundMatchTarget = primaryOrigin
    ? isQuotedAssistantOrigin
      ? {
          excerpt: primaryOrigin.userPromptExcerpt ?? "",
          truncated: Boolean(primaryOrigin.userPromptTruncated),
        }
      : primaryOrigin
    : undefined;
  const rounds = useTaskPromptRounds(history?.reader, query, visible && cachedRounds === undefined);
  const { earlier } = taskPromptWindow(rounds ?? [], reportRunId, roundMatchTarget);
  if (primaryOrigin?.excerpt.trim()) {
    const excerptText = primaryOrigin.excerpt + (primaryOrigin.truncated ? "…" : "");
    const messageId = primaryOrigin.messageId;
    const canJump = Boolean(messageId && onJump);
    const mayHaveEarlier = query && reportRunId !== query.firstRunId && query.runCount !== 1;
    const waitingForHistory = Boolean(query && rounds === undefined);
    return (
      <div
        ref={anchor}
        className="dokod-origin-header"
        data-agent-annotation-exclude="true"
        data-has-origin="true"
        data-answered-message-id={primaryOrigin.answeredMessageId}
        data-interactive={canJump ? "true" : undefined}
        data-runs-expanded={expanded && earlier.length > 0 ? "true" : undefined}
      >
        <div className="dokod-origin-header__row">
          {canJump ? (
            <button
              type="button"
              className="dokod-origin-header__button"
              aria-label={
                isQuotedAssistantOrigin
                  ? t("agent.conversation.minimap.jumpAria", {
                      text: primaryOrigin.excerpt,
                    })
                  : t("agent.conversation.taskTrace.jumpOriginAria", {
                      excerpt: primaryOrigin.excerpt,
                    })
              }
              onClick={() => { if (messageId) onJump?.(messageId); }}
            >
              <span className="dokod-origin-header__bar" aria-hidden="true" />
              <span className="dokod-origin-header__excerpt">{excerptText}</span>
            </button>
          ) : (
            <div className="dokod-origin-header__static">
              <span className="dokod-origin-header__bar" aria-hidden="true" />
              <span className="dokod-origin-header__excerpt">{excerptText}</span>
            </div>
          )}
          {waitingForHistory && mayHaveEarlier ? (
            <span className="dokod-origin-header__history-placeholder" aria-hidden="true">
              <EarlierRoundsToggle count={Math.max(1, (query.runCount ?? 2) - 1)} identityKey={taskId ?? reportRunId} expanded={false} onToggle={() => {}} />
            </span>
          ) : (
            <EarlierRoundsToggle count={earlier.length} identityKey={taskId ?? reportRunId} expanded={expanded} onToggle={() => setExpanded(value => !value)} />
          )}
        </div>
        {expanded && earlier.length > 0 && (
          <EarlierTaskRounds
            rounds={earlier}
            assistantAvatar={history?.assistantAvatar}
          />
        )}
      </div>
    );
  }

  if (automationOrigin) {
    const label =
      automationOrigin.title?.trim() ||
      t("agent.conversation.taskTrace.scheduledPushFallback");
    return (
      <div
        className="dokod-origin-header"
        data-agent-annotation-exclude="true"
        data-origin-kind="automation"
      >
        <div className="dokod-origin-header__row">
          <div className="dokod-origin-header__static dokod-origin-header__static--automation">
            <RecentLinedIcon
              size={13}
              className="dokod-origin-header__clock-icon"
              aria-hidden="true"
            />
            <span className="dokod-origin-header__excerpt">{label}</span>
          </div>
        </div>
      </div>
    );
  }

  return null;
}

/**
 * Full-width single-line task attribution row seated at the bottom of an async
 * assistant bubble, separated from the reply prose by a 1px hairline divider.
 * Clicking opens the right-hand task detail drawer and preserves hover prefetching
 * and floating TaskPeekCard preview.
 */
export function AssistantTaskFooter({
  taskLinks = [],
  origins = [],
  identityKey,
  sourceMessageId,
  sourceRunId,
  sourceReplyId,
  taskStatuses,
  taskEnvironments,
  supersededThreadIds,
  runningThreadIds,
  stoppingThreadIds,
  todoProgressByThreadId,
  unreadTaskTones,
  onAcknowledgeUnreadTask,
  onJumpToLatestTask,
  onOpenTask,
  onPrefetchTask,
  onStopTask,
}: {
  taskLinks?: readonly AssistantTaskLink[];
  origins?: readonly AssistantOriginPrompt[];
  identityKey?: unknown;
  sourceMessageId?: string;
  sourceRunId?: string;
  sourceReplyId?: string;
  taskStatuses?: ReadonlyMap<string, TaskExecutionStatus>;
  taskEnvironments?: Readonly<Record<string, TaskWorkspaceEnvironment>>;
  supersededThreadIds?: ReadonlySet<string>;
  runningThreadIds?: ReadonlySet<string>;
  stoppingThreadIds?: ReadonlySet<string>;
  todoProgressByThreadId?: ReadonlyMap<string, TodoProgress>;
  unreadTaskTones?: Readonly<Record<string, TaskHeaderUnreadTone>>;
  onAcknowledgeUnreadTask?: (threadId: string) => void;
  onJumpToLatestTask?: (threadId: string) => void;
  onOpenTask?: (threadId: string) => void;
  onPrefetchTask?: (threadId: string) => Promise<void>;
  onStopTask?: (threadId: string, control: Element) => void;
}) {
  const { t } = useDokodI18n();
  const threadPeek = usePromptThreadPeek();
  const taskAgents = useContext(DispatchedTaskAgentsContext);
  const needsYou = useNeedsYouTasks();
  const bubbleMatter = useBubbleMatterAttribution();
  const overflowTriggerRef = useRef<HTMLButtonElement | null>(null);
  const footerBaseId = useId();

  if (!taskLinks.length || !onOpenTask) return null;

  const orderedTasks = orderTaskLinksForOrigin(origins, taskLinks);
  const primaryTask = orderedTasks[0]!;
  const overflowTasks = orderedTasks.slice(1);
  const meta = resolveTaskRowMeta(
    primaryTask,
    t,
    taskStatuses,
    runningThreadIds,
  );
  const superseded = Boolean(supersededThreadIds?.has(primaryTask.threadId));
  const rawStatus = superseded ? undefined : meta.status;
  const { isStopping, effectiveStatus, canStop } = resolveStoppableTaskStatus({
    threadId: primaryTask.threadId,
    status: rawStatus,
    stoppingThreadIds,
    onStopTask,
  });
  const effectiveRunning = !superseded && effectiveStatus === "running";
  const showStatus = Boolean(effectiveStatus);
  const archived = effectiveStatus === "closed";
  const locateLatest = (threadId: string) =>
    supersededThreadIds?.has(threadId) && onJumpToLatestTask
      ? () => onJumpToLatestTask(threadId)
      : undefined;
  const unreadTone =
    superseded || archived ? undefined : unreadTaskTones?.[primaryTask.threadId];
  const primaryEnvironment = taskEnvironments?.[primaryTask.threadId];
  const primaryAgentKey = taskAgents?.agentKeys.get(primaryTask.threadId);
  const primaryMatterSlots = bubbleMatter
    ? bubbleMatter.renderTaskMatter(primaryTask.threadId, meta.label, () => threadPeek?.onDismiss(), sourceMessageId ? {
        messageId: sourceMessageId,
        runId: sourceRunId,
        replyId: sourceReplyId,
        taskRunId: primaryTask.reportTaskRunId,
      } : undefined)
    : null;
  const envDescId = primaryEnvironment ? `${footerBaseId}-env` : undefined;
  const agentDescId = primaryAgentKey ? `${footerBaseId}-agent` : undefined;
  const statusDescId = showStatus && effectiveStatus ? `${footerBaseId}-status` : undefined;
  const primaryDescribedBy =
    [envDescId, agentDescId, statusDescId].filter(Boolean).join(" ") || undefined;

  const openPrimaryTask = () => {
    threadPeek?.onDismiss();
    if (unreadTone) onAcknowledgeUnreadTask?.(primaryTask.threadId);
    onOpenTask(primaryTask.threadId);
  };

  const renderTaskOverflow = () => {
    const {
      summary: overflowSummary,
      label: overflowLabel,
      ariaLabel: overflowAriaLabel,
    } = formatTaskOverflowTrigger(overflowTasks, needsYou, t, taskStatuses, runningThreadIds);
    return (
      <DropdownMenu
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            threadPeek?.onDismiss(undefined, {
              preserveSuspended: true,
              respectHoldOpen: true,
            });
          }
        }}
      >
        <DropdownMenuTrigger asChild>
          <button
            ref={overflowTriggerRef}
            type="button"
            className="dokod-task-footer__more tabular-nums"
            data-alert-tone={
              overflowSummary.alertTone !== "none" ? overflowSummary.alertTone : undefined
            }
            aria-label={overflowAriaLabel}
            onPointerDown={(event) => {
              event.stopPropagation();
              threadPeek?.onDismiss();
            }}
            onClick={(event) => {
              event.stopPropagation();
            }}
          >
            {overflowSummary.alertTone === "none" ? (
              <span>+<RollingNumber value={overflowSummary.total} identityKey={identityKey} /></span>
            ) : (
              <span>{overflowLabel}</span>
            )}
            <ChevronDownIcon
              size={11}
              className="dokod-task-footer__more-icon"
              aria-hidden="true"
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          side="top"
          sideOffset={6}
          className="dokod-origin-header__menu w-auto min-w-[220px] max-w-[min(580px,calc(100vw-32px))] gap-0.5 p-1"
          onPointerDownOutside={(event) => {
            const target = event.target instanceof Element ? event.target : null;
            if (target?.closest(OVERFLOW_PEEK_KEEP_OPEN_SELECTOR)) {
              event.preventDefault();
            }
          }}
          onFocusOutside={(event) => {
            const target = event.target instanceof Element ? event.target : null;
            if (target?.closest(OVERFLOW_PEEK_KEEP_OPEN_SELECTOR)) {
              event.preventDefault();
            }
          }}
          onInteractOutside={(event) => {
            const target = event.target instanceof Element ? event.target : null;
            if (target?.closest(OVERFLOW_PEEK_KEEP_OPEN_SELECTOR)) {
              event.preventDefault();
            }
          }}
          onClick={(event) => event.stopPropagation()}
        >
          {overflowTasks.map((link) => {
            const itemMeta = resolveTaskRowMeta(
              link,
              t,
              taskStatuses,
              runningThreadIds,
            );
            const itemTodo = todoProgressByThreadId?.get(link.threadId);
            const itemEnvironment = taskEnvironments?.[link.threadId];
            const itemAgentKey = taskAgents?.agentKeys.get(link.threadId);
            return (
              <div key={link.threadId} className="dokod-origin-header__task-menu-group">
                <DropdownMenuItem
                  className="dokod-origin-header__menu-item dokod-origin-header__task-menu-item"
                  {...taskRowPeekHandlers(threadPeek, link.threadId, {
                    prefetch: onPrefetchTask,
                    fallbackAnchorElement: overflowTriggerRef.current,
                    onLocateLatest: locateLatest(link.threadId),
                  })}
                  onSelect={() => {
                    threadPeek?.onDismiss();
                    onOpenTask(link.threadId);
                  }}
                >
                  <span className="dokod-origin-header__task-menu-main">
                    <TaskLeadingStatusIcon
                      threadId={link.threadId}
                      status={itemMeta.status}
                      tooltipDisabled={Boolean(threadPeek)}
                      fallback={<DispatchKindBadge />}
                    />
                    <span className="dokod-origin-header__menu-excerpt">
                      {itemMeta.label}
                    </span>
                    {itemEnvironment ? (
                      <TaskWorkspaceEnvironmentTag
                        environment={taskRowEnvironment(itemEnvironment)}
                        tooltip={!threadPeek}
                        className="dokod-task-footer__env"
                      />
                    ) : null}
                    {itemAgentKey ? (
                      <TaskAgentTag
                        agentKey={itemAgentKey}
                        model={taskAgents?.models.get(link.threadId)}
                      />
                    ) : null}
                    {hasIncompleteTodoProgress(itemTodo) ? (
                      <TaskTodoCount progress={itemTodo} identityKey={link.threadId} />
                    ) : null}
                  </span>
                </DropdownMenuItem>
              </div>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const hasStoppableLeading =
    showStatus && effectiveStatus === "running" && canStop && Boolean(onStopTask);
  const activeReportRunsAttr = formatTaskReportRunsAttribute(
    orderedTasks,
    supersededThreadIds,
  );

  return (
    <TaskReportFooter
      className="dokod-task-footer"
      data-agent-annotation-exclude="true"
      data-task-report-runs={activeReportRunsAttr}
      data-status={effectiveStatus}
      data-stopping={isStopping ? "true" : undefined}
      data-archived={archived ? "true" : undefined}
      data-superseded={superseded ? "true" : undefined}
    >
      <TaskHeaderRow
        threadId={primaryTask.threadId}
        className="dokod-task-footer__row"
        status={effectiveStatus}
        archived={archived}
        superseded={superseded}
        running={effectiveRunning}
        stopping={isStopping}
        unreadTone={unreadTone}
        onAcknowledgeUnread={onAcknowledgeUnreadTask}
        onFocusCapture={() => {
          if (onPrefetchTask) {
            getHoverPrefetcher().now(`thread:${primaryTask.threadId}`, () => onPrefetchTask(primaryTask.threadId));
          }
        }}
      >
        <div
          className="dokod-task-footer__main"
          {...taskRowPeekHandlers(threadPeek, primaryTask.threadId, {
            prefetch: onPrefetchTask,
            onLocateLatest: locateLatest(primaryTask.threadId),
          })}
        >
          {hasStoppableLeading && onStopTask ? (
            <span className="dokod-dispatch-tail__leading" data-task-actions>
              <TaskStoppableStatusSlot
                threadId={primaryTask.threadId}
                statusId={statusDescId}
                status="running"
                isStopping={isStopping}
                pillClassName="dokod-dispatch-tail__status"
                threadPeek={threadPeek}
                onStopTask={onStopTask}
              />
            </span>
          ) : primaryMatterSlots?.leading ? (
            <TaskLeadingStatusIcon
              threadId={primaryTask.threadId}
              status={showStatus ? effectiveStatus : undefined}
              statusId={statusDescId}
              tooltipDisabled={Boolean(threadPeek)}
              fallback={<DispatchKindBadge />}
            />
          ) : null}
          {primaryMatterSlots?.leading}
          <button
            type="button"
            className="dokod-task-footer__open"
            aria-label={t("agent.conversation.taskTrace.viewExecutionTitle", {
              title: meta.label,
            })}
            aria-describedby={primaryDescribedBy}
            onPointerDown={(event) => {
              if (event.button === 0 && onPrefetchTask) {
                getHoverPrefetcher().now(`thread:${primaryTask.threadId}`, () => onPrefetchTask(primaryTask.threadId));
              }
              threadPeek?.onDismiss(primaryTask.threadId);
            }}
            onClick={openPrimaryTask}
          >
            {hasStoppableLeading || primaryMatterSlots?.leading ? null : (
              <TaskLeadingStatusIcon
                threadId={primaryTask.threadId}
                status={showStatus ? effectiveStatus : undefined}
                statusId={statusDescId}
                tooltipDisabled={Boolean(threadPeek)}
                fallback={<DispatchKindBadge />}
              />
            )}
            <span className="dokod-task-footer__title">{meta.label}</span>
            {primaryEnvironment ? (
              <TaskWorkspaceEnvironmentTag
                id={envDescId}
                environment={taskRowEnvironment(primaryEnvironment)}
                tooltip={!threadPeek}
                className="dokod-task-footer__env"
              />
            ) : null}
            {primaryAgentKey && agentDescId ? (
              <TaskAgentTag
                id={agentDescId}
                agentKey={primaryAgentKey}
                model={taskAgents?.models.get(primaryTask.threadId)}
              />
            ) : null}
          </button>
          {overflowTasks.length > 0 ? (
            <span className="dokod-task-footer__trailing" data-task-actions>
              {renderTaskOverflow()}
            </span>
          ) : null}
        </div>
      </TaskHeaderRow>
    </TaskReportFooter>
  );
}

function hasIncompleteTodoProgress(
  progress: TodoProgress | undefined,
): progress is TodoProgress {
  return (
    progress !== undefined &&
    Number.isFinite(progress.totalSteps) &&
    Number.isFinite(progress.completedSteps) &&
    progress.totalSteps > 0 &&
    progress.completedSteps >= 0 &&
    progress.completedSteps < progress.totalSteps
  );
}

function TaskTodoCount({
  progress,
  identityKey,
}: {
  progress: TodoProgress;
  identityKey?: unknown;
}) {
  const { t } = useDokodI18n();
  if (!hasIncompleteTodoProgress(progress)) return null;
  return (
    <span className="dokod-task-footer__todo-count">
      <RollingText
        identityKey={identityKey}
        text={t("agent.conversation.taskTrace.todoProgress", {
          completed: progress.completedSteps,
          total: progress.totalSteps,
        })}
      />
    </span>
  );
}

export function TaskExecutionStatusPill({
  id,
  threadId,
  status,
  className = "dokod-task-footer__status",
}: {
  id?: string;
  threadId: string;
  status: TaskExecutionStatus;
  className?: string;
}) {
  const { t } = useDokodI18n();
  const needsYou = useNeedsYouTasks();
  const shown = splitWaitingStatus(status, threadId, needsYou);
  switch (shown) {
    case "running":
      return (
        <RunningBars
          id={id}
          role="status"
          aria-label={t("agent.directoryStatus.running")}
          data-status="running"
          className={[className, "dokod-thread-status-eq"].filter(Boolean).join(" ")}
        />
      );
    case "stopping":
      return (
        <StatusBadge
          id={id}
          tone="idle"
          size="sm"
          label={t("agent.directoryStatus.stopping")}
          className={className}
          data-status="stopping"
        />
      );
    case "stopped":
      return (
        <StatusBadge
          id={id}
          tone="idle"
          size="sm"
          label={t("agent.directoryStatus.stopped")}
          className={className}
          data-status="stopped"
        />
      );
    case "waiting":
      return (
        <StatusBadge
          id={id}
          tone="warn"
          size="sm"
          label={t("agent.tasks.trailing.waiting")}
          className={className}
        />
      );
    case "later":
      return (
        <StatusBadge
          id={id}
          tone="idle"
          size="sm"
          label={t("agent.tasks.trailing.later")}
          className={className}
        />
      );
    case "failed":
      return (
        <StatusBadge
          id={id}
          tone="err"
          size="sm"
          label={t("agent.tasks.trailing.failed")}
          className={className}
        />
      );
    case "completed":
      return (
        <StatusBadge
          id={id}
          tone="ok"
          size="sm"
          label={t("agent.directoryStatus.completed")}
          className={className}
          data-status="completed"
        />
      );
    case "closed":
      return (
        <span
          id={id}
          data-status="closed"
          className={[className, "dokod-task-footer__status--closed"]
            .filter(Boolean)
            .join(" ")}
        >
          <CheckAllLinedIcon size={12.5} aria-hidden="true" />
          <span>{t("agent.conversation.taskTrace.wrappedUp")}</span>
        </span>
      );
  }
}

function resolveStoppableTaskStatus({
  threadId,
  status,
  stoppingThreadIds,
  onStopTask,
}: {
  threadId: string;
  status: TaskExecutionStatus | undefined;
  stoppingThreadIds?: ReadonlySet<string>;
  onStopTask?: (threadId: string, control: Element) => void;
}) {
  const isStopping =
    status === "stopping" ||
    (status === "running" && Boolean(stoppingThreadIds?.has(threadId)));
  const effectiveStatus: TaskExecutionStatus | undefined = isStopping
    ? "stopping"
    : status;
  const canStop = effectiveStatus === "running" && Boolean(onStopTask);
  return { isStopping, effectiveStatus, canStop };
}

function TaskStoppableStatusSlot({
  threadId,
  statusId,
  status,
  isStopping,
  pillClassName,
  threadPeek,
  onStopTask,
}: {
  threadId: string;
  statusId?: string;
  status: TaskExecutionStatus;
  isStopping: boolean;
  pillClassName: string;
  threadPeek: PromptThreadPeekController | null;
  onStopTask: (threadId: string, control: Element) => void;
}) {
  const { t } = useDokodI18n();
  const stopLabel = isStopping
    ? t("agent.directoryStatus.stopping")
    : t("common.chat.tool.actions.stopTask");
  return (
    <span className="dokod-dispatch-tail__status-slot">
      <span className="dokod-dispatch-tail__status-resting">
        <TaskExecutionStatusPill
          id={statusId}
          threadId={threadId}
          status={status}
          className={pillClassName}
        />
      </span>
      <QuickTooltip
        label={stopLabel}
        side="top"
        onceKey={false}
        disableHoverableContent
      >
        <span
          className="dokod-dispatch-tail__stop-wrap"
          data-stopping={isStopping ? "true" : undefined}
          onPointerDown={(event) => {
            event.stopPropagation();
            threadPeek?.onDismiss(threadId);
          }}
          onClick={(event) => {
            event.stopPropagation();
          }}
        >
          <button
            type="button"
            className="dokod-dispatch-tail__stop-btn"
            aria-label={stopLabel}
            disabled={isStopping}
            onClick={(event) => {
              event.stopPropagation();
              if (isStopping) return;
              playUiSound("tick", { event });
              threadPeek?.onDismiss(threadId);
              onStopTask(threadId, event.currentTarget);
            }}
          >
            {isStopping ? (
              <Spinner size={12} />
            ) : (
              <StopIcon size={12} aria-hidden />
            )}
          </button>
        </span>
      </QuickTooltip>
    </span>
  );
}

function TaskLeadingStatusIcon({
  threadId,
  status: rawStatus,
  statusId,
  tooltipDisabled,
  hideStoppedStatus = false,
  fallback,
  className,
}: {
  threadId: string;
  status: TaskExecutionStatus | undefined;
  statusId?: string;
  tooltipDisabled?: boolean;
  hideStoppedStatus?: boolean;
  fallback: ReactNode;
  className?: string;
}) {
  const { t } = useDokodI18n();
  const needsYou = useNeedsYouTasks();
  const status = rawStatus && splitWaitingStatus(rawStatus, threadId, needsYou);
  const baseClass = ["dokod-dispatch-tail__leading", className].filter(Boolean).join(" ");
  const statusClass = ["dokod-dispatch-tail__leading", "dokod-dispatch-tail__status", className]
    .filter(Boolean)
    .join(" ");

  if (status === "running") {
    return (
      <span className={baseClass}>
        <TaskExecutionStatusPill
          id={statusId}
          threadId={threadId}
          status="running"
          className="dokod-dispatch-tail__status"
        />
      </span>
    );
  }
  if (status === "stopping") {
    const stoppingLabel = t("agent.directoryStatus.stopping");
    return (
      <QuickTooltip label={stoppingLabel} side="top" disabled={tooltipDisabled}>
        <span
          id={statusId}
          role="status"
          aria-label={stoppingLabel}
          data-status="stopping"
          className={statusClass}
        >
          <Spinner size={12} />
        </span>
      </QuickTooltip>
    );
  }
  if (status === "waiting" || status === "later") {
    const waitingLabel = t(`agent.tasks.trailing.${status}`);
    return (
      <QuickTooltip label={waitingLabel} side="top" disabled={tooltipDisabled}>
        <span
          id={statusId}
          role="status"
          aria-label={waitingLabel}
          data-status={status}
          className={statusClass}
        >
          {status === "waiting" ? (
            <WarningLinedIcon size={13} aria-hidden="true" />
          ) : (
            <RecentLinedIcon size={13} aria-hidden="true" />
          )}
        </span>
      </QuickTooltip>
    );
  }
  if (status === "failed") {
    const failedLabel = t("agent.tasks.trailing.failed");
    return (
      <QuickTooltip label={failedLabel} side="top" disabled={tooltipDisabled}>
        <span
          id={statusId}
          role="status"
          aria-label={failedLabel}
          data-status="failed"
          className={statusClass}
        >
          <FailedLinedIcon size={13} aria-hidden="true" />
        </span>
      </QuickTooltip>
    );
  }
  if (status === "completed") {
    const completedLabel = t("agent.directoryStatus.completed");
    return (
      <QuickTooltip label={completedLabel} side="top" disabled={tooltipDisabled}>
        <span
          id={statusId}
          role="status"
          aria-label={completedLabel}
          data-status="completed"
          className={statusClass}
        >
          <SuccessLinedIcon size={13} aria-hidden="true" />
        </span>
      </QuickTooltip>
    );
  }
  if (status === "closed") {
    const wrappedUpLabel = t("agent.conversation.taskTrace.wrappedUp");
    return (
      <QuickTooltip label={wrappedUpLabel} side="top" disabled={tooltipDisabled}>
        <span
          id={statusId}
          role="status"
          aria-label={wrappedUpLabel}
          data-status="closed"
          className={statusClass}
        >
          <CheckAllLinedIcon size={13} aria-hidden="true" />
        </span>
      </QuickTooltip>
    );
  }
  if (status === "stopped" && !hideStoppedStatus) {
    const stoppedLabel = t("agent.directoryStatus.stopped");
    return (
      <QuickTooltip label={stoppedLabel} side="top" disabled={tooltipDisabled}>
        <span
          id={statusId}
          role="status"
          aria-label={stoppedLabel}
          data-status="stopped"
          className={statusClass}
        >
          <StopIcon size={11} aria-hidden="true" />
        </span>
      </QuickTooltip>
    );
  }
  return <span className={baseClass}>{fallback}</span>;
}

/** Agent and last-run model label by task Thread ID, for the conversation's task rows. */
export const DispatchedTaskAgentsContext = createContext<{
  readonly agentKeys: ReadonlyMap<string, string>;
  readonly models: ReadonlyMap<string, string>;
  readonly modelLabels: ReadonlyMap<string, string>;
} | null>(null);

/** The computer as task rows name it, without the `.local` suffix. */
function taskRowEnvironment(environment: TaskWorkspaceEnvironment): TaskWorkspaceEnvironment {
  return {
    ...environment,
    workspaceName: computerDisplayName(environment.workspaceName?.trim() ?? ""),
  };
}

function TaskAgentTag({ id, agentKey, model }: {
  id?: string;
  agentKey: string;
  model?: string;
}) {
  const labels = useContext(DispatchedTaskAgentsContext)?.modelLabels;
  return (
    <span id={id} className="dokod-dispatch-tail__agent">
      <AgentMonoIcon
        agentKey={agentKey}
        label={resolveAgentArtwork(agentKey, "threadColorful").displayName}
        size={12}
      />
      {model ? (
        <ModelLabel className="dokod-dispatch-tail__model" label={model} display={labels?.get(model)} />
      ) : null}
    </span>
  );
}

function DispatchTailBranchIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="dokod-dispatch-tail__branch-icon"
      aria-hidden="true"
    >
      <path d="M4.5 3.5v6a3 3 0 0 0 3 3h4" />
      <path d="m9.5 10.5 2 2-2 2" />
    </svg>
  );
}

function splitVisibleDispatchTasks(
  tasks: readonly AssistantTaskLink[],
  expanded: boolean,
): {
  readonly visibleTasks: readonly AssistantTaskLink[];
  readonly hiddenTasks: readonly AssistantTaskLink[];
} {
  if (tasks.length < MAX_VISIBLE_DISPATCH_ROWS + MIN_FOLDED_DISPATCH_ROWS) {
    return { visibleTasks: tasks, hiddenTasks: [] };
  }
  const hiddenTasks = tasks.slice(MAX_VISIBLE_DISPATCH_ROWS);
  return {
    visibleTasks: expanded ? tasks : tasks.slice(0, MAX_VISIBLE_DISPATCH_ROWS),
    hiddenTasks,
  };
}

function DispatchListOverflowToggle({
  hiddenTasks,
  expanded,
  identityKey,
  taskStatuses,
  runningThreadIds,
  className,
  onToggle,
}: {
  hiddenTasks: readonly AssistantTaskLink[];
  expanded: boolean;
  identityKey?: unknown;
  taskStatuses?: ReadonlyMap<string, TaskExecutionStatus>;
  runningThreadIds?: ReadonlySet<string>;
  className: string;
  onToggle: () => void;
}) {
  const { t } = useDokodI18n();
  const needsYou = useNeedsYouTasks();
  const threadPeek = usePromptThreadPeek();
  if (hiddenTasks.length === 0) return null;

  const {
    summary: overflowSummary,
    label: overflowLabel,
    ariaLabel: collapsedAriaLabel,
  } = formatTaskOverflowTrigger(hiddenTasks, needsYou, t, taskStatuses, runningThreadIds);
  const overflowAriaLabel = expanded ? t("common.actions.collapse") : collapsedAriaLabel;

  return (
    <div className={className} data-task-actions>
      <button
        type="button"
        className="dokod-task-footer__more tabular-nums"
        data-state={expanded ? "open" : "closed"}
        data-alert-tone={
          !expanded && overflowSummary.alertTone !== "none"
            ? overflowSummary.alertTone
            : undefined
        }
        aria-expanded={expanded}
        aria-label={overflowAriaLabel}
        onPointerDown={(event) => {
          event.stopPropagation();
          threadPeek?.onDismiss();
        }}
        onClick={(event) => {
          event.stopPropagation();
          playUiSound("tick", { event });
          threadPeek?.onDismiss();
          onToggle();
        }}
      >
        {expanded ? (
          <span>{t("common.actions.collapse")}</span>
        ) : overflowSummary.alertTone === "none" ? (
          <span>
            +<RollingNumber value={overflowSummary.total} identityKey={identityKey} />
          </span>
        ) : (
          <span>{overflowLabel}</span>
        )}
        <ChevronDownIcon
          size={11}
          className="dokod-task-footer__more-icon"
          aria-hidden="true"
        />
      </button>
    </div>
  );
}

/** Trailing dispatch attribution footer on an assistant reply linking to task task(s). */
export function AssistantDispatchTail({
  taskLinks = [],
  identityKey,
  sourceMessageId,
  sourceRunId,
  sourceReplyId,
  taskStatuses,
  taskEnvironments,
  runningThreadIds,
  stoppingThreadIds,
  supersededThreadIds,
  onJumpToLatestTask,
  onOpenTask,
  onStopTask,
}: {
  taskLinks?: readonly AssistantTaskLink[];
  identityKey?: unknown;
  sourceMessageId?: string;
  sourceRunId?: string;
  sourceReplyId?: string;
  taskStatuses?: ReadonlyMap<string, TaskExecutionStatus>;
  taskEnvironments?: Readonly<Record<string, TaskWorkspaceEnvironment>>;
  runningThreadIds?: ReadonlySet<string>;
  stoppingThreadIds?: ReadonlySet<string>;
  /** Tasks a later reply reports. */
  supersededThreadIds?: ReadonlySet<string>;
  onJumpToLatestTask?: (threadId: string) => void;
  onOpenTask?: (threadId: string) => void;
  onStopTask?: (threadId: string, control: Element) => void;
}) {
  const { t } = useDokodI18n();
  const threadPeek = usePromptThreadPeek();
  const taskAgents = useContext(DispatchedTaskAgentsContext);
  const bubbleMatter = useBubbleMatterAttribution();
  const dispatchBaseId = useId();
  const [expanded, setExpanded] = useState(false);
  if (!taskLinks.length || !onOpenTask) return null;

  const isSingle = taskLinks.length === 1;
  const { visibleTasks, hiddenTasks } = splitVisibleDispatchTasks(taskLinks, expanded);
  const resolveLinkLabel = (link: AssistantTaskLink) => {
    const rawTitle = link.title.trim();
    const title = rawTitle && rawTitle !== link.threadId ? rawTitle : "";
    const fallbackLabel = t(
      link.dispatchKind === "continued"
        ? "agent.conversation.continuedTask"
        : "agent.conversation.dispatchedLabel",
    );
    return { title, fallbackLabel, label: title || fallbackLabel };
  };
  const matterSlotsByThreadId = new Map<string, ReturnType<NonNullable<typeof bubbleMatter>["renderTaskMatter"]>>();
  if (bubbleMatter) {
    for (const link of visibleTasks) {
      const { label } = resolveLinkLabel(link);
      matterSlotsByThreadId.set(
        link.threadId,
        bubbleMatter.renderTaskMatter(link.threadId, label, () => threadPeek?.onDismiss(), sourceMessageId ? {
          messageId: sourceMessageId,
          runId: sourceRunId,
          replyId: sourceReplyId,
          taskRunId: link.dispatchTaskRunId,
          dispatched: true,
        } : undefined),
      );
    }
  }
  const hasAnyMatter =
    !isSingle && visibleTasks.some((link) => Boolean(matterSlotsByThreadId.get(link.threadId)?.leading));
  const hasAnyEnv =
    !isSingle && visibleTasks.some((link) => Boolean(taskEnvironments?.[link.threadId]));
  const hasAnyAgent =
    !isSingle && visibleTasks.some((link) => Boolean(taskAgents?.agentKeys.get(link.threadId)));
  const allContinued = taskLinks.every((link) => link.dispatchKind === "continued");
  const dispatchKind = allContinued ? "continued" : "dispatched";
  const prefixLabel = t(
    allContinued
      ? "agent.conversation.continuedTask"
      : "agent.conversation.dispatchedToTask",
  );
  const singleLink = isSingle ? taskLinks[0] : undefined;
  const singleRawTitle = singleLink?.title.trim() ?? "";
  const singleTitle =
    singleRawTitle && singleRawTitle !== singleLink?.threadId
      ? singleRawTitle
      : "";
  const showHeader = !isSingle || Boolean(singleTitle);
  const peekHandlers = (threadId: string) =>
    taskRowPeekHandlers(threadPeek, threadId, {
      onLocateLatest:
        supersededThreadIds?.has(threadId) && onJumpToLatestTask
          ? () => onJumpToLatestTask(threadId)
          : undefined,
    });

  const renderTaskButton = (link: AssistantTaskLink, index: number) => {
    const { title, fallbackLabel, label } = resolveLinkLabel(link);
    const ariaLabel = title
      ? t("agent.conversation.taskTrace.viewExecutionTitle", { title })
      : fallbackLabel;
    const status: TaskExecutionStatus | undefined =
      taskStatuses?.get(link.threadId) ??
      (runningThreadIds?.has(link.threadId) ? "running" : undefined);
    const { isStopping, effectiveStatus, canStop } = resolveStoppableTaskStatus({
      threadId: link.threadId,
      status,
      stoppingThreadIds,
      onStopTask,
    });
    const showStatus =
      effectiveStatus === "running" ||
      effectiveStatus === "stopping" ||
      effectiveStatus === "waiting" ||
      effectiveStatus === "failed" ||
      effectiveStatus === "completed" ||
      effectiveStatus === "closed";
    const hasStoppableLeading =
      effectiveStatus === "running" && canStop && Boolean(onStopTask);
    const linkEnvironment = taskEnvironments?.[link.threadId];
    const agentKey = taskAgents?.agentKeys.get(link.threadId);
    const linkMatterSlots = matterSlotsByThreadId.get(link.threadId) ?? null;
    const envDescId = linkEnvironment ? `${dispatchBaseId}-${index}-env` : undefined;
    const agentDescId = agentKey ? `${dispatchBaseId}-${index}-agent` : undefined;
    const statusDescId = showStatus ? `${dispatchBaseId}-${index}-status` : undefined;
    const describedBy =
      [envDescId, agentDescId, statusDescId].filter(Boolean).join(" ") || undefined;
    const openTask = (event: ReactMouseEvent<HTMLElement>) => {
      event.stopPropagation();
      playUiSound("tick", { event });
      threadPeek?.onDismiss();
      onOpenTask(link.threadId);
    };
    const leadingMatter = linkMatterSlots?.leading ?? null;
    return (
      <div
        key={link.threadId}
        className="dokod-dispatch-tail__link"
        data-dispatch-thread-id={link.threadId}
        data-status={showStatus ? effectiveStatus : undefined}
        data-stopping={isStopping ? "true" : undefined}
        {...(!isSingle && peekHandlers(link.threadId))}
      >
        {hasStoppableLeading && onStopTask ? (
          <span className="dokod-dispatch-tail__leading" data-task-actions>
            <TaskStoppableStatusSlot
              threadId={link.threadId}
              statusId={statusDescId}
              status="running"
              isStopping={isStopping}
              pillClassName="dokod-dispatch-tail__status"
              threadPeek={threadPeek}
              onStopTask={onStopTask}
            />
          </span>
        ) : leadingMatter ? (
          <TaskLeadingStatusIcon
            threadId={link.threadId}
            status={showStatus ? effectiveStatus : undefined}
            statusId={statusDescId}
            tooltipDisabled={Boolean(threadPeek)}
            hideStoppedStatus
            fallback={title ? <DispatchKindBadge /> : <DispatchTailBranchIcon />}
          />
        ) : null}
        {leadingMatter}
        <OverflowTooltip
          label={threadPeek ? undefined : title || undefined}
          targetSelector=".dokod-dispatch-tail__title"
          alwaysShow={Boolean(!threadPeek && title && title !== label)}
        >
          <button
            type="button"
            className="dokod-dispatch-tail__open"
            aria-label={ariaLabel}
            aria-describedby={describedBy}
            onPointerDown={() => {
              threadPeek?.onDismiss(link.threadId);
            }}
            onClick={openTask}
          >
            {hasStoppableLeading || leadingMatter ? null : (
              <TaskLeadingStatusIcon
                threadId={link.threadId}
                status={showStatus ? effectiveStatus : undefined}
                statusId={statusDescId}
                tooltipDisabled={Boolean(threadPeek)}
                hideStoppedStatus
                fallback={title ? <DispatchKindBadge /> : <DispatchTailBranchIcon />}
              />
            )}
            <span className="dokod-dispatch-tail__title">{label}</span>
            {linkEnvironment ? (
              <TaskWorkspaceEnvironmentTag
                id={envDescId}
                environment={taskRowEnvironment(linkEnvironment)}
                tooltip={!threadPeek}
                className="dokod-task-footer__env"
              />
            ) : null}
            {agentKey && agentDescId ? (
              <TaskAgentTag
                id={agentDescId}
                agentKey={agentKey}
                model={taskAgents?.models.get(link.threadId)}
              />
            ) : null}
          </button>
        </OverflowTooltip>
      </div>
    );
  };

  return (
    <div
      className="dokod-dispatch-tail"
      data-layout={isSingle ? "single" : "list"}
      data-dispatch-kind={dispatchKind}
      data-agent-annotation-exclude="true"
      // A single task's card lines up with the whole bar.
      {...(isSingle && peekHandlers(taskLinks[0]!.threadId))}
    >
      {showHeader ? (
        <div className="dokod-dispatch-tail__header">
          <DispatchTailBranchIcon />
          <span className="dokod-dispatch-tail__prefix">
            {prefixLabel}
          </span>
          {!isSingle ? (
            <span className="dokod-dispatch-tail__count">
              <RollingNumber value={taskLinks.length} identityKey={identityKey} />
            </span>
          ) : null}
        </div>
      ) : null}
      {isSingle ? (
        renderTaskButton(taskLinks[0]!, 0)
      ) : (
        <div
          className="dokod-dispatch-tail__list"
          data-has-matter={hasAnyMatter ? "true" : undefined}
          data-has-env={hasAnyEnv ? "true" : undefined}
          data-has-agent={hasAnyAgent ? "true" : undefined}
        >
          {visibleTasks.map((link, index) => renderTaskButton(link, index))}
          {hiddenTasks.length > 0 ? (
            <DispatchListOverflowToggle
              hiddenTasks={hiddenTasks}
              expanded={expanded}
              identityKey={identityKey}
              taskStatuses={taskStatuses}
              runningThreadIds={runningThreadIds}
              className="dokod-dispatch-tail__overflow-row"
              onToggle={() => setExpanded((value) => !value)}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

type AssistantTaskFooterProps = ComponentProps<typeof AssistantTaskFooter>;

/**
 * Every Task row under one reply: newly dispatched Tasks, then reported Tasks.
 */
export function AssistantReplyTasks({
  taskLinks,
  reportedLinks,
  taskStatuses,
  runningThreadIds,
  reportedStatuses,
  reportedRunningThreadIds,
  ...shared
}: Omit<AssistantTaskFooterProps, "taskLinks"> & {
  taskLinks: readonly AssistantTaskLink[];
  /** The report links still visible under this reply. */
  reportedLinks: readonly AssistantTaskLink[];
  /** Status as of this reply, for the Tasks it reports. */
  reportedStatuses?: ReadonlyMap<string, TaskExecutionStatus>;
  reportedRunningThreadIds?: ReadonlySet<string>;
}) {
  const dispatched = taskLinks.filter((link) => link.dispatched);
  return (
    <>
      <AssistantDispatchTail
        identityKey={shared.identityKey}
        sourceMessageId={shared.sourceMessageId}
        sourceRunId={shared.sourceRunId}
        sourceReplyId={shared.sourceReplyId}
        taskLinks={dispatched}
        taskStatuses={taskStatuses}
        taskEnvironments={shared.taskEnvironments}
        runningThreadIds={runningThreadIds}
        stoppingThreadIds={shared.stoppingThreadIds}
        supersededThreadIds={shared.supersededThreadIds}
        onJumpToLatestTask={shared.onJumpToLatestTask}
        onOpenTask={shared.onOpenTask}
        onStopTask={shared.onStopTask}
      />
      <AssistantTaskFooter
        {...shared}
        taskLinks={reportedLinks}
        taskStatuses={reportedStatuses}
        runningThreadIds={reportedRunningThreadIds}
      />
    </>
  );
}
