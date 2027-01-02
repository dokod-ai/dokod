import "../../../../../packages/ui-rich-text/src/at-panel/mentionPalette.css";
import "./fixedWorkspace.css";
import { useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import {
  MentionPalette,
  buildMentionPaletteModel,
  mentionPaletteGroup,
  type MentionPaletteGroup,
} from "@dokod/ui-rich-text/at-panel";
import { TooltipProvider } from "@dokod/ui-system/components/tooltip";
import {
  PinIcon,
  SingleMessageIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { computerDisplayName } from "./mentions";
import {
  ComputerPreferencesButton,
  PromptComputerRow,
  promptComputerItemKey,
} from "./PromptComputerPalette";
import type { WorkspacePaletteProps } from "./promptFolders";
import { WorkspaceFolderFooter } from "./WorkspaceFolderFooter";
import {
  ExpandArrow,
  WorkspaceRecentLabel,
  WorkspaceTreeRowContent,
  useShowExpanded,
  useWorkspaceNoteLabel,
} from "./WorkspaceFolderParts";
import { sameFolder, useFixedWorkspace, type FixedWorkspaceRow } from "./useFixedWorkspace";

/** A row's key inside its group; the palette puts the group's ID in front. */
const itemKey = (row: FixedWorkspaceRow) => row.key.slice(row.key.indexOf(":") + 1);

function ExpandedState({ expanded }: { expanded: boolean }) {
  const { t } = useDokodI18n();
  return (
    <span className="sr-only">{t(expanded ? "common.actions.collapse" : "common.actions.expand")}</span>
  );
}

/** The `/` palette with both ways to pick a place: for this message, or until it is changed. */
export function PromptWorkspacePalette({
  ref,
  id,
  source,
  computers,
  items,
  tab,
  onTab,
  start,
  onClearQuery,
  onPinned,
  OverloadStatus,
  TaskCount,
  query,
  highlightedKey,
  onHighlightKey,
  onSelect,
  onMove,
  onOpenPreferences,
  onPreloadPreferences,
  onDismiss,
}: WorkspacePaletteProps) {
  const { t } = useDokodI18n();
  const fixed = useFixedWorkspace({
    source,
    computers,
    matchedComputers: items,
    query,
    clearQuery: onClearQuery,
    onPinned,
  });
  const { pinned } = fixed;
  const rootRef = useRef<HTMLDivElement>(null);
  const noteLabel = useWorkspaceNoteLabel();
  useShowExpanded(rootRef, fixed);
  const [keyboardNavigation, setKeyboardNavigation] = useState(false);
  const picking = tab === "fixed";

  useLayoutEffect(() => {
    if (!start) return;
    const folder = start.folder ?? pinned;
    if (folder) {
      fixed.reveal(folder);
      return;
    }
    onClearQuery();
    fixed.start("");
    // Only a new request moves the list.
  }, [start]);

  const showTab = (next: typeof tab) => {
    if (next === tab) return;
    // A folder's name, or a filter matching no computer, would leave the other tab empty.
    if (fixed.expanded || items.length === 0) onClearQuery();
    if (next === "fixed" && !fixed.expanded) {
      const current = items.find((item) => promptComputerItemKey(item) === highlightedKey);
      fixed.start(current?.computerId ?? "");
    }
    setKeyboardNavigation(false);
    onTab(next);
  };

  const moveWorkspaceSelection = (delta: 1 | -1) => {
    setKeyboardNavigation(true);
    fixed.move(delta);
  };

  useImperativeHandle(ref, () => ({
    onKeyDown(event) {
      if (event.key === "Tab") {
        showTab(picking ? "once" : "fixed");
        return true;
      }
      if (!picking || event.shiftKey) return false;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        moveWorkspaceSelection(event.key === "ArrowDown" ? 1 : -1);
      } else if (event.key === "ArrowRight") {
        // While a filter is typed, the arrows move in its text.
        if (query) return false;
        setKeyboardNavigation(true);
        fixed.expandHighlighted();
      } else if (event.key === "ArrowLeft") {
        if (query) return false;
        setKeyboardNavigation(true);
        fixed.collapseHighlighted();
      } else if (event.key === "Enter") {
        if (!event.repeat) fixed.activateHighlighted();
      } else {
        return false;
      }
      return true;
    },
  }));

  const noResults = t("common.commandPalette.noResults");

  const rows = picking
    ? fixed.rows
    : items.map((item): FixedWorkspaceRow => ({
        kind: "computer",
        key: `computers:${item.computerId}`,
        computer: item,
        depth: 0,
        expanded: false,
      }));
  const rowsOf = (group: string) => rows.filter((row) => row.key.startsWith(`${group}:`));

  const groups: MentionPaletteGroup<FixedWorkspaceRow>[] = [];
  const recentRows = rowsOf("recent");
  const computerRows = rowsOf("computers");
  const recentGroup =
    recentRows.length > 0
      ? [mentionPaletteGroup({ id: "recent", items: recentRows })]
      : [];
  const computerGroup =
    computerRows.length > 0 || recentRows.length === 0
      ? [mentionPaletteGroup({ id: "computers", items: computerRows, emptyLabel: noResults })]
      : [];
  // The same order as the rows, which the arrow keys follow.
  groups.push(...(query ? [...computerGroup, ...recentGroup] : [...recentGroup, ...computerGroup]));
  const notes = rows.flatMap((row) => (row.kind === "note" ? [noteLabel(row)] : []));

  const model = buildMentionPaletteModel<FixedWorkspaceRow>({
    activeCategoryId: tab,
    categories: [
      {
        id: "once",
        label: t("assistant.developer.fixedWorkspace.tabOnce"),
        icon: <SingleMessageIcon size={16} />,
      },
      {
        id: "fixed",
        label: t("assistant.developer.fixedWorkspace.tabFixed"),
        icon: <PinIcon size={16} />,
      },
    ],
    groups,
    loading: false,
    query,
  });
  const renderRow = (row: FixedWorkspaceRow) => {
    if (row.kind === "computer" && !picking) {
      return <PromptComputerRow item={row.computer} OverloadStatus={OverloadStatus} TaskCount={TaskCount} />;
    }
    if (row.kind === "recentToggle") {
      return (
        <span className="chat-workspace-toggle">
          {t("assistant.developer.fixedWorkspace.recent")}
          <ExpandedState expanded={fixed.recentExpanded} />
          <ExpandArrow expanded={fixed.recentExpanded} />
        </span>
      );
    }
    if (row.kind !== "recent") {
      return (
        <WorkspaceTreeRowContent row={row} fixed={fixed} OverloadStatus={OverloadStatus} />
      );
    }
    const { folder } = row;
    const home = computers.find((item) => item.computerId === folder.computerId);
    return (
      <WorkspaceRecentLabel
        folder={folder}
        recent={fixed.recentFolders}
        computer={home}
        pinned={sameFolder(pinned, folder)}
      />
    );
  };

  return (
    <TooltipProvider skipDelayDuration={100}>
      <div
        ref={rootRef}
        className="chat-palette--workspace"
        data-keyboard-navigation={keyboardNavigation}
        onPointerMove={() => setKeyboardNavigation(false)}
        onPointerDown={() => setKeyboardNavigation(false)}
      >
        <MentionPalette
          scrollLeftLabel={t("common.actions.scrollLeft")}
          scrollRightLabel={t("common.actions.scrollRight")}
          state={model}
          listboxId={id}
          highlightedKey={picking ? fixed.highlightedKey : highlightedKey}
          getItemKey={itemKey}
          isItemDisabled={(row) => row.kind === "note"}
          renderItem={(row) => (
            // Lets the row be found in the list; the button around it is the palette's.
            <span
              className="chat-workspace-row"
              data-workspace-row={row.key}
              data-selected={(picking && fixed.target !== null && row.key === fixed.highlightedKey) || undefined}
            >
              {renderRow(row)}
            </span>
          )}
          footer={picking ? <WorkspaceFolderFooter fixed={fixed} /> : undefined}
          onDoubleClickItem={(row) => {
            if (picking && (row.kind === "folder" || row.kind === "computer")) fixed.toggle(row);
          }}
          renderItemActions={(row) =>
            picking && (row.kind === "computer" || row.kind === "folder") ? (
              <button
                type="button"
                className="chat-palette-group-action chat-workspace-enter"
                aria-expanded={row.expanded}
                aria-label={`${t(row.expanded ? "common.actions.collapse" : "common.actions.expand")} ${row.kind === "folder" ? row.folder.name : computerDisplayName(row.computer.name)}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => fixed.toggle(row)}
              >
                <ExpandArrow expanded={row.expanded} />
              </button>
            ) : null
          }
          labels={{
            listbox: picking ? t("assistant.developer.fixedWorkspace.tabFixed") : t("assistant.workspace.title"),
            loading: t("assistant.developer.fixedWorkspace.loading"),
            empty: noResults,
            error: "",
            tabHint: t("assistant.developer.fixedWorkspace.tabsLabel"),
          }}
          hintLabels={{
            cycleFilter: t("common.chat.composer.mention.cycleFilter"),
            moveSelection: t("common.chat.composer.mention.moveSelection"),
          }}
          headerActions={
            onOpenPreferences ? (
              <ComputerPreferencesButton
                onOpenPreferences={onOpenPreferences}
                onPreloadPreferences={onPreloadPreferences}
                onDismiss={onDismiss}
              />
            ) : undefined
          }
          maxHeightPx={0}
          onHighlightChange={(key) => {
            if (!picking) onHighlightKey(key);
            // On the way to the footer the pointer must not take the pick along.
            else if (!fixed.expanded && !fixed.target) fixed.highlight(key);
          }}
          onSelectItem={(row) => {
            if (picking) fixed.activate(row);
            else if (row.kind === "computer") onSelect(row.computer);
          }}
          onSelectCategory={(next) => showTab(next === "fixed" ? "fixed" : "once")}
          onSelectFilter={(next) => showTab(next === "fixed" ? "fixed" : "once")}
          onExpandGroup={() => {}}
          onCycleFilter={() => showTab(picking ? "once" : "fixed")}
          onMoveSelection={picking ? moveWorkspaceSelection : onMove}
          showKeyboardHint={false}
          theme={{ classNames: { palette: "chat-mention-palette" } }}
        />
        <span className="sr-only" role="status">
          {notes.join(" ")}
        </span>
      </div>
    </TooltipProvider>
  );
}
