import { useLayoutEffect, type CSSProperties, type RefObject } from "react";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import {
  ArrowRightIcon,
  FolderIcon,
  FolderOpenLinedIcon,
  MoonIcon,
  RefreshIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { computerDisplayName } from "./mentions";
import { PromptComputerRow } from "./PromptComputerPalette";
import type { PromptFolder } from "./promptFolders";
import type { PromptComputerCatalog, PromptComputerMention } from "./promptTypes";
import { placeName, sameFolder, type FixedWorkspace, type WorkspaceTreeRow } from "./useFixedWorkspace";

/** The folder's name, with its parent when another recent folder on the computer shares the name. */
export function folderLabel(folder: PromptFolder, recent: readonly PromptFolder[]): string {
  const parent = folder.parents.at(-1);
  const ambiguous = recent.some(
    (item) =>
      item.computerId === folder.computerId &&
      item.name === folder.name &&
      item.path !== folder.path,
  );
  return parent && ambiguous ? `${parent.name}/${folder.name}` : folder.name;
}

export const fullPath = (folder: PromptFolder, computer: PromptComputerMention | undefined) =>
  [computer ? computerDisplayName(computer.name) : "", ...folder.parents.map((step) => step.name), folder.name]
    .filter(Boolean)
    .join(" / ");

export function ComputerKindIcon({ computer, size }: { computer: PromptComputerMention; size: number }) {
  const Icon = computer.computerKind === "local" ? LocalRuntimeLinedIcon : CloudRuntimeLinedIcon;
  return <Icon size={size} className="chat-workspace-computer-icon" aria-hidden />;
}

/** A folder with a badge for the kind of computer it is on, or only that computer. */
export function WorkspacePlaceIcon({
  folder,
  computer,
  size,
}: {
  folder: PromptFolder;
  computer: PromptComputerMention | undefined;
  size: number;
}) {
  return (
    <span className="chat-workspace-place-icon" aria-hidden>
      {computer && !folder.path ? (
        <ComputerKindIcon computer={computer} size={size} />
      ) : (
        <FolderOpenLinedIcon size={size} />
      )}
      {computer && folder.path ? (
        <span className="chat-workspace-place-icon__badge">
          <ComputerKindIcon computer={computer} size={Math.round(size * 0.65)} />
        </span>
      ) : null}
    </span>
  );
}

function PinnedTag() {
  const { t } = useDokodI18n();
  return (
    <span className="chat-workspace-pinned-tag">{t("assistant.developer.fixedWorkspace.current")}</span>
  );
}

/** A place used before: a folder with the computer it is on, or only a computer. */
export function WorkspaceRecentLabel({
  folder,
  recent,
  computer,
  pinned,
}: {
  folder: PromptFolder;
  recent: readonly PromptFolder[];
  computer: PromptComputerMention | undefined;
  pinned: boolean;
}) {
  if (folder.path || !computer) {
    return (
      <WorkspaceFolderLabel
        label={folderLabel(folder, recent)}
        tooltip={fullPath(folder, computer)}
        pinned={pinned}
        computer={computer}
      />
    );
  }
  return (
    <>
      <span className="flex shrink-0 text-[var(--text-secondary)]" aria-hidden>
        <ComputerKindIcon computer={computer} size={16} />
      </span>
      <OverflowTooltip label={computer.name}>
        <span className="chat-workspace-menu__name">{placeName(folder, computer)}</span>
      </OverflowTooltip>
      {pinned ? <PinnedTag /> : null}
    </>
  );
}

/** What a folder row shows in both lists; with `computer`, also where the folder is. */
export function WorkspaceFolderLabel({
  label,
  tooltip,
  pinned,
  closed = false,
  computer,
}: {
  label: string;
  /** Shown on hover even when the label fits; otherwise only a cut-off label has one. */
  tooltip?: string;
  pinned: boolean;
  /** A folder of the tree that is not expanded; everywhere else folders are drawn open. */
  closed?: boolean;
  computer?: PromptComputerMention;
}) {
  const Icon = closed ? FolderIcon : FolderOpenLinedIcon;
  return (
    <>
      <Icon size={16} className="chat-workspace-menu__folder shrink-0" aria-hidden />
      <OverflowTooltip label={tooltip ?? label} alwaysShow={tooltip !== undefined}>
        <span className="chat-workspace-menu__name">{label}</span>
      </OverflowTooltip>
      {pinned ? <PinnedTag /> : null}
      {computer ? (
        <span className="chat-workspace-menu__computer">
          <ComputerKindIcon computer={computer} size={14} />
          <span>{computerDisplayName(computer.name)}</span>
        </span>
      ) : null}
    </>
  );
}

/** Points right while collapsed and down while expanded, everywhere in the lists. */
export function ExpandArrow({ expanded }: { expanded: boolean }) {
  return (
    <ArrowRightIcon
      size={14}
      className="chat-workspace-arrow"
      data-expanded={expanded || undefined}
      aria-hidden
    />
  );
}

/** What a row of the expanding computers shows; the button around it belongs to each list. */
export function WorkspaceTreeRowContent({
  row,
  fixed,
  OverloadStatus,
}: {
  row: WorkspaceTreeRow;
  fixed: FixedWorkspace;
  OverloadStatus?: PromptComputerCatalog["OverloadStatus"];
}) {
  const { t } = useDokodI18n();
  const noteLabel = useWorkspaceNoteLabel();
  if (row.kind === "computer") {
    return (
      <>
        <PromptComputerRow item={row.computer} OverloadStatus={OverloadStatus} />
        {fixed.pinned?.path === "" && fixed.pinned.computerId === row.computer.computerId ? <PinnedTag /> : null}
      </>
    );
  }
  return (
    <>
      <span
        className="chat-workspace-indent"
        style={{ "--depth": row.depth } as CSSProperties}
        aria-hidden
      />
      {row.kind === "folder" ? (
        <WorkspaceFolderLabel
          label={row.folder.name}
          pinned={sameFolder(fixed.pinned, row.folder)}
          closed={!row.expanded}
        />
      ) : row.kind === "note" ? (
        <>
          {row.note === "loading" || row.note === "waking" ? <Spinner size={14} /> : null}
          <span className="chat-workspace-note">{noteLabel(row)}</span>
        </>
      ) : (
        <>
          {row.kind === "wake" ? <MoonIcon size={16} aria-hidden /> : <RefreshIcon size={16} aria-hidden />}
          <span className="chat-workspace-menu__name">
            {row.kind === "wake"
              ? t("assistant.developer.fixedWorkspace.wake")
              : t("common.chat.composer.retry")}
          </span>
        </>
      )}
    </>
  );
}

/** How reading the folders is going, for the row of the computer or folder it is about. */
export function useWorkspaceNoteLabel() {
  const { t } = useDokodI18n();
  return ({ note, detail, computer, folderName }: Extract<WorkspaceTreeRow, { kind: "note" }>) => {
    const name = computerDisplayName(computer.name);
    switch (note) {
      case "loading":
        return t("assistant.developer.fixedWorkspace.loading");
      case "empty":
        return t("assistant.developer.fixedWorkspace.empty");
      case "asleep":
        return t("assistant.developer.fixedWorkspace.asleep");
      case "waking":
        return t("assistant.developer.fixedWorkspace.waking");
      case "offline":
        return t("assistant.developer.fixedWorkspace.offline", { name });
      case "denied":
        return t("assistant.developer.fixedWorkspace.denied", { name, folder: folderName ?? name });
      case "update_required":
        return t("assistant.developer.fixedWorkspace.updateRequired", { name });
      case "failed":
        return detail || t("assistant.developer.fixedWorkspace.failed");
    }
  };
}

/** Brings what a row just expanded into view, keeping that row in view too. */
export function useShowExpanded(rootRef: RefObject<HTMLElement | null>, fixed: FixedWorkspace) {
  const { openedFirst, openedLast } = fixed;
  useLayoutEffect(() => {
    if (!openedFirst) return;
    for (const key of [openedLast, openedFirst]) {
      rootRef.current
        ?.querySelector(`[data-workspace-row="${CSS.escape(key)}"]`)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [openedFirst, openedLast]);
}
