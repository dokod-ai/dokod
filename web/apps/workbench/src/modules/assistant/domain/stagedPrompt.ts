export type StagedPromptEntry = {
  readonly kind: "prompt" | "mention";
  readonly text: string;
};

/** The target of a text that is one mention and nothing else. What it names may be called differently by now. */
const SINGLE_MENTION = /^\[(?:\\.|[^\]\\])*\](\(mention:[^()\s]+\))$/u;

/**
 * Appends a staged prompt or mention into an existing composer draft while
 * preserving the user's current text and deduplicating anywhere in the draft.
 */
export function appendStagedPrompt(
  current: string,
  { kind, text }: StagedPromptEntry,
): string {
  const normalized = text.trim();
  if (!normalized || current.includes(normalized)) return current;
  if (kind === "mention") {
    const target = SINGLE_MENTION.exec(normalized)?.[1];
    if (target && current.includes(target)) return current;
    const prefix = current && !/\s$/u.test(current) ? " " : "";
    return `${current}${prefix}${normalized} `;
  }
  return current.trim() ? `${current}\n\n${normalized}` : normalized;
}
