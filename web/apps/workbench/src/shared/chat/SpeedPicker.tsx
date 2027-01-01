import { useMemo } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { SegmentBar, type SegmentBarItem } from "@dokod/ui-system/components/segment-bar";
import { ZapLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import { ChevronDownIcon } from "@dokod/ui-system/icons/system-icons";
import {
  formatSpeedLabel,
  isAcceleratedSpeed,
  normalizeSpeedChoices,
  resolveSelectedSpeed,
  type SpeedChoiceOption,
  type SpeedLocalizedLabels,
} from "./speedOption";

export interface SpeedPickerProps {
  value: string;
  choices: readonly SpeedChoiceOption[];
  defaultValue?: string;
  disabled?: boolean;
  ariaLabel: string;
  labels: SpeedLocalizedLabels;
  triggerClassName?: string;
  onSelect: (speed: string) => void;
}

/**
 * Harness-agnostic response speed picker driven purely by the model catalog's
 * advertised speed options. Renders a segmented control for the common 2-option
 * case (e.g. Standard / Fast) and switches to a dropdown when 3+ options or an
 * out-of-catalog saved tier are present.
 */
export function SpeedPicker({
  value,
  choices,
  defaultValue,
  disabled,
  ariaLabel,
  labels,
  triggerClassName,
  onSelect,
}: SpeedPickerProps) {
  const normalized = useMemo(() => normalizeSpeedChoices(choices), [choices]);
  const selected = useMemo(
    () => resolveSelectedSpeed(value, normalized, defaultValue),
    [value, normalized, defaultValue],
  );
  const selectedChoice = normalized.find((choice) => choice.value === selected);
  const useSegmentBar = normalized.length === 2 && Boolean(selectedChoice);

  const segments = useMemo<readonly SegmentBarItem<string>[]>(
    () =>
      normalized.map((choice) => {
        const accelerated = isAcceleratedSpeed(choice.value);
        return {
          value: choice.value,
          label: formatSpeedLabel(choice, labels),
          disabled,
          tooltip: choice.description,
          icon: accelerated ? <ZapLinedIcon aria-hidden size={14} className="shrink-0" /> : undefined,
          activeIcon: accelerated ? (
            <ZapLinedIcon
              aria-hidden
              size={14}
              className="shrink-0 text-[var(--status-warning-strong)]"
            />
          ) : undefined,
        };
      }),
    [normalized, labels, disabled],
  );

  if (normalized.length < 2) {
    return null;
  }

  if (useSegmentBar) {
    return (
      <SegmentBar
        segments={segments}
        value={selected}
        width="equal"
        role="radiogroup"
        ariaLabel={ariaLabel}
        className="w-full"
        onValueChange={(next) => {
          if (!disabled && next !== selected) {
            onSelect(next);
          }
        }}
      />
    );
  }

  const displayLabel = selectedChoice
    ? formatSpeedLabel(selectedChoice, labels)
    : formatSpeedLabel({ value: selected }, labels);
  const selectedAccelerated = isAcceleratedSpeed(selected);

  return (
    <div className="flex min-w-0 flex-col">
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <button
            type="button"
            className={triggerClassName}
            aria-label={ariaLabel}
            disabled={disabled}
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              {selectedAccelerated ? (
                <ZapLinedIcon
                  aria-hidden
                  size={14}
                  className="shrink-0 text-[var(--status-warning-strong)]"
                />
              ) : null}
              <span className="min-w-0 truncate">{displayLabel}</span>
            </span>
            <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 opacity-60" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[220px] max-w-[calc(100vw-32px)]">
          <DropdownMenuRadioGroup
            value={selected}
            onValueChange={(next) => {
              if (!disabled && next !== selected) {
                onSelect(next);
              }
            }}
          >
            {normalized.map((choice) => {
              const accelerated = isAcceleratedSpeed(choice.value);
              return (
                <DropdownMenuRadioItem key={choice.value} value={choice.value}>
                  <span className="flex min-w-0 flex-col">
                    <span className="inline-flex items-center gap-1.5">
                      {accelerated ? (
                        <ZapLinedIcon
                          aria-hidden
                          size={14}
                          className="shrink-0 text-[var(--status-warning-strong)]"
                        />
                      ) : null}
                      <span className="truncate">{formatSpeedLabel(choice, labels)}</span>
                    </span>
                    {choice.description ? (
                      <span className="type-caption text-[var(--text-secondary)]">
                        {choice.description}
                      </span>
                    ) : null}
                  </span>
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
