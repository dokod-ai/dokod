import type {
  ConversationMessage,
  Interaction,
  RunResult,
  TaskPullRequest,
  Thread,
  ThreadPublishedFilePreview,
  ThreadWebPreview,
} from "../agent/models.js";
import type { Schemas } from "../transport/http.generated.js";
import type { DokodTransport } from "../transport/client.js";
import { parseRouterConversationContext, type RouterConversationContext } from "./overview.js";

export type MatterSection = "active" | "recent" | "archived";
export type MatterMilestoneKind = "task_step" | "owner_decision";
export type MatterMilestoneStatus =
  | "in_progress"
  | "complete"
  | "needs_attention"
  | "failed";

export interface MatterMessageLocation {
  readonly routerConversationId: string;
  readonly messageId?: string;
  readonly replyId?: string;
  readonly replyKind?: string;
  readonly routerRunId?: string;
}

/** Another Task, possibly of another Matter, does the work a Task left. */
export interface TaskTakeover {
  readonly taskThreadId: string;
  /** The Run that left it; a later Run of the Task is not taken over. */
  readonly taskRunId: string;
  readonly successorThreadId: string;
  readonly successorTitle: string;
}

export interface MatterSummary {
  readonly id: string;
  readonly title: string;
  readonly pinned: boolean;
  readonly archivedAt: string;
  readonly lastActivityAt: string;
  readonly section: MatterSection;
  readonly hasRunningTask: boolean;
  readonly hasWaitingInput: boolean;
  readonly hasUnreadDone: boolean;
  readonly taskCount: number;
  readonly runningTaskCount: number;
  readonly latestPreview: string;
  readonly latestPreviewFromAssistant: boolean;
  readonly latestAssistantReply: string;
  readonly latestMessageLocation?: MatterMessageLocation | null;
  readonly taskThreadIds: readonly string[];
  readonly previewTasks: readonly Thread[];
  /** Ended Tasks whose unfinished work another Task was given, until the owner looks at how they ended. */
  readonly taskTakeovers: readonly TaskTakeover[];
  readonly pullRequests: readonly TaskPullRequest[];
}

export interface MatterMilestone {
  readonly id: string;
  readonly kind: MatterMilestoneKind;
  readonly title: string;
  readonly status: MatterMilestoneStatus;
  readonly sourceInputId?: string;
  readonly sourceRunId?: string;
  readonly taskThreadId: string;
  readonly createdAt: string;
  readonly replyExcerpt: string;
  readonly files: readonly ThreadPublishedFilePreview[];
  readonly fileCount: number;
  readonly webPreviews: readonly ThreadWebPreview[];
  readonly taskRunIds: readonly string[];
  readonly pullRequests: readonly TaskPullRequest[];
}

export interface MatterDetail {
  readonly matter: MatterSummary;
  readonly milestones: readonly MatterMilestone[];
  readonly tasks: readonly Thread[];
}

export interface ListMattersReply {
  readonly matters: readonly MatterSummary[];
  readonly nextCursor: string;
  readonly activeCount: number;
  readonly recentCount: number;
}

export interface MatterConversationSegment {
  readonly routerConversationId: string;
  readonly isCurrentMain: boolean;
  readonly messages: readonly ConversationMessage[];
  readonly context: RouterConversationContext;
  readonly runs: readonly RunResult[];
  readonly interactions: readonly Interaction[];
}

export interface MatterConversationReply {
  readonly matterId: string;
  readonly segments: readonly MatterConversationSegment[];
  readonly nextCursor: string;
}

export interface UpdateMatterInput {
  readonly title?: string;
  readonly pinned?: boolean;
  readonly archived?: boolean;
}

function matterMessageLocation(
  value: Schemas["dokod.v1.MatterMessageLocation"] | null | undefined,
): MatterMessageLocation | null {
  const routerConversationId = value?.routerConversationId?.trim() ?? "";
  if (!routerConversationId) return null;
  const messageId = value?.messageId?.trim() ?? "";
  const replyId = value?.replyId?.trim() ?? "";
  const replyKind = value?.replyKind?.trim() ?? "";
  const routerRunId = value?.routerRunId?.trim() ?? "";
  if (!messageId && !replyId && !routerRunId) return null;
  return {
    routerConversationId,
    ...(messageId ? { messageId } : {}),
    ...(replyId ? { replyId } : {}),
    ...(replyKind ? { replyKind } : {}),
    ...(routerRunId ? { routerRunId } : {}),
  };
}

/** A MatterSummary reply; a Server without takeovers leaves the field out. */
type MatterSummaryReply = Schemas["dokod.v1.MatterSummary"] & {
  readonly taskTakeovers?: readonly Partial<TaskTakeover>[];
};

function taskTakeovers(values: readonly Partial<TaskTakeover>[] | undefined): readonly TaskTakeover[] {
  return (values ?? []).flatMap(({ taskThreadId, taskRunId, successorThreadId, successorTitle }) =>
    taskThreadId && taskRunId && successorThreadId
      ? [{ taskThreadId, taskRunId, successorThreadId, successorTitle: successorTitle ?? "" }]
      : [],
  );
}

