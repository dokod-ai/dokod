import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { MatterSummary, Thread } from "@dokod/sdk";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { menuItemClassName } from "@dokod/ui-system/components/menu-surface";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { ViewportMenuSurface } from "@dokod/ui-system/components/viewport-menu-surface";
import {
  ArchiveBoxLinedIcon,
  ArchiveRestoreLinedIcon,
  ArrowDownIcon,
  ArrowUpRightIcon,
  CheckAllLinedIcon,
  LocateCrosshairLinedIcon,
  MoreHorizontalIcon,
  PinIcon,
} from "@dokod/ui-system/icons";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { useFloatingHoverZIndex } from "../../../shared/FloatingHoverPopover";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { resolveAgentArtwork } from "../../../shared/chat/ChatLayout";
import { distinctModelLabels, resolveThreadDisplayModel, threadDisplayModelLabel } from "../../../shared/chat/compactModelLabel";
import { getHoverPrefetcher, isMouseHoverPointer } from "../../../shared/hoverPrefetch";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { progressTimeLabel, threadLabel } from "../../agent/contract";
import {
  resolveMatterRowStatus,
  selectMatterPeekTasks,
  type MatterPeekTask,
} from "../domain/matterPeek";
import {
  TASK_PEEK_ACTIONS_MENU_CLASS,
  TASK_PEEK_OVERLAY_BOUNDARY,
} from "../domain/taskPeekActions";
import type { MatterTaskWorkspaceEnv } from "./HomeMatterDetail";
import { TaskStatusIcon } from "./homeTaskRailShared";
import type { HomeTaskContextMenuState } from "./HomeTaskRailContextMenu";
import { HomeTaskRailPeekShell } from "./HomeTaskRailPeekHost";
import {
  HomeTaskAgentModel,
  homeTaskAgentTitle,
  HomeTaskPeekAssistantAvatar,
  HomeTaskPeekUserAvatar,
} from "./TaskPeekCard";
import { TaskPullRequestList } from "./TaskPullRequests";
import type { useHomeTaskHoverPeek } from "./useHomeTaskHoverPeek";

type HoverPeek = ReturnType<typeof useHomeTaskHoverPeek>;

/** The state the card names. A Matter without Tasks has none to finish, so it names nothing. */
function resolvePill(
  matter: MatterSummary,
  shown: readonly MatterPeekTask[],
): "waiting" | "running" | "failed" | "done" | null {
  const status = resolveMatterRowStatus(matter);
  if (status === "waiting" || status === "running") return status;
  if (shown.some((item) => item.status === "failed")) return "failed";
  return matter.taskCount > 0 ? "done" : null;
}

/** The Agent and model a Task runs on; nothing while its model is unknown. */
function MatterPeekTaskModel({ thread, labels }: {
  readonly thread: Thread;
  readonly labels: ReadonlyMap<string, string>;
}) {
  const displayModel = resolveThreadDisplayModel(thread);
  if (!displayModel.model) return null;
  const agentKey = thread.agentKey?.trim() || "";
  const agentLabel = agentKey ? resolveAgentArtwork(agentKey, "threadColorful").displayName : "";
  return (
    <span
      className="dokod-matter-peek__task-model"
      title={homeTaskAgentTitle({ agentLabel, ...displayModel })}
    >
      <HomeTaskAgentModel
        agentKey={agentKey}
        agentLabel={agentLabel}
        labels={labels}
        {...displayModel}
      />
    </span>
  );
}

