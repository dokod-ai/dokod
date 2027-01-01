import { useCallback } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { toast } from "@dokod/ui-system/components/sonner";
import { useDokodI18n } from "../../../i18n";
import { IAgentWorkbench } from "../../agent/contract";
import { acceptedComputerName, IComputerDirectory, type CloudComputerSize } from "../../computer-directory/contract";
import { IComputers } from "../../computers/contract";
import type { WorkRegion } from "../../work-region/contract";
import { planUpgradeLabel, requestPlanUpgrade, type PlanRefusal } from "../../../shared/planUpgrade";

/** How the server answered a create: it began, or why it did not. */
export type CloudComputerCreateOutcome =
  | { readonly created: true }
  | {
      readonly created: false;
      readonly message: string;
      /** What the plan refused when upgrading or topping up lifts it; "" otherwise. */
      readonly refusal: PlanRefusal;
    };

/**
 * Shared Cloud Computer creation handler used by CreateWorkspaceDialogHost:
 * creates a Cloud Computer (optionally preinstalling chosen Agents) through
 * the computers module. The answer to the create itself is returned, so the
 * dialog keeps its form when it is refused; the start and the Agent installs
 * go on behind it, and the Cloud Computer group shows them.
 */
export function useCloudComputerCreate() {
  const { t } = useDokodI18n();
  const computers = useService(IComputers);
  const workbench = useService(IAgentWorkbench);
  const directory = useService(IComputerDirectory);
  const { pendingComputer } = useSnapshot(computers.store);
  const { creating, deletingId } = useSnapshot(directory.store).activity;
  const createDisabled = Boolean(pendingComputer || creating || deletingId);

  const prepare = useCallback(() => computers.prepareCreate(), [computers]);

  const create = useCallback(
    async (input: string, agentKeys: readonly string[] = [], size?: CloudComputerSize, workRegion?: WorkRegion): Promise<CloudComputerCreateOutcome | null> => {
      const accepted = acceptedComputerName(input);
      if (createDisabled || !accepted.ok) return null;
      const name = accepted.name;
      return new Promise((resolve) => {
        let answered = false;
        void computers.createComputerWithAgents([...agentKeys], name, {
          size,
          workRegion,
          onAccepted: () => {
            answered = true;
            resolve({ created: true });
          },
          onCreated: ({ computerId }) => {
            const order = workbench.view.store.workspaceOrder;
            if (computerId && order.length > 0) {
              workbench.view.setWorkspaceOrder([
                ...order.filter((id) => id !== computerId),
                computerId,
              ]);
            }
          },
        }).then((done) => {
          const error = computers.store.createError;
          if (answered) {
            if (!done && error) toast.error(t("workspaces.create.failedToast", { name, error }));
            return;
          }
          const { createPlanRefused: planRefused, createRefusal: refusal } = directory.store.activity;
          // Whoever started the create shows the refusal: the Computers page does not repeat it.
          computers.prepareCreate();
          directory.dismissCreateError();
          // What filled the plan may have been created elsewhere; the dialog states its limit from the list.
          if (planRefused) void directory.refresh();
          resolve({
            created: false,
            // A plan refusal already says what to do; naming the failed computer again only makes it longer.
            message: planRefused ? error : t("workspaces.create.failedToast", { name, error }),
            refusal,
          });
        });
      });
    },
    [computers, createDisabled, directory, t, workbench],
  );

  return { createDisabled, prepare, create };
}

/** Tells a refused create where its dialog is gone, with the way past a plan refusal. */
export function toastCreateRefused(outcome: Extract<CloudComputerCreateOutcome, { created: false }>, t: (key: string) => string): void {
  const { message, refusal } = outcome;
  toast.error(message, refusal ? { action: { label: t(planUpgradeLabel(refusal)), onClick: () => requestPlanUpgrade("create_computer", refusal) } } : undefined);
}
