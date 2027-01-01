import type { AgentHandoff, HandoffQuestion, RouterRunTaskLink } from "../../handoffs/contract";
import type { DokodTranslateFn } from "../../../i18n";
import type { RouterReply } from "../contract";
import { cardQuote } from "../../../shared/chat/cardQuote";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";

export function plainQuestionSummary(prompt: string): string {
  const plain = stripMarkdownForPlainText(prompt, { stripFencedCode: false }) || prompt;
  return plain.replace(/\s+/gu, " ").trim();
}

export interface QuestionCardQuoteLabels {
  /** Before a picked preset option. */
  readonly selectedPrefix: string;
  /** Before an answer the owner wrote. */
  readonly answerPrefix: string;
  readonly dismissed: string;
}

/**
 * What a reply to a question card quotes. A quote is context: whether the message also answers a
 * pending question is for the Router to judge.
 */
export function questionCardQuote({
  question,
  taskTitle,
  answer,
  answerOptionId,
  labels,
}: {
  readonly question: HandoffQuestion;
  readonly taskTitle?: string;
  readonly answer?: string;
  /** The preset option the owner picked; without a match the answer is their own words. */
  readonly answerOptionId?: string;
  readonly labels: QuestionCardQuoteLabels;
}): string {
  const cleanTaskTitle = taskTitle?.replace(/\s+/gu, " ").trim() ?? "";
  const title = question.title?.trim() ?? "";
  const background = title ? (question.background?.trim() ?? "") : "";
  const promptSummary = plainQuestionSummary(title || question.prompt);
  const backgroundSummary = background ? plainQuestionSummary(background) : "";
  const isDismissed = !question.pending && question.decisionState === "dismissed";
  const resolvedAnswer = plainQuestionSummary(answer?.trim() || question.answerText?.trim() || "");
  const optionId = answerOptionId || question.answerOptionId;
  const picked = Boolean(optionId) && question.options.some((option) => option.id === optionId);
  const answerPrefix = picked ? labels.selectedPrefix : labels.answerPrefix;

  const parts: string[] = [];
  if (promptSummary) parts.push(promptSummary);
  if (question.pending) {
    if (backgroundSummary) parts.push(backgroundSummary);
    if (question.options.length > 0) {
      const optionLabels = question.options
        .map((opt) => plainQuestionSummary(opt.label))
        .filter(Boolean);
      if (optionLabels.length > 0) {
        parts.push(optionLabels.join(" / "));
      }
    }
  } else if (isDismissed) {
    parts.push(labels.dismissed);
  } else if (resolvedAnswer) {
    parts.push(`${answerPrefix}${resolvedAnswer}`);
  }

  return cardQuote(parts.join("\n") || cleanTaskTitle);
}

export interface QuestionTaskTarget {
  readonly threadId: string;
  readonly title: string;
}

/**
 * Resolves a question card's displayed task title and jump target as a consistent pair.
 * When the reply directly binds to a task, never borrow another task's title from the Run.
 * When a Run links multiple distinct tasks (`runTaskTargets[runId] === null`), avoid pairing
 * an ambiguous Run title or jump target.
 */
export function resolveQuestionTaskBinding(input: {
  readonly replyId: string;
  readonly runId?: string;
  readonly replyTaskTargets: Readonly<Record<string, QuestionTaskTarget>>;
  readonly runTaskTargets: Readonly<Record<string, QuestionTaskTarget | null>>;
  readonly replyTaskTitles: Readonly<Record<string, string>>;
  readonly runTaskTitles: Readonly<Record<string, string>>;
  /** Their title still shows, without a jump. */
  readonly unavailableTaskIds?: ReadonlySet<string>;
}): { readonly taskTitle: string; readonly taskThreadId: string } {
  const jumpable = (threadId: string) => (input.unavailableTaskIds?.has(threadId) ? "" : threadId);
  const directTarget = input.replyTaskTargets[input.replyId];
  if (directTarget) {
    return {
      taskThreadId: jumpable(directTarget.threadId),
      taskTitle: directTarget.title || input.replyTaskTitles[input.replyId] || "",
    };
  }
  const runTarget = input.runId ? input.runTaskTargets[input.runId] : undefined;
  if (runTarget) {
    return {
      taskThreadId: jumpable(runTarget.threadId),
      taskTitle: runTarget.title || input.replyTaskTitles[input.replyId] || "",
    };
  }
  const fallbackRunTitle =
    input.runId && runTarget !== null ? input.runTaskTitles[input.runId] || "" : "";
  return {
    taskThreadId: "",
    taskTitle: input.replyTaskTitles[input.replyId] || fallbackRunTitle,
  };
}

