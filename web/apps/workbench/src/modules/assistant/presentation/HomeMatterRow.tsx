import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, type MouseEvent } from "react";
import type { MatterSummary } from "@dokod/sdk";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import {
  ArchiveRestoreLinedIcon,
  CheckAllLinedIcon,
  Layers2LinedIcon,
  LocateCrosshairLinedIcon,
  PinIcon,
  SendToChatLinedIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { useActionPreview } from "../../../shared/actionPreview";
import { previewInComposer } from "../../../shared/chat/composerPreview";
import { getHoverPrefetcher, isMouseHoverPointer } from "../../../shared/hoverPrefetch";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { progressTimeLabel } from "../../agent/contract";
import { resolveMatterRowStatus, type MatterRowStatus } from "../domain/matterPeek";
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

/** Every row has an icon here, so the titles line up; a row with nothing new shows the plain one. */
function MatterLeadingIcon({
  status,
  runningWorkspaceEnv,
}: {
  readonly status: MatterRowStatus;
  readonly runningWorkspaceEnv?: MatterTaskWorkspaceEnv;
}) {
  const { t } = useDokodI18n();
  if (status === "waiting") {
    return (
      <span
        className="dokod-home-task-card__leading-icon is-waiting"
        role="img"
        aria-label={t("assistant.tasksRail.status.waiting")}
      >
        <WarningLinedIcon aria-hidden size={15} />
      </span>
    );
  }
  if (status === "running") {
    const RunningIcon =
      runningWorkspaceEnv?.location === "local"
        ? LocalRuntimeLinedIcon
        : runningWorkspaceEnv?.location === "cloud"
          ? CloudRuntimeLinedIcon
          : Layers2LinedIcon;
    return (
      <span
        className="dokod-home-task-card__leading-icon is-running"
        role="img"
        aria-label={
          runningWorkspaceEnv
            ? `${t("assistant.tasksRail.status.running")} ${runningWorkspaceEnv.label}`
            : t("assistant.tasksRail.status.running")
        }
      >
        <RunningIcon aria-hidden size={14} />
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
  return (
    <span className="dokod-home-task-card__leading-icon is-fallback" aria-hidden="true">
      <Layers2LinedIcon size={14} />
    </span>
  );
}

/** One Matter on the right rail. It looks and answers the pointer as a Task row does. */
export const HomeMatterRow = memo(function HomeMatterRow({
  item,
  runningWorkspaceEnv,
  highlighted,
  locating,
  busy,
  isMenuOpen,
  hover,
  onRegisterRow,
  onSelect,
  onPrefetch,
  onLocateLatest,
  handoffMention,
  onHandoff,
  onToggleArchive,
}: {
  readonly item: MatterSummary;
  readonly runningWorkspaceEnv?: MatterTaskWorkspaceEnv;
  readonly highlighted: boolean;
  readonly locating: boolean;
  readonly busy: boolean;
  readonly isMenuOpen: boolean;
  readonly hover: MatterRowHover;
  readonly onRegisterRow: (matterId: string, node: HTMLElement) => () => void;
  readonly onSelect: (matterId: string, options?: { readonly keyboard?: boolean }) => void;
  readonly onPrefetch: (matterId: string) => Promise<void>;
  readonly onLocateLatest: (matterId: string) => void;
  /** The mention `onHandoff` would stage, or empty while it is not known yet. */
  readonly handoffMention: (item: MatterSummary) => string;
  readonly onHandoff: (item: MatterSummary) => void;
  readonly onToggleArchive: (item: MatterSummary, press?: ArchivePress) => void;
}) {
  const { t } = useDokodI18n();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const ownerId = useId();
  const { id } = item;
  const status = resolveMatterRowStatus(item);
  const title = item.title || t("assistant.matters.untitled");
  const assistantReply = useMemo(
    () => (item.latestAssistantReply ? stripMarkdownForPlainText(item.latestAssistantReply) : ""),
    [item.latestAssistantReply],
  );
  const timeLabel = item.lastActivityAt ? progressTimeLabel(item.lastActivityAt) : "";
  const archived = Boolean(item.archivedAt);
  const pullRequests = item.pullRequests ?? [];
  const hasPullRequests = pullRequests.length > 0;
  const locateLabel = locating
    ? t("assistant.tasksRail.actions.locating")
    : t("assistant.matters.locateLatest");
  const canHandoff = item.taskThreadIds.length > 0;
  const handoffLabel = t("assistant.inbox.handoffAction");
  const handoffPreview = useActionPreview(
    canHandoff
      ? (trigger) => {
          const text = handoffMention(item);
          return text ? previewInComposer({ kind: "mention", text }, trigger) : undefined;
        }
      : null,
  );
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
    if (locating) return;
    playUiSound("tick");
    dismissPeekAndRowTooltip();
    onLocateLatest(id);
  };

  return (
    <div
      ref={rowRef}
      role="button"
      tabIndex={0}
      className="dokod-inbox-card dokod-home-task-card"
      data-home-task-id={id}
      data-matter-id={id}
      data-leading-status={status === "running" ? undefined : (status ?? undefined)}
      data-can-locate="true"
      data-locating={locating ? "true" : undefined}
      data-locate-highlight={highlighted ? "true" : undefined}
      data-menu-open={isMenuOpen ? "true" : undefined}
      data-has-trail-action="true"
      data-has-reply={assistantReply ? "true" : undefined}
      data-has-pull-requests={hasPullRequests ? "true" : undefined}
      data-trail-action-count={canHandoff ? "2" : "1"}
      onPointerEnter={(event) => {
        if (!isMouseHoverPointer(event)) return;
        recordTaskListPointerY(event.clientY);
        if (
          event.target instanceof Element &&
          event.target.closest(".dokod-home-task-card__locate-wrap")
        ) {
          return;
        }
        getHoverPrefetcher().schedule(`matter:${id}`, () => onPrefetch(id));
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
      onPointerDownCapture={() => handleCardPeekCancelOpen(id, ownerId)}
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
          data-task-row-tooltip={locateLabel}
          data-task-row-tooltip-align="start"
          data-task-row-tooltip-kind="locate"
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") handleCardPeekCancelOpen(id, ownerId);
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== "mouse" || event.buttons !== 0) return;
            if (event.relatedTarget instanceof Node && rowRef.current?.contains(event.relatedTarget)) {
              recordTaskListPointerY(event.clientY);
              handlePeekRequestOpen(id, { x: event.clientX, y: event.clientY }, ownerId);
            }
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={locate}
        >
          <MatterLeadingIcon status={status} runningWorkspaceEnv={runningWorkspaceEnv} />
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
        </span>
        <span className="dokod-home-task-card__lead">
          <span className="dokod-home-task-card__title">{title}</span>
          {assistantReply && !hasPullRequests ? (
            <span className="dokod-matter-row__reply">{assistantReply}</span>
          ) : null}
        </span>
        <div className="dokod-home-task-card__trail">
          {item.pinned && !archived ? (
            <span className="dokod-home-task-card__pin" aria-label={t("assistant.matters.pinned")}>
              <PinIcon aria-hidden size={11.5} />
            </span>
          ) : null}
          <div className="dokod-home-task-card__trail-slot">
            {timeLabel ? <span className="dokod-home-task-time">{timeLabel}</span> : null}
            <div
              className="dokod-home-task-card__actions"
              onClick={(event) => event.stopPropagation()}
            >
              {canHandoff ? (
                <BareIconButton
                  size="sm"
                  aria-label={handoffLabel}
                  className="dokod-home-task-card__action-btn dokod-home-task-card__handoff-btn"
                  data-handoff-action="true"
                  {...handoffPreview}
                  data-task-row-tooltip={handoffLabel}
                  data-task-row-tooltip-align="center"
                  title=""
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    dismissPeekAndRowTooltip();
                    onHandoff(item);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Escape") event.stopPropagation();
                  }}
                >
                  <SendToChatLinedIcon aria-hidden size={14} />
                </BareIconButton>
              ) : null}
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
            </div>
          </div>
        </div>
        {hasPullRequests ? (
          <div className="dokod-matter-row__second-line">
            {assistantReply ? (
              <span className="dokod-matter-row__reply">{assistantReply}</span>
            ) : null}
            <TaskPullRequestBadge
              pullRequests={pullRequests}
              identityKey={id}
              onOpen={(openedInDrawer) => {
                handlePullRequestOpen(id, openedInDrawer);
              }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
});
