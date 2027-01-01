import type { AccountSettings } from "@dokod/sdk";

export type PromptSuggestionsSettings = Pick<AccountSettings, "promptSuggestionsEnabled">;

export interface PromptSuggestionsPort {
  read(signal: AbortSignal): Promise<PromptSuggestionsSettings>;
  save(enabled: boolean, signal: AbortSignal): Promise<PromptSuggestionsSettings>;
  suggestPrompt(threadId: string, runId: string, signal: AbortSignal): Promise<{ text: string }>;
}
