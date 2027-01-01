import { NoticeBanner } from "../../../shared/NoticeBanner";
import { useCallback, useContext, useMemo, useState } from "react";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@dokod/ui-system/components/dropdown-menu";
import { ChevronDownIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { createComputerMentionMarkdown } from "../../../shared/chat/mentions";
import { OpenComputerStatusContext } from "../../../shared/openComputerStatusContext";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { requestWorkspaceSpotlight } from "../../../shared/workspaceSpotlight";
import { IAgentWorkbench } from "../../agent/contract";
import { IComputerDirectory } from "../../computer-directory/contract";
import {
  formatBytes,
  IWorkspaceCatalog,
  selectFreshestAvailableMetrics,
  type WorkspaceMetrics,
} from "../../workspaces/contract";
import { selectDiskPressureBannerAlert } from "../domain/diskPressureBanner";

export interface DiskPressureBannerProps {
  readonly agentComputerId?: string;
  readonly workspaceComputerId?: string;
  /** Sends the cleanup request to this conversation. Absent when it takes no messages. */
  readonly onCleanDisk?: (
    prompt: string,
    outcome: { readonly onAccepted: () => void; readonly onRejected: () => void },
  ) => void;
  readonly cleanDisabled?: boolean;
}

/**
 * Persistent, low-noise composer banner shown while the active conversation's
 * Agent or Workspace computer is under Critical or Exhausted disk pressure.
 * Reads retained directory/workspace metrics only and never wakes sandboxes.
 */
export function DiskPressureBanner({
  agentComputerId,
  workspaceComputerId,
  onCleanDisk,
  cleanDisabled = false,
}: DiskPressureBannerProps) {
  const { t } = useDokodI18n();
  const directory = useService(IComputerDirectory);
  const workspaceCatalog = useService(IWorkspaceCatalog);
  const workbench = useService(IAgentWorkbench);
  const openComputerStatus = useContext(OpenComputerStatusContext);
  const directoryState = usePaneSnapshot(directory.store);
  const workspaceState = usePaneSnapshot(workspaceCatalog.store);

  const alert = useMemo(() => {
    const ids = [agentComputerId, workspaceComputerId].filter((id): id is string => Boolean(id));
    if (ids.length === 0) return null;
    const metricsById: Record<string, WorkspaceMetrics | null | undefined> = {};
    for (const id of ids) {
      const detailMetrics =
        workspaceState.detail.computerId === id ? workspaceState.detail.metrics.items : undefined;
      metricsById[id] = selectFreshestAvailableMetrics(
        directoryState.listed.metrics[id],
        workspaceState.cardMetrics[id],
        detailMetrics,
      );
    }
    const expandingComputerId =
      workspaceState.activity.diskResize.pendingMib > 0
        ? workspaceState.activity.diskResize.computerId
        : undefined;
    return selectDiskPressureBannerAlert({
      computerIds: ids,
      computers: directoryState.directory.computers,
      metricsById,
      diskResizes: workspaceState.diskResizes,
      expandingComputerId,
    });
  }, [
    agentComputerId,
    workspaceComputerId,
    directoryState.directory.computers,
    directoryState.listed.metrics,
    workspaceState.cardMetrics,
    workspaceState.detail.computerId,
    workspaceState.detail.metrics.items,
    workspaceState.diskResizes,
    workspaceState.activity.diskResize.computerId,
    workspaceState.activity.diskResize.pendingMib,
  ]);

  // One request per computer and level: the banner stays until new metrics
  // arrive, so a second click would only repeat the message.
  const alertKey = alert ? `${alert.computerId}:${alert.level}` : "";
  const [requestedKey, setRequestedKey] = useState("");
  if (requestedKey && requestedKey !== alertKey) setRequestedKey("");
  const cleanRequested = Boolean(alertKey) && requestedKey === alertKey;

  const handleCleanDisk = useCallback(() => {
    if (!alert || !onCleanDisk) return;
    const mention = createComputerMentionMarkdown({
      computerId: alert.computerId,
      label: alert.computerName,
    });
    onCleanDisk(t("common.chat.recovery.cleanDiskPrompt", { mention }), {
      onAccepted: () => setRequestedKey(alertKey),
      onRejected: () => setRequestedKey((current) => (current === alertKey ? "" : current)),
    });
  }, [alert, alertKey, onCleanDisk, t]);

  const handleViewDisk = useCallback(() => {
    if (!alert) return;
    // Low space is a warning to look at beside the chat. A full disk is an error the user fixes on the Computers page.
    if (alert.level === "critical" && openComputerStatus?.(alert.computerId)) return;
    workbench.closeTaskDrawer();
    requestWorkspaceSpotlight(alert.computerId, { tab: "status" });
    workbench.navigate("workspaces");
  }, [alert, openComputerStatus, workbench]);

  const handleExpandDisk = useCallback(() => {
    if (!alert) return;
    workbench.closeTaskDrawer();
    requestWorkspaceSpotlight(alert.computerId, { tab: "status" });
    workbench.navigate("workspaces");
    workspaceCatalog.openDiskResize(alert.computerId);
  }, [alert, workbench, workspaceCatalog]);

  if (!alert) return null;

  const full = alert.level === "exhausted";
  const clean = onCleanDisk ? (
    <DropdownMenuItem key="clean" disabled={cleanDisabled || cleanRequested} onSelect={handleCleanDisk}>
      {cleanRequested ? t("common.chat.recovery.cleanDiskSent") : t("common.chat.recovery.cleanDisk")}
    </DropdownMenuItem>
  ) : null;
  const expand = alert.canExpand ? (
    <DropdownMenuItem key="expand" onSelect={handleExpandDisk}>
      {t("common.chat.recovery.expandDisk")}
    </DropdownMenuItem>
  ) : null;

  return (
    <NoticeBanner key={alertKey} className="chat-recovery" tone={full ? "danger" : "warning"}
      data-testid="disk-pressure-banner" data-level={alert.level}>
      <span role="status" className="chat-recovery__text tabular-nums">
        {full
          ? t("common.chat.recovery.diskExhaustedBanner", { computer: alert.computerName })
          : t("common.chat.recovery.diskCriticalBanner", {
              computer: alert.computerName,
              avail: formatBytes(alert.availBytes),
            })}
      </span>
      <div className="chat-recovery__actions">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="xs">
              {t("common.chat.recovery.manageDisk")}
              <ChevronDownIcon className="size-3 opacity-65" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end">
            {/* A full disk can prevent an Agent from cleaning it. */}
            {full ? [expand, clean] : [clean, expand]}
            {full || (!clean && !expand) ? (
              <DropdownMenuItem onSelect={handleViewDisk}>{t("common.chat.recovery.viewDisk")}</DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </NoticeBanner>
  );
}
