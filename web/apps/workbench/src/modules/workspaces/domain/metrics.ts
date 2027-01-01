import type { WorkspaceMetrics } from '@dokod/sdk';
export type { WorkspaceMetrics } from '@dokod/sdk';
import { formatLocaleNumber, t } from "../../../i18n";
import {
  classifyDiskPressure,
  diskPressureToAlertLevel,
  effectiveDiskAvailBytes,
  effectiveDiskUsedBytes,
  effectiveDiskUsedPercent,
  isDiskPressureRecovered,
  type DiskPressureLevel,
} from "../../../shared/diskPressure.ts";

export {
  classifyDiskPressure,
  diskPressureToAlertLevel,
  effectiveDiskAvailBytes,
  effectiveDiskUsedBytes,
  effectiveDiskUsedPercent,
  isDiskPressureRecovered,
};
export type { DiskPressureLevel };

export interface ResourceAssessment {
  tone: "success" | "warning" | "danger" | "neutral";
  label: string;
  message: string;
}

export const metricsFreshnessMs = 30_000;
const metricsClockSkewToleranceMs = 2_000;
export const DISK_RESIZE_METRICS_GUARD_MS = metricsFreshnessMs;
const MIB_BYTES = 1024 ** 2;

export interface DiskResizeMetricsProjectionInput {
  readonly oldDiskMib: number;
  readonly newDiskMib: number;
}

export interface DiskResizeMetricsGuardInput extends DiskResizeMetricsProjectionInput {
  readonly now: number;
}

export interface DiskResizeMetricsGuard {
  readonly newDiskMib: number;
  readonly newDiskTotalBytes: number;
  readonly minExpectedDiskTotalBytes: number;
  readonly resizedAt: number;
  readonly expiresAt: number;
  readonly settled: boolean;
}

/**
 * Picks the freshest `available: true` observation across candidate metrics
 * sources so an `available: false` entry (e.g. a cold detail cache) never
 * masks a valid observation from another source.
 */
export function selectFreshestAvailableMetrics(
  ...candidates: ReadonlyArray<WorkspaceMetrics | null | undefined>
): WorkspaceMetrics | null {
  let freshest: WorkspaceMetrics | null = null;
  let freshestTs = -Infinity;
  for (const candidate of candidates) {
    if (!candidate?.available) continue;
    const ts = Number.isFinite(candidate.observation.sampledAt)
      ? candidate.observation.sampledAt
      : 0;
    if (!freshest || ts > freshestTs) {
      freshest = candidate;
      freshestTs = ts;
    }
  }
  return freshest;
}

/**
 * Projects an optimistic post-resize telemetry snapshot immediately after a
 * disk expansion succeeds, recalculating disk usage against the new capacity
 * and clamping the resulting ratio safely to [0, 100] while preserving the
 * original observation timestamp and freshness.
 */
export function projectOptimisticDiskResizeMetrics(
  metrics: WorkspaceMetrics | null | undefined,
  input: DiskResizeMetricsProjectionInput,
): WorkspaceMetrics | null {
  if (!metrics?.available) return null;
  if (!Number.isFinite(input.newDiskMib) || input.newDiskMib <= 0) return null;
  const newDiskTotalBytes = Math.round(input.newDiskMib * MIB_BYTES);
  if (newDiskTotalBytes <= 0) return null;

  const obs = metrics.observation;
  if (!Number.isFinite(obs.diskUsed) || obs.diskUsed < 0) return null;

  const oldDiskTotalBytes =
    Number.isFinite(obs.diskTotal) && obs.diskTotal > 0
      ? obs.diskTotal
      : Number.isFinite(input.oldDiskMib) && input.oldDiskMib > 0
        ? Math.round(input.oldDiskMib * MIB_BYTES)
        : 0;

  const boundedOldUsed =
    oldDiskTotalBytes > 0 ? Math.min(obs.diskUsed, oldDiskTotalBytes) : obs.diskUsed;
  const nextDiskUsed = Math.max(0, Math.min(boundedOldUsed, newDiskTotalBytes));

  return {
    ...metrics,
    observation: {
      ...obs,
      diskUsed: nextDiskUsed,
      diskTotal: newDiskTotalBytes,
      ...(obs.diskAvail !== undefined ? { diskAvail: Math.max(0, newDiskTotalBytes - nextDiskUsed) } : {}),
    },
  };
}

