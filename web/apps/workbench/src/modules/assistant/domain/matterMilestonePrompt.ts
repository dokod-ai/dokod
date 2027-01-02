import type { Snapshot } from "valtio/vanilla";
import type {
  AssistantReply,
  ConversationMessage,
  MatterConversationReply,
  MatterMilestone,
  RouterRunTaskLink,
} from "@dokod/sdk";
import { QUESTION_PREFIX, ROUTER_REPLY_REF_KIND } from "../../../shared/chat/messageContextTarget";
import { splitLeadingMessageQuoteMentions } from "../../../shared/chat/messageQuoteMentions";

export interface MilestoneOwnerPrompt {
  readonly messageId: string;
  readonly kind: "text" | "image" | "file";
  readonly text: string;
  readonly imageCount: number;
  readonly fileCount: number;
}

/** One sentence of the owner's that sent work to a milestone's Task. */
export interface MilestoneOwnerEntry extends MilestoneOwnerPrompt {
  /** When the owner said it, or when it was dispatched if the message itself is not loaded; 0 when unknown. */
  readonly saidAtMs: number;
  /** The loaded message to jump to; empty when neither the sentence nor its round is loaded. */
  readonly locateMessageId: string;
}

export type MilestoneOrigin =
  | {
      readonly kind: "owner_prompt";
      readonly groupKey: string;
      /** Newest first, never empty. */
      readonly prompts: readonly MilestoneOwnerEntry[];
      /** The step that holds these sentences and their result, when this one is only an empty marker. */
      readonly absorbedBy?: string;
    }
  | {
      readonly kind: "after_task";
      readonly groupKey: string;
      readonly taskThreadId: string;
      readonly taskTitle: string;
    }
  | {
      readonly kind: "continue_previous";
      readonly groupKey: string;
      readonly taskThreadId: string;
    }
  | {
      readonly kind: "automation";
      readonly groupKey: string;
      readonly messageId: string;
      readonly title: string;
    };

interface IndexedOwnerMessage extends MilestoneOwnerPrompt {
  readonly runId: string;
  readonly inputId: string;
  readonly createdAtMs: number;
}

interface IndexedAutomationMessage {
  readonly messageId: string;
  readonly runId: string;
  readonly inputId: string;
  readonly createdAtMs: number;
  readonly title: string;
}

const DISALLOWED_OWNER_ORIGINS = new Set(["automation", "assistant"]);
export const AUTOMATION_RUN_INPUT_PREFIX = "automation-run-";
/** Chat-channel inputs: without the message itself, a guest's cannot be told from the owner's. */
const CHANNEL_INPUT_PREFIX = "router-input-";
const MENTION_LINK_RE = /\[([^\]]+)\]\(mention:\/\/[^)\s]+\)/gu;

function isImageBlock(block: { readonly type?: string; readonly mimeType?: string }): boolean {
  return block.type === "image" || Boolean(block.mimeType?.toLowerCase().startsWith("image/"));
}

function normalizePromptText(raw: string): string {
  const withoutQuotes = splitLeadingMessageQuoteMentions(raw).body || raw;
  return withoutQuotes.replace(MENTION_LINK_RE, "$1").replace(/\s+/gu, " ").trim();
}

