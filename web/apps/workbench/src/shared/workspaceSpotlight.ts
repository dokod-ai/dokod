import { proxy } from "valtio";
import type { WorkspaceTab } from "../modules/workspaces/contract";

interface WorkspaceSpotlightState {
  computerId: string;
  nonce: number;
  openDrawer: boolean;
  tab: WorkspaceTab | "";
}

/** Transient UI spotlight trigger when navigating to a specific Workspace card or drawer. */
export const workspaceSpotlightStore = proxy<WorkspaceSpotlightState>({
  computerId: "",
  nonce: 0,
  openDrawer: false,
  tab: "",
});

export function requestWorkspaceSpotlight(
  computerId: string,
  options?: { openDrawer?: boolean; tab?: WorkspaceTab },
): void {
  if (!computerId) return;
  workspaceSpotlightStore.computerId = computerId;
  workspaceSpotlightStore.openDrawer = Boolean(options?.openDrawer || options?.tab);
  workspaceSpotlightStore.tab = options?.tab ?? "";
  workspaceSpotlightStore.nonce += 1;
}

export function clearWorkspaceSpotlight(nonce?: number): void {
  if (nonce !== undefined && workspaceSpotlightStore.nonce !== nonce) return;
  workspaceSpotlightStore.computerId = "";
  workspaceSpotlightStore.openDrawer = false;
  workspaceSpotlightStore.tab = "";
}
