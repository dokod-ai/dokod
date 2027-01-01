import { useCallback, useEffect, useMemo, useRef } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { useDokodI18n } from "../../../i18n";
import { cloudComputerAccessStore } from "../../../shared/cloudComputerAccess";
import { requestPlanUpgrade } from "../../../shared/planUpgrade";
import { IAccountCredits } from "../../account-credits/contract";
import { IAgentWorkbench } from "../../agent/contract";
import { computerDirectoryGroups, computerTitle, IComputerDirectory } from "../../computer-directory/contract";
import { IComputers } from "../../computers/contract";
import { retainedLimit } from "../domain/computerCount";
import { computerSizeOptions } from "../domain/computerSize";
import { CreateWorkspaceDialog } from "./CreateWorkspaceDialog";
import type { WorkspaceCreateMode } from "./createWorkspaceDialogContext";
import { toastCreateRefused, useCloudComputerCreate } from "./useCloudComputerCreate";

/**
 * Feeds CreateWorkspaceDialog from the directory and the plan. Loaded with the
 * dialog, so the shell carries none of it before someone opens the dialog.
 */
export function CreateWorkspaceDialogHost({
  open,
  initialMode,
  onOpenChange,
}: {
  open: boolean;
  initialMode: WorkspaceCreateMode;
  onOpenChange(open: boolean): void;
}) {
  const computerDirectory = useService(IComputerDirectory);
  const computers = useService(IComputers);
  const workbench = useService(IAgentWorkbench);
  const management = workbench.management;
  const { directory } = useSnapshot(computerDirectory.store);
  const { pendingComputer } = useSnapshot(computers.store);
  const cloudComputer = useCloudComputerCreate();
  const { canCreate: cloudAllowed } = useSnapshot(cloudComputerAccessStore);
  const credits = useService(IAccountCredits);
  const { plans, machineMinutes } = useSnapshot(credits.store);
  // Sizes come with the plan's limits: without them the dialog offers none and the server creates its default size.
  const plan = machineMinutes?.plan;
  const sizeOptions = useMemo(
    () => (plans && plan ? computerSizeOptions(plans.computerSizes, plans.tiers, plan) : []),
    [plan, plans],
  );

  // Opened from a surface that has not read the computer or Agent directory yet. Never wakes any sandbox.
  useEffect(() => {
    if (open) {
      void computerDirectory.load();
      void management?.start?.();
      // Public plan tiers: the sizes the dialog offers and the plan each needs.
      void credits.loadPlans();
    }
  }, [computerDirectory, credits, management, open]);

  const { cloud: cloudComputersList, local: localWorkspaces } = useMemo(
    () => computerDirectoryGroups(directory.computers),
    [directory.computers],
  );

  const existingCloudNames = useMemo(() => {
    const names: string[] = [];
    for (const computer of directory.computers) {
      const title = computerTitle(computer, directory.computers).trim();
      if (title) names.push(title);
    }
    if (pendingComputer?.name.trim()) names.push(pendingComputer.name.trim());
    return names;
  }, [directory.computers, pendingComputer]);

  // The server counts every Cloud Computer kept, suspended ones included. A cached list may be out of date.
  const countLimit = useMemo(
    () => (plans && plan && directory.synced ? retainedLimit(plans.tiers, plan, cloudComputersList.length) : null),
    [cloudComputersList.length, directory.synced, plan, plans],
  );

  const { t } = useDokodI18n();
  const openRef = useRef(open);
  openRef.current = open;
  const { create } = cloudComputer;
  const createCloud = useCallback<typeof create>(async (...input) => {
    const outcome = await create(...input);
    // The dialog shows a refusal in its form; once closed, a toast is what is left to say it.
    if (outcome && !outcome.created && !openRef.current) toastCreateRefused(outcome, t);
    return outcome;
  }, [create, t]);

  return (
    <CreateWorkspaceDialog
      open={open}
      initialMode={initialMode}
      onOpenChange={onOpenChange}
      createDisabled={cloudComputer.createDisabled}
      cloudAllowed={cloudAllowed}
      existingCloudNames={existingCloudNames}
      cloudComputers={cloudComputersList}
      management={management}
      localWorkspaces={localWorkspaces}
      onPrepareCreate={cloudComputer.prepare}
      onCreateCloud={createCloud}
      plan={plan}
      countLimit={countLimit}
      sizeOptions={sizeOptions}
      onUpgradePlan={(refusal) => requestPlanUpgrade("create_computer", refusal)}
    />
  );
}
