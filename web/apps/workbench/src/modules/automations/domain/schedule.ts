import type {
  AutomationIntervalUnit,
  AutomationTimeTrigger,
} from "@dokod/sdk";
import { getDokodLocale, t, type DokodLocale } from "../../../i18n";

export type AutomationFrequency =
  | "hourly"
  | "daily"
  | "weekly"
  | "monthly"
  | "once"
  | "interval"
  | "cron";

export interface ScheduleFields {
  kind: AutomationFrequency;
  cron?: string;
  hour?: number;
  minute?: number;
  times?: { hour: number; minute: number }[];
  weekdays?: number[];
  monthDay?: number;
  monthDays?: number[];
  at?: string;
  interval?: number;
  intervalUnit?: AutomationIntervalUnit;
  excludedWeekdays?: number[];
}

export type ReadonlyScheduleFields = Omit<ScheduleFields, "times" | "weekdays" | "monthDays" | "excludedWeekdays"> & {
  readonly times?: readonly { hour: number; minute: number }[];
  readonly weekdays?: readonly number[];
  readonly monthDays?: readonly number[];
  readonly excludedWeekdays?: readonly number[];
};

export function cloneScheduleFields(spec: ReadonlyScheduleFields): ScheduleFields {
  return {
    ...spec,
    times: spec.times?.map((time) => ({ ...time })),
    weekdays: spec.weekdays && [...spec.weekdays],
    monthDays: spec.monthDays && [...spec.monthDays],
    excludedWeekdays: spec.excludedWeekdays && [...spec.excludedWeekdays],
  };
}

export interface ScheduleForm {
  spec: ScheduleFields;
  timezone: string;
}

export function frequencyLabel(kind: AutomationFrequency): string {
  return t(`automations.schedule.frequencies.${kind}`);
}

