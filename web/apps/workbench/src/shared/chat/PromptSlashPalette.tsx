import "../../../../../packages/ui-rich-text/src/at-panel/mentionPalette.css";
import { useEffect, useRef } from "react";
import {
  MentionPalette,
  buildMentionPaletteModel,
  mentionPaletteGroup,
} from "@dokod/ui-rich-text/at-panel";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { TooltipProvider } from "@dokod/ui-system/components/tooltip";
import {
  AddIcon,
  ArrowRightIcon,
  DeleteIcon,
  EditIcon,
  FileTextIcon,
  TerminalLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { QuickTooltip } from "../QuickTooltip";
import { PaletteRowHoverPreview } from "./PaletteRowHoverPreview";
import { SkillChipIcon } from "./SkillChip";
import type { QuickPromptLibraryEntryMode } from "./quickPromptLibraryState";
import {
  promptSlashItemKey,
  type PromptSlashSection,
  type PromptSlashSectionId,
} from "./promptSlashCommands";
import type { PromptSlashCommand } from "./promptTypes";

export interface PromptSlashPaletteProps {
  id: string;
  sections: readonly PromptSlashSection[];
  isDollarTrigger?: boolean;
  hasUserPrompts?: boolean;
  showManagePromptsFooter?: boolean;
  query: string;
  highlightedKey: string | null;
  manageFooterHighlighted?: boolean;
  onHighlightKey(key: string): void;
  onHighlightManageFooter?(): void;
  createWorkflowHighlighted?: boolean;
  onHighlightCreateWorkflow?(): void;
  /** Renders the pinned create entry; absent when the entry is already a row in the list. */
  onCreateWorkflow?: () => void;
  onEditWorkflow?: (command: PromptSlashCommand) => void;
  onDeleteWorkflow?: (command: PromptSlashCommand) => void;
  onExpandGroup(groupId: PromptSlashSectionId): void;
  known: boolean;
  loading: boolean;
  error: string;
  prefix?: "/" | "$";
  onSelect(command: PromptSlashCommand): void;
  onMove(delta: 1 | -1): void;
  onRefresh(): void;
  onRestoreFocus(): void;
  onOpenPromptLibrary?: (mode?: QuickPromptLibraryEntryMode) => void;
  onPreloadPromptLibrary?: () => void;
  onManageSkills?: () => void;
  onDismiss?(): void;
}

function isSlashSectionId(value: string): value is PromptSlashSectionId {
  return (
    value === "prompts" ||
    value === "builtin-skills" ||
    value === "my-skills" ||
    value === "commands"
  );
}

export function PromptSlashRow({
  item,
  prefix,
  isWorkflowPalette = false,
  managePromptsLabel,
  createWorkflowLabel,
  builtinBadgeLabel,
  exampleTagLabel,
}: {
  item: PromptSlashCommand;
  prefix: "/" | "$";
  isWorkflowPalette?: boolean;
  managePromptsLabel: string;
  createWorkflowLabel?: string;
  builtinBadgeLabel: string;
  exampleTagLabel: string;
}) {
  if (item.kind === "manage-prompts") {
    return (
      <div
        className="chat-mention-manage-row__content"
        data-testid="slash-manage-prompts"
      >
        <span className="chat-mention-manage-row__lead">
          <FileTextIcon size={14} aria-hidden />
          <span className="truncate">{item.label || managePromptsLabel}</span>
        </span>
        <ArrowRightIcon
          size={13}
          className="chat-mention-manage-row__arrow"
          aria-hidden
        />
      </div>
    );
  }

  if (item.kind === "create-workflow") {
    return (
      <div
        className="chat-workflow-row chat-workflow-row--create"
        data-testid="workflow-create"
      >
        <span className="chat-workflow-create__icon" aria-hidden>
          <AddIcon size={15} />
        </span>
        <span className="truncate">{createWorkflowLabel}</span>
      </div>
    );
  }

  if (item.kind === "prompt") {
    const promptTitle = item.label || item.name;
    const promptBody = item.content?.trim() || item.description?.trim() || "";
    return (
      <PaletteRowHoverPreview
        title={promptTitle}
        body={promptBody}
        preserveBodyWhitespace
      >
        <div className="chat-palette-row-hover-trigger flex min-w-0 items-center gap-2.5">
          <span className="max-w-[46%] shrink-0 truncate text-sm font-medium text-[var(--text-primary)]">
            {promptTitle}
          </span>
          {item.description ? (
            <span className="chat-palette-row-desc min-w-0 flex-1 truncate text-xs text-[var(--text-tertiary)]">
              {item.description}
            </span>
          ) : null}
          {item.isExample ? (
            <span
              className="shrink-0 text-[11px] text-[var(--text-tertiary)] opacity-75"
              data-testid="slash-prompt-example-tag"
            >
              {exampleTagLabel}
            </span>
          ) : null}
        </div>
      </PaletteRowHoverPreview>
    );
  }

  const isBuiltinSkill = item.kind === "builtin-skill";
  // Shown by label alone: a Workflow's directory name means nothing to the user.
  const isLabelOnly = isBuiltinSkill || item.kind === "workflow";
  const isSkill = item.kind === "skill" || isLabelOnly;
  const hasDistinctLabel =
    !isLabelOnly && Boolean(item.label && item.label !== item.name);
  const primaryText = isLabelOnly
    ? item.label || item.name
    : isSkill
      ? hasDistinctLabel
        ? item.label!
        : `${prefix}${item.name}`
      : `${prefix}${item.name}`;

  const previewMeta = item.previewMeta?.trim()
    ? item.previewMeta.trim()
    : isBuiltinSkill
      ? `${prefix}${item.name}`
      : hasDistinctLabel
        ? `${prefix}${item.name}`
        : item.inputHint?.trim() || undefined;

  if (isWorkflowPalette) {
    return (
      <PaletteRowHoverPreview
        title={primaryText}
        badge={isBuiltinSkill ? builtinBadgeLabel : undefined}
        badgeTone={isBuiltinSkill ? "brand" : "neutral"}
        meta={previewMeta}
        body={item.description}
        sideOffset={item.kind === "workflow" ? 78 : undefined}
      >
        <div className="chat-palette-row-hover-trigger chat-workflow-row">
          <span
            className="chat-workflow-row__icon text-[var(--dokod-brand)]"
            aria-hidden
          >
            {isBuiltinSkill ? (
              <SkillChipIcon icon={item.icon} size={15} />
            ) : (
              <SkillChipIcon icon="workflow" size={15} />
            )}
          </span>
          <span className="chat-workflow-row__text">
            <span className="chat-workflow-row__title">{primaryText}</span>
            {item.description ? (
              <span className="chat-palette-row-desc chat-workflow-row__desc">
                {item.description}
              </span>
            ) : null}
          </span>
        </div>
      </PaletteRowHoverPreview>
    );
  }

  return (
    <PaletteRowHoverPreview
      title={primaryText}
      badge={isBuiltinSkill ? builtinBadgeLabel : undefined}
      badgeTone={isBuiltinSkill ? "brand" : "neutral"}
      meta={previewMeta}
      body={item.description}
      sideOffset={item.kind === "workflow" ? 78 : undefined}
    >
      <div className="chat-palette-row-hover-trigger flex min-w-0 items-center gap-2.5">
        <span
          className={
            isSkill
              ? "flex size-4 shrink-0 items-center justify-center text-[var(--dokod-brand)]"
              : "flex size-4 shrink-0 items-center justify-center text-[var(--text-secondary)]"
          }
          aria-hidden
        >
          {isBuiltinSkill ? (
            <SkillChipIcon icon={item.icon} size={15} />
          ) : isSkill ? (
            <SkillChipIcon icon={item.kind === "workflow" ? "workflow" : null} size={15} />
          ) : (
            <TerminalLinedIcon size={14} />
          )}
        </span>
        <span
          className={
            isLabelOnly
              ? "max-w-[52%] shrink-0 truncate text-sm font-medium text-[var(--text-primary)]"
              : "shrink-0 text-sm font-medium text-[var(--text-primary)]"
          }
        >
          {primaryText}
        </span>
        {hasDistinctLabel ? (
          <span className="shrink-0 rounded bg-[var(--transparency-block)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
            {prefix}
            {item.name}
          </span>
        ) : null}
        {item.inputHint ? (
          <span className="shrink-0 text-xs text-[var(--text-tertiary)]">
            {item.inputHint}
          </span>
        ) : null}
        {item.description ? (
          <span className="chat-palette-row-desc min-w-0 flex-1 truncate text-xs text-[var(--text-tertiary)]">
            {item.description}
          </span>
        ) : null}
      </div>
    </PaletteRowHoverPreview>
  );
}

/** Presentation only. The host owns discovery, filtering, selection and execution. */
export function PromptSlashPalette({
  id,
  sections,
  isDollarTrigger = false,
  hasUserPrompts = true,
  showManagePromptsFooter = false,
  query,
  highlightedKey,
  manageFooterHighlighted = false,
  onHighlightKey,
  onHighlightManageFooter,
  createWorkflowHighlighted = false,
  onHighlightCreateWorkflow,
  onCreateWorkflow,
  onEditWorkflow,
  onDeleteWorkflow,
  onExpandGroup,
  known,
  loading,
  error,
  prefix = "/",
  onSelect,
  onMove,
  onRefresh,
  onRestoreFocus,
  onOpenPromptLibrary,
  onPreloadPromptLibrary,
  onManageSkills,
  onDismiss,
}: PromptSlashPaletteProps) {
  const { t } = useDokodI18n();
  const paletteInnerRef = useRef<HTMLDivElement | null>(null);
  const managePromptsButtonRef = useRef<HTMLButtonElement | null>(null);
  const trimmedQuery = query.trim();

  // Keep wheel gestures inside the Workflow palette so scrolling never chains to the chat behind it,
  // even when the list fits without overflow or when the pointer rests on the fixed create footer.
  useEffect(() => {
    if (!isDollarTrigger) return;
    const container = paletteInnerRef.current;
    if (!container) return;
    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      const target = event.target instanceof Element ? event.target : null;
      const scrollBody = container.querySelector<HTMLElement>(
        ".rich-text-at-mention-palette__scroll-body",
      );
      if (
        scrollBody &&
        target &&
        scrollBody.contains(target) &&
        scrollBody.scrollHeight > scrollBody.clientHeight + 1
      ) {
        const canScrollUp = scrollBody.scrollTop > 1;
        const canScrollDown =
          scrollBody.scrollTop + scrollBody.clientHeight <
          scrollBody.scrollHeight - 1;
        if (
          (event.deltaY < 0 && canScrollUp) ||
          (event.deltaY > 0 && canScrollDown)
        ) {
          event.stopPropagation();
          return;
        }
      }
      event.preventDefault();
      event.stopPropagation();
    };
    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, [isDollarTrigger]);

  useEffect(() => {
    if (!manageFooterHighlighted) return;
    const button = managePromptsButtonRef.current;
    if (!button) return;
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behavior: ScrollBehavior = reduced ? "auto" : "smooth";
    const scrollContainer = button.closest<HTMLElement>(
      ".rich-text-at-mention-palette__scroll-body",
    );
    if (!scrollContainer) {
      button.scrollIntoView?.({ block: "nearest", behavior });
      return;
    }
    const containerRect = scrollContainer.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    let nextScrollTop = scrollContainer.scrollTop;
    if (buttonRect.top < containerRect.top) {
      nextScrollTop -= containerRect.top - buttonRect.top;
    } else if (buttonRect.bottom > containerRect.bottom) {
      nextScrollTop += buttonRect.bottom - containerRect.bottom;
    } else {
      return;
    }
    const maxScrollTop = Math.max(
      0,
      scrollContainer.scrollHeight - scrollContainer.clientHeight,
    );
    const targetTop = Math.min(Math.max(0, nextScrollTop), maxScrollTop);
    if (typeof scrollContainer.scrollTo === "function") {
      scrollContainer.scrollTo({ top: targetTop, behavior });
    } else {
      scrollContainer.scrollTop = targetTop;
    }
  }, [manageFooterHighlighted]);

  const hasAnyItems = sections.length > 0;
  const effectiveLoading = loading && !hasAnyItems;
  const effectiveError = !hasAnyItems ? error : "";

  const emptyLabel = isDollarTrigger
    ? trimmedQuery
      ? t("common.chat.composer.slash.workflow.emptySearch")
      : t("common.chat.composer.slash.workflow.empty")
    : trimmedQuery
      ? t("common.commandPalette.noResults")
      : known
        ? t("common.chat.composer.slash.empty")
        : t("common.chat.composer.slash.unknown");

  const canManagePrompts = Boolean(onOpenPromptLibrary) && !isDollarTrigger;
  const canManageSkills = Boolean(onManageSkills) && !isDollarTrigger;
  const showPromptsManageFooter = canManagePrompts && showManagePromptsFooter;
  const hasOnlyInlineManagePrompts =
    sections.length === 1 &&
    sections[0]?.items.length === 1 &&
    sections[0]?.items[0]?.kind === "manage-prompts";

  const builtinBadgeLabel = t("common.chat.composer.slash.groups.builtinBadge");
  const exampleTagLabel = t("common.chat.composer.slash.exampleTag");
  const promptManageFooterLabel = hasUserPrompts
    ? t("common.chat.composer.slash.managePrompts")
    : t("common.chat.composer.slash.browseTemplatesAndManage");

  const sectionLabels: Record<PromptSlashSectionId, string> = {
    prompts: t("common.chat.composer.slash.tabs.prompts"),
    "builtin-skills": isDollarTrigger
      ? t("common.chat.composer.slash.workflow.builtin")
      : t("common.chat.composer.slash.groups.builtinDevSkills"),
    "my-skills": isDollarTrigger
      ? t("common.chat.composer.slash.workflow.mine")
      : t("common.chat.composer.slash.groups.mySkills"),
    commands: t("common.chat.composer.slash.tabs.commands"),
  };

  const handleOpenPromptLibrary = (mode?: QuickPromptLibraryEntryMode) => {
    onDismiss?.();
    onOpenPromptLibrary?.(mode);
  };

  const handleManageSkills = () => {
    onDismiss?.();
    onManageSkills?.();
  };

  const firstSkillSectionId = sections.find(
    (section) => section.id === "builtin-skills" || section.id === "my-skills",
  )?.id;

  const groups =
    sections.length > 0
      ? sections.map((section) => {
          const isSingleInlineManagePrompts =
            section.id === "prompts" &&
            section.items.length === 1 &&
            section.items[0]?.kind === "manage-prompts";
          const headerAction =
            section.id === "prompts" && showPromptsManageFooter ? (
              <button
                ref={managePromptsButtonRef}
                type="button"
                className="chat-palette-group-action"
                data-testid="slash-manage-prompts"
                data-highlighted={
                  manageFooterHighlighted ? "true" : undefined
                }
                aria-selected={manageFooterHighlighted ? "true" : undefined}
                onMouseEnter={() => {
                  onPreloadPromptLibrary?.();
                  onHighlightManageFooter?.();
                }}
                onFocus={onPreloadPromptLibrary}
                onPointerDown={onPreloadPromptLibrary}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handleOpenPromptLibrary()}
              >
                <span>{promptManageFooterLabel}</span>
                <ArrowRightIcon size={12} aria-hidden />
              </button>
            ) : section.id === firstSkillSectionId && canManageSkills ? (
              <button
                type="button"
                className="chat-palette-group-action"
                data-testid="slash-manage-skills"
                onMouseDown={(event) => event.preventDefault()}
                onClick={handleManageSkills}
              >
                <span>{t("common.chat.composer.slash.manageSkills")}</span>
                <ArrowRightIcon size={12} aria-hidden />
              </button>
            ) : null;
          return mentionPaletteGroup<PromptSlashCommand>({
            id: section.id,
            label: isSingleInlineManagePrompts
              ? undefined
              : sectionLabels[section.id],
            labelAdornment: isSingleInlineManagePrompts ? undefined : (
              <>
                {section.id === "builtin-skills" ? (
                  <span
                    className="chat-palette-group-pill"
                    data-testid="slash-skills-builtin-pill"
                  >
                    {builtinBadgeLabel}
                  </span>
                ) : null}
                {headerAction}
              </>
            ),
            items: section.items,
            totalCount: section.totalCount,
            hasMore: section.hasMore,
          });
        })
      : [];

  const base = buildMentionPaletteModel<PromptSlashCommand>({
    activeCategoryId: "all",
    categories: [],
    groups,
    loading: effectiveLoading,
    query,
  });

  const listboxLabel = isDollarTrigger
    ? t("common.chat.composer.slash.workflow.title")
    : t("common.chat.composer.slash.listboxAria");

  return (
    <TooltipProvider delayDuration={220} skipDelayDuration={100}>
      <div
        ref={paletteInnerRef}
        className={
          isDollarTrigger
            ? "chat-palette__inner chat-palette__inner--workflow"
            : "chat-palette__inner"
        }
        data-testid="dokod-composer-slash-palette"
      >
        <MentionPalette
          scrollLeftLabel={t("common.actions.scrollLeft")}
          scrollRightLabel={t("common.actions.scrollRight")}
          state={
            effectiveError
              ? { ...base, status: "error", error: effectiveError }
              : base
          }
          listboxId={id}
          highlightedKey={highlightedKey}
          getItemKey={promptSlashItemKey}
          renderItem={(item) => (
            <PromptSlashRow
              item={item}
              prefix={prefix}
              isWorkflowPalette={isDollarTrigger}
              managePromptsLabel={promptManageFooterLabel}
              createWorkflowLabel={t("common.chat.composer.slash.workflow.create")}
              builtinBadgeLabel={builtinBadgeLabel}
              exampleTagLabel={exampleTagLabel}
            />
          )}
          renderItemActions={(item) => {
            if (item.kind !== "workflow") return null;
            const name = item.label || item.name;
            return (
              <>
                {onEditWorkflow ? (
                  <QuickTooltip label={t("common.actions.edit")}>
                    <BareIconButton
                      size="md"
                      className="size-7"
                      tabIndex={-1}
                      aria-label={t("common.chat.composer.slash.workflow.editAria", { name })}
                      data-testid="workflow-edit"
                      onClick={() => onEditWorkflow(item)}
                    >
                      <EditIcon size={14} aria-hidden />
                    </BareIconButton>
                  </QuickTooltip>
                ) : null}
                {onDeleteWorkflow ? (
                  <QuickTooltip label={t("common.actions.delete")}>
                    <BareIconButton
                      size="md"
                      className="size-7"
                      tabIndex={-1}
                      aria-label={t("common.chat.composer.slash.workflow.deleteAria", { name })}
                      data-testid="workflow-delete"
                      onClick={() => onDeleteWorkflow(item)}
                    >
                      <DeleteIcon size={14} aria-hidden />
                    </BareIconButton>
                  </QuickTooltip>
                ) : null}
              </>
            );
          }}
          labels={{
            listbox: listboxLabel,
            loading: t("common.chat.composer.slash.loading"),
            empty: emptyLabel,
            error: effectiveError || t("common.chat.composer.slash.loadError"),
            tabHint: t("common.chat.composer.mention.tabHint"),
          }}
          hintLabels={{
            cycleFilter: t("common.chat.composer.mention.cycleFilter"),
            moveSelection: t("common.chat.composer.mention.moveSelection"),
          }}
          maxHeightPx={isDollarTrigger ? 0 : 360}
          errorAction={
            <Button
              variant="ghost"
              size="sm"
              type="button"
              disabled={effectiveLoading}
              onMouseDown={(event) => event.preventDefault()}
              onClick={onRefresh}
            >
              {t("common.chat.composer.retry")}
            </Button>
          }
          onHighlightChange={onHighlightKey}
          onSelectItem={onSelect}
          onSelectCategory={() => {}}
          onSelectFilter={() => {}}
          onExpandGroup={(groupId) => {
            if (isSlashSectionId(groupId)) {
              onExpandGroup(groupId);
              onRestoreFocus();
            }
          }}
          onCycleFilter={() => {}}
          onMoveSelection={onMove}
          showCategories={false}
          showKeyboardHint={false}
          theme={{
            classNames: {
              palette: hasOnlyInlineManagePrompts
                ? "chat-mention-palette chat-mention-palette--compact-single"
                : "chat-mention-palette",
            },
          }}
        />
        {onCreateWorkflow ? (
          <div className="chat-workflow-create">
            <button
              type="button"
              className="chat-mention-manage-row"
              data-testid="workflow-create"
              data-highlighted={createWorkflowHighlighted ? "true" : undefined}
              onMouseEnter={onHighlightCreateWorkflow}
              onMouseDown={(event) => event.preventDefault()}
              onClick={onCreateWorkflow}
            >
              <span className="chat-mention-manage-row__lead">
                <span className="chat-workflow-create__icon" aria-hidden>
                  <AddIcon size={15} />
                </span>
                <span className="truncate">
                  {t("common.chat.composer.slash.workflow.create")}
                </span>
              </span>
            </button>
          </div>
        ) : null}
      </div>
    </TooltipProvider>
  );
}
