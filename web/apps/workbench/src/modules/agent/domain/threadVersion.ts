import type { Thread, WorkspaceGitSummary } from "./models";
import { withPullRequests } from "./threadPullRequests";

const POS_UINT64 = /^[1-9]\d{0,19}$/;
const MAX_U64 = (1n << 64n) - 1n;

function compareCanonical(left: string, right: string): -1 | 0 | 1 {
  if (left.length !== right.length) return left.length < right.length ? -1 : 1;
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Returns the canonical positive decimal uint64 Thread change cursor version,
 * or `null` when absent, `"0"`, or malformed (e.g. unversioned test fixtures
 * or pre-versioned cache entries).
 */
export function normalizeThreadVersion(value?: string): string | null {
  if (typeof value !== "string" || !POS_UINT64.test(value)) return null;
  return BigInt(value) <= MAX_U64 ? value : null;
}

/**
 * Compares two Thread change cursor versions (`Thread.version` / `ThreadSummary.version`).
 */
export function compareThreadVersion(
  incoming?: string,
  current?: string,
): -1 | 0 | 1 | null {
  const left = normalizeThreadVersion(incoming);
  const right = normalizeThreadVersion(current);
  return left === null || right === null ? null : compareCanonical(left, right);
}

/**
 * Returns the strictly newer positive decimal uint64 version among two candidates,
 * or whichever side carries a valid positive version, or `undefined` if neither does.
 */
export function newestThreadVersion(
  incoming?: string,
  current?: string,
): string | undefined {
  const left = normalizeThreadVersion(incoming);
  const right = normalizeThreadVersion(current);
  if (left === null) return right ?? undefined;
  if (right === null) return left;
  return compareCanonical(left, right) >= 0 ? left : right;
}

export function preferNewerGitSummary(
  primary: Thread["gitSummary"],
  secondary: Thread["gitSummary"],
  fallbackToSecondary = false,
): Thread["gitSummary"] {
  if (!primary) return fallbackToSecondary ? secondary : primary;
  if (!secondary) return primary;
  const primaryAt = Date.parse(primary.observedAt ?? "");
  const secondaryAt = Date.parse(secondary.observedAt ?? "");
  if (Number.isFinite(secondaryAt) && (!Number.isFinite(primaryAt) || secondaryAt > primaryAt)) {
    return secondary;
  }
  return primary;
}

export function mergeThreadPreview(
  target: Thread,
  candidate: Thread["preview"],
  preferCandidate = false,
): Thread["preview"] {
  const targetRunId = target.progress?.runId ?? "";
  const chosen =
    !candidate ||
    (!preferCandidate && target.preview) ||
    (target.preview &&
      targetRunId &&
      candidate.currentRun?.runId &&
      candidate.currentRun.runId !== targetRunId)
      ? target.preview
      : candidate;
  return chosen && targetRunId && chosen.currentRun && chosen.currentRun.runId !== targetRunId
    ? {
        userRunCount: chosen.userRunCount,
        firstRunInput: chosen.firstRunInput,
        ...(chosen.files ? { files: chosen.files } : {}),
        ...(chosen.webPreviews ? { webPreviews: chosen.webPreviews } : {}),
      }
    : chosen;
}

export function mergeThreadProgress(
  preferred: Thread["progress"],
  fallback: Thread["progress"],
): Thread["progress"] {
  if (!preferred) return fallback;
  if (!fallback || !preferred.runId || preferred.runId !== fallback.runId) {
    return preferred;
  }
  const runStartedAt = preferred.runStartedAt || fallback.runStartedAt;
  const workStartedAt = preferred.workStartedAt || fallback.workStartedAt;
  const runSettledAt = preferred.runSettledAt || fallback.runSettledAt;
  const todoProgress = preferred.todoProgress ?? fallback.todoProgress;
  const waitingSummary =
    preferred.state === "waiting"
      ? preferred.waitingSummary || (fallback.state === "waiting" ? fallback.waitingSummary : undefined)
      : undefined;
  if (
    runStartedAt === preferred.runStartedAt &&
    workStartedAt === preferred.workStartedAt &&
    runSettledAt === preferred.runSettledAt &&
    todoProgress === preferred.todoProgress &&
    waitingSummary === preferred.waitingSummary
  ) {
    return preferred;
  }
  const next: NonNullable<Thread["progress"]> = {
    ...preferred,
    ...(runStartedAt ? { runStartedAt } : {}),
    ...(workStartedAt ? { workStartedAt } : {}),
    ...(runSettledAt ? { runSettledAt } : {}),
    ...(todoProgress ? { todoProgress } : {}),
  };
  if (waitingSummary) {
    next.waitingSummary = waitingSummary;
  } else {
    delete next.waitingSummary;
  }
  return next;
}

function sameValue(left: unknown, right: unknown): boolean {
  // Pushes omit an empty field that reads spell out, so both say the same.
  if (left === right || (!left && !right)) return true;
  if (typeof left !== "object" || typeof right !== "object" || !left || !right) return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => sameValue(a[key], b[key]));
}

