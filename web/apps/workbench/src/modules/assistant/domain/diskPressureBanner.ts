import type { WorkspaceMetrics } from "@dokod/sdk";
import type { ComputerRecord } from "../../computer-directory/contract";
import type { WorkspaceDiskResizeRecord } from "../../workspaces/contract";
import { canExpandDisk } from "../../workspaces/domain/disk.ts";
import {
  classifyDiskPressure,
  effectiveDiskAvailBytes,
  isDiskPressureRecovered,
  type DiskPressureLevel,
} from "../../../shared/diskPressure.ts";

const MIB_BYTES = 1024 ** 2;
const MIN_OBSERVED_TO_SPEC_RATIO = 0.85;

export interface DiskPressureBannerAlert {
  readonly computerId: string;
  readonly computerName: string;
  readonly level: Extract<DiskPressureLevel, "critical" | "exhausted">;
  readonly availBytes: number;
  readonly canExpand: boolean;
}

export interface DiskPressureBannerInput {
  readonly computerIds: readonly (string | undefined)[];
  readonly computers: readonly ComputerRecord[];
  readonly metricsById: Readonly<Record<string, WorkspaceMetrics | null | undefined>>;
  readonly diskResizes?: Readonly<Record<string, WorkspaceDiskResizeRecord | undefined>>;
  readonly expandingComputerId?: string;
}

function isExpandedPastObservation(
  computer: ComputerRecord,
  obs: {
    readonly diskUsed: number;
    readonly diskTotal: number;
    readonly diskAvail?: number;
    readonly sampledAt: number;
  },
  resize: WorkspaceDiskResizeRecord | undefined,
): boolean {
  if (resize && resize.newDiskMib > resize.oldDiskMib && resize.resizedAt >= obs.sampledAt) {
    return true;
  }
  // Never let spec-capacity heuristics hide an explicit zero-available-space
  // observation (e.g. ext4 reserved blocks or an unexpanded guest filesystem).
  if (obs.diskAvail !== undefined && Number.isFinite(obs.diskAvail) && obs.diskAvail <= 0) {
    return false;
  }
  const specDiskBytes =
    Number.isFinite(computer.diskMib) && computer.diskMib > 0
      ? computer.diskMib * MIB_BYTES
      : 0;
  return (
    specDiskBytes > 0 &&
    Number.isFinite(obs.diskTotal) &&
    obs.diskTotal > 0 &&
    obs.diskTotal < specDiskBytes * MIN_OBSERVED_TO_SPEC_RATIO &&
    isDiskPressureRecovered({ diskUsed: obs.diskUsed, diskTotal: specDiskBytes })
  );
}

/**
 * Selects the most urgent Critical or Exhausted disk pressure alert among the
 * active conversation's computers from already-retained read-only metrics.
 * Returns null when metrics are absent, healthy, Warning-only, or superseded
 * by an observed disk expansion. Never wakes sandboxes.
 */
export function selectDiskPressureBannerAlert(
  input: DiskPressureBannerInput,
): DiskPressureBannerAlert | null {
  const seen = new Set<string>();
  let chosen: DiskPressureBannerAlert | null = null;
  for (const rawId of input.computerIds) {
    const id = rawId?.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const computer = input.computers.find((c) => c.computerId === id);
    if (!computer || computer.status === "deleted") continue;
    if (input.expandingComputerId && id === input.expandingComputerId) continue;
    const metrics = input.metricsById[id];
    if (!metrics?.available) continue;
    const obs = metrics.observation;
    if (isExpandedPastObservation(computer, obs, input.diskResizes?.[id])) continue;
    const level = classifyDiskPressure(obs);
    if (level !== "critical" && level !== "exhausted") continue;
    const candidate: DiskPressureBannerAlert = {
      computerId: computer.computerId,
      computerName: computer.name || computer.computerId,
      level,
      availBytes: effectiveDiskAvailBytes(obs),
      canExpand: canExpandDisk(computer),
    };
    if (
      !chosen ||
      (candidate.level === "exhausted" && chosen.level !== "exhausted") ||
      (candidate.level === chosen.level && candidate.availBytes < chosen.availBytes)
    ) {
      chosen = candidate;
    }
  }
  return chosen;
}
