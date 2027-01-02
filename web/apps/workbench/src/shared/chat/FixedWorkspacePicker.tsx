import "./fixedWorkspace.css";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@dokod/ui-system/components/popover";
import { toast } from "@dokod/ui-system/components/sonner";
import { TooltipProvider } from "@dokod/ui-system/components/tooltip";
import {
  ChevronDownIcon,
  CloseIcon,
} from "@dokod/ui-system/icons/system-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../i18n";
import { QuickTooltip } from "../QuickTooltip";
import { computerDisplayName } from "./mentions";
import type { FixedWorkspacePickerProps, PromptFolder } from "./promptFolders";
import type { PromptComputerMention } from "./promptTypes";
import { WorkspaceFolderFooter } from "./WorkspaceFolderFooter";
import {
  ExpandArrow,
  WorkspacePlaceIcon,
  WorkspaceRecentLabel,
  WorkspaceTreeRowContent,
  folderLabel,
  fullPath,
  useShowExpanded,
} from "./WorkspaceFolderParts";
import { placeName, recentFoldersOf, sameFolder, useFixedWorkspace, type FixedWorkspaceRow } from "./useFixedWorkspace";

/** How long the pointer rests on the pill before it widens, so passing over it changes nothing. */
const HOVER_DELAY_MS = 250;

interface MenuProps extends Pick<FixedWorkspacePickerProps, "source" | "OverloadStatus"> {
  /** Cloud Computers first. */
  readonly computers: readonly PromptComputerMention[];
  readonly recent: readonly PromptFolder[];
  /** Closes the menu once a folder is chosen. */
  onDone(): void;
}

