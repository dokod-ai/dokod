import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { fieldTriggerClassName } from "@dokod/ui-system/components/form-field";
import { SearchInput } from "@dokod/ui-system/components/search-input";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { ChevronDownIcon, LockFilledIcon, RefreshIcon } from "@dokod/ui-system/icons/system-icons";
import { toast } from "@dokod/ui-system/components/sonner";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { ComposerModelBrandIcon } from "../../../shared/chat/ModelBrandIcon";
import type { ExtraUsageRefresh } from "../../agent-management/contract";
import {
  distinctModelLabels,
  formatCompactModelLabel,
  formatVersionedModelLabel,
  isModelAlias,
  shortModelLabel,
} from "../../../shared/chat/compactModelLabel";
import { ModelLabel } from "../../../shared/chat/ModelLabel";
import { ModelSourcePromptPanel, ModelSourceTabs, resolveActiveModelSourceTab, type ModelSourcePrompt } from "../../../shared/chat/ModelSourceTabs";

const OPAQUE_SOURCE_ID_RE =
  /^(?:[0-9a-f]{24,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

function sanitizeSourceLabel(label: string | undefined, modelSourceId: string): string | undefined {
  const trimmed = label?.trim() ?? "";
  if (!trimmed || trimmed === modelSourceId || OPAQUE_SOURCE_ID_RE.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

export interface AssistantModelGroupOption {
  readonly value: string;
  readonly label: string;
  readonly kind?: string;
  readonly defaultModelId?: string;
  readonly models: readonly {
    readonly value: string;
    readonly label: string;
    /** Versioned model an alias ID currently stands for. */
    readonly resolvedModel?: string;
    /** Needs the account's extra usage: "off" is locked, "on" is billed on top of the plan. */
    readonly extraUsage?: "off" | "on";
  }[];
  readonly loading: boolean;
  readonly error?: string;
  readonly prompt?: ModelSourcePrompt;
}

/** A model's full name; the list shows it without the vendor. */
function modelName(model: AssistantModelGroupOption["models"][number]): string {
  return formatVersionedModelLabel(model.label, model.value, model.resolvedModel);
}

function searchableNames(model: AssistantModelGroupOption["models"][number]) {
  const compact = formatVersionedModelLabel(model.label, model.value, model.resolvedModel, formatCompactModelLabel);
  return [modelName(model), compact, model.label, model.value];
}

/** What the user confirms after the menu closed: paying for a model, or waking the computer to read the usage. */
type PendingConfirm =
  | { readonly kind: "pay"; readonly sourceId: string; readonly modelId: string; readonly model: string }
  | { readonly kind: "wake"; readonly sourceId: string };

/** Only an API key's endpoint can serve models it does not list; an official account runs its own catalog. */
function acceptsModelId(group: AssistantModelGroupOption): boolean {
  return group.kind === "api" && Boolean(group.value) && !group.prompt;
}

/** Stands for the model ID the user typed, which no listed model can have. */
const TYPED_MODEL = "";

const MENU_SIDE_OFFSET = 8;
const MENU_COLLISION_PADDING = 12;
const PREFERRED_MIN_BOTTOM_SPACE = 260;

/**
 * Prefer opening upward when the space below the trigger is too tight for the
 * search bar + several model rows and there is more room above. This avoids
 * Radix Popper locking onto `side="bottom"` with a tiny `available-height`
 * while async model catalogs are still loading (or after search filtering).
 */
function resolvePreferredSide(trigger: HTMLElement | null): "top" | "bottom" {
  if (!trigger || typeof window === "undefined") return "bottom";
  const rect = trigger.getBoundingClientRect();
  const margin = MENU_SIDE_OFFSET + MENU_COLLISION_PADDING;
  const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - margin);
  const spaceAbove = Math.max(0, rect.top - margin);
  return spaceBelow < PREFERRED_MIN_BOTTOM_SPACE && spaceAbove > spaceBelow ? "top" : "bottom";
}

function choiceKey(sourceId: string, modelId: string): string {
  return JSON.stringify([sourceId, modelId]);
}

export function AssistantModelPicker({
  agentKey,
  groups,
  modelSourceId,
  modelId,
  modelLabel,
  modelLabelLoading = false,
  sourceLabel,
  compactTrigger = false,
  tooltipNote,
  catalogError,
  loading,
  disabled,
  openRequested = false,
  onConsumeOpenRequest,
  requestedTab = null,
  onConsumeRequestedTab,
  onPreload,
  onOpen,
  onRefresh,
  onRefreshExtraUsage,
  onSelect,
  onManageSources,
  ariaLabel,
  triggerClassName = fieldTriggerClassName,
}: {
  agentKey?: string;
  groups: readonly AssistantModelGroupOption[];
  modelSourceId: string;
  modelId: string;
  modelLabel: string;
  modelLabelLoading?: boolean;
  sourceLabel?: string;
  compactTrigger?: boolean;
  tooltipNote?: string;
  catalogError?: string;
  loading: boolean;
  disabled: boolean;
  openRequested?: boolean;
  onConsumeOpenRequest?: () => void;
  /** Optional source `value` or `kind` (e.g. `"official_subscription"`) preferred until the user switches tabs or closes the picker. */
  requestedTab?: string | null;
  onConsumeRequestedTab?: () => void;
  onPreload?(): void;
  onOpen(): void;
  onRefresh(modelSourceId?: string): void;
  /** Reads whether the source's account has turned on extra usage, then its models again. */
  onRefreshExtraUsage(modelSourceId: string, wakeConfirmed: boolean): Promise<ExtraUsageRefresh>;
  onSelect(modelSourceId: string, modelId: string): void;
  onManageSources?(): void;
  ariaLabel?: string;
  triggerClassName?: string;
}) {
  const { t } = useDokodI18n();
  const [open, setOpen] = useState(false);
  const [preferredSide, setPreferredSide] = useState<"top" | "bottom">("bottom");
  const [query, setQuery] = useState("");
  const [selectedTab, setSelectedTab] = useState<string | null>(null);
  /** The model that Enter picks, once the arrow keys or the pointer moved it off its default. */
  const [movedChoice, setMovedChoice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<PendingConfirm | null>(null);
  const [refreshingExtraUsage, setRefreshingExtraUsage] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const choiceIdPrefix = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const preloadedRef = useRef(false);
  const preloadKey = `${agentKey ?? ""}:${modelSourceId}`;
  const preloadKeyRef = useRef(preloadKey);
  if (preloadKeyRef.current !== preloadKey) {
    preloadKeyRef.current = preloadKey;
    preloadedRef.current = false;
  }
  useEffect(() => {
    setSelectedTab(null);
  }, [preloadKey]);
  useEffect(() => {
    if (catalogError) preloadedRef.current = false;
  }, [catalogError]);
  const changeQuery = (next: string) => {
    setQuery(next);
    setMovedChoice(null);
  };
  const typedModelId = query.trim();
  const search = typedModelId.toLocaleLowerCase();
  const labels = useMemo(() => distinctModelLabels(groups.flatMap(group => group.models.map(modelName))), [groups]);
  const visibleName = (name: string) => labels.get(name) ?? shortModelLabel(name);
  const useTabs = !search && groups.length > 1;
  const activeTab = resolveActiveModelSourceTab(groups, selectedTab, modelSourceId, requestedTab);
  const visibleGroups = useTabs
    ? groups.filter(group => group.value === activeTab)
    : groups
        .filter(group => !group.prompt || !search)
        .map(group => ({
          ...group,
          models: group.label.toLocaleLowerCase().includes(search)
            ? group.models
            : group.models.filter(model =>
                [...searchableNames(model), model.resolvedModel].join(" ")
                  .toLocaleLowerCase()
                  .includes(search),
              ),
        }))
        .filter(group => !search || acceptsModelId(group) || group.label.toLocaleLowerCase().includes(search) || group.models.length > 0);
  const offersTypedModelId = (group: AssistantModelGroupOption) =>
    Boolean(search) &&
    acceptsModelId(group) &&
    !group.models.some(model =>
      searchableNames(model)
        .some(name => name.toLocaleLowerCase() === search),
    );
  const showLoadingSpinner = useDelayedLoading(open && loading, 120);
  const anyVisibleGroupLoading = visibleGroups.some((group) => !group.prompt && group.loading);
  const visibleModelCount = visibleGroups.reduce((sum, group) => sum + group.models.length, 0);
  const showGroupLoadingSpinner = useDelayedLoading(open && anyVisibleGroupLoading, 120);
  const prevOpenForScrollRef = useRef(false);

  const choices = (open ? visibleGroups : []).flatMap(group =>
    group.prompt
      ? []
      : [
          ...group.models.filter(model => model.extraUsage !== "off").map(model => ({ key: choiceKey(group.value, model.value), sourceId: group.value, modelId: model.value })),
          ...(offersTypedModelId(group)
            ? [{ key: choiceKey(group.value, TYPED_MODEL), sourceId: group.value, modelId: typedModelId, typed: true }]
            : []),
        ],
  );
  const choiceIndexes = new Map(choices.map((choice, index) => [choice.key, index]));
  const activeChoice =
    choices.find(choice => choice.key === movedChoice) ??
    (search
      // A custom ID offered by multiple API sources needs an explicit source choice.
      ? choices.find(choice => !("typed" in choice)) ?? (choices.length === 1 ? choices[0] : undefined)
      : choices.find(choice => choice.sourceId === modelSourceId && choice.modelId === modelId) ?? choices[0]);
  const choiceId = (key: string) => `${choiceIdPrefix}${choiceIndexes.get(key)}`;
  const moveChoice = (step: 1 | -1) => {
    if (!choices.length) return;
    const index = activeChoice ? choices.indexOf(activeChoice) : step > 0 ? -1 : 0;
    const next = choices[(index + step + choices.length) % choices.length]!;
    setMovedChoice(next.key);
    document.getElementById(choiceId(next.key))?.scrollIntoView({ block: "nearest" });
  };
  /** The search field keeps the focus, so the menu's own focus on hover is replaced by the active choice. */
  const choiceProps = (key: string) => ({
    id: choiceId(key),
    "data-highlighted": activeChoice?.key === key ? "" : undefined,
    onPointerMove: (event: PointerEvent) => {
      event.preventDefault();
      if (event.movementX || event.movementY) setMovedChoice(key);
    },
    onPointerLeave: (event: PointerEvent) => event.preventDefault(),
  });

  /** A locked row takes no choice, and must not take the focus from the search field either. */
  const lockedRowProps = {
    onPointerMove: (event: PointerEvent) => event.preventDefault(),
    onPointerLeave: (event: PointerEvent) => event.preventDefault(),
  };

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => searchInputRef.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    const wasOpen = prevOpenForScrollRef.current;
    prevOpenForScrollRef.current = open;
    if (!open || search || !modelId || anyVisibleGroupLoading) return;
    if (useTabs && activeTab !== modelSourceId) return;
    let innerFrame = 0;
    const outerFrame = window.requestAnimationFrame(() => {
      const scrollToChecked = () => {
        const container = listRef.current;
        if (!container) return;
        const checked = container.querySelector<HTMLElement>('[data-state="checked"]');
        if (!checked) return;
        const containerRect = container.getBoundingClientRect();
        const itemRect = checked.getBoundingClientRect();
        const targetTop =
          container.scrollTop +
          (itemRect.top - containerRect.top) -
          (container.clientHeight - itemRect.height) / 2;
        const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
        const clampedTop = Math.max(0, Math.min(maxScroll, targetTop));
        const instant = !wasOpen || prefersReducedMotion();
        if (!instant && typeof container.scrollTo === "function") {
          container.scrollTo({ top: clampedTop, behavior: "smooth" });
        } else {
          container.scrollTop = clampedTop;
        }
      };
      if (!wasOpen) {
        innerFrame = window.requestAnimationFrame(scrollToChecked);
      } else {
        scrollToChecked();
      }
    });
    return () => {
      window.cancelAnimationFrame(outerFrame);
      if (innerFrame) window.cancelAnimationFrame(innerFrame);
    };
  }, [open, search, useTabs, activeTab, modelSourceId, modelId, anyVisibleGroupLoading, visibleModelCount]);

  useEffect(() => {
    if (!openRequested || disabled) return;
    const frame = window.requestAnimationFrame(() => {
      setPreferredSide(resolvePreferredSide(triggerRef.current));
      setSelectedTab(null);
      setOpen(true);
      changeQuery("");
      if (!preloadedRef.current) {
        preloadedRef.current = true;
        onOpen();
      }
      onConsumeOpenRequest?.();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [openRequested, disabled, onConsumeOpenRequest, onOpen]);

  const triggerPreload = () => {
    if (disabled || open || loading || preloadedRef.current) return;
    preloadedRef.current = true;
    (onPreload ?? onOpen)();
  };

  const handleOpenChange = (next: boolean) => {
    if (next) setPreferredSide(resolvePreferredSide(triggerRef.current));
    setOpen(next);
    changeQuery("");
    setSelectedTab(null);
    if (next) {
      if (!preloadedRef.current) {
        preloadedRef.current = true;
        onOpen();
      }
    } else {
      preloadedRef.current = false;
      onConsumeRequestedTab?.();
    }
  };

  const selectModel = (sourceId: string, nextModelId: string) => {
    const model = groups.find(group => group.value === sourceId)?.models.find(item => item.value === nextModelId);
    if (model?.extraUsage === "off") return;
    handleOpenChange(false);
    if (model?.extraUsage === "on" && (sourceId !== modelSourceId || nextModelId !== modelId))
      setConfirming({ kind: "pay", sourceId, modelId: nextModelId, model: modelName(model) });
    else onSelect(sourceId, nextModelId);
  };

  const refreshExtraUsage = async (sourceId: string, wakeConfirmed: boolean) => {
    if (refreshingExtraUsage) return;
    setRefreshingExtraUsage(true);
    try {
      const result = await onRefreshExtraUsage(sourceId, wakeConfirmed);
      if (result === "needs-wake") {
        handleOpenChange(false);
        setConfirming({ kind: "wake", sourceId });
        return;
      }
      // The button just pressed is gone or was disabled, so the open menu's search field takes the focus back.
      searchInputRef.current?.focus({ preventScroll: true });
      if (result === "unlocked") toast.success(t("assistant.settings.modelConfig.extraUsageUnlocked"));
      else if (result === "locked") toast.info(t("assistant.settings.modelConfig.extraUsageStillOff"));
      else toast.error(t("assistant.settings.modelConfig.extraUsageRefreshFailed"));
    } finally {
      setRefreshingExtraUsage(false);
    }
  };

  const confirm = () => {
    if (!confirming) return;
    setConfirming(null);
    if (confirming.kind === "pay") onSelect(confirming.sourceId, confirming.modelId);
    else void refreshExtraUsage(confirming.sourceId, true);
  };

  const handleSelectTab = (value: string) => {
    setSelectedTab(value);
    searchInputRef.current?.focus({ preventScroll: true });
    setMovedChoice(null);
    onConsumeRequestedTab?.();
    if (value !== modelSourceId && listRef.current) listRef.current.scrollTop = 0;
  };

  const safeSourceLabel = sanitizeSourceLabel(sourceLabel, modelSourceId);
  const followedModel = (model: { readonly value: string; readonly resolvedModel?: string } | undefined) =>
    model?.resolvedModel && isModelAlias(model.value) ? model.resolvedModel : undefined;
  const selectedGroup = groups.find(group => group.value === modelSourceId);
  const selectedModel = selectedGroup?.models.find(model => model.value === modelId);
  const selectedFollowedModel = followedModel(selectedModel);
  const selectedLockedNote = selectedModel?.extraUsage === "off"
    ? t("assistant.settings.modelConfig.extraUsageLocked", { models: modelName(selectedModel) })
    : "";
  const custom = Boolean(modelId) && selectedGroup?.kind === "api" && !selectedModel;
  const displayModelLabel = modelLabelLoading ? "" : custom ? modelId : modelId
    ? formatVersionedModelLabel(modelLabel, modelId, selectedFollowedModel)
    : modelLabel;
  const triggerName = modelId && !custom ? visibleName(displayModelLabel) : displayModelLabel;
  const triggerAria = ariaLabel ?? t("assistant.settings.modelConfig.selectModelAria");
  const baseTooltip = safeSourceLabel
    ? `${displayModelLabel} (${safeSourceLabel})`
    : displayModelLabel;
  const followsLatest = t("assistant.settings.modelConfig.followsLatestVersion");
  const triggerTooltip = [
    baseTooltip,
    selectedFollowedModel ? `${selectedFollowedModel} (${followsLatest})` : "",
    selectedLockedNote,
    tooltipNote,
  ].filter(Boolean).join(" — ");

  return (
    <>
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <OverflowTooltip
        label={triggerTooltip}
        disabled={open || modelLabelLoading}
        targetSelector=".truncate"
        alwaysShow={triggerName !== displayModelLabel || Boolean(tooltipNote) || Boolean(selectedLockedNote) || Boolean(selectedFollowedModel) || (compactTrigger && Boolean(safeSourceLabel))}
      >
        <DropdownMenuTrigger
          asChild
          disabled={disabled}
          onMouseEnter={triggerPreload}
          onPointerDown={triggerPreload}
        >
          <button
            ref={triggerRef}
            type="button"
            className={triggerClassName}
            aria-label={modelId && displayModelLabel ? [triggerAria, displayModelLabel].join(", ") : triggerAria}
            aria-busy={modelLabelLoading || undefined}
          >
            <span className={`flex min-w-0 flex-1 items-center ${compactTrigger ? "gap-1.5" : "gap-2"}`}>
              {modelId ? (
                <ComposerModelBrandIcon
                  value={modelId}
                  label={modelLabel}
                  className={compactTrigger ? "size-3.5" : "size-4"}
                />
              ) : null}
              {modelLabelLoading ? (
                <Skeleton className="h-2.5 w-16 min-w-0" />
              ) : (
                <ModelLabel className="min-w-0 truncate" label={displayModelLabel} display={triggerName} title={null} />
              )}
              {selectedLockedNote ? (
                <LockFilledIcon role="img" aria-label={selectedLockedNote} className="size-3 shrink-0 text-[var(--text-tertiary)]" />
              ) : null}
              {!compactTrigger && safeSourceLabel ? (
                <span className="min-w-0 shrink-[2] truncate rounded bg-[var(--transparency-block)] px-1.5 py-0.5 text-[11px] leading-tight text-[var(--text-tertiary)]">
                  {safeSourceLabel}
                </span>
              ) : null}
            </span>
            <ChevronDownIcon aria-hidden className={compactTrigger ? "size-3 shrink-0 opacity-60" : "size-3.5 shrink-0 opacity-60"} />
          </button>
        </DropdownMenuTrigger>
      </OverflowTooltip>
      <DropdownMenuContent
        align="start"
        side={preferredSide}
        sideOffset={MENU_SIDE_OFFSET}
        collisionPadding={MENU_COLLISION_PADDING}
        className="w-[360px] max-w-[calc(100vw-32px)] gap-0 overflow-hidden p-0"
        onEscapeKeyDown={(event) => {
          if (isImeKeyboardEvent(event)) {
            event.preventDefault();
            return;
          }
          if (query) {
            event.preventDefault();
            changeQuery("");
            searchInputRef.current?.focus();
          }
        }}
      >
        <div
          className={
            useTabs
              ? "flex shrink-0 items-center gap-1.5 px-2 pt-2 pb-1.5"
              : "flex shrink-0 items-center gap-1.5 border-b border-[var(--border-1)] p-2"
          }
        >
          <SearchInput
            ref={searchInputRef}
            size="sm"
            containerClassName="min-w-0 flex-1"
            aria-label={t("assistant.settings.modelConfig.searchModelsAria")}
            placeholder={t(
              visibleGroups.some(acceptsModelId)
                ? "assistant.settings.modelConfig.searchOrEnterModelIdPlaceholder"
                : "assistant.settings.modelConfig.searchModelsPlaceholder",
            )}
            clearLabel={t("common.actions.clear")}
            value={query}
            onValueChange={changeQuery}
            aria-activedescendant={activeChoice ? choiceId(activeChoice.key) : undefined}
            onKeyDown={(event) => {
              if (event.key === "Escape") return;
              event.stopPropagation();
              if (isImeKeyboardEvent(event)) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                moveChoice(event.key === "ArrowDown" ? 1 : -1);
              } else if (event.key === "Enter" && activeChoice && !disabled) {
                event.preventDefault();
                selectModel(activeChoice.sourceId, activeChoice.modelId);
              }
            }}
          />
          <QuickTooltip label={t("assistant.settings.modelConfig.refreshModelsAria")}>
            <BareIconButton
              aria-label={t("assistant.settings.modelConfig.refreshModelsAria")}
              title=""
              size="sm"
              disabled={disabled || loading}
              onClick={() => onRefresh()}
            >
              {showLoadingSpinner ? (
                <Spinner size={14} />
              ) : (
                <RefreshIcon aria-hidden className="size-3.5" />
              )}
            </BareIconButton>
          </QuickTooltip>
        </div>
        {useTabs ? (
          <div className="shrink-0 border-b border-[var(--border-1)] px-2 pb-1.5">
            <ModelSourceTabs
              items={groups}
              activeValue={activeTab}
              selectedSourceId={modelSourceId}
              agentKey={agentKey}
              onSelect={handleSelectTab}
            />
          </div>
        ) : null}
        <div ref={listRef} className="min-h-0 max-h-72 flex-1 overflow-y-auto overscroll-contain p-1">
          {catalogError ? (
            <div role="alert" className="flex items-center justify-between gap-2 px-2 py-1.5 type-meta text-[var(--state-danger)]">
              <span className="min-w-0">{catalogError}</span>
              <Button variant="ghost" size="sm" disabled={disabled || loading} onClick={() => onRefresh()}>{t("assistant.settings.retry")}</Button>
            </div>
          ) : null}
          {visibleGroups.map((group, index) => {
            if (group.prompt) {
              return (
                <div key={group.value} role={useTabs ? "tabpanel" : "group"} aria-label={group.label}>
                  {index > 0 ? <DropdownMenuSeparator className="my-1.5" /> : null}
                  <ModelSourcePromptPanel
                    prompt={group.prompt}
                    disabled={disabled}
                    onBeforeAction={() => handleOpenChange(false)}
                  />
                </div>
              );
            }
            const showHeader = !useTabs;
            const lockedModels = group.models.filter(model => model.extraUsage === "off").map(modelName);
            const lockedNotice = (models: string[]) => t("assistant.settings.modelConfig.extraUsageLocked", { models: models.join(", ") });
            return (
              <div key={group.value} role={useTabs ? "tabpanel" : "group"} aria-label={group.label}>
                {index > 0 ? <DropdownMenuSeparator className="my-1.5" /> : null}
                {showHeader ? (
                  <div className="flex items-center gap-2 px-2 py-1">
                    <DropdownMenuLabel className="min-w-0 truncate px-0 py-0 type-meta font-semibold text-[var(--text-primary)]">{group.label}</DropdownMenuLabel>
                  </div>
                ) : null}
              {group.error ? (
                <div role="alert" className="flex items-center justify-between gap-2 px-2 py-1.5 type-meta text-[var(--state-danger)]">
                  <span className="min-w-0">{group.error}</span>
                  <Button variant="ghost" size="sm" disabled={disabled || group.loading} onClick={() => onRefresh(group.value)}>{t("assistant.settings.retry")}</Button>
                </div>
              ) : null}
              <DropdownMenuRadioGroup
                value={group.value === modelSourceId ? modelId : ""}
                onValueChange={(nextModelId) => selectModel(group.value, nextModelId)}
              >
                {group.models.map(model => {
                  const followed = followedModel(model);
                  const name = modelName(model);
                  const locked = model.extraUsage === "off";
                  return (
                    <DropdownMenuRadioItem
                      key={model.value}
                      value={model.value}
                      disabled={disabled || locked}
                      {...(locked ? lockedRowProps : choiceProps(choiceKey(group.value, model.value)))}
                    >
                      <ComposerModelBrandIcon value={model.value} label={model.label} />
                      <ModelLabel
                        className="min-w-0 flex-1 truncate"
                        label={name}
                        display={visibleName(name)}
                        title={followed ? [name, followed].join(" — ") : name}
                      />
                      {locked ? (
                        <LockFilledIcon aria-hidden className="size-3 shrink-0 text-[var(--text-tertiary)]" />
                      ) : model.extraUsage === "on" ? (
                        <span className="shrink-0 type-meta text-[var(--text-secondary)]">{t("assistant.settings.modelConfig.extraUsagePaid")}</span>
                      ) : followed ? (
                        <span className="shrink-0 type-meta text-[var(--text-tertiary)]">{followsLatest}</span>
                      ) : null}
                    </DropdownMenuRadioItem>
                  );
                })}
              </DropdownMenuRadioGroup>
              {lockedModels.length ? (
                <div role="note" className="flex flex-col items-start gap-1 px-2 py-1.5 type-meta text-[var(--text-tertiary)]">
                  <ModelLabel label={lockedNotice(lockedModels)} display={lockedNotice(lockedModels.map(visibleName))} />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="-ml-3"
                    disabled={disabled || refreshingExtraUsage}
                    aria-busy={refreshingExtraUsage || undefined}
                    onClick={() => void refreshExtraUsage(group.value, false)}
                  >
                    {refreshingExtraUsage ? <Spinner size={12} /> : null}
                    {t("assistant.settings.modelConfig.extraUsageRefresh")}
                  </Button>
                </div>
              ) : null}
              {!group.models.length && group.loading && showGroupLoadingSpinner ? (
                <p role="status" className="m-0 flex items-center gap-1.5 px-2 py-1.5 type-meta text-[var(--text-tertiary)]">
                  <Spinner size={12} />
                  <span>{t("assistant.settings.modelConfig.loadingModels")}</span>
                </p>
              ) : null}
              {!group.loading && !group.error && !group.models.length && !offersTypedModelId(group) ? (
                <p role="status" className="m-0 px-2 py-1.5 type-meta text-[var(--text-tertiary)]">{t("assistant.settings.modelConfig.noModelsAvailable")}</p>
              ) : null}
              {offersTypedModelId(group) ? (
                <DropdownMenuItem
                  disabled={disabled}
                  onSelect={() => selectModel(group.value, typedModelId)}
                  {...choiceProps(choiceKey(group.value, TYPED_MODEL))}
                >
                  <ComposerModelBrandIcon value={typedModelId} label={typedModelId} />
                  <OverflowTooltip label={typedModelId}>
                    <span className="min-w-0 flex-1 truncate">
                      {t("assistant.settings.modelConfig.useModelId", { modelId: typedModelId })}
                    </span>
                  </OverflowTooltip>
                </DropdownMenuItem>
              ) : null}
              </div>
            );
          })}
          {!groups.length && loading && showLoadingSpinner ? (
            <p role="status" className="m-0 flex items-center gap-1.5 px-2 py-2 type-meta text-[var(--text-tertiary)]">
              <Spinner size={12} />
              <span>{t("assistant.settings.modelConfig.loadingModels")}</span>
            </p>
          ) : null}
          {!visibleGroups.length && !loading ? (
            <p role="status" className="m-0 px-2 py-2 type-meta text-[var(--text-tertiary)]">{search ? t("assistant.settings.modelConfig.noMatchingModels") : t("assistant.settings.modelConfig.noModelSources")}</p>
          ) : null}
          {onManageSources ? (
            <>
              <DropdownMenuSeparator className="first:hidden" />
              <DropdownMenuItem onSelect={() => { handleOpenChange(false); onManageSources(); }}>
                {t("computers.management.sources.ariaLabel")}
              </DropdownMenuItem>
            </>
          ) : null}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
    <ConfirmPopover
      open={confirming !== null}
      onOpenChange={next => { if (!next) setConfirming(null); }}
      align="start"
      title={confirming?.kind === "pay"
        ? <ModelLabel
            label={t("assistant.settings.modelConfig.extraUsageConfirmTitle", { model: confirming.model })}
            display={t("assistant.settings.modelConfig.extraUsageConfirmTitle", { model: visibleName(confirming.model) })}
          />
        : t("computers.management.officialAccount.usageConfirmWakeTitle")}
      description={confirming?.kind === "pay"
        ? t("assistant.settings.modelConfig.extraUsageConfirmDescription")
        : t("computers.management.officialAccount.usageConfirmWakeDesc")}
      confirmLabel={confirming?.kind === "pay"
        ? t("assistant.settings.modelConfig.extraUsageConfirm")
        : t("computers.management.officialAccount.usageConfirmWakeButton")}
      cancelLabel={t("common.actions.cancel")}
      onConfirm={confirm}
      anchorVirtualRef={triggerRef}
    />
    </>
  );
}
