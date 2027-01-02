import { useCallback } from "react";
import type { Thread } from "@dokod/sdk";
import { toast } from "@dokod/ui-system/components/sonner";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import type { AgentWorkbenchService } from "../../agent/contract";

/** Sets Tasks that stopped to wait aside as done. */
export function useMarkWaitDone(workbench: AgentWorkbenchService) {
  const { t } = useDokodI18n();
  return useCallback(
    async (tasks: readonly Thread[]): Promise<void> => {
      if (tasks.length === 0) return;
      playUiSound("tick");
      const marked = await Promise.all(tasks.map((task) => workbench.taskProgress.markWaitDone(task)));
      if (marked.includes(false)) toast.error(t("assistant.matters.actionFailed"));
    },
    [t, workbench],
  );
}
