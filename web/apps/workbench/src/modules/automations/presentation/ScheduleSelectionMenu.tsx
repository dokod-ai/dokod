import { Button } from "@dokod/ui-system/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { ChevronDownIcon } from "@dokod/ui-system/icons/system-icons";
import { cn } from "@dokod/ui-system/utils";

/** Schedule sets stay open while toggling and always contain at least one value. */
export function ScheduleSelectionMenu({
  label,
  options,
  selected,
  disabled,
  className,
  describedBy,
  onChange,
}: {
  label: string;
  options: readonly { value: number; label: string }[];
  selected: readonly number[];
  disabled: boolean;
  className?: string;
  describedBy?: string;
  onChange: (selected: number[]) => void;
}) {
  const chosen = options.filter((option) => selected.includes(option.value));
  const summary = chosen.length
    ? chosen
        .slice(0, 2)
        .map((option) => option.label)
        .join(", ") + (chosen.length > 2 ? ` +${chosen.length - 2}` : "")
    : label;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className={cn(
            "type-body h-[var(--control-lg)] justify-between rounded-[var(--radius-input)] font-normal text-[var(--text-primary)] [&[data-state=open]>svg]:rotate-180 [&>svg]:transition-transform [&>svg]:duration-200",
            className,
          )}
          disabled={disabled}
          aria-describedby={describedBy}
          aria-invalid={!!describedBy}
          aria-label={`${label}: ${chosen.map((option) => option.label).join(", ")}`}
          data-schedule-selection-trigger
        >
          <span className="min-w-0 truncate">{summary}</span>
          <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        mobilePresentation="anchored"
        data-schedule-selection-menu
        className="max-h-72 min-w-0 overflow-y-auto"
        aria-label={label}
      >
        {options.map((option) => {
          const checked = selected.includes(option.value);
          return (
            <DropdownMenuCheckboxItem
              key={option.value}
              checked={checked}
              disabled={disabled || (checked && selected.length === 1)}
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={() =>
                onChange(
                  options
                    .filter((entry) =>
                      entry.value === option.value
                        ? !checked
                        : selected.includes(entry.value),
                    )
                    .map((entry) => entry.value),
                )
              }
            >
              {option.label}
            </DropdownMenuCheckboxItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
