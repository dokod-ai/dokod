import type { IDriveSaves } from "../../drive/contract";
import type { DesktopBrowserDownload, DesktopBrowserTabSummary } from "../contract.ts";

/** A chosen file that is not the one that was downloaded, and what shows it. */
export interface WrongDownload {
  readonly file: File;
  readonly reason: "name" | "size";
}

/**
 * Catches a slip in the file dialog, and no more than that: a file that passes may still be another
 * one. Without `savedBytes` only a smaller file is surely wrong, because the last progress can be
 * short of the end, and servers announce the size of compressed data.
 */
export function wrongDownload(
  { filename, receivedBytes, totalBytes, savedBytes }: DesktopBrowserDownload,
  file: File,
): WrongDownload | null {
  // macOS may spell the same accented name in two ways.
  if (file.name.normalize() !== filename.normalize()) return { file, reason: "name" };
  const sizeDiffers =
    savedBytes === undefined ? file.size < Math.max(receivedBytes, totalBytes) : file.size !== savedBytes;
  return sizeDiffers ? { file, reason: "size" } : null;
}

/**
 * Lets the user pick the file that was downloaded, and saves it as that download. The desktop bridge
 * exposes metadata only. Never replay the download URL.
 */
export function chooseDownload(
  saves: IDriveSaves,
  download: DesktopBrowserDownload,
  /** Once the dialog is gone. Nothing was uploaded when the file is another one. */
  onEnd: (result: "cancelled" | "uploading" | WrongDownload) => void,
): void {
  const picker = document.createElement("input");
  picker.type = "file";
  picker.oncancel = () => onEnd("cancelled");
  picker.onchange = () => {
    const file = picker.files?.[0];
    if (!file) return onEnd("cancelled");
    const wrong = wrongDownload(download, file);
    onEnd(wrong ?? "uploading");
    if (!wrong) void saves.save({ kind: "file", key: "desktop:" + download.id, createFile: () => file });
  };
  picker.click();
}

/** Uploads a file that the user picked instead of the download, without a link between the two. */
export async function savePickedFile(saves: IDriveSaves, file: File): Promise<void> {
  await saves.save({ kind: "file", key: "picked:" + crypto.randomUUID(), createFile: () => file });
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
