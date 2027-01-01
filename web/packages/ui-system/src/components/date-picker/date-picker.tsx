import * as React from "react";

import { ArrowLeftIcon, ArrowRightIcon } from "#icons/system-icons";
import { cn, isImeKeyboardEvent } from "#lib/utils";
import { playUiSound, type UiSoundEffect } from "#sound";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";

export interface DatePickerLabels {
  placeholder: string;
  previousMonth: string;
  nextMonth: string;
  clear: string;
  today: string;
  weekdayLabels: readonly [
    string,
    string,
    string,
    string,
    string,
    string,
    string
  ];
}

export interface DatePickerProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "onChange" | "value" | "type"
> {
  value?: string;
  /** Earliest selectable local date, in YYYY-MM-DD format. */
  minDate?: string;
  /** Latest selectable local date, in YYYY-MM-DD format. */
  maxDate?: string;
  /** Calendar date (YYYY-MM-DD) used for Today and the current-day marker. */
  todayDate?: string;
  size?: "sm" | "default" | "lg";
  weekStartsOn?: 0 | 1;
  onValueChange?: (value: string) => void;
  labels?: Partial<DatePickerLabels>;
  formatDisplayValue?: (date: Date) => string;
  formatMonthLabel?: (date: Date) => string;
  /** Override date selection sound (defaults to `"detent"`, pass `false` to mute entire date picker). */
  sound?: UiSoundEffect | false;
}

const defaultLabels: DatePickerLabels = {
  placeholder: "Year / Month / Day",
  previousMonth: "Previous month",
  nextMonth: "Next month",
  clear: "Clear",
  today: "Today",
  weekdayLabels: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
};

function parseDateValue(value: string | undefined): Date | null {
  if (!value) {
    return null;
  }

  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) {
    return null;
  }

  return new Date(year, month - 1, day);
}

function formatDateValue(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function defaultDisplayValueFormatter(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function defaultMonthLabelFormatter(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "long"
  }).format(date);
}

function isSameDate(left: Date | null, right: Date | null): boolean {
  return Boolean(
    left &&
    right &&
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

function buildMonthGrid(monthDate: Date, weekStartsOn: number): Date[] {
  const firstOfMonth = new Date(
    monthDate.getFullYear(),
    monthDate.getMonth(),
    1
  );
  const gridStart = new Date(firstOfMonth);
  gridStart.setDate(
    firstOfMonth.getDate() - ((firstOfMonth.getDay() - weekStartsOn + 7) % 7)
  );

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + index);
    return date;
  });
}

function moveMonth(date: Date, offset: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth() + offset, 1);
  const lastDay = new Date(
    next.getFullYear(),
    next.getMonth() + 1,
    0
  ).getDate();
  next.setDate(Math.min(date.getDate(), lastDay));
  return next;
}

