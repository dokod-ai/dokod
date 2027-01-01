type TranslateFn = (key: string, params?: Record<string, string | number>) => string;

export function formatMatterTimelineTime(
  createdAt: string,
  translate: TranslateFn,
  nowMs = Date.now(),
): string {
  const then = Date.parse(createdAt);
  if (!Number.isFinite(then)) return "";
  const minutes = Math.floor(Math.max(0, nowMs - then) / 60_000);
  if (minutes < 1) return translate("assistant.matters.time.now");
  if (minutes < 60) return translate("assistant.matters.time.minutesAgo", { count: minutes });
  if (minutes < 1440) {
    return translate("assistant.matters.time.hoursAgo", { count: Math.floor(minutes / 60) });
  }
  return translate("assistant.matters.time.daysAgo", { count: Math.floor(minutes / 1440) });
}
