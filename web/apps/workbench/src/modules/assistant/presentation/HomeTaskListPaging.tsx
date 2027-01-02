import { useEffect, type ReactElement } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { cn } from "@dokod/ui-system/utils";
import { t } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";

export interface PagedList {
  readonly cursor: string;
  readonly loaded: boolean;
  readonly loading: boolean;
  readonly error: string;
}

/** The button under a Task group that reads its next page. */
export function HomeTaskLoadMore({ list, remaining, onLoad }: {
  readonly list: PagedList;
  /** Tasks the Server counts in this list beyond those loaded. */
  readonly remaining: number;
  onLoad(): void;
}) {
  if (!list.cursor) return null;
  const failed = Boolean(list.error) && !list.loading;
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={list.loading}
      className={cn(
        "mt-[var(--assistant-rail-row-gap,2px)] w-full text-[12px]",
        failed ? "text-[var(--state-danger)]" : "text-[var(--home-tasks-more-fg,var(--text-secondary))]",
      )}
      onClick={onLoad}
    >
      {list.loading
        ? t("assistant.tasksRail.loading")
        : failed
          ? t("assistant.tasksRail.loadFailedRetry")
          : remaining > 0
            ? t("assistant.tasksRail.loadMoreRemaining", { count: remaining })
            : t("assistant.tasksRail.loadMore")}
    </Button>
  );
}

/**
 * Confirms archiving every finished Task. Opening it reads the rest of the list,
 * so the number shown is the number archived.
 */
export function ArchiveAllCompletedConfirm({ open, onOpenChange, list, count, onLoadAll, onConfirm, anchor }: {
  readonly open: boolean;
  onOpenChange(open: boolean): void;
  readonly list: PagedList;
  /** Loaded finished, unpinned Tasks. */
  readonly count: number;
  onLoadAll(): void;
  onConfirm(): void;
  readonly anchor: ReactElement;
}) {
  const complete = list.loaded && !list.cursor && !list.loading;
  // A refresh while open can leave rows unread again.
  const unread = open && list.loaded && Boolean(list.cursor) && !list.loading && !list.error;
  useEffect(() => {
    if (open) onLoadAll();
  }, [open, onLoadAll]);
  useEffect(() => {
    if (unread) onLoadAll();
  }, [unread, onLoadAll]);
  return (
    <ConfirmPopover
      open={open}
      onOpenChange={onOpenChange}
      tone="destructive"
      title={t("assistant.tasksRail.archiveMenu.archiveAllDoneTitle")}
      description={complete
        ? t("assistant.tasksRail.archiveMenu.archiveAllDoneDescription", { count })
        : list.error && !list.loading
          ? <WorkbenchError layout="compact" message={t("assistant.tasksRail.archiveMenu.archiveAllDoneLoadFailed")} />
          : t("assistant.tasksRail.loading")}
      cancelLabel={t("common.actions.cancel")}
      confirmLabel={t("assistant.tasksRail.archiveMenu.archiveAllDone")}
      confirmDisabled={!complete}
      onConfirm={onConfirm}
      anchor={anchor}
    />
  );
}
