import type {
  InboxItem,
  InboxPullRequest,
  InboxPullRequestActivity,
  InboxPullRequestCheck,
  InboxPullRequestCommit,
  InboxPullRequestDetail,
  InboxPullRequestMergeMethod,
} from "@dokod/sdk";

export function pullRequestRefKey(repository: string, number: number): string {
  return `${repository.toLowerCase()}#${number}`;
}

export function pullRequestMergeMethods(pr: InboxPullRequest | undefined, detail?: InboxPullRequestDetail) {
  return pr?.state === "open" && !pr.draft && !pr.merged && detail?.viewerCanMerge && detail.headSha
    ? detail.allowedMergeMethods
    : [];
}

export function pullRequestMergeConflicting(detail: InboxPullRequestDetail): boolean {
  return detail.mergeable === "conflicting" || detail.mergeStateStatus === "dirty";
}

export type PullRequestPrimaryFocus =
  | "merge"
  | "auto_merge"
  | "resolve_conflict"
  | "troubleshoot_checks"
  | "merged"
  | "closed"
  | "handoff";

export interface PullRequestCheckCounts {
  readonly failed: number;
  readonly pending: number;
  readonly passed: number;
  readonly skipped: number;
  readonly total: number;
}

export type PullRequestMergeCaution =
  | "changes_requested"
  | "review_required"
  | "checks_pending"
  | null;

export interface PullRequestDiagnosticSummary {
  readonly focus: PullRequestPrimaryFocus;
  readonly conflicting: boolean;
  readonly hasFailedChecks: boolean;
  readonly hasPendingChecks: boolean;
  readonly mergeCaution: PullRequestMergeCaution;
  readonly failedChecks: readonly InboxPullRequestCheck[];
  readonly counts: PullRequestCheckCounts;
  readonly mergeMethods: readonly InboxPullRequestMergeMethod[];
  readonly autoMergeAllowed: boolean;
  readonly autoMergeActive: boolean;
  readonly autoMergeMethod: InboxPullRequestMergeMethod | null;
  readonly canAutoMerge: boolean;
  readonly mergeBlockedByChecks: boolean;
}

const checkStatusRank: Record<InboxPullRequestCheck["status"], number> = {
  failed: 0,
  pending: 1,
  passed: 2,
  skipped: 3,
};

export function sortPullRequestChecks(checks: readonly InboxPullRequestCheck[]): InboxPullRequestCheck[] {
  return checks
    .map((check, index) => ({ check, index }))
    .sort((a, b) => (checkStatusRank[a.check.status] - checkStatusRank[b.check.status]) || (a.index - b.index))
    .map(({ check }) => check);
}

export type PullRequestTimelineEntry =
  | { readonly kind: "activity"; readonly occurredAt: string; readonly entry: InboxPullRequestActivity }
  | { readonly kind: "commit"; readonly occurredAt: string; readonly commit: InboxPullRequestCommit };

export function buildPullRequestActivityTimeline(
  activity: readonly InboxPullRequestActivity[],
  commits: readonly InboxPullRequestCommit[],
): PullRequestTimelineEntry[] {
  const items: Array<{ readonly item: PullRequestTimelineEntry; readonly ts: number; readonly order: number }> = [];
  let order = 0;
  for (const commit of commits) {
    items.push({
      item: { kind: "commit", occurredAt: commit.committedAt, commit },
      ts: Date.parse(commit.committedAt),
      order: order++,
    });
  }
  for (const entry of activity) {
    items.push({
      item: { kind: "activity", occurredAt: entry.occurredAt, entry },
      ts: Date.parse(entry.occurredAt),
      order: order++,
    });
  }
  items.sort((a, b) => {
    const aValid = Number.isFinite(a.ts);
    const bValid = Number.isFinite(b.ts);
    if (aValid && bValid && a.ts !== b.ts) return a.ts - b.ts;
    if (aValid !== bValid) return aValid ? -1 : 1;
    return a.order - b.order;
  });
  return items.map(entry => entry.item);
}

export function countPullRequestChecks(checks: readonly InboxPullRequestCheck[]): PullRequestCheckCounts {
  let failed = 0;
  let pending = 0;
  let passed = 0;
  let skipped = 0;
  for (const check of checks) {
    switch (check.status) {
      case "failed":
        failed += 1;
        break;
      case "pending":
        pending += 1;
        break;
      case "passed":
        passed += 1;
        break;
      case "skipped":
        skipped += 1;
        break;
    }
  }
  return { failed, pending, passed, skipped, total: checks.length };
}

