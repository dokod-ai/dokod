import { DokodClientError } from "@dokod/sdk";
import { downloadFileContent } from "@dokod/sdk/transfers";
import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../i18n";
import { desktopFileSave, isDesktopShell } from "./desktopShell";

const BLOB_REVOKE_DELAY_MS = 10_000;
const DOWNLOAD_RETRY_DELAY_MS = 250;
const TRANSIENT_STATUSES = new Set([502, 503, 504]);
/** A desktop client without its own file saving gets files up to this size through memory. */
const MAX_IN_MEMORY_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const IN_MEMORY_DOWNLOAD_TIMEOUT_MS = 60_000;
/** How long an older desktop client, which may never answer, keeps the button and the next file waiting. */
const OLDER_CLIENT_ANSWER_MS = 60_000;

export function sanitizeDownloadFilename(name?: string): string {
  const base = (name ?? "").split(/[\\/]/).at(-1)?.trim() ?? "";
  const cleaned = Array.from(base)
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join("")
    .replace(/[<>:"|?*]/g, "_")
    .trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "download";
  }
  return cleaned;
}

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

function triggerAnchorDownload(href: string, downloadName: string): void {
  const link = document.createElement("a");
  link.href = href;
  link.download = downloadName;
  // A cross-origin error response has no attachment header and would replace the workbench.
  if (link.protocol === "https:" || link.protocol === "http:") {
    link.target = "_blank";
  }
  link.rel = "noopener noreferrer";
  link.referrerPolicy = "no-referrer";
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

function waitForDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function httpFailure(status: number): DokodClientError {
  return new DokodClientError(
    "Download failed",
    status,
    status === 404
      ? "RESOURCE_NOT_FOUND"
      : status >= 500
        ? "NETWORK_UNCONFIRMED"
        : "DOWNLOAD_TRANSFER_FAILED",
  );
}

/** The bytes at `url`, or null when they are too many or too slow for memory, or not readable by a page. */
async function readIntoMemory(url: string): Promise<Blob | null> {
  const signal = AbortSignal.timeout(IN_MEMORY_DOWNLOAD_TIMEOUT_MS);
  let response: Response;
  try {
    response = await downloadFileContent(url, { signal });
  } catch {
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw httpFailure(response.status);
  }
  const reader = response.body!.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  // Some proxies drop the length, so what arrives is counted as well.
  const size = Number(response.headers.get("content-length"));
  let received = 0;
  try {
    while (Math.max(size, received) <= MAX_IN_MEMORY_DOWNLOAD_BYTES) {
      const { done, value } = await reader.read();
      if (done) return new Blob(chunks, { type: response.headers.get("content-type") ?? "" });
      chunks.push(value);
      received += value.byteLength;
    }
    await reader.cancel().catch(() => {});
    return null;
  } catch {
    if (signal.aborted) return null;
    throw new DokodClientError("Download connection interrupted", 0, "NETWORK_UNCONFIRMED");
  }
}

/**
 * `started`: the browser took it over, and the page never learns how it ends. The others are the desktop
 * client's answer once the file is on disk or will not be; `saved` and `failed` were already told to the user.
 */
export type FileDownloadResult = "started" | "saved" | "cancelled" | "failed";

/** The last file handed to a desktop client that cannot take several at once. */
let lastSave: Promise<unknown> = Promise.resolve();

/** Leaves the file to the desktop client until it is saved or not; null where there is none that saves files. */
function saveInDesktop(url: string, safeName: string): Promise<FileDownloadResult> | null {
  const desktop = desktopFileSave();
  if (!desktop) return null;
  // The view that asked may be gone by the time a long download ends, so the notice comes from here.
  const save = async (): Promise<FileDownloadResult> => {
    const result = await desktop.save(url, safeName).catch(() => "failed" as const);
    if (result === "saved") toast.success(t("agent.deliverables.fileSaved", { name: safeName }));
    else if (result === "failed") toast.error(t("agent.deliverables.downloadFailed"), { description: safeName });
    else if (result !== "cancelled") return "started";
    return result;
  };
  if (desktop.queuesSaves) return save();
  // A later answer is still told to the user.
  const saving = lastSave.then(() => new Promise<FileDownloadResult>((resolve) => {
    const unanswered = setTimeout(resolve, OLDER_CLIENT_ANSWER_MS, "started");
    void save().then(resolve).finally(() => clearTimeout(unanswered));
  }));
  lastSave = saving;
  return saving;
}

/**
 * The caller requests an attachment URL. The browser or the desktop client streams it directly to disk.
 * Older desktop clients open such a URL in the system browser, but show a save dialog for bytes the page holds.
 */
export async function downloadFileFromUrl(url: string, fileName: string): Promise<FileDownloadResult> {
  const local = url.startsWith("blob:");
  if (!local && !isSafeHttpUrl(url)) {
    throw new DokodClientError("Invalid download URL", 0, "INVALID_INPUT");
  }
  const safeName = sanitizeDownloadFilename(fileName);
  const saving = saveInDesktop(url, safeName);
  if (saving) return saving;
  const blob = !local && isDesktopShell() ? await readIntoMemory(url) : null;
  if (blob) return downloadBlob(blob, safeName);
  triggerAnchorDownload(url, safeName);
  return "started";
}

/** Saves bytes the page already holds. */
export async function downloadBlob(blob: Blob, fileName: string): Promise<FileDownloadResult> {
  const blobUrl = URL.createObjectURL(blob);
  const safeName = sanitizeDownloadFilename(fileName);
  try {
    // The desktop client may read it only after an earlier file was saved.
    const saving = saveInDesktop(blobUrl, safeName);
    if (saving) return await saving;
    triggerAnchorDownload(blobUrl, safeName);
    return "started";
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), BLOB_REVOKE_DELAY_MS);
  }
}

