import { type ReactNode, useMemo, useRef, useState } from "react";
import type { Snapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import { SearchInput } from "@dokod/ui-system/components/search-input";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import {
  GitHubBrandIcon,
  RecentLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { type AutomationFilter, matchesAutomationFilter } from "../domain/models";
import { triggerListSummary } from "../domain/summary";
import type { Automation } from "../contract";
import { AutomationRowMenu } from "./AutomationActions";
import { Hint, useAutomations } from "./shared";
import { AutomationListSkeleton } from "./AutomationsLoading";

export function AutomationSidebar({
  filters,
  onFilterChange,
  initialLoading,
  onSelectRule,
  onPreloadRule,
  onRevealRun,
  onAskAssistant,
}: {
  filters: ReactNode;
  onFilterChange: (filter: AutomationFilter) => void;
  initialLoading: boolean;
  onSelectRule?: (id: string) => void;
  onPreloadRule?: (id: string) => void;
  onRevealRun: (id: string) => void;
  onAskAssistant: (item: Snapshot<Automation>) => void;
}) {
  const { t, locale } = useDokodI18n();
  const { state, service } = useAutomations();
  const [searchQuery, setSearchQuery] = useState("");
  const editing = !!state.draft;
  const blocked = editing ? t("automations.sidebar.blockedWhileEditing") : "";
  const items = useMemo(
    () => state.items.filter((item) => matchesAutomationFilter(item, state.filter)),
    [state.items, state.filter],
  );
  const otherFilter = state.filter === "time" ? "event" : "time";
  const rowRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const runningSet = useMemo(
    () => new Set(state.runningAutomationIds),
    [state.runningAutomationIds],
  );
  const trimmedQuery = searchQuery.trim().toLocaleLowerCase(locale);
  const searchedItems = useMemo(() => {
    if (!trimmedQuery) return state.items;
    return state.items.filter((item) => {
      const summary = triggerListSummary(item.triggers, locale);
      const haystack = `${item.title}\n${summary}\n${item.prompt}`.toLocaleLowerCase(locale);
      return haystack.includes(trimmedQuery);
    });
  }, [state.items, locale, trimmedQuery]);
  const filteredItems = useMemo(
    () => searchedItems.filter((item) => matchesAutomationFilter(item, state.filter)),
    [searchedItems, state.filter],
  );

  const handleSelect = (id: string) => {
    if (onSelectRule) {
      onSelectRule(id);
    } else {
      void service.select(id);
    }
  };

  return (
    <aside
      className="automation-sidebar"
      aria-label={t("automations.sidebar.listLabel")}
      aria-busy={initialLoading}
    >
      <header className="automation-sidebar-header">
        {filters}
        <div className="automation-search">
          <SearchInput
            size="sm"
            value={searchQuery}
            onValueChange={setSearchQuery}
            disabled={editing}
            placeholder={t("automations.sidebar.searchPlaceholder")}
            aria-label={t("automations.sidebar.searchAria")}
            clearLabel={t("automations.sidebar.clearSearchAria")}
            containerClassName="w-full"
          />
        </div>
        {trimmedQuery && (
          <div className="automation-sidebar-meta">
            <span className="type-meta tabular-nums text-[var(--text-secondary)]">
              {state.nextPageToken && <span className="mr-2">{t("automations.sidebar.loaded")}</span>}
              <RollingText
                identityKey={state.filter}
                text={t("automations.sidebar.searchMatches", {
                  count: filteredItems.length,
                  total: items.length,
                })}
              />
            </span>
          </div>
        )}
      </header>
      <div className="automation-sidebar-body">
        {initialLoading ? (
          <AutomationListSkeleton />
        ) : !items.length && !state.loading ? (
          editing ? null : (
            <div className="automation-sidebar-empty">
              <p>
                {state.error
                  ? t("automations.sidebar.loadError")
                  : state.filter === "event"
                    ? t("automations.sidebar.emptyGitHub")
                    : t("automations.sidebar.emptyScheduled")}
              </p>
              {!state.error && (
                <small>{t("automations.sidebar.emptyFilteredHint")}</small>
              )}
            </div>
          )
        ) : !filteredItems.length && trimmedQuery ? (
          <div className="automation-sidebar-empty">
            <p>{t("automations.sidebar.emptySearch")}</p>
            {searchedItems[0] && (
              <>
                <small>{t("automations.sidebar.emptyFilteredHint")}</small>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    // Open the first match, not the tab's first row, which the search would hide.
                    void service.select(searchedItems[0]!.id);
                    onFilterChange(otherFilter);
                  }}
                >
                  {otherFilter === "event"
                    ? t("automations.page.filterGitHub")
                    : t("automations.page.filterScheduled")}
                </Button>
              </>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSearchQuery("")}
            >
              {t("common.actions.clear")}
            </Button>
          </div>
        ) : (
          <ul
            className="automation-rule-list"
            aria-busy={state.loading}
            onKeyDown={(event) => {
              if (
                event.defaultPrevented || isImeKeyboardEvent(event) || editing ||
                filteredItems.length === 0 ||
                // Keys from a row's menu and its confirmation bubble up here too.
                !(event.target instanceof Element && event.target.closest(".automation-rule-row")) ||
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                (event.key !== "ArrowDown" && event.key !== "ArrowUp")
              ) {
                return;
              }
              event.preventDefault();
              const delta = event.key === "ArrowDown" ? 1 : -1;
              const focusedIndex = filteredItems.findIndex(
                (entry) => rowRefs.current.get(entry.id) === document.activeElement,
              );
              const selectedIndex = filteredItems.findIndex(
                (entry) => entry.id === state.selectedId,
              );
              const baseIndex = focusedIndex >= 0 ? focusedIndex : selectedIndex;
              const nextIndex =
                baseIndex < 0
                  ? delta > 0
                    ? 0
                    : filteredItems.length - 1
                  : (baseIndex + delta + filteredItems.length) % filteredItems.length;
              const target = filteredItems[nextIndex];
              if (!target) return;
              rowRefs.current.get(target.id)?.focus();
              handleSelect(target.id);
            }}
          >
            {filteredItems.map((item) => {
              const Icon = item.triggers.every((trigger) => trigger.type === "github")
                ? GitHubBrandIcon
                : RecentLinedIcon;
              const selected =
                state.selectedId === item.id || state.draft?.id === item.id;
              const itemRunning =
                runningSet.has(item.id) ||
                (state.pending?.action === "run" && state.pending.id === item.id) ||
                service.isRunningCommand(item.id);
              const enabled = item.state === "enabled";
              const resyncing = state.resyncingIds.includes(item.id);
              const syncPending = item.syncState === "pending" || resyncing;
              const syncFailed = !syncPending && item.syncState === "failed";
              const subtitle = triggerListSummary(item.triggers, locale);
              const statusLabel = syncFailed
                ? t("automations.status.syncFailed")
                : !enabled
                  ? t("automations.status.paused")
                  : syncPending
                    ? t("automations.status.syncPending")
                    : itemRunning
                      ? t("automations.status.running")
                      : t("automations.status.enabled");
              return (
                <li
                  key={item.id}
                  className="automation-rule-item"
                  data-selected={selected || undefined}
                  data-paused={!enabled || undefined}
                  data-disabled={editing || undefined}
                >
                  <Hint reason={blocked}>
                    <OverflowTooltip
                      disabled={Boolean(blocked)}
                      targetSelector=".automation-rule-text > :is(strong, small)"
                      contentClassName="flex-col items-start gap-0 rounded-[var(--radius-card)]"
                      label={
                        <>
                          <span>{item.title}</span>
                          <span>{subtitle}</span>
                        </>
                      }
                    >
                      <button
                        ref={(node) => {
                          if (node) rowRefs.current.set(item.id, node);
                          else rowRefs.current.delete(item.id);
                        }}
                        type="button"
                        className="automation-rule-row"
                        aria-pressed={selected}
                        aria-busy={itemRunning || undefined}
                        aria-controls="automation-workspace"
                        disabled={editing}
                        onMouseEnter={() => onPreloadRule?.(item.id)}
                        onFocus={() => onPreloadRule?.(item.id)}
                        onPointerDown={() => onPreloadRule?.(item.id)}
                        onClick={() => handleSelect(item.id)}
                      >
                        <span
                          className="automation-icon-badge automation-icon-badge--xs"
                          aria-hidden
                        >
                          <Icon size={14} />
                        </span>
                        <span className="automation-rule-text">
                          <strong>{item.title}</strong>
                          <small>{subtitle}</small>
                          <span className="sr-only">{statusLabel}</span>
                        </span>
                      </button>
                    </OverflowTooltip>
                  </Hint>
                  <div className="automation-rule-slot">
                    {syncFailed ? (
                      <span className="automation-rule-status-view" aria-hidden>
                        <StatusBadge
                          size="sm"
                          tone="err"
                          label={t("automations.status.syncFailed")}
                        />
                      </span>
                    ) : !enabled ? (
                      <span className="automation-rule-status-view" aria-hidden>
                        <StatusBadge size="sm" tone="idle" label={t("automations.status.paused")} />
                      </span>
                    ) : null}
                    <AutomationRowMenu
                      item={item}
                      disabled={editing}
                      onOpen={handleSelect}
                      onRevealRun={onRevealRun}
                      onAskAssistant={onAskAssistant}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {state.nextPageToken && (
          <Button
            className="automation-load-more"
            variant="ghost"
            size="sm"
            disabled={state.loading || editing}
            onClick={() => void service.loadMore()}
          >
            {state.loading && <Spinner size={14} />}
            {t("automations.sidebar.loadMore")}
          </Button>
        )}
      </div>
    </aside>
  );
}
