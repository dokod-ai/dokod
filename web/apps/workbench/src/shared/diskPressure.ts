import type { WorkspaceMetricsObservation } from "@dokod/sdk";

export type DiskPressureLevel = "normal" | "warning" | "critical" | "exhausted";
export type DiskAlertSeverity = "warn" | "danger";

const GIB_BYTES = 1024 ** 3;
const DISK_WARNING_MAX_AVAIL_BYTES = 3 * GIB_BYTES;
const DISK_CRITICAL_MAX_AVAIL_BYTES = 1.5 * GIB_BYTES;

export type DiskObservation = Pick<
  WorkspaceMetricsObservation,
  "diskTotal" | "diskUsed" | "diskAvail"
>;

/**
 * Returns unprivileged available disk bytes when reported (`diskAvail`,
 * preserving explicit `0` and clamping impossible values above `diskTotal - diskUsed`
 * to match Go `EffectiveDiskAvailBytes`), falling back to `max(0, diskTotal - diskUsed)`
 * for legacy snapshots where `diskAvail` was unobserved.
 */
export function effectiveDiskAvailBytes(obs: DiskObservation): number {
  const total = Number.isFinite(obs.diskTotal) && obs.diskTotal > 0 ? obs.diskTotal : 0;
  const derived =
    total > 0 && Number.isFinite(obs.diskUsed)
      ? Math.max(0, total - obs.diskUsed)
      : 0;
  if (typeof obs.diskAvail === "number" && Number.isFinite(obs.diskAvail)) {
    const avail = Math.max(0, obs.diskAvail);
    return total > 0 && avail > derived ? derived : avail;
  }
  return derived;
}

/**
 * Returns effective non-root consumed disk bytes (`diskTotal - effectiveDiskAvailBytes`),
 * clamped to `[0, diskTotal]`, so byte ratios and percentages agree with disk pressure
 * classification even when ext4 reserved root blocks exhaust non-root space.
 */
export function effectiveDiskUsedBytes(obs: DiskObservation): number {
  if (!Number.isFinite(obs.diskTotal) || obs.diskTotal <= 0) return 0;
  return Math.max(0, obs.diskTotal - effectiveDiskAvailBytes(obs));
}

/**
 * Returns clamped `[0, 100]` effective disk utilization percentage derived from
 * `effectiveDiskAvailBytes`, or `null` when `diskTotal` is unavailable.
 */
export function effectiveDiskUsedPercent(
  obs: DiskObservation | null | undefined,
): number | null {
  if (!obs || !Number.isFinite(obs.diskTotal) || obs.diskTotal <= 0) return null;
  return Math.max(0, Math.min(100, (effectiveDiskUsedBytes(obs) / obs.diskTotal) * 100));
}

/**
 * Classifies disk pressure with the same thresholds used by the sandbox
 * monitor and Server (workspace disk pressure contract):
 * - exhausted: avail <= 0
 * - critical: avail <= min(10% of total, 1.5 GiB)
 * - warning:  avail <= min(15% of total, 3 GiB)
 */
export function classifyDiskPressure(obs: DiskObservation | null | undefined): DiskPressureLevel {
  if (!obs || !Number.isFinite(obs.diskTotal) || obs.diskTotal <= 0) return "normal";
  const avail = effectiveDiskAvailBytes(obs);
  if (avail <= 0) return "exhausted";
  const critThreshold = Math.min(obs.diskTotal * 0.1, DISK_CRITICAL_MAX_AVAIL_BYTES);
  if (avail <= critThreshold) return "critical";
  const warnThreshold = Math.min(obs.diskTotal * 0.15, DISK_WARNING_MAX_AVAIL_BYTES);
  if (avail <= warnThreshold) return "warning";
  return "normal";
}

/**
 * Maps a `DiskPressureLevel` to the Workbench card/status alert severity so
 * every UI surface uses the same disk thresholds without falling back to
 * percentage cutoffs.
 */
export function diskPressureToAlertLevel(
  level: DiskPressureLevel,
): DiskAlertSeverity | undefined {
  if (level === "critical" || level === "exhausted") return "danger";
  if (level === "warning") return "warn";
  return undefined;
}

/**
 * Returns true when free disk space clears the critical threshold by a 1.5x
 * hysteresis margin (aligned with sandbox & Server recovery rules).
 */
export function isDiskPressureRecovered(obs: DiskObservation | null | undefined): boolean {
  if (!obs || !Number.isFinite(obs.diskTotal) || obs.diskTotal <= 0) return false;
  const avail = effectiveDiskAvailBytes(obs);
  if (avail <= 0) return false;
  const critThreshold = Math.min(obs.diskTotal * 0.1, DISK_CRITICAL_MAX_AVAIL_BYTES);
  return avail >= critThreshold * 1.5;
}