function messageTimestampMs(msg: Snapshot<ConversationMessage>): number {
  const raw = msg.occurredAtUnixMs || msg.createdAtUnixMs || msg.updatedAtUnixMs;
  const parsed = raw ? Number(raw) : 0;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** A requeued message missed the Run it was meant to join and opened the one it now names. */
export function extractOwnerMessage(
  msg: Snapshot<ConversationMessage>,
  includeRequeued = false,
): IndexedOwnerMessage | null {
  if (msg.child) return null;
  if (msg.status === "failed" || msg.status === "canceled") return null;
  if (!includeRequeued && msg.guidance?.outcome === "CONVERSATION_GUIDANCE_OUTCOME_REQUEUED") return null;

  const isMixedNotice = msg.notice?.noticeKind === "thread_input";
  if (msg.role !== "user" && !isMixedNotice) return null;
  if (msg.role === "user" && msg.notice) return null;

  const input = msg.input ?? msg.notice?.input;
  if (input?.guestSender) return null;
  const origin = input?.inputOrigin?.trim().toLowerCase() ?? "";
  if (origin && DISALLOWED_OWNER_ORIGINS.has(origin)) return null;
  if (msg.id.startsWith(AUTOMATION_RUN_INPUT_PREFIX) || input?.inputId?.startsWith(AUTOMATION_RUN_INPUT_PREFIX)) {
    return null;
  }

  const blocks = input?.content;
  let text = "";
  let imageCount = 0;
  let fileCount = 0;

  if (isMixedNotice) {
    if (!blocks?.length) return null;
    const ownerTextParts: string[] = [];
    for (const block of blocks) {
      if (block.inputKind === "message" && block.type === "text" && block.text?.trim()) {
        ownerTextParts.push(block.text);
      }
    }
    text = normalizePromptText(ownerTextParts.join(" "));
    if (!text) return null;
  } else if (blocks && blocks.length > 0) {
    let hasDisallowedBlock = false;
    let hasOwnerBlock = false;
    const textParts: string[] = [];
    for (const block of blocks) {
      if (block.inputKind && block.inputKind !== "message") {
        hasDisallowedBlock = true;
        continue;
      }
      hasOwnerBlock = true;
      if (block.type === "text" && block.text?.trim()) {
        textParts.push(block.text);
      } else if (isImageBlock(block)) {
        imageCount += 1;
      } else if (block.type === "file" && block.attachmentId) {
        fileCount += 1;
      }
    }
    if (!hasOwnerBlock) return null;
    const rawText =
      !hasDisallowedBlock && msg.displayText?.trim()
        ? msg.displayText
        : textParts.length > 0
          ? textParts.join(" ")
          : !hasDisallowedBlock
            ? msg.textBody?.text || input?.text || ""
            : "";
    text = normalizePromptText(rawText);
    if (!text && input?.websiteComments?.length) {
      imageCount += input.websiteComments.length;
    }
  } else {
    const rawText = msg.displayText || msg.textBody?.text || input?.text || "";
    text = normalizePromptText(rawText);
    if (!text && input?.websiteComments?.length) {
      imageCount += input.websiteComments.length;
    }
  }

  const kind: MilestoneOwnerPrompt["kind"] | null = text
    ? "text"
    : imageCount > 0
      ? "image"
      : fileCount > 0
        ? "file"
        : null;
  if (!kind) return null;

  return {
    messageId: msg.id,
    runId: msg.runId,
    inputId: input?.inputId ?? "",
    createdAtMs: messageTimestampMs(msg),
    kind,
    text,
    imageCount,
    fileCount,
  };
}

function extractAutomationMessage(
  msg: Snapshot<ConversationMessage>,
): IndexedAutomationMessage | null {
  if (msg.child) return null;
  if (msg.status === "failed" || msg.status === "canceled") return null;
  if (msg.guidance?.outcome === "CONVERSATION_GUIDANCE_OUTCOME_REQUEUED") return null;

  const isMixedNotice = msg.notice?.noticeKind === "thread_input";
  if (msg.role !== "user" && !isMixedNotice) return null;
  if (msg.role === "user" && msg.notice) return null;

  const input = msg.input ?? msg.notice?.input;
  if (!input) return null;
  const origin = input.inputOrigin?.trim().toLowerCase() ?? "";
  const inputId = input.inputId?.trim() ?? "";
  const isAutomation =
    origin === "automation" || inputId.startsWith(AUTOMATION_RUN_INPUT_PREFIX);
  if (!isAutomation) return null;

  return {
    messageId: msg.id,
    runId: msg.runId,
    inputId,
    createdAtMs: messageTimestampMs(msg),
    title: input.inputTitle?.trim() ?? "",
  };
}

function pickCandidateForMilestone<T extends { readonly createdAtMs: number }>(
  candidates: readonly T[],
  milestoneCreatedAt: string,
): T | undefined {
  if (candidates.length === 0) return undefined;
  if (candidates.length === 1) return candidates[0];
  const milestoneMs = milestoneCreatedAt ? Date.parse(milestoneCreatedAt) : Number.NaN;
  if (Number.isFinite(milestoneMs)) {
    let best: T | undefined;
    for (const candidate of candidates) {
      if (candidate.createdAtMs > 0 && candidate.createdAtMs <= milestoneMs + 2000) {
        if (!best || candidate.createdAtMs >= best.createdAtMs) {
          best = candidate;
        }
      }
    }
    if (best) return best;
  }
  return candidates[0];
}

type RunLink = Snapshot<RouterRunTaskLink>;
type OwnerPromptMilestone = Pick<
  MatterMilestone,
  "sourceInputId" | "sourceRunId" | "taskThreadId" | "taskRunIds" | "createdAt"
>;

interface IndexedDispatch {
  readonly order: number;
  readonly link: RunLink;
}

interface OwnerPromptIndex {
  readonly matterId: string;
  readonly messagesById: ReadonlyMap<string, Snapshot<ConversationMessage>>;
  readonly ownerByInputId: ReadonlyMap<string, IndexedOwnerMessage>;
  readonly ownerByRunId: ReadonlyMap<string, readonly IndexedOwnerMessage[]>;
  readonly dispatchesByTaskAndTaskRunId: ReadonlyMap<string, ReadonlyMap<string, readonly IndexedDispatch[]>>;
  readonly joinedDispatchesByTask: ReadonlyMap<string, readonly IndexedDispatch[]>;
  readonly joinedDispatchesByTaskAndRouterRun: ReadonlyMap<string, ReadonlyMap<string, readonly IndexedDispatch[]>>;
  readonly joinedDispatchesByTaskAndFirstReportRun: ReadonlyMap<
    string,
    ReadonlyMap<string, readonly IndexedDispatch[]>
  >;
  readonly reportsByTaskAndOriginRun: ReadonlyMap<string, ReadonlyMap<string, readonly RunLink[]>>;
  readonly nonDispatchByTaskAndOriginRun: ReadonlyMap<string, ReadonlyMap<string, readonly RunLink[]>>;
  readonly namedLinkByOriginInputId: ReadonlyMap<string, RunLink>;
  readonly nonDispatchRouterRunIds: ReadonlySet<string>;
  /** Question cards by the input the owner answered them with. */
  readonly answersByInputId: ReadonlyMap<string, Snapshot<AssistantReply>>;
  readonly matterIdsByInputId: ReadonlyMap<string, readonly string[]>;
  /** How many steps the timeline has for each Task. */
  readonly stepCountByTaskId: ReadonlyMap<string, number>;
}

interface CollectedOwnerPrompts {
  readonly prompts: MilestoneOwnerEntry[];
  /** Sentences whose dispatch names a Run this milestone holds. */
  readonly ranHere: Set<string>;
}

/** The ID a linked sentence is listed under: its message, or the question card it answered. */
function linkedPromptId(link: RunLink, index: OwnerPromptIndex): string {
  const answered = link.originInputId ? index.answersByInputId.get(link.originInputId) : undefined;
  return answered ? `${QUESTION_PREFIX}${answered.id}` : (link.originMessageId ?? "");
}

/**
 * The owner's sentences behind one milestone, newest first. The server folds several dispatches into a
 * milestone but names only the last one's source, so the others are read back from the run links.
 *
 * A sentence counts only when IDs tie it to a Router Run that itself dispatched to this milestone. What
 * the assistant sent on its own after a report traces back to an older sentence, and adds none here.
 */
function collectOwnerPrompts(
  milestone: OwnerPromptMilestone,
  index: OwnerPromptIndex,
): CollectedOwnerPrompts {
  const { sourceInputId, sourceRunId, taskThreadId } = milestone;
  const found = new Map<string, MilestoneOwnerEntry>();
  const ranHere = new Set<string>();
  const addMessage = (owner: IndexedOwnerMessage) => {
    if (found.has(owner.messageId)) return;
    found.set(owner.messageId, {
      messageId: owner.messageId,
      kind: owner.kind,
      text: owner.text,
      imageCount: owner.imageCount,
      fileCount: owner.fileCount,
      saidAtMs: owner.createdAtMs,
      locateMessageId: owner.messageId,
    });
  };
  const addAnswer = (reply: Snapshot<AssistantReply>) => {
    const id = `${QUESTION_PREFIX}${reply.id}`;
    const text = normalizePromptText(reply.question?.answerText ?? "");
    if (!text || found.has(id)) return;
    found.set(id, {
      messageId: id,
      kind: "text",
      text,
      imageCount: 0,
      fileCount: 0,
      saidAtMs: Date.parse(reply.question?.resolvedAt || milestone.createdAt) || 0,
      locateMessageId: id,
    });
  };
  const addNamed = (link: RunLink, dispatch: RunLink | undefined) => {
    const answered = link.originInputId ? index.answersByInputId.get(link.originInputId) : undefined;
    if (answered) {
      addAnswer(answered);
      return;
    }
    const id = link.originMessageId;
    if (!id || found.has(id)) return;
    const message = index.messagesById.get(id);
    const owner = message ? extractOwnerMessage(message, true) : null;
    if (owner) {
      addMessage(owner);
      return;
    }
    // An option picked on a question card is named by the card's reference, not by a message of the owner's.
    const unconfirmed = message
      ? message.reference?.refKind !== ROUTER_REPLY_REF_KIND
      : id.startsWith(AUTOMATION_RUN_INPUT_PREFIX) || id.startsWith(CHANNEL_INPUT_PREFIX);
    if (unconfirmed) return;
    const text = normalizePromptText(link.originPromptExcerpt ?? "");
    if (!text) return;
    const roundMessageId = dispatch?.messageId ?? "";
    found.set(id, {
      messageId: id,
      kind: "text",
      text,
      imageCount: 0,
      fileCount: 0,
      saidAtMs: Date.parse(dispatch?.createdAt || milestone.createdAt) || 0,
      locateMessageId: index.messagesById.has(roundMessageId) ? roundMessageId : "",
    });
  };

  const reportsByOriginRun = index.reportsByTaskAndOriginRun.get(taskThreadId);
  const taskRunIds = new Set(milestone.taskRunIds);
  const matchedDispatches = new Map<number, RunLink>();
  const dispatchesByRun = index.dispatchesByTaskAndTaskRunId.get(taskThreadId);
  if (dispatchesByRun) {
    for (const runId of taskRunIds) {
      const list = dispatchesByRun.get(runId);
      if (!list) continue;
      for (const entry of list) matchedDispatches.set(entry.order, entry.link);
    }
  }
  if (index.stepCountByTaskId.get(taskThreadId) === 1) {
    for (const entry of index.joinedDispatchesByTask.get(taskThreadId) ?? []) {
      matchedDispatches.set(entry.order, entry.link);
    }
  } else {
    if (sourceRunId) {
      for (const entry of index.joinedDispatchesByTaskAndRouterRun.get(taskThreadId)?.get(sourceRunId) ?? []) {
        matchedDispatches.set(entry.order, entry.link);
      }
    }
    const joinedByReportRun = index.joinedDispatchesByTaskAndFirstReportRun.get(taskThreadId);
    if (joinedByReportRun) {
      for (const runId of taskRunIds) {
        const list = joinedByReportRun.get(runId);
        if (!list) continue;
        for (const entry of list) {
          if (matchedDispatches.has(entry.order)) continue;
          const own = reportsByOriginRun?.get(entry.link.routerRunId);
          if (own && own.length > 0 && own.every((report) => taskRunIds.has(report.taskRunId))) {
            matchedDispatches.set(entry.order, entry.link);
          }
        }
      }
    }
  }
  const dispatches = [...matchedDispatches.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, link]) => link);

  const sourceDispatch = dispatches.find((link) => link.routerRunId === sourceRunId);
  let sourceSettled = false;
  if (sourceInputId) {
    const direct = index.ownerByInputId.get(sourceInputId);
    const answered = index.answersByInputId.get(sourceInputId);
    const named = index.namedLinkByOriginInputId.get(sourceInputId);
    if (direct) addMessage(direct);
    else if (answered) addAnswer(answered);
    else if (named) addNamed(named, sourceDispatch);
    sourceSettled =
      found.size > 0 && (Boolean(answered) || (direct?.runId ?? named?.originRunId) === sourceRunId);
  }

  const addRound = (routerRunId: string, dispatch: RunLink | undefined) => {
    const own = reportsByOriginRun?.get(routerRunId) ?? [];
    const exact = dispatch?.taskRunId
      ? own.filter((report) => report.taskRunId === dispatch.taskRunId)
      : [];
    const sameSentence =
      own.length > 0 && own.every((report) => report.originMessageId === own[0]!.originMessageId);
    const named = exact.length > 0 ? exact : sameSentence ? own : [];
    for (const report of named) {
      addNamed(report, dispatch);
      if (dispatch?.taskRunId) ranHere.add(linkedPromptId(report, index));
    }
    if (own.length > 0 || (routerRunId === sourceRunId && sourceSettled)) return;
    // Nothing names the sentence yet: it is certain only when the round could have acted on nothing else.
    if (index.nonDispatchRouterRunIds.has(routerRunId)) return;
    const candidates = (index.ownerByRunId.get(routerRunId) ?? []).filter((owner) => {
      const matterIds = index.matterIdsByInputId.get(owner.inputId);
      return !matterIds?.length || !index.matterId || matterIds.includes(index.matterId);
    });
    if (candidates.length !== 1) return;
    addMessage(candidates[0]!);
    if (dispatch?.taskRunId) ranHere.add(candidates[0]!.messageId);
  };
  if (sourceRunId && !sourceDispatch) addRound(sourceRunId, undefined);
  for (const dispatch of dispatches) addRound(dispatch.routerRunId, dispatch);

  return { prompts: [...found.values()].sort((a, b) => b.saidAtMs - a.saidAtMs), ranHere };
}