function dataUrlBlob(url: string): Blob {
  const comma = url.indexOf(",");
  const head = url.slice("data:".length, comma);
  const body = decodeURIComponent(url.slice(comma + 1));
  const base64 = /;base64$/i.test(head);
  return new Blob([base64 ? Uint8Array.from(atob(body), (char) => char.charCodeAt(0)) : body], {
    type: head.split(";", 1)[0],
  });
}

export async function readExternalImage(url: string, name: string, signal: AbortSignal): Promise<File> {
  if (!isSafeHttpUrl(url)) throw new DokodClientError("Invalid image URL", 0, "INVALID_INPUT");
  const response = await downloadFileContent(url, { signal, redirect: "error", retry: false });
  if (!response.ok || !response.headers.get("content-type")?.toLowerCase().startsWith("image/")) {
    await response.body?.cancel();
    throw new DokodClientError("Cannot read image", response.status, "INVALID_RESPONSE");
  }
  const blob = await response.blob();
  return new File([blob], sanitizeDownloadFilename(name), { type: blob.type });
}

/** External images have no dokod signature. Use a local Blob so a cross-origin URL cannot navigate away. */
export async function downloadExternalImage(url: string, fileName: string, signal: AbortSignal): Promise<FileDownloadResult> {
  signal.throwIfAborted();
  const safeName = sanitizeDownloadFilename(fileName);
  // The desktop client saves no `data:` address itself.
  if (url.startsWith("data:") && desktopFileSave()) return downloadBlob(dataUrlBlob(url), safeName);
  if (url.startsWith("blob:") || url.startsWith("data:")) {
    const saving = saveInDesktop(url, safeName);
    if (saving) return saving;
    triggerAnchorDownload(url, safeName);
    return "started";
  }
  if (!isSafeHttpUrl(url)) {
    throw new DokodClientError("Invalid download URL", 0, "INVALID_INPUT");
  }
  const saving = saveInDesktop(url, safeName);
  if (saving) return saving;
  const maxAttempts = 2;
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    try {
      const response = await downloadFileContent(url, {
        signal,
        redirect: "error",
        retry: false,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        if (attempt < maxAttempts && TRANSIENT_STATUSES.has(response.status)) {
          await waitForDelay(DOWNLOAD_RETRY_DELAY_MS, signal);
          continue;
        }
        throw httpFailure(response.status);
      }
      const blob = await response.blob();
      signal.throwIfAborted();
      return await downloadBlob(blob, safeName);
    } catch (error) {
      signal.throwIfAborted();
      const nonRetryableHttp =
        error instanceof DokodClientError &&
        (error.kind === "INVALID_RESPONSE" ||
          (error.status > 0 && !TRANSIENT_STATUSES.has(error.status)));
      if (!nonRetryableHttp && attempt < maxAttempts) {
        await waitForDelay(DOWNLOAD_RETRY_DELAY_MS, signal);
        continue;
      }
      if (error instanceof DokodClientError) {
        throw error;
      }
      throw new DokodClientError("Download connection interrupted", 0, "NETWORK_UNCONFIRMED");
    }
  }
}
