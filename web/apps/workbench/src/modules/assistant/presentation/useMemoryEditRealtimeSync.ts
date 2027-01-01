import { useEffect } from "react";
import { useService } from "@dokod/infra/di";
import type { MemoryEditChange } from "@dokod/sdk";
import { IAgentWorkbench } from "../../agent/contract";
import type { AssistantDocumentsController } from "../contract";

/**
 * Subscribes a mounted Memory or Inbox Denoise panel to `dokod.memory.edit.changed`
 * and `dokod.memory.changed` realtime hints, and syncs active edit jobs on mount
 * and reconnect without ever waking a sandbox.
 */
export function useMemoryEditRealtimeSync(
  documents: AssistantDocumentsController,
  options?: {
    readonly onEditSettled?: (change: MemoryEditChange) => void;
    readonly onMemoryChanged?: () => void;
  },
): void {
  const workbench = useService(IAgentWorkbench);
  const onEditSettled = options?.onEditSettled;
  const onMemoryChanged = options?.onMemoryChanged;

  useEffect(() => {
    void documents.syncActiveEdits();
  }, [documents]);

  useEffect(() => {
    if (!workbench?.onRealtimeHint) return;

    const unsubEdit = workbench.onRealtimeHint("dokod.memory.edit.changed", {
      apply: (change: MemoryEditChange) => {
        void documents.handleMemoryEditHint(change).then(() => {
          onEditSettled?.(change);
        });
      },
      reread: () => {
        void documents.syncActiveEdits();
      },
    });

    const unsubMemory = workbench.onRealtimeHint("dokod.memory.changed", {
      apply: () => {
        void documents.refreshMemoryFiles({ silent: true });
        onMemoryChanged?.();
      },
      reread: () => {
        void documents.refreshMemoryFiles({ silent: true });
        onMemoryChanged?.();
      },
    });

    return () => {
      unsubEdit();
      unsubMemory();
    };
  }, [documents, workbench, onEditSettled, onMemoryChanged]);
}
