import type { AgreedLocale, AgreedLocalePort } from "../../application/locale-service";

const KEY = "dokod.assistant.agreedLocale";

/** One record per browser: after another account signed in here, the language on screen is that account's choice. */
export function createBrowserAgreedLocale(accountId: string): AgreedLocalePort {
  // Kept for this page when storage is unavailable.
  let unsaved: AgreedLocale | null = null;
  return {
    read() {
      try {
        const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as (AgreedLocale & { accountId: string }) | null;
        if (saved) return saved.accountId === accountId ? { locale: saved.locale } : null;
      } catch {
        // Fall through to what this page knows.
      }
      return unsaved;
    },
    write(agreed) {
      try {
        localStorage.setItem(KEY, JSON.stringify({ accountId, locale: agreed.locale }));
        unsaved = null;
      } catch {
        unsaved = agreed;
      }
    },
  };
}
