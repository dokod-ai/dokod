import type { WorkspaceMetrics } from "@dokod/sdk";
import { effectiveDiskUsedPercent } from "../../../shared/diskPressure.ts";

export type SparklineMetricKey = "cpu" | "mem" | "disk";
type ComputeMetricKey = Exclude<SparklineMetricKey, "disk">;
export type SparklineMetricLevel = "idle" | "ok" | "warn" | "danger";
export type WorkspaceMetricAlertLevel = "warn" | "danger";

export const WORKSPACE_METRIC_WARN_THRESHOLD = 85;
export const WORKSPACE_METRIC_DANGER_THRESHOLD = 90;

/** Default ring-buffer window: keeps the 16 most recent real telemetry samples. */
export const SPARKLINE_SAMPLE_CAPACITY = 16;

/** Readings at or below this threshold render flat on the baseline with no pulse. */
export const SPARKLINE_IDLE_THRESHOLD = 0.04;

export const SPARKLINE_VIEWBOX_WIDTH = 120;
export const SPARKLINE_VIEWBOX_HEIGHT = 22;
export const SPARKLINE_TOP_PAD = 2.6;
export const SPARKLINE_BOTTOM_Y = 20.2;

/** Shared referentially stable empty series so memoized sparkline consumers avoid churn. */
export const EMPTY_SPARKLINE_SERIES: readonly number[] = Object.freeze([]);

export interface TelemetryFreshnessOptions {
  readonly isRunning?: boolean;
  readonly isLocal?: boolean;
  readonly workspaceStatus?: string;
}

export interface TelemetrySamplePoint {
  readonly cpu?: number | null;
  readonly mem?: number | null;
  readonly disk?: number | null;
  readonly sampledAt?: number;
}

export interface WorkspaceTelemetryHistory {
  readonly cpu: readonly number[];
  readonly mem: readonly number[];
  readonly disk: readonly number[];
  readonly lastSampledAt: number | null;
}

export interface SparklineGeometry {
  readonly line: string;
  readonly area: string;
  readonly tipY: number;
  readonly tipYPct: number;
  readonly latestValue: number | null;
  readonly pointCount: number;
  readonly isEmpty: boolean;
  readonly isIdle: boolean;
  readonly hasSignal: boolean;
}

interface MetricRing {
  readonly slots: number[];
  writeIndex: number;
  count: number;
}

