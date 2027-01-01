import { uiLocaleRegistry } from "@dokod/ui-i18n-runtime";
import { readSharedCookie, writeSharedCookie } from "../shared/sharedCookie.ts";

export const supportedDokodLocales = [
  "en",
  "ja",
  "es",
  "pt-BR",
  "ko",
  "de",
  "zh-CN",
  "zh-TW",
  "fr",
  "it",
  "tr",
  "ru",
] as const;
export type DokodLocale = (typeof supportedDokodLocales)[number];

export const ZK_LOCALE_STORAGE_KEY = "zk.locale";
export const ZK_LOCALE_COOKIE_NAME = "zk.locale";

export interface DokodLocaleMeta {
  readonly code: DokodLocale;
  readonly sharedCode: string;
  readonly nativeName: string;
  readonly textLayout: "alphabetic" | "cjk";
  readonly browserPrefixes: readonly string[];
}

const supportedSet = new Set<string>(supportedDokodLocales);

export const dokodLocaleRegistry: readonly DokodLocaleMeta[] = uiLocaleRegistry
  .filter((entry): entry is (typeof uiLocaleRegistry)[number] & { code: DokodLocale } =>
    supportedSet.has(entry.code),
  )
  .map((entry) => ({
    code: entry.code,
    sharedCode: entry.sharedCode,
    nativeName: entry.nativeName,
    textLayout: entry.textLayout,
    browserPrefixes: entry.browserPrefixes,
  }));

export function getDokodLocaleMeta(locale: DokodLocale): DokodLocaleMeta {
  return (
    dokodLocaleRegistry.find((entry) => entry.code === locale) ??
    dokodLocaleRegistry[0]!
  );
}

/** Parses either a BCP 47 tag ("zh-CN", "en-US") or a cross-site sharedCode ("zh", "en"). */
export function parseDokodLocale(raw: string | null | undefined): DokodLocale | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase().replace(/_/g, "-");
  if (!normalized) return null;

  for (const entry of dokodLocaleRegistry) {
    if (
      normalized === entry.code.toLowerCase() ||
      normalized === entry.sharedCode.toLowerCase()
    ) {
      return entry.code;
    }
  }

  let best: { code: DokodLocale; length: number } | null = null;
  for (const entry of dokodLocaleRegistry) {
    for (const prefix of entry.browserPrefixes) {
      if (normalized === prefix || normalized.startsWith(`${prefix}-`)) {
        if (!best || prefix.length > best.length) {
          best = { code: entry.code, length: prefix.length };
        }
      }
    }
  }
  return best?.code ?? null;
}

export function readStoredDokodLocale(): DokodLocale | null {
  if (typeof window !== "undefined") {
    try {
      const fromStorage = parseDokodLocale(
        window.localStorage.getItem(ZK_LOCALE_STORAGE_KEY),
      );
      if (fromStorage) return fromStorage;
    } catch {
      // Ignore storage restrictions.
    }
  }
  return parseDokodLocale(readSharedCookie(ZK_LOCALE_COOKIE_NAME));
}

export function detectBrowserDokodLocale(): DokodLocale {
  if (typeof navigator === "undefined") return "en";
  const candidates =
    Array.isArray(navigator.languages) && navigator.languages.length > 0
      ? navigator.languages
      : navigator.language
        ? [navigator.language]
        : [];
  for (const tag of candidates) {
    const matched = parseDokodLocale(tag);
    if (matched) return matched;
  }
  return "en";
}

/** Resolution order: persisted cross-site zk.locale → navigator.languages → "en". */
export function resolveInitialDokodLocale(): DokodLocale {
  return readStoredDokodLocale() ?? detectBrowserDokodLocale();
}

export function persistDokodLocale(locale: DokodLocale): void {
  const { sharedCode } = getDokodLocaleMeta(locale);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(ZK_LOCALE_STORAGE_KEY, sharedCode);
    } catch {
      // Ignore storage restrictions.
    }
  }
  writeSharedCookie(ZK_LOCALE_COOKIE_NAME, sharedCode);
}

export const DEFAULT_DOCUMENT_TITLE = "doko - dokod";

let fallbackTitleWriter: ((title: string) => void) | null = null;

export function getWorkbenchFallbackTitle(_locale?: DokodLocale): string {
  return DEFAULT_DOCUMENT_TITLE;
}

export function registerDocumentTitleFallbackWriter(
  writer: ((title: string) => void) | null,
): void {
  fallbackTitleWriter = writer;
}

export function applyDokodLocaleToDocument(locale: DokodLocale): void {
  if (typeof document === "undefined") return;
  const meta = getDokodLocaleMeta(locale);
  document.documentElement.lang = locale;
  document.documentElement.setAttribute("data-text-layout", meta.textLayout);
  const fallback = getWorkbenchFallbackTitle(locale);
  if (fallbackTitleWriter) {
    fallbackTitleWriter(fallback);
  } else {
    document.title = fallback;
  }
}
