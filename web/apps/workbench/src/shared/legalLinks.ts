import type { DokodLocale } from "../i18n";

// The legal pages live under dokod.ai/<locale>/{terms,privacy} (dokod-web), one path per UI locale.
const LEGAL_LOCALE_PATH: Record<DokodLocale, string> = {
  en: "en",
  "zh-CN": "zh",
  "zh-TW": "zh-tw",
  ja: "ja",
  ko: "ko",
  es: "es",
  "pt-BR": "pt-br",
  de: "de",
  fr: "fr",
  it: "it",
  tr: "tr",
  ru: "ru",
};

export function legalHref(locale: DokodLocale, page: "terms" | "privacy"): string {
  return `https://dokod.ai/${LEGAL_LOCALE_PATH[locale] ?? "en"}/${page}`;
}
