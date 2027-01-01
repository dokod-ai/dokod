import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { Button } from "@dokod/ui-system/components/button";
import { KeyLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import { LocateLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { useSlidingIndicator } from "../useSlidingIndicator";
import { resolveAgentArtwork } from "./ChatLayout";

export interface ModelSourceTabItem {
  readonly value: string;
  readonly label: string;
  readonly kind?: string;
  readonly icon?: ReactNode;
}

/**
 * Resolves the localized display label for a model source. Built-in
 * `official_subscription` rows intentionally omit `name` in `ModelSourceDTO`.
 */
export function resolveModelSourceLabel(
  source: {
    readonly kind?: string;
    readonly label?: string;
    readonly name?: string;
    readonly value?: string;
    readonly modelSourceId?: string;
  },
  t: (key: string) => string,
): string {
  if (source.kind === "official_subscription") {
    return t("common.chat.modelSource.officialLabel");
  }
  return source.label?.trim() || source.name?.trim() || source.value || source.modelSourceId || "";
}

function renderModelSourceTabIcon(kind?: string, agentKey?: string): ReactNode {
  if (kind === "official_subscription") {
    if (agentKey) {
      const artwork = resolveAgentArtwork(agentKey, "providerRail");
      return (
        <img
          src={artwork.url}
          alt=""
          aria-hidden="true"
          className="size-3.5 shrink-0 object-contain"
          draggable={false}
        />
      );
    }
    return <LocateLinedIcon size={13} aria-hidden className="shrink-0" />;
  }
  return <KeyLinedIcon size={13} aria-hidden className="shrink-0" />;
}

export interface ModelSourcePrompt {
  readonly title: string;
  readonly description?: string;
  readonly actionLabel: string;
  readonly icon?: ReactNode;
  readonly onAction: () => void;
}

export interface UnconfiguredModelSourceGroup {
  readonly value: string;
  readonly label: string;
  readonly kind: "official_subscription" | "custom";
  readonly models: readonly [];
  readonly loading: false;
  readonly prompt: ModelSourcePrompt;
}

/**
 * Orders configured model sources as Official account -> custom API keys,
 * and inserts placeholder tabs with next-step prompts for unconfigured channels so users
 * always see how to sign in or add an API Key from the picker.
 */
export function arrangeModelSourceGroups<T extends { readonly kind?: string }>({
  groups,
  loading,
  officialLabel,
  officialPrompt,
  apiKeyLabel,
  apiKeyPrompt,
}: {
  groups: readonly T[];
  loading?: boolean;
  officialLabel: string;
  officialPrompt?: ModelSourcePrompt;
  apiKeyLabel: string;
  apiKeyPrompt?: ModelSourcePrompt;
}): (T | UnconfiguredModelSourceGroup)[] {
  if (loading && !groups.length) return [];
  const official: T[] = [];
  const custom: T[] = [];
  for (const group of groups) {
    if (group.kind === "official_subscription") official.push(group);
    else custom.push(group);
  }
  const result: (T | UnconfiguredModelSourceGroup)[] = [];
  if (official.length) {
    result.push(...official);
  } else if (officialPrompt) {
    result.push({
      value: "__official_account_prompt__",
      label: officialLabel,
      kind: "official_subscription",
      models: [],
      loading: false,
      prompt: officialPrompt,
    });
  }
  if (custom.length) {
    result.push(...custom);
  } else if (apiKeyPrompt) {
    result.push({
      value: "__custom_api_key_prompt__",
      label: apiKeyLabel,
      kind: "custom",
      models: [],
      loading: false,
      prompt: apiKeyPrompt,
    });
  }
  return result;
}

/**
 * Picks which model-source tab should be active:
 * 1. The tab explicitly clicked by the user (if still present),
 * 2. A caller-requested tab (matching source `value` or source `kind`, preferring configured sources),
 * 3. The source of the currently selected model,
 * 4. The first configured source (skipping unconfigured prompt tabs when possible),
 * 5. Otherwise the first source.
 */
export function resolveActiveModelSourceTab<
  T extends { readonly value: string; readonly kind?: string; readonly action?: unknown; readonly prompt?: unknown },
>(
  groups: readonly T[],
  selectedTab: string | null,
  currentSourceId: string,
  requestedTab?: string | null,
): string {
  if (selectedTab && groups.some((group) => group.value === selectedTab)) {
    return selectedTab;
  }
  if (requestedTab) {
    const exact = groups.find((group) => group.value === requestedTab);
    if (exact) return exact.value;
    const byKindConfigured = groups.find(
      (group) => group.kind === requestedTab && !group.action && !group.prompt,
    );
    if (byKindConfigured) return byKindConfigured.value;
    const byKindAny = groups.find((group) => group.kind === requestedTab);
    if (byKindAny) return byKindAny.value;
  }
  if (currentSourceId && groups.some((group) => group.value === currentSourceId)) {
    return currentSourceId;
  }
  return groups.find((group) => !group.action && !group.prompt)?.value ?? groups[0]?.value ?? "";
}

/** Empty-state guidance shown inside an unconfigured channel tab (e.g. sign in or add API Key). */
export function ModelSourcePromptPanel({
  prompt,
  disabled,
  onBeforeAction,
}: {
  prompt: ModelSourcePrompt;
  disabled?: boolean;
  onBeforeAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2.5 px-5 py-7 text-center">
      {prompt.icon ? (
        <span
          aria-hidden
          className="flex size-9 items-center justify-center rounded-full bg-[var(--transparency-block)] text-[var(--text-secondary)]"
        >
          {prompt.icon}
        </span>
      ) : null}
      <div className="grid gap-1">
        <p className="m-0 text-[13px] font-medium text-[var(--text-primary)]">
          {prompt.title}
        </p>
        {prompt.description ? (
          <p className="m-0 max-w-[280px] type-meta leading-relaxed text-[var(--text-tertiary)]">
            {prompt.description}
          </p>
        ) : null}
      </div>
      <Button
        type="button"
        size="sm"
        variant="default"
        disabled={disabled}
        className="mt-1"
        onClick={() => {
          onBeforeAction?.();
          prompt.onAction();
        }}
      >
        {prompt.actionLabel}
      </Button>
    </div>
  );
}

/** Compact horizontal channel tab strip seated directly below a model picker's search bar. */
export function ModelSourceTabs({
  items,
  activeValue,
  selectedSourceId,
  agentKey,
  className = "",
  onSelect,
}: {
  items: readonly ModelSourceTabItem[];
  activeValue: string;
  /** Model source of the currently chosen model, marked with a subtle dot when another tab is viewed. */
  selectedSourceId?: string;
  agentKey?: string;
  className?: string;
  onSelect(value: string): void;
}) {
  const { t } = useDokodI18n();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const layoutKey = `${agentKey ?? ""}\0${items.map((item) => `${item.value}:${item.kind ?? ""}:${item.label}`).join("\0")}`;
  const indicator = useSlidingIndicator(activeValue, layoutKey);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container || !activeValue) return;
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(activeValue)
        : activeValue.replace(/["\\]/g, "\\$&");
    const tab = container.querySelector<HTMLElement>(`[data-indicator-key="${escaped}"]`);
    tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeValue, layoutKey]);

  const indicatorContainerRef = indicator.containerRef;
  const setContainerRef = useCallback((node: HTMLDivElement | null) => {
    scrollRef.current = node;
    indicatorContainerRef(node);
  }, [indicatorContainerRef]);

  if (items.length <= 1) return null;
  const compactCap = items.length > 3;

  return (
    <div
      ref={setContainerRef}
      role="tablist"
      aria-label={t("common.chat.modelPicker.sourceTabsAria")}
      className={`chat-model-source-tabs relative isolate flex w-full shrink-0 items-center gap-0.5 overflow-x-auto rounded-[var(--radius-row)] bg-[var(--surface-segment-track)] p-[3px] shadow-[var(--surface-segment-track-shadow)]${className ? ` ${className}` : ""}`}
      onWheel={(event) => {
        const container = scrollRef.current;
        if (!container || container.scrollWidth <= container.clientWidth) return;
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
          container.scrollLeft += event.deltaY;
        }
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const currentIndex = items.findIndex((item) => item.value === activeValue);
        let nextIndex = currentIndex;
        if (event.key === "ArrowRight") nextIndex = (currentIndex + 1 + items.length) % items.length;
        else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + items.length) % items.length;
        else if (event.key === "Home") nextIndex = 0;
        else if (event.key === "End") nextIndex = items.length - 1;
        const nextItem = items[nextIndex];
        if (!nextItem) return;
        onSelect(nextItem.value);
        const container = scrollRef.current;
        if (!container) return;
        const escaped =
          typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(nextItem.value)
            : nextItem.value.replace(/["\\]/g, "\\$&");
        container.querySelector<HTMLElement>(`[data-indicator-key="${escaped}"]`)?.focus();
      }}
    >
      {indicator.style ? (
        <span
          aria-hidden
          data-animated={indicator.animated ? "true" : undefined}
          style={indicator.style}
          className="dokod-sliding-indicator z-0 rounded-[var(--radius-control)] bg-[var(--surface-segment-active)] shadow-[var(--surface-segment-active-shadow)]"
        />
      ) : null}
      {items.map((item) => {
        const active = item.value === activeValue;
        const hasCurrentModel = !!selectedSourceId && item.value === selectedSourceId;
        const trimmedLabel = item.label.trim();
        return (
          <OverflowTooltip
            key={item.value}
            label={trimmedLabel}
            disabled={!trimmedLabel}
            side="top"
            targetSelector=".truncate"
          >
            <button
              type="button"
              role="tab"
              tabIndex={active ? 0 : -1}
              aria-selected={active}
              data-indicator-key={item.value}
              onClick={() => onSelect(item.value)}
              className={`relative z-10 [transform:translateZ(0)] inline-flex grow shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-control)] border px-2 py-1 type-meta transition-colors outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-focus)] ${
                active
                  ? indicator.style
                    ? "border-transparent bg-transparent font-semibold text-[var(--text-primary-strong,var(--text-primary))]"
                    : "border-transparent bg-[var(--surface-segment-active)] font-semibold text-[var(--text-primary-strong,var(--text-primary))] shadow-[var(--surface-segment-active-shadow)]"
                  : "border-transparent bg-transparent font-normal text-[var(--surface-segment-inactive-fg,var(--text-secondary))] hover:bg-[color-mix(in_srgb,var(--text-primary)_4.5%,transparent)] hover:text-[var(--text-primary)]"
              }`}
            >
              {item.icon ?? renderModelSourceTabIcon(item.kind, agentKey)}
              {trimmedLabel ? (
                <span
                  data-label={trimmedLabel}
                  className={`chat-model-source-tab-label ${compactCap ? "max-w-[136px]" : "max-w-[156px]"}`}
                >
                  <span className="min-w-0 max-w-full truncate">
                    {trimmedLabel}
                  </span>
                </span>
              ) : null}
              {hasCurrentModel && !active ? (
                <span
                  aria-hidden
                  className="pointer-events-none absolute top-[3px] right-[3px] size-[5px] rounded-full bg-[var(--control-emphasis)]"
                />
              ) : null}
            </button>
          </OverflowTooltip>
        );
      })}
    </div>
  );
}
