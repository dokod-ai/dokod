import type {
  ConversationMessage,
  MatterConversationReply,
  MatterMessageLocation,
  MatterMilestone,
  MatterSummary,
  Thread,
} from "@dokod/sdk";
import { QUESTION_PREFIX } from "../../../shared/chat/messageContextTarget";
import { conversationMessageText } from "../../../shared/chat/conversation";
import type { HomeTaskStatus } from "./homeTaskPeek";
import { resolveHomeTaskStatus } from "./homeTaskStatus";
import type { ConversationLocateTarget } from "./taskConversationTarget";

/** What a Matter asks the owner to notice, or `null` when nothing is new. */
export type MatterRowStatus = "waiting" | "failed" | "running" | "unread-done" | null;

/**
 * Counts active Matters shown in the "In progress" section and the Matters tab badge,
 * excluding Matters surfaced solely under "Needs you".
 */
export function computeActiveMattersCount(input: {
  readonly active: readonly Pick<MatterSummary, "id">[];
  readonly activeTotalCount: number;
  readonly visibleActiveCount?: number;
  readonly excludedNeedsYouCount?: number;
}): number {
  const total = Math.max(
    0,
    (input.activeTotalCount || input.active.length) - (input.excludedNeedsYouCount ?? 0),
  );
  return input.visibleActiveCount === undefined
    ? total
    : Math.max(input.visibleActiveCount, total);
}

export function resolveMatterRowStatus(
  matter: Pick<MatterSummary, "hasWaitingInput" | "hasRunningTask" | "hasUnreadDone">,
  unreadFailure = false,
): MatterRowStatus {
  if (matter.hasWaitingInput) return "waiting";
  if (unreadFailure) return "failed";
  if (matter.hasRunningTask) return "running";
  if (matter.hasUnreadDone) return "unread-done";
  return null;
}

/** Whether one of these Tasks failed and the owner has not looked at it yet. */
export function hasUnreadFailure(tasks: readonly Thread[]): boolean {
  return tasks.some(
    (task) => Boolean(task.progress?.canMarkDone) && resolveHomeTaskStatus(task) === "failed",
  );
}

/**
 * The Tasks a Matter carries say that a Run ended, not how. The Task directory knows, for the Tasks it has
 * loaded, so a failure is taken over from there.
 */
export function withKnownFailure(task: Thread, listed: Thread | undefined): Thread {
  if (
    !listed ||
    listed.progress?.runId !== task.progress?.runId ||
    resolveHomeTaskStatus(listed) !== "failed"
  ) {
    return task;
  }
  return {
    ...task,
    currentRunState: listed.currentRunState,
    activity: listed.activity,
    preview: listed.preview,
  };
}

/** The same for a Task the directory has not loaded: the step that holds its latest Run says it failed. */
export function withMilestoneFailure(
  task: Thread,
  milestones: readonly Pick<MatterMilestone, "status" | "taskRunIds">[] = [],
): Thread {
  const runId = task.progress?.runId;
  if (!runId || resolveHomeTaskStatus(task) !== "done") return task;
  const failed = milestones.some(
    (milestone) => milestone.status === "failed" && milestone.taskRunIds.at(-1) === runId,
  );
  return failed ? { ...task, currentRunState: "failed" } : task;
}

/** The newest message of a Matter: what it says and where it stands in its conversation. */
export interface MatterLatestMessage {
  readonly text: string;
  readonly fromAssistant: boolean;
  readonly target: ConversationLocateTarget;
}

const messageText = (message: ConversationMessage): string => conversationMessageText(message) ?? "";

/** Converts a backend MatterMessageLocation into a conversation jump target. */
export function matterLocationToLocateTarget(
  location: MatterMessageLocation | null | undefined,
): ConversationLocateTarget | null {
  if (!location?.routerConversationId) return null;
  if (!location.messageId && !location.replyId && !location.routerRunId) return null;
  return {
    routerConversationId: location.routerConversationId,
    ...(location.messageId ? { messageId: location.messageId } : {}),
    ...(location.replyId ? { replyId: location.replyId } : {}),
    ...(location.replyId && location.replyKind === "question"
      ? { attachmentId: `${QUESTION_PREFIX}${location.replyId}` }
      : {}),
    ...(location.routerRunId ? { runId: location.routerRunId } : {}),
  };
}

