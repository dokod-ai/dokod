import type { DokodLocale } from "../i18n/locale";

/**
 * Regional locale affinity for channels and connectors.
 * Keys omitted from this table are treated as universal (all locales).
 */
export const INTEGRATION_TARGET_LOCALES: Readonly<
  Record<string, readonly DokodLocale[]>
> = {
  feishu: ["zh-CN", "zh-TW"],
  "tencent-docs": ["zh-CN"],
};

function normalizeLocaleTag(locale: string): string {
  return locale.trim().toLowerCase().replace(/_/g, "-");
}

function primaryLanguage(normalizedLocale: string): string {
  const dash = normalizedLocale.indexOf("-");
  return dash === -1 ? normalizedLocale : normalizedLocale.slice(0, dash);
}

/**
 * Affinity tier for sorting locale-scoped items (lower sorts earlier):
 * 0 = exact locale match (e.g. "zh-CN" matches "zh-CN")
 * 1 = same language family (e.g. "zh-CN" matches "zh-TW")
 * 2 = universal / unspecified target locales
 * 3 = targeted at other locales
 */
export function localeAffinityRank(
  targetLocales: readonly string[] | undefined,
  currentLocale: string,
): 0 | 1 | 2 | 3 {
  if (!targetLocales || targetLocales.length === 0) return 2;
  const normalizedCurrent = normalizeLocaleTag(currentLocale);
  if (!normalizedCurrent) return 2;
  const currentLang = primaryLanguage(normalizedCurrent);
  let sameLanguage = false;
  for (const candidate of targetLocales) {
    const normalizedCandidate = normalizeLocaleTag(candidate);
    if (!normalizedCandidate) continue;
    if (normalizedCandidate === normalizedCurrent) return 0;
    if (primaryLanguage(normalizedCandidate) === currentLang) {
      sameLanguage = true;
    }
  }
  return sameLanguage ? 1 : 3;
}

/**
 * Stably sorts items by locale affinity: exact match > same language family >
 * universal (no target locales) > other locales, preserving original order
 * within each tier.
 */
export function sortByLocaleAffinity<T>(
  items: readonly T[],
  locale: string,
  getLocales: (item: T) => readonly string[] | undefined,
): T[] {
  return items
    .map((item, index) => ({
      item,
      index,
      rank: localeAffinityRank(getLocales(item), locale),
    }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.item);
}