export function summarizePullRequestState(
  pr: InboxPullRequest | undefined,
  detail: InboxPullRequestDetail | undefined,
): PullRequestDiagnosticSummary {
  const effectivePr = detail?.pullRequest ?? pr;
  const isMerged = Boolean(effectivePr?.merged);
  const isClosed = !isMerged && effectivePr?.state === "closed";
  const conflicting = Boolean(!isMerged && !isClosed && detail && pullRequestMergeConflicting(detail));
  const mergeMethods = pullRequestMergeMethods(effectivePr, detail);

  const checks: readonly InboxPullRequestCheck[] = detail
    ? detail.checks
    : (effectivePr?.failedChecks ?? []).map(name => ({ name, status: "failed" as const }));
  const counts = countPullRequestChecks(checks);
  const failedChecks = checks.filter(check => check.status === "failed");
  const hasFailedChecks = !isMerged && !isClosed && (counts.failed > 0 || effectivePr?.checks === "failed");
  const hasPendingChecks = !isMerged && !isClosed && (counts.pending > 0 || effectivePr?.checks === "pending");
  const reviewDecision = detail?.reviewDecision || effectivePr?.review || "";
  const hasChangesRequested = !isMerged && !isClosed && reviewDecision === "changes_requested";
  const hasReviewRequired = !isMerged && !isClosed && reviewDecision === "review_required";
  const mergeCaution: PullRequestMergeCaution = hasChangesRequested
    ? "changes_requested"
    : hasReviewRequired
      ? "review_required"
      : hasPendingChecks
        ? "checks_pending"
        : null;
  const autoMergeAllowed = Boolean(detail?.autoMergeAllowed);
  const autoMergeActive = Boolean(!isMerged && !isClosed && detail?.autoMergeRequest);
  const autoMergeMethod = autoMergeActive ? (detail?.autoMergeRequest?.mergeMethod ?? null) : null;
  const mergeState = detail?.mergeStateStatus ?? "";
  const mergeBlocked = mergeState === "blocked";
  // GitHub only allows enabling auto-merge when a required rule still blocks
  // immediate merge (blocked). In clean/unstable/has_hooks states all required
  // rules are already satisfied and GitHub rejects auto-merge; in behind state
  // GitHub auto-merge will not update the branch automatically.
  const mergeWaitable =
    mergeBlocked ||
    ((mergeState === "" || mergeState === "unknown") && (hasPendingChecks || hasReviewRequired));
  const canAutoMerge = Boolean(
    !isMerged &&
    !isClosed &&
    !conflicting &&
    !hasFailedChecks &&
    !hasChangesRequested &&
    !autoMergeActive &&
    autoMergeAllowed &&
    mergeMethods.length > 0 &&
    mergeWaitable,
  );
  const mergeBlockedByChecks = Boolean(
    !isMerged &&
    !isClosed &&
    !conflicting &&
    !hasFailedChecks &&
    !autoMergeActive &&
    !autoMergeAllowed &&
    hasPendingChecks &&
    mergeBlocked,
  );

  let focus: PullRequestPrimaryFocus = "handoff";
  if (isMerged) {
    focus = "merged";
  } else if (isClosed) {
    focus = "closed";
  } else if (conflicting) {
    focus = "resolve_conflict";
  } else if (hasFailedChecks) {
    focus = "troubleshoot_checks";
  } else if (canAutoMerge) {
    focus = "auto_merge";
  } else if (mergeMethods.length > 0 && mergeCaution === null && !autoMergeActive) {
    focus = "merge";
  }

  return {
    focus,
    conflicting,
    hasFailedChecks,
    hasPendingChecks,
    mergeCaution,
    failedChecks,
    counts,
    mergeMethods,
    autoMergeAllowed,
    autoMergeActive,
    autoMergeMethod,
    canAutoMerge,
    mergeBlockedByChecks,
  };
}

export type InboxOriginGroup = "feishu" | "slack" | "github" | "mail" | "calendar";

export function inboxOriginGroup(item: InboxItem): InboxOriginGroup | undefined {
  const f = item.facts;

  switch (item.originRef) {
    case "feishu-chat":
    case "lark-chat":
      return "feishu";
    case "slack-channel":
      return "slack";
    case "github-pr":
      return "github";
    case "gmail":
    case "outlook-mail":
      return "mail";
    case "google-calendar":
    case "outlook-calendar":
      return "calendar";
  }

  if (f.pullRequest) return "github";
  if (f.mail) return "mail";
  if (f.calendarInvitation || f.calendarConflict) return "calendar";
  return undefined;
}

/** Whether an Inbox item should trigger a new-arrival prompt. */
export function isActionableSignalItem(item: InboxItem): boolean {
  if (item.folded) return false;
  if (item.originKind !== "connector") return true;
  return item.level !== "later" && item.level !== "ignore" &&
    item.facts.mail?.read !== "read" && item.facts.chatMessage?.read !== "read";
}

/**
 * Returns the ordered items navigable from the detail drawer, matching the
 * visible section (body, collapsed later group, or archived list) in the rail.
 */
export function navigableInboxItems(items: readonly InboxItem[], activeId: string | null): readonly InboxItem[] {
  const folded = items.find(item => item.id === activeId)?.folded ?? false;
  return items.filter(item => item.folded === folded);
}
