import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, type MouseEvent } from "react";
import type { MatterSummary } from "@dokod/sdk";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import {
  ArchiveRestoreLinedIcon,
  CheckAllLinedIcon,
  ForwardLinedIcon,
  LocateCrosshairLinedIcon,
  PinIcon,
  RecentLinedIcon,
  StopIcon,
  SuccessLinedIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { AgentAvatar, normalizeAgentKey } from "../../../shared/chat/agentArtwork";
import { AgentMonoIcon } from "../../../shared/chat/AgentMonoIcon";
import { getHoverPrefetcher, isMouseHoverPointer } from "../../../shared/hoverPrefetch";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import {
  resolveMatterRowStatus,
  type MatterFailureTakeover,
  type MatterRowStatus,
} from "../domain/matterPeek";
import type { ArchivePress } from "./ArchivedRows";
import type { MatterTaskWorkspaceEnv } from "./HomeMatterDetail";
import { TaskPullRequestBadge } from "./TaskPullRequests";
import { recordTaskListPointerY } from "./homeTaskRailShared";
import type { useHomeTaskHoverPeek } from "./useHomeTaskHoverPeek";

export type MatterRowHover = Pick<
  ReturnType<typeof useHomeTaskHoverPeek>,
  | "handlePeekRequestOpen"
  | "handlePeekRequestClose"
  | "handleCardPeekCancelOpen"
  | "handleLeftControlFocus"
  | "handlePullRequestOpen"
  | "handleOpenContextMenu"
  | "handleCloseContextMenu"
  | "dismissPeekAndRowTooltip"
>;

function MatterLeadingIcon({
  status,
  waitingLater = false,
  workspaceEnv,
}: {
  readonly status: MatterRowStatus;
  readonly waitingLater?: boolean;
  readonly workspaceEnv?: MatterTaskWorkspaceEnv;
}) {
  const { t } = useDokodI18n();
  if (status === "failed") {
    return (
      <span
        className="dokod-home-task-card__leading-icon is-failed"
        role="img"
        aria-label={t("assistant.tasksRail.status.failed")}
      >
        <WarningLinedIcon aria-hidden size={15} />
      </span>
    );
  }
  if (waitingLater) {
    return (
      <span
        className="dokod-home-task-card__leading-icon is-later"
        role="img"
        aria-label={t("assistant.tasksRail.status.later")}
      >
        <RecentLinedIcon aria-hidden size={15} />
      </span>
    );
  }
  if (status === "unread-done") {
    return (
      <span
        className="dokod-home-task-card__leading-icon is-unread-done"
        role="img"
        aria-label={t("assistant.tasksRail.tabBadge.unreadDone", { count: 1 })}
      >
        <span className="dokod-home-task-card__unread-dot" aria-hidden="true" />
      </span>
    );
  }
  const isLocal = workspaceEnv?.location === "local";
  const DeviceIcon = isLocal ? LocalRuntimeLinedIcon : CloudRuntimeLinedIcon;
  return (
    <span
      className="dokod-home-task-card__leading-icon is-fallback"
      data-location={workspaceEnv?.location}
      role={workspaceEnv ? "img" : undefined}
      aria-label={workspaceEnv?.label}
      aria-hidden={workspaceEnv ? undefined : "true"}
    >
      <DeviceIcon
        aria-hidden
        size={14}
        className={isLocal ? "dokod-workspace-local-icon" : undefined}
      />
    </span>
  );
}

/** One Matter on the right rail. It looks and answers the pointer as a Task row does. */
export const HomeMatterRow = memo(function HomeMatterRow({
  item,
  runningTitle,
  summaryMode = "always",
  taskProgressSummary,
  suppressAssistantReply = false,
  runningLive = false,
  holdRunningVisual = false,
  waitingLater = false,
  unreadFailure,
  failureTakeover,
  hoverRead = false,
  agentKey,
  runningAgentKeys,
  workspaceEnv,
  highlighted,
  locating,
  busy,
  canStop = false,
  stopping = false,
  isMenuOpen,
  hover,
  onRegisterRow,
  onSelect,
  onPrefetch,
  onLocateLatest,
  onOpenTask,
  onStop,
  onMarkDone,
  onToggleArchive,
}: {
  readonly item: MatterSummary;
  /** The title of the running Task the row stands for; the Matter's own title when absent. */
  readonly runningTitle?: string;
  readonly summaryMode?: "always" | "hover";
  readonly taskProgressSummary?: string;
  readonly suppressAssistantReply?: boolean;
  readonly runningLive?: boolean;
  readonly holdRunningVisual?: boolean;
  readonly waitingLater?: boolean;
  readonly unreadFailure: boolean;
  /** Set when another Task does what the failures left. */
  readonly failureTakeover?: MatterFailureTakeover;
  readonly hoverRead?: boolean;
  readonly agentKey?: string;
  readonly runningAgentKeys?: readonly string[];
  readonly workspaceEnv?: MatterTaskWorkspaceEnv;
  readonly highlighted: boolean;
  readonly locating: boolean;
  readonly busy: boolean;
  readonly canStop?: boolean;
  readonly stopping?: boolean;
  readonly isMenuOpen: boolean;
  readonly hover: MatterRowHover;
  readonly onRegisterRow: (matterId: string, node: HTMLElement) => () => void;
  readonly onSelect: (matterId: string, options?: { readonly keyboard?: boolean }) => void;
  readonly onPrefetch: (matterId: string) => Promise<void>;
  readonly onLocateLatest?: (matterId: string) => void;
  readonly onOpenTask: (threadId: string) => void;
  readonly onStop?: (item: MatterSummary, control: Element) => void;
  /** Sets what the Matter waits for aside; absent when it waits for something that has to be answered. */
  readonly onMarkDone?: (item: MatterSummary) => void;
  readonly onToggleArchive: (item: MatterSummary, press?: ArchivePress) => void;
}) {
  const { t } = useDokodI18n();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const ownerId = useId();
  const { id } = item;
  const useHoverSummary = summaryMode === "hover";
  const rawStatus = resolveMatterRowStatus(item, unreadFailure);
  const status =
    holdRunningVisual && rawStatus === "unread-done"
      ? "running"
      : hoverRead && rawStatus === "unread-done"
        ? null
        : rawStatus;
  const takeover = status === "failed" ? failureTakeover : undefined;
  const archived = Boolean(item.archivedAt);
  const title = runningTitle || item.title || t("assistant.matters.untitled");
  const assistantReply = useMemo(
    () =>
      useHoverSummary || suppressAssistantReply || !item.latestAssistantReply
        ? ""
        : stripMarkdownForPlainText(item.latestAssistantReply),
    [item.latestAssistantReply, suppressAssistantReply, useHoverSummary],
  );
  const summaryLine =
    (suppressAssistantReply ? "" : assistantReply) || taskProgressSummary?.trim() || "";
  const showPinnedIndicator = Boolean(item.pinned && !archived);
  const pullRequests = item.pullRequests ?? [];
  const hasPullRequests = pullRequests.length > 0;
  const canLocate = Boolean(onLocateLatest);
  const locateLabel = locating
    ? t("assistant.tasksRail.actions.locating")
    : t("assistant.matters.locateLatest");
  const leadingLabel = takeover
    ? t(`assistant.matters.takenOver.${takeover.reason}`, {
        title: takeover.successorTitle || t("agent.tasks.untitledTask"),
      })
    : locateLabel;
  const matterTaskIds = useMemo(() => {
    const ids = new Set<string>();
    for (const taskId of item.taskThreadIds) {
      const trimmed = taskId.trim();
      if (trimmed && !/\s/.test(trimmed)) ids.add(trimmed);
    }
    for (const task of item.previewTasks) {
      const trimmed = task.id?.trim();
      if (trimmed && !/\s/.test(trimmed)) ids.add(trimmed);
    }
    return ids.size > 0 ? [...ids].join(" ") : undefined;
  }, [item.previewTasks, item.taskThreadIds]);
  const hasRunningElapsed = Boolean(runningLive);
  const hasRunningAgents = Boolean(
    (runningLive || holdRunningVisual) && runningAgentKeys && runningAgentKeys.length > 0,
  );
  const showMetaRow =
    !useHoverSummary && !hasRunningElapsed && Boolean(summaryLine || hasPullRequests);
  const hasFirstLinePullRequests = (useHoverSummary || hasRunningElapsed) && hasPullRequests;
  const isTrailOverlay = !showPinnedIndicator && !hasFirstLinePullRequests && !hasRunningAgents;
  const isTrailSlotOverlay = (showPinnedIndicator || hasFirstLinePullRequests) && !hasRunningAgents;
  const showStopAction = Boolean(canStop && !archived && onStop);
  // Archiving a Matter that waits stays in its menu.
  const showDoneAction = !showStopAction && waitingLater && Boolean(onMarkDone);
  const showArchiveAction = !showStopAction && !waitingLater;
  const trailActionCount =
    (takeover && canLocate ? 1 : 0) +
    (showStopAction || showDoneAction || showArchiveAction ? 1 : 0);
  const markDoneLabel = t("assistant.tasksRail.actions.markDone");
  const stopLabel = stopping
    ? t("assistant.tasksRail.status.stopping")
    : t("agent.conversation.taskTrace.stopTask");
  const archiveLabel = archived ? t("assistant.matters.unarchive") : t("assistant.matters.archive");
  const {
    dismissPeekAndRowTooltip,
    handleCardPeekCancelOpen,
    handleCloseContextMenu,
    handleLeftControlFocus,
    handleOpenContextMenu,
    handlePeekRequestClose,
    handlePeekRequestOpen,
    handlePullRequestOpen,
  } = hover;
  const pullRequestBadge = hasPullRequests ? (
    <TaskPullRequestBadge
      pullRequests={pullRequests}
      identityKey={id}
      onOpen={(openedInDrawer) => {
        handlePullRequestOpen(id, openedInDrawer);
      }}
    />
  ) : null;

  useEffect(
    () => () => {
      getHoverPrefetcher().cancel(`matter:${id}`);
      handleCardPeekCancelOpen(id, ownerId);
      handleCloseContextMenu(id);
    },
    [handleCardPeekCancelOpen, handleCloseContextMenu, id, ownerId],
  );

  useLayoutEffect(() => {
    const node = rowRef.current;
    return node ? onRegisterRow(id, node) : undefined;
  }, [id, onRegisterRow]);

  const select = useCallback(
    (keyboard = false) => {
      dismissPeekAndRowTooltip();
      onSelect(id, { keyboard });
    },
    [dismissPeekAndRowTooltip, id, onSelect],
  );
  const locate = (event: MouseEvent) => {
    event.stopPropagation();
    if (!onLocateLatest || locating) return;
    playUiSound("tick");
    dismissPeekAndRowTooltip();
    onLocateLatest(id);
  };
  const openSuccessor = (event: MouseEvent) => {
    event.stopPropagation();
    if (!takeover) return;
    dismissPeekAndRowTooltip();
    onOpenTask(takeover.successorThreadId);
  };

  return (
    <div
      ref={rowRef}
      role="button"
      tabIndex={0}
      className="dokod-inbox-card dokod-home-task-card dokod-matter-row"
      data-home-task-id={id}
      data-matter-id={id}
      data-matter-task-ids={matterTaskIds}
      data-leading-status={
        takeover
          ? "transferred"
          : waitingLater && status !== "failed"
            ? "later"
            : status === "running" || status === "waiting"
              ? undefined
              : (status ?? undefined)
      }
      data-locate-on-row-hover={item.section === "recent" && !archived && canLocate && !takeover ? "true" : undefined}
      data-can-locate={canLocate ? "true" : undefined}
      data-locating={locating ? "true" : undefined}
      data-locate-highlight={highlighted ? "true" : undefined}
      data-menu-open={isMenuOpen ? "true" : undefined}
      data-has-trail-action={trailActionCount > 0 ? "true" : undefined}
      data-trail-action-count={
        trailActionCount > 0 && !hasFirstLinePullRequests ? String(trailActionCount) : undefined
      }
      data-trail-overlay={isTrailOverlay ? "true" : undefined}
      data-trail-slot-overlay={isTrailSlotOverlay ? "true" : undefined}
      data-quiet={status ? undefined : "true"}
      data-single-action={trailActionCount === 1 ? "true" : undefined}
      data-summary-mode={summaryMode}
      onPointerEnter={(event) => {
        if (!isMouseHoverPointer(event)) return;
        recordTaskListPointerY(event.clientY);
        if (
          event.target instanceof Element &&
          event.target.closest(".dokod-home-task-card__locate-wrap, .dokod-home-task-card__actions")
        ) {
          return;
        }
        // Compact past rows wait for settled hover dwell (onRowSettled) before fetching detail.
        if (!useHoverSummary) {
          getHoverPrefetcher().schedule(`matter:${id}`, () => onPrefetch(id));
        }
        handlePeekRequestOpen(id, { x: event.clientX, y: event.clientY }, ownerId);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== "mouse") return;
        getHoverPrefetcher().cancel(`matter:${id}`);
        handlePeekRequestClose(id, {
          fromRow: true,
          clientX: event.clientX,
          clientY: event.clientY,
          relatedTarget: event.relatedTarget,
        });
      }}
      onPointerCancel={() => {
        getHoverPrefetcher().cancel(`matter:${id}`);
        handleCardPeekCancelOpen(id, ownerId);
      }}
      onPointerDownCapture={() => {
        handleCardPeekCancelOpen(id, ownerId);
      }}
      onPointerDown={(event) => {
        if (event.button === 0) getHoverPrefetcher().now(`matter:${id}`, () => onPrefetch(id));
      }}
      onFocus={() => {
        getHoverPrefetcher().now(`matter:${id}`, () => onPrefetch(id));
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        handleCardPeekCancelOpen(id, ownerId);
        handleOpenContextMenu(id, { x: event.clientX, y: event.clientY });
      }}
      onClick={() => select(false)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || isImeKeyboardEvent(event)) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          select(true);
        }
      }}
    >
      <div className="dokod-home-task-card__row">
        <span
          className="dokod-home-task-card__locate-wrap"
          data-task-row-tooltip={takeover || canLocate ? leadingLabel : undefined}
          data-task-row-tooltip-align="start"
          data-task-row-tooltip-kind="locate"
          data-task-row-tooltip-once={takeover ? "false" : undefined}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") {
              handleCardPeekCancelOpen(id, ownerId);
              if (!canLocate && !takeover) void onPrefetch(id);
            }
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== "mouse" || event.buttons !== 0) return;
            if (event.relatedTarget instanceof Node && rowRef.current?.contains(event.relatedTarget)) {
              recordTaskListPointerY(event.clientY);
              handlePeekRequestOpen(id, { x: event.clientX, y: event.clientY }, ownerId);
            }
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={takeover ? openSuccessor : canLocate ? locate : undefined}
        >
          {takeover ? (
            <BareIconButton
              size="sm"
              sound={false}
              aria-label={leadingLabel}
              className="dokod-home-task-card__action-btn dokod-home-task-card__transfer-btn"
              title=""
              onFocus={() => handleLeftControlFocus(id, ownerId)}
              onClick={openSuccessor}
              onKeyDown={(event) => {
                if (event.key !== "Escape") event.stopPropagation();
              }}
            >
              <ForwardLinedIcon aria-hidden size={16} />
            </BareIconButton>
          ) : (
            <>
              <MatterLeadingIcon status={status} waitingLater={waitingLater} workspaceEnv={workspaceEnv} />
              {canLocate ? (
                <BareIconButton
                  size="sm"
                  sound={false}
                  aria-busy={locating}
                  aria-disabled={locating}
                  aria-label={locateLabel}
                  className="dokod-home-task-card__action-btn dokod-home-task-card__locate-btn"
                  title=""
                  onFocus={() => handleLeftControlFocus(id, ownerId)}
                  onClick={locate}
                  onKeyDown={(event) => {
                    if (event.key !== "Escape") event.stopPropagation();
                  }}
                >
                  {locating ? <Spinner size={14} /> : <LocateCrosshairLinedIcon aria-hidden size={16} />}
                </BareIconButton>
              ) : null}
            </>
          )}
        </span>
        <div className="dokod-matter-row__main">
          <div className="dokod-matter-row__title-line">
            <span className="dokod-home-task-card__title">{title}</span>
            <div className="dokod-home-task-card__trail">
              {showPinnedIndicator ? (
                <span className="dokod-home-task-card__pin" aria-label={t("assistant.matters.pinned")}>
                  <PinIcon aria-hidden size={11.5} />
                </span>
              ) : null}
              {hasFirstLinePullRequests ? pullRequestBadge : null}
              <div className="dokod-home-task-card__trail-slot">
                {hasRunningAgents && runningAgentKeys ? (
                  <span className="dokod-home-task-time" aria-hidden="true">
                    <span className="dokod-matter-row__running-agents">
                      {runningAgentKeys.map((key) => (
                        <span key={key} className="dokod-matter-row__running-agent">
                          <span className="dokod-matter-row__running-agent-mono">
                            <AgentMonoIcon agentKey={key} label="" size={12} />
                          </span>
                          <span className="dokod-matter-row__running-agent-color">
                            <AgentAvatar agentKey={key} label="" size={12} />
                          </span>
                        </span>
                      ))}
                    </span>
                  </span>
                ) : null}
                <div
                  className="dokod-home-task-card__actions"
                  onClick={(event) => event.stopPropagation()}
                >
                  {takeover && canLocate ? (
                    <BareIconButton
                      size="sm"
                      sound={false}
                      aria-busy={locating}
                      aria-disabled={locating}
                      aria-label={locateLabel}
                      className="dokod-home-task-card__action-btn"
                      data-task-row-tooltip={locateLabel}
                      data-task-row-tooltip-align="center"
                      title=""
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={locate}
                      onKeyDown={(event) => {
                        if (event.key !== "Escape") event.stopPropagation();
                      }}
                    >
                      {locating ? <Spinner size={14} /> : <LocateCrosshairLinedIcon aria-hidden size={16} />}
                    </BareIconButton>
                  ) : null}
                  {showStopAction ? (
                    <span
                      className="dokod-home-task-card__stop-wrap"
                      data-stopping={stopping ? "true" : undefined}
                      data-task-row-tooltip={stopLabel}
                      data-task-row-tooltip-align="center"
                      onClick={(event) => {
                        if (stopping) event.stopPropagation();
                      }}
                    >
                      <BareIconButton
                        size="sm"
                        disabled={stopping}
                        aria-label={stopLabel}
                        className="dokod-home-task-card__action-btn dokod-home-task-card__stop-btn"
                        title=""
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (stopping) return;
                          dismissPeekAndRowTooltip();
                          onStop?.(item, event.currentTarget);
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== "Escape") event.stopPropagation();
                        }}
                      >
                        {stopping ? <Spinner size={13} /> : <StopIcon size={14} />}
                      </BareIconButton>
                    </span>
                  ) : null}
                  {showDoneAction ? (
                    <BareIconButton
                      size="sm"
                      disabled={busy}
                      aria-label={markDoneLabel}
                      className="dokod-home-task-card__action-btn dokod-home-task-card__done-btn"
                      data-task-row-tooltip={markDoneLabel}
                      data-task-row-tooltip-align="center"
                      title=""
                      onClick={(event) => {
                        event.stopPropagation();
                        dismissPeekAndRowTooltip();
                        onMarkDone?.(item);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") event.stopPropagation();
                      }}
                    >
                      <SuccessLinedIcon aria-hidden size={15} />
                    </BareIconButton>
                  ) : null}
                  {showArchiveAction ? (
                    <BareIconButton
                      size="sm"
                      disabled={busy}
                      aria-label={archiveLabel}
                      className="dokod-home-task-card__action-btn dokod-home-task-card__archive-btn"
                      data-archive-action={archived ? undefined : "true"}
                      data-task-row-tooltip={archiveLabel}
                      data-task-row-tooltip-align="center"
                      title=""
                      onClick={(event) => {
                        event.stopPropagation();
                        dismissPeekAndRowTooltip();
                        onToggleArchive(
                          item,
                          !archived && event.detail > 0 ? { button: event.currentTarget, title } : undefined,
                        );
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") event.stopPropagation();
                      }}
                    >
                      {archived ? (
                        <ArchiveRestoreLinedIcon aria-hidden size={15} />
                      ) : (
                        <CheckAllLinedIcon aria-hidden size={15} />
                      )}
                    </BareIconButton>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
          {showMetaRow ? (
            <div className="dokod-matter-row__meta">
              <span className="dokod-matter-row__reply-wrap">
                {summaryLine && agentKey ? (
                  <span
                    className="dokod-matter-row__line-avatar"
                    data-agent={normalizeAgentKey(agentKey)}
                    aria-hidden="true"
                  >
                    {normalizeAgentKey(agentKey) === "codex" ? (
                      <AgentMonoIcon agentKey={agentKey} label="" size={12} />
                    ) : (
                      <AgentAvatar agentKey={agentKey} label="" size={12} />
                    )}
                  </span>
                ) : null}
                {summaryLine ? (
                  <span className="dokod-matter-row__reply">{summaryLine}</span>
                ) : null}
              </span>
              {pullRequestBadge}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
});
