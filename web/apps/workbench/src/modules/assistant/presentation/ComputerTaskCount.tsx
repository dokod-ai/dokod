import { useEffect } from "react";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../i18n";
import type { PromptComputerTaskCountProps } from "../../../shared/chat/promptTypes";
import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import { IAgentWorkbench } from "../../agent/contract";
import { useRunningThreads } from "../../workspaces/presentation/useRunningThreads";

/**
 * How many running Tasks work in a computer's files, in its row of the composer `/` palette; nothing for none.
 * It is the count on that computer's card of the computers page, kept whole the same way. It reads the Tasks
 * itself, so their changes do not render the page and composer around it.
 */
export function ComputerTaskCount({ computerId }: PromptComputerTaskCountProps) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const paneVisible = usePaneVisibility();
  useEffect(() => {
    if (!paneVisible) return;
    workbench.taskProgress.activate();
    return workbench.taskProgress.retainWorkingSectionConsumer?.();
  }, [paneVisible, workbench.taskProgress]);
  const count = useRunningThreads(workbench).countByComputer.get(computerId) ?? 0;
  if (count === 0) return null;
  return (
    <span
      className="ms-auto shrink-0 whitespace-nowrap pe-1.5 text-xs tabular-nums text-[var(--text-tertiary)]"
      data-testid="workspace-row-task-count"
    >
      {t("assistant.matters.taskCount", { count })}
    </span>
  );
}