type OwnerPromptStep = OwnerPromptMilestone &
  Pick<
    MatterMilestone,
    "id" | "kind" | "status" | "replyExcerpt" | "files" | "fileCount" | "webPreviews" | "pullRequests"
  >;

function isEmptyMarker(step: OwnerPromptStep): boolean {
  return (
    step.status === "complete" &&
    step.taskRunIds.length === 0 &&
    !step.replyExcerpt &&
    step.files.length === 0 &&
    step.fileCount === 0 &&
    step.webPreviews.length === 0 &&
    step.pullRequests.length === 0
  );
}

/**
 * Settles sentences that several steps of one Task name. Sentences that joined one Run each leave a step
 * behind, but only one step holds that Run and its result, so the sentence belongs there.
 */
function resolveOwnerPromptOrigins(
  milestones: readonly OwnerPromptStep[],
  index: OwnerPromptIndex,
): ReadonlyMap<string, MilestoneOrigin> {
  const steps = milestones
    .filter((milestone) => milestone.kind === "task_step")
    .map((milestone, order) => ({ order, milestone, ...collectOwnerPrompts(milestone, index) }));
  type Step = (typeof steps)[number];

  const stepsByTaskRunKey = new Map<string, Step[]>();
  for (const step of steps) {
    const { taskThreadId, taskRunIds } = step.milestone;
    if (taskRunIds.length === 0) continue;
    for (const runId of taskRunIds) {
      const key = `${taskThreadId}\0${runId}`;
      const list = stepsByTaskRunKey.get(key);
      if (list) list.push(step);
      else stepsByTaskRunKey.set(key, [step]);
    }
  }

  // The dispatch may be on an older page while the report that names both the sentence and its Run is here.
  // Steps run newest first, so the last match is the earliest Run: later ones are the assistant's follow-ups.
  for (const step of steps) {
    const { taskThreadId, sourceRunId, taskRunIds } = step.milestone;
    if (!sourceRunId || taskRunIds.length > 0) continue;
    const taskNonDispatches = index.nonDispatchByTaskAndOriginRun.get(taskThreadId)?.get(sourceRunId);
    if (!taskNonDispatches?.length) continue;
    for (const prompt of step.prompts) {
      let target: Step | undefined;
      let alreadyRan = false;
      for (const link of taskNonDispatches) {
        if (linkedPromptId(link, index) !== prompt.messageId) continue;
        const matchedSteps = stepsByTaskRunKey.get(`${taskThreadId}\0${link.taskRunId}`);
        if (!matchedSteps) continue;
        for (const match of matchedSteps) {
          if (match.ranHere.has(prompt.messageId)) {
            alreadyRan = true;
            break;
          }
          if (!target || match.order > target.order) {
            target = match;
          }
        }
        if (alreadyRan) break;
      }
      if (!target || alreadyRan) continue;
      target.ranHere.add(prompt.messageId);
      if (target.prompts.some((known) => known.messageId === prompt.messageId)) continue;
      target.prompts.push(prompt);
      target.prompts.sort((a, b) => b.saidAtMs - a.saidAtMs);
    }
  }

  const latestStepByTask = new Map<string, Step>();
  for (const step of steps) {
    if (!latestStepByTask.has(step.milestone.taskThreadId)) latestStepByTask.set(step.milestone.taskThreadId, step);
  }
  const holders = new Map<string, Step>();
  const keyOf = (step: Step, prompt: MilestoneOwnerEntry) => `${step.milestone.taskThreadId}:${prompt.messageId}`;
  for (const step of steps) {
    for (const prompt of step.prompts) {
      const key = keyOf(step, prompt);
      const held = holders.get(key);
      if (!held || (step.ranHere.has(prompt.messageId) && !held.ranHere.has(prompt.messageId))) {
        holders.set(key, step);
      }
    }
  }
  const ownPrompts = (step: Step) =>
    step.prompts.filter(
      (prompt) => step.ranHere.has(prompt.messageId) || holders.get(keyOf(step, prompt)) === step,
    );

  const result = new Map<string, MilestoneOrigin>();
  for (const step of steps) {
    const own = ownPrompts(step);
    if (own.length > 0) {
      result.set(step.milestone.id, {
        kind: "owner_prompt",
        groupKey: `owner:${own[0]!.messageId}`,
        prompts: own,
      });
    } else if (step.prompts.length > 0 && step.milestone.taskRunIds.length === 0) {
      // Nothing ran for this step: it folds into the one that did its work.
      const holder = holders.get(keyOf(step, step.prompts[0]!))!;
      result.set(step.milestone.id, {
        kind: "owner_prompt",
        groupKey: `owner:${ownPrompts(holder)[0]!.messageId}`,
        prompts: step.prompts,
        ...(isEmptyMarker(step.milestone) && latestStepByTask.get(step.milestone.taskThreadId) !== step
          ? { absorbedBy: holder.milestone.id }
          : {}),
      });
    }
  }
  return result;
}

