import { useMemo } from "react";
import { useService } from "@dokod/infra/di";
import { usePaneVisibility, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { IComputerDirectory, isCloudComputer, type ComputerRecord } from "../contract";

/**
 * All computers in creation order, following the enclosing pane's
 * visibility unless `visible` says otherwise. The list keeps its identity until
 * the directory changes.
 */
export function useComputers(visible?: boolean): readonly ComputerRecord[] {
  const directory = useService(IComputerDirectory);
  const paneVisible = usePaneVisibility();
  const { computers } = useVisibleSnapshot(directory.store.directory, visible ?? paneVisible);
  return computers;
}

export function useCloudComputers(visible?: boolean): readonly ComputerRecord[] {
  const computers = useComputers(visible);
  return useMemo(() => computers.filter((computer) => isCloudComputer(computer.kind)), [computers]);
}