function ordinalEn(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

export function formatMonthDayOption(day: number): string {
  return t("automations.schedule.monthDayLabel", {
    day,
    ordinal: ordinalEn(day),
  });
}

export interface ScheduleIntervalOption {
  readonly interval: number;
  readonly unit: AutomationIntervalUnit;
}

export const scheduleIntervalPresets: readonly ScheduleIntervalOption[] = [
  { interval: 1, unit: "minutes" },
  { interval: 2, unit: "minutes" },
  { interval: 3, unit: "minutes" },
  { interval: 4, unit: "minutes" },
  { interval: 5, unit: "minutes" },
  { interval: 6, unit: "minutes" },
  { interval: 10, unit: "minutes" },
  { interval: 12, unit: "minutes" },
  { interval: 15, unit: "minutes" },
  { interval: 20, unit: "minutes" },
  { interval: 30, unit: "minutes" },
  { interval: 2, unit: "hours" },
  { interval: 3, unit: "hours" },
  { interval: 4, unit: "hours" },
  { interval: 6, unit: "hours" },
  { interval: 8, unit: "hours" },
  { interval: 12, unit: "hours" },
];

const MAX_ONCE_LEAD_TIME_MS = 30 * 24 * 60 * 60 * 1000;

const INTERVAL_UNIT_MINUTES: Record<AutomationIntervalUnit, number> = {
  minutes: 1,
  hours: 60,
  days: 24 * 60,
};

export function formatIntervalOption(
  interval: number,
  unit: AutomationIntervalUnit,
): string {
  const key =
    unit === "minutes"
      ? "automations.schedule.intervalMinutes"
      : unit === "days"
        ? "automations.schedule.intervalDays"
        : "automations.schedule.intervalHours";
  return t(key, { count: interval });
}

export function isScheduleIntervalValid(
  spec: Readonly<
    Pick<ScheduleFields, "kind" | "interval" | "intervalUnit">
  >,
): boolean {
  if (spec.kind !== "interval") return true;
  const unitMinutes = spec.intervalUnit
    ? INTERVAL_UNIT_MINUTES[spec.intervalUnit]
    : 0;
  if (
    !unitMinutes ||
    !spec.interval ||
    !Number.isInteger(spec.interval) ||
    spec.interval < 1
  ) {
    return false;
  }
  const totalMinutes = spec.interval * unitMinutes;
  return totalMinutes < 60
    ? 60 % totalMinutes === 0
    : totalMinutes <= 1440 &&
        totalMinutes % 60 === 0 &&
        24 % (totalMinutes / 60) === 0;
}

export function supportsScheduleSelections(kind: AutomationFrequency): boolean {
  return kind === "daily" || kind === "weekly" || kind === "monthly";
}

export function scheduleTimes(spec: {
  readonly hour?: number;
  readonly minute?: number;
  readonly times?: readonly { readonly hour: number; readonly minute: number }[];
}): { hour: number; minute: number }[] {
  if (spec.times?.length) {
    return spec.times.map((entry) => ({
      hour: entry.hour,
      minute: entry.minute,
    }));
  }
  return [{ hour: spec.hour ?? 9, minute: spec.minute ?? 0 }];
}

export function scheduleMonthDays(spec: {
  readonly monthDay?: number;
  readonly monthDays?: readonly number[];
}): number[] {
  if (spec.monthDays?.length) return [...spec.monthDays];
  return [spec.monthDay || 1];
}

export function earliestOnceTime(now: number): Date {
  return new Date((Math.floor(now / 60_000) + 1) * 60_000);
}

export function latestOnceTime(now: number): Date {
  return new Date(Math.floor((now + MAX_ONCE_LEAD_TIME_MS) / 60_000) * 60_000);
}

export function isOnceTimeInRange(
  at: Date | null | undefined,
  now: number,
): at is Date {
  const ms = at?.getTime();
  return ms !== undefined && ms > now && ms <= now + MAX_ONCE_LEAD_TIME_MS;
}

function nextQuarter(now: number): Date {
  const quarterHourMs = 15 * 60 * 1000;
  return new Date((Math.floor(now / quarterHourMs) + 1) * quarterHourMs);
}

export function createScheduleClock(timezone: string) {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const partsAt = (date: Date) => {
    const parts = Object.fromEntries(
      format.formatToParts(date).map(({ type, value }) => [type, value]),
    );
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      minutes: Number(parts.hour) * 60 + Number(parts.minute),
    };
  };
  const dateAt = (date: Date) => partsAt(date).date;
  const minutesAt = (date: Date) => partsAt(date).minutes;
  const wallMilliseconds = (date: string, minutes: number) =>
    Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;

  const instantsOnDate = (date: string, minutes: number): Date[] => {
    const wall = wallMilliseconds(date, minutes);
    // Probe both sides of a transition, including non-hour DST and skipped days.
    const offsets = new Set<number>();
    for (const delta of [-36, 0, 36]) {
      const probe = new Date(wall + delta * 3_600_000);
      const parts = partsAt(probe);
      offsets.add(
        wallMilliseconds(parts.date, parts.minutes) - probe.getTime(),
      );
    }
    return [...offsets]
      .map((offset) => new Date(wall - offset))
      .filter((at) => dateAt(at) === date && minutesAt(at) === minutes)
      .sort((a, b) => a.getTime() - b.getTime());
  };
  const onceTimeOnDate = (
    date: Date,
    minutes: number,
    now: number,
  ): Date | null => {
    if (minutesAt(date) === minutes && isOnceTimeInRange(date, now)) {
      return new Date(date);
    }
    const candidates = instantsOnDate(dateAt(date), minutes);
    return (
      candidates.find((at) => isOnceTimeInRange(at, now)) ??
      candidates[0] ??
      null
    );
  };
  const onceDateAt = (
    value: string,
    previous: string | undefined,
    now: number,
  ): Date | null => {
    const preferred = new Date(previous || nextQuarter(now).toISOString());
    const at =
      dateAt(preferred) === value
        ? preferred
        : instantsOnDate(value, minutesAt(preferred)).find((candidate) =>
            isOnceTimeInRange(candidate, now),
          );
    if (isOnceTimeInRange(at, now)) return at;
    for (const next of [
      nextQuarter(now),
      earliestOnceTime(now),
      latestOnceTime(now),
    ]) {
      if (dateAt(next) === value) return next;
    }
    return null;
  };
  return { dateAt, minutesAt, instantsOnDate, onceTimeOnDate, onceDateAt };
}

