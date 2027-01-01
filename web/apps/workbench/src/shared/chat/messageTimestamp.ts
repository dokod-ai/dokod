import { formatLocaleDateTime, type DokodLocale } from "../../i18n";

export function parseMessageTimestampMs(
  value: Date | number | string | null | undefined,
): number {
  if (value == null) return 0;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  const raw = value.trim();
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) {
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : 0;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * T3-Code-inspired compact locale-aware timestamp for message footers:
 * - Same calendar day: compact hour + minute following locale (e.g. `14:30`, `2:30 PM`)
 * - Different day, same year: short month + day + time
 * - Different year: year + short month + day + time
 */
export function formatCompactMessageTimestamp(
  value: Date | number | string | null | undefined,
  locale?: DokodLocale,
): string {
  const ms = parseMessageTimestampMs(value);
  if (ms <= 0) return "";
  const now = new Date();
  const date = new Date(ms);
  const sameYear = date.getFullYear() === now.getFullYear();
  const sameDay =
    sameYear &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return formatLocaleDateTime(
      date,
      { hour: "numeric", minute: "2-digit" },
      locale,
    );
  }
  if (sameYear) {
    return formatLocaleDateTime(
      date,
      { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
      locale,
    );
  }
  return formatLocaleDateTime(
    date,
    {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    },
    locale,
  );
}

/** Full locale-aware date and time for native `title` hover tooltips. */
export function formatFullMessageTimestamp(
  value: Date | number | string | null | undefined,
  locale?: DokodLocale,
): string {
  const ms = parseMessageTimestampMs(value);
  if (ms <= 0) return "";
  return formatLocaleDateTime(
    ms,
    { dateStyle: "medium", timeStyle: "medium" },
    locale,
  );
}
