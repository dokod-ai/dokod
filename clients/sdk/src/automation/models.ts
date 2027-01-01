/** HTTP DTOs. Revisions and attachment sizes use protobuf decimal strings. */
export type AutomationIntervalUnit = "minutes" | "hours" | "days";

export interface AutomationCronTrigger {
  id?: string;
  type: "cron";
  cron: string;
  timezone: string;
}

export interface AutomationIntervalTrigger {
  id?: string;
  type: "interval";
  every: number;
  unit: AutomationIntervalUnit;
  /** Server-owned anchor returned on reads. */
  startAt?: string;
}

export interface AutomationOnceTrigger {
  id?: string;
  type: "once";
  at: string;
}

export type AutomationGitHubEvent =
  | "pr_draft_opened"
  | "pr_ready"
  | "pr_updated"
  | "pr_merged"
  | "branch_pushed"
  | "issue_opened"
  | "pr_comment_created"
  | "issue_comment_created"
  | "pr_review_comment_created"
  | "pr_labeled"
  | "pr_unlabeled"
  | "issue_labeled"
  | "issue_unlabeled"
  | "pr_review_submitted"
  | "pr_thread_resolved"
  | "pr_thread_unresolved"
  | "workflow_completed"
  | "pr_ci_completed"
  | "branch_ci_completed";

export interface AutomationGitHubFilters {
  users?: string[];
  branches?: string[];
  labels?: string[];
  contains?: string;
  regex?: string;
  reviewStates?: string[];
  workflows?: string[];
  outcomes?: string[];
  excludeDrafts?: boolean;
  ignoreBaseFailures?: boolean;
}

export interface AutomationGitHubTrigger extends AutomationGitHubFilters {
  id?: string;
  type: "github";
  event: AutomationGitHubEvent;
  repositoryConnectionId: string;
  repository?: string;
}

export type AutomationTimeTrigger =
  | AutomationCronTrigger
  | AutomationIntervalTrigger
  | AutomationOnceTrigger;

export type AutomationTrigger = AutomationTimeTrigger | AutomationGitHubTrigger;

export interface AutomationEventType {
  event: AutomationGitHubEvent;
  fields: (keyof AutomationGitHubFilters)[];
}

export interface AutomationAttachment {
  resourceId: string;
  name?: string;
  kind?: "image" | "file";
  mimeType?: string;
  sizeBytes?: string;
  width?: number;
  height?: number;
}

export interface AutomationWrite {
  executionMode?: "main" | "project";
  title: string;
  prompt: string;
  attachments?: Pick<AutomationAttachment, "resourceId" | "name">[];
  triggers: AutomationTrigger[];
  publishToInbox?: boolean;
}

export interface Automation extends AutomationWrite {
  executionMode: "main" | "project";
  attachments: AutomationAttachment[];
  publishToInbox: boolean;
  id: string;
  revision: string;
  state: "enabled" | "paused" | "deleted";
  pauseReason: string;
  syncState: "pending" | "synced" | "failed";
  syncErrorCode: string;
  nextRuns: string[];
  nextRunsError: string;
  createdAt: string;
  updatedAt: string;
}
export interface AutomationPage {
  automations: Automation[];
  nextPageToken: string;
}
export interface AutomationRunScheduleOrigin {
  scheduledAt?: string;
  matchedTriggerIds?: string[];
}
export interface AutomationRunGitHubOrigin {
  deliveryId?: string;
  repository?: string;
  repositoryConnectionId?: string;
  repositoryRevision?: string;
  repositoryPrivate?: boolean;
  commitSha?: string;
  url?: string;
  matchedTriggerIds?: string[];
}
export interface AutomationRunOrigin {
  kind: "manual" | "schedule" | "github" | "";
  schedule?: AutomationRunScheduleOrigin;
  github?: AutomationRunGitHubOrigin;
}
export interface AutomationRun {
  id: string;
  automationId: string;
  state:
    | "pending"
    | "starting"
    | "running"
    | "succeeded"
    | "failed"
    | "cancelled"
    | "expired"
    | "skipped";
  reason: string;
  routerConversationId: string;
  threadRunId?: string;
  computerId: string;
  waitReason: string;
  resultPreview: string;
  origin: AutomationRunOrigin;
  createdAt: string;
  submittedAt: string;
}
export interface AutomationRunPage {
  runs: AutomationRun[];
  nextPageToken: string;
}
export interface AutomationSchedulePreview {
  nextRuns: string[];
  nextRunsError: string;
}
