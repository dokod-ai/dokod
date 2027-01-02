import { useEffect, useState } from "react";
import { useService } from "@dokod/infra/di";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import type { PromptComputerOverloadStatusProps } from "../../../shared/chat/promptTypes";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { computerEntryCurrent, IComputerDirectory } from "../../computer-directory/contract";
import {
  nextWorkspaceOverloadExpiryMs,
  workspaceOverload,
  type WorkspaceOverloadInfo,
} from "../domain/workspaceOverload";

function formatOverloadDetail(info: WorkspaceOverloadInfo, t: DokodTranslateFn): string {
  const parts: string[] = [];
  if (info.diskPct !== undefined) {
    parts.push(t("assistant.workspace.overloadDisk", { pct: info.diskPct }));
  }
  if (info.memoryPct !== undefined) {
    parts.push(t("assistant.workspace.overloadMemory", { pct: info.memoryPct }));
  }
  if (info.cpuPct !== undefined) {
    parts.push(t("assistant.workspace.overloadCpu", { pct: info.cpuPct }));
  }
  return t("assistant.workspace.overloadDetail", {
    reason: parts.join(t("assistant.workspace.overloadSeparator")),
  });
}

/**
 * The high-load mark of a computer's row in the composer `/` palette, in place of its status.
 * It reads the load itself, so new samples do not render the page and composer around it.
 */
export function ComputerOverloadStatus({ computerId, children }: PromptComputerOverloadStatusProps) {
  const { t } = useDokodI18n();
  const directory = useService(IComputerDirectory);
  const directoryState = usePaneSnapshot(directory.store.directory);
  const { metrics } = usePaneSnapshot(directory.store.listed);
  const [freshnessTick, setFreshnessTick] = useState(0);
  const computer = directoryState.computers.find((item) => item.computerId === computerId);

  useEffect(() => {
    const delay = nextWorkspaceOverloadExpiryMs([computer], metrics, Date.now());
    if (delay === null) return;
    const timer = setTimeout(() => setFreshnessTick((tick) => tick + 1), delay);
    return () => clearTimeout(timer);
  }, [computer, freshnessTick, metrics]);

  const overload = computerEntryCurrent(directoryState, computerId)
    ? workspaceOverload(computer, metrics[computerId])
    : null;
  if (!overload) return children;
  const detail = formatOverloadDetail(overload, t);
  return (
    <QuickTooltip label={detail} side="top" onceKey={false}>
      <span
        className="inline-flex min-w-0 items-center gap-1 text-xs text-[var(--state-warning)]"
        aria-label={detail}
        data-testid="workspace-row-overload"
      >
        <StatusDot tone="amber" size="xs" />
        <span className="truncate">{t("assistant.workspace.overloadShort")}</span>
      </span>
    </QuickTooltip>
  );
}
