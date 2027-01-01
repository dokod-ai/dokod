import type { TaskPullRequest } from "@dokod/sdk";
import type { TaskOriginalPromptQuery } from "../../../shared/chat/taskPromptHistory";
import type { HomeTaskDeliverable, HomeTaskPeekData, HomeTaskPrimaryArtifact } from "./homeTaskPeek";

function isSamePromptQuery(
  a: TaskOriginalPromptQuery | undefined,
  b: TaskOriginalPromptQuery | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.threadId === b.threadId &&
    a.runId === b.runId &&
    a.resultRunId === b.resultRunId &&
    a.inputId === b.inputId &&
    a.firstInputId === b.firstInputId &&
    a.firstRunId === b.firstRunId &&
    a.handoffKey === b.handoffKey &&
    a.runCount === b.runCount &&
    a.directActivityAt === b.directActivityAt
  );
}

function isSameDeliverable(a: HomeTaskDeliverable, b: HomeTaskDeliverable): boolean {
  if (a === b) return true;
  if (a.key !== b.key || a.kind !== b.kind || a.label !== b.label) return false;
  switch (a.kind) {
    case "image":
      return (
        b.kind === "image" &&
        a.attachmentId === b.attachmentId &&
        a.mimeType === b.mimeType
      );
    case "video":
      return (
        b.kind === "video" &&
        a.attachmentId === b.attachmentId &&
        a.mimeType === b.mimeType
      );
    case "web-preview":
      return (
        b.kind === "web-preview" &&
        a.url === b.url &&
        a.subtitle === b.subtitle &&
        a.screenshotId === b.screenshotId
      );
    case "external-link":
      return b.kind === "external-link" && a.url === b.url && a.subtitle === b.subtitle;
    case "inbox-asset":
      return (
        b.kind === "inbox-asset" &&
        a.itemId === b.itemId &&
        a.asset.id === b.asset.id &&
        a.asset.resourceId === b.asset.resourceId &&
        a.asset.sizeBytes === b.asset.sizeBytes &&
        a.mimeType === b.mimeType
      );
    case "drive-item":
      return b.kind === "drive-item" && a.itemId === b.itemId && a.mimeType === b.mimeType;
    case "attachment":
      return (
        b.kind === "attachment" &&
        a.attachmentId === b.attachmentId &&
        a.mimeType === b.mimeType &&
        a.screenshotId === b.screenshotId
      );
  }
}

function isSameDeliverableList(
  a: readonly HomeTaskDeliverable[],
  b: readonly HomeTaskDeliverable[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!isSameDeliverable(a[i]!, b[i]!)) return false;
  }
  return true;
}

function isSamePrimaryArtifact(
  a: HomeTaskPrimaryArtifact | null,
  b: HomeTaskPrimaryArtifact | null,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind || a.label !== b.label) return false;
  switch (a.kind) {
    case "web-preview":
    case "external-link":
      return b.kind === a.kind && a.url === b.url && a.subtitle === b.subtitle;
    case "drive-item":
      return b.kind === "drive-item" && a.itemId === b.itemId && a.mimeType === b.mimeType;
    case "attachment":
      return b.kind === "attachment" && a.attachmentId === b.attachmentId && a.mimeType === b.mimeType;
    case "git-diff":
      return (
        b.kind === "git-diff" &&
        a.baseRef === b.baseRef &&
        a.repoRoot === b.repoRoot &&
        a.additions === b.additions &&
        a.deletions === b.deletions &&
        a.files === b.files
      );
  }
}

function isSamePullRequestList(
  a: readonly TaskPullRequest[],
  b: readonly TaskPullRequest[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.repository !== right.repository ||
      left.number !== right.number ||
      left.state !== right.state ||
      Boolean(left.draft) !== Boolean(right.draft) ||
      (left.additions ?? 0) !== (right.additions ?? 0) ||
      (left.deletions ?? 0) !== (right.deletions ?? 0) ||
      left.title !== right.title ||
      left.url !== right.url
    ) {
      return false;
    }
  }
  return true;
}

export function isSamePeekData(a: HomeTaskPeekData, b: HomeTaskPeekData): boolean {
  if (a === b) return true;
  if (
    a.initialTitle !== b.initialTitle ||
    a.failureClass !== b.failureClass ||
    a.summary !== b.summary ||
    a.lastResultSummary !== b.lastResultSummary ||
    a.runningRunId !== b.runningRunId ||
    a.originalPrompt !== b.originalPrompt ||
    !isSamePromptQuery(a.promptQuery, b.promptQuery)
  ) {
    return false;
  }
  if (
    a.stepsProgress?.completed !== b.stepsProgress?.completed ||
    a.stepsProgress?.total !== b.stepsProgress?.total
  ) {
    return false;
  }
  if (
    a.diff?.additions !== b.diff?.additions ||
    a.diff?.deletions !== b.diff?.deletions ||
    a.diff?.files !== b.diff?.files ||
    a.diff?.branch !== b.diff?.branch ||
    a.diff?.baseRef !== b.diff?.baseRef ||
    a.diff?.repoRoot !== b.diff?.repoRoot ||
    a.diff?.branchFiles !== b.diff?.branchFiles ||
    a.diff?.workingTreeFiles !== b.diff?.workingTreeFiles
  ) {
    return false;
  }
  return (
    isSameDeliverableList(a.deliverables, b.deliverables) &&
    isSamePrimaryArtifact(a.primaryArtifact, b.primaryArtifact) &&
    isSamePullRequestList(a.pullRequests, b.pullRequests)
  );
}
