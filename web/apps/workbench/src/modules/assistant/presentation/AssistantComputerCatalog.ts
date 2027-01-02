import { useCallback, useMemo } from "react";
import { useService } from "@dokod/infra/di";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { useAssistantDispatchPreferencesDialog } from "../../../shared/AssistantRoutingInlineLink";
import type {
  PromptComputerCatalog,
  PromptComputerMention,
} from "../../../shared/chat/promptTypes";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { computerTitle, IComputerDirectory } from "../../computer-directory/contract";
import { ComputerOverloadStatus } from "./ComputerOverloadStatus";
import { ComputerTaskCount } from "./ComputerTaskCount";
import { useFixedWorkspaceFolders } from "./useFixedWorkspaceFolders";

/**
 * Provides the account's computers for the Assistant composer `/` rich-link palette.
 * Pure control-plane metadata read; never wakes or contacts any sandbox.
 */
export function useAssistantComputerCatalog(lastComputerId = ""): PromptComputerCatalog | undefined {
  const { t } = useDokodI18n();
  const directory = useService(IComputerDirectory);
  const { computers } = usePaneSnapshot(directory.store.directory);
  const dispatchPreferencesDialog = useAssistantDispatchPreferencesDialog();

  const folders = useFixedWorkspaceFolders(directory);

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
    const items: PromptComputerMention[] = computers.map((computer) => {
      const name = computerTitle(computer, computers);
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
        searchKeywords:
          computer.kind === "local" ? "local mac 本地 电脑" : "cloud 云电脑 电脑",
      };
    });

    return {
      items,
      OverloadStatus: ComputerOverloadStatus,
      TaskCount: ComputerTaskCount,
      ...(folders ? { folders } : {}),
      ...(lastComputerId ? { lastComputerId } : {}),
      onOpen,
      ...(onOpenPreferences ? { onOpenPreferences } : {}),
      ...(onPreloadPreferences ? { onPreloadPreferences } : {}),
    };
  }, [
    computers,
    folders,
    lastComputerId,
    onOpen,
    onOpenPreferences,
    onPreloadPreferences,
    t,
  ]);
}
