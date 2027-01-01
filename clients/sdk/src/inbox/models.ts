import type { Schemas } from "../transport/http.generated.js";
import type { ImagePreview } from "../resources/image-preview.js";

export type InboxSection = "primary" | "signals";
export type InboxOriginKind = "user" | "guest" | "connector" | "agent" | "automation";
export type InboxBadgeTone = "merged" | "success" | "info" | "warning" | "danger" | "muted";
export type InboxRefreshMode = "manual" | "auto";
export type InboxPriority = "normal" | "attention" | "urgent";
export type InboxItemState = "active" | "archived";
export type InboxAssetType = "resource" | "drive_item" | "external_link" | "entity";
export type InboxEntityKind = "thread" | "automation" | "workspace";

export interface InboxAsset {
  readonly id: string;
  readonly type: InboxAssetType;
  readonly name?: string;
  readonly resourceId?: string;
  readonly mimeType?: string;
  readonly sizeBytes?: string;
  readonly driveItemId?: string;
  readonly driveItemKind?: string;
  readonly url?: string;
  readonly label?: string;
  readonly excerpt?: string;
  readonly entityKind?: InboxEntityKind | string;
  readonly entityId?: string;
}

export interface InboxAssetInput {
  readonly type: InboxAssetType;
  readonly name?: string;
  readonly resourceId?: string;
  readonly driveItemId?: string;
  readonly url?: string;
  readonly label?: string;
  readonly excerpt?: string;
  readonly entityKind?: InboxEntityKind;
  readonly entityId?: string;
}

export interface InboxItem {
  readonly section: InboxSection;
  readonly id: string;
  readonly originKind: InboxOriginKind;
  readonly originRef: string;
  readonly originKey?: string;
  readonly originThreadId?: string;
  readonly originRunId?: string;
  /** What the item records; exactly one field is set. Presentation is derived from it. */
  readonly facts: InboxFacts;
  readonly pinned: boolean;
  readonly unread: boolean;
  readonly state: InboxItemState;
  /** When the item occurred or was observed, used for list ordering. */
  readonly occurredAt: string;
  /** The item's deadline when present, otherwise occurredAt. */
  readonly displayAt: string;
  readonly expiresAt?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly level: InboxLevel;
  readonly folded: boolean;
  readonly group?: InboxGroup;
}

export interface InboxGroup {
  readonly groupKey: string;
  readonly memberCount: number;
  readonly memberOrigins: readonly InboxConnectorKind[];
  readonly newestMemberAt: string;
  readonly members?: readonly InboxItem[];
}

export type InboxLevel = "later" | "actionable" | "work_impact" | "urgent" | "ignore";
export type InboxReadState = "read" | "unread" | "";

export type InboxQuoteScope = "message" | "excerpt";

export interface InboxQuoteAttachment {
  readonly id: string;
  readonly name?: string;
  readonly mimeType?: string;
}

export interface InboxOwnerNoteQuote {
  readonly messageId: string;
  readonly role: "user" | "assistant";
  readonly scope: InboxQuoteScope;
  readonly text?: string;
  readonly truncated?: boolean;
  readonly startOffset?: number;
  readonly endOffset?: number;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly attachments?: readonly InboxQuoteAttachment[];
  readonly messageCreatedAt?: string;
  readonly threadTitle?: string;
}

export interface InboxOwnerNote {
  readonly title: string;
  readonly body?: string;
  readonly assets?: readonly InboxAsset[];
  readonly quote?: InboxOwnerNoteQuote;
}

export interface InboxGuestNote {
  readonly title?: string;
  readonly body: string;
  readonly assets?: readonly InboxAsset[];
  readonly senderId: string;
  readonly senderName?: string;
  readonly channel: string;
}

export interface InboxFacts {
  readonly ownerNote?: InboxOwnerNote;
  readonly guestNote?: InboxGuestNote;
  readonly pullRequest?: InboxPullRequest;
  readonly mail?: InboxMail;
  readonly calendarInvitation?: InboxCalendarInvitation;
  readonly calendarConflict?: InboxCalendarConflict;
  readonly chatMessage?: InboxChatMessage;
  readonly automationRun?: InboxAutomationRun;
  readonly agentPost?: InboxAgentPost;
}