const DatePicker = React.forwardRef<HTMLButtonElement, DatePickerProps>(
  (
    {
      className,
      size = "default",
      weekStartsOn = 0,
      children,
      value,
      minDate,
      maxDate,
      todayDate,
      onValueChange,
      onClick,
      disabled,
      labels,
      formatDisplayValue = defaultDisplayValueFormatter,
      formatMonthLabel = defaultMonthLabelFormatter,
      sound,
      ...props
    },
    ref
  ) => {
    const triggerSound: UiSoundEffect | false = sound === false ? false : "tick";
    const navSound: UiSoundEffect | false = sound === false ? false : "tick";
    const selectSound: UiSoundEffect | false =
      sound !== undefined ? sound : "detent";
    const clearSound: UiSoundEffect | false = sound === false ? false : "off";
    const resolvedLabels: DatePickerLabels = {
      ...defaultLabels,
      ...labels,
      weekdayLabels: labels?.weekdayLabels ?? defaultLabels.weekdayLabels
    };
    const today =
      todayDate === undefined ? new Date() : parseDateValue(todayDate);
    if (!today) throw new Error("Invalid calendar date for Today");
    const selectedDate = React.useMemo(() => parseDateValue(value), [value]);
    const minimumDate = React.useMemo(() => parseDateValue(minDate), [minDate]);
    const maximumDate = React.useMemo(() => parseDateValue(maxDate), [maxDate]);
    const minKey = minimumDate ? formatDateValue(minimumDate) : undefined;
    const maxKey = maximumDate ? formatDateValue(maximumDate) : undefined;
    const clampDate = (date: Date) => {
      if (minimumDate && date < minimumDate) return minimumDate;
      if (maximumDate && date > maximumDate) return maximumDate;
      return date;
    };
    const isDateDisabled = (date: Date) => {
      const key = formatDateValue(date);
      return (minKey !== undefined && key < minKey) || (maxKey !== undefined && key > maxKey);
    };
    const [isOpen, setIsOpen] = React.useState(false);
    const [visibleMonth, setVisibleMonth] = React.useState(() =>
      clampDate(selectedDate ?? today)
    );
    const [focusedDate, setFocusedDate] = React.useState(visibleMonth);
    const focusedDayRef = React.useRef<HTMLButtonElement>(null);
    const focusRequested = React.useRef(false);
    React.useEffect(() => {
      if (selectedDate || minimumDate || maximumDate) {
        if (focusedDayRef.current === document.activeElement)
          focusRequested.current = true;
        const next = clampDate(selectedDate ?? today);
        setVisibleMonth(next);
        setFocusedDate(next);
      }
    }, [value, minDate, maxDate, todayDate]);
    React.useLayoutEffect(() => {
      if (focusRequested.current) {
        focusedDayRef.current?.focus();
        focusRequested.current = false;
      }
    }, [focusedDate]);
    React.useEffect(() => {
      if (disabled) setIsOpen(false);
    }, [disabled]);

    const monthGrid = React.useMemo(
      () => buildMonthGrid(visibleMonth, weekStartsOn),
      [visibleMonth, weekStartsOn]
    );

    const displayValue = selectedDate
      ? formatDisplayValue(selectedDate)
      : resolvedLabels.placeholder;

    const selectDate = (
      date: Date,
      event?: React.SyntheticEvent | Event
    ) => {
      if (isDateDisabled(date)) return;
      if (selectSound !== false) {
        playUiSound(selectSound, { event });
      }
      onValueChange?.(formatDateValue(date));
      setIsOpen(false);
    };
    const browseMonth = (
      offset: number,
      event?: React.SyntheticEvent | Event
    ) => {
      if (navSound !== false) {
        playUiSound(navSound, { event });
      }
      const next = clampDate(moveMonth(focusedDate, offset));
      setVisibleMonth(next);
      setFocusedDate(next);
    };
    const handleDayKeyDown = (event: React.KeyboardEvent, date: Date) => {
      if (isImeKeyboardEvent(event)) return;
      let next = new Date(date);
      const weekdayOffset = (date.getDay() - weekStartsOn + 7) % 7;
      switch (event.key) {
        case "ArrowLeft":
          next.setDate(date.getDate() - 1);
          break;
        case "ArrowRight":
          next.setDate(date.getDate() + 1);
          break;
        case "ArrowUp":
          next.setDate(date.getDate() - 7);
          break;
        case "ArrowDown":
          next.setDate(date.getDate() + 7);
          break;
        case "Home":
          next.setDate(date.getDate() - weekdayOffset);
          break;
        case "End":
          next.setDate(date.getDate() + 6 - weekdayOffset);
          break;
        case "PageUp":
          next = moveMonth(date, event.shiftKey ? -12 : -1);
          break;
        case "PageDown":
          next = moveMonth(date, event.shiftKey ? 12 : 1);
          break;
        default:
          return;
      }
      event.preventDefault();
      next = clampDate(next);
      focusRequested.current = true;
      setFocusedDate(next);
      setVisibleMonth(next);
    };

    return (
      <Popover
        open={isOpen && !disabled}
        onOpenChange={(open) => {
          if (open) {
            const date = clampDate(selectedDate ?? today);
            setVisibleMonth(date);
            setFocusedDate(date);
          }
          setIsOpen(open);
        }}
      >
        <PopoverTrigger asChild>
          <button
            ref={ref}
            data-size={size}
            data-slot="date-picker"
            data-sound={triggerSound === false ? "none" : triggerSound}
            disabled={disabled}
            type="button"
            className={cn(
              "inline-flex h-[var(--control-md)] min-h-[var(--control-md)] w-full items-center justify-between gap-[var(--space-2)] rounded-[var(--radius-input)] border border-[var(--field-border)] bg-[var(--field-bg)] px-[var(--space-3)] text-left font-normal text-[var(--text-primary)] tabular-nums transition-[background-color,border-color,box-shadow,color] duration-[var(--duration-press)] ease-[var(--ease-out)] outline-none hover:border-[var(--control-border-hover)] focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)] disabled:cursor-not-allowed disabled:border-[var(--border-2)] disabled:bg-[var(--transparency-block)] disabled:text-[var(--text-disabled)] disabled:opacity-100 data-[size=sm]:h-[var(--control-sm)] data-[size=sm]:min-h-[var(--control-sm)] data-[size=sm]:rounded-[var(--radius-control)] data-[size=lg]:h-[var(--control-lg)] data-[size=lg]:min-h-[var(--control-lg)]",
              size === "lg" ? "type-body" : "type-small",
              !selectedDate && "text-[var(--text-placeholder)]",
              className
            )}
            onClick={(event) => {
              if (!disabled && triggerSound !== false) {
                playUiSound(triggerSound, { event });
              }
              onClick?.(event);
            }}
            {...props}
          >
            <span className="min-w-0 truncate">{displayValue}</span>
            {children}
          </button>
        </PopoverTrigger>
        <PopoverContent
          data-slot="date-picker-content"
          align="start"
          aria-label={props["aria-label"] ?? resolvedLabels.placeholder}
          className="w-[264px] min-w-[264px] gap-0 p-[var(--space-4)]"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            focusedDayRef.current?.focus();
          }}
        >
          <div className="mb-[var(--space-3)] flex items-center justify-between gap-[var(--space-2)]">
            <div
              aria-live="polite"
              className="type-small-strong text-[var(--text-primary)]"
            >
              {formatMonthLabel(visibleMonth)}
            </div>
            <div className="flex items-center gap-[var(--space-1)]">
              <button
                aria-label={resolvedLabels.previousMonth}
                data-sound={navSound === false ? "none" : navSound}
                disabled={isDateDisabled(
                  new Date(
                    visibleMonth.getFullYear(),
                    visibleMonth.getMonth(),
                    0
                  )
                )}
                className="inline-flex size-[var(--control-sm)] items-center justify-center rounded-[var(--radius-control)] text-[var(--text-secondary)] transition-[background-color,color,box-shadow] outline-none hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:text-[var(--text-disabled)]"
                type="button"
                onClick={(event) => browseMonth(-1, event)}
              >
                <ArrowLeftIcon size={16} />
              </button>
              <button
                aria-label={resolvedLabels.nextMonth}
                data-sound={navSound === false ? "none" : navSound}
                disabled={isDateDisabled(
                  new Date(
                    visibleMonth.getFullYear(),
                    visibleMonth.getMonth() + 1,
                    1
                  )
                )}
                className="inline-flex size-[var(--control-sm)] items-center justify-center rounded-[var(--radius-control)] text-[var(--text-secondary)] transition-[background-color,color,box-shadow] outline-none hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:text-[var(--text-disabled)]"
                type="button"
                onClick={(event) => browseMonth(1, event)}
              >
                <ArrowRightIcon size={16} />
              </button>
            </div>
          </div>
          <div role="grid" aria-label={formatMonthLabel(visibleMonth)}>
            <div
              role="row"
              className="type-meta grid grid-cols-7 text-center text-[var(--text-tertiary)]"
            >
              {[
                ...resolvedLabels.weekdayLabels.slice(weekStartsOn),
                ...resolvedLabels.weekdayLabels.slice(0, weekStartsOn)
              ].map((day) => (
                <div
                  role="columnheader"
                  key={day}
                  className="py-[var(--space-1)]"
                >
                  {day}
                </div>
              ))}
            </div>
            {Array.from({ length: 6 }, (_, week) =>
              monthGrid.slice(week * 7, week * 7 + 7)
            ).map((week) => (
              <div
                key={formatDateValue(week[0]!)}
                role="row"
                className="mt-[var(--space-1)] grid grid-cols-7 justify-items-center"
              >
                {week.map((date) => {
                  const isSelected = isSameDate(date, selectedDate);
                  const isToday = isSameDate(date, today);
                  const inCurrentMonth =
                    date.getMonth() === visibleMonth.getMonth();

                  return (
                    <div
                      key={formatDateValue(date)}
                      role="gridcell"
                      aria-selected={isSelected}
                    >
                      <button
                        ref={
                          isSameDate(date, focusedDate)
                            ? focusedDayRef
                            : undefined
                        }
                        tabIndex={isSameDate(date, focusedDate) ? 0 : -1}
                        disabled={isDateDisabled(date)}
                        aria-label={formatDisplayValue(date)}
                        aria-current={isToday ? "date" : undefined}
                        className={cn(
                          "type-small inline-flex size-[var(--control-md)] items-center justify-center rounded-[var(--radius-control)] tabular-nums transition-[background-color,color,box-shadow] duration-[var(--duration-tactile)] outline-none hover:bg-[var(--transparency-hover)]",
                          inCurrentMonth
                            ? "text-[var(--text-primary)]"
                            : "text-[var(--text-tertiary)]",
                          isToday &&
                            "bg-[var(--transparency-active)] font-medium text-[var(--text-primary)] hover:bg-[var(--transparency-active)]",
                          isSelected &&
                            "bg-[var(--accent)] text-[var(--accent-foreground)] hover:bg-[var(--accent)]",
                          isDateDisabled(date) &&
                            "pointer-events-none bg-transparent text-[var(--text-disabled)]"
                        )}
                        data-sound={selectSound === false ? "none" : selectSound}
                        type="button"
                        onKeyDown={(event) => handleDayKeyDown(event, date)}
                        onClick={(event) => selectDate(date, event)}
                      >
                        {date.getDate()}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="mt-[var(--space-3)] flex items-center justify-between gap-[var(--space-2)] border-t border-[var(--line-2)] pt-[var(--space-3)]">
            <button
              className="type-small-strong inline-flex min-h-[var(--control-md)] items-center justify-center rounded-[var(--radius-pill)] px-3.5 text-[var(--text-secondary)] transition-[background-color,color,box-shadow] outline-none hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)] "
              data-sound={clearSound === false ? "none" : clearSound}
              type="button"
              onClick={(event) => {
                if (clearSound !== false) {
                  playUiSound(clearSound, { event });
                }
                onValueChange?.("");
                setIsOpen(false);
              }}
            >
              {resolvedLabels.clear}
            </button>
            <button
              className="type-small-strong inline-flex min-h-[var(--control-md)] items-center justify-center rounded-[var(--radius-pill)] bg-[var(--accent)] px-3.5 text-[var(--accent-foreground)] transition-[background-color,box-shadow] outline-none hover:bg-[var(--accent)]/90 disabled:pointer-events-none disabled:bg-[var(--transparency-block)] disabled:text-[var(--text-disabled)]"
              data-sound={selectSound === false ? "none" : selectSound}
              type="button"
              disabled={isDateDisabled(today)}
              onClick={(event) => selectDate(today, event)}
            >
              {resolvedLabels.today}
            </button>
          </div>
        </PopoverContent>
      </Popover>
    );
  }
);

DatePicker.displayName = "DatePicker";

export { DatePicker };
