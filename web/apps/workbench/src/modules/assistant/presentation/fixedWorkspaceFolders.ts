import { subscribe } from "valtio";
import { DokodServerError } from "@dokod/sdk";
import { compareLocaleStrings } from "../../../i18n";
import { FixedWorkspacePicker } from "../../../shared/chat/FixedWorkspacePicker";
import {
  PromptFolderError,
  type PromptFolder,
  type PromptFolderSource,
} from "../../../shared/chat/promptFolders";
import { PromptWorkspacePalette } from "../../../shared/chat/PromptWorkspacePalette";
import { errorMessage } from "../../../shared/errors";
import { isLocalComputer, type IComputerDirectory } from "../../computer-directory/contract";
import { workspaceRootFor, type IWorkspaceCatalog } from "../../workspaces/contract";

/** The pick stays in the browser: the server does not know about fixed folders yet. */
const STORAGE_KEY = "dokod.fixedWorkspace";
/** More than are offered, as some may be on another account's computers. */
const USED_LIMIT = 30;
/** Enough for one folder of a computer; the filter covers what was read. */
const PAGE_LIMIT = 10;

interface Picks {
  readonly pinned: PromptFolder | null;
  /** Places a message was sent with, latest first, over all computers. */
  readonly used: readonly PromptFolder[];
}

function readPicks(): Picks {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null") as Partial<Picks> | null;
    return {
      pinned: saved?.pinned ?? null,
      used: Array.isArray(saved?.used) ? saved.used : [],
    };
  } catch {
    return { pinned: null, used: [] };
  }
}

let picks = readPicks();
const listeners = new Set<() => void>();

function savePicks(next: Picks): void {
  picks = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage failures.
  }
  for (const listener of listeners) listener();
}

const sameFolder = (left: PromptFolder, right: PromptFolder) =>
  left.computerId === right.computerId && left.path === right.path;

/** Gives `onSource` the account's folders now and after every change, until the returned call. */
export function connectFolders(
  workspaces: IWorkspaceCatalog,
  directory: IComputerDirectory,
  onSource: (source: PromptFolderSource) => void,
): () => void {
  const list: PromptFolderSource["list"] = async (computerId, path, signal) => {
    const root = workspaceRootFor(directory.find(computerId));
    const parents = path
      ? path.split("/").map((name, index, names) => ({
          path: names.slice(0, index + 1).join("/"),
          name,
        }))
      : [];
    const folders: PromptFolder[] = [];
    try {
      let offset = 0;
      for (let page = 0; page < PAGE_LIMIT; page += 1) {
        const { entries, nextOffset } = await workspaces.readDirectory(
          computerId,
          path ? `${root}/${path}` : root,
          offset,
          signal,
        );
        for (const { kind, name } of entries) {
          if (kind !== "directory" || name.startsWith(".") || name === "lost+found") continue;
          folders.push({ computerId, name, path: path ? `${path}/${name}` : name, parents });
        }
        if (!nextOffset) break;
        offset = nextOffset;
      }
    } catch (error) {
      if (error instanceof DokodServerError && error.reason === "WORKSPACE_NOT_RUNNING") {
        // It paused since the directory was read; the record then offers to wake it.
        void directory.refreshComputer(computerId);
      }
      throw new PromptFolderError("failed", errorMessage(error));
    }
    return folders.sort((left, right) => compareLocaleStrings(left.name, right.name));
  };

  // A pick of another account's computer stays saved but is not shown.
  const shownPin = () => (picks.pinned && directory.find(picks.pinned.computerId) ? picks.pinned : null);
  let pinned: PromptFolder | null;
  const publish = () => {
    pinned = shownPin();
    onSource({
      Palette: PromptWorkspacePalette,
      Picker: FixedWorkspacePicker,
      pinned,
      recentAll: () => picks.used,
      // No released Mac app can list its folders yet.
      unavailable: (computerId) =>
        isLocalComputer(directory.find(computerId)?.kind ?? "") ? "update_required" : null,
      list,
      wake: (computerId) =>
        workspaces.wakeDirectory(computerId).catch((error: unknown) => {
          throw new PromptFolderError("failed", errorMessage(error));
        }),
      pin: (folder) => savePicks({ ...picks, pinned: folder }),
      unpin: () => savePicks({ ...picks, pinned: null }),
      markUsed: (folder) =>
        savePicks({
          ...picks,
          used: [folder, ...picks.used.filter((item) => !sameFolder(item, folder))].slice(0, USED_LIMIT),
        }),
      // Neither a web page nor a released Mac app knows where a dropped folder is.
      locateDropped: async () => null,
    });
  };
  publish();
  listeners.add(publish);
  const release = subscribe(directory.store.directory, () => {
    if (shownPin() !== pinned) publish();
  });
  return () => {
    listeners.delete(publish);
    release();
  };
}
