import { useCallback, useEffect, useMemo, useState } from "react";
import { useService } from "@dokod/infra/di";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { useAssistantDispatchPreferencesDialog } from "../../../shared/AssistantRoutingInlineLink";
import type {
  PromptComputerCatalog,
  PromptComputerMention,
} from "../../../shared/chat/promptTypes";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import {
  computerEntryCurrent,
  computerTitle,
  IComputerDirectory,
} from "../../computer-directory/contract";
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
 * Provides the account's computers for the Assistant composer `/` rich-link palette.
 * Pure control-plane metadata read; never wakes or contacts any sandbox.
 */
export function useAssistantComputerCatalog(lastComputerId = ""): PromptComputerCatalog | undefined {
  const { t } = useDokodI18n();
  const directory = useService(IComputerDirectory);
  const directoryState = usePaneSnapshot(directory.store.directory);
  const listed = usePaneSnapshot(directory.store.listed);
  const dispatchPreferencesDialog = useAssistantDispatchPreferencesDialog();
  const [overloadFreshnessTick, setOverloadFreshnessTick] = useState(0);

  const { computers } = directoryState;
  const metrics = listed.metrics;

  useEffect(() => {
    if (computers.length === 0) return;
    const delay = nextWorkspaceOverloadExpiryMs(computers, metrics, Date.now());
    if (delay === null) return;
    const timer = setTimeout(() => {
      setOverloadFreshnessTick((tick) => tick + 1);
    }, delay);
    return () => clearTimeout(timer);
  }, [computers, metrics, overloadFreshnessTick]);

  const onOpen = useCallback(() => {
    void directory.refresh();
  }, [directory]);

  const onOpenPreferences = useMemo(() => {
    if (!dispatchPreferencesDialog) return undefined;
    return () => {
      playUiSound("tick");
      dispatchPreferencesDialog.openPreferences?.();
    };
  }, [dispatchPreferencesDialog]);

  const onPreloadPreferences = dispatchPreferencesDialog?.preloadPreferences;

  return useMemo<PromptComputerCatalog | undefined>(() => {
    if (computers.length === 0) return undefined;
    const now = Date.now();
    const items: PromptComputerMention[] = computers.map((computer) => {
      const name = computerTitle(computer, computers);
      const current = computerEntryCurrent(directoryState, computer.computerId);
      const overload = current
        ? workspaceOverload(computer, metrics[computer.computerId], now)
        : null;
      const status: PromptComputerMention["status"] =
        computer.status === "ready"
          ? "ready"
          : computer.status === "offline"
            ? "offline"
            : computer.status === "paused" || computer.status === "pausing"
              ? "paused"
              : "starting";
      const statusLabel =
        status === "ready"
          ? undefined
          : status === "offline"
            ? t("common.commandPalette.sources.offline")
            : status === "paused"
              ? t("agent.backgroundTasks.paused")
              : t("common.status.starting");

      return {
        computerId: computer.computerId,
        computerKind: computer.kind === "local" ? "local" : "cloud",
        name,
        status,
        ...(statusLabel ? { statusLabel } : {}),
        ...(overload
          ? {
              overloadLabel: t("assistant.workspace.overloadShort"),
              overloadDetail: formatOverloadDetail(overload, t),
            }
          : {}),
        searchKeywords:
          computer.kind === "local" ? "local mac 本地 电脑" : "cloud 云电脑 电脑",
      };
    });

    return {
      items,
      ...(lastComputerId ? { lastComputerId } : {}),
      onOpen,
      ...(onOpenPreferences ? { onOpenPreferences } : {}),
      ...(onPreloadPreferences ? { onPreloadPreferences } : {}),
    };
  }, [
    computers,
    directoryState,
    lastComputerId,
    metrics,
    overloadFreshnessTick,
    onOpen,
    onOpenPreferences,
    onPreloadPreferences,
    t,
  ]);
}
