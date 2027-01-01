/**
 * Per-task isolated undo ledger for archiving tasks.
 *
 * Archiving optimistically marks a task as closed + unpinned before the network
 * request returns, so keyboard Undo (`Z` / `Cmd+Z`) can fire while `closeThread`
 * is still in-flight, and multiple archives can overlap concurrently.
 * Recording `pinnedBefore` synchronously per task before calling `closeThread`
 * guarantees that both Toast Undo and keyboard Undo read the exact per-task
 * snapshot without racing or overwriting sibling tasks, while manual restore
 * from Archived History clears any stale undo entry without re-pinning.
 */
export class TaskArchiveUndoLedger {
  private readonly snapshots = new Map<string, { readonly opId: number; readonly pinnedBefore: boolean }>();
  private nextOpId = 0;

  /** Records `pinnedBefore` synchronously for every task in an archive batch before closing starts. */
  recordArchiveStart(threadIds: readonly string[], isPinned: (id: string) => boolean): number {
    const opId = ++this.nextOpId;
    for (const id of threadIds) {
      this.snapshots.set(id, { opId, pinnedBefore: isPinned(id) });
    }
    return opId;
  }

  /**
   * Reconciles the settled `closeThread` outcomes for `opId`:
   * - removes snapshots for failed IDs (if still owned by `opId`),
   * - returns only the succeeded IDs that are still archived (not already undone
   *   via keyboard while the archive request was in-flight).
   */
  settleArchiveResult(
    opId: number,
    requestedIds: readonly string[],
    succeededIds: ReadonlySet<string>,
  ): string[] {
    const stillArchived: string[] = [];
    for (const id of requestedIds) {
      const current = this.snapshots.get(id);
      if (!succeededIds.has(id)) {
        if (current?.opId === opId) {
          this.snapshots.delete(id);
        }
        continue;
      }
      if (current?.opId === opId) {
        stillArchived.push(id);
      }
    }
    return stillArchived;
  }

  /**
   * Consumes per-task undo snapshots for an immediate Undo action (Toast or `Z`/`Cmd+Z`)
   * and returns the subset of `threadIds` whose `pinned` flag should be restored after reopen.
   */
  consumeUndoPinnedIds(threadIds: readonly string[], opId?: number): string[] {
    const toRepin: string[] = [];
    for (const id of threadIds) {
      const entry = this.snapshots.get(id);
      if (!entry) continue;
      if (opId !== undefined && entry.opId !== opId) continue;
      this.snapshots.delete(id);
      if (entry.pinnedBefore) {
        toRepin.push(id);
      }
    }
    return toRepin;
  }

  /** Clears snapshots when tasks are manually restored from Archived History (never auto-repins). */
  clear(threadIds: readonly string[]): void {
    for (const id of threadIds) {
      this.snapshots.delete(id);
    }
  }
}