interface WorkspaceRingEntry {
  readonly cpu: MetricRing;
  readonly mem: MetricRing;
  readonly disk: MetricRing;
  lastSampledAt: number | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function clampMetricPercent(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return clamp(value, 0, 100);
}

export function resolveMetricLevel(percent: number | null | undefined): SparklineMetricLevel | undefined {
  const clamped = clampMetricPercent(percent);
  if (clamped === null) return undefined;
  if (clamped <= SPARKLINE_IDLE_THRESHOLD) return "idle";
  if (clamped >= 70) return "danger";
  if (clamped >= 40) return "warn";
  return "ok";
}

/**
 * Resolves high-risk anomaly severity for live CPU and memory readings:
 * - `>= 90%` -> `"danger"`, `>= 85%` -> `"warn"`.
 * - Historical/stale readings never alert for CPU or memory.
 * Disk alerts are intentionally excluded here and driven solely by
 * `classifyDiskPressure` / `diskPressureToAlertLevel` (`shared/diskPressure.ts`).
 */
export function resolveWorkspaceMetricAlert(
  _metric: ComputeMetricKey,
  percent: number | null | undefined,
  options?: { readonly historical?: boolean },
): WorkspaceMetricAlertLevel | undefined {
  if (options?.historical) return undefined;
  const clamped = clampMetricPercent(percent);
  if (clamped === null) return undefined;
  if (clamped >= WORKSPACE_METRIC_DANGER_THRESHOLD) return "danger";
  if (clamped >= WORKSPACE_METRIC_WARN_THRESHOLD) return "warn";
  return undefined;
}

/**
 * Returns true when an available metrics payload represents a historical or stale
 * observation (flagged `stale`, `observationOrigin === "snapshot"`, or an offline
 * local workspace).
 */
export function isHistoricalTelemetry(
  metrics: WorkspaceMetrics | null | undefined,
  options?: TelemetryFreshnessOptions,
): boolean {
  if (!metrics?.available) return false;
  if (metrics.stale || metrics.observationOrigin === "snapshot") return true;
  if (options?.isLocal && options?.workspaceStatus === "offline") return true;
  return false;
}

/**
 * Endpoint pulse is enabled strictly for fresh, real-time observations on a running
 * workspace so historical snapshots and stale metrics never show a misleading pulse.
 */
export function isLiveTelemetryPulseActive(
  metrics: WorkspaceMetrics | null | undefined,
  options?: TelemetryFreshnessOptions,
): boolean {
  if (!metrics?.available) return false;
  if (options?.isRunning === false) return false;
  if (isHistoricalTelemetry(metrics, options)) return false;
  return metrics.observationOrigin === "live";
}

/**
 * Picks the freshest available observation between a primary source (e.g. detail
 * status slice) and a secondary source (e.g. directory card metrics), without
 * overriding an explicit `available: false` status from the primary source.
 */
export function selectFreshestWorkspaceMetrics(
  primary: WorkspaceMetrics | null | undefined,
  secondary: WorkspaceMetrics | null | undefined,
): WorkspaceMetrics | null {
  if (!primary) return secondary ?? null;
  if (!primary.available) return primary;
  if (!secondary?.available) return primary;
  const primaryTs = Number.isFinite(primary.observation.sampledAt)
    ? primary.observation.sampledAt
    : 0;
  const secondaryTs = Number.isFinite(secondary.observation.sampledAt)
    ? secondary.observation.sampledAt
    : 0;
  return secondaryTs > primaryTs ? secondary : primary;
}

const SPARKLINE_VALUE_EPSILON = 1e-6;

/**
 * Returns a sparkline series whose rightmost point is guaranteed to come from the
 * same `sampledAt` observation as `currentPercent`, preserving the exact array
 * reference from `history[metric]` whenever already aligned so `useMemo` caches hit.
 */
export function resolveAlignedSparklineSeries(
  history: WorkspaceTelemetryHistory | null | undefined,
  metric: SparklineMetricKey,
  currentPercent: number | null | undefined,
  currentSampledAt?: number | null,
  capacity = SPARKLINE_SAMPLE_CAPACITY,
): readonly number[] {
  const clamped = clampMetricPercent(currentPercent);
  if (clamped === null) return EMPTY_SPARKLINE_SERIES;

  const recorded = history?.[metric];
  if (!recorded || recorded.length === 0) return [clamped];

  const sampleTs =
    typeof currentSampledAt === "number" &&
    Number.isFinite(currentSampledAt) &&
    currentSampledAt > 0
      ? currentSampledAt
      : null;
  const historyTs =
    typeof history?.lastSampledAt === "number" &&
    Number.isFinite(history.lastSampledAt) &&
    history.lastSampledAt > 0
      ? history.lastSampledAt
      : null;

  const tail = recorded[recorded.length - 1];
  const tailMatches = tail !== undefined && Math.abs(tail - clamped) <= SPARKLINE_VALUE_EPSILON;

  if (sampleTs !== null && historyTs !== null) {
    if (sampleTs === historyTs) {
      if (tailMatches) return recorded;
      return [...recorded.slice(0, -1), clamped];
    }
    if (sampleTs > historyTs) {
      const limit = Math.max(1, Math.floor(capacity));
      const maxPrev = limit - 1;
      const prefix = maxPrev > 0 ? recorded.slice(-maxPrev) : [];
      return [...prefix, clamped];
    }
    // Current observation predates the latest history sample: never show future points.
    return [clamped];
  }

  if (sampleTs !== null && historyTs === null) {
    return tailMatches ? recorded : [clamped];
  }

  if (tailMatches) return recorded;
  return [...recorded.slice(0, -1), clamped];
}

export function extractTelemetrySample(
  metrics: WorkspaceMetrics | null | undefined,
): TelemetrySamplePoint | null {
  if (!metrics?.available) return null;
  const obs = metrics.observation;
  const cpu = clampMetricPercent(obs.cpuUsedPct);
  const mem =
    obs.memoryTotal > 0
      ? clampMetricPercent((obs.memoryUsed / obs.memoryTotal) * 100)
      : null;
  const disk = effectiveDiskUsedPercent(obs);
  if (cpu === null && mem === null && disk === null) return null;
  const sampledAt =
    Number.isFinite(obs.sampledAt) && obs.sampledAt > 0 ? obs.sampledAt : undefined;
  return { cpu, mem, disk, sampledAt };
}

function createRing(capacity: number): MetricRing {
  return {
    slots: new Array<number>(capacity),
    writeIndex: 0,
    count: 0,
  };
}

function pushRing(ring: MetricRing, value: number): void {
  const capacity = ring.slots.length;
  ring.slots[ring.writeIndex] = value;
  ring.writeIndex = (ring.writeIndex + 1) % capacity;
  if (ring.count < capacity) {
    ring.count += 1;
  }
}

function replaceRingTail(ring: MetricRing, value: number): void {
  if (ring.count === 0) {
    pushRing(ring, value);
    return;
  }
  const capacity = ring.slots.length;
  const tailIndex = (ring.writeIndex - 1 + capacity) % capacity;
  ring.slots[tailIndex] = value;
}

function readRing(ring: MetricRing): number[] {
  const { slots, writeIndex, count } = ring;
  if (count === 0) return [];
  const capacity = slots.length;
  const start = count < capacity ? 0 : writeIndex;
  const result = new Array<number>(count);
  for (let i = 0; i < count; i += 1) {
    result[i] = slots[(start + i) % capacity]!;
  }
  return result;
}

/**
 * Lightweight per-workspace in-memory ring buffer storing recent real telemetry
 * readings for CPU, memory, and disk without leaking across workspaces.
 */
export class WorkspaceTelemetryHistoryBuffer {
  readonly capacity: number;
  private readonly entries = new Map<string, WorkspaceRingEntry>();

