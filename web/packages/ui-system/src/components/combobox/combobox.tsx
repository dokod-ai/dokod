import * as React from "react";

import { CheckIcon, ChevronDownIcon } from "#icons/system-icons";
import { cn, isImeKeyboardEvent } from "#lib/utils";
import { playUiSound, type UiSoundEffect } from "#sound";
import { menuItemIndicatorClassName } from "../menu-surface";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { SearchInput } from "../search-input";

interface ComboboxOption {
  /** Keep a return/default choice available while the caller searches. */
  pinned?: boolean;
  description?: string;
  disabled?: boolean;
  /**
   * Decorative leading visual, such as an avatar, shown on the option row and
   * on the trigger while the option is selected. The label stays the
   * accessible name.
   */
  icon?: React.ReactNode;
  /** Extra strings the search filter matches beyond value and label. */
  keywords?: readonly string[];
  label: string;
  value: string;
}

interface ComboboxAction {
  label: string;
  onSelect: () => void;
}

type ComboboxRow =
  | { kind: "option"; option: ComboboxOption; custom: boolean }
  | { kind: "action"; action: ComboboxAction };

interface ComboboxProps {
  /** Compact caller-owned trigger text; options retain their searchable labels. */
  triggerLabel?: React.ReactNode;
  action?: ComboboxAction;
  align?: "center" | "end" | "start";
  /**
   * Offer the typed query as a selectable value when it matches no option.
   * The caller localizes the row through customValueLabel.
   */
  allowCustomValue?: boolean;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  "aria-label"?: string;
  className?: string;
  contentClassName?: string;
  contentStyle?: React.CSSProperties;
  customValueLabel?: (query: string) => React.ReactNode;
  disabled?: boolean;
  emptyMessage?: React.ReactNode;
  id?: string;
  onValueChange: (value: string) => void;
  options: readonly ComboboxOption[];
  placeholder?: string;
  searchClearLabel?: string;
  searchPlaceholder?: string;
  size?: "sm" | "default" | "lg";
  /** Override option selection sound (defaults to `"detent"`, pass `false` to mute entire combobox). */
  sound?: UiSoundEffect | false;
  /** Optional override for the trigger cue (defaults to `"tick"`, or muted when `sound={false}`). */
  triggerSound?: UiSoundEffect | false;
  value: string;
}

const comboboxItemClassName =
  "type-small relative flex min-h-[var(--control-md)] w-full cursor-pointer scroll-my-1 flex-col items-start justify-center rounded-[var(--radius-control)] px-[var(--space-3)] py-1.5 pr-9 text-left text-[var(--text-primary)] outline-hidden transition-colors duration-[var(--duration-tactile)] ease-[var(--ease-out)] select-none data-[active=true]:bg-[var(--transparency-hover)] data-disabled:pointer-events-none data-disabled:text-[var(--text-disabled)]";

function comboboxOptionMatches(option: ComboboxOption, query: string): boolean {
  if (option.pinned || !query) {
    return true;
  }
  return [option.label, option.value, ...(option.keywords ?? [])].some(
    (candidate) => candidate.toLocaleLowerCase().includes(query)
  );
}

function ComboboxItemText({
  description,
  icon,
  label
}: {
  description: string | undefined;
  icon: React.ReactNode;
  label: React.ReactNode;
}) {
  const text = (
    <>
      <span className="w-full truncate pr-2">{label}</span>
      {description ? (
        <span className="type-meta w-full truncate pr-2 text-[var(--text-tertiary)]">
          {description}
        </span>
      ) : null}
    </>
  );
  if (!icon) {
    return text;
  }
  return (
    <span className="flex w-full min-w-0 items-center gap-[var(--space-2)]">
      <span
        aria-hidden="true"
        className="flex shrink-0 items-center"
        data-slot="combobox-item-icon"
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col items-start">{text}</span>
    </span>
  );
}

/**
 * Searchable single-value picker composed from Popover and Input. Unlike
 * Select, the open surface is query-driven with a fixed-height option list,
 * and it can accept a typed value that is not in the option catalog.
 */
