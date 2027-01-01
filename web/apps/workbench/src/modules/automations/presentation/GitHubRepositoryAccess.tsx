import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { useComposedInputValue } from "@dokod/ui-react-hooks";
import { Badge } from "@dokod/ui-system/components/badge";
import { Button } from "@dokod/ui-system/components/button";
import { Input } from "@dokod/ui-system/components/input";
import { menuItemIndicatorClassName } from "@dokod/ui-system/components/menu-surface";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@dokod/ui-system/components/popover";
import {
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  GitHubBrandIcon,
  SearchIcon,
} from "@dokod/ui-system/icons/system-icons";
import { cn, isImeKeyboardEvent, preventImeSubmit } from "@dokod/ui-system/utils";
import { playUiSound } from "@dokod/ui-system/sound";
import type { GitHubRepository } from "@dokod/sdk";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { Problem, useAutomations } from "./shared";

const optionItemClassName =
  "type-small relative flex min-h-[var(--control-md)] w-full cursor-pointer scroll-my-1 items-center rounded-[var(--radius-control)] px-[var(--space-3)] py-1.5 pr-9 text-left text-[var(--text-primary)] outline-hidden transition-colors duration-200 select-none data-[active=true]:bg-[var(--transparency-hover)]";

const POPOVER_TABBABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getPopoverTabbables(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(
    container.querySelectorAll<HTMLElement>(POPOVER_TABBABLE_SELECTOR),
  ).filter((element) => {
    if (element.tabIndex < 0) return false;
    if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    return true;
  });
}

function formatRepositoryLabel(
  t: DokodTranslateFn,
  repo: GitHubRepository,
  enabled: boolean,
): string {
  return enabled
    ? t("automations.github.repoEnabledLabel", { name: repo.fullName })
    : repo.fullName;
}

function GitHubRepositorySearchField({
  inputRef,
  ariaLabel,
  placeholder,
  clearLabel,
  listboxId,
  activeOptionId,
  value,
  onCommit,
  onKeyDown,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  ariaLabel: string;
  placeholder: string;
  clearLabel: string;
  listboxId: string;
  activeOptionId: string | undefined;
  value: string;
  onCommit(next: string): void;
  onKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void;
}) {
  const searchInput = useComposedInputValue({ value, onCommit });
  const clearingCompositionRef = useRef(false);
  const clearingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasDraft = searchInput.value.length > 0;

  const clearClearingGuard = () => {
    clearingCompositionRef.current = false;
    if (clearingTimerRef.current !== null) {
      clearTimeout(clearingTimerRef.current);
      clearingTimerRef.current = null;
    }
  };

  useEffect(() => clearClearingGuard, []);

  return (
    <div className="relative shrink-0">
      <SearchIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-[var(--text-tertiary)]"
      />
      <Input
        ref={inputRef}
        role="combobox"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-controls={listboxId}
        aria-expanded
        aria-activedescendant={activeOptionId}
        autoComplete="off"
        data-slot="combobox-search"
        className={cn(
          "type-small h-[var(--control-md)] w-full rounded-[var(--radius-control)] pl-8",
          hasDraft ? "pr-8" : "pr-3",
        )}
        placeholder={placeholder}
        value={searchInput.value}
        onChange={(event) => {
          if (clearingCompositionRef.current) {
            if (inputRef.current && inputRef.current.value !== "") {
              inputRef.current.value = "";
            }
            return;
          }
          searchInput.onChange(event);
        }}
        onCompositionStart={() => {
          clearClearingGuard();
          searchInput.onCompositionStart();
        }}
        onCompositionEnd={(event) => {
          if (clearingCompositionRef.current) {
            if (inputRef.current && inputRef.current.value !== "") {
              inputRef.current.value = "";
            }
            return;
          }
          searchInput.onCompositionEnd(event);
        }}
        onBlur={(event) => {
          if (clearingCompositionRef.current) {
            return;
          }
          searchInput.onBlur(event);
        }}
        onKeyDown={(event) => {
          clearClearingGuard();
          onKeyDown(event);
        }}
      />
      {hasDraft ? (
        <QuickTooltip label={clearLabel}>
          <button
            type="button"
            aria-label={clearLabel}
            className="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[var(--radius-control)] text-[var(--text-tertiary)] transition-colors hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)]"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              const wasComposing = searchInput.isComposing;
              searchInput.clearValue();
              if (wasComposing && inputRef.current) {
                clearClearingGuard();
                clearingCompositionRef.current = true;
                inputRef.current.value = "";
                inputRef.current.blur();
                clearingTimerRef.current = setTimeout(() => {
                  clearingTimerRef.current = null;
                  clearingCompositionRef.current = false;
                }, 0);
                inputRef.current.focus();
                return;
              }
              inputRef.current?.focus();
            }}
          >
            <CloseIcon className="size-3.5" />
          </button>
        </QuickTooltip>
      ) : null}
    </div>
  );
}

