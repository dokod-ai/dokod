import type { WorkspaceMetrics } from "@dokod/sdk";
import type { ComputerRecord } from "../../computer-directory/contract";
import { classifyDiskPressure, effectiveDiskUsedPercent } from "../../../shared/diskPressure.ts";

export const WORKSPACE_OVERLOAD_THRESHOLD_PCT = 85;
export const WORKSPACE_METRICS_FRESHNESS_MS = 30_000;

export interface WorkspaceOverloadInfo {
  readonly diskPct?: number;
  readonly memoryPct?: number;
  readonly cpuPct?: number;
}

/**
 * Evaluates whether a computer is overloaded from its retained
 * `ComputerDirectory.listed.metrics` snapshot (`WorkspaceMetrics`):
 * - Disk overload follows the single shared `classifyDiskPressure` contract
 *   (`warning` / `critical` / `exhausted`) and alerts even on historical/sleeping
 *   snapshots (filled disk persists), with `diskPct` derived from `effectiveDiskAvailBytes`.
 * - Memory usage >= 85% and CPU usage >= 85% alert only on live, non-stale,
 *   within-freshness-window observations while the computer is online (`ready`).
 */
export function workspaceOverload(
  computer: ComputerRecord | undefined,
  metrics: WorkspaceMetrics | undefined,
  now: number = Date.now(),
): WorkspaceOverloadInfo | null {
  if (!computer || !metrics?.available) return null;
  const obs = metrics.observation;
  const sampledAt = obs.sampledAt;
  const age = Number.isFinite(sampledAt) ? now - sampledAt : Number.POSITIVE_INFINITY;
  const isFreshSample = age >= 0 && age < WORKSPACE_METRICS_FRESHNESS_MS;
  const isLive =
    !metrics.stale &&
    metrics.observationOrigin === "live" &&
    computer.status === "ready" &&
    isFreshSample;

  const rawDiskPct = effectiveDiskUsedPercent(obs);
  const rawMemoryPct =
    isLive && obs.memoryTotal > 0 && Number.isFinite(obs.memoryUsed) && Number.isFinite(obs.memoryTotal)
      ? Math.min(100, Math.max(0, (obs.memoryUsed / obs.memoryTotal) * 100))
      : null;
  const rawCpuPct =
    isLive && Number.isFinite(obs.cpuUsedPct)
      ? Math.min(100, Math.max(0, obs.cpuUsedPct))
      : null;

  const highDisk =
    rawDiskPct !== null && classifyDiskPressure(obs) !== "normal"
      ? Math.round(rawDiskPct)
      : undefined;
  const highMemory =
    rawMemoryPct !== null && rawMemoryPct >= WORKSPACE_OVERLOAD_THRESHOLD_PCT
      ? Math.round(rawMemoryPct)
      : undefined;
  const highCpu =
    rawCpuPct !== null && rawCpuPct >= WORKSPACE_OVERLOAD_THRESHOLD_PCT
      ? Math.round(rawCpuPct)
      : undefined;

  if (highDisk === undefined && highMemory === undefined && highCpu === undefined) {
    return null;
  }
  return {
    ...(highDisk !== undefined ? { diskPct: highDisk } : {}),
    ...(highMemory !== undefined ? { memoryPct: highMemory } : {}),
    ...(highCpu !== undefined ? { cpuPct: highCpu } : {}),
  };
}

/**
 * Computes the earliest remaining duration (ms) until any currently active live
 * CPU or memory overload alert expires past `WORKSPACE_METRICS_FRESHNESS_MS`.
 * Returns `null` when no live CPU/memory overload alert is currently active
 * (disk-only alerts do not expire), so callers only schedule a local one-shot
 * timer when needed and never poll or wake sandboxes.
 */
export function nextWorkspaceOverloadExpiryMs(
  computers: readonly (ComputerRecord | undefined)[],
  metricsById: Readonly<Record<string, WorkspaceMetrics | undefined>> | undefined,
  now: number = Date.now(),
): number | null {
  if (!metricsById) return null;
  let earliest: number | null = null;
  for (const computer of computers) {
    if (!computer || computer.status !== "ready") continue;
    const metrics = metricsById[computer.computerId];
    if (!metrics?.available || metrics.stale || metrics.observationOrigin !== "live") continue;
    const obs = metrics.observation;
    const sampledAt = obs.sampledAt;
    const age = Number.isFinite(sampledAt) ? now - sampledAt : Number.POSITIVE_INFINITY;
    if (age < 0 || age >= WORKSPACE_METRICS_FRESHNESS_MS) continue;
    const rawMemoryPct =
      obs.memoryTotal > 0 && Number.isFinite(obs.memoryUsed) && Number.isFinite(obs.memoryTotal)
        ? Math.min(100, Math.max(0, (obs.memoryUsed / obs.memoryTotal) * 100))
        : null;
    const rawCpuPct = Number.isFinite(obs.cpuUsedPct)
      ? Math.min(100, Math.max(0, obs.cpuUsedPct))
      : null;
    const hasLiveCpuOrMemoryOverload =
      (rawMemoryPct !== null && rawMemoryPct >= WORKSPACE_OVERLOAD_THRESHOLD_PCT) ||
      (rawCpuPct !== null && rawCpuPct >= WORKSPACE_OVERLOAD_THRESHOLD_PCT);
    if (!hasLiveCpuOrMemoryOverload) continue;
    const remaining = Math.max(1, sampledAt + WORKSPACE_METRICS_FRESHNESS_MS - now);
    if (earliest === null || remaining < earliest) earliest = remaining;
  }
  return earliest;
}
