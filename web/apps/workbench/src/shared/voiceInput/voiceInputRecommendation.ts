import type { VoiceInputPackageInfo } from "./voiceInputEngine";

function rank(a: VoiceInputPackageInfo, b: VoiceInputPackageInfo): number {
  // A live model shows text while the user speaks, so it is the better first pick.
  if (a.kind !== b.kind) return a.kind === "streaming" ? -1 : 1;
  // A package that names fewer languages is more likely the dedicated model for this one.
  if (a.languages.length !== b.languages.length) return a.languages.length - b.languages.length;
  return a.id.localeCompare(b.id);
}

// The picker's fixed order. `pt` and `tr` have no voice package yet but keep their position
// for when one is added.
const languageOrder = [
  "en", "ja", "es", "pt", "ko", "de", "fr", "zh", "it", "tr", "ru",
  "pl", "uk", "yue", "th", "vi", "be", "hr",
];

export interface VoiceInputLanguage {
  language: string;
  pkg: VoiceInputPackageInfo;
  ready: boolean;
}

/** List each available language once in the fixed order, with automatic detection last. */
export function voiceInputLanguages(
  packages: readonly VoiceInputPackageInfo[],
  isReady = (pkg: VoiceInputPackageInfo) => pkg.installed,
): VoiceInputLanguage[] {
  const available = packages.flatMap(pkg => pkg.languages).filter(language => language !== "multi");
  const ranked = [...packages].sort(rank);
  const rows: VoiceInputLanguage[] = [];
  for (const language of new Set([...languageOrder, ...available, "multi"])) {
    const candidates = ranked.filter(pkg => pkg.languages.includes(language));
    if (!candidates.length) continue;
    const installed = candidates.find(isReady);
    rows.push({ language, pkg: installed ?? candidates[0], ready: !!installed });
  }
  return rows;
}

/** A legacy shared package alone cannot tell us which of its languages the user spoke. */
export function selectedVoiceInputLanguage(
  pkg: VoiceInputPackageInfo,
  language: string | null,
): string | undefined {
  if (language && pkg.languages.includes(language)) return language;
  if (pkg.languages.length === 1) return pkg.languages[0];
  if (pkg.languages.includes("zh")) return "zh";
  return undefined;
}
