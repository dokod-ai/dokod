import { useEffect } from "react";
import { reportUpgradeOffered, type UpgradePoint } from "./planUpgrade";

/** Reports the offer at `from` once it is on screen; null while there is none. */
export function useUpgradeOffered(from: UpgradePoint | null): void {
  useEffect(() => {
    if (from) reportUpgradeOffered(from);
  }, [from]);
}
