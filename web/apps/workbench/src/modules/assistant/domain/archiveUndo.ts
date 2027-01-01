export const ARCHIVE_UNDO_MS = 4_000;

/** A visible prompt keeps its archive undoable, including while hovered. */
export interface ArchiveUndoPrompt {
  isOpen(): boolean;
  close(): void;
}

export function archiveUndoKey(inboxItemId: string): string {
  return `inbox:${inboxItemId}`;
}

/** One shortcut for both lists, ordered by the user's clicks, even if the rows finish leaving out of order. */
export class ArchiveUndoHistory {
  private readonly entries = new Map<string, () => boolean>();

  offer(key: string, undo: () => boolean): void {
    // Replacing the exit animation's undo with the service's undo keeps the original position.
    this.entries.set(key, undo);
  }

  withdraw(key: string): void {
    this.entries.delete(key);
  }

  undo(key: string): boolean {
    const undo = this.entries.get(key);
    this.entries.delete(key);
    return undo?.() ?? false;
  }

  undoLast(): boolean {
    for (const key of [...this.entries.keys()].reverse()) {
      if (this.undo(key)) return true;
    }
    return false;
  }

  clear(): void {
    this.entries.clear();
  }
}
