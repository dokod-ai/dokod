import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import type { TaskPullRequest } from "@dokod/sdk";
import type { Thread } from "../../agent/contract";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { Spinner } from "@dokod/ui-system/components/spinner";
import {
  ArchiveRestoreLinedIcon,
  AskLinedIcon,
  CheckAllLinedIcon,
  CloseIcon,
  LocateCrosshairLinedIcon,
  PinIcon,
  RecentLinedIcon,
  SendToChatLinedIcon,
  ShieldLinedIcon,
  StopIcon,
  SuccessLinedIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { useActionPreview } from "../../../shared/actionPreview";
import { previewInComposer } from "../../../shared/chat/composerPreview";
import { TaskWorkspaceEnvironmentIcon } from "../../../shared/TaskWorkspaceEnvironment";
import { shouldSkipBackgroundPreload } from "../../../shared/fileContentPreloadCache";
import { getHoverPrefetcher, isMouseHoverPointer } from "../../../shared/hoverPrefetch";
import { isSplitTransitionActive } from "../../../shared/splitTransition";
import type { TaskWorkspaceEnvironment } from "../../../shared/taskWorkspaceLocation";
import { IAssistantService } from "../contract";
import type { HomeTaskPeekData, HomeTaskStatus } from "../domain/homeTaskPeek";
import { resolveHomeTaskRowState } from "../domain/homeTaskRowState";
import type { NeedsYouItem } from "../domain/needsYouItems";
import type { ArchivePress } from "./ArchivedRows";
import { TaskPullRequestBadge } from "./TaskPullRequests";
import {
  HomeTaskElapsedTime,
  useTaskPeekSummary,
} from "./TaskPeekCard";
import {
  observeTaskPromptVisibility,
  recordTaskListPointerY,
} from "./homeTaskRailShared";

export function TaskCardsList({
  children,
  heightFlow = false,
}: {
  children: ReactNode;
  heightFlow?: boolean;
}) {
  return (
    <div
      className={
        heightFlow
          ? "dokod-home-tasks__group-cards dokod-home-tasks__group-cards--height-flow"
          : "dokod-home-tasks__group-cards"
      }
    >
      {children}
    </div>
  );
}

export const HomeTaskCard = memo(function HomeTaskCard({
  threadId,
  prefetchPrompt,
  canPrefetchRef,
  title,
  status,
  stopping,
  timeLabel,
  runningStartedAtMs,
  canArchive = false,
  canMarkDone = false,
  peek,
  justCompleted,
  unreadDone,
  peekRead,
  pinned,
  pullRequests,
  archived,
  readOnlyReason,
  hasActiveRun,
  isMenuOpen,
  exitingGhost = false,
  workspaceLabel,
  workspaceEnvironment,
  onRegisterCardElement,
  onUnregisterCardElement,
  onPeekRequestOpen,
  onPeekRequestClose,
  onPeekCancelOpen,
  onPeekClose,
  onPeekDismiss,
  onLeftControlFocus,
  onPullRequestOpen,
  onOpenContextMenu,
  onCloseContextMenu,
  onSelectThread,
  locating,
  onLocateInConversation,
  onPrefetchThread,
  onHandoffTask,
  handoffMention,
  onToggleArchive,
  onMarkDone,
  onStopTask,
  needsYouKind,
  detail,
  restingTimeLabel,
  highlighted = false,
  dismissing = false,
  onDismiss,
}: {
  threadId: string;
  prefetchPrompt: boolean;
  canPrefetchRef: { readonly current: boolean };
  title: string;
  status: HomeTaskStatus;
  stopping: boolean;
  timeLabel: string;
  runningStartedAtMs?: number;
  canArchive?: boolean;
  /** The Task waits for an ordinary reply, which the owner can set aside as done. */
  canMarkDone?: boolean;
  peek: HomeTaskPeekData;
  justCompleted?: boolean;
  unreadDone?: boolean;
  peekRead?: boolean;
  pinned: boolean;
  pullRequests?: readonly TaskPullRequest[];
  archived: boolean;
  readOnlyReason?: Thread["readOnlyReason"];
  hasActiveRun?: boolean;
  isMenuOpen: boolean;
  exitingGhost?: boolean;
  workspaceLabel: string;
  workspaceEnvironment?: TaskWorkspaceEnvironment;
  onRegisterCardElement(threadId: string, node: HTMLElement): void;
  onUnregisterCardElement(threadId: string, node: HTMLElement): void;
  onPeekRequestOpen(
    threadId: string,
    pointer?: { readonly x: number; readonly y: number },
    ownerId?: string,
  ): void;
  onPeekRequestClose(
    threadId: string,
    context?: {
      readonly fromRow?: boolean;
      readonly clientX?: number;
      readonly clientY?: number;
      readonly relatedTarget?: EventTarget | null;
    },
  ): void;
  onPeekCancelOpen(threadId: string, ownerId?: string): void;
  onPeekClose(threadId: string): void;
  onPeekDismiss(): void;
  onLeftControlFocus(threadId: string, ownerId: string): void;
  onPullRequestOpen(threadId: string, openedInDrawer: boolean): void;
  onOpenContextMenu?(threadId: string, point: { readonly x: number; readonly y: number }): void;
  onCloseContextMenu(threadId: string): void;
  onSelectThread(threadId: string): void;
  locating: boolean;
  onLocateInConversation?(threadId: string): void;
  onPrefetchThread?(threadId: string): Promise<void>;
  onHandoffTask(threadId: string, title: string): void;
  /** What handing it over adds to the assistant's draft; empty when it adds nothing. */
  handoffMention(threadId: string, title: string): string;
  onToggleArchive(threadId: string, currentlyArchived: boolean, press?: ArchivePress): void;
  onMarkDone?(threadId: string): void;
  onStopTask(threadId: string, control: Element): void;
  needsYouKind?: NeedsYouItem["kind"];
  /** Grey second line: the Task a question comes from, or what a stopped Task waits for. */
  detail?: string;
  restingTimeLabel?: string;
  highlighted?: boolean;
  dismissing?: boolean;
  onDismiss?(threadId: string): void;
}) {
  const { t } = useDokodI18n();
  const cardInstanceId = useId();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const { taskOriginalPrompts } = useService(IAssistantService);
  const query = peek.promptQuery;
  useEffect(() => {
    const row = cardRef.current;
    if (!row || !prefetchPrompt || !query || shouldSkipBackgroundPreload()) return;
    if (taskOriginalPrompts.peek(query) !== undefined) return;
    let timer: number | undefined;
    let cancelRead: (() => void) | undefined;
    let visible = false;
    const cancel = () => {
      window.clearTimeout(timer);
      cancelRead?.();
      cancelRead = undefined;
    };
    const schedule = () => {
      cancel();
      if (visible && !document.hidden && canPrefetchRef.current) {
        const run = () => {
          if (!visible || document.hidden || !canPrefetchRef.current) return;
          if (isSplitTransitionActive()) {
            timer = window.setTimeout(run, 180);
            return;
          }
          cancelRead = taskOriginalPrompts.prefetch(query);
        };
        timer = window.setTimeout(run, isSplitTransitionActive() ? 360 : 320);
      }
    };
    const stopObserving = observeTaskPromptVisibility(
      row,
      (isIntersecting) => {
        visible = isIntersecting;
        schedule();
      },
      schedule,
    );
    return () => {
      stopObserving();
      cancel();
    };
  }, [query, prefetchPrompt, taskOriginalPrompts]);
  useEffect(
    () => () => {
      onPeekCancelOpen(threadId, cardInstanceId);
      onCloseContextMenu(threadId);
    },
    [cardInstanceId, onCloseContextMenu, onPeekCancelOpen, threadId],
  );

  useLayoutEffect(() => {
    if (exitingGhost) {
      onPeekCancelOpen(threadId, cardInstanceId);
      onCloseContextMenu(threadId);
      onPeekClose(threadId);
      return;
    }
    const node = cardRef.current;
    if (!node) return;
    onRegisterCardElement(threadId, node);
    return () => {
      onUnregisterCardElement(threadId, node);
    };
  }, [
    cardInstanceId,
    exitingGhost,
    onCloseContextMenu,
    onPeekCancelOpen,
    onPeekClose,
    onRegisterCardElement,
    onUnregisterCardElement,
    threadId,
  ]);

  const isGuestReadOnly = readOnlyReason === "guest_conversation";
  const canLocate = Boolean(onLocateInConversation) && !isGuestReadOnly;
  const isStopping = status === "stopping" || stopping;
  const canStop =
    status === "running" ||
    status === "stopping" ||
    (status === "waiting" && Boolean(hasActiveRun));
  const canHandoff = Boolean(threadId) && !isGuestReadOnly;
  const handoffPreview = useActionPreview(
    canHandoff && !exitingGhost
      ? (trigger) => {
          const text = handoffMention(threadId, title);
          return text ? previewInComposer({ kind: "mention", text }, trigger) : undefined;
        }
      : null,
  );
  // "Stopping…" stays in place on hover: the row's actions would cover it.
  const showsStopping = status === "stopping" || (status === "running" && isStopping);
  const trailActionCount = showsStopping
    ? 0
    : (canHandoff ? 1 : 0) + (canStop || canMarkDone || canArchive || onDismiss ? 1 : 0);
  const hasTrailAction = !showsStopping && (canHandoff || canStop || canMarkDone || canArchive);
  const showPinnedIndicator = pinned && !archived;
  const handoffLabel = t("assistant.inbox.handoffAction");
  const stopLabel = isStopping
    ? t("assistant.tasksRail.status.stopping")
    : t("agent.conversation.taskTrace.stopTask");
  const markDoneLabel = t("assistant.tasksRail.actions.markDone");
  const archiveLabel = archived
    ? t("assistant.tasksRail.actions.unarchive")
    : t("assistant.tasksRail.actions.archive");
  const hasPullRequests = Boolean(pullRequests?.length);
  const resolvedWorkspaceEnvironment = workspaceEnvironment
    ? workspaceEnvironment.workspaceName || !workspaceLabel
      ? workspaceEnvironment
      : { ...workspaceEnvironment, workspaceName: workspaceLabel }
    : undefined;
  const {
    isUnreadDone,
    leadingStatus,
    leadingRestingIcon,
    showTrailSlot,
    isTrailOverlay: isActionOnlyTrail,
    isTrailSlotOverlay,
    showTrail,
  } = resolveHomeTaskRowState({
    status,
    unreadDone: Boolean(unreadDone),
    peekRead: Boolean(peekRead),
    workspaceLocation: resolvedWorkspaceEnvironment?.location ?? null,
    showPinnedIndicator,
    hasPullRequests,
    hasRunningElapsed: runningStartedAtMs !== undefined,
    hasTimeLabel: Boolean(timeLabel),
    hasTrailAction,
  });
  const isTrailOverlay = isActionOnlyTrail && !restingTimeLabel;

  const handleLeftControlFocus = useCallback(() => {
    if (exitingGhost) return;
    onLeftControlFocus(threadId, cardInstanceId);
  }, [cardInstanceId, exitingGhost, onLeftControlFocus, threadId]);

  const peekSummary = useTaskPeekSummary(peek, title, resolvedWorkspaceEnvironment?.location);
  const handleRowPointerEnter = useCallback(
    (clientX: number, clientY: number) => {
      if (exitingGhost) return;
      onPeekRequestOpen(threadId, { x: clientX, y: clientY }, cardInstanceId);
    },
    [cardInstanceId, exitingGhost, onPeekRequestOpen, threadId],
  );

  const handleRowPointerLeave = useCallback(
    (clientX: number, clientY: number, relatedTarget: EventTarget | null) => {
      if (exitingGhost) return;
      onPeekRequestClose(threadId, { fromRow: true, clientX, clientY, relatedTarget });
    },
    [exitingGhost, onPeekRequestClose, threadId],
  );

  const handleLocateClick = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation();
      if (!canLocate || !onLocateInConversation || locating) return;
      playUiSound("tick");
      onPeekDismiss();
      onLocateInConversation(threadId);
    },
    [canLocate, locating, onLocateInConversation, onPeekDismiss, threadId],
  );

  const locateTooltipLabel = locating
    ? t("assistant.tasksRail.actions.locating")
    : canLocate
      ? t("assistant.tasksRail.actions.locateInChat")
      : t("assistant.tasksRail.actions.locateUnavailable");

  const leadingIconNode =
    needsYouKind ? (
      <span
        className="dokod-home-task-card__leading-icon is-waiting"
        role="img"
        aria-label={t("assistant.tasksRail.status.waiting")}
      >
        {needsYouKind === "question" ? (
          <AskLinedIcon aria-hidden size={15} />
        ) : (
          <ShieldLinedIcon aria-hidden size={15} />
        )}
      </span>
    ) : leadingRestingIcon === "waiting" ? (
      <span
        className="dokod-home-task-card__leading-icon is-later"
        role="img"
        aria-label={t("assistant.tasksRail.status.later")}
      >
        <RecentLinedIcon aria-hidden size={15} />
      </span>
    ) : leadingRestingIcon === "failed" ? (
      <span
        className="dokod-home-task-card__leading-icon is-failed"
        role="img"
        aria-label={peekSummary || t("assistant.tasksRail.status.failed")}
      >
        <WarningLinedIcon aria-hidden size={15} />
      </span>
    ) : leadingRestingIcon === "unread-done" ? (
      <span
        className="dokod-home-task-card__leading-icon is-unread-done"
        role="img"
        aria-label={t("assistant.tasksRail.tabBadge.unreadDone", { count: 1 })}
      >
        <span className="dokod-home-task-card__unread-dot" aria-hidden="true" />
      </span>
    ) : (
      <TaskWorkspaceEnvironmentIcon
        className={`dokod-home-task-card__leading-icon is-${leadingRestingIcon}`}
        environment={resolvedWorkspaceEnvironment}
      />
    );

  const locateButton = (
    <BareIconButton
      size="sm"
      sound={false}
      disabled={!canLocate}
      aria-busy={locating}
      aria-disabled={locating || !canLocate}
      aria-label={locateTooltipLabel}
      className="dokod-home-task-card__action-btn dokod-home-task-card__locate-btn"
      title=""
      onFocus={handleLeftControlFocus}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
      onClick={handleLocateClick}
      onKeyDown={(event) => {
        if (event.key !== "Escape") event.stopPropagation();
      }}
    >
      {locating ? <Spinner size={14} /> : <LocateCrosshairLinedIcon aria-hidden size={16} />}
    </BareIconButton>
  );

  const trailSlotNode = showTrailSlot ? (
    <div className="dokod-home-task-card__trail-slot">
      {showsStopping ? (
        <span className="dokod-home-task-stopping" role="status">
          {t("assistant.tasksRail.status.stopping")}
        </span>
      ) : status === "running" && runningStartedAtMs !== undefined ? (
        <HomeTaskElapsedTime
          startedAtMs={runningStartedAtMs}
          className="dokod-home-task-time"
        />
      ) : status === "running" && timeLabel ? (
        <span className="dokod-home-task-time">{timeLabel}</span>
      ) : restingTimeLabel ? (
        <span className="dokod-home-task-time">{restingTimeLabel}</span>
      ) : null}
      {hasTrailAction ? (
        <div className="dokod-home-task-card__actions" onClick={(event) => event.stopPropagation()}>
          {canHandoff ? (
            <BareIconButton
              size="sm"
              aria-label={handoffLabel}
              className="dokod-home-task-card__action-btn dokod-home-task-card__handoff-btn"
              data-handoff-action="true"
              {...handoffPreview}
              data-task-row-tooltip={exitingGhost ? undefined : handoffLabel}
              data-task-row-tooltip-align="center"
              title=""
              onPointerDown={(event) => {
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.stopPropagation();
                onPeekDismiss();
                onHandoffTask(threadId, title);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape") event.stopPropagation();
              }}
            >
              <SendToChatLinedIcon aria-hidden size={14} />
            </BareIconButton>
          ) : null}
          {canStop ? (
            <span
              className="dokod-home-task-card__stop-wrap"
              data-stopping={isStopping ? "true" : undefined}
              data-task-row-tooltip={exitingGhost ? undefined : stopLabel}
              data-task-row-tooltip-align="center"
              onClick={(event) => {
                if (isStopping) event.stopPropagation();
              }}
            >
              <BareIconButton
                size="sm"
                disabled={isStopping}
                aria-label={stopLabel}
                className="dokod-home-task-card__action-btn dokod-home-task-card__stop-btn"
                title=""
                onClick={(event) => {
                  event.stopPropagation();
                  if (isStopping) return;
                  onPeekDismiss();
                  onStopTask(threadId, event.currentTarget);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") event.stopPropagation();
                }}
              >
                {isStopping ? <Spinner size={13} /> : <StopIcon size={14} />}
              </BareIconButton>
            </span>
          ) : canMarkDone ? (
            <BareIconButton
              size="sm"
              aria-label={markDoneLabel}
              className="dokod-home-task-card__action-btn dokod-home-task-card__done-btn"
              data-task-row-tooltip={exitingGhost ? undefined : markDoneLabel}
              data-task-row-tooltip-align="center"
              title=""
              onClick={(event) => {
                event.stopPropagation();
                onPeekDismiss();
                onMarkDone?.(threadId);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") event.stopPropagation();
              }}
            >
              <SuccessLinedIcon aria-hidden size={15} />
            </BareIconButton>
          ) : canArchive ? (
            <BareIconButton
              size="sm"
              aria-label={archiveLabel}
              className="dokod-home-task-card__action-btn dokod-home-task-card__archive-btn"
              data-archive-action={archived ? undefined : "true"}
              data-task-row-tooltip={exitingGhost ? undefined : archiveLabel}
              data-task-row-tooltip-align="center"
              title=""
              onClick={(event) => {
                event.stopPropagation();
                onPeekDismiss();
                // A keyboard press keeps the notice at the top, clear of the row that takes the focus.
                onToggleArchive(threadId, archived, event.detail > 0 ? { button: event.currentTarget, title } : undefined);
              }}
              onKeyDown={(event) => {
                // The card opens on these; the rest, undo above all, belongs to the list.
                if (event.key === "Enter" || event.key === " ") event.stopPropagation();
              }}
            >
              {archived ? (
                <ArchiveRestoreLinedIcon aria-hidden size={15} />
              ) : (
                <CheckAllLinedIcon aria-hidden size={15} />
              )}
            </BareIconButton>
          ) : onDismiss ? (
            <BareIconButton
              size="sm"
              disabled={dismissing}
              aria-label={t("assistant.needsYou.dismissAria")}
              className="dokod-home-task-card__action-btn"
              data-task-row-tooltip={t("assistant.needsYou.dismissAria")}
              data-task-row-tooltip-align="center"
              title=""
              onClick={(event) => {
                event.stopPropagation();
                onPeekDismiss();
                onDismiss(threadId);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape") event.stopPropagation();
              }}
            >
              <CloseIcon aria-hidden size={13} />
            </BareIconButton>
          ) : null}
        </div>
      ) : null}
    </div>
  ) : null;

  const cardBody = (
    <div
      ref={cardRef}
      role="button"
      tabIndex={exitingGhost ? -1 : 0}
      data-home-task-id={exitingGhost ? undefined : threadId}
      data-just-completed={justCompleted ? "true" : undefined}
      data-unread-done={isUnreadDone ? "true" : undefined}
      data-read-done={status === "done" && !isUnreadDone && !justCompleted ? "true" : undefined}
      data-leading-status={needsYouKind ? "waiting" : leadingStatus === "waiting" ? "later" : (leadingStatus ?? undefined)}
      data-leading-icon={needsYouKind ? "waiting" : leadingRestingIcon}
      data-needs-you={needsYouKind ? "true" : undefined}
      data-detail={detail ? "true" : undefined}
      data-can-locate={canLocate ? "true" : undefined}
      data-locating={locating ? "true" : undefined}
      data-locate-highlight={highlighted ? "true" : undefined}
      data-menu-open={!exitingGhost && isMenuOpen ? "true" : undefined}
      data-has-trail-action={hasTrailAction ? "true" : undefined}
      // Sizes the title fade under the actions, which beside a PR badge cover nothing.
      data-trail-action-count={trailActionCount > 0 && !hasPullRequests ? String(trailActionCount) : undefined}
      data-trail-overlay={isTrailOverlay ? "true" : undefined}
      data-trail-slot-overlay={isTrailSlotOverlay ? "true" : undefined}
      data-stopping={canStop && isStopping ? "true" : undefined}
      className={`dokod-inbox-card dokod-home-task-card${status === "running" ? " is-running" : ""}${status === "stopping" ? " is-stopping" : ""}`}
      onPointerEnter={
        exitingGhost
          ? undefined
          : (event) => {
              if (!isMouseHoverPointer(event)) return;
              recordTaskListPointerY(event.clientY);
              if (
                event.target instanceof Element &&
                event.target.closest(".dokod-home-task-card__locate-wrap")
              ) {
                return;
              }
              if (onPrefetchThread) {
                getHoverPrefetcher().schedule(`thread:${threadId}`, () => onPrefetchThread(threadId));
              }
              handleRowPointerEnter(event.clientX, event.clientY);
            }
      }
      onPointerLeave={
        exitingGhost
          ? undefined
          : (event) => {
              if (event.pointerType !== "mouse") return;
              getHoverPrefetcher().cancel(`thread:${threadId}`);
              handleRowPointerLeave(event.clientX, event.clientY, event.relatedTarget);
            }
      }
      onPointerCancel={
        exitingGhost
          ? undefined
          : () => {
              getHoverPrefetcher().cancel(`thread:${threadId}`);
              onPeekCancelOpen(threadId, cardInstanceId);
            }
      }
      onPointerDownCapture={
        exitingGhost ? undefined : () => onPeekCancelOpen(threadId, cardInstanceId)
      }
      onContextMenu={
        exitingGhost || !onOpenContextMenu
          ? undefined
          : (event) => {
              event.preventDefault();
              event.stopPropagation();
              onPeekCancelOpen(threadId, cardInstanceId);
              onOpenContextMenu(threadId, { x: event.clientX, y: event.clientY });
            }
      }
      onDragStartCapture={
        exitingGhost ? undefined : () => onPeekCancelOpen(threadId, cardInstanceId)
      }
      onFocus={
        exitingGhost
          ? undefined
          : () => {
              if (onPrefetchThread) {
                getHoverPrefetcher().now(`thread:${threadId}`, () => onPrefetchThread(threadId));
              }
            }
      }
      onPointerDown={
        exitingGhost
          ? undefined
          : () => {
              if (onPrefetchThread) {
                getHoverPrefetcher().now(`thread:${threadId}`, () => onPrefetchThread(threadId));
              }
            }
      }
      onClick={
        exitingGhost
          ? undefined
          : () => {
              onPeekDismiss();
              onSelectThread(threadId);
            }
      }
      onKeyDown={
        exitingGhost
          ? undefined
          : (event) => {
              if (event.target !== event.currentTarget || isImeKeyboardEvent(event)) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onPeekDismiss();
                onSelectThread(threadId);
              }
            }
      }
    >
      <div className="dokod-home-task-card__row">
        <span
          className="dokod-home-task-card__locate-wrap"
          data-task-row-tooltip={exitingGhost ? undefined : locateTooltipLabel}
          data-task-row-tooltip-align="start"
          data-task-row-tooltip-kind="locate"
          onPointerEnter={
            exitingGhost
              ? undefined
              : (event) => {
                  if (event.pointerType !== "mouse") return;
                  onPeekCancelOpen(threadId, cardInstanceId);
                }
          }
          onPointerLeave={
            exitingGhost
              ? undefined
              : (event) => {
                  if (event.pointerType !== "mouse") return;
                  if (event.buttons !== 0) return;
                  if (
                    event.relatedTarget instanceof Node &&
                    cardRef.current?.contains(event.relatedTarget)
                  ) {
                    recordTaskListPointerY(event.clientY);
                    handleRowPointerEnter(event.clientX, event.clientY);
                  }
                }
          }
          onPointerDown={(event) => {
            event.stopPropagation();
          }}
          onClick={handleLocateClick}
        >
          {leadingIconNode}
          {locateButton}
        </span>
        <span className="dokod-home-task-card__lead">
          <span
            className={
              needsYouKind
                ? "dokod-home-task-card__title dokod-clamp-text"
                : "dokod-home-task-card__title"
            }
          >
            {needsYouKind ? <SoftWrapText text={title} /> : title}
          </span>
          {detail ? (
            <span className="dokod-home-task-card__source">{detail}</span>
          ) : null}
        </span>
        {showTrail ? (
          <div className="dokod-home-task-card__trail">
            {showPinnedIndicator ? (
              <span
                className="dokod-home-task-card__pin"
                aria-label={t("agent.tasks.trailing.pinned")}
              >
                <PinIcon aria-hidden size={11.5} />
              </span>
            ) : null}
            {hasPullRequests ? (
              <TaskPullRequestBadge
                pullRequests={pullRequests}
                identityKey={threadId}
                onOpen={(openedInDrawer) => {
                  onPullRequestOpen(threadId, openedInDrawer);
                }}
              />
            ) : null}
            {trailSlotNode}
          </div>
        ) : null}
      </div>
    </div>
  );

  return cardBody;
});