  constructor(capacity = SPARKLINE_SAMPLE_CAPACITY) {
    this.capacity = Math.max(1, Math.floor(capacity));
  }

  /**
   * Appends one real telemetry sample for `computerId`.
   * Returns `true` when at least one metric value was recorded; returns `false`
   * when ignored (empty id, no valid values, or stale/duplicate `sampledAt`).
   */
  record(computerId: string, sample: TelemetrySamplePoint): boolean {
    if (!computerId) return false;
    const cpu = clampMetricPercent(sample.cpu);
    const mem = clampMetricPercent(sample.mem);
    const disk = clampMetricPercent(sample.disk);
    if (cpu === null && mem === null && disk === null) return false;

    const sampledAt =
      sample.sampledAt !== undefined && Number.isFinite(sample.sampledAt)
        ? sample.sampledAt
        : undefined;

    let entry = this.entries.get(computerId);
    if (
      entry &&
      sampledAt !== undefined &&
      entry.lastSampledAt !== null &&
      sampledAt <= entry.lastSampledAt
    ) {
      return false;
    }

    if (!entry) {
      entry = {
        cpu: createRing(this.capacity),
        mem: createRing(this.capacity),
        disk: createRing(this.capacity),
        lastSampledAt: null,
      };
      this.entries.set(computerId, entry);
    }

    if (cpu !== null) pushRing(entry.cpu, cpu);
    if (mem !== null) pushRing(entry.mem, mem);
    if (disk !== null) pushRing(entry.disk, disk);
    if (sampledAt !== undefined) {
      entry.lastSampledAt = sampledAt;
    }
    return true;
  }