export interface InboxPullRequest {
  readonly repository: string;
  readonly number: number;
  readonly title?: string;
  readonly url?: string;
  readonly state: "open" | "closed";
  readonly merged?: boolean;
  readonly draft?: boolean;
  readonly checks?: "passed" | "failed" | "pending" | "";
  readonly review?: "approved" | "changes_requested" | "";
  readonly reviewRequested?: boolean;
  readonly updatedAt?: string;
  readonly authorLogin?: string;
  readonly additions?: number;
  readonly deletions?: number;
  readonly changedFiles?: number;
  readonly failedChecks?: readonly string[];
  readonly reviewAuthor?: string;
  readonly reviewComment?: string;
  readonly headBranch?: string;
  readonly baseBranch?: string;
  readonly mergedAt?: string;
  readonly closedAt?: string;
}

export interface InboxPullRequestAutoMerge {
  readonly mergeMethod: InboxPullRequestMergeMethod;
  readonly enabledAt: string;
  readonly enabledBy?: string;
}

export interface InboxPullRequestDetail {
  readonly item?: InboxItem;
  readonly pullRequest: InboxPullRequest;
  readonly body: string;
  /** GitHub's assessment of merge conflicts. */
  readonly mergeable: "mergeable" | "conflicting" | "unknown";
  readonly reviewDecision: "approved" | "changes_requested" | "review_required" | "";
  readonly checks: readonly InboxPullRequestCheck[];
  readonly activity: readonly InboxPullRequestActivity[];
  readonly commits: readonly InboxPullRequestCommit[];
  readonly headSha: string;
  readonly viewerCanMerge: boolean;
  readonly viewerCanClose: boolean;
  readonly viewerCanRevert: boolean;
  readonly allowedMergeMethods: readonly InboxPullRequestMergeMethod[];
  readonly mergeStateStatus: string;
  readonly autoMergeAllowed: boolean;
  readonly autoMergeRequest?: InboxPullRequestAutoMerge;
}

export interface InboxRevertPullRequestReply {
  readonly repository: string;
  readonly number: number;
  readonly title: string;
  readonly url: string;
}

export type InboxPullRequestMergeMethod = "merge" | "squash" | "rebase";

export interface InboxPullRequestMergeInput {
  readonly method: InboxPullRequestMergeMethod;
  readonly expectedHeadSha: string;
  readonly autoMerge?: boolean;
}

export interface InboxPullRequestFile {
  readonly path: string;
  readonly previousPath?: string;
  readonly status: string;
  readonly additions: number;
  readonly deletions: number;
  readonly patch?: string;
  readonly patchTruncated?: boolean;
  readonly binaryOrOmitted?: boolean;
}

export interface InboxPullRequestFilesPage {
  readonly files: readonly InboxPullRequestFile[];
  readonly hasMore: boolean;
}

export interface InboxPullRequestCheck {
  readonly name: string;
  readonly status: "failed" | "pending" | "passed" | "skipped";
  readonly url?: string;
}

export interface InboxPullRequestCommit {
  readonly sha: string;
  readonly messageHeadline: string;
  readonly authorLogin?: string;
  readonly authorName?: string;
  readonly committedAt: string;
  readonly url?: string;
}

export type InboxPullRequestActivity = {
  readonly id: string;
  readonly authorLogin?: string;
  readonly body?: string;
  readonly occurredAt: string;
  readonly url?: string;
} & (
  | { readonly kind: "comment" }
  | { readonly kind: "review"; readonly reviewState: "approved" | "changes_requested" | "commented" | "dismissed" }
);

export interface InboxMail {
  readonly subject?: string;
  readonly preview?: string;
  readonly url?: string;
  readonly read?: InboxReadState;
  readonly receivedAt?: string;
  readonly sender?: string;
}

export interface InboxCalendarEvent {
  readonly id: string;
  readonly title?: string;
  readonly url?: string;
  readonly startsAt?: string;
  readonly endsAt?: string;
}

export interface InboxCalendarInvitation {
  readonly event: InboxCalendarEvent;
}

export interface InboxCalendarConflict {
  readonly event: InboxCalendarEvent;
  readonly other: InboxCalendarEvent;
}

export type InboxChatMessagePart =
  | { readonly text: string; readonly imageAssetId?: never }
  | { readonly imageAssetId: string; readonly text?: never };

export interface InboxChatContextMessage {
  readonly senderName?: string;
  readonly text?: string;
  readonly sentAt?: string;
  readonly isSelf?: boolean;
  readonly parts?: readonly InboxChatMessagePart[];
}