/** The Tasks a Router conversation's Runs and replies belong to, by title and by jump target. */
export function projectConversationTasks({
  threads,
  handoffs,
  dispatches,
  runLinks,
  replies,
  currentThreadId,
}: {
  readonly threads: ReadonlyMap<string, { readonly id: string; readonly title?: string }>;
  readonly handoffs: readonly AgentHandoff[];
  /** The handoffs this conversation sent out itself. */
  readonly dispatches: readonly AgentHandoff[];
  readonly runLinks: readonly RouterRunTaskLink[];
  readonly replies: readonly Pick<RouterReply, "id" | "runId" | "taskThreadId" | "handoffId">[];
  readonly currentThreadId: string;
}) {
  const titleByHandoffId = new Map<string, string>();
  const threadIdByHandoffId = new Map<string, string>();
  const titleByThreadId = new Map<string, string>();
  for (const thread of threads.values()) {
    const title = thread.title?.trim() ?? "";
    if (title) titleByThreadId.set(thread.id, title);
  }
  for (const handoff of handoffs) {
    if (handoff.handoffId && handoff.taskThreadId) {
      threadIdByHandoffId.set(handoff.handoffId, handoff.taskThreadId);
    }
    const liveThreadTitle = handoff.taskThreadId ? titleByThreadId.get(handoff.taskThreadId) ?? "" : "";
    const title = liveThreadTitle || handoff.title.trim();
    if (!title) continue;
    if (handoff.handoffId) titleByHandoffId.set(handoff.handoffId, title);
    if (handoff.taskThreadId) titleByThreadId.set(handoff.taskThreadId, title);
  }
  const runs: Record<string, string> = {};
  const replyTitles: Record<string, string> = {};
  const replyTargets: Record<string, { readonly title: string; readonly threadId: string }> = {};
  const runTargets: Record<string, { readonly title: string; readonly threadId: string } | null> = {};
  const recordRunTarget = (runId: string, threadId: string, title: string) => {
    if (!runId || !threadId || threadId === currentThreadId) return;
    const existing = runTargets[runId];
    if (existing === null) return;
    if (!existing) {
      runTargets[runId] = { threadId, title };
      return;
    }
    if (existing.threadId !== threadId) {
      // Ambiguous multi-task Run: never pair one task's title with another task's ID.
      runTargets[runId] = null;
      return;
    }
    if (!existing.title && title) {
      runTargets[runId] = { threadId, title };
    }
  };
  const linkedThreads: { runId: string; threadId: string; title?: string }[] = [];
  for (const handoff of dispatches) {
    const liveThreadTitle = handoff.taskThreadId ? titleByThreadId.get(handoff.taskThreadId) ?? "" : "";
    const title = liveThreadTitle || handoff.title.trim();
    if (handoff.taskThreadId) {
      if (handoff.sourceRunId) recordRunTarget(handoff.sourceRunId, handoff.taskThreadId, title);
      if (handoff.lastRun?.sourceRunId) recordRunTarget(handoff.lastRun.sourceRunId, handoff.taskThreadId, title);
    }
    if (!title) continue;
    if (handoff.sourceRunId) runs[handoff.sourceRunId] = title;
    if (handoff.lastRun?.sourceRunId) runs[handoff.lastRun.sourceRunId] = title;
  }
  for (const link of runLinks) {
    if (!link.routerRunId || !link.taskThreadId || link.taskThreadId === currentThreadId) {
      continue;
    }
    const title =
      (link.handoffId ? titleByHandoffId.get(link.handoffId) : undefined) ||
      titleByThreadId.get(link.taskThreadId) ||
      "";
    recordRunTarget(link.routerRunId, link.taskThreadId, title);
    linkedThreads.push({
      runId: link.routerRunId,
      threadId: link.taskThreadId,
      ...(title ? { title } : {}),
    });
    if (title && !runs[link.routerRunId]) {
      runs[link.routerRunId] = title;
    }
  }
  for (const reply of replies) {
    const taskThreadId =
      reply.taskThreadId ||
      (reply.handoffId ? threadIdByHandoffId.get(reply.handoffId) : undefined) ||
      "";
    const title =
      (reply.handoffId ? titleByHandoffId.get(reply.handoffId) : undefined) ||
      (taskThreadId ? titleByThreadId.get(taskThreadId) : undefined) ||
      "";
    if (taskThreadId && taskThreadId !== currentThreadId) {
      if (reply.id) replyTargets[reply.id] = { threadId: taskThreadId, title };
      if (reply.runId) recordRunTarget(reply.runId, taskThreadId, title);
    }
    if (reply.runId && taskThreadId && taskThreadId !== currentThreadId) {
      linkedThreads.push({
        runId: reply.runId,
        threadId: taskThreadId,
        ...(title ? { title } : {}),
      });
    }
    if (!title) continue;
    if (reply.runId) runs[reply.runId] = title;
    if (reply.id) replyTitles[reply.id] = title;
  }
  return {
    runTaskTitles: runs,
    replyTaskTitles: replyTitles,
    replyTaskTargets: replyTargets,
    runTaskTargets: runTargets,
    runLinkedThreads: linkedThreads,
  };
}

/** Tasks that cannot be opened: deleted ones, and ones whose conversation does not exist yet. */
export function unavailableTaskThreadIds(
  handoffs: readonly Pick<AgentHandoff, "taskThreadId" | "taskThreadStatus">[],
): ReadonlySet<string> {
  return new Set(
    handoffs
      .filter(({ taskThreadStatus }) => taskThreadStatus === "deleted" || taskThreadStatus === "preparing")
      .map(({ taskThreadId }) => taskThreadId),
  );
}

export function questionCardQuoteLabels(t: DokodTranslateFn): QuestionCardQuoteLabels {
  return {
    selectedPrefix: t("common.handoffs.selectedPrefix"),
    answerPrefix: t("common.handoffs.answerPrefix"),
    dismissed: t("common.handoffs.dismissed"),
  };
}