  recordMetrics(computerId: string, metrics: WorkspaceMetrics | null | undefined): boolean {
    const sample = extractTelemetrySample(metrics);
    if (!sample) return false;
    return this.record(computerId, sample);
  }

  /**
   * Replaces the most recently recorded sample for `computerId` (or appends
   * when `sampledAt` is newer). Used when a real post-resize snapshot settles
   * an optimistic sample whose local timestamp may be slightly ahead.
   */
  replaceLatest(computerId: string, sample: TelemetrySamplePoint): boolean {
    if (!computerId) return false;
    const cpu = clampMetricPercent(sample.cpu);
    const mem = clampMetricPercent(sample.mem);
    const disk = clampMetricPercent(sample.disk);
    if (cpu === null && mem === null && disk === null) return false;

    const entry = this.entries.get(computerId);
    if (!entry) {
      return this.record(computerId, sample);
    }
    const sampledAt =
      sample.sampledAt !== undefined && Number.isFinite(sample.sampledAt)
        ? sample.sampledAt
        : undefined;
    if (sampledAt !== undefined && entry.lastSampledAt !== null && sampledAt > entry.lastSampledAt) {
      return this.record(computerId, sample);
    }
    if (cpu !== null) replaceRingTail(entry.cpu, cpu);
    if (mem !== null) replaceRingTail(entry.mem, mem);
    if (disk !== null) replaceRingTail(entry.disk, disk);
    if (sampledAt !== undefined) {
      entry.lastSampledAt = sampledAt;
    }
    return true;
  }

  get(computerId: string): WorkspaceTelemetryHistory {
    const entry = this.entries.get(computerId);
    if (!entry) {
      return { cpu: [], mem: [], disk: [], lastSampledAt: null };
    }
    return {
      cpu: readRing(entry.cpu),
      mem: readRing(entry.mem),
      disk: readRing(entry.disk),
      lastSampledAt: entry.lastSampledAt,
    };
  }

  has(computerId: string): boolean {
    return this.entries.has(computerId);
  }

  delete(computerId: string): boolean {
    return this.entries.delete(computerId);
  }

  prune(activeIds: ReadonlySet<string>): string[] {
    const removed: string[] = [];
    for (const id of this.entries.keys()) {
      if (!activeIds.has(id)) {
        this.entries.delete(id);
        removed.push(id);
      }
    }
    return removed;
  }

  clear(): void {
    this.entries.clear();
  }

