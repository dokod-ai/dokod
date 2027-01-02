import type { Snapshot } from "valtio";
import type {
  ConversationMessage,
  FailureClass,
  MatterConversationReply,
  MatterMessageLocation,
  MatterMilestone,
  MatterSummary,
  TaskTakeover,
  Thread,
} from "@dokod/sdk";
import { QUESTION_PREFIX } from "../../../shared/chat/messageContextTarget";
import { conversationMessageText } from "../../../shared/chat/conversation";
import { threadWorkStartMs } from "../../agent/contract";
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

/** The Task that does what a Matter's failed Tasks left, and why they failed when that is known. */
export interface MatterFailureTakeover {
  readonly successorThreadId: string;
  readonly successorTitle: string;
  readonly reason: "usageLimit" | "balance" | "computerQuota" | "other";
}

const takeoverReasons: Partial<Record<FailureClass, MatterFailureTakeover["reason"]>> = {
  FAILURE_CLASS_USAGE_LIMIT: "usageLimit",
  FAILURE_CLASS_BALANCE_INSUFFICIENT: "balance",
  FAILURE_CLASS_COMPUTER_QUOTA: "computerQuota",
};

/**
 * The takeover of the newest failure nobody looked at, or `undefined` while another such failure is still
 * the owner's to handle.
 */
