import type { Thread } from "./models";

function timestampMs(value: string | undefined): number | undefined {
  const ms = Date.parse(value ?? "");
  return Number.isFinite(ms) ? ms : undefined;
}

/**
 * When the work a task shows began, as the Server recorded it. A Thread no Run
 * has opened in yet counts from its creation.
 */
export function threadWorkStartMs(thread: Pick<Thread, "createdAt" | "progress">): number | undefined {
  const { progress } = thread;
  if (!progress) return undefined;
  return timestampMs(progress.runId ? progress.workStartedAt : thread.createdAt);
}

/** How long the work a task shows took; undefined until its latest Run has settled. */
export function threadWorkDurationMs(thread: Pick<Thread, "progress">): number | undefined {
  const startMs = timestampMs(thread.progress?.workStartedAt);
  const settledMs = timestampMs(thread.progress?.runSettledAt);
  if (startMs === undefined || settledMs === undefined) return undefined;
  return Math.max(0, settledMs - startMs);
}
