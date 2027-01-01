import type { AccountSettings } from "@dokod/sdk";
import { proxy, subscribe } from "valtio/vanilla";
import { accountPlanStore } from "./planUpgrade";

interface CloudComputerAccess {
  /** Whether the account may create Cloud Computers. Until it is read nothing is disabled: the server decides every create. */
  canCreate: boolean;
}

const unread = (): CloudComputerAccess => ({ canCreate: true });

export const cloudComputerAccessStore = proxy<CloudComputerAccess>(unread());

export interface CloudComputerAccessPort {
  settings(signal: AbortSignal): Promise<Pick<AccountSettings, "canCreateCloudComputer">>;
}

/**
 * Keeps the store on one account until `lifetime` ends: read now and whenever its plan changes, which turning
 * BillingPreview on or off does too.
 */
export function watchCloudComputerAccess(port: CloudComputerAccessPort, lifetime: AbortSignal): void {
  const store = cloudComputerAccessStore;
  let latest = 0;
  const refresh = async () => {
    const read = ++latest;
    try {
      const { canCreateCloudComputer } = await port.settings(lifetime);
      if (lifetime.aborted || read !== latest) return;
      store.canCreate = canCreateCloudComputer;
    } catch (error) {
      if (!lifetime.aborted) console.warn("[dokod] Failed to read the Cloud Computer access:", error);
    }
  };
  const release = subscribe(accountPlanStore, () => void refresh());
  lifetime.addEventListener("abort", () => {
    release();
    Object.assign(store, unread());
  }, { once: true });
  void refresh();
}
