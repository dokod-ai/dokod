import { proxy } from "valtio";

/** Request to open the choice of which Cloud Computers the plan keeps; the Workbench root owns the dialog. */
export const computerChoiceStore = proxy<{ nonce: number }>({ nonce: 0 });

export function requestComputerChoice(): void {
  computerChoiceStore.nonce += 1;
}
