/** The downloads of the user in the tabs of the local browser, for the workbench to show. */

import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { basename } from "node:path";

import { saveUserDownload } from "./downloads.ts";

export interface UserDownload {
  readonly id: string;
  /** The tab that shows it. That tab may have closed: the download goes on without it. */
  readonly tabId: string;
  /** The address that was asked for, before redirects. Empty for a file that the page made itself. */
  readonly url: string;
  readonly filename: string;
  readonly state: "saving" | "saved" | "failed" | "cancelled";
  readonly receivedBytes: number;
  /** 0 when the server does not say. */
  readonly totalBytes: number;
  /** What the saved file takes on disk. */
  readonly savedBytes?: number;
  readonly secondsLeft?: number;
}

interface Entry {
  readonly id: string;
  readonly source: string;
  tabId: string;
  filename: string;
  path: string;
  state: UserDownload["state"];
  receivedBytes: number;
  totalBytes: number;
  savedBytes?: number | undefined;
  secondsLeft: number | undefined;
  /** Absent until Chromium has begun a repeated download. */
  item: Electron.DownloadItem | null;
}

function sizeOnDisk(path: string): number | undefined {
  try {
    return statSync(path).size;
  } catch {
    return undefined;
  }
}

const isWebAddress = (url: string) => /^https?:/iu.test(url);

function summaryOf({ id, tabId, source, filename, state, receivedBytes, totalBytes, savedBytes, secondsLeft }: Entry): UserDownload {
  return {
    id,
    tabId,
    // What a page made can be the whole file as a `data:` address.
    url: isWebAddress(source) ? source : "",
    filename,
    state,
    receivedBytes,
    totalBytes,
    ...(state === "saved" && savedBytes !== undefined ? { savedBytes } : {}),
    ...(state === "saving" && secondsLeft !== undefined ? { secondsLeft } : {}),
  };
}

export class UserDownloads {
  private readonly entries = new Map<string, Entry>();
  private readonly options: {
    readonly dir: () => string;
    readonly onChanged: () => void;
    /** A download was saved or failed. The user has not canceled it. */
    readonly onFinished: (download: UserDownload) => void;
  };

  constructor(options: UserDownloads["options"]) {
    this.options = options;
  }

  list(): readonly UserDownload[] {
    return [...this.entries.values()].map(summaryOf);
  }

  get(id: string): UserDownload | null {
    const entry = this.entries.get(id);
    return entry ? summaryOf(entry) : null;
  }

  /** The download of this address that has not ended yet. */
  running(url: string): UserDownload | null {
    return this.list().find((download) => download.state === "saving" && download.url === url) ?? null;
  }

  latestOf(tabId: string): UserDownload | null {
    return this.list().findLast((download) => download.tabId === tabId) ?? null;
  }

  pathOf(id: string): string | null {
    return this.entries.get(id)?.path ?? null;
  }

  /** Saves a file that Chromium starts to download, and follows it. */
  begin(item: Electron.DownloadItem, tabId: string): void {
    saveUserDownload(item, this.options.dir());
    const source = item.getURLChain()[0] ?? item.getURL();
    const repeated = [...this.entries.values()].find((entry) => !entry.item && entry.source === source && entry.tabId === tabId);
    if (repeated && repeated.state !== "saving") {
      // The user canceled it before Chromium began.
      repeated.item = item;
      item.cancel();
      return;
    }
    const entry: Entry = repeated ?? {
      id: `download_${randomUUID().slice(0, 12)}`,
      source,
      tabId,
      filename: "",
      path: "",
      state: "saving",
      receivedBytes: 0,
      totalBytes: 0,
      secondsLeft: undefined,
      item,
    };
    entry.item = item;
    entry.path = item.getSavePath();
    entry.filename = basename(entry.path);
    this.entries.set(entry.id, entry);

    const fail = () => {
      this.settle(entry, item, "failed");
      // Chromium has used up its own retries, and is still telling its observers about the interruption.
      setImmediate(() => item.cancel());
    };
    item.on("updated", (_event, state) => {
      if (state === "interrupted") return fail();
      this.follow(entry, item);
    });
    item.once("done", (_event, state) => {
      this.settle(entry, item, state === "completed" ? "saved" : state === "cancelled" ? "cancelled" : "failed");
    });
    if (item.getState() === "interrupted") return fail();
    this.follow(entry, item);
  }

  moveTo(id: string, tabId: string): void {
    const entry = this.entries.get(id);
    if (!entry || entry.tabId === tabId) return;
    entry.tabId = tabId;
    this.options.onChanged();
  }

  /** Gets an ended download ready to start again. Returns the address to download, or null when there is nothing to repeat. */
  repeat(id: string): string | null {
    const entry = this.entries.get(id);
    if (!entry || entry.state === "saving") return null;
    Object.assign(entry, { state: "saving", receivedBytes: 0, totalBytes: 0, secondsLeft: undefined, item: null });
    this.options.onChanged();
    return entry.source;
  }

  cancel(id: string): boolean {
    const entry = this.entries.get(id);
    if (entry?.state !== "saving") return false;
    if (entry.item) entry.item.cancel();
    else this.settle(entry, null, "cancelled");
    return true;
  }

  /** Takes an ended download off the list. The file stays. */
  dismiss(id: string): boolean {
    if (this.entries.get(id)?.state === "saving" || !this.entries.delete(id)) return false;
    this.options.onChanged();
    return true;
  }

  private follow(entry: Entry, item: Electron.DownloadItem): void {
    if (entry.item !== item || entry.state !== "saving") return;
    entry.receivedBytes = item.getReceivedBytes();
    entry.totalBytes = item.getTotalBytes();
    const speed = item.getCurrentBytesPerSecond();
    entry.secondsLeft = speed > 0 && entry.totalBytes > 0
      ? Math.max(1, Math.ceil((entry.totalBytes - entry.receivedBytes) / speed))
      : undefined;
    this.options.onChanged();
  }

  private settle(entry: Entry, item: Electron.DownloadItem | null, state: "saved" | "failed" | "cancelled"): void {
    if (entry.item !== item || entry.state !== "saving") return;
    entry.state = state;
    entry.savedBytes = state === "saved" ? sizeOnDisk(entry.path) : undefined;
    this.options.onChanged();
    if (state !== "cancelled") this.options.onFinished(summaryOf(entry));
  }
}