/** The Task peek card's face for a Matter: its state, newest message, PRs and Tasks. */
function MatterPeekCardContent({
  matter,
  workspaceEnv,
  onSelectMatter,
  onLocateLatest,
  onTogglePin,
  onToggleArchive,
  onSelectTask,
  onPrefetchTask,
  onOpenPullRequest,
  onActionsMenuOpenChange,
  onPeekCancelClose,
  onPeekRequestClose,
  onPeekDismiss,
}: {
  readonly matter: MatterSummary;
  readonly workspaceEnv: MatterTaskWorkspaceEnv | undefined;
  readonly onSelectMatter: (matterId: string) => void;
  readonly onLocateLatest: (matterId: string) => void;
  readonly onTogglePin: (matterId: string, pinned: boolean) => void;
  readonly onToggleArchive: (matter: MatterSummary) => void;
  readonly onSelectTask: (threadId: string) => void;
  readonly onPrefetchTask: (threadId: string) => Promise<void>;
  readonly onOpenPullRequest: (openedInDrawer: boolean) => void;
  readonly onActionsMenuOpenChange: (open: boolean) => void;
  readonly onPeekCancelClose: () => void;
  readonly onPeekRequestClose: () => void;
  readonly onPeekDismiss: () => void;
}) {
  const { t } = useDokodI18n();
  const floatingHoverZIndex = useFloatingHoverZIndex();
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const skipCloseCheckRef = useRef(false);
  const onActionsMenuOpenChangeRef = useRef(onActionsMenuOpenChange);
  onActionsMenuOpenChangeRef.current = onActionsMenuOpenChange;

  useEffect(() => {
    setActionsMenuOpen(false);
    onActionsMenuOpenChangeRef.current(false);
  }, [matter.id]);

  useEffect(
    () => () => {
      onActionsMenuOpenChangeRef.current(false);
    },
    [],
  );

  const handleMenuOpenChange = useCallback(
    (nextOpen: boolean) => {
      setActionsMenuOpen(nextOpen);
      onActionsMenuOpenChangeRef.current(nextOpen);
      if (nextOpen) {
        skipCloseCheckRef.current = false;
        onPeekCancelClose();
        return;
      }
      if (skipCloseCheckRef.current) {
        skipCloseCheckRef.current = false;
        return;
      }
      window.requestAnimationFrame(() => {
        if (typeof document === "undefined") return;
        if (!document.querySelector(".dokod-home-task-peek:hover")) {
          onPeekRequestClose();
        }
      });
    },
    [onPeekCancelClose, onPeekRequestClose],
  );

  const shown = useMemo(
    () => selectMatterPeekTasks(matter.previewTasks ?? []).shown,
    [matter.previewTasks],
  );
  const modelLabels = useMemo(
    () => distinctModelLabels(shown.map(({ thread }) => threadDisplayModelLabel(resolveThreadDisplayModel(thread)))),
    [shown],
  );
  const pill = resolvePill(matter, shown);
  const hiddenCount = Math.max(0, matter.taskCount - shown.length);
  const pullRequests = matter.pullRequests ?? [];
  const latestText = useMemo(
    () => (matter.latestPreview ? stripMarkdownForPlainText(matter.latestPreview) : ""),
    [matter.latestPreview],
  );
  const archived = Boolean(matter.archivedAt);
  const moreActionsLabel = t("assistant.matters.moreActions");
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
          <div className="dokod-home-task-peek__head-actions">
            <DropdownMenu
              modal={false}
              open={actionsMenuOpen}
              onOpenChange={handleMenuOpenChange}
            >
              <QuickTooltip label={moreActionsLabel} disabled={actionsMenuOpen}>
                <DropdownMenuTrigger asChild>
                  <BareIconButton
                    aria-label={moreActionsLabel}
                    title=""
                    className="dokod-home-task-peek__more-btn"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => event.stopPropagation()}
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
                onPointerEnter={(event) => {
                  if (event.pointerType === "mouse") onPeekCancelClose();
                }}
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.stopPropagation();
                    skipCloseCheckRef.current = true;
                    playUiSound("tick");
                    onPeekDismiss();
                    onSelectMatter(matter.id);
                  }}
                >
                  <ArrowUpRightIcon aria-hidden size={14} />
                  <span>{t("assistant.tasksRail.actions.viewDetails")}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.stopPropagation();
                    skipCloseCheckRef.current = true;
                    playUiSound("tick");
                    onPeekDismiss();
                    onLocateLatest(matter.id);
                  }}
                >
                  <ArrowDownIcon aria-hidden size={14} />
                  <span>{t("assistant.matters.locateLatest")}</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {!archived ? (
                  <DropdownMenuItem
                    onSelect={(event) => {
                      event.stopPropagation();
                      skipCloseCheckRef.current = true;
                      playUiSound("tick");
                      onPeekDismiss();
                      onTogglePin(matter.id, !matter.pinned);
                    }}
                  >
                    <PinIcon
                      aria-hidden
                      size={14}
                      className={matter.pinned ? "text-[var(--brand-ink)]" : undefined}
                    />
                    <span>{matter.pinned ? t("assistant.matters.unpin") : t("assistant.matters.pin")}</span>
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.stopPropagation();
                    skipCloseCheckRef.current = true;
                    playUiSound("tick");
                    onPeekDismiss();
                    onToggleArchive(matter);
                  }}
                >
                  {archived ? (
                    <ArchiveRestoreLinedIcon aria-hidden size={14} />
                  ) : (
                    <ArchiveBoxLinedIcon aria-hidden size={14} />
                  )}
                  <span>
                    {archived ? t("assistant.matters.unarchive") : t("assistant.matters.archive")}
                  </span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <div className="dokod-matter-peek__title">
          <span className="dokod-home-task-peek__title dokod-clamp-text">
            <SoftWrapText text={matter.title || t("assistant.matters.untitled")} />
          </span>
        </div>
        {latestText ? (
          <div className="dokod-home-task-peek__summary-row dokod-matter-peek__latest">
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
              <SoftWrapText text={latestText} />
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
      {shown.length > 0 ? (
        <div className="dokod-home-task-peek__related-task-bar">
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
  resolveWorkspaceEnv,
  onSelectMatter,
  onLocateLatest,
  onTogglePin,
  onToggleArchive,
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
  readonly resolveWorkspaceEnv: (matter: MatterSummary) => MatterTaskWorkspaceEnv | undefined;
  readonly onSelectMatter: (matterId: string) => void;
  readonly onLocateLatest: (matterId: string) => void;
  readonly onTogglePin: (matterId: string, pinned: boolean) => void;
  readonly onToggleArchive: (matter: MatterSummary) => void;
  readonly onSelectTask: (threadId: string) => void;
  readonly onPrefetchTask: (threadId: string) => Promise<void>;
}) {
  const { peekController } = hoverPeek;
  const { threadId: matterId } = useSyncExternalStore(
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
        workspaceEnv={resolveWorkspaceEnv(matter)}
        onSelectMatter={onSelectMatter}
        onLocateLatest={onLocateLatest}
        onTogglePin={onTogglePin}
        onToggleArchive={onToggleArchive}
        onSelectTask={(threadId) => {
          hoverPeek.dismissPeekAndRowTooltip();
          onSelectTask(threadId);
        }}
        onPrefetchTask={onPrefetchTask}
        onOpenPullRequest={(openedInDrawer) => {
          hoverPeek.handlePullRequestOpen(matterId, openedInDrawer);
        }}
        onActionsMenuOpenChange={hoverPeek.handlePeekMenuOpenChange}
        onPeekCancelClose={() => hoverPeek.handlePeekCancelClose(matterId)}
        onPeekRequestClose={() => hoverPeek.handlePeekRequestClose(matterId)}
        onPeekDismiss={hoverPeek.dismissPeekAndRowTooltip}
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
          <CheckAllLinedIcon aria-hidden size={14} />
        )}
        <span>{archived ? t("assistant.matters.unarchive") : t("assistant.matters.archive")}</span>
      </button>
    </ViewportMenuSurface>
  );
});
