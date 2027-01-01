import { app, type BrowserWindow, type DownloadItem, type IpcMainInvokeEvent, type WebContents } from "electron";
import { basename } from "node:path";

/** `cancelled`: the user closed the save dialog. */
export type FileDownloadResult = "saved" | "cancelled" | "failed";

interface PendingDownload {
  readonly url: string;
  readonly name: string;
  readonly settle: (result: FileDownloadResult) => void;
}

/** The address as Chromium reports it back, or null for one the page may not have saved. */
export function downloadAddress(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const url = URL.parse(raw);
  // A Blob only the page itself can have made: Chromium resolves it inside this partition.
  if (url?.protocol === "blob:") return url.href;
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
  return url.href;
}

function follow(item: DownloadItem, { name, settle }: PendingDownload): void {
  // A bare name lets macOS open the dialog in the folder it was last used in.
  if (name) item.setSaveDialogOptions({ defaultPath: name });
  item.on("updated", (_event, state) => {
    // Chromium has used up its own retries, and would wait for a resume nobody offers.
    if (state !== "interrupted") return;
    settle("failed");
    // Chromium is still telling its observers about the interruption.
    setImmediate(() => item.cancel());
  });
  item.once("done", (_event, state) => {
    settle(state === "completed" ? "saved" : state === "cancelled" ? "cancelled" : "failed");
  });
}

/**
 * Once its dialog is answered, a download that was cut off meanwhile asks for its file again right away.
 * Chromium drops another one started in that instant without a word.
 */
const nextSaveDelayMs = 300;
/** How long a server may take to start sending a file before the ones behind it go on. */
const answerTimeoutMs = 30_000;

/**
 * Saves files for the workbench: Chromium asks where to keep each one and
 * streams it there. Downloads the page starts by itself keep Electron's default.
 *
 * AppKit never shows a save dialog asked for while the window has another sheet
 * up, and the download would wait for its answer with the file in a hidden
 * temporary one. So each file is only asked for once the last dialog is gone.
 */
export function attachFileDownloads(
  window: BrowserWindow,
  fromWorkbench: (event: Pick<IpcMainInvokeEvent, "senderFrame">) => boolean,
): void {
  const contents = window.webContents;
  const partition = contents.session;
  const waiting: PendingDownload[] = [];
  /** Asked for, with its dialog still to come or on screen. */
  let asking: { readonly pending: PendingDownload; readonly unanswered: NodeJS.Timeout; item?: DownloadItem } | undefined;
  /** Given up on, though Chromium still waits for the server. */
  const abandoned: string[] = [];
  let sheet = false;
  let pause: NodeJS.Timeout | undefined;

  const next = (): void => {
    if (asking || sheet || pause || window.isDestroyed()) return;
    const pending = waiting.shift();
    if (!pending) return;
    asking = {
      pending,
      unanswered: setTimeout(() => {
        abandoned.push(pending.url);
        pending.settle("failed");
        release();
      }, answerTimeoutMs),
    };
    contents.downloadURL(pending.url);
  };
  const release = (): void => {
    clearTimeout(asking?.unanswered);
    asking = undefined;
    clearTimeout(pause);
    pause = setTimeout(() => {
      pause = undefined;
      next();
    }, nextSaveDelayMs);
  };
  const onDownload = (event: Electron.Event, item: DownloadItem, source?: WebContents): void => {
    if (source !== contents) return;
    const url = item.getURLChain()[0]!;
    if (!asking || asking.item || asking.pending.url !== url) {
      // Its dialog would come up over another one. After a retry the first of the two answers is the one saved.
      const late = abandoned.indexOf(url);
      if (late >= 0) {
        abandoned.splice(late, 1);
        event.preventDefault();
      }
      return;
    }
    const current = asking;
    clearTimeout(current.unanswered);
    current.item = item;
    follow(item, current.pending);
    item.once("done", () => {
      // One that failed before its dialog came up; otherwise the dialog going away is what counts.
      if (!sheet && asking === current) release();
    });
  };
  partition.on("will-download", onDownload);
  window.on("sheet-begin", () => { sheet = true; });
  window.on("sheet-end", () => {
    sheet = false;
    if (!asking || asking.item) release();
  });
  const stop = (): void => {
    clearTimeout(asking?.unanswered);
    // Its dialog goes with the window, so nothing else would remove what was downloaded so far.
    if (asking?.item) asking.item.cancel();
    else asking?.pending.settle("cancelled");
    for (const { settle } of waiting.splice(0)) settle("cancelled");
  };
  // Closing the windows would end the dialog as if the user had accepted the suggested place.
  app.on("before-quit", stop);
  contents.once("destroyed", () => {
    partition.off("will-download", onDownload);
    app.off("before-quit", stop);
    stop();
  });

  contents.ipc.handle("file-download:save", (event, rawUrl: unknown, rawName: unknown): Promise<FileDownloadResult> | FileDownloadResult => {
    const url = downloadAddress(rawUrl);
    if (!fromWorkbench(event) || !url) return "failed";
    const name = typeof rawName === "string" ? basename(rawName) : "";
    return new Promise(settle => {
      waiting.push({ url, name, settle });
      next();
    });
  });
}