function GitHubRepositoryPicker({
  repositories,
  enabledIds,
  selectedId,
  hasMore,
  loadingMore,
  onSelect,
  onLoadMore,
}: {
  repositories: readonly GitHubRepository[];
  enabledIds: ReadonlySet<string>;
  selectedId: string;
  hasMore: boolean;
  loadingMore: boolean;
  onSelect: (repositoryId: string) => void;
  onLoadMore: () => void;
}) {
  const { t, locale } = useDokodI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const listboxId = useId();
  const popoverContentRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const previousHasMoreRef = useRef(hasMore);

  useEffect(() => {
    const hadMore = previousHasMoreRef.current;
    previousHasMoreRef.current = hasMore;
    if (!open || !hadMore || hasMore) return;
    const container = popoverContentRef.current;
    if (
      container &&
      typeof document !== "undefined" &&
      (!document.activeElement || !container.contains(document.activeElement))
    ) {
      searchInputRef.current?.focus({ preventScroll: true });
    }
  }, [hasMore, open]);

  const handlePopoverKeyDown = (
    event: React.KeyboardEvent<HTMLDivElement>,
  ) => {
    if (event.key !== "Tab" || isImeKeyboardEvent(event)) return;
    const tabbables = getPopoverTabbables(popoverContentRef.current);
    if (tabbables.length === 0) return;
    const active =
      typeof document !== "undefined"
        ? (document.activeElement as HTMLElement | null)
        : null;
    const first = tabbables[0]!;
    const last = tabbables[tabbables.length - 1]!;
    if (event.shiftKey) {
      if (!active || active === first || !tabbables.includes(active)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (!active || active === last || !tabbables.includes(active)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  };

  const selected = repositories.find((repo) => repo.repositoryId === selectedId);

  const { groups, orderedRepos } = useMemo(() => {
    const tokens = query
      .trim()
      .toLocaleLowerCase(locale)
      .split(/\s+/)
      .filter(Boolean);
    const filtered = tokens.length
      ? repositories.filter((repo) => {
          const haystack = formatRepositoryLabel(
            t,
            repo,
            enabledIds.has(repo.repositoryId),
          ).toLocaleLowerCase(locale);
          return tokens.every((token) => haystack.includes(token));
        })
      : repositories;

    const grouped = new Map<string, GitHubRepository[]>();
    for (const repo of filtered) {
      const owner = repo.fullName.split("/")[0];
      const list = grouped.get(owner);
      if (list) list.push(repo);
      else grouped.set(owner, [repo]);
    }

    const entries = Array.from(grouped.entries());
    const ordered: GitHubRepository[] = [];
    for (const [, repos] of entries) {
      ordered.push(...repos);
    }
    return { groups: entries, orderedRepos: ordered };
  }, [enabledIds, locale, query, repositories, t]);

  const indexById = useMemo(
    () => new Map(orderedRepos.map((repo, index) => [repo.repositoryId, index])),
    [orderedRepos],
  );

  const clampedActiveIndex = Math.min(
    activeIndex,
    Math.max(orderedRepos.length - 1, 0),
  );
  const activeOptionId = orderedRepos[clampedActiveIndex]
    ? `${listboxId}-${clampedActiveIndex}`
    : undefined;

  const scrollOptionIntoView = (index: number) => {
    listboxRef.current?.ownerDocument
      .getElementById(`${listboxId}-${index}`)
      ?.scrollIntoView({ block: "nearest" });
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    setQuery("");
    if (nextOpen) {
      const initialIndex = selectedId ? (indexById.get(selectedId) ?? 0) : 0;
      setActiveIndex(initialIndex);
    } else {
      setActiveIndex(0);
    }
  };

  const commitSelection = (repositoryId: string) => {
    onSelect(repositoryId);
    setOpen(false);
    setQuery("");
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (isImeKeyboardEvent(event)) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!orderedRepos.length) return;
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next =
        (orderedRepos.length + clampedActiveIndex + delta) %
        orderedRepos.length;
      setActiveIndex(next);
      scrollOptionIntoView(next);
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      if (!orderedRepos.length) return;
      const next = event.key === "Home" ? 0 : orderedRepos.length - 1;
      setActiveIndex(next);
      scrollOptionIntoView(next);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const target = orderedRepos[clampedActiveIndex];
      if (target) commitSelection(target.repositoryId);
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("automations.github.repoPickerAria")}
          aria-expanded={open}
          aria-haspopup="listbox"
          data-slot="combobox-trigger"
          className={cn(
            "automation-picker type-small flex h-[var(--control-lg)] w-full min-w-0 cursor-pointer items-center justify-between gap-[var(--space-2)] rounded-[var(--radius-input)] border border-[var(--border-1)] bg-[var(--background)] px-[var(--space-3)] font-normal text-[var(--text-primary)] transition-[background-color,border-color,box-shadow,color] duration-200 outline-none select-none focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)] disabled:cursor-not-allowed disabled:border-[var(--border-2)] disabled:bg-[var(--transparency-block)] disabled:text-[var(--text-disabled)]",
            "[&[data-state=open]>svg]:rotate-180 [&>svg]:transition-transform [&>svg]:duration-200",
          )}
        >
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-left",
              !selected && "text-[var(--text-placeholder)]",
            )}
          >
            {selected
              ? formatRepositoryLabel(
                  t,
                  selected,
                  enabledIds.has(selected.repositoryId),
                )
              : t("automations.github.repoPickerPlaceholder")}
          </span>
          <ChevronDownIcon className="pointer-events-none size-4 shrink-0 text-current" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        ref={popoverContentRef}
        align="start"
        sideOffset={8}
        mobilePresentation="anchored"
        className="w-[var(--radix-popover-trigger-width)] min-w-60 gap-0 border-0 p-[var(--space-1)] shadow-[var(--shadow-panel)]"
        onKeyDown={handlePopoverKeyDown}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          searchInputRef.current?.focus();
          if (selectedId) {
            const selectedIndex = indexById.get(selectedId);
            if (selectedIndex !== undefined) {
              requestAnimationFrame(() => scrollOptionIntoView(selectedIndex));
            }
          }
        }}
      >
        <GitHubRepositorySearchField
          inputRef={searchInputRef}
          ariaLabel={t("automations.github.repoSearchAria")}
          placeholder={t("automations.github.repoSearchPlaceholder")}
          clearLabel={t("automations.github.clearSearchAria")}
          listboxId={listboxId}
          activeOptionId={activeOptionId}
          value={query}
          onCommit={(nextQuery) => {
            setQuery(nextQuery);
            setActiveIndex(0);
          }}
          onKeyDown={handleSearchKeyDown}
        />
        <div
          ref={listboxRef}
          id={listboxId}
          role="listbox"
          aria-label={t("automations.github.repoPickerAria")}
          data-slot="combobox-listbox"
          className="mt-[var(--space-1)] flex max-h-72 flex-col gap-0.5 overflow-y-auto overscroll-contain"
        >
          {groups.map(([owner, repos]) => {
            const labelId = `${listboxId}-group-${owner}`;
            return (
              <div
                key={owner}
                role="group"
                aria-labelledby={labelId}
                className="flex flex-col gap-0.5"
              >
                <div
                  id={labelId}
                  className="type-meta px-[var(--space-3)] pt-2 pb-1 text-[var(--text-tertiary)] select-none"
                >
                  {owner}
                </div>
                {repos.map((repo) => {
                  const optionIndex = indexById.get(repo.repositoryId) ?? 0;
                  const isSelected = repo.repositoryId === selectedId;
                  return (
                    <button
                      key={repo.repositoryId}
                      id={`${listboxId}-${optionIndex}`}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={isSelected}
                      data-active={optionIndex === clampedActiveIndex}
                      data-slot="combobox-item"
                      className={optionItemClassName}
                      onMouseDown={(event) => event.preventDefault()}
                      onPointerMove={() => setActiveIndex(optionIndex)}
                      onClick={() => commitSelection(repo.repositoryId)}
                    >
                      <span className="w-full truncate">
                        {formatRepositoryLabel(
                          t,
                          repo,
                          enabledIds.has(repo.repositoryId),
                        )}
                      </span>
                      {isSelected ? (
                        <span className={menuItemIndicatorClassName}>
                          <CheckIcon className="pointer-events-none" />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            );
          })}
          {!orderedRepos.length ? (
            <span className="type-meta px-[var(--space-3)] py-[var(--space-2)] text-[var(--text-tertiary)]">
              {hasMore
                ? t("automations.github.noMatchWithMore")
                : t("automations.github.noMatch")}
            </span>
          ) : null}
        </div>
        {hasMore ? (
          <div className="mt-[var(--space-1)] shrink-0 border-t border-[var(--border-1)] pt-[var(--space-1)]">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="w-full justify-center aria-disabled:cursor-not-allowed aria-disabled:text-[var(--text-disabled)]"
              aria-disabled={loadingMore || undefined}
              aria-busy={loadingMore || undefined}
              onClick={() => {
                if (!loadingMore) onLoadMore();
              }}
            >
              {loadingMore
                ? t("automations.github.loadingMore")
                : t("automations.github.loadMoreRepos")}
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

export function GitHubRepositoryAccess({
  embedded = false,
}: {
  embedded?: boolean;
} = {}) {
  const { t } = useDokodI18n();
  const { state, service } = useAutomations();
  const access = state.github.userAccess;
  const [selectedId, setSelectedId] = useState("");
  const enabledIds = useMemo(
    () =>
      new Set(
        state.github.repositories
          .filter((repo) => repo.status === "active")
          .map((repo) => repo.repositoryId),
      ),
    [state.github.repositories],
  );
  if (access.connection?.status !== "connected") {
    return (
      <p className="automation-github-help">
        {t("automations.github.authorizePrompt")}
      </p>
    );
  }
  const selected = access.repositories.find(
    (repo) => repo.repositoryId === selectedId,
  );
  const enabled = enabledIds.has(selectedId);
  return (
    <div className="automation-github-authorization">
      <div className="automation-github-access-heading">
        <strong>{t("automations.github.accessHeading")}</strong>
        {!embedded ? (
          <span>
            {t("automations.github.authorizedMeta", {
              login: access.connection.login,
            })}
          </span>
        ) : null}
      </div>
      <Problem
        message={access.error}
        retry={() => void service.refreshGitHubUser()}
      />
      {!access.repositories.length && (
        <p className="automation-github-help" role="status">
          {access.searching || access.checking
            ? t("automations.github.loadingRepos")
            : !access.error && t("automations.github.noAccessibleRepos")}
        </p>
      )}
      {!access.searching && (
        <div className="automation-github-picker-actions">
          <p className="automation-github-help">
            {t("automations.github.orgRestrictionBefore")}
            {access.connection.manageUrl ? (
              <a
                href={access.connection.manageUrl}
                target="_blank"
                rel="noreferrer"
                className="underline"
                onClick={(event) => {
                  event.preventDefault();
                  service.openGitHubManageAccess();
                }}
              >
                {t("automations.github.orgRestrictionLink")}
              </a>
            ) : (
              t("automations.github.orgRestrictionLink")
            )}
            {t("automations.github.orgRestrictionAfter")}
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void service.refreshGitHubUser()}
          >
            {t("automations.github.refreshRepos")}
          </Button>
        </div>
      )}
      {!!access.repositories.length && (
        <div className="automation-github-picker-row">
          <div className="automation-github-field">
            <GitHubRepositoryPicker
              repositories={access.repositories}
              enabledIds={enabledIds}
              selectedId={selected?.repositoryId ?? ""}
              hasMore={!!access.nextPage}
              loadingMore={access.searching}
              onSelect={setSelectedId}
              onLoadMore={() => void service.loadUserGitHubRepositories(true)}
            />
          </div>
          {selected && (
            <div className="automation-github-picker-actions">
              {enabled ? (
                <Badge variant="success">
                  {t("automations.github.eventsEnabledBadge")}
                </Badge>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={state.github.busy || !selected.admin}
                  onClick={() =>
                    void service.connectUserGitHubRepository(
                      selected.repositoryId,
                    )
                  }
                >
                  <GitHubBrandIcon aria-hidden size={14} />
                  {selected.admin
                    ? t("automations.github.enableEventsButton")
                    : t("automations.github.adminRequiredButton")}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {selected && !selected.private && (
        <p className="automation-github-help">
          {t("automations.github.publicRepoNote")}
        </p>
      )}
      {selected && (
        <details className="automation-github-execution-note automation-github-preview-disclosure">
          <summary onClick={(event) => playUiSound("tick", { event })}>
            {t("automations.github.previewFileSummary")}
          </summary>
          <GitHubFilePreview
            key={selected.repositoryId}
            repository={selected}
          />
        </details>
      )}
    </div>
  );
}

function GitHubFilePreview({ repository }: { repository: GitHubRepository }) {
  const { t } = useDokodI18n();
  const { state, service } = useAutomations();
  const [path, setPath] = useState("");
  const [ref, setRef] = useState("");
  const file = state.github.userAccess.file;
  const result = file?.repositoryId === repository.repositoryId ? file : null;
  return (
    <form
      className="automation-github-file"
      onKeyDown={preventImeSubmit}
      onSubmit={(event) => {
        event.preventDefault();
        if (path)
          void service.readUserGitHubFile(repository.repositoryId, path, ref);
      }}
    >
      <div className="automation-github-installation">
        <label className="automation-github-field">
          <span>{t("automations.github.filePathLabel")}</span>
          <Input
            value={path}
            onChange={(event) => setPath(event.target.value)}
            placeholder={t("automations.github.filePathPlaceholder")}
            required
          />
        </label>
        <label className="automation-github-field">
          <span>{t("automations.github.fileRefLabel")}</span>
          <Input
            value={ref}
            onChange={(event) => setRef(event.target.value)}
            placeholder={
              repository.defaultBranch ||
              t("automations.github.defaultBranchPlaceholder")
            }
          />
        </label>
        <div className="automation-inline">
          <Button
            type="submit"
            size="sm"
            variant="outline"
            className="automation-github-surface-button"
            disabled={!path || result?.status === "loading"}
          >
            {result?.status === "loading"
              ? t("automations.github.readingFile")
              : t("automations.github.viewFile")}
          </Button>
        </div>
      </div>
      {result?.status === "error" && <Problem message={result.error} />}
      {result?.status === "ready" &&
        (result.text === null ? (
          <p className="automation-github-help" role="status">
            {t("automations.github.binaryPreviewUnsupported")}
          </p>
        ) : (
          <pre aria-label={result.path}>{result.text}</pre>
        ))}
    </form>
  );
}