  /** Helper for inspecting one metric series directly. */
  series(computerId: string, metric: SparklineMetricKey): number[] {
    const entry = this.entries.get(computerId);
    if (!entry) return [];
    return readRing(entry[metric]);
  }
}

/**
 * Builds smooth SVG sparkline stroke and fill area paths using a monotone cubic
 * Hermite spline (Fritsch-Carlson) so flat 0% or 100% segments never overshoot.
 *
 * - Empty input returns empty paths anchored to the baseline.
 * - Single sample renders a calm horizontal line across the full width at the
 *   current level (cold start, never inventing synthetic jitter).
 * - Multiple samples render a smooth monotone curve clipped cleanly to [0, 100].
 */
export function buildSparklineGeometry(
  values: readonly number[],
  options?: {
    readonly width?: number;
    readonly height?: number;
    readonly topPad?: number;
    readonly bottomY?: number;
  },
): SparklineGeometry {
  const width = options?.width ?? SPARKLINE_VIEWBOX_WIDTH;
  const height = options?.height ?? SPARKLINE_VIEWBOX_HEIGHT;
  const topPad = options?.topPad ?? SPARKLINE_TOP_PAD;
  const bottomY = options?.bottomY ?? SPARKLINE_BOTTOM_Y;
  const usableHeight = Math.max(0, bottomY - topPad);

  const sanitized: number[] = [];
  for (const raw of values) {
    if (Number.isFinite(raw)) {
      sanitized.push(clamp(raw, 0, 100));
    }
  }

  const count = sanitized.length;
  if (count === 0) {
    return {
      line: "",
      area: "",
      tipY: bottomY,
      tipYPct: (bottomY / height) * 100,
      latestValue: null,
      pointCount: 0,
      isEmpty: true,
      isIdle: true,
      hasSignal: false,
    };
  }

  const toY = (pct: number): number => {
    if (pct <= 0) return bottomY;
    if (pct >= 100) return topPad;
    return bottomY - (pct / 100) * usableHeight;
  };
  const latestValue = sanitized[count - 1]!;
  const isIdle = latestValue <= SPARKLINE_IDLE_THRESHOLD;
  const hasSignal = sanitized.some((v) => v > SPARKLINE_IDLE_THRESHOLD);

  if (count === 1) {
    const y = toY(latestValue);
    const yFixed = y.toFixed(2);
    const wFixed = width.toFixed(2);
    const bottomFixed = bottomY.toFixed(2);
    const line = `M 0.00 ${yFixed} L ${wFixed} ${yFixed}`;
    const area = `${line} L ${wFixed} ${bottomFixed} L 0.00 ${bottomFixed} Z`;
    return {
      line,
      area,
      tipY: y,
      tipYPct: (y / height) * 100,
      latestValue,
      pointCount: 1,
      isEmpty: false,
      isIdle,
      hasSignal,
    };
  }

  const pts = sanitized.map((val, index) => ({
    x: (index / (count - 1)) * width,
    y: toY(val),
  }));

  const dx = new Array<number>(count - 1);
  const dy = new Array<number>(count - 1);
  const secant = new Array<number>(count - 1);
  for (let i = 0; i < count - 1; i += 1) {
    dx[i] = pts[i + 1]!.x - pts[i]!.x;
    dy[i] = pts[i + 1]!.y - pts[i]!.y;
    secant[i] = dy[i]! / dx[i]!;
  }

  const tangent = new Array<number>(count).fill(0);
  tangent[0] = secant[0]!;
  tangent[count - 1] = secant[count - 2]!;
  for (let i = 1; i < count - 1; i += 1) {
    const prev = secant[i - 1]!;
    const next = secant[i]!;
    tangent[i] = prev * next <= 0 ? 0 : (prev + next) * 0.5;
  }

  // Fritsch-Carlson monotonicity limiter prevents any cubic overshoot on plateaus.
  for (let i = 0; i < count - 1; i += 1) {
    const m = secant[i]!;
    if (Math.abs(m) < 1e-6) {
      tangent[i] = 0;
      tangent[i + 1] = 0;
    } else {
      const a = tangent[i]! / m;
      const b = tangent[i + 1]! / m;
      const sumSq = a * a + b * b;
      if (sumSq > 9) {
        const tau = 3 / Math.sqrt(sumSq);
        tangent[i] = tau * a * m;
        tangent[i + 1] = tau * b * m;
      }
    }
  }

  let line = `M ${pts[0]!.x.toFixed(2)} ${pts[0]!.y.toFixed(2)}`;
  for (let i = 0; i < count - 1; i += 1) {
    const p0 = pts[i]!;
    const p1 = pts[i + 1]!;
    const step = dx[i]! / 3;
    const cp1x = p0.x + step;
    const cp1y = clamp(p0.y + tangent[i]! * step, topPad, bottomY);
    const cp2x = p1.x - step;
    const cp2y = clamp(p1.y - tangent[i + 1]! * step, topPad, bottomY);
    line += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
  }

  const lastPt = pts[count - 1]!;
  const firstPt = pts[0]!;
  const area = `${line} L ${lastPt.x.toFixed(2)} ${bottomY.toFixed(2)} L ${firstPt.x.toFixed(2)} ${bottomY.toFixed(2)} Z`;

  return {
    line,
    area,
    tipY: lastPt.y,
    tipYPct: (lastPt.y / height) * 100,
    latestValue,
    pointCount: count,
    isEmpty: false,
    isIdle,
    hasSignal,
  };
}
