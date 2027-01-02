import { useMemo } from "react";
import type { Thread } from "@dokod/sdk";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../i18n";
import type { PromptComputerTaskCountProps } from "../../../shared/chat/promptTypes";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAgentWorkbench } from "../../agent/contract";
import { IAssistantMatters } from "../contract";
import { countRunningTasksOn } from "../domain/computerTasks";

/**
 * How many running Tasks use a computer, in its row of the composer `/` palette; nothing for none. Only loaded
 * Tasks count. It reads them itself, so their changes do not render the page and composer around it.
 */
export function ComputerTaskCount({ computerId }: PromptComputerTaskCountProps) {
  const { t } = useDokodI18n();
  const { threadsById } = usePaneSnapshot(useService(IAgentWorkbench).store);
  const { active } = usePaneSnapshot(useService(IAssistantMatters).store);
  const count = useMemo(() => {
    // A Matter also brings Tasks the directory has not loaded; the directory's copy is the newer one.
    const tasks = new Map(active.flatMap((matter) => matter.previewTasks.map((task) => [task.id, task as Thread])));
    for (const task of Object.values(threadsById)) tasks.set(task.id, task as Thread);
    return countRunningTasksOn(computerId, tasks.values());
  }, [active, computerId, threadsById]);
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
