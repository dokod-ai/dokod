import { useCallback } from "react";
import { useDokodI18n } from "../../../i18n";
import type { WorkRegion } from "../contract";

const keys = {
  us: "common.workRegion.regions.us",
  eu: "common.workRegion.regions.eu",
  india: "common.workRegion.regions.india",
} as const satisfies Record<WorkRegion, string>;

/** Display name of a work region; an empty region has none. */
export function useWorkRegionLabel(): (region: WorkRegion | "") => string {
  const { t } = useDokodI18n();
  return useCallback((region: WorkRegion | "") => (region ? t(keys[region]) : ""), [t]);
}
