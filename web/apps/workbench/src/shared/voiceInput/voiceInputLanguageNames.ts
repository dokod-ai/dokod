/**
 * Each language is named in itself, whatever language the browser or client uses, so a reader
 * recognises their own without translating. The multilingual package keeps the picker's label.
 */
const NATIVE_LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  be: "Беларуская",
  de: "Deutsch",
  en: "English",
  es: "Español",
  fr: "Français",
  hr: "Hrvatski",
  it: "Italiano",
  ja: "日本語",
  ko: "한국어",
  pl: "Polski",
  ru: "Русский",
  th: "ไทย",
  uk: "Українська",
  vi: "Tiếng Việt",
  yue: "粵語",
  zh: "中文",
};

export function voiceInputLanguageName(code: string, multilingual: string): string {
  if (code === "multi") return multilingual;
  return NATIVE_LANGUAGE_NAMES[code] ?? code.toUpperCase();
}
