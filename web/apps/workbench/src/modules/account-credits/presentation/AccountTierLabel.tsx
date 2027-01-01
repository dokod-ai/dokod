import { Suspense } from "react";
import { useSnapshot } from "valtio";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import type { AccountCreditsService } from "../contract";

const currentTier = preloadableLazy(() =>
  import("./CurrentTierLabel").then(mod => ({ default: mod.CurrentTierLabel })),
);

export function AccountTierLabel({ service }: { service: AccountCreditsService }) {
  const { machineMinutes } = useSnapshot(service.store);
  return machineMinutes ? (
    <Suspense fallback={null}>
      <currentTier.Component service={service} tier={machineMinutes.plan} trial={machineMinutes.paidTrial} />
    </Suspense>
  ) : null;
}
