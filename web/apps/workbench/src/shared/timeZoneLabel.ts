import type { DokodLocale } from "../i18n";

/** The everyday Chinese names; the platform's own read "北美东部时间" and "中国标准时间". */
const CHINESE_NAMES: Readonly<Record<string, string>> = {
  "America/New_York": "美东时间",
  "America/Chicago": "美中时间",
  "America/Denver": "美国山地时间",
  "America/Los_Angeles": "美西时间",
  "Asia/Shanghai": "北京时间",
};

/** A time zone as people say it, such as "美东时间"; the zone itself when it has no such name. */
export function timeZoneLabel(timeZone: string, locale: DokodLocale): string {
  if (!timeZone || timeZone === "UTC") return timeZone;
  const everyday = locale === "zh-CN" ? CHINESE_NAMES[timeZone] : undefined;
  if (everyday) return everyday;
  try {
    const name = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "longGeneric" })
      .formatToParts(new Date())
      .find(part => part.type === "timeZoneName")?.value;
    return name && !/^(?:GMT|UTC)/.test(name) ? name : timeZone;
  } catch {
    return timeZone;
  }
}
