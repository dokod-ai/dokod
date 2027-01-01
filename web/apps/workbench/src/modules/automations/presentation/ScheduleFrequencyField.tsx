import { useId, useMemo } from "react";
import { useComposedInputValue } from "@dokod/ui-react-hooks";
import { Combobox } from "@dokod/ui-system/components/combobox";
import { DatePicker } from "@dokod/ui-system/components/date-picker";
import { Input } from "@dokod/ui-system/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@dokod/ui-system/components/select";
import { ChevronDownIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { timeZoneLabel } from "../../../shared/timeZoneLabel";
import {
  type AutomationFrequency,
  type ScheduleFields,
  type ReadonlyScheduleFields,
  cloneScheduleFields,
  browserTimezone,
  changeFrequency,
  createScheduleClock,
  earliestOnceTime,
  formatIntervalOption,
  formatMonthDayOption,
  frequencyLabel,
  isOnceTimeInRange,
  isScheduleIntervalValid,
  latestOnceTime,
  scheduleIntervalPresets,
  scheduleMonthDays,
  scheduleTimes,
  supportsScheduleSelections,
} from "../domain/schedule";
import { ScheduleSelectionMenu } from "./ScheduleSelectionMenu";

export function ScheduleFrequencyField({
  spec,
  timezone,
  now,
  disabled,
  onTimezoneChange,
  onChange,
}: {
  spec: ReadonlyScheduleFields;
  timezone: string;
  now: number;
  disabled: boolean;
  onTimezoneChange: (timezone: string) => void;
  onChange: (spec: ScheduleFields) => void;
}) {
  const { t, locale } = useDokodI18n();
  const chipClassName =
    "schedule-frequency-field-control min-w-[140px] flex-1 gap-1.5 border-[var(--field-border)] bg-[var(--field-bg)] px-3 font-normal";
  const id = useId();
  const calendarTimezone = spec.kind === "once" ? browserTimezone() : timezone;
  const clock = useMemo(() => createScheduleClock(calendarTimezone), [calendarTimezone]);
  const timezoneOptions = useMemo(
    () =>
      [...new Set(["UTC", timezone, ...Intl.supportedValuesOf("timeZone")])]
        .sort()
        .map((value) => ({ value, label: value })),
    [timezone],
  );
  const update = (patch: Partial<ScheduleFields>) =>
    onChange({ ...cloneScheduleFields(spec), ...patch });
  const cronInput = useComposedInputValue({
    value: spec.cron ?? "",
    onCommit: (cron) => update({ cron }),
  });
  const intervalOptions =
    spec.kind === "interval" &&
    spec.interval !== undefined &&
    spec.intervalUnit !== undefined &&
    isScheduleIntervalValid(spec) &&
    !scheduleIntervalPresets.some(
      (o) => o.interval === spec.interval && o.unit === spec.intervalUnit,
    )
      ? [
          ...scheduleIntervalPresets,
          { interval: spec.interval, unit: spec.intervalUnit },
        ]
      : scheduleIntervalPresets;

  const weekdayFormat = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: "UTC",
  });
  const weekdayLabel = (day: number) =>
    weekdayFormat.format(new Date(Date.UTC(2026, 8, 20 + day)));
  const timeFormat = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  });
  const weekStartsOn: 0 | 1 =
    locale === "en" ||
    locale === "ja" ||
    locale === "ko" ||
    locale === "pt-BR" ||
    locale === "zh-TW"
      ? 0
      : 1;
  const dateFormat = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
    day: "2-digit",
  });
  const monthFormat = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
  });

  const onceAt = spec.kind === "once" && spec.at ? new Date(spec.at) : null;
  const selectedTime = onceAt
    ? clock.minutesAt(onceAt)
    : (spec.hour ?? 9) * 60 + (spec.minute ?? 0);
  const selectedTimes = scheduleTimes(spec)
    .map(({ hour, minute }) => hour * 60 + minute)
    .sort((a, b) => a - b);

  const times = [
    ...new Set([
      ...Array.from({ length: 96 }, (_, index) => index * 15),
      ...(supportsScheduleSelections(spec.kind)
        ? selectedTimes
        : [selectedTime]),
    ]),
  ].sort((a, b) => a - b);

  const kinds: AutomationFrequency[] = [
    "hourly",
    "daily",
    "weekly",
    "monthly",
    "once",
    "interval",
  ];
  if (spec.kind === "cron") {
    kinds.push("cron");
  }

  return (
    <div data-schedule-frequency className="grid shrink-0 gap-1.5">
      <div className="type-small flex min-w-0 flex-wrap items-center gap-2">
        <Select
          disabled={disabled}
          value={spec.kind}
          onValueChange={(kind) =>
            onChange(
              changeFrequency(
                kind as AutomationFrequency,
                cloneScheduleFields(spec),
                Date.now(),
              ),
            )
          }
        >
          <SelectTrigger
            size="lg"
            id={`${id}-kind`}
            aria-label={t("automations.schedule.frequencyLabel")}
            className={chipClassName}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {kinds.map((kind) => (
              <SelectItem key={kind} value={kind}>
                {frequencyLabel(kind)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {spec.kind === "cron" ? (
          <Input
            size="lg"
            aria-label={frequencyLabel("cron")}
            placeholder="0 9 * * 1-5"
            className="w-44 font-mono tabular-nums"
            disabled={disabled}
            value={cronInput.value}
            onChange={cronInput.onChange}
            onCompositionStart={cronInput.onCompositionStart}
            onCompositionEnd={cronInput.onCompositionEnd}
            onBlur={cronInput.onBlur}
          />
        ) : spec.kind === "interval" ? (
          <Select
            disabled={disabled}
            value={
              spec.interval && spec.intervalUnit
                ? `${spec.interval}:${spec.intervalUnit}`
                : ""
            }
            onValueChange={(value) => {
              const selected = intervalOptions.find(
                (o) => `${o.interval}:${o.unit}` === value,
              );
              if (selected) {
                update({
                  interval: selected.interval,
                  intervalUnit: selected.unit,
                });
              }
            }}
          >
            <SelectTrigger
              size="lg"
              aria-label={t("automations.schedule.intervalAria")}
              aria-describedby={`${id}-interval-hint`}
              className={chipClassName}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent
              align="start"
              className="max-h-72 [&_[data-slot=select-scroll-up-button]]:hidden [&_[data-slot=select-scroll-down-button]]:hidden"
            >
              {intervalOptions.map((option) => {
                const value = `${option.interval}:${option.unit}`;
                return (
                  <SelectItem key={value} value={value}>
                    {formatIntervalOption(option.interval, option.unit)}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        ) : (
          <>
            {spec.kind === "weekly" ? (
              <ScheduleSelectionMenu
                label={t("automations.schedule.weekdayMenuLabel")}
                disabled={disabled}
                className={chipClassName}
                selected={spec.weekdays ?? [1]}
                options={[1, 2, 3, 4, 5, 6, 0].map((day) => ({
                  value: day,
                  label: weekdayLabel(day),
                }))}
                onChange={(weekdays) => update({ weekdays })}
              />
            ) : null}
            {spec.kind === "monthly" ? (
              <ScheduleSelectionMenu
                label={t("automations.schedule.monthDayMenuLabel")}
                disabled={disabled}
                className={chipClassName}
                selected={scheduleMonthDays(spec)}
                options={Array.from({ length: 31 }, (_, index) => ({
                  value: index + 1,
                  label: formatMonthDayOption(index + 1),
                }))}
                onChange={(monthDays) =>
                  update({ monthDays, monthDay: monthDays[0]! })
                }
              />
            ) : null}
            {spec.kind === "once" ? (
              <DatePicker
                size="lg"
                disabled={disabled}
                aria-label={t("automations.schedule.dateAria")}
                className={chipClassName}
                weekStartsOn={weekStartsOn}
                value={onceAt ? clock.dateAt(onceAt) : undefined}
                minDate={clock.dateAt(earliestOnceTime(now))}
                maxDate={clock.dateAt(latestOnceTime(now))}
                todayDate={clock.dateAt(new Date(now))}
                formatDisplayValue={(date) => dateFormat.format(date)}
                formatMonthLabel={(date) => monthFormat.format(date)}
                labels={{
                  placeholder: t("automations.schedule.datePlaceholder"),
                  previousMonth: t("automations.schedule.previousMonth"),
                  nextMonth: t("automations.schedule.nextMonth"),
                  clear: t("automations.schedule.clearDate"),
                  today: t("automations.schedule.today"),
                  weekdayLabels: [
                    weekdayLabel(0),
                    weekdayLabel(1),
                    weekdayLabel(2),
                    weekdayLabel(3),
                    weekdayLabel(4),
                    weekdayLabel(5),
                    weekdayLabel(6),
                  ],
                }}
                onValueChange={(value) => {
                  if (!value) {
                    update({ at: undefined });
                    return;
                  }
                  const at = clock.onceDateAt(value, spec.at, Date.now());
                  if (at) update({ at: at.toISOString() });
                }}
              >
                <ChevronDownIcon
                  aria-hidden="true"
                  className="pointer-events-none size-4 shrink-0"
                />
              </DatePicker>
            ) : null}
            {spec.kind === "hourly" ? (
              <Select
                key="hourly-minute"
                disabled={disabled}
                value={String(spec.minute ?? 0)}
                onValueChange={(minute) => update({ minute: Number(minute) })}
              >
                <SelectTrigger
                  size="lg"
                  aria-label={t("automations.schedule.minuteAria")}
                  className={chipClassName}
                >
                  <SelectValue>
                    {t("automations.schedule.minuteDisplay", {
                      minute: String(spec.minute ?? 0).padStart(2, "0"),
                    })}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent
                  align="start"
                  className="max-h-72 [&_[data-slot=select-scroll-up-button]]:hidden [&_[data-slot=select-scroll-down-button]]:hidden"
                >
                  {Array.from({ length: 60 }, (_, minute) => (
                    <SelectItem key={minute} value={String(minute)}>
                      {String(minute).padStart(2, "0")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : supportsScheduleSelections(spec.kind) ? (
              <ScheduleSelectionMenu
                label={t("automations.schedule.timeLabel")}
                disabled={disabled}
                className={chipClassName}
                selected={selectedTimes}
                options={times.map((minute) => ({
                  value: minute,
                  label: timeFormat.format(
                    new Date(Date.UTC(2026, 0, 1, 0, minute)),
                  ),
                }))}
                onChange={(minutes) => {
                  const nextTimes = minutes.map((minute) => ({
                    hour: Math.floor(minute / 60),
                    minute: minute % 60,
                  }));
                  update({
                    times: nextTimes,
                    hour: nextTimes[0]!.hour,
                    minute: nextTimes[0]!.minute,
                  });
                }}
              />
            ) : (
              <Select
                key="clock-time"
                disabled={disabled || (spec.kind === "once" && !onceAt)}
                value={
                  spec.kind === "once" && !onceAt ? "" : String(selectedTime)
                }
                onValueChange={(value) => {
                  const hour = Math.floor(Number(value) / 60);
                  const minute = Number(value) % 60;
                  if (spec.kind === "once") {
                    if (!onceAt) return;
                    const currentNow = Date.now();
                    const at = clock.onceTimeOnDate(
                      onceAt,
                      Number(value),
                      currentNow,
                    );
                    if (!isOnceTimeInRange(at, currentNow)) return;
                    update({ at: at.toISOString() });
                  } else {
                    update({ hour, minute });
                  }
                }}
              >
                <SelectTrigger
                  size="lg"
                  aria-label={t("automations.schedule.timeLabel")}
                  className={chipClassName}
                >
                  <SelectValue
                    placeholder={t("automations.schedule.timeLabel")}
                  />
                </SelectTrigger>
                <SelectContent
                  align="start"
                  className="max-h-72 [&_[data-slot=select-scroll-up-button]]:hidden [&_[data-slot=select-scroll-down-button]]:hidden"
                >
                  {times.map((minute) => {
                    const at = onceAt
                      ? clock.onceTimeOnDate(onceAt, minute, now)
                      : null;
                    return (
                      <SelectItem
                        key={minute}
                        value={String(minute)}
                        disabled={!!onceAt && !isOnceTimeInRange(at, now)}
                      >
                        {timeFormat.format(
                          new Date(Date.UTC(2026, 0, 1, 0, minute)),
                        )}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            )}
          </>
        )}
        {spec.kind !== "once" && spec.kind !== "interval" ? <Combobox
          size="lg"
          aria-label={t("automations.schedule.timezoneAria")}
          className={`max-w-full ${chipClassName}`}
          contentClassName="w-72 max-w-[calc(100vw-32px)]"
          disabled={disabled}
          value={timezone}
          options={timezoneOptions}
          triggerLabel={timeZoneLabel(timezone, locale)}
          onValueChange={onTimezoneChange}
          searchPlaceholder={t("automations.schedule.timezoneSearchPlaceholder")}
          searchClearLabel={t("common.actions.clear")}
          emptyMessage={t("automations.schedule.timezoneEmpty")}
        /> : null}
      </div>
      {spec.kind === "interval" ? (
        <p
          id={`${id}-interval-hint`}
          className="type-meta text-[var(--text-secondary)]"
        >
          {t("automations.schedule.intervalHint")}
        </p>
      ) : null}
    </div>
  );
}
