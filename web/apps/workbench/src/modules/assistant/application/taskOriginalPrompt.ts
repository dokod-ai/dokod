import type { AssistantWork, TaskOriginalPrompt } from "@dokod/sdk";
import { matchesTaskPromptExcerpt, roundIncludesRun, type TaskOriginalPromptQuery, type TaskPromptRound } from "../../../shared/chat/taskPromptHistory";
import { copyableMessageText } from "../../../shared/chat/conversation";
import type { ConversationMessage } from "../../agent/contract";
import type { AssistantApiPort } from "../ports/assistant";
import { cleanTaskPrompt, cleanTaskReply } from "../domain/homeTaskPeek";

type PromptEvent =
  | { kind: "input"; round: TaskPromptRound; direct: boolean }
  | { kind: "continuation"; runId: string }
  | { kind: "reply"; runId: string; text: string };

export interface HistoryContinuation {
  readonly cursor: string;
  readonly pendingGuidance: readonly TaskPromptRound[];
  readonly events: readonly PromptEvent[];
  readonly handoff?: AssistantWork;
  readonly previewPrompts: Readonly<Record<string, TaskOriginalPrompt>>;
}

export type PromptPage = { rounds: readonly TaskPromptRound[]; history?: undefined } |
  { history: HistoryContinuation; rounds?: undefined };

function ownerInput(message: ConversationMessage) {
  const input = message.input;
  return input && !input.guestSender &&
    (!input.inputOrigin || input.inputOrigin === "cli" || input.inputOrigin === "im" || input.inputOrigin === "inline_html") &&
    !input.content?.some(block => block.inputKind && block.inputKind !== "message");
}

