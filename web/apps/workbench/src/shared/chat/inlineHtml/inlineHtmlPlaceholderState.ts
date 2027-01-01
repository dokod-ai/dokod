export type ArtifactPublishStatus =
  | "published"
  | "pending"
  | "retrying"
  | "timed_out"
  | "failed"
  | "too_large"
  | "workspace_not_running"
  | "publish_timed_out"
  | "file_unavailable"
  | "unavailable";

export type PendingArtifactStatus = Exclude<ArtifactPublishStatus, "published">;

export type InlineHtmlPlaceholderStatus =
  | "publishing"
  | "loading"
  | Exclude<PendingArtifactStatus, "pending">;

export type ArtifactPlaceholderLabelKey =
  | "common.chat.markdown.artifactPublishing"
  | "common.chat.markdown.previewLoading"
  | "common.chat.markdown.artifactPublishTimedOut"
  | "common.chat.markdown.artifactPublishFailed"
  | "common.chat.markdown.workspaceFileRetrying"
  | "common.chat.markdown.workspaceFileTooLarge"
  | "common.chat.markdown.workspaceNotRunning"
  | "common.chat.markdown.workspaceFilePublishTimedOut"
  | "common.chat.markdown.workspaceFileChanged"
  | "common.chat.markdown.workspaceFileUnavailable";

export interface InlineHtmlPlaceholderPresentation {
  readonly status: InlineHtmlPlaceholderStatus;
  readonly labelKey: ArtifactPlaceholderLabelKey;
  readonly spinning: boolean;
  readonly showRetry: boolean;
}

/**
 * Resolves the pre-render placeholder status for an inline HTML mention:
 * only once a formal published artifact is bound does the UI display
 * "Loading preview…"; before that it explicitly communicates publishing
 * progress or terminal publish failure/timeout.
 */
export function resolveInlineHtmlMentionPlaceholderStatus({
  hasFile,
  publishStatus,
}: {
  readonly hasFile: boolean;
  readonly publishStatus?: ArtifactPublishStatus;
}): InlineHtmlPlaceholderStatus {
  if (hasFile) return "loading";
  return !publishStatus || publishStatus === "pending" || publishStatus === "published"
    ? "publishing"
    : publishStatus;
}

export function resolveInlineHtmlPlaceholderPresentation(
  status: InlineHtmlPlaceholderStatus,
): InlineHtmlPlaceholderPresentation {
  if (status === "loading") {
    return { status, labelKey: "common.chat.markdown.previewLoading", spinning: true, showRetry: false };
  }
  return { status, ...resolvePendingArtifactStatusPresentation(status === "publishing" ? "pending" : status) };
}

export interface PendingArtifactStatusPresentation {
  readonly labelKey: Exclude<
    ArtifactPlaceholderLabelKey,
    "common.chat.markdown.previewLoading"
  >;
  readonly spinning: boolean;
  readonly showRetry: boolean;
}

/** Maps a non-inline cited Workspace file's publish status to its label and spinner/retry behavior. */
export function resolvePendingArtifactStatusPresentation(
  status: PendingArtifactStatus,
): PendingArtifactStatusPresentation {
  const labels = {
    pending: "common.chat.markdown.artifactPublishing",
    retrying: "common.chat.markdown.workspaceFileRetrying",
    timed_out: "common.chat.markdown.artifactPublishTimedOut",
    failed: "common.chat.markdown.artifactPublishFailed",
    too_large: "common.chat.markdown.workspaceFileTooLarge",
    workspace_not_running: "common.chat.markdown.workspaceNotRunning",
    publish_timed_out: "common.chat.markdown.workspaceFilePublishTimedOut",
    file_unavailable: "common.chat.markdown.workspaceFileChanged",
    unavailable: "common.chat.markdown.workspaceFileUnavailable",
  } as const;
  return {
    labelKey: labels[status],
    spinning: status === "pending",
    // Only the status read can be repeated. Publication has already settled.
    showRetry: status === "timed_out" || status === "failed",
  };
}