function FixedWorkspaceMenu({ source, computers, recent, OverloadStatus, onDone }: MenuProps) {
  const { t } = useDokodI18n();
  const panelRef = useRef<HTMLDivElement>(null);
  const fixed = useFixedWorkspace({
    menu: true,
    source,
    computers,
    matchedComputers: computers,
    query: "",
    clearQuery: () => {},
    onPinned: onDone,
  });
  const { pinned, highlightedKey } = fixed;
  useShowExpanded(panelRef, fixed);

  // The keyboard follows the highlighted row, which may have just replaced the focused one.
  const shownKey = useRef(highlightedKey);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const moved = shownKey.current !== highlightedKey;
    shownKey.current = highlightedKey;
    if (!moved && document.activeElement !== document.body) return;
    const row = highlightedKey
      ? panel.querySelector<HTMLElement>(`[data-workspace-row="${CSS.escape(highlightedKey)}"]`)
      : null;
    (row ?? panel).focus({ preventScroll: true });
    if (moved) row?.scrollIntoView({ block: "nearest" });
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const onRow =
      event.target === panelRef.current ||
      (event.target instanceof HTMLElement && event.target.hasAttribute("data-workspace-row"));
    if (event.key === "ArrowDown" || event.key === "ArrowUp") fixed.move(event.key === "ArrowDown" ? 1 : -1);
    else if (event.key === "ArrowRight") fixed.expandHighlighted();
    else if (event.key === "ArrowLeft") fixed.collapseHighlighted();
    else if (event.key === "Enter" && onRow) {
      if (!event.repeat) fixed.activateHighlighted();
    } else return;
    event.preventDefault();
  };

  const renderRow = (row: FixedWorkspaceRow) => {
    if (row.kind === "note") {
      return (
        <div
          key={row.key}
          className="chat-workspace-menu__note"
          data-workspace-row={row.key}
          role={row.note === "loading" || row.note === "waking" ? "status" : undefined}
        >
          <WorkspaceTreeRowContent row={row} fixed={fixed} />
        </div>
      );
    }
    const common = {
      type: "button" as const,
      "data-workspace-row": row.key,
      tabIndex: row.key === highlightedKey ? 0 : -1,
      onClick: () => fixed.activate(row),
    };
    if (row.kind === "recentToggle") {
      return (
        <button {...common} key={row.key} aria-expanded={fixed.recentExpanded}>
          <span className="chat-workspace-toggle">
            {t("assistant.developer.fixedWorkspace.recent")}
            <ExpandArrow expanded={fixed.recentExpanded} />
          </span>
        </button>
      );
    }
    if (row.kind === "computer" || row.kind === "folder") {
      const selected = fixed.target !== null && row.key === highlightedKey;
      const name = row.kind === "folder" ? row.folder.name : computerDisplayName(row.computer.name);
      return (
        <div key={row.key} className="chat-workspace-folder" data-selected={selected || undefined}>
          <button
            {...common}
            aria-pressed={selected}
            aria-expanded={row.expanded}
            onDoubleClick={() => fixed.toggle(row)}
          >
            <WorkspaceTreeRowContent row={row} fixed={fixed} OverloadStatus={OverloadStatus} />
          </button>
          <button
            type="button"
            className="chat-workspace-enter"
            tabIndex={-1}
            aria-expanded={row.expanded}
            aria-label={`${t(row.expanded ? "common.actions.collapse" : "common.actions.expand")} ${name}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => fixed.toggle(row)}
          >
            <ExpandArrow expanded={row.expanded} />
          </button>
        </div>
      );
    }
    if (row.kind === "wake" || row.kind === "retry") {
      return (
        <button {...common} key={row.key}>
          <WorkspaceTreeRowContent row={row} fixed={fixed} />
        </button>
      );
    }
    if (row.kind !== "recent") return null;
    const { folder } = row;
    const home = computers.find((item) => item.computerId === folder.computerId);
    const selected = sameFolder(pinned, folder);
    return (
      <button {...common} key={row.key} aria-current={selected || undefined}>
        <WorkspaceRecentLabel folder={folder} recent={recent} computer={home} pinned={selected} />
      </button>
    );
  };

  return (
    <div ref={panelRef} tabIndex={-1} className="chat-workspace-menu" onKeyDown={onKeyDown}>
      <div className="chat-workspace-menu__header">
        <div className="chat-workspace-menu__heading">
          {t("assistant.developer.fixedWorkspace.tabFixed")}
        </div>
        <div>{t("assistant.developer.fixedWorkspace.purpose")}</div>
      </div>
      <div className="chat-workspace-menu__list">
        {fixed.rows.filter((row) => !("depth" in row)).map(renderRow)}
        <div className={fixed.recentFolders.length > 0 ? "chat-workspace-menu__section" : undefined}>
          <div className="chat-workspace-menu__title">
            {t("assistant.developer.fixedWorkspace.allComputers")}
          </div>
        </div>
        {fixed.rows.filter((row) => "depth" in row).map(renderRow)}
      </div>
      <WorkspaceFolderFooter fixed={fixed} />
    </div>
  );
}

/** The fixed workspace beside the send button, shown only while there is one: change it or remove it. */
export function FixedWorkspacePicker({
  source,
  computers,
  OverloadStatus,
  disabled,
  onOpen,
  onRestoreFocus,
}: FixedWorkspacePickerProps) {
  const { t } = useDokodI18n();
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const hoverTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  const doneRef = useRef(false);
  const { pinned } = source;
  const sorted = [...computers].sort(
    (a, b) => Number(a.computerKind === "local") - Number(b.computerKind === "local"),
  );
  // Folders of another account's computers stay saved but are not shown.
  const recent = recentFoldersOf(source, computers);
  const computer = computers.find((item) => item.computerId === pinned?.computerId);
  const title = t("assistant.developer.fixedWorkspace.tabFixed");

  if (!pinned) return null;

  let name = pinned.path ? folderLabel(pinned, recent) : placeName(pinned, computer);
  const elsewhere = pinned.path && recent.some(
    (item) => item.computerId !== pinned.computerId && item.name === pinned.name,
  );
  if (elsewhere && computer) name += ` - ${computerDisplayName(computer.name)}`;
  const path = fullPath(pinned, computer);
  const unpinLabel = t("assistant.developer.fixedWorkspace.unpinWorkspace");

  /** Only the pick goes; the folder and the recent list stay. */
  const unpin = () => {
    doneRef.current = true;
    setOpen(false);
    source.unpin();
    playUiSound("detent");
    toast(t("assistant.developer.fixedWorkspace.unpinned"));
    onRestoreFocus();
  };

  return (
    <TooltipProvider skipDelayDuration={100}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) {
            doneRef.current = false;
            playUiSound("tick");
            onOpen?.();
          }
          setOpen(next);
        }}
      >
        <span
          className="chat-fixed-workspace"
          data-open={open || undefined}
          data-hovered={hovered || undefined}
          data-disabled={disabled || undefined}
          onPointerEnter={() => {
            setHovered(false);
            window.clearTimeout(hoverTimer.current);
            hoverTimer.current = window.setTimeout(() => setHovered(true), HOVER_DELAY_MS);
          }}
          onPointerLeave={() => {
            window.clearTimeout(hoverTimer.current);
            setHovered(false);
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              className="chat-fixed-workspace__main"
              data-testid="fixed-workspace-trigger"
              disabled={disabled}
              aria-label={`${title} - ${path}`}
            >
              <WorkspacePlaceIcon folder={pinned} computer={computer} size={17} />
              <span className="chat-fixed-workspace__name">{name}</span>
              <ChevronDownIcon className="chat-fixed-workspace__chevron" size={12} aria-hidden />
            </button>
          </PopoverTrigger>
          <QuickTooltip label={unpinLabel} side="top" onceKey={false}>
            <button
              type="button"
              className="chat-fixed-workspace__remove"
              data-testid="fixed-workspace-unpin"
              disabled={disabled}
              aria-label={unpinLabel}
              onClick={unpin}
            >
              <CloseIcon size={12} aria-hidden />
            </button>
          </QuickTooltip>
        </span>
        <PopoverContent
          side="top"
          align="end"
          sideOffset={6}
          className="w-[322px] max-w-[calc(100vw-16px)] gap-0 p-1.5"
          aria-label={title}
          onCloseAutoFocus={(event) => {
            if (!doneRef.current) return;
            event.preventDefault();
            onRestoreFocus();
          }}
        >
          <FixedWorkspaceMenu
            source={source}
            computers={sorted}
            recent={recent}
            OverloadStatus={OverloadStatus}
            onDone={() => {
              doneRef.current = true;
              playUiSound("detent");
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </TooltipProvider>
  );
}
