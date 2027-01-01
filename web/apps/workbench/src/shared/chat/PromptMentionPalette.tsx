import "../../../../../packages/ui-rich-text/src/at-panel/mentionPalette.css";
import {
  MentionPalette,
  buildMentionPaletteModel,
  mentionPaletteGroup,
} from "@dokod/ui-rich-text/at-panel";
import { Button } from "@dokod/ui-system/components/button";
import { TooltipProvider } from "@dokod/ui-system/components/tooltip";
import { ArrowRightIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { PromptSlashRow } from "./PromptSlashPalette";
import type { QuickPromptLibraryEntryMode } from "./quickPromptLibraryState";
import {
  isPromptMentionSlashItem,
  promptMentionItemKey,
  type PromptMentionItem,
  type PromptMentionSection,
  type PromptMentionSectionId,
} from "./promptMentionHelpers";
export {
  buildUnifiedMentionSections,
  flattenMentionNavEntries,
  promptMentionItemKey,
  promptMentionMarkdown,
  type PromptMentionItem,
  type PromptMentionNavEntry,
  type PromptMentionSection,
  type PromptMentionSectionId,
} from "./promptMentionHelpers";

export interface PromptMentionPaletteProps {
  id: string;
  sections: readonly PromptMentionSection[];
  hasSlash?: boolean;
  hasUserPrompts?: boolean;
  showManagePromptsFooter?: boolean;
  slashLoading?: boolean;
  slashError?: string;
  onRefreshSlash?: () => void;
  onOpenPromptLibrary?: (mode?: QuickPromptLibraryEntryMode) => void;
  onPreloadPromptLibrary?: () => void;
  onManageSkills?: () => void;
  onRestoreFocus(): void;
  query: string;
  highlightedKey: string | null;
  onHighlightKey(key: string): void;
  onExpandGroup(groupId: PromptMentionSectionId): void;
  onSelect(item: PromptMentionItem): void;
  onMove(delta: 1 | -1): void;
  onDismiss?(): void;
}

function isMentionSectionId(value: string): value is PromptMentionSectionId {
  return value === "prompts" || value === "my-skills";
}

export function PromptMentionPalette({
  id,
  sections,
  hasSlash = false,
  hasUserPrompts = true,
  showManagePromptsFooter = false,
  slashLoading = false,
  slashError = "",
  onRefreshSlash,
  onOpenPromptLibrary,
  onPreloadPromptLibrary,
  onManageSkills,
  onRestoreFocus,
  query,
  highlightedKey,
  onHighlightKey,
  onExpandGroup,
  onSelect,
  onMove,
  onDismiss,
}: PromptMentionPaletteProps) {
  const { t } = useDokodI18n();
  const trimmedQuery = query.trim();
  const builtinBadgeLabel = t("common.chat.composer.slash.groups.builtinBadge");
  const exampleTagLabel = t("common.chat.composer.slash.exampleTag");
  const promptManageFooterLabel = hasUserPrompts
    ? t("common.chat.composer.slash.managePrompts")
    : t("common.chat.composer.slash.browseTemplatesAndManage");

  const sectionLabels: Record<PromptMentionSectionId, string> = {
    prompts: t("common.chat.composer.slash.tabs.prompts"),
    "my-skills": t("common.chat.composer.slash.groups.mySkills"),
  };

  const emptyLabel = trimmedQuery
    ? t("common.commandPalette.noResults")
    : t("common.chat.composer.slash.empty");

  const anyLoading = hasSlash && slashLoading;
  const loadingLabel = t("common.chat.composer.slash.loading");
  const firstError =
    sections.length === 0 && !anyLoading && hasSlash ? slashError : "";

  const canManagePrompts = Boolean(onOpenPromptLibrary) && showManagePromptsFooter;

  const handleOpenPromptLibrary = (mode?: QuickPromptLibraryEntryMode) => {
    onDismiss?.();
    onOpenPromptLibrary?.(mode);
  };

  const handleManageSkills = () => {
    onDismiss?.();
    onManageSkills?.();
  };

  const groups = sections.map((section) => {
    const isSingleInlineManagePrompts =
      section.id === "prompts" &&
      section.items.length === 1 &&
      section.items[0]?.kind === "manage-prompts";
    const headerAction =
      section.id === "prompts" && canManagePrompts ? (
        <button
          type="button"
          className="chat-palette-group-action"
          data-testid="mention-manage-prompts"
          onMouseEnter={onPreloadPromptLibrary}
          onFocus={onPreloadPromptLibrary}
          onPointerDown={onPreloadPromptLibrary}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => handleOpenPromptLibrary()}
        >
          <span>{promptManageFooterLabel}</span>
          <ArrowRightIcon size={12} aria-hidden />
        </button>
      ) : section.id === "my-skills" && onManageSkills ? (
        <button
          type="button"
          className="chat-palette-group-action"
          data-testid="mention-manage-skills"
          onMouseDown={(event) => event.preventDefault()}
          onClick={handleManageSkills}
        >
          <span>{t("common.chat.composer.slash.manageSkills")}</span>
          <ArrowRightIcon size={12} aria-hidden />
        </button>
      ) : null;

    return mentionPaletteGroup<PromptMentionItem>({
      id: section.id,
      label: isSingleInlineManagePrompts
        ? undefined
        : sectionLabels[section.id],
      labelAdornment: isSingleInlineManagePrompts ? undefined : headerAction,
      items: section.items,
      totalCount: section.totalCount,
      hasMore: section.hasMore,
    });
  });

  const base = buildMentionPaletteModel<PromptMentionItem>({
    activeCategoryId: "all",
    categories: [],
    groups,
    loading: sections.length === 0 && anyLoading,
    query,
  });

  const handleRetryErrors = () => {
    if (hasSlash && slashError) onRefreshSlash?.();
  };

  return (
    <TooltipProvider delayDuration={220} skipDelayDuration={100}>
      <MentionPalette
        scrollLeftLabel={t("common.actions.scrollLeft")}
        scrollRightLabel={t("common.actions.scrollRight")}
        state={
          firstError
            ? { ...base, status: "error", error: firstError }
            : base
        }
        listboxId={id}
        highlightedKey={highlightedKey}
        getItemKey={promptMentionItemKey}
        renderItem={(item) =>
          isPromptMentionSlashItem(item) ? (
            <PromptSlashRow
              item={item}
              prefix="/"
              managePromptsLabel={promptManageFooterLabel}
              builtinBadgeLabel={builtinBadgeLabel}
              exampleTagLabel={exampleTagLabel}
            />
          ) : null
        }
        labels={{
          listbox: t("common.chat.composer.slash.listbox"),
          loading: loadingLabel,
          empty: emptyLabel,
          error: firstError || t("common.chat.composer.slash.empty"),
          tabHint: t("common.chat.composer.mention.tabHint"),
        }}
        hintLabels={{
          cycleFilter: t("common.chat.composer.mention.cycleFilter"),
          moveSelection: t("common.chat.composer.mention.moveSelection"),
        }}
        maxHeightPx={360}
        errorAction={
          firstError ? (
            <Button
              variant="ghost"
              size="sm"
              type="button"
              disabled={anyLoading}
              onMouseDown={(event) => event.preventDefault()}
              onClick={handleRetryErrors}
            >
              {t("common.chat.composer.retry")}
            </Button>
          ) : undefined
        }
        onHighlightChange={onHighlightKey}
        onSelectItem={onSelect}
        onSelectCategory={() => {}}
        onSelectFilter={() => {}}
        onExpandGroup={(groupId) => {
          if (isMentionSectionId(groupId)) {
            onExpandGroup(groupId);
            onRestoreFocus();
          }
        }}
        onCycleFilter={() => {}}
        onMoveSelection={onMove}
        showCategories={false}
        showKeyboardHint={false}
        theme={{ classNames: { palette: "chat-mention-palette" } }}
      />
    </TooltipProvider>
  );
}