export interface InboxChatMessage {
  readonly chatName?: string;
  readonly chatType?: "direct" | "group" | "";
  readonly relation?: "mentioned" | "direct" | "group" | "";
  readonly senderName?: string;
  readonly senderAvatarUrl?: string;
  readonly text?: string;
  readonly url?: string;
  readonly read?: InboxReadState;
  readonly sentAt?: string;
  readonly contextMessages?: readonly InboxChatContextMessage[];
}

export interface InboxAutomationRun {
  readonly automationId: string;
  readonly automationTitle?: string;
  readonly runId: string;
  readonly result: "succeeded" | "failed" | "expired";
  /** The run's reason code when it did not succeed. */
  readonly failureReason?: string;
  readonly failureStreak?: number;
  readonly paused?: boolean;
  readonly resultPreview?: string;
  /** The account's plan when it refused the run (failureReason computer_quota or plan_limit). */
  readonly planRefusal?: InboxPlanRefusal;
}

/** The plan limit that refused an automation run (machine minutes for computer_quota, Cloud Computers running at once for plan_limit) and the cheapest plan that lifts it. */
export interface InboxPlanRefusal {
  readonly plan: string;
  readonly limit?: number;
  /** Absent when no plan lifts the limit. */
  readonly requiredPlan?: string;
  readonly requiredLimit?: number;
}

/** What an Agent author published. */
export interface InboxAgentPost {
  readonly title: string;
  readonly summary?: string;
  readonly statusBadge?: string;
  readonly badgeTone?: InboxBadgeTone | "";
  readonly priority?: InboxPriority | "";
  readonly suggestedPrompt?: string;
  readonly assets?: readonly InboxAsset[];
}

export type InboxDenoiseStrength = "loose" | "standard" | "strict";
export type InboxConnectorKind =
  | "gmail" | "outlook-mail" | "google-calendar" | "outlook-calendar"
  | "github-pr" | "slack-channel" | "feishu-chat" | "lark-chat";

export interface InboxSettingsInput {
  readonly denoiseEnabled: boolean;
  readonly denoiseStrength: InboxDenoiseStrength;
  readonly excludedConnectors: readonly InboxConnectorKind[];
}

export interface InboxSettings extends InboxSettingsInput {
  readonly connectedConnectors: readonly InboxConnectorKind[];
}

export interface InboxConnectorStatus {
  readonly kind: string;
  readonly connected: boolean;
  readonly needsReconnect: boolean;
  readonly lastSyncedAt?: string;
}

export interface InboxListQuery {
  readonly section?: InboxSection;
  readonly state?: InboxItemState;
  readonly pageSize?: number;
  readonly cursor?: string;
  readonly pinnedOnly?: boolean;
}

export type InboxMarkReadInput =
  Omit<Schemas["dokod.v1.MarkInboxItemsReadRequest"], "section"> & { readonly section?: InboxSection };

export type InboxArchiveBatchInput = Schemas["dokod.v1.ArchiveInboxItemsRequest"];

export interface InboxListPage {
  readonly items: readonly InboxItem[];
  readonly nextCursor?: string;
  readonly connectors: readonly InboxConnectorStatus[];
}

export interface InboxNoteInput {
  readonly title: string;
  readonly body?: string;
  readonly pinned?: boolean;
  readonly assets?: readonly InboxAssetInput[];
}

export interface InboxMessageExcerptInput {
  readonly text: string;
  readonly startOffset?: number;
  readonly endOffset?: number;
  readonly prefix?: string;
  readonly suffix?: string;
}

export interface InboxSaveMessageInput {
  readonly threadId: string;
  readonly messageId: string;
  readonly excerpt?: InboxMessageExcerptInput;
}

export interface InboxBatchResolveNotesInput {
  readonly threadId: string;
  readonly messageIds: readonly string[];
}

export interface InboxResolvedMessageNote {
  readonly messageId: string;
  readonly itemId: string;
}

export interface InboxUpdateInput {
  readonly body?: string;
  readonly title?: string;
  readonly summary?: string;
  readonly statusBadge?: string;
  readonly badgeTone?: InboxBadgeTone;
  readonly priority?: InboxPriority;
  readonly pinned?: boolean;
  readonly suggestedPrompt?: string;
  readonly replaceAssets?: boolean;
  readonly assets?: readonly InboxAssetInput[];
}

export interface InboxRefreshResult {
  readonly throttled: boolean;
}

export interface InboxAssetContentURL {
  readonly url: string;
  readonly expiresAt: string;
  readonly preview?: ImagePreview;
  readonly width?: number;
  readonly height?: number;
  readonly durationMs?: number;
}