function Combobox({
  action,
  align = "start",
  allowCustomValue = false,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  "aria-label": ariaLabel,
  className,
  contentClassName,
  contentStyle,
  customValueLabel,
  disabled = false,
  emptyMessage,
  id,
  onValueChange,
  options,
  placeholder,
  searchClearLabel,
  searchPlaceholder,
  size = "default",
  sound,
  triggerSound,
  value,
  triggerLabel: suppliedTriggerLabel
}: ComboboxProps) {
  const resolvedTriggerSound: UiSoundEffect | false =
    triggerSound !== undefined ? triggerSound : sound === false ? false : "tick";
  const resolvedOptionSound: UiSoundEffect | false =
    sound !== undefined ? sound : "detent";
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const composingRef = React.useRef(false);
  const [activeIndex, setActiveIndex] = React.useState(action ? 1 : 0);
  const listboxID = React.useId();
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleOptions = options.filter((option) =>
    comboboxOptionMatches(option, normalizedQuery)
  );
  const customValue =
    allowCustomValue &&
    query.trim() &&
    !options.some((option) => option.value === query.trim())
      ? query.trim()
      : null;
  const rows: ComboboxRow[] = visibleOptions.map((option) => ({
    kind: "option",
    option,
    custom: false
  }));
  if (customValue) {
    rows.push({
      kind: "option",
      option: { label: customValue, value: customValue },
      custom: true
    });
  }
  if (action) {
    rows.unshift({ kind: "action", action });
  }
  const clampedActiveIndex = Math.min(
    activeIndex,
    Math.max(rows.length - 1, 0)
  );
  const selectedOption = options.find((option) => option.value === value);
  const triggerLabel = suppliedTriggerLabel ?? selectedOption?.label ?? value;

  const commit = (
    row: ComboboxRow,
    event?: React.SyntheticEvent | Event
  ) => {
    if (row.kind === "action") {
      if (resolvedOptionSound !== false) {
        playUiSound(resolvedOptionSound, { event });
      }
      setOpen(false);
      row.action.onSelect();
      return;
    }
    if (row.option.disabled) {
      return;
    }
    if (resolvedOptionSound !== false) {
      playUiSound(resolvedOptionSound, { event });
    }
    onValueChange(row.option.value);
    setOpen(false);
  };

  const onOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    composingRef.current = false;
    setQuery("");
    setActiveIndex(action ? 1 : 0);
  };

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (composingRef.current || isImeKeyboardEvent(event)) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (rows.length === 0) {
        return;
      }
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((rows.length + clampedActiveIndex + delta) % rows.length);
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setActiveIndex(event.key === "Home" ? 0 : Math.max(rows.length - 1, 0));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const row = rows[clampedActiveIndex];
      if (row) {
        commit(row, event);
      }
    }
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          id={id}
          aria-describedby={ariaDescribedBy}
          aria-invalid={ariaInvalid}
          aria-label={ariaLabel}
          className={cn(
            "flex h-[var(--control-md)] w-full min-w-0 cursor-pointer items-center justify-between gap-[var(--space-2)] rounded-[var(--radius-input)] border border-[var(--field-border)] bg-[var(--field-bg)] px-[var(--space-3)] font-normal text-[var(--text-primary)] transition-[background-color,border-color,box-shadow,color] duration-[var(--duration-press)] ease-[var(--ease-out)] outline-none select-none hover:border-[var(--control-border-hover)] focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)] disabled:cursor-not-allowed disabled:border-[var(--border-2)] disabled:bg-[var(--transparency-block)] disabled:text-[var(--text-disabled)] aria-invalid:border-[var(--state-danger)] aria-invalid:focus-visible:border-[var(--state-danger)] data-[size=sm]:h-[var(--control-sm)] data-[size=sm]:rounded-[var(--radius-control)] data-[size=lg]:h-[var(--control-lg)]",
            size === "lg" ? "type-body" : "type-small",
            "[&[data-state=open]>svg]:rotate-180 [&>svg]:transition-transform [&>svg]:duration-[var(--duration-press)] [&>svg]:ease-[var(--ease-out)]",
            className
          )}
          data-size={size}
          data-slot="combobox-trigger"
          data-sound={resolvedTriggerSound === false ? "none" : resolvedTriggerSound}
          disabled={disabled}
          type="button"
          onClick={(event) => {
            if (!disabled && resolvedTriggerSound !== false) {
              playUiSound(resolvedTriggerSound, { event });
            }
          }}
        >
          {selectedOption?.icon ? (
            <span
              aria-hidden="true"
              className="flex shrink-0 items-center"
              data-slot="combobox-trigger-icon"
            >
              {selectedOption.icon}
            </span>
          ) : null}
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-left",
              !triggerLabel && "text-[var(--text-placeholder)]"
            )}
          >
            {triggerLabel || placeholder}
          </span>
          <ChevronDownIcon className="pointer-events-none size-4 shrink-0 text-current" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align={align}
        mobilePresentation="anchored"
        className={cn(
          "w-[var(--radix-popover-trigger-width)] min-w-44 gap-0 rounded-[var(--radius-card)] border-0 p-[var(--space-1)] shadow-[var(--shadow-panel)]",
          contentClassName
        )}
        data-slot="combobox-content"
        style={contentStyle}
        onOpenAutoFocus={(event) => {
          // Focus lands on the search input instead of the surface.
          event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (isImeKeyboardEvent(event)) {
            event.preventDefault();
            return;
          }
          if (query) {
            event.preventDefault();
            setQuery("");
            setActiveIndex(action ? 1 : 0);
            searchInputRef.current?.focus();
          }
        }}
      >
        <SearchInput
          ref={searchInputRef}
          aria-label={searchPlaceholder ?? ariaLabel}
          aria-activedescendant={
            rows[clampedActiveIndex]
              ? `${listboxID}-${clampedActiveIndex}`
              : undefined
          }
          aria-autocomplete="list"
          aria-controls={listboxID}
          aria-expanded
          autoFocus
          clearLabel={searchClearLabel}
          className="rounded-[var(--radius-control)]"
          containerClassName="shrink-0"
          data-slot="combobox-search"
          placeholder={searchPlaceholder}
          // The search input is the ARIA combobox: it owns the listbox,
          // autocomplete, and active-descendant wiring. The closed trigger
          // stays a plain popover button so the role is never duplicated.
          role="combobox"
          sound={sound === false ? false : undefined}
          value={query}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
          onBlur={() => {
            composingRef.current = false;
          }}
          onValueChange={(nextQuery) => {
            setQuery(nextQuery);
            setActiveIndex(action ? 1 : 0);
          }}
          onKeyDown={onSearchKeyDown}
        />
        <div
          className="mt-[var(--space-1)] flex max-h-56 flex-col gap-[var(--space-1)] overflow-y-auto overscroll-contain"
          data-slot="combobox-listbox"
          id={listboxID}
          role="listbox"
        >
          {rows.map((row, index) => {
            const option = row.kind === "option" ? row.option : null;
            const isAction = row.kind === "action";
            return (
              <React.Fragment
                key={
                  isAction
                    ? "action"
                    : `${row.option.value}:${row.custom ? "custom" : "option"}`
                }
              >
                <button
                  aria-selected={
                    row.kind === "option" && row.option.value === value
                  }
                  className={cn(
                    comboboxItemClassName,
                    isAction && "font-medium"
                  )}
                  data-active={index === clampedActiveIndex}
                  data-disabled={option?.disabled ? "" : undefined}
                  data-slot="combobox-item"
                  data-sound={resolvedOptionSound === false ? "none" : resolvedOptionSound}
                  id={`${listboxID}-${index}`}
                  role="option"
                  tabIndex={-1}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => commit(row, event)}
                  onPointerMove={() => {
                    if (index !== activeIndex) {
                      setActiveIndex(index);
                    }
                  }}
                >
                  <ComboboxItemText
                    description={option?.description}
                    icon={option?.icon}
                    label={
                      row.kind === "action"
                        ? row.action.label
                        : row.custom
                          ? (customValueLabel?.(row.option.value) ??
                            row.option.label)
                          : row.option.label
                    }
                  />
                  {option && option.value === value ? (
                    <span className={menuItemIndicatorClassName}>
                      <CheckIcon className="pointer-events-none" />
                    </span>
                  ) : null}
                </button>
                {isAction ? (
                  <div
                    aria-hidden="true"
                    className="mx-[var(--space-2)] h-px shrink-0 bg-[var(--border-1)]"
                    data-slot="combobox-separator"
                  />
                ) : null}
              </React.Fragment>
            );
          })}
          {visibleOptions.length === 0 && customValue === null ? (
            <span className="type-meta px-[var(--space-3)] py-[var(--space-2)] text-[var(--text-tertiary)]">
              {emptyMessage}
            </span>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export { Combobox, type ComboboxOption };
