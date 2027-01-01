import { memo, useState, type RefObject } from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { CheckAllLinedIcon, ViewGridLinedIcon } from "@dokod/ui-system/icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { ArchiveAllPreviewAnchor } from "./ArchiveAllPreviewAnchor";
import { ArchiveAllCompletedConfirm, type PagedList } from "./HomeTaskListPaging";
import { preloadTaskLiveWallPanel } from "./homeTaskRailShared";

export const ArchiveAllCompletedAction = memo(function ArchiveAllCompletedAction({
  listRef,
  list,
  count,
  onLoadAll,
  onArchiveAll,
}: {
  /** The task list whose rows show what would be archived. */
  listRef: RefObject<HTMLElement | null>;
  list: PagedList;
  count: number;
  onLoadAll(): void;
  onArchiveAll(): void;
}) {
  const { t } = useDokodI18n();
  const [open, setOpen] = useState(false);
  const label = t("assistant.tasksRail.archiveMenu.archiveAllDone");
  return (
    <ArchiveAllCompletedConfirm
      open={open}
      onOpenChange={setOpen}
      list={list}
      count={count}
      onLoadAll={onLoadAll}
      onConfirm={() => {
        setOpen(false);
        onArchiveAll();
      }}
      anchor={
        <ArchiveAllPreviewAnchor listRef={listRef} open={open} label={label}>
          <BareIconButton
            size="sm"
            aria-label={label}
            aria-expanded={open}
            aria-haspopup="dialog"
            data-active={open ? "true" : undefined}
            title=""
            onClick={() => {
              playUiSound("tick");
              setOpen((prev) => !prev);
            }}
          >
            <CheckAllLinedIcon aria-hidden size={14} />
          </BareIconButton>
        </ArchiveAllPreviewAnchor>
      }
    />
  );
});

export const LiveOverviewAction = memo(function LiveOverviewAction({
  open,
  onOpen,
}: {
  open: boolean;
  onOpen(): void;
}) {
  const { t } = useDokodI18n();
  const label = t("agent.tasks.liveOverview");
  return (
    <QuickTooltip label={label}>
      <BareIconButton
        data-workbench-live-overview
        data-active={open ? "true" : undefined}
        aria-label={label}
        className="dokod-home-tasks__live-overview-btn text-[var(--text-secondary)]"
        onPointerEnter={() => preloadTaskLiveWallPanel()}
        onFocus={() => preloadTaskLiveWallPanel()}
        sound="tick"
        onClick={onOpen}
      >
        <ViewGridLinedIcon aria-hidden size={14} className="size-3.5" />
      </BareIconButton>
    </QuickTooltip>
  );
});
