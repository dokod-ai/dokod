import type { DriveDropEntry } from "../../contract";
import { DriveViewError } from "../../domain/models";

type BrowserDropEntry = File | FileSystemEntry;

function unreadableDrop() {
  return new DriveViewError("DRIVE_DROP_UNREADABLE");
}

export async function readDriveDrop(
  transfer: DataTransfer,
  signal: AbortSignal,
): Promise<DriveDropEntry[]> {
  try {
    signal.throwIfAborted();
    // The browser only exposes the dropped items synchronously inside the drop handler.
    const items = Array.from(transfer.items).filter((item) => item.kind === "file");
    const roots = items.length
      ? items.map((item) => {
          const getEntry = (item as DataTransferItem & {
            getAsEntry?(): FileSystemEntry | null;
          }).getAsEntry ?? item.webkitGetAsEntry;
          return getEntry?.call(item) ?? item.getAsFile();
        })
      : Array.from(transfer.files);
    if (!roots.length) throw unreadableDrop();

    const entries: DriveDropEntry[] = [];
    for (const root of roots) {
      if (!root) throw unreadableDrop();
      entries.push(await readEntry(root, signal));
    }
    return entries;
  } catch {
    signal.throwIfAborted();
    throw unreadableDrop();
  }
}

async function readEntry(
  entry: BrowserDropEntry,
  signal: AbortSignal,
): Promise<DriveDropEntry> {
  signal.throwIfAborted();
  if (entry instanceof File) return { kind: "file", file: entry };

  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(resolve, reject);
    });
    return { kind: "file", file };
  }

  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const entries: DriveDropEntry[] = [];
  // Each call returns only part of the directory on some browsers.
  while (true) {
    signal.throwIfAborted();
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) return { kind: "folder", name: entry.name, entries };
    for (const child of batch) entries.push(await readEntry(child, signal));
  }
}