export function estimateNextRuns(forms: readonly ScheduleForm[], now: number): string[] {
  const instants = new Set<number>();
  for (const { spec, timezone } of forms) {
    if (spec.kind === "interval" || spec.kind === "cron") return [];
    if (spec.kind === "once") {
      const at = Date.parse(spec.at ?? "");
      if (at > now) instants.add(at);
      continue;
    }
    const clock = createScheduleClock(timezone);
    const today = clock.dateAt(new Date(now));
    const currentMinute = clock.minutesAt(new Date(now));
    const day = new Date(today + "T00:00:00Z");
    const minutes = spec.kind === "hourly"
      ? Array.from({ length: 24 }, (_, hour) => hour * 60 + (spec.minute ?? 0))
      : scheduleTimes(spec).map((time) => time.hour * 60 + time.minute).sort((a, b) => a - b);
    const monthDays = scheduleMonthDays(spec);
    let found = 0;
    for (let i = 0; i < 366 && found < 3; i++, day.setUTCDate(day.getUTCDate() + 1)) {
      if (spec.kind === "monthly" && !monthDays.includes(day.getUTCDate())) continue;
      if (spec.kind === "weekly" && !spec.weekdays?.includes(day.getUTCDay())) continue;
      if (spec.kind === "daily" && spec.excludedWeekdays?.includes(day.getUTCDay())) continue;
      const date = day.toISOString().slice(0, 10);
      for (const minute of minutes) {
        if (i === 0 && minute <= currentMinute) continue;
        const first = clock.instantsOnDate(date, minute)[0];
        if (!first || first.getTime() <= now) continue;
        instants.add(first.getTime());
        if (++found === 3) break;
      }
    }
  }
  return [...instants].sort((a, b) => a - b).slice(0, 3).map((at) => new Date(at).toISOString());
}

export function changeFrequency(
  kind: AutomationFrequency,
  previous: ScheduleFields,
  now: number,
): ScheduleFields {
  const time =
    previous.kind !== "hourly" &&
    previous.kind !== "once" &&
    previous.kind !== "interval"
      ? (previous.times?.[0] ?? {
          hour: previous.hour ?? 9,
          minute: previous.minute ?? 0,
        })
      : { hour: 9, minute: 0 };
  const excludedWeekdays = kind === "daily" ? [...(previous.excludedWeekdays ?? [])] : [];
  if (kind === "cron") return { kind, cron: previous.cron ?? "" };
  if (kind === "interval")
    return { kind, interval: 30, intervalUnit: "minutes" };
  if (kind === "once")
    return {
      kind,
      at: nextQuarter(now).toISOString(),
    };
  if (kind === "hourly")
    return { kind, minute: previous.minute ?? 0, excludedWeekdays };
  return {
    kind,
    ...time,
    excludedWeekdays,
    ...(supportsScheduleSelections(kind)
      ? {
          times: supportsScheduleSelections(previous.kind)
            ? scheduleTimes(previous)
            : [time],
        }
      : {}),
    ...(kind === "weekly"
      ? { weekdays: previous.weekdays?.length ? [...previous.weekdays] : [1] }
      : {}),
    ...(kind === "monthly"
      ? {
          monthDays: previous.monthDays?.length
            ? [...previous.monthDays]
            : [previous.monthDay || 1],
          monthDay: previous.monthDays?.[0] ?? (previous.monthDay || 1),
        }
      : {}),
  };
}

export function validateSchedule(
  { spec, timezone }: ScheduleForm,
  now: number,
): string {
  if (spec.kind === "once") {
    const at = spec.at ? Date.parse(spec.at) : NaN;
    if (!Number.isFinite(at) || at <= now) {
      return t("automations.schedule.validation.oncePast");
    }
    return at <= now + MAX_ONCE_LEAD_TIME_MS
      ? ""
      : t("automations.schedule.validation.onceTooFar");
  }
  if (spec.kind === "interval") {
    return isScheduleIntervalValid(spec)
      ? ""
      : t("automations.schedule.validation.invalidInterval");
  }
  try {
    if (!timezone || timezone === "Local")
      return t("automations.schedule.validation.invalidTimezone");
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    return t("automations.schedule.validation.invalidTimezone");
  }
  if (spec.kind === "cron")
    return spec.cron && spec.cron.length <= 128 && spec.cron.trim().split(/\s+/).length === 5
      ? ""
      : t("automations.schedule.validation.invalidCron");
  const unique = (v: number[], min: number, max: number) =>
    v.length > 0 &&
    new Set(v).size === v.length &&
    v.every((n) => Number.isInteger(n) && n >= min && n <= max);
  if (
    (spec.excludedWeekdays?.length ?? 0) > 6 ||
    ((spec.excludedWeekdays?.length ?? 0) > 0 &&
      !unique(spec.excludedWeekdays!, 0, 6))
  )
    return t("automations.schedule.validation.invalidExcludedWeekdays");
  const times = spec.times ?? [
    { hour: spec.hour ?? 0, minute: spec.minute ?? 0 },
  ];
  if (
    !times.length ||
    times.some(
      (entry) =>
        !Number.isInteger(entry.hour) ||
        !Number.isInteger(entry.minute) ||
        entry.hour < 0 ||
        entry.hour > 23 ||
        entry.minute < 0 ||
        entry.minute > 59,
    ) ||
    new Set(times.map((entry) => entry.hour * 60 + entry.minute)).size !==
      times.length
  )
    return t("automations.schedule.validation.invalidTimes");
  if (spec.kind === "weekly" && !unique(spec.weekdays ?? [], 0, 6))
    return t("automations.schedule.validation.missingWeekdays");
  if (
    spec.kind === "monthly" &&
    !unique(spec.monthDays ?? [spec.monthDay || 1], 1, 31)
  )
    return t("automations.schedule.validation.invalidMonthDays");
  if (
    (spec.excludedWeekdays?.length ?? 0) &&
    !unique(spec.excludedWeekdays!, 0, 6)
  )
    return t("automations.schedule.validation.invalidExcludedWeekdays");
  return "";
}