function usableTaskTitle(raw: string | undefined, taskThreadId: string): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed || trimmed === taskThreadId) return "";
  return trimmed;
}

/**
 * Resolves the real owner message that triggered each task milestone in display
 * order (newest first), using only the already-loaded Matter conversation slice.
 *
 * Rules:
 * - Only `task_step` milestones get an owner prompt line (not `owner_decision`).
 * - Never falls back to task titles, dispatch prompts, or report excerpts.
 * - Excludes automations, assistant/handoff reports, and guest messages.
 * - When one owner message dispatches multiple tasks, it is shown only once
 *   (above the topmost task step triggered by that message).
 */
export function resolveMilestoneOwnerPrompts(
  displayMilestones: readonly Pick<
    MatterMilestone,
    "id" | "kind" | "sourceInputId" | "sourceRunId" | "createdAt"
  >[],
  slice: MatterConversationReply | Snapshot<MatterConversationReply> | null | undefined,
  options?: { readonly deduplicate?: boolean },
): ReadonlyMap<string, MilestoneOwnerPrompt> {
  const deduplicate = options?.deduplicate ?? true;
  const result = new Map<string, MilestoneOwnerPrompt>();
  if (!displayMilestones.length || !slice?.segments?.length) return result;

  const byInputId = new Map<string, IndexedOwnerMessage>();
  const byRunId = new Map<string, IndexedOwnerMessage[]>();
  const seenIndexedMessageIds = new Set<string>();

  for (const segment of slice.segments) {
    for (const msg of segment.messages) {
      if (!msg.id || seenIndexedMessageIds.has(msg.id)) continue;
      const extracted = extractOwnerMessage(msg);
      if (!extracted) continue;
      seenIndexedMessageIds.add(msg.id);
      if (extracted.inputId) byInputId.set(extracted.inputId, extracted);
      byInputId.set(extracted.messageId, extracted);
      if (extracted.runId) {
        const list = byRunId.get(extracted.runId);
        if (list) list.push(extracted);
        else byRunId.set(extracted.runId, [extracted]);
      }
    }
  }

  if (byInputId.size === 0 && byRunId.size === 0) return result;

  const shownMessageIds = new Set<string>();
  for (const milestone of displayMilestones) {
    if (milestone.kind !== "task_step") continue;
    let matched: IndexedOwnerMessage | undefined;
    if (milestone.sourceInputId) {
      matched = byInputId.get(milestone.sourceInputId);
    }
    if (!matched && milestone.sourceRunId) {
      const candidates = byRunId.get(milestone.sourceRunId);
      if (candidates) {
        matched = pickCandidateForMilestone(candidates, milestone.createdAt);
      }
    }
    if (!matched) continue;
    if (deduplicate) {
      if (shownMessageIds.has(matched.messageId)) continue;
      shownMessageIds.add(matched.messageId);
    }
    result.set(milestone.id, {
      messageId: matched.messageId,
      kind: matched.kind,
      text: matched.text,
      imageCount: matched.imageCount,
      fileCount: matched.fileCount,
    });
  }

  return result;
}