export function sameThreadContent(left: Thread, right: Thread): boolean {
  return sameValue({ ...left, version: "" }, { ...right, version: "" });
}

export function withMergedVersion(thread: Thread, otherVersion?: string): Thread {
  const version = newestThreadVersion(thread.version, otherVersion);
  return version && version !== thread.version ? { ...thread, version } : thread;
}

export function withMergedThreadFields(
  base: Thread,
  fields: {
    readonly version?: string;
    readonly gitSummary?: Thread["gitSummary"];
    readonly preview?: Thread["preview"];
    readonly pullRequests?: Thread["pullRequests"];
  },
): Thread {
  let next =
    fields.pullRequests !== undefined && fields.pullRequests !== base.pullRequests
      ? withPullRequests(base, fields.pullRequests)
      : base;
  let copied = next !== base;
  for (const key of ["version", "gitSummary", "preview"] as const) {
    const value = fields[key];
    if (value !== undefined && value !== next[key]) {
      if (!copied) {
        next = { ...next };
        copied = true;
      }
      next[key] = value as never;
    }
  }
  return next;
}

export type GitSummaryOverride = {
  readonly summary?: WorkspaceGitSummary;
  readonly revision: number;
};

export function canonicalGitSummaryDir(dir: string | undefined): string {
  const trimmed = (dir ?? "").replace(/^\/+|\/+$/g, "");
  return trimmed === "" || trimmed === "." ? "." : trimmed.replace(/^\.\//, "");
}

export function gitSummaryKey(computerId: string, dir: string | undefined): string {
  return `${computerId}\0${canonicalGitSummaryDir(dir)}`;
}

export function gitOverrideFor(
  overrides: ReadonlyMap<string, GitSummaryOverride>,
  thread: Thread,
): GitSummaryOverride | undefined {
  return thread.origin !== "router" && thread.workspaceComputerId
    ? overrides.get(gitSummaryKey(thread.workspaceComputerId, thread.cwd))
    : undefined;
}

export function applyGitSummaryValue(
  thread: Thread,
  summary: WorkspaceGitSummary | undefined,
): Thread {
  if (summary) return { ...thread, gitSummary: summary };
  if (!thread.gitSummary) return thread;
  const { gitSummary: _removed, ...rest } = thread;
  return rest;
}

export function applyGitSummaryOverride(
  overrides: ReadonlyMap<string, GitSummaryOverride>,
  thread: Thread,
  minRevision: number,
): Thread {
  const override = gitOverrideFor(overrides, thread);
  return override && override.revision > minRevision
    ? applyGitSummaryValue(thread, override.summary)
    : thread;
}

export function applyGitSummaryChange(
  thread: Thread,
  computerId: string,
  targetDir: string,
  summary: WorkspaceGitSummary | undefined,
): Thread {
  return thread.origin !== "router" &&
    thread.workspaceComputerId === computerId &&
    canonicalGitSummaryDir(thread.cwd) === targetDir
    ? applyGitSummaryValue(thread, summary)
    : thread;
}

