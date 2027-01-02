import { useCallback, useMemo, useRef, useState } from "react";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { toast } from "@dokod/ui-system/components/sonner";
import { useDokodI18n } from "../../../i18n";
import type { AgentWorkbenchService } from "../../agent/contract";
import { canArchiveAsTask } from "../domain/homeTasksOrder";
import type { HomeTaskStatus } from "../domain/homeTaskPeek";
import { TaskArchiveUndoLedger } from "../domain/taskArchiveUndo";

export interface UnarchiveTaskOptions {
  /** Thread IDs whose pinned status should be restored (used only by immediate undo, never manual archive restore). */
  readonly restorePinnedIds?: readonly string[];
  /** When true, restores pinned state remembered from the per-task archive snapshot for these IDs. */
  readonly fromUndo?: boolean;
  /** Optional archive operation token scoping Toast Undo to its own archive operation. */
  readonly opId?: number;
  /** When the caller shows on its own that the work is back. */
  readonly quiet?: boolean;
}

function taskIds(workbench: AgentWorkbenchService, ids: readonly string[]): string[] {
  return ids.filter((id) => {
    // History and message actions can target Tasks outside the loaded directory.
    const thread = workbench.peekThread(id);
    return !thread || canArchiveAsTask(thread);
  });
}

/**
 * Archiving a task closes its Thread in dokod, which also stops its running
 * Run and delegated children (and clears pinned on the server), so archiving
 * running or waiting work asks first. Immediate Undo (via Toast or `Z`/`Cmd+Z`)
 * restores prior pinned state from a per-task snapshot recorded synchronously
 * before closing starts, while later manual restore from Archived History does not.
 */
export function useTaskArchive(
  workbench: AgentWorkbenchService,
  options?: {
    readonly onBeforeUnarchive?: (threadIds: readonly string[]) => void;
    readonly interactionBoundary?: string;
    readonly layer?: "default" | "nested";
  },
) {
  const { t } = useDokodI18n();
  const [pendingStop, setPendingStop] = useState<{ readonly commit: () => void } | null>(null);
  const undoLedgerRef = useRef<TaskArchiveUndoLedger>(new TaskArchiveUndoLedger());
  const onBeforeUnarchive = options?.onBeforeUnarchive;
  const interactionBoundary = options?.interactionBoundary;
  const layer = options?.layer;

  const unarchive = useCallback(async (ids: readonly string[], unarchiveOptions?: UnarchiveTaskOptions) => {
    const threadIds = taskIds(workbench, ids);
    if (!threadIds.length) return;
    onBeforeUnarchive?.(threadIds);
    const restoreSet = new Set<string>(unarchiveOptions?.restorePinnedIds ?? []);
    if (unarchiveOptions?.fromUndo) {
      for (const id of undoLedgerRef.current.consumeUndoPinnedIds(threadIds, unarchiveOptions.opId)) {
        restoreSet.add(id);
      }
    } else {
      undoLedgerRef.current.clear(threadIds);
    }
    const results = await Promise.allSettled(threadIds.map((id) => workbench.reopenThread(id)));
    const reopened = threadIds.filter((_, index) => results[index]?.status === "fulfilled");
    if (reopened.length > 0) {
      const toRepin = reopened.filter((id) => restoreSet.has(id));
      if (toRepin.length > 0) {
        await Promise.allSettled(toRepin.map((id) => workbench.setThreadPinned(id, true, { silent: true })));
      }
      if (!unarchiveOptions?.quiet) toast.success(t("assistant.tasksRail.toast.unarchived"));
    }
  }, [onBeforeUnarchive, t, workbench]);

  const archive = useCallback(async (
    ids: readonly string[],
    /** `quiet` when the caller shows its own notice to undo from. */
    archiveOptions?: { readonly quiet?: boolean },
  ): Promise<readonly string[]> => {
    const threadIds = taskIds(workbench, ids);
    if (!threadIds.length) return [];
    // Record per-task pinned snapshots synchronously BEFORE optimistic close clears `pinned`.
    const opId = undoLedgerRef.current.recordArchiveStart(threadIds, (id) =>
      workbench.peekThread(id)?.pinned === true,
    );
    const results = await Promise.allSettled(threadIds.map((id) => workbench.closeThread(id)));
    const archived = threadIds.filter((_, index) => results[index]?.status === "fulfilled");
    const stillArchived = undoLedgerRef.current.settleArchiveResult(opId, threadIds, new Set(archived));
    if (stillArchived.length === 0 || archiveOptions?.quiet) return archived;
    const undo = {
      label: t("common.actions.undo"),
      onClick: () => void unarchive(stillArchived, { fromUndo: true, opId }),
    };
    if (threadIds.length === 1) {
      toast.success(t("assistant.tasksRail.toast.archived"), { action: undo });
    } else {
      toast.success(t("assistant.tasksRail.toast.archivedAllDone", { count: stillArchived.length }), { action: undo });
    }
    return stillArchived;
  }, [t, unarchive, workbench]);

  /** Runs `commit` now, or after confirming that archiving also stops the task's running work. */
  const confirmThen = useCallback(
    (
      status: HomeTaskStatus | undefined,
      commit: () => void,
      options?: { readonly skipWaitingConfirm?: boolean },
    ): boolean => {
      if (status === "running" || status === "stopping" || (status === "waiting" && !options?.skipWaitingConfirm)) {
        setPendingStop({ commit });
        return true;
      }
      commit();
      return false;
    },
    [],
  );

  const dialog = (
    <ConfirmationDialog
      open={pendingStop !== null}
      onOpenChange={(open) => {
        if (!open) setPendingStop(null);
      }}
      layer={layer}
      interactionBoundary={interactionBoundary}
      tone="destructive"
      title={t("assistant.tasksRail.archiveStopConfirm.title")}
      description={t("assistant.tasksRail.archiveStopConfirm.description")}
      confirmLabel={t("assistant.tasksRail.archiveStopConfirm.confirm")}
      cancelLabel={t("common.actions.cancel")}
      onConfirm={() => {
        const commit = pendingStop?.commit;
        setPendingStop(null);
        commit?.();
      }}
    />
  );

  const actions = useMemo(() => ({ archive, unarchive, confirmThen }), [archive, unarchive, confirmThen]);
  return { actions, dialog, confirmOpen: pendingStop !== null };
}
