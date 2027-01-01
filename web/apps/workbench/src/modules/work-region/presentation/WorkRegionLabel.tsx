import type { ComponentType } from "react";
import { Badge } from "@dokod/ui-system/components/badge";
import { EuropeFlagIcon, IndiaFlagIcon, UnitedStatesFlagIcon } from "@dokod/ui-system/icons/flag-icons";
import type { IconProps } from "@dokod/ui-system/icons/types";
import type { WorkRegion } from "../contract";
import { useWorkRegionLabel } from "./useWorkRegionLabel";

const flags: Record<WorkRegion, ComponentType<IconProps>> = {
  us: UnitedStatesFlagIcon,
  eu: EuropeFlagIcon,
  india: IndiaFlagIcon,
};

export function WorkRegionFlag({ region, size = 16 }: { region: WorkRegion; size?: number }) {
  const Flag = flags[region];
  return <Flag size={size} />;
}

/** A work region shown as its flag followed by its name. */
export function WorkRegionLabel({ region, flagSize = 16 }: { region: WorkRegion; flagSize?: number }) {
  const label = useWorkRegionLabel();
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1.5">
      <WorkRegionFlag region={region} size={flagSize} />
      <span className="truncate">{label(region)}</span>
    </span>
  );
}

export function WorkRegionPill({ region }: { region: WorkRegion | "" }) {
  if (!region) return null;
  return (
    <Badge variant="secondary" className="min-w-0 max-w-full rounded-[var(--radius-pill)] font-normal">
      <WorkRegionLabel region={region} flagSize={12} />
    </Badge>
  );
}