type SummarySchedule = {
  timezone: string;
  spec: Omit<
    ScheduleForm["spec"],
    "times" | "weekdays" | "monthDays" | "excludedWeekdays"
  > & {
    times?: readonly { hour: number; minute: number }[];
    weekdays?: readonly number[];
    monthDays?: readonly number[];
    excludedWeekdays?: readonly number[];
  };
};

export function scheduleSummary(
  schedule: SummarySchedule,
  locale: DokodLocale = getDokodLocale(),
): string {
  const s = schedule.spec;
  if (s.kind === "cron") return s.cron || t("automations.schedule.notSet");
  if (s.kind === "once") {
    const formatted = s.at
      ? new Intl.DateTimeFormat(locale, {
          timeZone: browserTimezone(),
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(s.at))
      : t("automations.schedule.notSet");
    return t("automations.schedule.onceSummary", {
      label: frequencyLabel("once"),
      time: formatted,
    });
  }
  if (s.kind === "interval") {
    return formatIntervalOption(s.interval ?? 1, s.intervalUnit || "hours");
  }
  const sep = t("automations.schedule.listSeparator");
  const weekdayFormat = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: "UTC",
  });
  const formatWeekday = (day: number) =>
    weekdayFormat.format(new Date(Date.UTC(2026, 8, 20 + day)));

  const clock = (s.times ?? [{ hour: s.hour ?? 0, minute: s.minute ?? 0 }])
    .map(
      (entry) =>
        `${String(entry.hour).padStart(2, "0")}:${String(entry.minute).padStart(2, "0")}`,
    )
    .join(sep);

  const selected =
    s.kind === "weekly"
      ? (s.weekdays ?? []).map(formatWeekday).join(sep)
      : s.kind === "monthly"
        ? t("automations.schedule.monthlyDaysSummary", {
            days: (s.monthDays ?? [s.monthDay || 1])
              .map((day) =>
                t("automations.schedule.monthDayListItem", {
                  day,
                  ordinal: ordinalEn(day),
                }),
              )
              .join(sep),
          })
        : "";

  const head = selected
    ? t("automations.schedule.selectedWrapper", {
        label: frequencyLabel(s.kind),
        selected,
      })
    : frequencyLabel(s.kind);

  const timePart =
    s.kind === "hourly"
      ? t("automations.schedule.hourlyMinuteSummary", {
          minute: String(s.minute ?? 0).padStart(2, "0"),
        })
      : clock;

  if (s.kind === "daily" && s.excludedWeekdays?.length) {
    const days = allWeekdays.filter((day) => !s.excludedWeekdays?.includes(day));
    const label = days.length === 5 && !days.includes(0) && !days.includes(6)
      ? t("automations.trigger.weekdays")
      : days.map(formatWeekday).join(sep);
    return label + " " + timePart;
  }
  return head + " " + timePart;
}

export const browserTimezone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const weekdayNumbers = new Map([
  ["SUN", 0], ["MON", 1], ["TUE", 2], ["WED", 3],
  ["THU", 4], ["FRI", 5], ["SAT", 6],
]);
const allWeekdays = [0, 1, 2, 3, 4, 5, 6];

function cronValues(
  field: string,
  low: number,
  high: number,
  names?: ReadonlyMap<string, number>,
): number[] | undefined {
  const values: number[] = [];
  const number = (value: string) =>
    names?.get(value) ?? (/^\d+$/.test(value) ? Number(value) : NaN);
  for (const term of field.split(",")) {
    const [first, last, extra] = term.split("-");
    const start = number(first ?? "");
    const end = last === undefined ? start : number(last);
    if (extra !== undefined || !Number.isInteger(start) || !Number.isInteger(end)
        || start < low || end > high || end < start) return undefined;
    for (let value = start; value <= end; value++) values.push(value);
  }
  return [...new Set(values)].sort((a, b) => a - b);
}

