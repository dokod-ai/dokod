import { conversationMessageText, type DokodTranscriptMessage } from "../../../shared/chat/conversation";
import { mentionPayloads } from "./inputMentions";
import {
  extractMessageQuoteIdsFromInput,
  extractQuickReplySelectionFromInput,
} from "./messageQuoteMentions";

/**
 * Extracts durable `[targetMessageId, rawReplyText]` answer evidence pairs from
 * committed (non-optimistic, non-failed) canonical user messages so historical
 * locate slices can reuse answers loaded elsewhere in the same Thread.
 */
export function extractDurableChoiceAnswerEntries(
  messages: readonly DokodTranscriptMessage[],
): ReadonlyArray<readonly [string, string]> {
  const entries: Array<readonly [string, string]> = [];
  for (const message of messages) {
    if (
      message.role !== "user" ||
      message.optimisticPrompt === true ||
      message.child?.agentSessionId ||
      message.status === "failed"
    ) {
      continue;
    }
    const inputRecord = message.input ?? message.notice?.input;
    const rawText = (conversationMessageText(message) ?? "").trim();
    const localMentions = inputRecord?.messageQuotes?.length
      ? mentionPayloads([inputRecord])
      : undefined;
    const replyTarget = inputRecord?.replyTo?.target?.messageId?.trim();
    if (replyTarget) {
      entries.push([replyTarget, rawText]);
    }
    const leadingChoice = extractQuickReplySelectionFromInput(rawText, localMentions);
    if (leadingChoice) {
      entries.push([leadingChoice.messageId, leadingChoice.choice]);
    }
    for (const quotedId of extractMessageQuoteIdsFromInput(rawText, localMentions)) {
      entries.push([quotedId, ""]);
    }
    for (const quote of inputRecord?.messageQuotes ?? []) {
      const targetId = quote.messageId?.trim();
      if (targetId) entries.push([targetId, ""]);
    }
  }
  return entries;
}