export function resolveMatterFailureTakeover(
  tasks: readonly Thread[],
  takeovers: readonly TaskTakeover[],
): MatterFailureTakeover | undefined {
  const takeoverOf = (task: Thread) =>
    takeovers.find(
      ({ taskThreadId, taskRunId }) =>
        taskThreadId === task.id && taskRunId === task.progress?.runId,
    );
  const failures = tasks.filter((task) => hasUnreadFailure([task]));
  const newest = selectNewestTask(failures);
  const takeover = newest && takeoverOf(newest);
  if (!newest || !takeover || !failures.every(takeoverOf)) return undefined;
  const { preview, activity } = newest;
  const reasonOf = (runId?: string, errorClass?: FailureClass) =>
    runId === takeover.taskRunId && errorClass ? takeoverReasons[errorClass] : undefined;
  return {
    successorThreadId: takeover.successorThreadId,
    successorTitle: takeover.successorTitle,
    reason:
      reasonOf(preview?.currentRun?.runId, preview?.currentRun?.failure?.errorClass) ??
      reasonOf(activity?.latestRun?.runId, activity?.latestRun?.errorClass) ??
      "other",
  };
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
  page: Pick<MatterConversationReply | Snapshot<MatterConversationReply>, "segments">,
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

const PEEK_TASK_LIMIT = 5;
const PEEK_COMPUTER_TASK_LIMIT = 3;

export interface MatterPeekTask {
  readonly thread: Thread;
  readonly status: HomeTaskStatus;
  readonly unreadDone: boolean;
}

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

/** Where the Tasks of Matters that were already read are kept. */
export interface LoadedMatterTasks {
  readonly threadsById: Readonly<Record<string, unknown>>;
  readonly detailById: Readonly<
    Record<string, { readonly tasks: readonly { readonly id: string }[] } | null | undefined>
  >;
}

/** The Tasks of a Matter that are already in memory. A detail read earlier gives way to a newer list. */
export function loadedMatterTasks(
  matter: MatterSummary,
  loaded: LoadedMatterTasks,
): readonly Thread[] {
  const detailTasks = loaded.detailById[matter.id]?.tasks;
  return matter.taskThreadIds.flatMap((taskId) => {
    const live = loaded.threadsById[taskId] as Thread | undefined;
    if (live) return [live];
    const read = [...(detailTasks ?? []), ...matter.previewTasks].filter((task) => task.id === taskId);
    return selectNewestTask(read as Thread[]) ?? [];
  });
}

/** Server cuts a Task's title to this many characters when it names the Matter after it. */
const MATTER_TITLE_LENGTH = 120;

const asMatterTitle = (title: string): string =>
  [...title.trim().replace(/\s+/g, " ")].slice(0, MATTER_TITLE_LENGTH).join("").trim();

/**
 * The running Task a Matter is shown as, in its row and on its card. Server names a Matter after the Task it
 * was given last, which may have ended while another still runs. Of several, the one whose work began last:
 * their latest activity keeps changing, and the title would change with it. `undefined` when nothing runs, or
 * when the title is no known Task's, as the owner may have written it.
 */
export function selectMatterTitleTask(
  matter: Pick<MatterSummary, "title">,
  tasks: readonly Thread[],
): Thread | undefined {
  const running = tasks.filter((task) => {
    const status = resolveHomeTaskStatus(task);
    return (status === "running" || status === "stopping") && Boolean(task.title?.trim());
  });
  if (running.length === 0) return undefined;
  const title = asMatterTitle(matter.title);
  if (title && !tasks.some((task) => asMatterTitle(task.title ?? "") === title)) return undefined;
  const startMs = (task: Thread) => threadWorkStartMs(task) ?? (Date.parse(task.createdAt) || 0);
  return running.reduce((latest, task) => (startMs(task) > startMs(latest) ? task : latest));
}

/** The title a Matter is shown under everywhere: its running Task's, else its own. Empty when it has none. */
export function matterShownTitle(matter: MatterSummary, loaded: LoadedMatterTasks): string {
  return selectMatterTitleTask(matter, loadedMatterTasks(matter, loaded))?.title || matter.title;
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

/** The finished Tasks among those the card has shown; a failure stays unread. */
export function selectMatterSeenTasks(shown: readonly Thread[]): readonly Thread[] {
  return shown.filter(
    (task) => Boolean(task.progress?.canMarkDone) && resolveHomeTaskStatus(task) === "done",
  );
}

/**
 * Every Task of a Matter, as its card lists them: those that need the owner first, then the latest. A Task in
 * `heldUnreadIds` keeps its place as unread, so marking it does not reorder an open card.
 */
export function selectMatterPeekTasks(
  tasks: readonly Thread[] = [],
  heldUnreadIds?: ReadonlySet<string>,
): readonly MatterPeekTask[] {
  return tasks
    .map((thread): MatterPeekTask => ({
      thread,
      status: resolveHomeTaskStatus(thread),
      unreadDone: Boolean(thread.progress?.canMarkDone) || Boolean(heldUnreadIds?.has(thread.id)),
    }))
    .sort(
      (a, b) => peekTaskRank(a) - peekTaskRank(b) || activityMs(b.thread) - activityMs(a.thread),
    );
}

/** The known computer that has a Task's files; empty when it is not known. */
export function matterPeekComputerId(thread: Thread, isKnownComputer: (computerId: string) => boolean): string {
  const computerId = thread.workspaceComputerId?.trim() || "";
  return isKnownComputer(computerId) ? computerId : "";
}

/**
 * The listed Tasks a card shows before it is expanded, in the order they came. They are picked as the card picks
 * its one Task, then by what is unread, so neither a question nor an unseen failure gives way to finished work.
 */
export function limitMatterPeekTasks(
  listed: readonly MatterPeekTask[],
  needsYouTaskIds: ReadonlySet<string>,
  isKnownComputer: (computerId: string) => boolean,
): readonly MatterPeekTask[] {
  const rank = ({ thread, unreadDone }: MatterPeekTask) =>
    primaryTaskRank(thread, needsYouTaskIds) + (unreadDone ? 0 : 0.5);
  const picked = new Set<MatterPeekTask>();
  const countByComputer = new Map<string, number>();
  for (const item of [...listed].sort((a, b) => rank(a) - rank(b))) {
    if (picked.size === PEEK_TASK_LIMIT) break;
    const computerId = matterPeekComputerId(item.thread, isKnownComputer);
    const count = countByComputer.get(computerId) ?? 0;
    if (count === PEEK_COMPUTER_TASK_LIMIT) continue;
    countByComputer.set(computerId, count + 1);
    picked.add(item);
  }
  return listed.filter((item) => picked.has(item));
}
