import "../../../../../packages/ui-rich-text/src/at-panel/mentionPalette.css";
import "./fixedWorkspace.css";
import { useImperativeHandle, useLayoutEffect, useState } from "react";
import {
  MentionPalette,
  buildMentionPaletteModel,
  mentionPaletteGroup,
  type MentionPaletteAction,
  type MentionPaletteGroup,
} from "@dokod/ui-rich-text/at-panel";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { OverflowTooltip, TooltipProvider } from "@dokod/ui-system/components/tooltip";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  CloseIcon,
  FolderIcon,
  MoonIcon,
  PinIcon,
  SingleMessageIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { QuickTooltip } from "../QuickTooltip";
import { computerDisplayName } from "./mentions";
import {
  ComputerPreferencesButton,
  PromptComputerRow,
  promptComputerItemKey,
} from "./PromptComputerPalette";
import type { PromptFolder, WorkspacePaletteProps } from "./promptFolders";
import { useFixedWorkspace, type FixedWorkspaceRow } from "./useFixedWorkspace";

type ItemRow = Exclude<FixedWorkspaceRow, { kind: "use" | "wake" | "retry" }>;

/** A row's key inside its group; the palette puts the group's ID in front. */
const itemKey = (row: ItemRow) => row.key.slice(row.key.indexOf(":") + 1);

