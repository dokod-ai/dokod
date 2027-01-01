import type * as React from "react";

import { cn } from "#lib/utils";
import { playUiSound } from "#sound";

export interface FilterChipOption<TValue extends string = string> {
  readonly value: TValue;
  readonly label: React.ReactNode;
  readonly disabled?: boolean;
}

export type FilterChipsTone = "brand" | "ink";

export interface FilterChipsProps<TValue extends string = string> {
  readonly options: ReadonlyArray<FilterChipOption<TValue>>;
  readonly value: ReadonlyArray<TValue>;
  readonly onValueChange: (next: TValue[]) => void;
  readonly ariaLabel: string;
  readonly tone?: FilterChipsTone;
  readonly size?: "sm" | "default";
  readonly className?: string;
}

/**
 * Multi-select filter chip bar whose dual-stroke mark morphs smoothly between
 * `+` and `✓` without shifting chip width or wrapping neighboring chips.
 */
function FilterChips<TValue extends string = string>({
  options,
  value,
  onValueChange,
  ariaLabel,
  tone = "brand",
  size = "default",
  className,
}: FilterChipsProps<TValue>) {
  const selectedSet = new Set(value);

  const toggle = (optionValue: TValue) => {
    const next = new Set(selectedSet);
    const adding = !next.has(optionValue);
    if (adding) {
      next.add(optionValue);
    } else {
      next.delete(optionValue);
    }
    playUiSound(adding ? "tick" : "off");
    onValueChange(Array.from(next));
  };

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-slot="filter-chips"
      className={cn("flex flex-wrap items-center gap-1.5", className)}
    >
      {options.map((option) => {
        const selected = selectedSet.has(option.value);
        return (
          <button
            key={option.value}
            type="button"
            disabled={option.disabled}
            aria-pressed={selected}
            data-slot="filter-chip"
            data-selected={selected ? "true" : "false"}
            onClick={() => toggle(option.value)}
            className={cn(
              "dokod-chip inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-control)] border transition-[background-color,border-color,color,transform,scale,box-shadow] duration-[var(--duration-press)] ease-[var(--ease-detent)] outline-none select-none active:scale-[0.96] focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)] disabled:pointer-events-none disabled:opacity-45 motion-reduce:transition-none motion-reduce:active:scale-100",
              size === "sm"
                ? "h-[var(--control-sm)] px-2.5 type-meta font-medium"
                : "h-[var(--control-md)] px-3 type-small font-medium",
              selected
                ? tone === "ink"
                  ? "border-[var(--chip-active-border)] bg-[var(--chip-active-bg)] text-[var(--chip-active-fg)]"
                  : "border-[var(--dokod-brand-border)] bg-[var(--dokod-brand-soft)] text-[var(--text-primary)]"
                : "border-[var(--card-edge)] bg-[var(--card)] text-[var(--text-secondary)] hover:border-[var(--control-border-hover)] hover:text-[var(--text-primary)]",
            )}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 14 14"
              className={cn(
                "dokod-chip-mark size-3.5 shrink-0 overflow-visible",
                selected && tone === "brand" && "text-[var(--dokod-brand)]",
              )}
            >
              <path className="dokod-chip-mark-a" d="M7 2.6v8.8" />
              <path className="dokod-chip-mark-b" d="M2.6 7h8.8" />
            </svg>
            <span className="truncate">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export { FilterChips };