const CONSERVATIVE_FS_USABLE_RATIO = 0.92;
const MIN_OBSERVED_TO_SPEC_RATIO = 0.85;
const MAX_OBSERVED_TO_SPEC_RATIO = 1.05;

/**
 * Creates a short-lived guard after disk expansion so lagging backend
 * snapshots that still report the pre-resize diskTotal cannot revert the
 * optimistic usage back to 99.9%.
 */
export function createDiskResizeMetricsGuard(
  previousMetrics: WorkspaceMetrics | null | undefined,
  input: DiskResizeMetricsGuardInput,
): DiskResizeMetricsGuard | null {
  if (!Number.isFinite(input.newDiskMib) || input.newDiskMib <= 0) return null;
  const newDiskTotalBytes = Math.round(input.newDiskMib * MIB_BYTES);
  const observedOldTotal =
    previousMetrics?.available &&
    Number.isFinite(previousMetrics.observation.diskTotal) &&
    previousMetrics.observation.diskTotal > 0
      ? previousMetrics.observation.diskTotal
      : 0;
  const specOldTotal =
    Number.isFinite(input.oldDiskMib) && input.oldDiskMib > 0
      ? Math.round(input.oldDiskMib * MIB_BYTES)
      : 0;

  // Use observedOldTotal as the baseline only when it plausibly matches
  // specOldTotal (within normal filesystem overhead). If observedOldTotal
  // lags behind an earlier resize (e.g. consecutive 20 -> 40 -> 60 GiB),
  // anchor to specOldTotal so lagging 40 GiB snapshots are still rejected.
  let baselineOldTotal = 0;
  let observedToSpecRatio = 1;
  if (observedOldTotal > 0 && specOldTotal > 0) {
    const ratio = observedOldTotal / specOldTotal;
    if (ratio >= MIN_OBSERVED_TO_SPEC_RATIO && ratio <= MAX_OBSERVED_TO_SPEC_RATIO) {
      baselineOldTotal = observedOldTotal;
      observedToSpecRatio = ratio;
    } else {
      baselineOldTotal = specOldTotal;
    }
  } else {
    baselineOldTotal = specOldTotal || observedOldTotal;
  }

  if (baselineOldTotal <= 0 || newDiskTotalBytes <= baselineOldTotal) {
    return null;
  }

  // Account for filesystem metadata overhead (ext4/xfs typically exposes
  // 92-99% of block device size): when conservative post-resize usable
  // capacity already exceeds specOldTotal, keep the threshold strictly above
  // specOldTotal so a lagging pre-resize observation (e.g. 80 -> 90 -> 100 GiB)
  // can never pull the threshold low enough to accept a 90 GiB snapshot.
  const conservativeSpecNewTotal = newDiskTotalBytes * CONSERVATIVE_FS_USABLE_RATIO;
  let minExpectedDiskTotalBytes: number;
  if (specOldTotal > 0 && conservativeSpecNewTotal > specOldTotal) {
    minExpectedDiskTotalBytes = Math.round(
      specOldTotal + (conservativeSpecNewTotal - specOldTotal) * 0.35,
    );
  } else {
    const conservativeNewTotal =
      newDiskTotalBytes * Math.min(observedToSpecRatio, CONSERVATIVE_FS_USABLE_RATIO);
    const targetNewTotal =
      conservativeNewTotal > baselineOldTotal ? conservativeNewTotal : newDiskTotalBytes;
    minExpectedDiskTotalBytes = Math.round(
      baselineOldTotal + (targetNewTotal - baselineOldTotal) * 0.35,
    );
  }
  const resizedAt = Number.isFinite(input.now) ? input.now : Date.now();
  return {
    newDiskMib: input.newDiskMib,
    newDiskTotalBytes,
    minExpectedDiskTotalBytes,
    resizedAt,
    expiresAt: resizedAt + DISK_RESIZE_METRICS_GUARD_MS,
    settled: false,
  };
}