function matterSummary(value: MatterSummaryReply | null | undefined): MatterSummary {
  const latestMessageLocation = matterMessageLocation(value?.latestMessageLocation);
  return {
    id: value?.id ?? "",
    title: value?.title ?? "",
    pinned: value?.pinned ?? false,
    archivedAt: value?.archivedAt ?? "",
    lastActivityAt: value?.lastActivityAt ?? "",
    section: (value?.section ?? "recent") as MatterSection,
    hasRunningTask: value?.hasRunningTask ?? false,
    hasWaitingInput: value?.hasWaitingInput ?? false,
    hasUnreadDone: value?.hasUnreadDone ?? false,
    taskCount: value?.taskCount ?? 0,
    runningTaskCount: value?.runningTaskCount ?? 0,
    latestPreview: value?.latestPreview ?? "",
    latestPreviewFromAssistant: value?.latestPreviewFromAssistant ?? false,
    latestAssistantReply: value?.latestAssistantReply ?? "",
    ...(latestMessageLocation ? { latestMessageLocation } : {}),
    taskThreadIds: value?.taskThreadIds ?? [],
    previewTasks: (value?.previewTasks ?? []) as unknown as readonly Thread[],
    taskTakeovers: taskTakeovers(value?.taskTakeovers),
    pullRequests: (value?.pullRequests ?? []) as unknown as readonly TaskPullRequest[],
  };
}

function matterMilestone(value: Schemas["dokod.v1.MatterMilestone"]): MatterMilestone {
  const files = (value.files ?? []).map((f) => ({
    attachmentId: f.attachmentId ?? "",
    name: f.name ?? "",
    mimeType: f.mimeType ?? "",
    sizeBytes: f.sizeBytes ?? "0",
    ...(f.screenshotId ? { screenshotId: f.screenshotId } : {}),
    ...(f.runId ? { runId: f.runId } : {}),
  }));
  const webPreviews = (value.webPreviews ?? []).map((wp) => ({
    url: wp.url ?? "",
    title: wp.title ?? "",
    ...(wp.screenshotId ? { screenshotId: wp.screenshotId } : {}),
    ...(wp.runId ? { runId: wp.runId } : {}),
  }));
  return {
    id: value.id ?? "",
    kind: (value.kind ?? "task_step") as MatterMilestoneKind,
    title: value.title ?? "",
    status: (value.status ?? "in_progress") as MatterMilestoneStatus,
    ...(value.sourceInputId ? { sourceInputId: value.sourceInputId } : {}),
    ...(value.sourceRunId ? { sourceRunId: value.sourceRunId } : {}),
    taskThreadId: value.taskThreadId ?? "",
    createdAt: value.createdAt ?? "",
    replyExcerpt: value.replyExcerpt ?? "",
    files,
    fileCount: value.fileCount ?? files.length,
    webPreviews,
    taskRunIds: value.taskRunIds ?? [],
    pullRequests: (value.pullRequests ?? []) as unknown as readonly TaskPullRequest[],
  };
}

const timeoutMs = 10_000;

export function createAssistantMattersClient(transport: DokodTransport<"assistant">) {
  const { api } = transport;
  return {
    async list(
      query: {
        readonly section?: MatterSection;
        readonly cursor?: string;
        readonly pageSize?: number;
      },
      signal: AbortSignal,
    ): Promise<ListMattersReply> {
      const reply = await api.listMatters(signal, {
        query: { ...query, cursor: query.cursor || undefined },
        timeoutMs,
      });
      return {
        matters: (reply?.matters ?? []).map(matterSummary),
        nextCursor: reply?.nextCursor ?? "",
        activeCount: reply?.activeCount ?? 0,
        recentCount: reply?.recentCount ?? 0,
      };
    },
    async get(matterId: string, signal: AbortSignal): Promise<MatterDetail> {
      const reply = await api.getMatter(signal, { path: { matterId }, timeoutMs });
      return {
        matter: matterSummary(reply?.matter),
        milestones: (reply?.milestones ?? []).map(matterMilestone),
        tasks: (reply?.tasks ?? []) as unknown as readonly Thread[],
      };
    },
    async conversation(
      matterId: string,
      query: { readonly cursor?: string; readonly pageSize?: number; readonly maxBodyBytes?: number },
      signal: AbortSignal,
    ): Promise<MatterConversationReply> {
      const reply = await api.getMatterConversation(signal, {
        path: { matterId },
        query: {
          ...query,
          cursor: query.cursor || undefined,
          maxBodyBytes: query.maxBodyBytes && query.maxBodyBytes > 0 ? query.maxBodyBytes : undefined,
        },
        timeoutMs,
      });
      return {
        matterId: reply?.matterId ?? "",
        segments: (reply?.segments ?? []).map((segment) => ({
          routerConversationId: segment.routerConversationId ?? "",
          isCurrentMain: segment.isCurrentMain ?? false,
          messages: (segment.messages ?? []) as unknown as readonly ConversationMessage[],
          context: parseRouterConversationContext(segment.context ?? {}),
          runs: (segment.runs ?? []) as unknown as readonly RunResult[],
          interactions: (segment.interactions ?? []) as unknown as readonly Interaction[],
        })),
        nextCursor: reply?.nextCursor ?? "",
      };
    },
    async update(matterId: string, body: UpdateMatterInput, signal: AbortSignal): Promise<MatterSummary> {
      return matterSummary(await api.updateMatter(signal, { path: { matterId }, body, timeoutMs }));
    },
    async merge(matterId: string, sourceMatterId: string, signal: AbortSignal): Promise<MatterSummary> {
      return matterSummary(
        await api.mergeMatter(signal, { path: { matterId }, body: { sourceMatterId }, timeoutMs }),
      );
    },
    async remove(matterId: string, signal: AbortSignal): Promise<void> {
      await api.deleteMatter(signal, { path: { matterId }, timeoutMs });
    },
  };
}
