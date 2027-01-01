import { useCallback, useMemo } from "react";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import type { Thread } from "@dokod/sdk";
import { useDokodI18n } from "../../../i18n";
import type { TranscriptRun } from "../../../shared/chat/conversation";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { PaywallActions } from "../../account-credits/presentation/PaywallActions";
import { IAgentWorkbench } from "../../agent/contract";
import { IComputerDirectory } from "../../computer-directory/contract";
import { IComputers } from "../../computers/contract";
import { IWorkspaceCatalog, selectFreshestAvailableMetrics } from "../../workspaces/contract";
import { requestWorkspaceSpotlight } from "../../../shared/workspaceSpotlight";
import {
  isStorageFailureResolved,
  latestThreadRunId,
  runFailureAction,
  type ThreadRunRef,
} from "../domain/runFailureAction";

function StorageFailureAction({
  run,
  computerId,
  onOpen,
}: {
  run: TranscriptRun;
  computerId: string;
  onOpen: (computerId: string) => void;
}) {
  const { t } = useDokodI18n();
  const directory = useService(IComputerDirectory);
  const workspaceCatalog = useService(IWorkspaceCatalog);
  const directoryState = usePaneSnapshot(directory.store);
  const workspaceState = usePaneSnapshot(workspaceCatalog.store);

  const computer = computerId
    ? directoryState.directory.computers.find((item) => item.computerId === computerId)
    : undefined;
  const diskResize = computerId ? workspaceState.diskResizes[computerId] : undefined;
  const listedMetrics = computerId ? directoryState.listed.metrics[computerId] : undefined;
  const detailMetrics =
    computerId && workspaceState.detail.computerId === computerId
      ? workspaceState.detail.metrics.items
      : undefined;
  const cardMetrics = computerId ? workspaceState.cardMetrics[computerId] : undefined;
  const metrics = selectFreshestAvailableMetrics(listedMetrics, detailMetrics, cardMetrics);

  if (isStorageFailureResolved({ run, computer, diskResize, metrics })) {
    return null;
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="max-w-full h-auto min-h-7 whitespace-normal"
      onClick={() => onOpen(computerId)}
    >
      {t("common.chat.recovery.viewDisk")}
    </Button>
  );
}

export function useRunFailureActions(
  { id: threadId, origin, agentKey, agentComputerId, workspaceComputerId }: Thread,
  runs?: readonly { readonly run: ThreadRunRef }[],
  options?: { readonly onOpenAssistantSettings?: () => void; readonly onOpenModelPicker?: () => void },
) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const computers = useService(IComputers);
  const onOpenAssistantSettings = options?.onOpenAssistantSettings;
  const onOpenModelPicker = options?.onOpenModelPicker;
  const latestRunId = useMemo(
    () => (runs ? latestThreadRunId(runs, threadId) : undefined),
    [runs, threadId],
  );
  const openStorage = useCallback(
    (computerId: string) => {
      workbench.closeTaskDrawer();
      if (computerId) requestWorkspaceSpotlight(computerId, { tab: "status" });
      workbench.navigate("workspaces");
    },
    [workbench],
  );
  return useCallback((run: TranscriptRun) => {
    const action = runFailureAction(
      run,
      { agentKey, agentComputerId, workspaceComputerId },
      {
        latestRunId,
        preferAssistantSettings: Boolean(onOpenAssistantSettings),
        canPickModel: Boolean(onOpenModelPicker),
      },
    );
    if (!action) return null;
    if (action.kind === "storage") {
      return (
        <StorageFailureAction
          run={run}
          computerId={action.computerId}
          onOpen={openStorage}
        />
      );
    }
    if (action.kind === "quota") {
      return (
        // A Task's composer offers the Mac that has its files, when there is one.
        <PaywallActions from="run_failure" className="max-w-full h-auto min-h-7 whitespace-normal" local={origin === "router" ? undefined : null} />
      );
    }
    if (action.kind === "plan") {
      return (
        <PaywallActions from="run_failure" className="max-w-full h-auto min-h-7 whitespace-normal" offers={["upgrade"]} />
      );
    }
    if (action.kind === "assistantSettings") {
      return (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="max-w-full h-auto min-h-7 whitespace-normal"
          onClick={() => onOpenAssistantSettings?.()}
        >
          {t("common.chat.recovery.assistantSettings")}
        </Button>
      );
    }
    const open = () => {
      if (action.kind === "model") {
        onOpenModelPicker?.();
        return;
      }
      workbench.closeTaskDrawer();
      if (action.kind === "agent") {
        computers.select(action.computerId);
        computers.showTab("agents");
        workbench.management.focus({ computerId: action.computerId, agentKey: action.agentKey });
        workbench.navigate("computers");
        return;
      }
      if (action.computerId) requestWorkspaceSpotlight(action.computerId, { tab: "status" });
      workbench.navigate("workspaces");
    };
    return (
      <Button type="button" variant="outline" size="sm" className="max-w-full h-auto min-h-7 whitespace-normal" onClick={open}>
        {t(`common.chat.recovery.${action.kind}`)}
      </Button>
    );
  }, [agentKey, agentComputerId, computers, latestRunId, onOpenAssistantSettings, onOpenModelPicker, openStorage, origin, t, workbench, workspaceComputerId]);
}
