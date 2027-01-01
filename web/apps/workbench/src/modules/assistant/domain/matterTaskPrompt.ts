import type { Snapshot } from "valtio/vanilla";
import type { AssistantWork, MatterConversationSegment, MatterMilestone, RouterRunTaskLink } from "@dokod/sdk";
import { matchesTaskPromptExcerpt, roundIncludesRun, type TaskPromptRound } from "../../../shared/chat/taskPromptHistory";
import { cleanTaskPrompt } from "./homeTaskPeek";
import { AUTOMATION_RUN_INPUT_PREFIX, extractOwnerMessage } from "./matterMilestonePrompt";

export interface MatterTaskPrompt {
  readonly text: string;
  readonly sender?: TaskPromptRound["sender"];
  /** The prompt follows an earlier one of the same Task. */
  readonly isFollowup: boolean;
}

type WorkPrompt = Snapshot<
  Pick<AssistantWork, "taskThreadId" | "sourceRunId" | "firstRunPromptExcerpt" | "lastRun">
>;

interface PromptSource {
  readonly segments: readonly {
    readonly messages: Snapshot<MatterConversationSegment["messages"]>;
    readonly context?: Snapshot<Pick<MatterConversationSegment["context"], "handoffs" | "runLinks">>;
  }[];
}

const NO_PROMPT: MatterTaskPrompt = { text: "", isFollowup: false };

/** Either side can be cut short: the excerpt by the server, the message by the page's body limit. */
function sameText(a: string, b: string): boolean {
  return matchesTaskPromptExcerpt(a, b) || matchesTaskPromptExcerpt(b, a);
}

/**
 * The owner's words behind a Task's current Run, from what a hovered Matter has already loaded.
 *
 * An excerpt alone cannot be trusted: for a Task an automation started, it holds the instructions the
 * assistant wrote. So words are shown only when the Matter's conversation names the owner's message they
 * came from, and nothing is shown when it names none or leaves several to choose from.
 */
export function resolveMatterTaskPrompt({
  conversation,
  taskThreadId,
  runId,
  milestones = [],
  works,
  rounds = [],
  partial = false,
}: {
  readonly conversation: PromptSource | null | undefined;
  readonly taskThreadId: string;
  readonly runId: string | undefined;
  readonly milestones?: readonly Snapshot<Pick<MatterMilestone, "taskThreadId" | "taskRunIds">>[];
  /** Handoffs the page holds besides the conversation's own. */
  readonly works: readonly WorkPrompt[];
  /** Full prompts an earlier read left in memory; they only lengthen words confirmed here. */
  readonly rounds?: readonly TaskPromptRound[];
  /** The conversation can lack messages and links of this Task, so only a current request it names outright counts. */
  readonly partial?: boolean;
}): MatterTaskPrompt {
  if (!conversation || !taskThreadId) return NO_PROMPT;
  const messages = conversation.segments.flatMap((segment) => segment.messages);
  const links: Snapshot<RouterRunTaskLink>[] = conversation.segments.flatMap(
    (segment) => segment.context?.runLinks ?? [],
  );
  const taskLinks = links.filter((link) => link.taskThreadId === taskThreadId);
  const taskWorks: WorkPrompt[] = [
    ...conversation.segments.flatMap((segment) => segment.context?.handoffs ?? []),
    ...works,
  ].filter((work) => work.taskThreadId === taskThreadId);

  const ownerMessage = (message: (typeof messages)[number]) =>
    [message.id, message.input?.inputId].some((id) => id?.startsWith(AUTOMATION_RUN_INPUT_PREFIX))
      ? null
      : extractOwnerMessage(message);
  const ownerTexts = (sourceRunId: string) =>
    messages.flatMap((message) => {
      if (message.runId !== sourceRunId) return [];
      const owner = ownerMessage(message);
      return owner ? [cleanTaskPrompt(owner.text)] : [];
    });
  const fromOwner = (link: Snapshot<RouterRunTaskLink>) => {
    const id = link.originMessageId;
    if (!id || id.startsWith(AUTOMATION_RUN_INPUT_PREFIX)) return false;
    const message = messages.find((candidate) => candidate.id === id);
    return !message || ownerMessage(message) !== null;
  };
  /** The excerpt, once the message it came from is known to be the owner's. */
  const confirmed = (sourceRunId: string | undefined, raw: string | undefined) => {
    const text = cleanTaskPrompt(raw ?? "");
    if (!sourceRunId || !text) return "";
    const origins = taskLinks.filter((link) => link.originRunId === sourceRunId && link.originMessageId);
    const known = origins.length
      ? origins.every(fromOwner)
      : ownerTexts(sourceRunId).some((owner) => sameText(owner, text));
    return known ? text : "";
  };

  const currentPrompt = () => {
    if (!runId) return "";
    // The handoff names the latest request. It has no Run of its own while it joins the one under way.
    const last = taskWorks.find((work) => work.lastRun && (!work.lastRun.runId || work.lastRun.runId === runId))?.lastRun;
    const latest = confirmed(last?.sourceRunId, last?.userPromptExcerpt);
    if (latest) return latest;
    const dispatches = taskLinks.filter((link) => link.relation === "dispatch" && link.routerRunId);
    const own = dispatches.filter((link) => link.taskRunId === runId);
    // A Run that carries on by itself was not sent: its step holds the one that was.
    const step = milestones.find(
      (milestone) => milestone.taskThreadId === taskThreadId && milestone.taskRunIds?.includes(runId),
    );
    const sent = (own.length ? own : dispatches.filter((link) => step?.taskRunIds?.includes(link.taskRunId)))
      .toSorted((a, b) => (Date.parse(a.createdAt ?? "") || 0) - (Date.parse(b.createdAt ?? "") || 0))
      .at(-1);
    const sourceRunId = sent?.routerRunId || last?.sourceRunId;
    const origin = taskLinks.findLast((link) => link.taskRunId === runId && link.originRunId && link.originMessageId);
    if (partial) {
      return origin?.originRunId === sourceRunId ? confirmed(sourceRunId, origin?.originPromptExcerpt) : "";
    }
    // A reply that also answered a Task's report may have acted on that instead.
    if (sourceRunId && !links.some((link) => link.routerRunId === sourceRunId && link.relation !== "dispatch")) {
      const texts = ownerTexts(sourceRunId);
      if (texts.length === 1 && texts[0]) return texts[0];
    }
    if (last || sent || origin) return confirmed(origin?.originRunId, origin?.originPromptExcerpt);
    // Nothing was sent for this Run, so the owner may have typed in the Task itself.
    const typed = rounds.findLast((round) => roundIncludesRun(round, runId));
    return taskWorks.length > 0 && typed && !/^(?:handoff|automation-run|run)[-:]/u.test(typed.inputId) ? typed.text : "";
  };

  const openingWork = taskWorks.find((work) => work.firstRunPromptExcerpt);
  const opening = confirmed(openingWork?.sourceRunId, openingWork?.firstRunPromptExcerpt);
  const current = currentPrompt();
  const text = current || (partial ? "" : opening);
  if (!text) return NO_PROMPT;
  const round = rounds.findLast(
    (candidate) =>
      candidate.text && sameText(candidate.text, text) && (!current || !runId || roundIncludesRun(candidate, runId)),
  );
  return {
    text: round && round.text.length > text.length ? round.text : text,
    ...(round?.sender ? { sender: round.sender } : {}),
    isFollowup: Boolean(opening && !sameText(text, opening)),
  };
}
