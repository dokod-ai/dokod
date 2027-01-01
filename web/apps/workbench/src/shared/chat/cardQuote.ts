import type { ReplyQuote } from "@dokod/sdk";

const CARD_REPLY_MAX_CHARS = 2000;

/** Quotes a card by its title and the lines it shows. Callers never pass what the user typed into a secret field. */
export function cardQuote(title: string, ...lines: readonly (string | undefined)[]): string {
  return [title, ...lines]
    .map((line) => line?.trim() ?? "")
    .filter(Boolean)
    .join("\n");
}

/** What the draft replies to when the user replies to a card, as it would to a message. */
export function cardReplyQuote(cardId: string, text: string): ReplyQuote {
  const chars = Array.from(text);
  return {
    // Version 0: the card is no message of its own, so the quote travels in the input's text.
    target: { messageId: cardId, version: "0" },
    sourceThreadId: "",
    runId: "",
    role: "assistant",
    excerpt: chars.slice(0, CARD_REPLY_MAX_CHARS).join(""),
    truncated: chars.length > CARD_REPLY_MAX_CHARS,
  };
}
