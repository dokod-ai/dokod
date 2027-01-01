import { useService } from "@dokod/infra/di";
import { useAssistantDispatchPreferencesDialog, type OpenPrimaryRouterOptions } from "../../../shared/AssistantRoutingInlineLink";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAssistantRouterProfile } from "../../assistant/contract";
import { IComputers } from "../../computers/contract";
import { IAgentWorkbench } from "../contract";
import { localHandoff, type LocalHandoff } from "../domain/localHandoff";

/**
 * The owner's Mac that `thread` (the main conversation when omitted) can go on with, and `open`, which takes the user
 * there: to installing an Agent, or to the main conversation's Agent dialog with the Mac's Agent preselected. The
 * dialog changes nothing until the user saves it; `onSaved` then hears what they chose, which may be another computer.
 */
export function useLocalHandoff(thread?: Parameters<typeof localHandoff>[0]): {
  readonly handoff: LocalHandoff | null;
  open(onSaved?: OpenPrimaryRouterOptions["onSaved"]): void;
} {
  const workbench = useService(IAgentWorkbench);
  const computers = useService(IComputers);
  const dialog = useAssistantDispatchPreferencesDialog();
  const { profile } = usePaneSnapshot(useService(IAssistantRouterProfile).store);
  const directory = usePaneSnapshot(workbench.computers.store.directory);
  void usePaneSnapshot(workbench.management.store).agentsByComputer;
  const handoff = localHandoff(
    thread ?? { origin: "router", agentKey: profile?.agentKey ?? "", workspaceComputerId: "" },
    directory.computers,
    id => workbench.management.selectable(id).map(agent => agent.ref.agentKey),
  );
  return {
    handoff,
    open(onSaved) {
      if (handoff?.kind === "setUp") {
        computers.select(handoff.computerId);
        computers.showTab("agents");
        workbench.navigate("computers");
      } else if (handoff) {
        dialog?.openPrimaryRouter?.({ switchTo: { computerId: handoff.computerId, agentKey: handoff.agentKey }, onSaved });
      }
    },
  };
}