/**
 * Resolves the explicit origin of each `task_step` milestone from already-loaded
 * Matter data (conversation slice + known tasks), without guessing by title/time
 * or issuing extra requests:
 *
 * 1. `owner_prompt`: every sentence of the owner's that was dispatched into the step.
 * 2. `automation`: scheduled/automation input (`inputOrigin === "automation"` or `automation-run-*`).
 * 3. `continue_previous`: same task continued by a report-triggered Router run (`dispatchKind === "continue"` or self-report).
 * 4. `after_task`: new task dispatched in a Router run triggered solely by one other task's report/question,
 *    when that predecessor task's title is already known.
 *
 * Ambiguous or unavailable origins are omitted.
 */
export function resolveMilestoneOrigins(
  displayMilestones: readonly (OwnerPromptStep & Pick<MatterMilestone, "title">)[],
  slice: MatterConversationReply | Snapshot<MatterConversationReply> | null | undefined,
  tasksById?: ReadonlyMap<string, { readonly title?: string }>,
): ReadonlyMap<string, MilestoneOrigin> {
  const result = new Map<string, MilestoneOrigin>();
  if (!displayMilestones.length || !slice?.segments?.length) return result;

  const ownerByInputId = new Map<string, IndexedOwnerMessage>();
  const ownerByRunId = new Map<string, IndexedOwnerMessage[]>();
  const automationByInputId = new Map<string, IndexedAutomationMessage>();
  const automationByRunId = new Map<string, IndexedAutomationMessage[]>();
  const linksByRouterRunId = new Map<string, Snapshot<RouterRunTaskLink>[]>();
  const dispatchLinksByTaskRunId = new Map<string, Snapshot<RouterRunTaskLink>[]>();
  const taskTitleById = new Map<string, string>();
  const messagesById = new Map<string, Snapshot<ConversationMessage>>();
  const matterIdsByInputId = new Map<string, readonly string[]>();
  const dispatchesByTaskAndTaskRunId = new Map<string, Map<string, IndexedDispatch[]>>();
  const joinedDispatchesByTask = new Map<string, IndexedDispatch[]>();
  const joinedDispatchesByTaskAndRouterRun = new Map<string, Map<string, IndexedDispatch[]>>();
  const joinedDispatchesByTaskAndFirstReportRun = new Map<string, Map<string, IndexedDispatch[]>>();
  const reportsByTaskAndOriginRun = new Map<string, Map<string, RunLink[]>>();
  const nonDispatchByTaskAndOriginRun = new Map<string, Map<string, RunLink[]>>();
  const namedLinkByOriginInputId = new Map<string, RunLink>();
  const nonDispatchRouterRunIds = new Set<string>();
  const answersByInputId = new Map<string, Snapshot<AssistantReply>>();
  const stepCountByTaskId = new Map<string, number>();
  const ownerPromptIndex: OwnerPromptIndex = {
    matterId: slice.matterId,
    messagesById,
    ownerByInputId,
    ownerByRunId,
    dispatchesByTaskAndTaskRunId,
    joinedDispatchesByTask,
    joinedDispatchesByTaskAndRouterRun,
    joinedDispatchesByTaskAndFirstReportRun,
    reportsByTaskAndOriginRun,
    nonDispatchByTaskAndOriginRun,
    namedLinkByOriginInputId,
    nonDispatchRouterRunIds,
    answersByInputId,
    matterIdsByInputId,
    stepCountByTaskId,
  };
  let linkOrder = 0;

  if (tasksById) {
    for (const [taskId, task] of tasksById) {
      const title = usableTaskTitle(task.title, taskId);
      if (title) taskTitleById.set(taskId, title);
    }
  }

  for (const segment of slice.segments) {
    for (const msg of segment.messages) {
      if (!msg.id || messagesById.has(msg.id)) continue;
      messagesById.set(msg.id, msg);

      const owner = extractOwnerMessage(msg, true);
      if (owner) {
        if (owner.inputId) ownerByInputId.set(owner.inputId, owner);
        ownerByInputId.set(owner.messageId, owner);
        if (owner.runId) {
          const list = ownerByRunId.get(owner.runId);
          if (list) list.push(owner);
          else ownerByRunId.set(owner.runId, [owner]);
        }
        continue;
      }

      const automation = extractAutomationMessage(msg);
      if (automation) {
        if (automation.inputId) automationByInputId.set(automation.inputId, automation);
        automationByInputId.set(automation.messageId, automation);
        if (automation.runId) {
          const list = automationByRunId.get(automation.runId);
          if (list) list.push(automation);
          else automationByRunId.set(automation.runId, [automation]);
        }
      }
    }

    for (const handoff of segment.context?.handoffs ?? []) {
      if (!handoff.taskThreadId || taskTitleById.has(handoff.taskThreadId)) continue;
      const title =
        usableTaskTitle(handoff.title, handoff.taskThreadId) ||
        usableTaskTitle(handoff.initialTitle, handoff.taskThreadId);
      if (title) taskTitleById.set(handoff.taskThreadId, title);
    }

    for (const [inputId, matterIds] of Object.entries(segment.context?.inputMattersByInputId ?? {})) {
      matterIdsByInputId.set(inputId, matterIds);
    }

    for (const reply of segment.context?.replies ?? []) {
      const question = reply.question;
      if (question?.decisionState === "replied" && question.responseInputId) {
        answersByInputId.set(question.responseInputId, reply);
      }
    }

    for (const link of segment.context?.runLinks ?? []) {
      const order = linkOrder;
      linkOrder += 1;
      const taskKey = link.taskThreadId ?? "";
      if (link.originInputId && link.originMessageId && !namedLinkByOriginInputId.has(link.originInputId)) {
        namedLinkByOriginInputId.set(link.originInputId, link);
      }
      if (link.relation === "dispatch") {
        if (link.routerRunId) {
          const entry: IndexedDispatch = { order, link };
          if (link.taskRunId) {
            let byRun = dispatchesByTaskAndTaskRunId.get(taskKey);
            if (!byRun) {
              byRun = new Map();
              dispatchesByTaskAndTaskRunId.set(taskKey, byRun);
            }
            const list = byRun.get(link.taskRunId);
            if (list) list.push(entry);
            else byRun.set(link.taskRunId, [entry]);
          } else {
            const joinedList = joinedDispatchesByTask.get(taskKey);
            if (joinedList) joinedList.push(entry);
            else joinedDispatchesByTask.set(taskKey, [entry]);

            let byRouterRun = joinedDispatchesByTaskAndRouterRun.get(taskKey);
            if (!byRouterRun) {
              byRouterRun = new Map();
              joinedDispatchesByTaskAndRouterRun.set(taskKey, byRouterRun);
            }
            const byRouterList = byRouterRun.get(link.routerRunId);
            if (byRouterList) byRouterList.push(entry);
            else byRouterRun.set(link.routerRunId, [entry]);
          }
        }
      } else {
        if (link.routerRunId) {
          nonDispatchRouterRunIds.add(link.routerRunId);
        }
        if (link.originRunId) {
          let byOriginRun = nonDispatchByTaskAndOriginRun.get(taskKey);
          if (!byOriginRun) {
            byOriginRun = new Map();
            nonDispatchByTaskAndOriginRun.set(taskKey, byOriginRun);
          }
          const nonDispatchList = byOriginRun.get(link.originRunId);
          if (nonDispatchList) nonDispatchList.push(link);
          else byOriginRun.set(link.originRunId, [link]);

          if (link.originMessageId) {
            let reportsByRun = reportsByTaskAndOriginRun.get(taskKey);
            if (!reportsByRun) {
              reportsByRun = new Map();
              reportsByTaskAndOriginRun.set(taskKey, reportsByRun);
            }
            const reportList = reportsByRun.get(link.originRunId);
            if (reportList) reportList.push(link);
            else reportsByRun.set(link.originRunId, [link]);
          }
        }
      }
      if (link.routerRunId) {
        const list = linksByRouterRunId.get(link.routerRunId);
        if (list) list.push(link);
        else linksByRouterRunId.set(link.routerRunId, [link]);
      }
      if (link.relation === "dispatch" && link.taskRunId) {
        const list = dispatchLinksByTaskRunId.get(link.taskRunId);
        if (list) list.push(link);
        else dispatchLinksByTaskRunId.set(link.taskRunId, [link]);
      }
    }
  }

  for (const [taskKey, joinedList] of joinedDispatchesByTask) {
    const reportsByOriginRun = reportsByTaskAndOriginRun.get(taskKey);
    if (!reportsByOriginRun) continue;
    let byFirstReportRun = joinedDispatchesByTaskAndFirstReportRun.get(taskKey);
    for (const entry of joinedList) {
      const own = reportsByOriginRun.get(entry.link.routerRunId);
      if (!own?.length) continue;
      if (!byFirstReportRun) {
        byFirstReportRun = new Map();
        joinedDispatchesByTaskAndFirstReportRun.set(taskKey, byFirstReportRun);
      }
      const firstRunId = own[0]!.taskRunId;
      const list = byFirstReportRun.get(firstRunId);
      if (list) list.push(entry);
      else byFirstReportRun.set(firstRunId, [entry]);
    }
  }

  for (const milestone of displayMilestones) {
    if (milestone.kind !== "task_step" || !milestone.taskThreadId) continue;
    stepCountByTaskId.set(
      milestone.taskThreadId,
      (stepCountByTaskId.get(milestone.taskThreadId) ?? 0) + 1,
    );
    if (taskTitleById.has(milestone.taskThreadId)) continue;
    const title = usableTaskTitle(milestone.title, milestone.taskThreadId);
    if (title) taskTitleById.set(milestone.taskThreadId, title);
  }

  const ownerPromptOrigins = resolveOwnerPromptOrigins(displayMilestones, ownerPromptIndex);

  for (const milestone of displayMilestones) {
    if (milestone.kind !== "task_step") continue;

    // 1. The owner's own sentences, whatever the assistant added to the same step
    const ownerOrigin = ownerPromptOrigins.get(milestone.id);
    if (ownerOrigin) {
      result.set(milestone.id, ownerOrigin);
      continue;
    }

    // 2. Automation trigger
    let automationMatch: IndexedAutomationMessage | undefined;
    if (milestone.sourceInputId) {
      automationMatch = automationByInputId.get(milestone.sourceInputId);
    }
    if (!automationMatch && milestone.sourceRunId) {
      const candidates = automationByRunId.get(milestone.sourceRunId);
      if (candidates) {
        automationMatch = pickCandidateForMilestone(candidates, milestone.createdAt);
      }
    }
    if (automationMatch) {
      result.set(milestone.id, {
        kind: "automation",
        groupKey: `automation:${automationMatch.messageId}`,
        messageId: automationMatch.messageId,
        title: automationMatch.title,
      });
      continue;
    }

    // 3 & 4. Report-triggered continuation or follow-up task via runLinks
    let routerRunId = milestone.sourceRunId || "";
    if (!routerRunId && milestone.taskThreadId && milestone.taskRunIds?.length) {
      for (const taskRunId of milestone.taskRunIds) {
        const matched = dispatchLinksByTaskRunId
          .get(taskRunId)
          ?.find((link) => link.taskThreadId === milestone.taskThreadId && link.routerRunId);
        if (matched?.routerRunId) {
          routerRunId = matched.routerRunId;
          break;
        }
      }
    }
    if (!routerRunId || !milestone.taskThreadId) continue;

    const runLinks = linksByRouterRunId.get(routerRunId);
    if (!runLinks?.length) continue;

    const reportTaskIds = new Set<string>();
    for (const link of runLinks) {
      if ((link.relation === "report" || link.relation === "question") && link.taskThreadId) {
        reportTaskIds.add(link.taskThreadId);
      }
    }
    if (reportTaskIds.size === 0) continue;

    const taskRunSet = milestone.taskRunIds?.length ? new Set(milestone.taskRunIds) : null;
    let matchingDispatches = runLinks.filter(
      (link) =>
        link.relation === "dispatch" &&
        link.taskThreadId === milestone.taskThreadId &&
        (!taskRunSet || !link.taskRunId || taskRunSet.has(link.taskRunId)),
    );
    if (matchingDispatches.length === 0) {
      matchingDispatches = runLinks.filter(
        (link) => link.relation === "dispatch" && link.taskThreadId === milestone.taskThreadId,
      );
    }
    if (matchingDispatches.length === 0) continue;

    const isSameTaskContinuation =
      matchingDispatches.some((link) => link.dispatchKind === "continue") ||
      (reportTaskIds.size === 1 && reportTaskIds.has(milestone.taskThreadId));
    if (isSameTaskContinuation) {
      result.set(milestone.id, {
        kind: "continue_previous",
        groupKey: `continue:${routerRunId}:${milestone.taskThreadId}`,
        taskThreadId: milestone.taskThreadId,
      });
      continue;
    }

    if (reportTaskIds.size === 1) {
      const [prevTaskId] = reportTaskIds;
      if (prevTaskId && prevTaskId !== milestone.taskThreadId) {
        const prevTitle = taskTitleById.get(prevTaskId);
        if (prevTitle) {
          result.set(milestone.id, {
            kind: "after_task",
            groupKey: `after_task:${routerRunId}:${prevTaskId}`,
            taskThreadId: prevTaskId,
            taskTitle: prevTitle,
          });
        }
      }
    }
  }

  return result;
}
