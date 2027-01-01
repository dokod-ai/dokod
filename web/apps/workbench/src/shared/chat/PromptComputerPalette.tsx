import "../../../../../packages/ui-rich-text/src/at-panel/mentionPalette.css";
import {
  MentionPalette,
  buildMentionPaletteModel,
  mentionPaletteGroup,
} from "@dokod/ui-rich-text/at-panel";
import { OverflowTooltip, TooltipProvider } from "@dokod/ui-system/components/tooltip";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import { SlidersLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { QuickTooltip } from "../QuickTooltip";
import { computerDisplayName } from "./mentions";
import type { PromptComputerMention } from "./promptTypes";

export interface PromptComputerPaletteProps {
  readonly id: string;
  readonly items: readonly PromptComputerMention[];
  readonly query: string;
  readonly highlightedKey: string | null;
  onHighlightKey(key: string): void;
  onSelect(item: PromptComputerMention): void;
  onMove(delta: 1 | -1): void;
  readonly onOpenPreferences?: () => void;
  readonly onPreloadPreferences?: () => void;
  readonly onDismiss?: () => void;
}

export function filterPromptComputerMentions(
  items: readonly PromptComputerMention[],
  query: string,
): PromptComputerMention[] {
  const search = query.trim().toLocaleLowerCase();
  if (!search) return [...items];
  return items.filter((item) =>
    `${item.name} ${item.computerId} ${item.computerKind} ${item.searchKeywords ?? ""}`
      .toLocaleLowerCase()
      .includes(search),
  );
}

/**
 * Row highlighted when the palette opens: the first usable computer that is neither
 * the last one used nor already in this message, so Enter switches computers.
 */
export function defaultPromptComputerIndex(
  items: readonly PromptComputerMention[],
  lastComputerId: string,
  mentionedIds: ReadonlySet<string>,
): number {
  if (!lastComputerId && mentionedIds.size === 0) return 0;
  const candidates = items.filter(
    (item) =>
      (item.status === "ready" || item.status === "paused") &&
      !mentionedIds.has(item.computerId),
  );
  const target =
    candidates.find((item) => item.computerId !== lastComputerId) ??
    (mentionedIds.size > 0 ? candidates[0] : undefined);
  return target ? items.indexOf(target) : 0;
}

export function promptComputerItemKey(item: PromptComputerMention): string {
  return `computers:${item.computerId}`;
}

export function PromptComputerPalette({
  id,
  items,
  query,
  highlightedKey,
  onHighlightKey,
  onSelect,
  onMove,
  onOpenPreferences,
  onPreloadPreferences,
  onDismiss,
}: PromptComputerPaletteProps) {
  const { t } = useDokodI18n();
  const title = t("assistant.workspace.title");

  const headerAction = onOpenPreferences ? (
    <QuickTooltip
      label={t("assistant.workspace.computerPreferencesSettings")}
      side="top"
      onceKey={false}
    >
      <button
        type="button"
        className="chat-palette-group-action"
        data-testid="workspace-computer-preferences-link"
        aria-label={t("assistant.workspace.computerPreferencesSettings")}
        onMouseDown={(event) => event.preventDefault()}
        onMouseEnter={onPreloadPreferences}
        onFocus={onPreloadPreferences}
        onClick={() => {
          onDismiss?.();
          onOpenPreferences();
        }}
      >
        <SlidersLinedIcon size={13} aria-hidden />
      </button>
    </QuickTooltip>
  ) : undefined;

  const state = buildMentionPaletteModel<PromptComputerMention>({
    activeCategoryId: "all",
    categories: [],
    groups: [
      mentionPaletteGroup<PromptComputerMention>({
        id: "computers",
        label: title,
        labelAdornment: headerAction,
        items,
        totalCount: items.length,
        emptyLabel: t("common.commandPalette.noResults"),
        hasMore: false,
      }),
    ],
    loading: false,
    query,
  });

  return (
    <TooltipProvider delayDuration={220} skipDelayDuration={100}>
      <MentionPalette
        scrollLeftLabel={t("common.actions.scrollLeft")}
        scrollRightLabel={t("common.actions.scrollRight")}
        state={state}
        listboxId={id}
        highlightedKey={highlightedKey}
        getItemKey={(item) => item.computerId}
        renderItem={(item) => {
          const Icon =
            item.computerKind === "local"
              ? LocalRuntimeLinedIcon
              : CloudRuntimeLinedIcon;
          return (
            <div
              className="grid min-w-0 auto-cols-[minmax(0,max-content)] grid-flow-col items-center gap-2.5"
              data-computer-id={item.computerId}
            >
              <span
                className="flex size-4 shrink-0 items-center justify-center text-[var(--text-secondary)]"
                aria-hidden
              >
                <Icon size={15} />
              </span>
              <OverflowTooltip
                label={item.name}
                alwaysShow={computerDisplayName(item.name) !== item.name}
              >
                <span className="min-w-0 truncate text-sm font-medium text-[var(--text-primary)]">
                  {computerDisplayName(item.name)}
                </span>
              </OverflowTooltip>
              {item.overloadLabel ? (
                <QuickTooltip
                  label={item.overloadDetail || item.overloadLabel}
                  side="top"
                  onceKey={false}
                >
                  <span
                    className="inline-flex min-w-0 items-center gap-1 text-xs text-[var(--state-warning)]"
                    aria-label={item.overloadDetail || item.overloadLabel}
                    data-testid="workspace-row-overload"
                  >
                    <StatusDot tone="amber" size="xs" />
                    <span className="truncate">{item.overloadLabel}</span>
                  </span>
                </QuickTooltip>
              ) : item.status === "ready" ? (
                <StatusDot
                  tone="green"
                  size="xs"
                  pulse
                  ariaLabel={t("common.commandPalette.sources.live")}
                />
              ) : item.statusLabel ? (
                <OverflowTooltip label={item.statusLabel}>
                  <span className="min-w-0 truncate text-xs text-[var(--text-tertiary)]">
                    {item.statusLabel}
                  </span>
                </OverflowTooltip>
              ) : null}
            </div>
          );
        }}
        labels={{
          listbox: title,
          loading: t("common.status.loading"),
          empty: t("common.chat.composer.slash.empty"),
          error: t("common.chat.composer.slash.empty"),
          tabHint: t("common.chat.composer.mention.tabHint"),
        }}
        hintLabels={{
          cycleFilter: t("common.chat.composer.mention.cycleFilter"),
          moveSelection: t("common.chat.composer.mention.moveSelection"),
        }}
        maxHeightPx={280}
        onHighlightChange={onHighlightKey}
        onSelectItem={onSelect}
        onSelectCategory={() => {}}
        onSelectFilter={() => {}}
        onExpandGroup={() => {}}
        onCycleFilter={() => {}}
        onMoveSelection={onMove}
        showCategories={false}
        showKeyboardHint={false}
        theme={{ classNames: { palette: "chat-mention-palette" } }}
      />
    </TooltipProvider>
  );
}
