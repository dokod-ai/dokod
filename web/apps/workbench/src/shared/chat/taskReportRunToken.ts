/**
 * Encodes a confirmed `(threadId, runId)` task completion report pair into a
 * whitespace-free token suitable for space-separated `data-task-report-runs`
 * DOM attributes and `[data-task-report-runs~="..."]` CSS selectors.
 */
export function encodeTaskReportRunToken(threadId: string, runId: string): string {
  const normalizedThreadId = threadId.trim();
  const normalizedRunId = runId.trim();
  if (!normalizedThreadId || !normalizedRunId) return "";
  return `${encodeURIComponent(normalizedThreadId)}:${encodeURIComponent(normalizedRunId)}`;
}

export interface TaskReportRunLinkLike {
  readonly threadId: string;
  readonly dispatched?: boolean;
  readonly reportTaskRunId?: string;
}

/**
 * Formats space-separated `(threadId, reportTaskRunId)` tokens for a rendered
 * task completion report footer. Tasks without a confirmed `reportTaskRunId`
 * (or superseded / deleted / dispatched tasks) are conservatively omitted so
 * conversation dwell never clears a newer or unconfirmed run's unread dot.
 */
export function formatTaskReportRunsAttribute(
  links: readonly TaskReportRunLinkLike[],
  excludedThreadIds?: ReadonlySet<string>,
): string | undefined {
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const link of links) {
    if (!link.threadId || link.dispatched || !link.reportTaskRunId) continue;
    if (excludedThreadIds?.has(link.threadId)) continue;
    const token = encodeTaskReportRunToken(link.threadId, link.reportTaskRunId);
    if (!token || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }
  return tokens.length > 0 ? tokens.join(" ") : undefined;
}