/**
 * Returns true when an incoming snapshot still reflects the pre-resize disk
 * capacity while a post-resize guard is active.
 */
export function isStalePostResizeMetrics(
  guard: DiskResizeMetricsGuard | undefined,
  metrics: WorkspaceMetrics | null | undefined,
  now: number,
): boolean {
  if (!guard || now >= guard.expiresAt) return false;
  if (!metrics?.available) return false;
  const total = metrics.observation.diskTotal;
  if (!Number.isFinite(total) || total <= 0) return true;
  return total < guard.minExpectedDiskTotalBytes;
}

/** One sample describes current resource use, never sustained pressure or execution readiness. */
export function assessResources(metrics: WorkspaceMetrics | null): ResourceAssessment {
  if (!metrics?.available) {
    return {
      tone: "neutral",
      label: t("workspaces.metrics.assessment.noData"),
      message: metrics && metrics.reason === "unsupported_backend"
        ? t("workspaces.metrics.assessment.unsupportedBackend")
        : t("workspaces.metrics.assessment.noSampleYet"),
    };
  }
  const sample = metrics.observation;
  const diskPressure = classifyDiskPressure(sample);
  const diskCritical = diskPressure === "critical" || diskPressure === "exhausted";
  const diskWarning = diskPressure === "warning";
  const isHistorical = metrics.stale || metrics.observationOrigin === "snapshot";

  // Disk exhaustion persists across sandbox sleep; never swallow critical or
  // warning disk pressure into a neutral "historical snapshot" status.
  if (diskCritical) {
    return {
      tone: "danger",
      label: t("workspaces.metrics.assessment.actionNeeded"),
      message: t("workspaces.metrics.assessment.diskCriticalMessage"),
    };
  }
  if (isHistorical) {
    if (diskWarning) {
      return {
        tone: "warning",
        label: t("workspaces.metrics.assessment.resourcePressure"),
        message: t("workspaces.metrics.assessment.resourcePressureMessage", {
          concerns: t("workspaces.metrics.assessment.diskLow"),
        }),
      };
    }
    return {
      tone: "neutral",
      label: t("workspaces.metrics.assessment.historicalSnapshot"),
      message: t("workspaces.metrics.assessment.historicalSnapshotMessage"),
    };
  }
  const concerns: string[] = [];
  if (diskWarning) concerns.push(t("workspaces.metrics.assessment.diskLow"));
  if (sample.memoryTotal > 0 && sample.memoryUsed / sample.memoryTotal >= 0.9) concerns.push(t("workspaces.metrics.assessment.memoryHigh"));
  if (sample.cpuUsedPct >= 90) concerns.push(t("workspaces.metrics.assessment.cpuHigh"));
  if (concerns.length) {
    return {
      tone: "warning",
      label: t("workspaces.metrics.assessment.resourcePressure"),
      message: t("workspaces.metrics.assessment.resourcePressureMessage", {
        concerns: concerns.join(t("workspaces.metrics.assessment.concernSeparator")),
      }),
    };
  }
  return {
    tone: "success",
    label: t("workspaces.metrics.assessment.healthy"),
    message: t("workspaces.metrics.assessment.healthyMessage"),
  };
}

export function expireMetrics(metrics: WorkspaceMetrics, now: number): WorkspaceMetrics {
  if (!metrics.available) return metrics;
  const age = now - metrics.observation.sampledAt;
  return age < -metricsClockSkewToleranceMs || age >= metricsFreshnessMs
    ? { ...metrics, observationOrigin: "snapshot", stale: true }
    : metrics;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${formatLocaleNumber(bytes / 1024 ** unit, { maximumFractionDigits: 1 })} ${units[unit]}`;
}

export function formatPercent(value: number): string {
  return `${formatLocaleNumber(value, { maximumFractionDigits: 1 })}%`;
}
