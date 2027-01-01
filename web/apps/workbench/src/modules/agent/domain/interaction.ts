import { t } from "../../../i18n";
import type { ConversationMessage, Interaction, InteractionForm, QuestionAnswer, Thread } from "./models";

export type InteractionView =
  | { kind: "choice"; title: string; options: InteractionForm["options"] }
  | { kind: "questions"; title: string; questions: InteractionForm["questions"] }
  | { kind: "unsupported"; reason: string };

/** How a pending interaction is presented; an incomplete form is never guessed at. */
export function interactionView(form: InteractionForm): InteractionView {
  switch (form.kind) {
    case "INTERACTION_KIND_APPROVAL":
      return form.options.length
        ? { kind: "choice", title: form.title || t("agent.interaction.approvalTitle"), options: approvalOptions(form) }
        : { kind: "unsupported", reason: t("agent.interaction.approvalNoOptions") };
    case "INTERACTION_KIND_QUESTION":
      if (!form.questions.length)
        return { kind: "unsupported", reason: t("agent.interaction.questionNoQuestions") };
      return form.questions.every((question) => question.id && question.title)
        ? { kind: "questions", title: t("agent.interaction.questionTitle"), questions: form.questions }
        : { kind: "unsupported", reason: t("agent.interaction.questionInvalid") };
    default:
      return { kind: "unsupported", reason: t("agent.interaction.unsupportedFormat") };
  }
}

/**
 * The choices of an approval in the user's language. Agents name them in English, but the ids of
 * the common ones are fixed; any other choice keeps the Agent's own label.
 */
function approvalOptions(form: InteractionForm): InteractionForm["options"] {
  const hasDeny = form.options.some((option) => option.optionId === "deny");
  const label = (option: InteractionForm["options"][number]): string => {
    switch (option.optionId) {
      case "approve":
        return t("agent.interaction.allowOnce");
      case "approve_for_session":
        return t("agent.interaction.allowSession");
      case "approve_always":
        return t("agent.interaction.allowAlways");
      case "deny":
        return t("agent.interaction.denyOnce");
      case "cancel":
        return hasDeny ? t("common.actions.cancel") : t("agent.interaction.denyOnce");
      default:
        return option.label;
    }
  };
  return form.options.map((option) => ({ ...option, label: label(option) }));
}

export function answered(answer: QuestionAnswer | undefined): boolean {
  return !!answer && (answer.optionIds.length > 0 || answer.text.trim() !== "");
}

/** Whether a request of a voice call is at work, not waiting for the user's choice. */
export function voiceRequestWorks({ thread, interactions }: {
  readonly thread: Pick<Thread, "voiceRequestActive">;
  readonly interactions: readonly Pick<Interaction, "status" | "fromVoiceCall">[];
}): boolean {
  return Boolean(thread.voiceRequestActive) &&
    !interactions.some((interaction) => interaction.fromVoiceCall && interaction.status === "pending");
}

/** Where the card of an Agent's question is found, both while it is open and once it is settled. */
export function interactionAttachmentId(interactionId: string): string {
  return `interaction:${interactionId}`;
}

export interface SettledInteractionAnchor {
  readonly id: string;
  readonly runId: string;
  readonly interaction: Interaction;
  /** Ordinal of the last message before the question, 0 before every message; absent puts it at the end of its Run. */
  readonly anchorOrdinal?: number;
}

/**
 * Places each settled question after what its Run had written when the Agent asked. The Run of a
 * voice call is not in the conversation, so its question goes after whatever had been said by then.
 */
export function projectSettledInteractions(
  interactions: readonly Interaction[],
  messages: readonly Pick<ConversationMessage, "runId" | "createdAtUnixMs" | "ordinal">[],
): readonly SettledInteractionAnchor[] {
  const settled = interactions.filter((interaction) => interaction.status !== "pending" && interaction.runId);
  if (settled.length === 0) return [];
  const messagesByRun = new Map<string, { readonly at: number; readonly ordinal: number }[]>(
    settled.map((interaction) => [interaction.runId, []]),
  );
  const all: { readonly at: number; readonly ordinal: number }[] = [];
  for (const message of messages) {
    const entry = { at: Number(message.createdAtUnixMs), ordinal: Number(message.ordinal) };
    all.push(entry);
    messagesByRun.get(message.runId)?.push(entry);
  }
  return settled.map((interaction) => {
    const openedAt = Number(interaction.openedAtUnixMs ?? 0);
    let anchorOrdinal = 0;
    for (const { at, ordinal } of interaction.fromVoiceCall ? all : messagesByRun.get(interaction.runId)!) {
      if (at > 0 && at <= openedAt && ordinal > anchorOrdinal) anchorOrdinal = ordinal;
    }
    return {
      id: interactionAttachmentId(interaction.id),
      runId: interaction.runId,
      interaction,
      // There is no Run to fall back to for a voice call: a question asked before any message goes first.
      ...(anchorOrdinal > 0 || interaction.fromVoiceCall ? { anchorOrdinal } : {}),
    };
  });
}

/** What the user chose or wrote, question by question; an approval counts as one question. */
export interface InteractionReceipt {
  readonly prompt: string;
  readonly options: readonly { readonly id: string; readonly label: string; readonly description?: string }[];
  readonly pickedIds: readonly string[];
  readonly writtenAnswer: string;
}

export function interactionReceipts(interaction: Pick<Interaction, "form" | "answer">): readonly InteractionReceipt[] {
  const answer = interaction.answer?.answer;
  if (interaction.form.kind === "INTERACTION_KIND_APPROVAL") {
    return [{
      prompt: interaction.form.title,
      options: approvalOptions(interaction.form).map((option) => ({ id: option.optionId, label: option.label })),
      pickedIds: answer && "optionId" in answer ? [answer.optionId] : [],
      writtenAnswer: "",
    }];
  }
  const byQuestionId = answer && "questions" in answer ? answer.questions.byQuestionId : {};
  return interaction.form.questions.map((question) => ({
    prompt: question.title,
    options: question.options,
    pickedIds: byQuestionId[question.id]?.optionIds ?? [],
    writtenAnswer: byQuestionId[question.id]?.text?.trim() ?? "",
  }));
}
