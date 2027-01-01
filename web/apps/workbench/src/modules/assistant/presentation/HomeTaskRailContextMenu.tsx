import { memo, useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { menuItemClassName } from "@dokod/ui-system/components/menu-surface";
import { ViewportMenuSurface } from "@dokod/ui-system/components/viewport-menu-surface";
import { Spinner } from "@dokod/ui-system/components/spinner";
import {
  ArchiveRestoreLinedIcon,
  CheckAllLinedIcon,
  PinIcon,
  SendToChatLinedIcon,
  StopIcon,
} from "@dokod/ui-system/icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { FloatingHoverPopover } from "../../../shared/FloatingHoverPopover";
import {
  applyTooltipAriaDescribedBy,
  type HomeTaskRowTooltipController,
} from "../domain/homeTaskHoverPolicy";
import { canArchiveAsTask } from "../domain/homeTasksOrder";
import type { HomeTaskEntry } from "./homeTaskRailShared";

export const HomeTaskRailTooltipHost = memo(function HomeTaskRailTooltipHost({
  controller,
  onSyncFromAnchor,
  onDismiss,
}: {
  controller: HomeTaskRowTooltipController;
  onSyncFromAnchor: () => void;
  onDismiss: () => void;
}) {
  const tooltipId = useId();
  const target = useSyncExternalStore(
    controller.subscribe,
    controller.get,
    controller.get,
  );
  const anchorElement = target?.anchorElement ?? null;
  const isAnchorConnected = Boolean(anchorElement && anchorElement.isConnected);

  useLayoutEffect(() => {
    if (!anchorElement || !isAnchorConnected) return;
    return applyTooltipAriaDescribedBy(anchorElement, tooltipId);
  }, [anchorElement, isAnchorConnected, tooltipId]);

  useEffect(() => {
    if (!anchorElement) return;
    if (!anchorElement.isConnected) {
      onDismiss();
      return;
    }
    if (typeof MutationObserver !== "function") return;
    const attrObserver = new MutationObserver(() => {
      onSyncFromAnchor();
    });
    attrObserver.observe(anchorElement, {
      attributes: true,
      attributeFilter: ["data-task-row-tooltip", "data-task-row-tooltip-align"],
    });
    const hostCard =
      anchorElement.closest(".dokod-home-task-card") ?? anchorElement.parentElement;
    const treeObserver = hostCard
      ? new MutationObserver(() => {
          if (!anchorElement.isConnected) {
            onDismiss();
          }
        })
      : null;
    if (hostCard && treeObserver) {
      treeObserver.observe(hostCard, { childList: true, subtree: true });
    }
    return () => {
      attrObserver.disconnect();
      treeObserver?.disconnect();
    };
  }, [anchorElement, onDismiss, onSyncFromAnchor]);

  if (!target || !isAnchorConnected) {
    return null;
  }
  return (
    <FloatingHoverPopover
      open
      id={tooltipId}
      role="tooltip"
      anchorElement={target.anchorElement}
      side="bottom"
      align={target.align}
      sideOffset={6}
      collisionPadding={8}
      zIndex="var(--z-tooltip, 100700)"
      onDismiss={onDismiss}
      className="pointer-events-none flex-row items-center w-fit max-w-[min(360px,calc(100vw-24px))] gap-[var(--space-1)] rounded-full bg-[var(--tooltip-pill-bg)] px-2.5 py-1 text-[11.5px] font-medium leading-4 text-[var(--tooltip-pill-fg)] shadow-[var(--tooltip-pill-shadow)] ring-1 ring-[var(--tooltip-pill-ring)]"
    >
      {target.label}
    </FloatingHoverPopover>
  );
});

export interface HomeTaskContextMenuState {
  readonly threadId: string;
  readonly x: number;
  readonly y: number;
}

export const HomeTaskRailContextMenu = memo(function HomeTaskRailContextMenu({
  menu,
  entry,
  title,
  stopping,
  onClose,
  onHandoffTask,
  onTogglePinned,
  onToggleArchive,
  onStopTask,
}: {
  menu: HomeTaskContextMenuState | null;
  entry: HomeTaskEntry | null;
  title: string;
  stopping: boolean;
  onClose(): void;
  onHandoffTask(threadId: string, title: string): void;
  onTogglePinned(threadId: string): void;
  onToggleArchive(threadId: string, currentlyArchived: boolean): void;
  onStopTask(threadId: string, control: Element): void;
}) {
  const { t } = useDokodI18n();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const open = Boolean(menu && entry);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.focus({ preventScroll: true });
  }, [open, menu?.threadId, menu?.x, menu?.y]);

  if (!menu || !entry) return null;

  const { thread, status, archived, pinned } = entry;
  const threadId = thread.id;
  const isGuestReadOnly = thread.readOnlyReason === "guest_conversation";
  const hasActiveRun =
    thread.currentRunState === "pending" ||
    thread.currentRunState === "running" ||
    thread.currentRunState === "cancel_requested";
  const isStopping = status === "stopping" || stopping;
  const canStop =
    status === "running" ||
    status === "stopping" ||
    (status === "waiting" && hasActiveRun);
  const pinLabel = pinned ? t("agent.tasks.actions.unpin") : t("agent.tasks.actions.pin");
  const stopLabel = isStopping
    ? t("assistant.tasksRail.status.stopping")
    : t("agent.conversation.taskTrace.stopTask");
  const archiveLabel = archived
    ? t("assistant.tasksRail.actions.unarchive")
    : t("assistant.tasksRail.actions.archive");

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
        estimatedSize: { width: 184, height: canStop ? 196 : 152 },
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
      {!isGuestReadOnly ? (
        <button
          type="button"
          role="menuitem"
          className={`${menuItemClassName} w-full border-0 bg-transparent text-left`}
          onClick={(event) => runAction(() => onHandoffTask(threadId, title), event)}
        >
          <SendToChatLinedIcon aria-hidden size={14} />
          <span>{t("assistant.inbox.handoffAction")}</span>
        </button>
      ) : null}
      <button
        type="button"
        role="menuitem"
        className={`${menuItemClassName} w-full border-0 bg-transparent text-left`}
        onClick={(event) => runAction(() => onTogglePinned(threadId), event)}
      >
        <PinIcon
          aria-hidden
          size={14}
          className={pinned ? "text-[var(--brand-ink)]" : undefined}
        />
        <span>{pinLabel}</span>
      </button>
      {canArchiveAsTask(thread) ? (
        <button
          type="button"
          role="menuitem"
          className={`${menuItemClassName} w-full border-0 bg-transparent text-left`}
          onClick={(event) => runAction(() => onToggleArchive(threadId, archived), event)}
        >
          {archived ? (
            <ArchiveRestoreLinedIcon aria-hidden size={14} />
          ) : (
            <CheckAllLinedIcon aria-hidden size={14} />
          )}
          <span>{archiveLabel}</span>
        </button>
      ) : null}
      {canStop ? (
        <>
          <div
            role="separator"
            className="mx-[var(--space-3)] h-px shrink-0 bg-[var(--line-2)]"
          />
          <button
            type="button"
            role="menuitem"
            data-variant="destructive"
            disabled={isStopping}
            data-disabled={isStopping ? "" : undefined}
            className={`${menuItemClassName} w-full border-0 bg-transparent text-left text-[var(--state-danger)] hover:bg-[var(--on-danger)] hover:text-[var(--state-danger)] focus:bg-[var(--on-danger)] focus:text-[var(--state-danger)] *:[svg]:text-[var(--state-danger)]`}
            onClick={(event) => {
              if (isStopping) {
                event.stopPropagation();
                return;
              }
              const control = event.currentTarget;
              runAction(() => onStopTask(threadId, control), event);
            }}
          >
            {isStopping ? <Spinner size={13} /> : <StopIcon size={14} />}
            <span>{stopLabel}</span>
          </button>
        </>
      ) : null}
    </ViewportMenuSurface>
  );
});
