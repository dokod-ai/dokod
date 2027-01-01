import { formatLocaleDateTime, type DokodLocale } from "../i18n";
import type { AuxOutputKind } from "./outputSearchItems";

const relativeFormatterCache = new Map<DokodLocale, Intl.RelativeTimeFormat>();

export function formatRelativeOutputTime(timestampMs: number, locale: DokodLocale): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return "";
  const deltaSec = Math.round((timestampMs - Date.now()) / 1000);
  const absSec = Math.abs(deltaSec);
  let formatter = relativeFormatterCache.get(locale);
  if (!formatter) {
    formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    relativeFormatterCache.set(locale, formatter);
  }
  if (absSec < 60) return formatter.format(0, "second");
  if (absSec < 3600) return formatter.format(Math.round(deltaSec / 60), "minute");
  if (absSec < 86400) return formatter.format(Math.round(deltaSec / 3600), "hour");
  if (absSec < 86400 * 7) return formatter.format(Math.round(deltaSec / 86400), "day");
  return formatLocaleDateTime(new Date(timestampMs), { month: "short", day: "numeric" }, locale);
}

export function outputKindLabelKey(kind: AuxOutputKind): string {
  switch (kind) {
    case "pull-request":
      return "common.commandPalette.outputs.kinds.pullRequest";
    case "image":
      return "common.commandPalette.outputs.kinds.image";
    case "html":
      return "common.commandPalette.outputs.kinds.html";
    case "drive":
      return "common.commandPalette.outputs.kinds.drive";
    case "web-preview":
      return "common.commandPalette.outputs.kinds.webPreview";
    default:
      return "common.commandPalette.outputs.kinds.file";
  }
}