export function decodeSchedule(trigger: AutomationTimeTrigger): ScheduleForm {
  if (trigger.type === "once") {
    return { timezone: browserTimezone(), spec: { kind: "once", at: trigger.at } };
  }
  if (trigger.type === "interval") {
    return {
      timezone: browserTimezone(),
      spec: { kind: "interval", interval: trigger.every, intervalUnit: trigger.unit },
    };
  }
  const { cron, timezone } = trigger;
  const native: ScheduleForm = { timezone, spec: { kind: "cron", cron } };
  const fields = cron.toUpperCase().trim().split(/\s+/);
  if (fields.length !== 5) return native;
  const [minute, hour, day, month, weekday] = fields;
  if (!minute || !hour || !day || month !== "*" || !weekday ||
      (day !== "*" && weekday !== "*")) return native;
  const minutes = cronValues(minute, 0, 59);
  if (!minutes?.length) return native;
  if (hour === "*" && day === "*" && weekday === "*" && minutes.length === 1) {
    return { timezone, spec: { kind: "hourly", minute: minutes[0] } };
  }
  const hours = cronValues(hour, 0, 23);
  if (!hours?.length || hours.length * minutes.length > 32) return native;
  const times = hours.flatMap((hour) => minutes.map((minute) => ({ hour, minute })));
  if (day !== "*") {
    const monthDays = cronValues(day, 1, 31);
    return monthDays ? { timezone, spec: { kind: "monthly", times, monthDays } } : native;
  }
  if (weekday === "*") return { timezone, spec: { kind: "daily", times } };
  const parsed = cronValues(weekday, 0, 7, weekdayNumbers);
  if (!parsed) return native;
  const weekdays = [...new Set(parsed.map((day) => day % 7))];
  const excludedWeekdays = allWeekdays.filter((day) => !weekdays.includes(day));
  if (excludedWeekdays.every((day) => day === 0 || day === 6)) {
    return { timezone, spec: { kind: "daily", times, excludedWeekdays } };
  }
  return { timezone, spec: { kind: "weekly", times, weekdays } };
}

function compactNumbers(numbers: readonly number[]): string {
  const ranges: { first: number; last: number }[] = [];
  for (const value of [...new Set(numbers)].sort((a, b) => a - b)) {
    const previous = ranges.at(-1);
    if (previous && value === previous.last + 1) previous.last = value;
    else ranges.push({ first: value, last: value });
  }
  return ranges.map(({ first, last }) => first === last ? String(first) : `${first}-${last}`).join(",");
}

// Matching minute/hour groups share one cron. Different groups become their
// own triggers so independent hour and minute lists cannot add extra runs.
export function encodeSchedule(
  { spec, timezone }: ScheduleForm,
  id?: string,
): AutomationTimeTrigger[] {
  if (spec.kind === "once") return [{ id, type: "once", at: spec.at ?? "" }];
  if (spec.kind === "interval") {
    return [{ id, type: "interval", every: spec.interval ?? 0, unit: spec.intervalUnit ?? "days" }];
  }
  if (spec.kind === "cron") {
    return [{ id, type: "cron", cron: (spec.cron ?? "").trim().replace(/\s+/g, " "), timezone }];
  }
  const monthDay = spec.kind === "monthly" ? compactNumbers(scheduleMonthDays(spec)) : "*";
  const days = spec.kind === "weekly"
    ? (spec.weekdays ?? [])
    : spec.kind === "daily"
      ? allWeekdays.filter((day) => !spec.excludedWeekdays?.includes(day))
      : allWeekdays;
  const weekday = days.length === 7 ? "*" : compactNumbers(days);
  if (spec.kind === "hourly") {
    return [{ id, type: "cron", cron: `${spec.minute ?? 0} * * * *`, timezone }];
  }
  const hoursByMinute = new Map<number, number[]>();
  for (const { hour, minute } of scheduleTimes(spec)) {
    const selected = hoursByMinute.get(minute) ?? [];
    selected.push(hour);
    hoursByMinute.set(minute, selected);
  }
  return [...hoursByMinute].map(([minute, hours], index) => ({
    id: index === 0 ? id : undefined,
    type: "cron",
    cron: `${minute} ${compactNumbers(hours)} ${monthDay} * ${weekday}`,
    timezone,
  }));
}