/** Reads the newest message from the newest page of a Matter's conversation. */
export function resolveMatterLatestMessage(
  page: Pick<MatterConversationReply, "segments">,
): MatterLatestMessage | null {
  const segment = page.segments.findLast(
    (seg) => seg.messages.length > 0 || seg.context.replies.length > 0,
  );
  if (!segment) return null;
  const { routerConversationId } = segment;
  const suppressed = new Set(segment.context.suppressedNativeReplyRunIds ?? []);
  const spoken = segment.messages.filter((message) => message.kind === "text" && !message.child);
  const newestRunId = spoken.at(-1)?.runId || segment.context.replies.at(-1)?.runId || "";

  const published = segment.context.replies.findLast(
    (reply) => reply.runId === newestRunId && reply.text.trim() !== "",
  );
  if (published) {
    return {
      text: published.text,
      fromAssistant: true,
      target: {
        routerConversationId,
        runId: published.runId,
        replyId: published.id,
        ...(published.kind === "question" ? { attachmentId: `${QUESTION_PREFIX}${published.id}` } : {}),
      },
    };
  }
  const newest = spoken.findLast(
    (message) =>
      messageText(message).trim() !== "" &&
      (message.role === "user" ||
        (message.role === "assistant" &&
          message.semantics?.userVisibleAssistantResponse === true &&
          !suppressed.has(message.runId))),
  );
  if (!newest) return null;
  return {
    text: messageText(newest),
    fromAssistant: newest.role === "assistant",
    target: { routerConversationId, runId: newest.runId, messageId: newest.id },
  };
}

export interface MatterPeekTask {
  readonly thread: Thread;
  readonly status: HomeTaskStatus;
  readonly unreadDone: boolean;
}

const PEEK_TASK_LIMIT = 3;

function peekTaskRank(task: MatterPeekTask): number {
  if (task.status === "waiting") return 0;
  if (task.status === "running" || task.status === "stopping") return 1;
  return task.unreadDone ? 2 : 3;
}

function activityMs(thread: Thread): number {
  return Date.parse(thread.progress?.lastActivityAt || thread.createdAt) || 0;
}

/** The Task with the latest activity. */
export function selectNewestTask(tasks: readonly Thread[]): Thread | undefined {
  return tasks.reduce<Thread | undefined>(
    (newest, task) => (!newest || activityMs(task) > activityMs(newest) ? task : newest),
    undefined,
  );
}

/** The newest Task that is in the state the Matter shows. */
export function selectMatterCurrentTask(
  matter: Parameters<typeof resolveMatterRowStatus>[0],
  tasks: readonly Thread[],
): Thread | undefined {
  const matterStatus = resolveMatterRowStatus(matter);
  if (matterStatus !== "waiting" && matterStatus !== "running") return selectNewestTask(tasks);
  return selectNewestTask(
    tasks.filter((task) => {
      const status = resolveHomeTaskStatus(task);
      return matterStatus === "waiting"
        ? status === "waiting"
        : status === "running" || status === "stopping";
    }),
  );
}

function primaryTaskRank(task: Thread, needsYouTaskIds: ReadonlySet<string>): number {
  if (needsYouTaskIds.has(task.id)) return 0;
  const status = resolveHomeTaskStatus(task);
  if (status === "waiting") return 1;
  if (hasUnreadFailure([task])) return 2;
  return status === "running" || status === "stopping" ? 3 : 4;
}

/**
 * The one Task a Matter's card speaks for: what needs the owner, then a failure nobody looked at, then what
 * runs, then the newest. Its state, text, model and results are shown together.
 */
export function selectMatterPrimaryTask(
  tasks: readonly Thread[],
  needsYouTaskIds: ReadonlySet<string>,
): Thread | undefined {
  const ranks = tasks.map((task) => primaryTaskRank(task, needsYouTaskIds));
  const first = Math.min(...ranks);
  return selectNewestTask(tasks.filter((_, index) => ranks[index] === first));
}

/** The finished Tasks a hover on the card has shown; a failure or a Task left off the card stays unread. */
export function selectMatterSeenTasks(
  tasks: readonly Thread[],
  needsYouTaskIds: ReadonlySet<string>,
): readonly Thread[] {
  const primary = selectMatterPrimaryTask(tasks, needsYouTaskIds);
  const shown = new Set(selectMatterPeekTasks(tasks).shown.map(({ thread }) => thread.id));
  if (primary) shown.add(primary.id);
  return tasks.filter(
    (task) =>
      shown.has(task.id) &&
      Boolean(task.progress?.canMarkDone) &&
      resolveHomeTaskStatus(task) === "done",
  );
}

/**
 * The Tasks a Matter's card names: those that need the owner first, then the latest. A Task in
 * `heldUnreadIds` keeps its place as unread, so marking it does not reorder an open card.
 */
export function selectMatterPeekTasks(
  tasks: readonly Thread[] = [],
  heldUnreadIds?: ReadonlySet<string>,
): {
  readonly shown: readonly MatterPeekTask[];
  readonly hiddenCount: number;
} {
  const ranked = tasks
    .map((thread): MatterPeekTask => ({
      thread,
      status: resolveHomeTaskStatus(thread),
      unreadDone: Boolean(thread.progress?.canMarkDone) || Boolean(heldUnreadIds?.has(thread.id)),
    }))
    .sort(
      (a, b) => peekTaskRank(a) - peekTaskRank(b) || activityMs(b.thread) - activityMs(a.thread),
    );
  return {
    shown: ranked.slice(0, PEEK_TASK_LIMIT),
    hiddenCount: Math.max(0, ranked.length - PEEK_TASK_LIMIT),
  };
}
