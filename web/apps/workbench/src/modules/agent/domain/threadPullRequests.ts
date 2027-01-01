import type { TaskPullRequest, TaskPullRequestState } from "@dokod/sdk";
import type { Thread } from "./models";

export interface ObservedPullRequest {
  readonly repository: string;
  readonly number: number;
  readonly state: "open" | "closed";
  readonly merged?: boolean;
  readonly draft?: boolean;
  readonly title?: string;
  readonly url?: string;
  readonly additions?: number;
  readonly deletions?: number;
}

function observedTaskPullRequestState(observed: ObservedPullRequest): TaskPullRequestState {
  if (observed.merged) return "TASK_PULL_REQUEST_STATE_MERGED";
  if (observed.state === "closed") return "TASK_PULL_REQUEST_STATE_CLOSED";
  return "TASK_PULL_REQUEST_STATE_OPEN";
}

/**
 * Applies an observed GitHub pull request snapshot to any matching link in the list.
 * Returns the updated list when at least one link changed, or null when unchanged.
 */
export function applyObservedPullRequestToList(
  pullRequests: readonly TaskPullRequest[] | undefined,
  observed: ObservedPullRequest,
): TaskPullRequest[] | null {
  if (!pullRequests?.length) return null;
  const targetRepo = observed.repository.trim().toLowerCase();
  if (!targetRepo || !Number.isInteger(observed.number) || observed.number <= 0) return null;
  const nextState = observedTaskPullRequestState(observed);
  const nextDraft = Boolean(observed.draft) && nextState === "TASK_PULL_REQUEST_STATE_OPEN";
  const nextTitle = observed.title?.trim();
  const nextUrl = observed.url?.trim();
  const hasObservedDiff =
    typeof observed.additions === "number" &&
    typeof observed.deletions === "number" &&
    Number.isFinite(observed.additions) &&
    Number.isFinite(observed.deletions);
  const nextAdditions = hasObservedDiff ? Math.max(0, Math.trunc(observed.additions!)) : undefined;
  const nextDeletions = hasObservedDiff ? Math.max(0, Math.trunc(observed.deletions!)) : undefined;
  let changed = false;
  const nextList = pullRequests.map((pr) => {
    if (pr.number !== observed.number || pr.repository.trim().toLowerCase() !== targetRepo) {
      return pr;
    }
    if (pr.state === "TASK_PULL_REQUEST_STATE_MERGED" && nextState !== "TASK_PULL_REQUEST_STATE_MERGED") {
      return pr;
    }
    const resolvedTitle = nextTitle || pr.title;
    const resolvedUrl = nextUrl || pr.url;
    const resolvedAdditions = nextAdditions ?? pr.additions;
    const resolvedDeletions = nextDeletions ?? pr.deletions;
    if (
      pr.state === nextState &&
      Boolean(pr.draft) === nextDraft &&
      pr.title === resolvedTitle &&
      pr.url === resolvedUrl &&
      (pr.additions ?? 0) === (resolvedAdditions ?? 0) &&
      (pr.deletions ?? 0) === (resolvedDeletions ?? 0)
    ) {
      return pr;
    }
    changed = true;
    return {
      ...pr,
      state: nextState,
      draft: nextDraft,
      title: resolvedTitle,
      url: resolvedUrl,
      ...(resolvedAdditions !== undefined ? { additions: resolvedAdditions } : {}),
      ...(resolvedDeletions !== undefined ? { deletions: resolvedDeletions } : {}),
    };
  });
  return changed ? nextList : null;
}

/** Returns a Thread with any matching linked pull request updated in place, or the same reference when unchanged. */
export function applyObservedPullRequest(thread: Thread, observed: ObservedPullRequest): Thread {
  const updated = applyObservedPullRequestToList(thread.pullRequests, observed);
  return updated ? { ...thread, pullRequests: updated } : thread;
}

/**
 * Prevents a stale read from regressing a pull request that is already known
 * to be merged back to open or closed, while preserving link additions/removals
 * and newer metadata from the incoming list.
 */
export function preserveMergedPullRequests(
  incoming: Thread["pullRequests"],
  known: Thread["pullRequests"],
): Thread["pullRequests"] {
  if (!incoming?.length || !known?.length) return incoming;
  let mergedByKey: Map<string, TaskPullRequest> | undefined;
  for (const pr of known) {
    if (pr.state !== "TASK_PULL_REQUEST_STATE_MERGED") continue;
    mergedByKey ??= new Map();
    mergedByKey.set(`${pr.repository.trim().toLowerCase()}#${pr.number}`, pr);
  }
  if (!mergedByKey) return incoming;
  let changed = false;
  const next = incoming.map((pr) => {
    const merged = mergedByKey!.get(`${pr.repository.trim().toLowerCase()}#${pr.number}`);
    if (!merged) return pr;
    const hasIncomingDiff = (pr.additions ?? 0) > 0 || (pr.deletions ?? 0) > 0;
    const hasMergedDiff = (merged.additions ?? 0) > 0 || (merged.deletions ?? 0) > 0;
    if (pr.state === "TASK_PULL_REQUEST_STATE_MERGED") {
      if (hasIncomingDiff || !hasMergedDiff) return pr;
      changed = true;
      return {
        ...pr,
        additions: merged.additions,
        deletions: merged.deletions,
      };
    }
    changed = true;
    return {
      ...pr,
      state: "TASK_PULL_REQUEST_STATE_MERGED" as const,
      draft: false,
      title: pr.title || merged.title,
      url: pr.url || merged.url,
      ...(!hasIncomingDiff && hasMergedDiff
        ? { additions: merged.additions, deletions: merged.deletions }
        : {}),
    };
  });
  return changed ? next : incoming;
}

/** The Thread with the linked pull requests of a fresh read; no links removes the field. */
export function withPullRequests(thread: Thread, pullRequests: Thread["pullRequests"]): Thread {
  if (pullRequests?.length) return { ...thread, pullRequests };
  if (!thread.pullRequests) return thread;
  const { pullRequests: _removed, ...rest } = thread;
  return rest;
}
