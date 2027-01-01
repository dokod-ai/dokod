/** Files that pages of an Agent have downloaded and that its scripts made, on disk under one folder per session and tab. */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";

import { pruneArtifactsCache } from "./artifacts.ts";

type DownloadState = "inProgress" | "completed" | "canceled";

const folder = (id: string) => id.replace(/[^a-zA-Z0-9_-]/gu, "_");

/** The name of a file and its tab give the ID again after a restart. */
const downloadIdOf = (controllerId: string, tabId: string, filename: string) =>
  `dl_${createHash("sha256").update([folder(controllerId), folder(tabId), filename].join("\0")).digest("hex").slice(0, 12)}`;

/** The suggested name, or that with a number when it is taken. */
function freeName(suggestedName: string, isTaken: (name: string) => boolean): string {
  const name = basename(suggestedName || "download");
  const ext = extname(name);
  let free = name;
  for (let copy = 1; isTaken(free); copy += 1) free = `${name.slice(0, name.length - ext.length)} (${copy})${ext}`;
  return free;
}

/** Where downloads of the user are being saved. Such a file may not exist yet. */
const savingTo = new Set<string>();

/** Saves a download of the user in `dir`, and never over a file that is there. */
export function saveUserDownload(item: Pick<Electron.DownloadItem, "getFilename" | "setSavePath" | "once">, dir: string): void {
  const path = join(dir, freeName(item.getFilename(), (name) => savingTo.has(join(dir, name)) || existsSync(join(dir, name))));
  savingTo.add(path);
  item.once("done", () => savingTo.delete(path));
  item.setSavePath(path);
}

export class AgentDownloads {
  private readonly root: string;
  /** Downloads of this run. A file from an earlier run is complete. */
  private readonly states = new Map<string, DownloadState>();

  constructor(root: string) {
    this.root = root;
  }

  /** Deletes old downloads, by the same age and size limits as screenshots. */
  async prune(): Promise<void> {
    await pruneArtifactsCache(this.root);
  }

  /** Picks where a new download is saved. A name that is taken gets a number. */
  begin(controllerId: string, tabId: string, suggestedName: string): { readonly downloadId: string; readonly filename: string; readonly path: string } {
    const dir = join(this.root, folder(controllerId), folder(tabId));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const idOf = (filename: string) => downloadIdOf(controllerId, tabId, filename);
    const filename = freeName(suggestedName, (name) => this.states.has(idOf(name)) || existsSync(join(dir, name)));
    const downloadId = idOf(filename);
    this.states.set(downloadId, "inProgress");
    return { downloadId, filename, path: join(dir, filename) };
  }

  /** Keeps a file that a script made, as if the page had downloaded it. */
  async save(controllerId: string, filename: string, data: Uint8Array): Promise<string> {
    const { downloadId, path } = this.begin(controllerId, "script", filename);
    await writeFile(path, data, { mode: 0o600 });
    this.finish(downloadId, "completed");
    return downloadId;
  }

  finish(downloadId: string, state: DownloadState): void {
    this.states.set(downloadId, state);
  }

  /** The content of a complete download, or null when this session has none with the ID. */
  async read(controllerId: string, downloadId: string): Promise<Uint8Array | null> {
    if ((this.states.get(downloadId) ?? "completed") !== "completed") return null;
    const dir = join(this.root, folder(controllerId));
    for (const tab of await readdir(dir).catch(() => [])) {
      const names = await readdir(join(dir, tab)).catch(() => []);
      const name = names.find((filename) => downloadIdOf(controllerId, tab, filename) === downloadId);
      if (name) return readFile(join(dir, tab, name));
    }
    return null;
  }
}
