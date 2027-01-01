import type { IDriveSaves } from "../../drive/contract";
import type { DesktopBrowserDownload, DesktopBrowserTabSummary } from "../contract.ts";

// The desktop bridge exposes metadata only. Never replay the download URL.
export function chooseDownload(saves: IDriveSaves, id: string) {
  const picker = document.createElement("input");
  picker.type = "file";
  picker.onchange = () => {
    const file = picker.files?.[0];
    if (file) void saves.save({ kind: "file", key: "desktop:" + id, createFile: () => file });
  };
  picker.click();
}

/**
 * How the active tab shows its downloads. A tab without a page has room for the latest one
 * (`card`). Over a page they are lines under the address bar (`lines`).
 */
export function tabDownloads(
  downloads: readonly DesktopBrowserDownload[],
  tab: Pick<DesktopBrowserTabSummary, "tabId" | "url" | "failure" | "ownerKind"> | null,
): { readonly card?: DesktopBrowserDownload; readonly lines: readonly DesktopBrowserDownload[] } {
  const own = tab ? downloads.filter((download) => download.tabId === tab.tabId) : [];
  if (!tab || tab.url || tab.failure || tab.ownerKind === "agent") return { lines: own };
  const card = own.at(-1);
  return card ? { card, lines: [] } : { lines: [] };
}

/** From 0 to 100, or `null` when the server does not say how large the file is. */
export function downloadPercent({ receivedBytes, totalBytes }: DesktopBrowserDownload): number | null {
  return totalBytes > 0 ? Math.min(100, (receivedBytes / totalBytes) * 100) : null;
}

/** A rough time in one unit, such as 8 seconds or 3 minutes. */
export function roughTime(seconds: number): { readonly value: number; readonly unit: "second" | "minute" | "hour" } {
  if (seconds < 90) return { value: Math.round(seconds), unit: "second" };
  if (seconds < 90 * 60) return { value: Math.round(seconds / 60), unit: "minute" };
  return { value: Math.round(seconds / 3600), unit: "hour" };
}