/** Resolve only confirmed user text. Task dialogue supplies identities and reply order. */
export async function readTaskOriginalPrompt(
  api: Pick<AssistantApiPort, "taskHandoff" | "originalPrompts" | "taskDialogue">,
  query: TaskOriginalPromptQuery,
  signal: AbortSignal,
  previous?: HistoryContinuation,
  options?: {
    /** Return the in-memory handoff, `null` if confirmed absent, or `undefined` on cache miss. */
    readonly resolveKnownHandoff?: (threadId: string) => AssistantWork | null | undefined;
    readonly rememberHandoff?: (threadId: string, handoff: AssistantWork | undefined) => void;
  },
): Promise<PromptPage> {
  const { threadId, firstInputId, firstRunId, inputId, runId } = query;
  const activeRunId = query.resultRunId || runId;
  let handoff: AssistantWork | undefined;
  let page: Awaited<ReturnType<typeof api.taskDialogue>>;
  if (previous) {
    handoff = previous.handoff;
    page = await api.taskDialogue(threadId, previous.cursor, signal);
  } else {
    const knownHandoff = options?.resolveKnownHandoff?.(threadId);
    if (knownHandoff !== undefined) {
      handoff = knownHandoff ?? undefined;
      page = await api.taskDialogue(threadId, undefined, signal);
    } else {
      // Fetch handoff metadata and Task dialogue in parallel when not already in memory,
      // instead of blocking conversation load behind a serial /handoff round trip.
      const [fetchedHandoff, fetchedPage] = await Promise.all([
        api.taskHandoff(threadId, signal).then((result) => {
          if (!signal.aborted) options?.rememberHandoff?.(threadId, result);
          return result;
        }),
        api.taskDialogue(threadId, undefined, signal),
      ]);
      handoff = fetchedHandoff;
      page = fetchedPage;
    }
  }
  const messages = page.messages.filter(m => m.threadId === threadId && !m.child?.agentSessionId);
  const isUnopenedRequeued = (m: ConversationMessage) =>
    (m.status === "pending" || m.status === "canceled") &&
    m.guidance?.outcome === "CONVERSATION_GUIDANCE_OUTCOME_REQUEUED";
  const ids = new Set<string>();
  for (const m of messages) {
    if (
      m.role === "user" &&
      m.input?.inputId &&
      !isUnopenedRequeued(m) &&
      (handoff || m.input.inputOrigin === "assistant")
    ) {
      ids.add(m.input.inputId);
    }
  }
  // Unread steers appear as receipts before they have a dialogue message.
  const activeRun = page.runs?.find(({ run }) =>
    run.id === activeRunId && run.threadId === threadId);
  const pendingInputs = activeRun?.guidance?.flatMap(receipt =>
    receipt.kind === "steer_run" && receipt.inputId && receipt.runId === activeRunId && receipt.threadId === threadId
      ? [{ inputId: receipt.inputId, runId: receipt.runId }] : []) ?? [];
  for (const input of pendingInputs) ids.add(input.inputId);
  if (!previous && handoff) {
    if (inputId) ids.add(inputId);
    if (firstInputId) ids.add(firstInputId);
  }
  signal.throwIfAborted();
  const originals = ids.size ? await api.originalPrompts(threadId, [...ids], signal) : {};
  const previewPrompts = previous?.previewPrompts ?? originals;
  const pendingGuidance = previous?.pendingGuidance.length ? previous.pendingGuidance :
    pendingInputs.map(input => {
      const entry = originals[input.inputId];
      return {
        ...input,
        text: cleanTaskPrompt(entry?.text ?? ""),
        ...(entry?.sender ? { sender: entry.sender } : {}),
      };
    });
  const events: PromptEvent[] = [];
  for (const m of messages) {
    if (!m.runId) continue;
    if (m.role === "user" && m.input?.inputId) {
      if (isUnopenedRequeued(m)) continue;
      const id = m.input.inputId;
      const entry = originals[id];
      const originalText = entry?.text ?? "";
      const direct = ownerInput(m) && !id.startsWith("handoff-") ? copyableMessageText(m) : "";
      events.push({
        kind: "input",
        direct: Boolean(direct && !originalText),
        round: {
          runId: m.runId,
          inputId: id,
          text: cleanTaskPrompt(originalText || direct || ""),
          ...(entry?.sender ? { sender: entry.sender } : {}),
        },
      });
    } else if (m.notice?.noticeKind === "continuation" || m.notice?.noticeKind === "native_wake") {
      events.push({ kind: "continuation", runId: m.runId });
    } else if (m.role === "assistant" && m.kind === "text" && m.semantics?.userVisibleAssistantResponse && !m.notice) {
      const text = cleanTaskReply(copyableMessageText(m) ?? "");
      if (text) events.push({ kind: "reply", runId: m.runId, text });
    }
  }
  const history = previous ? events.concat(previous.events) : events;
  if (page.hasMore && page.nextHistoryCursor && page.nextHistoryCursor !== previous?.cursor) {
    return { history: { cursor: page.nextHistoryCursor, events: history, handoff, previewPrompts, pendingGuidance } };
  }

  const rounds = new Map<string, TaskPromptRound>();
  const lastInputByRun = new Map<string, string>();
  let lastRoundId: string | undefined;
  const attachContinuation = (targetInputId: string, continuationRunId: string) => {
    const target = rounds.get(targetInputId);
    if (!target) return;
    if (!roundIncludesRun(target, continuationRunId)) {
      rounds.set(target.inputId, {
        ...target,
        continuationRunIds: [...(target.continuationRunIds ?? []), continuationRunId],
      });
    }
    if (!lastInputByRun.has(continuationRunId)) {
      lastInputByRun.set(continuationRunId, target.inputId);
    }
  };
  if (firstInputId && firstRunId) {
    const firstEntry = previewPrompts[firstInputId];
    rounds.set(firstInputId, {
      inputId: firstInputId,
      runId: firstRunId,
      text: cleanTaskPrompt(firstEntry?.text || handoff?.firstRunPromptExcerpt || ""),
      ...(firstEntry?.sender ? { sender: firstEntry.sender } : {}),
    });
    lastInputByRun.set(firstRunId, firstInputId);
    lastRoundId = firstInputId;
  }
  // Thread preview identifies the opening input even when dialogue already
  // contains its steer but has not included the opening message in this read.
  const openingEntry = inputId ? previewPrompts[inputId] : undefined;
  const opening = inputId && runId ? {
    inputId,
    runId,
    text: cleanTaskPrompt(openingEntry?.text ?? ""),
    ...(openingEntry?.sender ? { sender: openingEntry.sender } : {}),
  } : undefined;
  const addOpening = () => {
    if (opening && !rounds.has(opening.inputId)) {
      rounds.set(opening.inputId, opening);
      lastInputByRun.set(opening.runId, opening.inputId);
      lastRoundId = opening.inputId;
    }
  };
  for (const event of history) {
    const eventRunId = event.kind === "input" ? event.round.runId : event.runId;
    if (eventRunId === runId || eventRunId === activeRunId) addOpening();
    if (event.kind === "input") {
      const round = event.round;
      const existing = rounds.get(round.inputId);
      const sender = round.sender ?? existing?.sender;
      rounds.set(round.inputId, {
        ...existing,
        ...round,
        text: round.text || existing?.text || "",
        ...(sender ? { sender } : {}),
      });
      lastInputByRun.set(round.runId, round.inputId);
      lastRoundId = round.inputId;
    } else if (event.kind === "continuation") {
      if (!lastInputByRun.has(event.runId) && lastRoundId) {
        attachContinuation(lastRoundId, event.runId);
      }
    } else {
      let id = lastInputByRun.get(event.runId);
      if (!id && lastRoundId) {
        // A continuation Run has no user input of its own in dialogue view;
        // attribute its reply back to the round it continues so later replies
        // replace any temporary pre-handoff reply.
        attachContinuation(lastRoundId, event.runId);
        id = lastRoundId;
      }
      const round = id && rounds.get(id);
      if (round) rounds.set(round.inputId, { ...round, reply: event.text });
    }
  }
  addOpening();
  if (activeRunId) {
    let continuedId: string | undefined;
    if (runId && runId !== activeRunId) {
      continuedId = lastInputByRun.get(runId) ?? (inputId && rounds.has(inputId) ? inputId : undefined);
    } else if (!lastInputByRun.has(activeRunId) && lastRoundId && handoff?.sourceRunId &&
      handoff.lastRun?.runId === activeRunId && handoff.lastRun.sourceRunId === handoff.sourceRunId) {
      const lastRound = rounds.get(lastRoundId);
      const handoffExcerpt = cleanTaskPrompt(handoff.lastRun.userPromptExcerpt ?? "");
      if (lastRound && rounds.size === 1 && (!firstRunId || lastRound.runId === firstRunId) &&
        (!handoffExcerpt || matchesTaskPromptExcerpt(lastRound.text, handoffExcerpt))) {
        continuedId = lastRound.inputId;
      }
    }
    if (continuedId) attachContinuation(continuedId, activeRunId);
  }
  for (const round of pendingGuidance) {
    if (!rounds.has(round.inputId)) rounds.set(round.inputId, round);
  }
  const current = [...rounds.values()].filter(round => activeRunId ? roundIncludesRun(round, activeRunId) : false);
  const excerpt = activeRunId && handoff?.lastRun?.runId === activeRunId
    ? cleanTaskPrompt(handoff.lastRun.userPromptExcerpt ?? "") : "";
  // The latest operation's excerpt may arrive ahead of its dialogue input.
  // Keep it separate when there is no known input ID to attach it to.
  const last = current.at(-1);
  const lastIsDirect = last?.text && history.some(event =>
    event.kind === "input" && event.round.inputId === last.inputId && event.direct);
  if (activeRunId && excerpt && !lastIsDirect && !current.some(round => matchesTaskPromptExcerpt(round.text, excerpt))) {
    const round = current.length === 1 && last && !last.text ? last : { runId: activeRunId, inputId: `run:${activeRunId}` };
    rounds.set(round.inputId, { ...round, text: excerpt });
  }
  return { rounds: [...rounds.values()] };
}
