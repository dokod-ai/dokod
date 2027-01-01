import type { Thread } from "../../agent/contract";

export function parsePositiveTimestampMs(
  value: string | undefined,
): number | undefined {
  if (!value) return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

export function resolveMatchingPreviewRunStartMs(
  thread: Thread,
  progressRunId: string,
): number | undefined {
  const currentRun = thread.preview?.currentRun;
  if (progressRunId && currentRun?.runId && currentRun.runId !== progressRunId) return undefined;
  const input = currentRun?.input;
  if (currentRun?.runId && input?.runId && input.runId !== currentRun.runId) return undefined;
  return parsePositiveTimestampMs(input?.createdAt);
}

export function resolveProgressRunStartMs(
  thread: Thread,
  progressRunId: string,
): number | undefined {
  const progress = thread.progress;
  if (progressRunId && progress?.runId && progress.runId !== progressRunId) return undefined;
  return parsePositiveTimestampMs(progress?.runStartedAt);
}
