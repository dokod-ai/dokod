import { getLocalReadCacheAccount } from "../localReadCache";

const STORAGE_KEY_PREFIX = "dokod.workbench.paletteLastChoice.v1";

/** `@` is the Prompts palette, `$` the Workflow palette; each keeps its own last choice. */
export type RememberedPalette = "@" | "$";

function storageKey(palette: RememberedPalette): string {
  const accountId = getLocalReadCacheAccount();
  return accountId ? `${STORAGE_KEY_PREFIX}:${accountId}:${palette}` : "";
}

export function rememberPaletteChoice(palette: RememberedPalette, itemKey: string): void {
  const key = storageKey(palette);
  if (!key) return;
  try {
    window.localStorage.setItem(key, itemKey);
  } catch {}
}

export function recallPaletteChoice(palette: RememberedPalette): string {
  const key = storageKey(palette);
  if (!key) return "";
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