function FolderLocation({ folder }: { folder: PromptFolder }) {
  if (folder.parents.length === 0) return null;
  return (
    <span className="chat-palette-row-desc min-w-0 truncate text-xs text-[var(--text-tertiary)]">
      {folder.parents.map((step) => step.name).join(" / ")}
    </span>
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
  const { level, computer, problem, pinned } = fixed;
  const [keyboardNavigation, setKeyboardNavigation] = useState(false);
  const picking = tab === "fixed";
  const inFolders = picking && level !== null;

  useLayoutEffect(() => {
    if (!start) return;
    if (start.folder) {
      fixed.enterFolder(start.folder);
      return;
    }
    onClearQuery();
    fixed.start("");
    // Only a new request moves the list.
  }, [start]);

  const showTab = (next: typeof tab) => {
    if (next === tab) return;
    // A folder's name, or a filter matching no computer, would leave the other tab empty.
    if (level || items.length === 0) onClearQuery();
    if (next === "fixed" && !level) {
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
        fixed.openHighlighted();
      } else if (event.key === "ArrowLeft") {
        fixed.back();
      } else if (event.key === "Enter") {
        if (!event.repeat) fixed.activateHighlighted();
      } else {
        return false;
      }
      return true;
    },
  }));

  const computerName = computer ? computerDisplayName(computer.name) : "";
  const current = level?.trail.at(-1);
  const noResults = t("common.commandPalette.noResults");

  const rows = picking
    ? fixed.rows
    : items.map((item): FixedWorkspaceRow => ({
        kind: "computer",
        key: `computers:${item.computerId}`,
        computer: item,
      }));
  const rowsOf = (kind: ItemRow["kind"]) =>
    rows.filter((row): row is ItemRow => row.kind === kind);

  const groups: MentionPaletteGroup<ItemRow>[] = [];
  if (!inFolders) {
    const pinnedRows = rowsOf("pinned");
    if (pinnedRows.length > 0) groups.push(mentionPaletteGroup({ id: "pinned", items: pinnedRows }));
    groups.push(
      mentionPaletteGroup({ id: "computers", items: rowsOf("computer"), emptyLabel: noResults }),
    );
  } else if (!problem) {
    const recent = rowsOf("recent");
    const folders = rowsOf("folder");
    if (recent.length > 0) {
      groups.push(
        mentionPaletteGroup({
          id: "recent",
          label: t("assistant.developer.fixedWorkspace.recent"),
          items: recent,
        }),
      );
    }
    if (!fixed.asleep && !(fixed.loading && recent.length === 0) && !(query && recent.length > 0 && folders.length === 0)) {
      groups.push(
        mentionPaletteGroup({
          id: "folders",
          label: recent.length > 0 ? t("assistant.developer.fixedWorkspace.all") : undefined,
          labelAdornment: fixed.loading ? <Spinner size={12} /> : undefined,
          items: folders,
          emptyLabel: fixed.loading
            ? undefined
            : query
              ? noResults
              : t("assistant.developer.fixedWorkspace.empty"),
        }),
      );
    }
  }

  const actions: MentionPaletteAction[] = [];
  if (inFolders && current && rows.some((row) => row.kind === "use")) {
    actions.push({
      id: "use",
      placement: "leading",
      icon: <CheckIcon size={14} />,
      label: t("assistant.developer.fixedWorkspace.use", { name: current.name }),
    });
  }
  if (inFolders && fixed.asleep && !problem) {
    actions.push({
      id: "wake",
      placement: "trailing",
      icon: fixed.waking ? <Spinner size={14} /> : <MoonIcon size={14} />,
      label: fixed.waking
        ? t("assistant.developer.fixedWorkspace.waking")
        : t("assistant.developer.fixedWorkspace.wake"),
      disabled: fixed.waking,
    });
  }

  const problemLabel = !problem
    ? ""
    : problem === "offline"
      ? t("assistant.developer.fixedWorkspace.offline", { name: computerName })
      : problem === "denied"
        ? t("assistant.developer.fixedWorkspace.denied", {
            name: computerName,
            folder: current?.name ?? computerName,
          })
        : problem === "update_required"
          ? t("assistant.developer.fixedWorkspace.updateRequired", { name: computerName })
          : fixed.problemDetail || t("assistant.developer.fixedWorkspace.failed");

  const model = buildMentionPaletteModel<ItemRow>({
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
    loading: inFolders && fixed.loading && groups.length === 0,
    query,
  });
  const state = {
    ...model,
    ...(inFolders && problem ? { status: "error" as const, error: problemLabel } : {}),
    actions,
  } as typeof model;

  const renderRow = (row: ItemRow) => {
    if (row.kind === "computer") {
      return (
        <>
          <PromptComputerRow
            item={row.computer}
            OverloadStatus={OverloadStatus}
            TaskCount={picking ? undefined : TaskCount}
          />
          {picking ? (
            <ArrowRightIcon
              size={14}
              className="chat-workspace-arrow ms-auto text-[var(--text-tertiary)]"
              aria-hidden
            />
          ) : null}
        </>
      );
    }
    const { folder } = row;
    const isPinned = pinned?.computerId === folder.computerId && pinned.path === folder.path;
    const home = row.kind === "pinned" ? fixed.pinnedComputerName : "";
    return (
      <>
        <span
          className="flex size-4 shrink-0 items-center justify-center text-[var(--text-secondary)]"
          aria-hidden
        >
          <FolderIcon size={15} />
        </span>
        <OverflowTooltip label={home ? `${home} - ${folder.name}` : folder.name}>
          <span className="min-w-0 truncate text-sm font-medium text-[var(--text-primary)]">
            {home ? `${home} - ${folder.name}` : folder.name}
          </span>
        </OverflowTooltip>
        {row.kind === "folder" ? null : <FolderLocation folder={folder} />}
        <span className="ms-auto flex shrink-0 items-center gap-1.5 text-[var(--text-tertiary)]">
          {isPinned ? (
            <CheckIcon
              size={14}
              className="text-[var(--text-primary)]"
              aria-label={t("assistant.developer.fixedWorkspace.current")}
            />
          ) : null}
          {row.kind === "folder" ? (
            <ArrowRightIcon size={14} className="chat-workspace-arrow" aria-hidden />
          ) : null}
        </span>
      </>
    );
  };

  return (
    <TooltipProvider skipDelayDuration={100}>
      <div
        className="chat-palette--workspace"
        data-keyboard-navigation={keyboardNavigation}
        onPointerMove={() => setKeyboardNavigation(false)}
        onPointerDown={() => setKeyboardNavigation(false)}
      >
        <MentionPalette
          scrollLeftLabel={t("common.actions.scrollLeft")}
          scrollRightLabel={t("common.actions.scrollRight")}
          state={state}
          listboxId={id}
          highlightedKey={picking ? fixed.highlightedKey : highlightedKey}
          getItemKey={itemKey}
          renderItem={renderRow}
          renderItemActions={(row) =>
            row.kind === "pinned" ? (
              <QuickTooltip label={t("assistant.developer.fixedWorkspace.unpin")} side="top" onceKey={false}>
                <button
                  type="button"
                  className="chat-palette-group-action"
                  data-testid="fixed-workspace-row-unpin"
                  aria-label={t("assistant.developer.fixedWorkspace.unpin")}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={fixed.unpin}
                >
                  <CloseIcon size={13} aria-hidden />
                </button>
              </QuickTooltip>
            ) : null
          }
          subHeader={
            inFolders ? (
              <nav className="chat-workspace-trail" aria-label={computerName}>
                <button
                  type="button"
                  className="chat-palette-group-action"
                  data-testid="fixed-workspace-back"
                  aria-label={t("assistant.developer.fixedWorkspace.back")}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={fixed.back}
                >
                  <ArrowLeftIcon size={14} aria-hidden />
                </button>
                {[{ path: "", name: computerName }, ...(level?.trail ?? [])].map((step, depth, all) => (
                  <span key={step.path} className="chat-workspace-trail__step">
                    {depth > 0 ? <span aria-hidden>/</span> : null}
                    <button
                      type="button"
                      disabled={depth === all.length - 1}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => fixed.goTo(depth)}
                    >
                      {step.name}
                    </button>
                  </span>
                ))}
              </nav>
            ) : undefined
          }
          labels={{
            listbox: picking ? t("assistant.developer.fixedWorkspace.tabFixed") : t("assistant.workspace.title"),
            loading: t("assistant.developer.fixedWorkspace.loading"),
            empty:
              inFolders && fixed.asleep && !query
                ? t("assistant.developer.fixedWorkspace.asleep")
                : noResults,
            error: problemLabel,
            tabHint: t("assistant.developer.fixedWorkspace.tabsLabel"),
          }}
          hintLabels={{
            cycleFilter: t("common.chat.composer.mention.cycleFilter"),
            moveSelection: t("common.chat.composer.mention.moveSelection"),
          }}
          errorAction={
            rows.some((row) => row.kind === "retry") ? (
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => fixed.activateKey("action:retry")}
              >
                {t("common.chat.composer.retry")}
              </Button>
            ) : undefined
          }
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
          onHighlightChange={picking ? fixed.highlight : onHighlightKey}
          onSelectItem={(row) => {
            if (picking) fixed.activateKey(row.key);
            else if (row.kind === "computer") onSelect(row.computer);
          }}
          onSelectAction={(actionId) => fixed.activateKey(`action:${actionId}`)}
          onSelectCategory={(next) => showTab(next === "fixed" ? "fixed" : "once")}
          onSelectFilter={(next) => showTab(next === "fixed" ? "fixed" : "once")}
          onExpandGroup={() => {}}
          onCycleFilter={() => showTab(picking ? "once" : "fixed")}
          onMoveSelection={picking ? moveWorkspaceSelection : onMove}
          showKeyboardHint={false}
          theme={{ classNames: { palette: "chat-mention-palette" } }}
        />
      </div>
    </TooltipProvider>
  );
}
